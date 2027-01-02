// Production Redis + BullMQ adapter.
// Dynamically imports 'bullmq' and 'ioredis' so local/test runs need zero external npm installs.
// Always mirrors job metadata into saas_automation_jobs for durability & UI visibility.
export async function createBullmqQueueAdapter({ redisUrl, dbQueue, workerId = `bull_${process.pid}` }) {
  let bullmqMod, IORedis;
  try {
    bullmqMod = await import('bullmq');
    const ioMod = await import('ioredis');
    IORedis = ioMod.default || ioMod.IORedis;
  } catch {
    throw Error('bullmq and ioredis are not installed. Run "npm install" inside saas/ for Redis queue mode.');
  }

  const { Queue, Worker } = bullmqMod;
  const connection = new IORedis(redisUrl, { maxRetriesPerRequest: null, enableReadyCheck: true });
  const queues = new Map();
  const workers = [];

  function getQueue(name) {
    if (!queues.has(name)) {
      queues.set(name, new Queue(`cos-${name}`, {
        connection,
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: 'exponential', delay: 5000 },
          removeOnComplete: { age: 86_400, count: 1000 },
          removeOnFail: { age: 604_800, count: 2000 }
        }
      }));
    }
    return queues.get(name);
  }

  async function enqueue(input) {
    const persisted = await dbQueue.enqueue(input);
    if (!persisted.duplicate) {
      const delay = Math.max(0, Number(persisted.job.runAt || Date.now()) - Date.now());
      await getQueue(input.queueName).add(input.jobType, {
        dbJobId: persisted.job.id,
        workspaceId: input.workspaceId,
        jobType: input.jobType,
        payload: input.payload || {}
      }, {
        jobId: persisted.job.idempotencyKey.replace(/[:/]/g, '_'),
        delay,
        attempts: persisted.job.maxAttempts
      });
    }
    return persisted;
  }

  function startWorkers(roles, processor, { concurrency = 5 } = {}) {
    for (const role of roles) {
      const w = new Worker(`cos-${role}`, async job => {
        const res = await processor({
          id: job.data.dbJobId,
          workspaceId: job.data.workspaceId,
          queueName: role,
          jobType: job.data.jobType,
          payload: job.data.payload
        });
        await dbQueue.complete(job.data.dbJobId);
        return res;
      }, { connection, concurrency, name: workerId });
      w.on('failed', async (job, err) => {
        if (job?.data?.dbJobId) await dbQueue.failJob(job.data.dbJobId, err?.message || 'Worker failed');
      });
      workers.push(w);
    }
  }

  async function close() {
    await Promise.all(workers.map(w => w.close().catch(() => {})));
    await Promise.all([...queues.values()].map(q => q.close().catch(() => {})));
    await connection.quit().catch(() => {});
  }

  return {
    backend: 'bullmq',
    enqueue,
    claimDue: dbQueue.claimDue,
    complete: dbQueue.complete,
    failJob: dbQueue.failJob,
    cancel: dbQueue.cancel,
    retryJob: dbQueue.retryJob,
    recoverStuckJobs: dbQueue.recoverStuckJobs,
    listJobs: dbQueue.listJobs,
    startWorkers,
    close
  };
}

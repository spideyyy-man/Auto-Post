// Unified queue factory selecting BullMQ/Redis when REDIS_URL is configured and DB queue otherwise.
import { createDbQueueAdapter } from './db-queue-adapter.mjs';
import { createBullmqQueueAdapter } from './bullmq-adapter.mjs';

export async function createQueue({ db, env = process.env, now = Date.now, perWorkspaceLimit = 5 } = {}) {
  const dbQueue = createDbQueueAdapter({ db, now, perWorkspaceLimit });
  const redisUrl = String(env?.REDIS_URL || env?.SAAS_REDIS_URL || '').trim();
  if (redisUrl && /^rediss?:\/\//i.test(redisUrl) && env?.SAAS_DISABLE_BULLMQ !== '1') {
    try {
      return await createBullmqQueueAdapter({ redisUrl, dbQueue });
    } catch {
      // Fall back gracefully to durable DB queue if optional Redis packages aren't installed yet.
      return dbQueue;
    }
  }
  return dbQueue;
}

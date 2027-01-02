// Durable DB-backed job queue (works identically on PostgreSQL and SQLite).
// Provides idempotency, delayed scheduling, execution locking, exponential backoff,
// dead-letter handling, per-workspace concurrency limits, and crash recovery.
import { randomUUID } from 'node:crypto';
import { asJson, asMs, toDbJson, toDbTime } from '../db/index.mjs';

export function createDbQueueAdapter({ db, workerId = `wrk_${process.pid}_${randomUUID().slice(0, 6)}`, now = Date.now, perWorkspaceLimit = 5 }) {
  async function enqueue({
    workspaceId,
    queueName,
    jobType,
    payload = {},
    idempotencyKey,
    runAt = now(),
    maxAttempts = 3
  }) {
    const idem = String(idempotencyKey || `${queueName}:${jobType}:${randomUUID()}`);
    const { rows: existing } = await db.query('SELECT * FROM saas_automation_jobs WHERE idempotency_key = ?', [idem]);
    if (existing[0]) {
      return { duplicate: true, job: mapJob(existing[0]) };
    }
    const id = 'job_' + randomUUID().replace(/-/g, '').slice(0, 18);
    const ts = now();
    const status = runAt > ts + 100 ? 'delayed' : 'queued';
    await db.query(
      `INSERT INTO saas_automation_jobs(
         id, workspace_id, queue_name, job_type, idempotency_key, payload_json, status,
         attempts, max_attempts, run_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
      [
        id, workspaceId, queueName, jobType, idem, toDbJson(db, payload), status,
        Math.max(1, Math.min(10, Number(maxAttempts) || 3)), toDbTime(db, runAt), toDbTime(db, ts), toDbTime(db, ts)
      ]
    );
    const { rows } = await db.query('SELECT * FROM saas_automation_jobs WHERE id = ?', [id]);
    return { duplicate: false, job: mapJob(rows[0]) };
  }

  function mapJob(r) {
    if (!r) return null;
    return {
      id: r.id,
      workspaceId: r.workspace_id,
      queueName: r.queue_name,
      jobType: r.job_type,
      idempotencyKey: r.idempotency_key,
      payload: asJson(r.payload_json, {}),
      status: r.status,
      attempts: Number(r.attempts || 0),
      maxAttempts: Number(r.max_attempts || 3),
      runAt: asMs(r.run_at),
      lockedBy: r.locked_by || '',
      lockedAt: asMs(r.locked_at),
      completedAt: asMs(r.completed_at),
      lastError: r.last_error || '',
      createdAt: asMs(r.created_at),
      updatedAt: asMs(r.updated_at)
    };
  }

  async function claimDue({ queueNames = null, limit = 10, ts = now() } = {}) {
    return db.tx(async txDb => {
      const queues = Array.isArray(queueNames) && queueNames.length ? queueNames : null;
      const where = [`status IN ('queued', 'delayed', 'failed')`, 'run_at <= ?'];
      const params = [toDbTime(txDb, ts)];
      if (queues) {
        where.push(`queue_name IN (${queues.map(() => '?').join(',')})`);
        params.push(...queues);
      }
      params.push(Math.max(1, Math.min(100, limit * 4)));
      const { rows } = await txDb.query(
        `SELECT * FROM saas_automation_jobs WHERE ${where.join(' AND ')} ORDER BY run_at ASC, created_at ASC LIMIT ?`,
        params
      );

      const activePerWs = new Map();
      const { rows: activeRows } = await txDb.query(
        `SELECT workspace_id, count(*) AS cnt FROM saas_automation_jobs WHERE status = 'processing' GROUP BY workspace_id`
      );
      for (const ar of activeRows) activePerWs.set(ar.workspace_id, Number(ar.cnt || 0));

      const claimed = [];
      for (const row of rows) {
        if (claimed.length >= limit) break;
        const curWs = activePerWs.get(row.workspace_id) || 0;
        if (curWs >= perWorkspaceLimit) continue;
        const { rowCount } = await txDb.query(
          `UPDATE saas_automation_jobs
           SET status = 'processing', attempts = attempts + 1, locked_by = ?, locked_at = ?, updated_at = ?
           WHERE id = ? AND status IN ('queued', 'delayed', 'failed')`,
          [workerId, toDbTime(txDb, ts), toDbTime(txDb, ts), row.id]
        );
        if (rowCount > 0) {
          activePerWs.set(row.workspace_id, curWs + 1);
          claimed.push(mapJob({ ...row, status: 'processing', attempts: Number(row.attempts || 0) + 1, locked_by: workerId, locked_at: ts }));
        }
      }
      return claimed;
    });
  }

  async function complete(jobId) {
    const tsDb = toDbTime(db, now());
    await db.query(
      `UPDATE saas_automation_jobs SET status = 'completed', completed_at = ?, locked_by = NULL, locked_at = NULL, updated_at = ? WHERE id = ?`,
      [tsDb, tsDb, jobId]
    );
  }

  async function failJob(jobId, errorMessage, { backoffMs = null } = {}) {
    const { rows } = await db.query('SELECT attempts, max_attempts FROM saas_automation_jobs WHERE id = ?', [jobId]);
    if (!rows[0]) return { status: 'missing' };
    const attempts = Number(rows[0].attempts || 1);
    const maxAttempts = Number(rows[0].max_attempts || 3);
    const ts = now();
    const dead = attempts >= maxAttempts;
    const delay = backoffMs ?? Math.min(300_000, Math.pow(2, attempts) * 5_000);
    const nextStatus = dead ? 'dead_letter' : 'failed';
    await db.query(
      `UPDATE saas_automation_jobs
       SET status = ?, run_at = ?, last_error = ?, locked_by = NULL, locked_at = NULL, updated_at = ?
       WHERE id = ?`,
      [nextStatus, toDbTime(db, ts + delay), String(errorMessage || 'Job failed').slice(0, 500), toDbTime(db, ts), jobId]
    );
    return { status: nextStatus, attempts, nextRunAt: dead ? null : ts + delay };
  }

  async function cancel({ workspaceId, id = '', idempotencyPrefix = '' } = {}) {
    const where = ['workspace_id = ?', `status IN ('queued', 'delayed', 'failed')`];
    const params = [workspaceId];
    if (id) { where.push('id = ?'); params.push(id); }
    if (idempotencyPrefix) { where.push('idempotency_key LIKE ?'); params.push(idempotencyPrefix + '%'); }
    const { rowCount } = await db.query(
      `UPDATE saas_automation_jobs SET status = 'cancelled', locked_by = NULL, locked_at = NULL, updated_at = ? WHERE ${where.join(' AND ')}`,
      [toDbTime(db, now()), ...params]
    );
    return rowCount;
  }

  async function retryJob(workspaceId, jobId) {
    const tsDb = toDbTime(db, now());
    const { rowCount } = await db.query(
      `UPDATE saas_automation_jobs SET status = 'queued', attempts = 0, run_at = ?, last_error = '', updated_at = ?
       WHERE id = ? AND workspace_id = ? AND status IN ('failed', 'dead_letter', 'cancelled')`,
      [tsDb, tsDb, jobId, workspaceId]
    );
    return rowCount > 0;
  }

  async function recoverStuckJobs(staleMs = 120_000) {
    const cutoff = toDbTime(db, now() - staleMs);
    const tsDb = toDbTime(db, now());
    const { rowCount } = await db.query(
      `UPDATE saas_automation_jobs
       SET status = 'queued', locked_by = NULL, locked_at = NULL, run_at = ?, updated_at = ?
       WHERE status = 'processing' AND locked_at IS NOT NULL AND locked_at < ?`,
      [tsDb, tsDb, cutoff]
    );
    return rowCount;
  }

  async function listJobs(workspaceId, { queueName = '', status = '', limit = 80 } = {}) {
    const where = ['workspace_id = ?'];
    const params = [workspaceId];
    if (queueName && queueName !== 'all') { where.push('queue_name = ?'); params.push(queueName); }
    if (status && status !== 'all') { where.push('status = ?'); params.push(status); }
    params.push(Math.max(1, Math.min(200, Number(limit) || 80)));
    const { rows } = await db.query(
      `SELECT * FROM saas_automation_jobs WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT ?`,
      params
    );
    return rows.map(mapJob);
  }

  return {
    backend: 'db',
    enqueue,
    claimDue,
    complete,
    failJob,
    cancel,
    retryJob,
    recoverStuckJobs,
    listJobs
  };
}

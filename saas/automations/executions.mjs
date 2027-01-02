// Unified Automation Studio execution & step persistence helpers.
import { randomUUID } from 'node:crypto';
import { fail } from '../security.mjs';
import { asJson, asMs, toDbJson, toDbTime } from '../db/index.mjs';
import { requirePermission } from '../auth.mjs';

export function mapRun(r) {
  if (!r) return null;
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    workflowId: r.workflow_id,
    workflowVersion: Number(r.workflow_version || 1),
    triggerType: r.trigger_type,
    idempotencyKey: r.idempotency_key,
    status: r.status,
    depth: Number(r.depth || 0),
    visited: asJson(r.visited_json, []),
    context: asJson(r.context_json, {}),
    currentActionIndex: Number(r.current_action_index || 0),
    errorDetail: r.error_detail || '',
    startedAt: asMs(r.started_at),
    finishedAt: asMs(r.finished_at),
    updatedAt: asMs(r.updated_at)
  };
}

export function mapStep(s) {
  return {
    id: s.id,
    runId: s.run_id,
    stepIndex: Number(s.step_index),
    actionType: s.action_type,
    status: s.status,
    output: asJson(s.output_json, null),
    errorDetail: s.error_detail || '',
    durationMs: Number(s.duration_ms || 0),
    createdAt: asMs(s.created_at)
  };
}

export function createStudioExecutionsStore({ db, now = Date.now }) {
  async function findByIdempotency(key) {
    const { rows } = await db.query('SELECT * FROM saas_unified_workflow_runs WHERE idempotency_key = ?', [key]);
    return rows[0] ? mapRun(rows[0]) : null;
  }

  async function requireRun(workspaceId, runId) {
    const { rows } = await db.query('SELECT * FROM saas_unified_workflow_runs WHERE id = ? AND workspace_id = ?', [runId, workspaceId]);
    if (!rows[0]) fail('Workflow run not found.', 404);
    return mapRun(rows[0]);
  }

  async function createRun({ workspaceId, workflowId, workflowVersion = 1, triggerType, idempotencyKey, depth = 0, visited = [], context = {}, status = 'running' }) {
    const id = 'uwr_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const tsDb = toDbTime(db, now());
    await db.query(
      `INSERT INTO saas_unified_workflow_runs(
         id, workspace_id, workflow_id, workflow_version, trigger_type, idempotency_key,
         status, depth, visited_json, context_json, current_action_index, error_detail,
         started_at, finished_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', ?, ?, ?)`,
      [
        id, workspaceId, workflowId, workflowVersion, triggerType, idempotencyKey,
        status, depth, toDbJson(db, visited), toDbJson(db, context),
        tsDb, status === 'loop_blocked' || status === 'completed' || status === 'failed' ? tsDb : null, tsDb
      ]
    );
    return requireRun(workspaceId, id);
  }

  async function recordStep({ workspaceId, runId, stepIndex, actionType, status, output = null, errorDetail = '', durationMs = 0 }) {
    await db.query(
      `INSERT INTO saas_unified_workflow_steps(id, workspace_id, run_id, step_index, action_type, status, output_json, error_detail, duration_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['uws_' + randomUUID().replace(/-/g, '').slice(0, 16), workspaceId, runId, stepIndex, actionType, status, output !== null ? toDbJson(db, output) : null, String(errorDetail || '').slice(0, 400), Math.max(0, Math.round(durationMs)), toDbTime(db, now())]
    );
  }

  async function updateRun(runId, patch = {}) {
    const sets = ['updated_at = ?'];
    const params = [toDbTime(db, now())];
    if (patch.status !== undefined) { sets.push('status = ?'); params.push(patch.status); }
    if (patch.currentActionIndex !== undefined) { sets.push('current_action_index = ?'); params.push(patch.currentActionIndex); }
    if (patch.context !== undefined) { sets.push('context_json = ?'); params.push(toDbJson(db, patch.context)); }
    if (patch.errorDetail !== undefined) { sets.push('error_detail = ?'); params.push(String(patch.errorDetail || '').slice(0, 400)); }
    if (patch.finishedAt !== undefined) { sets.push('finished_at = ?'); params.push(patch.finishedAt ? toDbTime(db, patch.finishedAt) : null); }
    params.push(runId);
    await db.query(`UPDATE saas_unified_workflow_runs SET ${sets.join(', ')} WHERE id = ?`, params);
  }

  async function listRuns(ctx, { workflowId = '', status = '', limit = 80 } = {}) {
    requirePermission(ctx, 'automations:read');
    const where = ['workspace_id = ?'];
    const params = [ctx.workspace.id];
    if (workflowId) { where.push('workflow_id = ?'); params.push(workflowId); }
    if (status) { where.push('status = ?'); params.push(status); }
    params.push(Math.max(1, Math.min(200, Number(limit) || 80)));
    const { rows } = await db.query(`SELECT * FROM saas_unified_workflow_runs WHERE ${where.join(' AND ')} ORDER BY started_at DESC LIMIT ?`, params);
    return { runs: rows.map(mapRun) };
  }

  async function getRunDetail(ctx, runId) {
    requirePermission(ctx, 'automations:read');
    const run = await requireRun(ctx.workspace.id, runId);
    const { rows } = await db.query('SELECT * FROM saas_unified_workflow_steps WHERE run_id = ? AND workspace_id = ? ORDER BY step_index ASC, created_at ASC', [runId, ctx.workspace.id]);
    return { run, steps: rows.map(mapStep) };
  }

  return { findByIdempotency, requireRun, createRun, recordStep, updateRun, listRuns, getRunDetail };
}

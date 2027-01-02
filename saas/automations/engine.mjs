// Unified Automation Studio Engine orchestrating Triggers -> Conditions -> Actions -> Durable Runs.
// Guarantees loop prevention (maxDepth=3 + visitedFlowIds), hourly rate limits, idempotency,
// retry/resume via durable queue, safe manual replay, and credit metering.
import { randomUUID } from 'node:crypto';
import { fail } from '../security.mjs';
import { asBool, asJson, asMs, toDbBool, toDbJson, toDbTime } from '../db/index.mjs';
import { requirePermission } from '../auth.mjs';
import { STUDIO_TEMPLATES, STUDIO_TRIGGERS, TRIGGER_IDS, matchStudioTrigger } from './triggers.mjs';
import { evaluateStudioConditions } from './conditions.mjs';
import { ACTION_TYPES, createStudioActionExecutor } from './actions.mjs';
import { createStudioExecutionsStore } from './executions.mjs';

const MAX_CHAIN_DEPTH = 3;
const HOUR_MS = 60 * 60 * 1000;

function mapWorkflow(r) {
  if (!r) return null;
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    name: r.name,
    description: r.description || '',
    templateId: r.template_id || '',
    enabled: asBool(r.enabled),
    version: Number(r.version || 1),
    trigger: asJson(r.trigger_json, {}),
    conditions: asJson(r.conditions_json, []),
    actions: asJson(r.actions_json, []),
    rateLimitPerHour: Number(r.rate_limit_per_hour || 120),
    stats: {
      runs: Number(r.run_count || 0),
      succeeded: Number(r.success_count || 0),
      failed: Number(r.failure_count || 0)
    },
    createdAt: asMs(r.created_at),
    updatedAt: asMs(r.updated_at)
  };
}

export function createAutomationStudioEngine({
  db, queue, billing, audit, events,
  crm = null, leads = null,
  instagramComments = null, instagramMessaging = null, instagramPublishing = null,
  linkedinPublishing = null, linkedinEngagement = null,
  now = Date.now
}) {
  const execStore = createStudioExecutionsStore({ db, now });
  const executor = createStudioActionExecutor({
    crm, leads, instagramComments, instagramMessaging, instagramPublishing,
    linkedinPublishing, linkedinEngagement, events, audit, now,
    onStartChildWorkflow: args => startWorkflowRun(args)
  });

  function getCatalog() {
    return { triggers: STUDIO_TRIGGERS, actionTypes: ACTION_TYPES, templates: STUDIO_TEMPLATES };
  }

  async function requireWorkflow(workspaceId, workflowId) {
    const { rows } = await db.query('SELECT * FROM saas_unified_workflows WHERE id = ? AND workspace_id = ?', [workflowId, workspaceId]);
    if (!rows[0]) fail('Studio workflow not found.', 404);
    return mapWorkflow(rows[0]);
  }

  async function listWorkflows(ctx) {
    requirePermission(ctx, 'automations:read');
    const { rows } = await db.query('SELECT * FROM saas_unified_workflows WHERE workspace_id = ? ORDER BY updated_at DESC', [ctx.workspace.id]);
    return { workflows: rows.map(mapWorkflow), templates: STUDIO_TEMPLATES, triggers: STUDIO_TRIGGERS };
  }

  async function saveWorkflow(ctx, input = {}) {
    requirePermission(ctx, 'automations:manage');
    const wsId = ctx.workspace.id;
    const name = String(input.name || '').trim().slice(0, 120);
    if (!name) fail('Workflow name is required.');
    const trigger = input.trigger && typeof input.trigger === 'object' ? input.trigger : null;
    if (!trigger?.type || !TRIGGER_IDS.has(trigger.type)) {
      fail('Choose a valid official trigger type.');
    }
    const conditions = Array.isArray(input.conditions) ? input.conditions.filter(Boolean).slice(0, 20) : [];
    const actions = Array.isArray(input.actions) ? input.actions.filter(a => a && ACTION_TYPES.includes(a.type)).slice(0, 25) : [];
    if (!actions.length) fail('Add at least one valid action.');
    const rateLimit = Math.max(1, Math.min(1000, Number(input.rateLimitPerHour) || 120));
    const tsDb = toDbTime(db, now());

    if (input.id) {
      const cur = await requireWorkflow(wsId, input.id);
      await db.query(
        `UPDATE saas_unified_workflows
         SET name = ?, description = ?, enabled = ?, version = ?, trigger_json = ?,
             conditions_json = ?, actions_json = ?, rate_limit_per_hour = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?`,
        [
          name, String(input.description || '').slice(0, 400),
          toDbBool(db, input.enabled !== undefined ? input.enabled : cur.enabled),
          cur.version + 1, toDbJson(db, trigger), toDbJson(db, conditions),
          toDbJson(db, actions), rateLimit, tsDb, input.id, wsId
        ]
      );
      await audit.log({ workspaceId: wsId, actorUserId: ctx.user.id, eventType: 'studio_workflow_updated', resourceType: 'unified_workflow', resourceId: input.id, summary: `Updated Automation Studio workflow "${name}" (v${cur.version + 1}).` });
      return { workflow: await requireWorkflow(wsId, input.id) };
    }

    const id = 'uwf_' + randomUUID().replace(/-/g, '').slice(0, 16);
    await db.query(
      `INSERT INTO saas_unified_workflows(
         id, workspace_id, name, description, template_id, enabled, version,
         trigger_json, conditions_json, actions_json, rate_limit_per_hour, created_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id, wsId, name, String(input.description || '').slice(0, 400), String(input.templateId || ''),
        toDbBool(db, input.enabled === true), toDbJson(db, trigger), toDbJson(db, conditions),
        toDbJson(db, actions), rateLimit, ctx.user.id, tsDb, tsDb
      ]
    );
    await audit.log({ workspaceId: wsId, actorUserId: ctx.user.id, eventType: 'studio_workflow_created', resourceType: 'unified_workflow', resourceId: id, summary: `Created Automation Studio workflow "${name}".` });
    return { workflow: await requireWorkflow(wsId, id) };
  }

  async function installTemplate(ctx, templateId, overrides = {}) {
    requirePermission(ctx, 'automations:manage');
    const tpl = STUDIO_TEMPLATES.find(t => t.id === templateId);
    if (!tpl) fail('Automation template not found.', 404);
    return saveWorkflow(ctx, {
      name: overrides.name || tpl.name,
      description: overrides.description || tpl.description,
      templateId: tpl.id,
      enabled: overrides.enabled === true,
      trigger: { ...tpl.trigger, ...(overrides.accountId ? { accountId: overrides.accountId } : {}), ...(overrides.trigger || {}) },
      conditions: overrides.conditions || tpl.conditions,
      actions: overrides.actions || tpl.actions
    });
  }

  async function toggleWorkflow(ctx, workflowId, enabled) {
    requirePermission(ctx, 'automations:manage');
    const { rowCount } = await db.query(
      'UPDATE saas_unified_workflows SET enabled = ?, updated_at = ? WHERE id = ? AND workspace_id = ?',
      [toDbBool(db, enabled), toDbTime(db, now()), workflowId, ctx.workspace.id]
    );
    if (!rowCount) fail('Studio workflow not found.', 404);
    return { ok: true, id: workflowId, enabled: Boolean(enabled) };
  }

  async function deleteWorkflow(ctx, workflowId) {
    requirePermission(ctx, 'automations:manage');
    await db.query('DELETE FROM saas_unified_workflows WHERE id = ? AND workspace_id = ?', [workflowId, ctx.workspace.id]);
    return { ok: true };
  }

  async function advanceRun(workspaceId, workflow, runId, startIndex = 0) {
    const run = await execStore.requireRun(workspaceId, runId);
    if (run.status === 'cancelled' || run.status === 'paused') return run;
    await execStore.updateRun(run.id, { status: 'running' });

    const actions = workflow.actions || [];
    for (let i = startIndex; i < actions.length; i++) {
      const latest = await execStore.requireRun(workspaceId, run.id);
      if (latest.status === 'cancelled' || latest.status === 'paused') return latest;

      const act = actions[i];
      const t0 = now();
      try {
        const res = await executor.executeAction({ workspaceId, run: latest, action: act, stepIndex: i });
        await execStore.recordStep({
          workspaceId, runId: run.id, stepIndex: i, actionType: act.type,
          status: res.status || 'completed', output: res.output || null,
          errorDetail: res.error || '', durationMs: now() - t0
        });
        await execStore.updateRun(run.id, { currentActionIndex: i + 1, context: latest.context });

        if (res.status === 'waiting') {
          await execStore.updateRun(run.id, { status: 'waiting' });
          await queue.enqueue({
            workspaceId, queueName: 'automation', jobType: 'studio.resume',
            idempotencyKey: `studio-resume:${run.id}:${i + 1}`,
            runAt: now() + res.waitMs,
            payload: { workspaceId, runId: run.id, workflowId: workflow.id, nextIndex: i + 1 }
          });
          return execStore.requireRun(workspaceId, run.id);
        }
        if (res.status === 'failed') {
          await execStore.updateRun(run.id, { status: 'failed', errorDetail: res.error || 'Action failed', finishedAt: now() });
          await db.query('UPDATE saas_unified_workflows SET failure_count = failure_count + 1, updated_at = ? WHERE id = ?', [toDbTime(db, now()), workflow.id]);
          return execStore.requireRun(workspaceId, run.id);
        }
        if (res.stop) break;
      } catch (err) {
        await execStore.recordStep({
          workspaceId, runId: run.id, stepIndex: i, actionType: act.type,
          status: 'failed', errorDetail: err.message, durationMs: now() - t0
        });
        await execStore.updateRun(run.id, { status: 'failed', errorDetail: err.message, finishedAt: now() });
        await db.query('UPDATE saas_unified_workflows SET failure_count = failure_count + 1, updated_at = ? WHERE id = ?', [toDbTime(db, now()), workflow.id]);
        return execStore.requireRun(workspaceId, run.id);
      }
    }

    await execStore.updateRun(run.id, { status: 'completed', finishedAt: now() });
    await db.query('UPDATE saas_unified_workflows SET success_count = success_count + 1, updated_at = ? WHERE id = ?', [toDbTime(db, now()), workflow.id]);
    return execStore.requireRun(workspaceId, run.id);
  }

  async function startWorkflowRun({ workspaceId, workflowId, triggerType, idempotencyKey, context = {}, depth = 0, visited = [], ignoreEnabled = false }) {
    const workflow = await requireWorkflow(workspaceId, workflowId);
    if (!ignoreEnabled && !workflow.enabled) return { skipped: 'disabled' };

    const key = String(idempotencyKey || `uwf:${workflowId}:${randomUUID()}`);
    const existing = await execStore.findByIdempotency(key);
    if (existing) return { duplicate: true, run: existing };

    // Loop prevention: max chain depth & cycle detection
    if (depth > MAX_CHAIN_DEPTH || visited.includes(workflowId)) {
      const blocked = await execStore.createRun({
        workspaceId, workflowId, workflowVersion: workflow.version, triggerType, idempotencyKey: key,
        depth, visited, context, status: 'loop_blocked'
      });
      await execStore.updateRun(blocked.id, { errorDetail: depth > MAX_CHAIN_DEPTH ? `Exceeded max workflow chain depth (${MAX_CHAIN_DEPTH}).` : `Cycle detected: workflow ${workflowId} already visited.`, finishedAt: now() });
      return { loopBlocked: true, run: await execStore.requireRun(workspaceId, blocked.id) };
    }

    // Per-workflow hourly rate limit
    const { rows: cntRows } = await db.query(
      'SELECT count(*) AS cnt FROM saas_unified_workflow_runs WHERE workflow_id = ? AND started_at >= ?',
      [workflowId, toDbTime(db, now() - HOUR_MS)]
    );
    if (Number(cntRows[0]?.cnt || 0) >= workflow.rateLimitPerHour) {
      fail(`Workflow hourly rate limit reached (${workflow.rateLimitPerHour}/hr).`, 429);
    }

    const condRes = evaluateStudioConditions(workflow.conditions, context, { nowMs: now() });
    if (!condRes.matched) return { skipped: 'conditions_not_met', conditions: condRes.results };

    if (billing) {
      await billing.chargeUsage({
        workspaceId, provider: 'automation', category: 'studio_run',
        idempotencyKey: `studio-chg:${key}`, referenceId: workflowId,
        detail: `Automation Studio: ${workflow.name}`
      });
    }

    const run = await execStore.createRun({
      workspaceId, workflowId, workflowVersion: workflow.version, triggerType, idempotencyKey: key,
      depth, visited: [...visited, workflowId], context, status: 'running'
    });
    await db.query('UPDATE saas_unified_workflows SET run_count = run_count + 1, updated_at = ? WHERE id = ?', [toDbTime(db, now()), workflowId]);
    const finalRun = await advanceRun(workspaceId, workflow, run.id, 0);
    return { run: finalRun };
  }

  async function dispatchEvent({ workspaceId, eventType, idempotencyKey, context = {} }) {
    const { rows } = await db.query(
      'SELECT * FROM saas_unified_workflows WHERE workspace_id = ? AND enabled = ?',
      [workspaceId, toDbBool(db, true)]
    );
    const out = [];
    for (const r of rows) {
      const wf = mapWorkflow(r);
      if (!matchStudioTrigger(wf.trigger, eventType, context)) continue;
      const res = await startWorkflowRun({
        workspaceId, workflowId: wf.id, triggerType: eventType,
        idempotencyKey: `${eventType}:${wf.id}:${idempotencyKey}`, context
      }).catch(err => ({ workflowId: wf.id, error: err.message }));
      out.push({ workflowId: wf.id, ...res });
    }
    return out;
  }

  async function resumeWaitingRun({ workspaceId, runId, workflowId, nextIndex }) {
    const wf = await requireWorkflow(workspaceId, workflowId);
    return advanceRun(workspaceId, wf, runId, Number(nextIndex || 0));
  }

  async function runManually(ctx, workflowId, context = {}) {
    requirePermission(ctx, 'automations:manage');
    return startWorkflowRun({
      workspaceId: ctx.workspace.id,
      workflowId,
      triggerType: 'system.manual',
      idempotencyKey: `manual:${workflowId}:${randomUUID()}`,
      context,
      ignoreEnabled: true
    });
  }

  async function replayRun(ctx, runId) {
    requirePermission(ctx, 'automations:manage');
    const prior = await execStore.requireRun(ctx.workspace.id, runId);
    return startWorkflowRun({
      workspaceId: ctx.workspace.id,
      workflowId: prior.workflowId,
      triggerType: prior.triggerType,
      idempotencyKey: `replay:${prior.id}:${randomUUID()}`,
      context: { ...prior.context, replayedFromRunId: prior.id },
      ignoreEnabled: true
    });
  }

  async function controlRun(ctx, runId, action) {
    requirePermission(ctx, 'automations:manage');
    const run = await execStore.requireRun(ctx.workspace.id, runId);
    if (action === 'cancel') {
      await queue.cancel({ workspaceId: ctx.workspace.id, idempotencyPrefix: `studio-resume:${runId}:` });
      await execStore.updateRun(runId, { status: 'cancelled', finishedAt: now() });
    } else if (action === 'pause') {
      await execStore.updateRun(runId, { status: 'paused' });
    } else if (action === 'resume' && (run.status === 'paused' || run.status === 'failed')) {
      const wf = await requireWorkflow(ctx.workspace.id, run.workflowId);
      return { run: await advanceRun(ctx.workspace.id, wf, runId, run.currentActionIndex) };
    } else {
      fail('Unsupported run control action.');
    }
    return { run: await execStore.requireRun(ctx.workspace.id, runId) };
  }

  return {
    getCatalog,
    listWorkflows,
    saveWorkflow,
    installTemplate,
    toggleWorkflow,
    deleteWorkflow,
    listRuns: execStore.listRuns,
    getRunDetail: execStore.getRunDetail,
    startWorkflowRun,
    dispatchEvent,
    resumeWaitingRun,
    runManually,
    replayRun,
    controlRun
  };
}

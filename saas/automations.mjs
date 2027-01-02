// Persistent, queue-driven multi-tenant WhatsApp Automation Engine.
// Reuses workers/whatsapp/conditions.mjs and adds interactive option ID matching,
// AI KB reply steps, attribute updates, durable wait jobs, per-step audit traces, pause/resume/cancel/retry.
import { randomUUID } from 'node:crypto';
import { assertSafeExternalUrl, fail } from './security.mjs';
import { asBool, asJson, asMs, toDbBool, toDbJson, toDbTime } from './db/index.mjs';
import { requirePermission } from './auth.mjs';
import { evaluateCondition, normalizeConditionStep } from '../workers/whatsapp/conditions.mjs';
import { matchInteractiveSelection, validateInteractiveMessage } from './whatsapp/interactive.mjs';

const VALID_TRIGGERS = ['words', 'new', 'any', 'every', 'away', 'inactive', 'tag', 'linkedin_post_approved', 'linkedin_comment', 'crm_lead_created', 'crm_lead_stage_changed', 'manual'];
const CROSS_TRIGGERS = new Set(['linkedin_post_approved', 'linkedin_comment', 'crm_lead_created', 'crm_lead_stage_changed', 'manual']);
const said = (text, word) => new RegExp('(^|[^\\p{L}\\p{N}])' + String(word).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^\\p{L}\\p{N}])', 'iu').test(String(text || ''));

function cleanSteps(list, depth = 0, budget = { count: 0 }) {
  if (!Array.isArray(list) || list.length > 20) fail('Each automation path can have up to 20 steps.');
  return list.map(s => {
    if (!s || typeof s !== 'object') fail('Invalid automation step.');
    if (++budget.count > 60) fail('Automation cannot exceed 60 steps.');
    if (s.type === 'condition') {
      return normalizeConditionStep(s, cleanSteps, depth, budget, fail, (v, max, w) => {
        if (typeof v !== 'string' || !v.trim() || v.trim().length > max) fail(`${w} needs 1 to ${max} characters.`);
        return v.trim();
      });
    }
    if (s.type === 'say') {
      if (!String(s.text || '').trim()) fail('Say step requires message text.');
      return { type: 'say', text: String(s.text).trim().slice(0, 2000) };
    }
    if (s.type === 'ask') {
      const options = (Array.isArray(s.options) ? s.options : []).map((o, i) => ({
        id: String(o?.id || `opt_${i + 1}`).trim().slice(0, 120),
        label: String(o?.label || '').trim().slice(0, 60),
        reply: String(o?.reply || '').trim().slice(0, 1000),
        then: ['next', 'stop', 'person'].includes(o?.then) ? o.then : 'next'
      }));
      if (options.some(o => !o.label)) fail('Each option requires a label.');
      const interactive = s.interactive ? validateInteractiveMessage(s.interactive) : null;
      return {
        type: 'ask',
        text: String(s.text || interactive?.body || '').trim().slice(0, 2000),
        save: String(s.save || '').trim().slice(0, 30),
        options,
        ...(interactive && { interactive })
      };
    }
    if (s.type === 'wait') {
      const minutes = Number(s.minutes);
      if (!Number.isFinite(minutes) || minutes < 0.01 || minutes > 10080) fail('Wait delay must be 1 to 10,080 minutes.');
      return { type: 'wait', minutes };
    }
    if (s.type === 'webhook') {
      return { type: 'webhook', url: assertSafeExternalUrl(s.url, { allowLocalhost: false }) };
    }
    if (s.type === 'tag') {
      const tag = String(s.tag || '').trim().slice(0, 30);
      if (!tag) fail('Tag step requires a tag name.');
      return { type: 'tag', mode: s.mode === 'remove' ? 'remove' : 'add', tag };
    }
    if (s.type === 'attribute') {
      const key = String(s.key || '').trim().slice(0, 40);
      if (!key) fail('Attribute step requires a key.');
      return { type: 'attribute', key, value: String(s.value ?? '').slice(0, 300) };
    }
    if (s.type === 'ai_reply') {
      return {
        type: 'ai_reply',
        knowledgeBaseId: String(s.knowledgeBaseId || '').trim(),
        prompt: String(s.prompt || '').trim().slice(0, 1000),
        escalateOnLowConfidence: s.escalateOnLowConfidence !== false
      };
    }
    if (s.type === 'person') {
      return { type: 'person', assignToUserId: s.assignToUserId ? String(s.assignToUserId) : null, reason: String(s.reason || 'Escalated by automation').slice(0, 200) };
    }
    if (s.type === 'ai_generate_linkedin_post') {
      return {
        type: 'ai_generate_linkedin_post',
        linkedinAccountId: String(s.linkedinAccountId || '').trim(),
        topic: String(s.topic || '').trim().slice(0, 400),
        mode: String(s.mode || 'topic_to_post').trim(),
        tone: String(s.tone || 'credible, direct').trim().slice(0, 100),
        submitForApproval: s.submitForApproval !== false
      };
    }
    if (s.type === 'linkedin_publish_post') {
      return { type: 'linkedin_publish_post', postId: String(s.postId || '').trim() };
    }
    if (s.type === 'crm_assign_lead') {
      return { type: 'crm_assign_lead', assigneeUserId: String(s.assigneeUserId || '').trim(), stage: String(s.stage || '').trim() };
    }
    if (s.type === 'whatsapp_followup_task') {
      return {
        type: 'whatsapp_followup_task',
        accountId: String(s.accountId || '').trim(),
        message: String(s.message || 'Hi {name}, following up on your inquiry.').trim().slice(0, 1000),
        delayMinutes: Math.max(0, Math.min(10080, Number(s.delayMinutes ?? 10) || 0))
      };
    }
    if (s.type === 'repurpose_linkedin_to_whatsapp') {
      return { type: 'repurpose_linkedin_to_whatsapp', accountId: String(s.accountId || '').trim(), to: String(s.to || '').trim() };
    }
    if (s.type === 'linkedin_reply_comment') {
      return { type: 'linkedin_reply_comment', text: String(s.text || '').trim().slice(0, 1000) };
    }
    fail(`Unknown step type: ${s.type}`);
  });
}

export function createAutomationService({ db, accounts, crm, aiKb, queue, audit, fetcher = fetch, now = Date.now, extraDeps = {} }) {
  async function listFlows(ctx, accountId = '') {
    requirePermission(ctx, 'automations:read');
    const params = [ctx.workspace.id];
    const extra = accountId ? ' AND account_id = ?' : '';
    if (accountId) params.push(accountId);
    const { rows } = await db.query(
      `SELECT * FROM saas_automation_flows WHERE workspace_id = ?${extra} ORDER BY updated_at DESC`,
      params
    );
    return {
      flows: rows.map(r => ({
        id: r.id, accountId: r.account_id || null, linkedinAccountId: r.linkedin_account_id || null,
        platform: r.platform || 'whatsapp', name: r.name, enabled: asBool(r.enabled),
        trigger: asJson(r.trigger_json, {}), steps: asJson(r.steps_json, []),
        version: Number(r.version || 1), createdAt: asMs(r.created_at), updatedAt: asMs(r.updated_at)
      }))
    };
  }

  async function saveFlow(ctx, input = {}) {
    requirePermission(ctx, 'automations:manage');
    const wsId = ctx.workspace.id;
    const trigger = input.trigger || {};
    if (!VALID_TRIGGERS.includes(trigger.kind)) fail('Choose a valid trigger kind.');
    const isCross = input.platform === 'cross_platform' || input.platform === 'linkedin' || CROSS_TRIGGERS.has(trigger.kind);
    const platform = isCross ? (input.platform === 'linkedin' ? 'linkedin' : 'cross_platform') : 'whatsapp';
    if (!isCross) {
      await accounts.requireAccount(wsId, input.accountId);
    } else if (input.accountId) {
      await accounts.requireAccount(wsId, input.accountId);
    }
    const name = String(input.name || '').trim().slice(0, 80);
    if (!name) fail('Automation name is required.');
    const steps = cleanSteps(input.steps || []);
    if (!steps.length && trigger.kind !== 'inactive') fail('Add at least one step.');

    const tsDb = toDbTime(db, now());
    if (input.id) {
      const { rowCount } = await db.query(
        `UPDATE saas_automation_flows
         SET name = ?, enabled = ?, platform = ?, linkedin_account_id = ?, trigger_json = ?, steps_json = ?, version = version + 1, updated_at = ?
         WHERE id = ? AND workspace_id = ?`,
        [name, toDbBool(db, Boolean(input.enabled)), platform, input.linkedinAccountId || null, toDbJson(db, trigger), toDbJson(db, steps), tsDb, input.id, wsId]
      );
      if (!rowCount) fail('Automation flow not found.', 404);
      return { id: input.id, platform, name, enabled: Boolean(input.enabled), trigger, steps };
    }
    const id = 'flw_' + randomUUID().replace(/-/g, '').slice(0, 16);
    await db.query(
      `INSERT INTO saas_automation_flows(id, workspace_id, account_id, platform, linkedin_account_id, name, enabled, trigger_json, steps_json, version, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      [id, wsId, input.accountId || null, platform, input.linkedinAccountId || null, name, toDbBool(db, Boolean(input.enabled)), toDbJson(db, trigger), toDbJson(db, steps), ctx.user.id, tsDb, tsDb]
    );
    await audit.log({ workspaceId: wsId, actorUserId: ctx.user.id, eventType: 'automation_saved', resourceType: 'automation_flow', resourceId: id, summary: `Saved ${platform} automation "${name}".` });
    return { id, accountId: input.accountId || null, linkedinAccountId: input.linkedinAccountId || null, platform, name, enabled: Boolean(input.enabled), trigger, steps };
  }

  async function toggleFlow(ctx, flowId, enabled) {
    requirePermission(ctx, 'automations:manage');
    const { rowCount } = await db.query(
      'UPDATE saas_automation_flows SET enabled = ?, updated_at = ? WHERE id = ? AND workspace_id = ?',
      [toDbBool(db, enabled), toDbTime(db, now()), flowId, ctx.workspace.id]
    );
    if (!rowCount) fail('Automation flow not found.', 404);
    return { ok: true, id: flowId, enabled: Boolean(enabled) };
  }

  async function deleteFlow(ctx, flowId) {
    requirePermission(ctx, 'automations:manage');
    await db.query('DELETE FROM saas_automation_flows WHERE id = ? AND workspace_id = ?', [flowId, ctx.workspace.id]);
    return { ok: true };
  }

  async function listExecutions(ctx, { accountId = '', status = '', limit = 60 } = {}) {
    requirePermission(ctx, 'automations:read');
    const where = ['workspace_id = ?'];
    const params = [ctx.workspace.id];
    if (accountId) { where.push('account_id = ?'); params.push(accountId); }
    if (status && status !== 'all') { where.push('status = ?'); params.push(status); }
    params.push(Math.max(1, Math.min(200, Number(limit) || 60)));
    const { rows } = await db.query(
      `SELECT * FROM saas_automation_executions WHERE ${where.join(' AND ')} ORDER BY started_at DESC LIMIT ?`,
      params
    );
    const executions = [];
    for (const r of rows) {
      const { rows: stepRows } = await db.query(
        'SELECT step_index AS stepIndex, step_type AS stepType, status, output_json AS outputJson, error_detail AS errorDetail, duration_ms AS durationMs, created_at AS createdAt FROM saas_automation_steps WHERE execution_id = ? ORDER BY created_at ASC',
        [r.id]
      );
      executions.push({
        id: r.id, accountId: r.account_id || null, linkedinAccountId: r.linkedin_account_id || null,
        platform: r.platform || 'whatsapp', leadId: r.lead_id || null, postId: r.post_id || null,
        flowId: r.flow_id, flowName: r.flow_name,
        conversationId: r.conversation_id, contactId: r.contact_id, triggerKind: r.trigger_kind,
        status: r.status, currentStepIndex: Number(r.current_step_index || 0),
        messagesSent: Number(r.messages_sent || 0), creditsUsed: Number(r.credits_used || 0),
        retryCount: Number(r.retry_count || 0), errorDetail: r.error_detail || '',
        startedAt: asMs(r.started_at), finishedAt: asMs(r.finished_at),
        steps: stepRows.map(s => ({ ...s, output: asJson(s.outputJson ?? s.outputjson, null), createdAt: asMs(s.createdAt ?? s.createdat) }))
      });
    }
    return { executions };
  }

  async function controlExecution(ctx, execId, action) {
    requirePermission(ctx, 'automations:manage');
    const wsId = ctx.workspace.id;
    const { rows } = await db.query('SELECT * FROM saas_automation_executions WHERE id = ? AND workspace_id = ?', [execId, wsId]);
    const ex = rows[0];
    if (!ex) fail('Execution not found.', 404);
    const tsDb = toDbTime(db, now());
    if (action === 'cancel') {
      await db.query(`UPDATE saas_automation_executions SET status = 'cancelled', finished_at = ?, updated_at = ? WHERE id = ?`, [tsDb, tsDb, execId]);
      await queue.cancel({ workspaceId: wsId, idempotencyPrefix: `auto:${execId}:` });
      return { ok: true, status: 'cancelled' };
    }
    if (action === 'pause') {
      await db.query(`UPDATE saas_automation_executions SET status = 'paused', updated_at = ? WHERE id = ?`, [tsDb, execId]);
      return { ok: true, status: 'paused' };
    }
    if (action === 'resume' || action === 'retry') {
      await db.query(`UPDATE saas_automation_executions SET status = 'running', retry_count = retry_count + ?, error_detail = '', updated_at = ? WHERE id = ?`, [action === 'retry' ? 1 : 0, tsDb, execId]);
      await queue.enqueue({
        workspaceId: wsId,
        queueName: 'automation',
        jobType: 'automation.advance',
        payload: { executionId: execId },
        idempotencyKey: `auto:${execId}:resume:${now()}`
      });
      return { ok: true, status: 'running' };
    }
    fail('Unknown execution control action.');
  }

  async function recordStep({ workspaceId, executionId, stepIndex, stepType, status, input = null, output = null, errorDetail = '', durationMs = 0 }) {
    await db.query(
      `INSERT INTO saas_automation_steps(id, workspace_id, execution_id, step_index, step_type, status, input_json, output_json, error_detail, duration_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'stp_' + randomUUID().replace(/-/g, '').slice(0, 16), workspaceId, executionId, stepIndex, stepType, status,
        input ? toDbJson(db, input) : null, output ? toDbJson(db, output) : null,
        String(errorDetail || '').slice(0, 300), Math.max(0, Math.round(durationMs)), toDbTime(db, now())
      ]
    );
  }

  async function renderVars(workspaceId, contactId, text) {
    const { rows } = await db.query('SELECT name, attributes_json FROM saas_contacts WHERE id = ? AND workspace_id = ?', [contactId, workspaceId]);
    const c = rows[0] || {};
    const attrs = asJson(c.attributes_json, {});
    return String(text || '').replace(/\{([\p{L}\p{N}_-]{1,40})\}/gu, (all, k) => k === 'name' ? (c.name || 'there') : (attrs[k] ?? all));
  }

  async function handleInboundForAutomations(inbound) {
    const { workspaceId, accountId, conversationId, contactId, messageId, text, selectedOptionId = '', selectedOptionTitle = '' } = inbound;
    const { rows: convRows } = await db.query('SELECT * FROM saas_conversations WHERE id = ? AND workspace_id = ?', [conversationId, workspaceId]);
    const conv = convRows[0];
    if (!conv || (asMs(conv.automation_paused_until) && asMs(conv.automation_paused_until) > now())) return { skipped: 'paused' };

    // Cancel pending inactivity follow-ups whenever the customer replies.
    await queue.cancel({ workspaceId, idempotencyPrefix: `inact:${conversationId}:` });

    // Check if an execution is currently waiting for an answer / interactive option selection.
    const { rows: waitRows } = await db.query(
      `SELECT * FROM saas_automation_executions WHERE workspace_id = ? AND conversation_id = ? AND status = 'waiting' ORDER BY updated_at DESC LIMIT 1`,
      [workspaceId, conversationId]
    );
    if (waitRows[0]) {
      const ex = waitRows[0];
      const waitingFor = asJson(ex.waiting_for_json, {});
      if (waitingFor?.kind === 'ask') {
        const state = asJson(ex.state_json, {});
        const steps = Array.isArray(state.steps) ? state.steps : [];
        const step = steps[Number(ex.current_step_index || 0)];
        const opts = waitingFor.options || step?.options || [];
        const picked = opts.length ? matchInteractiveSelection(opts, { selectedOptionId, text }) : null;
        if (opts.length && !picked) {
          await crm.sendMessageInternal({ workspaceId, accountId, conversationId, text: 'Please select one of the available options.', isAuto: true, idempotencyKey: `auto:${ex.id}:reask:${messageId}` });
          return { matched: 'reask', executionId: ex.id };
        }
        if (step?.save) {
          const { rows: ct } = await db.query('SELECT attributes_json FROM saas_contacts WHERE id = ?', [contactId]);
          const attrs = { ...asJson(ct[0]?.attributes_json, {}), [step.save]: picked?.id || picked?.title || picked?.label || text };
          await db.query('UPDATE saas_contacts SET attributes_json = ?, updated_at = ? WHERE id = ?', [toDbJson(db, attrs), toDbTime(db, now()), contactId]);
        }
        state.selectedOptionId = picked?.id || selectedOptionId || '';
        state.selectedOptionTitle = picked?.title || picked?.label || selectedOptionTitle || text;
        state.lastMessage = text;
        if (picked?.reply) {
          await crm.sendMessageInternal({ workspaceId, accountId, conversationId, text: picked.reply, isAuto: true, idempotencyKey: `auto:${ex.id}:optreply:${messageId}` });
        }
        const tsDb = toDbTime(db, now());
        if (picked?.then === 'person') {
          await db.query(`UPDATE saas_conversations SET needs_human = ?, needs_reason = ?, automation_paused_until = ?, updated_at = ? WHERE id = ?`, [toDbBool(db, true), 'Requested human option', toDbTime(db, now() + 12 * 3_600_000), tsDb, conversationId]);
          await db.query(`UPDATE saas_automation_executions SET status = 'handoff', waiting_for_json = NULL, state_json = ?, finished_at = ?, updated_at = ? WHERE id = ?`, [toDbJson(db, state), tsDb, tsDb, ex.id]);
          return { executionId: ex.id, status: 'handoff' };
        }
        if (picked?.then === 'stop') {
          await db.query(`UPDATE saas_automation_executions SET status = 'stopped', waiting_for_json = NULL, state_json = ?, finished_at = ?, updated_at = ? WHERE id = ?`, [toDbJson(db, state), tsDb, tsDb, ex.id]);
          return { executionId: ex.id, status: 'stopped' };
        }
        await db.query(
          `UPDATE saas_automation_executions SET status = 'running', current_step_index = ?, waiting_for_json = NULL, state_json = ?, updated_at = ? WHERE id = ?`,
          [Number(ex.current_step_index || 0) + 1, toDbJson(db, state), tsDb, ex.id]
        );
        await advanceExecution(ex.id);
        return { executionId: ex.id, resumed: true };
      }
    }

    // Match enabled flows for this workspace & account.
    const { rows: flows } = await db.query(
      'SELECT * FROM saas_automation_flows WHERE workspace_id = ? AND account_id = ? AND enabled = ?',
      [workspaceId, accountId, toDbBool(db, true)]
    );
    const contactTags = (await crm.getContactTags(workspaceId, contactId)).map(t => t.name.toLowerCase());
    const matchesTagSeg = tr => {
      const req = (tr.requireTags || []).map(t => String(t).toLowerCase());
      const exc = (tr.excludeTags || []).map(t => String(t).toLowerCase());
      return req.every(t => contactTags.includes(t)) && exc.every(t => !contactTags.includes(t));
    };

    const parsedFlows = flows.map(f => ({ ...f, trigger: asJson(f.trigger_json, {}), steps: asJson(f.steps_json, []) }));
    const matching =
      parsedFlows.find(f => f.trigger.kind === 'words' && matchesTagSeg(f.trigger) && (f.trigger.words || []).some(w => said(text, w))) ||
      parsedFlows.find(f => f.trigger.kind === 'new' && matchesTagSeg(f.trigger)) ||
      parsedFlows.find(f => f.trigger.kind === 'any' && matchesTagSeg(f.trigger)) ||
      parsedFlows.find(f => f.trigger.kind === 'every' && matchesTagSeg(f.trigger));

    // Schedule any multi-stage inactivity follow-up flows via durable jobs.
    for (const inf of parsedFlows.filter(f => f.trigger.kind === 'inactive' && matchesTagSeg(f.trigger))) {
      const stages = Array.isArray(inf.trigger.stages) && inf.trigger.stages.length
        ? inf.trigger.stages
        : [{ minutes: Number(inf.trigger.minutes || 60), text: '' }];
      for (let i = 0; i < stages.length; i++) {
        const delayMs = Math.max(1000, Number(stages[i].minutes || 30) * 60_000);
        await queue.enqueue({
          workspaceId,
          queueName: 'scheduler',
          jobType: 'automation.followup',
          idempotencyKey: `inact:${conversationId}:${inf.id}:${messageId}:${i}`,
          runAt: now() + delayMs,
          payload: { workspaceId, accountId, conversationId, contactId, flowId: inf.id, stageIndex: i, triggerMessageId: messageId }
        });
      }
    }

    if (!matching) return { matched: false };

    const execId = 'exe_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const tsDb = toDbTime(db, now());
    const initState = { steps: matching.steps, lastMessage: text, selectedOptionId, selectedOptionTitle };
    await db.query(
      `INSERT INTO saas_automation_executions(
         id, workspace_id, account_id, flow_id, flow_name, conversation_id, contact_id, trigger_kind,
         trigger_message_id, status, current_step_index, state_json, started_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', 0, ?, ?, ?)`,
      [execId, workspaceId, accountId, matching.id, matching.name, conversationId, contactId, matching.trigger.kind, messageId, toDbJson(db, initState), tsDb, tsDb]
    );
    await advanceExecution(execId);
    return { matched: true, executionId: execId };
  }

  async function advanceExecution(execId) {
    const { rows } = await db.query('SELECT * FROM saas_automation_executions WHERE id = ?', [execId]);
    let ex = rows[0];
    if (!ex || !['running'].includes(ex.status)) return ex;
    const state = asJson(ex.state_json, {});
    let steps = Array.isArray(state.steps) ? state.steps : [];
    let idx = Number(ex.current_step_index || 0);
    const wsId = ex.workspace_id;

    while (idx < steps.length) {
      // Re-check cancellation/pause before every step.
      const { rows: fresh } = await db.query('SELECT status FROM saas_automation_executions WHERE id = ?', [execId]);
      if (!fresh[0] || fresh[0].status !== 'running') return fresh[0];

      const step = steps[idx];
      const stepStart = now();
      try {
        if (step.type === 'condition') {
          const { rows: ctRows } = await db.query('SELECT * FROM saas_contacts WHERE id = ?', [ex.contact_id]);
          const ct = ctRows[0] || {};
          const tags = (await crm.getContactTags(wsId, ex.contact_id)).map(t => t.name);
          const chatCtx = { id: ct.wa_id || '', name: ct.name || '', details: asJson(ct.attributes_json, {}), tags, unread: 0 };
          const res = evaluateCondition(step, { chat: chatCtx, messageText: state.lastMessage || '', now: now() });
          const branch = res.matched ? (step.yes || []) : (step.no || []);
          steps.splice(idx, 1, ...structuredClone(branch));
          state.steps = steps;
          await recordStep({ workspaceId: wsId, executionId: execId, stepIndex: idx, stepType: 'condition', status: 'completed', output: { branch: res.matched ? 'yes' : 'no', rules: res.ruleResults }, durationMs: now() - stepStart });
          await db.query('UPDATE saas_automation_executions SET state_json = ?, updated_at = ? WHERE id = ?', [toDbJson(db, state), toDbTime(db, now()), execId]);
          continue;
        }
        if (step.type === 'tag') {
          const cur = (await crm.getContactTags(wsId, ex.contact_id)).map(t => t.name);
          const next = step.mode === 'remove' ? cur.filter(t => t.toLowerCase() !== step.tag.toLowerCase()) : [...cur, step.tag];
          await crm.setContactTags({ workspace: { id: wsId }, role: 'admin', user: { id: null } }, ex.contact_id, next);
          await recordStep({ workspaceId: wsId, executionId: execId, stepIndex: idx, stepType: 'tag', status: 'completed', output: { mode: step.mode, tag: step.tag }, durationMs: now() - stepStart });
        } else if (step.type === 'attribute') {
          const { rows: ctRows } = await db.query('SELECT attributes_json FROM saas_contacts WHERE id = ?', [ex.contact_id]);
          const attrs = { ...asJson(ctRows[0]?.attributes_json, {}), [step.key]: await renderVars(wsId, ex.contact_id, step.value) };
          await db.query('UPDATE saas_contacts SET attributes_json = ?, updated_at = ? WHERE id = ?', [toDbJson(db, attrs), toDbTime(db, now()), ex.contact_id]);
          await recordStep({ workspaceId: wsId, executionId: execId, stepIndex: idx, stepType: 'attribute', status: 'completed', output: { key: step.key }, durationMs: now() - stepStart });
        } else if (step.type === 'say') {
          const txt = await renderVars(wsId, ex.contact_id, step.text);
          const out = await crm.sendMessageInternal({ workspaceId: wsId, accountId: ex.account_id, conversationId: ex.conversation_id, text: txt, isAuto: true, idempotencyKey: `auto:${execId}:s${idx}` });
          if (out.state === 'blocked') throw Error(out.detail || 'Message send blocked');
          await db.query('UPDATE saas_automation_executions SET messages_sent = messages_sent + 1, credits_used = credits_used + ?, updated_at = ? WHERE id = ?', [out.creditsCharged || 0, toDbTime(db, now()), execId]);
          await recordStep({ workspaceId: wsId, executionId: execId, stepIndex: idx, stepType: 'say', status: 'completed', output: { messageId: out.messageId, credits: out.creditsCharged || 0 }, durationMs: now() - stepStart });
        } else if (step.type === 'ask') {
          const bodyText = await renderVars(wsId, ex.contact_id, step.text || step.interactive?.body || 'Please choose an option:');
          const interactive = step.interactive
            ? { ...step.interactive, body: bodyText }
            : (step.options?.length && step.options.length <= 3
                ? { type: 'button', body: bodyText, buttons: step.options.map((o, i) => ({ id: o.id || `opt_${i + 1}`, title: o.label.slice(0, 20) })) }
                : (step.options?.length ? { type: 'list', body: bodyText, buttonText: 'Options', sections: [{ title: 'Select', rows: step.options.slice(0, 10).map((o, i) => ({ id: o.id || `opt_${i + 1}`, title: o.label.slice(0, 24) })) }] } : null));
          const out = await crm.sendMessageInternal({
            workspaceId: wsId, accountId: ex.account_id, conversationId: ex.conversation_id,
            text: bodyText, ...(interactive && { interactive }), isAuto: true, idempotencyKey: `auto:${execId}:ask:${idx}`
          });
          if (out.state === 'blocked') throw Error(out.detail || 'Ask message blocked');
          const waitingFor = { kind: 'ask', options: interactive ? (interactive.type === 'button' ? interactive.buttons : interactive.sections.flatMap(s => s.rows)).map(o => ({ ...o, reply: step.options?.find(x => x.id === o.id)?.reply || '', then: step.options?.find(x => x.id === o.id)?.then || 'next' })) : (step.options || []) };
          await db.query(
            `UPDATE saas_automation_executions SET status = 'waiting', current_step_index = ?, waiting_for_json = ?, state_json = ?, messages_sent = messages_sent + 1, credits_used = credits_used + ?, updated_at = ? WHERE id = ?`,
            [idx, toDbJson(db, waitingFor), toDbJson(db, state), out.creditsCharged || 0, toDbTime(db, now()), execId]
          );
          await recordStep({ workspaceId: wsId, executionId: execId, stepIndex: idx, stepType: 'ask', status: 'waiting', output: { interactiveType: interactive?.type || 'text', options: waitingFor.options.length }, durationMs: now() - stepStart });
          return { id: execId, status: 'waiting' };
        } else if (step.type === 'wait') {
          const runAt = now() + Number(step.minutes) * 60_000;
          await db.query('UPDATE saas_automation_executions SET status = ?, current_step_index = ?, state_json = ?, updated_at = ? WHERE id = ?', ['waiting', idx + 1, toDbJson(db, state), toDbTime(db, now()), execId]);
          await queue.enqueue({ workspaceId: wsId, queueName: 'automation', jobType: 'automation.wait_resume', idempotencyKey: `auto:${execId}:wait:${idx}`, runAt, payload: { executionId: execId } });
          await recordStep({ workspaceId: wsId, executionId: execId, stepIndex: idx, stepType: 'wait', status: 'waiting', output: { runAt }, durationMs: now() - stepStart });
          return { id: execId, status: 'waiting', resumeAt: runAt };
        } else if (step.type === 'ai_reply') {
          const aiRes = await aiKb.generateSupportReply({
            workspaceId: wsId, kbId: step.knowledgeBaseId || null, conversationId: ex.conversation_id,
            customerMessage: state.lastMessage || '', customPrompt: step.prompt || ''
          });
          if (aiRes.escalated && step.escalateOnLowConfidence !== false) {
            await db.query(`UPDATE saas_conversations SET needs_human = ?, needs_reason = ?, automation_paused_until = ?, updated_at = ? WHERE id = ?`, [toDbBool(db, true), aiRes.reason || 'AI escalated', toDbTime(db, now() + 12 * 3_600_000), toDbTime(db, now()), ex.conversation_id]);
            await db.query(`UPDATE saas_automation_executions SET status = 'handoff', error_detail = ?, finished_at = ?, updated_at = ? WHERE id = ?`, [aiRes.reason || 'Escalated', toDbTime(db, now()), toDbTime(db, now()), execId]);
            await recordStep({ workspaceId: wsId, executionId: execId, stepIndex: idx, stepType: 'ai_reply', status: 'handoff', output: { reason: aiRes.reason }, durationMs: now() - stepStart });
            return { id: execId, status: 'handoff' };
          }
          if (aiRes.reply) {
            const out = await crm.sendMessageInternal({ workspaceId: wsId, accountId: ex.account_id, conversationId: ex.conversation_id, text: aiRes.reply, isAuto: true, idempotencyKey: `auto:${execId}:ai:${idx}` });
            if (out.state === 'blocked') throw Error(out.detail || 'AI reply send blocked');
            await db.query('UPDATE saas_automation_executions SET messages_sent = messages_sent + 1, credits_used = credits_used + ?, updated_at = ? WHERE id = ?', [out.creditsCharged || 0, toDbTime(db, now()), execId]);
          }
          await recordStep({ workspaceId: wsId, executionId: execId, stepIndex: idx, stepType: 'ai_reply', status: 'completed', output: { confidence: aiRes.confidence, sources: aiRes.sources?.length || 0 }, durationMs: now() - stepStart });
        } else if (step.type === 'webhook') {
          const r = await fetcher(step.url, {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000),
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ workspaceId: wsId, accountId: ex.account_id, conversationId: ex.conversation_id, message: state.lastMessage || '' })
          });
          if (!r.ok) throw Error(`Webhook returned HTTP ${r.status}`);
          const json = await r.json().catch(() => ({}));
          if (typeof json.reply === 'string' && json.reply.trim()) {
            await crm.sendMessageInternal({ workspaceId: wsId, accountId: ex.account_id, conversationId: ex.conversation_id, text: json.reply.trim(), isAuto: true, idempotencyKey: `auto:${execId}:wh:${idx}` });
          }
          await recordStep({ workspaceId: wsId, executionId: execId, stepIndex: idx, stepType: 'webhook', status: 'completed', output: { status: r.status }, durationMs: now() - stepStart });
        } else if (step.type === 'person') {
          const tsDb = toDbTime(db, now());
          await db.query(`UPDATE saas_conversations SET needs_human = ?, needs_reason = ?, assignee_user_id = coalesce(?, assignee_user_id), automation_paused_until = ?, updated_at = ? WHERE id = ?`, [toDbBool(db, true), step.reason || 'Escalated', step.assignToUserId || null, toDbTime(db, now() + 12 * 3_600_000), tsDb, ex.conversation_id]);
          await db.query(`UPDATE saas_automation_executions SET status = 'handoff', finished_at = ?, updated_at = ? WHERE id = ?`, [tsDb, tsDb, execId]);
          await recordStep({ workspaceId: wsId, executionId: execId, stepIndex: idx, stepType: 'person', status: 'handoff', output: { assignToUserId: step.assignToUserId }, durationMs: now() - stepStart });
          return { id: execId, status: 'handoff' };
        }
        idx++;
        await db.query('UPDATE saas_automation_executions SET current_step_index = ?, state_json = ?, updated_at = ? WHERE id = ?', [idx, toDbJson(db, state), toDbTime(db, now()), execId]);
      } catch (err) {
        const tsDb = toDbTime(db, now());
        await recordStep({ workspaceId: wsId, executionId: execId, stepIndex: idx, stepType: step.type, status: 'failed', errorDetail: err.message, durationMs: now() - stepStart });
        await db.query(`UPDATE saas_automation_executions SET status = 'failed', error_detail = ?, finished_at = ?, updated_at = ? WHERE id = ?`, [String(err.message || 'Step failed').slice(0, 300), tsDb, tsDb, execId]);
        return { id: execId, status: 'failed', error: err.message };
      }
    }

    const tsDb = toDbTime(db, now());
    await db.query(`UPDATE saas_automation_executions SET status = 'completed', finished_at = ?, updated_at = ? WHERE id = ?`, [tsDb, tsDb, execId]);
    return { id: execId, status: 'completed' };
  }

  async function processFollowupJob(payload) {
    const { workspaceId, accountId, conversationId, contactId, flowId, stageIndex, triggerMessageId } = payload;
    const { rows: convRows } = await db.query('SELECT * FROM saas_conversations WHERE id = ? AND workspace_id = ?', [conversationId, workspaceId]);
    const conv = convRows[0];
    if (!conv || conv.last_inbound_id !== triggerMessageId) return { skipped: 'replied' };
    const { rows: ctRows } = await db.query('SELECT opted_out FROM saas_contacts WHERE id = ?', [contactId]);
    if (asBool(ctRows[0]?.opted_out)) return { skipped: 'opted_out' };
    const { rows: flwRows } = await db.query('SELECT * FROM saas_automation_flows WHERE id = ? AND workspace_id = ? AND enabled = ?', [flowId, workspaceId, toDbBool(db, true)]);
    if (!flwRows[0]) return { skipped: 'flow_disabled' };
    const tr = asJson(flwRows[0].trigger_json, {});
    const stage = (tr.stages || [])[stageIndex] || {};
    if (stage.text) {
      const txt = await renderVars(workspaceId, contactId, stage.text);
      return crm.sendMessageInternal({ workspaceId, accountId, conversationId, text: txt, isAuto: true, idempotencyKey: `inact-send:${conversationId}:${flowId}:${triggerMessageId}:${stageIndex}` });
    }
    if (stage.template) {
      return crm.sendMessageInternal({ workspaceId, accountId, conversationId, template: stage.template, isAuto: true, idempotencyKey: `inact-send:${conversationId}:${flowId}:${triggerMessageId}:${stageIndex}` });
    }
    return { skipped: 'empty_stage' };
  }

  async function resumeWaitingExecution(executionId) {
    const { rows } = await db.query('SELECT status FROM saas_automation_executions WHERE id = ?', [executionId]);
    if (!rows[0] || rows[0].status !== 'waiting') return { skipped: true };
    await db.query(`UPDATE saas_automation_executions SET status = 'running', updated_at = ? WHERE id = ?`, [toDbTime(db, now()), executionId]);
    return advanceExecution(executionId);
  }

  // ---- Cross-Platform Workflow Engine (LinkedIn <-> CRM <-> AI Content Studio <-> WhatsApp) ----
  async function executeCrossSteps(executionId, flow, state = {}, startIndex = 0) {
    const wsId = flow.workspace_id;
    const steps = asJson(flow.steps_json, []);
    let idx = startIndex;
    const sysCtx = { user: { id: flow.created_by || null }, workspace: { id: wsId }, role: 'admin' };
    while (idx < steps.length) {
      const step = steps[idx];
      const stepStart = now();
      try {
        if (step.type === 'condition') {
          const ok = evaluateCondition(step, { message: state.text || '', details: state, tags: state.tags || [] }).matched;
          await recordStep({ workspaceId: wsId, executionId, stepIndex: idx, stepType: 'condition', status: 'completed', output: { matched: ok }, durationMs: now() - stepStart });
          const branch = ok ? (step.yes || []) : (step.no || []);
          if (branch.length) {
            steps.splice(idx + 1, 0, ...branch);
            state._steps = steps;
          }
        } else if (step.type === 'wait') {
          const runAt = now() + Math.max(1000, Number(step.minutes || 1) * 60_000);
          await db.query("UPDATE saas_automation_executions SET status = 'waiting', current_step_index = ?, state_json = ?, updated_at = ? WHERE id = ?", [idx + 1, toDbJson(db, state), toDbTime(db, now()), executionId]);
          await queue.enqueue({ workspaceId: wsId, queueName: 'automation', jobType: 'automation.cross_run', idempotencyKey: `cross:${executionId}:wait:${idx}`, runAt, payload: { workspaceId: wsId, executionId } });
          await recordStep({ workspaceId: wsId, executionId, stepIndex: idx, stepType: 'wait', status: 'waiting', output: { runAt }, durationMs: now() - stepStart });
          return { id: executionId, status: 'waiting', runAt };
        } else if (step.type === 'ai_generate_linkedin_post' && extraDeps.contentStudio && extraDeps.linkedinPublishing) {
          const gen = await extraDeps.contentStudio.generateLinkedInPost(sysCtx, { mode: step.mode || 'topic_to_post', topic: step.topic || state.topic || state.text || 'Company update', tone: step.tone });
          const accId = step.linkedinAccountId || flow.linkedin_account_id || state.linkedinAccountId;
          const created = accId ? await extraDeps.linkedinPublishing.createPost(sysCtx, { accountId: accId, postType: 'text', body: gen.content, submitForApproval: step.submitForApproval !== false }) : null;
          state.postId = created?.post?.id || state.postId;
          state.generatedText = gen.content;
          await recordStep({ workspaceId: wsId, executionId, stepIndex: idx, stepType: step.type, status: 'completed', output: { postId: state.postId, mode: gen.mode }, durationMs: now() - stepStart });
        } else if (step.type === 'linkedin_publish_post' && extraDeps.linkedinPublishing) {
          const targetPostId = step.postId || state.postId;
          if (!targetPostId) throw Error('No LinkedIn postId available to publish.');
          const out = await extraDeps.linkedinPublishing.executePublishJob({ workspaceId: wsId, postId: targetPostId });
          if (out.failed) throw Error(out.error || 'LinkedIn publish failed.');
          state.postUrn = out.postUrn || '';
          await recordStep({ workspaceId: wsId, executionId, stepIndex: idx, stepType: step.type, status: 'completed', output: { postId: targetPostId, postUrn: state.postUrn }, durationMs: now() - stepStart });
        } else if (step.type === 'crm_assign_lead' && extraDeps.leads) {
          if (!state.leadId) throw Error('No leadId available to assign.');
          await extraDeps.leads.updateLead(sysCtx, state.leadId, { ...(step.assigneeUserId ? { assigneeUserId: step.assigneeUserId } : {}), ...(step.stage ? { stage: step.stage } : {}) });
          await recordStep({ workspaceId: wsId, executionId, stepIndex: idx, stepType: step.type, status: 'completed', output: { leadId: state.leadId, assigneeUserId: step.assigneeUserId }, durationMs: now() - stepStart });
        } else if (step.type === 'whatsapp_followup_task' && extraDeps.leads) {
          const accId = step.accountId || flow.account_id || state.accountId;
          if (!state.leadId || !accId) throw Error('leadId and WhatsApp accountId are required for whatsapp_followup_task.');
          const msg = String(step.message || '').replaceAll('{name}', state.leadName || 'there');
          const task = await extraDeps.leads.createWhatsAppFollowupTask(sysCtx, state.leadId, { accountId: accId, message: msg, runAt: now() + Number(step.delayMinutes || 0) * 60_000 });
          await recordStep({ workspaceId: wsId, executionId, stepIndex: idx, stepType: step.type, status: 'completed', output: { jobId: task.jobId }, durationMs: now() - stepStart });
        } else if (step.type === 'repurpose_linkedin_to_whatsapp' && extraDeps.contentStudio) {
          const rep = await extraDeps.contentStudio.repurposeLinkedInToWhatsApp(sysCtx, { postId: state.postId || '', text: state.text || '' });
          state.whatsappDraft = rep.message;
          if (step.accountId && step.to) {
            await crm.sendMessageInternal({ workspaceId: wsId, accountId: step.accountId, to: step.to, text: rep.message, isAuto: true, idempotencyKey: `cross:${executionId}:rep:${idx}` });
          }
          await recordStep({ workspaceId: wsId, executionId, stepIndex: idx, stepType: step.type, status: 'completed', output: { mode: rep.mode }, durationMs: now() - stepStart });
        } else if (step.type === 'linkedin_reply_comment' && extraDeps.linkedinEngagement) {
          if (!state.engagementId) throw Error('No LinkedIn engagementId available.');
          await extraDeps.linkedinEngagement.replyToEngagement(sysCtx, state.engagementId, step.text);
          await recordStep({ workspaceId: wsId, executionId, stepIndex: idx, stepType: step.type, status: 'completed', output: { engagementId: state.engagementId }, durationMs: now() - stepStart });
        } else if (step.type === 'webhook') {
          const r = await fetcher(step.url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000), headers: { 'content-type': 'application/json' }, body: JSON.stringify({ workspaceId: wsId, executionId, state }) });
          if (!r.ok) throw Error(`Webhook returned HTTP ${r.status}`);
          await recordStep({ workspaceId: wsId, executionId, stepIndex: idx, stepType: 'webhook', status: 'completed', output: { status: r.status }, durationMs: now() - stepStart });
        } else {
          await recordStep({ workspaceId: wsId, executionId, stepIndex: idx, stepType: step.type, status: 'skipped', output: { reason: 'Step unavailable or missing context' }, durationMs: now() - stepStart });
        }
        idx++;
        await db.query('UPDATE saas_automation_executions SET current_step_index = ?, state_json = ?, updated_at = ? WHERE id = ?', [idx, toDbJson(db, state), toDbTime(db, now()), executionId]);
      } catch (err) {
        const tsDb = toDbTime(db, now());
        await recordStep({ workspaceId: wsId, executionId, stepIndex: idx, stepType: step.type, status: 'failed', errorDetail: err.message, durationMs: now() - stepStart });
        await db.query("UPDATE saas_automation_executions SET status = 'failed', error_detail = ?, finished_at = ?, updated_at = ? WHERE id = ?", [String(err.message).slice(0, 300), tsDb, tsDb, executionId]);
        return { id: executionId, status: 'failed', error: err.message };
      }
    }
    const tsDb = toDbTime(db, now());
    await db.query("UPDATE saas_automation_executions SET status = 'completed', finished_at = ?, updated_at = ? WHERE id = ?", [tsDb, tsDb, executionId]);
    return { id: executionId, status: 'completed', state };
  }

  async function triggerCrossEvent({ workspaceId, eventKind, idempotencyKey = '', context = {} }) {
    const { rows: flows } = await db.query(
      "SELECT * FROM saas_automation_flows WHERE workspace_id = ? AND enabled = ? AND platform IN ('linkedin', 'cross_platform')",
      [workspaceId, toDbBool(db, true)]
    );
    const results = [];
    for (const flow of flows) {
      const tr = asJson(flow.trigger_json, {});
      if (tr.kind !== eventKind) continue;
      if (eventKind === 'crm_lead_stage_changed' && tr.stage && tr.stage !== context.stage) continue;
      const runKey = idempotencyKey ? `${flow.id}:${idempotencyKey}` : `${flow.id}:${randomUUID()}`;
      const { rows: dup } = await db.query('SELECT id FROM saas_automation_executions WHERE idempotency_key = ?', [runKey]);
      if (dup[0]) { results.push({ id: dup[0].id, duplicate: true }); continue; }

      const execId = 'exe_' + randomUUID().replace(/-/g, '').slice(0, 16);
      const tsDb = toDbTime(db, now());
      await db.query(
        `INSERT INTO saas_automation_executions(
           id, workspace_id, account_id, platform, linkedin_account_id, lead_id, post_id, idempotency_key,
           flow_id, flow_name, trigger_kind, status, current_step_index, state_json, started_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'running', 0, ?, ?, ?)`,
        [
          execId, workspaceId, flow.account_id || null, flow.platform || 'cross_platform',
          flow.linkedin_account_id || context.linkedinAccountId || null,
          context.leadId || null, context.postId || null, runKey,
          flow.id, flow.name, eventKind, toDbJson(db, context), tsDb, tsDb
        ]
      );
      if (extraDeps.billing) {
        await extraDeps.billing.chargeUsage({ workspaceId, provider: 'automation', category: 'cross_platform_run', idempotencyKey: `auto-run:${execId}`, referenceId: execId, detail: `Automation "${flow.name}"` }).catch(() => {});
      }
      results.push(await executeCrossSteps(execId, flow, { ...context }, 0));
    }
    return results;
  }

  async function runFlowManually(ctx, flowId, context = {}) {
    requirePermission(ctx, 'automations:manage');
    const wsId = ctx.workspace.id;
    const { rows } = await db.query('SELECT * FROM saas_automation_flows WHERE id = ? AND workspace_id = ?', [flowId, wsId]);
    const flow = rows[0];
    if (!flow) fail('Automation flow not found.', 404);
    const execId = 'exe_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const tsDb = toDbTime(db, now());
    await db.query(
      `INSERT INTO saas_automation_executions(id, workspace_id, account_id, platform, linkedin_account_id, lead_id, post_id, flow_id, flow_name, trigger_kind, status, current_step_index, state_json, started_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual', 'running', 0, ?, ?, ?)`,
      [execId, wsId, flow.account_id || null, flow.platform || 'cross_platform', flow.linkedin_account_id || null, context.leadId || null, context.postId || null, flow.id, flow.name, toDbJson(db, context), tsDb, tsDb]
    );
    return executeCrossSteps(execId, flow, { ...context }, 0);
  }

  async function resumeCrossExecution(executionId) {
    const { rows } = await db.query('SELECT * FROM saas_automation_executions WHERE id = ?', [executionId]);
    const ex = rows[0];
    if (!ex || ex.status !== 'waiting') return { skipped: true };
    const { rows: flws } = await db.query('SELECT * FROM saas_automation_flows WHERE id = ?', [ex.flow_id]);
    if (!flws[0]) return { skipped: 'flow_missing' };
    const st = asJson(ex.state_json, {});
    const flowObj = st._steps ? { ...flws[0], steps_json: JSON.stringify(st._steps) } : flws[0];
    await db.query("UPDATE saas_automation_executions SET status = 'running', updated_at = ? WHERE id = ?", [toDbTime(db, now()), executionId]);
    return executeCrossSteps(executionId, flowObj, st, Number(ex.current_step_index || 0));
  }

  return {
    listFlows,
    saveFlow,
    toggleFlow,
    deleteFlow,
    listExecutions,
    controlExecution,
    handleInboundForAutomations,
    advanceExecution,
    resumeWaitingExecution,
    processFollowupJob,
    triggerCrossEvent,
    runFlowManually,
    resumeCrossExecution
  };
}

// Instagram Comment Automations & DM Automation Rule Engine.
// Supports visual no-code rules:
// - Apply to: all_reels | all_posts | all_media | selected_media | all_dms
// - Triggers: any_comment | contains | exact | any_phrase | all_phrases (and DM triggers incl. question, story_reply, story_mention, referral, first_interaction)
// - Actions: public_reply, private_reply (7-day & 1-per-comment enforced), create_crm_lead, add_tag, assign_member, notify_owner, start_workflow
// Includes dry-run testCommentRule(), duplicate prevention (UNIQUE(rule_id, ig_comment_id)), oncePerUser, and per-rule stats.
import { randomUUID } from 'node:crypto';
import { fail } from '../security.mjs';
import { asBool, asJson, asMs, toDbBool, toDbJson, toDbTime } from '../db/index.mjs';
import { requirePermission } from '../auth.mjs';

const VALID_SCOPES = new Set(['all_reels', 'all_posts', 'all_media', 'selected_media', 'all_dms']);

function mapRule(r) {
  if (!r) return null;
  return {
    id: r.id, workspaceId: r.workspace_id, accountId: r.account_id, name: r.name,
    ruleType: r.rule_type || 'comment', enabled: asBool(r.enabled), scope: r.scope,
    selectedMediaIds: asJson(r.selected_media_ids_json, []),
    trigger: asJson(r.trigger_config_json, {}),
    conditions: asJson(r.conditions_json, {}),
    actions: asJson(r.actions_json, []),
    stats: {
      matched: Number(r.stats_matched || 0),
      succeeded: Number(r.stats_succeeded || 0),
      failed: Number(r.stats_failed || 0),
      leads: Number(r.stats_leads || 0)
    },
    createdAt: asMs(r.created_at), updatedAt: asMs(r.updated_at)
  };
}

export function matchTextTrigger(text, trigger = {}, excludedKeywords = []) {
  const clean = String(text || '').trim().toLowerCase();
  const excl = (Array.isArray(excludedKeywords) ? excludedKeywords : []).map(k => String(k).trim().toLowerCase()).filter(Boolean);
  if (excl.some(k => clean.includes(k))) return { matched: false, reason: 'Excluded keyword matched.' };

  const kind = trigger.matchType || trigger.kind || 'contains';
  const rawTerms = Array.isArray(trigger.keywords)
    ? trigger.keywords
    : (trigger.keyword ? String(trigger.keyword).split(',') : []);
  const terms = rawTerms.map(t => String(t).trim().toLowerCase()).filter(Boolean);

  if (kind === 'any_comment' || kind === 'inbound_dm' || kind === 'any') return { matched: true, reason: 'Matches any incoming message/comment.' };
  if (kind === 'question') return { matched: /\?/.test(clean) || /^(what|how|when|where|why|can|do|does|is|price|cost)\b/.test(clean), reason: 'Question detection.' };
  if (!terms.length) return { matched: false, reason: 'No trigger keywords configured.' };
  if (kind === 'exact' || kind === 'exact_phrase') {
    const hit = terms.some(t => clean === t);
    return { matched: hit, reason: hit ? 'Exact phrase matched.' : 'Did not match exact phrase.' };
  }
  if (kind === 'all_phrases') {
    const hit = terms.every(t => clean.includes(t));
    return { matched: hit, reason: hit ? 'All required phrases matched.' : 'Not all required phrases present.' };
  }
  // contains / any_phrase
  const hit = terms.some(t => clean.includes(t));
  return { matched: hit, reason: hit ? 'Keyword phrase matched.' : 'No keyword matched.' };
}

function inBusinessHours(cfg, timestampMs) {
  if (!cfg?.enabled) return true;
  const d = new Date(timestampMs);
  const hour = d.getUTCHours();
  const start = Number(cfg.startHour ?? 0);
  const end = Number(cfg.endHour ?? 24);
  if (start <= end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

export function createInstagramAutomationsService({ db, accounts, comments, messaging, leads, audit, events, onStartWorkflow = null, now = Date.now }) {
  async function listRules(ctx, { accountId = '', ruleType = '' } = {}) {
    requirePermission(ctx, 'automations:read');
    const where = ['workspace_id = ?'];
    const params = [ctx.workspace.id];
    if (accountId) { where.push('account_id = ?'); params.push(accountId); }
    if (ruleType) { where.push('rule_type = ?'); params.push(ruleType); }
    const { rows } = await db.query(`SELECT * FROM saas_instagram_comment_rules WHERE ${where.join(' AND ')} ORDER BY updated_at DESC`, params);
    return { rules: rows.map(mapRule) };
  }

  async function saveRule(ctx, input = {}) {
    requirePermission(ctx, 'automations:manage');
    const wsId = ctx.workspace.id;
    await accounts.requireAccount(wsId, input.accountId);
    const name = String(input.name || '').trim().slice(0, 100);
    if (!name) fail('Automation rule name is required.');
    const ruleType = input.ruleType === 'dm' ? 'dm' : 'comment';
    const scope = VALID_SCOPES.has(input.scope) ? input.scope : (ruleType === 'dm' ? 'all_dms' : 'all_reels');
    const selectedMediaIds = Array.isArray(input.selectedMediaIds) ? input.selectedMediaIds.map(String).filter(Boolean).slice(0, 50) : [];
    const trigger = input.trigger && typeof input.trigger === 'object' ? input.trigger : { matchType: 'contains', keywords: [] };
    const conditions = input.conditions && typeof input.conditions === 'object' ? input.conditions : {};
    const actions = Array.isArray(input.actions) ? input.actions.filter(a => a && a.type) : [];
    if (!actions.length) fail('Add at least one action.');
    const tsDb = toDbTime(db, now());

    if (input.id) {
      const { rowCount } = await db.query(
        `UPDATE saas_instagram_comment_rules
         SET name = ?, rule_type = ?, enabled = ?, scope = ?, selected_media_ids_json = ?,
             trigger_config_json = ?, conditions_json = ?, actions_json = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?`,
        [name, ruleType, toDbBool(db, input.enabled !== false), scope, toDbJson(db, selectedMediaIds), toDbJson(db, trigger), toDbJson(db, conditions), toDbJson(db, actions), tsDb, input.id, wsId]
      );
      if (!rowCount) fail('Instagram automation rule not found.', 404);
      const { rows } = await db.query('SELECT * FROM saas_instagram_comment_rules WHERE id = ?', [input.id]);
      return { rule: mapRule(rows[0]) };
    }
    const id = 'igr_' + randomUUID().replace(/-/g, '').slice(0, 16);
    await db.query(
      `INSERT INTO saas_instagram_comment_rules(
         id, workspace_id, account_id, name, rule_type, enabled, scope, selected_media_ids_json,
         trigger_config_json, conditions_json, actions_json, created_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, wsId, input.accountId, name, ruleType, toDbBool(db, input.enabled !== false), scope, toDbJson(db, selectedMediaIds), toDbJson(db, trigger), toDbJson(db, conditions), toDbJson(db, actions), ctx.user.id, tsDb, tsDb]
    );
    await audit.log({ workspaceId: wsId, actorUserId: ctx.user.id, eventType: 'instagram_rule_saved', resourceType: 'instagram_rule', resourceId: id, summary: `Saved Instagram ${ruleType} automation "${name}".` });
    const { rows } = await db.query('SELECT * FROM saas_instagram_comment_rules WHERE id = ?', [id]);
    return { rule: mapRule(rows[0]) };
  }

  async function toggleRule(ctx, ruleId, enabled) {
    requirePermission(ctx, 'automations:manage');
    const { rowCount } = await db.query('UPDATE saas_instagram_comment_rules SET enabled = ?, updated_at = ? WHERE id = ? AND workspace_id = ?', [toDbBool(db, enabled), toDbTime(db, now()), ruleId, ctx.workspace.id]);
    if (!rowCount) fail('Rule not found.', 404);
    return { ok: true, id: ruleId, enabled: Boolean(enabled) };
  }

  async function deleteRule(ctx, ruleId) {
    requirePermission(ctx, 'automations:manage');
    await db.query('DELETE FROM saas_instagram_comment_rules WHERE id = ? AND workspace_id = ?', [ruleId, ctx.workspace.id]);
    return { ok: true };
  }

  async function listRuleRuns(ctx, ruleId = '') {
    requirePermission(ctx, 'automations:read');
    const where = ['workspace_id = ?'];
    const params = [ctx.workspace.id];
    if (ruleId) { where.push('rule_id = ?'); params.push(ruleId); }
    const { rows } = await db.query(`SELECT * FROM saas_instagram_comment_rule_runs WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT 100`, params);
    return {
      runs: rows.map(r => ({
        id: r.id, ruleId: r.rule_id, accountId: r.account_id, igCommentId: r.ig_comment_id,
        fromIgId: r.from_ig_id, mediaId: r.media_id, status: r.status,
        actionsResult: asJson(r.actions_result_json, []), leadId: r.lead_id || null,
        errorDetail: r.error_detail || '', createdAt: asMs(r.created_at)
      }))
    };
  }

  function ruleMatchesMedia(rule, { mediaId = '', igMediaId = '', mediaProductType = 'FEED' }) {
    if (rule.scope === 'all_media') return true;
    if (rule.scope === 'all_reels') return String(mediaProductType).toUpperCase() === 'REELS';
    if (rule.scope === 'all_posts') return String(mediaProductType).toUpperCase() !== 'REELS';
    if (rule.scope === 'selected_media') {
      return rule.selectedMediaIds.includes(mediaId) || rule.selectedMediaIds.includes(igMediaId);
    }
    return false;
  }

  // Dry-run test mode (NEVER sends replies or modifies CRM).
  async function testCommentRule(ctx, { rule, sampleText = '', mediaId = '', igMediaId = '', mediaProductType = 'REELS' }) {
    requirePermission(ctx, 'automations:read');
    let spec = rule;
    if (typeof rule === 'string') {
      const { rows } = await db.query('SELECT * FROM saas_instagram_comment_rules WHERE id = ? AND workspace_id = ?', [rule, ctx.workspace.id]);
      if (!rows[0]) fail('Rule not found.', 404);
      spec = mapRule(rows[0]);
    }
    const scopeMatch = ruleMatchesMedia({ scope: spec.scope, selectedMediaIds: spec.selectedMediaIds || [] }, { mediaId, igMediaId, mediaProductType });
    const textMatch = matchTextTrigger(sampleText, spec.trigger || {}, spec.conditions?.excludedKeywords || []);
    const hoursOk = inBusinessHours(spec.conditions?.businessHours, now());
    const matched = scopeMatch && textMatch.matched && hoursOk;
    return {
      dryRun: true,
      matched,
      checks: {
        scopeMatch,
        textMatch: textMatch.matched,
        textReason: textMatch.reason,
        businessHoursOk: hoursOk
      },
      plannedActions: matched ? (spec.actions || []).map(a => ({ type: a.type, preview: a.text || a.tag || a.assigneeUserId || a.workflowId || '' })) : []
    };
  }

  // Executes matching Instagram Comment Automations with strict dedupe & 1-private-reply enforcement.
  async function evaluateIncomingComment({ workspaceId, comment }) {
    const { rows } = await db.query(
      "SELECT * FROM saas_instagram_comment_rules WHERE workspace_id = ? AND account_id = ? AND rule_type = 'comment' AND enabled = ?",
      [workspaceId, comment.accountId, toDbBool(db, true)]
    );
    const rules = rows.map(mapRule);
    const executed = [];
    const sysCtx = { user: { id: null }, workspace: { id: workspaceId }, role: 'admin' };

    for (const rule of rules) {
      if (!ruleMatchesMedia(rule, comment)) continue;
      const trig = matchTextTrigger(comment.text, rule.trigger, rule.conditions?.excludedKeywords || []);
      if (!trig.matched) continue;
      if (!inBusinessHours(rule.conditions?.businessHours, comment.commentedAt || now())) continue;

      // Duplicate prevention per (rule_id, ig_comment_id)
      const { rows: dup } = await db.query('SELECT id FROM saas_instagram_comment_rule_runs WHERE rule_id = ? AND ig_comment_id = ?', [rule.id, comment.igCommentId]);
      if (dup[0]) continue;

      // Optional oncePerUser check
      if (rule.conditions?.oncePerUser && comment.fromIgId) {
        const { rows: priorUser } = await db.query('SELECT id FROM saas_instagram_comment_rule_runs WHERE rule_id = ? AND from_ig_id = ? LIMIT 1', [rule.id, comment.fromIgId]);
        if (priorUser[0]) continue;
      }

      const actionsResult = [];
      let leadId = null;
      let anyFailed = false;
      const tagsToAdd = rule.actions.filter(a => a.type === 'add_tag' && a.tag).map(a => String(a.tag));
      const assignAction = rule.actions.find(a => a.type === 'assign_member' && a.assigneeUserId);

      for (const act of rule.actions) {
        try {
          if (act.type === 'public_reply' && act.text) {
            await comments.replyPublicly(sysCtx, comment.id, act.text, { isAuto: true, idempotencyKey: `igr:${rule.id}:${comment.igCommentId}:pub` });
            actionsResult.push({ type: 'public_reply', status: 'ok' });
          } else if (act.type === 'private_reply' && act.text) {
            await comments.sendPrivateReply(sysCtx, comment.id, act.text, { isAuto: true, idempotencyKey: `igr:${rule.id}:${comment.igCommentId}:priv` });
            actionsResult.push({ type: 'private_reply', status: 'ok' });
          } else if (act.type === 'create_crm_lead' && leads) {
            const lead = await leads.createLeadInternal(workspaceId, null, {
              fullName: comment.fromUsername || 'Instagram Lead',
              source: 'instagram_comment',
              sourceMediaId: comment.igMediaId,
              sourceCommentId: comment.igCommentId,
              igScopedId: comment.fromIgId,
              tags: [...new Set(['Instagram Lead', ...tagsToAdd])],
              assigneeUserId: assignAction?.assigneeUserId || null,
              notes: `Triggered by rule "${rule.name}" on comment: "${comment.text.slice(0, 240)}"`
            });
            leadId = lead.id;
            actionsResult.push({ type: 'create_crm_lead', status: 'ok', leadId });
          } else if (act.type === 'assign_member' && act.assigneeUserId) {
            await comments.updateComment(sysCtx, comment.id, { assigneeUserId: act.assigneeUserId });
            actionsResult.push({ type: 'assign_member', status: 'ok' });
          } else if (act.type === 'notify_owner') {
            events?.publish(workspaceId, 'instagram_rule_alert', { ruleId: rule.id, ruleName: rule.name, commentId: comment.id, username: comment.fromUsername });
            actionsResult.push({ type: 'notify_owner', status: 'ok' });
          } else if (act.type === 'start_workflow' && act.workflowId && onStartWorkflow) {
            await onStartWorkflow({ workspaceId, workflowId: act.workflowId, idempotencyKey: `igr-wf:${rule.id}:${comment.igCommentId}`, context: { platform: 'instagram', accountId: comment.accountId, commentId: comment.id, igMediaId: comment.igMediaId, text: comment.text, leadId } });
            actionsResult.push({ type: 'start_workflow', status: 'ok' });
          }
        } catch (err) {
          anyFailed = true;
          actionsResult.push({ type: act.type, status: 'failed', error: err.message });
        }
      }

      const runStatus = anyFailed ? (actionsResult.some(r => r.status === 'ok') ? 'partial' : 'failed') : 'completed';
      const runId = 'igrr_' + randomUUID().replace(/-/g, '').slice(0, 14);
      await db.query(
        `INSERT INTO saas_instagram_comment_rule_runs(id, workspace_id, rule_id, account_id, ig_comment_id, from_ig_id, media_id, status, actions_result_json, lead_id, error_detail, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [runId, workspaceId, rule.id, comment.accountId, comment.igCommentId, comment.fromIgId, comment.igMediaId, runStatus, toDbJson(db, actionsResult), leadId, anyFailed ? actionsResult.filter(r => r.status === 'failed').map(r => r.error).join('; ').slice(0, 300) : '', toDbTime(db, now())]
      );
      await db.query(
        `UPDATE saas_instagram_comment_rules
         SET stats_matched = stats_matched + 1, stats_succeeded = stats_succeeded + ?, stats_failed = stats_failed + ?, stats_leads = stats_leads + ?, updated_at = ?
         WHERE id = ?`,
        [runStatus === 'completed' ? 1 : 0, runStatus === 'failed' ? 1 : 0, leadId ? 1 : 0, toDbTime(db, now()), rule.id]
      );
      executed.push({ ruleId: rule.id, runId, status: runStatus, leadId, actionsResult });
    }
    return executed;
  }

  // Evaluates Instagram DM automation rules (honors humanTakeover & 24h window).
  async function evaluateInboundDm({ workspaceId, accountId, conversation, message, isFirstInteraction }) {
    if (conversation.humanTakeover) return [];
    const txt = String(message.text || '').trim();
    if (/^\W*(stop|unsubscribe)\W*$/i.test(txt)) {
      await db.query('UPDATE saas_instagram_conversations SET human_takeover = ? WHERE id = ?', [toDbBool(db, true), conversation.id]);
      return [{ stopped: true }];
    }

    const { rows } = await db.query(
      "SELECT * FROM saas_instagram_comment_rules WHERE workspace_id = ? AND account_id = ? AND rule_type = 'dm' AND enabled = ?",
      [workspaceId, accountId, toDbBool(db, true)]
    );
    const rules = rows.map(mapRule);
    const sysCtx = { user: { id: null }, workspace: { id: workspaceId }, role: 'admin' };
    const results = [];

    for (const rule of rules) {
      const tKind = rule.trigger?.kind || rule.trigger?.matchType || 'contains';
      let hit = false;
      if (tKind === 'first_interaction' || tKind === 'conversation_started') hit = Boolean(isFirstInteraction);
      else if (tKind === 'story_reply') hit = message.messageType === 'story_reply';
      else if (tKind === 'story_mention') hit = message.messageType === 'story_mention';
      else if (tKind === 'referral') hit = message.messageType === 'referral';
      else hit = matchTextTrigger(txt, rule.trigger, rule.conditions?.excludedKeywords || []).matched;
      if (!hit) continue;

      for (const act of rule.actions) {
        try {
          if (act.type === 'dm_reply' && act.text) {
            await messaging.sendDm(sysCtx, conversation.id, { text: act.text, quickReplies: act.quickReplies || [], isAuto: true, idempotencyKey: `ig-dm-rule:${rule.id}:${message.id}` });
          } else if (act.type === 'create_crm_lead' && leads) {
            await leads.createLeadInternal(workspaceId, null, {
              fullName: conversation.displayName || conversation.username || 'Instagram DM Lead',
              source: 'instagram_dm',
              igScopedId: conversation.igScopedId,
              tags: ['Instagram DM Lead', ...(act.tag ? [act.tag] : [])],
              notes: `DM trigger "${rule.name}": ${txt.slice(0, 240)}`
            });
          } else if (act.type === 'human_handoff') {
            await messaging.updateConversation(sysCtx, conversation.id, { humanTakeover: true, priority: 'high' });
          }
        } catch (err) {
          results.push({ ruleId: rule.id, action: act.type, error: err.message });
        }
      }
      await db.query('UPDATE saas_instagram_comment_rules SET stats_matched = stats_matched + 1, stats_succeeded = stats_succeeded + 1, updated_at = ? WHERE id = ?', [toDbTime(db, now()), rule.id]);
      results.push({ ruleId: rule.id, status: 'completed' });
    }
    return results;
  }

  return {
    listRules,
    saveRule,
    toggleRule,
    deleteRule,
    listRuleRuns,
    testCommentRule,
    evaluateIncomingComment,
    evaluateInboundDm
  };
}

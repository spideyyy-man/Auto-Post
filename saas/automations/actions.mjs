// Unified Automation Studio action dispatcher.
// Supports send_message, reply_comment, send_private_reply, publish_content, create_lead,
// update_lead, assign_member, add_tag, create_task, notify, start_workflow, wait, branch, stop.
// Strictly preserves platform policy checks (24h window, 7-day private reply, no HUMAN_AGENT bots).
import { evaluateStudioConditions } from './conditions.mjs';

export const ACTION_TYPES = [
  'send_message',
  'reply_comment',
  'send_private_reply',
  'publish_content',
  'create_lead',
  'update_lead',
  'assign_member',
  'add_tag',
  'create_task',
  'notify',
  'start_workflow',
  'wait',
  'branch',
  'stop'
];

export function createStudioActionExecutor({
  crm,
  leads,
  instagramComments,
  instagramMessaging,
  instagramPublishing,
  linkedinPublishing,
  linkedinEngagement,
  events,
  audit,
  onStartChildWorkflow = null,
  now = Date.now
}) {
  async function executeAction({ workspaceId, run, action, stepIndex }) {
    const ctx = run.context || {};
    const sysCtx = { user: { id: null }, workspace: { id: workspaceId }, role: 'admin' };
    const type = String(action?.type || '');
    const idemp = `studio:${run.id}:${stepIndex}:${type}`;

    if (type === 'stop') return { status: 'completed', stop: true, output: { reason: action.reason || 'Stop action reached.' } };

    if (type === 'wait') {
      const secs = Math.max(1, Math.min(30 * 86_400, Number(action.seconds ?? (Number(action.minutes || 0) * 60) ?? 60)));
      return { status: 'waiting', waitMs: secs * 1000, output: { waitSeconds: secs } };
    }

    if (type === 'branch') {
      const condRes = evaluateStudioConditions(action.conditions || [], ctx, { combinator: action.combinator || 'all', nowMs: now() });
      const chosen = condRes.matched ? (Array.isArray(action.yes) ? action.yes : []) : (Array.isArray(action.no) ? action.no : []);
      const subOutputs = [];
      for (let i = 0; i < chosen.length; i++) {
        const sub = await executeAction({ workspaceId, run, action: chosen[i], stepIndex: `${stepIndex}.${i}` });
        subOutputs.push({ type: chosen[i].type, ...sub });
        if (sub.stop) return { status: 'completed', stop: true, output: { branch: condRes.matched ? 'yes' : 'no', subOutputs } };
      }
      return { status: 'completed', output: { branch: condRes.matched ? 'yes' : 'no', subOutputs } };
    }

    if (type === 'send_message') {
      const targetPlatform = action.platform || ctx.platform || 'whatsapp';
      const text = String(action.text || '').trim();
      if (!text) return { status: 'skipped', output: { reason: 'Empty message text.' } };
      if (targetPlatform === 'instagram' && instagramMessaging && ctx.igConversationId) {
        const out = await instagramMessaging.sendDm(sysCtx, ctx.igConversationId, { text, isAuto: true, idempotencyKey: idemp });
        return { status: 'completed', output: { platform: 'instagram', messageId: out.messageId } };
      }
      if (crm && (ctx.conversationId || (ctx.accountId && ctx.to))) {
        const out = await crm.sendMessageInternal({
          workspaceId,
          accountId: action.accountId || ctx.accountId,
          conversationId: ctx.conversationId || null,
          to: ctx.to || '',
          text,
          isAuto: true,
          idempotencyKey: idemp
        });
        return { status: 'completed', output: { platform: 'whatsapp', messageId: out.messageId } };
      }
      return { status: 'skipped', output: { reason: `No eligible ${targetPlatform} conversation context for send_message.` } };
    }

    if (type === 'reply_comment') {
      const text = String(action.text || '').trim();
      if (!text) return { status: 'skipped', output: { reason: 'Empty reply text.' } };
      if ((action.platform || ctx.platform) === 'linkedin' && linkedinEngagement && ctx.engagementId) {
        await linkedinEngagement.replyToEngagement(sysCtx, ctx.engagementId, text);
        return { status: 'completed', output: { platform: 'linkedin', engagementId: ctx.engagementId } };
      }
      if (instagramComments && ctx.commentId) {
        const out = await instagramComments.replyPublicly(sysCtx, ctx.commentId, text, { isAuto: true, idempotencyKey: idemp });
        return { status: 'completed', output: { platform: 'instagram', replyId: out.replyId } };
      }
      return { status: 'skipped', output: { reason: 'No comment context available.' } };
    }

    if (type === 'send_private_reply') {
      const text = String(action.text || '').trim();
      if (!text || !instagramComments || !ctx.commentId) {
        return { status: 'skipped', output: { reason: 'No Instagram comment context for private reply.' } };
      }
      const out = await instagramComments.sendPrivateReply(sysCtx, ctx.commentId, text, { isAuto: true, idempotencyKey: idemp });
      return { status: 'completed', output: { platform: 'instagram', messageId: out.messageId } };
    }

    if (type === 'publish_content') {
      if ((action.platform || ctx.platform) === 'instagram' && instagramPublishing && (action.postId || ctx.postId)) {
        const out = await instagramPublishing.executePublishJob({ workspaceId, postId: action.postId || ctx.postId });
        return { status: out.failed ? 'failed' : 'completed', output: out, error: out.error || '' };
      }
      if (linkedinPublishing && (action.postId || ctx.postId)) {
        const out = await linkedinPublishing.executePublishJob({ workspaceId, postId: action.postId || ctx.postId });
        return { status: out.failed ? 'failed' : 'completed', output: out, error: out.error || '' };
      }
      return { status: 'skipped', output: { reason: 'No postId to publish.' } };
    }

    if (type === 'create_lead') {
      if (!leads) return { status: 'skipped', output: { reason: 'Leads service unavailable.' } };
      const lead = await leads.createLeadInternal(workspaceId, null, {
        fullName: action.fullName || ctx.fromUsername || ctx.leadName || ctx.name || 'Automation Lead',
        email: action.email || ctx.email || '',
        phoneNumber: action.phoneNumber || ctx.phoneNumber || ctx.to || '',
        source: action.source || (ctx.platform === 'instagram' ? 'instagram_comment' : ctx.platform === 'linkedin' ? 'linkedin_engagement' : 'automation'),
        sourceMediaId: ctx.igMediaId || '',
        sourceCommentId: ctx.igCommentId || '',
        igScopedId: ctx.igScopedId || ctx.fromIgId || '',
        tags: Array.isArray(action.tags) ? action.tags : (action.tag ? [action.tag] : ['Automation Lead']),
        assigneeUserId: action.assigneeUserId || null,
        notes: action.notes || `Created by Automation Studio workflow (${run.workflowId}).`
      });
      ctx.leadId = lead.id;
      return { status: 'completed', output: { leadId: lead.id } };
    }

    if (type === 'update_lead') {
      if (!leads || !ctx.leadId) return { status: 'skipped', output: { reason: 'No leadId in run context.' } };
      const patch = {};
      if (action.stage) patch.stage = action.stage;
      if (action.assigneeUserId) patch.assigneeUserId = action.assigneeUserId;
      if (action.tags) patch.tags = action.tags;
      const out = await leads.updateLead(sysCtx, ctx.leadId, patch);
      return { status: 'completed', output: { leadId: out.lead.id, stage: out.lead.stage } };
    }

    if (type === 'assign_member') {
      const uid = action.assigneeUserId || action.userId;
      if (!uid) return { status: 'skipped', output: { reason: 'No assigneeUserId configured.' } };
      if (ctx.leadId && leads) await leads.updateLead(sysCtx, ctx.leadId, { assigneeUserId: uid });
      if (ctx.commentId && instagramComments) await instagramComments.updateComment(sysCtx, ctx.commentId, { assigneeUserId: uid });
      if (ctx.conversationId && crm) await crm.updateConversation(sysCtx, ctx.conversationId, { assigneeUserId: uid });
      return { status: 'completed', output: { assigneeUserId: uid } };
    }

    if (type === 'add_tag') {
      const tag = String(action.tag || '').trim();
      if (!tag) return { status: 'skipped', output: { reason: 'No tag specified.' } };
      if (ctx.leadId && leads) {
        const cur = await leads.getLead(sysCtx, ctx.leadId);
        const merged = [...new Set([...(cur.lead.tags || []), tag])];
        await leads.updateLead(sysCtx, ctx.leadId, { tags: merged });
      }
      if (ctx.contactId && crm) {
        const existingTags = crm.getContactTags ? (await crm.getContactTags(workspaceId, ctx.contactId)).map(t => t.name) : [];
        await crm.setContactTags(sysCtx, ctx.contactId, [...new Set([...existingTags, tag])]);
      }
      ctx.tags = [...new Set([...(Array.isArray(ctx.tags) ? ctx.tags : []), tag])];
      return { status: 'completed', output: { tag } };
    }

    if (type === 'create_task') {
      const summary = String(action.summary || 'Automation follow-up task').slice(0, 300);
      if (ctx.leadId && leads) {
        await leads.addLeadNote(sysCtx, ctx.leadId, `[TASK] ${summary}`);
      }
      events?.publish(workspaceId, 'studio_task_created', { workflowId: run.workflowId, runId: run.id, leadId: ctx.leadId || null, summary });
      await audit?.log({ workspaceId, eventType: 'studio_task_created', resourceType: 'unified_workflow', resourceId: run.workflowId, summary });
      return { status: 'completed', output: { summary } };
    }

    if (type === 'notify') {
      const message = String(action.message || `Workflow ${run.workflowId} fired.`).slice(0, 300);
      events?.publish(workspaceId, 'studio_notification', { workflowId: run.workflowId, runId: run.id, message });
      await audit?.log({ workspaceId, eventType: 'studio_notification', resourceType: 'unified_workflow', resourceId: run.workflowId, summary: message });
      return { status: 'completed', output: { message } };
    }

    if (type === 'start_workflow') {
      if (!action.workflowId || !onStartChildWorkflow) return { status: 'skipped', output: { reason: 'No target workflowId.' } };
      const res = await onStartChildWorkflow({
        workspaceId,
        workflowId: action.workflowId,
        triggerType: 'system.workflow_chain',
        idempotencyKey: `chain:${run.id}:${stepIndex}:${action.workflowId}`,
        context: { ...ctx },
        depth: Number(run.depth || 0) + 1,
        visited: Array.isArray(run.visited) ? [...run.visited] : [run.workflowId]
      });
      return { status: res.loopBlocked ? 'skipped' : 'completed', output: res };
    }

    return { status: 'skipped', output: { reason: `Unknown action type: ${type}` } };
  }

  return { executeAction };
}

// Official Instagram Messaging API (DMs, Quick Replies <=13/20chars, Generic Template, Story replies/mentions).
// Strictly enforces Meta 24-hour standard messaging window and restricts HUMAN_AGENT tag to manual human replies ONLY (<=7 days).
import { randomUUID } from 'node:crypto';
import { fail } from '../security.mjs';
import { asBool, asJson, asMs, toDbBool, toDbJson, toDbTime } from '../db/index.mjs';
import { requirePermission } from '../auth.mjs';
import { assertInstagramCapability } from './accounts.mjs';

const WINDOW_24H_MS = 24 * 60 * 60 * 1000;
const WINDOW_7D_MS = 7 * 24 * 60 * 60 * 1000;

function mapConversation(r) {
  if (!r) return null;
  return {
    id: r.id, workspaceId: r.workspace_id, accountId: r.account_id, igScopedId: r.ig_scoped_id,
    username: r.username || '', displayName: r.display_name || r.username || r.ig_scoped_id,
    status: r.status || 'open', priority: r.priority || 'normal', assigneeUserId: r.assignee_user_id || null,
    humanTakeover: asBool(r.human_takeover), automationState: asJson(r.automation_state_json, {}),
    tags: asJson(r.tags_json, []), unreadCount: Number(r.unread_count || 0),
    lastMessagePreview: r.last_message_preview || '', lastInboundAt: asMs(r.last_inbound_at),
    lastMessageAt: asMs(r.last_message_at), createdAt: asMs(r.created_at), updatedAt: asMs(r.updated_at)
  };
}

export function validateQuickReplies(quickReplies = []) {
  if (!Array.isArray(quickReplies) || !quickReplies.length) return [];
  if (quickReplies.length > 13) fail('Instagram allows at most 13 quick replies per message.');
  return quickReplies.map((q, i) => {
    const title = String(q?.title || '').trim();
    if (!title || title.length > 20) fail(`Quick reply ${i + 1} title must be 1 to 20 characters.`);
    return { content_type: 'text', title, payload: String(q?.payload || `qr_${i + 1}`).slice(0, 1000) };
  });
}

export function createInstagramMessagingService({ db, accounts, billing, audit, events, onInboundDm = null, now = Date.now }) {
  async function requireConversation(workspaceId, convId) {
    const { rows } = await db.query('SELECT * FROM saas_instagram_conversations WHERE id = ? AND workspace_id = ?', [convId, workspaceId]);
    if (!rows[0]) fail('Instagram conversation not found.', 404);
    return mapConversation(rows[0]);
  }

  async function ensureConversation(workspaceId, accountId, igScopedId, { username = '', displayName = '' } = {}) {
    const { rows } = await db.query('SELECT * FROM saas_instagram_conversations WHERE account_id = ? AND ig_scoped_id = ?', [accountId, String(igScopedId)]);
    if (rows[0]) return { isNew: false, conversation: mapConversation(rows[0]) };
    const id = 'igv_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const tsDb = toDbTime(db, now());
    await db.query(
      `INSERT INTO saas_instagram_conversations(id, workspace_id, account_id, ig_scoped_id, username, display_name, status, priority, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'open', 'normal', ?, ?)`,
      [id, workspaceId, accountId, String(igScopedId), username, displayName || username || String(igScopedId), tsDb, tsDb]
    );
    return { isNew: true, conversation: await requireConversation(workspaceId, id) };
  }

  async function ingestInboundDm({ workspaceId, accountId, igScopedId, igMessageId = '', messageType = 'text', text = '', payload = {}, username = '', at = now() }) {
    if (igMessageId) {
      const { rows: dup } = await db.query('SELECT id FROM saas_instagram_messages WHERE account_id = ? AND ig_message_id = ?', [accountId, igMessageId]);
      if (dup[0]) return { duplicate: true };
    }
    const { isNew, conversation } = await ensureConversation(workspaceId, accountId, igScopedId, { username });
    const msgId = 'igm_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const tsDb = toDbTime(db, at);
    await db.query(
      `INSERT INTO saas_instagram_messages(id, workspace_id, account_id, conversation_id, ig_message_id, direction, message_type, body, payload_json, human_agent_tag, is_auto, status, sent_at, created_at)
       VALUES (?, ?, ?, ?, ?, 'in', ?, ?, ?, ?, ?, 'received', ?, ?)`,
      [msgId, workspaceId, accountId, conversation.id, igMessageId, messageType, String(text || '').slice(0, 2000), toDbJson(db, payload || {}), toDbBool(db, false), toDbBool(db, false), tsDb, tsDb]
    );
    await db.query(
      'UPDATE saas_instagram_conversations SET unread_count = unread_count + 1, last_message_preview = ?, last_inbound_at = ?, last_message_at = ?, updated_at = ? WHERE id = ?',
      [String(text || `[${messageType}]`).slice(0, 160), tsDb, tsDb, tsDb, conversation.id]
    );
    events?.publish(workspaceId, 'instagram_dm', { conversationId: conversation.id, accountId, messageType });
    const refreshed = await requireConversation(workspaceId, conversation.id);
    if (onInboundDm) {
      await onInboundDm({ workspaceId, accountId, conversation: refreshed, message: { id: msgId, messageType, text, payload, at }, isFirstInteraction: isNew }).catch(() => {});
    }
    return { duplicate: false, isFirstInteraction: isNew, conversation: refreshed, messageId: msgId };
  }

  async function sendDm(ctx, conversationId, { text = '', quickReplies = [], genericTemplate = null, humanAgent = false, isAuto = false, idempotencyKey = '' } = {}) {
    if (!isAuto) requirePermission(ctx, 'crm:reply');
    const wsId = ctx.workspace.id;
    const conv = await requireConversation(wsId, conversationId);
    const acc = await accounts.requireAccount(wsId, conv.accountId);
    assertInstagramCapability(acc, 'canManageMessages');

    // Enforce Meta 24-hour standard messaging window and human-only HUMAN_AGENT rule.
    if (humanAgent && isAuto) {
      fail('Meta strictly forbids using the HUMAN_AGENT tag for automated messages.', 400);
    }
    const lastIn = conv.lastInboundAt || 0;
    const elapsed = now() - lastIn;
    if (!lastIn) fail('Cannot initiate an unsolicited Instagram DM. Wait for an inbound message or send an eligible comment private reply.', 400);
    if (elapsed > WINDOW_24H_MS) {
      if (!humanAgent) fail('Instagram 24-hour messaging window has expired. Only a manual human agent reply (within 7 days) is permitted.', 400);
      if (elapsed > WINDOW_7D_MS) fail('Instagram 7-day HUMAN_AGENT reply window has also expired.', 400);
    }

    const qrs = validateQuickReplies(quickReplies);
    const messagePayload = genericTemplate
      ? { attachment: { type: 'template', payload: { template_type: 'generic', elements: genericTemplate.slice(0, 10) } } }
      : { text: String(text || '').trim(), ...(qrs.length ? { quick_replies: qrs } : {}) };
    if (!genericTemplate && !messagePayload.text) fail('DM message text is required.');

    const body = {
      recipient: { id: conv.igScopedId },
      message: messagePayload,
      messaging_type: humanAgent ? 'MESSAGE_TAG' : 'RESPONSE',
      ...(humanAgent ? { tag: 'HUMAN_AGENT' } : {})
    };

    const endpointOwner = acc.authMode === 'facebook_login' && acc.fbPageId ? acc.fbPageId : acc.igUserId;
    const chargeKey = idempotencyKey || `ig-dm:${conv.id}:${randomUUID()}`;
    const charge = billing ? await billing.chargeUsage({ workspaceId: wsId, provider: 'instagram', category: 'dm_reply', idempotencyKey: chargeKey, referenceId: conv.id, detail: `IG DM reply (@${acc.username})` }) : { charged: 0 };
    const res = await accounts.igGraphFetch({ workspaceId: wsId, accountId: acc.id, method: 'POST', path: `/${encodeURIComponent(endpointOwner)}/messages`, body });
    if (!res.ok) {
      if (billing && charge.charged > 0) await billing.refundUsage({ workspaceId: wsId, idempotencyKey: chargeKey, credits: charge.charged, reason: res.error }).catch(() => {});
      fail(res.error || 'Instagram rejected DM.', res.status >= 400 && res.status < 500 ? 400 : 502);
    }

    const tsDb = toDbTime(db, now());
    const msgId = 'igm_' + randomUUID().replace(/-/g, '').slice(0, 16);
    await db.query(
      `INSERT INTO saas_instagram_messages(id, workspace_id, account_id, conversation_id, ig_message_id, direction, message_type, body, payload_json, human_agent_tag, is_auto, status, sent_at, created_at)
       VALUES (?, ?, ?, ?, ?, 'out', ?, ?, ?, ?, ?, 'sent', ?, ?)`,
      [msgId, wsId, acc.id, conv.id, String(res.json?.message_id || ''), genericTemplate ? 'template' : 'text', String(text || '[Template]').slice(0, 2000), toDbJson(db, messagePayload), toDbBool(db, humanAgent), toDbBool(db, isAuto), tsDb, tsDb]
    );
    await db.query(
      'UPDATE saas_instagram_conversations SET last_message_preview = ?, last_message_at = ?, human_takeover = ?, updated_at = ? WHERE id = ?',
      [String(text || '[Template]').slice(0, 160), tsDb, toDbBool(db, isAuto ? conv.humanTakeover : true), tsDb, conv.id]
    );
    await audit.log({ workspaceId: wsId, actorUserId: ctx.user?.id || null, eventType: 'instagram_dm_sent', resourceType: 'instagram_conversation', resourceId: conv.id, summary: `Sent Instagram DM (${humanAgent ? 'HUMAN_AGENT' : isAuto ? 'auto' : 'manual'}).` });
    return { ok: true, messageId: res.json?.message_id || msgId, conversation: await requireConversation(wsId, conv.id) };
  }

  async function listConversations(ctx, { accountId = '', status = '', search = '', unreadOnly = false } = {}) {
    requirePermission(ctx, 'crm:read');
    const where = ['workspace_id = ?'];
    const params = [ctx.workspace.id];
    if (accountId) { where.push('account_id = ?'); params.push(accountId); }
    if (status) { where.push('status = ?'); params.push(status); }
    if (unreadOnly) where.push('unread_count > 0');
    const { rows } = await db.query(`SELECT * FROM saas_instagram_conversations WHERE ${where.join(' AND ')} ORDER BY coalesce(last_message_at, updated_at) DESC LIMIT 150`, params);
    const q = String(search || '').trim().toLowerCase();
    return { conversations: rows.map(mapConversation).filter(c => !q || `${c.displayName} ${c.username} ${c.lastMessagePreview}`.toLowerCase().includes(q)) };
  }

  async function getConversation(ctx, convId, { markRead = true } = {}) {
    requirePermission(ctx, 'crm:read');
    const conv = await requireConversation(ctx.workspace.id, convId);
    if (markRead && conv.unreadCount > 0) {
      await db.query('UPDATE saas_instagram_conversations SET unread_count = 0 WHERE id = ?', [convId]);
      conv.unreadCount = 0;
    }
    const [{ rows: msgs }, { rows: notes }] = await Promise.all([
      db.query('SELECT * FROM saas_instagram_messages WHERE conversation_id = ? ORDER BY sent_at ASC LIMIT 200', [convId]),
      db.query("SELECT id, body, author_user_id AS authorUserId, created_at AS createdAt FROM saas_inbox_notes WHERE workspace_id = ? AND channel = 'instagram_dm' AND item_id = ? ORDER BY created_at ASC", [ctx.workspace.id, convId])
    ]);
    return {
      conversation: conv,
      messages: msgs.map(m => ({ id: m.id, direction: m.direction, messageType: m.message_type, body: m.body, isAuto: asBool(m.is_auto), humanAgentTag: asBool(m.human_agent_tag), createdAt: asMs(m.sent_at) })),
      notes: notes.map(n => ({ ...n, createdAt: asMs(n.createdAt ?? n.createdat) }))
    };
  }

  async function updateConversation(ctx, convId, patch = {}) {
    requirePermission(ctx, 'crm:reply');
    const wsId = ctx.workspace.id;
    const conv = await requireConversation(wsId, convId);
    if (patch.assigneeUserId) {
      const { rows: m } = await db.query("SELECT user_id FROM saas_workspace_members WHERE workspace_id = ? AND user_id = ? AND status = 'active'", [wsId, patch.assigneeUserId]);
      if (!m[0]) fail('Assigned teammate is not in this workspace.', 400);
    }
    await db.query(
      'UPDATE saas_instagram_conversations SET status = ?, priority = ?, assignee_user_id = ?, human_takeover = ?, updated_at = ? WHERE id = ? AND workspace_id = ?',
      [
        ['open', 'pending', 'resolved', 'snoozed'].includes(patch.status) ? patch.status : conv.status,
        ['low', 'normal', 'high', 'urgent'].includes(patch.priority) ? patch.priority : conv.priority,
        patch.assigneeUserId === '' || patch.assigneeUserId === null ? null : (patch.assigneeUserId ?? conv.assigneeUserId),
        toDbBool(db, patch.humanTakeover !== undefined ? patch.humanTakeover : conv.humanTakeover),
        toDbTime(db, now()), convId, wsId
      ]
    );
    return { conversation: await requireConversation(wsId, convId) };
  }

  return { requireConversation, ensureConversation, ingestInboundDm, sendDm, listConversations, getConversation, updateConversation };
}

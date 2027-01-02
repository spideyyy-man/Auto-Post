// Unified Inbox merging WhatsApp conversations, Instagram DMs, Instagram Comments, and supported LinkedIn engagements.
// Preserves team assignments, internal notes, human takeover, priority/status, safe CRM lead lookup, and honest API notices.
import { randomUUID } from 'node:crypto';
import { fail } from './security.mjs';
import { asMs, toDbTime } from './db/index.mjs';
import { requirePermission } from './auth.mjs';
import { LINKEDIN_MESSAGING_LIMITATION } from './linkedin/permissions.mjs';

export function createUnifiedInboxService({ db, crm, linkedinEngagement, instagramComments = null, instagramMessaging = null, now = Date.now }) {
  // Strictly identifier-based lead lookup for phone / igScopedId; optional exactUniqueName is
  // read-only display enrichment ONLY when exactly 1 row matches (never guesses on ambiguity, never used for dedupe).
  async function findMatchingLead(workspaceId, { phone = '', igScopedId = '', exactUniqueName = '' } = {}) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (digits.length >= 7) {
      const { rows } = await db.query(
        'SELECT id, full_name AS fullName, company, stage, value_estimate AS valueEstimate FROM saas_crm_leads WHERE workspace_id = ? AND phone_number LIKE ? LIMIT 1',
        [workspaceId, `%${digits.slice(-8)}`]
      );
      if (rows[0]) return rows[0];
    }
    if (igScopedId) {
      const { rows } = await db.query(
        'SELECT id, full_name AS fullName, company, stage, value_estimate AS valueEstimate FROM saas_crm_leads WHERE workspace_id = ? AND ig_scoped_id = ? LIMIT 1',
        [workspaceId, String(igScopedId)]
      );
      if (rows[0]) return rows[0];
    }
    const cleanName = String(exactUniqueName || '').trim();
    if (cleanName.length >= 3) {
      const { rows } = await db.query(
        'SELECT id, full_name AS fullName, company, stage, value_estimate AS valueEstimate FROM saas_crm_leads WHERE workspace_id = ? AND lower(full_name) = lower(?) LIMIT 2',
        [workspaceId, cleanName]
      );
      if (rows.length === 1) return { ...rows[0], matchConfidence: 'unique_name' };
    }
    return null;
  }

  async function listItems(ctx, { channel = 'all', status = '', priority = '', assigneeId = '', search = '', unreadOnly = false } = {}) {
    requirePermission(ctx, 'crm:read');
    const items = [];

    if (channel === 'all' || channel === 'whatsapp') {
      const wa = await crm.listConversations(ctx, { status, assigneeId, search, unreadOnly });
      for (const c of wa.conversations || []) {
        items.push({
          id: c.id,
          channel: 'whatsapp',
          interactionKind: 'dm',
          itemType: 'conversation',
          accountId: c.accountId,
          title: c.name || c.phoneNumber || 'WhatsApp Contact',
          subtitle: c.phoneNumber || '',
          preview: c.lastMessagePreview || '',
          status: c.status || 'open',
          priority: c.needsHuman ? 'high' : 'normal',
          unreadCount: Number(c.unreadCount || 0),
          assigneeUserId: c.assigneeUserId || null,
          humanTakeover: Boolean(c.automationPausedUntil && c.automationPausedUntil > now()),
          tags: (c.tags || []).map(t => t.name || t),
          lastActivityAt: c.lastMessageAt || c.updatedAt || 0,
          canReply: true
        });
      }
    }

    if ((channel === 'all' || channel === 'instagram_dm') && instagramMessaging) {
      const igDms = await instagramMessaging.listConversations(ctx, { status, search, unreadOnly });
      for (const c of igDms.conversations || []) {
        if (assigneeId && c.assigneeUserId !== assigneeId) continue;
        if (priority && c.priority !== priority) continue;
        items.push({
          id: c.id,
          channel: 'instagram_dm',
          interactionKind: 'dm',
          itemType: 'dm',
          accountId: c.accountId,
          title: c.displayName || c.username || 'Instagram DM',
          subtitle: c.username ? `@${c.username}` : 'Instagram DM',
          preview: c.lastMessagePreview || '',
          status: c.status || 'open',
          priority: c.priority || 'normal',
          unreadCount: Number(c.unreadCount || 0),
          assigneeUserId: c.assigneeUserId || null,
          humanTakeover: Boolean(c.humanTakeover),
          tags: c.tags || [],
          lastActivityAt: c.lastMessageAt || c.updatedAt || 0,
          canReply: true
        });
      }
    }

    if ((channel === 'all' || channel === 'instagram_comment') && instagramComments) {
      const igCmts = await instagramComments.listComments(ctx, { status, unansweredOnly: unreadOnly, search });
      for (const c of igCmts.comments || []) {
        if (assigneeId && c.assigneeUserId !== assigneeId) continue;
        if (priority && c.priority !== priority) continue;
        items.push({
          id: c.id,
          channel: 'instagram_comment',
          interactionKind: 'comment',
          itemType: 'comment',
          accountId: c.accountId,
          title: c.fromUsername ? `@${c.fromUsername}` : 'Instagram comment',
          subtitle: `IG ${c.mediaProductType === 'REELS' ? 'Reel' : 'Post'} comment`,
          preview: c.text || '',
          status: c.status || 'open',
          priority: c.priority || 'normal',
          unreadCount: (!c.publicReplyText && !c.privateReplySent) ? 1 : 0,
          assigneeUserId: c.assigneeUserId || null,
          humanTakeover: false,
          tags: c.privateReplySent ? ['private_replied'] : [],
          lastActivityAt: c.commentedAt || c.updatedAt || 0,
          canReply: true
        });
      }
    }

    if (channel === 'all' || channel === 'linkedin') {
      const li = await linkedinEngagement.listEngagements(ctx, { status, priority, assigneeId, search });
      for (const e of li.engagements || []) {
        if (unreadOnly && e.status !== 'open') continue;
        items.push({
          id: e.id,
          channel: 'linkedin',
          interactionKind: 'comment',
          itemType: e.eventType,
          accountId: e.accountId,
          title: e.actorName || 'LinkedIn member',
          subtitle: `LinkedIn ${e.eventType}`,
          preview: e.body || '',
          status: e.status || 'open',
          priority: e.priority || 'normal',
          unreadCount: e.status === 'open' ? 1 : 0,
          assigneeUserId: e.assigneeUserId || null,
          humanTakeover: false,
          tags: [e.eventType],
          lastActivityAt: e.occurredAt || e.updatedAt || 0,
          canReply: e.eventType === 'comment'
        });
      }
    }

    items.sort((a, b) => Number(b.lastActivityAt || 0) - Number(a.lastActivityAt || 0));
    return {
      items: items.slice(0, 200),
      limitations: {
        linkedinMessaging: { supported: false, reason: LINKEDIN_MESSAGING_LIMITATION },
        instagramMessaging: { supported: true, reason: '24-hour standard window; HUMAN_AGENT tag is strictly manual human replies only (<= 7 days).' },
        instagramPrivateReply: { supported: true, reason: '7-day window and strictly 1 private reply per comment (750/hr per account).' }
      }
    };
  }

  async function getItem(ctx, channel, id) {
    requirePermission(ctx, 'crm:read');
    const wsId = ctx.workspace.id;
    if (channel === 'whatsapp') {
      const data = await crm.getConversation(ctx, id);
      const lead = await findMatchingLead(wsId, { phone: data.conversation.phoneNumber });
      return {
        channel: 'whatsapp',
        interactionKind: 'dm',
        item: data.conversation,
        messages: data.messages,
        notes: data.notes,
        lead,
        limitations: null
      };
    }
    if (channel === 'instagram_dm' && instagramMessaging) {
      const data = await instagramMessaging.getConversation(ctx, id);
      const lead = await findMatchingLead(wsId, { igScopedId: data.conversation.igScopedId });
      return {
        channel: 'instagram_dm',
        interactionKind: 'dm',
        item: data.conversation,
        messages: data.messages,
        notes: data.notes,
        lead,
        limitations: { window: '24-hour standard reply window; HUMAN_AGENT requires manual reply.' }
      };
    }
    if (channel === 'instagram_comment' && instagramComments) {
      const c = await instagramComments.requireComment(wsId, id);
      const [{ rows: noteRows }, lead] = await Promise.all([
        db.query(
          `SELECT n.id, n.body, n.author_user_id AS authorUserId, u.full_name AS authorName, n.created_at AS createdAt
           FROM saas_inbox_notes n LEFT JOIN saas_users u ON u.id = n.author_user_id
           WHERE n.workspace_id = ? AND n.channel = 'instagram_comment' AND n.item_id = ? ORDER BY n.created_at ASC`,
          [wsId, id]
        ),
        findMatchingLead(wsId, { igScopedId: c.fromIgId })
      ]);
      return {
        channel: 'instagram_comment',
        interactionKind: 'comment',
        item: c,
        messages: [
          { id: c.id, direction: 'in', body: c.text, createdAt: c.commentedAt, author: c.fromUsername },
          ...(c.publicReplyText ? [{ id: c.id + '_pub', direction: 'out', body: `[Public reply] ${c.publicReplyText}`, createdAt: c.publicRepliedAt || c.updatedAt, author: 'Account' }] : []),
          ...(c.privateReplySent ? [{ id: c.id + '_priv', direction: 'out', body: `[Private reply] ${c.privateReplyText}`, createdAt: c.privateRepliedAt || c.updatedAt, author: 'Account (DM)' }] : [])
        ],
        notes: noteRows.map(n => ({ ...n, createdAt: asMs(n.createdAt ?? n.createdat) })),
        lead,
        limitations: { privateReply: 'Meta allows 1 private reply per comment within 7 days.' }
      };
    }
    if (channel === 'linkedin') {
      const item = await linkedinEngagement.requireEngagement(wsId, id);
      const [{ rows: noteRows }, lead] = await Promise.all([
        db.query(
          `SELECT n.id, n.body, n.author_user_id AS authorUserId, u.full_name AS authorName, n.created_at AS createdAt
           FROM saas_inbox_notes n
           LEFT JOIN saas_users u ON u.id = n.author_user_id
           WHERE n.workspace_id = ? AND n.channel = 'linkedin' AND n.item_id = ?
           ORDER BY n.created_at ASC`,
          [wsId, id]
        ),
        findMatchingLead(wsId, { exactUniqueName: item.actorName })
      ]);
      return {
        channel: 'linkedin',
        interactionKind: 'comment',
        item,
        messages: [
          { id: item.id, direction: 'in', body: item.body, createdAt: item.occurredAt, author: item.actorName },
          ...(item.replyBody ? [{ id: item.id + '_reply', direction: 'out', body: item.replyBody, createdAt: item.repliedAt || item.updatedAt, author: 'Page' }] : [])
        ],
        notes: noteRows.map(n => ({ ...n, createdAt: asMs(n.createdAt ?? n.createdat) })),
        lead,
        limitations: { messaging: { supported: false, reason: LINKEDIN_MESSAGING_LIMITATION } }
      };
    }
    fail('Invalid inbox channel.');
  }

  async function addNote(ctx, channel, id, body) {
    requirePermission(ctx, 'crm:reply');
    if (channel === 'whatsapp') return crm.addNote(ctx, id, body);
    const clean = String(body || '').trim().slice(0, 1500);
    if (!clean) fail('Note body is required.');
    if (channel === 'linkedin') await linkedinEngagement.requireEngagement(ctx.workspace.id, id);
    else if (channel === 'instagram_dm' && instagramMessaging) await instagramMessaging.requireConversation(ctx.workspace.id, id);
    else if (channel === 'instagram_comment' && instagramComments) await instagramComments.requireComment(ctx.workspace.id, id);
    else fail('Invalid inbox channel.');
    const nid = 'inote_' + randomUUID().replace(/-/g, '').slice(0, 16);
    await db.query(
      `INSERT INTO saas_inbox_notes(id, workspace_id, channel, item_id, author_user_id, body, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [nid, ctx.workspace.id, channel, id, ctx.user.id, clean, toDbTime(db, now())]
    );
    return { id: nid, body: clean, authorUserId: ctx.user.id, createdAt: now() };
  }

  async function updateItem(ctx, channel, id, patch = {}) {
    if (channel === 'whatsapp') return crm.updateConversation(ctx, id, patch);
    if (channel === 'instagram_dm' && instagramMessaging) return instagramMessaging.updateConversation(ctx, id, patch);
    if (channel === 'instagram_comment' && instagramComments) return instagramComments.updateComment(ctx, id, patch);
    if (channel === 'linkedin') return linkedinEngagement.updateEngagement(ctx, id, patch);
    fail('Invalid inbox channel.');
  }

  async function replyItem(ctx, channel, id, { text, replyMode = 'public', humanAgent = false } = {}) {
    if (channel === 'whatsapp') return crm.sendFromApi(ctx, { conversationId: id, text });
    if (channel === 'instagram_dm' && instagramMessaging) return instagramMessaging.sendDm(ctx, id, { text, humanAgent: Boolean(humanAgent), isAuto: false });
    if (channel === 'instagram_comment' && instagramComments) {
      return replyMode === 'private'
        ? instagramComments.sendPrivateReply(ctx, id, text, { isAuto: false })
        : instagramComments.replyPublicly(ctx, id, text, { isAuto: false });
    }
    if (channel === 'linkedin') return linkedinEngagement.replyToEngagement(ctx, id, text);
    fail('Invalid inbox channel.');
  }

  return { listItems, getItem, addNote, updateItem, replyItem };
}

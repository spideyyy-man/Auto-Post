// Official Instagram Comments & Private Replies service.
// Strictly enforces Meta policies:
// - Public comment reply: POST /{ig_comment_id}/replies
// - Private reply: POST /{ig_or_page_id}/messages with { recipient: { comment_id }, message: { text } }
//   - Comment must be <= 7 days old
//   - Strictly 1 private reply per comment
//   - Rate limit: 750 private replies per hour per account
import { randomUUID } from 'node:crypto';
import { fail } from '../security.mjs';
import { asBool, asMs, toDbBool, toDbTime } from '../db/index.mjs';
import { requirePermission } from '../auth.mjs';
import { assertInstagramCapability } from './accounts.mjs';

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const PRIVATE_REPLY_HOURLY_CAP = 750;

function mapComment(r) {
  if (!r) return null;
  return {
    id: r.id, workspaceId: r.workspace_id, accountId: r.account_id,
    mediaId: r.media_id || null, igMediaId: r.ig_media_id || '', mediaProductType: r.media_product_type || 'FEED',
    igCommentId: r.ig_comment_id, parentCommentId: r.parent_comment_id || '',
    fromIgId: r.from_ig_id || '', fromUsername: r.from_username || 'Instagram user',
    text: r.text || '', status: r.status || 'open', priority: r.priority || 'normal',
    assigneeUserId: r.assignee_user_id || null,
    publicReplyText: r.public_reply_text || '', publicRepliedAt: asMs(r.public_replied_at),
    privateReplySent: asBool(r.private_reply_sent), privateReplyText: r.private_reply_text || '',
    privateReplyMessageId: r.private_reply_message_id || '', privateRepliedAt: asMs(r.private_replied_at),
    commentedAt: asMs(r.commented_at), createdAt: asMs(r.created_at), updatedAt: asMs(r.updated_at)
  };
}

export function createInstagramCommentsService({ db, accounts, billing, audit, events, onNewComment = null, now = Date.now }) {
  async function requireComment(workspaceId, commentId) {
    const { rows } = await db.query('SELECT * FROM saas_instagram_comments WHERE id = ? AND workspace_id = ?', [commentId, workspaceId]);
    if (!rows[0]) fail('Instagram comment not found.', 404);
    return mapComment(rows[0]);
  }

  async function upsertComment({
    workspaceId, accountId, mediaId = null, igMediaId = '', mediaProductType = 'FEED',
    igCommentId, parentCommentId = '', fromIgId = '', fromUsername = 'Instagram user',
    text = '', commentedAt = now(), triggerAutomations = true
  }) {
    const { rows: existing } = await db.query('SELECT id FROM saas_instagram_comments WHERE account_id = ? AND ig_comment_id = ?', [accountId, String(igCommentId)]);
    if (existing[0]) return { duplicate: true, comment: await requireComment(workspaceId, existing[0].id) };

    const id = 'igc_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const tsDb = toDbTime(db, now());
    await db.query(
      `INSERT INTO saas_instagram_comments(
         id, workspace_id, account_id, media_id, ig_media_id, media_product_type, ig_comment_id, parent_comment_id,
         from_ig_id, from_username, text, status, priority, commented_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 'normal', ?, ?, ?)`,
      [id, workspaceId, accountId, mediaId, igMediaId, mediaProductType, String(igCommentId), parentCommentId, fromIgId, String(fromUsername || 'Instagram user').slice(0, 120), String(text || '').slice(0, 2200), toDbTime(db, commentedAt), tsDb, tsDb]
    );
    const comment = await requireComment(workspaceId, id);
    events?.publish(workspaceId, 'instagram_comment', { commentId: id, accountId, igMediaId });
    if (triggerAutomations && onNewComment) {
      await onNewComment({ workspaceId, comment }).catch(() => {});
    }
    return { duplicate: false, comment: await requireComment(workspaceId, id) };
  }

  async function syncMediaComments(ctx, mediaId) {
    requirePermission(ctx, 'instagram:read');
    const wsId = ctx.workspace.id;
    const { rows: mRows } = await db.query('SELECT * FROM saas_instagram_media WHERE id = ? AND workspace_id = ?', [mediaId, wsId]);
    const media = mRows[0];
    if (!media) fail('Instagram media item not found.', 404);
    const acc = await accounts.requireAccount(wsId, media.account_id);
    assertInstagramCapability(acc, 'canReadComments');
    const res = await accounts.igGraphFetch({ workspaceId: wsId, accountId: acc.id, path: `/${encodeURIComponent(media.ig_media_id)}/comments?fields=id,text,username,from,timestamp,parent_id&limit=50` });
    if (!res.ok) fail(res.error || 'Could not fetch comments from Instagram.', res.status >= 400 && res.status < 500 ? 400 : 502);
    let added = 0;
    for (const c of Array.isArray(res.json?.data) ? res.json.data : []) {
      if (!c?.id) continue;
      const out = await upsertComment({
        workspaceId: wsId, accountId: acc.id, mediaId: media.id, igMediaId: media.ig_media_id,
        mediaProductType: media.media_product_type, igCommentId: String(c.id), parentCommentId: String(c.parent_id || ''),
        fromIgId: String(c.from?.id || ''), fromUsername: String(c.username || c.from?.username || 'Instagram user'),
        text: String(c.text || ''), commentedAt: c.timestamp ? Date.parse(c.timestamp) : now(),
        triggerAutomations: true
      });
      if (!out.duplicate) added++;
    }
    return { ok: true, fetched: (res.json?.data || []).length, added };
  }

  async function listComments(ctx, { accountId = '', mediaId = '', status = '', unansweredOnly = false, search = '' } = {}) {
    requirePermission(ctx, 'crm:read');
    const where = ['workspace_id = ?'];
    const params = [ctx.workspace.id];
    if (accountId) { where.push('account_id = ?'); params.push(accountId); }
    if (mediaId) { where.push('(media_id = ? OR ig_media_id = ?)'); params.push(mediaId, mediaId); }
    if (status) { where.push('status = ?'); params.push(status); }
    const { rows } = await db.query(`SELECT * FROM saas_instagram_comments WHERE ${where.join(' AND ')} ORDER BY commented_at DESC LIMIT 200`, params);
    const q = String(search || '').trim().toLowerCase();
    return {
      comments: rows.map(mapComment).filter(c => {
        if (unansweredOnly && (c.publicReplyText || c.privateReplySent)) return false;
        if (!q) return true;
        return `${c.fromUsername} ${c.text}`.toLowerCase().includes(q);
      })
    };
  }

  async function replyPublicly(ctx, commentId, text, { isAuto = false, idempotencyKey = '' } = {}) {
    if (!isAuto) requirePermission(ctx, 'crm:reply');
    const wsId = ctx.workspace.id;
    const c = await requireComment(wsId, commentId);
    const clean = String(text || '').trim();
    if (!clean || clean.length > 2200) fail('Public reply needs 1 to 2,200 characters.');
    const acc = await accounts.requireAccount(wsId, c.accountId);
    assertInstagramCapability(acc, 'canReplyComments');

    const chargeKey = idempotencyKey || `ig-pub-rep:${c.id}:${now()}`;
    const charge = billing ? await billing.chargeUsage({ workspaceId: wsId, provider: 'instagram', category: 'comment_reply', idempotencyKey: chargeKey, referenceId: c.id, detail: `IG public reply (@${acc.username})` }) : { charged: 0 };
    const res = await accounts.igGraphFetch({ workspaceId: wsId, accountId: acc.id, method: 'POST', path: `/${encodeURIComponent(c.igCommentId)}/replies`, body: { message: clean } });
    if (!res.ok) {
      if (billing && charge.charged > 0) await billing.refundUsage({ workspaceId: wsId, idempotencyKey: chargeKey, credits: charge.charged, reason: res.error }).catch(() => {});
      fail(res.error || 'Instagram rejected public reply.', res.status >= 400 && res.status < 500 ? 400 : 502);
    }
    const tsDb = toDbTime(db, now());
    await db.query("UPDATE saas_instagram_comments SET public_reply_text = ?, public_replied_at = ?, status = 'resolved', updated_at = ? WHERE id = ?", [clean, tsDb, tsDb, c.id]);
    await audit.log({ workspaceId: wsId, actorUserId: ctx.user?.id || null, eventType: 'instagram_comment_replied', resourceType: 'instagram_comment', resourceId: c.id, summary: `Posted public reply to Instagram comment ${c.igCommentId}.` });
    return { ok: true, replyId: res.json?.id || '', comment: await requireComment(wsId, c.id) };
  }

  async function sendPrivateReply(ctx, commentId, text, { isAuto = false, idempotencyKey = '' } = {}) {
    if (!isAuto) requirePermission(ctx, 'crm:reply');
    const wsId = ctx.workspace.id;
    const c = await requireComment(wsId, commentId);
    const clean = String(text || '').trim();
    if (!clean || clean.length > 1000) fail('Private reply needs 1 to 1,000 characters.');
    if (c.privateReplySent) fail('Meta allows only ONE private reply per Instagram comment.', 409);
    const ageMs = now() - (c.commentedAt || now());
    if (ageMs > SEVEN_DAYS_MS) fail('Meta restricts Instagram private replies to comments within 7 days.', 400);

    const acc = await accounts.requireAccount(wsId, c.accountId);
    assertInstagramCapability(acc, 'canSendPrivateReply');

    // Enforce 750/hr per-account private reply cap.
    const { rows: cntRows } = await db.query(
      'SELECT count(*) AS cnt FROM saas_instagram_comments WHERE account_id = ? AND private_reply_sent = ? AND private_replied_at >= ?',
      [acc.id, toDbBool(db, true), toDbTime(db, now() - HOUR_MS)]
    );
    if (Number(cntRows[0]?.cnt || 0) >= PRIVATE_REPLY_HOURLY_CAP) {
      fail('Instagram private reply hourly limit reached (750/hour per account).', 429);
    }

    const endpointOwner = acc.authMode === 'facebook_login' && acc.fbPageId ? acc.fbPageId : acc.igUserId;
    const chargeKey = idempotencyKey || `ig-priv-rep:${c.igCommentId}`;
    const charge = billing ? await billing.chargeUsage({ workspaceId: wsId, provider: 'instagram', category: 'private_reply', idempotencyKey: chargeKey, referenceId: c.id, detail: `IG private reply (@${acc.username})` }) : { charged: 0 };

    const res = await accounts.igGraphFetch({
      workspaceId: wsId, accountId: acc.id, method: 'POST', path: `/${encodeURIComponent(endpointOwner)}/messages`,
      body: { recipient: { comment_id: c.igCommentId }, message: { text: clean } }
    });
    if (!res.ok) {
      if (billing && charge.charged > 0) await billing.refundUsage({ workspaceId: wsId, idempotencyKey: chargeKey, credits: charge.charged, reason: res.error }).catch(() => {});
      fail(res.error || 'Instagram rejected private reply.', res.status >= 400 && res.status < 500 ? 400 : 502);
    }
    const tsDb = toDbTime(db, now());
    await db.query(
      "UPDATE saas_instagram_comments SET private_reply_sent = ?, private_reply_text = ?, private_reply_message_id = ?, private_replied_at = ?, updated_at = ? WHERE id = ?",
      [toDbBool(db, true), clean, String(res.json?.message_id || ''), tsDb, tsDb, c.id]
    );
    await audit.log({ workspaceId: wsId, actorUserId: ctx.user?.id || null, eventType: 'instagram_private_reply_sent', resourceType: 'instagram_comment', resourceId: c.id, summary: `Sent private reply to comment ${c.igCommentId}.` });
    return { ok: true, messageId: res.json?.message_id || '', comment: await requireComment(wsId, c.id) };
  }

  async function updateComment(ctx, commentId, { status, priority, assigneeUserId } = {}) {
    requirePermission(ctx, 'crm:reply');
    const wsId = ctx.workspace.id;
    const c = await requireComment(wsId, commentId);
    if (assigneeUserId) {
      const { rows: m } = await db.query("SELECT user_id FROM saas_workspace_members WHERE workspace_id = ? AND user_id = ? AND status = 'active'", [wsId, assigneeUserId]);
      if (!m[0]) fail('Assigned teammate is not in this workspace.', 400);
    }
    await db.query(
      'UPDATE saas_instagram_comments SET status = ?, priority = ?, assignee_user_id = ?, updated_at = ? WHERE id = ? AND workspace_id = ?',
      [
        ['open', 'pending', 'resolved', 'snoozed'].includes(status) ? status : c.status,
        ['low', 'normal', 'high', 'urgent'].includes(priority) ? priority : c.priority,
        assigneeUserId === '' || assigneeUserId === null ? null : (assigneeUserId ?? c.assigneeUserId),
        toDbTime(db, now()), commentId, wsId
      ]
    );
    return { comment: await requireComment(wsId, commentId) };
  }

  return { requireComment, upsertComment, syncMediaComments, listComments, replyPublicly, sendPrivateReply, updateComment };
}

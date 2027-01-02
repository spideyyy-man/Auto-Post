// Official Instagram Webhooks handler:
// - GET /webhooks/instagram?hub.mode=subscribe&hub.verify_token=...&hub.challenge=...
// - POST /webhooks/instagram verifying X-Hub-Signature-256 (sha256= HMAC-SHA256)
//   Deduplicates via saas_webhook_events and routes strictly by entry.id (ig_user_id / fb_page_id).
import { randomUUID } from 'node:crypto';
import { safeEqual, verifyInstagramWebhookSignature } from '../security.mjs';
import { toDbTime } from '../db/index.mjs';

export function createInstagramWebhookHandler({ db, igAuth, comments, messaging, now = Date.now }) {
  function handleVerify(url) {
    const mode = url.searchParams.get('hub.mode') || '';
    const token = url.searchParams.get('hub.verify_token') || '';
    const challenge = url.searchParams.get('hub.challenge') || '';
    const sec = igAuth.internalSecrets();
    if (!sec.webhookVerifyToken) return Response.json({ error: 'Instagram webhook verify token not configured' }, { status: 503 });
    if (mode === 'subscribe' && safeEqual(token, sec.webhookVerifyToken)) {
      return new Response(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } });
    }
    return Response.json({ error: 'Forbidden' }, { status: 403 });
  }

  async function handleEvent({ rawBody, headers }) {
    const sec = igAuth.internalSecrets();
    const secret = sec.igAppSecret || sec.fbAppSecret;
    if (!secret) return Response.json({ error: 'Instagram app secret not configured' }, { status: 503 });
    const sig = headers.get('x-hub-signature-256') || headers.get('X-Hub-Signature-256') || '';
    if (!verifyInstagramWebhookSignature(rawBody, sig, secret)) {
      return Response.json({ error: 'Invalid Instagram webhook signature' }, { status: 401 });
    }

    let payload;
    try { payload = JSON.parse(rawBody.toString('utf8')); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }

    let processed = 0, duplicates = 0, unmatched = 0;
    for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
      const entryId = String(entry?.id || '');
      const { rows: accRows } = await db.query(
        "SELECT * FROM saas_instagram_accounts WHERE (ig_user_id = ? OR fb_page_id = ?) AND status <> 'disconnected' LIMIT 1",
        [entryId, entryId]
      );
      const acc = accRows[0] || null;
      if (!acc) { unmatched++; continue; }

      // 1. Comments & mentions (entry.changes)
      for (const ch of Array.isArray(entry?.changes) ? entry.changes : []) {
        const field = String(ch?.field || '');
        const val = ch?.value || {};
        if (field === 'comments' && val.id) {
          const eventKey = `ig:cmt:${entryId}:${val.id}`;
          const { rows: dup } = await db.query('SELECT id FROM saas_webhook_events WHERE event_key = ?', [eventKey]);
          if (dup[0]) { duplicates++; continue; }
          await db.query(
            "INSERT INTO saas_webhook_events(id, workspace_id, account_id, provider, event_key, event_type, status, error_detail, received_at) VALUES (?, ?, NULL, 'instagram', ?, 'comment', 'processed', '', ?)",
            ['whe_' + randomUUID().replace(/-/g, '').slice(0, 16), acc.workspace_id, eventKey, toDbTime(db, now())]
          );
          const igMediaId = String(val.media?.id || '');
          const { rows: mRows } = igMediaId ? await db.query('SELECT id, media_product_type FROM saas_instagram_media WHERE account_id = ? AND ig_media_id = ? LIMIT 1', [acc.id, igMediaId]) : { rows: [] };
          await comments.upsertComment({
            workspaceId: acc.workspace_id, accountId: acc.id,
            mediaId: mRows[0]?.id || null, igMediaId,
            mediaProductType: mRows[0]?.media_product_type || val.media?.media_product_type || 'FEED',
            igCommentId: String(val.id), parentCommentId: String(val.parent_id || ''),
            fromIgId: String(val.from?.id || ''), fromUsername: String(val.from?.username || 'Instagram user'),
            text: String(val.text || ''), commentedAt: val.timestamp ? Number(val.timestamp) * 1000 : now(),
            triggerAutomations: true
          });
          processed++;
        } else if (field === 'mentions') {
          const eventKey = `ig:mention:${entryId}:${val.comment_id || val.media_id || Date.now()}`;
          const { rows: dup } = await db.query('SELECT id FROM saas_webhook_events WHERE event_key = ?', [eventKey]);
          if (dup[0]) { duplicates++; continue; }
          await db.query(
            "INSERT INTO saas_webhook_events(id, workspace_id, account_id, provider, event_key, event_type, status, error_detail, received_at) VALUES (?, ?, NULL, 'instagram', ?, 'mention', 'processed', '', ?)",
            ['whe_' + randomUUID().replace(/-/g, '').slice(0, 16), acc.workspace_id, eventKey, toDbTime(db, now())]
          );
          processed++;
        }
      }

      // 2. Direct Messages, Story Replies, Story Mentions & Referrals (entry.messaging)
      for (const m of Array.isArray(entry?.messaging) ? entry.messaging : []) {
        const senderId = String(m?.sender?.id || '');
        if (!senderId || senderId === entryId) continue; // Ignore echoes from own page
        const msgObj = m?.message || {};
        if (msgObj.is_echo) continue;
        const msgId = String(msgObj.mid || m?.referral?.ref || `${senderId}:${m?.timestamp || now()}`);
        const eventKey = `ig:dm:${entryId}:${msgId}`;
        const { rows: dup } = await db.query('SELECT id FROM saas_webhook_events WHERE event_key = ?', [eventKey]);
        if (dup[0]) { duplicates++; continue; }
        await db.query(
          "INSERT INTO saas_webhook_events(id, workspace_id, account_id, provider, event_key, event_type, status, error_detail, received_at) VALUES (?, ?, NULL, 'instagram', ?, 'message', 'processed', '', ?)",
          ['whe_' + randomUUID().replace(/-/g, '').slice(0, 16), acc.workspace_id, eventKey, toDbTime(db, now())]
        );
        const msgType = msgObj?.reply_to?.story ? 'story_reply'
          : msgObj?.attachments?.some(a => a.type === 'story_mention') ? 'story_mention'
            : m?.referral ? 'referral'
              : 'text';
        const text = String(msgObj.quick_reply?.payload || msgObj.text || m?.referral?.ref || `[${msgType}]`);
        await messaging.ingestInboundDm({
          workspaceId: acc.workspace_id, accountId: acc.id, igScopedId: senderId,
          igMessageId: msgId, messageType: msgType, text, payload: m, at: Number(m?.timestamp || now())
        });
        processed++;
      }
    }
    return Response.json({ ok: true, processed, duplicates, unmatched });
  }

  return { handleVerify, handleEvent };
}

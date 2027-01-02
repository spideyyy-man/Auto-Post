// Official LinkedIn Webhook endpoint:
// - GET /webhooks/linkedin?challengeCode=... -> HMAC-SHA256(clientSecret, challengeCode) hex
// - POST /webhooks/linkedin -> verify X-LI-Signature = HMAC-SHA256(clientSecret, "hmacsha256=" + rawBody)
//   Deduplicates via saas_webhook_events and routes strictly by organization URN (never browser workspace IDs).
import { randomUUID } from 'node:crypto';
import { computeLinkedInChallengeResponse, verifyLinkedInWebhookSignature } from '../security.mjs';
import { toDbTime } from '../db/index.mjs';

export function createLinkedInWebhookHandler({ db, linkedinAuth, engagement, now = Date.now }) {
  function handleChallenge(url) {
    const code = url.searchParams.get('challengeCode') || '';
    if (!code) return Response.json({ error: 'Missing challengeCode' }, { status: 400 });
    const cfg = linkedinAuth.getCredentialsInternal();
    if (!cfg.clientSecret) return Response.json({ error: 'LinkedIn client secret not configured' }, { status: 503 });
    return Response.json({
      challengeCode: code,
      challengeResponse: computeLinkedInChallengeResponse(code, cfg.clientSecret)
    });
  }

  async function handleWebhookEvent({ rawBody, headers }) {
    const cfg = linkedinAuth.getCredentialsInternal();
    if (!cfg.clientSecret) return Response.json({ error: 'LinkedIn client secret not configured' }, { status: 503 });
    const sig = headers.get('x-li-signature') || headers.get('X-LI-Signature') || '';
    if (!verifyLinkedInWebhookSignature(rawBody, sig, cfg.clientSecret)) {
      return Response.json({ error: 'Invalid LinkedIn webhook signature' }, { status: 401 });
    }

    let payload;
    try { payload = JSON.parse(rawBody.toString('utf8')); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }

    const eventsList = Array.isArray(payload) ? payload : (Array.isArray(payload?.events) ? payload.events : [payload]);
    let processed = 0, duplicates = 0, unmatched = 0;

    for (const ev of eventsList) {
      if (!ev || typeof ev !== 'object') continue;
      const orgUrn = String(ev.organization || ev.organizationUrn || ev.targetOrganization || '');
      const eventId = String(ev.id || ev.eventId || `${ev.eventType || ev.action || 'li'}:${orgUrn}:${ev.sourceActivity || ev.commentUrn || ''}:${ev.timestamp || ''}`);
      const eventKey = `li:${eventId}`;

      const { rows: dup } = await db.query('SELECT id FROM saas_webhook_events WHERE event_key = ?', [eventKey]);
      if (dup.length) { duplicates++; continue; }

      const { rows: accRows } = orgUrn
        ? await db.query("SELECT id, workspace_id FROM saas_linkedin_accounts WHERE organization_urn = ? AND status <> 'disconnected'", [orgUrn])
        : { rows: [] };
      const acc = accRows[0] || null;
      const evType = String(ev.eventType || ev.action || 'comment').toLowerCase();

      await db.query(
        `INSERT INTO saas_webhook_events(id, workspace_id, account_id, provider, event_key, event_type, status, error_detail, received_at)
         VALUES (?, ?, NULL, 'linkedin', ?, ?, ?, '', ?)`,
        ['whe_' + randomUUID().replace(/-/g, '').slice(0, 16), acc?.workspace_id || null, eventKey, evType, acc ? 'processed' : 'ignored', toDbTime(db, now())]
      );

      if (!acc) { unmatched++; continue; }

      const normType = evType.includes('comment') ? 'comment'
        : evType.includes('reply') ? 'reply'
          : evType.includes('share') ? 'share'
            : 'reaction';
      const postUrn = String(ev.object || ev.parentActivity || ev.share || '');
      const objUrn = String(ev.commentUrn || ev.sourceActivity || ev.eventId || eventKey);
      const { rows: postMatch } = postUrn
        ? await db.query('SELECT id FROM saas_linkedin_posts WHERE workspace_id = ? AND linkedin_post_urn = ? LIMIT 1', [acc.workspace_id, postUrn])
        : { rows: [] };

      await engagement.upsertEngagement({
        workspaceId: acc.workspace_id,
        accountId: acc.id,
        postId: postMatch[0]?.id || null,
        linkedinPostUrn: postUrn,
        linkedinObjectUrn: objUrn,
        eventType: normType,
        actorUrn: String(ev.actor || ''),
        actorName: String(ev.actorName || ev.actor || 'LinkedIn member'),
        body: String(ev.text || ev.message?.text || `[${normType}]`),
        parentUrn: String(ev.parentComment || ''),
        occurredAt: Number(ev.timestamp || now())
      });
      processed++;
    }

    return Response.json({ ok: true, processed, duplicates, unmatched });
  }

  return { handleChallenge, handleWebhookEvent };
}

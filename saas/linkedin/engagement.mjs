// LinkedIn comments & supported engagement management (strictly gated by API scopes; no scraping).
import { randomUUID } from 'node:crypto';
import { fail } from '../security.mjs';
import { asMs, toDbTime } from '../db/index.mjs';
import { requirePermission } from '../auth.mjs';
import { LINKEDIN_MESSAGING_LIMITATION, assertLinkedInCapability } from './permissions.mjs';

function mapEngagement(r) {
  if (!r) return null;
  return {
    id: r.id,
    channel: 'linkedin',
    workspaceId: r.workspace_id,
    accountId: r.account_id,
    postId: r.post_id || null,
    linkedinPostUrn: r.linkedin_post_urn || '',
    linkedinObjectUrn: r.linkedin_object_urn,
    eventType: r.event_type,
    actorUrn: r.actor_urn || '',
    actorName: r.actor_name || 'LinkedIn member',
    body: r.body || '',
    parentUrn: r.parent_urn || '',
    status: r.status,
    priority: r.priority || 'normal',
    assigneeUserId: r.assignee_user_id || null,
    replyBody: r.reply_body || '',
    repliedAt: asMs(r.replied_at),
    occurredAt: asMs(r.occurred_at),
    createdAt: asMs(r.created_at),
    updatedAt: asMs(r.updated_at)
  };
}

export function createLinkedInEngagementService({ db, accounts, billing, audit, events, onEngagementEvent = null, now = Date.now }) {
  async function requireEngagement(workspaceId, id) {
    const { rows } = await db.query(
      'SELECT * FROM saas_linkedin_engagements WHERE id = ? AND workspace_id = ?',
      [id, workspaceId]
    );
    if (!rows[0]) fail('LinkedIn engagement item not found.', 404);
    return mapEngagement(rows[0]);
  }

  async function upsertEngagement({
    workspaceId, accountId, postId = null, linkedinPostUrn = '', linkedinObjectUrn,
    eventType = 'comment', actorUrn = '', actorName = 'LinkedIn member', body = '',
    parentUrn = '', occurredAt = now()
  }) {
    const { rows: existing } = await db.query(
      'SELECT id FROM saas_linkedin_engagements WHERE account_id = ? AND linkedin_object_urn = ?',
      [accountId, linkedinObjectUrn]
    );
    if (existing[0]) return { duplicate: true, item: await requireEngagement(workspaceId, existing[0].id) };

    const id = 'lie_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const tsDb = toDbTime(db, now());
    await db.query(
      `INSERT INTO saas_linkedin_engagements(
         id, workspace_id, account_id, post_id, linkedin_post_urn, linkedin_object_urn,
         event_type, actor_urn, actor_name, body, parent_urn, status, priority,
         occurred_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', 'normal', ?, ?, ?)`,
      [
        id, workspaceId, accountId, postId, linkedinPostUrn, linkedinObjectUrn,
        eventType, actorUrn, String(actorName || 'LinkedIn member').slice(0, 120),
        String(body || '').slice(0, 2000), parentUrn, toDbTime(db, occurredAt), tsDb, tsDb
      ]
    );
    const item = await requireEngagement(workspaceId, id);
    events?.publish(workspaceId, 'linkedin_engagement', { engagementId: id, accountId, eventType });
    if (onEngagementEvent) {
      await onEngagementEvent({ workspaceId, engagement: item }).catch(() => {});
    }
    return { duplicate: false, item };
  }

  async function syncPostComments(ctx, postId) {
    requirePermission(ctx, 'linkedin:read');
    const wsId = ctx.workspace.id;
    const { rows: postRows } = await db.query(
      'SELECT * FROM saas_linkedin_posts WHERE id = ? AND workspace_id = ?',
      [postId, wsId]
    );
    const post = postRows[0];
    if (!post) fail('LinkedIn post not found.', 404);
    if (!post.linkedin_post_urn) fail('Post has not been published to LinkedIn yet.', 400);

    const acc = await accounts.requireAccount(wsId, post.account_id);
    assertLinkedInCapability(acc, 'canReadComments');

    const res = await accounts.linkedinRestFetch({
      workspaceId: wsId,
      accountId: acc.id,
      path: `/rest/socialActions/${encodeURIComponent(post.linkedin_post_urn)}/comments?count=50`
    });
    if (!res.ok) fail(res.error || 'Could not fetch comments from LinkedIn.', res.status >= 400 && res.status < 500 ? 403 : 502);

    let added = 0;
    for (const el of Array.isArray(res.json?.elements) ? res.json.elements : []) {
      const objUrn = String(el?.commentUrn || el?.['$URN'] || el?.id || '');
      if (!objUrn) continue;
      const out = await upsertEngagement({
        workspaceId: wsId,
        accountId: acc.id,
        postId: post.id,
        linkedinPostUrn: post.linkedin_post_urn,
        linkedinObjectUrn: objUrn,
        eventType: 'comment',
        actorUrn: String(el?.actor || ''),
        actorName: String(el?.actorName || el?.actor || 'LinkedIn member').slice(0, 120),
        body: String(el?.message?.text || ''),
        parentUrn: String(el?.parentComment || ''),
        occurredAt: Number(el?.created?.time || now())
      });
      if (!out.duplicate) added++;
    }
    return { ok: true, fetched: (res.json?.elements || []).length, added };
  }

  async function listEngagements(ctx, { accountId = '', status = '', priority = '', assigneeId = '', search = '' } = {}) {
    requirePermission(ctx, 'crm:read');
    const where = ['workspace_id = ?'];
    const params = [ctx.workspace.id];
    if (accountId) { where.push('account_id = ?'); params.push(accountId); }
    if (status) { where.push('status = ?'); params.push(status); }
    if (priority) { where.push('priority = ?'); params.push(priority); }
    if (assigneeId) { where.push('assignee_user_id = ?'); params.push(assigneeId); }
    const { rows } = await db.query(
      `SELECT * FROM saas_linkedin_engagements WHERE ${where.join(' AND ')} ORDER BY occurred_at DESC LIMIT 200`,
      params
    );
    const q = String(search || '').trim().toLowerCase();
    return {
      engagements: rows.map(mapEngagement).filter(e =>
        !q || e.actorName.toLowerCase().includes(q) || e.body.toLowerCase().includes(q)
      ),
      limitations: { messaging: LINKEDIN_MESSAGING_LIMITATION }
    };
  }

  async function replyToEngagement(ctx, engagementId, text) {
    requirePermission(ctx, 'crm:reply');
    const wsId = ctx.workspace.id;
    const item = await requireEngagement(wsId, engagementId);
    const cleanText = String(text || '').trim();
    if (!cleanText || cleanText.length > 1250) fail('Reply text needs 1 to 1,250 characters.');
    if (!item.linkedinPostUrn) fail('Missing parent LinkedIn post URN.', 400);

    const acc = await accounts.requireAccount(wsId, item.accountId);
    assertLinkedInCapability(acc, 'canReplyComments');

    const chargeKey = `li-reply:${engagementId}:${now()}`;
    const charge = billing
      ? await billing.chargeUsage({
          workspaceId: wsId,
          provider: 'linkedin',
          category: 'comment_reply',
          idempotencyKey: chargeKey,
          referenceId: engagementId,
          detail: `LinkedIn comment reply on ${acc.displayName}`
        })
      : { charged: 0 };

    const res = await accounts.linkedinRestFetch({
      workspaceId: wsId,
      accountId: acc.id,
      path: `/rest/socialActions/${encodeURIComponent(item.linkedinPostUrn)}/comments`,
      method: 'POST',
      body: {
        actor: acc.authorUrn,
        object: item.linkedinPostUrn,
        ...(item.linkedinObjectUrn ? { parentComment: item.linkedinObjectUrn } : {}),
        message: { text: cleanText }
      }
    });
    if (!res.ok) {
      if (billing && charge.charged > 0) {
        await billing.refundUsage({ workspaceId: wsId, idempotencyKey: chargeKey, credits: charge.charged, reason: `LinkedIn reply rejected: ${res.error}` }).catch(() => {});
      }
      fail(res.error || 'LinkedIn rejected comment reply.', res.status >= 400 && res.status < 500 ? 400 : 502);
    }

    const tsDb = toDbTime(db, now());
    await db.query(
      "UPDATE saas_linkedin_engagements SET reply_body = ?, replied_at = ?, status = 'resolved', updated_at = ? WHERE id = ? AND workspace_id = ?",
      [cleanText, tsDb, tsDb, engagementId, wsId]
    );
    await audit.log({ workspaceId: wsId, actorUserId: ctx.user.id, eventType: 'linkedin_comment_replied', resourceType: 'linkedin_engagement', resourceId: engagementId, summary: `Replied to LinkedIn comment on ${acc.displayName}.` });
    return { ok: true, engagement: await requireEngagement(wsId, engagementId) };
  }

  async function updateEngagement(ctx, engagementId, { status, priority, assigneeUserId } = {}) {
    requirePermission(ctx, 'crm:reply');
    const wsId = ctx.workspace.id;
    const item = await requireEngagement(wsId, engagementId);
    if (assigneeUserId) {
      const { rows: mem } = await db.query(
        "SELECT user_id FROM saas_workspace_members WHERE workspace_id = ? AND user_id = ? AND status = 'active'",
        [wsId, assigneeUserId]
      );
      if (!mem[0]) fail('Assigned user is not an active member of this workspace.', 400);
    }
    const nextStatus = ['open', 'pending', 'resolved', 'snoozed'].includes(status) ? status : item.status;
    const nextPrio = ['low', 'normal', 'high', 'urgent'].includes(priority) ? priority : item.priority;
    const nextAssignee = assigneeUserId === '' || assigneeUserId === null ? null : (assigneeUserId ?? item.assigneeUserId);
    await db.query(
      'UPDATE saas_linkedin_engagements SET status = ?, priority = ?, assignee_user_id = ?, updated_at = ? WHERE id = ? AND workspace_id = ?',
      [nextStatus, nextPrio, nextAssignee, toDbTime(db, now()), engagementId, wsId]
    );
    return { engagement: await requireEngagement(wsId, engagementId) };
  }

  return {
    requireEngagement,
    upsertEngagement,
    syncPostComments,
    listEngagements,
    replyToEngagement,
    updateEngagement
  };
}

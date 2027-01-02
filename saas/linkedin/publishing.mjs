// Official LinkedIn Posts API (/rest/posts) publishing, approval workflows, scheduling, retries & idempotency.
// Supports text, image, multi_image, video, document, and article (link) posts.
// Always uses existing workspace credit ledger (atomic debit + refund on definite 4xx rejection).
import { randomUUID } from 'node:crypto';
import { assertSafeExternalUrl, fail } from '../security.mjs';
import { asJson, asMs, toDbJson, toDbTime } from '../db/index.mjs';
import { requirePermission } from '../auth.mjs';
import { assertLinkedInCapability } from './permissions.mjs';

const VALID_TYPES = new Set(['text', 'image', 'multi_image', 'video', 'document', 'article', 'poll']);
const VALID_VISIBILITY = new Set(['PUBLIC', 'CONNECTIONS']);
const VALID_POLL_DURATIONS = new Set(['ONE_DAY', 'THREE_DAYS', 'SEVEN_DAYS', 'FOURTEEN_DAYS']);

export function normalizeLinkedInPoll(poll) {
  if (!poll || typeof poll !== 'object') fail('Poll configuration is required.');
  const question = String(poll.question || '').trim();
  if (!question || question.length > 140) fail('LinkedIn poll question needs 1 to 140 characters.');
  const rawOptions = Array.isArray(poll.options) ? poll.options : [];
  const options = rawOptions.map(o => String(typeof o === 'string' ? o : o?.text || '').trim()).filter(Boolean);
  if (options.length < 2 || options.length > 4) fail('LinkedIn polls require 2 to 4 options.');
  if (options.some(o => o.length > 30)) fail('Each LinkedIn poll option must be 30 characters or fewer.');
  const duration = VALID_POLL_DURATIONS.has(poll.duration) ? poll.duration : 'SEVEN_DAYS';
  return { question, options: options.map(text => ({ text })), settings: { duration } };
}

function mapPost(r) {
  if (!r) return null;
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    accountId: r.account_id,
    campaignId: r.campaign_id || null,
    postType: r.post_type,
    title: r.title || '',
    body: r.body,
    visibility: r.visibility || 'PUBLIC',
    articleUrl: r.article_url || '',
    articleTitle: r.article_title || '',
    articleDescription: r.article_description || '',
    poll: asJson(r.poll_json, null),
    assetIds: asJson(r.asset_ids_json, []),
    uploadedMedia: asJson(r.uploaded_media_json, []),
    status: r.status,
    approvalNote: r.approval_note || '',
    approvedBy: r.approved_by || null,
    approvedAt: asMs(r.approved_at),
    scheduledAt: asMs(r.scheduled_at),
    publishedAt: asMs(r.published_at),
    linkedinPostUrn: r.linkedin_post_urn || '',
    attempts: Number(r.attempts || 0),
    lastError: r.last_error || '',
    creditsCharged: Number(r.credits_charged || 0),
    metadata: asJson(r.metadata_json, {}),
    createdBy: r.created_by || null,
    createdAt: asMs(r.created_at),
    updatedAt: asMs(r.updated_at)
  };
}

export function buildRestPostsPayload(post, authorUrn, uploadedMedia = []) {
  const base = {
    author: authorUrn,
    commentary: String(post.body || ''),
    visibility: VALID_VISIBILITY.has(post.visibility) ? post.visibility : 'PUBLIC',
    distribution: {
      feedDistribution: 'MAIN_FEED',
      targetEntities: [],
      thirdPartyDistributionChannels: []
    },
    lifecycleState: 'PUBLISHED',
    isReshareDisabledByAuthor: false
  };

  if (post.postType === 'text') return base;

  if (post.postType === 'article') {
    base.content = {
      article: {
        source: post.articleUrl,
        title: post.articleTitle || post.title || post.articleUrl,
        ...(post.articleDescription ? { description: post.articleDescription } : {})
      }
    };
    return base;
  }

  if (post.postType === 'image') {
    const m = uploadedMedia[0];
    if (!m?.urn) fail('Upload an image asset before publishing an image post.');
    base.content = { media: { id: m.urn, ...(m.title ? { title: m.title.slice(0, 200) } : {}) } };
    return base;
  }

  if (post.postType === 'multi_image') {
    if (uploadedMedia.length < 2 || uploadedMedia.length > 20) {
      fail('Multi-image LinkedIn posts require between 2 and 20 images.');
    }
    base.content = {
      multiImage: {
        images: uploadedMedia.map(m => ({ id: m.urn, ...(m.title ? { altText: m.title.slice(0, 120) } : {}) }))
      }
    };
    return base;
  }

  if (post.postType === 'video') {
    const m = uploadedMedia[0];
    if (!m?.urn) fail('Upload a video asset before publishing a video post.');
    base.content = { media: { id: m.urn, title: (post.title || m.title || 'Video').slice(0, 200) } };
    return base;
  }

  if (post.postType === 'document') {
    const m = uploadedMedia[0];
    if (!m?.urn) fail('Upload a PDF/document asset before publishing a document post.');
    base.content = { media: { id: m.urn, title: (post.title || m.title || 'Document').slice(0, 200) } };
    return base;
  }

  if (post.postType === 'poll') {
    const poll = normalizeLinkedInPoll(post.poll);
    base.content = { poll };
    return base;
  }

  fail(`Unsupported LinkedIn post type: ${post.postType}`);
}

export function createLinkedInPublishingService({ db, accounts, media, queue, billing, audit, events, onPostApproved = null, now = Date.now }) {
  async function requirePost(workspaceId, postId) {
    const { rows } = await db.query(
      'SELECT * FROM saas_linkedin_posts WHERE id = ? AND workspace_id = ?',
      [postId, workspaceId]
    );
    if (!rows[0]) fail('LinkedIn post not found in this workspace.', 404);
    return mapPost(rows[0]);
  }

  async function listPosts(ctx, { accountId = '', status = '', campaignId = '' } = {}) {
    requirePermission(ctx, 'content:read');
    const where = ['workspace_id = ?'];
    const params = [ctx.workspace.id];
    if (accountId) { where.push('account_id = ?'); params.push(accountId); }
    if (status) { where.push('status = ?'); params.push(status); }
    if (campaignId) { where.push('campaign_id = ?'); params.push(campaignId); }
    const { rows } = await db.query(
      `SELECT * FROM saas_linkedin_posts WHERE ${where.join(' AND ')} ORDER BY coalesce(scheduled_at, created_at) DESC LIMIT 200`,
      params
    );
    return { posts: rows.map(mapPost) };
  }

  async function getPost(ctx, postId) {
    requirePermission(ctx, 'content:read');
    return { post: await requirePost(ctx.workspace.id, postId) };
  }

  async function createPost(ctx, input = {}) {
    requirePermission(ctx, 'content:create');
    const wsId = ctx.workspace.id;
    const acc = await accounts.requireAccount(wsId, input.accountId);
    const postType = VALID_TYPES.has(input.postType) ? input.postType : 'text';
    const body = String(input.body || '').trim();
    if (!body || body.length > 3000) fail('LinkedIn post text needs 1 to 3,000 characters.');
    const visibility = VALID_VISIBILITY.has(input.visibility) ? input.visibility : 'PUBLIC';
    const assetIds = Array.isArray(input.assetIds) ? input.assetIds.map(String).filter(Boolean).slice(0, 20) : [];
    const articleUrl = postType === 'article' ? assertSafeExternalUrl(input.articleUrl, { allowLocalhost: false }) : '';
    const poll = postType === 'poll' ? normalizeLinkedInPoll(input.poll) : null;

    if (postType === 'image' && assetIds.length < 1) fail('Attach 1 image asset from the library.');
    if (postType === 'multi_image' && (assetIds.length < 2 || assetIds.length > 20)) fail('Attach 2 to 20 image assets for a multi-image post.');
    if (postType === 'video' && assetIds.length < 1) fail('Attach 1 video asset from the library.');
    if (postType === 'document' && assetIds.length < 1) fail('Attach 1 PDF/DOCX/PPTX asset from the library.');

    const id = 'lip_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const idempotencyKey = `lipost:${wsId}:${id}`;
    const scheduledAt = input.scheduledAt ? Number(input.scheduledAt) : null;
    const initialStatus = input.submitForApproval
      ? 'pending_approval'
      : scheduledAt && scheduledAt > now()
        ? 'scheduled'
        : 'draft';
    const tsDb = toDbTime(db, now());

    await db.query(
      `INSERT INTO saas_linkedin_posts(
         id, workspace_id, account_id, campaign_id, post_type, title, body, visibility,
         article_url, article_title, article_description, poll_json, asset_ids_json, uploaded_media_json,
         status, scheduled_at, idempotency_key, metadata_json, created_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, ?, ?)`,
      [
        id, wsId, acc.id, input.campaignId ? String(input.campaignId) : null, postType,
        String(input.title || '').trim().slice(0, 200), body, visibility,
        articleUrl, String(input.articleTitle || '').trim().slice(0, 200), String(input.articleDescription || '').trim().slice(0, 400),
        poll ? toDbJson(db, poll) : null,
        toDbJson(db, assetIds), initialStatus, scheduledAt ? toDbTime(db, scheduledAt) : null,
        idempotencyKey, toDbJson(db, input.metadata || {}), ctx.user.id, tsDb, tsDb
      ]
    );

    if (initialStatus === 'scheduled') {
      await queue.enqueue({
        workspaceId: wsId,
        queueName: 'linkedin',
        jobType: 'linkedin.publish',
        idempotencyKey: `li-pub-job:${id}:${scheduledAt}`,
        runAt: scheduledAt,
        payload: { workspaceId: wsId, postId: id }
      });
    }

    await audit.log({ workspaceId: wsId, actorUserId: ctx.user.id, eventType: 'linkedin_post_created', resourceType: 'linkedin_post', resourceId: id, summary: `Created ${postType} LinkedIn post (${initialStatus}).` });
    return { post: await requirePost(wsId, id) };
  }

  async function updatePost(ctx, postId, input = {}) {
    requirePermission(ctx, 'content:create');
    const wsId = ctx.workspace.id;
    const cur = await requirePost(wsId, postId);
    if (['published', 'publishing'].includes(cur.status)) fail('Published posts cannot be edited.', 409);
    const body = input.body !== undefined ? String(input.body).trim() : cur.body;
    if (!body || body.length > 3000) fail('Post text needs 1 to 3,000 characters.');
    const postType = input.postType && VALID_TYPES.has(input.postType) ? input.postType : cur.postType;
    const assetIds = Array.isArray(input.assetIds) ? input.assetIds.map(String).filter(Boolean).slice(0, 20) : cur.assetIds;
    const articleUrl = postType === 'article' && input.articleUrl !== undefined
      ? assertSafeExternalUrl(input.articleUrl, { allowLocalhost: false })
      : cur.articleUrl;
    await db.query(
      `UPDATE saas_linkedin_posts
       SET post_type = ?, title = ?, body = ?, visibility = ?, article_url = ?, article_title = ?,
           article_description = ?, asset_ids_json = ?, campaign_id = ?, updated_at = ?
       WHERE id = ? AND workspace_id = ?`,
      [
        postType,
        String(input.title ?? cur.title).trim().slice(0, 200),
        body,
        VALID_VISIBILITY.has(input.visibility) ? input.visibility : cur.visibility,
        articleUrl,
        String(input.articleTitle ?? cur.articleTitle).trim().slice(0, 200),
        String(input.articleDescription ?? cur.articleDescription).trim().slice(0, 400),
        toDbJson(db, assetIds),
        input.campaignId !== undefined ? (input.campaignId || null) : cur.campaignId,
        toDbTime(db, now()), postId, wsId
      ]
    );
    return { post: await requirePost(wsId, postId) };
  }

  async function submitForApproval(ctx, postId) {
    requirePermission(ctx, 'content:create');
    const wsId = ctx.workspace.id;
    const cur = await requirePost(wsId, postId);
    if (!['draft', 'changes_requested'].includes(cur.status)) fail(`Cannot submit a ${cur.status} post for approval.`, 409);
    await db.query("UPDATE saas_linkedin_posts SET status = 'pending_approval', updated_at = ? WHERE id = ? AND workspace_id = ?", [toDbTime(db, now()), postId, wsId]);
    return { post: await requirePost(wsId, postId) };
  }

  async function reviewPost(ctx, postId, { decision, note = '' } = {}) {
    requirePermission(ctx, 'content:approve');
    const wsId = ctx.workspace.id;
    const cur = await requirePost(wsId, postId);
    if (!['pending_approval', 'draft', 'changes_requested'].includes(cur.status)) fail(`Post is already ${cur.status}.`, 409);
    if (!['approve', 'changes_requested'].includes(decision)) fail('Decision must be "approve" or "changes_requested".');
    const nextStatus = decision === 'approve'
      ? (cur.scheduledAt && cur.scheduledAt > now() ? 'scheduled' : 'approved')
      : 'changes_requested';
    const tsDb = toDbTime(db, now());
    await db.query(
      'UPDATE saas_linkedin_posts SET status = ?, approval_note = ?, approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?',
      [nextStatus, String(note || '').slice(0, 500), decision === 'approve' ? ctx.user.id : null, decision === 'approve' ? tsDb : null, tsDb, postId, wsId]
    );
    if (nextStatus === 'scheduled') {
      await queue.enqueue({
        workspaceId: wsId,
        queueName: 'linkedin',
        jobType: 'linkedin.publish',
        idempotencyKey: `li-pub-job:${postId}:${cur.scheduledAt}`,
        runAt: cur.scheduledAt,
        payload: { workspaceId: wsId, postId }
      });
    }
    const updated = await requirePost(wsId, postId);
    await audit.log({ workspaceId: wsId, actorUserId: ctx.user.id, eventType: `linkedin_post_${nextStatus}`, resourceType: 'linkedin_post', resourceId: postId, summary: `LinkedIn post review: ${decision}.` });
    if (decision === 'approve' && onPostApproved) {
      await onPostApproved({ workspaceId: wsId, post: updated }).catch(() => {});
    }
    return { post: updated };
  }

  async function schedulePost(ctx, postId, scheduledAtMs) {
    requirePermission(ctx, 'content:publish');
    const wsId = ctx.workspace.id;
    const cur = await requirePost(wsId, postId);
    if (['published', 'publishing', 'cancelled'].includes(cur.status)) fail(`Cannot schedule a ${cur.status} post.`, 409);
    const when = Number(scheduledAtMs);
    if (!Number.isFinite(when) || when <= now() - 60_000) fail('Choose a valid future schedule time.');
    await queue.cancel({ workspaceId: wsId, idempotencyPrefix: `li-pub-job:${postId}:` });
    await db.query("UPDATE saas_linkedin_posts SET status = 'scheduled', scheduled_at = ?, last_error = '', updated_at = ? WHERE id = ? AND workspace_id = ?", [toDbTime(db, when), toDbTime(db, now()), postId, wsId]);
    await queue.enqueue({
      workspaceId: wsId,
      queueName: 'linkedin',
      jobType: 'linkedin.publish',
      idempotencyKey: `li-pub-job:${postId}:${when}`,
      runAt: when,
      payload: { workspaceId: wsId, postId }
    });
    events?.publish(wsId, 'linkedin_post_scheduled', { postId, scheduledAt: when });
    return { post: await requirePost(wsId, postId) };
  }

  async function cancelPost(ctx, postId) {
    requirePermission(ctx, 'content:publish');
    const wsId = ctx.workspace.id;
    const cur = await requirePost(wsId, postId);
    if (cur.status === 'published') fail('Already published posts cannot be cancelled.', 409);
    await queue.cancel({ workspaceId: wsId, idempotencyPrefix: `li-pub-job:${postId}:` });
    await db.query("UPDATE saas_linkedin_posts SET status = 'cancelled', updated_at = ? WHERE id = ? AND workspace_id = ?", [toDbTime(db, now()), postId, wsId]);
    return { post: await requirePost(wsId, postId) };
  }

  async function executePublishJob({ workspaceId, postId }) {
    const post = await requirePost(workspaceId, postId);
    if (post.status === 'published' && post.linkedinPostUrn) {
      return { duplicate: true, postUrn: post.linkedinPostUrn, post };
    }
    if (post.status === 'cancelled') return { skipped: 'cancelled' };

    const acc = await accounts.requireAccount(workspaceId, post.accountId);
    assertLinkedInCapability(acc, 'canPublish');

    const tsDb = toDbTime(db, now());
    await db.query(
      "UPDATE saas_linkedin_posts SET status = 'publishing', attempts = attempts + 1, updated_at = ? WHERE id = ? AND workspace_id = ?",
      [tsDb, postId, workspaceId]
    );

    // Upload any attached library assets that have not yet been uploaded to LinkedIn.
    let uploadedMedia = Array.isArray(post.uploadedMedia) ? [...post.uploadedMedia] : [];
    if (post.assetIds.length && uploadedMedia.length < post.assetIds.length) {
      const doneCount = uploadedMedia.length;
      for (let i = doneCount; i < post.assetIds.length; i++) {
        const up = await media.uploadAssetToLinkedIn({
          workspaceId,
          account: acc,
          assetId: post.assetIds[i],
          idempotencyKey: `${post.idempotencyKey}:asset:${i}`
        });
        uploadedMedia.push(up);
      }
      await db.query(
        'UPDATE saas_linkedin_posts SET uploaded_media_json = ?, updated_at = ? WHERE id = ? AND workspace_id = ?',
        [toDbJson(db, uploadedMedia), toDbTime(db, now()), postId, workspaceId]
      );
    }

    const payload = buildRestPostsPayload(post, acc.authorUrn, uploadedMedia);

    const chargeKey = `li-pub:${post.idempotencyKey}`;
    const charge = billing
      ? await billing.chargeUsage({
          workspaceId,
          provider: 'linkedin',
          category: 'post_publish',
          idempotencyKey: chargeKey,
          referenceId: postId,
          detail: `LinkedIn ${post.postType} post on ${acc.displayName}`
        })
      : { charged: 0 };

    let res;
    try {
      res = await accounts.linkedinRestFetch({
        workspaceId,
        accountId: acc.id,
        path: '/rest/posts',
        method: 'POST',
        body: payload
      });
    } catch (err) {
      // Network drop: mark failed without refunding blindly? No, throw so worker retries safely with same idempotency state.
      await db.query("UPDATE saas_linkedin_posts SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ? AND workspace_id = ?", [String(err.message).slice(0, 300), toDbTime(db, now()), postId, workspaceId]);
      throw err;
    }

    if (!res.ok) {
      const errMsg = res.error || `LinkedIn rejected post (HTTP ${res.status}).`;
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        if (billing && charge.charged > 0 && !charge.duplicate) {
          await billing.refundUsage({ workspaceId, idempotencyKey: chargeKey, credits: charge.charged, reason: `LinkedIn publish rejected: ${errMsg}` }).catch(() => {});
        }
        await db.query(
          "UPDATE saas_linkedin_posts SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
          [errMsg, toDbTime(db, now()), postId, workspaceId]
        );
        return { failed: true, retryable: false, error: errMsg, status: res.status };
      }
      // Transient 429 / 5xx -> keep last_error and throw so durable queue backs off and retries.
      await db.query(
        "UPDATE saas_linkedin_posts SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
        [errMsg, toDbTime(db, now()), postId, workspaceId]
      );
      const retryErr = new Error(errMsg);
      retryErr.code = res.status;
      throw retryErr;
    }

    const postUrn = String(res.headers?.get?.('x-restli-id') || res.headers?.get?.('X-RestLi-Id') || res.json?.id || '').trim();
    const pubTs = toDbTime(db, now());
    await db.query(
      "UPDATE saas_linkedin_posts SET status = 'published', linkedin_post_urn = ?, published_at = ?, last_error = '', credits_charged = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
      [postUrn, pubTs, Number(charge.charged || 0), pubTs, postId, workspaceId]
    );
    await audit.log({ workspaceId, eventType: 'linkedin_post_published', resourceType: 'linkedin_post', resourceId: postId, summary: `Published LinkedIn ${post.postType} post (${postUrn || 'accepted'}).` });
    events?.publish(workspaceId, 'linkedin_post_published', { postId, accountId: acc.id, postUrn });
    return { published: true, postUrn, post: await requirePost(workspaceId, postId) };
  }

  async function publishPostNow(ctx, postId) {
    requirePermission(ctx, 'content:publish');
    await requirePost(ctx.workspace.id, postId);
    const result = await executePublishJob({ workspaceId: ctx.workspace.id, postId });
    if (result.failed) fail(result.error || 'LinkedIn publish rejected.', result.status >= 400 && result.status < 500 ? 400 : 502);
    return result;
  }

  async function retryPost(ctx, postId) {
    requirePermission(ctx, 'content:publish');
    const wsId = ctx.workspace.id;
    const post = await requirePost(wsId, postId);
    if (post.status !== 'failed') fail('Only failed posts can be retried.', 409);
    await db.query("UPDATE saas_linkedin_posts SET status = 'scheduled', scheduled_at = ?, last_error = '', updated_at = ? WHERE id = ? AND workspace_id = ?", [toDbTime(db, now()), toDbTime(db, now()), postId, wsId]);
    await queue.enqueue({
      workspaceId: wsId,
      queueName: 'linkedin',
      jobType: 'linkedin.publish',
      idempotencyKey: `li-pub-retry:${postId}:${now()}`,
      runAt: now(),
      payload: { workspaceId: wsId, postId }
    });
    return { post: await requirePost(wsId, postId) };
  }

  return {
    listPosts,
    getPost,
    createPost,
    updatePost,
    submitForApproval,
    reviewPost,
    schedulePost,
    reschedulePost: schedulePost,
    cancelPost,
    publishPostNow,
    retryPost,
    executePublishJob
  };
}

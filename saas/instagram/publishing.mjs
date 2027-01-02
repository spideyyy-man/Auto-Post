// Official Instagram Content Publishing API (/media -> /media_publish + /content_publishing_limit quota check).
// Supports image, carousel (child containers -> parent CAROUSEL), reel (cover_url + status_code polling), and video.
import { randomUUID } from 'node:crypto';
import { assertSafeExternalUrl, fail } from '../security.mjs';
import { asBool, asJson, asMs, toDbBool, toDbJson, toDbTime } from '../db/index.mjs';
import { requirePermission } from '../auth.mjs';
import { assertInstagramCapability } from './accounts.mjs';

const VALID_TYPES = new Set(['image', 'carousel', 'reel', 'video']);

function mapPost(r) {
  if (!r) return null;
  return {
    id: r.id, workspaceId: r.workspace_id, accountId: r.account_id, campaignId: r.campaign_id || null,
    postType: r.post_type, caption: r.caption || '', mediaUrls: asJson(r.media_urls_json, []),
    coverUrl: r.cover_url || '', shareToFeed: asBool(r.share_to_feed),
    status: r.status, containerId: r.container_id || '', igMediaId: r.ig_media_id || '',
    permalink: r.permalink || '', scheduledAt: asMs(r.scheduled_at), publishedAt: asMs(r.published_at),
    attempts: Number(r.attempts || 0), lastError: r.last_error || '', creditsCharged: Number(r.credits_charged || 0),
    createdAt: asMs(r.created_at), updatedAt: asMs(r.updated_at)
  };
}

export function createInstagramPublishingService({ db, accounts, queue, billing, audit, events, now = Date.now, pause = ms => new Promise(r => setTimeout(r, ms)) }) {
  async function requirePost(workspaceId, postId) {
    const { rows } = await db.query('SELECT * FROM saas_instagram_posts WHERE id = ? AND workspace_id = ?', [postId, workspaceId]);
    if (!rows[0]) fail('Instagram post not found.', 404);
    return mapPost(rows[0]);
  }

  async function checkPublishingLimit(ctx, accountId) {
    requirePermission(ctx, 'instagram:read');
    const acc = await accounts.requireAccount(ctx.workspace.id, accountId);
    const res = await accounts.igGraphFetch({ workspaceId: ctx.workspace.id, accountId, path: `/${encodeURIComponent(acc.igUserId)}/content_publishing_limit?fields=quota_usage,config` });
    if (!res.ok) return { available: false, error: res.error, quotaUsage: null, quotaTotal: null };
    const d = res.json?.data?.[0] || res.json || {};
    return {
      available: true,
      quotaUsage: Number(d.quota_usage ?? 0),
      quotaTotal: Number(d.config?.quota_total ?? 50),
      quotaDuration: Number(d.config?.quota_duration ?? 86400)
    };
  }

  async function listPosts(ctx, { accountId = '', status = '' } = {}) {
    requirePermission(ctx, 'content:read');
    const where = ['workspace_id = ?'];
    const params = [ctx.workspace.id];
    if (accountId) { where.push('account_id = ?'); params.push(accountId); }
    if (status) { where.push('status = ?'); params.push(status); }
    const { rows } = await db.query(`SELECT * FROM saas_instagram_posts WHERE ${where.join(' AND ')} ORDER BY coalesce(scheduled_at, created_at) DESC LIMIT 150`, params);
    return { posts: rows.map(mapPost) };
  }

  async function createPost(ctx, input = {}) {
    requirePermission(ctx, 'content:create');
    const wsId = ctx.workspace.id;
    const acc = await accounts.requireAccount(wsId, input.accountId);
    const postType = VALID_TYPES.has(input.postType) ? input.postType : 'image';
    const mediaUrls = (Array.isArray(input.mediaUrls) ? input.mediaUrls : (input.mediaUrl ? [input.mediaUrl] : []))
      .map(u => assertSafeExternalUrl(u, { allowLocalhost: false })).slice(0, 10);
    if (!mediaUrls.length) fail('Instagram publishing requires at least one public HTTPS media URL.');
    if (postType === 'carousel' && mediaUrls.length < 2) fail('Carousel posts require 2 to 10 media URLs.');
    const coverUrl = input.coverUrl ? assertSafeExternalUrl(input.coverUrl, { allowLocalhost: false }) : '';
    const caption = String(input.caption || '').trim().slice(0, 2200);
    const scheduledAt = input.scheduledAt ? Number(input.scheduledAt) : null;
    const status = input.submitForApproval ? 'pending_approval' : (scheduledAt && scheduledAt > now() ? 'scheduled' : 'draft');
    const id = 'igp_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const tsDb = toDbTime(db, now());

    await db.query(
      `INSERT INTO saas_instagram_posts(
         id, workspace_id, account_id, campaign_id, post_type, caption, media_urls_json, cover_url, share_to_feed,
         status, scheduled_at, idempotency_key, created_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, wsId, acc.id, input.campaignId || null, postType, caption, toDbJson(db, mediaUrls), coverUrl, toDbBool(db, input.shareToFeed !== false), status, scheduledAt ? toDbTime(db, scheduledAt) : null, `igpost:${wsId}:${id}`, ctx.user.id, tsDb, tsDb]
    );
    if (status === 'scheduled') {
      await queue.enqueue({ workspaceId: wsId, queueName: 'instagram', jobType: 'instagram.publish', idempotencyKey: `ig-pub:${id}:${scheduledAt}`, runAt: scheduledAt, payload: { workspaceId: wsId, postId: id } });
    }
    return { post: await requirePost(wsId, id) };
  }

  async function waitContainerReady(workspaceId, accountId, containerId) {
    for (let i = 0; i < 6; i++) {
      const st = await accounts.igGraphFetch({ workspaceId, accountId, path: `/${encodeURIComponent(containerId)}?fields=status_code` });
      if (!st.ok) return { ok: false, error: st.error };
      const code = String(st.json?.status_code || 'FINISHED').toUpperCase();
      if (code === 'FINISHED' || code === 'PUBLISHED') return { ok: true };
      if (code === 'ERROR' || code === 'EXPIRED') return { ok: false, error: `Instagram container failed (${code}).` };
      await pause(10);
    }
    return { ok: false, error: 'Instagram media container still processing; retry shortly.' };
  }

  async function executePublishJob({ workspaceId, postId }) {
    const post = await requirePost(workspaceId, postId);
    if (post.status === 'published' && post.igMediaId) return { duplicate: true, igMediaId: post.igMediaId, post };
    if (post.status === 'cancelled') return { skipped: 'cancelled' };

    const acc = await accounts.requireAccount(workspaceId, post.accountId);
    assertInstagramCapability(acc, 'canPublish');

    // Enforce live publishing quota before attempting publish (50 / 24h rolling default).
    const lim = await accounts.igGraphFetch({ workspaceId, accountId: acc.id, path: `/${encodeURIComponent(acc.igUserId)}/content_publishing_limit?fields=quota_usage,config` });
    if (lim.ok) {
      const d = lim.json?.data?.[0] || lim.json || {};
      const used = Number(d.quota_usage ?? 0);
      const cap = Number(d.config?.quota_total ?? 50);
      if (used >= cap) {
        const msg = `Instagram 24-hour publishing limit reached (${used}/${cap}).`;
        await db.query("UPDATE saas_instagram_posts SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ?", [msg, toDbTime(db, now()), postId]);
        return { failed: true, retryable: false, status: 429, error: msg };
      }
    }

    await db.query("UPDATE saas_instagram_posts SET status = 'publishing', attempts = attempts + 1, updated_at = ? WHERE id = ?", [toDbTime(db, now()), postId]);

    const chargeKey = `ig-pub:${postId}`;
    const charge = billing
      ? await billing.chargeUsage({ workspaceId, provider: 'instagram', category: 'post_publish', idempotencyKey: chargeKey, referenceId: postId, detail: `Instagram ${post.postType} publish (@${acc.username})` })
      : { charged: 0 };

    const refundOnError = async reason => {
      if (billing && charge.charged > 0 && !charge.duplicate) {
        await billing.refundUsage({ workspaceId, idempotencyKey: chargeKey, credits: charge.charged, reason }).catch(() => {});
      }
    };

    let containerId = '';
    if (post.postType === 'carousel') {
      const childIds = [];
      for (const url of post.mediaUrls) {
        const isVideo = /\.(mp4|mov)(\?|$)/i.test(url);
        const childRes = await accounts.igGraphFetch({
          workspaceId, accountId: acc.id, method: 'POST', path: `/${encodeURIComponent(acc.igUserId)}/media`,
          body: { is_carousel_item: true, ...(isVideo ? { media_type: 'VIDEO', video_url: url } : { image_url: url }) }
        });
        if (!childRes.ok || !childRes.json?.id) {
          await refundOnError(`Carousel item failed: ${childRes.error}`);
          await db.query("UPDATE saas_instagram_posts SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ?", [childRes.error || 'Carousel child error', toDbTime(db, now()), postId]);
          return { failed: true, retryable: false, status: childRes.status, error: childRes.error };
        }
        childIds.push(String(childRes.json.id));
      }
      const parentRes = await accounts.igGraphFetch({
        workspaceId, accountId: acc.id, method: 'POST', path: `/${encodeURIComponent(acc.igUserId)}/media`,
        body: { media_type: 'CAROUSEL', children: childIds.join(','), caption: post.caption }
      });
      if (!parentRes.ok || !parentRes.json?.id) {
        await refundOnError(`Carousel container failed: ${parentRes.error}`);
        await db.query("UPDATE saas_instagram_posts SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ?", [parentRes.error || 'Carousel container error', toDbTime(db, now()), postId]);
        return { failed: true, retryable: false, status: parentRes.status, error: parentRes.error };
      }
      containerId = String(parentRes.json.id);
    } else {
      const url = post.mediaUrls[0];
      const payload = post.postType === 'image'
        ? { image_url: url, caption: post.caption }
        : post.postType === 'reel'
          ? { media_type: 'REELS', video_url: url, caption: post.caption, share_to_feed: post.shareToFeed, ...(post.coverUrl ? { cover_url: post.coverUrl } : {}) }
          : { media_type: 'VIDEO', video_url: url, caption: post.caption, ...(post.coverUrl ? { thumb_offset: 0 } : {}) };
      const cRes = await accounts.igGraphFetch({ workspaceId, accountId: acc.id, method: 'POST', path: `/${encodeURIComponent(acc.igUserId)}/media`, body: payload });
      if (!cRes.ok || !cRes.json?.id) {
        await refundOnError(`Container failed: ${cRes.error}`);
        await db.query("UPDATE saas_instagram_posts SET status = 'failed', last_error = ?, updated_at = ? WHERE id = ?", [cRes.error || 'Media container failed', toDbTime(db, now()), postId]);
        return { failed: true, retryable: false, status: cRes.status, error: cRes.error };
      }
      containerId = String(cRes.json.id);
      if (post.postType === 'reel' || post.postType === 'video') {
        const ready = await waitContainerReady(workspaceId, acc.id, containerId);
        if (!ready.ok) {
          await refundOnError(ready.error);
          await db.query("UPDATE saas_instagram_posts SET status = 'failed', container_id = ?, last_error = ?, updated_at = ? WHERE id = ?", [containerId, ready.error, toDbTime(db, now()), postId]);
          return { failed: true, retryable: true, status: 502, error: ready.error };
        }
      }
    }

    const pubRes = await accounts.igGraphFetch({
      workspaceId, accountId: acc.id, method: 'POST', path: `/${encodeURIComponent(acc.igUserId)}/media_publish`,
      body: { creation_id: containerId }
    });
    if (!pubRes.ok || !pubRes.json?.id) {
      if (pubRes.status >= 400 && pubRes.status < 500 && pubRes.status !== 429) await refundOnError(pubRes.error);
      await db.query("UPDATE saas_instagram_posts SET status = 'failed', container_id = ?, last_error = ?, updated_at = ? WHERE id = ?", [containerId, pubRes.error || 'Publish failed', toDbTime(db, now()), postId]);
      return { failed: true, retryable: pubRes.status >= 500 || pubRes.status === 429, status: pubRes.status, error: pubRes.error };
    }

    const igMediaId = String(pubRes.json.id);
    const tsDb = toDbTime(db, now());
    await db.query(
      "UPDATE saas_instagram_posts SET status = 'published', container_id = ?, ig_media_id = ?, published_at = ?, last_error = '', credits_charged = ?, updated_at = ? WHERE id = ?",
      [containerId, igMediaId, tsDb, Number(charge.charged || 0), tsDb, postId]
    );
    await audit.log({ workspaceId, eventType: 'instagram_post_published', resourceType: 'instagram_post', resourceId: postId, summary: `Published Instagram ${post.postType} (${igMediaId}).` });
    events?.publish(workspaceId, 'instagram_post_published', { postId, accountId: acc.id, igMediaId });
    return { published: true, igMediaId, post: await requirePost(workspaceId, postId) };
  }

  async function publishPostNow(ctx, postId) {
    requirePermission(ctx, 'content:publish');
    await requirePost(ctx.workspace.id, postId);
    const out = await executePublishJob({ workspaceId: ctx.workspace.id, postId });
    if (out.failed) fail(out.error || 'Instagram publish failed.', out.status === 429 ? 429 : out.status >= 400 && out.status < 500 ? 400 : 502);
    return out;
  }

  async function schedulePost(ctx, postId, scheduledAtMs) {
    requirePermission(ctx, 'content:publish');
    const wsId = ctx.workspace.id;
    const post = await requirePost(wsId, postId);
    if (['published', 'publishing', 'cancelled'].includes(post.status)) fail(`Cannot schedule a ${post.status} post.`, 409);
    const when = Number(scheduledAtMs);
    if (!Number.isFinite(when) || when <= now() - 60_000) fail('Choose a valid future time.');
    await queue.cancel({ workspaceId: wsId, idempotencyPrefix: `ig-pub:${postId}:` });
    await db.query("UPDATE saas_instagram_posts SET status = 'scheduled', scheduled_at = ?, last_error = '', updated_at = ? WHERE id = ? AND workspace_id = ?", [toDbTime(db, when), toDbTime(db, now()), postId, wsId]);
    await queue.enqueue({ workspaceId: wsId, queueName: 'instagram', jobType: 'instagram.publish', idempotencyKey: `ig-pub:${postId}:${when}`, runAt: when, payload: { workspaceId: wsId, postId } });
    return { post: await requirePost(wsId, postId) };
  }

  async function reviewPost(ctx, postId, { decision }) {
    requirePermission(ctx, 'content:approve');
    const wsId = ctx.workspace.id;
    const cur = await requirePost(wsId, postId);
    const nextStatus = decision === 'approve' ? (cur.scheduledAt && cur.scheduledAt > now() ? 'scheduled' : 'approved') : 'changes_requested';
    await db.query('UPDATE saas_instagram_posts SET status = ?, updated_at = ? WHERE id = ? AND workspace_id = ?', [nextStatus, toDbTime(db, now()), postId, wsId]);
    return { post: await requirePost(wsId, postId) };
  }

  async function retryPost(ctx, postId) {
    requirePermission(ctx, 'content:publish');
    const wsId = ctx.workspace.id;
    const post = await requirePost(wsId, postId);
    if (post.status !== 'failed') fail('Only failed posts can be retried.', 409);
    return schedulePost(ctx, postId, now() + 1000);
  }

  return { checkPublishingLimit, listPosts, createPost, executePublishJob, publishPostNow, schedulePost, reviewPost, retryPost };
}

// Official Instagram Media discovery & Reels catalog (GET /{ig_id}/media).
// Enables selecting Reels/posts visually for Comment Automations without typing raw media IDs.
import { randomUUID } from 'node:crypto';
import { fail } from '../security.mjs';
import { asMs, toDbTime } from '../db/index.mjs';
import { requirePermission } from '../auth.mjs';

function mapMedia(r, ruleCount = 0) {
  if (!r) return null;
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    accountId: r.account_id,
    igMediaId: r.ig_media_id,
    mediaType: r.media_type,
    mediaProductType: r.media_product_type,
    caption: r.caption || '',
    mediaUrl: r.media_url || '',
    thumbnailUrl: r.thumbnail_url || '',
    permalink: r.permalink || '',
    likeCount: Number(r.like_count || 0),
    commentsCount: Number(r.comments_count || 0),
    publishedAt: asMs(r.published_at),
    syncedAt: asMs(r.synced_at),
    activeRuleCount: ruleCount
  };
}

export function createInstagramMediaService({ db, accounts, now = Date.now }) {
  async function syncAccountMedia(ctx, accountId) {
    requirePermission(ctx, 'instagram:read');
    const wsId = ctx.workspace.id;
    const acc = await accounts.requireAccount(wsId, accountId);
    const res = await accounts.igGraphFetch({
      workspaceId: wsId,
      accountId: acc.id,
      path: `/${encodeURIComponent(acc.igUserId)}/media?fields=id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count&limit=50`
    });
    if (!res.ok) fail(res.error || 'Failed to sync Instagram media.', res.status >= 400 && res.status < 500 ? 400 : 502);

    const items = Array.isArray(res.json?.data) ? res.json.data : [];
    const tsDb = toDbTime(db, now());
    for (const m of items) {
      if (!m?.id) continue;
      const { rows: existing } = await db.query('SELECT id FROM saas_instagram_media WHERE account_id = ? AND ig_media_id = ?', [acc.id, String(m.id)]);
      const pubMs = m.timestamp ? Date.parse(m.timestamp) : now();
      if (existing[0]) {
        await db.query(
          `UPDATE saas_instagram_media SET media_type = ?, media_product_type = ?, caption = ?, media_url = ?, thumbnail_url = ?, permalink = ?, like_count = ?, comments_count = ?, published_at = ?, synced_at = ? WHERE id = ?`,
          [String(m.media_type || 'IMAGE'), String(m.media_product_type || 'FEED'), String(m.caption || '').slice(0, 2200), String(m.media_url || ''), String(m.thumbnail_url || ''), String(m.permalink || ''), Number(m.like_count || 0), Number(m.comments_count || 0), toDbTime(db, pubMs), tsDb, existing[0].id]
        );
      } else {
        await db.query(
          `INSERT INTO saas_instagram_media(id, workspace_id, account_id, ig_media_id, media_type, media_product_type, caption, media_url, thumbnail_url, permalink, like_count, comments_count, published_at, synced_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ['igm_' + randomUUID().replace(/-/g, '').slice(0, 16), wsId, acc.id, String(m.id), String(m.media_type || 'IMAGE'), String(m.media_product_type || 'FEED'), String(m.caption || '').slice(0, 2200), String(m.media_url || ''), String(m.thumbnail_url || ''), String(m.permalink || ''), Number(m.like_count || 0), Number(m.comments_count || 0), toDbTime(db, pubMs), tsDb]
        );
      }
    }
    await db.query('UPDATE saas_instagram_accounts SET last_synced_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?', [tsDb, tsDb, acc.id, wsId]);
    return { ok: true, synced: items.length, ...(await listMedia(ctx, { accountId: acc.id })) };
  }

  async function listMedia(ctx, { accountId = '', productType = '' } = {}) {
    requirePermission(ctx, 'instagram:read');
    const wsId = ctx.workspace.id;
    const where = ['workspace_id = ?'];
    const params = [wsId];
    if (accountId) { where.push('account_id = ?'); params.push(accountId); }
    if (productType) { where.push('media_product_type = ?'); params.push(productType.toUpperCase()); }
    const [{ rows }, { rows: ruleRows }] = await Promise.all([
      db.query(`SELECT * FROM saas_instagram_media WHERE ${where.join(' AND ')} ORDER BY published_at DESC LIMIT 100`, params),
      db.query('SELECT scope, selected_media_ids_json, enabled, account_id FROM saas_instagram_comment_rules WHERE workspace_id = ? AND enabled = ?', [wsId, db.dialect === 'postgres' ? true : 1])
    ]);
    const rules = ruleRows.map(r => {
      let ids = [];
      try { ids = typeof r.selected_media_ids_json === 'string' ? JSON.parse(r.selected_media_ids_json || '[]') : (r.selected_media_ids_json || []); } catch {}
      return { scope: r.scope, ids, accountId: r.account_id };
    });
    const media = rows.map(m => {
      const count = rules.filter(r => r.accountId === m.account_id && (
        r.scope === 'all_media' ||
        (r.scope === 'all_reels' && m.media_product_type === 'REELS') ||
        (r.scope === 'all_posts' && m.media_product_type === 'FEED') ||
        (r.scope === 'selected_media' && (r.ids.includes(m.ig_media_id) || r.ids.includes(m.id)))
      )).length;
      return mapMedia(m, count);
    });
    return { media };
  }

  async function getMedia(ctx, mediaId) {
    requirePermission(ctx, 'instagram:read');
    const { rows } = await db.query('SELECT * FROM saas_instagram_media WHERE id = ? AND workspace_id = ?', [mediaId, ctx.workspace.id]);
    if (!rows[0]) fail('Instagram media item not found.', 404);
    return { media: mapMedia(rows[0]) };
  }

  return { syncAccountMedia, listMedia, getMedia };
}

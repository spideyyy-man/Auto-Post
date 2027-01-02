// Official Instagram Insights collector.
// Never fabricates metrics — explicitly returns available:false and reason when scopes are unavailable.
import { randomUUID } from 'node:crypto';
import { asMs, toDbJson, toDbTime } from '../db/index.mjs';
import { requirePermission } from '../auth.mjs';

export function createInstagramAnalyticsService({ db, accounts, audit, now = Date.now }) {
  async function syncAccountInsights(ctx, accountId) {
    requirePermission(ctx, 'analytics:read');
    const wsId = ctx.workspace.id;
    const acc = await accounts.requireAccount(wsId, accountId);
    if (!acc.capabilities?.canReadInsights) {
      return {
        available: false,
        synced: [],
        unavailable: [{ metric: 'account_insights', reason: acc.capabilities?.insightsNote || 'Requires instagram_manage_insights via Facebook Login.' }]
      };
    }
    const res = await accounts.igGraphFetch({
      workspaceId: wsId, accountId: acc.id,
      path: `/${encodeURIComponent(acc.igUserId)}/insights?metric=reach,profile_views,views&period=day&metric_type=total_value`
    });
    if (!res.ok) return { available: false, synced: [], unavailable: [{ metric: 'account_insights', reason: res.error }] };

    const vals = {};
    for (const item of Array.isArray(res.json?.data) ? res.json.data : []) {
      vals[item.name] = item.total_value?.value ?? item.values?.[0]?.value ?? null;
    }
    const profRes = await accounts.igGraphFetch({ workspaceId: wsId, accountId: acc.id, path: `/${encodeURIComponent(acc.igUserId)}?fields=followers_count` });
    const followers = profRes.ok && profRes.json?.followers_count !== undefined ? Number(profRes.json.followers_count) : null;

    const id = 'iga_an_' + randomUUID().replace(/-/g, '').slice(0, 14);
    const tsDb = toDbTime(db, now());
    await db.query(
      `INSERT INTO saas_instagram_analytics_snapshots(id, workspace_id, account_id, scope, reach, views, profile_views, followers_total, source_endpoint, raw_summary_json, captured_at)
       VALUES (?, ?, ?, 'account', ?, ?, ?, ?, '/insights', ?, ?)`,
      [id, wsId, acc.id, vals.reach ?? null, vals.views ?? null, vals.profile_views ?? null, followers, toDbJson(db, vals), tsDb]
    );
    await audit.log({ workspaceId: wsId, actorUserId: ctx.user.id, eventType: 'instagram_insights_synced', resourceType: 'instagram_account', resourceId: acc.id, summary: 'Synced official Instagram insights snapshot.' });
    return { available: true, synced: [{ id, reach: vals.reach ?? null, views: vals.views ?? null, profileViews: vals.profile_views ?? null, followersTotal: followers }], unavailable: [] };
  }

  async function getInstagramAnalytics(ctx, { accountId = '' } = {}) {
    requirePermission(ctx, 'analytics:read');
    const wsId = ctx.workspace.id;
    const where = ['workspace_id = ?'];
    const params = [wsId];
    if (accountId) { where.push('account_id = ?'); params.push(accountId); }
    const [{ rows: snaps }, { rows: posts }, { rows: comments }, { rows: convs }, { rows: rules }] = await Promise.all([
      db.query(`SELECT * FROM saas_instagram_analytics_snapshots WHERE ${where.join(' AND ')} ORDER BY captured_at DESC LIMIT 30`, params),
      db.query('SELECT status FROM saas_instagram_posts WHERE workspace_id = ?', [wsId]),
      db.query('SELECT public_reply_text, private_reply_sent FROM saas_instagram_comments WHERE workspace_id = ?', [wsId]),
      db.query('SELECT id FROM saas_instagram_conversations WHERE workspace_id = ?', [wsId]),
      db.query('SELECT stats_matched, stats_succeeded, stats_leads FROM saas_instagram_comment_rules WHERE workspace_id = ?', [wsId])
    ]);
    const latest = snaps[0] || null;
    return {
      available: Boolean(latest),
      reason: latest ? '' : 'No official Instagram insights snapshots yet. Connect with Facebook Login + instagram_manage_insights and click Sync.',
      totals: {
        reach: latest?.reach ?? null,
        views: latest?.views ?? null,
        profileViews: latest?.profile_views ?? null,
        followers: latest?.followers_total ?? null,
        postsPublished: posts.filter(p => p.status === 'published').length,
        postsScheduled: posts.filter(p => p.status === 'scheduled').length,
        commentsTotal: comments.length,
        commentsUnanswered: comments.filter(c => !c.public_reply_text && !c.private_reply_sent).length,
        dmConversations: convs.length,
        ruleMatches: rules.reduce((s, r) => s + Number(r.stats_matched || 0), 0),
        ruleLeads: rules.reduce((s, r) => s + Number(r.stats_leads || 0), 0)
      },
      snapshots: snaps.map(s => ({ id: s.id, reach: s.reach, views: s.views, profileViews: s.profile_views, followersTotal: s.followers_total, capturedAt: asMs(s.captured_at) }))
    };
  }

  return { syncAccountInsights, getInstagramAnalytics };
}

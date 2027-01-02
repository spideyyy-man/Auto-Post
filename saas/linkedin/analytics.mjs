// Official LinkedIn Analytics collector (organization share/follower stats & memberCreatorPostAnalytics).
// Strictly honest: never fabricates metrics when scopes or API permissions are unavailable.
import { randomUUID } from 'node:crypto';
import { asJson, asMs, toDbJson, toDbTime } from '../db/index.mjs';
import { requirePermission } from '../auth.mjs';

export function createLinkedInAnalyticsService({ db, accounts, audit, now = Date.now }) {
  async function syncAccountAnalytics(ctx, accountId) {
    requirePermission(ctx, 'analytics:read');
    const wsId = ctx.workspace.id;
    const acc = await accounts.requireAccount(wsId, accountId);
    const caps = acc.capabilities || {};
    const endMs = now();
    const startMs = endMs - 30 * 86_400_000;
    const saved = [];
    const unavailable = [];

    if (acc.accountType === 'organization') {
      if (caps.canReadOrgAnalytics) {
        const res = await accounts.linkedinRestFetch({
          workspaceId: wsId,
          accountId: acc.id,
          path: `/rest/organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${encodeURIComponent(acc.organizationUrn)}`
        });
        if (res.ok) {
          const el = res.json?.elements?.[0]?.totalShareStatistics || {};
          const impressions = el.impressionCount ?? null;
          const reactions = el.likeCount ?? null;
          const comments = el.commentCount ?? null;
          const shares = el.shareCount ?? null;
          const clicks = el.clickCount ?? null;
          const engRate = impressions && impressions > 0
            ? Math.round((((reactions || 0) + (comments || 0) + (shares || 0) + (clicks || 0)) / impressions) * 10000) / 100
            : null;
          const id = 'lia_an_' + randomUUID().replace(/-/g, '').slice(0, 14);
          await db.query(
            `INSERT INTO saas_linkedin_analytics_snapshots(
               id, workspace_id, account_id, scope, period_start, period_end,
               impressions, reactions, comments, shares, clicks, engagement_rate,
               source_endpoint, raw_summary_json, captured_at
             ) VALUES (?, ?, ?, 'account', ?, ?, ?, ?, ?, ?, ?, ?, '/rest/organizationalEntityShareStatistics', ?, ?)`,
            [id, wsId, acc.id, toDbTime(db, startMs), toDbTime(db, endMs), impressions, reactions, comments, shares, clicks, engRate, toDbJson(db, el), toDbTime(db, endMs)]
          );
          saved.push({ scope: 'account', id, impressions, reactions, comments, shares, clicks, engagementRate: engRate });
        } else {
          unavailable.push({ metric: 'organization_share_statistics', reason: res.error || `HTTP ${res.status}` });
        }
      } else {
        unavailable.push({ metric: 'organization_share_statistics', reason: 'Missing r_organization_social / rw_organization_admin scope.' });
      }

      if (caps.canReadFollowerAnalytics) {
        const fRes = await accounts.linkedinRestFetch({
          workspaceId: wsId,
          accountId: acc.id,
          path: `/rest/organizationalEntityFollowerStatistics?q=organizationalEntity&organizationalEntity=${encodeURIComponent(acc.organizationUrn)}`
        });
        if (fRes.ok) {
          const el = fRes.json?.elements?.[0] || {};
          const counts = el.followerCountsByAssociationType?.[0]?.followerCounts || {};
          const organic = Number(counts.organicFollowerCount ?? 0);
          const paid = Number(counts.paidFollowerCount ?? 0);
          const total = (counts.organicFollowerCount !== undefined || counts.paidFollowerCount !== undefined) ? (organic + paid) : null;
          const id = 'lia_fl_' + randomUUID().replace(/-/g, '').slice(0, 14);
          await db.query(
            `INSERT INTO saas_linkedin_analytics_snapshots(
               id, workspace_id, account_id, scope, period_start, period_end,
               followers_total, source_endpoint, raw_summary_json, captured_at
             ) VALUES (?, ?, ?, 'follower', ?, ?, ?, '/rest/organizationalEntityFollowerStatistics', ?, ?)`,
            [id, wsId, acc.id, toDbTime(db, startMs), toDbTime(db, endMs), total, toDbJson(db, el), toDbTime(db, endMs)]
          );
          saved.push({ scope: 'follower', id, followersTotal: total });
        } else {
          unavailable.push({ metric: 'follower_statistics', reason: fRes.error || `HTTP ${fRes.status}` });
        }
      } else {
        unavailable.push({ metric: 'follower_statistics', reason: 'Missing rw_organization_admin / r_organization_admin scope.' });
      }
    } else if (caps.canReadMemberAnalytics) {
      const mRes = await accounts.linkedinRestFetch({
        workspaceId: wsId,
        accountId: acc.id,
        path: `/rest/memberCreatorPostAnalytics?q=me&queryType=IMPRESSION&aggregation=TOTAL`
      });
      if (mRes.ok) {
        const count = mRes.json?.elements?.[0]?.count ?? null;
        const id = 'lia_mb_' + randomUUID().replace(/-/g, '').slice(0, 14);
        await db.query(
          `INSERT INTO saas_linkedin_analytics_snapshots(
             id, workspace_id, account_id, scope, period_start, period_end,
             impressions, source_endpoint, raw_summary_json, captured_at
           ) VALUES (?, ?, ?, 'account', ?, ?, ?, '/rest/memberCreatorPostAnalytics', ?, ?)`,
          [id, wsId, acc.id, toDbTime(db, startMs), toDbTime(db, endMs), count, toDbJson(db, mRes.json?.elements?.[0] || {}), toDbTime(db, endMs)]
        );
        saved.push({ scope: 'account', id, impressions: count });
      } else {
        unavailable.push({ metric: 'member_creator_post_analytics', reason: mRes.error || `HTTP ${mRes.status}` });
      }
    } else {
      unavailable.push({ metric: 'member_creator_post_analytics', reason: 'Missing r_member_postAnalytics approval from LinkedIn Developer Portal.' });
    }

    await db.query('UPDATE saas_linkedin_accounts SET last_synced_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?', [toDbTime(db, endMs), toDbTime(db, endMs), acc.id, wsId]);
    await audit.log({ workspaceId: wsId, actorUserId: ctx.user.id, eventType: 'linkedin_analytics_synced', resourceType: 'linkedin_account', resourceId: acc.id, summary: `Synced LinkedIn analytics (${saved.length} snapshot(s), ${unavailable.length} unavailable metric(s)).` });
    return { synced: saved, unavailable };
  }

  async function getLinkedInAnalytics(ctx, { accountId = '', limit = 60 } = {}) {
    requirePermission(ctx, 'analytics:read');
    const wsId = ctx.workspace.id;
    const where = ['workspace_id = ?'];
    const params = [wsId];
    if (accountId) { where.push('account_id = ?'); params.push(accountId); }
    params.push(Math.max(1, Math.min(200, Number(limit) || 60)));

    const [{ rows: snaps }, { rows: postRows }, { rows: accRows }] = await Promise.all([
      db.query(`SELECT * FROM saas_linkedin_analytics_snapshots WHERE ${where.join(' AND ')} ORDER BY captured_at DESC LIMIT ?`, params),
      db.query('SELECT status, post_type, account_id FROM saas_linkedin_posts WHERE workspace_id = ?', [wsId]),
      db.query('SELECT id, display_name, account_type, status, capabilities_json FROM saas_linkedin_accounts WHERE workspace_id = ?', [wsId])
    ]);

    const mapped = snaps.map(s => ({
      id: s.id,
      accountId: s.account_id,
      postId: s.post_id || null,
      scope: s.scope,
      periodStart: asMs(s.period_start),
      periodEnd: asMs(s.period_end),
      impressions: s.impressions === null || s.impressions === undefined ? null : Number(s.impressions),
      reactions: s.reactions === null || s.reactions === undefined ? null : Number(s.reactions),
      comments: s.comments === null || s.comments === undefined ? null : Number(s.comments),
      shares: s.shares === null || s.shares === undefined ? null : Number(s.shares),
      clicks: s.clicks === null || s.clicks === undefined ? null : Number(s.clicks),
      followersTotal: s.followers_total === null || s.followers_total === undefined ? null : Number(s.followers_total),
      followersGained: s.followers_gained === null || s.followers_gained === undefined ? null : Number(s.followers_gained),
      engagementRate: s.engagement_rate === null || s.engagement_rate === undefined ? null : Number(s.engagement_rate),
      sourceEndpoint: s.source_endpoint,
      capturedAt: asMs(s.captured_at)
    }));

    const latestByAccount = new Map();
    const latestFollowers = new Map();
    for (const s of mapped) {
      if (s.scope === 'account' && !latestByAccount.has(s.accountId)) latestByAccount.set(s.accountId, s);
      if (s.scope === 'follower' && !latestFollowers.has(s.accountId)) latestFollowers.set(s.accountId, s);
    }

    const shareSnaps = [...latestByAccount.values()];
    const hasMetrics = shareSnaps.length > 0;
    const sumField = f => hasMetrics && shareSnaps.some(s => s[f] !== null) ? shareSnaps.reduce((a, s) => a + Number(s[f] || 0), 0) : null;
    const impressions = sumField('impressions');
    const reactions = sumField('reactions');
    const comments = sumField('comments');
    const shares = sumField('shares');
    const clicks = sumField('clicks');
    const followers = latestFollowers.size ? [...latestFollowers.values()].reduce((a, s) => a + Number(s.followersTotal || 0), 0) : null;
    const engagementRate = impressions && impressions > 0
      ? Math.round((((reactions || 0) + (comments || 0) + (shares || 0) + (clicks || 0)) / impressions) * 10000) / 100
      : null;

    const capabilities = accRows.map(a => {
      const c = asJson(a.capabilities_json, {});
      return { id: a.id, displayName: a.display_name, accountType: a.account_type, status: a.status, canReadAnalytics: Boolean(c.canReadAnalytics), canReadFollowerAnalytics: Boolean(c.canReadFollowerAnalytics) };
    });

    return {
      available: hasMetrics,
      reason: hasMetrics ? '' : 'No official LinkedIn analytics snapshots yet. Connect an account with analytics scopes and run Sync.',
      totals: {
        impressions,
        reactions,
        comments,
        shares,
        clicks,
        followers,
        engagementRate,
        postsPublished: postRows.filter(p => p.status === 'published').length,
        postsScheduled: postRows.filter(p => p.status === 'scheduled').length,
        postsPendingApproval: postRows.filter(p => p.status === 'pending_approval').length,
        postsFailed: postRows.filter(p => p.status === 'failed').length
      },
      accountCapabilities: capabilities,
      snapshots: mapped
    };
  }

  // Computes best-time suggestions & post-type comparison strictly from real published posts + snapshots.
  async function getBestTimesAndComparison(ctx, { accountId = '' } = {}) {
    requirePermission(ctx, 'analytics:read');
    const wsId = ctx.workspace.id;
    const where = ['workspace_id = ?'];
    const params = [wsId];
    if (accountId) { where.push('account_id = ?'); params.push(accountId); }
    const [{ rows: posts }, { rows: snaps }] = await Promise.all([
      db.query(`SELECT id, account_id, post_type, status, published_at FROM saas_linkedin_posts WHERE ${where.join(' AND ')} AND status = 'published'`, params),
      db.query(`SELECT account_id, post_id, impressions, reactions, comments, shares, engagement_rate FROM saas_linkedin_analytics_snapshots WHERE ${where.join(' AND ')}`, params)
    ]);

    const postTypeStats = {};
    const byHour = new Map();
    const byDow = new Map();
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const snapByPost = new Map(snaps.filter(s => s.post_id).map(s => [s.post_id, s]));

    for (const p of posts) {
      const pt = p.post_type || 'text';
      if (!postTypeStats[pt]) postTypeStats[pt] = { postType: pt, count: 0, withMetrics: 0, avgEngagementRate: null, totalImpressions: 0, _erSum: 0 };
      postTypeStats[pt].count++;
      const s = snapByPost.get(p.id);
      if (s && s.impressions !== null && s.impressions !== undefined) {
        postTypeStats[pt].withMetrics++;
        postTypeStats[pt].totalImpressions += Number(s.impressions || 0);
        if (s.engagement_rate !== null && s.engagement_rate !== undefined) postTypeStats[pt]._erSum += Number(s.engagement_rate);
      }
      const pub = asMs(p.published_at);
      if (pub) {
        const d = new Date(pub);
        const hr = d.getUTCHours();
        const dw = days[d.getUTCDay()];
        byHour.set(hr, (byHour.get(hr) || 0) + 1);
        byDow.set(dw, (byDow.get(dw) || 0) + 1);
      }
    }

    const comparison = Object.values(postTypeStats).map(({ _erSum, ...rest }) => ({
      ...rest,
      avgEngagementRate: rest.withMetrics > 0 ? Math.round((_erSum / rest.withMetrics) * 100) / 100 : null
    }));

    const sufficient = posts.length >= 5 && snaps.length >= 1;
    const suggestions = sufficient
      ? [...byHour.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([hour, postsCount]) => ({ hourUtc: `${String(hour).padStart(2, '0')}:00 UTC`, postsCount }))
      : [];
    const topDays = sufficient
      ? [...byDow.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([day, postsCount]) => ({ day, postsCount }))
      : [];

    return {
      sufficientData: sufficient,
      publishedCount: posts.length,
      snapshotCount: snaps.length,
      notice: sufficient
        ? 'Suggestions reflect your workspace’s own historical LinkedIn publishing timestamps and snapshots.'
        : 'Insufficient real historical data (need at least 5 published posts and 1 synced analytics snapshot). We never fabricate best-time recommendations.',
      suggestions,
      topDays,
      postTypeComparison: comparison
    };
  }

  return { syncAccountAnalytics, getLinkedInAnalytics, getBestTimesAndComparison };
}

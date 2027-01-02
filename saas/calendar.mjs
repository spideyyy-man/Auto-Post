// Unified Content Calendar (daily, weekly, monthly) aggregating LinkedIn posts and WhatsApp campaigns
// with filters (platform, account, campaign, status), approval status, and drag-and-drop rescheduling.
import { fail } from './security.mjs';
import { asMs, toDbTime } from './db/index.mjs';
import { requirePermission } from './auth.mjs';

function boundsFor(view, dateInput) {
  const d = dateInput ? new Date(dateInput) : new Date();
  const base = Number.isNaN(d.getTime()) ? new Date() : d;
  const start = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate()));
  if (view === 'day') {
    const end = new Date(start.getTime() + 86_400_000 - 1);
    return { startMs: start.getTime(), endMs: end.getTime() };
  }
  if (view === 'week') {
    const day = start.getUTCDay();
    const diff = (day + 6) % 7; // Monday start
    start.setUTCDate(start.getUTCDate() - diff);
    const end = new Date(start.getTime() + 7 * 86_400_000 - 1);
    return { startMs: start.getTime(), endMs: end.getTime() };
  }
  // month
  const mStart = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), 1));
  const mEnd = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0, 23, 59, 59, 999));
  return { startMs: mStart.getTime(), endMs: mEnd.getTime() };
}

export function createCalendarService({ db, linkedinPublishing, instagramPublishing = null, queue, now = Date.now }) {
  async function getCalendarView(ctx, { view = 'month', date = '', platform = 'all', accountId = '', campaignId = '', status = '' } = {}) {
    requirePermission(ctx, 'content:read');
    const wsId = ctx.workspace.id;
    const { startMs, endMs } = boundsFor(view, date);
    const items = [];

    if (platform === 'all' || platform === 'linkedin') {
      const [{ rows: posts }, { rows: accs }] = await Promise.all([
        db.query('SELECT * FROM saas_linkedin_posts WHERE workspace_id = ?', [wsId]),
        db.query('SELECT id, display_name FROM saas_linkedin_accounts WHERE workspace_id = ?', [wsId])
      ]);
      const accMap = new Map(accs.map(a => [a.id, a.display_name]));
      for (const p of posts) {
        if (accountId && p.account_id !== accountId) continue;
        if (campaignId && p.campaign_id !== campaignId) continue;
        if (status && p.status !== status) continue;
        const at = asMs(p.scheduled_at) || asMs(p.published_at) || asMs(p.created_at);
        if (!at || at < startMs || at > endMs) continue;
        items.push({
          id: p.id,
          itemType: 'linkedin_post',
          platform: 'linkedin',
          accountId: p.account_id,
          accountName: accMap.get(p.account_id) || 'LinkedIn',
          campaignId: p.campaign_id || null,
          title: p.title || String(p.body || '').slice(0, 60),
          preview: String(p.body || '').slice(0, 220),
          postType: p.post_type,
          status: p.status,
          scheduledAt: at,
          draggable: !['published', 'publishing', 'cancelled'].includes(p.status)
        });
      }
    }

    if ((platform === 'all' || platform === 'instagram') && instagramPublishing) {
      const [{ rows: igPosts }, { rows: igAccs }] = await Promise.all([
        db.query('SELECT * FROM saas_instagram_posts WHERE workspace_id = ?', [wsId]),
        db.query('SELECT id, username, name FROM saas_instagram_accounts WHERE workspace_id = ?', [wsId])
      ]);
      const igMap = new Map(igAccs.map(a => [a.id, a.username ? `@${a.username}` : a.name]));
      for (const p of igPosts) {
        if (accountId && p.account_id !== accountId) continue;
        if (campaignId && p.campaign_id !== campaignId) continue;
        if (status && p.status !== status) continue;
        const at = asMs(p.scheduled_at) || asMs(p.published_at) || asMs(p.created_at);
        if (!at || at < startMs || at > endMs) continue;
        items.push({
          id: p.id,
          itemType: 'instagram_post',
          platform: 'instagram',
          accountId: p.account_id,
          accountName: igMap.get(p.account_id) || 'Instagram',
          campaignId: p.campaign_id || null,
          title: String(p.caption || `Instagram ${p.post_type}`).slice(0, 60),
          preview: String(p.caption || '').slice(0, 220),
          postType: p.post_type,
          status: p.status,
          scheduledAt: at,
          draggable: !['published', 'publishing', 'cancelled'].includes(p.status)
        });
      }
    }

    if (platform === 'all' || platform === 'whatsapp') {
      const [{ rows: camps }, { rows: accs }] = await Promise.all([
        db.query('SELECT * FROM saas_campaigns WHERE workspace_id = ?', [wsId]),
        db.query('SELECT id, display_name FROM saas_whatsapp_accounts WHERE workspace_id = ?', [wsId])
      ]);
      const accMap = new Map(accs.map(a => [a.id, a.display_name]));
      for (const c of camps) {
        if (accountId && c.account_id !== accountId) continue;
        if (campaignId && c.id !== campaignId) continue;
        if (status && c.status !== status) continue;
        const at = asMs(c.scheduled_at) || asMs(c.started_at) || asMs(c.created_at);
        if (!at || at < startMs || at > endMs) continue;
        items.push({
          id: c.id,
          itemType: 'whatsapp_campaign',
          platform: 'whatsapp',
          accountId: c.account_id,
          accountName: accMap.get(c.account_id) || 'WhatsApp',
          campaignId: c.id,
          title: c.name,
          preview: `Template: ${c.template_name} (${c.total_recipients || 0} recipients)`,
          postType: 'campaign',
          status: c.status,
          scheduledAt: at,
          draggable: ['draft', 'scheduled', 'paused'].includes(c.status)
        });
      }
    }

    items.sort((a, b) => a.scheduledAt - b.scheduledAt);
    return { view, startMs, endMs, items };
  }

  async function rescheduleItem(ctx, { itemType, itemId, scheduledAt }) {
    requirePermission(ctx, 'content:publish');
    const when = Number(scheduledAt);
    if (!Number.isFinite(when) || when < now() - 60_000) fail('Drop onto a valid future date/time.');
    if (itemType === 'linkedin_post') {
      return linkedinPublishing.schedulePost(ctx, itemId, when);
    }
    if (itemType === 'instagram_post' && instagramPublishing) {
      return instagramPublishing.schedulePost(ctx, itemId, when);
    }
    if (itemType === 'whatsapp_campaign') {
      const wsId = ctx.workspace.id;
      const { rows } = await db.query('SELECT id, status FROM saas_campaigns WHERE id = ? AND workspace_id = ?', [itemId, wsId]);
      if (!rows[0]) fail('Campaign not found.', 404);
      if (!['draft', 'scheduled', 'paused'].includes(rows[0].status)) fail(`Cannot reschedule a ${rows[0].status} campaign.`, 409);
      await queue.cancel({ workspaceId: wsId, idempotencyPrefix: `camp-run:${itemId}:` });
      await db.query("UPDATE saas_campaigns SET status = 'scheduled', scheduled_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?", [toDbTime(db, when), toDbTime(db, now()), itemId, wsId]);
      await queue.enqueue({
        workspaceId: wsId,
        queueName: 'campaign',
        jobType: 'campaign.batch',
        idempotencyKey: `camp-run:${itemId}:${when}`,
        runAt: when,
        payload: { workspaceId: wsId, campaignId: itemId }
      });
      return { ok: true, itemId, scheduledAt: when };
    }
    fail('Unsupported calendar item type.');
  }

  return { getCalendarView, rescheduleItem };
}

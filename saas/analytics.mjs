// Real workspace-scoped SaaS analytics across messages, accounts, automations, campaigns, AI, agents, and credits.
import { requirePermission } from './auth.mjs';
import { asMs } from './db/index.mjs';

export function createAnalyticsService({ db, linkedinAnalytics = null, instagramAnalytics = null, leads = null, billing = null, now = Date.now }) {
  async function getWorkspaceAnalytics(ctx) {
    requirePermission(ctx, 'analytics:read');
    const wsId = ctx.workspace.id;
    const [
      { rows: msgRows },
      { rows: accRows },
      { rows: execRows },
      { rows: campRows },
      { rows: aiRows },
      { rows: walletRows },
      { rows: convRows },
      { rows: studioWfRows },
      liData,
      igData,
      crmPipeline,
      usageData
    ] = await Promise.all([
      db.query('SELECT direction, account_id, credits_charged, created_at FROM saas_messages WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 2000', [wsId]),
      db.query('SELECT id, display_name AS displayName, provider, status FROM saas_whatsapp_accounts WHERE workspace_id = ?', [wsId]),
      db.query('SELECT status, messages_sent, credits_used FROM saas_automation_executions WHERE workspace_id = ?', [wsId]),
      db.query('SELECT status, total_recipients, sent_count, delivered_count, read_count, failed_count, suppressed_count FROM saas_campaigns WHERE workspace_id = ?', [wsId]),
      db.query('SELECT status, escalated, prompt_tokens, completion_tokens, latency_ms FROM saas_ai_logs WHERE workspace_id = ?', [wsId]),
      db.query('SELECT balance_credits, total_consumed, total_credited FROM saas_wallets WHERE workspace_id = ?', [wsId]),
      db.query('SELECT status, assignee_user_id, needs_human FROM saas_conversations WHERE workspace_id = ?', [wsId]),
      db.query('SELECT id, name, enabled, run_count, success_count, failure_count FROM saas_unified_workflows WHERE workspace_id = ?', [wsId]),
      linkedinAnalytics ? linkedinAnalytics.getLinkedInAnalytics(ctx).catch(() => null) : Promise.resolve(null),
      instagramAnalytics ? instagramAnalytics.getInstagramAnalytics(ctx).catch(() => null) : Promise.resolve(null),
      leads ? leads.getPipelineSummary(ctx).catch(() => null) : Promise.resolve(null),
      billing ? billing.getUsageBreakdown(ctx).catch(() => ({ byProvider: [] })) : Promise.resolve({ byProvider: [] })
    ]);

    const today = now();
    const dailyMap = new Map();
    for (let i = 13; i >= 0; i--) {
      const d = new Date(today - i * 86_400_000);
      dailyMap.set(d.toISOString().slice(0, 10), { day: d.toISOString().slice(0, 10), sent: 0, received: 0, credits: 0 });
    }
    let totalSent = 0, totalReceived = 0;
    const byAccount = new Map(accRows.map(a => [a.id, { id: a.id, name: a.displayName || a.displayname, provider: a.provider, status: a.status, sent: 0, received: 0, credits: 0 }]));
    for (const m of msgRows) {
      const day = new Date(asMs(m.created_at) || today).toISOString().slice(0, 10);
      const bucket = dailyMap.get(day);
      const cr = Number(m.credits_charged || 0);
      const accStat = byAccount.get(m.account_id);
      if (m.direction === 'out') {
        totalSent++;
        if (bucket) { bucket.sent++; bucket.credits += cr; }
        if (accStat) { accStat.sent++; accStat.credits += cr; }
      } else {
        totalReceived++;
        if (bucket) bucket.received++;
        if (accStat) accStat.received++;
      }
    }

    const autoCompleted = execRows.filter(e => e.status === 'completed').length;
    const autoFailed = execRows.filter(e => e.status === 'failed').length;
    const autoHandoff = execRows.filter(e => e.status === 'handoff').length;

    const campTotals = campRows.reduce((s, c) => ({
      total: s.total + 1,
      recipients: s.recipients + Number(c.total_recipients || 0),
      sent: s.sent + Number(c.sent_count || 0),
      delivered: s.delivered + Number(c.delivered_count || 0),
      read: s.read + Number(c.read_count || 0),
      failed: s.failed + Number(c.failed_count || 0),
      suppressed: s.suppressed + Number(c.suppressed_count || 0)
    }), { total: 0, recipients: 0, sent: 0, delivered: 0, read: 0, failed: 0, suppressed: 0 });

    const aiEscalated = aiRows.filter(a => a.escalated === true || a.escalated === 1).length;
    const aiAvgLatency = aiRows.length ? Math.round(aiRows.reduce((s, a) => s + Number(a.latency_ms || 0), 0) / aiRows.length) : 0;

    return {
      messaging: {
        sent: totalSent,
        received: totalReceived,
        daily: [...dailyMap.values()],
        byAccount: [...byAccount.values()]
      },
      conversations: {
        total: convRows.length,
        open: convRows.filter(c => c.status === 'open').length,
        pending: convRows.filter(c => c.status === 'pending').length,
        resolved: convRows.filter(c => c.status === 'resolved').length,
        needsHuman: convRows.filter(c => c.needs_human === true || c.needs_human === 1).length,
        unassigned: convRows.filter(c => !c.assignee_user_id).length
      },
      automations: {
        totalRuns: execRows.length,
        completed: autoCompleted,
        failed: autoFailed,
        handoff: autoHandoff,
        successRate: execRows.length ? Math.round(((autoCompleted + autoHandoff) / execRows.length) * 100) : 0
      },
      campaigns: campTotals,
      ai: {
        totalRuns: aiRows.length,
        escalated: aiEscalated,
        avgLatencyMs: aiAvgLatency,
        tokensUsed: aiRows.reduce((s, a) => s + Number(a.prompt_tokens || 0) + Number(a.completion_tokens || 0), 0)
      },
      wallet: {
        balanceCredits: Number(walletRows[0]?.balance_credits || 0),
        totalConsumed: Number(walletRows[0]?.total_consumed || 0),
        totalCredited: Number(walletRows[0]?.total_credited || 0),
        usageByProvider: usageData?.byProvider || []
      },
      linkedin: liData || { available: false, reason: 'LinkedIn analytics not loaded.', totals: { impressions: null, reactions: null, comments: null, shares: null, followers: null, engagementRate: null, postsPublished: 0, postsScheduled: 0, postsPendingApproval: 0, postsFailed: 0 }, accountCapabilities: [], snapshots: [] },
      instagram: igData || { available: false, reason: 'Instagram insights not loaded.', totals: { reach: null, views: null, profileViews: null, followers: null, postsPublished: 0, postsScheduled: 0, commentsTotal: 0, commentsUnanswered: 0, dmConversations: 0, ruleMatches: 0, ruleLeads: 0 }, snapshots: [] },
      automationStudio: {
        totalWorkflows: studioWfRows.length,
        enabledWorkflows: studioWfRows.filter(w => w.enabled === true || w.enabled === 1).length,
        totalRuns: studioWfRows.reduce((s, w) => s + Number(w.run_count || 0), 0),
        succeeded: studioWfRows.reduce((s, w) => s + Number(w.success_count || 0), 0),
        failed: studioWfRows.reduce((s, w) => s + Number(w.failure_count || 0), 0),
        topWorkflows: [...studioWfRows].sort((a, b) => Number(b.run_count || 0) - Number(a.run_count || 0)).slice(0, 5).map(w => ({ id: w.id, name: w.name, runs: Number(w.run_count || 0), succeeded: Number(w.success_count || 0), failed: Number(w.failure_count || 0) }))
      },
      crm: crmPipeline ? {
        ...crmPipeline,
        conversionRate: crmPipeline.total > 0 ? Math.round(((crmPipeline.stages?.won?.count || 0) / crmPipeline.total) * 1000) / 10 : 0
      } : { total: 0, followupsDue: 0, conversionRate: 0, stages: {} },
      platformComparison: [
        { platform: 'whatsapp', outbound: totalSent, inbound: totalReceived, leads: null },
        { platform: 'instagram', postsPublished: igData?.totals?.postsPublished ?? 0, comments: igData?.totals?.commentsTotal ?? 0, dms: igData?.totals?.dmConversations ?? 0, leads: igData?.totals?.ruleLeads ?? 0 },
        { platform: 'linkedin', postsPublished: liData?.totals?.postsPublished ?? 0, impressions: liData?.totals?.impressions ?? null, reactions: liData?.totals?.reactions ?? null, comments: liData?.totals?.comments ?? null }
      ]
    };
  }

  return { getWorkspaceAnalytics };
}

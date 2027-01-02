// Fetch-standard HTTP router for Content OS SaaS.
// Exposes /health, public webhooks (/webhooks/meta, /webhooks/razorpay), /api/saas/*,
// and backward-compatible cloud bridges for /api/whatsapp and /api/inbox.
import { fail, secureHeaders } from './security.mjs';
import { requirePermission } from './auth.mjs';
import { PROVIDER_CAPABILITIES, validateInteractiveMessage } from './whatsapp/interactive.mjs';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: secureHeaders({ 'Content-Type': 'application/json' })
  });

async function readJsonBody(req, maxBytes = 8 * 1024 * 1024) {
  const ct = req.headers.get('content-type') || '';
  if (!ct.includes('application/json')) fail('JSON body required.', 415);
  const text = await req.text();
  if (text.length > maxBytes) fail('Request payload too large.', 413);
  if (!text.trim()) return {};
  try { return JSON.parse(text); } catch { fail('Invalid JSON body.', 400); }
}

export function createSaasRouter(app) {
  return async function route(req) {
    const url = new URL(req.url);
    const p = url.pathname;
    const method = req.method.toUpperCase();

    try {
      // 1. Health probe
      if (p === '/health' && method === 'GET') {
        return json({ ok: true, mode: app.localMode ? 'local' : 'cloud', db: app.db.dialect, queue: app.queue.backend, storage: app.objectStore.backend });
      }

      // 2. Public Meta WhatsApp Cloud API webhooks
      const metaWh = /^\/webhooks\/meta(?:\/([\w-]+))?$/.exec(p);
      if (metaWh) {
        if (method === 'GET') return app.accounts.handleMetaWebhookVerify({ url, accountId: metaWh[1] || null });
        if (method === 'POST') {
          const rawBody = Buffer.from(await req.arrayBuffer());
          if (rawBody.length > 2 * 1024 * 1024) return json({ error: 'Webhook payload too large' }, 413);
          return app.accounts.handleMetaWebhookEvent({ rawBody, headers: req.headers, accountId: metaWh[1] || null });
        }
        return json({ error: 'Method not allowed' }, 405);
      }

      // 3. Public Razorpay webhook
      if (p === '/webhooks/razorpay' && method === 'POST') {
        const rawBody = Buffer.from(await req.arrayBuffer());
        if (rawBody.length > 1 * 1024 * 1024) return json({ error: 'Webhook payload too large' }, 413);
        return app.billing.handleRazorpayWebhook({ rawBody, headers: req.headers });
      }

      // 3b. Public LinkedIn webhook (GET challengeCode validation + POST X-LI-Signature verification)
      if (p === '/webhooks/linkedin') {
        if (method === 'GET') return app.linkedinWebhooks.handleChallenge(url);
        if (method === 'POST') {
          const rawBody = Buffer.from(await req.arrayBuffer());
          if (rawBody.length > 2 * 1024 * 1024) return json({ error: 'Webhook payload too large' }, 413);
          return app.linkedinWebhooks.handleWebhookEvent({ rawBody, headers: req.headers });
        }
        return json({ error: 'Method not allowed' }, 405);
      }

      // 3c. Public LinkedIn OAuth 2.0 callback (validated via single-use hashed state + PKCE verifier)
      if (p === '/api/saas/linkedin/oauth/callback' && method === 'GET') {
        const code = url.searchParams.get('code') || '';
        const state = url.searchParams.get('state') || '';
        const err = url.searchParams.get('error');
        if (err) return json({ ok: false, error: url.searchParams.get('error_description') || err }, 400);
        const result = await app.linkedinAuth.completeOAuthCallback({ code, state });
        const accept = req.headers.get('accept') || '';
        if (accept.includes('text/html') && !accept.includes('application/json')) {
          return new Response(null, { status: 302, headers: secureHeaders({ Location: '/' + (result.redirectAfter || '#linkedin') }) });
        }
        return json(result);
      }

      // 3d. Public Instagram webhook (GET hub.challenge + POST X-Hub-Signature-256 verification)
      if (p === '/webhooks/instagram') {
        if (method === 'GET') return app.instagramWebhooks.handleVerify(url);
        if (method === 'POST') {
          const rawBody = Buffer.from(await req.arrayBuffer());
          if (rawBody.length > 2 * 1024 * 1024) return json({ error: 'Webhook payload too large' }, 413);
          return app.instagramWebhooks.handleEvent({ rawBody, headers: req.headers });
        }
        return json({ error: 'Method not allowed' }, 405);
      }

      // 3e. Public Instagram OAuth 2.0 callback (supports Instagram Login & Facebook Login via single-use hashed state)
      if (p === '/api/saas/instagram/oauth/callback' && method === 'GET') {
        const code = url.searchParams.get('code') || '';
        const state = url.searchParams.get('state') || '';
        const err = url.searchParams.get('error');
        if (err) return json({ ok: false, error: url.searchParams.get('error_description') || err }, 400);
        const result = await app.instagramAuth.completeOAuthCallback({ code, state });
        const accept = req.headers.get('accept') || '';
        if (accept.includes('text/html') && !accept.includes('application/json')) {
          return new Response(null, { status: 302, headers: secureHeaders({ Location: '/' + (result.redirectAfter || '#instagram') }) });
        }
        return json(result);
      }

      // Rate-limit API routes by client IP or bearer fingerprint.
      if (p.startsWith('/api/saas/')) {
        const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
        app.rateLimit(`api:${ip}`);
      }

      // 4. Public SaaS Auth routes
      if (p === '/api/saas/auth/register' && method === 'POST') {
        return json(await app.auth.registerWithSupabase(await readJsonBody(req, 16_384)));
      }
      if (p === '/api/saas/auth/login' && method === 'POST') {
        return json(await app.auth.loginWithSupabase(await readJsonBody(req, 16_384)));
      }
      if (p === '/api/saas/auth/logout' && method === 'POST') {
        const authHdr = req.headers.get('authorization') || '';
        const token = authHdr.startsWith('Bearer ') ? authHdr.slice(7).trim() : '';
        return json(await app.auth.logoutWithSupabase(token));
      }

      // 5. Backward-compatible cloud bridges for existing /api/whatsapp and /api/inbox callers.
      if (!app.localMode && (p === '/api/whatsapp' || p === '/api/inbox')) {
        const ctx = await app.auth.resolveContext(req, { requireWorkspace: false });
        if (!ctx.workspace) {
          if (p === '/api/whatsapp') return json({ available: true, status: 'unlinked', accounts: [], needsOnboarding: true, kpis: { totalAccounts: 0, connectedAccounts: 0, disconnectedAccounts: 0, messagesSent: 0, messagesReceived: 0, activeAutomations: 0, walletBalance: 0, totalCreditsConsumed: 0 }, wallet: { balanceCredits: 0, allocationBasisCredits: 0, totalPercentAllocated: 0, unallocatedPercent: 100, currencyNote: 'Create a workspace to manage WhatsApp accounts.' }, analytics: { daily: [], monthly: [], byAccount: [], totals: { sent: 0, received: 0, credits: 0 } }, recentActivity: [], metaConfig: app.accounts.meta.getOnboardingConfig() });
          return json({ auto: false, flows: [], replies: [], tags: [], tagCatalog: [], chats: [], executions: [], followupStats: { scheduled: 0, processing: 0, sent: 0, failed: 0, cancelled: 0 } });
        }
        const body = method === 'POST' ? await readJsonBody(req, 20 * 1024 * 1024) : {};
        if (p === '/api/whatsapp') {
          const action = body.action || 'status';
          if (action === 'overview' || action === 'status') {
            const wsId = ctx.workspace.id;
            const trueLit = app.db.dialect === 'postgres' ? 'true' : '1';
            const [{ accounts, metaConfig }, ov, an, flowRowsRes, convRowsRes, recentLogs] = await Promise.all([
              app.accounts.listAccounts(ctx),
              app.billing.getOverview(ctx).catch(() => ({ wallet: { balanceCredits: 0, allocationBasisCredits: 0, totalConsumed: 0, currencyNote: '' }, accounts: [] })),
              app.analytics.getWorkspaceAnalytics(ctx).catch(() => ({ messaging: { sent: 0, received: 0, daily: [], byAccount: [] }, automations: { totalRuns: 0 } })),
              app.db.query(`SELECT account_id, enabled FROM saas_automation_flows WHERE workspace_id = ?`, [wsId]),
              app.db.query(`SELECT account_id, unread_count, needs_human FROM saas_conversations WHERE workspace_id = ?`, [wsId]),
              app.audit.list({ workspaceId: wsId, limit: 25 }).catch(() => [])
            ]);
            const flowsByAcc = new Map();
            let activeAutomationsTotal = 0;
            for (const f of flowRowsRes.rows) {
              const cur = flowsByAcc.get(f.account_id) || { active: 0, total: 0 };
              cur.total++;
              if (f.enabled === true || f.enabled === 1 || String(f.enabled) === trueLit) { cur.active++; activeAutomationsTotal++; }
              flowsByAcc.set(f.account_id, cur);
            }
            const convByAcc = new Map();
            for (const c of convRowsRes.rows) {
              const cur = convByAcc.get(c.account_id) || { unread: 0, needs: 0 };
              cur.unread += Number(c.unread_count || 0);
              if (c.needs_human === true || c.needs_human === 1) cur.needs++;
              convByAcc.set(c.account_id, cur);
            }
            const bal = Number(ov.wallet.balanceCredits || 0);
            const basis = Number(ov.wallet.allocationBasisCredits || bal);
            const pctTotal = accounts.reduce((s, a) => s + (a.allocation?.mode === 'percentage' ? Number(a.allocation.percent || 0) : 0), 0);
            const connected = accounts.filter(a => a.status === 'open').length;
            const monthlyMap = new Map();
            for (const d of an.messaging.daily || []) {
              const mo = String(d.day || '').slice(0, 7);
              if (!mo) continue;
              const cur = monthlyMap.get(mo) || { month: mo, sent: 0, received: 0, credits: 0 };
              cur.sent += Number(d.sent || 0); cur.received += Number(d.received || 0); cur.credits += Number(d.credits || 0);
              monthlyMap.set(mo, cur);
            }
            return json({
              available: true,
              status: connected > 0 ? 'open' : 'unlinked',
              accounts: accounts.map(a => {
                const mode = a.allocation?.mode || 'shared';
                const usedCredits = Number(a.allocation?.creditsUsed || 0);
                const usedMsgs = Number(a.allocation?.messagesUsed || 0);
                let remainingCredits = bal, utilizationPct = 0, warningState = bal <= 0 ? 'exhausted' : 'ok';
                if (mode === 'percentage') {
                  const allowance = Math.floor(basis * (Number(a.allocation.percent || 0) / 100));
                  remainingCredits = Math.max(0, Math.min(bal, allowance - usedCredits));
                  utilizationPct = allowance > 0 ? Math.min(100, Math.round((usedCredits / allowance) * 100)) : 0;
                  warningState = remainingCredits <= 0 ? 'exhausted' : utilizationPct >= 80 ? 'low' : 'ok';
                } else if (mode === 'message_count') {
                  const lim = Number(a.allocation.messageLimit || 0);
                  remainingCredits = Math.max(0, lim - usedMsgs);
                  utilizationPct = lim > 0 ? Math.min(100, Math.round((usedMsgs / lim) * 100)) : 0;
                  warningState = remainingCredits <= 0 ? 'exhausted' : utilizationPct >= 80 ? 'low' : 'ok';
                }
                const fStat = flowsByAcc.get(a.id) || { active: 0, total: 0 };
                const cStat = convByAcc.get(a.id) || { unread: 0, needs: 0 };
                const mStat = an.messaging.byAccount.find(x => x.id === a.id) || { sent: 0, received: 0, credits: 0 };
                return {
                  ...a,
                  allocation: { ...a.allocation, remainingCredits, warningState, utilizationPct },
                  stats: { messagesSent: mStat.sent, messagesReceived: mStat.received, creditsConsumed: mStat.credits, activeAutomations: fStat.active, totalAutomations: fStat.total, unreadCount: cStat.unread, needsCount: cStat.needs }
                };
              }),
              kpis: { totalAccounts: accounts.length, connectedAccounts: connected, disconnectedAccounts: accounts.length - connected, messagesSent: an.messaging.sent, messagesReceived: an.messaging.received, activeAutomations: activeAutomationsTotal, walletBalance: bal, totalCreditsConsumed: ov.wallet.totalConsumed },
              wallet: { balanceCredits: bal, allocationBasisCredits: basis, totalPercentAllocated: Math.round(pctTotal * 100) / 100, unallocatedPercent: Math.max(0, Math.round((100 - pctTotal) * 100) / 100), currencyNote: ov.wallet.currencyNote },
              analytics: { daily: an.messaging.daily, monthly: [...monthlyMap.values()], byAccount: an.messaging.byAccount, totals: { sent: an.messaging.sent, received: an.messaging.received, credits: ov.wallet.totalConsumed }, automation: an.automations },
              recentActivity: recentLogs.map(l => ({ id: l.id, type: l.eventType, accountId: l.resourceType === 'whatsapp_account' ? l.resourceId : null, detail: l.summary, at: l.createdAt })),
              metaConfig
            });
          }
          if (action === 'create-account') return json(await app.accounts.createAccount(ctx, body));
          if (action === 'delete-account') return json(await app.accounts.deleteAccount(ctx, body.accountId));
          if (action === 'meta-configure') return json(await app.accounts.configureMeta(ctx, body.accountId, body));
          if (action === 'connect-account') return json(await app.accounts.verifyMetaAccount(ctx, body.accountId));
          if (action === 'send-template') return json(await app.crm.sendFromApi(ctx, { accountId: body.accountId, to: body.to, template: { name: body.templateName, languageCode: body.languageCode || 'en_US', category: body.category || 'utility' }, text: body.caption || '' }));
          if (action === 'tags') return json(await app.crm.listTags(ctx, body.accountId));
          if (action === 'create-tag') return json(await app.crm.createTag(ctx, body));
          if (action === 'delete-tag') return json(await app.crm.deleteTag(ctx, body.tagId));
          if (action === 'followups') return json({ followups: [], stats: { scheduled: 0, processing: 0, sent: 0, failed: 0, cancelled: 0 } });
          if (action === 'wallet-topup') return json(await app.billing.manualTopup(ctx, body));
          if (action === 'wallet-allocation') return json(await app.billing.setAccountAllocation(ctx, body.accountId, body));
          return json({ available: true, status: 'unlinked', accounts: (await app.accounts.listAccounts(ctx)).accounts });
        }

        // /api/inbox compatibility
        const action = body.action || 'view';
        if (action === 'view') {
          const [{ conversations }, { flows }, { replies }, { tags }, { executions }] = await Promise.all([
            app.crm.listConversations(ctx, { accountId: body.accountId || '' }),
            app.automations.listFlows(ctx, body.accountId || ''),
            app.crm.listSavedReplies(ctx),
            app.crm.listTags(ctx, body.accountId || null),
            app.automations.listExecutions(ctx, { accountId: body.accountId || '' })
          ]);
          return json({
            accountId: body.accountId || null,
            auto: flows.some(f => f.enabled),
            flows: flows.map(f => ({ ...f, on: f.enabled })),
            replies: replies.map(r => ({ id: r.id, text: r.body })),
            tags,
            tagCatalog: tags,
            chats: conversations.map(c => ({ id: c.id, name: c.name, last: c.lastMessagePreview, me: c.lastMessageDirection === 'out', unread: c.unreadCount, needs: c.needsReason, tags: c.tags.map(t => t.name), at: c.lastMessageAt, status: c.status, assigneeUserId: c.assigneeUserId })),
            executions,
            followupStats: { scheduled: 0, processing: 0, sent: 0, failed: 0, cancelled: 0 }
          });
        }
        if (action === 'chat') {
          const data = await app.crm.getConversation(ctx, body.id);
          return json({ chat: { id: data.conversation.id, name: data.conversation.name, tags: data.conversation.tags.map(t => t.name), details: data.conversation.attributes, needs: data.conversation.needsReason, messages: data.messages.map(m => ({ id: m.id, me: m.direction === 'out', text: m.body, at: m.createdAt, status: m.status, auto: m.isAuto })), notes: data.notes, status: data.conversation.status, assigneeUserId: data.conversation.assigneeUserId } });
        }
        if (action === 'send') {
          const sent = await app.crm.sendFromApi(ctx, { accountId: body.accountId, conversationId: body.id, to: /^\d+$/.test(body.id) ? body.id : '', text: body.text || '', idempotencyKey: body.key });
          const data = await app.crm.getConversation(ctx, sent.conversationId);
          return json({ chat: { id: data.conversation.id, name: data.conversation.name, tags: data.conversation.tags.map(t => t.name), details: data.conversation.attributes, messages: data.messages.map(m => ({ id: m.id, me: m.direction === 'out', text: m.body, at: m.createdAt, status: m.status, auto: m.isAuto })) } });
        }
        if (action === 'save-flow') return json(await app.automations.saveFlow(ctx, { accountId: body.accountId, id: body.id, ...(body.flow || body) }));
        if (action === 'switch-flow') return json(await app.automations.toggleFlow(ctx, body.id, body.on));
        if (action === 'delete-flow') return json(await app.automations.deleteFlow(ctx, body.id));
        if (action === 'save-reply') return json(await app.crm.createSavedReply(ctx, { accountId: body.accountId, body: body.text }));
        if (action === 'delete-reply') return json(await app.crm.deleteSavedReply(ctx, body.id));
        if (action === 'set-tags') return json(await app.crm.setContactTags(ctx, (await app.crm.getConversation(ctx, body.id, { markRead: false })).conversation.contactId, body.tags));
        return json({ ok: true });
      }

      if (!p.startsWith('/api/saas/')) return null;

      // 6. Authenticated /api/saas/* endpoints
      if (p === '/api/saas/me' && method === 'GET') {
        const ctx = await app.auth.resolveContext(req, { requireWorkspace: false, allowSuspended: true });
        return json({
          user: ctx.user,
          activeWorkspace: ctx.workspace,
          role: ctx.role,
          workspaces: ctx.memberships,
          providerCapabilities: PROVIDER_CAPABILITIES,
          metaConfig: app.accounts.meta.getOnboardingConfig()
        });
      }

      if (p === '/api/saas/workspaces' && method === 'POST') {
        const ctx = await app.auth.resolveContext(req, { requireWorkspace: false });
        const body = await readJsonBody(req, 16_384);
        const created = await app.workspaces.createWorkspace(ctx.user, body);
        return json({ workspace: created }, 201);
      }

      if (p === '/api/saas/workspaces' && method === 'GET') {
        const ctx = await app.auth.resolveContext(req, { requireWorkspace: false, allowSuspended: true });
        return json({ workspaces: ctx.memberships });
      }

      if (p === '/api/saas/invitations/accept' && method === 'POST') {
        const ctx = await app.auth.resolveContext(req, { requireWorkspace: false });
        const body = await readJsonBody(req, 4096);
        return json(await app.workspaces.acceptInvitation(ctx.user, body.token));
      }

      // Platform Admin routes (strictly super_admin; no workspace header required)
      if (p.startsWith('/api/saas/admin/')) {
        const ctx = await app.auth.resolveContext(req, { requireWorkspace: false, allowSuspended: true });
        if (p === '/api/saas/admin/overview' && method === 'GET') return json(await app.admin.getOverview(ctx));
        if (p === '/api/saas/admin/audit-logs' && method === 'GET') {
          return json(await app.admin.listAuditLogs(ctx, { workspaceId: url.searchParams.get('workspaceId') || null, eventType: url.searchParams.get('eventType') || '', limit: Number(url.searchParams.get('limit') || 100) }));
        }
        const wsStatusM = /^\/api\/saas\/admin\/workspaces\/([\w-]+)\/status$/.exec(p);
        if (wsStatusM && method === 'POST') return json(await app.admin.setWorkspaceStatus(ctx, wsStatusM[1], await readJsonBody(req, 4096)));
        const wsCredM = /^\/api\/saas\/admin\/workspaces\/([\w-]+)\/credits$/.exec(p);
        if (wsCredM && method === 'POST') return json(await app.admin.adjustWorkspaceCredits(ctx, wsCredM[1], await readJsonBody(req, 4096)));
        return json({ error: 'Not found' }, 404);
      }

      // All remaining endpoints require a verified active workspace membership.
      const ctx = await app.auth.resolveContext(req, { requireWorkspace: true });
      if (typeof app.db.withContext === 'function') return await app.db.withContext({ userId: ctx.user.id, workspaceId: ctx.workspace.id }, () => routeWorkspaceRequest(ctx));
      return await routeWorkspaceRequest(ctx);

      async function routeWorkspaceRequest(ctx) {
      // SSE real-time stream (workspace-isolated)
      if (p === '/api/saas/events' && method === 'GET') {
        requirePermission(ctx, 'crm:read');
        return app.events.createSseResponse(ctx.workspace.id, req.signal);
      }

      // Workspace settings & deletion
      if (p === '/api/saas/workspace' && method === 'GET') return json(await app.workspaces.getWorkspaceDetails(ctx));
      if (p === '/api/saas/workspace' && method === 'POST') return json(await app.workspaces.updateWorkspace(ctx, await readJsonBody(req, 16_384)));
      if (p === '/api/saas/workspace/delete' && method === 'POST') return json(await app.workspaces.deleteWorkspace(ctx, await readJsonBody(req, 4096)));

      // Team & RBAC
      if (p === '/api/saas/team' && method === 'GET') return json(await app.workspaces.listTeam(ctx));
      if (p === '/api/saas/team/invite' && method === 'POST') return json(await app.workspaces.inviteMember(ctx, await readJsonBody(req, 4096)), 201);
      const revM = /^\/api\/saas\/team\/invitations\/([\w-]+)\/revoke$/.exec(p);
      if (revM && method === 'POST') return json(await app.workspaces.revokeInvitation(ctx, revM[1]));
      const memRoleM = /^\/api\/saas\/team\/members\/([\w-]+)\/role$/.exec(p);
      if (memRoleM && method === 'POST') {
        const b = await readJsonBody(req, 4096);
        return json(await app.workspaces.updateMemberRole(ctx, memRoleM[1], b.role));
      }
      const memDelM = /^\/api\/saas\/team\/members\/([\w-]+)$/.exec(p);
      if (memDelM && method === 'DELETE') return json(await app.workspaces.removeMember(ctx, memDelM[1]));

      // WhatsApp accounts & onboarding
      if (p === '/api/saas/accounts' && method === 'GET') return json(await app.accounts.listAccounts(ctx));
      if (p === '/api/saas/accounts' && method === 'POST') return json(await app.accounts.createAccount(ctx, await readJsonBody(req, 16_384)), 201);
      const accMetaM = /^\/api\/saas\/accounts\/([\w-]+)\/meta$/.exec(p);
      if (accMetaM && method === 'POST') return json(await app.accounts.configureMeta(ctx, accMetaM[1], await readJsonBody(req, 16_384)));
      const accRotM = /^\/api\/saas\/accounts\/([\w-]+)\/rotate$/.exec(p);
      if (accRotM && method === 'POST') return json(await app.accounts.rotateCredentials(ctx, accRotM[1], await readJsonBody(req, 16_384)));
      const accVerM = /^\/api\/saas\/accounts\/([\w-]+)\/verify$/.exec(p);
      if (accVerM && method === 'POST') return json(await app.accounts.verifyMetaAccount(ctx, accVerM[1]));
      const accEmbM = /^\/api\/saas\/accounts\/([\w-]+)\/embedded-signup$/.exec(p);
      if (accEmbM && method === 'POST') return json(await app.accounts.completeEmbeddedSignup(ctx, accEmbM[1], await readJsonBody(req, 16_384)));
      const accDelM = /^\/api\/saas\/accounts\/([\w-]+)$/.exec(p);
      if (accDelM && method === 'DELETE') return json(await app.accounts.deleteAccount(ctx, accDelM[1]));

      // Message Templates
      if (p === '/api/saas/templates' && method === 'GET') return json(await app.accounts.listTemplates(ctx, url.searchParams.get('accountId')));
      if (p === '/api/saas/templates' && method === 'POST') return json(await app.accounts.saveTemplate(ctx, await readJsonBody(req, 32_768)));
      if (p === '/api/saas/templates/sync' && method === 'POST') {
        const b = await readJsonBody(req, 4096);
        return json(await app.accounts.syncMetaTemplates(ctx, b.accountId));
      }

      // Interactive validation helper
      if (p === '/api/saas/interactive/validate' && method === 'POST') {
        requirePermission(ctx, 'crm:reply');
        return json({ interactive: validateInteractiveMessage(await readJsonBody(req, 32_768)) });
      }

      // CRM & Inbox
      if (p === '/api/saas/crm/conversations' && method === 'GET') {
        return json(await app.crm.listConversations(ctx, {
          accountId: url.searchParams.get('accountId') || '',
          status: url.searchParams.get('status') || '',
          assigneeId: url.searchParams.get('assigneeId') || '',
          tag: url.searchParams.get('tag') || '',
          search: url.searchParams.get('search') || '',
          unreadOnly: url.searchParams.get('unreadOnly') === '1'
        }));
      }
      const cnvM = /^\/api\/saas\/crm\/conversations\/([\w-]+)$/.exec(p);
      if (cnvM && method === 'GET') return json(await app.crm.getConversation(ctx, cnvM[1]));
      if (cnvM && method === 'POST') return json(await app.crm.updateConversation(ctx, cnvM[1], await readJsonBody(req, 8192)));
      const cnvNoteM = /^\/api\/saas\/crm\/conversations\/([\w-]+)\/notes$/.exec(p);
      if (cnvNoteM && method === 'POST') {
        const b = await readJsonBody(req, 8192);
        return json(await app.crm.addNote(ctx, cnvNoteM[1], b.body), 201);
      }
      const cntM = /^\/api\/saas\/crm\/contacts\/([\w-]+)$/.exec(p);
      if (cntM && method === 'POST') return json(await app.crm.updateContactAttributes(ctx, cntM[1], await readJsonBody(req, 16_384)));
      const cntTagM = /^\/api\/saas\/crm\/contacts\/([\w-]+)\/tags$/.exec(p);
      if (cntTagM && method === 'POST') {
        const b = await readJsonBody(req, 4096);
        return json(await app.crm.setContactTags(ctx, cntTagM[1], b.tags || []));
      }
      if (p === '/api/saas/crm/messages/send' && method === 'POST') {
        return json(await app.crm.sendFromApi(ctx, await readJsonBody(req, 20 * 1024 * 1024)));
      }
      if (p === '/api/saas/crm/tags' && method === 'GET') return json(await app.crm.listTags(ctx, url.searchParams.get('accountId')));
      if (p === '/api/saas/crm/tags' && method === 'POST') return json(await app.crm.createTag(ctx, await readJsonBody(req, 4096)), 201);
      const tagDelM = /^\/api\/saas\/crm\/tags\/([\w-]+)$/.exec(p);
      if (tagDelM && method === 'DELETE') return json(await app.crm.deleteTag(ctx, tagDelM[1]));
      if (p === '/api/saas/crm/saved-replies' && method === 'GET') return json(await app.crm.listSavedReplies(ctx));
      if (p === '/api/saas/crm/saved-replies' && method === 'POST') return json(await app.crm.createSavedReply(ctx, await readJsonBody(req, 8192)));
      const repDelM = /^\/api\/saas\/crm\/saved-replies\/([\w-]+)$/.exec(p);
      if (repDelM && method === 'DELETE') return json(await app.crm.deleteSavedReply(ctx, repDelM[1]));

      // Automations & durable jobs
      if (p === '/api/saas/automations' && method === 'GET') return json(await app.automations.listFlows(ctx, url.searchParams.get('accountId') || ''));
      if (p === '/api/saas/automations' && method === 'POST') return json(await app.automations.saveFlow(ctx, await readJsonBody(req, 65_536)));
      const flwTogM = /^\/api\/saas\/automations\/([\w-]+)\/toggle$/.exec(p);
      if (flwTogM && method === 'POST') {
        const b = await readJsonBody(req, 1024);
        return json(await app.automations.toggleFlow(ctx, flwTogM[1], b.enabled));
      }
      const flwDelM = /^\/api\/saas\/automations\/([\w-]+)$/.exec(p);
      if (flwDelM && method === 'DELETE') return json(await app.automations.deleteFlow(ctx, flwDelM[1]));
      if (p === '/api/saas/automations/executions' && method === 'GET') {
        return json(await app.automations.listExecutions(ctx, { accountId: url.searchParams.get('accountId') || '', status: url.searchParams.get('status') || '' }));
      }
      const exCtrlM = /^\/api\/saas\/automations\/executions\/([\w-]+)\/control$/.exec(p);
      if (exCtrlM && method === 'POST') {
        const b = await readJsonBody(req, 1024);
        return json(await app.automations.controlExecution(ctx, exCtrlM[1], b.action));
      }
      if (p === '/api/saas/jobs' && method === 'GET') {
        requirePermission(ctx, 'automations:read');
        return json({ jobs: await app.queue.listJobs(ctx.workspace.id, { queueName: url.searchParams.get('queue') || '', status: url.searchParams.get('status') || '' }) });
      }
      const jobRetryM = /^\/api\/saas\/jobs\/([\w-]+)\/retry$/.exec(p);
      if (jobRetryM && method === 'POST') {
        requirePermission(ctx, 'automations:manage');
        return json({ ok: await app.queue.retryJob(ctx.workspace.id, jobRetryM[1]) });
      }
      const jobCanM = /^\/api\/saas\/jobs\/([\w-]+)\/cancel$/.exec(p);
      if (jobCanM && method === 'POST') {
        requirePermission(ctx, 'automations:manage');
        return json({ cancelled: await app.queue.cancel({ workspaceId: ctx.workspace.id, id: jobCanM[1] }) });
      }

      // Campaigns
      if (p === '/api/saas/campaigns' && method === 'GET') return json(await app.campaigns.listCampaigns(ctx));
      if (p === '/api/saas/campaigns' && method === 'POST') return json(await app.campaigns.createCampaign(ctx, await readJsonBody(req, 32_768)), 201);
      const cmpM = /^\/api\/saas\/campaigns\/([\w-]+)$/.exec(p);
      if (cmpM && method === 'GET') return json(await app.campaigns.getCampaign(ctx, cmpM[1]));
      const cmpCtrlM = /^\/api\/saas\/campaigns\/([\w-]+)\/control$/.exec(p);
      if (cmpCtrlM && method === 'POST') {
        const b = await readJsonBody(req, 1024);
        return json(await app.campaigns.controlCampaign(ctx, cmpCtrlM[1], b.action));
      }

      // AI & Knowledge Bases
      if (p === '/api/saas/ai/config' && method === 'GET') return json(await app.aiKb.getConfig(ctx));
      if (p === '/api/saas/ai/config' && method === 'POST') return json(await app.aiKb.saveConfig(ctx, await readJsonBody(req, 16_384)));
      if (p === '/api/saas/ai/knowledge-bases' && method === 'GET') return json(await app.aiKb.listKnowledgeBases(ctx));
      if (p === '/api/saas/ai/knowledge-bases' && method === 'POST') return json(await app.aiKb.createKnowledgeBase(ctx, await readJsonBody(req, 8192)), 201);
      const kbDocM = /^\/api\/saas\/ai\/knowledge-bases\/([\w-]+)\/documents$/.exec(p);
      if (kbDocM && method === 'GET') return json(await app.aiKb.listDocuments(ctx, kbDocM[1]));
      if (kbDocM && method === 'POST') return json(await app.aiKb.uploadDocument(ctx, kbDocM[1], await readJsonBody(req, 8 * 1024 * 1024)), 201);
      const docDelM = /^\/api\/saas\/ai\/documents\/([\w-]+)$/.exec(p);
      if (docDelM && method === 'DELETE') return json(await app.aiKb.deleteDocument(ctx, docDelM[1]));
      if (p === '/api/saas/ai/retrieve' && method === 'POST') {
        requirePermission(ctx, 'ai:use');
        const b = await readJsonBody(req, 8192);
        return json({ results: await app.aiKb.retrieve(ctx.workspace.id, b.knowledgeBaseId || null, b.query || '') });
      }
      if (p === '/api/saas/ai/ask' && method === 'POST') {
        requirePermission(ctx, 'ai:use');
        const b = await readJsonBody(req, 16_384);
        return json(await app.aiKb.generateSupportReply({ workspaceId: ctx.workspace.id, kbId: b.knowledgeBaseId || null, customerMessage: b.message || '', customPrompt: b.prompt || '' }));
      }
      if (p === '/api/saas/ai/logs' && method === 'GET') return json(await app.aiKb.listLogs(ctx));

      // Billing & Razorpay
      if (p === '/api/saas/billing/overview' && method === 'GET') {
        const [ov, usage] = await Promise.all([app.billing.getOverview(ctx), app.billing.getUsageBreakdown(ctx).catch(() => ({ byProvider: [] }))]);
        return json({ ...ov, usageByProvider: usage.byProvider });
      }
      if (p === '/api/saas/billing/usage' && method === 'GET') return json(await app.billing.getUsageBreakdown(ctx));
      if (p === '/api/saas/billing/orders' && method === 'POST') return json(await app.billing.createRazorpayOrder(ctx, await readJsonBody(req, 4096)), 201);
      if (p === '/api/saas/billing/verify' && method === 'POST') return json(await app.billing.verifyCheckoutPayment(ctx, await readJsonBody(req, 4096)));
      if (p === '/api/saas/billing/topup' && method === 'POST') return json(await app.billing.manualTopup(ctx, await readJsonBody(req, 4096)));
      if (p === '/api/saas/billing/allocation' && method === 'POST') {
        const b = await readJsonBody(req, 4096);
        return json(await app.billing.setAccountAllocation(ctx, b.accountId, b));
      }
      const rcptM = /^\/api\/saas\/billing\/orders\/([\w-]+)\/receipt$/.exec(p);
      if (rcptM && method === 'GET') return json(await app.billing.getReceipt(ctx, rcptM[1]));

      // ---- LinkedIn First-Class Platform Routes ----
      if (p === '/api/saas/linkedin/oauth/start' && method === 'POST') return json(await app.linkedinAuth.startOAuth(ctx, await readJsonBody(req, 4096)));
      if (p === '/api/saas/linkedin/accounts' && method === 'GET') return json(await app.linkedinAccounts.listAccounts(ctx));
      const liHealthM = /^\/api\/saas\/linkedin\/accounts\/([\w-]+)\/health$/.exec(p);
      if (liHealthM && method === 'POST') return json(await app.linkedinAccounts.checkHealth(ctx, liHealthM[1]));
      const liRefM = /^\/api\/saas\/linkedin\/accounts\/([\w-]+)\/refresh$/.exec(p);
      if (liRefM && method === 'POST') {
        requirePermission(ctx, 'linkedin:manage');
        return json(await app.linkedinAuth.refreshAccountToken(ctx.workspace.id, liRefM[1]));
      }
      const liDiscM = /^\/api\/saas\/linkedin\/accounts\/([\w-]+)\/disconnect$/.exec(p);
      if (liDiscM && method === 'POST') return json(await app.linkedinAccounts.disconnectAccount(ctx, liDiscM[1]));
      const liDelM = /^\/api\/saas\/linkedin\/accounts\/([\w-]+)$/.exec(p);
      if (liDelM && method === 'DELETE') return json(await app.linkedinAccounts.deleteAccount(ctx, liDelM[1]));

      // LinkedIn Posts & Publishing Queue
      if (p === '/api/saas/linkedin/posts' && method === 'GET') {
        return json(await app.linkedinPublishing.listPosts(ctx, { accountId: url.searchParams.get('accountId') || '', status: url.searchParams.get('status') || '', campaignId: url.searchParams.get('campaignId') || '' }));
      }
      if (p === '/api/saas/linkedin/posts' && method === 'POST') return json(await app.linkedinPublishing.createPost(ctx, await readJsonBody(req, 65_536)), 201);
      const liPostM = /^\/api\/saas\/linkedin\/posts\/([\w-]+)$/.exec(p);
      if (liPostM && method === 'GET') return json(await app.linkedinPublishing.getPost(ctx, liPostM[1]));
      if (liPostM && method === 'POST') return json(await app.linkedinPublishing.updatePost(ctx, liPostM[1], await readJsonBody(req, 65_536)));
      const liSubM = /^\/api\/saas\/linkedin\/posts\/([\w-]+)\/submit$/.exec(p);
      if (liSubM && method === 'POST') return json(await app.linkedinPublishing.submitForApproval(ctx, liSubM[1]));
      const liRevM = /^\/api\/saas\/linkedin\/posts\/([\w-]+)\/review$/.exec(p);
      if (liRevM && method === 'POST') return json(await app.linkedinPublishing.reviewPost(ctx, liRevM[1], await readJsonBody(req, 4096)));
      const liSchM = /^\/api\/saas\/linkedin\/posts\/([\w-]+)\/schedule$/.exec(p);
      if (liSchM && method === 'POST') {
        const b = await readJsonBody(req, 4096);
        return json(await app.linkedinPublishing.schedulePost(ctx, liSchM[1], b.scheduledAt));
      }
      const liPubM = /^\/api\/saas\/linkedin\/posts\/([\w-]+)\/publish$/.exec(p);
      if (liPubM && method === 'POST') return json(await app.linkedinPublishing.publishPostNow(ctx, liPubM[1]));
      const liRtyM = /^\/api\/saas\/linkedin\/posts\/([\w-]+)\/retry$/.exec(p);
      if (liRtyM && method === 'POST') return json(await app.linkedinPublishing.retryPost(ctx, liRtyM[1]));
      const liCanM = /^\/api\/saas\/linkedin\/posts\/([\w-]+)\/cancel$/.exec(p);
      if (liCanM && method === 'POST') return json(await app.linkedinPublishing.cancelPost(ctx, liCanM[1]));
      const liSyncCM = /^\/api\/saas\/linkedin\/posts\/([\w-]+)\/comments\/sync$/.exec(p);
      if (liSyncCM && method === 'POST') return json(await app.linkedinEngagement.syncPostComments(ctx, liSyncCM[1]));

      // LinkedIn Analytics & Engagement
      if (p === '/api/saas/linkedin/analytics' && method === 'GET') {
        return json(await app.linkedinAnalytics.getLinkedInAnalytics(ctx, { accountId: url.searchParams.get('accountId') || '' }));
      }
      if (p === '/api/saas/linkedin/insights/best-times' && method === 'GET') {
        return json(await app.linkedinAnalytics.getBestTimesAndComparison(ctx, { accountId: url.searchParams.get('accountId') || '' }));
      }
      if (p === '/api/saas/linkedin/analytics/sync' && method === 'POST') {
        const b = await readJsonBody(req, 4096);
        return json(await app.linkedinAnalytics.syncAccountAnalytics(ctx, b.accountId));
      }
      if (p === '/api/saas/linkedin/engagements' && method === 'GET') {
        return json(await app.linkedinEngagement.listEngagements(ctx, { accountId: url.searchParams.get('accountId') || '', status: url.searchParams.get('status') || '', priority: url.searchParams.get('priority') || '', search: url.searchParams.get('search') || '' }));
      }
      const liEngRepM = /^\/api\/saas\/linkedin\/engagements\/([\w-]+)\/reply$/.exec(p);
      if (liEngRepM && method === 'POST') {
        const b = await readJsonBody(req, 8192);
        return json(await app.linkedinEngagement.replyToEngagement(ctx, liEngRepM[1], b.text));
      }
      const liEngUpdM = /^\/api\/saas\/linkedin\/engagements\/([\w-]+)$/.exec(p);
      if (liEngUpdM && method === 'POST') return json(await app.linkedinEngagement.updateEngagement(ctx, liEngUpdM[1], await readJsonBody(req, 4096)));

      // Shared Asset Library
      if (p === '/api/saas/assets' && method === 'GET') {
        return json(await app.assets.listAssets(ctx, { kind: url.searchParams.get('kind') || '', search: url.searchParams.get('search') || '' }));
      }
      if (p === '/api/saas/assets' && method === 'POST') {
        const b = await readJsonBody(req, 36 * 1024 * 1024);
        if (b.kind === 'template' && !b.base64Data) return json(await app.assets.createTemplateAsset(ctx, b), 201);
        return json(await app.assets.uploadAsset(ctx, b), 201);
      }
      const astM = /^\/api\/saas\/assets\/([\w-]+)$/.exec(p);
      if (astM && method === 'GET') return json(await app.assets.getAsset(ctx, astM[1]));
      if (astM && method === 'DELETE') return json(await app.assets.deleteAsset(ctx, astM[1]));

      // AI Content Studio
      if (p === '/api/saas/content-studio/generate' && method === 'POST') return json(await app.contentStudio.generateLinkedInPost(ctx, await readJsonBody(req, 32_768)));
      if (p === '/api/saas/content-studio/repurpose-whatsapp' && method === 'POST') return json(await app.contentStudio.repurposeLinkedInToWhatsApp(ctx, await readJsonBody(req, 16_384)));
      if (p === '/api/saas/content-studio/multi-platform' && method === 'POST') return json(await app.contentStudio.generateMultiPlatformPack(ctx, await readJsonBody(req, 32_768)));
      if (p === '/api/saas/brand-voices' && method === 'GET') return json(await app.contentStudio.listBrandVoices(ctx));
      if (p === '/api/saas/brand-voices' && method === 'POST') return json(await app.contentStudio.saveBrandVoice(ctx, await readJsonBody(req, 16_384)));
      const bvDelM = /^\/api\/saas\/brand-voices\/([\w-]+)$/.exec(p);
      if (bvDelM && method === 'DELETE') return json(await app.contentStudio.deleteBrandVoice(ctx, bvDelM[1]));

      // ---- Instagram First-Class Platform Routes ----
      if (p === '/api/saas/instagram/oauth/start' && method === 'POST') return json(await app.instagramAuth.startOAuth(ctx, await readJsonBody(req, 4096)));
      if (p === '/api/saas/instagram/accounts' && method === 'GET') return json(await app.instagramAccounts.listAccounts(ctx));
      const igHealthM = /^\/api\/saas\/instagram\/accounts\/([\w-]+)\/health$/.exec(p);
      if (igHealthM && method === 'POST') return json(await app.instagramAccounts.checkHealth(ctx, igHealthM[1]));
      const igRefM = /^\/api\/saas\/instagram\/accounts\/([\w-]+)\/refresh$/.exec(p);
      if (igRefM && method === 'POST') {
        requirePermission(ctx, 'instagram:manage');
        return json(await app.instagramAuth.refreshAccountToken(ctx.workspace.id, igRefM[1]));
      }
      const igDiscM = /^\/api\/saas\/instagram\/accounts\/([\w-]+)\/disconnect$/.exec(p);
      if (igDiscM && method === 'POST') return json(await app.instagramAccounts.disconnectAccount(ctx, igDiscM[1]));
      const igDelM = /^\/api\/saas\/instagram\/accounts\/([\w-]+)$/.exec(p);
      if (igDelM && method === 'DELETE') return json(await app.instagramAccounts.deleteAccount(ctx, igDelM[1]));
      const igLimM = /^\/api\/saas\/instagram\/accounts\/([\w-]+)\/publishing-limit$/.exec(p);
      if (igLimM && method === 'GET') return json(await app.instagramPublishing.checkPublishingLimit(ctx, igLimM[1]));

      if (p === '/api/saas/instagram/media' && method === 'GET') {
        return json(await app.instagramMedia.listMedia(ctx, { accountId: url.searchParams.get('accountId') || '', productType: url.searchParams.get('productType') || '' }));
      }
      if (p === '/api/saas/instagram/media/sync' && method === 'POST') {
        const b = await readJsonBody(req, 4096);
        return json(await app.instagramMedia.syncAccountMedia(ctx, b.accountId));
      }
      const igMediaCmtSyncM = /^\/api\/saas\/instagram\/media\/([\w-]+)\/comments\/sync$/.exec(p);
      if (igMediaCmtSyncM && method === 'POST') return json(await app.instagramComments.syncMediaComments(ctx, igMediaCmtSyncM[1]));

      if (p === '/api/saas/instagram/posts' && method === 'GET') {
        return json(await app.instagramPublishing.listPosts(ctx, { accountId: url.searchParams.get('accountId') || '', status: url.searchParams.get('status') || '' }));
      }
      if (p === '/api/saas/instagram/posts' && method === 'POST') return json(await app.instagramPublishing.createPost(ctx, await readJsonBody(req, 32_768)), 201);
      const igPostPubM = /^\/api\/saas\/instagram\/posts\/([\w-]+)\/publish$/.exec(p);
      if (igPostPubM && method === 'POST') return json(await app.instagramPublishing.publishPostNow(ctx, igPostPubM[1]));
      const igPostSchM = /^\/api\/saas\/instagram\/posts\/([\w-]+)\/schedule$/.exec(p);
      if (igPostSchM && method === 'POST') { const b = await readJsonBody(req, 4096); return json(await app.instagramPublishing.schedulePost(ctx, igPostSchM[1], b.scheduledAt)); }
      const igPostRevM = /^\/api\/saas\/instagram\/posts\/([\w-]+)\/review$/.exec(p);
      if (igPostRevM && method === 'POST') return json(await app.instagramPublishing.reviewPost(ctx, igPostRevM[1], await readJsonBody(req, 4096)));
      const igPostRtyM = /^\/api\/saas\/instagram\/posts\/([\w-]+)\/retry$/.exec(p);
      if (igPostRtyM && method === 'POST') return json(await app.instagramPublishing.retryPost(ctx, igPostRtyM[1]));

      if (p === '/api/saas/instagram/comments' && method === 'GET') {
        return json(await app.instagramComments.listComments(ctx, { accountId: url.searchParams.get('accountId') || '', mediaId: url.searchParams.get('mediaId') || '', status: url.searchParams.get('status') || '', unansweredOnly: url.searchParams.get('unansweredOnly') === '1', search: url.searchParams.get('search') || '' }));
      }
      const igCmtPubM = /^\/api\/saas\/instagram\/comments\/([\w-]+)\/reply$/.exec(p);
      if (igCmtPubM && method === 'POST') { const b = await readJsonBody(req, 8192); return json(await app.instagramComments.replyPublicly(ctx, igCmtPubM[1], b.text)); }
      const igCmtPrivM = /^\/api\/saas\/instagram\/comments\/([\w-]+)\/private-reply$/.exec(p);
      if (igCmtPrivM && method === 'POST') { const b = await readJsonBody(req, 8192); return json(await app.instagramComments.sendPrivateReply(ctx, igCmtPrivM[1], b.text)); }
      const igCmtUpdM = /^\/api\/saas\/instagram\/comments\/([\w-]+)$/.exec(p);
      if (igCmtUpdM && method === 'POST') return json(await app.instagramComments.updateComment(ctx, igCmtUpdM[1], await readJsonBody(req, 4096)));

      if (p === '/api/saas/instagram/conversations' && method === 'GET') {
        return json(await app.instagramMessaging.listConversations(ctx, { accountId: url.searchParams.get('accountId') || '', status: url.searchParams.get('status') || '', search: url.searchParams.get('search') || '', unreadOnly: url.searchParams.get('unreadOnly') === '1' }));
      }
      const igConvM = /^\/api\/saas\/instagram\/conversations\/([\w-]+)$/.exec(p);
      if (igConvM && method === 'GET') return json(await app.instagramMessaging.getConversation(ctx, igConvM[1]));
      if (igConvM && method === 'POST') return json(await app.instagramMessaging.updateConversation(ctx, igConvM[1], await readJsonBody(req, 4096)));
      const igConvSendM = /^\/api\/saas\/instagram\/conversations\/([\w-]+)\/send$/.exec(p);
      if (igConvSendM && method === 'POST') return json(await app.instagramMessaging.sendDm(ctx, igConvSendM[1], await readJsonBody(req, 16_384)));

      if (p === '/api/saas/instagram/rules' && method === 'GET') {
        return json(await app.instagramAutomations.listRules(ctx, { accountId: url.searchParams.get('accountId') || '', ruleType: url.searchParams.get('ruleType') || '' }));
      }
      if (p === '/api/saas/instagram/rules' && method === 'POST') return json(await app.instagramAutomations.saveRule(ctx, await readJsonBody(req, 32_768)));
      if (p === '/api/saas/instagram/rules/test' && method === 'POST') return json(await app.instagramAutomations.testCommentRule(ctx, await readJsonBody(req, 16_384)));
      if (p === '/api/saas/instagram/rules/runs' && method === 'GET') return json(await app.instagramAutomations.listRuleRuns(ctx, url.searchParams.get('ruleId') || ''));
      const igRuleTogM = /^\/api\/saas\/instagram\/rules\/([\w-]+)\/toggle$/.exec(p);
      if (igRuleTogM && method === 'POST') { const b = await readJsonBody(req, 1024); return json(await app.instagramAutomations.toggleRule(ctx, igRuleTogM[1], b.enabled)); }
      const igRuleDelM = /^\/api\/saas\/instagram\/rules\/([\w-]+)$/.exec(p);
      if (igRuleDelM && method === 'DELETE') return json(await app.instagramAutomations.deleteRule(ctx, igRuleDelM[1]));

      if (p === '/api/saas/instagram/analytics' && method === 'GET') return json(await app.instagramAnalytics.getInstagramAnalytics(ctx, { accountId: url.searchParams.get('accountId') || '' }));
      if (p === '/api/saas/instagram/analytics/sync' && method === 'POST') { const b = await readJsonBody(req, 4096); return json(await app.instagramAnalytics.syncAccountInsights(ctx, b.accountId)); }

      // ---- Unified Automation Studio Routes ----
      if (p === '/api/saas/studio-workflows/catalog' && method === 'GET') { requirePermission(ctx, 'automations:read'); return json(app.automationStudio.getCatalog()); }
      if (p === '/api/saas/studio-workflows' && method === 'GET') return json(await app.automationStudio.listWorkflows(ctx));
      if (p === '/api/saas/studio-workflows' && method === 'POST') return json(await app.automationStudio.saveWorkflow(ctx, await readJsonBody(req, 65_536)));
      if (p === '/api/saas/studio-workflows/templates/install' && method === 'POST') { const b = await readJsonBody(req, 16_384); return json(await app.automationStudio.installTemplate(ctx, b.templateId, b)); }
      if (p === '/api/saas/studio-workflows/runs' && method === 'GET') { return json(await app.automationStudio.listRuns(ctx, { workflowId: url.searchParams.get('workflowId') || '', status: url.searchParams.get('status') || '' })); }
      const swRunM = /^\/api\/saas\/studio-workflows\/runs\/([\w-]+)$/.exec(p);
      if (swRunM && method === 'GET') return json(await app.automationStudio.getRunDetail(ctx, swRunM[1]));
      const swRepM = /^\/api\/saas\/studio-workflows\/runs\/([\w-]+)\/replay$/.exec(p);
      if (swRepM && method === 'POST') return json(await app.automationStudio.replayRun(ctx, swRepM[1]));
      const swCtrlM = /^\/api\/saas\/studio-workflows\/runs\/([\w-]+)\/control$/.exec(p);
      if (swCtrlM && method === 'POST') { const b = await readJsonBody(req, 1024); return json(await app.automationStudio.controlRun(ctx, swCtrlM[1], b.action)); }
      const swTogM = /^\/api\/saas\/studio-workflows\/([\w-]+)\/toggle$/.exec(p);
      if (swTogM && method === 'POST') { const b = await readJsonBody(req, 1024); return json(await app.automationStudio.toggleWorkflow(ctx, swTogM[1], b.enabled)); }
      const swTrigM = /^\/api\/saas\/studio-workflows\/([\w-]+)\/run$/.exec(p);
      if (swTrigM && method === 'POST') return json(await app.automationStudio.runManually(ctx, swTrigM[1], await readJsonBody(req, 16_384)));
      const swDelM = /^\/api\/saas\/studio-workflows\/([\w-]+)$/.exec(p);
      if (swDelM && method === 'DELETE') return json(await app.automationStudio.deleteWorkflow(ctx, swDelM[1]));

      // CRM Leads & Pipeline
      if (p === '/api/saas/leads' && method === 'GET') {
        return json(await app.leads.listLeads(ctx, { stage: url.searchParams.get('stage') || '', assigneeId: url.searchParams.get('assigneeId') || '', tag: url.searchParams.get('tag') || '', search: url.searchParams.get('search') || '', source: url.searchParams.get('source') || '' }));
      }
      if (p === '/api/saas/leads/pipeline' && method === 'GET') return json(await app.leads.getPipelineSummary(ctx));
      if (p === '/api/saas/leads' && method === 'POST') return json(await app.leads.createLead(ctx, await readJsonBody(req, 16_384)), 201);
      if (p === '/api/saas/leads/import' && method === 'POST') return json(await app.leads.importCsvLeads(ctx, await readJsonBody(req, 2 * 1024 * 1024)));
      const ldM = /^\/api\/saas\/leads\/([\w-]+)$/.exec(p);
      if (ldM && method === 'GET') return json(await app.leads.getLead(ctx, ldM[1]));
      if (ldM && method === 'POST') return json(await app.leads.updateLead(ctx, ldM[1], await readJsonBody(req, 16_384)));
      if (ldM && method === 'DELETE') return json(await app.leads.deleteLead(ctx, ldM[1]));
      const ldNoteM = /^\/api\/saas\/leads\/([\w-]+)\/notes$/.exec(p);
      if (ldNoteM && method === 'POST') {
        const b = await readJsonBody(req, 8192);
        return json(await app.leads.addLeadNote(ctx, ldNoteM[1], b.note || b.body));
      }
      const ldWaM = /^\/api\/saas\/leads\/([\w-]+)\/whatsapp-followup$/.exec(p);
      if (ldWaM && method === 'POST') return json(await app.leads.createWhatsAppFollowupTask(ctx, ldWaM[1], await readJsonBody(req, 8192)));

      // Unified Inbox (4 channels: whatsapp, instagram_dm, instagram_comment, linkedin)
      if (p === '/api/saas/unified-inbox' && method === 'GET') {
        return json(await app.unifiedInbox.listItems(ctx, { channel: url.searchParams.get('channel') || 'all', status: url.searchParams.get('status') || '', priority: url.searchParams.get('priority') || '', assigneeId: url.searchParams.get('assigneeId') || '', search: url.searchParams.get('search') || '', unreadOnly: url.searchParams.get('unreadOnly') === '1' }));
      }
      const uibM = /^\/api\/saas\/unified-inbox\/(whatsapp|instagram_dm|instagram_comment|linkedin)\/([\w-]+)$/.exec(p);
      if (uibM && method === 'GET') return json(await app.unifiedInbox.getItem(ctx, uibM[1], uibM[2]));
      if (uibM && method === 'POST') return json(await app.unifiedInbox.updateItem(ctx, uibM[1], uibM[2], await readJsonBody(req, 8192)));
      const uibNoteM = /^\/api\/saas\/unified-inbox\/(whatsapp|instagram_dm|instagram_comment|linkedin)\/([\w-]+)\/notes$/.exec(p);
      if (uibNoteM && method === 'POST') {
        const b = await readJsonBody(req, 8192);
        return json(await app.unifiedInbox.addNote(ctx, uibNoteM[1], uibNoteM[2], b.body), 201);
      }
      const uibRepM = /^\/api\/saas\/unified-inbox\/(whatsapp|instagram_dm|instagram_comment|linkedin)\/([\w-]+)\/reply$/.exec(p);
      if (uibRepM && method === 'POST') return json(await app.unifiedInbox.replyItem(ctx, uibRepM[1], uibRepM[2], await readJsonBody(req, 8192)));

      // Unified Content Calendar
      if (p === '/api/saas/calendar' && method === 'GET') {
        return json(await app.calendar.getCalendarView(ctx, { view: url.searchParams.get('view') || 'month', date: url.searchParams.get('date') || '', platform: url.searchParams.get('platform') || 'all', accountId: url.searchParams.get('accountId') || '', campaignId: url.searchParams.get('campaignId') || '', status: url.searchParams.get('status') || '' }));
      }
      if (p === '/api/saas/calendar/reschedule' && method === 'POST') return json(await app.calendar.rescheduleItem(ctx, await readJsonBody(req, 4096)));

      // Cross-Platform Workflow manual trigger
      const wfRunM = /^\/api\/saas\/workflows\/cross\/([\w-]+)\/run$/.exec(p);
      if (wfRunM && method === 'POST') return json(await app.automations.runFlowManually(ctx, wfRunM[1], await readJsonBody(req, 16_384)));

      // Unified Integrations summary
      if (p === '/api/saas/integrations' && method === 'GET') {
        requirePermission(ctx, 'accounts:read');
        return json({
          metaWhatsApp: app.accounts.meta.getOnboardingConfig(),
          instagram: app.instagramAuth.getConfig(),
          linkedin: app.linkedinAuth.getOAuthConfig(),
          webhookUrls: {
            meta: '/webhooks/meta',
            instagram: '/webhooks/instagram',
            linkedin: '/webhooks/linkedin',
            razorpay: '/webhooks/razorpay'
          },
          limitations: {
            linkedinMessaging: 'LinkedIn does not expose a public direct-messaging or automated connection-request API.',
            instagramPrivateReply: 'Private replies require comment <= 7 days, max 1 per comment, 750/hr per account.',
            instagramReelsWebhook: 'Verify live Meta Reel webhook delivery for your app & account; manual comment sync is available.'
          }
        });
      }

      // Analytics & audit logs
      if (p === '/api/saas/analytics' && method === 'GET') return json(await app.analytics.getWorkspaceAnalytics(ctx));
      if (p === '/api/saas/audit-logs' && method === 'GET') {
        requirePermission(ctx, 'audit:read');
        return json({ logs: await app.audit.list({ workspaceId: ctx.workspace.id, eventType: url.searchParams.get('eventType') || '', limit: Number(url.searchParams.get('limit') || 60) }) });
      }

      return json({ error: 'Not found' }, 404);
      }
    } catch (e) {
      const code = typeof e?.code === 'number' && e.code >= 400 && e.code < 600 ? e.code : 500;
      const body = { error: code >= 500 ? 'Internal server error' : e.message };
      if (e?.needsOnboarding) body.needsOnboarding = true;
      return json(body, code);
    }
  };
}

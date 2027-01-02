// Tests AI Content Studio, Shared Asset templates, CRM Leads (manual + CSV + pipeline + WA follow-up),
// Unified Inbox (WhatsApp + LinkedIn comments + notes + official DM limitation), Content Calendar
// (day/week/month + drag-drop reschedule), Cross-Platform Automations, and full cross-tenant isolation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSaasApp } from '../saas/service.mjs';
import { createSaasRouter } from '../saas/router.mjs';
import { createWorkerProcessor, runWorkerTick } from '../saas/workers/worker-runner.mjs';

test('Content Studio, CRM CSV leads, Unified Inbox, Calendar drag-drop, Cross-Platform Automations & tenant isolation', async () => {
  const waSent = [];
  const liPosts = [];
  const app = await createSaasApp({
    sqlitePath: ':memory:',
    localMode: false,
    supabaseUrl: 'https://auth.test.invalid',
    supabasePublishableKey: 'pub',
    env: {
      SAAS_SECRETS_KEY: 'b'.repeat(64),
      SAAS_INITIAL_CREDITS: '500',
      LINKEDIN_CLIENT_ID: 'li_wf_cid',
      LINKEDIN_CLIENT_SECRET: 'li_wf_secret_123456',
      LINKEDIN_REDIRECT_URI: 'https://app.test.invalid/api/saas/linkedin/oauth/callback'
    },
    linkedinFetcher: async (url, opts = {}) => {
      const u = String(url);
      if (u.includes('/oauth/v2/accessToken')) return Response.json({ access_token: 'tok_li_wf', expires_in: 3600, scope: 'openid profile email w_member_social r_organization_social w_organization_social rw_organization_admin' });
      if (u.endsWith('/v2/userinfo')) return Response.json({ sub: 'wfuser', name: 'Aarav', email: 'a@wf.invalid' });
      if (u.includes('/rest/organizationAcls')) return Response.json({ elements: [{ organization: 'urn:li:organization:888', role: 'ADMINISTRATOR', state: 'APPROVED' }] });
      if (u.endsWith('/rest/organizations/888')) return Response.json({ id: 888, localizedName: 'WF Org' });
      if (u.endsWith('/rest/posts') && opts.method === 'POST') {
        liPosts.push(JSON.parse(opts.body));
        return new Response('', { status: 201, headers: { 'x-restli-id': 'urn:li:share:WF' + liPosts.length } });
      }
      return Response.json({});
    },
    metaFetcher: async (url, opts = {}) => {
      const u = String(url);
      if (opts.method === 'GET' && u.includes('/ph_wf')) return Response.json({ id: 'ph_wf', display_phone_number: '+91 90000 11111', verified_name: 'WF WA' });
      if (u.endsWith('/subscribed_apps')) return Response.json({ success: true });
      if (u.endsWith('/messages')) {
        waSent.push(JSON.parse(opts.body));
        return Response.json({ messages: [{ id: 'wamid.wf.' + waSent.length }] });
      }
      return Response.json({});
    },
    authFetcher: async (url, opts = {}) => {
      const tok = String(opts.headers?.authorization || opts.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
      if (tok === 'tokA') return Response.json({ id: '50000000-0000-4000-8000-000000000001', email: 'a@wf.invalid' });
      if (tok === 'tokB') return Response.json({ id: '50000000-0000-4000-8000-000000000002', email: 'b@wf.invalid' });
      return Response.json({}, { status: 401 });
    }
  });
  const route = createSaasRouter(app);
  const call = async (method, p, { token, wsId, body } = {}) => {
    const res = await route(new Request('https://app.test.invalid' + p, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(wsId ? { 'X-Workspace-Id': wsId } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {})
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    }));
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, text, json };
  };

  try {
    const wsA = (await call('POST', '/api/saas/workspaces', { token: 'tokA', body: { name: 'WS A' } })).json.workspace.id;
    const wsB = (await call('POST', '/api/saas/workspaces', { token: 'tokB', body: { name: 'WS B' } })).json.workspace.id;

    // Connect LinkedIn + WhatsApp account in WS A
    const start = (await call('POST', '/api/saas/linkedin/oauth/start', { token: 'tokA', wsId: wsA, body: { includeOrgScopes: true } })).json;
    const cb = (await call('GET', `/api/saas/linkedin/oauth/callback?code=c&state=${encodeURIComponent(start.state)}`)).json;
    const liAcc = cb.accounts.find(a => a.accountType === 'organization');
    const waAcc = (await call('POST', '/api/saas/accounts', { token: 'tokA', wsId: wsA, body: { displayName: 'WF Baileys', provider: 'baileys', riskAccepted: true } })).json.account;

    // 1. AI Content Studio (honest structured fallback without live LLM key) + Repurpose to WhatsApp
    const gen = await call('POST', '/api/saas/content-studio/generate', {
      token: 'tokA', wsId: wsA,
      body: { mode: 'educational_technical', topic: 'Multi-tenant RLS security', industry: 'SaaS', includeHooks: true, includeCta: true, includeHashtags: true }
    });
    assert.equal(gen.status, 200);
    assert.equal(gen.json.mode, 'structured_template');
    assert.match(gen.json.content, /Multi-tenant RLS security/i);
    assert.ok(gen.json.hooks.length >= 2);

    const rep = await call('POST', '/api/saas/content-studio/repurpose-whatsapp', {
      token: 'tokA', wsId: wsA,
      body: { text: gen.json.content }
    });
    assert.equal(rep.status, 200);
    assert.match(rep.json.message, /\{name\}/);

    // 2. Shared reusable template asset
    const tplAsset = await call('POST', '/api/saas/assets', { token: 'tokA', wsId: wsA, body: { kind: 'template', title: 'Launch Hook', textContent: 'We just shipped X!' } });
    assert.equal(tplAsset.status, 201);
    assert.equal((await call('GET', '/api/saas/assets', { token: 'tokB', wsId: wsB })).json.assets.length, 0);

    // 3. Cross-Platform Automations:
    // (a) When a LinkedIn post is approved -> publish automatically!
    const autoApprove = await call('POST', '/api/saas/automations', {
      token: 'tokA', wsId: wsA,
      body: {
        name: 'Auto-publish approved LinkedIn post',
        platform: 'cross_platform',
        linkedinAccountId: liAcc.id,
        enabled: true,
        trigger: { kind: 'linkedin_post_approved' },
        steps: [{ type: 'linkedin_publish_post' }]
      }
    });
    assert.equal(autoApprove.status, 200);

    const draft = (await call('POST', '/api/saas/linkedin/posts', {
      token: 'tokA', wsId: wsA,
      body: { accountId: liAcc.id, postType: 'text', body: gen.json.content, submitForApproval: true }
    })).json.post;
    await call('POST', `/api/saas/linkedin/posts/${draft.id}/review`, { token: 'tokA', wsId: wsA, body: { decision: 'approve' } });
    const afterAuto = (await call('GET', `/api/saas/linkedin/posts/${draft.id}`, { token: 'tokA', wsId: wsA })).json.post;
    assert.equal(afterAuto.status, 'published', 'Approval automation should publish post immediately');
    assert.equal(liPosts.length, 1);

    // (b) Manual workflow: AI generate -> create LinkedIn draft for approval
    const genFlow = (await call('POST', '/api/saas/automations', {
      token: 'tokA', wsId: wsA,
      body: {
        name: 'Generate draft for approval',
        platform: 'cross_platform',
        linkedinAccountId: liAcc.id,
        enabled: true,
        trigger: { kind: 'manual' },
        steps: [{ type: 'ai_generate_linkedin_post', topic: 'Q4 roadmap', submitForApproval: true }]
      }
    })).json;
    const runRes = await call('POST', `/api/saas/workflows/cross/${genFlow.id}/run`, { token: 'tokA', wsId: wsA, body: {} });
    assert.equal(runRes.json.status, 'completed');
    assert.ok(runRes.json.state.postId);

    // (c) Lead created -> assign team member + schedule WhatsApp follow-up task
    await call('POST', '/api/saas/automations', {
      token: 'tokA', wsId: wsA,
      body: {
        name: 'New lead -> assign & WA follow-up',
        platform: 'cross_platform',
        accountId: waAcc.id,
        enabled: true,
        trigger: { kind: 'crm_lead_created' },
        steps: [
          { type: 'crm_assign_lead', assigneeUserId: '50000000-0000-4000-8000-000000000001', stage: 'contacted' },
          { type: 'whatsapp_followup_task', accountId: waAcc.id, message: 'Hi {name}, thanks for reaching out!', delayMinutes: 0 }
        ]
      }
    });

    // 4. CRM CSV Import with quoted commas & duplicate detection
    const csvText = 'name,company,email,phone,tags,value\n"Maya, Jr.",Acme,"maya@acme.invalid","+919888877777","VIP;SaaS",50000\n"Maya Dup",Acme,"maya@acme.invalid","+919888877777","VIP",1000\n';
    const imp = await call('POST', '/api/saas/leads/import', { token: 'tokA', wsId: wsA, body: { csvText } });
    assert.equal(imp.status, 200);
    assert.equal(imp.json.importedCount, 1);
    assert.equal(imp.json.skippedDuplicates, 1);
    const leadId = imp.json.leads[0].id;
    assert.equal(imp.json.leads[0].stage, 'contacted', 'Cross-platform automation should have moved lead to contacted');

    // Run queued WhatsApp follow-up worker job
    const processor = createWorkerProcessor(app);
    await runWorkerTick({ queue: app.queue, processor, roles: ['whatsapp'] });

    // Cross-tenant lead isolation
    assert.equal((await call('GET', `/api/saas/leads/${leadId}`, { token: 'tokB', wsId: wsB })).status, 404);
    assert.equal((await call('GET', '/api/saas/leads', { token: 'tokB', wsId: wsB })).json.leads.length, 0);

    // 5. Unified Inbox (WhatsApp conversation + LinkedIn engagement + internal note + official DM limitation)
    await app.linkedinEngagement.upsertEngagement({
      workspaceId: wsA, accountId: liAcc.id, postId: draft.id,
      linkedinPostUrn: afterAuto.linkedinPostUrn, linkedinObjectUrn: 'urn:li:comment:UIB1',
      eventType: 'comment', actorName: 'Maya, Jr.', body: 'Interested in pricing!'
    });
    const inbox = await call('GET', '/api/saas/unified-inbox', { token: 'tokA', wsId: wsA });
    assert.equal(inbox.status, 200);
    assert.equal(inbox.json.limitations.linkedinMessaging.supported, false);
    assert.ok(inbox.json.items.some(i => i.channel === 'linkedin'));
    assert.ok(inbox.json.items.some(i => i.channel === 'whatsapp'));
    const liItem = inbox.json.items.find(i => i.channel === 'linkedin');
    const noteRes = await call('POST', `/api/saas/unified-inbox/linkedin/${liItem.id}/notes`, { token: 'tokA', wsId: wsA, body: { body: 'Send deck after discovery call' } });
    assert.equal(noteRes.status, 201);
    const detail = (await call('GET', `/api/saas/unified-inbox/linkedin/${liItem.id}`, { token: 'tokA', wsId: wsA })).json;
    assert.equal(detail.notes.length, 1);
    assert.ok(detail.lead?.id === leadId, 'Unified inbox should enrich matching CRM lead');

    // 6. Content Calendar (day/week/month) + drag-drop reschedule
    const futureMs = Date.now() + 2 * 86_400_000;
    const schedPost = (await call('POST', '/api/saas/linkedin/posts', { token: 'tokA', wsId: wsA, body: { accountId: liAcc.id, postType: 'text', body: 'Calendar scheduled post', scheduledAt: futureMs } })).json.post;
    const movedMs = Date.now() + 3 * 86_400_000;
    const resch = await call('POST', '/api/saas/calendar/reschedule', { token: 'tokA', wsId: wsA, body: { itemType: 'linkedin_post', itemId: schedPost.id, scheduledAt: movedMs } });
    assert.equal(resch.status, 200);
    const cal = (await call('GET', `/api/saas/calendar?view=month&date=${encodeURIComponent(new Date(movedMs).toISOString())}&platform=linkedin`, { token: 'tokA', wsId: wsA })).json;
    assert.ok(cal.items.some(i => i.id === schedPost.id));

    // Combined analytics & integrations endpoint
    const combinedAn = (await call('GET', '/api/saas/analytics', { token: 'tokA', wsId: wsA })).json;
    assert.ok(combinedAn.crm.total === 1);
    assert.ok(Array.isArray(combinedAn.wallet.usageByProvider));
    assert.equal((await call('GET', '/api/saas/integrations', { token: 'tokA', wsId: wsA })).status, 200);
  } finally {
    await app.close();
  }
});

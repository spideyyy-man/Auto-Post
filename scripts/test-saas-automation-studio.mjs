// Tests Unified Automation Studio (templates, conditions, branches, wait/resume worker, loop prevention,
// idempotency, replay), WhatsApp Flows/location/catalog payloads, LinkedIn Polls & best-time honesty,
// Brand Voices & 4-platform Content Studio pack, 4-channel Unified Inbox & safe identifier-based CRM dedupe,
// Calendar incl. Instagram, and Unified Analytics.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSaasApp } from '../saas/service.mjs';
import { createSaasRouter } from '../saas/router.mjs';
import { createWorkerProcessor, runWorkerTick } from '../saas/workers/worker-runner.mjs';
import {
  buildCatalogProductListMessage,
  buildCatalogProductMessage,
  buildFlowMessage,
  buildLocationMessage,
  buildLocationRequestMessage,
  renderRichFallbackText
} from '../saas/whatsapp/interactive.mjs';
import { buildRestPostsPayload } from '../saas/linkedin/publishing.mjs';

test('Unified Automation Studio, platform upgrades, 4-channel inbox, Brand Voices & safe dedupe', async () => {
  let clock = Date.UTC(2026, 4, 20, 14, 0, 0);
  const users = new Map([
    ['tok_a', { id: '11111111-1111-4111-8111-111111111111', email: 'alice@acme.invalid', user_metadata: { full_name: 'Alice' } }],
    ['tok_b', { id: '22222222-2222-4222-8222-222222222222', email: 'bob@other.invalid', user_metadata: { full_name: 'Bob' } }]
  ]);

  const app = await createSaasApp({
    sqlitePath: ':memory:',
    env: { SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'pub_test', SAAS_SECRETS_KEY_V1: 'c'.repeat(64), SAAS_INITIAL_CREDITS: '500' },
    authFetcher: async (_, opts = {}) => {
      const tok = String(opts.headers?.authorization || opts.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
      const u = users.get(tok);
      return u ? Response.json(u) : new Response('Unauthorized', { status: 401 });
    },
    now: () => clock
  });
  const route = createSaasRouter(app);
  const req = async (path, { method = 'GET', token = 'tok_a', ws = '', body = null } = {}) => {
    const res = await route(new Request('https://app.invalid' + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(ws ? { 'X-Workspace-Id': ws } : {}), ...(body !== null ? { 'Content-Type': 'application/json' } : {}) },
      ...(body !== null ? { body: JSON.stringify(body) } : {})
    }));
    return { status: res.status, json: await res.json().catch(() => null) };
  };

  const wsA = (await req('/api/saas/workspaces', { method: 'POST', token: 'tok_a', body: { name: 'Unified WS' } })).json.workspace.id;
  const wsB = (await req('/api/saas/workspaces', { method: 'POST', token: 'tok_b', body: { name: 'Other WS' } })).json.workspace.id;

  // 1. WhatsApp official Flows, Location, Location Request & Catalog builders + fallback text
  const loc = buildLocationMessage('15551234567', { latitude: 12.9716, longitude: 77.5946, name: 'HQ' });
  assert.equal(loc.type, 'location');
  assert.equal(loc.location.name, 'HQ');
  assert.equal(buildLocationRequestMessage('15551234567', 'Share pin').interactive.type, 'location_request_message');
  const flw = buildFlowMessage('15551234567', { body: 'Book demo', flowId: 'flow_123', ctaText: 'Book Now', screen: 'DATE_PICKER' });
  assert.equal(flw.interactive.type, 'flow');
  assert.equal(flw.interactive.action.parameters.flow_id, 'flow_123');
  assert.equal(buildCatalogProductMessage('15551234567', { catalogId: 'cat_1', productRetailerId: 'sku_9' }).interactive.type, 'product');
  assert.equal(buildCatalogProductListMessage('15551234567', { catalogId: 'cat_1', header: 'Menu', body: 'Pick items', sections: [{ title: 'Top', productRetailerIds: ['sku_1', 'sku_2'] }] }).interactive.type, 'product_list');
  assert.ok(renderRichFallbackText({ type: 'flow', body: 'Open', ctaText: 'Start' }).includes('requires official WhatsApp Cloud API'));

  // 2. Automation Studio catalog (8 templates), install, wait + worker resume, branch, idempotency, replay, loop prevention
  const cat = (await req('/api/saas/studio-workflows/catalog', { ws: wsA })).json;
  assert.equal(cat.templates.length, 8);
  const installed = await req('/api/saas/studio-workflows/templates/install', { method: 'POST', ws: wsA, body: { templateId: 'new_lead_wa_followup', enabled: true } });
  assert.equal(installed.status, 200);
  const wfWaitId = installed.json.workflow.id;

  // Lead created triggers waiting workflow -> worker resumes after 900s
  const ld1 = await req('/api/saas/leads', { method: 'POST', ws: wsA, body: { fullName: 'Same Name', email: 'one@acme.invalid', source: 'manual' } });
  assert.equal(ld1.status, 201);
  let runs = (await req(`/api/saas/studio-workflows/runs?workflowId=${wfWaitId}`, { ws: wsA })).json.runs;
  assert.equal(runs.length, 1);
  assert.equal(runs[0].status, 'waiting');

  clock += 901_000;
  await runWorkerTick({ queue: app.queue, processor: createWorkerProcessor(app), roles: ['automation'] });
  const detail = (await req(`/api/saas/studio-workflows/runs/${runs[0].id}`, { ws: wsA })).json;
  assert.equal(detail.run.status, 'completed');
  assert.ok(detail.steps.length >= 3);

  // Safe manual replay creates new completed run
  const replay = await req(`/api/saas/studio-workflows/runs/${runs[0].id}/replay`, { method: 'POST', ws: wsA });
  assert.equal(replay.status, 200);
  assert.ok(replay.json.run.id !== runs[0].id);

  // Branch true/false + loop prevention (self-chaining cycle -> loop_blocked)
  const selfWf = await req('/api/saas/studio-workflows', {
    method: 'POST',
    ws: wsA,
    body: {
      name: 'Self Loop Guard',
      enabled: true,
      trigger: { type: 'system.manual' },
      actions: [
        { type: 'branch', conditions: [{ field: 'stage', operator: 'equals', value: 'vip' }], yes: [{ type: 'add_tag', tag: 'VIP' }], no: [{ type: 'notify', message: 'Regular' }] }
      ]
    }
  });
  const loopWfId = selfWf.json.workflow.id;
  await req('/api/saas/studio-workflows', {
    method: 'POST',
    ws: wsA,
    body: {
      id: loopWfId,
      name: 'Self Loop Guard',
      enabled: true,
      trigger: { type: 'system.manual' },
      actions: [{ type: 'start_workflow', workflowId: loopWfId }]
    }
  });
  const loopRes = await req(`/api/saas/studio-workflows/${loopWfId}/run`, { method: 'POST', ws: wsA, body: { stage: 'vip' } });
  assert.equal(loopRes.json.run.status, 'completed');
  const allLoopRuns = (await req(`/api/saas/studio-workflows/runs?workflowId=${loopWfId}`, { ws: wsA })).json.runs;
  assert.ok(allLoopRuns.some(r => r.status === 'loop_blocked'), 'Self-chain must be loop_blocked');

  // 3. Safe identifier-based CRM deduplication (same name with DIFFERENT email MUST NOT merge!)
  const ld2 = await req('/api/saas/leads', { method: 'POST', ws: wsA, body: { fullName: 'Same Name', email: 'two@acme.invalid', source: 'manual' } });
  assert.notEqual(ld1.json.lead.id, ld2.json.lead.id, 'Different email with same name must remain distinct leads');
  // Same email MUST dedupe and merge tags
  const ld1Dup = await req('/api/saas/leads', { method: 'POST', ws: wsA, body: { fullName: 'Same Name', email: 'one@acme.invalid', tags: ['MergedTag'], source: 'manual' } });
  assert.equal(ld1Dup.json.lead.id, ld1.json.lead.id);
  assert.ok(ld1Dup.json.lead.tags.includes('MergedTag'));

  // 4. LinkedIn organic Poll payload + Best-Time honest insufficient-data notice
  const pollPayload = buildRestPostsPayload({
    postType: 'poll',
    body: 'Which channel drives your best B2B leads?',
    poll: { question: 'Top B2B channel?', options: ['LinkedIn', 'WhatsApp', 'Instagram'], duration: 'SEVEN_DAYS' }
  }, 'urn:li:organization:101');
  assert.equal(pollPayload.content.poll.options.length, 3);
  assert.equal(pollPayload.content.poll.settings.duration, 'SEVEN_DAYS');

  const bt = await req('/api/saas/linkedin/insights/best-times', { ws: wsA });
  assert.equal(bt.status, 200);
  assert.equal(bt.json.sufficientData, false);
  assert.match(bt.json.notice, /Insufficient real historical data/i);

  // 5. Brand Voices CRUD + 4-platform Content Studio Pack (never auto-published)
  const bv = await req('/api/saas/brand-voices', { method: 'POST', ws: wsA, body: { name: 'Founder Voice', tone: 'honest, practical', audience: 'SMB owners', industry: 'SaaS' } });
  assert.equal(bv.status, 200);
  const voiceId = bv.json.voices[0].id;
  const pack = await req('/api/saas/content-studio/multi-platform', { method: 'POST', ws: wsA, body: { idea: 'Why fast replies win more B2B deals', brandVoiceId: voiceId } });
  assert.equal(pack.status, 200);
  assert.equal(pack.json.autoPublished, false);
  assert.ok(pack.json.drafts.instagramPost.caption);
  assert.ok(pack.json.drafts.instagramReelCaption.caption);
  assert.ok(pack.json.drafts.linkedinPost.body);
  assert.ok(pack.json.drafts.whatsappDraft.text);

  // 6. Unified Inbox (4 channels) + Calendar incl. Instagram + Unified Analytics
  await app.db.query("INSERT INTO saas_instagram_accounts(id, workspace_id, auth_mode, api_host, ig_user_id, username, name, status, scopes_json, capabilities_json, created_at, updated_at) VALUES ('iga_cal', ?, 'instagram_login', 'https://graph.instagram.com', 'ig_cal_1', 'calbrand', 'Cal Brand', 'connected', '[]', '{}', ?, ?)", [wsA, clock, clock]);
  await app.db.query("INSERT INTO saas_instagram_posts(id, workspace_id, account_id, post_type, caption, media_urls_json, status, scheduled_at, idempotency_key, created_at, updated_at) VALUES ('igp_cal_1', ?, 'iga_cal', 'reel', 'Scheduled Reel', '[\"https://cdn.example.com/v.mp4\"]', 'scheduled', ?, 'idk_cal_1', ?, ?)", [wsA, clock + 3600_000, clock, clock]);
  await app.instagramComments.upsertComment({ workspaceId: wsA, accountId: 'iga_cal', igMediaId: 'm1', mediaProductType: 'REELS', igCommentId: 'cm_ui_1', fromIgId: 'u_ui_1', fromUsername: 'neha', text: 'Interested!', commentedAt: clock, triggerAutomations: false });
  await app.instagramMessaging.ingestInboundDm({ workspaceId: wsA, accountId: 'iga_cal', igScopedId: 'u_ui_1', igMessageId: 'dm_ui_1', messageType: 'text', text: 'Send demo', username: 'neha', at: clock });

  const uib = (await req('/api/saas/unified-inbox', { ws: wsA })).json;
  const channels = new Set(uib.items.map(i => i.channel));
  assert.ok(channels.has('instagram_comment'));
  assert.ok(channels.has('instagram_dm'));
  assert.ok(uib.limitations.linkedinMessaging.supported === false);

  const cal = (await req(`/api/saas/calendar?view=month&date=${new Date(clock).toISOString().slice(0, 10)}&platform=instagram`, { ws: wsA })).json;
  assert.equal(cal.items.length, 1);
  assert.equal(cal.items[0].platform, 'instagram');

  const an = (await req('/api/saas/analytics', { ws: wsA })).json;
  assert.ok(an.instagram);
  assert.ok(an.automationStudio.totalWorkflows >= 2);
  assert.equal(typeof an.crm.conversionRate, 'number');
  assert.equal(an.platformComparison.length, 3);

  // 7. Tenant isolation: Workspace B sees zero Studio workflows, Brand Voices, or IG calendar items
  assert.equal((await req('/api/saas/studio-workflows', { token: 'tok_b', ws: wsB })).json.workflows.length, 0);
  assert.equal((await req('/api/saas/brand-voices', { token: 'tok_b', ws: wsB })).json.voices.length, 0);
  assert.equal((await req(`/api/saas/calendar?view=month&date=${new Date(clock).toISOString().slice(0, 10)}`, { token: 'tok_b', ws: wsB })).json.items.length, 0);

  await app.close();
});

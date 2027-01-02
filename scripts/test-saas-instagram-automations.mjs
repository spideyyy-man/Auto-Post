// Tests Instagram Comment Automations (all_reels / selected_media, keyword modes, excludedKeywords,
// oncePerUser, duplicate prevention, dry-run test mode, public+private reply+CRM lead+tag+assign+workflow)
// and Instagram DM Automations (first_interaction, story_reply, question, STOP, human takeover).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSaasApp } from '../saas/service.mjs';
import { createSaasRouter } from '../saas/router.mjs';

test('Instagram automations: Reel comment rules, dry-run test mode, dedupe, DM triggers & STOP/human takeover', async () => {
  const clock = Date.UTC(2026, 4, 15, 10, 0, 0);
  const outboundCalls = [];

  const instagramFetcher = async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith('/replies') && opts.method === 'POST') {
      outboundCalls.push({ kind: 'public_reply', url: u, body: JSON.parse(opts.body) });
      return Response.json({ id: 'pub_r_' + outboundCalls.length });
    }
    if (u.endsWith('/messages') && opts.method === 'POST') {
      outboundCalls.push({ kind: 'message', url: u, body: JSON.parse(opts.body) });
      return Response.json({ message_id: 'msg_r_' + outboundCalls.length });
    }
    return Response.json({ ok: true });
  };

  const users = new Map([['tok_a', { id: '11111111-1111-4111-8111-111111111111', email: 'owner@acme.invalid', user_metadata: { full_name: 'Owner' } }]]);
  const app = await createSaasApp({
    sqlitePath: ':memory:',
    env: {
      SUPABASE_URL: 'https://proj.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'pub_test',
      SAAS_SECRETS_KEY_V1: 'b'.repeat(64),
      SAAS_INITIAL_CREDITS: '500'
    },
    authFetcher: async () => Response.json(users.get('tok_a')),
    instagramFetcher,
    now: () => clock
  });
  const route = createSaasRouter(app);
  let wsA = '';
  const req = async (path, { method = 'GET', body = null, ws = wsA } = {}) => {
    const res = await route(new Request('https://app.invalid' + path, {
      method,
      headers: { Authorization: 'Bearer tok_a', ...(ws ? { 'X-Workspace-Id': ws } : {}), ...(body !== null ? { 'Content-Type': 'application/json' } : {}) },
      ...(body !== null ? { body: JSON.stringify(body) } : {})
    }));
    return { status: res.status, json: await res.json().catch(() => null) };
  };
  wsA = (await req('/api/saas/workspaces', { method: 'POST', ws: '', body: { name: 'IG Auto Studio' } })).json.workspace.id;

  // Seed connected IG account with full scopes directly via DB + vault
  const accId = 'iga_test_1';
  const enc = app.vault.encryptJson({ accessToken: 'tok_ig_live', authMode: 'instagram_login', apiHost: 'https://graph.instagram.com' });
  const caps = JSON.stringify({ canPublish: true, canReadComments: true, canReplyComments: true, canManageMessages: true, canSendPrivateReply: true, canReadInsights: false });
  await app.db.query(
    "INSERT INTO saas_instagram_accounts(id, workspace_id, auth_mode, api_host, ig_user_id, username, name, status, scopes_json, capabilities_json, created_at, updated_at) VALUES (?, ?, 'instagram_login', 'https://graph.instagram.com', 'ig_500', 'growthlab', 'Growth Lab', 'connected', '[]', ?, ?, ?)",
    [accId, wsA, caps, clock, clock]
  );
  await app.db.query('INSERT INTO saas_instagram_credentials(account_id, workspace_id, credentials_enc, key_version, rotated_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)', [accId, wsA, enc, clock, clock]);

  // Seed Reel media
  await app.db.query(
    "INSERT INTO saas_instagram_media(id, workspace_id, account_id, ig_media_id, media_type, media_product_type, caption, published_at, synced_at) VALUES ('igm_r1', ?, ?, 'reel_abc', 'VIDEO', 'REELS', 'Pricing reel', ?, ?)",
    [wsA, accId, clock, clock]
  );

  // Create a Studio workflow triggered by start_workflow action
  const wfRes = await req('/api/saas/studio-workflows', {
    method: 'POST',
    body: { name: 'Follow-up Alert', enabled: true, trigger: { type: 'system.manual' }, actions: [{ type: 'notify', message: 'Reel lead alerted' }] }
  });
  const wfId = wfRes.json.workflow.id;

  // Create Comment Rule targeting selected Reel with excluded keyword & oncePerUser
  const ruleRes = await req('/api/saas/instagram/rules', {
    method: 'POST',
    body: {
      accountId: accId,
      name: 'Reel Lead Capture',
      ruleType: 'comment',
      scope: 'selected_media',
      selectedMediaIds: ['reel_abc'],
      trigger: { matchType: 'contains', keywords: ['PRICE'] },
      conditions: { excludedKeywords: ['spam', 'scam'], oncePerUser: true },
      actions: [
        { type: 'public_reply', text: 'Thanks! Check your DM.' },
        { type: 'private_reply', text: 'Here is our pricing sheet!' },
        { type: 'create_crm_lead' },
        { type: 'add_tag', tag: 'Reel Pricing' },
        { type: 'notify_owner' },
        { type: 'start_workflow', workflowId: wfId }
      ]
    }
  });
  assert.equal(ruleRes.status, 200);
  const ruleId = ruleRes.json.rule.id;

  // Dry-run Test Mode MUST NOT call Meta or create leads
  const testOk = await req('/api/saas/instagram/rules/test', {
    method: 'POST',
    body: { rule: ruleId, sampleText: 'What is the PRICE?', igMediaId: 'reel_abc', mediaProductType: 'REELS' }
  });
  assert.equal(testOk.json.dryRun, true);
  assert.equal(testOk.json.matched, true);
  assert.equal(outboundCalls.length, 0);

  const testExcl = await req('/api/saas/instagram/rules/test', {
    method: 'POST',
    body: { rule: ruleId, sampleText: 'PRICE spam link', igMediaId: 'reel_abc', mediaProductType: 'REELS' }
  });
  assert.equal(testExcl.json.matched, false);

  // Trigger real comment via upsertComment
  await app.instagramComments.upsertComment({
    workspaceId: wsA, accountId: accId, mediaId: 'igm_r1', igMediaId: 'reel_abc',
    mediaProductType: 'REELS', igCommentId: 'c_1', fromIgId: 'u_99', fromUsername: 'sara',
    text: 'PRICE please!', commentedAt: clock
  });
  assert.equal(outboundCalls.length, 2, 'Should fire public reply + private reply');

  // Verify CRM lead carries Reel/Comment attribution + tags
  const leadsRes = await req('/api/saas/leads');
  assert.equal(leadsRes.json.leads.length, 1);
  assert.equal(leadsRes.json.leads[0].source, 'instagram_comment');
  assert.equal(leadsRes.json.leads[0].sourceMediaId, 'reel_abc');
  assert.equal(leadsRes.json.leads[0].sourceCommentId, 'c_1');
  assert.ok(leadsRes.json.leads[0].tags.includes('Reel Pricing'));

  // Duplicate comment ID must NOT re-trigger
  await app.instagramComments.upsertComment({
    workspaceId: wsA, accountId: accId, mediaId: 'igm_r1', igMediaId: 'reel_abc',
    mediaProductType: 'REELS', igCommentId: 'c_1', fromIgId: 'u_99', fromUsername: 'sara',
    text: 'PRICE please!', commentedAt: clock
  });
  assert.equal(outboundCalls.length, 2);

  // Same user commenting again on same rule blocked by oncePerUser
  await app.instagramComments.upsertComment({
    workspaceId: wsA, accountId: accId, mediaId: 'igm_r1', igMediaId: 'reel_abc',
    mediaProductType: 'REELS', igCommentId: 'c_2', fromIgId: 'u_99', fromUsername: 'sara',
    text: 'PRICE again', commentedAt: clock
  });
  assert.equal(outboundCalls.length, 2);

  // Studio workflow chain fired once
  const wfRuns = await req(`/api/saas/studio-workflows/runs?workflowId=${wfId}`);
  assert.equal(wfRuns.json.runs.length, 1);
  assert.equal(wfRuns.json.runs[0].status, 'completed');

  // Per-rule stats & history recorded
  const runs = (await req(`/api/saas/instagram/rules/runs?ruleId=${ruleId}`)).json.runs;
  assert.equal(runs.length, 1);
  assert.equal(runs[0].status, 'completed');

  // DM Automation: story_reply + STOP keyword halts automation and sets humanTakeover
  await req('/api/saas/instagram/rules', {
    method: 'POST',
    body: {
      accountId: accId,
      name: 'Story Reply Auto',
      ruleType: 'dm',
      scope: 'all_dms',
      trigger: { kind: 'story_reply' },
      actions: [{ type: 'dm_reply', text: 'Thanks for replying to our story!' }]
    }
  });
  const beforeDm = outboundCalls.length;
  const dm1 = await app.instagramMessaging.ingestInboundDm({
    workspaceId: wsA, accountId: accId, igScopedId: 'fan_42', igMessageId: 'm_1',
    messageType: 'story_reply', text: 'Love this!', username: 'fan42', at: clock
  });
  assert.equal(outboundCalls.length, beforeDm + 1);

  // STOP sets humanTakeover=true and prevents further bot replies
  await app.instagramMessaging.ingestInboundDm({
    workspaceId: wsA, accountId: accId, igScopedId: 'fan_42', igMessageId: 'm_2',
    messageType: 'text', text: 'STOP', username: 'fan42', at: clock + 1000
  });
  const convAfterStop = (await req(`/api/saas/instagram/conversations/${dm1.conversation.id}`)).json.conversation;
  assert.equal(convAfterStop.humanTakeover, true);

  await app.instagramMessaging.ingestInboundDm({
    workspaceId: wsA, accountId: accId, igScopedId: 'fan_42', igMessageId: 'm_3',
    messageType: 'story_reply', text: 'Hello again', username: 'fan42', at: clock + 2000
  });
  assert.equal(outboundCalls.length, beforeDm + 1, 'Bot must stay quiet after STOP/human takeover');

  await app.close();
});

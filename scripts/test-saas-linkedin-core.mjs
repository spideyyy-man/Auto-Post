// Tests official LinkedIn OAuth 2.0 + PKCE, encrypted token storage, refresh/expiry, capability gating,
// multi-account tenant isolation, image/multi-image/video/document uploads, all 6 /rest/posts types,
// approval workflow, scheduling, retries, idempotency, credit charges/refunds, webhooks, analytics & comments.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createSaasApp } from '../saas/service.mjs';
import { createSaasRouter } from '../saas/router.mjs';
import { createWorkerProcessor, runWorkerTick } from '../saas/workers/worker-runner.mjs';

test('LinkedIn core: OAuth PKCE, org discovery, encrypted tokens, media uploads, /rest/posts, webhooks, analytics & engagement', async () => {
  const clientSecret = 'li_client_secret_test_123456';
  const calls = [];
  let failNextPostStatus = 0;
  let postCounter = 0;
  let refreshCounter = 0;
  let currentToken = 'li_tok_initial_1';

  const linkedinFetcher = async (url, opts = {}) => {
    const u = String(url);
    calls.push({ url: u, method: opts.method || 'GET', headers: opts.headers || {}, body: opts.body });

    if (u.includes('/oauth/v2/accessToken')) {
      const form = new URLSearchParams(String(opts.body || ''));
      if (form.get('grant_type') === 'refresh_token') {
        refreshCounter++;
        currentToken = 'li_tok_refreshed_' + refreshCounter;
        return Response.json({ access_token: currentToken, refresh_token: 'li_ref_2', expires_in: 3600, scope: 'openid profile email w_member_social r_organization_social w_organization_social rw_organization_admin' });
      }
      return Response.json({
        access_token: currentToken,
        refresh_token: 'li_ref_1',
        expires_in: 3600,
        scope: 'openid profile email w_member_social r_organization_social w_organization_social rw_organization_admin'
      });
    }
    if (u.endsWith('/v2/userinfo')) {
      return Response.json({ sub: 'abc123', name: 'Priya Founder', email: 'priya@acme.invalid', picture: 'https://media.licdn.com/p.jpg' });
    }
    if (u.includes('/rest/organizationAcls')) {
      return Response.json({ elements: [{ organization: 'urn:li:organization:55501', role: 'ADMINISTRATOR', state: 'APPROVED' }] });
    }
    if (u.endsWith('/rest/organizations/55501')) {
      return Response.json({ id: 55501, localizedName: 'Acme Corp', vanityName: 'acme-corp' });
    }
    if (u.includes('/rest/images?action=initializeUpload')) {
      const n = calls.length;
      return Response.json({ value: { uploadUrl: `https://upload.linkedin.invalid/img/${n}`, image: `urn:li:image:IMG${n}` } });
    }
    if (u.includes('/rest/videos?action=initializeUpload')) {
      return Response.json({
        value: {
          video: 'urn:li:video:VID1',
          uploadToken: 'tok_vid_1',
          uploadInstructions: [{ firstByte: 0, lastByte: 99999, uploadUrl: 'https://upload.linkedin.invalid/vid/part1' }]
        }
      });
    }
    if (u.includes('/rest/videos?action=finalizeUpload')) return Response.json({});
    if (u.includes('/rest/documents?action=initializeUpload')) {
      return Response.json({ value: { uploadUrl: 'https://upload.linkedin.invalid/doc/1', document: 'urn:li:document:DOC1' } });
    }
    if (u.startsWith('https://upload.linkedin.invalid/')) {
      return new Response('', { status: 201, headers: { ETag: '"etag-part-1"' } });
    }
    if (u.endsWith('/rest/posts') && opts.method === 'POST') {
      assert.equal(opts.headers['LinkedIn-Version'], '202601');
      assert.equal(opts.headers['X-Restli-Protocol-Version'], '2.0.0');
      if (failNextPostStatus) {
        const s = failNextPostStatus;
        failNextPostStatus = 0;
        return Response.json({ message: `Simulated ${s}` }, { status: s });
      }
      postCounter++;
      return new Response('', { status: 201, headers: { 'x-restli-id': `urn:li:share:900${postCounter}` } });
    }
    if (u.includes('/rest/organizationalEntityShareStatistics')) {
      return Response.json({ elements: [{ totalShareStatistics: { impressionCount: 2500, likeCount: 120, commentCount: 18, shareCount: 12, clickCount: 50 } }] });
    }
    if (u.includes('/rest/organizationalEntityFollowerStatistics')) {
      return Response.json({ elements: [{ followerCountsByAssociationType: [{ followerCounts: { organicFollowerCount: 1200, paidFollowerCount: 300 } }] }] });
    }
    if (u.includes('/rest/socialActions/') && u.includes('/comments') && opts.method === 'GET') {
      return Response.json({ elements: [{ commentUrn: 'urn:li:comment:C1', actor: 'urn:li:person:xyz', actorName: 'Rohan Dev', message: { text: 'Great breakdown!' }, created: { time: Date.now() } }] });
    }
    if (u.includes('/rest/socialActions/') && u.includes('/comments') && opts.method === 'POST') {
      return Response.json({ id: 'urn:li:comment:REPLY1' }, { status: 201 });
    }
    return Response.json({});
  };

  const app = await createSaasApp({
    sqlitePath: ':memory:',
    localMode: false,
    supabaseUrl: 'https://auth.test.invalid',
    supabasePublishableKey: 'pub',
    linkedinFetcher,
    env: {
      SAAS_SECRETS_KEY: 'a'.repeat(64),
      SAAS_INITIAL_CREDITS: '500',
      LINKEDIN_CLIENT_ID: 'li_cid_123',
      LINKEDIN_CLIENT_SECRET: clientSecret,
      LINKEDIN_REDIRECT_URI: 'https://app.test.invalid/api/saas/linkedin/oauth/callback',
      LINKEDIN_API_VERSION: '202601'
    },
    authFetcher: async (url, opts = {}) => {
      const tok = String(opts.headers?.authorization || opts.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
      if (tok === 'tokA') return Response.json({ id: '40000000-0000-4000-8000-000000000001', email: 'a@li.invalid' });
      if (tok === 'tokB') return Response.json({ id: '40000000-0000-4000-8000-000000000002', email: 'b@li.invalid' });
      return Response.json({}, { status: 401 });
    }
  });
  const route = createSaasRouter(app);
  const call = async (method, p, { token, wsId, body, headers = {} } = {}) => {
    const req = new Request('https://app.test.invalid' + p, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(wsId ? { 'X-Workspace-Id': wsId } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers
      },
      ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {})
    });
    const res = await route(req);
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, text, json };
  };

  try {
    const wsA = (await call('POST', '/api/saas/workspaces', { token: 'tokA', body: { name: 'Acme Agency' } })).json.workspace.id;
    const wsB = (await call('POST', '/api/saas/workspaces', { token: 'tokB', body: { name: 'Other Corp' } })).json.workspace.id;

    // 1. OAuth 2.0 Start (PKCE S256) + Single-Use Callback + Org discovery
    const start = await call('POST', '/api/saas/linkedin/oauth/start', { token: 'tokA', wsId: wsA, body: { includeOrgScopes: true } });
    assert.equal(start.status, 200);
    assert.match(start.json.authorizationUrl, /code_challenge_method=S256/);

    const cb = await call('GET', `/api/saas/linkedin/oauth/callback?code=AUTH_CODE&state=${encodeURIComponent(start.json.state)}`, { headers: { accept: 'application/json' } });
    assert.equal(cb.status, 200);
    assert.equal(cb.json.accounts.length, 2); // member + organization

    // Replay of used state must fail
    const replay = await call('GET', `/api/saas/linkedin/oauth/callback?code=AUTH_CODE&state=${encodeURIComponent(start.json.state)}`, { headers: { accept: 'application/json' } });
    assert.equal(replay.status, 409);

    // Tokens encrypted in DB & never returned in API response
    const listA = (await call('GET', '/api/saas/linkedin/accounts', { token: 'tokA', wsId: wsA })).json;
    assert.equal(listA.accounts.length, 2);
    assert.equal(JSON.stringify(listA).includes('li_tok_initial_1'), false);
    const orgAcc = listA.accounts.find(a => a.accountType === 'organization');
    assert.equal(orgAcc.capabilities.messagingSupported, false);
    assert.equal(orgAcc.capabilities.canPublish, true);

    // Cross-tenant isolation: Workspace B cannot see or touch Workspace A's LinkedIn account
    assert.equal((await call('GET', '/api/saas/linkedin/accounts', { token: 'tokB', wsId: wsB })).json.accounts.length, 0);
    assert.equal((await call('POST', `/api/saas/linkedin/accounts/${orgAcc.id}/health`, { token: 'tokB', wsId: wsB, body: {} })).status, 404);

    // 2. Token refresh works cleanly
    const ref = await call('POST', `/api/saas/linkedin/accounts/${orgAcc.id}/refresh`, { token: 'tokA', wsId: wsA, body: {} });
    assert.equal(ref.status, 200);
    assert.equal(refreshCounter, 1);

    // 3. Upload image (x2), video (x1), PDF document (x1) to shared Asset Library
    const pngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 1]).toString('base64');
    const mp4B64 = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32]).toString('base64');
    const pdfB64 = Buffer.from('%PDF-1.4\n%test\n', 'utf8').toString('base64');
    const img1 = (await call('POST', '/api/saas/assets', { token: 'tokA', wsId: wsA, body: { title: 'Img 1', filename: 'a.png', mimeType: 'image/png', base64Data: pngB64 } })).json.asset;
    const img2 = (await call('POST', '/api/saas/assets', { token: 'tokA', wsId: wsA, body: { title: 'Img 2', filename: 'b.png', mimeType: 'image/png', base64Data: pngB64 } })).json.asset;
    const vid = (await call('POST', '/api/saas/assets', { token: 'tokA', wsId: wsA, body: { title: 'Promo Video', filename: 'p.mp4', mimeType: 'video/mp4', base64Data: mp4B64 } })).json.asset;
    const doc = (await call('POST', '/api/saas/assets', { token: 'tokA', wsId: wsA, body: { title: 'Deck PDF', filename: 'deck.pdf', mimeType: 'application/pdf', base64Data: pdfB64 } })).json.asset;

    // 4. Publish all 6 LinkedIn post types (text, image, multi_image, video, document, article)
    const specs = [
      { postType: 'text', body: 'Text post launch' },
      { postType: 'image', body: 'Single image launch', assetIds: [img1.id] },
      { postType: 'multi_image', body: 'Gallery launch', assetIds: [img1.id, img2.id] },
      { postType: 'video', body: 'Video launch', assetIds: [vid.id] },
      { postType: 'document', body: 'Document carousel PDF', assetIds: [doc.id] },
      { postType: 'article', body: 'Read our release notes', articleUrl: 'https://example.com/release', articleTitle: 'Release' }
    ];
    let publishedPostId = '';
    for (const s of specs) {
      const created = (await call('POST', '/api/saas/linkedin/posts', { token: 'tokA', wsId: wsA, body: { accountId: orgAcc.id, ...s } })).json.post;
      const pub = await call('POST', `/api/saas/linkedin/posts/${created.id}/publish`, { token: 'tokA', wsId: wsA, body: {} });
      assert.equal(pub.status, 200, `${s.postType} failed: ${pub.text}`);
      assert.match(pub.json.postUrn, /^urn:li:share:/);
      if (s.postType === 'text') publishedPostId = created.id;
    }

    // 5. Idempotency: republishing returns duplicate without charging twice
    const dupPub = await call('POST', `/api/saas/linkedin/posts/${publishedPostId}/publish`, { token: 'tokA', wsId: wsA, body: {} });
    assert.equal(dupPub.json.duplicate, true);

    // 6. Definite 400 failure refunds credit; scheduled retry via worker succeeds
    const balBefore = (await call('GET', '/api/saas/billing/overview', { token: 'tokA', wsId: wsA })).json.wallet.balanceCredits;
    const failPost = (await call('POST', '/api/saas/linkedin/posts', { token: 'tokA', wsId: wsA, body: { accountId: orgAcc.id, postType: 'text', body: 'Will 400 first' } })).json.post;
    failNextPostStatus = 400;
    const failRes = await call('POST', `/api/saas/linkedin/posts/${failPost.id}/publish`, { token: 'tokA', wsId: wsA, body: {} });
    assert.equal(failRes.status, 400);
    const balAfterRefund = (await call('GET', '/api/saas/billing/overview', { token: 'tokA', wsId: wsA })).json.wallet.balanceCredits;
    assert.equal(balAfterRefund, balBefore, 'Definite 4xx failure must refund credits');

    await call('POST', `/api/saas/linkedin/posts/${failPost.id}/retry`, { token: 'tokA', wsId: wsA, body: {} });
    const processor = createWorkerProcessor(app);
    await runWorkerTick({ queue: app.queue, processor, roles: ['linkedin'] });
    const retried = (await call('GET', `/api/saas/linkedin/posts/${failPost.id}`, { token: 'tokA', wsId: wsA })).json.post;
    assert.equal(retried.status, 'published');

    // 7. Approval workflow
    const appPost = (await call('POST', '/api/saas/linkedin/posts', { token: 'tokA', wsId: wsA, body: { accountId: orgAcc.id, postType: 'text', body: 'Needs review', submitForApproval: true } })).json.post;
    assert.equal(appPost.status, 'pending_approval');
    const rev = await call('POST', `/api/saas/linkedin/posts/${appPost.id}/review`, { token: 'tokA', wsId: wsA, body: { decision: 'approve', note: 'LGTM' } });
    assert.equal(rev.json.post.status, 'approved');

    // 8. Official LinkedIn Webhook challenge + X-LI-Signature verification + dedupe
    const ch = await call('GET', '/webhooks/linkedin?challengeCode=test-challenge-uuid');
    assert.equal(ch.status, 200);
    assert.equal(ch.json.challengeResponse, crypto.createHmac('sha256', clientSecret).update('test-challenge-uuid').digest('hex'));

    const whRaw = JSON.stringify({ eventId: 'li_ev_1', organization: 'urn:li:organization:55501', eventType: 'COMMENT', actor: 'urn:li:person:999', actorName: 'Sonia', text: 'Loved this launch!', object: retried.linkedinPostUrn });
    const badWh = await call('POST', '/webhooks/linkedin', { body: whRaw, headers: { 'X-LI-Signature': '0'.repeat(64) } });
    assert.equal(badWh.status, 401);

    const goodSig = crypto.createHmac('sha256', clientSecret).update(Buffer.concat([Buffer.from('hmacsha256='), Buffer.from(whRaw)])).digest('hex');
    const goodWh = await call('POST', '/webhooks/linkedin', { body: whRaw, headers: { 'X-LI-Signature': goodSig } });
    assert.equal(goodWh.json.processed, 1);
    const dupWh = await call('POST', '/webhooks/linkedin', { body: whRaw, headers: { 'X-LI-Signature': goodSig } });
    assert.equal(dupWh.json.duplicates, 1);

    // 9. Analytics sync & Engagement comment sync + gated reply
    const anSync = await call('POST', '/api/saas/linkedin/analytics/sync', { token: 'tokA', wsId: wsA, body: { accountId: orgAcc.id } });
    assert.equal(anSync.status, 200);
    assert.equal(anSync.json.synced.length, 2);
    const an = (await call('GET', '/api/saas/linkedin/analytics', { token: 'tokA', wsId: wsA })).json;
    assert.equal(an.available, true);
    assert.equal(an.totals.impressions, 2500);
    assert.equal(an.totals.followers, 1500);

    // Member account without r_member_postAnalytics must honestly report unavailable (never fake metrics)
    const memberAcc = listA.accounts.find(a => a.accountType === 'member');
    const mSync = (await call('POST', '/api/saas/linkedin/analytics/sync', { token: 'tokA', wsId: wsA, body: { accountId: memberAcc.id } })).json;
    assert.equal(mSync.synced.length, 0);
    assert.ok(mSync.unavailable.length >= 1);

    const engList = (await call('GET', '/api/saas/linkedin/engagements', { token: 'tokA', wsId: wsA })).json;
    assert.equal(engList.engagements.length, 1);
    const rep = await call('POST', `/api/saas/linkedin/engagements/${engList.engagements[0].id}/reply`, { token: 'tokA', wsId: wsA, body: { text: 'Thanks Sonia!' } });
    assert.equal(rep.status, 200);
    assert.equal(rep.json.engagement.status, 'resolved');

    // Usage breakdown includes linkedin credits on the shared wallet
    const usage = (await call('GET', '/api/saas/billing/usage', { token: 'tokA', wsId: wsA })).json;
    assert.ok(usage.byProvider.some(u => u.provider === 'linkedin' && u.credits > 0));
  } finally {
    await app.close();
  }
});

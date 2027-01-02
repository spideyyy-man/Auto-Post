// Tests official Instagram integration: strictly separated Instagram Login vs Facebook Login OAuth,
// encrypted token storage, >=24h refresh rule, media sync, image/carousel/reel/video publishing + 50/24h quota + refund,
// comment sync, public reply, private reply (7-day, 1-per-comment, 750/hr), DM 24h window & human-only HUMAN_AGENT,
// webhook HMAC-SHA256 verification + dedupe + echo ignore, insights honesty, and cross-tenant isolation.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createSaasApp } from '../saas/service.mjs';
import { createSaasRouter } from '../saas/router.mjs';
import { createWorkerProcessor, runWorkerTick } from '../saas/workers/worker-runner.mjs';

function makeAuthRouterFetcher() {
  const users = new Map([
    ['tok_a', { id: '11111111-1111-4111-8111-111111111111', email: 'alice@acme.invalid', user_metadata: { full_name: 'Alice Owner' } }],
    ['tok_b', { id: '22222222-2222-4222-8222-222222222222', email: 'bob@other.invalid', user_metadata: { full_name: 'Bob Other' } }]
  ]);
  return async (url, opts = {}) => {
    if (String(url).includes('/auth/v1/user')) {
      const auth = String(opts.headers?.authorization || opts.headers?.Authorization || '');
      const tok = auth.replace(/^Bearer\s+/i, '');
      const u = users.get(tok);
      if (!u) return new Response('Unauthorized', { status: 401 });
      return Response.json(u);
    }
    return new Response('{}', { status: 404 });
  };
}

test('Instagram core: auth mode separation, publishing quota/refund, private replies, DMs, webhooks, insights & isolation', async () => {
  const igSecret = 'ig_app_secret_0123456789';
  const fbSecret = 'fb_app_secret_0123456789';
  const verifyToken = 'ig_verify_tok_xyz';
  let clock = Date.UTC(2026, 4, 10, 12, 0, 0);
  let quotaUsed = 0;
  let forcePublishFail = 0;
  let mediaSeq = 0;
  const igCalls = [];

  const instagramFetcher = async (url, opts = {}) => {
    const u = String(url);
    igCalls.push({ url: u, method: opts.method || 'GET', body: opts.body ? JSON.parse(String(opts.body).startsWith('{') ? opts.body : '{}') : null });

    // Instagram Login endpoints
    if (u === 'https://api.instagram.com/oauth/access_token') {
      return Response.json({ access_token: 'ig_short_1', user_id: 'ig_1001', permissions: 'instagram_business_basic,instagram_business_content_publish,instagram_business_manage_comments,instagram_business_manage_messages' });
    }
    if (u.startsWith('https://graph.instagram.com/access_token?grant_type=ig_exchange_token')) {
      return Response.json({ access_token: 'ig_long_1', expires_in: 5184000 });
    }
    if (u.startsWith('https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token')) {
      return Response.json({ access_token: 'ig_long_2', expires_in: 5184000 });
    }
    if (u.startsWith('https://graph.instagram.com/me?')) {
      return Response.json({ user_id: 'ig_1001', username: 'acme.ig', name: 'Acme IG', account_type: 'BUSINESS' });
    }

    // Facebook Login endpoints
    if (u.includes('graph.facebook.com') && u.includes('/oauth/access_token') && u.includes('fb_exchange_token')) {
      return Response.json({ access_token: 'fb_long_1', expires_in: 5184000 });
    }
    if (u.includes('graph.facebook.com') && u.includes('/oauth/access_token')) {
      return Response.json({ access_token: 'fb_short_1' });
    }
    if (u.includes('graph.facebook.com') && u.includes('/me/accounts')) {
      return Response.json({
        data: [{ id: 'fb_page_99', name: 'Acme Page', access_token: 'page_tok_99', instagram_business_account: { id: 'ig_2002', username: 'acme.fb', name: 'Acme FB Biz' } }]
      });
    }

    // Publishing quota check
    if (u.includes('/content_publishing_limit')) {
      return Response.json({ data: [{ quota_usage: quotaUsed, config: { quota_total: 50, quota_duration: 86400 } }] });
    }
    // Media listing
    if (u.includes('/media?') && (opts.method || 'GET') === 'GET') {
      return Response.json({
        data: [
          { id: 'ig_reel_1', caption: 'Launch teaser #reels', media_type: 'VIDEO', media_product_type: 'REELS', permalink: 'https://instagram.com/reel/1', like_count: 120, comments_count: 4, timestamp: '2026-05-09T10:00:00Z' },
          { id: 'ig_post_1', caption: 'Static update', media_type: 'IMAGE', media_product_type: 'FEED', permalink: 'https://instagram.com/p/1', like_count: 40, comments_count: 1, timestamp: '2026-05-08T10:00:00Z' }
        ]
      });
    }
    // Create container
    if (u.endsWith('/media') && opts.method === 'POST') {
      mediaSeq++;
      return Response.json({ id: `cnt_${mediaSeq}` });
    }
    // Container status poll
    if (/\/cnt_\d+\?fields=status_code/.test(u)) {
      return Response.json({ status_code: 'FINISHED' });
    }
    // Publish container
    if (u.endsWith('/media_publish') && opts.method === 'POST') {
      if (forcePublishFail) {
        const st = forcePublishFail;
        forcePublishFail = 0;
        return Response.json({ error: { message: 'Rejected by Meta' } }, { status: st });
      }
      quotaUsed++;
      return Response.json({ id: `pub_${quotaUsed}` });
    }
    // Comments sync
    if (u.includes('/comments?fields=')) {
      return Response.json({
        data: [
          { id: 'ig_cmt_1', text: 'PRICE please', username: 'maya', from: { id: 'ig_u_1', username: 'maya' }, timestamp: new Date(clock - 3600_000).toISOString() },
          { id: 'ig_cmt_old', text: 'Old comment', username: 'olduser', from: { id: 'ig_u_old', username: 'olduser' }, timestamp: new Date(clock - 9 * 86400_000).toISOString() }
        ]
      });
    }
    // Public reply
    if (u.endsWith('/replies') && opts.method === 'POST') {
      return Response.json({ id: 'ig_rep_1' });
    }
    // Private reply / DM send
    if (u.endsWith('/messages') && opts.method === 'POST') {
      return Response.json({ message_id: `mid_${igCalls.length}` });
    }
    // Insights & followers (Facebook Login only)
    if (u.includes('/insights?')) {
      return Response.json({
        data: [
          { name: 'reach', total_value: { value: 4200 } },
          { name: 'views', total_value: { value: 9100 } },
          { name: 'profile_views', total_value: { value: 310 } }
        ]
      });
    }
    if (u.includes('fields=followers_count')) {
      return Response.json({ followers_count: 1580 });
    }
    if (u.includes('fields=id,username')) {
      return Response.json({ id: 'ig_1001', username: 'acme.ig' });
    }
    return new Response('{}', { status: 404 });
  };

  const app = await createSaasApp({
    sqlitePath: ':memory:',
    env: {
      SUPABASE_URL: 'https://proj.supabase.co',
      SUPABASE_PUBLISHABLE_KEY: 'pub_test',
      SAAS_SECRETS_KEY_V1: 'a'.repeat(64),
      SAAS_INITIAL_CREDITS: '500',
      IG_APP_ID: 'ig_app_1',
      IG_APP_SECRET: igSecret,
      IG_FB_APP_ID: 'fb_app_1',
      IG_FB_APP_SECRET: fbSecret,
      IG_REDIRECT_URI: 'https://app.invalid/api/saas/instagram/oauth/callback',
      IG_WEBHOOK_VERIFY_TOKEN: verifyToken
    },
    authFetcher: makeAuthRouterFetcher(),
    instagramFetcher,
    now: () => clock
  });
  const route = createSaasRouter(app);

  const req = async (path, { method = 'GET', token = 'tok_a', ws = '', body = null, headers = {} } = {}) => {
    const h = { ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    if (ws) h['X-Workspace-Id'] = ws;
    if (body !== null && !h['Content-Type']) h['Content-Type'] = 'application/json';
    const res = await route(new Request('https://app.invalid' + path, { method, headers: h, ...(body !== null ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) }));
    return { status: res.status, json: await res.json().catch(() => null), text: async () => '' };
  };

  // Create two isolated workspaces
  const wsA = (await req('/api/saas/workspaces', { method: 'POST', token: 'tok_a', body: { name: 'Acme Agency' } })).json.workspace.id;
  const wsB = (await req('/api/saas/workspaces', { method: 'POST', token: 'tok_b', body: { name: 'Other Agency' } })).json.workspace.id;

  // 1. Instagram Login OAuth (strictly api.instagram.com + graph.instagram.com + strips #_)
  const igStart = await req('/api/saas/instagram/oauth/start', { method: 'POST', ws: wsA, body: { authMode: 'instagram_login' } });
  assert.equal(igStart.status, 200);
  assert.ok(igStart.json.authorizationUrl.startsWith('https://api.instagram.com/oauth/authorize'));
  assert.ok(igStart.json.authorizationUrl.includes('instagram_business_manage_comments'));
  assert.ok(!igStart.json.authorizationUrl.includes('pages_messaging'));

  const igCb = await req(`/api/saas/instagram/oauth/callback?code=mycode123%23_&state=${encodeURIComponent(igStart.json.state)}`, { token: '' });
  assert.equal(igCb.status, 200);
  const igAccId = igCb.json.accounts[0].id;
  assert.equal(igCb.json.accounts[0].authMode, 'instagram_login');
  assert.equal(igCb.json.accounts[0].apiHost, 'https://graph.instagram.com');
  assert.equal(igCb.json.accounts[0].capabilities.canReadInsights, false);
  assert.ok(!JSON.stringify(igCb.json).includes('ig_long_1'), 'Token must NEVER leak to API response');

  // Refresh < 24h must fail
  const earlyRef = await req(`/api/saas/instagram/accounts/${igAccId}/refresh`, { method: 'POST', ws: wsA });
  assert.equal(earlyRef.status, 400);
  // Advance 25h -> refresh succeeds
  clock += 25 * 3600_000;
  const okRef = await req(`/api/saas/instagram/accounts/${igAccId}/refresh`, { method: 'POST', ws: wsA });
  assert.equal(okRef.status, 200);

  // 2. Facebook Login OAuth (strictly www.facebook.com + graph.facebook.com + Page discovery)
  const fbStart = await req('/api/saas/instagram/oauth/start', { method: 'POST', ws: wsA, body: { authMode: 'facebook_login' } });
  assert.equal(fbStart.status, 200);
  assert.ok(fbStart.json.authorizationUrl.startsWith('https://www.facebook.com/'));
  assert.ok(fbStart.json.authorizationUrl.includes('instagram_manage_insights'));
  const fbCb = await req(`/api/saas/instagram/oauth/callback?code=fbcode&state=${encodeURIComponent(fbStart.json.state)}`, { token: '' });
  assert.equal(fbCb.status, 200);
  const fbAccId = fbCb.json.accounts[0].id;
  assert.equal(fbCb.json.accounts[0].authMode, 'facebook_login');
  assert.equal(fbCb.json.accounts[0].fbPageId, 'fb_page_99');
  assert.equal(fbCb.json.accounts[0].capabilities.canReadInsights, true);
  // Facebook Login must reject ig_refresh_token
  const fbRef = await req(`/api/saas/instagram/accounts/${fbAccId}/refresh`, { method: 'POST', ws: wsA });
  assert.equal(fbRef.status, 400);

  // 3. Media Sync
  const syncRes = await req('/api/saas/instagram/media/sync', { method: 'POST', ws: wsA, body: { accountId: igAccId } });
  assert.equal(syncRes.status, 200);
  assert.equal(syncRes.json.media.length, 2);
  const reelMediaId = syncRes.json.media.find(m => m.mediaProductType === 'REELS').id;

  // 4. Publishing: image, carousel, reel (+ worker), refund on 4xx, and 50/24h quota block
  const imgPost = await req('/api/saas/instagram/posts', { method: 'POST', ws: wsA, body: { accountId: igAccId, postType: 'image', caption: 'Hi IG', mediaUrls: ['https://cdn.example.com/a.jpg'] } });
  assert.equal(imgPost.status, 201);
  const pubImg = await req(`/api/saas/instagram/posts/${imgPost.json.post.id}/publish`, { method: 'POST', ws: wsA });
  assert.equal(pubImg.status, 200);
  assert.equal(pubImg.json.published, true);

  const carPost = await req('/api/saas/instagram/posts', { method: 'POST', ws: wsA, body: { accountId: igAccId, postType: 'carousel', caption: 'Multi', mediaUrls: ['https://cdn.example.com/1.jpg', 'https://cdn.example.com/2.jpg'] } });
  const pubCar = await req(`/api/saas/instagram/posts/${carPost.json.post.id}/publish`, { method: 'POST', ws: wsA });
  assert.equal(pubCar.status, 200);

  const reelPost = await req('/api/saas/instagram/posts', { method: 'POST', ws: wsA, body: { accountId: igAccId, postType: 'reel', caption: 'Reel launch', mediaUrls: ['https://cdn.example.com/r.mp4'], coverUrl: 'https://cdn.example.com/c.jpg', scheduledAt: clock + 5000 } });
  clock += 6000;
  const proc = createWorkerProcessor(app);
  await runWorkerTick({ queue: app.queue, processor: proc, roles: ['instagram'] });
  const afterReel = await req(`/api/saas/instagram/posts?accountId=${igAccId}`, { ws: wsA });
  assert.equal(afterReel.json.posts.find(p => p.id === reelPost.json.post.id).status, 'published');

  // 4xx rejection refunds credits
  const balBeforeFail = (await app.billing.getOverview({ user: { id: '11111111-1111-4111-8111-111111111111' }, workspace: { id: wsA }, role: 'owner' })).wallet.balanceCredits;
  forcePublishFail = 400;
  const failPost = await req('/api/saas/instagram/posts', { method: 'POST', ws: wsA, body: { accountId: igAccId, postType: 'image', caption: 'Bad', mediaUrls: ['https://cdn.example.com/bad.jpg'] } });
  const failPub = await req(`/api/saas/instagram/posts/${failPost.json.post.id}/publish`, { method: 'POST', ws: wsA });
  assert.equal(failPub.status, 400);
  const balAfterFail = (await app.billing.getOverview({ user: { id: '11111111-1111-4111-8111-111111111111' }, workspace: { id: wsA }, role: 'owner' })).wallet.balanceCredits;
  assert.equal(balAfterFail, balBeforeFail, '4xx publish failure must refund charged credits');

  // Quota cap 50/50 blocks publishing
  quotaUsed = 50;
  const qPost = await req('/api/saas/instagram/posts', { method: 'POST', ws: wsA, body: { accountId: igAccId, postType: 'image', caption: 'Over', mediaUrls: ['https://cdn.example.com/over.jpg'] } });
  const qPub = await req(`/api/saas/instagram/posts/${qPost.json.post.id}/publish`, { method: 'POST', ws: wsA });
  assert.equal(qPub.status, 429);
  quotaUsed = 0;

  // 5. Comments: sync, public reply, private reply (1 per comment + 7-day rule)
  const cmtSync = await req(`/api/saas/instagram/media/${reelMediaId}/comments/sync`, { method: 'POST', ws: wsA });
  assert.equal(cmtSync.status, 200);
  assert.equal(cmtSync.json.added, 2);
  const cmts = (await req(`/api/saas/instagram/comments?accountId=${igAccId}`, { ws: wsA })).json.comments;
  const freshCmt = cmts.find(c => c.igCommentId === 'ig_cmt_1');
  const oldCmt = cmts.find(c => c.igCommentId === 'ig_cmt_old');

  assert.equal((await req(`/api/saas/instagram/comments/${freshCmt.id}/reply`, { method: 'POST', ws: wsA, body: { text: 'Check DM!' } })).status, 200);
  assert.equal((await req(`/api/saas/instagram/comments/${freshCmt.id}/private-reply`, { method: 'POST', ws: wsA, body: { text: 'Pricing: $99/mo' } })).status, 200);
  // 2nd private reply on same comment MUST return 409
  assert.equal((await req(`/api/saas/instagram/comments/${freshCmt.id}/private-reply`, { method: 'POST', ws: wsA, body: { text: 'Second try' } })).status, 409);
  // Comment > 7 days MUST fail with 400
  assert.equal((await req(`/api/saas/instagram/comments/${oldCmt.id}/private-reply`, { method: 'POST', ws: wsA, body: { text: 'Too late' } })).status, 400);

  // 6. Webhooks: verify challenge, reject bad HMAC, process valid DM + dedupe + echo ignore
  const badVer = await route(new Request('https://app.invalid/webhooks/instagram?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=CHAL'));
  assert.equal(badVer.status, 403);
  const okVer = await route(new Request(`https://app.invalid/webhooks/instagram?hub.mode=subscribe&hub.verify_token=${verifyToken}&hub.challenge=CHAL123`));
  assert.equal(okVer.status, 200);
  assert.equal(await okVer.text(), 'CHAL123');

  const dmPayload = JSON.stringify({
    entry: [{
      id: 'ig_1001',
      messaging: [
        { sender: { id: 'ig_1001' }, message: { mid: 'echo_1', is_echo: true, text: 'echo' } },
        { sender: { id: 'ig_fan_7' }, timestamp: clock, message: { mid: 'dm_1', text: 'Hello!' } }
      ]
    }]
  });
  const badSig = await route(new Request('https://app.invalid/webhooks/instagram', { method: 'POST', headers: { 'x-hub-signature-256': 'sha256=deadbeef' }, body: dmPayload }));
  assert.equal(badSig.status, 401);

  const validSig = 'sha256=' + crypto.createHmac('sha256', igSecret).update(dmPayload).digest('hex');
  const wh1 = await route(new Request('https://app.invalid/webhooks/instagram', { method: 'POST', headers: { 'x-hub-signature-256': validSig }, body: dmPayload }));
  const wh1Json = await wh1.json();
  assert.equal(wh1Json.processed, 1);
  const wh2 = await route(new Request('https://app.invalid/webhooks/instagram', { method: 'POST', headers: { 'x-hub-signature-256': validSig }, body: dmPayload }));
  assert.equal((await wh2.json()).duplicates, 1);

  // 7. DM 24h window + quick reply limits + human-only HUMAN_AGENT
  const convs = (await req(`/api/saas/instagram/conversations?accountId=${igAccId}`, { ws: wsA })).json.conversations;
  assert.equal(convs.length, 1);
  const dmConvId = convs[0].id;
  // >13 quick replies fails
  assert.equal((await req(`/api/saas/instagram/conversations/${dmConvId}/send`, { method: 'POST', ws: wsA, body: { text: 'Pick', quickReplies: Array.from({ length: 14 }, (_, i) => ({ title: `Opt ${i}` })) } })).status, 400);
  // Title >20 chars fails
  assert.equal((await req(`/api/saas/instagram/conversations/${dmConvId}/send`, { method: 'POST', ws: wsA, body: { text: 'Pick', quickReplies: [{ title: 'This title is way longer than twenty chars' }] } })).status, 400);
  // Automated HUMAN_AGENT is strictly forbidden
  await assert.rejects(() => app.instagramMessaging.sendDm({ user: { id: null }, workspace: { id: wsA }, role: 'admin' }, dmConvId, { text: 'bot', humanAgent: true, isAuto: true }), /forbids/i);
  // Valid reply within 24h succeeds
  assert.equal((await req(`/api/saas/instagram/conversations/${dmConvId}/send`, { method: 'POST', ws: wsA, body: { text: 'Hey!', quickReplies: [{ title: 'Pricing' }, { title: 'Demo' }] } })).status, 200);
  // Advance 26h -> standard DM blocked, manual HUMAN_AGENT allowed
  clock += 26 * 3600_000;
  assert.equal((await req(`/api/saas/instagram/conversations/${dmConvId}/send`, { method: 'POST', ws: wsA, body: { text: 'Late bot' } })).status, 400);
  assert.equal((await req(`/api/saas/instagram/conversations/${dmConvId}/send`, { method: 'POST', ws: wsA, body: { text: 'Human follow-up', humanAgent: true } })).status, 200);

  // 8. Insights honesty: IG Login -> unavailable; FB Login -> real metrics
  const igIns = await req('/api/saas/instagram/analytics/sync', { method: 'POST', ws: wsA, body: { accountId: igAccId } });
  assert.equal(igIns.json.available, false);
  const fbIns = await req('/api/saas/instagram/analytics/sync', { method: 'POST', ws: wsA, body: { accountId: fbAccId } });
  assert.equal(fbIns.json.available, true);
  assert.equal(fbIns.json.synced[0].reach, 4200);
  assert.equal(fbIns.json.synced[0].followersTotal, 1580);

  // 9. Cross-tenant isolation: Workspace B cannot touch Workspace A resources
  assert.equal((await req(`/api/saas/instagram/accounts`, { token: 'tok_b', ws: wsB })).json.accounts.length, 0);
  assert.equal((await req(`/api/saas/instagram/comments/${freshCmt.id}/reply`, { method: 'POST', token: 'tok_b', ws: wsB, body: { text: 'Hijack' } })).status, 404);
  assert.equal((await req(`/api/saas/instagram/conversations/${dmConvId}/send`, { method: 'POST', token: 'tok_b', ws: wsB, body: { text: 'Hijack' } })).status, 404);
  assert.equal((await req(`/api/saas/instagram/media/${reelMediaId}/comments/sync`, { method: 'POST', token: 'tok_b', ws: wsB })).status, 404);

  await app.close();
});

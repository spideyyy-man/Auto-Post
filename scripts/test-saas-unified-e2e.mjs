// Unified Social Automation Platform E2E browser QA (Instagram, Automation Studio, 4-channel Unified Inbox,
// Multi-Platform Content Studio, Mobile Viewport). Writes PNG screenshots when SAAS_E2E_SCREENSHOT_DIR is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createCloudPreview } from './studio-cloud-preview.mjs';
import { createSaasApp } from '../saas/service.mjs';
import { createSaasRouter } from '../saas/router.mjs';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser'
].filter(Boolean);
const findChrome = () => CHROME_CANDIDATES.find(p => fs.existsSync(p)) || '';

async function startCdpBrowser(chromePath) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cos-uni-cdp-'));
  const port = 9450 + Math.floor(Math.random() * 400);
  const proc = spawn(chromePath, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    `--remote-debugging-port=${port}`, `--user-data-dir=${userDataDir}`, 'about:blank'
  ], { stdio: 'ignore' });
  let wsUrl = '';
  for (let i = 0; i < 200; i++) {
    await new Promise(r => setTimeout(r, 150));
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch {}
  }
  if (!wsUrl) { proc.kill(); throw new Error('Chrome CDP failed to start.'); }
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0;
  const pending = new Map(), listeners = new Map();
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error))); else res(msg.result);
    } else if (msg.method) {
      for (const fn of listeners.get(msg.method) || []) fn(msg.params);
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
  const on = (method, fn) => { if (!listeners.has(method)) listeners.set(method, []); listeners.get(method).push(fn); };
  const evalJs = async expr => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'JS error');
    return r.result?.value;
  };
  const close = async () => {
    try { ws.close(); } catch {}
    try { proc.kill('SIGKILL'); } catch {}
    await new Promise(r => setTimeout(r, 200));
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
  };
  return { send, on, evalJs, close };
}

test('Unified Instagram + Automation Studio + 4-Channel Inbox browser E2E', { timeout: 90_000 }, async () => {
  const authOrigin = 'https://auth.uni-e2e.invalid';
  const userId = '70000000-0000-4000-8000-000000000001';
  const email = 'lead@acme.invalid';
  const token = 'tok_uni_1';
  let workspaceRow = { version: 0, payload: { accounts: [], library: [], plans: [], prefs: { approval: true, notifications: true, timezone: 'Asia/Kolkata' }, notifications: [] } };
  const nowMs = Date.now();

  const studioFetcher = async (target, opts = {}) => {
    const p = new URL(target).pathname;
    if (p === '/auth/v1/user') return Response.json({ id: userId, email });
    if (p === '/rest/v1/cos_studio_state') return Response.json([workspaceRow]);
    const b = JSON.parse(opts.body || '{}');
    workspaceRow = { version: (b.p_version ?? workspaceRow.version) + 1, payload: b.p_payload ?? workspaceRow.payload };
    return Response.json(workspaceRow);
  };
  const authFetcher = async url => {
    const p = new URL(url).pathname;
    if (p === '/auth/v1/token') return Response.json({ access_token: token, user: { id: userId, email, user_metadata: { full_name: 'Riya Lead' } } });
    if (p === '/auth/v1/user') return Response.json({ id: userId, email, user_metadata: { full_name: 'Riya Lead' } });
    return Response.json({}, { status: 404 });
  };

  const instagramFetcher = async url => {
    if (String(url).includes('/content_publishing_limit')) {
      return Response.json({ data: [{ quota_usage: 3, config: { quota_total: 50, quota_duration: 86400 } }] });
    }
    return Response.json({});
  };
  const app = await createSaasApp({
    sqlitePath: ':memory:', localMode: false, supabaseUrl: authOrigin, supabasePublishableKey: 'pub_uni',
    authFetcher, instagramFetcher,
    env: {
      SAAS_SECRETS_KEY: 'd'.repeat(64), SAAS_INITIAL_CREDITS: '2000',
      IG_APP_ID: 'ig_demo', IG_APP_SECRET: 'ig_sec_demo', IG_REDIRECT_URI: 'http://127.0.0.1/api/saas/instagram/oauth/callback',
      WA_META_APP_ID: 'fb_demo', WA_META_APP_SECRET: 'fb_sec_demo'
    }
  });
  const saasRouter = createSaasRouter(app);
  const handler = createCloudPreview({ url: authOrigin, writeCapability: 'cap', publishableKey: 'pub_uni', fetcher: studioFetcher, saasRouter });

  // Seed workspace via authenticated router (ensures saas_users row exists) + IG account + Reels media + Comment Rule + 4-channel inbox items
  const ctxUser = { id: userId, email, fullName: 'Riya Lead' };
  const wsRes = await saasRouter(new Request('http://127.0.0.1/api/saas/workspaces', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Acme Social OS' })
  }));
  const ws = (await wsRes.json()).workspace;
  assert.ok(ws?.id, 'Workspace creation in E2E setup must succeed');
  await app.db.query(
    "INSERT INTO saas_instagram_accounts(id, workspace_id, auth_mode, api_host, ig_user_id, username, name, status, scopes_json, capabilities_json, created_at, updated_at) VALUES ('iga_e2e', ?, 'instagram_login', 'https://graph.instagram.com', 'ig_e2e_1', 'acmelabs.hq', 'Acme Labs IG', 'connected', '[\"instagram_business_basic\",\"instagram_business_content_publish\",\"instagram_business_manage_comments\",\"instagram_business_manage_messages\"]', '{\"canPublish\":true,\"canReadComments\":true,\"canReplyComments\":true,\"canManageMessages\":true,\"canSendPrivateReply\":true,\"canReadInsights\":false}', ?, ?)",
    [ws.id, nowMs, nowMs]
  );
  const igEnc = app.vault.encryptJson({ accessToken: 'tok_ig_e2e', authMode: 'instagram_login', apiHost: 'https://graph.instagram.com' });
  await app.db.query(
    'INSERT INTO saas_instagram_credentials(account_id, workspace_id, credentials_enc, key_version, rotated_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)',
    ['iga_e2e', ws.id, igEnc, nowMs, nowMs]
  );
  await app.db.query(
    "INSERT INTO saas_instagram_media(id, workspace_id, account_id, ig_media_id, media_type, media_product_type, caption, like_count, comments_count, published_at, synced_at) VALUES ('igm_1', ?, 'iga_e2e', 'reel_e2e_1', 'VIDEO', 'REELS', 'Comment PRICE for our full SaaS automation guide 🚀', 842, 39, ?, ?), ('igm_2', ?, 'iga_e2e', 'post_e2e_1', 'CAROUSEL_ALBUM', 'FEED', '3 ways unified inboxes double response speed', 310, 14, ?, ?)",
    [ws.id, nowMs - 3600_000, nowMs, ws.id, nowMs - 86400_000, nowMs]
  );
  await app.instagramComments.upsertComment({ workspaceId: ws.id, accountId: 'iga_e2e', mediaId: 'igm_1', igMediaId: 'reel_e2e_1', mediaProductType: 'REELS', igCommentId: 'cm_e2e_1', fromIgId: 'ig_fan_1', fromUsername: 'neha.ops', text: 'PRICE please!', commentedAt: nowMs - 120_000, triggerAutomations: false });
  await app.instagramMessaging.ingestInboundDm({ workspaceId: ws.id, accountId: 'iga_e2e', igScopedId: 'ig_fan_2', igMessageId: 'dm_e2e_1', messageType: 'text', text: 'Can I get a quick demo?', username: 'arjun.growth', at: nowMs - 60_000 });
  const waAcc = await app.accounts.createAccount({ user: ctxUser, workspace: ws, role: 'owner' }, { displayName: 'Sales WA', provider: 'meta_cloud' });
  await app.crm.ingestInboundMessage({ workspaceId: ws.id, accountId: waAcc.account.id, waId: '919876543210', providerMessageId: 'wa_e2e_1', name: 'Priya Mehta', text: 'Hi, is support online?', at: nowMs - 180_000 });
  await app.db.query(
    "INSERT INTO saas_linkedin_accounts(id, workspace_id, account_type, author_urn, display_name, status, scopes_json, capabilities_json, created_at, updated_at) VALUES ('lia_e2e', ?, 'organization', 'urn:li:organization:888', 'Acme Labs Page', 'connected', '[\"r_organization_social\",\"w_organization_social\"]', '{\"canPublish\":true,\"canReadComments\":true,\"canReplyComments\":true,\"messagingSupported\":false}', ?, ?)",
    [ws.id, nowMs, nowMs]
  );
  await app.linkedinEngagement.upsertEngagement({ workspaceId: ws.id, accountId: 'lia_e2e', linkedinPostUrn: 'urn:li:share:U1', linkedinObjectUrn: 'urn:li:comment:UC1', eventType: 'comment', actorName: 'Karan Dev', body: 'Great breakdown on multi-tenant queues!', occurredAt: nowMs - 30_000 });
  await app.db.query(
    "INSERT INTO saas_instagram_comment_rules(id, workspace_id, account_id, name, rule_type, enabled, scope, selected_media_ids_json, trigger_config_json, conditions_json, actions_json, stats_matched, stats_succeeded, stats_failed, stats_leads, created_at, updated_at) VALUES ('igr_e2e_1', ?, 'iga_e2e', 'Reel Pricing Capture', 'comment', 1, 'all_reels', '[]', '{\"matchType\":\"contains\",\"keywords\":[\"PRICE\"]}', '{\"oncePerUser\":true}', '[{\"type\":\"public_reply\",\"text\":\"Check DM!\"},{\"type\":\"private_reply\",\"text\":\"Pricing sent!\"},{\"type\":\"create_crm_lead\"}]', 28, 27, 1, 12, ?, ?)",
    [ws.id, nowMs, nowMs]
  );

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const out = await handler(new Request(`http://127.0.0.1:${server.address().port}${req.url}`, { method: req.method, headers: req.headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }));
    res.writeHead(out.status, Object.fromEntries(out.headers));
    res.end(Buffer.from(await out.arrayBuffer()));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const chrome = findChrome();
  assert.ok(chrome, 'Chrome executable is required for E2E screenshot QA');
  const shotDir = process.env.SAAS_E2E_SCREENSHOT_DIR || '';
  if (shotDir) fs.mkdirSync(shotDir, { recursive: true });
  const cdp = await startCdpBrowser(chrome).catch(async e => { server.close(); await app.close(); throw e; });
  const pageErrors = [];
  cdp.on('Runtime.exceptionThrown', e => pageErrors.push(e.exceptionDetails?.text || 'exception'));

  try {
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: authOrigin + '/*' }] });
    cdp.on('Fetch.requestPaused', async ev => {
      if (ev.request.method === 'OPTIONS') {
        return cdp.send('Fetch.fulfillRequest', { requestId: ev.requestId, responseCode: 204, responseHeaders: [{ name: 'access-control-allow-origin', value: '*' }, { name: 'access-control-allow-headers', value: '*' }] });
      }
      const resp = await authFetcher(ev.request.url);
      const text = await resp.text();
      await cdp.send('Fetch.fulfillRequest', {
        requestId: ev.requestId, responseCode: resp.status,
        responseHeaders: [{ name: 'content-type', value: 'application/json' }, { name: 'access-control-allow-origin', value: '*' }, { name: 'access-control-allow-headers', value: '*' }],
        body: Buffer.from(text).toString('base64')
      });
    });
    const badHttp = [];
    cdp.on('Network.responseReceived', p => { if (p.response.status >= 400 && p.response.url.startsWith(baseUrl)) badHttp.push(`${p.response.status} ${p.response.url}`); });
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
    await cdp.send('Page.navigate', { url: baseUrl });
    await new Promise(r => setTimeout(r, 1200));

    const waitFor = async (selector, timeoutMs = 8000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await cdp.evalJs(`Boolean(document.querySelector(${JSON.stringify(selector)}))`)) return true;
        await new Promise(r => setTimeout(r, 100));
      }
      throw new Error(`Timed out waiting for selector: ${selector}`);
    };

    // Sign in through SaaS Auth modal
    await waitFor('#cloud-login');
    await cdp.evalJs(`(() => {
      const f = document.querySelector('#cloud-login');
      f.elements.email.value = ${JSON.stringify(email)};
      f.elements.password.value = 'password123';
      f.requestSubmit();
    })()`);
    await waitFor('#nav [data-page="Instagram"]');

    const snap = async name => {
      if (!shotDir) return;
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(shotDir, name), Buffer.from(data, 'base64'));
    };

    // 1. Instagram Overview & Reels Media Picker
    await cdp.evalJs(`goto('Instagram')`);
    await waitFor('[data-act="ig-pick-media"]');
    const igText = await cdp.evalJs(`document.body.innerText`);
    assert.ok(igText.includes('acmelabs.hq'), 'IG account should render');
    assert.ok(igText.includes('Reels & Posts Media Picker'), 'Media picker should render');
    await snap('01-instagram-media.png');

    // 2. Click "Add Comment Automation" on Reel -> pre-filled builder + run Dry-run Test
    await cdp.evalJs(`document.querySelector('[data-act="ig-pick-media"]').click()`);
    await waitFor('[data-ig-form="test-rule"]');
    await cdp.evalJs(`document.querySelector('[data-ig-form="test-rule"]').requestSubmit()`);
    await new Promise(r => setTimeout(r, 200));
    const waitMatchEnd = Date.now() + 5000;
    while (Date.now() < waitMatchEnd && !(await cdp.evalJs(`document.body.innerText`)).includes('Matched!')) {
      await new Promise(r => setTimeout(r, 100));
    }
    assert.ok((await cdp.evalJs(`document.body.innerText`)).includes('Matched!'));
    await snap('02-instagram-comments-builder.png');

    // 3. Instagram DM Automation
    await cdp.evalJs(`loadInstagramPage('dms')`);
    await waitFor('[data-ig-form="save-dm-rule"]');
    assert.ok((await cdp.evalJs(`document.body.innerText`)).includes('24h messaging window'));
    await snap('03-instagram-dms.png');

    // 4. Automation Studio Templates (8)
    await cdp.evalJs(`goto('AutomationStudio')`);
    await waitFor('.studio-tpl-card');
    assert.ok((await cdp.evalJs(`document.querySelectorAll('.studio-tpl-card').length`)) === 8);
    await snap('04-automation-studio-templates.png');

    // 5. Unified Inbox (4 channels)
    await cdp.evalJs(`goto('UnifiedInbox')`);
    await waitFor('[data-act="uib-open"]');
    const waitFour = Date.now() + 5000;
    while (Date.now() < waitFour) {
      const t = await cdp.evalJs(`document.body.innerText`);
      if (t.includes('IG DM') && t.includes('IG Comment') && t.includes('whatsapp') && t.includes('linkedin')) break;
      await new Promise(r => setTimeout(r, 100));
    }
    const uibText = await cdp.evalJs(`document.body.innerText`);
    assert.ok(uibText.includes('IG DM') && uibText.includes('IG Comment') && uibText.includes('whatsapp') && uibText.includes('linkedin'), 'All 4 channels should appear in Unified Inbox');
    await snap('05-unified-inbox-4ch.png');

    // 6. Content Studio Multi-Platform 4-Draft Pack
    await cdp.evalJs(`goto('ContentStudio')`);
    await waitFor('[data-act="cs-tab"][data-id="pack"]');
    await cdp.evalJs(`document.querySelector('[data-act="cs-tab"][data-id="pack"]').click()`);
    await waitFor('[data-cs-form="multi-pack"]');
    await cdp.evalJs(`(() => { const f = document.querySelector('[data-cs-form="multi-pack"]'); f.elements.idea.value = 'Faster replies double B2B deals'; f.requestSubmit(); })()`);
    const waitPack = Date.now() + 5000;
    while (Date.now() < waitPack && !(await cdp.evalJs(`document.body.innerText`)).includes('Instagram Reel Caption')) {
      await new Promise(r => setTimeout(r, 100));
    }
    assert.ok((await cdp.evalJs(`document.body.innerText`)).includes('Instagram Reel Caption'));
    await snap('06-content-studio-pack.png');

    // 7. Mobile viewport (390x844) overflow check
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await cdp.evalJs(`goto('Instagram')`);
    await waitFor('[data-ig-form="save-dm-rule"], [data-act="ig-pick-media"]');
    await new Promise(r => setTimeout(r, 300));
    const mobileOverflow = await cdp.evalJs(`document.documentElement.scrollWidth - window.innerWidth`);
    assert.ok(mobileOverflow <= 2, `Mobile horizontal overflow too wide: ${mobileOverflow}px`);
    await snap('07-mobile-instagram.png');

    assert.equal(badHttp.length, 0, `Unexpected HTTP >= 400 responses: ${badHttp.join(' | ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected browser JS errors: ${pageErrors.join(' | ')}`);
  } finally {
    await cdp.close();
    server.close();
    await app.close();
  }
});

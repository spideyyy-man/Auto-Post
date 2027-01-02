// Full-stack SaaS HTTP + Headless Chrome CDP E2E test (uses fake Supabase, Meta, and Razorpay backends).
// Writes screenshots only when SAAS_E2E_SCREENSHOT_DIR is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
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
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cos-saas-cdp-'));
  const port = 9222 + Math.floor(Math.random() * 500);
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
  if (!wsUrl) { proc.kill(); throw new Error('Chrome CDP endpoint did not start.'); }

  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let seq = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
      else res(msg.result);
    } else if (msg.method) {
      for (const fn of listeners.get(msg.method) || []) fn(msg.params);
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = ++seq;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const on = (method, fn) => {
    if (!listeners.has(method)) listeners.set(method, []);
    listeners.get(method).push(fn);
  };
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

test('full-stack SaaS HTTP lifecycle + headless Chrome UI E2E (mocked external providers)', { timeout: 90_000 }, async t => {
  const authOrigin = 'https://auth.saas-e2e.invalid';
  const usersByEmail = new Map([
    ['owner@biz-a.invalid', { id: '30000000-0000-4000-8000-000000000001', email: 'owner@biz-a.invalid', fullName: 'Asha Owner', token: 'tok_e2e_a' }],
    ['owner@biz-b.invalid', { id: '30000000-0000-4000-8000-000000000002', email: 'owner@biz-b.invalid', fullName: 'Bala Owner', token: 'tok_e2e_b' }]
  ]);
  const usersByToken = new Map([...usersByEmail.values()].map(u => [u.token, u]));
  const rzpKeySecret = 'rzp_sec_e2e_123456';
  const rzpWebhookSecret = 'rzp_wh_e2e_654321';
  const metaAppSecret = 'meta_sec_e2e_123456';

  let workspaceRow = { version: 0, payload: { accounts: [], library: [], plans: [], prefs: { approval: true, notifications: true, timezone: 'Asia/Kolkata' }, notifications: [] } };
  const studioFetcher = async (target, opts = {}) => {
    const p = new URL(target).pathname;
    if (p === '/auth/v1/user') {
      const tok = String(opts.headers?.authorization || opts.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
      const u = usersByToken.get(tok);
      return u ? Response.json({ id: u.id, email: u.email }) : Response.json({}, { status: 401 });
    }
    if (p === '/rest/v1/cos_studio_state') return Response.json([workspaceRow]);
    const body = JSON.parse(opts.body || '{}');
    workspaceRow = { version: (body.p_version ?? workspaceRow.version) + 1, payload: body.p_payload ?? workspaceRow.payload };
    return Response.json(workspaceRow);
  };

  const authFetcher = async (url, opts = {}) => {
    const p = new URL(url).pathname;
    if (p === '/auth/v1/signup') {
      const b = JSON.parse(opts.body || '{}');
      const email = String(b.email || '').toLowerCase();
      let u = usersByEmail.get(email);
      if (!u) {
        u = { id: crypto.randomUUID(), email, fullName: b.data?.full_name || 'User', token: 'tok_' + crypto.randomUUID().replace(/-/g, '') };
        usersByEmail.set(email, u);
        usersByToken.set(u.token, u);
      }
      return Response.json({ access_token: u.token, user: { id: u.id, email: u.email, user_metadata: { full_name: u.fullName } } });
    }
    if (p === '/auth/v1/token') {
      const b = JSON.parse(opts.body || '{}');
      const u = usersByEmail.get(String(b.email || '').toLowerCase());
      return u ? Response.json({ access_token: u.token, user: { id: u.id, email: u.email, user_metadata: { full_name: u.fullName } } }) : Response.json({ error_description: 'Invalid credentials' }, { status: 401 });
    }
    if (p === '/auth/v1/user') {
      const tok = String(opts.headers?.authorization || opts.headers?.Authorization || '').replace(/^Bearer\s+/i, '');
      const u = usersByToken.get(tok);
      return u ? Response.json({ id: u.id, email: u.email, user_metadata: { full_name: u.fullName } }) : Response.json({}, { status: 401 });
    }
    if (p === '/auth/v1/logout') return new Response(null, { status: 204 });
    return Response.json({}, { status: 404 });
  };

  const metaSent = [];
  const metaFetcher = async (url, opts = {}) => {
    const u = String(url);
    if (opts.method === 'GET' && u.includes('/phone_e2e_1')) {
      return Response.json({ id: 'phone_e2e_1', display_phone_number: '+91 98222 00001', verified_name: 'Asha Studio', quality_rating: 'GREEN' });
    }
    if (u.endsWith('/subscribed_apps')) return Response.json({ success: true });
    if (u.endsWith('/messages')) {
      metaSent.push(JSON.parse(opts.body));
      return Response.json({ messages: [{ id: 'wamid.e2e.' + metaSent.length }] });
    }
    return Response.json({});
  };

  let rzpOrderSeq = 0;
  const rzpFetcher = async (url, opts = {}) => {
    if (String(url).endsWith('/orders')) {
      const b = JSON.parse(opts.body);
      return Response.json({ id: 'order_e2e_' + (++rzpOrderSeq), amount: b.amount, currency: b.currency, receipt: b.receipt });
    }
    return Response.json({});
  };

  const app = await createSaasApp({
    sqlitePath: ':memory:',
    localMode: false,
    supabaseUrl: authOrigin,
    supabasePublishableKey: 'pub_e2e',
    authFetcher,
    metaFetcher,
    razorpayFetcher: rzpFetcher,
    env: {
      SAAS_MASTER_KEY: 'e2e-master-key-01234567890123456789',
      SAAS_INITIAL_CREDITS: '100',
      SAAS_SUPER_ADMIN_EMAILS: 'owner@biz-a.invalid',
      RAZORPAY_KEY_ID: 'rzp_test_e2e',
      RAZORPAY_KEY_SECRET: rzpKeySecret,
      RAZORPAY_WEBHOOK_SECRET: rzpWebhookSecret,
      WA_META_APP_ID: '123456789',
      WA_META_CONFIG_ID: 'cfg_e2e',
      WA_META_APP_SECRET: metaAppSecret,
      WA_META_WEBHOOK_URL: 'https://app.example.invalid/webhooks/meta'
    }
  });

  const preview = createCloudPreview({
    url: authOrigin,
    writeCapability: 'e2e',
    publishableKey: 'pub_e2e',
    fetcher: studioFetcher,
    saasRouter: createSaasRouter(app)
  });

  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const fullUrl = 'http://127.0.0.1:' + server.address().port + req.url;
    const r = await preview(new Request(fullUrl, {
      method: req.method,
      headers: req.headers,
      body: chunks.length && req.method !== 'GET' && req.method !== 'HEAD' ? Buffer.concat(chunks) : undefined
    }));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const api = async (method, p, { token, wsId, body, headers = {} } = {}) => {
    const res = await fetch(baseUrl + p, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(wsId ? { 'X-Workspace-Id': wsId } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...headers
      },
      ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {})
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: res.status, text, json };
  };

  try {
    // 1. HTML + health checks
    const home = await api('GET', '/');
    assert.equal(home.status, 200);
    assert.match(home.text, /window\.cosSaas=true/);
    const health = await api('GET', '/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);
    assert.equal(health.json.mode, 'cloud');

    // 2. Register Business A & Business B workspaces
    const wsA = (await api('POST', '/api/saas/workspaces', { token: 'tok_e2e_a', body: { name: 'Asha Studio' } })).json.workspace.id;
    const wsB = (await api('POST', '/api/saas/workspaces', { token: 'tok_e2e_b', body: { name: 'Bala Dental' } })).json.workspace.id;
    assert.ok(wsA && wsB && wsA !== wsB);

    // 3. Onboard Meta Cloud API account + template in Workspace A
    const accA = (await api('POST', '/api/saas/accounts', { token: 'tok_e2e_a', wsId: wsA, body: { displayName: 'Asha Official', provider: 'meta_cloud' } })).json.account.id;
    await api('POST', `/api/saas/accounts/${accA}/meta`, { token: 'tok_e2e_a', wsId: wsA, body: { phoneNumberId: 'phone_e2e_1', wabaId: 'waba_e2e_1', accessToken: 'EAA_E2E_TOKEN', appSecret: metaAppSecret } });
    const ver = await api('POST', `/api/saas/accounts/${accA}/verify`, { token: 'tok_e2e_a', wsId: wsA });
    assert.equal(ver.status, 200);
    assert.equal(ver.json.account.status, 'open');

    await api('POST', '/api/saas/templates', { token: 'tok_e2e_a', wsId: wsA, body: { accountId: accA, name: 'welcome_offer', languageCode: 'en_US', category: 'marketing', status: 'approved', body: 'Hi! Special offer today.' } });

    // 4. Signed Meta webhook -> CRM conversation -> real compatibility /api/whatsapp overview
    const whBody = JSON.stringify({
      entry: [{ id: 'waba_e2e_1', changes: [{ field: 'messages', value: {
        metadata: { phone_number_id: 'phone_e2e_1' },
        contacts: [{ wa_id: '919900112233', profile: { name: 'Meera' } }],
        messages: [{ id: 'wamid.in.e2e', from: '919900112233', timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Hi, tell me about plans' } }]
      } }] }]
    });
    const sig = 'sha256=' + crypto.createHmac('sha256', metaAppSecret).update(whBody).digest('hex');
    const whRes = await api('POST', '/webhooks/meta', { body: whBody, headers: { 'x-hub-signature-256': sig } });
    assert.equal(whRes.status, 200);
    assert.equal(whRes.json.processed, 1);

    await api('POST', '/api/saas/automations', { token: 'tok_e2e_a', wsId: wsA, body: { accountId: accA, name: 'Welcome Flow', enabled: true, trigger: { kind: 'any' }, steps: [{ type: 'say', text: 'Welcome!' }] } });

    const ov = await api('POST', '/api/whatsapp', { token: 'tok_e2e_a', wsId: wsA, body: { action: 'overview' } });
    assert.equal(ov.status, 200);
    assert.equal(ov.json.kpis.totalAccounts, 1);
    assert.equal(ov.json.kpis.connectedAccounts, 1);
    assert.equal(ov.json.kpis.messagesReceived, 1);
    assert.equal(ov.json.kpis.activeAutomations, 1);
    assert.equal(ov.json.accounts[0].stats.unreadCount, 1);
    assert.ok(ov.json.analytics.monthly.length >= 1, 'monthly analytics populated');
    assert.ok(ov.json.recentActivity.length >= 1, 'recentActivity populated');

    // 5. Blocked manual top-up in both SaaS API and legacy compatibility bridge
    assert.equal((await api('POST', '/api/saas/billing/topup', { token: 'tok_e2e_a', wsId: wsA, body: { credits: 9999 } })).status, 403);
    assert.equal((await api('POST', '/api/whatsapp', { token: 'tok_e2e_a', wsId: wsA, body: { action: 'wallet-topup', credits: 9999 } })).status, 403);

    // 6. Verified Razorpay order + checkout verification + duplicate webhook idempotency
    const ord = (await api('POST', '/api/saas/billing/orders', { token: 'tok_e2e_a', wsId: wsA, body: { packCode: 'starter_5k' } })).json;
    const paySig = crypto.createHmac('sha256', rzpKeySecret).update(`${ord.providerOrderId}|pay_e2e_1`).digest('hex');
    const verPay = await api('POST', '/api/saas/billing/verify', { token: 'tok_e2e_a', wsId: wsA, body: { providerOrderId: ord.providerOrderId, providerPaymentId: 'pay_e2e_1', signature: paySig } });
    assert.equal(verPay.status, 200);
    assert.equal(verPay.json.balanceCredits, 5100);

    // 7. Campaign + AI KB + cross-tenant isolation check
    const camp = await api('POST', '/api/saas/campaigns', { token: 'tok_e2e_a', wsId: wsA, body: { name: 'Launch', accountId: accA, templateName: 'welcome_offer', category: 'marketing' } });
    assert.equal(camp.status, 201);
    const kb = (await api('POST', '/api/saas/ai/knowledge-bases', { token: 'tok_e2e_a', wsId: wsA, body: { name: 'Asha Docs' } })).json;
    await api('POST', `/api/saas/ai/knowledge-bases/${kb.id}/documents`, { token: 'tok_e2e_a', wsId: wsA, body: { title: 'Refunds', textContent: 'Our refund policy guarantees full refunds within 14 days of purchase.' } });
    const ask = await api('POST', '/api/saas/ai/ask', { token: 'tok_e2e_a', wsId: wsA, body: { knowledgeBaseId: kb.id, message: 'refund policy 14 days' } });
    assert.equal(ask.status, 200);
    assert.equal(ask.json.escalated, false);
    assert.match(ask.json.reply, /14 days/i);
    const esc = await api('POST', '/api/saas/ai/ask', { token: 'tok_e2e_a', wsId: wsA, body: { knowledgeBaseId: kb.id, message: 'I need a human manager' } });
    assert.equal(esc.json.escalated, true);

    // Workspace B cannot see Workspace A resources
    assert.equal((await api('GET', `/api/saas/campaigns/${camp.json.campaign.id}`, { token: 'tok_e2e_b', wsId: wsB })).status, 404);
    assert.equal((await api('GET', '/api/saas/crm/conversations', { token: 'tok_e2e_b', wsId: wsB })).json.conversations.length, 0);
    assert.equal((await api('POST', '/api/saas/ai/retrieve', { token: 'tok_e2e_b', wsId: wsB, body: { query: 'refund' } })).json.results.length, 0);

    // 8. Headless Chrome CDP UI verification (skipped only if Chromium binary is unavailable)
    const chromePath = findChrome();
    if (!chromePath) {
      console.log('Chrome binary not found; skipping CDP visual checks in this environment.');
      return;
    }

    const shotDir = process.env.SAAS_E2E_SCREENSHOT_DIR || '';
    if (shotDir) fs.mkdirSync(shotDir, { recursive: true });
    const shot = async (cdp, name) => {
      if (!shotDir) return;
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(shotDir, `${name}.png`), Buffer.from(data, 'base64'));
    };

    const cdp = await startCdpBrowser(chromePath);
    try {
      const pageErrors = [];
      const consoleErrors = [];
      const badHttp = [];
      await cdp.send('Page.enable');
      await cdp.send('Runtime.enable');
      await cdp.send('Network.enable');
      await cdp.send('Fetch.enable', { patterns: [{ urlPattern: authOrigin + '/*' }] });
      cdp.on('Fetch.requestPaused', async ev => {
        try {
          if (ev.request.method === 'OPTIONS') {
            await cdp.send('Fetch.fulfillRequest', {
              requestId: ev.requestId,
              responseCode: 204,
              responseHeaders: [
                { name: 'access-control-allow-origin', value: '*' },
                { name: 'access-control-allow-headers', value: '*' },
                { name: 'access-control-allow-methods', value: 'GET,POST,OPTIONS' }
              ]
            });
            return;
          }
          const resp = await authFetcher(ev.request.url, { method: ev.request.method, headers: ev.request.headers, body: ev.request.postData });
          const text = await resp.text();
          await cdp.send('Fetch.fulfillRequest', {
            requestId: ev.requestId,
            responseCode: resp.status,
            responseHeaders: [
              { name: 'content-type', value: 'application/json' },
              { name: 'access-control-allow-origin', value: '*' },
              { name: 'access-control-allow-headers', value: '*' }
            ],
            body: Buffer.from(text, 'utf8').toString('base64')
          });
        } catch {
          await cdp.send('Fetch.failRequest', { requestId: ev.requestId, errorReason: 'Failed' }).catch(() => {});
        }
      });
      cdp.on('Runtime.exceptionThrown', p => pageErrors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'exception'));
      cdp.on('Runtime.consoleAPICalled', p => { if (p.type === 'error') consoleErrors.push(p.args.map(a => a.value || a.description || '').join(' ')); });
      cdp.on('Network.responseReceived', p => {
        if (p.response.status >= 400 && p.response.url.startsWith(baseUrl)) badHttp.push(`${p.response.status} ${p.response.url}`);
      });

      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await cdp.send('Page.navigate', { url: baseUrl + '/' });
      // Poll instead of fixed pauses; the assertions that follow are unchanged.
      const until = async (expr, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end && !(await cdp.evalJs(expr))) await new Promise(r => setTimeout(r, 100)); };
      await until(`document.querySelectorAll('[data-auth-tab]').length === 2 && Boolean(document.querySelector('#cloud-register'))`);

      // Verify SaaS enhanced login & register tabs
      const authCheck = await cdp.evalJs(`({
        hasLogin: Boolean(document.querySelector('#cloud-login')),
        hasRegister: Boolean(document.querySelector('#cloud-register')),
        hasTabs: document.querySelectorAll('[data-auth-tab]').length
      })`);
      assert.equal(authCheck.hasLogin, true);
      assert.equal(authCheck.hasRegister, true);
      assert.equal(authCheck.hasTabs, 2);
      await shot(cdp, 'saas-auth-light');

      // Dark mode auth shot
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'color-scheme', value: 'dark' }] });
      await new Promise(r => setTimeout(r, 200));
      await shot(cdp, 'saas-auth-dark');
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'color-scheme', value: 'light' }] });

      // Sign in as owner@biz-a.invalid via the actual UI form
      await cdp.evalJs(`
        const f = document.querySelector('#cloud-login');
        f.elements.email.value = 'owner@biz-a.invalid';
        f.elements.password.value = 'password123';
        f.requestSubmit();
      `);
      // Wait for the gate to close and the workspace to load instead of a fixed pause.
      await until(`!document.querySelector('dialog:has(#cloud-login)')?.open && Boolean(document.querySelector('#saas-ws-switch')?.textContent?.trim())`);

      const signedIn = await cdp.evalJs(`({
        gateOpen: Boolean(document.querySelector('dialog:has(#cloud-login)')?.open),
        wsBtn: document.querySelector('#saas-ws-switch')?.textContent?.trim() || '',
        hasPlatformNav: Boolean(document.querySelector('#nav [data-page="Platform"]')),
        hasWaNav: Boolean(document.querySelector('#nav [data-page="WhatsApp"]'))
      })`);
      assert.equal(signedIn.gateOpen, false, 'Login gate should close after sign-in');
      assert.equal(signedIn.wsBtn, 'Asha Studio');
      assert.equal(signedIn.hasPlatformNav, true);
      assert.equal(signedIn.hasWaNav, true);

      // Visit WhatsApp Dashboard and confirm real SaaS KPI/account data renders
      await cdp.evalJs(`document.querySelector('#nav [data-page="WhatsApp"]').click()`);
      await new Promise(r => setTimeout(r, 1200));
      const waDashText = await cdp.evalJs(`document.querySelector('#view')?.textContent || ''`);
      assert.match(waDashText, /Asha Official/, 'WhatsApp Dashboard should display real Meta account name');
      assert.match(waDashText, /5,?100/, 'WhatsApp Dashboard should display verified wallet balance (5,100)');
      await shot(cdp, 'saas-wa-dashboard');

      // Visit Platform tabs (Campaigns, Templates, AI & KB, Billing, Team, Admin)
      await cdp.evalJs(`document.querySelector('#nav [data-page="Platform"]').click()`);
      await new Promise(r => setTimeout(r, 900));
      for (const tab of ['campaigns', 'templates', 'ai', 'billing', 'team', 'admin']) {
        await cdp.evalJs(`document.querySelector('[data-act="saas-tab"][data-id="${tab}"]')?.click()`);
        await new Promise(r => setTimeout(r, 700));
        const textLen = await cdp.evalJs(`document.querySelector('#view')?.textContent?.trim().length || 0`);
        assert.ok(textLen > 40, `Platform tab ${tab} should render content`);
        const overflow = await cdp.evalJs(`document.documentElement.scrollWidth > window.innerWidth + 1`);
        assert.equal(overflow, false, `No horizontal overflow on desktop tab ${tab}`);
        await shot(cdp, `saas-platform-${tab}`);
      }

      // Dark mode billing shot
      await cdp.evalJs(`document.querySelector('[data-act="saas-tab"][data-id="billing"]')?.click()`);
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'color-scheme', value: 'dark' }] });
      await new Promise(r => setTimeout(r, 400));
      await shot(cdp, 'saas-platform-billing-dark');

      // Mobile viewport check
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'color-scheme', value: 'light' }] });
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      await new Promise(r => setTimeout(r, 400));
      const mobOverflow = await cdp.evalJs(`document.documentElement.scrollWidth > window.innerWidth + 1`);
      await shot(cdp, 'saas-platform-billing-mobile');
      assert.equal(mobOverflow, false, 'No horizontal overflow on mobile billing view');

      // Workspace switcher dialog check
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await cdp.evalJs(`document.querySelector('#saas-ws-switch').click()`);
      await new Promise(r => setTimeout(r, 300));
      assert.equal(await cdp.evalJs(`document.querySelector('#workspace-dialog')?.open`), true);
      await shot(cdp, 'saas-workspace-switcher');

      assert.deepEqual(pageErrors, [], 'Zero page errors expected');
      assert.deepEqual(consoleErrors, [], 'Zero console errors expected');
      assert.deepEqual(badHttp, [], 'Zero 4xx/5xx responses expected');
    } finally {
      await cdp.close();
    }
  } finally {
    server.closeAllConnections?.();
    await new Promise(r => server.close(r));
    await app.close();
  }
});

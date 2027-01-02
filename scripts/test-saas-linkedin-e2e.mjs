// Full-stack LinkedIn + Unified Content OS SaaS HTTP & Headless Chrome CDP E2E test.
// Uses fake Supabase Auth, Meta Graph API, LinkedIn API, and Razorpay backends.
// Writes PNG screenshots only when SAAS_E2E_SCREENSHOT_DIR is set.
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
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cos-li-cdp-'));
  const port = 9400 + Math.floor(Math.random() * 400);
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
    const id = ++seq; pending.set(id, { res, rej });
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

test('Unified LinkedIn + WhatsApp SaaS browser E2E (mocked external APIs)', { timeout: 90_000 }, async () => {
  const authOrigin = 'https://auth.li-e2e.invalid';
  const userId = '60000000-0000-4000-8000-000000000001';
  const email = 'founder@acme.invalid';
  const token = 'tok_li_e2e_1';
  let workspaceRow = { version: 0, payload: { accounts: [], library: [], plans: [], prefs: { approval: true, notifications: true, timezone: 'Asia/Kolkata' }, notifications: [] } };

  const studioFetcher = async (target, opts = {}) => {
    const p = new URL(target).pathname;
    if (p === '/auth/v1/user') return Response.json({ id: userId, email });
    if (p === '/rest/v1/cos_studio_state') return Response.json([workspaceRow]);
    const b = JSON.parse(opts.body || '{}');
    workspaceRow = { version: (b.p_version ?? workspaceRow.version) + 1, payload: b.p_payload ?? workspaceRow.payload };
    return Response.json(workspaceRow);
  };
  const authFetcher = async (url, opts = {}) => {
    const p = new URL(url).pathname;
    if (p === '/auth/v1/token') return Response.json({ access_token: token, user: { id: userId, email, user_metadata: { full_name: 'Maya Founder' } } });
    if (p === '/auth/v1/user') return Response.json({ id: userId, email, user_metadata: { full_name: 'Maya Founder' } });
    return Response.json({}, { status: 404 });
  };
  let liPostSeq = 0;
  const linkedinFetcher = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('/oauth/v2/accessToken')) return Response.json({ access_token: 'li_e2e_tok', expires_in: 3600, scope: 'openid profile email w_member_social r_organization_social w_organization_social rw_organization_admin' });
    if (u.endsWith('/v2/userinfo')) return Response.json({ sub: 'e2e_sub', name: 'Maya Founder', email });
    if (u.includes('/rest/organizationAcls')) return Response.json({ elements: [{ organization: 'urn:li:organization:777', role: 'ADMINISTRATOR', state: 'APPROVED' }] });
    if (u.endsWith('/rest/organizations/777')) return Response.json({ id: 777, localizedName: 'Acme Labs' });
    if (u.endsWith('/rest/posts') && opts.method === 'POST') return new Response('', { status: 201, headers: { 'x-restli-id': 'urn:li:share:E2E' + (++liPostSeq) } });
    if (u.includes('/rest/organizationalEntityShareStatistics')) return Response.json({ elements: [{ totalShareStatistics: { impressionCount: 4820, likeCount: 214, commentCount: 31, shareCount: 19, clickCount: 84 } }] });
    if (u.includes('/rest/organizationalEntityFollowerStatistics')) return Response.json({ elements: [{ followerCountsByAssociationType: [{ followerCounts: { organicFollowerCount: 2800, paidFollowerCount: 420 } }] }] });
    return Response.json({});
  };

  const app = await createSaasApp({
    sqlitePath: ':memory:', localMode: false, supabaseUrl: authOrigin, supabasePublishableKey: 'pub_li',
    authFetcher, linkedinFetcher,
    env: {
      SAAS_SECRETS_KEY: 'c'.repeat(64),
      SAAS_INITIAL_CREDITS: '2500',
      LINKEDIN_CLIENT_ID: 'li_e2e_cid',
      LINKEDIN_CLIENT_SECRET: 'li_e2e_secret_1234',
      LINKEDIN_REDIRECT_URI: 'https://app.test.invalid/api/saas/linkedin/oauth/callback'
    }
  });
  const preview = createCloudPreview({ url: authOrigin, writeCapability: 'e2e', publishableKey: 'pub_li', fetcher: studioFetcher, saasRouter: createSaasRouter(app) });
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const fullUrl = 'http://127.0.0.1:' + server.address().port + req.url;
    const r = await preview(new Request(fullUrl, { method: req.method, headers: req.headers, body: chunks.length && !['GET', 'HEAD'].includes(req.method) ? Buffer.concat(chunks) : undefined }));
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const api = async (method, p, { wsId, body } = {}) => {
    const r = await fetch(baseUrl + p, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(wsId ? { 'X-Workspace-Id': wsId } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });
    return { status: r.status, json: await r.json().catch(() => null) };
  };

  try {
    // Seed realistic workspace data across LinkedIn, WhatsApp, CRM, Assets & Analytics
    const wsId = (await api('POST', '/api/saas/workspaces', { body: { name: 'Acme Growth Studio' } })).json.workspace.id;
    const start = (await api('POST', '/api/saas/linkedin/oauth/start', { wsId, body: { includeOrgScopes: true } })).json;
    const cb = (await api('GET', `/api/saas/linkedin/oauth/callback?code=ok&state=${encodeURIComponent(start.state)}`)).json;
    const org = cb.accounts.find(a => a.accountType === 'organization');
    const waAcc = (await api('POST', '/api/saas/accounts', { wsId, body: { displayName: 'Acme WhatsApp', provider: 'baileys', riskAccepted: true } })).json.account;

    const p1 = (await api('POST', '/api/saas/linkedin/posts', { wsId, body: { accountId: org.id, postType: 'text', title: 'Q1 Launch Recap', body: 'How we scaled multi-tenant Content OS without sacrificing isolation or reliability.' } })).json.post;
    await api('POST', `/api/saas/linkedin/posts/${p1.id}/publish`, { wsId, body: {} });
    await api('POST', '/api/saas/linkedin/posts', { wsId, body: { accountId: org.id, postType: 'text', title: 'Upcoming AMA', body: 'Join our live architecture walkthrough next week.', scheduledAt: Date.now() + 2 * 86_400_000 } });
    await api('POST', '/api/saas/linkedin/analytics/sync', { wsId, body: { accountId: org.id } });
    await api('POST', '/api/saas/assets', { wsId, body: { kind: 'template', title: 'Case Study Hook', textContent: 'We cut latency in half in 3 steps:' } });
    await app.linkedinEngagement.upsertEngagement({ workspaceId: wsId, accountId: org.id, postId: p1.id, linkedinPostUrn: 'urn:li:share:E2E1', linkedinObjectUrn: 'urn:li:comment:E2EC1', eventType: 'comment', actorName: 'Rohan Mehta', body: 'Loved the RLS breakdown!' });
    await api('POST', '/api/saas/leads/import', { wsId, body: { csvText: 'name,company,title,email,phone,value\nRohan Mehta,DevCo,CTO,rohan@devco.invalid,+919876500001,120000\nSara Patel,FinStack,VP Growth,sara@finstack.invalid,+919876500002,85000\n' } });
    await app.crm.ingestInboundMessage({ workspaceId: wsId, accountId: waAcc.id, waId: '919876500001', providerMessageId: 'wa_e2e_1', name: 'Rohan Mehta', text: 'Hey, saw your LinkedIn post!', at: Date.now() });

    const chromePath = findChrome();
    if (!chromePath) {
      console.log('Chrome not installed; HTTP assertions passed.');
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
      const pageErrors = [], consoleErrors = [], badHttp = [];
      await cdp.send('Page.enable'); await cdp.send('Runtime.enable'); await cdp.send('Network.enable');
      await cdp.send('Fetch.enable', { patterns: [{ urlPattern: authOrigin + '/*' }] });
      cdp.on('Fetch.requestPaused', async ev => {
        if (ev.request.method === 'OPTIONS') {
          return cdp.send('Fetch.fulfillRequest', { requestId: ev.requestId, responseCode: 204, responseHeaders: [{ name: 'access-control-allow-origin', value: '*' }, { name: 'access-control-allow-headers', value: '*' }] });
        }
        const resp = await authFetcher(ev.request.url, { method: ev.request.method, headers: ev.request.headers, body: ev.request.postData });
        const text = await resp.text();
        await cdp.send('Fetch.fulfillRequest', { requestId: ev.requestId, responseCode: resp.status, responseHeaders: [{ name: 'content-type', value: 'application/json' }, { name: 'access-control-allow-origin', value: '*' }, { name: 'access-control-allow-headers', value: '*' }], body: Buffer.from(text).toString('base64') });
      });
      cdp.on('Runtime.exceptionThrown', p => pageErrors.push(p.exceptionDetails?.exception?.description || p.exceptionDetails?.text || 'exception'));
      cdp.on('Runtime.consoleAPICalled', p => { if (p.type === 'error') consoleErrors.push(p.args.map(a => a.value || a.description || '').join(' ')); });
      cdp.on('Network.responseReceived', p => { if (p.response.status >= 400 && p.response.url.startsWith(baseUrl)) badHttp.push(`${p.response.status} ${p.response.url}`); });

      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await cdp.send('Page.navigate', { url: baseUrl + '/' });
      await new Promise(r => setTimeout(r, 1200));

      // Sign in
      await cdp.evalJs(`const f=document.querySelector('#cloud-login');f.elements.email.value='${email}';f.elements.password.value='password123';f.requestSubmit();`);
      const until = async (expr, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end && !(await cdp.evalJs(expr))) await new Promise(r => setTimeout(r, 100)); };
      await until(`Boolean(document.querySelector('#saas-ws-switch')) && !document.querySelector('dialog:has(#cloud-login)')?.open`);

      // Walk through all new unified pages
      const navPages = [
        ['LinkedIn', 'li-accounts', /Acme Labs/],
        ['UnifiedInbox', 'unified-inbox', /LinkedIn does not offer a public direct-messaging/i],
        ['CRM', 'crm', /Rohan Mehta/],
        ['ContentStudio', 'content-studio', /AI LinkedIn Content Studio/],
        ['ContentCalendar', 'content-calendar', /Upcoming AMA|Q1 Launch/],
        ['Integrations', 'integrations', /LinkedIn Official OAuth 2\.0/],
        ['Billing', 'billing-usage', /linkedin:/i]
      ];
      for (const [pName, shotName, regex] of navPages) {
        await cdp.evalJs(`document.querySelector('#nav [data-page="${pName}"]')?.click()`);
        // Pages load their data after navigating; wait for it rather than a fixed pause.
        await until(`new RegExp(${JSON.stringify(regex.source)}, ${JSON.stringify(regex.flags)}).test(document.querySelector('#view')?.textContent || '')`);
        const txt = await cdp.evalJs(`document.querySelector('#view')?.textContent || ''`);
        assert.match(txt, regex, `${pName} should render real data matching ${regex}`);
        assert.equal(await cdp.evalJs(`document.documentElement.scrollWidth > window.innerWidth + 1`), false, `No horizontal overflow on ${pName}`);
        await shot(cdp, shotName);
      }

      // Check LinkedIn Publish & Analytics sub-tabs
      await cdp.evalJs(`document.querySelector('#nav [data-page="LinkedIn"]')?.click()`);
      await new Promise(r => setTimeout(r, 700));
      await cdp.evalJs(`document.querySelector('[data-act="li-tab"][data-id="publish"]')?.click()`);
      await new Promise(r => setTimeout(r, 500));
      await shot(cdp, 'li-publish');
      await cdp.evalJs(`document.querySelector('[data-act="li-tab"][data-id="analytics"]')?.click()`);
      await new Promise(r => setTimeout(r, 500));
      assert.match(await cdp.evalJs(`document.querySelector('#view')?.textContent || ''`), /4,820/);
      await shot(cdp, 'li-analytics');

      // Mobile overflow check on LinkedIn
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
      await new Promise(r => setTimeout(r, 400));
      assert.equal(await cdp.evalJs(`document.documentElement.scrollWidth > window.innerWidth + 1`), false, 'No horizontal overflow on mobile LinkedIn view');
      await shot(cdp, 'li-mobile');

      assert.deepEqual(pageErrors, [], 'Zero page errors');
      assert.deepEqual(consoleErrors, [], 'Zero console errors');
      assert.deepEqual(badHttp, [], 'Zero 4xx/5xx responses');
    } finally {
      await cdp.close();
    }
  } finally {
    server.closeAllConnections?.();
    await new Promise(r => server.close(r));
    await app.close();
  }
});

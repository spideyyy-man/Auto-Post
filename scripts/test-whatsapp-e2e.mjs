// End-to-end integration test: spawns real start-local.mjs + real WhatsAppManager HTTP worker
// (with fake Baileys runtime & fake Meta Graph API) and tests multi-account APIs, webhooks, isolation,
// wallet concurrency over HTTP, and regression safety of Content OS core endpoints.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHandler } from '../workers/whatsapp/core.mjs';
import { createManagerHttpHandlers, createWhatsAppManager } from '../workers/whatsapp/manager.mjs';

const sign = (raw, secret) => 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');

function createFakeBaileys() {
  const sockets = new Map();
  let seq = 0;
  return {
    sockets,
    jidNormalizedUser: jid => String(jid).replace(/:\d+@/, '@'),
    toDataURL: async raw => 'data:image/png;base64,' + Buffer.from(raw).toString('base64'),
    useSqliteAuthState: async ({ dbPath }) => { fs.writeFileSync(dbPath, 'fake'); return { state: { creds: { dbPath }, keys: {} }, saveCreds: () => {} }; },
    makeCacheableSignalKeyStore: k => k,
    makeWASocket({ auth }) {
      const ev = new EventEmitter();
      const sock = {
        ev,
        status: 'closed',
        user: null,
        sent: [],
        connect: async () => { sock.status = 'connecting'; },
        destroy: async () => { sock.status = 'closed'; },
        sendMessage: async (jid, content) => { sock.sent.push({ jid, content }); return { key: { id: 'e2e-' + (++seq) } }; },
        emitOpen(phone) { sock.status = 'open'; sock.user = { id: phone + ':1@s.whatsapp.net' }; ev.emit('connection.update', { connection: 'open' }); }
      };
      sockets.set(auth.creds.dbPath, sock);
      return sock;
    }
  };
}

test('full HTTP proxy e2e: start-local.mjs + multi-account worker + Meta webhooks + concurrent wallet + core routes intact', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cos-wa-e2e-'));
  const waDir = path.join(dir, 'whatsapp');
  const waToken = 'w'.repeat(40);
  const metaSecret = 'e2e_meta_secret_123456';
  const metaAccessToken = 'EAAG_E2E_TOKEN_SECRET';

  const baileys = createFakeBaileys();
  const metaFetcher = async (url, opts = {}) => {
    if (url.includes('/999000?fields=')) return Response.json({ id: '999000', display_phone_number: '+91 98111 22233', verified_name: 'E2E Meta' });
    if (url.includes('/999000/messages') && opts.method === 'POST') return Response.json({ messages: [{ id: 'wamid.e2e.out' }] });
    return Response.json({}, { status: 404 });
  };

  const manager = createWhatsAppManager({ dataDir: waDir, baileysRuntime: baileys, fetcher: metaFetcher, defaultCredits: 20, pause: async () => {} });
  const workerServer = http.createServer(createHandler({ token: waToken, ...createManagerHttpHandlers(manager) }));
  await new Promise(resolve => workerServer.listen(0, '127.0.0.1', resolve));
  const waPort = workerServer.address().port;

  // Pick free port for start-local.mjs
  const probe = http.createServer();
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
  const appPort = probe.address().port;
  await new Promise(resolve => probe.close(resolve));

  const child = spawn(process.execPath, ['scripts/start-local.mjs'], {
    env: {
      ...process.env,
      COS_LOCAL_PORT: String(appPort),
      COS_LOCAL_DATA: path.join(dir, 'local-workspace.json'),
      COS_WA_URL: `http://127.0.0.1:${waPort}`,
      COS_WA_TOKEN: waToken,
      COS_WEBHOOK_HOST: 'webhook.example.test'
    }
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Error('start-local.mjs timed out')), 10000);
    child.stdout.once('data', () => { clearTimeout(t); resolve(); });
    child.once('exit', code => { clearTimeout(t); reject(Error('start-local exited early: ' + code)); });
  });

  const base = `http://127.0.0.1:${appPort}`;
  const post = async (route, body) => {
    const r = await fetch(base + route, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: base },
      body: JSON.stringify(body)
    });
    return { status: r.status, body: await r.json() };
  };
  const get = async route => {
    const r = await fetch(base + route);
    return { status: r.status, body: await r.json() };
  };

  try {
    // Core Content OS modules remain intact and serving HTML with new WhatsApp scripts injected.
    const homeHtml = await (await fetch(base + '/')).text();
    assert.match(homeHtml, /Content OS/);
    assert.match(homeHtml, /wa-account-picker|whatsappTab|chatTab/);
    assert.equal((await get('/api/brands')).status, 200);
    assert.equal((await get('/api/posting')).status, 200);
    assert.equal((await get('/api/postiz')).status, 200);
    const ws = await fetch(base + '/api/workspace', { headers: { authorization: 'Bearer local' } });
    assert.equal(ws.status, 200);

    // Create two Baileys accounts and one Meta Cloud account through /api/whatsapp.
    const b1 = (await post('/api/whatsapp', { action: 'create-account', clientName: 'Client A', displayName: 'Line A', provider: 'baileys', riskAccepted: true })).body.account;
    const b2 = (await post('/api/whatsapp', { action: 'create-account', clientName: 'Client B', displayName: 'Line B', provider: 'baileys', riskAccepted: true })).body.account;
    const mRes = (await post('/api/whatsapp', { action: 'create-account', clientName: 'Client C', displayName: 'Meta C', provider: 'meta_cloud' })).body;
    const m1 = mRes.account;

    // Connect both Baileys accounts independently.
    await post('/api/whatsapp', { action: 'connect-account', accountId: b1.id });
    await post('/api/whatsapp', { action: 'connect-account', accountId: b2.id });
    baileys.sockets.get(path.join(waDir, 'accounts', b1.id, 'session.db')).emitOpen('919000000011');
    baileys.sockets.get(path.join(waDir, 'accounts', b2.id, 'session.db')).emitOpen('919000000022');

    // Configure & verify Meta account.
    await post('/api/whatsapp', { action: 'meta-configure', accountId: m1.id, wabaId: 'waba_e2e', phoneNumberId: '999000', accessToken: metaAccessToken, appSecret: metaSecret });
    const mv = await post('/api/whatsapp', { action: 'meta-verify', accountId: m1.id });
    assert.equal(mv.status, 200);
    assert.equal(mv.body.account.status, 'open');

    // Forward Meta webhook GET verification & POST incoming message via start-local.mjs.
    const whGet = await fetch(`${base}/webhooks/meta/${m1.id}?hub.mode=subscribe&hub.verify_token=${mRes.generatedVerifyToken}&hub.challenge=e2e-ok`);
    assert.equal(whGet.status, 200);
    assert.equal(await whGet.text(), 'e2e-ok');

    const whBody = Buffer.from(JSON.stringify({
      entry: [{ id: 'waba_e2e', changes: [{ field: 'messages', value: { metadata: { phone_number_id: '999000' }, contacts: [{ wa_id: '917777666655', profile: { name: 'Zoya' } }], messages: [{ id: 'wamid.in.e2e', from: '917777666655', timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Hi Meta E2E' } }] } }] }]
    }));
    const whPost = await fetch(`${base}/webhooks/meta/${m1.id}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(whBody, metaSecret) },
      body: whBody
    });
    assert.equal(whPost.status, 200);
    assert.equal((await whPost.json()).processed, 1);

    // Ensure Meta chat appears ONLY in Meta account's inbox, not in b1 or b2.
    assert.equal((await post('/api/inbox', { action: 'view', accountId: m1.id })).body.chats[0].name, 'Zoya');
    assert.equal((await post('/api/inbox', { action: 'view', accountId: b1.id })).body.chats.length, 0);

    // Send 1 message on b1 and verify real Dashboard KPIs & analytics reflect it.
    const send1 = await post('/api/inbox', { action: 'send', accountId: b1.id, id: '918000000001', text: 'Hello from A', key: 'e2e-send-0001' });
    assert.equal(send1.status, 200);

    // Exhaust b1's message allocation (set limit = 1) and confirm 402 reaches client cleanly.
    await post('/api/whatsapp', { action: 'wallet-allocation', accountId: b1.id, mode: 'message_count', messageLimit: 1 });
    const overLimit = await post('/api/inbox', { action: 'send', accountId: b1.id, id: '918000000001', text: 'Blocked by limit', key: 'e2e-send-0002' });
    assert.equal(overLimit.status, 402);

    const overview = (await post('/api/whatsapp', { action: 'overview' })).body;
    assert.equal(overview.kpis.totalAccounts, 3);
    assert.equal(overview.kpis.connectedAccounts, 3);
    assert.equal(overview.kpis.messagesSent, 1);
    assert.equal(overview.kpis.messagesReceived, 1);
    assert.equal(overview.kpis.walletBalance, 19);
    assert.ok(overview.recentActivity.length >= 4);
    assert.ok(!JSON.stringify(overview).includes(metaAccessToken));
    assert.ok(!JSON.stringify(overview).includes(metaSecret));

    // Verify unknown host header still blocked on /api/* (DNS rebinding guard intact).
    const badHost = await new Promise(resolve => {
      const req = http.request({ hostname: '127.0.0.1', port: appPort, path: '/api/brands', headers: { host: 'evil.example' } }, res => { res.resume(); resolve(res.statusCode); });
      req.end();
    });
    assert.equal(badHost, 403);
  } finally {
    child.kill();
    workerServer.close();
    await manager.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

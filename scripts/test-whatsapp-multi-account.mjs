// Multi-account WhatsApp foundation: legacy migration, independent Baileys sessions, chat/automation isolation,
// reconnect/disconnect, 401 logout, and backward-compatible HTTP endpoints.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createHandler } from '../workers/whatsapp/core.mjs';
import { createManagerHttpHandlers, createWhatsAppManager } from '../workers/whatsapp/manager.mjs';

function createFakeBaileysRuntime() {
  const sockets = new Map();
  let seq = 0;
  return {
    sockets,
    jidNormalizedUser: jid => String(jid).replace(/:\d+@/, '@'),
    toDataURL: async raw => 'data:image/png;base64,' + Buffer.from(raw).toString('base64'),
    async useSqliteAuthState({ dbPath }) {
      fs.writeFileSync(dbPath, 'fake-auth-db', { mode: 0o600 });
      return { state: { creds: { dbPath }, keys: {} }, saveCreds: () => {} };
    },
    makeCacheableSignalKeyStore: k => k,
    async downloadContentFromMessage() {
      return (async function* () { yield Buffer.from('media-bytes'); })();
    },
    makeWASocket({ auth }) {
      const ev = new EventEmitter();
      const dbPath = auth.creds.dbPath;
      const sent = [];
      const sock = {
        ev,
        status: 'closed',
        user: null,
        sent,
        dbPath,
        connect: async () => { sock.status = 'connecting'; },
        logout: async () => { sock.status = 'closed'; },
        destroy: async () => { sock.status = 'closed'; },
        groupFetchAllParticipating: async () => ({ '123456-1@g.us': { id: '123456-1@g.us', subject: 'Client Team' } }),
        sendMessage: async (jid, content) => {
          sent.push({ jid, content });
          return { key: { id: 'bmsg-' + (++seq) }, message: content };
        },
        emitOpen(phone) {
          sock.status = 'open';
          sock.user = { id: phone + ':1@s.whatsapp.net' };
          ev.emit('connection.update', { connection: 'open' });
        },
        emitQr(code) {
          ev.emit('connection.update', { qr: code });
        },
        emitIncoming({ from, id, text, name = 'Customer' }) {
          ev.emit('messages.upsert', {
            type: 'notify',
            messages: [{ key: { id, remoteJid: from + '@s.whatsapp.net', fromMe: false }, pushName: name, message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000) }]
          });
        },
        emitLogout() {
          sock.status = 'close';
          ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 401 } } } });
        }
      };
      sockets.set(dbPath, sock);
      return sock;
    }
  };
}

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'cos-wa-multi-'));
}

test('existing single-account Baileys files migrate in place without being moved or deleted', async () => {
  const dir = makeTempDir();
  const legacyInbox = { auto: false, flows: [{ id: 'f1', on: true, name: 'Legacy Flow', trigger: { kind: 'new' }, steps: [{ type: 'say', text: 'Hi' }] }], replies: [{ id: 'r1', text: 'Thanks!' }], chats: { '919876500001': { id: '919876500001', name: 'Old Contact', messages: [{ id: 'm1', me: false, text: 'Old message', at: Date.now() - 10000 }], unread: 1, at: Date.now() - 10000, details: {}, ran: {}, autoAt: [] } }, names: {}, phones: {} };
  fs.writeFileSync(path.join(dir, 'inbox.json'), JSON.stringify(legacyInbox));
  fs.writeFileSync(path.join(dir, 'session.db'), 'legacy-session-db');
  fs.writeFileSync(path.join(dir, 'sent.json'), JSON.stringify({}));
  fs.writeFileSync(path.join(dir, 'enabled'), '');

  const runtime = createFakeBaileysRuntime();
  const manager = createWhatsAppManager({ dataDir: dir, baileysRuntime: runtime, pause: async () => {} });
  try {
    const accounts = manager.listAccounts();
    assert.equal(accounts.length, 1);
    assert.equal(accounts[0].isLegacy, true);
    assert.equal(accounts[0].isDefault, true);
    assert.equal(accounts[0].provider, 'baileys');

    // Legacy files remain exactly in place.
    assert.equal(fs.readFileSync(path.join(dir, 'session.db'), 'utf8'), 'legacy-session-db');
    assert.ok(fs.existsSync(path.join(dir, 'inbox.json')));
    assert.ok(fs.existsSync(path.join(dir, 'sent.json')));
    assert.ok(fs.existsSync(path.join(dir, 'enabled')));

    // Legacy chat history, saved replies, and automations are loaded intact.
    const view = await manager.inboxFor(manager.requireAccount('default', accounts[0].id)).handle({ action: 'view' });
    assert.equal(view.chats[0].name, 'Old Contact');
    assert.equal(view.flows[0].name, 'Legacy Flow');
    assert.equal(view.replies[0].text, 'Thanks!');

    await manager.start();
    const sock = runtime.sockets.get(path.join(dir, 'session.db'));
    assert.ok(sock, 'legacy enabled session auto-started from root dir');
  } finally {
    await manager.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('multiple Baileys accounts maintain strictly isolated sessions, chats, sends, automations, and logout', async () => {
  const dir = makeTempDir();
  const runtime = createFakeBaileysRuntime();
  const manager = createWhatsAppManager({ dataDir: dir, baileysRuntime: runtime, pause: async () => {}, defaultCredits: 500 });
  try {
    // Reject Baileys without risk acceptance.
    assert.throws(() => manager.createAccount('default', { clientName: 'A', displayName: 'Num A', provider: 'baileys', riskAccepted: false }), /risk/);

    const a = manager.createAccount('default', { clientName: 'Client A', displayName: 'Sales A', provider: 'baileys', riskAccepted: true }).account;
    const b = manager.createAccount('default', { clientName: 'Client B', displayName: 'Support B', provider: 'baileys', riskAccepted: true }).account;
    assert.notEqual(a.id, b.id);

    await manager.connectAccount('default', { accountId: a.id });
    await manager.connectAccount('default', { accountId: b.id });

    const sockA = runtime.sockets.get(path.join(dir, 'accounts', a.id, 'session.db'));
    const sockB = runtime.sockets.get(path.join(dir, 'accounts', b.id, 'session.db'));
    assert.ok(sockA && sockB && sockA !== sockB);

    sockA.emitQr('qr-for-a');
    await new Promise(r => setTimeout(r, 20));
    assert.match(manager.listAccounts().find(x => x.id === a.id).qr, /^data:image\/png;base64,/);
    assert.equal(manager.listAccounts().find(x => x.id === b.id).qr, '');

    sockA.emitOpen('919000000001');
    sockB.emitOpen('919000000002');
    assert.equal(manager.listAccounts().find(x => x.id === a.id).phoneNumber, '919000000001');
    assert.equal(manager.listAccounts().find(x => x.id === b.id).phoneNumber, '919000000002');

    // Configure independent automation on A only.
    const boxA = manager.inboxFor(manager.requireAccount('default', a.id));
    const boxB = manager.inboxFor(manager.requireAccount('default', b.id));
    const { id: flowA } = await boxA.handle({
      action: 'save-flow',
      flow: { name: 'Alpha Auto', trigger: { kind: 'words', words: ['price'] }, steps: [{ type: 'say', text: 'Alpha pricing is 100.' }] }
    });
    await boxA.handle({ action: 'switch-flow', id: flowA, on: true });
    await boxA.handle({ action: 'auto', on: true });

    // Incoming message on A triggers A's automation and appears ONLY in A.
    sockA.emitIncoming({ from: '918111111111', id: 'in-a-1', text: 'what is the price', name: 'Riya' });
    sockB.emitIncoming({ from: '918222222222', id: 'in-b-1', text: 'price please', name: 'Kabir' });
    await new Promise(r => setTimeout(r, 50));

    assert.deepEqual(boxA.view().chats.map(c => c.id), ['918111111111']);
    assert.deepEqual(boxB.view().chats.map(c => c.id), ['918222222222']);
    assert.equal(sockA.sent.length, 1);
    assert.equal(sockA.sent[0].jid, '918111111111@s.whatsapp.net');
    assert.equal(sockA.sent[0].content.text, 'Alpha pricing is 100.');
    assert.equal(sockB.sent.length, 0, 'Account A automation must never send via Account B');

    // Cross-account conversation lookup fails cleanly.
    await assert.rejects(boxA.handle({ action: 'chat', id: '918222222222' }), /no longer here/);

    // Outgoing manual send on B goes strictly through B's socket.
    await boxB.handle({ action: 'send', id: '918222222222', text: 'Hello from B', key: 'manual-b-0001' });
    assert.equal(sockB.sent.length, 1);
    assert.equal(sockB.sent[0].jid, '918222222222@s.whatsapp.net');

    // Disconnecting A keeps B open and returns clear disconnected error when trying to send on A.
    await manager.disconnectAccount('default', { accountId: a.id, forgetSession: false });
    const sendDisconnected = await manager.sendForAccount('default', a.id, { to: '918111111111', text: 'Should fail', key: 'disc-a-0001' });
    assert.equal(sendDisconnected.status, 503);
    assert.equal(sendDisconnected.body.state, 'blocked');
    assert.equal(manager.listAccounts().find(x => x.id === b.id).status, 'open');

    // 401 logout on B forgets only B's session files, leaving A's history intact.
    sockB.emitLogout();
    await new Promise(r => setTimeout(r, 40));
    assert.equal(manager.listAccounts().find(x => x.id === b.id).status, 'unlinked');
    assert.equal(boxB.view().chats.length, 0);
    assert.equal(boxA.view().chats.length, 1);

    // Cross-workspace access rejected.
    assert.throws(() => manager.requireAccount('other-ws', a.id), /not found/);
  } finally {
    await manager.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('backward-compatible legacy HTTP routes keep working beside new agency routes', async () => {
  const dir = makeTempDir();
  const token = 't'.repeat(40);
  const runtime = createFakeBaileysRuntime();
  const manager = createWhatsAppManager({ dataDir: dir, baileysRuntime: runtime, pause: async () => {} });
  const handlers = createManagerHttpHandlers(manager);
  const server = http.createServer(createHandler({ token, ...handlers }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const call = async (method, urlPath, body) => {
    const r = await fetch(`http://127.0.0.1:${port}${urlPath}`, {
      method,
      headers: { authorization: 'Bearer ' + token, ...(body && { 'content-type': 'application/json' }) },
      ...(body && { body: JSON.stringify(body) })
    });
    return { status: r.status, body: await r.json() };
  };
  try {
    const st0 = await call('GET', '/status');
    assert.equal(st0.status, 200);
    assert.equal(st0.body.status, 'unlinked');

    // Clean install with 0 accounts: read-only inbox view works; explicit unknown account & mutating send return 404.
    const emptyView = await call('POST', '/inbox', { action: 'view' });
    assert.equal(emptyView.status, 200);
    assert.equal(emptyView.body.accountId, null);
    assert.ok(Array.isArray(emptyView.body.flows) && emptyView.body.flows.length === 0);
    const badAccView = await call('POST', '/inbox', { action: 'view', accountId: 'acc_nonexistent' });
    assert.equal(badAccView.status, 404);
    const emptySend = await call('POST', '/inbox', { action: 'send', id: '919876543210', text: 'hi' });
    assert.equal(emptySend.status, 404);

    const linked = await call('POST', '/link', {});
    assert.equal(linked.status, 200);
    assert.ok(linked.body.defaultAccountId);

    const overview = await call('GET', '/agency/overview');
    assert.equal(overview.status, 200);
    assert.equal(overview.body.kpis.totalAccounts, 1);
    assert.equal(overview.body.wallet.balanceCredits, 100000);

    const unauth = await fetch(`http://127.0.0.1:${port}/agency/overview`);
    assert.equal(unauth.status, 401);
  } finally {
    server.close();
    await manager.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

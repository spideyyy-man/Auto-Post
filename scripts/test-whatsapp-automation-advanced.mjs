// Advanced WhatsApp automation tests: compound AND/OR nested conditions, trace debugging,
// tag CRUD/segmentation/isolation, multi-stage inactivity follow-ups, crash recovery, retries,
// credit/refund consistency, SSRF & JSON security, corrupt inbox recovery, and full HTTP E2E.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createInbox, validateFlow, webhookAddress } from '../workers/whatsapp/inbox.mjs';
import { createHandler } from '../workers/whatsapp/core.mjs';
import { followupSendKey } from '../workers/whatsapp/db.mjs';
import { createManagerHttpHandlers, createWhatsAppManager } from '../workers/whatsapp/manager.mjs';

const sign = (raw, secret) => 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex');

function createFakeBaileys({ onSend } = {}) {
  const sockets = new Map();
  let seq = 0;
  return {
    sockets,
    jidNormalizedUser: jid => String(jid).replace(/:\d+@/, '@'),
    toDataURL: async raw => 'data:image/png;base64,' + Buffer.from(raw).toString('base64'),
    useSqliteAuthState: async ({ dbPath }) => {
      fs.writeFileSync(dbPath, 'fake-auth');
      return { state: { creds: { dbPath }, keys: {} }, saveCreds: () => {} };
    },
    makeCacheableSignalKeyStore: k => k,
    makeWASocket({ auth }) {
      const ev = new EventEmitter();
      const sent = [];
      const sock = {
        ev,
        status: 'closed',
        user: null,
        sent,
        dbPath: auth.creds.dbPath,
        connect: async () => { sock.status = 'connecting'; },
        destroy: async () => { sock.status = 'closed'; },
        sendMessage: async (jid, content) => {
          if (onSend) await onSend({ jid, content, seq: seq + 1 });
          sent.push({ jid, content });
          return { key: { id: 'adv-msg-' + (++seq) }, message: content };
        },
        emitOpen(phone) {
          sock.status = 'open';
          sock.user = { id: phone + ':1@s.whatsapp.net' };
          ev.emit('connection.update', { connection: 'open' });
        },
        emitIncoming({ from, id, text, name = 'Customer', at = Date.now() }) {
          ev.emit('messages.upsert', {
            type: 'notify',
            messages: [{ key: { id, remoteJid: from + '@s.whatsapp.net', fromMe: false }, pushName: name, message: { conversation: text }, messageTimestamp: Math.floor(at / 1000) }]
          });
        }
      };
      sockets.set(auth.creds.dbPath, sock);
      return sock;
    }
  };
}

test('compound AND/OR nested conditions evaluate attributes, tags, and message content with trace', async () => {
  let clock = Date.parse('2027-04-01T10:00:00Z');
  const sent = [];
  const box = createInbox({
    now: () => clock,
    pause: async () => {},
    send: async m => { sent.push(m.text); return { body: { state: 'accepted', messageId: 'm-' + sent.length, creditsCharged: 1 } }; }
  });

  const flow = {
    name: 'VIP Qualification',
    trigger: { kind: 'words', words: ['upgrade'] },
    steps: [
      {
        type: 'condition',
        combinator: 'all',
        rules: [
          { source: 'message', field: 'message', operator: 'starts-with', value: 'upgrade' },
          { source: 'tag', field: 'tags', operator: 'has-tag', value: 'VIP' }
        ],
        yes: [
          {
            type: 'condition',
            combinator: 'any',
            rules: [
              { source: 'attribute', field: 'tag_count', operator: 'greater-or-equal', value: '2' },
              { source: 'message', field: 'message', operator: 'ends-with', value: 'now' }
            ],
            yes: [{ type: 'tag', mode: 'add', tag: 'Hot Deal' }, { type: 'say', text: 'Priority upgrade ready!' }],
            no: [{ type: 'say', text: 'Standard VIP upgrade info.' }]
          }
        ],
        no: [{ type: 'say', text: 'General upgrade options.' }]
      }
    ]
  };
  const { id } = await box.handle({ action: 'save-flow', flow });
  await box.handle({ action: 'switch-flow', id, on: true });
  await box.handle({ action: 'auto', on: true });

  // Non-VIP customer -> outer NO branch
  await box.receive({ chat: '911000000001', id: 'in1', me: false, text: 'upgrade please', at: clock, name: 'Ravi' }, true);
  assert.equal(sent.at(-1), 'General upgrade options.');

  // VIP with message ending in "now" -> outer YES -> inner YES -> tag added
  await box.receive({ chat: '911000000002', id: 'in2', me: false, text: 'hello', at: clock, name: 'Meera' }, true);
  await box.handle({ action: 'set-tags', id: '911000000002', tags: ['VIP'] });
  await box.receive({ chat: '911000000002', id: 'in3', me: false, text: 'upgrade me now', at: clock + 1000, name: 'Meera' }, true);
  assert.equal(sent.at(-1), 'Priority upgrade ready!');
  assert.deepEqual((await box.handle({ action: 'chat', id: '911000000002' })).chat.tags, ['VIP', 'Hot Deal']);

  const exec = box.view().executions.find(e => e.chatId === '911000000002');
  assert.ok(exec);
  assert.equal(exec.status, 'completed');
  assert.ok(exec.trace.some(t => t.kind === 'condition' && t.branch === 'yes'));
  assert.ok(exec.trace.some(t => t.kind === 'tag' && t.tag === 'Hot Deal'));
});

test('webhook transient 503 retries recover and retryable send failures reschedule via tick', async () => {
  let clock = Date.parse('2027-04-01T10:00:00Z');
  let hookCalls = 0;
  let sendAttempts = 0;
  const sent = [];

  const box = createInbox({
    now: () => clock,
    pause: async () => {},
    fetcher: async () => {
      hookCalls++;
      if (hookCalls === 1) return new Response('busy', { status: 503 });
      return Response.json({ reply: 'Recovered from n8n' });
    },
    send: async m => {
      sendAttempts++;
      if (sendAttempts === 1) return { body: { state: 'blocked', retryable: true, detail: 'Rate limit pause' } };
      sent.push(m);
      return { body: { state: 'accepted', messageId: 'retry-ok-' + sendAttempts, creditsCharged: 1 } };
    }
  });

  const { id } = await box.handle({
    action: 'save-flow',
    flow: { name: 'Retry flow', trigger: { kind: 'new' }, steps: [{ type: 'webhook', url: 'https://n8n.example/hook' }] }
  });
  await box.handle({ action: 'switch-flow', id, on: true });
  await box.handle({ action: 'auto', on: true });

  await box.receive({ chat: '912000000001', id: 'r1', me: false, text: 'hi', at: clock, name: 'Anu' }, true);
  assert.equal(hookCalls, 2);
  assert.equal(sent.length, 0);
  // Persisted retryAt should NOT hand off or fail on first retryable block.
  assert.equal(box.view().chats[0].needs, '');
  assert.equal(box.view().executions[0].status, 'running');
  assert.ok(box.view().executions[0].retryCount >= 1);

  clock += 31000;
  await box.tick();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, 'Recovered from n8n');
  assert.equal(box.view().executions[0].status, 'completed');
});

test('multi-account tags CRUD, tag triggers, segment filters, and isolation across accounts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cos-wa-tags-'));
  const runtime = createFakeBaileys();
  const manager = createWhatsAppManager({ dataDir: dir, baileysRuntime: runtime, pause: async () => {}, defaultCredits: 200 });
  try {
    const a = manager.createAccount('default', { clientName: 'Client A', displayName: 'Line A', provider: 'baileys', riskAccepted: true }).account;
    const b = manager.createAccount('default', { clientName: 'Client B', displayName: 'Line B', provider: 'baileys', riskAccepted: true }).account;
    await manager.connectAccount('default', { accountId: a.id });
    await manager.connectAccount('default', { accountId: b.id });
    const sockA = runtime.sockets.get(path.join(dir, 'accounts', a.id, 'session.db'));
    const sockB = runtime.sockets.get(path.join(dir, 'accounts', b.id, 'session.db'));
    sockA.emitOpen('919100000001');
    sockB.emitOpen('919100000002');

    // Create tags independently on A; B sees zero tags.
    const tVip = manager.createAccountTag('default', { accountId: a.id, name: 'VIP', color: 'amber', description: 'Priority' }).tag;
    const tMute = manager.createAccountTag('default', { accountId: a.id, name: 'Muted', color: 'slate' }).tag;
    assert.equal(manager.listAccountTags('default', a.id).tags.length, 2);
    assert.equal(manager.listAccountTags('default', b.id).tags.length, 0);

    // Duplicate tag (case-insensitive) rejected on same account, allowed on different account.
    assert.throws(() => manager.createAccountTag('default', { accountId: a.id, name: 'vip' }), /already exists/);
    manager.createAccountTag('default', { accountId: b.id, name: 'VIP', color: 'blue' });

    const boxA = manager.inboxFor(manager.requireAccount('default', a.id));
    const { id: tagFlowId } = await boxA.handle({
      action: 'save-flow',
      flow: { name: 'VIP Tag Welcome', trigger: { kind: 'tag', tags: ['VIP'], excludeTags: ['Muted'] }, steps: [{ type: 'say', text: 'Welcome VIP!' }] }
    });
    await boxA.handle({ action: 'switch-flow', id: tagFlowId, on: true });
    await boxA.handle({ action: 'auto', on: true });

    await boxA.receive({ chat: '917000000001', id: 'm1', me: false, text: 'hi', at: Date.now(), name: 'Dev' }, true);
    await boxA.receive({ chat: '917000000002', id: 'm2', me: false, text: 'hi', at: Date.now(), name: 'Neha' }, true);

    // Assigning VIP to Dev fires welcome; assigning both VIP & Muted to Neha is excluded!
    await boxA.handle({ action: 'set-tags', id: '917000000001', tags: ['VIP'] });
    await boxA.handle({ action: 'set-tags', id: '917000000002', tags: ['VIP', 'Muted'] });
    assert.equal(sockA.sent.length, 1);
    assert.equal(sockA.sent[0].content.text, 'Welcome VIP!');
    assert.equal(sockB.sent.length, 0);

    // Rename tag cascades into chat tags and keeps SQLite count accurate.
    manager.updateAccountTag('default', { accountId: a.id, tagId: tVip.id, name: 'Gold VIP', color: 'purple' });
    assert.deepEqual((await boxA.handle({ action: 'chat', id: '917000000001' })).chat.tags, ['Gold VIP']);
    assert.equal(manager.listAccountTags('default', a.id).tags.find(t => t.name === 'Gold VIP').count, 2);

    // Delete tag cascades off chats cleanly.
    manager.deleteAccountTag('default', { accountId: a.id, tagId: tMute.id });
    assert.deepEqual((await boxA.handle({ action: 'chat', id: '917000000002' })).chat.tags, ['Gold VIP']);

    // Cross-workspace access blocked.
    assert.throws(() => manager.listAccountTags('other-ws', a.id), /not found/);
    assert.throws(() => manager.listAccountFollowups('other-ws', a.id), /not found/);
    assert.throws(() => manager.listAccountExecutions('other-ws', a.id), /not found/);
  } finally {
    await manager.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('multi-stage SQLite inactivity follow-ups persist, prevent duplicates, recover crash state, enforce credits & Meta 24h window', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cos-wa-fu-'));
  let clock = Date.parse('2027-04-01T10:00:00Z');
  const runtime = createFakeBaileys();
  const metaFetcher = async (url, opts = {}) => {
    if (url.includes('/777000?fields=')) return Response.json({ id: '777000', display_phone_number: '+91 98222 33344', verified_name: 'Meta FU' });
    if (url.includes('/777000/messages') && opts.method === 'POST') return Response.json({ messages: [{ id: 'wamid.fu.' + Math.random() }] });
    return Response.json({}, { status: 404 });
  };

  let manager = createWhatsAppManager({ dataDir: dir, baileysRuntime: runtime, fetcher: metaFetcher, now: () => clock, defaultCredits: 5, pause: async () => {} });
  let accId, metaId;
  try {
    const a = manager.createAccount('default', { clientName: 'Client FU', displayName: 'FU Baileys', provider: 'baileys', riskAccepted: true }).account;
    const m = manager.createAccount('default', { clientName: 'Client Meta', displayName: 'FU Meta', provider: 'meta_cloud' }).account;
    accId = a.id; metaId = m.id;
    await manager.connectAccount('default', { accountId: accId });
    const sock = runtime.sockets.get(path.join(dir, 'accounts', accId, 'session.db'));
    sock.emitOpen('919200000001');

    const box = manager.inboxFor(manager.requireAccount('default', accId));
    const { id: flowId } = await box.handle({
      action: 'save-flow',
      flow: {
        name: '2-Stage Follow-up',
        trigger: {
          kind: 'inactive',
          stages: [
            { minutes: 10, text: 'Stage 1 check-in' },
            { minutes: 30, text: 'Stage 2 final nudge' }
          ]
        },
        steps: []
      }
    });
    await box.handle({ action: 'switch-flow', id: flowId, on: true });
    await box.handle({ action: 'auto', on: true });

    // Customer writes -> 2 stages scheduled in SQLite.
    await box.receive({ chat: '916000000001', id: 'fu-in-1', me: false, text: 'Tell me more', at: clock, name: 'Karan' }, true);
    let fuList = manager.listAccountFollowups('default', accId);
    assert.equal(fuList.stats.scheduled, 2);
    assert.equal(fuList.followups.length, 2);

    // Stage 1 validation rejects non-increasing delays.
    assert.throws(() => validateFlow({ name: 'Bad', trigger: { kind: 'inactive', stages: [{ minutes: 20, text: 'a' }, { minutes: 10, text: 'b' }] }, steps: [] }), /increasing/);

    // Restart manager before stage 1 fires; jobs persist cleanly.
    await manager.shutdown();
    manager = createWhatsAppManager({ dataDir: dir, baileysRuntime: runtime, fetcher: metaFetcher, now: () => clock, defaultCredits: 5, pause: async () => {} });
    await manager.start();
    await manager.connectAccount('default', { accountId: accId });
    const sock2 = runtime.sockets.get(path.join(dir, 'accounts', accId, 'session.db'));
    sock2.emitOpen('919200000001');

    // Concurrent tick() calls after 11 min fire Stage 1 EXACTLY ONCE.
    clock += 11 * 60000;
    await Promise.all([manager.tick(), manager.tick(), manager.tick()]);
    assert.equal(sock2.sent.length, 1);
    assert.equal(sock2.sent[0].content.text, 'Stage 1 check-in');
    assert.equal(manager.listAccountFollowups('default', accId).stats.sent, 1);
    assert.equal(manager.listAccountFollowups('default', accId).stats.scheduled, 1);

    // Simulate a crash leaving stage 2 stuck in 'processing' with NO debit -> recovery reschedules it.
    const stage2 = manager.listAccountFollowups('default', accId).followups.find(j => j.stageIndex === 1);
    manager.db.prepare("UPDATE inactivity_followups SET status = 'processing' WHERE id = ?").run(stage2.id);
    await manager.shutdown();
    manager = createWhatsAppManager({ dataDir: dir, baileysRuntime: runtime, fetcher: metaFetcher, now: () => clock, defaultCredits: 5, pause: async () => {} });
    await manager.start();
    const afterRec = manager.listAccountFollowups('default', accId).followups.find(j => j.id === stage2.id);
    assert.equal(afterRec.status, 'scheduled');
    assert.equal(afterRec.retryCount, 1);

    // Simulate a paid debit for stage 2 stuck in 'processing' -> recovery marks 'sent' (never double sends).
    const s2SendKey = followupSendKey(stage2.idempotencyKey);
    manager.credits.charge('default', accId, { idempotencyKey: `msg:${accId}:${s2SendKey}`, category: 'automation_reply', detail: 'simulated crash' });
    manager.db.prepare("UPDATE inactivity_followups SET status = 'processing' WHERE id = ?").run(stage2.id);
    await manager.shutdown();
    manager = createWhatsAppManager({ dataDir: dir, baileysRuntime: runtime, fetcher: metaFetcher, now: () => clock, defaultCredits: 5, pause: async () => {} });
    await manager.start();
    assert.equal(manager.listAccountFollowups('default', accId).followups.find(j => j.id === stage2.id).status, 'sent');

    // Meta 24h window policy blocks non-template follow-up after >24h.
    manager.configureMetaAccount('default', { accountId: metaId, wabaId: 'w_fu', phoneNumberId: '777000', accessToken: 'EAAG_FU', appSecret: 'sec_fu' });
    await manager.verifyMetaAccount('default', { accountId: metaId });
    const metaBox = manager.inboxFor(manager.requireAccount('default', metaId));
    const { id: mFlow } = await metaBox.handle({ action: 'save-flow', flow: { name: 'Meta 25h', trigger: { kind: 'inactive', stages: [{ minutes: 1500, text: 'Too late without template' }] }, steps: [] } });
    await metaBox.handle({ action: 'switch-flow', id: mFlow, on: true });
    await metaBox.handle({ action: 'auto', on: true });
    await metaBox.receive({ chat: '916000000099', id: 'mfu-1', me: false, text: 'hello', at: clock, name: 'Sara' }, true);
    clock += 1501 * 60000;
    await manager.tick();
    const metaJob = manager.listAccountFollowups('default', metaId).followups[0];
    assert.equal(metaJob.status, 'failed');
    assert.match(metaJob.errorDetail, /META_24H_WINDOW_EXPIRED/);

    // Manual cancellation works.
    await metaBox.receive({ chat: '916000000100', id: 'mfu-2', me: false, text: 'hi', at: clock, name: 'Tom' }, true);
    const pending = manager.listAccountFollowups('default', metaId).followups.find(j => j.chatId === '916000000100');
    const cancelled = manager.cancelAccountFollowup('default', { accountId: metaId, id: pending.id, reason: 'Operator stopped' });
    assert.equal(cancelled.cancelled, 1);
    assert.equal(cancelled.followups.find(j => j.id === pending.id).status, 'cancelled');
  } finally {
    await manager.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('credit refunds prevent free idempotency replay, async Meta failure refunds automatically, and provider throws refund', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cos-wa-cred-fix-'));
  const appSecret = 'cred_fix_secret_123';
  let boomOnce = true;
  const runtime = createFakeBaileys({
    onSend: async () => { if (boomOnce) { boomOnce = false; throw Error('Socket exploded'); } }
  });
  const fetcher = async (url, opts = {}) => {
    if (url.includes('/555000?fields=')) return Response.json({ id: '555000', display_phone_number: '+91 98333 44455', verified_name: 'Refund Test' });
    if (url.includes('/555000/messages') && opts.method === 'POST') return Response.json({ messages: [{ id: 'wamid.async.fail.1' }] });
    return Response.json({}, { status: 404 });
  };
  const manager = createWhatsAppManager({ dataDir: dir, baileysRuntime: runtime, fetcher, defaultCredits: 20, pause: async () => {} });
  try {
    const b = manager.createAccount('default', { clientName: 'B', displayName: 'ThrowTest', provider: 'baileys', riskAccepted: true }).account;
    await manager.connectAccount('default', { accountId: b.id });
    runtime.sockets.get(path.join(dir, 'accounts', b.id, 'session.db')).emitOpen('919300000001');

    // Ambiguous socket throw inside core.mjs stays 'uncertain' and does NOT refund prematurely.
    const rUncertain = await manager.sendForAccount('default', b.id, { to: '918800000001', text: 'uncertain', key: 'unc-key-0001' });
    assert.equal(rUncertain.body.state, 'uncertain');
    assert.equal(manager.credits.getWallet('default').balanceCredits, 19);

    // Pre-delivery exception thrown by provider refunds automatically AND marks retryable.
    const origSend = manager.baileys.send;
    manager.baileys.send = async () => { throw Error('Pre-delivery auth store crash'); };
    const rThrow = await manager.sendForAccount('default', b.id, { to: '918800000001', text: 'boom', key: 'throw-key-0001' });
    manager.baileys.send = origSend;
    assert.equal(rThrow.body.state, 'blocked');
    assert.equal(rThrow.body.retryable, true);
    assert.equal(manager.credits.getWallet('default').balanceCredits, 19);

    // Replaying a refunded idempotency key is rejected (cannot send for free!).
    const rReplay = await manager.sendForAccount('default', b.id, { to: '918800000001', text: 'boom', key: 'throw-key-0001' });
    assert.equal(rReplay.status, 402);
    assert.equal(rReplay.body.code, 'IDEMPOTENCY_KEY_REFUNDED');
    assert.equal(manager.credits.getWallet('default').balanceCredits, 19);

    // Async Meta failed status webhook triggers automatic idempotent refund.
    const m = manager.createAccount('default', { clientName: 'M', displayName: 'MetaRefund', provider: 'meta_cloud' }).account;
    manager.configureMetaAccount('default', { accountId: m.id, wabaId: 'w_ref', phoneNumberId: '555000', accessToken: 'EAAG_REF', appSecret });
    await manager.verifyMetaAccount('default', { accountId: m.id });
    const sMeta = await manager.sendForAccount('default', m.id, { to: '918800000002', text: 'hi meta', key: 'meta-ref-0001' });
    assert.equal(sMeta.body.state, 'accepted');
    assert.equal(manager.credits.getWallet('default').balanceCredits, 17);

    const statusPayload = Buffer.from(JSON.stringify({
      entry: [{ id: 'w_ref', changes: [{ field: 'messages', value: { metadata: { phone_number_id: '555000' }, statuses: [{ id: 'wamid.async.fail.1', recipient_id: '918800000002', status: 'failed', timestamp: String(Math.floor(Date.now() / 1000)), errors: [{ code: 131026, title: 'Undeliverable' }] }] } }] }]
    }));
    await manager.handleMetaWebhookEvent({ rawBody: statusPayload, headers: { 'x-hub-signature-256': sign(statusPayload, appSecret) } });
    assert.equal(manager.credits.getWallet('default').balanceCredits, 19);

    // Replayed failed webhook does not refund twice.
    await manager.handleMetaWebhookEvent({ rawBody: statusPayload, headers: { 'x-hub-signature-256': sign(statusPayload, appSecret) } });
    assert.equal(manager.credits.getWallet('default').balanceCredits, 19);
  } finally {
    await manager.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('security guards: SSRF private hosts blocked, malformed POST JSON returns 400, corrupt inbox recovers cleanly', async () => {
  // SSRF checks on https:// private/link-local targets while preserving local n8n http://localhost.
  assert.equal(webhookAddress('http://localhost:5678/webhook/test'), 'http://localhost:5678/webhook/test');
  for (const bad of ['https://10.0.0.1/x', 'https://169.254.169.254/latest/meta-data', 'https://192.168.1.5/hook', 'https://127.0.0.1/hook', 'https://[::1]/hook', 'https://172.16.0.10/hook']) {
    assert.throws(() => webhookAddress(bad), /private|local/i, bad);
  }

  // Corrupt inbox file recovery does not break sibling account (verified across restart).
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cos-wa-sec-'));
  const token = 's'.repeat(40);
  let manager = createWhatsAppManager({ dataDir: dir, baileysRuntime: createFakeBaileys(), pause: async () => {} });
  let server = null;
  try {
    const a = manager.createAccount('default', { clientName: 'A', displayName: 'Corrupt', provider: 'baileys', riskAccepted: true }).account;
    const b = manager.createAccount('default', { clientName: 'B', displayName: 'Healthy', provider: 'baileys', riskAccepted: true }).account;
    await manager.shutdown();

    fs.writeFileSync(path.join(dir, 'accounts', a.id, 'inbox.json'), '{not valid json!!!');
    manager = createWhatsAppManager({ dataDir: dir, baileysRuntime: createFakeBaileys(), pause: async () => {} });
    server = http.createServer(createHandler({ token, ...createManagerHttpHandlers(manager) }));
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;

    assert.equal(manager.inboxFor(manager.requireAccount('default', a.id)).view().chats.length, 0);
    assert.ok(fs.readdirSync(path.join(dir, 'accounts', a.id)).some(f => f.startsWith('inbox.json.corrupt.')));
    assert.equal(manager.inboxFor(manager.requireAccount('default', b.id)).view().chats.length, 0);
    assert.equal(manager.checkIntegrity().ok, true);

    // Malformed POST JSON returns 400.
    const badRes = await fetch(`http://127.0.0.1:${port}/accounts`, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: '{broken'
    });
    assert.equal(badRes.status, 400);
  } finally {
    if (server) server.close();
    await manager.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('HTTP E2E through start-local.mjs exposes tags, follow-ups, executions, and dashboard automation metrics', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cos-wa-adv-e2e-'));
  const waDir = path.join(dir, 'whatsapp');
  const waToken = 'e'.repeat(40);
  const baileys = createFakeBaileys();
  const manager = createWhatsAppManager({ dataDir: waDir, baileysRuntime: baileys, defaultCredits: 50, pause: async () => {} });
  const workerServer = http.createServer(createHandler({ token: waToken, ...createManagerHttpHandlers(manager) }));
  await new Promise(r => workerServer.listen(0, '127.0.0.1', r));
  const waPort = workerServer.address().port;

  const probe = http.createServer();
  await new Promise(r => probe.listen(0, '127.0.0.1', r));
  const appPort = probe.address().port;
  await new Promise(r => probe.close(r));

  const child = spawn(process.execPath, ['scripts/start-local.mjs'], {
    env: { ...process.env, COS_LOCAL_PORT: String(appPort), COS_LOCAL_DATA: path.join(dir, 'local-workspace.json'), COS_WA_URL: `http://127.0.0.1:${waPort}`, COS_WA_TOKEN: waToken }
  });
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Error('start-local timed out')), 10000);
    child.stdout.once('data', () => { clearTimeout(t); resolve(); });
    child.once('exit', code => { clearTimeout(t); reject(Error('exited: ' + code)); });
  });

  const base = `http://127.0.0.1:${appPort}`;
  const post = async (route, body) => {
    const r = await fetch(base + route, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };

  try {
    const acc = (await post('/api/whatsapp', { action: 'create-account', clientName: 'Agency', displayName: 'Primary', provider: 'baileys', riskAccepted: true })).body.account;
    await post('/api/whatsapp', { action: 'connect-account', accountId: acc.id });
    const sock = baileys.sockets.get(path.join(waDir, 'accounts', acc.id, 'session.db'));
    sock.emitOpen('919400000001');

    // Tag CRUD over /api/whatsapp
    const createdTag = (await post('/api/whatsapp', { action: 'create-tag', accountId: acc.id, name: 'VIP', color: 'amber', description: 'Top tier' })).body.tag;
    assert.equal(createdTag.name, 'VIP');

    // Flow with condition + tag action
    const saved = await post('/api/inbox', {
      action: 'save-flow', accountId: acc.id,
      flow: {
        name: 'Segment & Reply',
        trigger: { kind: 'words', words: ['vip'] },
        steps: [{ type: 'condition', combinator: 'all', rules: [{ source: 'message', field: 'message', operator: 'contains', value: 'vip' }], yes: [{ type: 'tag', mode: 'add', tag: 'VIP' }, { type: 'say', text: 'VIP confirmed!' }], no: [] }]
      }
    });
    await post('/api/inbox', { action: 'switch-flow', accountId: acc.id, id: saved.body.id, on: true });
    await post('/api/inbox', { action: 'auto', accountId: acc.id, on: true });

    sock.emitIncoming({ from: '917111111111', id: 'e2e-vip-1', text: 'I am vip', name: 'Priya' });
    await new Promise(r => setTimeout(r, 80));

    const execs = (await post('/api/whatsapp', { action: 'executions', accountId: acc.id })).body.executions;
    assert.equal(execs.length, 1);
    assert.equal(execs[0].status, 'completed');
    assert.ok(execs[0].trace.length >= 2);

    const overview = (await post('/api/whatsapp', { action: 'overview', accountId: acc.id })).body;
    assert.equal(overview.analytics.automation.totalRuns, 1);
    assert.equal(overview.analytics.automation.successRate, 100);
    assert.equal(overview.analytics.topTags[0].name, 'VIP');
  } finally {
    child.kill();
    workerServer.close();
    await manager.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

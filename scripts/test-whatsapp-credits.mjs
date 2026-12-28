// Shared agency credit wallet tests: mixed allocation modes, percentage caps, reallocation without minting,
// provider/category pricing, idempotency, refunds, and 30-way concurrent overspend protection.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createWhatsAppManager } from '../workers/whatsapp/manager.mjs';

function makeOpenBaileysRuntime() {
  let seq = 0;
  return {
    jidNormalizedUser: jid => String(jid).replace(/:\d+@/, '@'),
    useSqliteAuthState: async ({ dbPath }) => { fs.writeFileSync(dbPath, 'ok'); return { state: { creds: {}, keys: {} }, saveCreds: () => {} }; },
    makeCacheableSignalKeyStore: k => k,
    makeWASocket() {
      const ev = new EventEmitter();
      const sock = {
        ev,
        status: 'open',
        user: { id: '919999000001:1@s.whatsapp.net' },
        connect: async () => { sock.status = 'open'; ev.emit('connection.update', { connection: 'open' }); },
        destroy: async () => { sock.status = 'closed'; },
        sendMessage: async () => ({ key: { id: 'm-' + (++seq) } })
      };
      return sock;
    }
  };
}

test('mixed allocation modes (percentage, message_count, shared) enforce caps independently on one wallet', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cos-wa-credits-'));
  const manager = createWhatsAppManager({ dataDir: dir, baileysRuntime: makeOpenBaileysRuntime(), defaultCredits: 100, pause: async () => {} });
  try {
    const accA = manager.createAccount('default', { clientName: 'A', displayName: 'Pct Account', provider: 'baileys', riskAccepted: true }).account;
    const accB = manager.createAccount('default', { clientName: 'B', displayName: 'Msg Account', provider: 'baileys', riskAccepted: true }).account;
    const accC = manager.createAccount('default', { clientName: 'C', displayName: 'Pool Account', provider: 'baileys', riskAccepted: true }).account;

    // A = 10% (10 credits on basis 100), B = 2 messages, C = shared pool.
    manager.credits.setAccountAllocation('default', accA.id, { mode: 'percentage', percent: 10 });
    manager.credits.setAccountAllocation('default', accB.id, { mode: 'message_count', messageLimit: 2 });
    manager.credits.setAccountAllocation('default', accC.id, { mode: 'shared' });

    // Reject exceeding 100% total percentage allocation.
    assert.throws(() => manager.credits.setAccountAllocation('default', accC.id, { mode: 'percentage', percent: 95 }), /100%/);

    // Pricing: baileys text = 1 credit, baileys media = 2 credits.
    manager.credits.setPricing('baileys', 'text', 3);
    // Charge A: 3+3+3=9 ok, next 3 exceeds 10% cap (10 credits)!
    for (let i = 0; i < 3; i++) assert.equal(manager.credits.charge('default', accA.id, { idempotencyKey: 'pct-ok-' + i, category: 'text' }).ok, true);
    const overPct = manager.credits.charge('default', accA.id, { idempotencyKey: 'pct-over', category: 'text' });
    assert.equal(overPct.ok, false);
    assert.equal(overPct.code, 'ACCOUNT_ALLOCATION_EXCEEDED');

    // Charge B: 2 ok, 3rd blocked by message count cap.
    assert.equal(manager.credits.charge('default', accB.id, { idempotencyKey: 'msg-1', category: 'text' }).ok, true);
    assert.equal(manager.credits.charge('default', accB.id, { idempotencyKey: 'msg-2', category: 'text' }).ok, true);
    const overMsg = manager.credits.charge('default', accB.id, { idempotencyKey: 'msg-3', category: 'text' });
    assert.equal(overMsg.ok, false);
    assert.equal(overMsg.code, 'ACCOUNT_MESSAGE_LIMIT_EXCEEDED');

    // Idempotent duplicate charge does not deduct twice.
    const beforeDup = manager.credits.getWallet('default').balanceCredits;
    const dup = manager.credits.charge('default', accB.id, { idempotencyKey: 'msg-2', category: 'text' });
    assert.equal(dup.duplicate, true);
    assert.equal(manager.credits.getWallet('default').balanceCredits, beforeDup);

    // Refund restores credits and usage count cleanly and is itself idempotent.
    const r1 = manager.credits.refund('default', accB.id, { originalKey: 'msg-2', reason: 'Provider rejected' });
    assert.equal(r1.refunded, true);
    assert.equal(manager.credits.getWallet('default').balanceCredits, beforeDup + 3);
    const r2 = manager.credits.refund('default', accB.id, { originalKey: 'msg-2', reason: 'Repeat' });
    assert.equal(r2.duplicate, true);
    assert.equal(manager.credits.getWallet('default').balanceCredits, beforeDup + 3);

    // Reallocating unused percentage capacity never creates credits.
    const accD = manager.createAccount('default', { clientName: 'D', displayName: 'Target Pct', provider: 'meta_cloud' }).account;
    manager.credits.setAccountAllocation('default', accD.id, { mode: 'percentage', percent: 20 });
    const balBeforeRealloc = manager.credits.getWallet('default').balanceCredits;
    // A has 10% allocated, 9 credits used (9% of basis 100) -> only 1% unused!
    assert.throws(() => manager.credits.reallocateUnused('default', { fromAccountId: accA.id, toAccountId: accD.id, amount: 2, unit: 'percent' }), /unused/);
    manager.credits.reallocateUnused('default', { fromAccountId: accA.id, toAccountId: accD.id, amount: 1, unit: 'percent' });
    assert.equal(manager.credits.getWallet('default').balanceCredits, balBeforeRealloc, 'reallocation must never create credits');

    // Meta Cloud category costs more than Baileys.
    assert.ok(manager.credits.priceFor('meta_cloud', 'template_marketing') > manager.credits.priceFor('baileys', 'text'));
    // C (shared pool) can still spend remaining balance.
    assert.equal(manager.credits.charge('default', accC.id, { idempotencyKey: 'pool-1', category: 'text' }).ok, true);
  } finally {
    await manager.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('30 concurrent sends cannot overspend the shared agency wallet', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cos-wa-conc-'));
  const manager = createWhatsAppManager({ dataDir: dir, baileysRuntime: makeOpenBaileysRuntime(), defaultCredits: 10, pause: async () => {} });
  try {
    const a1 = manager.createAccount('default', { clientName: 'C1', displayName: 'Line 1', provider: 'baileys', riskAccepted: true }).account;
    const a2 = manager.createAccount('default', { clientName: 'C2', displayName: 'Line 2', provider: 'baileys', riskAccepted: true }).account;
    await manager.connectAccount('default', { accountId: a1.id });
    await manager.connectAccount('default', { accountId: a2.id });

    // Wallet has 10 credits; each baileys text costs 1 credit. Fire 30 concurrent sends across both accounts.
    const calls = Array.from({ length: 30 }, (_, i) =>
      manager.sendForAccount('default', i % 2 === 0 ? a1.id : a2.id, {
        to: '91980000' + String(1000 + i),
        text: 'Concurrent test ' + i,
        key: 'conc-key-' + String(i).padStart(4, '0')
      })
    );
    const results = await Promise.all(calls);
    const accepted = results.filter(r => r.body.state === 'accepted').length;
    const blocked = results.filter(r => r.status === 402 && r.body.code === 'INSUFFICIENT_WALLET_CREDITS').length;

    assert.equal(accepted, 10);
    assert.equal(blocked, 20);
    assert.equal(manager.credits.getWallet('default').balanceCredits, 0);
    assert.equal(manager.credits.getWallet('default').totalConsumed, 10);
  } finally {
    await manager.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

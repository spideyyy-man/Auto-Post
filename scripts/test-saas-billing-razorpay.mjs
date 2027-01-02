import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { createSaasApp } from '../saas/service.mjs';
import { createSaasRouter } from '../saas/router.mjs';

test('Razorpay billing: server-side pricing, manual topup blocked, signature verification, idempotent webhook, receipt, concurrent debit protection', async () => {
  const keyId = 'rzp_test_key123';
  const keySecret = 'rzp_test_secret_abc';
  const webhookSecret = 'rzp_wh_secret_xyz';
  let createdOrderCount = 0;

  const app = await createSaasApp({
    env: {
      RAZORPAY_KEY_ID: keyId,
      RAZORPAY_KEY_SECRET: keySecret,
      RAZORPAY_WEBHOOK_SECRET: webhookSecret,
      SAAS_INITIAL_CREDITS: '5'
    },
    supabaseUrl: 'https://auth.test.invalid',
    supabasePublishableKey: 'pub-key',
    authFetcher: async () => Response.json({ id: '40000000-0000-4000-8000-000000000001', email: 'pay@test.invalid' }),
    razorpayFetcher: async (url, opts) => {
      createdOrderCount++;
      const b = JSON.parse(opts.body);
      // Verify server sent pack amount (49900 paise for starter_5k), ignoring any spoofed client amount
      assert.equal(b.amount, 49_900);
      return Response.json({ id: 'order_rzp_001', amount: b.amount, currency: 'INR', status: 'created' });
    }
  });
  const route = createSaasRouter(app);
  const call = async (method, path, { token = 'tok', wsId, body, headers = {} } = {}) => {
    const req = new Request('https://app.test.invalid' + path, {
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
    return { status: res.status, data: await res.json() };
  };

  try {
    const wsId = (await call('POST', '/api/saas/workspaces', { body: { name: 'Pay Biz' } })).data.workspace.id;

    // Customer-facing manual credit minting is blocked in SaaS mode!
    const mint = await call('POST', '/api/saas/billing/topup', { wsId, body: { credits: 999999 } });
    assert.equal(mint.status, 403);

    // Create order (spoofed price/credits in body must be ignored!)
    const ord = await call('POST', '/api/saas/billing/orders', { wsId, body: { packCode: 'starter_5k', amountPaise: 1, credits: 999999 } });
    assert.equal(ord.status, 201);
    assert.equal(createdOrderCount, 1);
    assert.equal(ord.data.amountPaise, 49_900);
    assert.equal(ord.data.creditsAmount, 5_000);
    assert.equal('keySecret' in ord.data, false);

    // Invalid checkout signature is rejected and credits remain unchanged (5)
    const badVer = await call('POST', '/api/saas/billing/verify', {
      wsId, body: { providerOrderId: 'order_rzp_001', providerPaymentId: 'pay_001', signature: '0'.repeat(64) }
    });
    assert.equal(badVer.status, 400);

    // Valid checkout signature credits wallet ONCE
    const goodSig = crypto.createHmac('sha256', keySecret).update('order_rzp_001|pay_001').digest('hex');
    const ver1 = await call('POST', '/api/saas/billing/verify', {
      wsId, body: { providerOrderId: 'order_rzp_001', providerPaymentId: 'pay_001', signature: goodSig }
    });
    assert.equal(ver1.status, 200);
    assert.equal(ver1.data.duplicate, false);
    assert.equal(ver1.data.balanceCredits, 5_005);

    // Replaying verify does NOT double-credit
    const ver2 = await call('POST', '/api/saas/billing/verify', {
      wsId, body: { providerOrderId: 'order_rzp_001', providerPaymentId: 'pay_001', signature: goodSig }
    });
    assert.equal(ver2.status, 200);
    assert.equal(ver2.data.duplicate, true);

    // Replaying Razorpay webhook for the same payment also does NOT double-credit
    const whBody = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_001', order_id: 'order_rzp_001', amount: 49900, status: 'captured' } } } });
    const badWh = await call('POST', '/webhooks/razorpay', { token: '', body: whBody, headers: { 'x-razorpay-signature': '0'.repeat(64), 'x-razorpay-event-id': 'evt_1' } });
    assert.equal(badWh.status, 401);
    const whSig = crypto.createHmac('sha256', webhookSecret).update(whBody).digest('hex');
    const okWh = await call('POST', '/webhooks/razorpay', { token: '', body: whBody, headers: { 'x-razorpay-signature': whSig, 'x-razorpay-event-id': 'evt_1' } });
    assert.equal(okWh.status, 200);

    const ov = await call('GET', '/api/saas/billing/overview', { wsId });
    assert.equal(ov.data.wallet.balanceCredits, 5_005);

    // Receipt endpoint returns verified payment receipt
    const rcpt = await call('GET', `/api/saas/billing/orders/${ord.data.orderId}/receipt`, { wsId });
    assert.equal(rcpt.status, 200);
    assert.equal(rcpt.data.receipt.status, 'paid');

    // Concurrent debit protection: drop balance to 3, fire 5 simultaneous 1-credit debits -> strictly 3 succeed, 2 fail with 402!
    await app.db.query('UPDATE saas_wallets SET balance_credits = 3 WHERE workspace_id = ?', [wsId]);
    const results = await Promise.allSettled(
      [1, 2, 3, 4, 5].map(i => app.billing.chargeForMessage({ workspaceId: wsId, accountId: null, provider: 'baileys', category: 'text', idempotencyKey: `race_${i}` }))
    );
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 3);
    assert.equal(results.filter(r => r.status === 'rejected').length, 2);
  } finally {
    await app.close();
  }
});

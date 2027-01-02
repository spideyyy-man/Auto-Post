// Shared workspace credit wallet + Verified Razorpay billing service.
// Never trusts browser-supplied prices, never credits a wallet twice for the same payment,
// never exposes Razorpay secrets, and disables customer-facing manual credit minting in SaaS mode.
import { randomUUID } from 'node:crypto';
import { fail, verifyRazorpaySignature } from './security.mjs';
import { asMs, toDbTime } from './db/index.mjs';
import { requirePermission } from './auth.mjs';

export const CREDIT_PACKS = [
  { code: 'starter_5k', name: 'Starter Pack', credits: 5_000, amountPaise: 49_900, currency: 'INR', description: '5,000 Content OS credits' },
  { code: 'growth_25k', name: 'Growth Pack', credits: 25_000, amountPaise: 199_900, currency: 'INR', description: '25,000 Content OS credits' },
  { code: 'scale_100k', name: 'Scale Pack', credits: 100_000, amountPaise: 699_900, currency: 'INR', description: '100,000 Content OS credits' }
];

const packByCode = code => CREDIT_PACKS.find(p => p.code === code) || null;
const round2 = v => Math.round(Number(v) * 100) / 100;

export function createBillingService({ db, audit, env = process.env, fetcher = fetch, now = Date.now, allowLocalTopup = false }) {
  const getRzpConfig = () => {
    const keyId = String(env?.RAZORPAY_KEY_ID || '').trim();
    const keySecret = String(env?.RAZORPAY_KEY_SECRET || '').trim();
    const webhookSecret = String(env?.RAZORPAY_WEBHOOK_SECRET || '').trim();
    const apiBase = String(env?.RAZORPAY_API_URL || 'https://api.razorpay.com/v1').replace(/\/+$/, '');
    return { keyId, keySecret, webhookSecret, apiBase, configured: Boolean(keyId && keySecret), webhookConfigured: Boolean(webhookSecret) };
  };

  async function priceFor(provider, category) {
    const { rows } = await db.query('SELECT credits FROM saas_credit_pricing WHERE provider = ? AND category = ?', [provider, category]);
    if (rows[0]) return Number(rows[0].credits);
    return provider === 'meta_cloud' ? 2 : 1;
  }

  async function getOverview(ctx) {
    requirePermission(ctx, 'billing:read');
    const wsId = ctx.workspace.id;
    const rzp = getRzpConfig();
    const [{ rows: wRows }, { rows: txRows }, { rows: ordRows }, { rows: priceRows }, { rows: subRows }, { rows: accRows }] = await Promise.all([
      db.query('SELECT * FROM saas_wallets WHERE workspace_id = ?', [wsId]),
      db.query(
        `SELECT t.id, t.account_id AS accountId, a.display_name AS accountName, t.kind, t.provider,
                t.message_category AS messageCategory, t.credits_delta AS creditsDelta,
                t.balance_after AS balanceAfter, t.reference_id AS referenceId, t.detail, t.created_at AS createdAt
         FROM saas_credit_transactions t
         LEFT JOIN saas_whatsapp_accounts a ON a.id = t.account_id
         WHERE t.workspace_id = ?
         ORDER BY t.created_at DESC LIMIT 80`,
        [wsId]
      ),
      db.query(
        `SELECT id, provider_order_id AS providerOrderId, provider_payment_id AS providerPaymentId,
                pack_code AS packCode, credits_amount AS creditsAmount, amount_paise AS amountPaise,
                currency, status, receipt_number AS receiptNumber, failure_reason AS failureReason,
                paid_at AS paidAt, created_at AS createdAt
         FROM saas_payment_orders WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 40`,
        [wsId]
      ),
      db.query('SELECT provider, category, credits, label FROM saas_credit_pricing ORDER BY provider, category'),
      db.query('SELECT plan_code AS planCode, status, seat_limit AS seatLimit, account_limit AS accountLimit, current_period_end AS currentPeriodEnd FROM saas_subscriptions WHERE workspace_id = ?', [wsId]),
      db.query(`SELECT id, display_name AS displayName, allocation_mode AS mode, allocation_percent AS percent, allocation_message_limit AS messageLimit, allocation_credits_used AS creditsUsed, allocation_messages_used AS messagesUsed FROM saas_whatsapp_accounts WHERE workspace_id = ?`, [wsId])
    ]);

    const w = wRows[0] || { balance_credits: 0, allocation_basis_credits: 0, total_credited: 0, total_consumed: 0, currency_note: '' };
    return {
      wallet: {
        balanceCredits: Number(w.balance_credits || 0),
        allocationBasisCredits: Number(w.allocation_basis_credits || 0),
        totalCredited: Number(w.total_credited || 0),
        totalConsumed: Number(w.total_consumed || 0),
        currencyNote: w.currency_note || 'Internal Content OS credits (separate from Meta conversation fees).'
      },
      razorpay: {
        configured: rzp.configured,
        webhookConfigured: rzp.webhookConfigured,
        keyId: rzp.configured ? rzp.keyId : ''
      },
      manualTopupAllowed: Boolean(allowLocalTopup),
      packs: CREDIT_PACKS.map(p => ({ ...p, amountInr: p.amountPaise / 100 })),
      pricing: priceRows.map(p => ({ ...p, credits: Number(p.credits) })),
      subscription: subRows[0] ? {
        planCode: subRows[0].planCode || subRows[0].plancode,
        status: subRows[0].status,
        seatLimit: Number(subRows[0].seatLimit ?? subRows[0].seatlimit ?? 10),
        accountLimit: Number(subRows[0].accountLimit ?? subRows[0].accountlimit ?? 5),
        currentPeriodEnd: asMs(subRows[0].currentPeriodEnd ?? subRows[0].currentperiodend)
      } : null,
      accounts: accRows,
      orders: ordRows.map(o => ({
        ...o,
        amountInr: Number(o.amountPaise ?? o.amountpaise ?? 0) / 100,
        creditsAmount: Number(o.creditsAmount ?? o.creditsamount ?? 0),
        paidAt: asMs(o.paidAt ?? o.paidat),
        createdAt: asMs(o.createdAt ?? o.createdat)
      })),
      transactions: txRows.map(t => ({
        ...t,
        creditsDelta: Number(t.creditsDelta ?? t.creditsdelta ?? 0),
        balanceAfter: Number(t.balanceAfter ?? t.balanceafter ?? 0),
        createdAt: asMs(t.createdAt ?? t.createdat)
      }))
    };
  }

  // Atomic per-message credit charge enforcing wallet balance + account allocation caps.
  async function chargeForMessage({ workspaceId, accountId, provider, category, idempotencyKey, referenceId = '' }) {
    const cost = await priceFor(provider, category);
    const txKey = `debit:${idempotencyKey}`;
    return db.tx(async txDb => {
      const { rows: prior } = await txDb.query('SELECT credits_delta FROM saas_credit_transactions WHERE idempotency_key = ?', [txKey]);
      if (prior[0]) return { duplicate: true, charged: Math.abs(Number(prior[0].credits_delta || 0)), txKey };

      const { rows: wRows } = await txDb.query('SELECT * FROM saas_wallets WHERE workspace_id = ?', [workspaceId]);
      const wallet = wRows[0];
      if (!wallet) fail('Workspace wallet not found.', 404);
      const balance = Number(wallet.balance_credits || 0);
      if (balance < cost) {
        await audit.log({ workspaceId, eventType: 'credit_limit_hit', resourceType: 'wallet', resourceId: workspaceId, summary: `Insufficient credits (${balance} < ${cost}) for ${provider}/${category}.` }, txDb);
        fail(`Insufficient workspace credits (${balance} left, need ${cost}). Purchase credits in Billing.`, 402);
      }

      const { rows: accRows } = await txDb.query('SELECT * FROM saas_whatsapp_accounts WHERE id = ? AND workspace_id = ?', [accountId, workspaceId]);
      const acc = accRows[0];
      if (acc) {
        if (acc.allocation_mode === 'percentage') {
          const basis = Number(wallet.allocation_basis_credits || balance);
          const allowance = Math.floor(basis * (Number(acc.allocation_percent || 0) / 100));
          const used = Number(acc.allocation_credits_used || 0);
          if (used + cost > allowance) {
            await audit.log({ workspaceId, eventType: 'credit_limit_hit', resourceType: 'whatsapp_account', resourceId: accountId, summary: `Percentage allocation exhausted for ${acc.display_name}.` }, txDb);
            fail(`Account percentage allocation exhausted (${used}/${allowance} credits used).`, 402);
          }
        } else if (acc.allocation_mode === 'message_count') {
          const usedMsgs = Number(acc.allocation_messages_used || 0);
          const limitMsgs = Number(acc.allocation_message_limit || 0);
          if (usedMsgs + 1 > limitMsgs) {
            await audit.log({ workspaceId, eventType: 'credit_limit_hit', resourceType: 'whatsapp_account', resourceId: accountId, summary: `Message count limit exhausted for ${acc.display_name}.` }, txDb);
            fail(`Account message limit reached (${usedMsgs}/${limitMsgs}).`, 402);
          }
        }
      }

      const nextBal = balance - cost;
      const tsDb = toDbTime(txDb, now());
      await txDb.query(
        'UPDATE saas_wallets SET balance_credits = ?, total_consumed = total_consumed + ?, updated_at = ? WHERE workspace_id = ?',
        [nextBal, cost, tsDb, workspaceId]
      );
      if (acc) {
        await txDb.query(
          'UPDATE saas_whatsapp_accounts SET allocation_credits_used = allocation_credits_used + ?, allocation_messages_used = allocation_messages_used + 1, updated_at = ? WHERE id = ?',
          [cost, tsDb, accountId]
        );
      }
      await txDb.query(
        `INSERT INTO saas_credit_transactions(id, workspace_id, account_id, idempotency_key, kind, provider, message_category, credits_delta, message_count_delta, balance_after, reference_id, detail, created_at)
         VALUES (?, ?, ?, ?, 'debit', ?, ?, ?, 1, ?, ?, ?, ?)`,
        ['tx_' + randomUUID().replace(/-/g, '').slice(0, 16), workspaceId, accountId, txKey, provider, category, -cost, nextBal, String(referenceId || ''), `Charged ${cost} credit(s) for ${category}`, tsDb]
      );
      return { duplicate: false, charged: cost, txKey, balanceAfter: nextBal };
    }, { workspaceId });
  }

  async function refundMessageCharge({ workspaceId, accountId, idempotencyKey, credits, reason = 'Send failed' }) {
    const amount = Number(credits || 0);
    if (amount <= 0) return { refunded: 0 };
    const refundKey = `refund:${idempotencyKey}`;
    return db.tx(async txDb => {
      const { rows: prior } = await txDb.query('SELECT id FROM saas_credit_transactions WHERE idempotency_key = ?', [refundKey]);
      if (prior[0]) return { duplicate: true, refunded: 0 };
      const { rows: wRows } = await txDb.query('SELECT balance_credits FROM saas_wallets WHERE workspace_id = ?', [workspaceId]);
      if (!wRows[0]) return { refunded: 0 };
      const nextBal = Number(wRows[0].balance_credits || 0) + amount;
      const tsDb = toDbTime(txDb, now());
      const maxFn = txDb.dialect === 'postgres' ? 'greatest' : 'MAX';
      await txDb.query(
        `UPDATE saas_wallets SET balance_credits = ?, total_consumed = ${maxFn}(0, total_consumed - ?), updated_at = ? WHERE workspace_id = ?`,
        [nextBal, amount, tsDb, workspaceId]
      );
      if (accountId) {
        await txDb.query(
          `UPDATE saas_whatsapp_accounts SET allocation_credits_used = ${maxFn}(0, allocation_credits_used - ?), allocation_messages_used = ${maxFn}(0, allocation_messages_used - 1), updated_at = ? WHERE id = ?`,
          [amount, tsDb, accountId]
        );
      }
      await txDb.query(
        `INSERT INTO saas_credit_transactions(id, workspace_id, account_id, idempotency_key, kind, credits_delta, message_count_delta, balance_after, detail, created_at)
         VALUES (?, ?, ?, ?, 'refund', ?, -1, ?, ?, ?)`,
        ['tx_' + randomUUID().replace(/-/g, '').slice(0, 16), workspaceId, accountId || null, refundKey, amount, nextBal, String(reason).slice(0, 300), tsDb]
      );
      return { refunded: amount, balanceAfter: nextBal };
    }, { workspaceId });
  }

  async function setAccountAllocation(ctx, accountId, { mode, percent = 0, messageLimit = 0 } = {}) {
    requirePermission(ctx, 'billing:manage');
    if (!['percentage', 'message_count', 'shared'].includes(mode)) fail('Invalid allocation mode.');
    const wsId = ctx.workspace.id;
    let cleanPct = 0, cleanMsg = 0;
    if (mode === 'percentage') {
      cleanPct = round2(percent);
      if (!Number.isFinite(cleanPct) || cleanPct < 0 || cleanPct > 100) fail('Percentage must be 0 to 100.');
      const { rows } = await db.query(
        `SELECT coalesce(sum(allocation_percent), 0) AS total FROM saas_whatsapp_accounts WHERE workspace_id = ? AND allocation_mode = 'percentage' AND id <> ?`,
        [wsId, accountId]
      );
      if (round2(Number(rows[0]?.total || 0) + cleanPct) > 100.0001) fail('Total percentage allocation cannot exceed 100%.', 409);
    } else if (mode === 'message_count') {
      cleanMsg = Number(messageLimit);
      if (!Number.isInteger(cleanMsg) || cleanMsg < 0) fail('Message limit must be a non-negative integer.');
    }
    const { rowCount } = await db.query(
      'UPDATE saas_whatsapp_accounts SET allocation_mode = ?, allocation_percent = ?, allocation_message_limit = ?, updated_at = ? WHERE id = ? AND workspace_id = ?',
      [mode, cleanPct, cleanMsg, toDbTime(db, now()), accountId, wsId]
    );
    if (!rowCount) fail('WhatsApp account not found.', 404);
    await audit.log({ workspaceId: wsId, actorUserId: ctx.user.id, eventType: 'allocation_updated', resourceType: 'whatsapp_account', resourceId: accountId, summary: `Updated credit allocation mode to ${mode}.` });
    return getOverview(ctx);
  }

  // Server-created Razorpay Order (NEVER accepts price/credits from client!).
  async function createRazorpayOrder(ctx, { packCode } = {}) {
    requirePermission(ctx, 'billing:manage');
    const pack = packByCode(String(packCode || ''));
    if (!pack) fail('Select a valid credit pack.');
    const rzp = getRzpConfig();
    if (!rzp.configured) {
      fail('Razorpay billing is not configured on this server (missing RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET).', 503);
    }

    const receiptNumber = `COS-${Date.now()}-${randomUUID().slice(0, 6).toUpperCase()}`;
    const auth = Buffer.from(`${rzp.keyId}:${rzp.keySecret}`).toString('base64');
    const res = await fetcher(`${rzp.apiBase}/orders`, {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Basic ${auth}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        amount: pack.amountPaise,
        currency: pack.currency,
        receipt: receiptNumber,
        notes: { workspaceId: ctx.workspace.id, packCode: pack.code, credits: String(pack.credits) }
      })
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.id) fail(json?.error?.description || 'Could not create Razorpay payment order.', 502);

    const id = 'ord_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const tsDb = toDbTime(db, now());
    await db.query(
      `INSERT INTO saas_payment_orders(id, workspace_id, user_id, provider, provider_order_id, pack_code, credits_amount, amount_paise, currency, status, receipt_number, created_at, updated_at)
       VALUES (?, ?, ?, 'razorpay', ?, ?, ?, ?, ?, 'created', ?, ?, ?)`,
      [id, ctx.workspace.id, ctx.user.id, String(json.id), pack.code, pack.credits, pack.amountPaise, pack.currency, receiptNumber, tsDb, tsDb]
    );
    await audit.log({ workspaceId: ctx.workspace.id, actorUserId: ctx.user.id, eventType: 'payment_order_created', resourceType: 'payment_order', resourceId: id, summary: `Created Razorpay order ${receiptNumber} for ${pack.name}.` });
    return {
      orderId: id,
      providerOrderId: String(json.id),
      keyId: rzp.keyId,
      amountPaise: pack.amountPaise,
      amountInr: pack.amountPaise / 100,
      currency: pack.currency,
      packCode: pack.code,
      creditsAmount: pack.credits,
      receiptNumber
    };
  }

  // Shared idempotent settlement used by both /verify and /webhooks/razorpay.
  async function settlePaidOrder({ providerOrderId, providerPaymentId, source = 'verify' }) {
    if (!providerOrderId || !providerPaymentId) fail('Order ID and Payment ID are required.');
    const txKey = `rzp_pay:${providerPaymentId}`;

    return db.tx(async txDb => {
      const { rows: ordRows } = await txDb.query('SELECT * FROM saas_payment_orders WHERE provider_order_id = ?', [providerOrderId]);
      const order = ordRows[0];
      if (!order) fail('Payment order not found.', 404);
      if (order.status === 'paid') return { duplicate: true, order, balanceCredits: null };

      const { rows: priorTx } = await txDb.query('SELECT balance_after FROM saas_credit_transactions WHERE idempotency_key = ?', [txKey]);
      if (priorTx[0]) return { duplicate: true, order, balanceCredits: Number(priorTx[0].balance_after) };

      const { rows: wRows } = await txDb.query('SELECT balance_credits, allocation_basis_credits FROM saas_wallets WHERE workspace_id = ?', [order.workspace_id]);
      if (!wRows[0]) fail('Workspace wallet not found.', 404);
      const credits = Number(order.credits_amount);
      const nextBal = Number(wRows[0].balance_credits || 0) + credits;
      const nextBasis = Number(wRows[0].allocation_basis_credits || 0) + credits;
      const tsDb = toDbTime(txDb, now());

      await txDb.query(
        `UPDATE saas_payment_orders SET status = 'paid', provider_payment_id = ?, paid_at = ?, updated_at = ? WHERE id = ?`,
        [providerPaymentId, tsDb, tsDb, order.id]
      );
      await txDb.query(
        `UPDATE saas_wallets SET balance_credits = ?, allocation_basis_credits = ?, total_credited = total_credited + ?, updated_at = ? WHERE workspace_id = ?`,
        [nextBal, nextBasis, credits, tsDb, order.workspace_id]
      );
      await txDb.query(
        `INSERT INTO saas_credit_transactions(id, workspace_id, account_id, idempotency_key, kind, credits_delta, message_count_delta, balance_after, reference_id, detail, created_at)
         VALUES (?, ?, NULL, ?, 'purchase', ?, 0, ?, ?, ?, ?)`,
        ['tx_' + randomUUID().replace(/-/g, '').slice(0, 16), order.workspace_id, txKey, credits, nextBal, order.id, `Verified Razorpay purchase (${order.receipt_number}, via ${source})`, tsDb]
      );
      await audit.log({
        workspaceId: order.workspace_id,
        eventType: 'payment_verified',
        resourceType: 'payment_order',
        resourceId: order.id,
        summary: `Credited ${credits.toLocaleString()} credits after verified Razorpay payment (${order.receipt_number}).`
      }, txDb);
      return { duplicate: false, order: { ...order, status: 'paid', provider_payment_id: providerPaymentId }, balanceCredits: nextBal };
    });
  }

  async function verifyCheckoutPayment(ctx, { providerOrderId, providerPaymentId, signature } = {}) {
    requirePermission(ctx, 'billing:manage');
    const rzp = getRzpConfig();
    if (!rzp.keySecret) fail('Razorpay secret is not configured.', 503);
    const { rows } = await db.query('SELECT workspace_id FROM saas_payment_orders WHERE provider_order_id = ?', [providerOrderId]);
    if (!rows[0] || rows[0].workspace_id !== ctx.workspace.id) fail('Payment order not found.', 404);
    const valid = verifyRazorpaySignature(`${providerOrderId}|${providerPaymentId}`, signature, rzp.keySecret);
    if (!valid) {
      await audit.log({ workspaceId: ctx.workspace.id, actorUserId: ctx.user.id, eventType: 'payment_signature_rejected', resourceType: 'payment_order', resourceId: providerOrderId, summary: 'Rejected invalid Razorpay payment signature.' });
      fail('Payment signature verification failed.', 400);
    }
    const settled = await settlePaidOrder({ providerOrderId, providerPaymentId, source: 'checkout_verify' });
    return { ok: true, duplicate: settled.duplicate, balanceCredits: settled.balanceCredits, overview: await getOverview(ctx) };
  }

  async function handleRazorpayWebhook({ rawBody, headers }) {
    const rzp = getRzpConfig();
    if (!rzp.webhookSecret) return Response.json({ error: 'Webhook secret not configured' }, { status: 503 });
    const sig = headers.get('x-razorpay-signature') || '';
    if (!verifyRazorpaySignature(rawBody, sig, rzp.webhookSecret)) {
      return Response.json({ error: 'Invalid webhook signature' }, { status: 401 });
    }
    let body;
    try { body = JSON.parse(rawBody.toString('utf8')); } catch { return Response.json({ error: 'Invalid JSON' }, { status: 400 }); }

    const eventType = String(body.event || '');
    const payment = body.payload?.payment?.entity || {};
    const orderEntity = body.payload?.order?.entity || {};
    const orderId = String(payment.order_id || orderEntity.id || '');
    const paymentId = String(payment.id || '');
    const eventId = String(headers.get('x-razorpay-event-id') || `${eventType}:${orderId}:${paymentId}`);

    const { rows: dup } = await db.query('SELECT id FROM saas_payment_events WHERE event_id = ?', [eventId]);
    if (dup.length) return Response.json({ ok: true, duplicate: true });

    const { rows: ordRows } = orderId ? await db.query('SELECT * FROM saas_payment_orders WHERE provider_order_id = ?', [orderId]) : { rows: [] };
    const wsId = ordRows[0]?.workspace_id || null;
    await db.query(
      `INSERT INTO saas_payment_events(id, workspace_id, provider, event_id, event_type, order_id, payment_id, status, payload_summary_json, received_at)
       VALUES (?, ?, 'razorpay', ?, ?, ?, ?, 'processed', ?, ?)`,
      ['pev_' + randomUUID().replace(/-/g, '').slice(0, 16), wsId, eventId, eventType, orderId, paymentId, JSON.stringify({ amount: payment.amount || orderEntity.amount || 0, status: payment.status || '' }), toDbTime(db, now())]
    );

    if ((eventType === 'payment.captured' || eventType === 'order.paid') && orderId && paymentId) {
      await settlePaidOrder({ providerOrderId: orderId, providerPaymentId: paymentId, source: 'webhook' });
    } else if (eventType === 'payment.failed' && ordRows[0] && ordRows[0].status === 'created') {
      await db.query(`UPDATE saas_payment_orders SET status = 'failed', failure_reason = ?, updated_at = ? WHERE id = ?`, [String(payment.error_description || 'Payment failed').slice(0, 300), toDbTime(db, now()), ordRows[0].id]);
    } else if (eventType === 'refund.processed' && ordRows[0] && ordRows[0].status === 'paid') {
      await db.query(`UPDATE saas_payment_orders SET status = 'refunded', updated_at = ? WHERE id = ?`, [toDbTime(db, now()), ordRows[0].id]);
    }

    return Response.json({ ok: true, eventType });
  }

  async function getReceipt(ctx, orderId) {
    requirePermission(ctx, 'billing:read');
    const { rows } = await db.query('SELECT * FROM saas_payment_orders WHERE id = ? AND workspace_id = ?', [orderId, ctx.workspace.id]);
    const o = rows[0];
    if (!o) fail('Receipt not found.', 404);
    return {
      receipt: {
        receiptNumber: o.receipt_number,
        workspaceId: o.workspace_id,
        workspaceName: ctx.workspace.name,
        packCode: o.pack_code,
        creditsAmount: Number(o.credits_amount),
        amountPaise: Number(o.amount_paise),
        amountInr: Number(o.amount_paise) / 100,
        currency: o.currency,
        status: o.status,
        provider: o.provider,
        providerOrderId: o.provider_order_id,
        providerPaymentId: o.provider_payment_id || '',
        paidAt: asMs(o.paid_at),
        createdAt: asMs(o.created_at)
      }
    };
  }

  // Reusable atomic usage debit for LinkedIn, AI Content Studio, cross-platform automations, etc.
  // Never touches WhatsApp account_id FK unless a valid WhatsApp accountId is explicitly passed.
  async function chargeUsage({ workspaceId, accountId = null, provider, category, idempotencyKey, referenceId = '', detail = '' }) {
    const cost = await priceFor(provider, category);
    const txKey = `debit:${idempotencyKey}`;
    return db.tx(async txDb => {
      const { rows: prior } = await txDb.query('SELECT credits_delta FROM saas_credit_transactions WHERE idempotency_key = ?', [txKey]);
      if (prior[0]) return { duplicate: true, charged: Math.abs(Number(prior[0].credits_delta || 0)), txKey };
      if (cost <= 0) return { duplicate: false, charged: 0, txKey };

      const { rows: wRows } = await txDb.query('SELECT * FROM saas_wallets WHERE workspace_id = ?', [workspaceId]);
      const wallet = wRows[0];
      if (!wallet) fail('Workspace wallet not found.', 404);
      const balance = Number(wallet.balance_credits || 0);
      if (balance < cost) {
        await audit.log({ workspaceId, eventType: 'credit_limit_hit', resourceType: 'wallet', resourceId: workspaceId, summary: `Insufficient credits (${balance} < ${cost}) for ${provider}/${category}.` }, txDb);
        fail(`Insufficient workspace credits (${balance} left, need ${cost}). Purchase credits in Billing.`, 402);
      }

      const nextBal = balance - cost;
      const tsDb = toDbTime(txDb, now());
      await txDb.query(
        'UPDATE saas_wallets SET balance_credits = ?, total_consumed = total_consumed + ?, updated_at = ? WHERE workspace_id = ?',
        [nextBal, cost, tsDb, workspaceId]
      );
      await txDb.query(
        `INSERT INTO saas_credit_transactions(id, workspace_id, account_id, idempotency_key, kind, provider, message_category, credits_delta, message_count_delta, balance_after, reference_id, detail, created_at)
         VALUES (?, ?, ?, ?, 'debit', ?, ?, ?, 0, ?, ?, ?, ?)`,
        ['tx_' + randomUUID().replace(/-/g, '').slice(0, 16), workspaceId, accountId || null, txKey, provider, category, -cost, nextBal, String(referenceId || ''), String(detail || `Charged ${cost} credit(s) for ${provider}/${category}`).slice(0, 300), tsDb]
      );
      return { duplicate: false, charged: cost, txKey, balanceAfter: nextBal };
    }, { workspaceId });
  }

  async function refundUsage({ workspaceId, idempotencyKey, credits, reason = 'Usage refunded' }) {
    const amount = Number(credits || 0);
    if (amount <= 0) return { refunded: 0 };
    const refundKey = `refund:${idempotencyKey}`;
    return db.tx(async txDb => {
      const { rows: prior } = await txDb.query('SELECT id FROM saas_credit_transactions WHERE idempotency_key = ?', [refundKey]);
      if (prior[0]) return { duplicate: true, refunded: 0 };
      const { rows: wRows } = await txDb.query('SELECT balance_credits FROM saas_wallets WHERE workspace_id = ?', [workspaceId]);
      if (!wRows[0]) return { refunded: 0 };
      const nextBal = Number(wRows[0].balance_credits || 0) + amount;
      const tsDb = toDbTime(txDb, now());
      const maxFn = txDb.dialect === 'postgres' ? 'greatest' : 'MAX';
      await txDb.query(
        `UPDATE saas_wallets SET balance_credits = ?, total_consumed = ${maxFn}(0, total_consumed - ?), updated_at = ? WHERE workspace_id = ?`,
        [nextBal, amount, tsDb, workspaceId]
      );
      await txDb.query(
        `INSERT INTO saas_credit_transactions(id, workspace_id, account_id, idempotency_key, kind, credits_delta, message_count_delta, balance_after, detail, created_at)
         VALUES (?, ?, NULL, ?, 'refund', ?, 0, ?, ?, ?)`,
        ['tx_' + randomUUID().replace(/-/g, '').slice(0, 16), workspaceId, refundKey, amount, nextBal, String(reason).slice(0, 300), tsDb]
      );
      return { refunded: amount, balanceAfter: nextBal };
    }, { workspaceId });
  }

  async function getUsageBreakdown(ctx) {
    requirePermission(ctx, 'billing:read');
    const wsId = ctx.workspace.id;
    const { rows } = await db.query(
      `SELECT provider, kind, credits_delta FROM saas_credit_transactions WHERE workspace_id = ? AND kind IN ('debit', 'refund')`,
      [wsId]
    );
    const byProvider = {};
    for (const r of rows) {
      const key = r.provider || 'other';
      const cur = byProvider[key] || 0;
      const delta = Number(r.credits_delta || 0);
      byProvider[key] = cur + (delta < 0 ? Math.abs(delta) : -delta);
    }
    return {
      byProvider: Object.entries(byProvider).map(([provider, credits]) => ({ provider, credits: Math.max(0, credits) }))
    };
  }

  // Strictly block customer-facing manual credit minting in SaaS mode.
  async function manualTopup(ctx, { credits, note = '' } = {}) {
    if (!allowLocalTopup) {
      fail('Manual credit top-ups are disabled in SaaS mode. Purchase credits via Razorpay checkout or contact a platform administrator.', 403);
    }
    requirePermission(ctx, 'billing:manage');
    const amount = Number(credits);
    if (!Number.isInteger(amount) || amount <= 0) fail('Enter a positive integer credit amount.');
    return db.tx(async txDb => {
      const { rows } = await txDb.query('SELECT balance_credits, allocation_basis_credits FROM saas_wallets WHERE workspace_id = ?', [ctx.workspace.id]);
      const nextBal = Number(rows[0]?.balance_credits || 0) + amount;
      const nextBasis = Number(rows[0]?.allocation_basis_credits || 0) + amount;
      const tsDb = toDbTime(txDb, now());
      await txDb.query('UPDATE saas_wallets SET balance_credits = ?, allocation_basis_credits = ?, total_credited = total_credited + ?, updated_at = ? WHERE workspace_id = ?', [nextBal, nextBasis, amount, tsDb, ctx.workspace.id]);
      const txId = 'tx_' + randomUUID().replace(/-/g, '').slice(0, 16);
      await txDb.query(
        `INSERT INTO saas_credit_transactions(id, workspace_id, account_id, idempotency_key, kind, credits_delta, message_count_delta, balance_after, actor_user_id, detail, created_at)
         VALUES (?, ?, NULL, ?, 'topup', ?, 0, ?, ?, ?, ?)`,
        [txId, ctx.workspace.id, 'local:' + txId, amount, nextBal, ctx.user.id, String(note || 'Local mode credit adjustment'), tsDb]
      );
      return getOverview(ctx);
    });
  }

  return {
    getOverview,
    priceFor,
    chargeForMessage,
    refundMessageCharge,
    chargeUsage,
    refundUsage,
    getUsageBreakdown,
    setAccountAllocation,
    createRazorpayOrder,
    verifyCheckoutPayment,
    handleRazorpayWebhook,
    getReceipt,
    manualTopup
  };
}

// Shared agency credit wallet with atomic SQLite transactions, idempotency, category/provider pricing,
// and independent per-account allocation modes (percentage, message_count, shared).
// Never mints credits during reallocation and never allows balance_credits < 0.
import { randomUUID } from 'node:crypto';
import { DEFAULT_WORKSPACE_ID } from './db.mjs';

const fail = (message, code = 400) => {
  throw Object.assign(Error(message), { code });
};

const round2 = v => Math.round(Number(v) * 100) / 100;

export function createCreditManager({ db, tx, logActivity, now = Date.now }) {
  function getPricing() {
    return db.prepare(
      'SELECT provider, category, credits, label, updated_at AS updatedAt FROM credit_pricing ORDER BY provider, category'
    ).all();
  }

  function priceFor(provider, category) {
    const row = db.prepare('SELECT credits FROM credit_pricing WHERE provider = ? AND category = ?').get(provider, category);
    if (row) return Number(row.credits);
    const fallback = provider === 'meta_cloud' ? 2 : 1;
    return fallback;
  }

  function setPricing(provider, category, credits) {
    if (!['baileys', 'meta_cloud'].includes(provider)) fail('Provider must be baileys or meta_cloud.');
    const num = Number(credits);
    if (!Number.isInteger(num) || num < 0 || num > 10000) fail('Credits per message must be a whole number between 0 and 10,000.');
    const existing = db.prepare('SELECT label FROM credit_pricing WHERE provider = ? AND category = ?').get(provider, category);
    if (!existing) fail('Unknown pricing category for this provider.', 404);
    const ts = now();
    db.prepare('UPDATE credit_pricing SET credits = ?, updated_at = ? WHERE provider = ? AND category = ?')
      .run(num, ts, provider, category);
    logActivity({
      workspaceId: DEFAULT_WORKSPACE_ID,
      eventType: 'pricing_updated',
      actor: 'admin',
      summary: `Updated credit cost for ${provider} / ${category} to ${num} credit(s).`,
      metadata: { provider, category, credits: num }
    });
    return getPricing();
  }

  function getWalletRow(workspaceId = DEFAULT_WORKSPACE_ID) {
    const row = db.prepare('SELECT * FROM wallets WHERE workspace_id = ?').get(workspaceId);
    if (!row) fail('Agency wallet not found.', 404);
    return row;
  }

  function computeAccountAllocation(accountRow, walletInput) {
    const wallet = walletInput || getWalletRow(accountRow.workspace_id);
    const balance = Number(wallet.balanceCredits ?? wallet.balance_credits ?? 0);
    const basis = Number(wallet.allocationBasisCredits ?? wallet.allocation_basis_credits ?? 0);
    const mode = accountRow.allocation_mode;
    const creditsUsed = Number(accountRow.allocation_credits_used || 0);
    const messagesUsed = Number(accountRow.allocation_messages_used || 0);
    const percent = round2(accountRow.allocation_percent || 0);
    const messageLimit = Number(accountRow.allocation_message_limit || 0);

    let allowanceCredits = null;
    let remainingCredits = balance;
    let remainingMessages = null;
    let utilizationPct = 0;

    if (mode === 'percentage') {
      allowanceCredits = Math.floor(basis * (percent / 100));
      const remainingByAllocation = Math.max(0, allowanceCredits - creditsUsed);
      remainingCredits = Math.min(balance, remainingByAllocation);
      utilizationPct = allowanceCredits > 0 ? Math.min(100, Math.round((creditsUsed / allowanceCredits) * 100)) : 100;
    } else if (mode === 'message_count') {
      remainingMessages = Math.max(0, messageLimit - messagesUsed);
      remainingCredits = balance;
      utilizationPct = messageLimit > 0 ? Math.min(100, Math.round((messagesUsed / messageLimit) * 100)) : 100;
    } else {
      allowanceCredits = balance;
      remainingCredits = balance;
      utilizationPct = basis > 0 ? Math.min(100, Math.round((creditsUsed / basis) * 100)) : 0;
    }

    let warningState = 'ok';
    if (balance <= 0 || (mode === 'percentage' && remainingCredits <= 0) || (mode === 'message_count' && remainingMessages <= 0)) {
      warningState = 'exhausted';
    } else if (utilizationPct >= 85 || (basis > 0 && balance <= Math.floor(basis * 0.1))) {
      warningState = 'low';
    }

    return {
      mode,
      percent,
      messageLimit,
      allowanceCredits,
      creditsUsed,
      messagesUsed,
      remainingCredits,
      remainingMessages,
      utilizationPct,
      warningState,
      cycleStartedAt: accountRow.allocation_cycle_started_at
    };
  }

  function getWallet(workspaceId = DEFAULT_WORKSPACE_ID, { txLimit = 50 } = {}) {
    const row = getWalletRow(workspaceId);
    const totalPercentRow = db.prepare(
      `SELECT COALESCE(SUM(allocation_percent), 0) AS total
       FROM whatsapp_accounts WHERE workspace_id = ? AND allocation_mode = 'percentage'`
    ).get(workspaceId);
    const totalPercentAllocated = round2(totalPercentRow?.total || 0);
    const limit = Math.max(1, Math.min(200, Number(txLimit) || 50));
    const transactions = db.prepare(
      `SELECT t.id, t.account_id AS accountId, a.display_name AS accountName, t.idempotency_key AS idempotencyKey,
              t.kind, t.provider, t.message_category AS messageCategory, t.credits_delta AS creditsDelta,
              t.message_count_delta AS messageCountDelta, t.balance_after AS balanceAfter,
              t.meta_billing_note AS metaBillingNote, t.reference_id AS referenceId, t.detail,
              t.created_at AS createdAt
       FROM credit_transactions t
       LEFT JOIN whatsapp_accounts a ON a.id = t.account_id
       WHERE t.workspace_id = ?
       ORDER BY t.created_at DESC, t.rowid DESC
       LIMIT ?`
    ).all(workspaceId, limit);

    return {
      workspaceId: row.workspace_id,
      balanceCredits: Number(row.balance_credits),
      allocationBasisCredits: Number(row.allocation_basis_credits),
      totalCredited: Number(row.total_credited),
      totalConsumed: Number(row.total_consumed),
      totalPercentAllocated,
      unallocatedPercent: round2(Math.max(0, 100 - totalPercentAllocated)),
      currencyNote: row.currency_note,
      updatedAt: row.updated_at,
      pricing: getPricing(),
      transactions
    };
  }

  function topUp(workspaceId = DEFAULT_WORKSPACE_ID, { credits, updateBasis = true, note = '', idempotencyKey } = {}) {
    const amount = Number(credits);
    if (!Number.isInteger(amount) || amount <= 0 || amount > 100_000_000) {
      fail('Enter a positive whole number of credits to add.');
    }
    const key = typeof idempotencyKey === 'string' && idempotencyKey.trim()
      ? 'topup:' + idempotencyKey.trim().slice(0, 100)
      : 'topup:' + randomUUID();

    return tx(() => {
      const prior = db.prepare('SELECT balance_after FROM credit_transactions WHERE idempotency_key = ?').get(key);
      if (prior) return { duplicate: true, wallet: getWallet(workspaceId) };
      const w = getWalletRow(workspaceId);
      const ts = now();
      const newBalance = Number(w.balance_credits) + amount;
      const newBasis = updateBasis ? Number(w.allocation_basis_credits) + amount : Number(w.allocation_basis_credits);
      db.prepare(
        `UPDATE wallets SET balance_credits = ?, allocation_basis_credits = ?, total_credited = total_credited + ?, updated_at = ?
         WHERE workspace_id = ?`
      ).run(newBalance, newBasis, amount, ts, workspaceId);
      db.prepare(
        `INSERT INTO credit_transactions(id, workspace_id, account_id, idempotency_key, kind, credits_delta, message_count_delta, balance_after, detail, created_at)
         VALUES (?, ?, NULL, ?, 'topup', ?, 0, ?, ?, ?)`
      ).run(randomUUID(), workspaceId, key, amount, newBalance, String(note || 'Agency wallet top-up').slice(0, 300), ts);
      logActivity({
        workspaceId,
        eventType: 'wallet_topup',
        actor: 'admin',
        summary: `Added ${amount.toLocaleString()} credits to shared agency wallet (balance: ${newBalance.toLocaleString()}).`,
        metadata: { amount, updateBasis: Boolean(updateBasis), balanceAfter: newBalance }
      });
      return { duplicate: false, wallet: getWallet(workspaceId) };
    });
  }

  function setAllocationBasis(workspaceId = DEFAULT_WORKSPACE_ID, { basisCredits, note = '' } = {}) {
    const basis = Number(basisCredits);
    if (!Number.isInteger(basis) || basis < 0 || basis > 100_000_000) {
      fail('Allocation basis must be a non-negative whole number.');
    }
    return tx(() => {
      const w = getWalletRow(workspaceId);
      const ts = now();
      db.prepare('UPDATE wallets SET allocation_basis_credits = ?, updated_at = ? WHERE workspace_id = ?')
        .run(basis, ts, workspaceId);
      logActivity({
        workspaceId,
        eventType: 'allocation_updated',
        actor: 'admin',
        summary: `Updated percentage allocation basis from ${Number(w.allocation_basis_credits).toLocaleString()} to ${basis.toLocaleString()} credits.`,
        metadata: { previousBasis: Number(w.allocation_basis_credits), basisCredits: basis, note: String(note || '').slice(0, 200) }
      });
      return getWallet(workspaceId);
    });
  }

  function setAccountAllocation(workspaceId = DEFAULT_WORKSPACE_ID, accountId, { mode, percent = 0, messageLimit = 0, resetCycle = false } = {}) {
    if (!['percentage', 'message_count', 'shared'].includes(mode)) {
      fail('Allocation mode must be percentage, message_count, or shared.');
    }
    return tx(() => {
      const account = db.prepare('SELECT * FROM whatsapp_accounts WHERE id = ? AND workspace_id = ?').get(accountId, workspaceId);
      if (!account) fail('WhatsApp account not found.', 404);

      let cleanPercent = 0;
      let cleanMsgLimit = 0;

      if (mode === 'percentage') {
        const p = Number(percent);
        if (!Number.isFinite(p) || p < 0 || p > 100) fail('Percentage must be between 0 and 100.');
        cleanPercent = round2(p);
        const others = db.prepare(
          `SELECT COALESCE(SUM(allocation_percent), 0) AS total
           FROM whatsapp_accounts WHERE workspace_id = ? AND allocation_mode = 'percentage' AND id <> ?`
        ).get(workspaceId, accountId).total;
        if (round2(others + cleanPercent) > 100.0001) {
          fail(`Total percentage allocation cannot exceed 100% (other accounts use ${round2(others)}%).`, 409);
        }
      } else if (mode === 'message_count') {
        const m = Number(messageLimit);
        if (!Number.isInteger(m) || m < 0 || m > 100_000_000) fail('Message limit must be a non-negative whole number.');
        cleanMsgLimit = m;
      }

      const ts = now();
      if (resetCycle) {
        db.prepare(
          `UPDATE whatsapp_accounts
           SET allocation_mode = ?, allocation_percent = ?, allocation_message_limit = ?,
               allocation_credits_used = 0, allocation_messages_used = 0, allocation_cycle_started_at = ?, updated_at = ?
           WHERE id = ? AND workspace_id = ?`
        ).run(mode, cleanPercent, cleanMsgLimit, ts, ts, accountId, workspaceId);
      } else {
        db.prepare(
          `UPDATE whatsapp_accounts
           SET allocation_mode = ?, allocation_percent = ?, allocation_message_limit = ?, updated_at = ?
           WHERE id = ? AND workspace_id = ?`
        ).run(mode, cleanPercent, cleanMsgLimit, ts, accountId, workspaceId);
      }

      const updated = db.prepare('SELECT * FROM whatsapp_accounts WHERE id = ?').get(accountId);
      const wallet = getWalletRow(workspaceId);
      logActivity({
        workspaceId,
        accountId,
        eventType: 'allocation_updated',
        actor: 'admin',
        summary: `Updated allocation for ${account.display_name} to ${mode}` +
          (mode === 'percentage' ? ` (${cleanPercent}%)` : mode === 'message_count' ? ` (${cleanMsgLimit.toLocaleString()} messages)` : ' (shared wallet pool)') +
          (resetCycle ? ' and reset usage cycle.' : '.'),
        metadata: { mode, percent: cleanPercent, messageLimit: cleanMsgLimit, resetCycle: Boolean(resetCycle) }
      });
      return computeAccountAllocation(updated, wallet);
    });
  }

  function reallocateUnused(workspaceId = DEFAULT_WORKSPACE_ID, { fromAccountId, toAccountId, amount, unit } = {}) {
    if (!fromAccountId || !toAccountId || fromAccountId === toAccountId) {
      fail('Choose two different accounts to reallocate unused capacity.');
    }
    if (!['percent', 'messages'].includes(unit)) fail('Unit must be percent or messages.');
    const qty = Number(amount);
    if (!Number.isFinite(qty) || qty <= 0) fail('Enter a positive amount to reallocate.');

    return tx(() => {
      const from = db.prepare('SELECT * FROM whatsapp_accounts WHERE id = ? AND workspace_id = ?').get(fromAccountId, workspaceId);
      const to = db.prepare('SELECT * FROM whatsapp_accounts WHERE id = ? AND workspace_id = ?').get(toAccountId, workspaceId);
      if (!from || !to) fail('One or both WhatsApp accounts were not found.', 404);
      const wallet = getWalletRow(workspaceId);
      const balanceBefore = Number(wallet.balance_credits);
      const ts = now();

      if (unit === 'percent') {
        if (from.allocation_mode !== 'percentage' || to.allocation_mode !== 'percentage') {
          fail('Both accounts must use percentage allocation to reallocate percentage capacity.', 409);
        }
        const basis = Number(wallet.allocation_basis_credits);
        const usedPct = basis > 0 ? (Number(from.allocation_credits_used) / basis) * 100 : 0;
        const unusedPct = Math.max(0, Number(from.allocation_percent) - usedPct);
        const move = round2(qty);
        if (move <= 0 || move > unusedPct + 1e-6) {
          fail(`Only ${round2(unusedPct)}% of unused capacity is available on ${from.display_name}.`, 409);
        }
        const nextFrom = round2(Number(from.allocation_percent) - move);
        const nextTo = round2(Number(to.allocation_percent) + move);
        if (nextFrom < 0 || nextTo > 100) fail('Reallocation exceeds allowed percentage bounds.', 409);
        db.prepare('UPDATE whatsapp_accounts SET allocation_percent = ?, updated_at = ? WHERE id = ?').run(nextFrom, ts, from.id);
        db.prepare('UPDATE whatsapp_accounts SET allocation_percent = ?, updated_at = ? WHERE id = ?').run(nextTo, ts, to.id);
        db.prepare(
          `INSERT INTO credit_transactions(id, workspace_id, account_id, idempotency_key, kind, credits_delta, message_count_delta, balance_after, detail, created_at)
           VALUES (?, ?, ?, ?, 'reallocation', 0, 0, ?, ?, ?)`
        ).run(
          randomUUID(),
          workspaceId,
          to.id,
          'realloc:' + randomUUID(),
          balanceBefore,
          `Reallocated ${move}% unused allocation from ${from.display_name} to ${to.display_name}. No credits created.`,
          ts
        );
        logActivity({
          workspaceId,
          accountId: to.id,
          eventType: 'allocation_updated',
          actor: 'admin',
          summary: `Reallocated ${move}% unused capacity from ${from.display_name} to ${to.display_name}.`,
          metadata: { fromAccountId, toAccountId, unit, amount: move, balanceUnchanged: balanceBefore }
        });
      } else {
        const move = Number(qty);
        if (!Number.isInteger(move) || move <= 0) fail('Message reallocation amount must be a positive whole number.');
        if (from.allocation_mode !== 'message_count' || to.allocation_mode !== 'message_count') {
          fail('Both accounts must use message_count allocation to reallocate message capacity.', 409);
        }
        const unusedMsgs = Math.max(0, Number(from.allocation_message_limit) - Number(from.allocation_messages_used));
        if (move > unusedMsgs) {
          fail(`Only ${unusedMsgs.toLocaleString()} unused message(s) are available on ${from.display_name}.`, 409);
        }
        db.prepare('UPDATE whatsapp_accounts SET allocation_message_limit = allocation_message_limit - ?, updated_at = ? WHERE id = ?').run(move, ts, from.id);
        db.prepare('UPDATE whatsapp_accounts SET allocation_message_limit = allocation_message_limit + ?, updated_at = ? WHERE id = ?').run(move, ts, to.id);
        db.prepare(
          `INSERT INTO credit_transactions(id, workspace_id, account_id, idempotency_key, kind, credits_delta, message_count_delta, balance_after, detail, created_at)
           VALUES (?, ?, ?, ?, 'reallocation', 0, 0, ?, ?, ?)`
        ).run(
          randomUUID(),
          workspaceId,
          to.id,
          'realloc:' + randomUUID(),
          balanceBefore,
          `Reallocated ${move} unused messages from ${from.display_name} to ${to.display_name}. No credits created.`,
          ts
        );
        logActivity({
          workspaceId,
          accountId: to.id,
          eventType: 'allocation_updated',
          actor: 'admin',
          summary: `Reallocated ${move} unused message(s) from ${from.display_name} to ${to.display_name}.`,
          metadata: { fromAccountId, toAccountId, unit, amount: move, balanceUnchanged: balanceBefore }
        });
      }

      return { wallet: getWallet(workspaceId), balanceUnchanged: balanceBefore };
    });
  }

  function charge(workspaceId = DEFAULT_WORKSPACE_ID, accountId, { idempotencyKey, category, referenceId = '', detail = '' } = {}) {
    if (!idempotencyKey || typeof idempotencyKey !== 'string') fail('Idempotency key is required for credit charging.');
    const key = idempotencyKey.slice(0, 160);
    let rejection = null;

    const outcome = tx(() => {
      const prior = db.prepare('SELECT * FROM credit_transactions WHERE idempotency_key = ?').get(key);
      if (prior) {
        const refunded = db.prepare('SELECT 1 FROM credit_transactions WHERE idempotency_key = ?').get('refund:' + key.slice(0, 150));
        if (refunded) {
          rejection = {
            code: 'IDEMPOTENCY_KEY_REFUNDED',
            detail: 'This idempotency key was refunded after an earlier failure; retry with a new key.'
          };
          return null;
        }
        return {
          ok: true,
          duplicate: true,
          creditsCharged: Math.abs(Number(prior.credits_delta)),
          balanceAfter: Number(prior.balance_after),
          provider: prior.provider,
          category: prior.message_category
        };
      }

      const wallet = getWalletRow(workspaceId);
      const account = db.prepare('SELECT * FROM whatsapp_accounts WHERE id = ? AND workspace_id = ?').get(accountId, workspaceId);
      if (!account) fail('WhatsApp account not found.', 404);

      const cost = priceFor(account.provider, category);
      const balance = Number(wallet.balance_credits);
      if (balance < cost) {
        rejection = {
          code: 'INSUFFICIENT_WALLET_CREDITS',
          detail: `Shared agency wallet has insufficient credits (${balance.toLocaleString()} remaining, ${cost} required).`
        };
        return null;
      }

      if (account.allocation_mode === 'percentage') {
        const allowance = Math.floor(Number(wallet.allocation_basis_credits) * (Number(account.allocation_percent) / 100));
        if (Number(account.allocation_credits_used) + cost > allowance) {
          rejection = {
            code: 'ACCOUNT_ALLOCATION_EXCEEDED',
            detail: `Account "${account.display_name}" reached its ${round2(account.allocation_percent)}% allocation cap (${account.allocation_credits_used}/${allowance} credits used).`
          };
          return null;
        }
      }

      if (account.allocation_mode === 'message_count') {
        if (Number(account.allocation_messages_used) + 1 > Number(account.allocation_message_limit)) {
          rejection = {
            code: 'ACCOUNT_MESSAGE_LIMIT_EXCEEDED',
            detail: `Account "${account.display_name}" reached its ${Number(account.allocation_message_limit).toLocaleString()} message allocation limit.`
          };
          return null;
        }
      }

      const ts = now();
      const updated = db.prepare(
        `UPDATE wallets
         SET balance_credits = balance_credits - ?, total_consumed = total_consumed + ?, updated_at = ?
         WHERE workspace_id = ? AND balance_credits >= ?`
      ).run(cost, cost, ts, workspaceId, cost);
      if (updated.changes !== 1) {
        rejection = {
          code: 'INSUFFICIENT_WALLET_CREDITS',
          detail: 'Shared agency wallet has insufficient credits.'
        };
        return null;
      }

      db.prepare(
        `UPDATE whatsapp_accounts
         SET allocation_credits_used = allocation_credits_used + ?, allocation_messages_used = allocation_messages_used + 1, updated_at = ?
         WHERE id = ? AND workspace_id = ?`
      ).run(cost, ts, accountId, workspaceId);

      const newBalance = balance - cost;
      const metaNote = account.provider === 'meta_cloud'
        ? 'Internal Content OS credit charge; Meta Cloud API billing is charged separately by Meta.'
        : 'Internal Content OS credit charge.';

      db.prepare(
        `INSERT INTO credit_transactions(id, workspace_id, account_id, idempotency_key, kind, provider, message_category, credits_delta, message_count_delta, balance_after, meta_billing_note, reference_id, detail, created_at)
         VALUES (?, ?, ?, ?, 'debit', ?, ?, ?, 1, ?, ?, ?, ?, ?)`
      ).run(randomUUID(), workspaceId, accountId, key, account.provider, String(category || ''), -cost, newBalance, metaNote, String(referenceId || ''), String(detail || '').slice(0, 300), ts);

      return { ok: true, duplicate: false, creditsCharged: cost, balanceAfter: newBalance, provider: account.provider, category };
    });

    if (rejection) {
      logActivity({
        workspaceId,
        accountId,
        eventType: 'credit_limit_hit',
        actor: 'wallet',
        summary: rejection.detail,
        metadata: { code: rejection.code, category, referenceId }
      });
      return { ok: false, ...rejection };
    }
    return outcome;
  }

  function refund(workspaceId = DEFAULT_WORKSPACE_ID, accountId, { originalKey, reason = 'Message blocked before delivery' } = {}) {
    if (!originalKey) return { refunded: false };
    const refundKey = 'refund:' + String(originalKey).slice(0, 150);

    return tx(() => {
      if (db.prepare('SELECT 1 FROM credit_transactions WHERE idempotency_key = ?').get(refundKey)) {
        return { refunded: false, duplicate: true };
      }
      const debit = db.prepare(
        `SELECT * FROM credit_transactions WHERE idempotency_key = ? AND workspace_id = ? AND kind = 'debit'`
      ).get(String(originalKey).slice(0, 160), workspaceId);
      if (!debit) return { refunded: false };

      const restoreCredits = Math.abs(Number(debit.credits_delta));
      const ts = now();
      const w = getWalletRow(workspaceId);
      const newBalance = Number(w.balance_credits) + restoreCredits;

      db.prepare(
        `UPDATE wallets
         SET balance_credits = ?, total_consumed = MAX(0, total_consumed - ?), updated_at = ?
         WHERE workspace_id = ?`
      ).run(newBalance, restoreCredits, ts, workspaceId);

      if (accountId) {
        db.prepare(
          `UPDATE whatsapp_accounts
           SET allocation_credits_used = MAX(0, allocation_credits_used - ?),
               allocation_messages_used = MAX(0, allocation_messages_used - 1),
               updated_at = ?
           WHERE id = ? AND workspace_id = ?`
        ).run(restoreCredits, ts, accountId, workspaceId);
      }

      db.prepare(
        `INSERT INTO credit_transactions(id, workspace_id, account_id, idempotency_key, kind, provider, message_category, credits_delta, message_count_delta, balance_after, meta_billing_note, reference_id, detail, created_at)
         VALUES (?, ?, ?, ?, 'refund', ?, ?, ?, -1, ?, ?, ?, ?, ?)`
      ).run(
        randomUUID(),
        workspaceId,
        accountId || debit.account_id,
        refundKey,
        debit.provider,
        debit.message_category,
        restoreCredits,
        newBalance,
        debit.meta_billing_note,
        debit.reference_id,
        String(reason || 'Refund').slice(0, 300),
        ts
      );
      logActivity({
        workspaceId,
        accountId: accountId || debit.account_id,
        eventType: 'wallet_refund',
        actor: 'wallet',
        summary: `Refunded ${restoreCredits} credit(s): ${String(reason).slice(0, 160)}`,
        metadata: { originalKey, credits: restoreCredits, balanceAfter: newBalance }
      });
      return {
        refunded: true,
        creditsRefunded: restoreCredits,
        balanceAfter: newBalance,
        accountId: accountId || debit.account_id,
        category: debit.message_category
      };
    });
  }

  function isKeyPaid(idempotencyKey) {
    if (!idempotencyKey) return false;
    const key = String(idempotencyKey).slice(0, 160);
    const debit = db.prepare(`SELECT 1 FROM credit_transactions WHERE idempotency_key = ? AND kind = 'debit'`).get(key);
    if (!debit) return false;
    const refunded = db.prepare(`SELECT 1 FROM credit_transactions WHERE idempotency_key = ? AND kind = 'refund'`).get('refund:' + key.slice(0, 150));
    return !refunded;
  }

  return {
    getPricing,
    priceFor,
    setPricing,
    getWallet,
    computeAccountAllocation,
    topUp,
    setAllocationBasis,
    setAccountAllocation,
    reallocateUnused,
    charge,
    refund,
    isKeyPaid
  };
}

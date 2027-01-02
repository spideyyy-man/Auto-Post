// Platform administration service (strictly super_admin only).
// Handles workspace listing, suspension, audited manual credit adjustments, global metrics & audit logs.
import { randomUUID } from 'node:crypto';
import { fail } from './security.mjs';
import { asMs, toDbTime } from './db/index.mjs';
import { requirePermission } from './auth.mjs';

export function createAdminService({ db, audit, now = Date.now }) {
  async function getOverview(ctx) {
    requirePermission(ctx, 'platform:admin');
    const [{ rows: wsRows }, { rows: userRows }, { rows: accRows }, { rows: msgRows }, { rows: revRows }] = await Promise.all([
      db.query(
        `SELECT w.id, w.name, w.slug, w.status, w.plan_code AS planCode, w.suspended_reason AS suspendedReason,
                w.created_at AS createdAt, wal.balance_credits AS balanceCredits, wal.total_consumed AS totalConsumed,
                (SELECT count(*) FROM saas_workspace_members m WHERE m.workspace_id = w.id AND m.status = 'active') AS memberCount,
                (SELECT count(*) FROM saas_whatsapp_accounts a WHERE a.workspace_id = w.id) AS accountCount
         FROM saas_workspaces w
         LEFT JOIN saas_wallets wal ON wal.workspace_id = w.id
         ORDER BY w.created_at DESC`
      ),
      db.query('SELECT count(*) AS cnt FROM saas_users WHERE status = ?', ['active']),
      db.query('SELECT count(*) AS cnt FROM saas_whatsapp_accounts'),
      db.query('SELECT count(*) AS cnt FROM saas_messages'),
      db.query(`SELECT coalesce(sum(amount_paise), 0) AS totalPaise FROM saas_payment_orders WHERE status = 'paid'`)
    ]);

    const workspaces = wsRows.map(w => ({
      id: w.id,
      name: w.name,
      slug: w.slug,
      status: w.status,
      planCode: w.planCode || w.plancode,
      suspendedReason: w.suspendedReason || w.suspendedreason || '',
      balanceCredits: Number(w.balanceCredits ?? w.balancecredits ?? 0),
      totalConsumed: Number(w.totalConsumed ?? w.totalconsumed ?? 0),
      memberCount: Number(w.memberCount ?? w.membercount ?? 0),
      accountCount: Number(w.accountCount ?? w.accountcount ?? 0),
      createdAt: asMs(w.createdAt ?? w.createdat)
    }));

    return {
      metrics: {
        totalWorkspaces: workspaces.length,
        activeWorkspaces: workspaces.filter(w => w.status === 'active').length,
        suspendedWorkspaces: workspaces.filter(w => w.status === 'suspended').length,
        activeUsers: Number(userRows[0]?.cnt || 0),
        whatsappAccounts: Number(accRows[0]?.cnt || 0),
        totalMessages: Number(msgRows[0]?.cnt || 0),
        totalRevenueInr: Math.round(Number(revRows[0]?.totalPaise ?? revRows[0]?.totalpaise ?? 0)) / 100
      },
      workspaces
    };
  }

  async function setWorkspaceStatus(ctx, workspaceId, { status, reason = '' } = {}) {
    requirePermission(ctx, 'platform:admin');
    if (!['active', 'suspended'].includes(status)) fail('Status must be active or suspended.');
    const tsDb = toDbTime(db, now());
    const { rowCount } = await db.query(
      'UPDATE saas_workspaces SET status = ?, suspended_reason = ?, updated_at = ? WHERE id = ?',
      [status, status === 'suspended' ? String(reason || '').slice(0, 300) : '', tsDb, workspaceId]
    );
    if (!rowCount) fail('Workspace not found.', 404);
    await audit.log({
      workspaceId,
      actorUserId: ctx.user.id,
      eventType: status === 'suspended' ? 'workspace_suspended' : 'workspace_unsuspended',
      resourceType: 'workspace',
      resourceId: workspaceId,
      summary: `${status === 'suspended' ? 'Suspended' : 'Restored'} workspace${reason ? ': ' + String(reason).slice(0, 120) : '.'}`
    });
    return { ok: true, workspaceId, status };
  }

  async function adjustWorkspaceCredits(ctx, workspaceId, { creditsDelta, reason } = {}) {
    requirePermission(ctx, 'platform:admin');
    const delta = Number(creditsDelta);
    if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100_000_000) {
      fail('Enter a non-zero whole number credit adjustment.');
    }
    const cleanReason = String(reason || '').trim();
    if (cleanReason.length < 5) fail('A written reason (5+ characters) is mandatory for manual credit adjustments.');

    return db.tx(async txDb => {
      const { rows } = await txDb.query('SELECT balance_credits AS bal, allocation_basis_credits AS basis FROM saas_wallets WHERE workspace_id = ?', [workspaceId]);
      if (!rows.length) fail('Workspace wallet not found.', 404);
      const currentBal = Number(rows[0].bal || 0);
      const nextBal = currentBal + delta;
      if (nextBal < 0) fail('Adjustment cannot make wallet balance negative.', 409);
      const nextBasis = Math.max(0, Number(rows[0].basis || 0) + (delta > 0 ? delta : 0));
      const tsDb = toDbTime(txDb, now());
      await txDb.query(
        'UPDATE saas_wallets SET balance_credits = ?, allocation_basis_credits = ?, total_credited = total_credited + ?, updated_at = ? WHERE workspace_id = ?',
        [nextBal, nextBasis, delta > 0 ? delta : 0, tsDb, workspaceId]
      );
      const txId = 'tx_' + randomUUID().replace(/-/g, '').slice(0, 16);
      await txDb.query(
        `INSERT INTO saas_credit_transactions(id, workspace_id, account_id, idempotency_key, kind, credits_delta, message_count_delta, balance_after, actor_user_id, detail, created_at)
         VALUES (?, ?, NULL, ?, 'adjustment', ?, 0, ?, ?, ?, ?)`,
        [txId, workspaceId, 'adj:' + txId, delta, nextBal, ctx.user.id, cleanReason.slice(0, 300), tsDb]
      );
      await audit.log({
        workspaceId,
        actorUserId: ctx.user.id,
        eventType: 'admin_credit_adjustment',
        resourceType: 'wallet',
        resourceId: workspaceId,
        summary: `Platform admin adjusted credits by ${delta > 0 ? '+' : ''}${delta} (new balance: ${nextBal}). Reason: ${cleanReason.slice(0, 160)}`,
        metadata: { delta, balanceAfter: nextBal, txId }
      }, txDb);
      return { ok: true, workspaceId, balanceCredits: nextBal, transactionId: txId };
    });
  }

  async function listAuditLogs(ctx, { workspaceId = null, eventType = '', limit = 100 } = {}) {
    requirePermission(ctx, 'platform:admin');
    return { logs: await audit.list({ workspaceId, eventType, limit }) };
  }

  return { getOverview, setWorkspaceStatus, adjustWorkspaceCredits, listAuditLogs };
}

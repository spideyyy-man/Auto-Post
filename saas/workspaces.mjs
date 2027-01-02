// Multi-tenant workspace lifecycle, membership management, RBAC invitations, settings, and retention.
import { randomBytes, randomUUID } from 'node:crypto';
import { fail, sha256Hex } from './security.mjs';
import { asBool, asMs, toDbBool, toDbTime } from './db/index.mjs';
import { LOCAL_USER_ID, LOCAL_WORKSPACE_ID, ROLES, ROLE_RANK, requirePermission } from './auth.mjs';

const slugify = text =>
  String(text || 'workspace')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'workspace';

export function createWorkspaceService({ db, audit, env = process.env, now = Date.now }) {
  async function createWorkspace(user, { name, slug = '', timezone = 'Asia/Kolkata', workspaceId = null, initialCredits = null } = {}) {
    const cleanName = String(name || '').trim();
    if (cleanName.length < 2 || cleanName.length > 80) fail('Workspace name must be 2 to 80 characters.');
    const wsId = workspaceId || 'ws_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const baseSlug = slugify(slug || cleanName);
    const finalSlug = workspaceId === LOCAL_WORKSPACE_ID ? 'local-workspace' : `${baseSlug}-${randomBytes(3).toString('hex')}`;
    const starterCredits = Number.isInteger(initialCredits) ? initialCredits : Number(env?.SAAS_INITIAL_CREDITS ?? 0);
    const safeCredits = Number.isInteger(starterCredits) && starterCredits >= 0 ? starterCredits : 0;
    const ts = now();
    const tsDb = toDbTime(db, ts);
    const endDb = toDbTime(db, ts + 30 * 86_400_000);

    return db.tx(async txDb => {
      await txDb.query(
        `INSERT INTO saas_workspaces(id, name, slug, owner_user_id, status, plan_code, retention_days, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', 'starter', 365, ?, ?)`,
        [wsId, cleanName, finalSlug, user.id, tsDb, tsDb]
      );
      await txDb.query(
        `INSERT INTO saas_workspace_members(workspace_id, user_id, role, status, joined_at, updated_at)
         VALUES (?, ?, 'owner', 'active', ?, ?)`,
        [wsId, user.id, tsDb, tsDb]
      );
      await txDb.query(
        `INSERT INTO saas_workspace_settings(workspace_id, timezone, default_country_code, updated_at)
         VALUES (?, ?, '91', ?)`,
        [wsId, String(timezone || 'Asia/Kolkata').slice(0, 64), tsDb]
      );
      await txDb.query(
        `INSERT INTO saas_wallets(workspace_id, balance_credits, allocation_basis_credits, total_credited, total_consumed, updated_at)
         VALUES (?, ?, ?, ?, 0, ?)`,
        [wsId, safeCredits, safeCredits, safeCredits, tsDb]
      );
      await txDb.query(
        `INSERT INTO saas_subscriptions(workspace_id, plan_code, status, seat_limit, account_limit, current_period_start, current_period_end, updated_at)
         VALUES (?, 'starter', 'active', 10, 5, ?, ?, ?)`,
        [wsId, tsDb, endDb, tsDb]
      );
      await audit.log({
        workspaceId: wsId,
        actorUserId: user.id,
        eventType: 'workspace_created',
        resourceType: 'workspace',
        resourceId: wsId,
        summary: `Created workspace "${cleanName}".`
      }, txDb);
      return { id: wsId, name: cleanName, slug: finalSlug, status: 'active', planCode: 'starter', role: 'owner' };
    }, { userId: user.id, workspaceId: wsId });
  }

  async function ensureLocalWorkspace(authService) {
    const user = await authService.upsertUser({
      id: LOCAL_USER_ID,
      email: 'local@content-os.device',
      fullName: 'Local Owner',
      isLocal: true
    });
    const { rows } = await db.query('SELECT id FROM saas_workspaces WHERE id = ?', [LOCAL_WORKSPACE_ID]);
    if (!rows.length) {
      const localCredits = Number(env?.WA_DEFAULT_CREDITS ?? 100000);
      await createWorkspace(user, {
        name: 'Local Content OS Workspace',
        workspaceId: LOCAL_WORKSPACE_ID,
        initialCredits: Number.isInteger(localCredits) && localCredits >= 0 ? localCredits : 100000
      });
    }
    return { user, workspaceId: LOCAL_WORKSPACE_ID };
  }

  async function getWorkspaceDetails(ctx) {
    requirePermission(ctx, 'workspace:read');
    const wsId = ctx.workspace.id;
    const { rows: wsRows } = await db.query(
      'SELECT id, name, slug, status, plan_code AS planCode, retention_days AS retentionDays, created_at AS createdAt FROM saas_workspaces WHERE id = ?',
      [wsId]
    );
    const { rows: setRows } = await db.query(
      `SELECT timezone, default_country_code AS defaultCountryCode, ai_provider AS aiProvider, ai_model AS aiModel,
              ai_system_prompt AS aiSystemPrompt, ai_escalation_enabled AS aiEscalationEnabled,
              ai_min_confidence AS aiMinConfidence, low_balance_threshold_credits AS lowBalanceThresholdCredits,
              webhook_alerts_enabled AS webhookAlertsEnabled, retention_auto_purge AS retentionAutoPurge,
              CASE WHEN ai_credentials_enc <> '' THEN 1 ELSE 0 END AS hasAiKey
       FROM saas_workspace_settings WHERE workspace_id = ?`,
      [wsId]
    );
    const ws = wsRows[0];
    const s = setRows[0] || {};
    return {
      workspace: {
        id: ws.id,
        name: ws.name,
        slug: ws.slug,
        status: ws.status,
        planCode: ws.planCode || ws.plancode,
        retentionDays: Number(ws.retentionDays ?? ws.retentiondays ?? 365),
        role: ctx.role,
        createdAt: asMs(ws.createdAt ?? ws.createdat)
      },
      settings: {
        timezone: s.timezone || 'Asia/Kolkata',
        defaultCountryCode: s.defaultCountryCode || s.defaultcountrycode || '91',
        aiProvider: s.aiProvider || s.aiprovider || '',
        aiModel: s.aiModel || s.aimodel || '',
        hasAiKey: asBool(s.hasAiKey ?? s.hasaikey),
        aiSystemPrompt: s.aiSystemPrompt || s.aisystemprompt || '',
        aiEscalationEnabled: asBool(s.aiEscalationEnabled ?? s.aiescalationenabled ?? true),
        aiMinConfidence: Number(s.aiMinConfidence ?? s.aiminconfidence ?? 0.45),
        lowBalanceThresholdCredits: Number(s.lowBalanceThresholdCredits ?? s.lowbalancethresholdcredits ?? 1000),
        webhookAlertsEnabled: asBool(s.webhookAlertsEnabled ?? s.webhookalertsenabled ?? true),
        retentionAutoPurge: asBool(s.retentionAutoPurge ?? s.retentionautopurge ?? false)
      }
    };
  }

  async function updateWorkspace(ctx, input = {}) {
    requirePermission(ctx, 'workspace:update');
    const wsId = ctx.workspace.id;
    const tsDb = toDbTime(db, now());
    if (input.name !== undefined) {
      const cleanName = String(input.name).trim();
      if (cleanName.length < 2 || cleanName.length > 80) fail('Workspace name must be 2 to 80 characters.');
      await db.query('UPDATE saas_workspaces SET name = ?, updated_at = ? WHERE id = ?', [cleanName, tsDb, wsId]);
    }
    if (input.retentionDays !== undefined) {
      const days = Number(input.retentionDays);
      if (!Number.isInteger(days) || days < 7 || days > 3650) fail('Retention must be between 7 and 3,650 days.');
      await db.query('UPDATE saas_workspaces SET retention_days = ?, updated_at = ? WHERE id = ?', [days, tsDb, wsId]);
    }
    if (input.timezone !== undefined) {
      await db.query('UPDATE saas_workspace_settings SET timezone = ?, updated_at = ? WHERE workspace_id = ?', [String(input.timezone).slice(0, 64), tsDb, wsId]);
    }
    if (input.defaultCountryCode !== undefined) {
      const cc = String(input.defaultCountryCode).replace(/\D+/g, '').slice(0, 4);
      if (!cc) fail('Invalid country code.');
      await db.query('UPDATE saas_workspace_settings SET default_country_code = ?, updated_at = ? WHERE workspace_id = ?', [cc, tsDb, wsId]);
    }
    if (input.lowBalanceThresholdCredits !== undefined) {
      const thr = Number(input.lowBalanceThresholdCredits);
      if (!Number.isInteger(thr) || thr < 0) fail('Low-balance threshold must be a non-negative integer.');
      await db.query('UPDATE saas_workspace_settings SET low_balance_threshold_credits = ?, updated_at = ? WHERE workspace_id = ?', [thr, tsDb, wsId]);
    }
    if (input.webhookAlertsEnabled !== undefined) {
      await db.query('UPDATE saas_workspace_settings SET webhook_alerts_enabled = ?, updated_at = ? WHERE workspace_id = ?', [toDbBool(db, input.webhookAlertsEnabled), tsDb, wsId]);
    }
    if (input.retentionAutoPurge !== undefined) {
      await db.query('UPDATE saas_workspace_settings SET retention_auto_purge = ?, updated_at = ? WHERE workspace_id = ?', [toDbBool(db, input.retentionAutoPurge), tsDb, wsId]);
    }
    await audit.log({
      workspaceId: wsId,
      actorUserId: ctx.user.id,
      eventType: 'workspace_updated',
      resourceType: 'workspace',
      resourceId: wsId,
      summary: 'Updated workspace settings.'
    });
    return getWorkspaceDetails(ctx);
  }

  async function listTeam(ctx) {
    requirePermission(ctx, 'team:read');
    const wsId = ctx.workspace.id;
    const { rows: members } = await db.query(
      `SELECT m.user_id AS userId, u.email, u.full_name AS fullName, m.role, m.status, m.joined_at AS joinedAt
       FROM saas_workspace_members m
       JOIN saas_users u ON u.id = m.user_id
       WHERE m.workspace_id = ? AND m.status = 'active'
       ORDER BY m.joined_at ASC`,
      [wsId]
    );
    const { rows: invites } = await db.query(
      `SELECT id, email, role, status, expires_at AS expiresAt, created_at AS createdAt
       FROM saas_workspace_invitations
       WHERE workspace_id = ? AND status = 'pending'
       ORDER BY created_at DESC`,
      [wsId]
    );
    return {
      members: members.map(m => ({
        userId: m.userId || m.userid,
        email: m.email,
        fullName: m.fullName || m.fullname || '',
        role: m.role,
        status: m.status,
        joinedAt: asMs(m.joinedAt ?? m.joinedat)
      })),
      invitations: invites.map(i => ({
        id: i.id,
        email: i.email,
        role: i.role,
        status: i.status,
        expiresAt: asMs(i.expiresAt ?? i.expiresat),
        createdAt: asMs(i.createdAt ?? i.createdat)
      }))
    };
  }

  async function inviteMember(ctx, { email, role = 'agent', expiresInDays = 7 } = {}) {
    requirePermission(ctx, 'team:invite');
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) fail('Enter a valid email address.');
    if (!['admin', 'manager', 'agent', 'viewer'].includes(role)) fail('Choose a valid member role.');
    if (ROLE_RANK[role] > ROLE_RANK[ctx.role]) fail('You cannot invite a member with a higher role than yours.', 403);

    const wsId = ctx.workspace.id;
    const { rows: subRows } = await db.query('SELECT seat_limit AS seatLimit FROM saas_subscriptions WHERE workspace_id = ?', [wsId]);
    const seatLimit = Number(subRows[0]?.seatLimit ?? subRows[0]?.seatlimit ?? 10);
    const { rows: cntRows } = await db.query(
      `SELECT count(*) AS cnt FROM saas_workspace_members WHERE workspace_id = ? AND status = 'active'`,
      [wsId]
    );
    if (Number(cntRows[0]?.cnt || 0) >= seatLimit) fail(`Seat limit reached (${seatLimit}). Upgrade plan to invite more members.`, 409);

    const rawToken = randomBytes(24).toString('base64url');
    const tokenHashHex = sha256Hex(rawToken);
    const tokenHashValue = db.dialect === 'postgres' ? Buffer.from(tokenHashHex, 'hex') : tokenHashHex;
    const id = 'inv_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const ts = now();
    const expiresAt = ts + Math.max(1, Math.min(30, Number(expiresInDays) || 7)) * 86_400_000;

    await db.query(
      `INSERT INTO saas_workspace_invitations(id, workspace_id, email, role, token_hash, invited_by, status, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      [id, wsId, cleanEmail, role, tokenHashValue, ctx.user.id, toDbTime(db, expiresAt), toDbTime(db, ts)]
    );
    await audit.log({
      workspaceId: wsId,
      actorUserId: ctx.user.id,
      eventType: 'member_invited',
      resourceType: 'invitation',
      resourceId: id,
      summary: `Invited ${cleanEmail} as ${role}.`
    });
    return { id, email: cleanEmail, role, expiresAt, inviteToken: rawToken, invitePath: `#invite/${rawToken}` };
  }

  async function revokeInvitation(ctx, inviteId) {
    requirePermission(ctx, 'team:manage');
    const { rowCount } = await db.query(
      `UPDATE saas_workspace_invitations SET status = 'revoked' WHERE id = ? AND workspace_id = ? AND status = 'pending'`,
      [inviteId, ctx.workspace.id]
    );
    if (!rowCount) fail('Pending invitation not found.', 404);
    await audit.log({
      workspaceId: ctx.workspace.id,
      actorUserId: ctx.user.id,
      eventType: 'invite_revoked',
      resourceType: 'invitation',
      resourceId: inviteId,
      summary: 'Revoked workspace invitation.'
    });
    return { ok: true };
  }

  async function acceptInvitation(user, rawToken) {
    const cleanToken = String(rawToken || '').trim();
    if (!cleanToken) fail('Invitation token is required.');
    const tokenHashHex = sha256Hex(cleanToken);
    const tokenHashValue = db.dialect === 'postgres' ? Buffer.from(tokenHashHex, 'hex') : tokenHashHex;

    return db.tx(async txDb => {
      const { rows } = await txDb.query(
        'SELECT * FROM saas_workspace_invitations WHERE token_hash = ?',
        [tokenHashValue]
      );
      const inv = rows[0];
      if (!inv || inv.status !== 'pending') fail('Invitation is invalid or already used.', 404);
      const expiresAt = asMs(inv.expires_at);
      if (expiresAt && expiresAt < now()) {
        await txDb.query(`UPDATE saas_workspace_invitations SET status = 'expired' WHERE id = ?`, [inv.id]);
        fail('Invitation has expired.', 410);
      }
      if (String(inv.email).toLowerCase() !== String(user.email).toLowerCase()) {
        fail('This invitation was sent to a different email address.', 403);
      }
      const tsDb = toDbTime(txDb, now());
      await txDb.query(
        `INSERT INTO saas_workspace_members(workspace_id, user_id, role, status, invited_by, joined_at, updated_at)
         VALUES (?, ?, ?, 'active', ?, ?, ?)
         ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = excluded.role, status = 'active', updated_at = excluded.updated_at`,
        [inv.workspace_id, user.id, inv.role, inv.invited_by, tsDb, tsDb]
      );
      await txDb.query(
        `UPDATE saas_workspace_invitations SET status = 'accepted', accepted_by = ?, accepted_at = ? WHERE id = ?`,
        [user.id, tsDb, inv.id]
      );
      await audit.log({
        workspaceId: inv.workspace_id,
        actorUserId: user.id,
        eventType: 'invite_accepted',
        resourceType: 'invitation',
        resourceId: inv.id,
        summary: `${user.email} joined workspace as ${inv.role}.`
      }, txDb);
      return { workspaceId: inv.workspace_id, role: inv.role };
    });
  }

  async function updateMemberRole(ctx, targetUserId, nextRole) {
    requirePermission(ctx, 'team:manage');
    if (!ROLES.includes(nextRole)) fail('Invalid role.');
    const wsId = ctx.workspace.id;
    return db.tx(async txDb => {
      const { rows } = await txDb.query(
        `SELECT role FROM saas_workspace_members WHERE workspace_id = ? AND user_id = ? AND status = 'active'`,
        [wsId, targetUserId]
      );
      const current = rows[0]?.role;
      if (!current) fail('Member not found.', 404);
      if (ROLE_RANK[current] > ROLE_RANK[ctx.role] || ROLE_RANK[nextRole] > ROLE_RANK[ctx.role]) {
        fail('Cannot modify a member above your role.', 403);
      }
      if (current === 'owner' && nextRole !== 'owner') {
        const { rows: owners } = await txDb.query(
          `SELECT count(*) AS cnt FROM saas_workspace_members WHERE workspace_id = ? AND role = 'owner' AND status = 'active'`,
          [wsId]
        );
        if (Number(owners[0]?.cnt || 0) <= 1) fail('A workspace must have at least one active owner.', 409);
      }
      await txDb.query(
        'UPDATE saas_workspace_members SET role = ?, updated_at = ? WHERE workspace_id = ? AND user_id = ?',
        [nextRole, toDbTime(txDb, now()), wsId, targetUserId]
      );
      await audit.log({
        workspaceId: wsId,
        actorUserId: ctx.user.id,
        eventType: 'member_role_updated',
        resourceType: 'member',
        resourceId: targetUserId,
        summary: `Changed member role from ${current} to ${nextRole}.`
      }, txDb);
      return { ok: true, userId: targetUserId, role: nextRole };
    }, { userId: ctx.user.id, workspaceId: wsId });
  }

  async function removeMember(ctx, targetUserId) {
    requirePermission(ctx, 'team:manage');
    const wsId = ctx.workspace.id;
    return db.tx(async txDb => {
      const { rows } = await txDb.query(
        `SELECT role FROM saas_workspace_members WHERE workspace_id = ? AND user_id = ? AND status = 'active'`,
        [wsId, targetUserId]
      );
      const current = rows[0]?.role;
      if (!current) fail('Member not found.', 404);
      if (ROLE_RANK[current] > ROLE_RANK[ctx.role]) fail('Cannot remove a member above your role.', 403);
      if (current === 'owner') {
        const { rows: owners } = await txDb.query(
          `SELECT count(*) AS cnt FROM saas_workspace_members WHERE workspace_id = ? AND role = 'owner' AND status = 'active'`,
          [wsId]
        );
        if (Number(owners[0]?.cnt || 0) <= 1) fail('Cannot remove the last owner of a workspace.', 409);
      }
      await txDb.query(
        `UPDATE saas_workspace_members SET status = 'removed', updated_at = ? WHERE workspace_id = ? AND user_id = ?`,
        [toDbTime(txDb, now()), wsId, targetUserId]
      );
      await audit.log({
        workspaceId: wsId,
        actorUserId: ctx.user.id,
        eventType: 'member_removed',
        resourceType: 'member',
        resourceId: targetUserId,
        summary: `Removed member (${current}) from workspace.`
      }, txDb);
      return { ok: true };
    }, { userId: ctx.user.id, workspaceId: wsId });
  }

  async function deleteWorkspace(ctx, { confirm = false } = {}) {
    requirePermission(ctx, 'workspace:delete');
    if (confirm !== true) fail('Confirm workspace deletion explicitly.');
    const wsId = ctx.workspace.id;
    if (wsId === LOCAL_WORKSPACE_ID) fail('The default local workspace cannot be deleted.', 409);
    const tsDb = toDbTime(db, now());
    await db.query(
      `UPDATE saas_workspaces SET status = 'deleted', deleted_at = ?, updated_at = ? WHERE id = ?`,
      [tsDb, tsDb, wsId]
    );
    await db.query('DELETE FROM saas_whatsapp_credentials WHERE workspace_id = ?', [wsId]);
    await audit.log({
      workspaceId: wsId,
      actorUserId: ctx.user.id,
      eventType: 'workspace_deleted',
      resourceType: 'workspace',
      resourceId: wsId,
      summary: 'Soft-deleted workspace and purged provider credentials.'
    });
    return { ok: true, workspaceId: wsId };
  }

  async function assertMemberInWorkspace(workspaceId, userId) {
    const { rows } = await db.query(
      `SELECT role FROM saas_workspace_members WHERE workspace_id = ? AND user_id = ? AND status = 'active'`,
      [workspaceId, userId]
    );
    if (!rows.length) fail('Assigned team member does not belong to this workspace.', 400);
    return rows[0];
  }

  return {
    createWorkspace,
    ensureLocalWorkspace,
    getWorkspaceDetails,
    updateWorkspace,
    listTeam,
    inviteMember,
    revokeInvitation,
    acceptInvitation,
    updateMemberRole,
    removeMember,
    deleteWorkspace,
    assertMemberInWorkspace
  };
}

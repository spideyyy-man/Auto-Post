// LinkedIn account management, REST protocol client (LinkedIn-Version + X-Restli-Protocol-Version),
// automatic token refresh, health checks, disconnect, and strict tenant isolation.
import { fail, redactSecrets } from '../security.mjs';
import { asJson, asMs, toDbTime } from '../db/index.mjs';
import { requirePermission } from '../auth.mjs';
import { LINKEDIN_MESSAGING_LIMITATION, computeLinkedInCapabilities } from './permissions.mjs';

const REFRESH_BUFFER_MS = 5 * 60 * 1000;

export function mapLinkedInAccount(r) {
  if (!r) return null;
  const scopes = asJson(r.scopes_json ?? r.scopesJson, []);
  const caps = asJson(r.capabilities_json ?? r.capabilitiesJson, null) || computeLinkedInCapabilities(r.account_type, scopes);
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    accountType: r.account_type,
    memberUrn: r.member_urn || '',
    organizationUrn: r.organization_urn || '',
    authorUrn: r.author_urn,
    displayName: r.display_name,
    vanityName: r.vanity_name || '',
    avatarUrl: r.avatar_url || '',
    status: r.status,
    statusDetail: r.status_detail || '',
    scopes,
    capabilities: { ...caps, messagingSupported: false, messagingLimitation: LINKEDIN_MESSAGING_LIMITATION },
    tokenExpiresAt: asMs(r.token_expires_at),
    refreshExpiresAt: asMs(r.refresh_expires_at),
    healthCheckedAt: asMs(r.health_checked_at),
    lastSyncedAt: asMs(r.last_synced_at),
    createdAt: asMs(r.created_at),
    updatedAt: asMs(r.updated_at)
  };
}

export function createLinkedInAccountsService({ db, vault, linkedinAuth, audit, events, fetcher = fetch, now = Date.now }) {
  async function requireAccount(workspaceId, accountId) {
    if (!accountId) fail('Choose a LinkedIn account.');
    const { rows } = await db.query(
      'SELECT * FROM saas_linkedin_accounts WHERE id = ? AND workspace_id = ?',
      [accountId, workspaceId]
    );
    if (!rows[0]) fail('LinkedIn account not found in this workspace.', 404);
    return mapLinkedInAccount(rows[0]);
  }

  async function listAccounts(ctx) {
    requirePermission(ctx, 'linkedin:read');
    const { rows } = await db.query(
      'SELECT * FROM saas_linkedin_accounts WHERE workspace_id = ? ORDER BY created_at DESC',
      [ctx.workspace.id]
    );
    return {
      accounts: rows.map(mapLinkedInAccount),
      oauthConfig: linkedinAuth.getOAuthConfig(),
      limitations: { messaging: LINKEDIN_MESSAGING_LIMITATION }
    };
  }

  async function getValidAccessToken(workspaceId, accountId) {
    const acc = await requireAccount(workspaceId, accountId);
    if (acc.status === 'disconnected' || acc.status === 'revoked') {
      fail(`LinkedIn account "${acc.displayName}" is ${acc.status}. Reconnect it first.`, 409);
    }
    if (acc.tokenExpiresAt && acc.tokenExpiresAt <= now() + REFRESH_BUFFER_MS) {
      const refreshed = await linkedinAuth.refreshAccountToken(workspaceId, accountId);
      return { accessToken: refreshed.accessToken, account: await requireAccount(workspaceId, accountId) };
    }
    const { rows } = await db.query(
      'SELECT credentials_enc, key_version FROM saas_linkedin_credentials WHERE account_id = ? AND workspace_id = ?',
      [accountId, workspaceId]
    );
    if (!rows[0]) fail('LinkedIn credentials missing. Reconnect this account via OAuth.', 409);
    const creds = vault.decryptJson(rows[0].credentials_enc, {});
    if (!creds.accessToken) fail('Stored LinkedIn access token is empty. Reconnect this account.', 409);
    // Transparent key rotation when vault activeVersion advances.
    if (vault.needsRotation(rows[0].key_version)) {
      await db.query(
        'UPDATE saas_linkedin_credentials SET credentials_enc = ?, key_version = ?, rotated_at = ?, updated_at = ? WHERE account_id = ?',
        [vault.encryptJson(creds), vault.activeVersion, toDbTime(db, now()), toDbTime(db, now()), accountId]
      );
    }
    return { accessToken: creds.accessToken, account: acc };
  }

  async function linkedinRestFetch({ workspaceId, accountId, accessToken: providedToken = '', path: apiPath, method = 'GET', body = undefined, headers = {}, timeoutMs = 20_000 }) {
    const cfg = linkedinAuth.getCredentialsInternal();
    const token = providedToken || (await getValidAccessToken(workspaceId, accountId)).accessToken;
    const url = /^https?:\/\//i.test(apiPath) ? apiPath : `${cfg.apiBase}${apiPath.startsWith('/') ? '' : '/'}${apiPath}`;
    const res = await fetcher(url, {
      method,
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        authorization: `Bearer ${token}`,
        'LinkedIn-Version': cfg.apiVersion,
        'X-Restli-Protocol-Version': '2.0.0',
        ...(body !== undefined && typeof body !== 'string' && !Buffer.isBuffer(body) ? { 'content-type': 'application/json' } : {}),
        ...headers
      },
      ...(body !== undefined ? { body: typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body) } : {})
    });
    const text = await res.text().catch(() => '');
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch {}
    if (!res.ok) {
      const safeMsg = redactSecrets(json?.message || json?.error_description || text || `LinkedIn API error (HTTP ${res.status}).`, [token, cfg.clientSecret]).slice(0, 300);
      if (res.status === 401 && accountId) {
        await db.query(
          "UPDATE saas_linkedin_accounts SET status = 'token_expired', status_detail = ?, updated_at = ? WHERE id = ? AND workspace_id = ?",
          [safeMsg, toDbTime(db, now()), accountId, workspaceId]
        );
      }
      return { ok: false, status: res.status, headers: res.headers, json, text: safeMsg, error: safeMsg };
    }
    return { ok: true, status: res.status, headers: res.headers, json, text };
  }

  async function checkHealth(ctx, accountId) {
    requirePermission(ctx, 'linkedin:read');
    const wsId = ctx.workspace.id;
    const { accessToken, account } = await getValidAccessToken(wsId, accountId);
    const cfg = linkedinAuth.getCredentialsInternal();
    let res;
    if (account.accountType === 'organization') {
      const orgId = account.organizationUrn.split(':').pop();
      res = await linkedinRestFetch({ workspaceId: wsId, accountId, accessToken, path: `/rest/organizations/${encodeURIComponent(orgId)}` });
    } else {
      res = await fetcher(`${cfg.apiBase}/v2/userinfo`, {
        method: 'GET',
        signal: AbortSignal.timeout(10_000),
        headers: { authorization: `Bearer ${accessToken}` }
      }).then(async r => ({ ok: r.ok, status: r.status, error: r.ok ? '' : `HTTP ${r.status}` }));
    }
    const tsDb = toDbTime(db, now());
    const nextStatus = res.ok ? 'connected' : res.status === 401 ? 'token_expired' : 'error';
    const detail = res.ok ? 'Account token and API access healthy.' : (res.error || 'Health check failed.');
    await db.query(
      'UPDATE saas_linkedin_accounts SET status = ?, status_detail = ?, health_checked_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?',
      [nextStatus, detail, tsDb, tsDb, accountId, wsId]
    );
    events?.publish(wsId, 'linkedin_account_health', { accountId, status: nextStatus });
    return { ok: res.ok, account: await requireAccount(wsId, accountId) };
  }

  async function disconnectAccount(ctx, accountId) {
    requirePermission(ctx, 'linkedin:manage');
    const wsId = ctx.workspace.id;
    await requireAccount(wsId, accountId);
    const tsDb = toDbTime(db, now());
    await db.tx(async txDb => {
      await txDb.query('DELETE FROM saas_linkedin_credentials WHERE account_id = ? AND workspace_id = ?', [accountId, wsId]);
      await txDb.query(
        "UPDATE saas_linkedin_accounts SET status = 'disconnected', status_detail = 'Disconnected by workspace admin.', updated_at = ? WHERE id = ? AND workspace_id = ?",
        [tsDb, accountId, wsId]
      );
    }, { userId: ctx.user.id, workspaceId: wsId });
    await audit.log({ workspaceId: wsId, actorUserId: ctx.user.id, eventType: 'linkedin_account_disconnected', resourceType: 'linkedin_account', resourceId: accountId, summary: 'Disconnected LinkedIn account and purged encrypted tokens.' });
    return { ok: true, account: await requireAccount(wsId, accountId) };
  }

  async function deleteAccount(ctx, accountId) {
    requirePermission(ctx, 'linkedin:manage');
    const wsId = ctx.workspace.id;
    const acc = await requireAccount(wsId, accountId);
    await db.query('DELETE FROM saas_linkedin_accounts WHERE id = ? AND workspace_id = ?', [accountId, wsId]);
    await audit.log({ workspaceId: wsId, actorUserId: ctx.user.id, eventType: 'linkedin_account_deleted', resourceType: 'linkedin_account', resourceId: accountId, summary: `Removed LinkedIn account "${acc.displayName}".` });
    return { ok: true };
  }

  return {
    requireAccount,
    listAccounts,
    getValidAccessToken,
    linkedinRestFetch,
    checkHealth,
    disconnectAccount,
    deleteAccount
  };
}

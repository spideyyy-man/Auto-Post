// Official LinkedIn OAuth 2.0 flow with PKCE (S256), CSRF state hashing,
// OpenID /v2/userinfo identity lookup, administered Organization discovery,
// encrypted token storage via vault, and refresh-token rotation.
import crypto from 'node:crypto';
import { fail, sha256Hex } from '../security.mjs';
import { asMs, toDbJson, toDbTime } from '../db/index.mjs';
import { requirePermission } from '../auth.mjs';
import { LINKEDIN_DEFAULT_SCOPES, computeLinkedInCapabilities, parseScopes } from './permissions.mjs';

const OAUTH_AUTH_URL = 'https://www.linkedin.com/oauth/v2/authorization';
const OAUTH_TOKEN_URL = 'https://www.linkedin.com/oauth/v2/accessToken';
const USERINFO_URL = 'https://api.linkedin.com/v2/userinfo';
const STATE_TTL_MS = 10 * 60 * 1000;

function base64Url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function sanitizeOAuthError(raw, secret = '') {
  let msg = String(raw || 'LinkedIn OAuth request failed.').slice(0, 300);
  if (secret && secret.length >= 6) msg = msg.replaceAll(secret, '[redacted]');
  return msg;
}

export function createLinkedInAuthService({ db, vault, audit, env = process.env, fetcher = fetch, now = Date.now }) {
  function getOAuthConfig() {
    const clientId = String(env?.LINKEDIN_CLIENT_ID || '').trim();
    const clientSecret = String(env?.LINKEDIN_CLIENT_SECRET || '').trim();
    const redirectUri = String(env?.LINKEDIN_REDIRECT_URI || '').trim();
    const apiVersion = String(env?.LINKEDIN_API_VERSION || '202601').trim();
    const apiBase = String(env?.LINKEDIN_API_BASE_URL || 'https://api.linkedin.com').replace(/\/+$/, '');
    const authBase = String(env?.LINKEDIN_OAUTH_BASE_URL || 'https://www.linkedin.com').replace(/\/+$/, '');
    const defaultScopes = parseScopes(env?.LINKEDIN_SCOPES || LINKEDIN_DEFAULT_SCOPES.join(' '));
    const missingRequirements = [];
    if (!clientId) missingRequirements.push('LINKEDIN_CLIENT_ID (LinkedIn Developer App Client ID)');
    if (!clientSecret) missingRequirements.push('LINKEDIN_CLIENT_SECRET (LinkedIn Developer App Client Secret)');
    if (!redirectUri) missingRequirements.push('LINKEDIN_REDIRECT_URI (Registered OAuth 2.0 callback URL)');
    return {
      configured: Boolean(clientId && clientSecret && redirectUri),
      clientIdConfigured: Boolean(clientId),
      clientSecretConfigured: Boolean(clientSecret),
      redirectUri,
      apiVersion,
      apiBase,
      authBase,
      defaultScopes,
      webhookConfigured: Boolean(clientSecret),
      missingRequirements
    };
  }

  function getCredentialsInternal() {
    return {
      clientId: String(env?.LINKEDIN_CLIENT_ID || '').trim(),
      clientSecret: String(env?.LINKEDIN_CLIENT_SECRET || '').trim(),
      redirectUri: String(env?.LINKEDIN_REDIRECT_URI || '').trim(),
      apiVersion: String(env?.LINKEDIN_API_VERSION || '202601').trim(),
      apiBase: String(env?.LINKEDIN_API_BASE_URL || 'https://api.linkedin.com').replace(/\/+$/, ''),
      authBase: String(env?.LINKEDIN_OAUTH_BASE_URL || 'https://www.linkedin.com').replace(/\/+$/, '')
    };
  }

  async function startOAuth(ctx, { scopes = null, includeOrgScopes = false, redirectAfter = '#linkedin' } = {}) {
    requirePermission(ctx, 'linkedin:manage');
    const cfg = getOAuthConfig();
    if (!cfg.configured) {
      fail(`LinkedIn OAuth is not configured: missing ${cfg.missingRequirements.join(', ')}.`, 503);
    }
    const creds = getCredentialsInternal();
    const chosenScopes = parseScopes(
      scopes && scopes.length
        ? scopes
        : includeOrgScopes
          ? [...cfg.defaultScopes, 'r_organization_social', 'w_organization_social', 'rw_organization_admin']
          : cfg.defaultScopes
    );

    const rawState = base64Url(crypto.randomBytes(24));
    const stateHash = sha256Hex(rawState);
    const codeVerifier = base64Url(crypto.randomBytes(32));
    const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
    const id = 'oas_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
    const ts = now();

    await db.query(
      `INSERT INTO saas_oauth_states(id, workspace_id, user_id, provider, state_hash, code_verifier, redirect_after, metadata_json, expires_at, created_at)
       VALUES (?, ?, ?, 'linkedin', ?, ?, ?, ?, ?, ?)`,
      [
        id, ctx.workspace.id, ctx.user.id, stateHash, codeVerifier,
        String(redirectAfter || '#linkedin').slice(0, 200),
        toDbJson(db, { requestedScopes: chosenScopes, includeOrgScopes: Boolean(includeOrgScopes) }),
        toDbTime(db, ts + STATE_TTL_MS), toDbTime(db, ts)
      ]
    );

    const authUrl = new URL(`${creds.authBase}/oauth/v2/authorization` === `${OAUTH_AUTH_URL}` ? OAUTH_AUTH_URL : `${creds.authBase}/oauth/v2/authorization`);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', creds.clientId);
    authUrl.searchParams.set('redirect_uri', creds.redirectUri);
    authUrl.searchParams.set('state', rawState);
    authUrl.searchParams.set('scope', chosenScopes.join(' '));
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');

    return {
      authorizationUrl: authUrl.href,
      state: rawState,
      scopes: chosenScopes,
      expiresAt: ts + STATE_TTL_MS
    };
  }

  async function exchangeCode({ code, codeVerifier }) {
    const creds = getCredentialsInternal();
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      code: String(code),
      redirect_uri: creds.redirectUri,
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      ...(codeVerifier ? { code_verifier: codeVerifier } : {})
    });
    const res = await fetcher(creds.authBase === 'https://www.linkedin.com' ? OAUTH_TOKEN_URL : `${creds.authBase}/oauth/v2/accessToken`, {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString()
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.access_token) {
      fail(sanitizeOAuthError(json?.error_description || json?.error || `LinkedIn token exchange failed (HTTP ${res.status}).`, creds.clientSecret), 400);
    }
    return json;
  }

  async function fetchMemberProfile(accessToken) {
    const creds = getCredentialsInternal();
    const res = await fetcher(creds.apiBase === 'https://api.linkedin.com' ? USERINFO_URL : `${creds.apiBase}/v2/userinfo`, {
      method: 'GET',
      signal: AbortSignal.timeout(15_000),
      headers: { authorization: `Bearer ${accessToken}` }
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.sub) {
      fail(sanitizeOAuthError(json?.message || `LinkedIn userinfo failed (HTTP ${res.status}).`, accessToken), 502);
    }
    return {
      memberUrn: `urn:li:person:${json.sub}`,
      displayName: String(json.name || `${json.given_name || ''} ${json.family_name || ''}`.trim() || 'LinkedIn Member').slice(0, 120),
      vanityName: String(json.email || '').slice(0, 120),
      avatarUrl: String(json.picture || '').slice(0, 500)
    };
  }

  async function discoverOrganizations(accessToken, scopes) {
    if (!scopes.some(s => ['rw_organization_admin', 'r_organization_admin', 'r_organization_social', 'w_organization_social'].includes(s))) {
      return [];
    }
    const creds = getCredentialsInternal();
    const headers = {
      authorization: `Bearer ${accessToken}`,
      'LinkedIn-Version': creds.apiVersion,
      'X-Restli-Protocol-Version': '2.0.0'
    };
    try {
      const aclRes = await fetcher(
        `${creds.apiBase}/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED&count=25`,
        { method: 'GET', signal: AbortSignal.timeout(15_000), headers }
      );
      if (!aclRes.ok) return [];
      const aclJson = await aclRes.json().catch(() => ({}));
      const orgs = [];
      for (const el of Array.isArray(aclJson?.elements) ? aclJson.elements : []) {
        const orgUrn = String(el?.organization || '');
        const match = /^urn:li:organization:(\d+)$/.exec(orgUrn);
        if (!match) continue;
        const orgId = match[1];
        let name = `Organization ${orgId}`;
        let vanity = '';
        try {
          const detailRes = await fetcher(`${creds.apiBase}/rest/organizations/${encodeURIComponent(orgId)}`, {
            method: 'GET', signal: AbortSignal.timeout(10_000), headers
          });
          if (detailRes.ok) {
            const dj = await detailRes.json().catch(() => ({}));
            name = String(dj?.localizedName || dj?.name?.localized?.en_US || name).slice(0, 120);
            vanity = String(dj?.vanityName || '').slice(0, 120);
          }
        } catch {}
        orgs.push({ organizationUrn: orgUrn, displayName: name, vanityName: vanity });
      }
      return orgs;
    } catch {
      return [];
    }
  }

  async function upsertLinkedInAccount({
    workspaceId, userId, accountType, memberUrn, organizationUrn = '', authorUrn,
    displayName, vanityName = '', avatarUrl = '', scopes, tokenData
  }) {
    const ts = now();
    const tsDb = toDbTime(db, ts);
    const expiresAt = tokenData.expires_in ? ts + Number(tokenData.expires_in) * 1000 : null;
    const refreshExpiresAt = tokenData.refresh_token_expires_in ? ts + Number(tokenData.refresh_token_expires_in) * 1000 : null;
    const capabilities = computeLinkedInCapabilities(accountType, scopes);

    const { rows: existing } = await db.query(
      'SELECT id FROM saas_linkedin_accounts WHERE workspace_id = ? AND author_urn = ?',
      [workspaceId, authorUrn]
    );
    const accountId = existing[0]?.id || ('lia_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16));

    const secretPayload = {
      accessToken: String(tokenData.access_token),
      refreshToken: String(tokenData.refresh_token || ''),
      scopes
    };
    const enc = vault.encryptJson(secretPayload);

    await db.tx(async txDb => {
      if (existing[0]) {
        await txDb.query(
          `UPDATE saas_linkedin_accounts
           SET display_name = ?, vanity_name = ?, avatar_url = ?, status = 'connected', status_detail = 'Connected via LinkedIn OAuth 2.0',
               scopes_json = ?, capabilities_json = ?, token_expires_at = ?, refresh_expires_at = ?, health_checked_at = ?, updated_at = ?
           WHERE id = ? AND workspace_id = ?`,
          [
            displayName, vanityName, avatarUrl, toDbJson(txDb, scopes), toDbJson(txDb, capabilities),
            expiresAt ? toDbTime(txDb, expiresAt) : null, refreshExpiresAt ? toDbTime(txDb, refreshExpiresAt) : null,
            tsDb, tsDb, accountId, workspaceId
          ]
        );
      } else {
        await txDb.query(
          `INSERT INTO saas_linkedin_accounts(
             id, workspace_id, account_type, member_urn, organization_urn, author_urn,
             display_name, vanity_name, avatar_url, status, status_detail,
             scopes_json, capabilities_json, token_expires_at, refresh_expires_at,
             health_checked_at, created_by, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'connected', 'Connected via LinkedIn OAuth 2.0', ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            accountId, workspaceId, accountType, memberUrn, organizationUrn, authorUrn,
            displayName, vanityName, avatarUrl, toDbJson(txDb, scopes), toDbJson(txDb, capabilities),
            expiresAt ? toDbTime(txDb, expiresAt) : null, refreshExpiresAt ? toDbTime(txDb, refreshExpiresAt) : null,
            tsDb, userId, tsDb, tsDb
          ]
        );
      }
      const { rows: credExist } = await txDb.query('SELECT account_id FROM saas_linkedin_credentials WHERE account_id = ?', [accountId]);
      if (credExist[0]) {
        await txDb.query(
          'UPDATE saas_linkedin_credentials SET credentials_enc = ?, key_version = ?, rotated_at = ?, updated_at = ? WHERE account_id = ?',
          [enc, vault.activeVersion, tsDb, tsDb, accountId]
        );
      } else {
        await txDb.query(
          'INSERT INTO saas_linkedin_credentials(account_id, workspace_id, credentials_enc, key_version, rotated_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
          [accountId, workspaceId, enc, vault.activeVersion, tsDb, tsDb]
        );
      }
    }, { userId, workspaceId });

    return { id: accountId, accountType, authorUrn, displayName, scopes, capabilities, tokenExpiresAt: expiresAt };
  }

  async function completeOAuthCallback({ code, state }) {
    if (!code || !state) fail('Authorization code and state are required.');
    const stateHash = sha256Hex(String(state));
    const { rows } = await db.query(
      "SELECT * FROM saas_oauth_states WHERE state_hash = ? AND provider = 'linkedin'",
      [stateHash]
    );
    const st = rows[0];
    if (!st) fail('Invalid or unknown OAuth state.', 400);
    if (st.used_at) fail('OAuth state has already been used.', 409);
    const exp = asMs(st.expires_at, 0);
    if (exp < now()) fail('OAuth state has expired. Start the connection again.', 400);

    await db.query('UPDATE saas_oauth_states SET used_at = ? WHERE id = ?', [toDbTime(db, now()), st.id]);

    const tokenData = await exchangeCode({ code, codeVerifier: st.code_verifier });
    const meta = typeof st.metadata_json === 'string' ? JSON.parse(st.metadata_json || '{}') : (st.metadata_json || {});
    const grantedScopes = tokenData.scope ? parseScopes(tokenData.scope) : parseScopes(meta.requestedScopes || LINKEDIN_DEFAULT_SCOPES);

    const profile = await fetchMemberProfile(tokenData.access_token);
    const connected = [];

    connected.push(await upsertLinkedInAccount({
      workspaceId: st.workspace_id,
      userId: st.user_id,
      accountType: 'member',
      memberUrn: profile.memberUrn,
      authorUrn: profile.memberUrn,
      displayName: profile.displayName,
      vanityName: profile.vanityName,
      avatarUrl: profile.avatarUrl,
      scopes: grantedScopes,
      tokenData
    }));

    const orgs = await discoverOrganizations(tokenData.access_token, grantedScopes);
    for (const org of orgs) {
      connected.push(await upsertLinkedInAccount({
        workspaceId: st.workspace_id,
        userId: st.user_id,
        accountType: 'organization',
        memberUrn: profile.memberUrn,
        organizationUrn: org.organizationUrn,
        authorUrn: org.organizationUrn,
        displayName: org.displayName,
        vanityName: org.vanityName,
        avatarUrl: '',
        scopes: grantedScopes,
        tokenData
      }));
    }

    await audit.log({
      workspaceId: st.workspace_id,
      actorUserId: st.user_id,
      eventType: 'linkedin_oauth_connected',
      resourceType: 'linkedin_account',
      resourceId: connected[0]?.id || '',
      summary: `Connected ${connected.length} LinkedIn account(s) via OAuth 2.0 (${orgs.length} organization page(s)).`
    });

    return {
      ok: true,
      workspaceId: st.workspace_id,
      redirectAfter: st.redirect_after || '#linkedin',
      accounts: connected
    };
  }

  async function refreshAccountToken(workspaceId, accountId) {
    const { rows: accRows } = await db.query(
      'SELECT * FROM saas_linkedin_accounts WHERE id = ? AND workspace_id = ?',
      [accountId, workspaceId]
    );
    const acc = accRows[0];
    if (!acc) fail('LinkedIn account not found.', 404);
    const { rows: credRows } = await db.query(
      'SELECT credentials_enc FROM saas_linkedin_credentials WHERE account_id = ? AND workspace_id = ?',
      [accountId, workspaceId]
    );
    if (!credRows[0]) fail('No stored credentials for this LinkedIn account.', 409);
    const creds = vault.decryptJson(credRows[0].credentials_enc, {});
    if (!creds.refreshToken) {
      await db.query(
        "UPDATE saas_linkedin_accounts SET status = 'token_expired', status_detail = 'Token expired and no refresh token is available. Reconnect via OAuth.', updated_at = ? WHERE id = ?",
        [toDbTime(db, now()), accountId]
      );
      fail('Token expired and no refresh token is available. Reconnect this LinkedIn account.', 401);
    }

    const cfg = getCredentialsInternal();
    const form = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: creds.refreshToken,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret
    });
    const res = await fetcher(cfg.authBase === 'https://www.linkedin.com' ? OAUTH_TOKEN_URL : `${cfg.authBase}/oauth/v2/accessToken`, {
      method: 'POST',
      signal: AbortSignal.timeout(15_000),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString()
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.access_token) {
      const msg = sanitizeOAuthError(json?.error_description || 'Token refresh rejected by LinkedIn.', cfg.clientSecret);
      await db.query(
        "UPDATE saas_linkedin_accounts SET status = 'token_expired', status_detail = ?, updated_at = ? WHERE id = ?",
        [msg, toDbTime(db, now()), accountId]
      );
      fail(msg, 401);
    }

    const ts = now();
    const tsDb = toDbTime(db, ts);
    const expiresAt = json.expires_in ? ts + Number(json.expires_in) * 1000 : null;
    const refreshExpiresAt = json.refresh_token_expires_in ? ts + Number(json.refresh_token_expires_in) * 1000 : asMs(acc.refresh_expires_at);
    const nextScopes = json.scope ? parseScopes(json.scope) : (creds.scopes || []);
    const enc = vault.encryptJson({
      accessToken: String(json.access_token),
      refreshToken: String(json.refresh_token || creds.refreshToken),
      scopes: nextScopes
    });

    await db.tx(async txDb => {
      await txDb.query(
        'UPDATE saas_linkedin_credentials SET credentials_enc = ?, key_version = ?, rotated_at = ?, updated_at = ? WHERE account_id = ?',
        [enc, vault.activeVersion, tsDb, tsDb, accountId]
      );
      await txDb.query(
        "UPDATE saas_linkedin_accounts SET status = 'connected', status_detail = 'Token refreshed successfully', scopes_json = ?, capabilities_json = ?, token_expires_at = ?, refresh_expires_at = ?, health_checked_at = ?, updated_at = ? WHERE id = ?",
        [
          toDbJson(txDb, nextScopes),
          toDbJson(txDb, computeLinkedInCapabilities(acc.account_type, nextScopes)),
          expiresAt ? toDbTime(txDb, expiresAt) : null,
          refreshExpiresAt ? toDbTime(txDb, refreshExpiresAt) : null,
          tsDb, tsDb, accountId
        ]
      );
    }, { workspaceId });

    return { accessToken: String(json.access_token), tokenExpiresAt: expiresAt, scopes: nextScopes };
  }

  return {
    getOAuthConfig,
    getCredentialsInternal,
    startOAuth,
    completeOAuthCallback,
    refreshAccountToken
  };
}

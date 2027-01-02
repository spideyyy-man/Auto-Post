// Official Instagram OAuth 2.0 supporting two STRICTLY PARTITIONED auth architectures:
// 1. Instagram API with Instagram Login (graph.instagram.com + instagram_business_* scopes; NO Facebook Page required)
// 2. Instagram API with Facebook Login (graph.facebook.com + instagram_* / pages_* scopes; Facebook Page required)
// Never mixes API hosts, token endpoints, or scope strings between the two flows.
import crypto from 'node:crypto';
import { fail, sha256Hex } from '../security.mjs';
import { asMs, toDbJson, toDbTime } from '../db/index.mjs';
import { requirePermission } from '../auth.mjs';
import { computeInstagramCapabilities } from './accounts.mjs';

export const IG_LOGIN_SCOPES = [
  'instagram_business_basic',
  'instagram_business_content_publish',
  'instagram_business_manage_comments',
  'instagram_business_manage_messages'
];

export const FB_LOGIN_SCOPES = [
  'instagram_basic',
  'instagram_content_publish',
  'instagram_manage_comments',
  'instagram_manage_messages',
  'instagram_manage_insights',
  'pages_show_list',
  'pages_messaging'
];

const STATE_TTL_MS = 10 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const b64url = buf => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const parseScopes = raw => Array.isArray(raw) ? [...new Set(raw.map(s => String(s || '').trim()).filter(Boolean))] : [...new Set(String(raw || '').split(/[\s,]+/).map(s => s.trim()).filter(Boolean))];
const redact = (msg, sec) => { let s = String(msg || 'Instagram OAuth failed.').slice(0, 300); if (sec && sec.length >= 6) s = s.replaceAll(sec, '[redacted]'); return s; };

export function createInstagramAuthService({ db, vault, audit, env = process.env, fetcher = fetch, now = Date.now }) {
  function getConfig() {
    const graphVersion = String(env?.IG_GRAPH_VERSION || env?.WA_META_GRAPH_VERSION || 'v21.0').trim();
    const igAppId = String(env?.IG_APP_ID || '').trim();
    const igAppSecret = String(env?.IG_APP_SECRET || '').trim();
    const fbAppId = String(env?.WA_META_APP_ID || env?.IG_FB_APP_ID || '').trim();
    const fbAppSecret = String(env?.WA_META_APP_SECRET || env?.IG_FB_APP_SECRET || '').trim();
    const redirectUri = String(env?.IG_REDIRECT_URI || '').trim();
    const webhookVerifyToken = String(env?.IG_WEBHOOK_VERIFY_TOKEN || '').trim();
    const igLoginReady = Boolean(igAppId && igAppSecret && redirectUri);
    const fbLoginReady = Boolean(fbAppId && fbAppSecret && redirectUri);
    const missing = [];
    if (!igAppId && !fbAppId) missing.push('IG_APP_ID (Instagram Login) or WA_META_APP_ID (Facebook Login)');
    if (!igAppSecret && !fbAppSecret) missing.push('IG_APP_SECRET or WA_META_APP_SECRET');
    if (!redirectUri) missing.push('IG_REDIRECT_URI');
    return {
      graphVersion,
      igLoginReady,
      fbLoginReady,
      configured: igLoginReady || fbLoginReady,
      redirectUri,
      webhookConfigured: Boolean((igAppSecret || fbAppSecret) && webhookVerifyToken),
      webhookUrl: '/webhooks/instagram',
      igLoginScopes: IG_LOGIN_SCOPES,
      fbLoginScopes: FB_LOGIN_SCOPES,
      missingRequirements: missing
    };
  }

  function internalSecrets() {
    return {
      graphVersion: String(env?.IG_GRAPH_VERSION || env?.WA_META_GRAPH_VERSION || 'v21.0').trim(),
      igAppId: String(env?.IG_APP_ID || '').trim(),
      igAppSecret: String(env?.IG_APP_SECRET || '').trim(),
      igApiBase: String(env?.IG_GRAPH_URL || 'https://graph.instagram.com').replace(/\/+$/, ''),
      igAuthBase: String(env?.IG_OAUTH_URL || 'https://api.instagram.com').replace(/\/+$/, ''),
      fbAppId: String(env?.WA_META_APP_ID || env?.IG_FB_APP_ID || '').trim(),
      fbAppSecret: String(env?.WA_META_APP_SECRET || env?.IG_FB_APP_SECRET || '').trim(),
      fbApiBase: String(env?.WA_META_GRAPH_URL || 'https://graph.facebook.com').replace(/\/+$/, ''),
      fbAuthBase: String(env?.IG_FB_OAUTH_URL || 'https://www.facebook.com').replace(/\/+$/, ''),
      redirectUri: String(env?.IG_REDIRECT_URI || '').trim(),
      webhookVerifyToken: String(env?.IG_WEBHOOK_VERIFY_TOKEN || '').trim()
    };
  }

  async function startOAuth(ctx, { authMode = 'instagram_login', redirectAfter = '#instagram' } = {}) {
    requirePermission(ctx, 'instagram:manage');
    const mode = authMode === 'facebook_login' ? 'facebook_login' : 'instagram_login';
    const sec = internalSecrets();
    if (!sec.redirectUri) fail('Instagram OAuth is not configured: missing IG_REDIRECT_URI.', 503);
    if (mode === 'instagram_login' && (!sec.igAppId || !sec.igAppSecret)) {
      fail('Instagram Login requires IG_APP_ID and IG_APP_SECRET.', 503);
    }
    if (mode === 'facebook_login' && (!sec.fbAppId || !sec.fbAppSecret)) {
      fail('Facebook Login requires WA_META_APP_ID (or IG_FB_APP_ID) and WA_META_APP_SECRET.', 503);
    }

    const rawState = b64url(crypto.randomBytes(24));
    const ts = now();
    const scopes = mode === 'instagram_login' ? IG_LOGIN_SCOPES : FB_LOGIN_SCOPES;
    await db.query(
      `INSERT INTO saas_oauth_states(id, workspace_id, user_id, provider, state_hash, code_verifier, redirect_after, metadata_json, expires_at, created_at)
       VALUES (?, ?, ?, 'instagram', ?, '', ?, ?, ?, ?)`,
      [
        'oas_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16),
        ctx.workspace.id, ctx.user.id, sha256Hex(rawState),
        String(redirectAfter || '#instagram').slice(0, 200),
        toDbJson(db, { authMode: mode, scopes }),
        toDbTime(db, ts + STATE_TTL_MS), toDbTime(db, ts)
      ]
    );

    let authorizationUrl;
    if (mode === 'instagram_login') {
      const u = new URL(`${sec.igAuthBase}/oauth/authorize`);
      u.searchParams.set('client_id', sec.igAppId);
      u.searchParams.set('redirect_uri', sec.redirectUri);
      u.searchParams.set('scope', scopes.join(','));
      u.searchParams.set('response_type', 'code');
      u.searchParams.set('state', rawState);
      authorizationUrl = u.href;
    } else {
      const u = new URL(`${sec.fbAuthBase}/${sec.graphVersion}/dialog/oauth`);
      u.searchParams.set('client_id', sec.fbAppId);
      u.searchParams.set('redirect_uri', sec.redirectUri);
      u.searchParams.set('scope', scopes.join(','));
      u.searchParams.set('response_type', 'code');
      u.searchParams.set('state', rawState);
      authorizationUrl = u.href;
    }
    return { authorizationUrl, state: rawState, authMode: mode, scopes, expiresAt: ts + STATE_TTL_MS };
  }

  async function upsertAccount({ workspaceId, userId, authMode, apiHost, igUserId, fbPageId = '', username = '', name = '', accountType = 'BUSINESS', profilePictureUrl = '', scopes, accessToken, expiresIn }) {
    const ts = now();
    const tsDb = toDbTime(db, ts);
    const expiresAt = expiresIn ? ts + Number(expiresIn) * 1000 : ts + 60 * DAY_MS;
    const caps = computeInstagramCapabilities(authMode, scopes);
    const enc = vault.encryptJson({ accessToken, scopes, authMode, apiHost });

    const { rows: existing } = await db.query('SELECT id FROM saas_instagram_accounts WHERE workspace_id = ? AND ig_user_id = ?', [workspaceId, igUserId]);
    const id = existing[0]?.id || ('iga_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16));

    await db.tx(async txDb => {
      if (existing[0]) {
        await txDb.query(
          `UPDATE saas_instagram_accounts
           SET auth_mode = ?, api_host = ?, fb_page_id = ?, username = ?, name = ?, account_type = ?, profile_picture_url = ?,
               status = 'connected', status_detail = 'Connected via official Instagram OAuth', scopes_json = ?, capabilities_json = ?,
               token_issued_at = ?, token_expires_at = ?, health_checked_at = ?, updated_at = ?
           WHERE id = ? AND workspace_id = ?`,
          [authMode, apiHost, fbPageId, username, name, accountType, profilePictureUrl, toDbJson(txDb, scopes), toDbJson(txDb, caps), tsDb, toDbTime(txDb, expiresAt), tsDb, tsDb, id, workspaceId]
        );
      } else {
        await txDb.query(
          `INSERT INTO saas_instagram_accounts(
             id, workspace_id, auth_mode, api_host, ig_user_id, fb_page_id, username, name, account_type, profile_picture_url,
             status, status_detail, scopes_json, capabilities_json, token_issued_at, token_expires_at, health_checked_at,
             created_by, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'connected', 'Connected via official Instagram OAuth', ?, ?, ?, ?, ?, ?, ?, ?)`,
          [id, workspaceId, authMode, apiHost, igUserId, fbPageId, username, name, accountType, profilePictureUrl, toDbJson(txDb, scopes), toDbJson(txDb, caps), tsDb, toDbTime(txDb, expiresAt), tsDb, userId, tsDb, tsDb]
        );
      }
      const { rows: credEx } = await txDb.query('SELECT account_id FROM saas_instagram_credentials WHERE account_id = ?', [id]);
      if (credEx[0]) {
        await txDb.query('UPDATE saas_instagram_credentials SET credentials_enc = ?, key_version = ?, rotated_at = ?, updated_at = ? WHERE account_id = ?', [enc, vault.activeVersion, tsDb, tsDb, id]);
      } else {
        await txDb.query('INSERT INTO saas_instagram_credentials(account_id, workspace_id, credentials_enc, key_version, rotated_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [id, workspaceId, enc, vault.activeVersion, tsDb, tsDb]);
      }
    }, { userId, workspaceId });

    return { id, authMode, apiHost, igUserId, fbPageId, username, name, accountType, scopes, capabilities: caps, tokenExpiresAt: expiresAt };
  }

  async function completeOAuthCallback({ code, state }) {
    if (!code || !state) fail('Authorization code and state are required.');
    const cleanCode = String(code).replace(/#_$/, ''); // Meta appends "#_" to Instagram Login codes.
    const { rows } = await db.query("SELECT * FROM saas_oauth_states WHERE state_hash = ? AND provider = 'instagram'", [sha256Hex(String(state))]);
    const st = rows[0];
    if (!st) fail('Invalid or unknown OAuth state.', 400);
    if (st.used_at) fail('OAuth state has already been used.', 409);
    if (asMs(st.expires_at, 0) < now()) fail('OAuth state expired. Start the connection again.', 400);
    await db.query('UPDATE saas_oauth_states SET used_at = ? WHERE id = ?', [toDbTime(db, now()), st.id]);

    const meta = typeof st.metadata_json === 'string' ? JSON.parse(st.metadata_json || '{}') : (st.metadata_json || {});
    const mode = meta.authMode === 'facebook_login' ? 'facebook_login' : 'instagram_login';
    const scopes = parseScopes(meta.scopes || (mode === 'instagram_login' ? IG_LOGIN_SCOPES : FB_LOGIN_SCOPES));
    const sec = internalSecrets();
    const connected = [];

    if (mode === 'instagram_login') {
      // 1. Exchange code -> short-lived IG user token (1h)
      const form = new URLSearchParams({
        client_id: sec.igAppId,
        client_secret: sec.igAppSecret,
        grant_type: 'authorization_code',
        redirect_uri: sec.redirectUri,
        code: cleanCode
      });
      const tokRes = await fetcher(`${sec.igAuthBase}/oauth/access_token`, { method: 'POST', signal: AbortSignal.timeout(15_000), headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form.toString() });
      const tokJson = await tokRes.json().catch(() => ({}));
      if (!tokRes.ok || !tokJson?.access_token) fail(redact(tokJson?.error_message || tokJson?.error?.message || 'Instagram token exchange failed.', sec.igAppSecret), 400);

      // 2. Upgrade to 60-day long-lived token via ig_exchange_token on graph.instagram.com
      const exRes = await fetcher(`${sec.igApiBase}/access_token?grant_type=ig_exchange_token&client_secret=${encodeURIComponent(sec.igAppSecret)}&access_token=${encodeURIComponent(tokJson.access_token)}`, { method: 'GET', signal: AbortSignal.timeout(15_000) });
      const exJson = await exRes.json().catch(() => ({}));
      const longToken = exRes.ok && exJson?.access_token ? exJson.access_token : tokJson.access_token;
      const expiresIn = exJson?.expires_in || 60 * 86400;

      // 3. Profile lookup on graph.instagram.com
      const meRes = await fetcher(`${sec.igApiBase}/me?fields=user_id,id,username,name,account_type,profile_picture_url&access_token=${encodeURIComponent(longToken)}`, { method: 'GET', signal: AbortSignal.timeout(15_000) });
      const meJson = await meRes.json().catch(() => ({}));
      if (!meRes.ok || (!meJson?.user_id && !meJson?.id)) fail(redact(meJson?.error?.message || 'Could not load Instagram profile.', longToken), 502);

      connected.push(await upsertAccount({
        workspaceId: st.workspace_id, userId: st.user_id,
        authMode: 'instagram_login', apiHost: 'https://graph.instagram.com',
        igUserId: String(meJson.user_id || meJson.id),
        username: String(meJson.username || ''), name: String(meJson.name || meJson.username || 'Instagram Account'),
        accountType: String(meJson.account_type || 'BUSINESS').toUpperCase(),
        profilePictureUrl: String(meJson.profile_picture_url || ''),
        scopes: tokJson.permissions ? parseScopes(tokJson.permissions) : scopes,
        accessToken: String(longToken), expiresIn
      }));
    } else {
      // Facebook Login path (graph.facebook.com) — discovers linked Facebook Pages & IG Business accounts
      const tokRes = await fetcher(`${sec.fbApiBase}/${sec.graphVersion}/oauth/access_token?client_id=${encodeURIComponent(sec.fbAppId)}&client_secret=${encodeURIComponent(sec.fbAppSecret)}&redirect_uri=${encodeURIComponent(sec.redirectUri)}&code=${encodeURIComponent(cleanCode)}`, { method: 'GET', signal: AbortSignal.timeout(15_000) });
      const tokJson = await tokRes.json().catch(() => ({}));
      if (!tokRes.ok || !tokJson?.access_token) fail(redact(tokJson?.error?.message || 'Facebook Login token exchange failed.', sec.fbAppSecret), 400);

      const exRes = await fetcher(`${sec.fbApiBase}/${sec.graphVersion}/oauth/access_token?grant_type=fb_exchange_token&client_id=${encodeURIComponent(sec.fbAppId)}&client_secret=${encodeURIComponent(sec.fbAppSecret)}&fb_exchange_token=${encodeURIComponent(tokJson.access_token)}`, { method: 'GET', signal: AbortSignal.timeout(15_000) });
      const exJson = await exRes.json().catch(() => ({}));
      const userToken = exRes.ok && exJson?.access_token ? exJson.access_token : tokJson.access_token;

      const pagesRes = await fetcher(`${sec.fbApiBase}/${sec.graphVersion}/me/accounts?fields=id,name,access_token,instagram_business_account{id,username,name,profile_picture_url}&access_token=${encodeURIComponent(userToken)}`, { method: 'GET', signal: AbortSignal.timeout(15_000) });
      const pagesJson = await pagesRes.json().catch(() => ({}));
      if (!pagesRes.ok) fail(redact(pagesJson?.error?.message || 'Failed to discover Facebook Pages.', userToken), 502);

      for (const pg of Array.isArray(pagesJson?.data) ? pagesJson.data : []) {
        const ig = pg?.instagram_business_account;
        if (!ig?.id) continue;
        connected.push(await upsertAccount({
          workspaceId: st.workspace_id, userId: st.user_id,
          authMode: 'facebook_login', apiHost: 'https://graph.facebook.com',
          igUserId: String(ig.id), fbPageId: String(pg.id),
          username: String(ig.username || ''), name: String(ig.name || ig.username || pg.name || 'Instagram Business'),
          accountType: 'BUSINESS', profilePictureUrl: String(ig.profile_picture_url || ''),
          scopes, accessToken: String(pg.access_token || userToken), expiresIn: exJson?.expires_in || 60 * 86400
        }));
      }
      if (!connected.length) fail('No Instagram Professional account linked to your Facebook Pages was found.', 400);
    }

    await audit.log({ workspaceId: st.workspace_id, actorUserId: st.user_id, eventType: 'instagram_oauth_connected', resourceType: 'instagram_account', resourceId: connected[0]?.id || '', summary: `Connected ${connected.length} Instagram account(s) via ${mode}.` });
    return { ok: true, workspaceId: st.workspace_id, redirectAfter: st.redirect_after || '#instagram', accounts: connected };
  }

  async function refreshAccountToken(workspaceId, accountId) {
    const { rows: accRows } = await db.query('SELECT * FROM saas_instagram_accounts WHERE id = ? AND workspace_id = ?', [accountId, workspaceId]);
    const acc = accRows[0];
    if (!acc) fail('Instagram account not found.', 404);
    const { rows: credRows } = await db.query('SELECT credentials_enc FROM saas_instagram_credentials WHERE account_id = ? AND workspace_id = ?', [accountId, workspaceId]);
    if (!credRows[0]) fail('Instagram credentials missing. Reconnect this account.', 409);
    const creds = vault.decryptJson(credRows[0].credentials_enc, {});
    if (acc.auth_mode !== 'instagram_login') {
      fail('Facebook Login Page tokens cannot use ig_refresh_token. Reconnect via Facebook Login to rotate.', 400);
    }
    const issued = asMs(acc.token_issued_at, 0);
    if (issued && now() - issued < DAY_MS) {
      fail('Instagram long-lived tokens must be at least 24 hours old before refreshing.', 400);
    }
    const sec = internalSecrets();
    const res = await fetcher(`${sec.igApiBase}/refresh_access_token?grant_type=ig_refresh_token&access_token=${encodeURIComponent(creds.accessToken)}`, { method: 'GET', signal: AbortSignal.timeout(15_000) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.access_token) {
      await db.query("UPDATE saas_instagram_accounts SET status = 'token_expired', status_detail = ?, updated_at = ? WHERE id = ?", [redact(json?.error?.message, creds.accessToken), toDbTime(db, now()), accountId]);
      fail(redact(json?.error?.message || 'Instagram token refresh failed.', creds.accessToken), 401);
    }
    const ts = now();
    const expiresAt = ts + Number(json.expires_in || 60 * 86400) * 1000;
    const enc = vault.encryptJson({ ...creds, accessToken: String(json.access_token) });
    await db.tx(async txDb => {
      await txDb.query('UPDATE saas_instagram_credentials SET credentials_enc = ?, key_version = ?, rotated_at = ?, updated_at = ? WHERE account_id = ?', [enc, vault.activeVersion, toDbTime(txDb, ts), toDbTime(txDb, ts), accountId]);
      await txDb.query("UPDATE saas_instagram_accounts SET status = 'connected', status_detail = 'Token refreshed (+60 days)', token_issued_at = ?, token_expires_at = ?, updated_at = ? WHERE id = ?", [toDbTime(txDb, ts), toDbTime(txDb, expiresAt), toDbTime(txDb, ts), accountId]);
    }, { workspaceId });
    return { ok: true, tokenExpiresAt: expiresAt };
  }

  return { getConfig, internalSecrets, startOAuth, completeOAuthCallback, refreshAccountToken };
}

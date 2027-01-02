// Instagram account management, strict per-auth-mode capability registry, and Graph API client.
import { fail, redactSecrets } from '../security.mjs';
import { asJson, asMs, toDbTime } from '../db/index.mjs';
import { requirePermission } from '../auth.mjs';

export const IG_REELS_WEBHOOK_NOTE =
  'Meta supports private replies to post and Reel comments (within 7 days, strictly 1 private reply per comment, 750/hr per account). ' +
  'Because Meta webhook delivery on certain Reels/albums can vary by account & App Review status, verify live delivery before relying on real-time triggers; Content OS also provides manual comment sync.';

export function computeInstagramCapabilities(authMode, rawScopes = []) {
  const scopes = new Set(Array.isArray(rawScopes) ? rawScopes : []);
  const has = (...keys) => keys.some(k => scopes.has(k));
  const isIg = authMode === 'instagram_login';
  const canPublish = isIg ? has('instagram_business_content_publish') : has('instagram_content_publish');
  const canReadComments = isIg ? has('instagram_business_manage_comments') : has('instagram_manage_comments');
  const canReplyComments = canReadComments;
  const canManageMessages = isIg
    ? has('instagram_business_manage_messages')
    : (has('instagram_manage_messages') && has('pages_messaging'));
  const canSendPrivateReply = canReadComments && canManageMessages;
  const canReadInsights = isIg ? false : has('instagram_manage_insights');
  return {
    authMode,
    apiHost: isIg ? 'https://graph.instagram.com' : 'https://graph.facebook.com',
    scopes: [...scopes],
    canPublish,
    canReadComments,
    canReplyComments,
    canManageMessages,
    canSendPrivateReply,
    canReadInsights,
    privateReplyWindowDays: 7,
    maxPrivateRepliesPerComment: 1,
    privateReplyRatePerHour: 750,
    dmStandardWindowHours: 24,
    humanAgentWindowDays: 7,
    dailyPublishingQuotaDefault: 50,
    quickReplyMaxCount: 13,
    quickReplyMaxTitleLength: 20,
    reelsWebhookNote: IG_REELS_WEBHOOK_NOTE,
    insightsNote: isIg
      ? 'Advanced demographic/audience insights require Facebook Login (graph.facebook.com) with instagram_manage_insights.'
      : ''
  };
}

export function mapInstagramAccount(r) {
  if (!r) return null;
  const scopes = asJson(r.scopes_json ?? r.scopesJson, []);
  const caps = asJson(r.capabilities_json ?? r.capabilitiesJson, null) || computeInstagramCapabilities(r.auth_mode, scopes);
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    authMode: r.auth_mode,
    apiHost: r.api_host,
    igUserId: r.ig_user_id,
    fbPageId: r.fb_page_id || '',
    username: r.username || '',
    name: r.name || r.username || 'Instagram Account',
    accountType: r.account_type || 'BUSINESS',
    profilePictureUrl: r.profile_picture_url || '',
    status: r.status,
    statusDetail: r.status_detail || '',
    scopes,
    capabilities: { ...caps, reelsWebhookNote: IG_REELS_WEBHOOK_NOTE },
    tokenIssuedAt: asMs(r.token_issued_at),
    tokenExpiresAt: asMs(r.token_expires_at),
    healthCheckedAt: asMs(r.health_checked_at),
    lastSyncedAt: asMs(r.last_synced_at),
    createdAt: asMs(r.created_at),
    updatedAt: asMs(r.updated_at)
  };
}

export function assertInstagramCapability(account, capKey) {
  if (!account?.capabilities?.[capKey]) {
    fail(`Instagram account @${account?.username || account?.igUserId || ''} lacks required permission (${capKey}). Reconnect with the required Meta scopes.`, 403);
  }
  return true;
}

export function createInstagramAccountsService({ db, vault, igAuth, audit, events, fetcher = fetch, now = Date.now }) {
  async function requireAccount(workspaceId, accountId) {
    if (!accountId) fail('Choose an Instagram account.');
    const { rows } = await db.query('SELECT * FROM saas_instagram_accounts WHERE id = ? AND workspace_id = ?', [accountId, workspaceId]);
    if (!rows[0]) fail('Instagram account not found in this workspace.', 404);
    return mapInstagramAccount(rows[0]);
  }

  async function listAccounts(ctx) {
    requirePermission(ctx, 'instagram:read');
    const { rows } = await db.query('SELECT * FROM saas_instagram_accounts WHERE workspace_id = ? ORDER BY created_at DESC', [ctx.workspace.id]);
    return {
      accounts: rows.map(mapInstagramAccount),
      oauthConfig: igAuth.getConfig(),
      limitations: { reelsWebhook: IG_REELS_WEBHOOK_NOTE }
    };
  }

  async function getAccessToken(workspaceId, accountId) {
    const acc = await requireAccount(workspaceId, accountId);
    if (acc.status === 'disconnected') fail(`Instagram account @${acc.username} is disconnected.`, 409);
    const { rows } = await db.query('SELECT credentials_enc FROM saas_instagram_credentials WHERE account_id = ? AND workspace_id = ?', [accountId, workspaceId]);
    if (!rows[0]) fail('Instagram credentials missing. Reconnect via OAuth.', 409);
    const creds = vault.decryptJson(rows[0].credentials_enc, {});
    if (!creds.accessToken) fail('Stored Instagram access token is empty.', 409);
    return { accessToken: creds.accessToken, account: acc };
  }

  // Executes a Graph API call strictly against the account's own auth-mode host (never cross-hosts).
  async function igGraphFetch({ workspaceId, accountId, path: apiPath, method = 'GET', body = undefined, timeoutMs = 20_000 }) {
    const { accessToken, account } = await getAccessToken(workspaceId, accountId);
    const sec = igAuth.internalSecrets();
    const host = account.authMode === 'instagram_login' ? sec.igApiBase : sec.fbApiBase;
    const versionPrefix = `/${sec.graphVersion}`;
    const fullUrl = /^https?:\/\//i.test(apiPath) ? apiPath : `${host}${versionPrefix}${apiPath.startsWith('/') ? '' : '/'}${apiPath}`;
    const sep = fullUrl.includes('?') ? '&' : '?';
    const url = method === 'GET' ? `${fullUrl}${sep}access_token=${encodeURIComponent(accessToken)}` : fullUrl;
    const res = await fetcher(url, {
      method,
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        authorization: `Bearer ${accessToken}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {})
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    });
    const text = await res.text().catch(() => '');
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch {}
    if (!res.ok) {
      const errCode = Number(json?.error?.code || 0);
      const safe = redactSecrets(json?.error?.message || text || `Instagram Graph error (HTTP ${res.status}).`, [accessToken]).slice(0, 300);
      if (res.status === 401 || errCode === 190) {
        await db.query("UPDATE saas_instagram_accounts SET status = 'token_expired', status_detail = ?, updated_at = ? WHERE id = ? AND workspace_id = ?", [safe, toDbTime(db, now()), accountId, workspaceId]);
      }
      return { ok: false, status: res.status, code: errCode, subcode: Number(json?.error?.error_subcode || 0), json, error: safe };
    }
    return { ok: true, status: res.status, json };
  }

  async function checkHealth(ctx, accountId) {
    requirePermission(ctx, 'instagram:read');
    const wsId = ctx.workspace.id;
    const acc = await requireAccount(wsId, accountId);
    const res = await igGraphFetch({ workspaceId: wsId, accountId, path: `/${encodeURIComponent(acc.igUserId)}?fields=id,username` });
    const tsDb = toDbTime(db, now());
    const nextStatus = res.ok ? 'connected' : (res.status === 401 || res.code === 190) ? 'token_expired' : 'error';
    await db.query('UPDATE saas_instagram_accounts SET status = ?, status_detail = ?, health_checked_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?', [nextStatus, res.ok ? 'Healthy' : res.error, tsDb, tsDb, accountId, wsId]);
    events?.publish(wsId, 'instagram_account_health', { accountId, status: nextStatus });
    return { ok: res.ok, account: await requireAccount(wsId, accountId) };
  }

  async function disconnectAccount(ctx, accountId) {
    requirePermission(ctx, 'instagram:manage');
    const wsId = ctx.workspace.id;
    await requireAccount(wsId, accountId);
    await db.tx(async txDb => {
      await txDb.query('DELETE FROM saas_instagram_credentials WHERE account_id = ? AND workspace_id = ?', [accountId, wsId]);
      await txDb.query("UPDATE saas_instagram_accounts SET status = 'disconnected', status_detail = 'Disconnected by admin.', updated_at = ? WHERE id = ? AND workspace_id = ?", [toDbTime(db, now()), accountId, wsId]);
    }, { userId: ctx.user.id, workspaceId: wsId });
    await audit.log({ workspaceId: wsId, actorUserId: ctx.user.id, eventType: 'instagram_disconnected', resourceType: 'instagram_account', resourceId: accountId, summary: 'Disconnected Instagram account and purged encrypted tokens.' });
    return { ok: true, account: await requireAccount(wsId, accountId) };
  }

  async function deleteAccount(ctx, accountId) {
    requirePermission(ctx, 'instagram:manage');
    const wsId = ctx.workspace.id;
    const acc = await requireAccount(wsId, accountId);
    await db.query('DELETE FROM saas_instagram_accounts WHERE id = ? AND workspace_id = ?', [accountId, wsId]);
    await audit.log({ workspaceId: wsId, actorUserId: ctx.user.id, eventType: 'instagram_deleted', resourceType: 'instagram_account', resourceId: accountId, summary: `Deleted Instagram account @${acc.username}.` });
    return { ok: true };
  }

  return { requireAccount, listAccounts, getAccessToken, igGraphFetch, checkHealth, disconnectAccount, deleteAccount };
}

// Multi-tenant WhatsApp account & provider service.
// Meta Cloud API is the primary production provider; Baileys is retained as an optional local compatibility adapter.
// Webhook routing resolves (workspace_id, account_id) strictly from trusted Meta phone_number_id — never from browser IDs.
import { randomBytes, randomUUID } from 'node:crypto';
import { fail, safeEqual, sha256Hex, verifyMetaWebhookSignature } from '../security.mjs';
import { asBool, asJson, asMs, toDbBool, toDbJson, toDbTime } from '../db/index.mjs';
import { requirePermission } from '../auth.mjs';
import { createMetaCloudProvider } from '../../workers/whatsapp/provider-meta.mjs';
import {
  PROVIDER_CAPABILITIES,
  buildMetaInteractivePayload,
  extractInteractiveFromMetaMessage,
  renderInteractiveFallbackText,
  validateInteractiveMessage
} from './interactive.mjs';

const digitsOnly = v => String(v ?? '').replace(/\D+/g, '');

export function createWhatsAppAccountsService({
  db,
  vault,
  audit,
  events,
  env = process.env,
  fetcher = fetch,
  now = Date.now,
  onInboundMessage = null,
  onStatusUpdate = null
}) {
  const meta = createMetaCloudProvider({ fetcher, env, now });
  const graphBase = String(env?.WA_META_GRAPH_URL || 'https://graph.facebook.com').replace(/\/+$/, '') + '/' + String(env?.WA_META_GRAPH_VERSION || 'v21.0').replace(/^\/+|\/+$/g, '');

  function mapAccount(row) {
    if (!row) return null;
    const provider = row.provider;
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      clientName: row.client_name,
      displayName: row.display_name,
      phoneNumber: row.phone_number || '',
      provider,
      capabilities: PROVIDER_CAPABILITIES[provider] || PROVIDER_CAPABILITIES.meta_cloud,
      status: row.status,
      statusDetail: row.status_detail || '',
      isDefault: asBool(row.is_default),
      baileysRiskAccepted: asBool(row.baileys_risk_accepted),
      meta: provider === 'meta_cloud' ? {
        businessId: row.meta_business_id || '',
        wabaId: row.meta_waba_id || '',
        phoneNumberId: row.meta_phone_number_id || '',
        appId: row.meta_app_id || '',
        webhookVerified: asBool(row.meta_webhook_verified),
        webhookPath: `/webhooks/meta/${row.id}`,
        qualityRating: row.quality_rating || '',
        messagingLimitTier: row.messaging_limit_tier || '',
        tokenExpiresAt: asMs(row.token_expires_at),
        healthCheckedAt: asMs(row.health_checked_at),
        hasAccessToken: Boolean(row.has_creds ?? false)
      } : null,
      allocation: {
        mode: row.allocation_mode || 'shared',
        percent: Number(row.allocation_percent || 0),
        messageLimit: Number(row.allocation_message_limit || 0),
        creditsUsed: Number(row.allocation_credits_used || 0),
        messagesUsed: Number(row.allocation_messages_used || 0),
        cycleStartedAt: asMs(row.allocation_cycle_started_at)
      },
      lastConnectedAt: asMs(row.last_connected_at),
      createdAt: asMs(row.created_at),
      updatedAt: asMs(row.updated_at)
    };
  }

  async function requireAccount(workspaceId, accountId) {
    if (!accountId) fail('WhatsApp account ID is required.');
    const { rows } = await db.query(
      `SELECT a.*, CASE WHEN c.credentials_enc IS NOT NULL AND c.credentials_enc <> '' THEN 1 ELSE 0 END AS has_creds
       FROM saas_whatsapp_accounts a
       LEFT JOIN saas_whatsapp_credentials c ON c.account_id = a.id
       WHERE a.id = ? AND a.workspace_id = ?`,
      [accountId, workspaceId]
    );
    if (!rows[0]) fail('WhatsApp account not found.', 404);
    return rows[0];
  }

  async function loadCredentials(accountId) {
    const { rows } = await db.query('SELECT credentials_enc, key_version FROM saas_whatsapp_credentials WHERE account_id = ?', [accountId]);
    if (!rows[0]?.credentials_enc) return {};
    return vault.decryptJson(rows[0].credentials_enc, {});
  }

  async function saveCredentials(workspaceId, accountId, creds, txDb = db) {
    const enc = vault.encryptJson(creds);
    const tsDb = toDbTime(txDb, now());
    await txDb.query(
      `INSERT INTO saas_whatsapp_credentials(account_id, workspace_id, credentials_enc, key_version, rotated_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (account_id) DO UPDATE SET credentials_enc = excluded.credentials_enc, key_version = excluded.key_version, rotated_at = excluded.rotated_at, updated_at = excluded.updated_at`,
      [accountId, workspaceId, enc, vault.activeVersion, tsDb, tsDb]
    );
  }

  async function listAccounts(ctx) {
    requirePermission(ctx, 'accounts:read');
    const { rows } = await db.query(
      `SELECT a.*, CASE WHEN c.credentials_enc IS NOT NULL AND c.credentials_enc <> '' THEN 1 ELSE 0 END AS has_creds
       FROM saas_whatsapp_accounts a
       LEFT JOIN saas_whatsapp_credentials c ON c.account_id = a.id
       WHERE a.workspace_id = ?
       ORDER BY a.is_default DESC, a.created_at ASC`,
      [ctx.workspace.id]
    );
    return {
      accounts: rows.map(mapAccount),
      metaConfig: meta.getOnboardingConfig()
    };
  }

  async function createAccount(ctx, input = {}) {
    requirePermission(ctx, 'accounts:manage');
    const provider = input.provider === 'baileys' ? 'baileys' : 'meta_cloud';
    if (provider === 'baileys' && input.riskAccepted !== true) {
      fail('You must accept the unofficial Baileys account restriction risk disclosure.');
    }
    const clientName = String(input.clientName || ctx.workspace.name).trim().slice(0, 80);
    const displayName = String(input.displayName || '').trim().slice(0, 80);
    if (!displayName) fail('Account display name is required.');

    const wsId = ctx.workspace.id;
    const { rows: subRows } = await db.query('SELECT account_limit AS lim FROM saas_subscriptions WHERE workspace_id = ?', [wsId]);
    const accountLimit = Number(subRows[0]?.lim || 5);
    const { rows: cntRows } = await db.query('SELECT count(*) AS cnt FROM saas_whatsapp_accounts WHERE workspace_id = ?', [wsId]);
    if (Number(cntRows[0]?.cnt || 0) >= accountLimit) fail(`Account limit reached (${accountLimit}). Upgrade plan to add more numbers.`, 409);

    const id = 'wa_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const isDefault = Number(cntRows[0]?.cnt || 0) === 0;
    const tsDb = toDbTime(db, now());
    const verifyToken = provider === 'meta_cloud' ? randomBytes(18).toString('base64url') : '';
    const verifyTokenHash = verifyToken ? sha256Hex(verifyToken) : '';

    await db.query(
      `INSERT INTO saas_whatsapp_accounts(
         id, workspace_id, client_name, display_name, phone_number, provider, status, status_detail,
         is_default, baileys_risk_accepted, meta_verify_token_hash, allocation_mode, allocation_cycle_started_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'shared', ?, ?, ?)`,
      [
        id, wsId, clientName, displayName, digitsOnly(input.phoneNumber || ''), provider,
        provider === 'meta_cloud' ? 'setup_incomplete' : 'unlinked',
        provider === 'meta_cloud' ? 'Complete Meta Graph API credentials and webhook verification.' : 'Optional local compatibility adapter. Pair QR in local mode.',
        toDbBool(db, isDefault), toDbBool(db, provider === 'baileys' && input.riskAccepted === true),
        verifyTokenHash, tsDb, tsDb, tsDb
      ]
    );
    await audit.log({
      workspaceId: wsId,
      actorUserId: ctx.user.id,
      eventType: 'account_created',
      resourceType: 'whatsapp_account',
      resourceId: id,
      summary: `Added ${provider === 'meta_cloud' ? 'Meta Cloud API' : 'Baileys (optional)'} account "${displayName}".`
    });
    const created = await requireAccount(wsId, id);
    return {
      account: mapAccount(created),
      ...(verifyToken && { generatedVerifyToken: verifyToken })
    };
  }

  async function configureMeta(ctx, accountId, input = {}) {
    requirePermission(ctx, 'accounts:manage');
    const wsId = ctx.workspace.id;
    const row = await requireAccount(wsId, accountId);
    if (row.provider !== 'meta_cloud') fail('Meta configuration applies only to Meta Cloud API accounts.');

    const existing = await loadCredentials(accountId);
    const phoneNumberId = String(input.phoneNumberId ?? row.meta_phone_number_id ?? '').trim();
    const wabaId = String(input.wabaId ?? row.meta_waba_id ?? '').trim();
    const businessId = String(input.businessId ?? row.meta_business_id ?? '').trim();
    const appId = String(input.appId ?? row.meta_app_id ?? '').trim();

    const nextCreds = {
      ...existing,
      ...(input.accessToken ? { accessToken: String(input.accessToken).trim() } : {}),
      ...(input.appSecret ? { appSecret: String(input.appSecret).trim() } : {}),
      ...(input.verifyToken ? { verifyToken: String(input.verifyToken).trim() } : {})
    };
    const tokenExpiresAt = input.tokenExpiresAt ? toDbTime(db, Number(input.tokenExpiresAt)) : row.token_expires_at;
    const verifyHash = input.verifyToken ? sha256Hex(String(input.verifyToken).trim()) : row.meta_verify_token_hash;
    const status = nextCreds.accessToken && phoneNumberId ? 'pending_verification' : 'setup_incomplete';
    const tsDb = toDbTime(db, now());

    await db.tx(async txDb => {
      if (Object.keys(nextCreds).length) await saveCredentials(wsId, accountId, nextCreds, txDb);
      await txDb.query(
        `UPDATE saas_whatsapp_accounts
         SET meta_business_id = ?, meta_waba_id = ?, meta_phone_number_id = ?, meta_app_id = ?,
             meta_verify_token_hash = ?, token_expires_at = ?, status = ?, status_detail = ?, updated_at = ?
         WHERE id = ? AND workspace_id = ?`,
        [businessId, wabaId, phoneNumberId, appId, verifyHash, tokenExpiresAt, status,
          status === 'pending_verification' ? 'Credentials encrypted. Click Verify to confirm with Meta Graph API.' : 'Add Phone Number ID and access token.',
          tsDb, accountId, wsId]
      );
      await audit.log({
        workspaceId: wsId,
        actorUserId: ctx.user.id,
        eventType: 'meta_credentials_updated',
        resourceType: 'whatsapp_account',
        resourceId: accountId,
        summary: `Updated encrypted Meta Cloud configuration for ${row.display_name}.`
      }, txDb);
    }, { userId: ctx.user.id, workspaceId: wsId });

    return { account: mapAccount(await requireAccount(wsId, accountId)) };
  }

  async function rotateCredentials(ctx, accountId, { accessToken, appSecret } = {}) {
    requirePermission(ctx, 'accounts:manage');
    const wsId = ctx.workspace.id;
    const row = await requireAccount(wsId, accountId);
    const current = await loadCredentials(accountId);
    const updated = {
      ...current,
      ...(accessToken ? { accessToken: String(accessToken).trim() } : {}),
      ...(appSecret ? { appSecret: String(appSecret).trim() } : {})
    };
    await saveCredentials(wsId, accountId, updated);
    await audit.log({
      workspaceId: wsId,
      actorUserId: ctx.user.id,
      eventType: 'credentials_rotated',
      resourceType: 'whatsapp_account',
      resourceId: accountId,
      summary: `Rotated encrypted credentials (key v${vault.activeVersion}) for ${row.display_name}.`
    });
    return { ok: true, keyVersion: vault.activeVersion };
  }

  async function verifyMetaAccount(ctx, accountId) {
    requirePermission(ctx, 'accounts:manage');
    const wsId = ctx.workspace.id;
    const row = await requireAccount(wsId, accountId);
    const creds = await loadCredentials(accountId);
    if (!row.meta_phone_number_id || !creds.accessToken) {
      return { ok: false, error: 'Phone Number ID and Access Token are required before verifying.', account: mapAccount(row) };
    }
    const res = await meta.verifyPhoneNumber({ phoneNumberId: row.meta_phone_number_id, accessToken: creds.accessToken });
    const tsDb = toDbTime(db, now());
    if (!res.ok) {
      const isExpired = /expired|session has expired|invalid oauth/i.test(res.error || '');
      await db.query(
        'UPDATE saas_whatsapp_accounts SET status = ?, status_detail = ?, health_checked_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ?',
        [isExpired ? 'token_expired' : 'disconnected', res.error.slice(0, 300), tsDb, tsDb, accountId, wsId]
      );
      return { ok: false, error: res.error, account: mapAccount(await requireAccount(wsId, accountId)) };
    }
    if (row.meta_waba_id) {
      await meta.subscribeAppToWaba({ wabaId: row.meta_waba_id, accessToken: creds.accessToken }).catch(() => {});
    }
    await db.query(
      `UPDATE saas_whatsapp_accounts
       SET status = 'open', status_detail = ?, phone_number = ?, quality_rating = ?, last_connected_at = ?, health_checked_at = ?, updated_at = ?
       WHERE id = ? AND workspace_id = ?`,
      [`Verified: ${res.verifiedName || res.displayPhoneNumber || res.phoneNumberId}`, res.phoneNumber || row.phone_number, res.qualityRating || '', tsDb, tsDb, tsDb, accountId, wsId]
    );
    await audit.log({
      workspaceId: wsId,
      actorUserId: ctx.user.id,
      eventType: 'account_connected',
      resourceType: 'whatsapp_account',
      resourceId: accountId,
      summary: `Verified Meta Cloud API connection for ${row.display_name}.`
    });
    return { ok: true, account: mapAccount(await requireAccount(wsId, accountId)) };
  }

  async function completeEmbeddedSignup(ctx, accountId, { code, wabaId = '', phoneNumberId = '', businessId = '' } = {}) {
    requirePermission(ctx, 'accounts:manage');
    const wsId = ctx.workspace.id;
    const row = await requireAccount(wsId, accountId);
    const exchanged = await meta.exchangeEmbeddedSignup({ code, wabaId, phoneNumberId });
    if (!exchanged.ok) return { ok: false, error: exchanged.error };
    await configureMeta(ctx, accountId, {
      businessId: businessId || row.meta_business_id,
      wabaId: exchanged.wabaId || row.meta_waba_id,
      phoneNumberId: exchanged.phoneNumberId || row.meta_phone_number_id,
      accessToken: exchanged.accessToken
    });
    return verifyMetaAccount(ctx, accountId);
  }

  async function deleteAccount(ctx, accountId) {
    requirePermission(ctx, 'accounts:manage');
    const wsId = ctx.workspace.id;
    const row = await requireAccount(wsId, accountId);
    await db.query('DELETE FROM saas_whatsapp_accounts WHERE id = ? AND workspace_id = ?', [accountId, wsId]);
    await audit.log({
      workspaceId: wsId,
      actorUserId: ctx.user.id,
      eventType: 'account_deleted',
      resourceType: 'whatsapp_account',
      resourceId: accountId,
      summary: `Removed WhatsApp account "${row.display_name}".`
    });
    return { ok: true };
  }

  async function listTemplates(ctx, accountId = null) {
    requirePermission(ctx, 'templates:read');
    const wsId = ctx.workspace.id;
    const params = [wsId];
    const extra = accountId ? ' AND account_id = ?' : '';
    if (accountId) params.push(accountId);
    const { rows } = await db.query(
      `SELECT id, account_id AS accountId, meta_template_id AS metaTemplateId, name, language_code AS languageCode,
              category, status, components_json AS componentsJson, rejection_reason AS rejectionReason,
              synced_at AS syncedAt, created_at AS createdAt
       FROM saas_message_templates
       WHERE workspace_id = ?${extra}
       ORDER BY updated_at DESC`,
      params
    );
    return {
      templates: rows.map(r => ({
        id: r.id,
        accountId: r.accountId || r.accountid,
        metaTemplateId: r.metaTemplateId || r.metatemplateid || '',
        name: r.name,
        languageCode: r.languageCode || r.languagecode,
        category: r.category,
        status: r.status,
        components: asJson(r.componentsJson ?? r.componentsjson, []),
        rejectionReason: r.rejectionReason || r.rejectionreason || '',
        syncedAt: asMs(r.syncedAt ?? r.syncedat),
        createdAt: asMs(r.createdAt ?? r.createdat)
      }))
    };
  }

  async function saveTemplate(ctx, input = {}) {
    requirePermission(ctx, 'templates:manage');
    const wsId = ctx.workspace.id;
    await requireAccount(wsId, input.accountId);
    const name = String(input.name || '').trim().toLowerCase();
    if (!/^[a-z0-9_]{1,512}$/.test(name)) fail('Template name must use lowercase letters, numbers, and underscores.');
    const languageCode = String(input.languageCode || 'en_US').trim() || 'en_US';
    const category = ['utility', 'authentication', 'marketing'].includes(input.category) ? input.category : 'utility';
    const status = ['draft', 'pending', 'approved', 'rejected', 'paused'].includes(input.status) ? input.status : 'draft';
    const components = Array.isArray(input.components) ? input.components : [{ type: 'BODY', text: String(input.body || '').trim() }];
    const id = 'tpl_' + randomUUID().replace(/-/g, '').slice(0, 16);
    const tsDb = toDbTime(db, now());
    await db.query(
      `INSERT INTO saas_message_templates(id, workspace_id, account_id, meta_template_id, name, language_code, category, status, components_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (account_id, name, language_code) DO UPDATE SET
         category = excluded.category, status = excluded.status, components_json = excluded.components_json, updated_at = excluded.updated_at`,
      [id, wsId, input.accountId, String(input.metaTemplateId || ''), name, languageCode, category, status, toDbJson(db, components), tsDb, tsDb]
    );
    return listTemplates(ctx, input.accountId);
  }

  async function syncMetaTemplates(ctx, accountId) {
    requirePermission(ctx, 'templates:manage');
    const wsId = ctx.workspace.id;
    const row = await requireAccount(wsId, accountId);
    const creds = await loadCredentials(accountId);
    if (!row.meta_waba_id || !creds.accessToken) fail('WABA ID and access token are required to sync templates from Meta.', 400);
    const res = await fetcher(`${graphBase}/${encodeURIComponent(row.meta_waba_id)}/message_templates?limit=100`, {
      method: 'GET',
      signal: AbortSignal.timeout(20_000),
      headers: { authorization: 'Bearer ' + creds.accessToken }
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) fail(json?.error?.message || `Meta template sync failed (HTTP ${res.status}).`, 502);
    const tsDb = toDbTime(db, now());
    for (const t of Array.isArray(json.data) ? json.data : []) {
      const cat = String(t.category || 'utility').toLowerCase();
      const st = String(t.status || 'pending').toLowerCase();
      const mappedStatus = ['approved', 'rejected', 'paused', 'pending'].includes(st) ? st : 'pending';
      await db.query(
        `INSERT INTO saas_message_templates(id, workspace_id, account_id, meta_template_id, name, language_code, category, status, components_json, rejection_reason, synced_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (account_id, name, language_code) DO UPDATE SET
           meta_template_id = excluded.meta_template_id, category = excluded.category, status = excluded.status,
           components_json = excluded.components_json, rejection_reason = excluded.rejection_reason, synced_at = excluded.synced_at, updated_at = excluded.updated_at`,
        [
          'tpl_' + randomUUID().replace(/-/g, '').slice(0, 16), wsId, accountId, String(t.id || ''),
          String(t.name || '').toLowerCase(), String(t.language || 'en_US'),
          ['utility', 'authentication', 'marketing'].includes(cat) ? cat : 'utility',
          mappedStatus, toDbJson(db, t.components || []), String(t.rejected_reason || ''), tsDb, tsDb, tsDb
        ]
      );
    }
    return listTemplates(ctx, accountId);
  }

  // Unified outbound message sender enforcing 24h window and interactive fallback transparently.
  async function sendProviderMessage(workspaceId, accountId, { to, text = '', media = null, template = null, interactive = null, lastInboundAt = null }) {
    const row = await requireAccount(workspaceId, accountId);
    const recipient = digitsOnly(to);
    if (!/^[1-9]\d{6,14}$/.test(recipient)) return { state: 'blocked', detail: 'Recipient must include country code.' };

    if (row.provider === 'meta_cloud') {
      if (!template && lastInboundAt && now() - Number(lastInboundAt) > 86_400_000) {
        return { state: 'blocked', detail: 'META_24H_WINDOW_EXPIRED: Use an approved template message outside the 24-hour customer service window.' };
      }
      const creds = await loadCredentials(accountId);
      if (!row.meta_phone_number_id || !creds.accessToken) {
        return { state: 'blocked', detail: 'Meta Cloud API credentials are incomplete.' };
      }
      let payload;
      if (template) {
        payload = {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: recipient,
          type: 'template',
          template: {
            name: String(template.name),
            language: { code: String(template.languageCode || 'en_US') },
            ...(Array.isArray(template.components) && template.components.length ? { components: template.components } : {})
          }
        };
      } else if (interactive) {
        payload = buildMetaInteractivePayload(recipient, interactive);
      } else if (media) {
        const kind = ['image', 'video', 'audio', 'document'].includes(media.kind) ? media.kind : 'document';
        payload = {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: recipient,
          type: kind,
          [kind]: { ...(media.mediaId ? { id: media.mediaId } : { link: media.url }), ...(text && kind !== 'audio' ? { caption: text } : {}) }
        };
      } else {
        payload = { messaging_product: 'whatsapp', recipient_type: 'individual', to: recipient, type: 'text', text: { preview_url: false, body: String(text) } };
      }
      const res = await fetcher(`${graphBase}/${encodeURIComponent(row.meta_phone_number_id)}/messages`, {
        method: 'POST',
        signal: AbortSignal.timeout(20_000),
        headers: { authorization: 'Bearer ' + creds.accessToken, 'content-type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.messages?.[0]?.id) {
        return { state: 'accepted', messageId: String(json.messages[0].id), payloadUsed: payload };
      }
      return {
        state: res.status >= 400 && res.status < 500 ? 'blocked' : 'uncertain',
        retryable: res.status === 429 || res.status >= 500,
        detail: String(json?.error?.message || `Meta rejected message (HTTP ${res.status}).`).slice(0, 300)
      };
    }

    // Optional Baileys compatibility path: convert interactive specs to clean numbered text fallback.
    let renderedText = text;
    if (interactive) renderedText = renderInteractiveFallbackText(interactive).text;
    const msgId = 'bl_' + randomUUID().replace(/-/g, '').slice(0, 18);
    return { state: 'accepted', messageId: msgId, fallbackText: renderedText };
  }

  // Public Meta webhook verification (GET)
  async function handleMetaWebhookVerify({ url, accountId = null }) {
    const mode = url.searchParams.get('hub.mode');
    const token = url.searchParams.get('hub.verify_token') || '';
    const challenge = url.searchParams.get('hub.challenge') || '';
    if (mode !== 'subscribe' || !token) return new Response('Verification failed', { status: 403 });
    const hash = sha256Hex(token);
    const { rows } = accountId
      ? await db.query('SELECT id, workspace_id, meta_verify_token_hash FROM saas_whatsapp_accounts WHERE id = ? AND provider = ?', [accountId, 'meta_cloud'])
      : await db.query('SELECT id, workspace_id, meta_verify_token_hash FROM saas_whatsapp_accounts WHERE meta_verify_token_hash = ? AND provider = ?', [hash, 'meta_cloud']);
    const match = rows.find(r => r.meta_verify_token_hash && safeEqual(r.meta_verify_token_hash, hash));
    if (!match) return new Response('Forbidden', { status: 403 });
    await db.query('UPDATE saas_whatsapp_accounts SET meta_webhook_verified = ?, updated_at = ? WHERE id = ?', [toDbBool(db, true), toDbTime(db, now()), match.id]);
    await audit.log({
      workspaceId: match.workspace_id,
      eventType: 'webhook_verified',
      resourceType: 'whatsapp_account',
      resourceId: match.id,
      summary: 'Meta Cloud webhook verified successfully.'
    });
    return new Response(challenge, { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }

  // Public Meta webhook ingestion (POST) — workspace is strictly derived from meta_phone_number_id.
  async function handleMetaWebhookEvent({ rawBody, headers, accountId = null }) {
    let payload;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return Response.json({ error: 'Invalid JSON' }, { status: 400 });
    }
    const sig = headers.get('x-hub-signature-256') || '';
    const batches = meta.normalizeWebhookPayload(payload);
    let processed = 0;
    let duplicates = 0;

    // Also pull raw interactive metadata so button/list option IDs survive normalization intact.
    const rawInteractiveById = new Map();
    for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
      for (const ch of Array.isArray(entry?.changes) ? entry.changes : []) {
        for (const m of Array.isArray(ch?.value?.messages) ? ch.value.messages : []) {
          const parsed = extractInteractiveFromMetaMessage(m);
          if (parsed && m.id) rawInteractiveById.set(String(m.id), parsed);
        }
      }
    }

    for (const batch of batches) {
      const { rows } = accountId
        ? await db.query('SELECT * FROM saas_whatsapp_accounts WHERE id = ? AND provider = ?', [accountId, 'meta_cloud'])
        : await db.query('SELECT * FROM saas_whatsapp_accounts WHERE provider = ? AND meta_phone_number_id = ?', ['meta_cloud', batch.phoneNumberId]);
      const acc = rows[0];
      if (!acc) continue;
      if (batch.phoneNumberId && acc.meta_phone_number_id && batch.phoneNumberId !== acc.meta_phone_number_id) continue;

      const creds = await loadCredentials(acc.id);
      const appSecret = creds.appSecret || String(env?.WA_META_APP_SECRET || '').trim();
      if (!appSecret || !verifyMetaWebhookSignature(rawBody, sig, appSecret)) {
        await audit.log({
          workspaceId: acc.workspace_id,
          eventType: 'webhook_signature_rejected',
          resourceType: 'whatsapp_account',
          resourceId: acc.id,
          summary: 'Rejected Meta webhook with invalid or missing HMAC signature.'
        });
        return Response.json({ error: 'Invalid webhook signature' }, { status: 401 });
      }

      for (const msg of batch.messages) {
        const { rows: dup } = await db.query('SELECT id FROM saas_webhook_events WHERE event_key = ?', [msg.eventKey]);
        if (dup.length) { duplicates++; continue; }
        await db.query(
          `INSERT INTO saas_webhook_events(id, workspace_id, account_id, provider, event_key, event_type, status, received_at)
           VALUES (?, ?, ?, 'meta_cloud', ?, 'message', 'processed', ?)`,
          ['wh_' + randomUUID().replace(/-/g, '').slice(0, 16), acc.workspace_id, acc.id, msg.eventKey, toDbTime(db, now())]
        );
        const inter = rawInteractiveById.get(msg.entry.id);
        if (onInboundMessage) {
          await onInboundMessage({
            workspaceId: acc.workspace_id,
            accountId: acc.id,
            provider: 'meta_cloud',
            waId: msg.entry.chat,
            name: msg.entry.name || '',
            providerMessageId: msg.entry.id,
            text: inter?.text || msg.entry.text,
            messageType: inter ? 'interactive' : (msg.entry.media ? 'media' : 'text'),
            media: msg.entry.media || null,
            selectedOptionId: inter?.selectedOptionId || '',
            selectedOptionTitle: inter?.selectedOptionTitle || '',
            at: msg.entry.at
          });
        }
        processed++;
      }

      for (const st of batch.statuses) {
        const { rows: dup } = await db.query('SELECT id FROM saas_webhook_events WHERE event_key = ?', [st.eventKey]);
        if (dup.length) { duplicates++; continue; }
        await db.query(
          `INSERT INTO saas_webhook_events(id, workspace_id, account_id, provider, event_key, event_type, status, received_at)
           VALUES (?, ?, ?, 'meta_cloud', ?, 'status', 'processed', ?)`,
          ['wh_' + randomUUID().replace(/-/g, '').slice(0, 16), acc.workspace_id, acc.id, st.eventKey, toDbTime(db, now())]
        );
        if (onStatusUpdate) {
          await onStatusUpdate({
            workspaceId: acc.workspace_id,
            accountId: acc.id,
            providerMessageId: st.messageId,
            status: st.status,
            errorDetail: st.error || '',
            at: st.at
          });
        }
        processed++;
      }
    }

    return Response.json({ ok: true, processed, duplicates });
  }

  return {
    meta,
    requireAccount,
    loadCredentials,
    listAccounts,
    createAccount,
    configureMeta,
    rotateCredentials,
    verifyMetaAccount,
    completeEmbeddedSignup,
    deleteAccount,
    listTemplates,
    saveTemplate,
    syncMetaTemplates,
    sendProviderMessage,
    handleMetaWebhookVerify,
    handleMetaWebhookEvent
  };
}

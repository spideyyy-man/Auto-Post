// Central multi-account WhatsApp manager uniting workspaces, accounts, Baileys, Meta Cloud API,
// isolated per-account inboxes/automations, shared agency credits, usage analytics, webhooks, and audit logs.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { createVault, safeEqualStrings, sha256Hex, verifyMetaSignature } from './crypto.mjs';
import { DEFAULT_WORKSPACE_ID, openAgencyDb } from './db.mjs';
import { createCreditManager } from './credits.mjs';
import { createBaileysProvider } from './provider-baileys.mjs';
import { createMetaCloudProvider } from './provider-meta.mjs';
import { createInbox, entryOf, tryFlow } from './inbox.mjs';
import { fileStore } from './core.mjs';

const fail = (message, code = 400) => {
  throw Object.assign(Error(message), { code });
};

const cleanText = (v, max, label, required = false) => {
  const out = typeof v === 'string' ? v.trim() : '';
  if (required && !out) fail(`${label} is required.`);
  if (out.length > max) fail(`${label} must be ${max} characters or fewer.`);
  return out;
};

const dayKey = ts => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const monthKey = ts => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

export function createWhatsAppManager({
  dataDir,
  baileysRuntime = null,
  fetcher = fetch,
  env = process.env,
  now = Date.now,
  defaultCredits,
  pause
}) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const vault = createVault(dataDir, env);
  const agency = openAgencyDb(dataDir, { now, defaultCredits });
  const { db, logActivity, recordUsage, upsertMessageLog, updateMessageLogStatus, recordAutomationExecution } = agency;
  const credits = createCreditManager({ db, tx: agency.tx, logActivity, now });
  const meta = createMetaCloudProvider({ fetcher, env, now, ...(pause && { pause }) });

  const inboxes = new Map();
  const metaStores = new Map();

  function accountDir(accountRow) {
    if (!accountRow.storage_dir || accountRow.storage_dir === '.') return dataDir;
    const resolved = path.resolve(dataDir, accountRow.storage_dir);
    if (!resolved.startsWith(path.resolve(dataDir) + path.sep)) fail('Invalid account storage directory.', 400);
    return resolved;
  }

  function getAccountRow(accountId) {
    return db.prepare('SELECT * FROM whatsapp_accounts WHERE id = ?').get(String(accountId || ''));
  }

  function requireAccount(workspaceId = DEFAULT_WORKSPACE_ID, accountId) {
    if (!accountId) fail('Account ID is required.');
    const row = getAccountRow(accountId);
    if (!row) fail('WhatsApp account not found.', 404);
    if (row.workspace_id !== workspaceId) {
      logActivity({
        workspaceId,
        accountId: null,
        eventType: 'security_rejected',
        actor: 'authz',
        summary: `Blocked cross-workspace access attempt to account ${accountId}.`,
        metadata: { targetAccountId: accountId }
      });
      fail('WhatsApp account not found.', 404);
    }
    return row;
  }

  function resolveDefaultAccount(workspaceId = DEFAULT_WORKSPACE_ID, explicitId = null) {
    if (explicitId) return requireAccount(workspaceId, explicitId);
    const row = db.prepare(
      `SELECT * FROM whatsapp_accounts
       WHERE workspace_id = ?
       ORDER BY is_default DESC, is_legacy DESC, created_at ASC
       LIMIT 1`
    ).get(workspaceId);
    return row || null;
  }

  function readInboxFile(inboxFile, accountId = null) {
    if (!fs.existsSync(inboxFile)) return null;
    let saved;
    try {
      saved = JSON.parse(fs.readFileSync(inboxFile, 'utf8'));
    } catch {
      try { fs.copyFileSync(inboxFile, inboxFile + '.corrupt.' + now()); } catch {}
      logActivity({
        workspaceId: DEFAULT_WORKSPACE_ID,
        accountId,
        eventType: 'storage_recovery',
        actor: 'recovery',
        summary: 'Recovered from unreadable inbox file; backup copy preserved.',
        metadata: { file: path.basename(inboxFile) }
      });
      return null;
    }
    if (typeof saved?.sealed !== 'string') return saved;
    const cosVault = globalThis.cosVault;
    try {
      return JSON.parse(cosVault.open(saved.sealed));
    } catch {
      try { fs.copyFileSync(inboxFile, inboxFile + '.unreadable'); } catch {}
      logActivity({
        workspaceId: DEFAULT_WORKSPACE_ID,
        accountId,
        eventType: 'storage_recovery',
        actor: 'recovery',
        summary: 'Sealed inbox could not be decrypted; backup copy preserved.',
        metadata: { file: path.basename(inboxFile) }
      });
      return null;
    }
  }

  function writeInboxFile(inboxFile, data) {
    const text = JSON.stringify(data);
    const cosVault = globalThis.cosVault;
    fs.mkdirSync(path.dirname(inboxFile), { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      inboxFile + '.tmp',
      cosVault ? JSON.stringify({ sealed: cosVault.seal(text) }) : text,
      { mode: 0o600 }
    );
    fs.renameSync(inboxFile + '.tmp', inboxFile);
  }

  function decryptMetaCreds(accountRow) {
    if (!accountRow?.credentials_enc) return {};
    try {
      return vault.decryptJson(accountRow.credentials_enc, {});
    } catch {
      return {};
    }
  }

  function getMetaStore(accountRow) {
    let store = metaStores.get(accountRow.id);
    if (!store) {
      const dir = accountDir(accountRow);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      store = fileStore(path.join(dir, 'meta-sent.json'));
      metaStores.set(accountRow.id, store);
    }
    return store;
  }

  function readBaileysRuntimeStatus(accountRow) {
    if (accountRow.provider !== 'baileys') {
      return { status: accountRow.status, qr: '', me: accountRow.phone_number || '', lastError: accountRow.status_detail || '' };
    }
    return baileys.getStatus(accountRow.id);
  }

  function inboxFor(accountRow) {
    let box = inboxes.get(accountRow.id);
    if (box) return box;
    const dir = accountDir(accountRow);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const inboxFile = path.join(dir, 'inbox.json');
    const followupsStore = {
      schedule: opts => agency.scheduleInactivityFollowups({ workspaceId: accountRow.workspace_id, accountId: accountRow.id, ...opts }),
      cancel: opts => agency.cancelInactivityFollowups({ workspaceId: accountRow.workspace_id, accountId: accountRow.id, ...opts }),
      claimDue: (ts, limit) => agency.claimDueInactivityFollowups(accountRow.workspace_id, accountRow.id, ts, limit),
      complete: (id, patch) => agency.completeInactivityFollowup(id, patch),
      list: opts => agency.listInactivityFollowups(accountRow.workspace_id, accountRow.id, opts),
      stats: () => agency.getFollowupStats(accountRow.workspace_id, accountRow.id)
    };
    box = createInbox({
      read: () => readInboxFile(inboxFile, accountRow.id),
      write: data => writeInboxFile(inboxFile, data),
      now,
      provider: accountRow.provider,
      followupsStore,
      ...(pause && { pause }),
      download: async media => {
        const latest = getAccountRow(accountRow.id);
        if (!latest) fail('Account no longer exists.', 404);
        if (latest.provider === 'meta_cloud') {
          const creds = decryptMetaCreds(latest);
          if (!media.mediaId || !creds.accessToken) fail('Meta media credentials unavailable.', 404);
          return meta.downloadMedia({ mediaId: media.mediaId, accessToken: creds.accessToken });
        }
        return baileys.downloadMedia(latest.id, media);
      },
      send: async message => {
        const latest = getAccountRow(accountRow.id);
        if (!latest) return { status: 404, body: { state: 'blocked', detail: 'Account no longer exists.' } };
        return sendForAccount(latest.workspace_id, latest.id, {
          to: message.to,
          text: message.text,
          key: message.key,
          file: message.file,
          template: message.template,
          auto: Boolean(message.auto),
          fromInbox: true
        });
      },
      onChatTagsChange: ({ chatId, tags }) => {
        const latest = getAccountRow(accountRow.id);
        if (!latest) return;
        try {
          agency.setChatTags(latest.workspace_id, latest.id, chatId, tags);
          box.syncTagCatalog(agency.listTags(latest.workspace_id, latest.id));
        } catch {}
      },
      onTagCatalogChange: ({ action, tag, previousName }) => {
        const latest = getAccountRow(accountRow.id);
        if (!latest) return;
        try {
          if (action === 'create') {
            agency.createTag(latest.workspace_id, latest.id, { name: tag.name, color: tag.color, description: tag.description });
          } else if (action === 'update') {
            const match = agency.listTags(latest.workspace_id, latest.id).find(t => t.id === tag.id || t.name.toLowerCase() === String(previousName || tag.name).toLowerCase());
            if (match) agency.updateTag(latest.workspace_id, latest.id, { tagId: match.id, name: tag.name, color: tag.color, description: tag.description });
          } else if (action === 'delete') {
            const match = agency.listTags(latest.workspace_id, latest.id).find(t => t.id === tag.id || t.name.toLowerCase() === String(tag.name).toLowerCase());
            if (match) agency.deleteTag(latest.workspace_id, latest.id, { tagId: match.id });
          }
          box.syncTagCatalog(agency.listTags(latest.workspace_id, latest.id));
        } catch {}
      },
      onMessage: evt => {
        const latest = getAccountRow(accountRow.id);
        if (!latest) return;
        if (evt.direction === 'in') {
          recordUsage({ workspaceId: latest.workspace_id, accountId: latest.id, at: evt.at, received: 1 });
          upsertMessageLog({
            workspaceId: latest.workspace_id,
            accountId: latest.id,
            chatId: evt.chatId,
            providerMessageId: evt.messageId,
            direction: 'in',
            provider: latest.provider,
            category: evt.hasMedia ? 'media' : 'incoming',
            status: 'received',
            at: evt.at
          });
          logActivity({
            workspaceId: latest.workspace_id,
            accountId: latest.id,
            eventType: 'message_received',
            actor: latest.provider,
            summary: `Incoming message on ${latest.display_name} from ${evt.chatId}.`,
            metadata: { chatId: evt.chatId, messageId: evt.messageId, hasMedia: evt.hasMedia }
          });
        }
      },
      onAutomationEvent: entry => {
        const latest = getAccountRow(accountRow.id);
        if (!latest) return;
        recordAutomationExecution({
          id: entry.id,
          workspaceId: latest.workspace_id,
          accountId: latest.id,
          flowId: entry.flowId,
          flowName: entry.flowName,
          chatId: entry.chatId,
          triggerKind: entry.triggerKind,
          status: entry.status,
          detail: entry.detail,
          messagesSent: entry.messagesSent,
          creditsUsed: entry.creditsUsed,
          startedAt: entry.startedAt,
          finishedAt: entry.finishedAt,
          traceJson: entry.trace ?? [],
          retryCount: entry.retryCount ?? 0,
          stepIndex: entry.stepIndex ?? 0
        });
        if (entry.status !== 'running') {
          logActivity({
            workspaceId: latest.workspace_id,
            accountId: latest.id,
            eventType: entry.status === 'failed' ? 'automation_failed' : 'automation_executed',
            actor: 'automation',
            summary: `Automation "${entry.flowName}" ${entry.status} on ${latest.display_name}${entry.detail ? ': ' + entry.detail : '.'}`,
            metadata: { flowId: entry.flowId, chatId: entry.chatId, status: entry.status, messagesSent: entry.messagesSent, retryCount: entry.retryCount ?? 0 }
          });
          if (entry.status === 'failed') {
            recordUsage({ workspaceId: latest.workspace_id, accountId: latest.id, failures: 1 });
          }
        }
      }
    });
    // One-time idempotent backfill of existing inbox.json chat tags into SQLite.
    try {
      const existingSqlTags = agency.listTags(accountRow.workspace_id, accountRow.id);
      if (!existingSqlTags.length) {
        for (const item of box.getAllChatsTags()) {
          agency.setChatTags(accountRow.workspace_id, accountRow.id, item.chatId, item.tags);
        }
      }
      box.syncTagCatalog(agency.listTags(accountRow.workspace_id, accountRow.id));
    } catch {}
    inboxes.set(accountRow.id, box);
    return box;
  }

  const baileys = createBaileysProvider({
    runtime: baileysRuntime,
    resolveDir: accountId => {
      const row = getAccountRow(accountId);
      if (!row) return path.join(dataDir, 'accounts', accountId);
      return accountDir(row);
    },
    onIncoming: (accountId, m, live, fresh) => {
      const row = getAccountRow(accountId);
      if (!row) return;
      const box = inboxFor(row);
      return box.receive(entryOf(m, box.phoneOf), live, fresh);
    },
    onContacts: (accountId, contacts) => {
      const row = getAccountRow(accountId);
      if (!row) return;
      inboxFor(row).learn(contacts);
    },
    onStatus: (accountId, st) => {
      const row = getAccountRow(accountId);
      if (!row) return;
      const prevStatus = row.status;
      const ts = now();
      const phone = st.me || row.phone_number || '';
      const lastConn = st.status === 'open' ? ts : row.last_connected_at;
      db.prepare(
        `UPDATE whatsapp_accounts
         SET status = ?, status_detail = ?, phone_number = ?, last_connected_at = ?, updated_at = ?
         WHERE id = ?`
      ).run(st.status, String(st.lastError || '').slice(0, 300), phone, lastConn, ts, accountId);

      if (prevStatus !== st.status) {
        if (st.status === 'open') {
          logActivity({
            workspaceId: row.workspace_id,
            accountId,
            eventType: 'account_connected',
            actor: 'baileys',
            summary: `${row.display_name} connected via Baileys${phone ? ' (+' + phone + ')' : ''}.`,
            metadata: { provider: 'baileys', phoneNumber: phone }
          });
        } else if (['disconnected', 'unlinked'].includes(st.status)) {
          logActivity({
            workspaceId: row.workspace_id,
            accountId,
            eventType: 'account_disconnected',
            actor: 'baileys',
            summary: `${row.display_name} ${st.status}${st.lastError ? ': ' + st.lastError : '.'}`,
            metadata: { provider: 'baileys', status: st.status }
          });
        }
      }
    },
    onUnlinked: accountId => {
      const row = getAccountRow(accountId);
      if (!row) return;
      inboxFor(row).forget();
    },
    now
  });

  function statsForAccount(accountRow) {
    const usage = db.prepare(
      `SELECT COALESCE(SUM(messages_sent), 0) AS sent,
              COALESCE(SUM(messages_received), 0) AS received,
              COALESCE(SUM(automation_sent), 0) AS automationSent,
              COALESCE(SUM(media_sent), 0) AS mediaSent,
              COALESCE(SUM(templates_sent), 0) AS templatesSent,
              COALESCE(SUM(credits_consumed), 0) AS creditsConsumed,
              COALESCE(SUM(failures), 0) AS failures
       FROM usage_daily WHERE workspace_id = ? AND account_id = ?`
    ).get(accountRow.workspace_id, accountRow.id);
    const boxView = inboxFor(accountRow).view();
    const activeAutomations = boxView.flows.filter(f => f.on).length;
    const unreadCount = boxView.chats.reduce((n, c) => n + (Number(c.unread) || 0), 0);
    const needsCount = boxView.chats.filter(c => Boolean(c.needs)).length;
    return {
      messagesSent: Number(usage.sent),
      messagesReceived: Number(usage.received),
      automationSent: Number(usage.automationSent),
      mediaSent: Number(usage.mediaSent),
      templatesSent: Number(usage.templatesSent),
      creditsConsumed: Number(usage.creditsConsumed),
      failures: Number(usage.failures),
      activeAutomations,
      totalAutomations: boxView.flows.length,
      autoEnabled: Boolean(boxView.auto),
      unreadCount,
      needsCount
    };
  }

  function sanitizeAccount(accountRow, walletInput) {
    const live = readBaileysRuntimeStatus(accountRow);
    const creds = accountRow.provider === 'meta_cloud' ? decryptMetaCreds(accountRow) : {};
    const status = accountRow.provider === 'baileys' ? live.status : accountRow.status;
    const phoneNumber = accountRow.provider === 'baileys' ? (live.me || accountRow.phone_number || '') : (accountRow.phone_number || '');
    const allocation = credits.computeAccountAllocation(accountRow, walletInput);
    const stats = statsForAccount(accountRow);
    return {
      id: accountRow.id,
      workspaceId: accountRow.workspace_id,
      clientName: accountRow.client_name,
      displayName: accountRow.display_name,
      phoneNumber,
      provider: accountRow.provider,
      status,
      statusDetail: live.lastError || accountRow.status_detail || '',
      qr: accountRow.provider === 'baileys' ? (live.qr || '') : '',
      isLegacy: Boolean(accountRow.is_legacy),
      isDefault: Boolean(accountRow.is_default),
      baileysRiskAccepted: Boolean(accountRow.baileys_risk_accepted),
      meta: accountRow.provider === 'meta_cloud' ? {
        businessId: accountRow.meta_business_id || '',
        wabaId: accountRow.meta_waba_id || '',
        phoneNumberId: accountRow.meta_phone_number_id || '',
        appId: accountRow.meta_app_id || '',
        webhookVerified: Boolean(accountRow.meta_webhook_verified),
        hasAccessToken: Boolean(creds.accessToken),
        hasAppSecret: Boolean(creds.appSecret || env?.WA_META_APP_SECRET),
        hasVerifyToken: Boolean(accountRow.meta_verify_token_hash),
        webhookPath: `/webhooks/meta/${accountRow.id}`
      } : null,
      chatLink: accountRow.chat_link_number ? { number: accountRow.chat_link_number, text: accountRow.chat_link_text || '' } : null,
      remindersEnabled: Boolean(accountRow.reminders_enabled),
      allocation,
      stats,
      lastConnectedAt: accountRow.last_connected_at || null,
      createdAt: accountRow.created_at,
      updatedAt: accountRow.updated_at
    };
  }

  function listAccounts(workspaceId = DEFAULT_WORKSPACE_ID) {
    const wallet = credits.getWallet(workspaceId, { txLimit: 1 });
    const rows = db.prepare(
      `SELECT * FROM whatsapp_accounts
       WHERE workspace_id = ?
       ORDER BY is_default DESC, is_legacy DESC, created_at ASC`
    ).all(workspaceId);
    return rows.map(r => sanitizeAccount(r, wallet));
  }

  function createAccount(workspaceId = DEFAULT_WORKSPACE_ID, input = {}) {
    const provider = input.provider === 'meta_cloud' ? 'meta_cloud' : input.provider === 'baileys' ? 'baileys' : null;
    if (!provider) fail('Choose a provider: baileys or meta_cloud.');
    const clientName = cleanText(input.clientName, 80, 'Client / business name', true);
    const displayName = cleanText(input.displayName || clientName, 80, 'Account name', true);
    const phoneNumber = cleanText(String(input.phoneNumber || '').replace(/\D+/g, ''), 20, 'Phone number', false);
    const riskAccepted = Boolean(input.riskAccepted);

    if (provider === 'baileys' && !riskAccepted) {
      fail('You must acknowledge the unofficial Baileys restriction/ban risk before adding a Baileys account.');
    }

    const id = 'acc_' + randomBytes(6).toString('hex');
    const storageDir = 'accounts/' + id;
    const count = db.prepare('SELECT COUNT(*) AS n FROM whatsapp_accounts WHERE workspace_id = ?').get(workspaceId).n;
    const isDefault = count === 0 ? 1 : 0;
    const ts = now();
    const status = provider === 'meta_cloud' ? 'setup_incomplete' : 'unlinked';
    const statusDetail = provider === 'meta_cloud'
      ? 'Meta Cloud API setup incomplete: enter WABA ID, Phone Number ID, Access Token, and verify webhook.'
      : 'Not linked yet. Start linking to generate a QR code.';
    const verifyTokenRaw = provider === 'meta_cloud' ? 'cos_meta_' + randomBytes(16).toString('hex') : '';
    const verifyHash = verifyTokenRaw ? sha256Hex(verifyTokenRaw) : '';
    const initialCredsEnc = verifyTokenRaw ? vault.encryptJson({ webhookVerifyToken: verifyTokenRaw }) : '';

    agency.tx(() => {
      db.prepare(
        `INSERT INTO whatsapp_accounts(
           id, workspace_id, client_name, display_name, phone_number, provider, status, status_detail,
           storage_dir, is_legacy, is_default, baileys_risk_accepted,
           meta_verify_token_hash, credentials_enc,
           allocation_mode, allocation_percent, allocation_message_limit,
           allocation_cycle_started_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 'shared', 0, 0, ?, ?, ?)`
      ).run(
        id, workspaceId, clientName, displayName, phoneNumber, provider, status, statusDetail,
        storageDir, isDefault, provider === 'baileys' ? 1 : 0,
        verifyHash, initialCredsEnc, ts, ts, ts
      );

      if (input.allocation && typeof input.allocation === 'object') {
        credits.setAccountAllocation(workspaceId, id, {
          mode: input.allocation.mode || 'shared',
          percent: input.allocation.percent ?? 0,
          messageLimit: input.allocation.messageLimit ?? 0
        });
      }

      logActivity({
        workspaceId,
        accountId: id,
        eventType: 'account_created',
        actor: 'admin',
        summary: `Added ${provider === 'meta_cloud' ? 'Meta Cloud API' : 'Baileys'} account "${displayName}" for ${clientName}.`,
        metadata: { provider, clientName, displayName }
      });
    });

    fs.mkdirSync(path.join(dataDir, storageDir), { recursive: true, mode: 0o700 });
    const account = sanitizeAccount(getAccountRow(id));
    return { account, ...(verifyTokenRaw && { generatedVerifyToken: verifyTokenRaw }) };
  }

  function updateAccount(workspaceId = DEFAULT_WORKSPACE_ID, input = {}) {
    const row = requireAccount(workspaceId, input.accountId);
    const clientName = input.clientName !== undefined ? cleanText(input.clientName, 80, 'Client / business name', true) : row.client_name;
    const displayName = input.displayName !== undefined ? cleanText(input.displayName, 80, 'Account name', true) : row.display_name;
    const phoneNumber = input.phoneNumber !== undefined ? cleanText(String(input.phoneNumber).replace(/\D+/g, ''), 20, 'Phone number', false) : row.phone_number;
    const remindersEnabled = input.remindersEnabled !== undefined ? (input.remindersEnabled ? 1 : 0) : row.reminders_enabled;
    let chatLinkNumber = row.chat_link_number;
    let chatLinkText = row.chat_link_text;
    if (input.chatLink !== undefined) {
      if (input.chatLink === null) {
        chatLinkNumber = '';
        chatLinkText = '';
      } else {
        const cleaned = String(input.chatLink.number ?? '').replace(/[ ()+-]/g, '');
        if (cleaned && !/^[1-9]\d{6,14}$/.test(cleaned)) fail('Enter a valid WhatsApp number with country code.');
        chatLinkNumber = cleaned;
        chatLinkText = cleanText(input.chatLink.text ?? '', 300, 'Chat link text', false);
      }
    }
    const ts = now();
    agency.tx(() => {
      if (input.isDefault === true) {
        db.prepare('UPDATE whatsapp_accounts SET is_default = 0 WHERE workspace_id = ?').run(workspaceId);
      }
      db.prepare(
        `UPDATE whatsapp_accounts
         SET client_name = ?, display_name = ?, phone_number = ?, reminders_enabled = ?,
             chat_link_number = ?, chat_link_text = ?, is_default = CASE WHEN ? = 1 THEN 1 ELSE is_default END,
             updated_at = ?
         WHERE id = ? AND workspace_id = ?`
      ).run(clientName, displayName, phoneNumber, remindersEnabled, chatLinkNumber, chatLinkText, input.isDefault === true ? 1 : 0, ts, row.id, workspaceId);
      logActivity({
        workspaceId,
        accountId: row.id,
        eventType: 'account_updated',
        actor: 'admin',
        summary: `Updated settings for ${displayName}.`,
        metadata: { clientName, displayName }
      });
    });
    return { account: sanitizeAccount(getAccountRow(row.id)) };
  }

  async function deleteAccount(workspaceId = DEFAULT_WORKSPACE_ID, { accountId, confirm = false } = {}) {
    if (confirm !== true) fail('Confirmation is required to remove an account.');
    const row = requireAccount(workspaceId, accountId);
    if (row.provider === 'baileys') {
      await baileys.disconnect(row.id, { forgetSession: false }).catch(() => {});
      baileys.removeSessionState(row.id);
    }
    inboxes.delete(row.id);
    metaStores.delete(row.id);
    // Do NOT delete files on disk (especially legacy session/chat history). Only unregister from SQLite.
    agency.tx(() => {
      db.prepare('DELETE FROM whatsapp_accounts WHERE id = ? AND workspace_id = ?').run(row.id, workspaceId);
      if (row.is_default) {
        const next = db.prepare('SELECT id FROM whatsapp_accounts WHERE workspace_id = ? ORDER BY is_legacy DESC, created_at ASC LIMIT 1').get(workspaceId);
        if (next) db.prepare('UPDATE whatsapp_accounts SET is_default = 1 WHERE id = ?').run(next.id);
      }
      logActivity({
        workspaceId,
        accountId: null,
        eventType: 'account_deleted',
        actor: 'admin',
        summary: `Removed account "${row.display_name}" (${row.provider}). Session files preserved on disk.`,
        metadata: { deletedAccountId: row.id, provider: row.provider, isLegacy: Boolean(row.is_legacy) }
      });
    });
    return { deleted: true, accountId: row.id };
  }

  async function connectAccount(workspaceId = DEFAULT_WORKSPACE_ID, { accountId, acceptRisk = false } = {}) {
    const row = requireAccount(workspaceId, accountId);
    if (row.provider === 'meta_cloud') {
      return verifyMetaAccount(workspaceId, { accountId: row.id });
    }
    if (!row.baileys_risk_accepted && !acceptRisk) {
      fail('Tick the box to accept the unofficial Baileys restriction/ban risk before linking.');
    }
    if (acceptRisk && !row.baileys_risk_accepted) {
      db.prepare('UPDATE whatsapp_accounts SET baileys_risk_accepted = 1, updated_at = ? WHERE id = ?').run(now(), row.id);
    }
    const box = inboxFor(row);
    await baileys.connect(row.id, { known: box.wrote });
    return { account: sanitizeAccount(getAccountRow(row.id)) };
  }

  async function disconnectAccount(workspaceId = DEFAULT_WORKSPACE_ID, { accountId, forgetSession = false } = {}) {
    const row = requireAccount(workspaceId, accountId);
    if (row.provider === 'baileys') {
      await baileys.disconnect(row.id, { forgetSession: Boolean(forgetSession) });
      db.prepare('UPDATE whatsapp_accounts SET status = ?, status_detail = ?, updated_at = ? WHERE id = ?')
        .run(forgetSession ? 'unlinked' : 'disconnected', forgetSession ? 'Session unlinked by admin.' : 'Disconnected by admin.', now(), row.id);
    } else {
      db.prepare('UPDATE whatsapp_accounts SET status = ?, status_detail = ?, updated_at = ? WHERE id = ?')
        .run('disconnected', 'Disconnected by admin. Re-verify to reconnect.', now(), row.id);
      logActivity({
        workspaceId,
        accountId: row.id,
        eventType: 'account_disconnected',
        actor: 'admin',
        summary: `Disconnected Meta Cloud API account ${row.display_name}.`,
        metadata: { provider: 'meta_cloud' }
      });
    }
    return { account: sanitizeAccount(getAccountRow(row.id)) };
  }

  function configureMetaAccount(workspaceId = DEFAULT_WORKSPACE_ID, input = {}) {
    const row = requireAccount(workspaceId, input.accountId);
    if (row.provider !== 'meta_cloud') fail('Meta Cloud API configuration applies only to Meta Cloud accounts.');
    const existingCreds = decryptMetaCreds(row);
    const businessId = input.businessId !== undefined ? cleanText(input.businessId, 64, 'Business Portfolio ID') : row.meta_business_id;
    const wabaId = input.wabaId !== undefined ? cleanText(input.wabaId, 64, 'WhatsApp Business Account ID') : row.meta_waba_id;
    const phoneNumberId = input.phoneNumberId !== undefined ? cleanText(input.phoneNumberId, 64, 'Phone Number ID') : row.meta_phone_number_id;
    const appId = input.appId !== undefined ? cleanText(input.appId, 64, 'Meta App ID') : row.meta_app_id;

    const nextCreds = { ...existingCreds };
    if (typeof input.accessToken === 'string' && input.accessToken.trim()) nextCreds.accessToken = input.accessToken.trim();
    if (typeof input.appSecret === 'string' && input.appSecret.trim()) nextCreds.appSecret = input.appSecret.trim();
    let verifyTokenHash = row.meta_verify_token_hash;
    let returnedVerifyToken = '';
    if (typeof input.verifyToken === 'string' && input.verifyToken.trim()) {
      const vt = input.verifyToken.trim();
      if (vt.length < 8 || vt.length > 200) fail('Webhook verify token must be 8 to 200 characters.');
      nextCreds.webhookVerifyToken = vt;
      verifyTokenHash = sha256Hex(vt);
      returnedVerifyToken = vt;
    } else if (!verifyTokenHash) {
      const vt = 'cos_meta_' + randomBytes(16).toString('hex');
      nextCreds.webhookVerifyToken = vt;
      verifyTokenHash = sha256Hex(vt);
      returnedVerifyToken = vt;
    }

    const encrypted = vault.encryptJson(nextCreds);
    const readyToVerify = Boolean(phoneNumberId && nextCreds.accessToken);
    const nextStatus = readyToVerify ? 'pending_verification' : 'setup_incomplete';
    const nextDetail = readyToVerify
      ? 'Credentials saved encrypted. Verify phone number with Meta Graph API and confirm webhook.'
      : 'Setup incomplete: Phone Number ID and System User Access Token are required.';

    db.prepare(
      `UPDATE whatsapp_accounts
       SET meta_business_id = ?, meta_waba_id = ?, meta_phone_number_id = ?, meta_app_id = ?,
           meta_verify_token_hash = ?, credentials_enc = ?, status = ?, status_detail = ?, updated_at = ?
       WHERE id = ? AND workspace_id = ?`
    ).run(businessId, wabaId, phoneNumberId, appId, verifyTokenHash, encrypted, nextStatus, nextDetail, now(), row.id, workspaceId);

    logActivity({
      workspaceId,
      accountId: row.id,
      eventType: 'meta_configured',
      actor: 'admin',
      summary: `Updated encrypted Meta Cloud API settings for ${row.display_name}.`,
      metadata: { wabaId, phoneNumberId, hasAccessToken: Boolean(nextCreds.accessToken), hasAppSecret: Boolean(nextCreds.appSecret) }
    });
    return {
      account: sanitizeAccount(getAccountRow(row.id)),
      ...(returnedVerifyToken && { verifyToken: returnedVerifyToken })
    };
  }

  async function verifyMetaAccount(workspaceId = DEFAULT_WORKSPACE_ID, { accountId } = {}) {
    const row = requireAccount(workspaceId, accountId);
    if (row.provider !== 'meta_cloud') fail('Verification applies only to Meta Cloud accounts.');
    const creds = decryptMetaCreds(row);
    if (!row.meta_phone_number_id || !creds.accessToken) {
      db.prepare('UPDATE whatsapp_accounts SET status = ?, status_detail = ?, updated_at = ? WHERE id = ?')
        .run('setup_incomplete', 'Setup incomplete: enter Phone Number ID and Access Token first.', now(), row.id);
      return { ok: false, error: 'Setup incomplete: enter Phone Number ID and Access Token first.', account: sanitizeAccount(getAccountRow(row.id)) };
    }
    const result = await meta.verifyPhoneNumber({ phoneNumberId: row.meta_phone_number_id, accessToken: creds.accessToken });
    const ts = now();
    if (!result.ok) {
      db.prepare('UPDATE whatsapp_accounts SET status = ?, status_detail = ?, updated_at = ? WHERE id = ?')
        .run('setup_incomplete', result.error, ts, row.id);
      logActivity({
        workspaceId,
        accountId: row.id,
        eventType: 'webhook_failed',
        actor: 'meta_cloud',
        summary: `Meta verification failed for ${row.display_name}: ${result.error}`,
        metadata: { phoneNumberId: row.meta_phone_number_id }
      });
      return { ok: false, error: result.error, account: sanitizeAccount(getAccountRow(row.id)) };
    }
    db.prepare(
      `UPDATE whatsapp_accounts
       SET status = 'open', status_detail = ?, phone_number = ?, last_connected_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(`Verified via Meta Graph API (${result.verifiedName || result.displayPhoneNumber}).`, result.phoneNumber || row.phone_number, ts, ts, row.id);
    logActivity({
      workspaceId,
      accountId: row.id,
      eventType: 'account_connected',
      actor: 'meta_cloud',
      summary: `${row.display_name} verified and connected via Meta Cloud API (${result.displayPhoneNumber || result.phoneNumberId}).`,
      metadata: { phoneNumberId: row.meta_phone_number_id, qualityRating: result.qualityRating }
    });
    return { ok: true, verification: result, account: sanitizeAccount(getAccountRow(row.id)) };
  }

  async function completeMetaEmbeddedSignup(workspaceId = DEFAULT_WORKSPACE_ID, input = {}) {
    const row = requireAccount(workspaceId, input.accountId);
    if (row.provider !== 'meta_cloud') fail('Embedded Signup applies only to Meta Cloud accounts.');
    const existing = decryptMetaCreds(row);
    const exchanged = await meta.exchangeEmbeddedSignup({
      code: input.code,
      appId: row.meta_app_id || env?.WA_META_APP_ID,
      appSecret: existing.appSecret || env?.WA_META_APP_SECRET,
      wabaId: input.wabaId || row.meta_waba_id,
      phoneNumberId: input.phoneNumberId || row.meta_phone_number_id
    });
    if (!exchanged.ok) {
      db.prepare('UPDATE whatsapp_accounts SET status = ?, status_detail = ?, updated_at = ? WHERE id = ?')
        .run('setup_incomplete', exchanged.error, now(), row.id);
      return { ok: false, error: exchanged.error, account: sanitizeAccount(getAccountRow(row.id)) };
    }
    const nextCreds = { ...existing, accessToken: exchanged.accessToken };
    const ts = now();
    const isVerified = Boolean(exchanged.verified?.ok);
    const nextStatus = isVerified ? 'open' : 'pending_verification';
    const nextDetail = isVerified
      ? `Connected via Meta Embedded Signup (${exchanged.verified.verifiedName || exchanged.verified.displayPhoneNumber}).`
      : 'Embedded Signup exchanged token; verify Phone Number ID and webhook to finish.';
    db.prepare(
      `UPDATE whatsapp_accounts
       SET meta_waba_id = ?, meta_phone_number_id = ?, phone_number = ?, credentials_enc = ?,
           status = ?, status_detail = ?, last_connected_at = CASE WHEN ? = 1 THEN ? ELSE last_connected_at END, updated_at = ?
       WHERE id = ?`
    ).run(
      exchanged.wabaId || row.meta_waba_id,
      exchanged.phoneNumberId || row.meta_phone_number_id,
      exchanged.verified?.phoneNumber || row.phone_number,
      vault.encryptJson(nextCreds),
      nextStatus,
      nextDetail,
      isVerified ? 1 : 0,
      ts,
      ts,
      row.id
    );
    logActivity({
      workspaceId,
      accountId: row.id,
      eventType: isVerified ? 'account_connected' : 'meta_configured',
      actor: 'meta_cloud',
      summary: nextDetail,
      metadata: { embeddedSignup: true, subscribed: exchanged.subscribed }
    });
    return { ok: true, subscribed: exchanged.subscribed, verified: exchanged.verified, account: sanitizeAccount(getAccountRow(row.id)) };
  }

  function resolveCategory({ provider, auto, file, template }) {
    if (provider === 'meta_cloud') {
      if (template) {
        const cat = ['utility', 'authentication', 'marketing'].includes(template.category) ? template.category : 'utility';
        return 'template_' + cat;
      }
      if (auto) return 'automation_reply';
      if (file) return 'media';
      return 'service_reply';
    }
    if (auto) return 'automation_reply';
    if (file) return 'media';
    return 'text';
  }

  async function sendForAccount(workspaceId = DEFAULT_WORKSPACE_ID, accountId, { to, text = '', key, file, template, auto = false, fromInbox = false } = {}) {
    const row = requireAccount(workspaceId, accountId);
    const live = readBaileysRuntimeStatus(row);
    const status = row.provider === 'baileys' ? live.status : row.status;

    if (typeof key !== 'string' || !/^[\w-]{8,100}$/.test(key)) {
      return { status: 400, body: { state: 'blocked', detail: 'An Idempotency-Key header of 8 to 100 characters is required.' } };
    }
    if (status !== 'open') {
      return {
        status: 503,
        body: {
          state: 'blocked',
          code: 'ACCOUNT_DISCONNECTED',
          detail: `Account "${row.display_name}" is not connected (${status}). Connect or reconnect it before sending.`
        }
      };
    }

    const category = resolveCategory({ provider: row.provider, auto, file, template });
    const chargeKey = `msg:${row.id}:${key}`;
    const charged = credits.charge(workspaceId, row.id, {
      idempotencyKey: chargeKey,
      category,
      referenceId: key,
      detail: `${category} to ${to}`
    });
    if (!charged.ok) {
      return { status: 402, body: { state: 'blocked', code: charged.code, detail: charged.detail } };
    }

    let result;
    try {
      if (row.provider === 'baileys') {
        const box = inboxFor(row);
        result = await baileys.send(row.id, { to, text, key, file, known: box.wrote });
      } else {
        const creds = decryptMetaCreds(row);
        result = await meta.sendMessage({
          phoneNumberId: row.meta_phone_number_id,
          accessToken: creds.accessToken,
          to,
          text,
          file,
          template,
          key,
          store: getMetaStore(row)
        });
      }
    } catch (err) {
      if (!charged.duplicate) {
        credits.refund(workspaceId, row.id, { originalKey: chargeKey, reason: 'Provider error before delivery: ' + String(err?.message || 'unexpected failure').slice(0, 120) });
      }
      recordUsage({ workspaceId, accountId: row.id, failures: 1 });
      logActivity({
        workspaceId,
        accountId: row.id,
        eventType: 'message_failed',
        actor: row.provider,
        summary: `Send exception on ${row.display_name}; credits refunded.`,
        metadata: { to, category }
      });
      return {
        status: 502,
        body: { state: 'blocked', retryable: true, detail: 'Provider error before delivery; credits refunded.' }
      };
    }

    if (result.body.state === 'blocked') {
      result.body.retryable = result.status === 429 || result.status === 503;
      if (!charged.duplicate) {
        credits.refund(workspaceId, row.id, { originalKey: chargeKey, reason: result.body.detail });
      }
      recordUsage({ workspaceId, accountId: row.id, failures: 1 });
      logActivity({
        workspaceId,
        accountId: row.id,
        eventType: 'message_failed',
        actor: row.provider,
        summary: `Send failed on ${row.display_name}: ${result.body.detail}`,
        metadata: { to, category }
      });
    } else if (result.body.state === 'accepted' && !result.body.duplicate) {
      const ts = now();
      recordUsage({
        workspaceId,
        accountId: row.id,
        at: ts,
        sent: 1,
        automation: auto ? 1 : 0,
        media: file ? 1 : 0,
        template: template ? 1 : 0,
        credits: charged.creditsCharged
      });
      upsertMessageLog({
        workspaceId,
        accountId: row.id,
        chatId: to,
        providerMessageId: result.body.messageId,
        direction: 'out',
        provider: row.provider,
        category,
        auto,
        status: 'sent',
        creditsCharged: charged.creditsCharged,
        chargeKey,
        at: ts
      });
      logActivity({
        workspaceId,
        accountId: row.id,
        eventType: 'message_sent',
        actor: auto ? 'automation' : 'user',
        summary: `Sent ${category} via ${row.display_name} (${charged.creditsCharged} credit${charged.creditsCharged === 1 ? '' : 's'}).`,
        metadata: { to, provider: row.provider, category, creditsCharged: charged.creditsCharged }
      });
      if (!fromInbox) {
        const cleanChat = String(to).replace(/^\+/, '').replace(/(?<=\d)[ ()-]+(?=\d)/g, '');
        inboxFor(row).recordExternalMessage({
          chat: cleanChat,
          id: result.body.messageId,
          me: true,
          text: template
            ? `[Template: ${template.name}]${text ? ' ' + text : ''}`
            : String(text || (file ? `[${file.kind}] ${file.name || ''}`.trim() : '')),
          at: ts,
          status: 'sent'
        });
      }
      result.body.creditsCharged = charged.creditsCharged;
      result.body.balanceAfter = charged.balanceAfter;
    }

    return result;
  }

  function handleMetaWebhookVerify({ url, accountId = null }) {
    const mode = url.searchParams.get('hub.mode');
    const token = url.searchParams.get('hub.verify_token') || '';
    const challenge = url.searchParams.get('hub.challenge') || '';
    if (mode !== 'subscribe' || !token) {
      return { status: 403, contentType: 'text/plain', body: 'Forbidden' };
    }

    const candidates = accountId
      ? [getAccountRow(accountId)].filter(r => r && r.provider === 'meta_cloud')
      : db.prepare(`SELECT * FROM whatsapp_accounts WHERE provider = 'meta_cloud'`).all();

    const envToken = String(env?.WA_META_VERIFY_TOKEN || '').trim();
    const tokenHash = sha256Hex(token);
    const matched = candidates.find(r => r.meta_verify_token_hash && safeEqualStrings(r.meta_verify_token_hash, tokenHash));
    const envMatched = !matched && envToken && safeEqualStrings(envToken, token);

    if (!matched && !envMatched) {
      logActivity({
        workspaceId: DEFAULT_WORKSPACE_ID,
        accountId: accountId || null,
        eventType: 'webhook_failed',
        actor: 'meta_webhook',
        summary: 'Rejected Meta webhook verification with invalid verify token.',
        metadata: { accountId }
      });
      return { status: 403, contentType: 'text/plain', body: 'Invalid verify token' };
    }

    if (matched) {
      db.prepare('UPDATE whatsapp_accounts SET meta_webhook_verified = 1, updated_at = ? WHERE id = ?').run(now(), matched.id);
      logActivity({
        workspaceId: matched.workspace_id,
        accountId: matched.id,
        eventType: 'webhook_verified',
        actor: 'meta_webhook',
        summary: `Verified Meta webhook for ${matched.display_name}.`,
        metadata: { accountId: matched.id }
      });
    } else if (candidates.length === 1 && accountId) {
      db.prepare('UPDATE whatsapp_accounts SET meta_webhook_verified = 1, updated_at = ? WHERE id = ?').run(now(), candidates[0].id);
    }

    return { status: 200, contentType: 'text/plain', body: challenge };
  }

  async function handleMetaWebhookEvent({ rawBody, headers, accountId = null }) {
    const signature = headers?.['x-hub-signature-256'] || headers?.['X-Hub-Signature-256'] || '';
    let payload;
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      return { status: 400, body: { state: 'blocked', detail: 'Invalid webhook JSON.' } };
    }

    const batches = meta.normalizeWebhookPayload(payload);
    if (!batches.length) {
      return { status: 200, body: { ok: true, processed: 0, duplicates: 0, ignored: 0 } };
    }

    let explicitAccount = null;
    if (accountId) {
      explicitAccount = getAccountRow(accountId);
      if (!explicitAccount || explicitAccount.provider !== 'meta_cloud') {
        return { status: 404, body: { state: 'blocked', detail: 'Meta account not found.' } };
      }
    }

    // Verify X-Hub-Signature-256 before processing ANY batch event.
    const verifiedSecrets = new Set();
    if (env?.WA_META_APP_SECRET) verifiedSecrets.add(String(env.WA_META_APP_SECRET));
    if (explicitAccount) {
      const creds = decryptMetaCreds(explicitAccount);
      if (creds.appSecret) verifiedSecrets.add(String(creds.appSecret));
    } else {
      for (const b of batches) {
        if (!b.phoneNumberId) continue;
        const acc = db.prepare(`SELECT * FROM whatsapp_accounts WHERE provider = 'meta_cloud' AND meta_phone_number_id = ?`).get(b.phoneNumberId);
        if (acc) {
          const creds = decryptMetaCreds(acc);
          if (creds.appSecret) verifiedSecrets.add(String(creds.appSecret));
        }
      }
    }

    const sigValid = verifiedSecrets.size > 0 && [...verifiedSecrets].some(secret => verifyMetaSignature(rawBody, signature, secret));
    if (!sigValid) {
      logActivity({
        workspaceId: explicitAccount?.workspace_id || DEFAULT_WORKSPACE_ID,
        accountId: explicitAccount?.id || null,
        eventType: 'webhook_failed',
        actor: 'meta_webhook',
        summary: 'Rejected Meta webhook with missing or invalid X-Hub-Signature-256.',
        metadata: { hasSignature: Boolean(signature), hasConfiguredSecret: verifiedSecrets.size > 0 }
      });
      return { status: 401, body: { state: 'blocked', detail: 'Invalid webhook signature.' } };
    }

    let processed = 0;
    let duplicates = 0;
    let ignored = 0;

    for (const batch of batches) {
      const account = explicitAccount
        ? (explicitAccount.meta_phone_number_id === batch.phoneNumberId || !explicitAccount.meta_phone_number_id ? explicitAccount : null)
        : db.prepare(`SELECT * FROM whatsapp_accounts WHERE provider = 'meta_cloud' AND meta_phone_number_id = ?`).get(batch.phoneNumberId);

      if (!account) {
        ignored += batch.messages.length + batch.statuses.length;
        continue;
      }

      if (!account.meta_webhook_verified) {
        db.prepare('UPDATE whatsapp_accounts SET meta_webhook_verified = 1, updated_at = ? WHERE id = ?').run(now(), account.id);
      }

      const box = inboxFor(account);
      for (const msg of batch.messages) {
        const ins = db.prepare(
          `INSERT OR IGNORE INTO webhook_events(id, workspace_id, account_id, provider, event_key, event_type, status, received_at)
           VALUES (?, ?, ?, 'meta_cloud', ?, 'message', 'processed', ?)`
        ).run(randomUUID(), account.workspace_id, account.id, msg.eventKey, now());
        if (ins.changes === 0) {
          duplicates++;
          continue;
        }
        await box.receive(msg.entry, true, true);
        processed++;
      }

      for (const st of batch.statuses) {
        const ins = db.prepare(
          `INSERT OR IGNORE INTO webhook_events(id, workspace_id, account_id, provider, event_key, event_type, status, received_at)
           VALUES (?, ?, ?, 'meta_cloud', ?, 'status', 'processed', ?)`
        ).run(randomUUID(), account.workspace_id, account.id, st.eventKey, now());
        if (ins.changes === 0) {
          duplicates++;
          continue;
        }
        box.updateStatus(st.messageId, st.status, st.error);
        updateMessageLogStatus({ accountId: account.id, providerMessageId: st.messageId, status: st.status, error: st.error, at: st.at });
        if (st.status === 'failed') {
          recordUsage({ workspaceId: account.workspace_id, accountId: account.id, at: st.at, failures: 1 });
          const logged = agency.findMessageLogForRefund(account.id, st.messageId);
          if (logged && logged.chargeKey && !logged.refunded && Number(logged.creditsCharged) > 0) {
            const ref = credits.refund(account.workspace_id, account.id, {
              originalKey: logged.chargeKey,
              reason: 'Meta delivery failed: ' + (st.error || 'undeliverable')
            });
            if (ref.refunded || ref.duplicate) {
              agency.markMessageLogRefunded(account.id, st.messageId);
            }
          }
          logActivity({
            workspaceId: account.workspace_id,
            accountId: account.id,
            eventType: 'message_failed',
            actor: 'meta_webhook',
            summary: `Delivery failed on ${account.display_name}: ${st.error || 'Meta reported failure'}.`,
            metadata: { messageId: st.messageId, status: st.status }
          });
        }
        processed++;
      }
    }

    return { status: 200, body: { ok: true, processed, duplicates, ignored } };
  }

  function getActivity(workspaceId = DEFAULT_WORKSPACE_ID, { accountId = 'all', eventType = 'all', limit = 60 } = {}) {
    const cleanLimit = Math.max(1, Math.min(200, Number(limit) || 60));
    const where = ['l.workspace_id = ?'];
    const params = [workspaceId];
    if (accountId && accountId !== 'all') {
      requireAccount(workspaceId, accountId);
      where.push('l.account_id = ?');
      params.push(accountId);
    }
    if (eventType && eventType !== 'all') {
      if (eventType === 'messages') where.push("l.event_type IN ('message_sent','message_received','message_failed')");
      else if (eventType === 'connections') where.push("l.event_type IN ('account_connected','account_disconnected','account_created','account_updated','account_deleted','account_migrated','meta_configured')");
      else if (eventType === 'automations') where.push("l.event_type IN ('automation_executed','automation_failed')");
      else if (eventType === 'credits') where.push("l.event_type IN ('credit_limit_hit','wallet_topup','wallet_refund','allocation_updated','pricing_updated')");
      else if (eventType === 'webhooks') where.push("l.event_type IN ('webhook_verified','webhook_failed')");
      else { where.push('l.event_type = ?'); params.push(eventType); }
    }
    params.push(cleanLimit);
    return db.prepare(
      `SELECT l.id, l.account_id AS accountId, a.display_name AS accountName, l.event_type AS eventType,
              l.actor, l.summary, l.metadata_json AS metadataJson, l.created_at AS createdAt
       FROM activity_audit_logs l
       LEFT JOIN whatsapp_accounts a ON a.id = l.account_id
       WHERE ${where.join(' AND ')}
       ORDER BY l.created_at DESC, l.rowid DESC
       LIMIT ?`
    ).all(...params).map(r => {
      let metadata = {};
      try { metadata = JSON.parse(r.metadataJson || '{}'); } catch {}
      return { id: r.id, accountId: r.accountId, accountName: r.accountName || '', eventType: r.eventType, actor: r.actor, summary: r.summary, metadata, createdAt: r.createdAt };
    });
  }

  function getOverview(workspaceId = DEFAULT_WORKSPACE_ID, { accountId = 'all' } = {}) {
    const wallet = credits.getWallet(workspaceId, { txLimit: 50 });
    const accounts = listAccounts(workspaceId);
    const scopedId = accountId && accountId !== 'all' ? requireAccount(workspaceId, accountId).id : 'all';
    const scopedAccounts = scopedId === 'all' ? accounts : accounts.filter(a => a.id === scopedId);

    const ts = now();
    // Daily series (last 14 days) built strictly from real usage_daily rows.
    const dailyMap = new Map();
    for (let i = 13; i >= 0; i--) {
      const k = dayKey(ts - i * 86400000);
      dailyMap.set(k, { day: k, sent: 0, received: 0, credits: 0, automation: 0, failures: 0 });
    }
    const dayRows = scopedId === 'all'
      ? db.prepare(`SELECT day, SUM(messages_sent) AS sent, SUM(messages_received) AS received, SUM(credits_consumed) AS credits, SUM(automation_sent) AS automation, SUM(failures) AS failures FROM usage_daily WHERE workspace_id = ? GROUP BY day`).all(workspaceId)
      : db.prepare(`SELECT day, messages_sent AS sent, messages_received AS received, credits_consumed AS credits, automation_sent AS automation, failures FROM usage_daily WHERE workspace_id = ? AND account_id = ?`).all(workspaceId, scopedId);
    for (const r of dayRows) {
      if (dailyMap.has(r.day)) {
        dailyMap.set(r.day, {
          day: r.day,
          sent: Number(r.sent || 0),
          received: Number(r.received || 0),
          credits: Number(r.credits || 0),
          automation: Number(r.automation || 0),
          failures: Number(r.failures || 0)
        });
      }
    }

    // Monthly series (last 6 months) built strictly from real usage_daily rows.
    const monthlyMap = new Map();
    const baseDate = new Date(ts);
    for (let i = 5; i >= 0; i--) {
      const d = new Date(baseDate.getFullYear(), baseDate.getMonth() - i, 1);
      const k = monthKey(d.getTime());
      monthlyMap.set(k, { month: k, sent: 0, received: 0, credits: 0 });
    }
    for (const r of dayRows) {
      const mk = String(r.day || '').slice(0, 7);
      if (monthlyMap.has(mk)) {
        const cur = monthlyMap.get(mk);
        cur.sent += Number(r.sent || 0);
        cur.received += Number(r.received || 0);
        cur.credits += Number(r.credits || 0);
      }
    }

    const totalSent = scopedAccounts.reduce((n, a) => n + a.stats.messagesSent, 0);
    const totalReceived = scopedAccounts.reduce((n, a) => n + a.stats.messagesReceived, 0);
    const totalCreditsUsed = scopedId === 'all'
      ? wallet.totalConsumed
      : scopedAccounts.reduce((n, a) => n + a.stats.creditsConsumed, 0);
    const activeAutomations = scopedAccounts.reduce((n, a) => n + a.stats.activeAutomations, 0);
    const connectedAccounts = scopedAccounts.filter(a => a.status === 'open').length;
    const disconnectedAccounts = scopedAccounts.length - connectedAccounts;

    const workspace = db.prepare('SELECT id, name, created_at AS createdAt FROM workspaces WHERE id = ?').get(workspaceId);
    const autoMetrics = agency.getAutomationMetrics(workspaceId, scopedId);
    return {
      workspace,
      wallet,
      selectedAccountId: scopedId,
      kpis: {
        totalAccounts: scopedAccounts.length,
        connectedAccounts,
        disconnectedAccounts,
        messagesSent: totalSent,
        messagesReceived: totalReceived,
        activeAutomations,
        walletBalance: wallet.balanceCredits,
        totalCreditsConsumed: totalCreditsUsed
      },
      accounts,
      analytics: {
        daily: [...dailyMap.values()],
        monthly: [...monthlyMap.values()],
        byAccount: accounts.map(a => ({
          id: a.id,
          name: a.displayName,
          clientName: a.clientName,
          provider: a.provider,
          sent: a.stats.messagesSent,
          received: a.stats.messagesReceived,
          credits: a.stats.creditsConsumed
        })),
        totals: { sent: totalSent, received: totalReceived, credits: totalCreditsUsed },
        automation: autoMetrics,
        followups: autoMetrics.followups,
        topTags: autoMetrics.topTags
      },
      recentActivity: getActivity(workspaceId, { accountId: scopedId, limit: 40 }),
      pricing: wallet.pricing,
      metaConfig: meta.getOnboardingConfig(env?.WA_META_WEBHOOK_URL || '')
    };
  }

  async function legacyStatus(workspaceId = DEFAULT_WORKSPACE_ID) {
    const accounts = listAccounts(workspaceId);
    const def = accounts.find(a => a.isDefault) || accounts[0] || null;
    if (!def) {
      return { status: 'unlinked', qr: '', me: '', accounts: [], defaultAccountId: null };
    }
    return {
      status: def.status,
      qr: def.qr || '',
      me: def.phoneNumber || '',
      accounts,
      defaultAccountId: def.id
    };
  }

  // Account-scoped Tags, Follow-ups, and Executions
  function listAccountTags(workspaceId = DEFAULT_WORKSPACE_ID, accountId) {
    const row = requireAccount(workspaceId, accountId);
    return { accountId: row.id, tags: agency.listTags(workspaceId, row.id) };
  }
  function createAccountTag(workspaceId = DEFAULT_WORKSPACE_ID, input = {}) {
    const row = requireAccount(workspaceId, input.accountId);
    const tag = agency.createTag(workspaceId, row.id, { name: input.name, color: input.color, description: input.description });
    const tags = agency.listTags(workspaceId, row.id);
    inboxFor(row).syncTagCatalog(tags);
    logActivity({ workspaceId, accountId: row.id, eventType: 'tag_created', actor: 'admin', summary: `Created tag "${tag.name}" on ${row.display_name}.`, metadata: { tagId: tag.id, color: tag.color } });
    return { accountId: row.id, tag, tags };
  }
  function updateAccountTag(workspaceId = DEFAULT_WORKSPACE_ID, input = {}) {
    const row = requireAccount(workspaceId, input.accountId);
    const { tag, previousName } = agency.updateTag(workspaceId, row.id, { tagId: input.tagId || input.id, name: input.name, color: input.color, description: input.description });
    const box = inboxFor(row);
    box.renameTagInChats(previousName, tag.name);
    const tags = agency.listTags(workspaceId, row.id);
    box.syncTagCatalog(tags);
    logActivity({ workspaceId, accountId: row.id, eventType: 'tag_updated', actor: 'admin', summary: `Updated tag "${tag.name}" on ${row.display_name}.`, metadata: { tagId: tag.id, previousName } });
    return { accountId: row.id, tag, tags };
  }
  function deleteAccountTag(workspaceId = DEFAULT_WORKSPACE_ID, input = {}) {
    const row = requireAccount(workspaceId, input.accountId);
    const removed = agency.deleteTag(workspaceId, row.id, { tagId: input.tagId || input.id });
    const box = inboxFor(row);
    box.removeTagFromChats(removed.name);
    const tags = agency.listTags(workspaceId, row.id);
    box.syncTagCatalog(tags);
    logActivity({ workspaceId, accountId: row.id, eventType: 'tag_deleted', actor: 'admin', summary: `Deleted tag "${removed.name}" from ${row.display_name}.`, metadata: { tagId: removed.tagId } });
    return { accountId: row.id, deleted: true, tagId: removed.tagId, name: removed.name, tags };
  }
  function listAccountFollowups(workspaceId = DEFAULT_WORKSPACE_ID, accountId, opts = {}) {
    const row = requireAccount(workspaceId, accountId);
    return {
      accountId: row.id,
      followups: agency.listInactivityFollowups(workspaceId, row.id, opts),
      stats: agency.getFollowupStats(workspaceId, row.id)
    };
  }
  function cancelAccountFollowup(workspaceId = DEFAULT_WORKSPACE_ID, input = {}) {
    const row = requireAccount(workspaceId, input.accountId);
    if (!input.id) fail('Follow-up ID is required.');
    const cancelled = agency.cancelInactivityFollowups({
      workspaceId,
      accountId: row.id,
      id: input.id,
      reason: input.reason || 'Cancelled by admin'
    });
    return {
      accountId: row.id,
      cancelled,
      followups: agency.listInactivityFollowups(workspaceId, row.id),
      stats: agency.getFollowupStats(workspaceId, row.id)
    };
  }
  function listAccountExecutions(workspaceId = DEFAULT_WORKSPACE_ID, accountId, opts = {}) {
    const row = requireAccount(workspaceId, accountId);
    return { accountId: row.id, executions: agency.listAutomationExecutions(workspaceId, row.id, opts) };
  }

  let tickInFlight = null;

  async function start() {
    agency.recoverStuckFollowups(now());
    const rows = db.prepare(`SELECT * FROM whatsapp_accounts WHERE provider = 'baileys'`).all();
    for (const row of rows) {
      const box = inboxFor(row);
      await baileys.autoStartIfEnabled(row.id, { known: box.wrote }).catch(() => {});
    }
  }

  async function tick() {
    if (tickInFlight) return tickInFlight;
    tickInFlight = (async () => {
      const rows = db.prepare('SELECT * FROM whatsapp_accounts').all();
      await Promise.all(rows.map(r => Promise.resolve().then(() => inboxFor(r).tick()).catch(() => {})));
    })().finally(() => { tickInFlight = null; });
    return tickInFlight;
  }

  function flushAll() {
    for (const box of inboxes.values()) {
      try { box.flush(); } catch {}
    }
  }

  async function shutdown() {
    flushAll();
    await baileys.destroyAll();
    agency.close();
  }

  return {
    db: agency.db,
    checkIntegrity: agency.checkIntegrity,
    vault,
    credits,
    meta,
    baileys,
    requireAccount,
    resolveDefaultAccount,
    listAccounts,
    createAccount,
    updateAccount,
    deleteAccount,
    connectAccount,
    disconnectAccount,
    configureMetaAccount,
    verifyMetaAccount,
    completeMetaEmbeddedSignup,
    sendForAccount,
    inboxFor,
    listAccountTags,
    createAccountTag,
    updateAccountTag,
    deleteAccountTag,
    listAccountFollowups,
    cancelAccountFollowup,
    listAccountExecutions,
    getOverview,
    getActivity,
    legacyStatus,
    handleMetaWebhookVerify,
    handleMetaWebhookEvent,
    start,
    tick,
    flushAll,
    shutdown
  };
}

export function createManagerHttpHandlers(manager, workspaceId = DEFAULT_WORKSPACE_ID) {
  const routes = {
    // Backward-compatible single-account routes
    'GET /status': () => manager.legacyStatus(workspaceId),
    'POST /link': async body => {
      let row = manager.resolveDefaultAccount(workspaceId, body?.accountId || null);
      if (!row) {
        const created = manager.createAccount(workspaceId, {
          clientName: 'Default Client',
          displayName: 'Primary WhatsApp',
          provider: 'baileys',
          riskAccepted: true
        });
        row = manager.requireAccount(workspaceId, created.account.id);
      }
      await manager.connectAccount(workspaceId, { accountId: row.id, acceptRisk: true });
      return manager.legacyStatus(workspaceId);
    },
    'POST /unlink': async body => {
      const row = manager.resolveDefaultAccount(workspaceId, body?.accountId || null);
      if (row) await manager.disconnectAccount(workspaceId, { accountId: row.id, forgetSession: true });
      return manager.legacyStatus(workspaceId);
    },
    'GET /groups': async (_body, ctx) => {
      const accId = ctx?.url?.searchParams?.get('accountId') || null;
      const row = manager.resolveDefaultAccount(workspaceId, accId);
      if (!row || row.provider !== 'baileys') return { groups: [] };
      return { groups: await manager.baileys.groups(row.id) };
    },
    'POST /inbox': async body => {
      if (body?.accountId) {
        const row = manager.requireAccount(workspaceId, body.accountId);
        const box = manager.inboxFor(row);
        const result = await box.handle(body);
        return { accountId: row.id, ...result };
      }
      const row = manager.resolveDefaultAccount(workspaceId, null);
      if (!row) {
        const action = body?.action;
        const emptyStats = { scheduled: 0, processing: 0, sent: 0, failed: 0, cancelled: 0 };
        if (action === 'view') {
          return { accountId: null, auto: false, flows: [], replies: [], tags: [], tagCatalog: [], chats: [], executions: [], followupStats: emptyStats };
        }
        if (action === 'tags') return { accountId: null, tags: [], tagCatalog: [] };
        if (action === 'contacts') return { accountId: null, contacts: [] };
        if (action === 'executions') return { accountId: null, executions: [] };
        if (action === 'followups') return { accountId: null, followups: [], stats: emptyStats };
        if (action === 'try') return { accountId: null, ...(await tryFlow(body.flow, body.messages)) };
        fail('No WhatsApp account exists yet. Add an account first.', 404);
      }
      const box = manager.inboxFor(row);
      const result = await box.handle(body);
      return { accountId: row.id, ...result };
    },

    // Multi-account agency routes
    'GET /agency/overview': (_body, ctx) => manager.getOverview(workspaceId, { accountId: ctx?.url?.searchParams?.get('accountId') || 'all' }),
    'GET /accounts': () => ({ accounts: manager.listAccounts(workspaceId) }),
    'POST /accounts': body => manager.createAccount(workspaceId, body ?? {}),
    'POST /accounts/update': body => manager.updateAccount(workspaceId, body ?? {}),
    'POST /accounts/delete': body => manager.deleteAccount(workspaceId, body ?? {}),
    'POST /accounts/connect': body => manager.connectAccount(workspaceId, body ?? {}),
    'POST /accounts/disconnect': body => manager.disconnectAccount(workspaceId, body ?? {}),
    'GET /accounts/tags': (_body, ctx) => manager.listAccountTags(workspaceId, ctx?.url?.searchParams?.get('accountId')),
    'POST /accounts/tags/create': body => manager.createAccountTag(workspaceId, body ?? {}),
    'POST /accounts/tags/update': body => manager.updateAccountTag(workspaceId, body ?? {}),
    'POST /accounts/tags/delete': body => manager.deleteAccountTag(workspaceId, body ?? {}),
    'GET /accounts/followups': (_body, ctx) => manager.listAccountFollowups(workspaceId, ctx?.url?.searchParams?.get('accountId'), {
      status: ctx?.url?.searchParams?.get('status') || 'all',
      chatId: ctx?.url?.searchParams?.get('chatId') || '',
      flowId: ctx?.url?.searchParams?.get('flowId') || '',
      limit: Number(ctx?.url?.searchParams?.get('limit') || 60)
    }),
    'POST /accounts/followups/cancel': body => manager.cancelAccountFollowup(workspaceId, body ?? {}),
    'GET /accounts/executions': (_body, ctx) => manager.listAccountExecutions(workspaceId, ctx?.url?.searchParams?.get('accountId'), {
      flowId: ctx?.url?.searchParams?.get('flowId') || '',
      status: ctx?.url?.searchParams?.get('status') || 'all',
      limit: Number(ctx?.url?.searchParams?.get('limit') || 50)
    }),
    'GET /accounts/meta/config': () => manager.meta.getOnboardingConfig(),
    'POST /accounts/meta/configure': body => manager.configureMetaAccount(workspaceId, body),
    'POST /accounts/meta/verify': body => manager.verifyMetaAccount(workspaceId, body),
    'POST /accounts/meta/embedded-signup': body => manager.completeMetaEmbeddedSignup(workspaceId, body),
    'POST /accounts/send-template': async (body, ctx) => {
      const key = body?.key || ctx?.headers?.['idempotency-key'] || randomUUID();
      const out = await manager.sendForAccount(workspaceId, body?.accountId, {
        to: body?.to,
        text: body?.caption || '',
        key,
        template: {
          name: body?.templateName,
          languageCode: body?.languageCode || 'en_US',
          category: body?.category || 'utility',
          components: Array.isArray(body?.components) ? body.components : []
        }
      });
      if (out.status >= 400) throw Object.assign(Error(out.body?.detail || 'Template send failed.'), { code: out.status });
      return out.body;
    },

    // Shared agency credit wallet routes
    'GET /wallet': () => manager.credits.getWallet(workspaceId),
    'POST /wallet/topup': body => manager.credits.topUp(workspaceId, body),
    'POST /wallet/basis': body => manager.credits.setAllocationBasis(workspaceId, body),
    'POST /wallet/allocation': body => ({
      allocation: manager.credits.setAccountAllocation(workspaceId, body?.accountId, body),
      wallet: manager.credits.getWallet(workspaceId)
    }),
    'POST /wallet/reallocate': body => manager.credits.reallocateUnused(workspaceId, body),
    'POST /wallet/pricing': body => ({
      pricing: manager.credits.setPricing(body?.provider, body?.category, body?.credits)
    }),

    // Activity audit logs
    'GET /activity': (_body, ctx) => ({
      activity: manager.getActivity(workspaceId, {
        accountId: ctx?.url?.searchParams?.get('accountId') || 'all',
        eventType: ctx?.url?.searchParams?.get('eventType') || 'all',
        limit: Number(ctx?.url?.searchParams?.get('limit') || 60)
      })
    })
  };

  const send = async ({ to, text, key, accountId }) => {
    const row = manager.resolveDefaultAccount(workspaceId, accountId || null);
    if (!row) return { status: 503, body: { state: 'blocked', detail: 'No WhatsApp account is configured.' } };
    return manager.sendForAccount(workspaceId, row.id, { to, text, key });
  };

  const publicRoutes = [
    {
      method: 'GET',
      pattern: /^\/webhooks\/meta(?:\/(?<accountId>[\w-]+))?$/,
      handler: ({ url, params }) => manager.handleMetaWebhookVerify({ url, accountId: params.accountId || null })
    },
    {
      method: 'POST',
      pattern: /^\/webhooks\/meta(?:\/(?<accountId>[\w-]+))?$/,
      maxBytes: 2 * 1024 * 1024,
      handler: ({ rawBody, req, params }) => manager.handleMetaWebhookEvent({ rawBody, headers: req.headers, accountId: params.accountId || null })
    }
  ];

  return { routes, send, publicRoutes };
}

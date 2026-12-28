// SQLite persistence for multi-account WhatsApp agency workspaces, wallets, usage, webhooks, and audit logs.
// Uses Node 22 built-in node:sqlite (DatabaseSync). Never deletes or moves legacy auth/inbox/sent files.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export const DEFAULT_WORKSPACE_ID = 'default';
export const LEGACY_ACCOUNT_ID = 'acc_legacy_default';
export const TAG_COLORS = ['teal', 'blue', 'amber', 'rose', 'purple', 'slate', 'green'];
export const followupSendKey = idempotencyKey =>
  'inact-' + createHash('sha256').update(String(idempotencyKey || '')).digest('hex').slice(0, 24);

const fail = (message, code = 400) => {
  throw Object.assign(Error(message), { code });
};

const cleanTagName = value => {
  if (typeof value !== 'string') fail('A tag cannot be empty.');
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name || !/[^\s]/u.test(name) || name.length > 30) fail('A tag needs 1 to 30 characters.');
  return name;
};

const cleanTagColor = value => (TAG_COLORS.includes(value) ? value : 'teal');

const DEFAULT_PRICING = [
  ['baileys', 'text', 1, 'Baileys text message'],
  ['baileys', 'media', 2, 'Baileys media message'],
  ['baileys', 'automation_reply', 1, 'Baileys automation reply'],
  ['meta_cloud', 'service_reply', 2, 'Meta Cloud service reply (24h window)'],
  ['meta_cloud', 'media', 3, 'Meta Cloud media message'],
  ['meta_cloud', 'automation_reply', 2, 'Meta Cloud automation reply'],
  ['meta_cloud', 'template_utility', 4, 'Meta Cloud utility template'],
  ['meta_cloud', 'template_authentication', 5, 'Meta Cloud authentication template'],
  ['meta_cloud', 'template_marketing', 8, 'Meta Cloud marketing template']
];

const SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS wallets (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  balance_credits INTEGER NOT NULL CHECK(balance_credits >= 0),
  allocation_basis_credits INTEGER NOT NULL CHECK(allocation_basis_credits >= 0),
  total_credited INTEGER NOT NULL DEFAULT 0,
  total_consumed INTEGER NOT NULL DEFAULT 0,
  currency_note TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS whatsapp_accounts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  client_name TEXT NOT NULL,
  display_name TEXT NOT NULL,
  phone_number TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL CHECK(provider IN ('baileys','meta_cloud')),
  status TEXT NOT NULL DEFAULT 'unlinked',
  status_detail TEXT NOT NULL DEFAULT '',
  storage_dir TEXT NOT NULL,
  is_legacy INTEGER NOT NULL DEFAULT 0,
  is_default INTEGER NOT NULL DEFAULT 0,
  baileys_risk_accepted INTEGER NOT NULL DEFAULT 0,
  meta_business_id TEXT NOT NULL DEFAULT '',
  meta_waba_id TEXT NOT NULL DEFAULT '',
  meta_phone_number_id TEXT NOT NULL DEFAULT '',
  meta_app_id TEXT NOT NULL DEFAULT '',
  meta_webhook_verified INTEGER NOT NULL DEFAULT 0,
  meta_verify_token_hash TEXT NOT NULL DEFAULT '',
  credentials_enc TEXT NOT NULL DEFAULT '',
  chat_link_number TEXT NOT NULL DEFAULT '',
  chat_link_text TEXT NOT NULL DEFAULT '',
  reminders_enabled INTEGER NOT NULL DEFAULT 0,
  allocation_mode TEXT NOT NULL DEFAULT 'shared' CHECK(allocation_mode IN ('percentage','message_count','shared')),
  allocation_percent REAL NOT NULL DEFAULT 0 CHECK(allocation_percent >= 0 AND allocation_percent <= 100),
  allocation_message_limit INTEGER NOT NULL DEFAULT 0 CHECK(allocation_message_limit >= 0),
  allocation_credits_used INTEGER NOT NULL DEFAULT 0 CHECK(allocation_credits_used >= 0),
  allocation_messages_used INTEGER NOT NULL DEFAULT 0 CHECK(allocation_messages_used >= 0),
  allocation_cycle_started_at INTEGER NOT NULL,
  last_connected_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_wa_accounts_ws ON whatsapp_accounts(workspace_id);
CREATE INDEX IF NOT EXISTS idx_wa_accounts_meta_phone ON whatsapp_accounts(provider, meta_phone_number_id);

CREATE TABLE IF NOT EXISTS credit_pricing (
  provider TEXT NOT NULL,
  category TEXT NOT NULL,
  credits INTEGER NOT NULL CHECK(credits >= 0),
  label TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY(provider, category)
);

CREATE TABLE IF NOT EXISTS credit_transactions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  account_id TEXT REFERENCES whatsapp_accounts(id) ON DELETE SET NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK(kind IN ('topup','debit','refund','adjustment','reallocation')),
  provider TEXT NOT NULL DEFAULT '',
  message_category TEXT NOT NULL DEFAULT '',
  credits_delta INTEGER NOT NULL,
  message_count_delta INTEGER NOT NULL DEFAULT 0,
  balance_after INTEGER NOT NULL,
  meta_billing_note TEXT NOT NULL DEFAULT '',
  reference_id TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_credit_tx_ws ON credit_transactions(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_credit_tx_acc ON credit_transactions(account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS usage_daily (
  workspace_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES whatsapp_accounts(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  messages_sent INTEGER NOT NULL DEFAULT 0,
  messages_received INTEGER NOT NULL DEFAULT 0,
  automation_sent INTEGER NOT NULL DEFAULT 0,
  media_sent INTEGER NOT NULL DEFAULT 0,
  templates_sent INTEGER NOT NULL DEFAULT 0,
  credits_consumed INTEGER NOT NULL DEFAULT 0,
  failures INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(workspace_id, account_id, day)
);

CREATE TABLE IF NOT EXISTS messages_log (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES whatsapp_accounts(id) ON DELETE CASCADE,
  chat_id TEXT NOT NULL,
  provider_message_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK(direction IN ('in','out')),
  provider TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  auto INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'sent',
  status_error TEXT NOT NULL DEFAULT '',
  credits_charged INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(account_id, provider_message_id)
);

CREATE INDEX IF NOT EXISTS idx_msg_log_acc ON messages_log(account_id, created_at DESC);

CREATE TABLE IF NOT EXISTS automation_executions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES whatsapp_accounts(id) ON DELETE CASCADE,
  flow_id TEXT NOT NULL,
  flow_name TEXT NOT NULL,
  chat_id TEXT NOT NULL,
  trigger_kind TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK(status IN ('running','completed','handoff','failed','stopped')),
  detail TEXT NOT NULL DEFAULT '',
  messages_sent INTEGER NOT NULL DEFAULT 0,
  credits_used INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL,
  finished_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_auto_exec_acc ON automation_executions(account_id, started_at DESC);

CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  account_id TEXT,
  provider TEXT NOT NULL,
  event_key TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('processed','duplicate','failed','ignored')),
  error TEXT NOT NULL DEFAULT '',
  received_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS activity_audit_logs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  account_id TEXT,
  event_type TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT 'system',
  summary TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_ws ON activity_audit_logs(workspace_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_acc ON activity_audit_logs(account_id, created_at DESC);
`;

const SCHEMA_V2 = `
CREATE TABLE IF NOT EXISTS customer_tags (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES whatsapp_accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT 'teal',
  description TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(account_id, name COLLATE NOCASE)
);

CREATE INDEX IF NOT EXISTS idx_customer_tags_acc ON customer_tags(account_id);

CREATE TABLE IF NOT EXISTS chat_tags (
  workspace_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES whatsapp_accounts(id) ON DELETE CASCADE,
  chat_id TEXT NOT NULL,
  tag_id TEXT NOT NULL REFERENCES customer_tags(id) ON DELETE CASCADE,
  assigned_at INTEGER NOT NULL,
  PRIMARY KEY(account_id, chat_id, tag_id)
);

CREATE INDEX IF NOT EXISTS idx_chat_tags_acc_tag ON chat_tags(account_id, tag_id);
CREATE INDEX IF NOT EXISTS idx_chat_tags_acc_chat ON chat_tags(account_id, chat_id);

CREATE TABLE IF NOT EXISTS inactivity_followups (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES whatsapp_accounts(id) ON DELETE CASCADE,
  chat_id TEXT NOT NULL,
  flow_id TEXT NOT NULL,
  flow_name TEXT NOT NULL,
  stage_index INTEGER NOT NULL DEFAULT 0,
  total_stages INTEGER NOT NULL DEFAULT 1,
  delay_minutes INTEGER NOT NULL,
  trigger_message_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK(status IN ('scheduled','processing','sent','failed','cancelled')),
  scheduled_at INTEGER NOT NULL,
  executed_at INTEGER,
  cancel_reason TEXT NOT NULL DEFAULT '',
  error_detail TEXT NOT NULL DEFAULT '',
  retry_count INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 2,
  next_retry_at INTEGER,
  message_id TEXT NOT NULL DEFAULT '',
  credits_charged INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_inactivity_due ON inactivity_followups(status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_inactivity_acc_chat ON inactivity_followups(account_id, chat_id, status);
CREATE INDEX IF NOT EXISTS idx_inactivity_acc_status ON inactivity_followups(account_id, status, updated_at DESC);
`;

const dayKey = ts => {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

export function openAgencyDb(dataDir, { now = Date.now, defaultCredits } = {}) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const dbPath = path.join(dataDir, 'agency.sqlite');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

  let txDepth = 0;
  function tx(fn) {
    if (txDepth > 0) {
      txDepth++;
      try {
        return fn();
      } finally {
        txDepth--;
      }
    }
    db.exec('BEGIN IMMEDIATE');
    txDepth = 1;
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {}
      throw err;
    } finally {
      txDepth = 0;
    }
  }

  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);');
  const applied = new Set(db.prepare('SELECT version FROM schema_migrations').all().map(r => r.version));

  const parsedCredits = Number(defaultCredits ?? process.env.WA_DEFAULT_CREDITS ?? 100000);
  const initialCredits = Number.isInteger(parsedCredits) && parsedCredits >= 0 ? parsedCredits : 100000;

  if (!applied.has(1)) {
    tx(() => {
      db.exec(SCHEMA_V1);
      const ts = now();
      db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (1, ?)').run(ts);
    });
  }

  function ensureColumn(table, column, definition) {
    const cols = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(r => r.name));
    if (!cols.has(column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  if (!applied.has(2)) {
    tx(() => {
      db.exec(SCHEMA_V2);
      ensureColumn('automation_executions', 'trace_json', "TEXT NOT NULL DEFAULT '[]'");
      ensureColumn('automation_executions', 'retry_count', 'INTEGER NOT NULL DEFAULT 0');
      ensureColumn('automation_executions', 'step_index', 'INTEGER NOT NULL DEFAULT 0');
      ensureColumn('automation_executions', 'updated_at', 'INTEGER');
      ensureColumn('messages_log', 'charge_key', "TEXT NOT NULL DEFAULT ''");
      ensureColumn('messages_log', 'refunded', 'INTEGER NOT NULL DEFAULT 0');
      db.prepare('INSERT INTO schema_migrations(version, applied_at) VALUES (2, ?)').run(now());
    });
  }

  function checkIntegrity() {
    try {
      const row = db.prepare('PRAGMA quick_check').get();
      const result = String(row?.quick_check ?? Object.values(row || {})[0] ?? '');
      return { ok: result.toLowerCase() === 'ok', result };
    } catch (err) {
      return { ok: false, result: String(err?.message || 'Integrity check failed') };
    }
  }

  // Ensure default workspace, wallet, and pricing seeds exist cleanly.
  tx(() => {
    const ts = now();
    db.prepare('INSERT OR IGNORE INTO workspaces(id, name, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run(DEFAULT_WORKSPACE_ID, 'Agency Workspace', ts, ts);
    db.prepare(
      `INSERT OR IGNORE INTO wallets(workspace_id, balance_credits, allocation_basis_credits, total_credited, total_consumed, currency_note, updated_at)
       VALUES (?, ?, ?, ?, 0, ?, ?)`
    ).run(
      DEFAULT_WORKSPACE_ID,
      initialCredits,
      initialCredits,
      initialCredits,
      'Internal Content OS credits (separate from Meta Cloud API conversation charges).',
      ts
    );
    const seedPrice = db.prepare(
      'INSERT OR IGNORE INTO credit_pricing(provider, category, credits, label, updated_at) VALUES (?, ?, ?, ?, ?)'
    );
    for (const [provider, category, credits, label] of DEFAULT_PRICING) {
      seedPrice.run(provider, category, credits, label, ts);
    }
  });

  function logActivity({ workspaceId = DEFAULT_WORKSPACE_ID, accountId = null, eventType, actor = 'system', summary, metadata = {} }) {
    const id = randomUUID();
    const ts = now();
    let safeMeta = '{}';
    try {
      safeMeta = JSON.stringify(metadata ?? {});
    } catch {}
    db.prepare(
      `INSERT INTO activity_audit_logs(id, workspace_id, account_id, event_type, actor, summary, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, workspaceId, accountId || null, String(eventType || 'event'), String(actor || 'system'), String(summary || '').slice(0, 500), safeMeta, ts);
    return id;
  }

  // Safe legacy migration: register existing single-account Baileys files in place WITHOUT moving/modifying them.
  const hasLegacyFiles = ['enabled', 'session.db', 'inbox.json', 'sent.json'].some(f => fs.existsSync(path.join(dataDir, f)));
  const accountCount = db.prepare('SELECT COUNT(*) AS n FROM whatsapp_accounts').get().n;
  if (accountCount === 0 && hasLegacyFiles) {
    tx(() => {
      const ts = now();
      db.prepare(
        `INSERT INTO whatsapp_accounts(
           id, workspace_id, client_name, display_name, phone_number, provider, status, status_detail,
           storage_dir, is_legacy, is_default, baileys_risk_accepted, allocation_mode,
           allocation_cycle_started_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, '', 'baileys', 'unlinked', 'Migrated from existing single-account installation.', '.', 1, 1, 1, 'shared', ?, ?, ?)`
      ).run(LEGACY_ACCOUNT_ID, DEFAULT_WORKSPACE_ID, 'Default Client', 'Primary WhatsApp', ts, ts, ts);
      logActivity({
        workspaceId: DEFAULT_WORKSPACE_ID,
        accountId: LEGACY_ACCOUNT_ID,
        eventType: 'account_migrated',
        actor: 'migration',
        summary: 'Existing Baileys WhatsApp session and inbox migrated in place without moving data.',
        metadata: { storageDir: '.', legacyFilesPreserved: true }
      });
    });
  }

  function recordUsage({
    workspaceId = DEFAULT_WORKSPACE_ID,
    accountId,
    at = now(),
    sent = 0,
    received = 0,
    automation = 0,
    media = 0,
    template = 0,
    credits = 0,
    failures = 0
  }) {
    if (!accountId) return;
    const day = dayKey(at);
    db.prepare(
      `INSERT INTO usage_daily(workspace_id, account_id, day, messages_sent, messages_received, automation_sent, media_sent, templates_sent, credits_consumed, failures)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id, account_id, day) DO UPDATE SET
         messages_sent = messages_sent + excluded.messages_sent,
         messages_received = messages_received + excluded.messages_received,
         automation_sent = automation_sent + excluded.automation_sent,
         media_sent = media_sent + excluded.media_sent,
         templates_sent = templates_sent + excluded.templates_sent,
         credits_consumed = credits_consumed + excluded.credits_consumed,
         failures = failures + excluded.failures`
    ).run(workspaceId, accountId, day, sent, received, automation, media, template, credits, failures);
  }

  function upsertMessageLog({
    workspaceId = DEFAULT_WORKSPACE_ID,
    accountId,
    chatId,
    providerMessageId,
    direction,
    provider,
    category = '',
    auto = false,
    status = 'sent',
    statusError = '',
    creditsCharged = 0,
    chargeKey = '',
    at = now()
  }) {
    if (!accountId || !providerMessageId) return;
    db.prepare(
      `INSERT INTO messages_log(id, workspace_id, account_id, chat_id, provider_message_id, direction, provider, category, auto, status, status_error, credits_charged, charge_key, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(account_id, provider_message_id) DO UPDATE SET
         status = excluded.status,
         status_error = CASE WHEN excluded.status_error <> '' THEN excluded.status_error ELSE status_error END,
         credits_charged = CASE WHEN excluded.credits_charged > 0 THEN excluded.credits_charged ELSE credits_charged END,
         charge_key = CASE WHEN excluded.charge_key <> '' THEN excluded.charge_key ELSE charge_key END,
         updated_at = excluded.updated_at`
    ).run(
      randomUUID(),
      workspaceId,
      accountId,
      String(chatId || ''),
      String(providerMessageId),
      direction,
      provider,
      String(category || ''),
      auto ? 1 : 0,
      String(status || 'sent'),
      String(statusError || '').slice(0, 300),
      Math.max(0, Number(creditsCharged) || 0),
      String(chargeKey || ''),
      at,
      at
    );
  }

  function findMessageLogForRefund(accountId, providerMessageId) {
    if (!accountId || !providerMessageId) return null;
    return db.prepare(
      `SELECT id, workspace_id AS workspaceId, account_id AS accountId, chat_id AS chatId,
              provider_message_id AS providerMessageId, charge_key AS chargeKey,
              credits_charged AS creditsCharged, refunded
       FROM messages_log
       WHERE account_id = ? AND provider_message_id = ? AND direction = 'out'`
    ).get(accountId, String(providerMessageId)) || null;
  }

  function markMessageLogRefunded(accountId, providerMessageId) {
    if (!accountId || !providerMessageId) return false;
    const res = db.prepare(
      `UPDATE messages_log SET refunded = 1, updated_at = ?
       WHERE account_id = ? AND provider_message_id = ?`
    ).run(now(), accountId, String(providerMessageId));
    return res.changes > 0;
  }

  function updateMessageLogStatus({ accountId, providerMessageId, status, error = '', at = now() }) {
    if (!accountId || !providerMessageId) return false;
    const res = db.prepare(
      `UPDATE messages_log SET status = ?, status_error = ?, updated_at = ?
       WHERE account_id = ? AND provider_message_id = ?`
    ).run(String(status || ''), String(error || '').slice(0, 300), at, accountId, String(providerMessageId));
    return res.changes > 0;
  }

  function recordAutomationExecution({
    id,
    workspaceId = DEFAULT_WORKSPACE_ID,
    accountId,
    flowId,
    flowName,
    chatId,
    triggerKind = '',
    status = 'running',
    detail = '',
    messagesSent = 0,
    creditsUsed = 0,
    startedAt = now(),
    finishedAt = null,
    traceJson = '[]',
    retryCount = 0,
    stepIndex = 0,
    updatedAt = now()
  }) {
    if (!accountId || !id) return;
    let safeTrace = '[]';
    if (typeof traceJson === 'string') safeTrace = traceJson.slice(0, 16000);
    else {
      try { safeTrace = JSON.stringify(traceJson ?? []).slice(0, 16000); } catch {}
    }
    db.prepare(
      `INSERT INTO automation_executions(id, workspace_id, account_id, flow_id, flow_name, chat_id, trigger_kind, status, detail, messages_sent, credits_used, started_at, finished_at, trace_json, retry_count, step_index, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         status = excluded.status,
         detail = excluded.detail,
         messages_sent = MAX(messages_sent, excluded.messages_sent),
         credits_used = MAX(credits_used, excluded.credits_used),
         finished_at = COALESCE(excluded.finished_at, finished_at),
         trace_json = excluded.trace_json,
         retry_count = MAX(retry_count, excluded.retry_count),
         step_index = excluded.step_index,
         updated_at = excluded.updated_at`
    ).run(
      String(id),
      workspaceId,
      accountId,
      String(flowId || ''),
      String(flowName || '').slice(0, 120),
      String(chatId || ''),
      String(triggerKind || ''),
      status,
      String(detail || '').slice(0, 500),
      Math.max(0, Number(messagesSent) || 0),
      Math.max(0, Number(creditsUsed) || 0),
      startedAt,
      finishedAt,
      safeTrace,
      Math.max(0, Number(retryCount) || 0),
      Math.max(0, Number(stepIndex) || 0),
      updatedAt
    );
  }

  function listAutomationExecutions(workspaceId = DEFAULT_WORKSPACE_ID, accountId, { flowId = '', status = 'all', limit = 50 } = {}) {
    if (!accountId) return [];
    const where = ['workspace_id = ?', 'account_id = ?'];
    const params = [workspaceId, accountId];
    if (flowId) { where.push('flow_id = ?'); params.push(String(flowId)); }
    if (status && status !== 'all') { where.push('status = ?'); params.push(String(status)); }
    params.push(Math.max(1, Math.min(200, Number(limit) || 50)));
    return db.prepare(
      `SELECT id, flow_id AS flowId, flow_name AS flowName, chat_id AS chatId,
              trigger_kind AS triggerKind, status, detail,
              messages_sent AS messagesSent, credits_used AS creditsUsed,
              started_at AS startedAt, finished_at AS finishedAt,
              trace_json AS traceJson, retry_count AS retryCount, step_index AS stepIndex,
              updated_at AS updatedAt
       FROM automation_executions
       WHERE ${where.join(' AND ')}
       ORDER BY started_at DESC, rowid DESC
       LIMIT ?`
    ).all(...params).map(r => {
      let trace = [];
      try { trace = JSON.parse(r.traceJson || '[]'); if (!Array.isArray(trace)) trace = []; } catch {}
      return {
        id: r.id,
        flowId: r.flowId,
        flowName: r.flowName,
        chatId: r.chatId,
        triggerKind: r.triggerKind,
        status: r.status,
        detail: r.detail,
        messagesSent: Number(r.messagesSent || 0),
        creditsUsed: Number(r.creditsUsed || 0),
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
        retryCount: Number(r.retryCount || 0),
        stepIndex: Number(r.stepIndex || 0),
        updatedAt: r.updatedAt,
        trace
      };
    });
  }

  // ---- Customer Tag & Segmentation Helpers (strictly scoped by workspaceId + accountId) ----
  function listTags(workspaceId = DEFAULT_WORKSPACE_ID, accountId) {
    if (!accountId) return [];
    return db.prepare(
      `SELECT t.id, t.name, t.color, t.description, t.created_at AS createdAt, t.updated_at AS updatedAt,
              COUNT(ct.chat_id) AS count
       FROM customer_tags t
       LEFT JOIN chat_tags ct ON ct.tag_id = t.id AND ct.account_id = t.account_id
       WHERE t.workspace_id = ? AND t.account_id = ?
       GROUP BY t.id
       ORDER BY t.name COLLATE NOCASE ASC`
    ).all(workspaceId, accountId).map(r => ({ ...r, count: Number(r.count || 0) }));
  }

  function createTag(workspaceId = DEFAULT_WORKSPACE_ID, accountId, { name, color = 'teal', description = '' } = {}) {
    const clean = cleanTagName(name);
    const col = cleanTagColor(color);
    const desc = typeof description === 'string' ? description.trim().slice(0, 120) : '';
    return tx(() => {
      const existing = db.prepare(
        'SELECT id FROM customer_tags WHERE workspace_id = ? AND account_id = ? AND name = ? COLLATE NOCASE'
      ).get(workspaceId, accountId, clean);
      if (existing) fail(`Tag "${clean}" already exists on this account.`, 409);
      const count = db.prepare('SELECT COUNT(*) AS n FROM customer_tags WHERE workspace_id = ? AND account_id = ?')
        .get(workspaceId, accountId).n;
      if (count >= 100) fail('Up to 100 different tags can be used on an account.');
      const id = 'tag_' + randomUUID().replace(/-/g, '').slice(0, 12);
      const ts = now();
      db.prepare(
        `INSERT INTO customer_tags(id, workspace_id, account_id, name, color, description, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, workspaceId, accountId, clean, col, desc, ts, ts);
      return { id, name: clean, color: col, description: desc, count: 0, createdAt: ts, updatedAt: ts };
    });
  }

  function updateTag(workspaceId = DEFAULT_WORKSPACE_ID, accountId, { tagId, name, color, description } = {}) {
    if (!tagId) fail('Tag ID is required.');
    return tx(() => {
      const row = db.prepare(
        'SELECT * FROM customer_tags WHERE id = ? AND workspace_id = ? AND account_id = ?'
      ).get(String(tagId), workspaceId, accountId);
      if (!row) fail('Tag not found on this account.', 404);
      const nextName = name !== undefined ? cleanTagName(name) : row.name;
      const nextColor = color !== undefined ? cleanTagColor(color) : row.color;
      const nextDesc = description !== undefined ? String(description || '').trim().slice(0, 120) : row.description;
      if (nextName.toLowerCase() !== row.name.toLowerCase()) {
        const conflict = db.prepare(
          'SELECT id FROM customer_tags WHERE workspace_id = ? AND account_id = ? AND name = ? COLLATE NOCASE AND id <> ?'
        ).get(workspaceId, accountId, nextName, row.id);
        if (conflict) fail(`Tag "${nextName}" already exists on this account.`, 409);
      }
      const ts = now();
      db.prepare(
        'UPDATE customer_tags SET name = ?, color = ?, description = ?, updated_at = ? WHERE id = ? AND workspace_id = ? AND account_id = ?'
      ).run(nextName, nextColor, nextDesc, ts, row.id, workspaceId, accountId);
      const affectedChatIds = db.prepare('SELECT chat_id FROM chat_tags WHERE account_id = ? AND tag_id = ?')
        .all(accountId, row.id).map(r => r.chat_id);
      return {
        tag: { id: row.id, name: nextName, color: nextColor, description: nextDesc, count: affectedChatIds.length, createdAt: row.created_at, updatedAt: ts },
        previousName: row.name,
        affectedChatIds
      };
    });
  }

  function deleteTag(workspaceId = DEFAULT_WORKSPACE_ID, accountId, { tagId } = {}) {
    if (!tagId) fail('Tag ID is required.');
    return tx(() => {
      const row = db.prepare(
        'SELECT id, name FROM customer_tags WHERE id = ? AND workspace_id = ? AND account_id = ?'
      ).get(String(tagId), workspaceId, accountId);
      if (!row) fail('Tag not found on this account.', 404);
      const affectedChatIds = db.prepare('SELECT chat_id FROM chat_tags WHERE account_id = ? AND tag_id = ?')
        .all(accountId, row.id).map(r => r.chat_id);
      db.prepare('DELETE FROM customer_tags WHERE id = ? AND workspace_id = ? AND account_id = ?')
        .run(row.id, workspaceId, accountId);
      return { deleted: true, tagId: row.id, name: row.name, affectedChatIds };
    });
  }

  function setChatTags(workspaceId = DEFAULT_WORKSPACE_ID, accountId, chatId, tagNames = []) {
    if (!chatId) fail('Chat ID is required.');
    if (!Array.isArray(tagNames) || tagNames.length > 20) fail('A contact can have up to 20 tags.');
    const seen = new Set();
    const clean = [];
    for (const raw of tagNames) {
      const name = cleanTagName(raw);
      const k = name.toLowerCase();
      if (!seen.has(k)) { seen.add(k); clean.push(name); }
    }
    return tx(() => {
      const beforeRows = db.prepare(
        `SELECT t.id, t.name FROM chat_tags ct
         JOIN customer_tags t ON t.id = ct.tag_id
         WHERE ct.workspace_id = ? AND ct.account_id = ? AND ct.chat_id = ?`
      ).all(workspaceId, accountId, String(chatId));
      const beforeLower = new Map(beforeRows.map(r => [r.name.toLowerCase(), r.name]));

      const allTags = db.prepare(
        'SELECT id, name FROM customer_tags WHERE workspace_id = ? AND account_id = ?'
      ).all(workspaceId, accountId);
      const byLower = new Map(allTags.map(t => [t.name.toLowerCase(), t]));
      let total = allTags.length;
      const resolved = [];
      const ts = now();

      for (const name of clean) {
        const k = name.toLowerCase();
        let tag = byLower.get(k);
        if (!tag) {
          if (total >= 100) fail('Up to 100 different tags can be used on an account.');
          const id = 'tag_' + randomUUID().replace(/-/g, '').slice(0, 12);
          db.prepare(
            `INSERT INTO customer_tags(id, workspace_id, account_id, name, color, description, created_at, updated_at)
             VALUES (?, ?, ?, ?, 'teal', '', ?, ?)`
          ).run(id, workspaceId, accountId, name, ts, ts);
          tag = { id, name };
          byLower.set(k, tag);
          total++;
        }
        resolved.push(tag);
      }

      db.prepare('DELETE FROM chat_tags WHERE workspace_id = ? AND account_id = ? AND chat_id = ?')
        .run(workspaceId, accountId, String(chatId));
      const ins = db.prepare(
        'INSERT INTO chat_tags(workspace_id, account_id, chat_id, tag_id, assigned_at) VALUES (?, ?, ?, ?, ?)'
      );
      for (const tag of resolved) {
        ins.run(workspaceId, accountId, String(chatId), tag.id, ts);
      }

      const nextNames = resolved.map(t => t.name);
      const nextLower = new Set(nextNames.map(n => n.toLowerCase()));
      const added = nextNames.filter(n => !beforeLower.has(n.toLowerCase()));
      const removed = [...beforeLower.entries()].filter(([k]) => !nextLower.has(k)).map(([, v]) => v);
      return { tags: nextNames, added, removed };
    });
  }

  function getChatTags(workspaceId = DEFAULT_WORKSPACE_ID, accountId, chatId) {
    if (!accountId || !chatId) return [];
    return db.prepare(
      `SELECT t.name FROM chat_tags ct
       JOIN customer_tags t ON t.id = ct.tag_id
       WHERE ct.workspace_id = ? AND ct.account_id = ? AND ct.chat_id = ?
       ORDER BY t.name COLLATE NOCASE ASC`
    ).all(workspaceId, accountId, String(chatId)).map(r => r.name);
  }

  function getAllChatTagsMap(workspaceId = DEFAULT_WORKSPACE_ID, accountId) {
    const map = {};
    if (!accountId) return map;
    const rows = db.prepare(
      `SELECT ct.chat_id AS chatId, t.name FROM chat_tags ct
       JOIN customer_tags t ON t.id = ct.tag_id
       WHERE ct.workspace_id = ? AND ct.account_id = ?
       ORDER BY t.name COLLATE NOCASE ASC`
    ).all(workspaceId, accountId);
    for (const r of rows) {
      (map[r.chatId] ??= []).push(r.name);
    }
    return map;
  }

  // ---- Persistent Inactivity Follow-Up Helpers ----
  function mapFollowupRow(r) {
    return {
      id: r.id,
      workspaceId: r.workspace_id,
      accountId: r.account_id,
      chatId: r.chat_id,
      flowId: r.flow_id,
      flowName: r.flow_name,
      stageIndex: Number(r.stage_index || 0),
      totalStages: Number(r.total_stages || 1),
      delayMinutes: Number(r.delay_minutes || 0),
      triggerMessageId: r.trigger_message_id,
      idempotencyKey: r.idempotency_key,
      status: r.status,
      scheduledAt: Number(r.scheduled_at || 0),
      executedAt: r.executed_at ? Number(r.executed_at) : null,
      cancelReason: r.cancel_reason || '',
      errorDetail: r.error_detail || '',
      retryCount: Number(r.retry_count || 0),
      maxRetries: Number(r.max_retries || 2),
      nextRetryAt: r.next_retry_at ? Number(r.next_retry_at) : null,
      messageId: r.message_id || '',
      creditsCharged: Number(r.credits_charged || 0),
      createdAt: Number(r.created_at || 0),
      updatedAt: Number(r.updated_at || 0)
    };
  }

  function scheduleInactivityFollowups({
    workspaceId = DEFAULT_WORKSPACE_ID,
    accountId,
    chatId,
    flowId,
    flowName,
    triggerMessageId,
    baseAt = now(),
    stages = [],
    maxRetries = 2
  }) {
    if (!accountId || !chatId || !flowId || !triggerMessageId || !Array.isArray(stages) || !stages.length) return [];
    const created = [];
    const ts = now();
    tx(() => {
      const ins = db.prepare(
        `INSERT OR IGNORE INTO inactivity_followups(
           id, workspace_id, account_id, chat_id, flow_id, flow_name,
           stage_index, total_stages, delay_minutes, trigger_message_id,
           idempotency_key, status, scheduled_at, max_retries, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?, ?, ?)`
      );
      stages.forEach((stage, stageIndex) => {
        const delayMinutes = Number(stage.minutes);
        if (!Number.isFinite(delayMinutes) || delayMinutes < 1) return;
        const idempotencyKey = `inact:${accountId}:${chatId}:${flowId}:${triggerMessageId}:${stageIndex}`;
        const id = 'fu_' + randomUUID().replace(/-/g, '').slice(0, 16);
        const scheduledAt = Number(baseAt) + delayMinutes * 60000;
        const res = ins.run(
          id, workspaceId, accountId, String(chatId), String(flowId), String(flowName || '').slice(0, 120),
          stageIndex, stages.length, delayMinutes, String(triggerMessageId),
          idempotencyKey, scheduledAt, Math.max(0, Math.min(5, Number(maxRetries) || 2)), ts, ts
        );
        if (res.changes > 0) created.push({ id, stageIndex, scheduledAt, idempotencyKey });
      });
    });
    return created;
  }

  function cancelInactivityFollowups({ workspaceId = DEFAULT_WORKSPACE_ID, accountId, chatId = '', flowId = '', id = '', reason = 'Cancelled' } = {}) {
    if (!accountId) return 0;
    const where = ['workspace_id = ?', 'account_id = ?', "(status IN ('scheduled','processing') OR (status = 'failed' AND next_retry_at IS NOT NULL))"];
    const params = [workspaceId, accountId];
    if (chatId) { where.push('chat_id = ?'); params.push(String(chatId)); }
    if (flowId) { where.push('flow_id = ?'); params.push(String(flowId)); }
    if (id) { where.push('id = ?'); params.push(String(id)); }
    const ts = now();
    const res = db.prepare(
      `UPDATE inactivity_followups
       SET status = 'cancelled', cancel_reason = ?, next_retry_at = NULL, updated_at = ?
       WHERE ${where.join(' AND ')}`
    ).run(String(reason || 'Cancelled').slice(0, 200), ts, ...params);
    return res.changes;
  }

  function claimDueInactivityFollowups(workspaceId = DEFAULT_WORKSPACE_ID, accountId, nowTs = now(), limit = 25) {
    if (!accountId) return [];
    const maxRows = Math.max(1, Math.min(100, Number(limit) || 25));
    return tx(() => {
      const due = db.prepare(
        `SELECT * FROM inactivity_followups
         WHERE workspace_id = ? AND account_id = ?
           AND ((status = 'scheduled' AND scheduled_at <= ?)
             OR (status = 'failed' AND retry_count < max_retries AND next_retry_at IS NOT NULL AND next_retry_at <= ?))
         ORDER BY scheduled_at ASC, stage_index ASC
         LIMIT ?`
      ).all(workspaceId, accountId, nowTs, nowTs, maxRows);
      if (!due.length) return [];
      const upd = db.prepare(`UPDATE inactivity_followups SET status = 'processing', updated_at = ? WHERE id = ?`);
      for (const r of due) upd.run(nowTs, r.id);
      return due.map(r => ({ ...mapFollowupRow(r), status: 'processing', updatedAt: nowTs }));
    });
  }

  function completeInactivityFollowup(id, { status, messageId = '', creditsCharged = 0, errorDetail = '', retryCount, nextRetryAt = null, cancelReason = '' } = {}) {
    if (!id) return false;
    const ts = now();
    const existing = db.prepare('SELECT retry_count FROM inactivity_followups WHERE id = ?').get(String(id));
    if (!existing) return false;
    const rc = retryCount !== undefined ? Number(retryCount) : Number(existing.retry_count || 0);
    const executedAt = status === 'sent' ? ts : null;
    const res = db.prepare(
      `UPDATE inactivity_followups
       SET status = ?, executed_at = COALESCE(?, executed_at),
           message_id = CASE WHEN ? <> '' THEN ? ELSE message_id END,
           credits_charged = CASE WHEN ? > 0 THEN ? ELSE credits_charged END,
           error_detail = ?, retry_count = ?, next_retry_at = ?,
           cancel_reason = CASE WHEN ? <> '' THEN ? ELSE cancel_reason END,
           updated_at = ?
       WHERE id = ?`
    ).run(
      status, executedAt,
      String(messageId || ''), String(messageId || ''),
      Number(creditsCharged || 0), Number(creditsCharged || 0),
      String(errorDetail || '').slice(0, 300), rc, nextRetryAt,
      String(cancelReason || '').slice(0, 200), String(cancelReason || '').slice(0, 200),
      ts, String(id)
    );
    return res.changes > 0;
  }

  function recoverStuckFollowups(nowTs = now()) {
    let recoveredSent = 0;
    let recoveredScheduled = 0;
    let recoveredFailed = 0;
    tx(() => {
      const stuck = db.prepare("SELECT * FROM inactivity_followups WHERE status = 'processing'").all();
      for (const r of stuck) {
        const sendKey = followupSendKey(r.idempotency_key);
        const chargeKey = `msg:${r.account_id}:${sendKey}`;
        const debit = db.prepare("SELECT id FROM credit_transactions WHERE idempotency_key = ? AND kind = 'debit'").get(chargeKey);
        const refund = debit ? db.prepare("SELECT id FROM credit_transactions WHERE idempotency_key = ? AND kind = 'refund'").get('refund:' + chargeKey.slice(0, 150)) : null;
        const msgRow = db.prepare('SELECT provider_message_id FROM messages_log WHERE account_id = ? AND charge_key = ?').get(r.account_id, chargeKey);

        if ((debit && !refund) || msgRow) {
          db.prepare("UPDATE inactivity_followups SET status = 'sent', executed_at = ?, message_id = ?, error_detail = 'Recovered sent state after restart.', updated_at = ? WHERE id = ?")
            .run(nowTs, msgRow?.provider_message_id || r.message_id || '', nowTs, r.id);
          recoveredSent++;
        } else if (Number(r.retry_count || 0) < Number(r.max_retries || 2)) {
          db.prepare("UPDATE inactivity_followups SET status = 'scheduled', retry_count = retry_count + 1, scheduled_at = ?, error_detail = 'Rescheduled after restart interruption.', updated_at = ? WHERE id = ?")
            .run(nowTs, nowTs, r.id);
          recoveredScheduled++;
        } else {
          db.prepare("UPDATE inactivity_followups SET status = 'failed', next_retry_at = NULL, error_detail = 'Interrupted by service restart.', updated_at = ? WHERE id = ?")
            .run(nowTs, r.id);
          recoveredFailed++;
        }
      }
    });
    return { recoveredSent, recoveredScheduled, recoveredFailed };
  }

  function listInactivityFollowups(workspaceId = DEFAULT_WORKSPACE_ID, accountId, { status = 'all', chatId = '', flowId = '', limit = 60 } = {}) {
    if (!accountId) return [];
    const where = ['workspace_id = ?', 'account_id = ?'];
    const params = [workspaceId, accountId];
    if (status && status !== 'all') { where.push('status = ?'); params.push(String(status)); }
    if (chatId) { where.push('chat_id = ?'); params.push(String(chatId)); }
    if (flowId) { where.push('flow_id = ?'); params.push(String(flowId)); }
    params.push(Math.max(1, Math.min(200, Number(limit) || 60)));
    return db.prepare(
      `SELECT * FROM inactivity_followups
       WHERE ${where.join(' AND ')}
       ORDER BY CASE status WHEN 'scheduled' THEN 0 WHEN 'processing' THEN 1 WHEN 'failed' THEN 2 WHEN 'sent' THEN 3 ELSE 4 END ASC,
                scheduled_at DESC, updated_at DESC
       LIMIT ?`
    ).all(...params).map(mapFollowupRow);
  }

  function getFollowupStats(workspaceId = DEFAULT_WORKSPACE_ID, accountId = null) {
    const where = accountId ? 'workspace_id = ? AND account_id = ?' : 'workspace_id = ?';
    const params = accountId ? [workspaceId, accountId] : [workspaceId];
    const rows = db.prepare(`SELECT status, COUNT(*) AS n FROM inactivity_followups WHERE ${where} GROUP BY status`).all(...params);
    const out = { scheduled: 0, processing: 0, sent: 0, failed: 0, cancelled: 0 };
    for (const r of rows) {
      if (Object.hasOwn(out, r.status)) out[r.status] = Number(r.n || 0);
    }
    return out;
  }

  function getAutomationMetrics(workspaceId = DEFAULT_WORKSPACE_ID, accountId = 'all') {
    const scoped = accountId && accountId !== 'all';
    const where = scoped ? 'workspace_id = ? AND account_id = ?' : 'workspace_id = ?';
    const params = scoped ? [workspaceId, accountId] : [workspaceId];
    const execRows = db.prepare(
      `SELECT status, COUNT(*) AS n, COALESCE(SUM(messages_sent), 0) AS sent, COALESCE(SUM(credits_used), 0) AS credits
       FROM automation_executions WHERE ${where} GROUP BY status`
    ).all(...params);
    const counts = { totalRuns: 0, completed: 0, handoff: 0, failed: 0, stopped: 0, running: 0, totalMessagesSent: 0, totalCreditsUsed: 0 };
    for (const r of execRows) {
      const n = Number(r.n || 0);
      counts.totalRuns += n;
      counts.totalMessagesSent += Number(r.sent || 0);
      counts.totalCreditsUsed += Number(r.credits || 0);
      if (Object.hasOwn(counts, r.status)) counts[r.status] = n;
    }
    const finished = counts.completed + counts.handoff + counts.failed + counts.stopped;
    const successRate = finished > 0 ? Math.round(((counts.completed + counts.handoff) / finished) * 100) : 0;
    const followups = getFollowupStats(workspaceId, scoped ? accountId : null);
    const topTags = scoped
      ? db.prepare(
        `SELECT t.name, t.color, COUNT(ct.chat_id) AS count
         FROM customer_tags t
         JOIN chat_tags ct ON ct.tag_id = t.id AND ct.account_id = t.account_id
         WHERE t.workspace_id = ? AND t.account_id = ?
         GROUP BY t.id ORDER BY count DESC, t.name COLLATE NOCASE ASC LIMIT 10`
      ).all(workspaceId, accountId)
      : db.prepare(
        `SELECT t.name, t.color, COUNT(ct.chat_id) AS count
         FROM customer_tags t
         JOIN chat_tags ct ON ct.tag_id = t.id AND ct.account_id = t.account_id
         WHERE t.workspace_id = ?
         GROUP BY t.name COLLATE NOCASE ORDER BY count DESC, t.name COLLATE NOCASE ASC LIMIT 10`
      ).all(workspaceId);
    return { ...counts, successRate, followups, topTags: topTags.map(t => ({ name: t.name, color: t.color, count: Number(t.count || 0) })) };
  }

  return {
    db,
    dbPath,
    tx,
    checkIntegrity,
    logActivity,
    recordUsage,
    upsertMessageLog,
    findMessageLogForRefund,
    markMessageLogRefunded,
    updateMessageLogStatus,
    recordAutomationExecution,
    listAutomationExecutions,
    listTags,
    createTag,
    updateTag,
    deleteTag,
    setChatTags,
    getChatTags,
    getAllChatTagsMap,
    scheduleInactivityFollowups,
    cancelInactivityFollowups,
    claimDueInactivityFollowups,
    completeInactivityFollowup,
    recoverStuckFollowups,
    listInactivityFollowups,
    getFollowupStats,
    getAutomationMetrics,
    close: () => db.close()
  };
}

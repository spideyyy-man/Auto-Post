// SQLite persistence for multi-account WhatsApp agency workspaces, wallets, usage, webhooks, and audit logs.
// Uses Node 22 built-in node:sqlite (DatabaseSync). Never deletes or moves legacy auth/inbox/sent files.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

export const DEFAULT_WORKSPACE_ID = 'default';
export const LEGACY_ACCOUNT_ID = 'acc_legacy_default';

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
    at = now()
  }) {
    if (!accountId || !providerMessageId) return;
    db.prepare(
      `INSERT INTO messages_log(id, workspace_id, account_id, chat_id, provider_message_id, direction, provider, category, auto, status, status_error, credits_charged, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(account_id, provider_message_id) DO UPDATE SET
         status = excluded.status,
         status_error = CASE WHEN excluded.status_error <> '' THEN excluded.status_error ELSE status_error END,
         credits_charged = CASE WHEN excluded.credits_charged > 0 THEN excluded.credits_charged ELSE credits_charged END,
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
      at,
      at
    );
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
    finishedAt = null
  }) {
    if (!accountId || !id) return;
    db.prepare(
      `INSERT INTO automation_executions(id, workspace_id, account_id, flow_id, flow_name, chat_id, trigger_kind, status, detail, messages_sent, credits_used, started_at, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         status = excluded.status,
         detail = excluded.detail,
         messages_sent = MAX(messages_sent, excluded.messages_sent),
         credits_used = MAX(credits_used, excluded.credits_used),
         finished_at = COALESCE(excluded.finished_at, finished_at)`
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
      finishedAt
    );
  }

  return {
    db,
    dbPath,
    tx,
    logActivity,
    recordUsage,
    upsertMessageLog,
    updateMessageLogStatus,
    recordAutomationExecution,
    close: () => db.close()
  };
}

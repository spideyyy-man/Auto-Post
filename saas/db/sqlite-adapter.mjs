// SQLite persistence adapter (Node 22 built-in node:sqlite DatabaseSync).
// Mirrors the exact 30-table multi-tenant SaaS PostgreSQL schema for local desktop mode and deterministic tests.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DEFAULT_PRICING = [
  ['baileys', 'text', 1, 'Baileys text message'],
  ['baileys', 'media', 2, 'Baileys media message'],
  ['baileys', 'interactive', 1, 'Baileys interactive fallback'],
  ['baileys', 'automation_reply', 1, 'Baileys automation reply'],
  ['meta_cloud', 'service_reply', 2, 'Meta Cloud service reply (24h window)'],
  ['meta_cloud', 'media', 3, 'Meta Cloud media message'],
  ['meta_cloud', 'interactive', 2, 'Meta Cloud interactive button/list'],
  ['meta_cloud', 'automation_reply', 2, 'Meta Cloud automation reply'],
  ['meta_cloud', 'template_utility', 4, 'Meta Cloud utility template'],
  ['meta_cloud', 'template_authentication', 5, 'Meta Cloud authentication template'],
  ['meta_cloud', 'template_marketing', 8, 'Meta Cloud marketing template'],
  ['linkedin', 'post_publish', 2, 'LinkedIn post publish'],
  ['linkedin', 'media_upload', 1, 'LinkedIn media asset upload'],
  ['linkedin', 'comment_reply', 1, 'LinkedIn comment reply'],
  ['ai', 'content_generate', 3, 'AI Content Studio post generation'],
  ['ai', 'content_rewrite', 2, 'AI Content Studio post rewrite'],
  ['ai', 'content_repurpose', 2, 'AI cross-platform content repurpose'],
  ['automation', 'cross_platform_run', 1, 'Cross-platform automation run'],
  ['instagram', 'post_publish', 2, 'Instagram post/Reel/Carousel publish'],
  ['instagram', 'comment_reply', 1, 'Instagram public comment reply'],
  ['instagram', 'private_reply', 1, 'Instagram private reply to comment'],
  ['instagram', 'dm_reply', 1, 'Instagram DM reply'],
  ['ai', 'multi_platform_pack', 5, 'AI 4-platform adapted content pack'],
  ['automation', 'studio_run', 1, 'Unified Automation Studio execution']
];

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS saas_schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name TEXT NOT NULL DEFAULT '',
  platform_role TEXT NOT NULL DEFAULT 'user' CHECK (platform_role IN ('user', 'super_admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleted')),
  last_login_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  owner_user_id TEXT NOT NULL REFERENCES saas_users(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleting', 'deleted')),
  plan_code TEXT NOT NULL DEFAULT 'starter',
  retention_days INTEGER NOT NULL DEFAULT 365,
  suspended_reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE TABLE IF NOT EXISTS saas_workspace_members (
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES saas_users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'manager', 'agent', 'viewer')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  invited_by TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  joined_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (workspace_id, user_id)
);

CREATE TABLE IF NOT EXISTS saas_workspace_invitations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  email TEXT NOT NULL COLLATE NOCASE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'manager', 'agent', 'viewer')),
  token_hash TEXT NOT NULL UNIQUE,
  invited_by TEXT NOT NULL REFERENCES saas_users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  expires_at INTEGER NOT NULL,
  accepted_by TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  accepted_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_workspace_settings (
  workspace_id TEXT PRIMARY KEY REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  default_country_code TEXT NOT NULL DEFAULT '91',
  ai_provider TEXT NOT NULL DEFAULT '',
  ai_model TEXT NOT NULL DEFAULT '',
  ai_credentials_enc TEXT NOT NULL DEFAULT '',
  ai_key_version INTEGER NOT NULL DEFAULT 1,
  ai_system_prompt TEXT NOT NULL DEFAULT '',
  ai_escalation_enabled INTEGER NOT NULL DEFAULT 1,
  ai_min_confidence REAL NOT NULL DEFAULT 0.45,
  low_balance_threshold_credits INTEGER NOT NULL DEFAULT 1000,
  webhook_alerts_enabled INTEGER NOT NULL DEFAULT 1,
  retention_auto_purge INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_whatsapp_accounts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  client_name TEXT NOT NULL,
  display_name TEXT NOT NULL,
  phone_number TEXT NOT NULL DEFAULT '',
  provider TEXT NOT NULL CHECK (provider IN ('meta_cloud', 'baileys')),
  status TEXT NOT NULL DEFAULT 'setup_incomplete' CHECK (status IN ('open', 'connecting', 'reconnecting', 'pending_verification', 'setup_incomplete', 'disconnected', 'unlinked', 'token_expired')),
  status_detail TEXT NOT NULL DEFAULT '',
  is_default INTEGER NOT NULL DEFAULT 0,
  baileys_risk_accepted INTEGER NOT NULL DEFAULT 0,
  meta_business_id TEXT NOT NULL DEFAULT '',
  meta_waba_id TEXT NOT NULL DEFAULT '',
  meta_phone_number_id TEXT NOT NULL DEFAULT '',
  meta_app_id TEXT NOT NULL DEFAULT '',
  meta_webhook_verified INTEGER NOT NULL DEFAULT 0,
  meta_verify_token_hash TEXT NOT NULL DEFAULT '',
  quality_rating TEXT NOT NULL DEFAULT '',
  messaging_limit_tier TEXT NOT NULL DEFAULT '',
  token_expires_at INTEGER,
  health_checked_at INTEGER,
  allocation_mode TEXT NOT NULL DEFAULT 'shared' CHECK (allocation_mode IN ('percentage', 'message_count', 'shared')),
  allocation_percent REAL NOT NULL DEFAULT 0 CHECK (allocation_percent >= 0 AND allocation_percent <= 100),
  allocation_message_limit INTEGER NOT NULL DEFAULT 0 CHECK (allocation_message_limit >= 0),
  allocation_credits_used INTEGER NOT NULL DEFAULT 0 CHECK (allocation_credits_used >= 0),
  allocation_messages_used INTEGER NOT NULL DEFAULT 0 CHECK (allocation_messages_used >= 0),
  allocation_cycle_started_at INTEGER NOT NULL,
  last_connected_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_saas_wa_accounts_ws ON saas_whatsapp_accounts(workspace_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_saas_wa_accounts_meta_phone
  ON saas_whatsapp_accounts(provider, meta_phone_number_id)
  WHERE provider = 'meta_cloud' AND meta_phone_number_id <> '';

CREATE TABLE IF NOT EXISTS saas_whatsapp_credentials (
  account_id TEXT PRIMARY KEY REFERENCES saas_whatsapp_accounts(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  credentials_enc TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  rotated_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_contacts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES saas_whatsapp_accounts(id) ON DELETE CASCADE,
  wa_id TEXT NOT NULL,
  phone_number TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  attributes_json TEXT NOT NULL DEFAULT '{}',
  opted_in INTEGER NOT NULL DEFAULT 1,
  opted_out INTEGER NOT NULL DEFAULT 0,
  opted_out_reason TEXT NOT NULL DEFAULT '',
  last_inbound_at INTEGER,
  last_outbound_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (account_id, wa_id)
);

CREATE INDEX IF NOT EXISTS idx_saas_contacts_ws_acc ON saas_contacts(workspace_id, account_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS saas_conversations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES saas_whatsapp_accounts(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES saas_contacts(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'resolved', 'snoozed')),
  assignee_user_id TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  needs_human INTEGER NOT NULL DEFAULT 0,
  needs_reason TEXT NOT NULL DEFAULT '',
  automation_paused_until INTEGER,
  unread_count INTEGER NOT NULL DEFAULT 0,
  last_message_preview TEXT NOT NULL DEFAULT '',
  last_message_direction TEXT NOT NULL DEFAULT '',
  last_message_at INTEGER,
  last_inbound_id TEXT NOT NULL DEFAULT '',
  last_inbound_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (account_id, contact_id)
);

CREATE INDEX IF NOT EXISTS idx_saas_conv_ws_acc ON saas_conversations(workspace_id, account_id, last_message_at DESC);

CREATE TABLE IF NOT EXISTS saas_messages (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES saas_whatsapp_accounts(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES saas_conversations(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES saas_contacts(id) ON DELETE CASCADE,
  provider_message_id TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT,
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  message_type TEXT NOT NULL DEFAULT 'text' CHECK (message_type IN ('text', 'media', 'template', 'interactive', 'button', 'location', 'contacts', 'system')),
  body TEXT NOT NULL DEFAULT '',
  media_json TEXT,
  interactive_json TEXT,
  template_json TEXT,
  selected_option_id TEXT NOT NULL DEFAULT '',
  selected_option_title TEXT NOT NULL DEFAULT '',
  sender_user_id TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  is_auto INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('queued', 'sent', 'delivered', 'read', 'received', 'failed', 'blocked', 'uncertain')),
  status_error TEXT NOT NULL DEFAULT '',
  credits_charged INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_saas_messages_provider_id
  ON saas_messages(account_id, provider_message_id)
  WHERE provider_message_id <> '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_saas_messages_idem
  ON saas_messages(workspace_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_saas_messages_conv ON saas_messages(conversation_id, created_at ASC);

CREATE TABLE IF NOT EXISTS saas_message_status_events (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES saas_whatsapp_accounts(id) ON DELETE CASCADE,
  message_id TEXT REFERENCES saas_messages(id) ON DELETE CASCADE,
  provider_message_id TEXT NOT NULL,
  status TEXT NOT NULL,
  error_detail TEXT NOT NULL DEFAULT '',
  occurred_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_conversation_notes (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES saas_conversations(id) ON DELETE CASCADE,
  author_user_id TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_customer_tags (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT REFERENCES saas_whatsapp_accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT 'teal',
  description TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_saas_customer_tags_unique
  ON saas_customer_tags(workspace_id, coalesce(account_id, '__ws__'), lower(name));

CREATE TABLE IF NOT EXISTS saas_contact_tags (
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES saas_contacts(id) ON DELETE CASCADE,
  tag_id TEXT NOT NULL REFERENCES saas_customer_tags(id) ON DELETE CASCADE,
  assigned_at INTEGER NOT NULL,
  PRIMARY KEY (contact_id, tag_id)
);

CREATE TABLE IF NOT EXISTS saas_saved_replies (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT REFERENCES saas_whatsapp_accounts(id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  shortcut TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  created_by TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_message_templates (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES saas_whatsapp_accounts(id) ON DELETE CASCADE,
  meta_template_id TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL,
  language_code TEXT NOT NULL DEFAULT 'en_US',
  category TEXT NOT NULL CHECK (category IN ('utility', 'authentication', 'marketing')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending', 'approved', 'rejected', 'paused')),
  components_json TEXT NOT NULL DEFAULT '[]',
  rejection_reason TEXT NOT NULL DEFAULT '',
  synced_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (account_id, name, language_code)
);

CREATE TABLE IF NOT EXISTS saas_automation_flows (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT REFERENCES saas_whatsapp_accounts(id) ON DELETE CASCADE,
  platform TEXT NOT NULL DEFAULT 'whatsapp',
  linkedin_account_id TEXT,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  trigger_json TEXT NOT NULL,
  steps_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_automation_executions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT REFERENCES saas_whatsapp_accounts(id) ON DELETE CASCADE,
  platform TEXT NOT NULL DEFAULT 'whatsapp',
  linkedin_account_id TEXT,
  lead_id TEXT,
  post_id TEXT,
  idempotency_key TEXT,
  flow_id TEXT REFERENCES saas_automation_flows(id) ON DELETE SET NULL,
  flow_name TEXT NOT NULL,
  conversation_id TEXT REFERENCES saas_conversations(id) ON DELETE SET NULL,
  contact_id TEXT REFERENCES saas_contacts(id) ON DELETE SET NULL,
  trigger_kind TEXT NOT NULL DEFAULT '',
  trigger_message_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('running', 'waiting', 'paused', 'completed', 'handoff', 'failed', 'cancelled', 'stopped')),
  current_step_index INTEGER NOT NULL DEFAULT 0,
  waiting_for_json TEXT,
  state_json TEXT NOT NULL DEFAULT '{}',
  messages_sent INTEGER NOT NULL DEFAULT 0,
  credits_used INTEGER NOT NULL DEFAULT 0,
  retry_count INTEGER NOT NULL DEFAULT 0,
  error_detail TEXT NOT NULL DEFAULT '',
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_automation_steps (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  execution_id TEXT NOT NULL REFERENCES saas_automation_executions(id) ON DELETE CASCADE,
  step_index INTEGER NOT NULL,
  step_type TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'waiting', 'skipped', 'failed', 'retried', 'handoff')),
  input_json TEXT,
  output_json TEXT,
  error_detail TEXT NOT NULL DEFAULT '',
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_automation_jobs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  queue_name TEXT NOT NULL CHECK (queue_name IN ('whatsapp', 'linkedin', 'instagram', 'automation', 'campaign', 'ai', 'scheduler', 'billing')),
  job_type TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'delayed', 'processing', 'completed', 'failed', 'cancelled', 'dead_letter')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  run_at INTEGER NOT NULL,
  locked_by TEXT,
  locked_at INTEGER,
  completed_at INTEGER,
  last_error TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_saas_jobs_due ON saas_automation_jobs(queue_name, status, run_at);

CREATE TABLE IF NOT EXISTS saas_campaigns (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES saas_whatsapp_accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  template_id TEXT REFERENCES saas_message_templates(id) ON DELETE SET NULL,
  template_name TEXT NOT NULL,
  language_code TEXT NOT NULL DEFAULT 'en_US',
  category TEXT NOT NULL DEFAULT 'marketing' CHECK (category IN ('utility', 'authentication', 'marketing')),
  variables_json TEXT NOT NULL DEFAULT '{}',
  segment_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'running', 'paused', 'completed', 'cancelled', 'failed')),
  batch_size INTEGER NOT NULL DEFAULT 25,
  rate_per_minute INTEGER NOT NULL DEFAULT 60,
  scheduled_at INTEGER,
  started_at INTEGER,
  completed_at INTEGER,
  total_recipients INTEGER NOT NULL DEFAULT 0,
  sent_count INTEGER NOT NULL DEFAULT 0,
  delivered_count INTEGER NOT NULL DEFAULT 0,
  read_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  suppressed_count INTEGER NOT NULL DEFAULT 0,
  credits_used INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_campaign_recipients (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL REFERENCES saas_campaigns(id) ON DELETE CASCADE,
  contact_id TEXT NOT NULL REFERENCES saas_contacts(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'queued', 'sent', 'delivered', 'read', 'failed', 'suppressed', 'cancelled')),
  provider_message_id TEXT NOT NULL DEFAULT '',
  resolved_vars_json TEXT NOT NULL DEFAULT '{}',
  attempts INTEGER NOT NULL DEFAULT 0,
  error_detail TEXT NOT NULL DEFAULT '',
  credits_charged INTEGER NOT NULL DEFAULT 0,
  sent_at INTEGER,
  delivered_at INTEGER,
  read_at INTEGER,
  updated_at INTEGER NOT NULL,
  UNIQUE (campaign_id, contact_id)
);

CREATE TABLE IF NOT EXISTS saas_campaign_events (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL REFERENCES saas_campaigns(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_wallets (
  workspace_id TEXT PRIMARY KEY REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  balance_credits INTEGER NOT NULL DEFAULT 0 CHECK (balance_credits >= 0),
  allocation_basis_credits INTEGER NOT NULL DEFAULT 0 CHECK (allocation_basis_credits >= 0),
  total_credited INTEGER NOT NULL DEFAULT 0,
  total_consumed INTEGER NOT NULL DEFAULT 0,
  currency_note TEXT NOT NULL DEFAULT 'Internal Content OS credits (separate from Meta conversation fees).',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_credit_pricing (
  provider TEXT NOT NULL,
  category TEXT NOT NULL,
  credits INTEGER NOT NULL CHECK (credits >= 0),
  label TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (provider, category)
);

CREATE TABLE IF NOT EXISTS saas_credit_transactions (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT REFERENCES saas_whatsapp_accounts(id) ON DELETE SET NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('purchase', 'topup', 'debit', 'refund', 'adjustment', 'reallocation')),
  provider TEXT NOT NULL DEFAULT '',
  message_category TEXT NOT NULL DEFAULT '',
  credits_delta INTEGER NOT NULL,
  message_count_delta INTEGER NOT NULL DEFAULT 0,
  balance_after INTEGER NOT NULL CHECK (balance_after >= 0),
  reference_id TEXT NOT NULL DEFAULT '',
  actor_user_id TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_payment_orders (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  provider TEXT NOT NULL DEFAULT 'razorpay' CHECK (provider IN ('razorpay')),
  provider_order_id TEXT NOT NULL UNIQUE,
  provider_payment_id TEXT NOT NULL DEFAULT '',
  pack_code TEXT NOT NULL,
  credits_amount INTEGER NOT NULL CHECK (credits_amount > 0),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'paid', 'failed', 'refunded')),
  receipt_number TEXT NOT NULL UNIQUE,
  failure_reason TEXT NOT NULL DEFAULT '',
  paid_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_payment_events (
  id TEXT PRIMARY KEY,
  workspace_id TEXT REFERENCES saas_workspaces(id) ON DELETE SET NULL,
  provider TEXT NOT NULL DEFAULT 'razorpay',
  event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  order_id TEXT NOT NULL DEFAULT '',
  payment_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('processed', 'duplicate', 'ignored', 'failed')),
  payload_summary_json TEXT NOT NULL DEFAULT '{}',
  error_detail TEXT NOT NULL DEFAULT '',
  received_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_subscriptions (
  workspace_id TEXT PRIMARY KEY REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  plan_code TEXT NOT NULL DEFAULT 'starter',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('trialing', 'active', 'past_due', 'cancelled')),
  seat_limit INTEGER NOT NULL DEFAULT 5,
  account_limit INTEGER NOT NULL DEFAULT 5,
  current_period_start INTEGER NOT NULL,
  current_period_end INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_knowledge_bases (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_knowledge_documents (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  knowledge_base_id TEXT NOT NULL REFERENCES saas_knowledge_bases(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  storage_key TEXT NOT NULL,
  checksum_sha256 TEXT NOT NULL,
  chunk_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'indexed' CHECK (status IN ('processing', 'indexed', 'failed')),
  error_detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_knowledge_chunks (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  knowledge_base_id TEXT NOT NULL REFERENCES saas_knowledge_bases(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES saas_knowledge_documents(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  content TEXT NOT NULL,
  embedding_json TEXT NOT NULL,
  token_estimate INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_ai_logs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  conversation_id TEXT REFERENCES saas_conversations(id) ON DELETE SET NULL,
  knowledge_base_id TEXT REFERENCES saas_knowledge_bases(id) ON DELETE SET NULL,
  provider TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  confidence REAL NOT NULL DEFAULT 0,
  escalated INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('completed', 'escalated', 'failed')),
  error_detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_webhook_events (
  id TEXT PRIMARY KEY,
  workspace_id TEXT REFERENCES saas_workspaces(id) ON DELETE SET NULL,
  account_id TEXT REFERENCES saas_whatsapp_accounts(id) ON DELETE SET NULL,
  provider TEXT NOT NULL,
  event_key TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('processed', 'duplicate', 'failed', 'ignored')),
  error_detail TEXT NOT NULL DEFAULT '',
  received_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_audit_logs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT REFERENCES saas_workspaces(id) ON DELETE SET NULL,
  actor_user_id TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  resource_type TEXT NOT NULL DEFAULT '',
  resource_id TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_linkedin_accounts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_type TEXT NOT NULL CHECK (account_type IN ('member', 'organization')),
  member_urn TEXT NOT NULL DEFAULT '',
  organization_urn TEXT NOT NULL DEFAULT '',
  author_urn TEXT NOT NULL,
  display_name TEXT NOT NULL,
  vanity_name TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'token_expired', 'disconnected', 'revoked', 'error')),
  status_detail TEXT NOT NULL DEFAULT '',
  scopes_json TEXT NOT NULL DEFAULT '[]',
  capabilities_json TEXT NOT NULL DEFAULT '{}',
  token_expires_at INTEGER,
  refresh_expires_at INTEGER,
  health_checked_at INTEGER,
  last_synced_at INTEGER,
  created_by TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (workspace_id, author_urn)
);

CREATE INDEX IF NOT EXISTS idx_saas_li_accounts_ws ON saas_linkedin_accounts(workspace_id, status);

CREATE TABLE IF NOT EXISTS saas_linkedin_credentials (
  account_id TEXT PRIMARY KEY REFERENCES saas_linkedin_accounts(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  credentials_enc TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  rotated_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_oauth_states (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES saas_users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('linkedin', 'meta', 'instagram')),
  state_hash TEXT NOT NULL UNIQUE,
  code_verifier TEXT NOT NULL DEFAULT '',
  redirect_after TEXT NOT NULL DEFAULT '',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_saas_oauth_states_ws ON saas_oauth_states(workspace_id, provider, expires_at);

CREATE TABLE IF NOT EXISTS saas_assets (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'document', 'brand', 'template')),
  title TEXT NOT NULL,
  filename TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  size_bytes INTEGER NOT NULL DEFAULT 0,
  storage_key TEXT NOT NULL DEFAULT '',
  checksum_sha256 TEXT NOT NULL DEFAULT '',
  text_content TEXT NOT NULL DEFAULT '',
  tags_json TEXT NOT NULL DEFAULT '[]',
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_by TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_saas_assets_ws_kind ON saas_assets(workspace_id, kind, created_at DESC);

CREATE TABLE IF NOT EXISTS saas_linkedin_posts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES saas_linkedin_accounts(id) ON DELETE CASCADE,
  campaign_id TEXT,
  post_type TEXT NOT NULL CHECK (post_type IN ('text', 'image', 'multi_image', 'video', 'document', 'article', 'poll')),
  poll_json TEXT,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'PUBLIC' CHECK (visibility IN ('PUBLIC', 'CONNECTIONS')),
  article_url TEXT NOT NULL DEFAULT '',
  article_title TEXT NOT NULL DEFAULT '',
  article_description TEXT NOT NULL DEFAULT '',
  asset_ids_json TEXT NOT NULL DEFAULT '[]',
  uploaded_media_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'changes_requested', 'approved', 'scheduled', 'publishing', 'published', 'failed', 'cancelled')),
  approval_note TEXT NOT NULL DEFAULT '',
  approved_by TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  approved_at INTEGER,
  scheduled_at INTEGER,
  published_at INTEGER,
  linkedin_post_urn TEXT NOT NULL DEFAULT '',
  idempotency_key TEXT NOT NULL UNIQUE,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  credits_charged INTEGER NOT NULL DEFAULT 0,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_by TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_saas_li_posts_ws_status ON saas_linkedin_posts(workspace_id, status, scheduled_at);

CREATE TABLE IF NOT EXISTS saas_linkedin_analytics_snapshots (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES saas_linkedin_accounts(id) ON DELETE CASCADE,
  post_id TEXT REFERENCES saas_linkedin_posts(id) ON DELETE SET NULL,
  scope TEXT NOT NULL CHECK (scope IN ('account', 'post', 'follower')),
  period_start INTEGER NOT NULL,
  period_end INTEGER NOT NULL,
  impressions INTEGER,
  reactions INTEGER,
  comments INTEGER,
  shares INTEGER,
  clicks INTEGER,
  followers_total INTEGER,
  followers_gained INTEGER,
  engagement_rate REAL,
  source_endpoint TEXT NOT NULL DEFAULT '',
  raw_summary_json TEXT NOT NULL DEFAULT '{}',
  captured_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_saas_li_analytics_ws_acc ON saas_linkedin_analytics_snapshots(workspace_id, account_id, captured_at DESC);

CREATE TABLE IF NOT EXISTS saas_linkedin_engagements (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES saas_linkedin_accounts(id) ON DELETE CASCADE,
  post_id TEXT REFERENCES saas_linkedin_posts(id) ON DELETE SET NULL,
  linkedin_post_urn TEXT NOT NULL DEFAULT '',
  linkedin_object_urn TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('comment', 'reply', 'reaction', 'share')),
  actor_urn TEXT NOT NULL DEFAULT '',
  actor_name TEXT NOT NULL DEFAULT 'LinkedIn member',
  body TEXT NOT NULL DEFAULT '',
  parent_urn TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'resolved', 'snoozed')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  assignee_user_id TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  reply_body TEXT NOT NULL DEFAULT '',
  replied_at INTEGER,
  occurred_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (account_id, linkedin_object_urn)
);

CREATE INDEX IF NOT EXISTS idx_saas_li_eng_ws_status ON saas_linkedin_engagements(workspace_id, status, occurred_at DESC);

CREATE TABLE IF NOT EXISTS saas_inbox_notes (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('whatsapp', 'linkedin', 'instagram_dm', 'instagram_comment')),
  item_id TEXT NOT NULL,
  author_user_id TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_saas_inbox_notes_ws_item ON saas_inbox_notes(workspace_id, channel, item_id, created_at ASC);

CREATE TABLE IF NOT EXISTS saas_crm_leads (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  company TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone_number TEXT NOT NULL DEFAULT '',
  linkedin_url TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'csv_import', 'whatsapp', 'linkedin_engagement', 'instagram_comment', 'instagram_dm', 'automation')),
  source_media_id TEXT NOT NULL DEFAULT '',
  source_comment_id TEXT NOT NULL DEFAULT '',
  ig_scoped_id TEXT NOT NULL DEFAULT '',
  stage TEXT NOT NULL DEFAULT 'new' CHECK (stage IN ('new', 'contacted', 'qualified', 'proposal', 'won', 'lost')),
  value_estimate REAL NOT NULL DEFAULT 0,
  tags_json TEXT NOT NULL DEFAULT '[]',
  attributes_json TEXT NOT NULL DEFAULT '{}',
  notes TEXT NOT NULL DEFAULT '',
  assignee_user_id TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  linked_contact_id TEXT REFERENCES saas_contacts(id) ON DELETE SET NULL,
  next_followup_at INTEGER,
  followup_status TEXT NOT NULL DEFAULT 'none' CHECK (followup_status IN ('none', 'scheduled', 'completed', 'cancelled')),
  created_by TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_saas_leads_ws_stage ON saas_crm_leads(workspace_id, stage, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_saas_leads_ws_followup ON saas_crm_leads(workspace_id, followup_status, next_followup_at);

CREATE TABLE IF NOT EXISTS saas_crm_lead_activities (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  lead_id TEXT NOT NULL REFERENCES saas_crm_leads(id) ON DELETE CASCADE,
  activity_type TEXT NOT NULL,
  summary TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  actor_user_id TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_saas_lead_act_lead ON saas_crm_lead_activities(lead_id, created_at DESC);

CREATE TABLE IF NOT EXISTS saas_instagram_accounts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  auth_mode TEXT NOT NULL CHECK (auth_mode IN ('instagram_login', 'facebook_login')),
  api_host TEXT NOT NULL CHECK (api_host IN ('https://graph.instagram.com', 'https://graph.facebook.com')),
  ig_user_id TEXT NOT NULL,
  fb_page_id TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  account_type TEXT NOT NULL DEFAULT 'BUSINESS',
  profile_picture_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'token_expired', 'disconnected', 'error')),
  status_detail TEXT NOT NULL DEFAULT '',
  scopes_json TEXT NOT NULL DEFAULT '[]',
  capabilities_json TEXT NOT NULL DEFAULT '{}',
  token_issued_at INTEGER,
  token_expires_at INTEGER,
  health_checked_at INTEGER,
  last_synced_at INTEGER,
  created_by TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (workspace_id, ig_user_id)
);

CREATE TABLE IF NOT EXISTS saas_instagram_credentials (
  account_id TEXT PRIMARY KEY REFERENCES saas_instagram_accounts(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  credentials_enc TEXT NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,
  rotated_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_instagram_media (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES saas_instagram_accounts(id) ON DELETE CASCADE,
  ig_media_id TEXT NOT NULL,
  media_type TEXT NOT NULL DEFAULT 'IMAGE',
  media_product_type TEXT NOT NULL DEFAULT 'FEED',
  caption TEXT NOT NULL DEFAULT '',
  media_url TEXT NOT NULL DEFAULT '',
  thumbnail_url TEXT NOT NULL DEFAULT '',
  permalink TEXT NOT NULL DEFAULT '',
  like_count INTEGER NOT NULL DEFAULT 0,
  comments_count INTEGER NOT NULL DEFAULT 0,
  published_at INTEGER,
  synced_at INTEGER NOT NULL,
  UNIQUE (account_id, ig_media_id)
);

CREATE TABLE IF NOT EXISTS saas_instagram_posts (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES saas_instagram_accounts(id) ON DELETE CASCADE,
  campaign_id TEXT,
  post_type TEXT NOT NULL CHECK (post_type IN ('image', 'carousel', 'reel', 'video')),
  caption TEXT NOT NULL DEFAULT '',
  media_urls_json TEXT NOT NULL DEFAULT '[]',
  cover_url TEXT NOT NULL DEFAULT '',
  share_to_feed INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'changes_requested', 'approved', 'scheduled', 'publishing', 'published', 'failed', 'cancelled')),
  container_id TEXT NOT NULL DEFAULT '',
  ig_media_id TEXT NOT NULL DEFAULT '',
  permalink TEXT NOT NULL DEFAULT '',
  scheduled_at INTEGER,
  published_at INTEGER,
  idempotency_key TEXT NOT NULL UNIQUE,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NOT NULL DEFAULT '',
  credits_charged INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_instagram_comments (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES saas_instagram_accounts(id) ON DELETE CASCADE,
  media_id TEXT REFERENCES saas_instagram_media(id) ON DELETE SET NULL,
  ig_media_id TEXT NOT NULL DEFAULT '',
  media_product_type TEXT NOT NULL DEFAULT 'FEED',
  ig_comment_id TEXT NOT NULL,
  parent_comment_id TEXT NOT NULL DEFAULT '',
  from_ig_id TEXT NOT NULL DEFAULT '',
  from_username TEXT NOT NULL DEFAULT 'Instagram user',
  text TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'resolved', 'snoozed')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  assignee_user_id TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  public_reply_text TEXT NOT NULL DEFAULT '',
  public_replied_at INTEGER,
  private_reply_sent INTEGER NOT NULL DEFAULT 0,
  private_reply_text TEXT NOT NULL DEFAULT '',
  private_reply_message_id TEXT NOT NULL DEFAULT '',
  private_replied_at INTEGER,
  commented_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (account_id, ig_comment_id)
);

CREATE TABLE IF NOT EXISTS saas_instagram_conversations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES saas_instagram_accounts(id) ON DELETE CASCADE,
  ig_scoped_id TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  display_name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'resolved', 'snoozed')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  assignee_user_id TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  human_takeover INTEGER NOT NULL DEFAULT 0,
  automation_state_json TEXT NOT NULL DEFAULT '{}',
  tags_json TEXT NOT NULL DEFAULT '[]',
  unread_count INTEGER NOT NULL DEFAULT 0,
  last_message_preview TEXT NOT NULL DEFAULT '',
  last_inbound_at INTEGER,
  last_message_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (account_id, ig_scoped_id)
);

CREATE TABLE IF NOT EXISTS saas_instagram_messages (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES saas_instagram_accounts(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES saas_instagram_conversations(id) ON DELETE CASCADE,
  ig_message_id TEXT NOT NULL DEFAULT '',
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  message_type TEXT NOT NULL DEFAULT 'text',
  body TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL DEFAULT '{}',
  human_agent_tag INTEGER NOT NULL DEFAULT 0,
  is_auto INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'sent',
  sent_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_instagram_comment_rules (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES saas_instagram_accounts(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  rule_type TEXT NOT NULL DEFAULT 'comment' CHECK (rule_type IN ('comment', 'dm')),
  enabled INTEGER NOT NULL DEFAULT 1,
  scope TEXT NOT NULL DEFAULT 'all_reels' CHECK (scope IN ('all_reels', 'all_posts', 'all_media', 'selected_media', 'all_dms')),
  selected_media_ids_json TEXT NOT NULL DEFAULT '[]',
  trigger_config_json TEXT NOT NULL DEFAULT '{}',
  conditions_json TEXT NOT NULL DEFAULT '{}',
  actions_json TEXT NOT NULL DEFAULT '[]',
  stats_matched INTEGER NOT NULL DEFAULT 0,
  stats_succeeded INTEGER NOT NULL DEFAULT 0,
  stats_failed INTEGER NOT NULL DEFAULT 0,
  stats_leads INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_instagram_comment_rule_runs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  rule_id TEXT NOT NULL REFERENCES saas_instagram_comment_rules(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES saas_instagram_accounts(id) ON DELETE CASCADE,
  ig_comment_id TEXT NOT NULL,
  from_ig_id TEXT NOT NULL DEFAULT '',
  media_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('completed', 'partial', 'skipped', 'failed')),
  actions_result_json TEXT NOT NULL DEFAULT '[]',
  lead_id TEXT,
  error_detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE (rule_id, ig_comment_id)
);

CREATE TABLE IF NOT EXISTS saas_instagram_analytics_snapshots (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES saas_instagram_accounts(id) ON DELETE CASCADE,
  media_id TEXT REFERENCES saas_instagram_media(id) ON DELETE SET NULL,
  scope TEXT NOT NULL CHECK (scope IN ('account', 'media')),
  reach INTEGER,
  impressions INTEGER,
  views INTEGER,
  likes INTEGER,
  comments INTEGER,
  shares INTEGER,
  saved INTEGER,
  profile_views INTEGER,
  followers_total INTEGER,
  source_endpoint TEXT NOT NULL DEFAULT '',
  raw_summary_json TEXT NOT NULL DEFAULT '{}',
  captured_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_unified_workflows (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  template_id TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL DEFAULT 1,
  trigger_json TEXT NOT NULL,
  conditions_json TEXT NOT NULL DEFAULT '[]',
  actions_json TEXT NOT NULL DEFAULT '[]',
  rate_limit_per_hour INTEGER NOT NULL DEFAULT 120,
  run_count INTEGER NOT NULL DEFAULT 0,
  success_count INTEGER NOT NULL DEFAULT 0,
  failure_count INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_unified_workflow_runs (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  workflow_id TEXT NOT NULL REFERENCES saas_unified_workflows(id) ON DELETE CASCADE,
  workflow_version INTEGER NOT NULL DEFAULT 1,
  trigger_type TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('running', 'waiting', 'paused', 'completed', 'failed', 'cancelled', 'loop_blocked')),
  depth INTEGER NOT NULL DEFAULT 0,
  visited_json TEXT NOT NULL DEFAULT '[]',
  context_json TEXT NOT NULL DEFAULT '{}',
  current_action_index INTEGER NOT NULL DEFAULT 0,
  error_detail TEXT NOT NULL DEFAULT '',
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_unified_workflow_steps (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL REFERENCES saas_unified_workflow_runs(id) ON DELETE CASCADE,
  step_index INTEGER NOT NULL,
  action_type TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('completed', 'skipped', 'waiting', 'failed')),
  output_json TEXT,
  error_detail TEXT NOT NULL DEFAULT '',
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS saas_brand_voices (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES saas_workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  tone TEXT NOT NULL DEFAULT 'credible, clear',
  audience TEXT NOT NULL DEFAULT '',
  industry TEXT NOT NULL DEFAULT '',
  writing_style TEXT NOT NULL DEFAULT '',
  avoid_terms_json TEXT NOT NULL DEFAULT '[]',
  example_post TEXT NOT NULL DEFAULT '',
  created_by TEXT REFERENCES saas_users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

function normalizeParam(v) {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v instanceof Date) return v.getTime();
  return v;
}

export function openSqliteSaasDb(dbLocation = ':memory:', { now = Date.now } = {}) {
  if (dbLocation !== ':memory:') {
    fs.mkdirSync(path.dirname(dbLocation), { recursive: true, mode: 0o700 });
  }
  const db = new DatabaseSync(dbLocation);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  if (dbLocation !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA_SQL);

  // Additive upgrade guard for older local SQLite databases created before Migration 5.
  const ensureColumn = (table, col, def) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!cols.some(c => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
  };
  ensureColumn('saas_automation_flows', 'platform', "TEXT NOT NULL DEFAULT 'whatsapp'");
  ensureColumn('saas_automation_flows', 'linkedin_account_id', 'TEXT');
  ensureColumn('saas_automation_executions', 'platform', "TEXT NOT NULL DEFAULT 'whatsapp'");
  ensureColumn('saas_automation_executions', 'linkedin_account_id', 'TEXT');
  ensureColumn('saas_automation_executions', 'lead_id', 'TEXT');
  ensureColumn('saas_automation_executions', 'post_id', 'TEXT');
  ensureColumn('saas_automation_executions', 'idempotency_key', 'TEXT');
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_saas_exec_idempotency ON saas_automation_executions(idempotency_key) WHERE idempotency_key IS NOT NULL AND idempotency_key <> ''");

  ensureColumn('saas_linkedin_posts', 'poll_json', 'TEXT');
  ensureColumn('saas_crm_leads', 'source_media_id', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('saas_crm_leads', 'source_comment_id', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('saas_crm_leads', 'ig_scoped_id', "TEXT NOT NULL DEFAULT ''");

  const ts = now();
  const insMig = db.prepare('INSERT OR IGNORE INTO saas_schema_migrations(version, name, applied_at) VALUES (?, ?, ?)');
  insMig.run(1, '001_multi_tenant_core', ts);
  insMig.run(2, '002_whatsapp_crm_messaging', ts);
  insMig.run(3, '003_automations_campaigns_ai_billing', ts);
  insMig.run(4, '004_sqlite_tenant_scope', ts);
  insMig.run(5, '005_linkedin_unified_platform', ts);
  insMig.run(6, '006_linkedin_rls', ts);
  insMig.run(7, '007_instagram_automation_studio', ts);
  insMig.run(8, '008_instagram_rls', ts);

  const insPrice = db.prepare(
    'INSERT OR IGNORE INTO saas_credit_pricing(provider, category, credits, label, updated_at) VALUES (?, ?, ?, ?, ?)'
  );
  for (const [p, c, cr, lbl] of DEFAULT_PRICING) insPrice.run(p, c, cr, lbl, ts);

  let txDepth = 0;
  const txChain = { pending: Promise.resolve() };

  async function query(sql, params = []) {
    const cleanParams = params.map(normalizeParam);
    const trimmed = String(sql).trim();
    const stmt = db.prepare(trimmed);
    const returnsRows = /^(SELECT|PRAGMA|WITH)\b/i.test(trimmed) || /\bRETURNING\b/i.test(trimmed);
    if (returnsRows) {
      return { rows: stmt.all(...cleanParams), rowCount: 0 };
    }
    const info = stmt.run(...cleanParams);
    return { rows: [], rowCount: Number(info.changes || 0) };
  }

  async function exec(sql) {
    db.exec(sql);
  }

  const adapter = {
    dialect: 'sqlite',
    raw: db,
    query,
    exec,
    async tx(fn) {
      if (txDepth > 0) {
        txDepth++;
        try {
          return await fn(adapter);
        } finally {
          txDepth--;
        }
      }
      // Serialize concurrent async transactions cleanly within this Node process.
      const prev = txChain.pending;
      let release;
      txChain.pending = new Promise(resolve => { release = resolve; });
      await prev;
      db.exec('BEGIN IMMEDIATE');
      txDepth = 1;
      try {
        const result = await fn(adapter);
        db.exec('COMMIT');
        return result;
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch {}
        throw err;
      } finally {
        txDepth = 0;
        release();
      }
    },
    async close() {
      try { db.close(); } catch {}
    }
  };

  return adapter;
}

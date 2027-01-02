-- Migration 003: Automations, durable jobs, campaigns, wallets, Razorpay billing, AI KB, webhooks, audit logs.
BEGIN;

CREATE TABLE IF NOT EXISTS public.saas_automation_flows (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.saas_whatsapp_accounts(id) ON DELETE CASCADE,
  name text NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  trigger_json jsonb NOT NULL,
  steps_json jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_flows_ws_acc ON public.saas_automation_flows(workspace_id, account_id, enabled);

CREATE TABLE IF NOT EXISTS public.saas_automation_executions (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.saas_whatsapp_accounts(id) ON DELETE CASCADE,
  flow_id text REFERENCES public.saas_automation_flows(id) ON DELETE SET NULL,
  flow_name text NOT NULL,
  conversation_id text REFERENCES public.saas_conversations(id) ON DELETE SET NULL,
  contact_id text REFERENCES public.saas_contacts(id) ON DELETE SET NULL,
  trigger_kind text NOT NULL DEFAULT '',
  trigger_message_id text NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('running', 'waiting', 'paused', 'completed', 'handoff', 'failed', 'cancelled', 'stopped')),
  current_step_index integer NOT NULL DEFAULT 0,
  waiting_for_json jsonb,
  state_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  messages_sent integer NOT NULL DEFAULT 0,
  credits_used bigint NOT NULL DEFAULT 0,
  retry_count integer NOT NULL DEFAULT 0,
  error_detail text NOT NULL DEFAULT '',
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_exec_ws_acc ON public.saas_automation_executions(workspace_id, account_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_saas_exec_conv ON public.saas_automation_executions(conversation_id, status);

CREATE TABLE IF NOT EXISTS public.saas_automation_steps (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  execution_id text NOT NULL REFERENCES public.saas_automation_executions(id) ON DELETE CASCADE,
  step_index integer NOT NULL,
  step_type text NOT NULL,
  status text NOT NULL CHECK (status IN ('running', 'completed', 'waiting', 'skipped', 'failed', 'retried', 'handoff')),
  input_json jsonb,
  output_json jsonb,
  error_detail text NOT NULL DEFAULT '',
  duration_ms integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_exec_steps_exec ON public.saas_automation_steps(execution_id, created_at ASC);

CREATE TABLE IF NOT EXISTS public.saas_automation_jobs (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  queue_name text NOT NULL CHECK (queue_name IN ('whatsapp', 'automation', 'campaign', 'ai', 'scheduler', 'billing')),
  job_type text NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'delayed', 'processing', 'completed', 'failed', 'cancelled', 'dead_letter')),
  attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  run_at timestamptz NOT NULL DEFAULT now(),
  locked_by text,
  locked_at timestamptz,
  completed_at timestamptz,
  last_error text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_jobs_due ON public.saas_automation_jobs(queue_name, status, run_at);
CREATE INDEX IF NOT EXISTS idx_saas_jobs_ws ON public.saas_automation_jobs(workspace_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.saas_campaigns (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.saas_whatsapp_accounts(id) ON DELETE CASCADE,
  name text NOT NULL,
  template_id text REFERENCES public.saas_message_templates(id) ON DELETE SET NULL,
  template_name text NOT NULL,
  language_code text NOT NULL DEFAULT 'en_US',
  category text NOT NULL DEFAULT 'marketing' CHECK (category IN ('utility', 'authentication', 'marketing')),
  variables_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  segment_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'scheduled', 'running', 'paused', 'completed', 'cancelled', 'failed')),
  batch_size integer NOT NULL DEFAULT 25 CHECK (batch_size BETWEEN 1 AND 500),
  rate_per_minute integer NOT NULL DEFAULT 60 CHECK (rate_per_minute BETWEEN 1 AND 600),
  scheduled_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  total_recipients integer NOT NULL DEFAULT 0,
  sent_count integer NOT NULL DEFAULT 0,
  delivered_count integer NOT NULL DEFAULT 0,
  read_count integer NOT NULL DEFAULT 0,
  failed_count integer NOT NULL DEFAULT 0,
  suppressed_count integer NOT NULL DEFAULT 0,
  credits_used bigint NOT NULL DEFAULT 0,
  created_by uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_campaigns_ws ON public.saas_campaigns(workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.saas_campaign_recipients (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  campaign_id text NOT NULL REFERENCES public.saas_campaigns(id) ON DELETE CASCADE,
  contact_id text NOT NULL REFERENCES public.saas_contacts(id) ON DELETE CASCADE,
  idempotency_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'queued', 'sent', 'delivered', 'read', 'failed', 'suppressed', 'cancelled')),
  provider_message_id text NOT NULL DEFAULT '',
  resolved_vars_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  attempts integer NOT NULL DEFAULT 0,
  error_detail text NOT NULL DEFAULT '',
  credits_charged bigint NOT NULL DEFAULT 0,
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (campaign_id, contact_id)
);

CREATE INDEX IF NOT EXISTS idx_saas_camp_rec_camp ON public.saas_campaign_recipients(campaign_id, status);
CREATE INDEX IF NOT EXISTS idx_saas_camp_rec_msg ON public.saas_campaign_recipients(provider_message_id) WHERE provider_message_id <> '';

CREATE TABLE IF NOT EXISTS public.saas_campaign_events (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  campaign_id text NOT NULL REFERENCES public.saas_campaigns(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  detail text NOT NULL DEFAULT '',
  metadata_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_camp_events_camp ON public.saas_campaign_events(campaign_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.saas_wallets (
  workspace_id text PRIMARY KEY REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  balance_credits bigint NOT NULL DEFAULT 0 CHECK (balance_credits >= 0),
  allocation_basis_credits bigint NOT NULL DEFAULT 0 CHECK (allocation_basis_credits >= 0),
  total_credited bigint NOT NULL DEFAULT 0,
  total_consumed bigint NOT NULL DEFAULT 0,
  currency_note text NOT NULL DEFAULT 'Internal Content OS credits (separate from Meta conversation fees).',
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.saas_credit_pricing (
  provider text NOT NULL,
  category text NOT NULL,
  credits integer NOT NULL CHECK (credits >= 0),
  label text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, category)
);

CREATE TABLE IF NOT EXISTS public.saas_credit_transactions (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text REFERENCES public.saas_whatsapp_accounts(id) ON DELETE SET NULL,
  idempotency_key text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('purchase', 'topup', 'debit', 'refund', 'adjustment', 'reallocation')),
  provider text NOT NULL DEFAULT '',
  message_category text NOT NULL DEFAULT '',
  credits_delta bigint NOT NULL,
  message_count_delta integer NOT NULL DEFAULT 0,
  balance_after bigint NOT NULL CHECK (balance_after >= 0),
  reference_id text NOT NULL DEFAULT '',
  actor_user_id uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  detail text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_credit_tx_ws ON public.saas_credit_transactions(workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.saas_payment_orders (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  provider text NOT NULL DEFAULT 'razorpay' CHECK (provider IN ('razorpay')),
  provider_order_id text NOT NULL UNIQUE,
  provider_payment_id text NOT NULL DEFAULT '',
  pack_code text NOT NULL,
  credits_amount bigint NOT NULL CHECK (credits_amount > 0),
  amount_paise bigint NOT NULL CHECK (amount_paise > 0),
  currency text NOT NULL DEFAULT 'INR',
  status text NOT NULL DEFAULT 'created' CHECK (status IN ('created', 'paid', 'failed', 'refunded')),
  receipt_number text NOT NULL UNIQUE,
  failure_reason text NOT NULL DEFAULT '',
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_pay_orders_ws ON public.saas_payment_orders(workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.saas_payment_events (
  id text PRIMARY KEY,
  workspace_id text REFERENCES public.saas_workspaces(id) ON DELETE SET NULL,
  provider text NOT NULL DEFAULT 'razorpay',
  event_id text NOT NULL UNIQUE,
  event_type text NOT NULL,
  order_id text NOT NULL DEFAULT '',
  payment_id text NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('processed', 'duplicate', 'ignored', 'failed')),
  payload_summary_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_detail text NOT NULL DEFAULT '',
  received_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.saas_subscriptions (
  workspace_id text PRIMARY KEY REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  plan_code text NOT NULL DEFAULT 'starter',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('trialing', 'active', 'past_due', 'cancelled')),
  seat_limit integer NOT NULL DEFAULT 5,
  account_limit integer NOT NULL DEFAULT 5,
  current_period_start timestamptz NOT NULL DEFAULT now(),
  current_period_end timestamptz NOT NULL DEFAULT (now() + interval '30 days'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.saas_knowledge_bases (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_kb_ws ON public.saas_knowledge_bases(workspace_id);

CREATE TABLE IF NOT EXISTS public.saas_knowledge_documents (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  knowledge_base_id text NOT NULL REFERENCES public.saas_knowledge_bases(id) ON DELETE CASCADE,
  title text NOT NULL,
  filename text NOT NULL,
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes >= 0),
  storage_key text NOT NULL,
  checksum_sha256 text NOT NULL,
  chunk_count integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'indexed' CHECK (status IN ('processing', 'indexed', 'failed')),
  error_detail text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_kb_docs_ws_kb ON public.saas_knowledge_documents(workspace_id, knowledge_base_id);

CREATE TABLE IF NOT EXISTS public.saas_knowledge_chunks (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  knowledge_base_id text NOT NULL REFERENCES public.saas_knowledge_bases(id) ON DELETE CASCADE,
  document_id text NOT NULL REFERENCES public.saas_knowledge_documents(id) ON DELETE CASCADE,
  chunk_index integer NOT NULL,
  content text NOT NULL,
  embedding_json jsonb NOT NULL,
  token_estimate integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_kb_chunks_ws_kb ON public.saas_knowledge_chunks(workspace_id, knowledge_base_id);

CREATE TABLE IF NOT EXISTS public.saas_ai_logs (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  conversation_id text REFERENCES public.saas_conversations(id) ON DELETE SET NULL,
  knowledge_base_id text REFERENCES public.saas_knowledge_bases(id) ON DELETE SET NULL,
  provider text NOT NULL DEFAULT '',
  model text NOT NULL DEFAULT '',
  prompt_tokens integer NOT NULL DEFAULT 0,
  completion_tokens integer NOT NULL DEFAULT 0,
  latency_ms integer NOT NULL DEFAULT 0,
  confidence numeric(4,3) NOT NULL DEFAULT 0,
  escalated boolean NOT NULL DEFAULT false,
  status text NOT NULL CHECK (status IN ('completed', 'escalated', 'failed')),
  error_detail text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_ai_logs_ws ON public.saas_ai_logs(workspace_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.saas_webhook_events (
  id text PRIMARY KEY,
  workspace_id text REFERENCES public.saas_workspaces(id) ON DELETE SET NULL,
  account_id text REFERENCES public.saas_whatsapp_accounts(id) ON DELETE SET NULL,
  provider text NOT NULL,
  event_key TEXT NOT NULL UNIQUE,
  event_type text NOT NULL,
  status text NOT NULL CHECK (status IN ('processed', 'duplicate', 'failed', 'ignored')),
  error_detail text NOT NULL DEFAULT '',
  received_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_wh_events_ws ON public.saas_webhook_events(workspace_id, received_at DESC);

CREATE TABLE IF NOT EXISTS public.saas_audit_logs (
  id text PRIMARY KEY,
  workspace_id text REFERENCES public.saas_workspaces(id) ON DELETE SET NULL,
  actor_user_id uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  event_type text NOT NULL,
  resource_type text NOT NULL DEFAULT '',
  resource_id text NOT NULL DEFAULT '',
  summary text NOT NULL,
  metadata_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_audit_ws ON public.saas_audit_logs(workspace_id, created_at DESC);

-- Seed default pricing safely.
INSERT INTO public.saas_credit_pricing(provider, category, credits, label) VALUES
  ('baileys', 'text', 1, 'Baileys text message'),
  ('baileys', 'media', 2, 'Baileys media message'),
  ('baileys', 'interactive', 1, 'Baileys interactive fallback'),
  ('baileys', 'automation_reply', 1, 'Baileys automation reply'),
  ('meta_cloud', 'service_reply', 2, 'Meta Cloud service reply (24h window)'),
  ('meta_cloud', 'media', 3, 'Meta Cloud media message'),
  ('meta_cloud', 'interactive', 2, 'Meta Cloud interactive button/list'),
  ('meta_cloud', 'automation_reply', 2, 'Meta Cloud automation reply'),
  ('meta_cloud', 'template_utility', 4, 'Meta Cloud utility template'),
  ('meta_cloud', 'template_authentication', 5, 'Meta Cloud authentication template'),
  ('meta_cloud', 'template_marketing', 8, 'Meta Cloud marketing template')
ON CONFLICT (provider, category) DO NOTHING;

INSERT INTO public.saas_schema_migrations(version, name)
VALUES (3, '003_automations_campaigns_ai_billing')
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- Migration 005: LinkedIn OAuth/Publishing/Analytics/Engagement, Shared Assets, CRM Leads,
-- Unified Inbox Notes, and Cross-Platform Automations.
-- Additive and backward-compatible with all existing Content OS and WhatsApp SaaS tables.
BEGIN;

-- LinkedIn connected accounts (personal profiles & organization pages)
CREATE TABLE IF NOT EXISTS public.saas_linkedin_accounts (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_type text NOT NULL CHECK (account_type IN ('member', 'organization')),
  member_urn text NOT NULL DEFAULT '',
  organization_urn text NOT NULL DEFAULT '',
  author_urn text NOT NULL,
  display_name text NOT NULL,
  vanity_name text NOT NULL DEFAULT '',
  avatar_url text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'token_expired', 'disconnected', 'revoked', 'error')),
  status_detail text NOT NULL DEFAULT '',
  scopes_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  capabilities_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  token_expires_at timestamptz,
  refresh_expires_at timestamptz,
  health_checked_at timestamptz,
  last_synced_at timestamptz,
  created_by uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_li_accounts_ws ON public.saas_linkedin_accounts(workspace_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_saas_li_accounts_ws_author ON public.saas_linkedin_accounts(workspace_id, author_urn);

-- Encrypted LinkedIn OAuth tokens (never exposed to browser or direct anon/authenticated clients)
CREATE TABLE IF NOT EXISTS public.saas_linkedin_credentials (
  account_id text PRIMARY KEY REFERENCES public.saas_linkedin_accounts(id) ON DELETE CASCADE,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  credentials_enc text NOT NULL,
  key_version integer NOT NULL DEFAULT 1,
  rotated_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Short-lived OAuth PKCE/CSRF state tracking (hashed state token only)
CREATE TABLE IF NOT EXISTS public.saas_oauth_states (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.saas_users(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('linkedin', 'meta')),
  state_hash text NOT NULL UNIQUE,
  code_verifier text NOT NULL DEFAULT '',
  redirect_after text NOT NULL DEFAULT '',
  metadata_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_oauth_states_ws ON public.saas_oauth_states(workspace_id, provider, expires_at);

-- Shared cross-platform asset library (images, videos, PDFs, docs, brand assets, reusable templates)
CREATE TABLE IF NOT EXISTS public.saas_assets (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('image', 'video', 'document', 'brand', 'template')),
  title text NOT NULL,
  filename text NOT NULL DEFAULT '',
  mime_type text NOT NULL DEFAULT 'application/octet-stream',
  size_bytes bigint NOT NULL DEFAULT 0,
  storage_key text NOT NULL DEFAULT '',
  checksum_sha256 text NOT NULL DEFAULT '',
  text_content text NOT NULL DEFAULT '',
  tags_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  metadata_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_assets_ws_kind ON public.saas_assets(workspace_id, kind, created_at DESC);

-- LinkedIn posts, drafts, approval workflow, scheduling & publishing queue
CREATE TABLE IF NOT EXISTS public.saas_linkedin_posts (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.saas_linkedin_accounts(id) ON DELETE CASCADE,
  campaign_id text,
  post_type text NOT NULL CHECK (post_type IN ('text', 'image', 'multi_image', 'video', 'document', 'article')),
  title text NOT NULL DEFAULT '',
  body text NOT NULL,
  visibility text NOT NULL DEFAULT 'PUBLIC' CHECK (visibility IN ('PUBLIC', 'CONNECTIONS')),
  article_url text NOT NULL DEFAULT '',
  article_title text NOT NULL DEFAULT '',
  article_description text NOT NULL DEFAULT '',
  asset_ids_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  uploaded_media_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'changes_requested', 'approved', 'scheduled', 'publishing', 'published', 'failed', 'cancelled')),
  approval_note text NOT NULL DEFAULT '',
  approved_by uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  approved_at timestamptz,
  scheduled_at timestamptz,
  published_at timestamptz,
  linkedin_post_urn text NOT NULL DEFAULT '',
  idempotency_key text NOT NULL UNIQUE,
  attempts integer NOT NULL DEFAULT 0,
  last_error text NOT NULL DEFAULT '',
  credits_charged bigint NOT NULL DEFAULT 0,
  metadata_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_li_posts_ws_status ON public.saas_linkedin_posts(workspace_id, status, scheduled_at);
CREATE INDEX IF NOT EXISTS idx_saas_li_posts_acc ON public.saas_linkedin_posts(account_id, created_at DESC);

-- Historical LinkedIn analytics snapshots (only official API data; never fabricated)
CREATE TABLE IF NOT EXISTS public.saas_linkedin_analytics_snapshots (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.saas_linkedin_accounts(id) ON DELETE CASCADE,
  post_id text REFERENCES public.saas_linkedin_posts(id) ON DELETE SET NULL,
  scope text NOT NULL CHECK (scope IN ('account', 'post', 'follower')),
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  impressions bigint,
  reactions bigint,
  comments bigint,
  shares bigint,
  clicks bigint,
  followers_total bigint,
  followers_gained bigint,
  engagement_rate numeric(8,4),
  source_endpoint text NOT NULL DEFAULT '',
  raw_summary_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  captured_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_li_analytics_ws_acc ON public.saas_linkedin_analytics_snapshots(workspace_id, account_id, captured_at DESC);

-- LinkedIn comments & supported engagement events (for Unified Inbox & Automation triggers)
CREATE TABLE IF NOT EXISTS public.saas_linkedin_engagements (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.saas_linkedin_accounts(id) ON DELETE CASCADE,
  post_id text REFERENCES public.saas_linkedin_posts(id) ON DELETE SET NULL,
  linkedin_post_urn text NOT NULL DEFAULT '',
  linkedin_object_urn text NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('comment', 'reply', 'reaction', 'share')),
  actor_urn text NOT NULL DEFAULT '',
  actor_name text NOT NULL DEFAULT 'LinkedIn member',
  body text NOT NULL DEFAULT '',
  parent_urn text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'resolved', 'snoozed')),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  assignee_user_id uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  reply_body text NOT NULL DEFAULT '',
  replied_at timestamptz,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, linkedin_object_urn)
);

CREATE INDEX IF NOT EXISTS idx_saas_li_eng_ws_status ON public.saas_linkedin_engagements(workspace_id, status, occurred_at DESC);

-- Internal team notes for unified non-WhatsApp inbox items (e.g., LinkedIn engagements)
CREATE TABLE IF NOT EXISTS public.saas_inbox_notes (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'linkedin')),
  item_id text NOT NULL,
  author_user_id uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_inbox_notes_ws_item ON public.saas_inbox_notes(workspace_id, channel, item_id, created_at ASC);

-- Unified CRM Leads (manual creation + CSV import — never scraped)
CREATE TABLE IF NOT EXISTS public.saas_crm_leads (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  full_name text NOT NULL,
  company text NOT NULL DEFAULT '',
  title text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  phone_number text NOT NULL DEFAULT '',
  linkedin_url text NOT NULL DEFAULT '',
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'csv_import', 'whatsapp', 'linkedin_engagement', 'automation')),
  stage text NOT NULL DEFAULT 'new' CHECK (stage IN ('new', 'contacted', 'qualified', 'proposal', 'won', 'lost')),
  value_estimate numeric(12,2) NOT NULL DEFAULT 0,
  tags_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  attributes_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes text NOT NULL DEFAULT '',
  assignee_user_id uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  linked_contact_id text REFERENCES public.saas_contacts(id) ON DELETE SET NULL,
  next_followup_at timestamptz,
  followup_status text NOT NULL DEFAULT 'none' CHECK (followup_status IN ('none', 'scheduled', 'completed', 'cancelled')),
  created_by uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_leads_ws_stage ON public.saas_crm_leads(workspace_id, stage, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_saas_leads_ws_followup ON public.saas_crm_leads(workspace_id, followup_status, next_followup_at);

CREATE TABLE IF NOT EXISTS public.saas_crm_lead_activities (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  lead_id text NOT NULL REFERENCES public.saas_crm_leads(id) ON DELETE CASCADE,
  activity_type text NOT NULL,
  summary text NOT NULL,
  metadata_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_user_id uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_lead_act_lead ON public.saas_crm_lead_activities(lead_id, created_at DESC);

-- Extend existing automation tables additively for cross-platform LinkedIn + CRM + WhatsApp flows
ALTER TABLE public.saas_automation_flows ALTER COLUMN account_id DROP NOT NULL;
ALTER TABLE public.saas_automation_flows ADD COLUMN IF NOT EXISTS platform text NOT NULL DEFAULT 'whatsapp';
ALTER TABLE public.saas_automation_flows ADD COLUMN IF NOT EXISTS linkedin_account_id text REFERENCES public.saas_linkedin_accounts(id) ON DELETE SET NULL;

ALTER TABLE public.saas_automation_executions ALTER COLUMN account_id DROP NOT NULL;
ALTER TABLE public.saas_automation_executions ADD COLUMN IF NOT EXISTS platform text NOT NULL DEFAULT 'whatsapp';
ALTER TABLE public.saas_automation_executions ADD COLUMN IF NOT EXISTS linkedin_account_id text;
ALTER TABLE public.saas_automation_executions ADD COLUMN IF NOT EXISTS lead_id text;
ALTER TABLE public.saas_automation_executions ADD COLUMN IF NOT EXISTS post_id text;
ALTER TABLE public.saas_automation_executions ADD COLUMN IF NOT EXISTS idempotency_key text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_saas_exec_idempotency
  ON public.saas_automation_executions(idempotency_key)
  WHERE idempotency_key IS NOT NULL AND idempotency_key <> '';

-- Allow 'linkedin' queue alongside existing queues
ALTER TABLE public.saas_automation_jobs DROP CONSTRAINT IF EXISTS saas_automation_jobs_queue_name_check;
ALTER TABLE public.saas_automation_jobs
  ADD CONSTRAINT saas_automation_jobs_queue_name_check
  CHECK (queue_name IN ('whatsapp', 'linkedin', 'automation', 'campaign', 'ai', 'scheduler', 'billing'));

-- Seed unified platform credit pricing into the existing wallet pricing table
INSERT INTO public.saas_credit_pricing(provider, category, credits, label) VALUES
  ('linkedin', 'post_publish', 2, 'LinkedIn post publish'),
  ('linkedin', 'media_upload', 1, 'LinkedIn media asset upload'),
  ('linkedin', 'comment_reply', 1, 'LinkedIn comment reply'),
  ('ai', 'content_generate', 3, 'AI Content Studio post generation'),
  ('ai', 'content_rewrite', 2, 'AI Content Studio post rewrite'),
  ('ai', 'content_repurpose', 2, 'AI cross-platform content repurpose'),
  ('automation', 'cross_platform_run', 1, 'Cross-platform automation run')
ON CONFLICT (provider, category) DO NOTHING;

INSERT INTO public.saas_schema_migrations(version, name)
VALUES (5, '005_linkedin_unified_platform')
ON CONFLICT (version) DO NOTHING;

COMMIT;

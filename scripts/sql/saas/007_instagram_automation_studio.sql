-- Migration 007: First-Class Instagram Integration, Comment/DM Automations,
-- Unified Automation Studio, and Brand Voice Profiles.
-- Strictly additive & backward-compatible with migrations 001..006.
BEGIN;

CREATE TABLE IF NOT EXISTS public.saas_instagram_accounts (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  auth_mode text NOT NULL CHECK (auth_mode IN ('instagram_login', 'facebook_login')),
  api_host text NOT NULL CHECK (api_host IN ('https://graph.instagram.com', 'https://graph.facebook.com')),
  ig_user_id text NOT NULL,
  fb_page_id text NOT NULL DEFAULT '',
  username text NOT NULL DEFAULT '',
  name text NOT NULL DEFAULT '',
  account_type text NOT NULL DEFAULT 'BUSINESS',
  profile_picture_url text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'token_expired', 'disconnected', 'error')),
  status_detail text NOT NULL DEFAULT '',
  scopes_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  capabilities_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  token_issued_at timestamptz,
  token_expires_at timestamptz,
  health_checked_at timestamptz,
  last_synced_at timestamptz,
  created_by uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, ig_user_id)
);

CREATE INDEX IF NOT EXISTS idx_saas_ig_accounts_ws ON public.saas_instagram_accounts(workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_saas_ig_accounts_ig_id ON public.saas_instagram_accounts(ig_user_id);

CREATE TABLE IF NOT EXISTS public.saas_instagram_credentials (
  account_id text PRIMARY KEY REFERENCES public.saas_instagram_accounts(id) ON DELETE CASCADE,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  credentials_enc text NOT NULL,
  key_version integer NOT NULL DEFAULT 1,
  rotated_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.saas_instagram_media (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.saas_instagram_accounts(id) ON DELETE CASCADE,
  ig_media_id text NOT NULL,
  media_type text NOT NULL DEFAULT 'IMAGE',
  media_product_type text NOT NULL DEFAULT 'FEED',
  caption text NOT NULL DEFAULT '',
  media_url text NOT NULL DEFAULT '',
  thumbnail_url text NOT NULL DEFAULT '',
  permalink text NOT NULL DEFAULT '',
  like_count integer NOT NULL DEFAULT 0,
  comments_count integer NOT NULL DEFAULT 0,
  published_at timestamptz,
  synced_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, ig_media_id)
);

CREATE INDEX IF NOT EXISTS idx_saas_ig_media_ws_acc ON public.saas_instagram_media(workspace_id, account_id, media_product_type, published_at DESC);

CREATE TABLE IF NOT EXISTS public.saas_instagram_posts (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.saas_instagram_accounts(id) ON DELETE CASCADE,
  campaign_id text,
  post_type text NOT NULL CHECK (post_type IN ('image', 'carousel', 'reel', 'video')),
  caption text NOT NULL DEFAULT '',
  media_urls_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  cover_url text NOT NULL DEFAULT '',
  share_to_feed boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'changes_requested', 'approved', 'scheduled', 'publishing', 'published', 'failed', 'cancelled')),
  container_id text NOT NULL DEFAULT '',
  ig_media_id text NOT NULL DEFAULT '',
  permalink text NOT NULL DEFAULT '',
  scheduled_at timestamptz,
  published_at timestamptz,
  idempotency_key text NOT NULL UNIQUE,
  attempts integer NOT NULL DEFAULT 0,
  last_error text NOT NULL DEFAULT '',
  credits_charged bigint NOT NULL DEFAULT 0,
  created_by uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_ig_posts_ws_status ON public.saas_instagram_posts(workspace_id, status, scheduled_at);

CREATE TABLE IF NOT EXISTS public.saas_instagram_comments (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.saas_instagram_accounts(id) ON DELETE CASCADE,
  media_id text REFERENCES public.saas_instagram_media(id) ON DELETE SET NULL,
  ig_media_id text NOT NULL DEFAULT '',
  media_product_type text NOT NULL DEFAULT 'FEED',
  ig_comment_id text NOT NULL,
  parent_comment_id text NOT NULL DEFAULT '',
  from_ig_id text NOT NULL DEFAULT '',
  from_username text NOT NULL DEFAULT 'Instagram user',
  text text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'resolved', 'snoozed')),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  assignee_user_id uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  public_reply_text text NOT NULL DEFAULT '',
  public_replied_at timestamptz,
  private_reply_sent boolean NOT NULL DEFAULT false,
  private_reply_text text NOT NULL DEFAULT '',
  private_reply_message_id text NOT NULL DEFAULT '',
  private_replied_at timestamptz,
  commented_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, ig_comment_id)
);

CREATE INDEX IF NOT EXISTS idx_saas_ig_comments_ws ON public.saas_instagram_comments(workspace_id, status, commented_at DESC);

CREATE TABLE IF NOT EXISTS public.saas_instagram_conversations (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.saas_instagram_accounts(id) ON DELETE CASCADE,
  ig_scoped_id text NOT NULL,
  username text NOT NULL DEFAULT '',
  display_name text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'resolved', 'snoozed')),
  priority text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  assignee_user_id uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  human_takeover boolean NOT NULL DEFAULT false,
  automation_state_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  tags_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  unread_count integer NOT NULL DEFAULT 0,
  last_message_preview text NOT NULL DEFAULT '',
  last_inbound_at timestamptz,
  last_message_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, ig_scoped_id)
);

CREATE INDEX IF NOT EXISTS idx_saas_ig_conv_ws ON public.saas_instagram_conversations(workspace_id, status, last_message_at DESC);

CREATE TABLE IF NOT EXISTS public.saas_instagram_messages (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.saas_instagram_accounts(id) ON DELETE CASCADE,
  conversation_id text NOT NULL REFERENCES public.saas_instagram_conversations(id) ON DELETE CASCADE,
  ig_message_id text NOT NULL DEFAULT '',
  direction text NOT NULL CHECK (direction IN ('in', 'out')),
  message_type text NOT NULL DEFAULT 'text',
  body text NOT NULL DEFAULT '',
  payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  human_agent_tag boolean NOT NULL DEFAULT false,
  is_auto boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'sent',
  sent_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_ig_msg_conv ON public.saas_instagram_messages(conversation_id, sent_at ASC);

CREATE TABLE IF NOT EXISTS public.saas_instagram_comment_rules (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.saas_instagram_accounts(id) ON DELETE CASCADE,
  name text NOT NULL,
  rule_type text NOT NULL DEFAULT 'comment' CHECK (rule_type IN ('comment', 'dm')),
  enabled boolean NOT NULL DEFAULT true,
  scope text NOT NULL DEFAULT 'all_reels' CHECK (scope IN ('all_reels', 'all_posts', 'all_media', 'selected_media', 'all_dms')),
  selected_media_ids_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  trigger_config_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  conditions_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  actions_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  stats_matched integer NOT NULL DEFAULT 0,
  stats_succeeded integer NOT NULL DEFAULT 0,
  stats_failed integer NOT NULL DEFAULT 0,
  stats_leads integer NOT NULL DEFAULT 0,
  created_by uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_ig_rules_ws_acc ON public.saas_instagram_comment_rules(workspace_id, account_id, enabled);

CREATE TABLE IF NOT EXISTS public.saas_instagram_comment_rule_runs (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  rule_id text NOT NULL REFERENCES public.saas_instagram_comment_rules(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.saas_instagram_accounts(id) ON DELETE CASCADE,
  ig_comment_id text NOT NULL,
  from_ig_id text NOT NULL DEFAULT '',
  media_id text NOT NULL DEFAULT '',
  status text NOT NULL CHECK (status IN ('completed', 'partial', 'skipped', 'failed')),
  actions_result_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  lead_id text,
  error_detail text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (rule_id, ig_comment_id)
);

CREATE TABLE IF NOT EXISTS public.saas_instagram_analytics_snapshots (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.saas_instagram_accounts(id) ON DELETE CASCADE,
  media_id text REFERENCES public.saas_instagram_media(id) ON DELETE SET NULL,
  scope text NOT NULL CHECK (scope IN ('account', 'media')),
  reach bigint,
  impressions bigint,
  views bigint,
  likes bigint,
  comments bigint,
  shares bigint,
  saved bigint,
  profile_views bigint,
  followers_total bigint,
  source_endpoint text NOT NULL DEFAULT '',
  raw_summary_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  captured_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_ig_analytics_ws ON public.saas_instagram_analytics_snapshots(workspace_id, account_id, captured_at DESC);

-- Unified Automation Studio (provider-agnostic triggers -> conditions -> actions -> versioned executions)
CREATE TABLE IF NOT EXISTS public.saas_unified_workflows (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  template_id text NOT NULL DEFAULT '',
  enabled boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  trigger_json jsonb NOT NULL,
  conditions_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  actions_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  rate_limit_per_hour integer NOT NULL DEFAULT 120,
  run_count integer NOT NULL DEFAULT 0,
  success_count integer NOT NULL DEFAULT 0,
  failure_count integer NOT NULL DEFAULT 0,
  created_by uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_u_wf_ws ON public.saas_unified_workflows(workspace_id, enabled);

CREATE TABLE IF NOT EXISTS public.saas_unified_workflow_runs (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  workflow_id text NOT NULL REFERENCES public.saas_unified_workflows(id) ON DELETE CASCADE,
  workflow_version integer NOT NULL DEFAULT 1,
  trigger_type text NOT NULL,
  idempotency_key text NOT NULL UNIQUE,
  status text NOT NULL CHECK (status IN ('running', 'waiting', 'paused', 'completed', 'failed', 'cancelled', 'loop_blocked')),
  depth integer NOT NULL DEFAULT 0,
  visited_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  context_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  current_action_index integer NOT NULL DEFAULT 0,
  error_detail text NOT NULL DEFAULT '',
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_u_wf_runs_ws ON public.saas_unified_workflow_runs(workspace_id, workflow_id, started_at DESC);

CREATE TABLE IF NOT EXISTS public.saas_unified_workflow_steps (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  run_id text NOT NULL REFERENCES public.saas_unified_workflow_runs(id) ON DELETE CASCADE,
  step_index integer NOT NULL,
  action_type text NOT NULL,
  status text NOT NULL CHECK (status IN ('completed', 'skipped', 'waiting', 'failed')),
  output_json jsonb,
  error_detail text NOT NULL DEFAULT '',
  duration_ms integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Brand Voice Profiles for Content Studio
CREATE TABLE IF NOT EXISTS public.saas_brand_voices (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  tone text NOT NULL DEFAULT 'credible, clear',
  audience text NOT NULL DEFAULT '',
  industry text NOT NULL DEFAULT '',
  writing_style text NOT NULL DEFAULT '',
  avoid_terms_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  example_post text NOT NULL DEFAULT '',
  created_by uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_brand_voices_ws ON public.saas_brand_voices(workspace_id);

-- Additive alterations on existing tables
ALTER TABLE public.saas_oauth_states DROP CONSTRAINT IF EXISTS saas_oauth_states_provider_check;
ALTER TABLE public.saas_oauth_states ADD CONSTRAINT saas_oauth_states_provider_check CHECK (provider IN ('linkedin', 'meta', 'instagram'));

ALTER TABLE public.saas_automation_jobs DROP CONSTRAINT IF EXISTS saas_automation_jobs_queue_name_check;
ALTER TABLE public.saas_automation_jobs ADD CONSTRAINT saas_automation_jobs_queue_name_check CHECK (queue_name IN ('whatsapp', 'linkedin', 'instagram', 'automation', 'campaign', 'ai', 'scheduler', 'billing'));

ALTER TABLE public.saas_inbox_notes DROP CONSTRAINT IF EXISTS saas_inbox_notes_channel_check;
ALTER TABLE public.saas_inbox_notes ADD CONSTRAINT saas_inbox_notes_channel_check CHECK (channel IN ('whatsapp', 'linkedin', 'instagram_dm', 'instagram_comment'));

ALTER TABLE public.saas_crm_leads DROP CONSTRAINT IF EXISTS saas_crm_leads_source_check;
ALTER TABLE public.saas_crm_leads ADD CONSTRAINT saas_crm_leads_source_check CHECK (source IN ('manual', 'csv_import', 'whatsapp', 'linkedin_engagement', 'instagram_comment', 'instagram_dm', 'automation'));
ALTER TABLE public.saas_crm_leads ADD COLUMN IF NOT EXISTS source_media_id text NOT NULL DEFAULT '';
ALTER TABLE public.saas_crm_leads ADD COLUMN IF NOT EXISTS source_comment_id text NOT NULL DEFAULT '';
ALTER TABLE public.saas_crm_leads ADD COLUMN IF NOT EXISTS ig_scoped_id text NOT NULL DEFAULT '';

ALTER TABLE public.saas_linkedin_posts DROP CONSTRAINT IF EXISTS saas_linkedin_posts_post_type_check;
ALTER TABLE public.saas_linkedin_posts ADD CONSTRAINT saas_linkedin_posts_post_type_check CHECK (post_type IN ('text', 'image', 'multi_image', 'video', 'document', 'article', 'poll'));
ALTER TABLE public.saas_linkedin_posts ADD COLUMN IF NOT EXISTS poll_json jsonb;

INSERT INTO public.saas_credit_pricing(provider, category, credits, label) VALUES
  ('instagram', 'post_publish', 2, 'Instagram post/Reel/Carousel publish'),
  ('instagram', 'comment_reply', 1, 'Instagram public comment reply'),
  ('instagram', 'private_reply', 1, 'Instagram private reply to comment'),
  ('instagram', 'dm_reply', 1, 'Instagram DM reply'),
  ('ai', 'multi_platform_pack', 5, 'AI 4-platform adapted content pack'),
  ('automation', 'studio_run', 1, 'Unified Automation Studio execution')
ON CONFLICT (provider, category) DO NOTHING;

INSERT INTO public.saas_schema_migrations(version, name)
VALUES (7, '007_instagram_automation_studio')
ON CONFLICT (version) DO NOTHING;

COMMIT;

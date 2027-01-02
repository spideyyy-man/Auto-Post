-- Migration 002: WhatsApp accounts, encrypted credentials, CRM contacts, conversations, messages, tags, templates.
BEGIN;

CREATE TABLE IF NOT EXISTS public.saas_whatsapp_accounts (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  client_name text NOT NULL,
  display_name text NOT NULL,
  phone_number text NOT NULL DEFAULT '',
  provider text NOT NULL CHECK (provider IN ('meta_cloud', 'baileys')),
  status text NOT NULL DEFAULT 'setup_incomplete' CHECK (status IN ('open', 'connecting', 'reconnecting', 'pending_verification', 'setup_incomplete', 'disconnected', 'unlinked', 'token_expired')),
  status_detail text NOT NULL DEFAULT '',
  is_default boolean NOT NULL DEFAULT false,
  baileys_risk_accepted boolean NOT NULL DEFAULT false,
  meta_business_id text NOT NULL DEFAULT '',
  meta_waba_id text NOT NULL DEFAULT '',
  meta_phone_number_id text NOT NULL DEFAULT '',
  meta_app_id text NOT NULL DEFAULT '',
  meta_webhook_verified boolean NOT NULL DEFAULT false,
  meta_verify_token_hash text NOT NULL DEFAULT '',
  quality_rating text NOT NULL DEFAULT '',
  messaging_limit_tier text NOT NULL DEFAULT '',
  token_expires_at timestamptz,
  health_checked_at timestamptz,
  allocation_mode text NOT NULL DEFAULT 'shared' CHECK (allocation_mode IN ('percentage', 'message_count', 'shared')),
  allocation_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (allocation_percent >= 0 AND allocation_percent <= 100),
  allocation_message_limit bigint NOT NULL DEFAULT 0 CHECK (allocation_message_limit >= 0),
  allocation_credits_used bigint NOT NULL DEFAULT 0 CHECK (allocation_credits_used >= 0),
  allocation_messages_used bigint NOT NULL DEFAULT 0 CHECK (allocation_messages_used >= 0),
  allocation_cycle_started_at timestamptz NOT NULL DEFAULT now(),
  last_connected_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_wa_accounts_ws ON public.saas_whatsapp_accounts(workspace_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_saas_wa_accounts_meta_phone
  ON public.saas_whatsapp_accounts(provider, meta_phone_number_id)
  WHERE provider = 'meta_cloud' AND meta_phone_number_id <> '';

-- Separated table so PostgREST/browser roles never read encrypted credential blobs.
CREATE TABLE IF NOT EXISTS public.saas_whatsapp_credentials (
  account_id text PRIMARY KEY REFERENCES public.saas_whatsapp_accounts(id) ON DELETE CASCADE,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  credentials_enc text NOT NULL,
  key_version integer NOT NULL DEFAULT 1,
  rotated_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_wa_creds_ws ON public.saas_whatsapp_credentials(workspace_id);

CREATE TABLE IF NOT EXISTS public.saas_contacts (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.saas_whatsapp_accounts(id) ON DELETE CASCADE,
  wa_id text NOT NULL,
  phone_number text NOT NULL DEFAULT '',
  name text NOT NULL DEFAULT '',
  email text NOT NULL DEFAULT '',
  attributes_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  opted_in boolean NOT NULL DEFAULT true,
  opted_out boolean NOT NULL DEFAULT false,
  opted_out_reason text NOT NULL DEFAULT '',
  last_inbound_at timestamptz,
  last_outbound_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, wa_id)
);

CREATE INDEX IF NOT EXISTS idx_saas_contacts_ws ON public.saas_contacts(workspace_id);
CREATE INDEX IF NOT EXISTS idx_saas_contacts_ws_acc ON public.saas_contacts(workspace_id, account_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS public.saas_conversations (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.saas_whatsapp_accounts(id) ON DELETE CASCADE,
  contact_id text NOT NULL REFERENCES public.saas_contacts(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'pending', 'resolved', 'snoozed')),
  assignee_user_id uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  needs_human boolean NOT NULL DEFAULT false,
  needs_reason text NOT NULL DEFAULT '',
  automation_paused_until timestamptz,
  unread_count integer NOT NULL DEFAULT 0 CHECK (unread_count >= 0),
  last_message_preview text NOT NULL DEFAULT '',
  last_message_direction text NOT NULL DEFAULT '',
  last_message_at timestamptz,
  last_inbound_id text NOT NULL DEFAULT '',
  last_inbound_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, contact_id)
);

CREATE INDEX IF NOT EXISTS idx_saas_conv_ws_acc ON public.saas_conversations(workspace_id, account_id, last_message_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_saas_conv_assignee ON public.saas_conversations(workspace_id, assignee_user_id, status);
CREATE INDEX IF NOT EXISTS idx_saas_conv_status ON public.saas_conversations(workspace_id, status);

CREATE TABLE IF NOT EXISTS public.saas_messages (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.saas_whatsapp_accounts(id) ON DELETE CASCADE,
  conversation_id text NOT NULL REFERENCES public.saas_conversations(id) ON DELETE CASCADE,
  contact_id text NOT NULL REFERENCES public.saas_contacts(id) ON DELETE CASCADE,
  provider_message_id text NOT NULL DEFAULT '',
  idempotency_key text,
  direction text NOT NULL CHECK (direction IN ('in', 'out')),
  message_type text NOT NULL DEFAULT 'text' CHECK (message_type IN ('text', 'media', 'template', 'interactive', 'button', 'location', 'contacts', 'system')),
  body text NOT NULL DEFAULT '',
  media_json jsonb,
  interactive_json jsonb,
  template_json jsonb,
  selected_option_id text NOT NULL DEFAULT '',
  selected_option_title text NOT NULL DEFAULT '',
  sender_user_id uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  is_auto boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'sent' CHECK (status IN ('queued', 'sent', 'delivered', 'read', 'received', 'failed', 'blocked', 'uncertain')),
  status_error text NOT NULL DEFAULT '',
  credits_charged bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_saas_messages_provider_id
  ON public.saas_messages(account_id, provider_message_id)
  WHERE provider_message_id <> '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_saas_messages_idem
  ON public.saas_messages(workspace_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_saas_messages_conv ON public.saas_messages(conversation_id, created_at ASC);

CREATE TABLE IF NOT EXISTS public.saas_message_status_events (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.saas_whatsapp_accounts(id) ON DELETE CASCADE,
  message_id text REFERENCES public.saas_messages(id) ON DELETE CASCADE,
  provider_message_id text NOT NULL,
  status text NOT NULL,
  error_detail text NOT NULL DEFAULT '',
  occurred_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_msg_status_msg ON public.saas_message_status_events(message_id, occurred_at DESC);

CREATE TABLE IF NOT EXISTS public.saas_conversation_notes (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  conversation_id text NOT NULL REFERENCES public.saas_conversations(id) ON DELETE CASCADE,
  author_user_id uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_conv_notes_conv ON public.saas_conversation_notes(conversation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.saas_customer_tags (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text REFERENCES public.saas_whatsapp_accounts(id) ON DELETE CASCADE,
  name text NOT NULL,
  color text NOT NULL DEFAULT 'teal',
  description text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_saas_customer_tags_unique
  ON public.saas_customer_tags(workspace_id, coalesce(account_id, '__ws__'), lower(name));

CREATE TABLE IF NOT EXISTS public.saas_contact_tags (
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  contact_id text NOT NULL REFERENCES public.saas_contacts(id) ON DELETE CASCADE,
  tag_id text NOT NULL REFERENCES public.saas_customer_tags(id) ON DELETE CASCADE,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (contact_id, tag_id)
);

CREATE INDEX IF NOT EXISTS idx_saas_contact_tags_ws_tag ON public.saas_contact_tags(workspace_id, tag_id);

CREATE TABLE IF NOT EXISTS public.saas_saved_replies (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text REFERENCES public.saas_whatsapp_accounts(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT '',
  shortcut text NOT NULL DEFAULT '',
  body text NOT NULL,
  created_by uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_saved_replies_ws ON public.saas_saved_replies(workspace_id);

CREATE TABLE IF NOT EXISTS public.saas_message_templates (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  account_id text NOT NULL REFERENCES public.saas_whatsapp_accounts(id) ON DELETE CASCADE,
  meta_template_id text NOT NULL DEFAULT '',
  name text NOT NULL,
  language_code text NOT NULL DEFAULT 'en_US',
  category text NOT NULL CHECK (category IN ('utility', 'authentication', 'marketing')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending', 'approved', 'rejected', 'paused')),
  components_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  rejection_reason text NOT NULL DEFAULT '',
  synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, name, language_code)
);

CREATE INDEX IF NOT EXISTS idx_saas_templates_ws_acc ON public.saas_message_templates(workspace_id, account_id, status);

INSERT INTO public.saas_schema_migrations(version, name)
VALUES (2, '002_whatsapp_crm_messaging')
ON CONFLICT (version) DO NOTHING;

COMMIT;

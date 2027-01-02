-- Migration 004: Row-Level Security (RLS) across all multi-tenant SaaS tables.
-- The server sets transaction-local app.current_user_id and app.current_workspace_id.
-- Sensitive tables (credentials, payment events) are completely blocked from direct client access.
BEGIN;

CREATE OR REPLACE FUNCTION public.saas_current_user_id()
RETURNS uuid LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT nullif(current_setting('app.current_user_id', true), '')::uuid
$$;

CREATE OR REPLACE FUNCTION public.saas_current_workspace_id()
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT nullif(current_setting('app.current_workspace_id', true), '')
$$;

CREATE OR REPLACE FUNCTION public.saas_is_member(p_workspace_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.saas_workspace_members m
    WHERE m.workspace_id = p_workspace_id
      AND m.user_id = public.saas_current_user_id()
      AND m.status = 'active'
  )
$$;

-- Enable RLS on every tenant table and sensitive table.
DO $$
DECLARE
  v_tbl text;
  v_tenant_tables text[] := ARRAY[
    'saas_workspace_settings',
    'saas_workspace_invitations',
    'saas_whatsapp_accounts',
    'saas_contacts',
    'saas_conversations',
    'saas_messages',
    'saas_message_status_events',
    'saas_conversation_notes',
    'saas_customer_tags',
    'saas_contact_tags',
    'saas_saved_replies',
    'saas_message_templates',
    'saas_automation_flows',
    'saas_automation_executions',
    'saas_automation_steps',
    'saas_automation_jobs',
    'saas_campaigns',
    'saas_campaign_recipients',
    'saas_campaign_events',
    'saas_wallets',
    'saas_credit_transactions',
    'saas_payment_orders',
    'saas_subscriptions',
    'saas_knowledge_bases',
    'saas_knowledge_documents',
    'saas_knowledge_chunks',
    'saas_ai_logs',
    'saas_webhook_events',
    'saas_audit_logs'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tenant_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS saas_tenant_isolation ON public.%I', v_tbl);
    EXECUTE format(
      'CREATE POLICY saas_tenant_isolation ON public.%I FOR ALL USING (workspace_id = public.saas_current_workspace_id() AND public.saas_is_member(workspace_id)) WITH CHECK (workspace_id = public.saas_current_workspace_id() AND public.saas_is_member(workspace_id))',
      v_tbl
    );
  END LOOP;
END $$;

ALTER TABLE public.saas_users ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS saas_users_self ON public.saas_users;
CREATE POLICY saas_users_self ON public.saas_users FOR ALL
  USING (id = public.saas_current_user_id())
  WITH CHECK (id = public.saas_current_user_id());

ALTER TABLE public.saas_workspaces ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS saas_workspaces_member ON public.saas_workspaces;
CREATE POLICY saas_workspaces_member ON public.saas_workspaces FOR SELECT
  USING (public.saas_is_member(id));

ALTER TABLE public.saas_workspace_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS saas_ws_members_self_or_ws ON public.saas_workspace_members;
CREATE POLICY saas_ws_members_self_or_ws ON public.saas_workspace_members FOR SELECT
  USING (user_id = public.saas_current_user_id() OR public.saas_is_member(workspace_id));

-- Strictly lock secrets & raw webhook tables away from direct anon/authenticated access.
ALTER TABLE public.saas_whatsapp_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saas_payment_events ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.saas_whatsapp_credentials, public.saas_payment_events FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.saas_whatsapp_credentials, public.saas_payment_events FROM authenticated;
  END IF;
END $$;

INSERT INTO public.saas_schema_migrations(version, name)
VALUES (4, '004_rls_policies')
ON CONFLICT (version) DO NOTHING;

COMMIT;

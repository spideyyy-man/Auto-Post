-- Migration 006: Row-Level Security (RLS) for LinkedIn, Shared Assets, CRM Leads, and Unified Inbox Notes.
BEGIN;

DO $$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'saas_linkedin_accounts',
    'saas_oauth_states',
    'saas_assets',
    'saas_linkedin_posts',
    'saas_linkedin_analytics_snapshots',
    'saas_linkedin_engagements',
    'saas_inbox_notes',
    'saas_crm_leads',
    'saas_crm_lead_activities'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', v_tbl);
    EXECUTE format('DROP POLICY IF EXISTS saas_tenant_isolation ON public.%I', v_tbl);
    EXECUTE format(
      'CREATE POLICY saas_tenant_isolation ON public.%I FOR ALL USING (workspace_id = public.saas_current_workspace_id() AND public.saas_is_member(workspace_id)) WITH CHECK (workspace_id = public.saas_current_workspace_id() AND public.saas_is_member(workspace_id))',
      v_tbl
    );
  END LOOP;
END $$;

-- Strictly block direct anon/authenticated access to encrypted LinkedIn OAuth credentials.
ALTER TABLE public.saas_linkedin_credentials ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.saas_linkedin_credentials FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.saas_linkedin_credentials FROM authenticated;
  END IF;
END $$;

INSERT INTO public.saas_schema_migrations(version, name)
VALUES (6, '006_linkedin_rls')
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- Migration 008: Row-Level Security (RLS) for Instagram, Unified Automation Studio, and Brand Voices.
BEGIN;

DO $$
DECLARE
  v_tbl text;
  v_tables text[] := ARRAY[
    'saas_instagram_accounts',
    'saas_instagram_media',
    'saas_instagram_posts',
    'saas_instagram_comments',
    'saas_instagram_conversations',
    'saas_instagram_messages',
    'saas_instagram_comment_rules',
    'saas_instagram_comment_rule_runs',
    'saas_instagram_analytics_snapshots',
    'saas_unified_workflows',
    'saas_unified_workflow_runs',
    'saas_unified_workflow_steps',
    'saas_brand_voices'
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

ALTER TABLE public.saas_instagram_credentials ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.saas_instagram_credentials FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.saas_instagram_credentials FROM authenticated;
  END IF;
END $$;

INSERT INTO public.saas_schema_migrations(version, name)
VALUES (8, '008_instagram_rls')
ON CONFLICT (version) DO NOTHING;

COMMIT;

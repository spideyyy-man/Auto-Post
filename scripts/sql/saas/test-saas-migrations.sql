-- Automated PostgreSQL migration & RLS cross-tenant isolation verification.
-- Runs in an isolated CI PostgreSQL database (synthetic fixtures only).
\set ON_ERROR_STOP on

-- Ensure a minimal non-privileged role exists for RLS verification if Supabase roles are absent.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'saas_app_test') THEN
    CREATE ROLE saas_app_test NOLOGIN;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO saas_app_test;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO saas_app_test;
REVOKE ALL ON public.saas_whatsapp_credentials, public.saas_linkedin_credentials, public.saas_instagram_credentials, public.saas_payment_events FROM saas_app_test;

-- Seed two independent tenants.
INSERT INTO public.saas_users(id, email, full_name) VALUES
  ('10000000-0000-4000-8000-0000000000aa', 'owner-a@test.invalid', 'Owner A'),
  ('20000000-0000-4000-8000-0000000000bb', 'owner-b@test.invalid', 'Owner B')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.saas_workspaces(id, name, slug, owner_user_id) VALUES
  ('ws_test_a', 'Business A', 'business-a', '10000000-0000-4000-8000-0000000000aa'),
  ('ws_test_b', 'Business B', 'business-b', '20000000-0000-4000-8000-0000000000bb')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.saas_workspace_members(workspace_id, user_id, role, status) VALUES
  ('ws_test_a', '10000000-0000-4000-8000-0000000000aa', 'owner', 'active'),
  ('ws_test_b', '20000000-0000-4000-8000-0000000000bb', 'owner', 'active')
ON CONFLICT (workspace_id, user_id) DO NOTHING;

INSERT INTO public.saas_whatsapp_accounts(id, workspace_id, client_name, display_name, provider, meta_phone_number_id) VALUES
  ('acc_test_a', 'ws_test_a', 'Biz A', 'Line A', 'meta_cloud', 'phone_a_123'),
  ('acc_test_b', 'ws_test_b', 'Biz B', 'Line B', 'meta_cloud', 'phone_b_456')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.saas_contacts(id, workspace_id, account_id, wa_id, name) VALUES
  ('cnt_test_a', 'ws_test_a', 'acc_test_a', '919000000001', 'Alice A'),
  ('cnt_test_b', 'ws_test_b', 'acc_test_b', '919000000002', 'Bob B')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.saas_wallets(workspace_id, balance_credits, allocation_basis_credits) VALUES
  ('ws_test_a', 500, 500),
  ('ws_test_b', 900, 900)
ON CONFLICT (workspace_id) DO NOTHING;

INSERT INTO public.saas_linkedin_accounts(id, workspace_id, account_type, author_urn, display_name) VALUES
  ('li_test_a', 'ws_test_a', 'organization', 'urn:li:organization:1001', 'Org A'),
  ('li_test_b', 'ws_test_b', 'organization', 'urn:li:organization:2002', 'Org B')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.saas_crm_leads(id, workspace_id, full_name, company) VALUES
  ('lead_test_a', 'ws_test_a', 'Lead A', 'Acme A'),
  ('lead_test_b', 'ws_test_b', 'Lead B', 'Beta B')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.saas_assets(id, workspace_id, kind, title) VALUES
  ('ast_test_a', 'ws_test_a', 'image', 'Banner A'),
  ('ast_test_b', 'ws_test_b', 'image', 'Banner B')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.saas_instagram_accounts(id, workspace_id, auth_mode, api_host, ig_user_id, username) VALUES
  ('ig_test_a', 'ws_test_a', 'instagram_login', 'https://graph.instagram.com', '17840001', 'biz_a'),
  ('ig_test_b', 'ws_test_b', 'instagram_login', 'https://graph.instagram.com', '17840002', 'biz_b')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.saas_unified_workflows(id, workspace_id, name, trigger_json) VALUES
  ('wf_test_a', 'ws_test_a', 'WF A', '{"type":"manual"}'::jsonb),
  ('wf_test_b', 'ws_test_b', 'WF B', '{"type":"manual"}'::jsonb)
ON CONFLICT (id) DO NOTHING;

-- Verify RLS blocks Tenant A from reading Tenant B rows.
BEGIN;
SET LOCAL ROLE saas_app_test;
SET LOCAL app.current_user_id = '10000000-0000-4000-8000-0000000000aa';
SET LOCAL app.current_workspace_id = 'ws_test_a';

DO $$
DECLARE
  v_cnt integer;
BEGIN
  SELECT count(*) INTO v_cnt FROM public.saas_contacts;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'RLS leak: expected 1 contact for Tenant A, got %', v_cnt;
  END IF;

  SELECT count(*) INTO v_cnt FROM public.saas_contacts WHERE id = 'cnt_test_b';
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'RLS leak: Tenant A read Tenant B contact';
  END IF;

  SELECT count(*) INTO v_cnt FROM public.saas_wallets WHERE workspace_id = 'ws_test_b';
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'RLS leak: Tenant A read Tenant B wallet';
  END IF;

  SELECT count(*) INTO v_cnt FROM public.saas_linkedin_accounts WHERE id = 'li_test_b';
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'RLS leak: Tenant A read Tenant B LinkedIn account';
  END IF;

  SELECT count(*) INTO v_cnt FROM public.saas_crm_leads WHERE id = 'lead_test_b';
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'RLS leak: Tenant A read Tenant B CRM lead';
  END IF;

  SELECT count(*) INTO v_cnt FROM public.saas_assets WHERE id = 'ast_test_b';
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'RLS leak: Tenant A read Tenant B asset';
  END IF;

  SELECT count(*) INTO v_cnt FROM public.saas_instagram_accounts WHERE id = 'ig_test_b';
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'RLS leak: Tenant A read Tenant B Instagram account';
  END IF;

  SELECT count(*) INTO v_cnt FROM public.saas_unified_workflows WHERE id = 'wf_test_b';
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'RLS leak: Tenant A read Tenant B unified workflow';
  END IF;
END $$;
COMMIT;

-- Verify migrations are recorded cleanly and idempotency holds.
DO $$
BEGIN
  IF (SELECT count(*) FROM public.saas_schema_migrations) < 8 THEN
    RAISE EXCEPTION 'Expected 8 applied SaaS migrations';
  END IF;
END $$;

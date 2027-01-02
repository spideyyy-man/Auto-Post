-- Migration 001: Multi-tenant SaaS core (users, workspaces, memberships, invitations, settings).
-- Additive and idempotent: preserves all existing cos_studio_state / cos_workspaces records.
BEGIN;

CREATE TABLE IF NOT EXISTS public.saas_schema_migrations (
  version integer PRIMARY KEY,
  name text NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.saas_users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  full_name text NOT NULL DEFAULT '',
  platform_role text NOT NULL DEFAULT 'user' CHECK (platform_role IN ('user', 'super_admin')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleted')),
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.saas_workspaces (
  id text PRIMARY KEY,
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  owner_user_id uuid NOT NULL REFERENCES public.saas_users(id) ON DELETE RESTRICT,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleting', 'deleted')),
  plan_code text NOT NULL DEFAULT 'starter',
  retention_days integer NOT NULL DEFAULT 365 CHECK (retention_days BETWEEN 7 AND 3650),
  suspended_reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_saas_workspaces_owner ON public.saas_workspaces(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_saas_workspaces_status ON public.saas_workspaces(status);

CREATE TABLE IF NOT EXISTS public.saas_workspace_members (
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.saas_users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'manager', 'agent', 'viewer')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  invited_by uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  joined_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_saas_ws_members_user ON public.saas_workspace_members(user_id, status);

CREATE TABLE IF NOT EXISTS public.saas_workspace_invitations (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  email text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin', 'manager', 'agent', 'viewer')),
  token_hash bytea NOT NULL UNIQUE CHECK (octet_length(token_hash) = 32),
  invited_by uuid NOT NULL REFERENCES public.saas_users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked', 'expired')),
  expires_at timestamptz NOT NULL,
  accepted_by uuid REFERENCES public.saas_users(id) ON DELETE SET NULL,
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saas_ws_invites_ws ON public.saas_workspace_invitations(workspace_id, status);
CREATE INDEX IF NOT EXISTS idx_saas_ws_invites_email ON public.saas_workspace_invitations(lower(email), status);

CREATE TABLE IF NOT EXISTS public.saas_workspace_settings (
  workspace_id text PRIMARY KEY REFERENCES public.saas_workspaces(id) ON DELETE CASCADE,
  timezone text NOT NULL DEFAULT 'Asia/Kolkata',
  default_country_code text NOT NULL DEFAULT '91',
  ai_provider text NOT NULL DEFAULT '',
  ai_model text NOT NULL DEFAULT '',
  ai_credentials_enc text NOT NULL DEFAULT '',
  ai_key_version integer NOT NULL DEFAULT 1,
  ai_system_prompt text NOT NULL DEFAULT '',
  ai_escalation_enabled boolean NOT NULL DEFAULT true,
  ai_min_confidence numeric(4,3) NOT NULL DEFAULT 0.450 CHECK (ai_min_confidence BETWEEN 0 AND 1),
  low_balance_threshold_credits bigint NOT NULL DEFAULT 1000 CHECK (low_balance_threshold_credits >= 0),
  webhook_alerts_enabled boolean NOT NULL DEFAULT true,
  retention_auto_purge boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Safely link legacy single-user cloud state table when it exists.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'cos_studio_state'
  ) THEN
    ALTER TABLE public.cos_studio_state
      ADD COLUMN IF NOT EXISTS workspace_id text REFERENCES public.saas_workspaces(id) ON DELETE SET NULL;
    CREATE INDEX IF NOT EXISTS idx_cos_studio_state_ws ON public.cos_studio_state(workspace_id);
  END IF;
END $$;

-- Idempotent helper that migrates existing owner rows into default SaaS workspaces without losing data.
CREATE OR REPLACE FUNCTION public.saas_migrate_legacy_cloud_workspaces()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_rec record;
  v_ws_id text;
  v_count integer := 0;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'cos_studio_state'
  ) THEN
    RETURN 0;
  END IF;

  FOR v_rec IN
    SELECT s.owner_id
    FROM public.cos_studio_state s
    WHERE s.workspace_id IS NULL
  LOOP
    v_ws_id := 'ws_legacy_' || pg_catalog.replace(v_rec.owner_id::text, '-', '');

    INSERT INTO public.saas_users(id, email, full_name)
    VALUES (
      v_rec.owner_id,
      coalesce(
        (SELECT u.email FROM auth.users u WHERE u.id = v_rec.owner_id),
        'legacy-' || v_rec.owner_id::text || '@local.invalid'
      ),
      'Migrated Owner'
    )
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.saas_workspaces(id, name, slug, owner_user_id, status, plan_code)
    VALUES (v_ws_id, 'Content OS Workspace', 'legacy-' || pg_catalog.substring(v_ws_id FROM 11 FOR 12), v_rec.owner_id, 'active', 'starter')
    ON CONFLICT (id) DO NOTHING;

    INSERT INTO public.saas_workspace_members(workspace_id, user_id, role, status)
    VALUES (v_ws_id, v_rec.owner_id, 'owner', 'active')
    ON CONFLICT (workspace_id, user_id) DO NOTHING;

    INSERT INTO public.saas_workspace_settings(workspace_id)
    VALUES (v_ws_id)
    ON CONFLICT (workspace_id) DO NOTHING;

    UPDATE public.cos_studio_state
    SET workspace_id = v_ws_id
    WHERE owner_id = v_rec.owner_id AND workspace_id IS NULL;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.saas_migrate_legacy_cloud_workspaces() FROM public, anon, authenticated;

INSERT INTO public.saas_schema_migrations(version, name)
VALUES (1, '001_multi_tenant_core')
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ============================================================================
-- GeFlow AI — Mobile Navigation Configuration & Audit History
-- Additive, idempotent, non-destructive migration
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.mobile_navigation_configurations (
  id text PRIMARY KEY,
  scope text NOT NULL CHECK (scope IN ('user', 'admin')),
  enabled boolean NOT NULL DEFAULT true,
  navigation_position text NOT NULL DEFAULT 'bottom' CHECK (navigation_position IN ('bottom', 'top')),
  max_items integer NOT NULL DEFAULT 5 CHECK (max_items >= 1 AND max_items <= 5),
  navigation_items jsonb NOT NULL DEFAULT '[]'::jsonb,
  quick_add_enabled boolean NOT NULL DEFAULT true,
  quick_actions jsonb NOT NULL DEFAULT '[]'::jsonb,
  configuration_version integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text,
  updated_by_email text
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_mobile_nav_configs_scope_active
  ON public.mobile_navigation_configurations (scope)
  WHERE status = 'active';

CREATE TABLE IF NOT EXISTS public.mobile_navigation_audit_logs (
  id text PRIMARY KEY,
  scope text NOT NULL CHECK (scope IN ('user', 'admin')),
  action text NOT NULL,
  configuration_version integer NOT NULL,
  actor_id text NOT NULL,
  actor_email text,
  actor_role text,
  summary text NOT NULL,
  previous_config jsonb,
  next_config jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mobile_nav_audit_scope_created
  ON public.mobile_navigation_audit_logs (scope, created_at DESC);

ALTER TABLE public.mobile_navigation_configurations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mobile_navigation_audit_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'mobile_navigation_configurations'
      AND policyname = 'Authenticated users can read user mobile navigation config'
  ) THEN
    CREATE POLICY "Authenticated users can read user mobile navigation config"
      ON public.mobile_navigation_configurations
      FOR SELECT
      USING (
        scope = 'user' AND auth.role() = 'authenticated'
      );
  END IF;
END $$;

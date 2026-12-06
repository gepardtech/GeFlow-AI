-- ============================================================================
-- GeFlow AI — AI Assistant Mobile Avatar & Display Settings
-- Additive, idempotent, non-destructive migration
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.ai_assistant_mobile_settings (
  id text PRIMARY KEY,
  avatar_url text,
  display_name text NOT NULL DEFAULT 'Maryam AI',
  enabled_on_mobile boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text,
  updated_by_email text
);

ALTER TABLE public.ai_assistant_mobile_settings ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'ai_assistant_mobile_settings'
      AND policyname = 'Anyone can read ai assistant mobile settings'
  ) THEN
    CREATE POLICY "Anyone can read ai assistant mobile settings"
      ON public.ai_assistant_mobile_settings
      FOR SELECT
      USING (true);
  END IF;
END $$;

INSERT INTO public.ai_assistant_mobile_settings (id, avatar_url, display_name, enabled_on_mobile)
VALUES ('default', NULL, 'Maryam AI', true)
ON CONFLICT (id) DO NOTHING;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.ai_assistant_mobile_settings;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END $$;

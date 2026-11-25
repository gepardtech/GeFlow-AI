-- ============================================================================
-- GeFlow AI — Automated Subscription Lifecycle, Renewal & Expiry Automation
-- Additive, idempotent, non-destructive migration preserving all existing data
-- ============================================================================

ALTER TABLE IF EXISTS public.subscriptions
  ADD COLUMN IF NOT EXISTS start_date timestamptz,
  ADD COLUMN IF NOT EXISTS current_period_start timestamptz,
  ADD COLUMN IF NOT EXISTS current_period_end timestamptz,
  ADD COLUMN IF NOT EXISTS expired_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_at_period_end boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS auto_renew boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS recurring_consent boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS consent_timestamp timestamptz,
  ADD COLUMN IF NOT EXISTS consent_source text,
  ADD COLUMN IF NOT EXISTS provider text,
  ADD COLUMN IF NOT EXISTS provider_customer_id text,
  ADD COLUMN IF NOT EXISTS provider_payment_method_id text,
  ADD COLUMN IF NOT EXISTS payment_method text,
  ADD COLUMN IF NOT EXISTS source text,
  ADD COLUMN IF NOT EXISTS upcoming_cycle text,
  ADD COLUMN IF NOT EXISTS last_renewal_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_payment_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_renewal_attempt_at timestamptz,
  ADD COLUMN IF NOT EXISTS renewal_attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_lifecycle_error text,
  ADD COLUMN IF NOT EXISTS downgrade_processed_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_subscriptions_owner_status_next_billing
  ON public.subscriptions (owner_user_id, status, next_billing_date);

CREATE TABLE IF NOT EXISTS public.subscription_lifecycle_events (
  id text PRIMARY KEY,
  subscription_id text,
  user_id uuid NOT NULL,
  event_type text NOT NULL,
  plan_before text,
  plan_after text,
  cycle text,
  status_before text,
  status_after text,
  payment_order_id text,
  amount numeric(12, 2),
  currency text,
  reason text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sub_lifecycle_events_user_created
  ON public.subscription_lifecycle_events (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.subscription_scheduler_runs (
  id text PRIMARY KEY,
  trigger_source text NOT NULL,
  started_at timestamptz NOT NULL,
  finished_at timestamptz,
  status text NOT NULL,
  evaluated_count integer NOT NULL DEFAULT 0,
  reminders_sent integer NOT NULL DEFAULT 0,
  auto_renewed_count integer NOT NULL DEFAULT 0,
  failed_renewals_count integer NOT NULL DEFAULT 0,
  expired_downgraded_count integer NOT NULL DEFAULT 0,
  recovered_count integer NOT NULL DEFAULT 0,
  error_message text
);

ALTER TABLE public.subscription_lifecycle_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_scheduler_runs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'subscription_lifecycle_events'
      AND policyname = 'Users can read own subscription lifecycle events'
  ) THEN
    CREATE POLICY "Users can read own subscription lifecycle events"
      ON public.subscription_lifecycle_events
      FOR SELECT
      USING (auth.uid() = user_id);
  END IF;
END $$;

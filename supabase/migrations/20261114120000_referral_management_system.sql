-- ============================================================================
-- GeFlow AI — Additive Referral & Commission Management System Schema
-- Preserves all existing tables and data. Strictly additive and idempotent
-- on top of 20261113120000_referral_commission_ecosystem.sql.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.referral_applications (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL,
  email TEXT,
  username TEXT,
  full_name TEXT,
  subscription_plan TEXT NOT NULL,
  subscription_status TEXT NOT NULL DEFAULT 'inactive',
  requested_code TEXT,
  motivation TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  rejection_reason TEXT,
  reviewed_by TEXT,
  reviewed_at TIMESTAMP WITH TIME ZONE,
  review_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

ALTER TABLE public.referral_applications
  ADD COLUMN IF NOT EXISTS username TEXT,
  ADD COLUMN IF NOT EXISTS subscription_status TEXT NOT NULL DEFAULT 'inactive',
  ADD COLUMN IF NOT EXISTS requested_code TEXT,
  ADD COLUMN IF NOT EXISTS motivation TEXT,
  ADD COLUMN IF NOT EXISTS review_history JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.referral_applications
  ALTER COLUMN email DROP NOT NULL,
  ALTER COLUMN full_name DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ref_apps_user_id ON public.referral_applications(user_id);
CREATE INDEX IF NOT EXISTS idx_ref_apps_status ON public.referral_applications(status);

CREATE TABLE IF NOT EXISTS public.referral_accounts (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL UNIQUE,
  email TEXT,
  username TEXT,
  full_name TEXT,
  subscription_plan TEXT NOT NULL DEFAULT 'free',
  subscription_status TEXT NOT NULL DEFAULT 'inactive',
  status TEXT NOT NULL DEFAULT 'pending',
  active_code TEXT,
  referral_link TEXT,
  current_level INTEGER NOT NULL DEFAULT 1,
  auto_calculated_level INTEGER NOT NULL DEFAULT 1,
  manual_level_override JSONB,
  manual_override JSONB,
  level_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  qualified_direct_referrals INTEGER NOT NULL DEFAULT 0,
  total_direct_attributions INTEGER NOT NULL DEFAULT 0,
  risk_status TEXT NOT NULL DEFAULT 'normal',
  approved_at TIMESTAMP WITH TIME ZONE,
  approved_by TEXT,
  suspended_at TIMESTAMP WITH TIME ZONE,
  suspension_reason TEXT,
  ineligibility_reason TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

ALTER TABLE public.referral_accounts
  ADD COLUMN IF NOT EXISTS subscription_status TEXT NOT NULL DEFAULT 'inactive',
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS active_code TEXT,
  ADD COLUMN IF NOT EXISTS referral_link TEXT,
  ADD COLUMN IF NOT EXISTS current_level INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS auto_calculated_level INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS manual_level_override JSONB,
  ADD COLUMN IF NOT EXISTS manual_override JSONB,
  ADD COLUMN IF NOT EXISTS level_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS qualified_direct_referrals INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_direct_attributions INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS risk_status TEXT NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS approved_by TEXT,
  ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS suspension_reason TEXT,
  ADD COLUMN IF NOT EXISTS ineligibility_reason TEXT;

ALTER TABLE public.referral_accounts
  ALTER COLUMN email DROP NOT NULL,
  ALTER COLUMN full_name DROP NOT NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_accounts' AND column_name = 'access_status'
  ) THEN
    ALTER TABLE public.referral_accounts ALTER COLUMN access_status SET DEFAULT 'pending';
    UPDATE public.referral_accounts SET status = access_status WHERE status = 'pending' AND access_status IS NOT NULL;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_accounts' AND column_name = 'active_referral_code'
  ) THEN
    UPDATE public.referral_accounts SET active_code = active_referral_code WHERE active_code IS NULL AND active_referral_code IS NOT NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_ref_accounts_code ON public.referral_accounts(active_code);
CREATE INDEX IF NOT EXISTS idx_ref_accounts_status ON public.referral_accounts(status);

CREATE TABLE IF NOT EXISTS public.referral_codes (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL,
  code TEXT NOT NULL UNIQUE,
  is_custom BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'active',
  attributed_count INTEGER NOT NULL DEFAULT 0,
  qualified_count INTEGER NOT NULL DEFAULT 0,
  history JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

ALTER TABLE public.referral_codes
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS attributed_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS history JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now();

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_codes' AND column_name = 'created_by'
  ) THEN
    ALTER TABLE public.referral_codes ALTER COLUMN created_by SET DEFAULT 'system';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.referral_attributions (
  id TEXT PRIMARY KEY,
  referred_user_id UUID NOT NULL UNIQUE,
  referred_email TEXT,
  referred_username TEXT,
  referrer_user_id UUID NOT NULL,
  referral_code TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'link',
  locked BOOLEAN NOT NULL DEFAULT true,
  referred_plan TEXT,
  referred_subscription_status TEXT,
  qualification_status TEXT NOT NULL DEFAULT 'pending_payment',
  qualified_at TIMESTAMP WITH TIME ZONE,
  qualified_payment_id TEXT,
  reassignment_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  attributed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

ALTER TABLE public.referral_attributions
  ADD COLUMN IF NOT EXISTS referred_username TEXT,
  ADD COLUMN IF NOT EXISTS locked BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS referred_plan TEXT,
  ADD COLUMN IF NOT EXISTS referred_subscription_status TEXT,
  ADD COLUMN IF NOT EXISTS qualified_payment_id TEXT,
  ADD COLUMN IF NOT EXISTS reassignment_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS attributed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now();

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_attributions' AND column_name = 'attribution_status'
  ) THEN
    ALTER TABLE public.referral_attributions ALTER COLUMN attribution_status SET DEFAULT 'active';
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_ref_attr_referrer ON public.referral_attributions(referrer_user_id);

CREATE TABLE IF NOT EXISTS public.referral_commission_transactions (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL,
  provider_event_id TEXT,
  subscription_id TEXT,
  referrer_user_id UUID NOT NULL,
  referred_user_id UUID NOT NULL,
  referred_customer_ref TEXT,
  referrer_plan TEXT,
  referred_plan TEXT,
  referrer_plan_at_event TEXT,
  referred_plan_at_event TEXT,
  commission_level INTEGER,
  rate_bps INTEGER NOT NULL,
  gross_amount_cents BIGINT NOT NULL DEFAULT 0,
  discount_amount_cents BIGINT NOT NULL DEFAULT 0,
  excluded_tax_cents BIGINT NOT NULL DEFAULT 0,
  excluded_fee_cents BIGINT NOT NULL DEFAULT 0,
  excluded_addon_cents BIGINT NOT NULL DEFAULT 0,
  eligible_base_cents BIGINT NOT NULL DEFAULT 0,
  commission_amount_cents BIGINT NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  config_version TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  hold_until TIMESTAMP WITH TIME ZONE,
  hold_reason TEXT,
  reversal_reason TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  webhook_verified BOOLEAN NOT NULL DEFAULT false,
  attribution_id TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  available_at TIMESTAMP WITH TIME ZONE,
  reversed_at TIMESTAMP WITH TIME ZONE,
  cancelled_at TIMESTAMP WITH TIME ZONE
);

ALTER TABLE public.referral_commission_transactions
  ADD COLUMN IF NOT EXISTS provider_event_id TEXT,
  ADD COLUMN IF NOT EXISTS referrer_user_id UUID,
  ADD COLUMN IF NOT EXISTS referred_customer_ref TEXT,
  ADD COLUMN IF NOT EXISTS referrer_plan TEXT,
  ADD COLUMN IF NOT EXISTS referred_plan TEXT,
  ADD COLUMN IF NOT EXISTS referrer_plan_at_event TEXT,
  ADD COLUMN IF NOT EXISTS referred_plan_at_event TEXT,
  ADD COLUMN IF NOT EXISTS commission_level INTEGER,
  ADD COLUMN IF NOT EXISTS gross_amount_cents BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_amount_cents BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS excluded_tax_cents BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS excluded_fee_cents BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS excluded_addon_cents BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS eligible_base_cents BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS commission_amount_cents BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS config_version TEXT,
  ADD COLUMN IF NOT EXISTS hold_until TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS webhook_verified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS attribution_id TEXT,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMP WITH TIME ZONE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_commission_transactions' AND column_name = 'recipient_user_id'
  ) THEN
    UPDATE public.referral_commission_transactions
    SET referrer_user_id = recipient_user_id
    WHERE referrer_user_id IS NULL;

    ALTER TABLE public.referral_commission_transactions ALTER COLUMN recipient_user_id DROP NOT NULL;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_commission_transactions' AND column_name = 'referrer_plan_structure'
  ) THEN
    ALTER TABLE public.referral_commission_transactions ALTER COLUMN referrer_plan_structure SET DEFAULT 'monthly';
    ALTER TABLE public.referral_commission_transactions ALTER COLUMN referrer_plan_structure DROP NOT NULL;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_commission_transactions' AND column_name = 'customer_purchased_plan'
  ) THEN
    ALTER TABLE public.referral_commission_transactions ALTER COLUMN customer_purchased_plan SET DEFAULT 'monthly';
    ALTER TABLE public.referral_commission_transactions ALTER COLUMN customer_purchased_plan DROP NOT NULL;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_commission_transactions' AND column_name = 'effective_level'
  ) THEN
    ALTER TABLE public.referral_commission_transactions ALTER COLUMN effective_level SET DEFAULT 1;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_commission_transactions' AND column_name = 'commission_base_cents'
  ) THEN
    ALTER TABLE public.referral_commission_transactions ALTER COLUMN commission_base_cents SET DEFAULT 0;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_commission_transactions' AND column_name = 'commission_cents'
  ) THEN
    ALTER TABLE public.referral_commission_transactions ALTER COLUMN commission_cents SET DEFAULT 0;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_commission_transactions' AND column_name = 'policy_version_id'
  ) THEN
    ALTER TABLE public.referral_commission_transactions ALTER COLUMN policy_version_id SET DEFAULT 'default';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_commission_transactions' AND column_name = 'policy_version'
  ) THEN
    ALTER TABLE public.referral_commission_transactions ALTER COLUMN policy_version SET DEFAULT '1.0.0';
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_ref_tx_referrer ON public.referral_commission_transactions(referrer_user_id);
CREATE INDEX IF NOT EXISTS idx_ref_tx_status ON public.referral_commission_transactions(status);

CREATE TABLE IF NOT EXISTS public.referral_wallets (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL UNIQUE,
  currency TEXT NOT NULL DEFAULT 'USD',
  pending_cents BIGINT NOT NULL DEFAULT 0,
  available_cents BIGINT NOT NULL DEFAULT 0,
  reserved_cents BIGINT NOT NULL DEFAULT 0,
  total_earned_cents BIGINT NOT NULL DEFAULT 0,
  total_withdrawn_cents BIGINT NOT NULL DEFAULT 0,
  total_reversed_cents BIGINT NOT NULL DEFAULT 0,
  last_transaction_at TIMESTAMP WITH TIME ZONE,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

ALTER TABLE public.referral_wallets
  ADD COLUMN IF NOT EXISTS last_transaction_at TIMESTAMP WITH TIME ZONE;

CREATE TABLE IF NOT EXISTS public.referral_wallet_ledger (
  id TEXT PRIMARY KEY,
  wallet_id TEXT NOT NULL,
  user_id UUID NOT NULL,
  entry_type TEXT NOT NULL,
  amount_cents BIGINT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  direction TEXT NOT NULL,
  bucket TEXT NOT NULL,
  reference_type TEXT NOT NULL,
  reference_id TEXT NOT NULL,
  related_payment_id TEXT,
  description TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  reason TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ref_ledger_user ON public.referral_wallet_ledger(user_id);

CREATE TABLE IF NOT EXISTS public.referral_payout_methods (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL,
  method_type TEXT NOT NULL,
  provider_key TEXT,
  account_holder_name TEXT NOT NULL,
  country_code TEXT NOT NULL DEFAULT 'US',
  currency TEXT NOT NULL DEFAULT 'USD',
  masked_summary TEXT,
  protected_details_hash TEXT,
  details_summary TEXT,
  protected_token_hash TEXT,
  is_default BOOLEAN NOT NULL DEFAULT false,
  verification_status TEXT NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

ALTER TABLE public.referral_payout_methods
  ADD COLUMN IF NOT EXISTS provider_key TEXT,
  ADD COLUMN IF NOT EXISTS currency TEXT NOT NULL DEFAULT 'USD',
  ADD COLUMN IF NOT EXISTS masked_summary TEXT,
  ADD COLUMN IF NOT EXISTS protected_details_hash TEXT,
  ADD COLUMN IF NOT EXISTS details_summary TEXT,
  ADD COLUMN IF NOT EXISTS protected_token_hash TEXT;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_payout_methods' AND column_name = 'encrypted_details'
  ) THEN
    ALTER TABLE public.referral_payout_methods ALTER COLUMN encrypted_details SET DEFAULT '';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.referral_withdrawal_requests (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL,
  wallet_id TEXT NOT NULL,
  amount_cents BIGINT NOT NULL,
  reserved_cents BIGINT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  payout_method_id TEXT NOT NULL,
  payout_method_snapshot TEXT,
  calendar_month_key TEXT,
  platform_timezone TEXT NOT NULL DEFAULT 'UTC',
  status TEXT NOT NULL DEFAULT 'requested',
  risk_status TEXT NOT NULL DEFAULT 'normal',
  risk_check_summary JSONB,
  validation_results JSONB,
  expected_processing_at TIMESTAMP WITH TIME ZONE,
  reviewed_by TEXT,
  reviewed_at TIMESTAMP WITH TIME ZONE,
  rejection_reason TEXT,
  failure_reason TEXT,
  provider_reference TEXT,
  proof_evidence TEXT,
  uncertain_state BOOLEAN NOT NULL DEFAULT false,
  timeline JSONB NOT NULL DEFAULT '[]'::jsonb,
  paid_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

ALTER TABLE public.referral_withdrawal_requests
  ADD COLUMN IF NOT EXISTS payout_method_snapshot TEXT,
  ADD COLUMN IF NOT EXISTS calendar_month_key TEXT,
  ADD COLUMN IF NOT EXISTS platform_timezone TEXT NOT NULL DEFAULT 'UTC',
  ADD COLUMN IF NOT EXISTS risk_status TEXT NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS risk_check_summary JSONB,
  ADD COLUMN IF NOT EXISTS validation_results JSONB,
  ADD COLUMN IF NOT EXISTS expected_processing_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS proof_evidence TEXT,
  ADD COLUMN IF NOT EXISTS uncertain_state BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS timeline JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_withdrawal_requests' AND column_name = 'payout_method_type'
  ) THEN
    ALTER TABLE public.referral_withdrawal_requests ALTER COLUMN payout_method_type SET DEFAULT 'paypal';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_withdrawal_requests' AND column_name = 'request_month'
  ) THEN
    ALTER TABLE public.referral_withdrawal_requests ALTER COLUMN request_month SET DEFAULT to_char(now(), 'YYYY-MM');
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_withdrawal_requests' AND column_name = 'payout_mode'
  ) THEN
    ALTER TABLE public.referral_withdrawal_requests ALTER COLUMN payout_mode SET DEFAULT 'manual';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_withdrawal_requests' AND column_name = 'idempotency_key'
  ) THEN
    ALTER TABLE public.referral_withdrawal_requests ALTER COLUMN idempotency_key DROP NOT NULL;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_ref_withdrawals_user ON public.referral_withdrawal_requests(user_id);

CREATE TABLE IF NOT EXISTS public.referral_payout_attempts (
  id TEXT PRIMARY KEY,
  withdrawal_id TEXT NOT NULL,
  user_id UUID NOT NULL,
  provider_key TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'manual',
  amount_cents BIGINT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL,
  provider_transaction_id TEXT,
  proof_evidence TEXT,
  provider_response_summary JSONB,
  error_message TEXT,
  uncertain_state BOOLEAN NOT NULL DEFAULT false,
  reconciled BOOLEAN NOT NULL DEFAULT false,
  idempotency_key TEXT NOT NULL UNIQUE,
  initiated_by TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  completed_at TIMESTAMP WITH TIME ZONE
);

ALTER TABLE public.referral_payout_attempts
  ADD COLUMN IF NOT EXISTS mode TEXT NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS provider_response_summary JSONB,
  ADD COLUMN IF NOT EXISTS reconciled BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.referral_risk_alerts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  related_user_id TEXT,
  category TEXT NOT NULL,
  risk_score INTEGER NOT NULL DEFAULT 0,
  severity TEXT NOT NULL DEFAULT 'medium',
  triggered_rule TEXT NOT NULL,
  description TEXT NOT NULL,
  evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  evidence_references JSONB NOT NULL DEFAULT '[]'::jsonb,
  ai_assessment TEXT,
  human_notes TEXT,
  assigned_reviewer TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  resolution_notes TEXT,
  resolved_by TEXT,
  resolved_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

ALTER TABLE public.referral_risk_alerts
  ADD COLUMN IF NOT EXISTS evidence_references JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS human_notes TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS public.referral_config_versions (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  config_json JSONB NOT NULL,
  change_reason TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.referral_rule_configs (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  config_payload JSONB NOT NULL,
  change_reason TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT 'system',
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.referral_audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  actor_email TEXT,
  actor_type TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  previous_values JSONB,
  new_values JSONB,
  reason TEXT,
  correlation_id TEXT,
  result TEXT NOT NULL DEFAULT 'success',
  timestamp TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

ALTER TABLE public.referral_audit_logs
  ADD COLUMN IF NOT EXISTS actor_email TEXT,
  ADD COLUMN IF NOT EXISTS entity_type TEXT,
  ADD COLUMN IF NOT EXISTS entity_id TEXT,
  ADD COLUMN IF NOT EXISTS correlation_id TEXT,
  ADD COLUMN IF NOT EXISTS result TEXT NOT NULL DEFAULT 'success',
  ADD COLUMN IF NOT EXISTS timestamp TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now();

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_audit_logs' AND column_name = 'target_type'
  ) THEN
    ALTER TABLE public.referral_audit_logs ALTER COLUMN target_type SET DEFAULT '';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_audit_logs' AND column_name = 'target_id'
  ) THEN
    ALTER TABLE public.referral_audit_logs ALTER COLUMN target_id SET DEFAULT '';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.referral_payment_events (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL,
  provider_event_id TEXT,
  user_id TEXT NOT NULL,
  plan_tier TEXT,
  referred_plan_tier TEXT,
  event_type TEXT NOT NULL,
  amount_cents BIGINT NOT NULL DEFAULT 0,
  gross_amount_cents BIGINT NOT NULL DEFAULT 0,
  discount_amount_cents BIGINT NOT NULL DEFAULT 0,
  tax_cents BIGINT NOT NULL DEFAULT 0,
  fee_cents BIGINT NOT NULL DEFAULT 0,
  addon_cents BIGINT NOT NULL DEFAULT 0,
  net_eligible_cents BIGINT NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  webhook_signature_verified BOOLEAN NOT NULL DEFAULT false,
  verification_status TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  commissions_created INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

ALTER TABLE public.referral_payment_events
  ADD COLUMN IF NOT EXISTS provider_event_id TEXT,
  ADD COLUMN IF NOT EXISTS plan_tier TEXT,
  ADD COLUMN IF NOT EXISTS referred_plan_tier TEXT,
  ADD COLUMN IF NOT EXISTS gross_amount_cents BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_amount_cents BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS tax_cents BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fee_cents BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS addon_cents BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS net_eligible_cents BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS webhook_signature_verified BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS commissions_created INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_payment_events' AND column_name = 'plan_type'
  ) THEN
    ALTER TABLE public.referral_payment_events ALTER COLUMN plan_type SET DEFAULT 'monthly';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'referral_payment_events' AND column_name = 'payment_status'
  ) THEN
    ALTER TABLE public.referral_payment_events ALTER COLUMN payment_status SET DEFAULT 'completed';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.referral_notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  notification_type TEXT NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  reference_id TEXT,
  is_read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

ALTER TABLE public.referral_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_wallet_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_payout_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_risk_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_config_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_rule_configs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'referral_wallets' AND policyname = 'ref_wallets_user_own'
  ) THEN
    CREATE POLICY "ref_wallets_user_own" ON public.referral_wallets FOR SELECT USING (auth.uid() = user_id);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'referral_wallet_ledger' AND policyname = 'ref_wallet_ledger_user_own'
  ) THEN
    CREATE POLICY "ref_wallet_ledger_user_own" ON public.referral_wallet_ledger FOR SELECT USING (auth.uid() = user_id);
  END IF;
END $$;

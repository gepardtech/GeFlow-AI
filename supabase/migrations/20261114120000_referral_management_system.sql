-- ============================================================================
-- GeFlow AI — Additive Referral & Commission Management System Schema
-- Preserves all existing tables and data. Strictly additive (CREATE IF NOT EXISTS).
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.referral_applications (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL,
  email TEXT,
  username TEXT,
  full_name TEXT,
  subscription_plan TEXT NOT NULL,
  subscription_status TEXT NOT NULL,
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
  current_level INTEGER NOT NULL DEFAULT 1,
  auto_calculated_level INTEGER NOT NULL DEFAULT 1,
  manual_level_override JSONB,
  qualified_direct_referrals INTEGER NOT NULL DEFAULT 0,
  total_direct_attributions INTEGER NOT NULL DEFAULT 0,
  risk_status TEXT NOT NULL DEFAULT 'normal',
  approved_at TIMESTAMP WITH TIME ZONE,
  suspended_at TIMESTAMP WITH TIME ZONE,
  suspension_reason TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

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

CREATE TABLE IF NOT EXISTS public.referral_attributions (
  id TEXT PRIMARY KEY,
  referred_user_id UUID NOT NULL UNIQUE,
  referred_email TEXT,
  referrer_user_id UUID NOT NULL,
  referral_code TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'link',
  locked BOOLEAN NOT NULL DEFAULT true,
  qualification_status TEXT NOT NULL DEFAULT 'pending_payment',
  qualified_at TIMESTAMP WITH TIME ZONE,
  reassignment_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  attributed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ref_attr_referrer ON public.referral_attributions(referrer_user_id);

CREATE TABLE IF NOT EXISTS public.referral_commission_transactions (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL,
  provider_event_id TEXT,
  subscription_id TEXT,
  referrer_user_id UUID NOT NULL,
  referred_user_id UUID NOT NULL,
  referrer_plan TEXT NOT NULL,
  referred_plan TEXT NOT NULL,
  commission_level INTEGER NOT NULL,
  rate_bps INTEGER NOT NULL,
  gross_amount_cents BIGINT NOT NULL,
  discount_amount_cents BIGINT NOT NULL DEFAULT 0,
  excluded_tax_cents BIGINT NOT NULL DEFAULT 0,
  excluded_fee_cents BIGINT NOT NULL DEFAULT 0,
  eligible_base_cents BIGINT NOT NULL,
  commission_amount_cents BIGINT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  config_version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  hold_until TIMESTAMP WITH TIME ZONE,
  hold_reason TEXT,
  reversal_reason TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  available_at TIMESTAMP WITH TIME ZONE,
  reversed_at TIMESTAMP WITH TIME ZONE
);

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
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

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
  provider_key TEXT NOT NULL,
  account_holder_name TEXT NOT NULL,
  country_code TEXT NOT NULL DEFAULT 'US',
  currency TEXT NOT NULL DEFAULT 'USD',
  masked_summary TEXT NOT NULL,
  protected_details_hash TEXT NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT false,
  verification_status TEXT NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.referral_withdrawal_requests (
  id TEXT PRIMARY KEY,
  user_id UUID NOT NULL,
  wallet_id TEXT NOT NULL,
  amount_cents BIGINT NOT NULL,
  reserved_cents BIGINT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  payout_method_id TEXT NOT NULL,
  payout_method_snapshot TEXT NOT NULL,
  calendar_month_key TEXT NOT NULL,
  platform_timezone TEXT NOT NULL DEFAULT 'UTC',
  status TEXT NOT NULL DEFAULT 'requested',
  risk_status TEXT NOT NULL DEFAULT 'normal',
  expected_processing_at TIMESTAMP WITH TIME ZONE NOT NULL,
  reviewed_by TEXT,
  reviewed_at TIMESTAMP WITH TIME ZONE,
  rejection_reason TEXT,
  failure_reason TEXT,
  provider_reference TEXT,
  proof_evidence TEXT,
  paid_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ref_withdrawals_user ON public.referral_withdrawal_requests(user_id);

CREATE TABLE IF NOT EXISTS public.referral_payout_attempts (
  id TEXT PRIMARY KEY,
  withdrawal_id TEXT NOT NULL,
  user_id UUID NOT NULL,
  provider_key TEXT NOT NULL,
  amount_cents BIGINT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL,
  provider_transaction_id TEXT,
  proof_evidence TEXT,
  error_message TEXT,
  uncertain_state BOOLEAN NOT NULL DEFAULT false,
  idempotency_key TEXT NOT NULL UNIQUE,
  initiated_by TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
  completed_at TIMESTAMP WITH TIME ZONE
);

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
  ai_assessment TEXT,
  assigned_reviewer TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  resolution_notes TEXT,
  resolved_by TEXT,
  resolved_at TIMESTAMP WITH TIME ZONE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.referral_config_versions (
  id TEXT PRIMARY KEY,
  version TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  config_json JSONB NOT NULL,
  change_reason TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.referral_audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  actor_type TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  previous_values JSONB,
  new_values JSONB,
  reason TEXT,
  correlation_id TEXT,
  result TEXT NOT NULL DEFAULT 'success',
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.referral_payment_events (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL,
  provider_event_id TEXT,
  user_id TEXT NOT NULL,
  plan_tier TEXT NOT NULL,
  event_type TEXT NOT NULL,
  amount_cents BIGINT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  verification_status TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  commissions_created INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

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

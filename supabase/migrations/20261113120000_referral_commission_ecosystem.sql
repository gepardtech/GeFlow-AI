-- GeFlow AI — Complete Automated Referral, Commission & Withdrawal Management Ecosystem
-- Migration: 20261113120000_referral_commission_ecosystem.sql
-- Integrates natively with existing GeFlow auth.users, profiles, subscriptions, invoices, and notifications.

create extension if not exists "pgcrypto";

-- 1. Program Settings & Policy Versions
create table if not exists public.referral_program_settings (
  id text primary key default 'default',
  program_enabled boolean not null default true,
  require_application boolean not null default true,
  auto_approve_applications boolean not null default false,
  eligible_plans text[] not null default array['monthly', 'yearly', 'lifetime'],
  attribution_window_days integer not null default 30,
  attribution_model text not null default 'first_touch',
  attribution_lock_point text not null default 'account_created',
  allow_manual_reassignment boolean not null default true,
  holding_period_days integer not null default 7,
  min_withdrawal_cents integer not null default 10000,
  max_withdrawal_cents integer not null default 50000,
  max_monthly_withdrawal_requests integer not null default 1,
  processing_sla_working_days integer not null default 3,
  working_days integer[] not null default array[1,2,3,4,5],
  holidays text[] not null default array[]::text[],
  timezone text not null default 'UTC',
  automatic_payout_enabled boolean not null default false,
  terms_and_conditions text not null default '',
  active_policy_version_id text,
  updated_at timestamptz not null default now(),
  updated_by text
);

create table if not exists public.referral_policy_versions (
  id text primary key,
  version text not null,
  status text not null check (status in ('draft', 'approved', 'active', 'superseded')),
  holding_period_days integer not null default 7,
  change_reason text not null default '',
  created_by text not null,
  approved_by text,
  effective_at timestamptz,
  policy_snapshot jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.referral_level_policies (
  id text primary key,
  policy_version_id text not null references public.referral_policy_versions(id) on delete cascade,
  plan_type text not null check (plan_type in ('monthly', 'yearly', 'lifetime')),
  level_number integer not null check (level_number between 1 and 5),
  rate_bps integer not null check (rate_bps >= 0 and rate_bps <= 10000),
  min_qualified_referrals integer not null check (min_qualified_referrals >= 0),
  target_to_advance integer not null check (target_to_advance >= 0),
  is_final_level boolean not null default false,
  final_milestone_target integer,
  enabled boolean not null default true,
  description text not null default '',
  updated_by text,
  updated_at timestamptz not null default now(),
  unique(policy_version_id, plan_type, level_number)
);

-- 2. Applications & Referral Accounts
create table if not exists public.referral_applications (
  id text primary key,
  user_id uuid not null,
  email text not null,
  full_name text not null,
  subscription_plan text not null check (subscription_plan in ('free', 'monthly', 'yearly', 'lifetime')),
  account_verified boolean not null default false,
  status text not null check (status in ('draft', 'pending', 'under_review', 'approved', 'rejected', 'suspended', 'restored', 'revoked', 'info_requested')),
  promotion_channels text[] default array[]::text[],
  answers jsonb not null default '{}'::jsonb,
  accepted_terms boolean not null default false,
  ai_assessment jsonb,
  admin_notes text,
  rejection_reason text,
  reviewed_by text,
  reviewed_at timestamptz,
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_ref_apps_user on public.referral_applications(user_id);
create index if not exists idx_ref_apps_status on public.referral_applications(status);

create table if not exists public.referral_accounts (
  id text primary key,
  user_id uuid not null unique,
  email text not null,
  username text not null,
  full_name text not null,
  subscription_plan text not null check (subscription_plan in ('free', 'monthly', 'yearly', 'lifetime')),
  account_verified boolean not null default false,
  access_status text not null check (access_status in ('inactive', 'pending', 'approved', 'suspended', 'revoked')),
  active_referral_code text unique,
  referral_link text,
  monthly_qualified_count integer not null default 0,
  yearly_qualified_count integer not null default 0,
  lifetime_qualified_count integer not null default 0,
  total_direct_referrals integer not null default 0,
  monthly_level integer not null default 1 check (monthly_level between 1 and 5),
  yearly_level integer not null default 1 check (yearly_level between 1 and 5),
  lifetime_level integer not null default 1 check (lifetime_level between 1 and 5),
  effective_level integer not null default 1 check (effective_level between 1 and 5),
  manual_overrides jsonb not null default '{}'::jsonb,
  status_reason text,
  approved_at timestamptz,
  approved_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_ref_acc_code on public.referral_accounts(active_referral_code);

create table if not exists public.referral_codes (
  id text primary key,
  user_id uuid not null,
  code text not null unique,
  is_custom boolean not null default false,
  is_active boolean not null default true,
  usage_count integer not null default 0,
  qualified_count integer not null default 0,
  disabled_reason text,
  created_by text not null,
  created_at timestamptz not null default now(),
  deactivated_at timestamptz
);
create index if not exists idx_ref_codes_user on public.referral_codes(user_id);

-- 3. Attributions & Reassignments & Level History
create table if not exists public.referral_attributions (
  id text primary key,
  referred_user_id uuid not null unique,
  referred_email text,
  referred_name text,
  referrer_user_id uuid not null,
  referral_code text not null,
  source text not null default 'link',
  landing_page text,
  campaign text,
  ip_address text,
  user_agent text,
  account_verified boolean not null default false,
  qualification_status text not null check (qualification_status in ('pending_signup', 'unverified', 'free_user', 'qualified', 'disqualified', 'reversed')),
  purchased_plan text check (purchased_plan in ('free', 'monthly', 'yearly', 'lifetime')),
  qualifying_payment_id text,
  attribution_status text not null check (attribution_status in ('active', 'locked', 'reassigned', 'rejected')),
  locked_at timestamptz,
  qualified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_ref_attr_referrer on public.referral_attributions(referrer_user_id);

create table if not exists public.referral_level_history (
  id text primary key,
  user_id uuid not null,
  plan_type text not null check (plan_type in ('monthly', 'yearly', 'lifetime')),
  previous_level integer not null,
  new_level integer not null,
  change_mode text not null check (change_mode in ('automatic', 'manual_override', 'manual_clear', 'recalculation')),
  qualified_count_snapshot integer not null default 0,
  final_milestone_reached boolean not null default false,
  reason text not null,
  actor_id text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_ref_lvl_hist_user on public.referral_level_history(user_id);

-- 4. Discount Rules
create table if not exists public.referral_discount_rules (
  id text primary key,
  plan_type text not null unique check (plan_type in ('monthly', 'yearly', 'lifetime', 'free')),
  enabled boolean not null default true,
  discount_percent numeric(5,2) not null default 0,
  new_customer_only boolean not null default true,
  renewal_eligible boolean not null default false,
  allow_stacking boolean not null default false,
  promo_compatible boolean not null default false,
  max_uses_per_customer integer not null default 1,
  valid_from timestamptz,
  valid_until timestamptz,
  updated_by text,
  updated_at timestamptz not null default now()
);

-- 5. Commission Transactions & Immutable Double-Entry Ledger & Projections
create table if not exists public.referral_commission_transactions (
  id text primary key,
  payment_id text not null,
  subscription_id text,
  recipient_user_id uuid not null,
  referred_user_id uuid not null,
  referrer_plan_structure text not null check (referrer_plan_structure in ('monthly', 'yearly', 'lifetime')),
  customer_purchased_plan text not null check (customer_purchased_plan in ('monthly', 'yearly', 'lifetime')),
  effective_level integer not null check (effective_level between 1 and 5),
  rate_bps integer not null,
  gross_paid_cents integer not null,
  discount_cents integer not null default 0,
  tax_excluded_cents integer not null default 0,
  gateway_fee_excluded_cents integer not null default 0,
  commission_base_cents integer not null,
  commission_cents integer not null,
  currency text not null default 'USD',
  policy_version_id text not null,
  policy_version text not null,
  holding_period_days integer not null default 7,
  release_eligible_at timestamptz,
  status text not null check (status in ('pending', 'approved', 'available', 'withdrawn', 'reversed', 'rejected', 'on_hold')),
  hold_reason text,
  reversal_reason text,
  agent_execution_id text,
  idempotency_key text not null unique,
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  available_at timestamptz,
  reversed_at timestamptz
);
create index if not exists idx_ref_comm_recipient on public.referral_commission_transactions(recipient_user_id);
create index if not exists idx_ref_comm_payment on public.referral_commission_transactions(payment_id);
create index if not exists idx_ref_comm_status on public.referral_commission_transactions(status);

create table if not exists public.referral_wallet_projections (
  id text primary key,
  user_id uuid not null unique,
  currency text not null default 'USD',
  total_earned_cents bigint not null default 0,
  pending_cents bigint not null default 0,
  approved_cents bigint not null default 0,
  available_cents bigint not null default 0,
  reserved_cents bigint not null default 0,
  withdrawn_cents bigint not null default 0,
  reversed_cents bigint not null default 0,
  on_hold_cents bigint not null default 0,
  promo_tokens_balance bigint not null default 0,
  subscription_credits_cents bigint not null default 0,
  reconciled_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.referral_commission_ledger (
  id text primary key,
  wallet_id text not null,
  user_id uuid not null,
  wallet_type text not null default 'referral_commission' check (wallet_type in ('referral_commission', 'promotional_tokens', 'subscription_credits')),
  entry_type text not null,
  direction text not null check (direction in ('credit', 'debit')),
  amount_cents bigint not null check (amount_cents >= 0),
  currency text not null default 'USD',
  source_transaction_id text,
  related_payment_id text,
  related_referral_id text,
  related_withdrawal_id text,
  policy_version text,
  description text not null,
  actor_source text not null,
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);
create index if not exists idx_ref_ledger_user on public.referral_commission_ledger(user_id);

-- 6. Payout Methods, Withdrawal Requests, Payout Transactions & Providers
create table if not exists public.referral_payout_methods (
  id text primary key,
  user_id uuid not null,
  country_code text not null default 'US',
  method_type text not null check (method_type in ('bank_transfer', 'paypal', 'payoneer', 'wise', 'stripe_connect', 'other')),
  account_holder_name text not null,
  encrypted_details text not null,
  masked_details jsonb not null default '{}'::jsonb,
  is_default boolean not null default false,
  verification_status text not null check (verification_status in ('pending', 'verified', 'rejected')),
  verified_at timestamptz,
  verified_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_ref_pm_user on public.referral_payout_methods(user_id);

create table if not exists public.referral_withdrawal_requests (
  id text primary key,
  user_id uuid not null,
  wallet_id text not null,
  amount_cents integer not null check (amount_cents > 0),
  currency text not null default 'USD',
  payout_method_id text not null,
  payout_method_type text not null,
  masked_payout_snapshot text,
  request_month text not null,
  status text not null check (status in ('pending', 'under_review', 'approved', 'processing', 'paid', 'failed', 'rejected', 'cancelled')),
  payout_mode text not null check (payout_mode in ('automatic', 'manual')),
  reserved_cents integer not null default 0,
  request_date timestamptz not null default now(),
  expected_processing_date timestamptz,
  reviewed_by text,
  reviewed_at timestamptz,
  rejection_reason text,
  failure_reason text,
  provider_name text,
  provider_reference text,
  retry_count integer not null default 0,
  idempotency_key text not null unique,
  paid_at timestamptz,
  user_notes text,
  admin_notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_ref_wd_user_month on public.referral_withdrawal_requests(user_id, request_month);
create index if not exists idx_ref_wd_status on public.referral_withdrawal_requests(status);

create table if not exists public.referral_payout_transactions (
  id text primary key,
  withdrawal_request_id text not null,
  user_id uuid not null,
  provider_key text not null,
  amount_cents integer not null,
  currency text not null default 'USD',
  status text not null check (status in ('initiated', 'processing', 'succeeded', 'failed', 'reconciled')),
  provider_batch_id text,
  provider_payout_item_id text,
  provider_raw_status text,
  failure_code text,
  failure_message text,
  idempotency_key text not null unique,
  processed_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.referral_payout_providers (
  provider_key text primary key,
  display_name text not null,
  enabled boolean not null default false,
  automated_capable boolean not null default false,
  integration_status text not null check (integration_status in ('not_configured', 'manual_only', 'credentials_configured', 'operational', 'error')),
  supported_currencies text[] not null default array['USD'],
  supported_countries text[] not null default array['GLOBAL'],
  last_successful_payout_at timestamptz,
  public_config jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 7. Fraud & Risk, AI Executions, Payment Events, Notifications, Audit Logs, Scheduler Runs
create table if not exists public.referral_fraud_flags (
  id text primary key,
  user_id uuid not null,
  related_user_id uuid,
  risk_type text not null,
  risk_score integer not null default 0,
  risk_severity text not null check (risk_severity in ('low', 'medium', 'high', 'critical')),
  description text not null,
  evidence_references text[] not null default array[]::text[],
  flagging_agent text,
  status text not null check (status in ('open', 'under_review', 'confirmed_fraud', 'legitimate', 'resolved')),
  assigned_admin_id text,
  resolution_notes text,
  resolved_by text,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.referral_agent_execution_logs (
  id text primary key,
  agent_id text not null check (agent_id in ('REF-AGT-001', 'REF-AGT-002', 'REF-AGT-003')),
  agent_version text not null default '1.0.0',
  event_id text not null,
  event_type text not null,
  tool_calls jsonb not null default '[]'::jsonb,
  input_reference jsonb not null default '{}'::jsonb,
  output_summary jsonb,
  status text not null check (status in ('completed', 'failed', 'awaiting_approval', 'skipped')),
  error_message text,
  idempotency_key text,
  created_at timestamptz not null default now()
);

create table if not exists public.referral_payment_events (
  id text primary key,
  payment_id text not null,
  user_id uuid not null,
  subscription_id text,
  plan_type text not null,
  event_type text not null,
  payment_status text not null,
  amount_cents integer not null,
  currency text not null default 'USD',
  verification_status text not null,
  idempotency_key text not null unique,
  commissions_generated integer not null default 0,
  rejection_reason text,
  created_at timestamptz not null default now()
);

create table if not exists public.referral_notifications (
  id text primary key,
  user_id text not null,
  audience text not null default 'user' check (audience in ('user', 'admin')),
  notification_type text not null,
  title text not null,
  message text not null,
  reference_id text,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.referral_audit_logs (
  id text primary key,
  actor_id text not null,
  actor_type text not null check (actor_type in ('admin', 'system', 'agent', 'user')),
  agent_id text,
  action text not null,
  target_type text not null,
  target_id text not null,
  previous_values jsonb,
  new_values jsonb,
  reason text,
  reference_id text,
  created_at timestamptz not null default now()
);

create table if not exists public.referral_scheduler_runs (
  id text primary key,
  job_name text not null,
  status text not null check (status in ('completed', 'failed', 'skipped')),
  processed_count integer not null default 0,
  details jsonb not null default '{}'::jsonb,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

-- Enable RLS for multi-tenant/user isolation
alter table public.referral_applications enable row level security;
alter table public.referral_accounts enable row level security;
alter table public.referral_commission_transactions enable row level security;
alter table public.referral_wallet_projections enable row level security;
alter table public.referral_commission_ledger enable row level security;
alter table public.referral_withdrawal_requests enable row level security;
alter table public.referral_payout_methods enable row level security;
alter table public.referral_notifications enable row level security;

create policy "ref_apps_user_own" on public.referral_applications for select using (auth.uid() = user_id);
create policy "ref_acc_user_own" on public.referral_accounts for select using (auth.uid() = user_id);
create policy "ref_comm_user_own" on public.referral_commission_transactions for select using (auth.uid() = recipient_user_id);
create policy "ref_wal_user_own" on public.referral_wallet_projections for select using (auth.uid() = user_id);
create policy "ref_ledg_user_own" on public.referral_commission_ledger for select using (auth.uid() = user_id);
create policy "ref_wd_user_own" on public.referral_withdrawal_requests for select using (auth.uid() = user_id);
create policy "ref_pm_user_own" on public.referral_payout_methods for select using (auth.uid() = user_id);
create policy "ref_notif_user_own" on public.referral_notifications for select using (user_id = auth.uid()::text);

-- ============================================================================
-- GeFlow — Restore Canonical Pricing Plans & Cycle Badges
-- Idempotent, non-destructive update for existing pricing_plans rows
-- ============================================================================

UPDATE public.pricing_plans
SET
  monthly_price = 0,
  yearly_price = 0,
  lifetime_price = 0,
  badge_text = 'Forever Free',
  badge_position = 'top',
  badge_cycle = 'all',
  is_popular = false,
  updated_at = now()
WHERE lower(plan_key) = 'free';

UPDATE public.pricing_plans
SET
  monthly_price = 9.99,
  yearly_price = 49.99,
  lifetime_price = 299.99,
  badge_text = 'Most Popular',
  badge_position = 'top',
  badge_cycle = 'monthly',
  is_popular = true,
  updated_at = now()
WHERE lower(plan_key) = 'standard';

UPDATE public.pricing_plans
SET
  monthly_price = 19.99,
  yearly_price = 149.99,
  lifetime_price = 499.99,
  badge_text = '25% off',
  badge_position = 'top',
  badge_cycle = 'yearly',
  is_popular = false,
  updated_at = now()
WHERE lower(plan_key) = 'premium';

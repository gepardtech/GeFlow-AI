export type SubscriptionPlanType = "free" | "monthly" | "yearly" | "lifetime";

export interface PlanLevelRule {
  level: 1 | 2 | 3 | 4 | 5;
  label: string;
  commissionRatePercent: number;
  minQualifiedReferrals: number;
  targetQualifiedReferrals: number | null;
  enabled: boolean;
}

export interface PlanPolicyTier {
  enabled: boolean;
  rules: PlanLevelRule[];
}

export interface ReferralCommissionPolicy {
  id: string;
  version: string;
  status: string;
  currency: string;
  holdingPeriodDays: number;
  minimumWithdrawalAmount: number;
  maximumWithdrawalAmount: number;
  maxWithdrawalsPerMonth: number;
  workingDaysSla: number;
  changeReason?: string;
  monthly: PlanPolicyTier;
  yearly: PlanPolicyTier;
  lifetime: PlanPolicyTier;
}

export interface ReferralDiscountPolicy {
  id: string;
  enabled: boolean;
  discountMode: "percentage" | "fixed";
  monthlyDiscountPercent: number;
  yearlyDiscountPercent: number;
  lifetimeDiscountPercent: number;
  monthlyFixedAmount: number;
  yearlyFixedAmount: number;
  lifetimeFixedAmount: number;
  validFrom: string | null;
  validUntil: string | null;
  allowCouponStacking: boolean;
  applyOnRenewals: boolean;
  updatedAt: string;
}

export interface ReferralProgramSettings {
  id: string;
  programEnabled: boolean;
  allowMonthlyUsersToRefer: boolean;
  allowYearlyUsersToRefer: boolean;
  allowLifetimeUsersToRefer: boolean;
  autoApproveEligibleApplications: boolean;
  requireAdminApprovalForCustomCode: boolean;
  codeCooldownDays: number;
  attributionWindowDays: number;
  platformTimezone: string;
  publicHolidays: string[];
  reservedCodes: string[];
  aiAgentsEnabled: Record<string, boolean>;
}

export function formatMoney(val: number | undefined | null): string {
  const num = Number(val || 0);
  const abs = Math.abs(num).toFixed(2);
  return num < 0 ? `-$${abs}` : `$${abs}`;
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function statusToneClass(status: string): string {
  const s = (status || "").toLowerCase();
  if (["approved", "restored", "active", "available", "paid", "completed", "resolved", "normal"].includes(s)) {
    return "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25";
  }
  if (["pending", "under_review", "processing", "submitted", "warning", "draft"].includes(s)) {
    return "bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25";
  }
  if (["rejected", "revoked", "suspended", "reversed", "failed", "high", "critical", "disabled", "cancelled"].includes(s)) {
    return "bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/25";
  }
  return "bg-muted text-muted-foreground border-border";
}

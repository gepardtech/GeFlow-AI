import Papa from "papaparse";
import jsPDF from "jspdf";
import { supabase } from "@/integrations/supabase/client";

export type ReferralPlanTier = "free" | "monthly" | "yearly" | "lifetime";
export type PaidReferralPlanTier = "monthly" | "yearly" | "lifetime";

export interface LevelRuleTier {
  level: 1 | 2 | 3 | 4 | 5;
  rateBps: number;
  progressionTarget: number | null;
  milestoneLabel: string;
}

export interface ReferralRuleConfig {
  id: string;
  version: string;
  status: "active" | "superseded";
  programEnabled: boolean;
  newApplicationsEnabled?: boolean;
  newAttributionEnabled?: boolean;
  maintenanceMode?: boolean;
  effectiveAt?: string;
  approvalRequired: boolean;
  eligiblePlans: PaidReferralPlanTier[];
  eligibilityExpiryPolicy: "suspend_new_commissions_preserve_history" | "keep_active_grace_period";
  holdingPeriodDays: number;
  maxCustomCodeChangesPerUser: number;
  customCodeMinLength: number;
  customCodeMaxLength: number;
  reservedWords: string[];
  attributionFirstValidWins: boolean;
  attributionLockOnSignup: boolean;
  allowAdminAttributionReassignment: boolean;
  monthlyCommissionStructure: LevelRuleTier[];
  yearlyCommissionStructure: LevelRuleTier[];
  lifetimeCommissionStructure: LevelRuleTier[];
  discounts: {
    monthlyReferralDiscountBps: number;
    yearlyReferralDiscountBps: number;
    lifetimeReferralDiscountBps: number;
    preventDiscountStacking: boolean;
    discountActivationStatus?: {
      monthly: boolean;
      yearly: boolean;
      lifetime: boolean;
    };
    applyOnRenewals?: boolean;
    effectiveAt?: string;
  };
  calculationRules: {
    baseDescription: string;
    excludeTaxes: boolean;
    excludeGatewayFees: boolean;
    excludeRefunds: boolean;
    excludeNonSubscriptionCharges: boolean;
    excludeAddOns: boolean;
    roundingMode: string;
  };
  withdrawals: {
    minAmountCents: number;
    maxAmountCents: number;
    maxRequestsPerCalendarMonth: number;
    processingTargetWorkingDays: number;
    currency: string;
    automaticPayoutEnabled: boolean;
    workingDays?: number[];
    publicHolidays?: string[];
    supportedCurrencies?: string[];
    supportedPayoutRegions?: string[];
    manualProcessingEnabled?: boolean;
    payoutVerificationRequired?: boolean;
  };
  riskRules: {
    blockSelfReferral: boolean;
    holdOnSuspiciousActivity: boolean;
    escalateThresholdScore: number;
  };
  notificationPreferences: Record<string, boolean>;
  changeReason: string;
  createdBy: string;
  updatedByEmail?: string;
  createdAt: string;
}

export interface ReferralWallet {
  id: string;
  userId: string;
  currency: string;
  pendingCents: number;
  availableCents: number;
  reservedCents: number;
  totalEarnedCents: number;
  totalWithdrawnCents: number;
  totalReversedCents: number;
  lastTransactionAt?: string;
  updatedAt: string;
  partnerName?: string;
  partnerEmail?: string;
  partnerPlan?: string;
  reconciled?: boolean;
  discrepancies?: string[];
}

export type ReferralProgramStatusState =
  | "eligible_not_applied"
  | "pending"
  | "approved"
  | "rejected"
  | "suspended"
  | "ineligible";

export interface UserReferralProgramAccessResponse {
  success: boolean;
  userProfile?: {
    userId: string;
    fullName: string;
    email: string;
    username: string;
  };
  subscription: {
    userId: string;
    email: string;
    username: string;
    fullName: string;
    plan: ReferralPlanTier;
    rawPlan: string;
    status: string;
    isPaidEligible: boolean;
  };
  statusState: ReferralProgramStatusState;
  isPlanEligible: boolean;
  eligibility: {
    eligible: boolean;
    canApply: boolean;
    reapplicationAllowed: boolean;
    ineligibleReason: string | null;
    eligiblePlans: PaidReferralPlanTier[];
    programEnabled: boolean;
    maintenanceMode: boolean;
    newApplicationsEnabled: boolean;
    upgradeAvailable: boolean;
    upgradeRoute: string;
  };
  account: {
    id: string;
    userId: string;
    email: string;
    username: string;
    fullName: string;
    subscriptionPlan: ReferralPlanTier;
    subscriptionStatus: string;
    status: "pending" | "active" | "suspended" | "ineligible" | "closed";
    activeCode: string | null;
    referralLink: string | null;
    currentLevel: 1 | 2 | 3 | 4 | 5;
    qualifiedDirectReferrals: number;
    approvedAt?: string;
    suspendedAt?: string;
    suspensionReason?: string;
    ineligibilityReason?: string;
    createdAt: string;
    updatedAt: string;
  } | null;
  latestApplication: {
    id: string;
    userId: string;
    email: string;
    username: string;
    fullName: string;
    subscriptionPlan: ReferralPlanTier;
    subscriptionStatus: string;
    requestedCode?: string;
    motivation?: string;
    agreementAccepted?: boolean;
    agreementAcceptedAt?: string;
    status: "pending" | "approved" | "rejected" | "suspended";
    rejectionReason?: string;
    reviewedAt?: string;
    createdAt: string;
    updatedAt: string;
  } | null;
  applicationHistory: Array<{
    id: string;
    userId: string;
    subscriptionPlan: ReferralPlanTier;
    subscriptionStatus: string;
    requestedCode?: string;
    agreementAccepted?: boolean;
    agreementAcceptedAt?: string;
    status: "pending" | "approved" | "rejected" | "suspended";
    rejectionReason?: string;
    reviewedAt?: string;
    createdAt: string;
    updatedAt: string;
  }>;
  configSummary: {
    version?: string;
    programEnabled: boolean;
    newApplicationsEnabled?: boolean;
    newAttributionEnabled?: boolean;
    maintenanceMode?: boolean;
    effectiveAt?: string;
    approvalRequired: boolean;
    eligiblePlans: PaidReferralPlanTier[];
    eligibilityExpiryPolicy?: string;
    holdingPeriodDays: number;
    attributionFirstValidWins?: boolean;
    attributionLockOnSignup?: boolean;
    calculationRules?: ReferralRuleConfig["calculationRules"];
    withdrawals: ReferralRuleConfig["withdrawals"];
    discounts: ReferralRuleConfig["discounts"];
    planCommissionStructure: LevelRuleTier[] | null;
    allStructures: {
      monthly: LevelRuleTier[];
      yearly: LevelRuleTier[];
      lifetime: LevelRuleTier[];
    };
  } | null;
}

export function formatCents(cents?: number | null, currency = "USD"): string {
  const val = Number(cents || 0) / 100;
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(val);
  } catch {
    return `$${val.toFixed(2)}`;
  }
}

export function formatBps(bps?: number | null): string {
  const num = Number(bps || 0) / 100;
  return `${Number.isInteger(num) ? num.toFixed(0) : num.toFixed(2)}%`;
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatDateOnly(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export async function referralFetch<T = any>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  const user = sessionData?.session?.user;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> | undefined),
  };

  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  } else if (user?.id) {
    headers["x-user-id"] = user.id;
    if (user.email) headers["x-user-email"] = user.email;
  }

  const res = await fetch(url, {
    ...options,
    headers,
  });

  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    const text = await res.text();
    throw new Error(
      `API endpoint ${url} returned unexpected non-JSON response (${res.status}): ${text.slice(0, 120)}`
    );
  }

  const json = await res.json();
  if (!res.ok || json?.success === false) {
    throw new Error(json?.error || json?.message || `Request failed (${res.status})`);
  }
  return json as T;
}

export function exportRowsToCsv(filename: string, rows: Record<string, any>[]) {
  const csv = Papa.unparse(rows.length > 0 ? rows : [{ message: "No records" }]);
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportSummaryToPdf(
  filename: string,
  title: string,
  subtitle: string,
  sections: { heading: string; lines: string[] }[]
) {
  const doc = new jsPDF();
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.text(title, 16, 20);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(90, 90, 100);
  doc.text(subtitle, 16, 27);
  doc.text(`Generated: ${new Date().toISOString()}`, 16, 32);

  let y = 42;
  doc.setTextColor(20, 20, 30);

  for (const sec of sections) {
    if (y > 265) {
      doc.addPage();
      y = 20;
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text(sec.heading, 16, y);
    y += 6;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    for (const line of sec.lines) {
      if (y > 275) {
        doc.addPage();
        y = 20;
      }
      const wrapped = doc.splitTextToSize(line, 178);
      doc.text(wrapped, 16, y);
      y += wrapped.length * 4.5 + 1.5;
    }
    y += 4;
  }

  doc.save(filename.endsWith(".pdf") ? filename : `${filename}.pdf`);
}

/**
 * GeFlow AI — Referral Commission & Rule Configuration Service
 *
 * Authoritative source for:
 * - Three separate direct-referral commission structures (Monthly / Yearly / Lifetime)
 * - Progression thresholds & level 1-5 maximum enforcement
 * - Referral discounts (Monthly existing configured, Yearly 20%, Lifetime 30%)
 * - Withdrawal constraints ($100 min, $500 max, 1/calendar month, 3 working days)
 * - Configuration versioning & safe validation
 */

import crypto from "crypto";
import {
  LevelRuleTier,
  PaidReferralPlanTier,
  ReferralLevelNumber,
  ReferralRuleConfig,
} from "./referralTypes";

export const DEFAULT_MONTHLY_COMMISSION_STRUCTURE: LevelRuleTier[] = [
  { level: 1, rateBps: 200, progressionTarget: 10, milestoneLabel: "Advance to Level 2 at 10 qualified referrals" },
  { level: 2, rateBps: 300, progressionTarget: 15, milestoneLabel: "Advance to Level 3 at 15 qualified referrals" },
  { level: 3, rateBps: 500, progressionTarget: 20, milestoneLabel: "Advance to Level 4 at 20 qualified referrals" },
  { level: 4, rateBps: 700, progressionTarget: 25, milestoneLabel: "Advance to Level 5 at 25 qualified referrals" },
  { level: 5, rateBps: 1000, progressionTarget: 30, milestoneLabel: "30 final milestone (Level 5 max)" },
];

export const DEFAULT_YEARLY_COMMISSION_STRUCTURE: LevelRuleTier[] = [
  { level: 1, rateBps: 300, progressionTarget: 5, milestoneLabel: "Advance to Level 2 at 5 qualified referrals" },
  { level: 2, rateBps: 500, progressionTarget: 10, milestoneLabel: "Advance to Level 3 at 10 qualified referrals" },
  { level: 3, rateBps: 700, progressionTarget: 15, milestoneLabel: "Advance to Level 4 at 15 qualified referrals" },
  { level: 4, rateBps: 1000, progressionTarget: 20, milestoneLabel: "Advance to Level 5 at 20 qualified referrals" },
  { level: 5, rateBps: 1500, progressionTarget: null, milestoneLabel: "Final level (Level 5 max)" },
];

export const DEFAULT_LIFETIME_COMMISSION_STRUCTURE: LevelRuleTier[] = [
  { level: 1, rateBps: 300, progressionTarget: 5, milestoneLabel: "Advance to Level 2 at 5 qualified referrals" },
  { level: 2, rateBps: 500, progressionTarget: 10, milestoneLabel: "Advance to Level 3 at 10 qualified referrals" },
  { level: 3, rateBps: 700, progressionTarget: 15, milestoneLabel: "Advance to Level 4 at 15 qualified referrals" },
  { level: 4, rateBps: 1000, progressionTarget: 20, milestoneLabel: "Advance to Level 5 at 20 qualified referrals" },
  { level: 5, rateBps: 1500, progressionTarget: null, milestoneLabel: "Final level (Level 5 max)" },
];

export const DEFAULT_RESERVED_CODES = [
  "ADMIN",
  "GEFLOW",
  "GEFLOWAI",
  "SYSTEM",
  "ROOT",
  "SUPPORT",
  "BILLING",
  "STAFF",
  "MODERATOR",
  "OFFICIAL",
  "API",
  "LOGIN",
  "SIGNUP",
  "CHECKOUT",
  "DASHBOARD",
  "NULL",
  "UNDEFINED",
  "TEST",
  "FREE",
  "PROMO",
  "DISCOUNT",
];

export function createCanonicalDefaultConfig(): ReferralRuleConfig {
  const now = "2026-11-14T00:00:00.000Z";
  return {
    id: "ref_cfg_v1_canonical",
    version: "1.0.0",
    status: "active",
    programEnabled: true,
    newApplicationsEnabled: true,
    newAttributionEnabled: true,
    maintenanceMode: false,
    effectiveAt: now,
    approvalRequired: true,
    eligiblePlans: ["monthly", "yearly", "lifetime"],
    eligibilityExpiryPolicy: "suspend_new_commissions_preserve_history",
    holdingPeriodDays: 7,
    maxCustomCodeChangesPerUser: 5,
    customCodeMinLength: 4,
    customCodeMaxLength: 20,
    reservedWords: [...DEFAULT_RESERVED_CODES],
    attributionFirstValidWins: true,
    attributionLockOnSignup: true,
    allowAdminAttributionReassignment: true,
    monthlyCommissionStructure: DEFAULT_MONTHLY_COMMISSION_STRUCTURE.map((t) => ({ ...t })),
    yearlyCommissionStructure: DEFAULT_YEARLY_COMMISSION_STRUCTURE.map((t) => ({ ...t })),
    lifetimeCommissionStructure: DEFAULT_LIFETIME_COMMISSION_STRUCTURE.map((t) => ({ ...t })),
    discounts: {
      // Existing configured Monthly discount defaults to 10% (1000 bps) when not overridden by active monthly coupon config
      monthlyReferralDiscountBps: 1000,
      yearlyReferralDiscountBps: 2000, // 20%
      lifetimeReferralDiscountBps: 3000, // 30%
      preventDiscountStacking: true,
      discountActivationStatus: {
        monthly: true,
        yearly: true,
        lifetime: true,
      },
      applyOnRenewals: false,
      effectiveAt: now,
    },
    calculationRules: {
      baseDescription: "Verified paid subscription amount after discounts",
      excludeTaxes: true,
      excludeGatewayFees: true,
      excludeRefunds: true,
      excludeNonSubscriptionCharges: true,
      excludeAddOns: true,
      roundingMode: "HALF_UP_MINOR_UNIT",
    },
    withdrawals: {
      minAmountCents: 10000, // $100.00
      maxAmountCents: 50000, // $500.00
      maxRequestsPerCalendarMonth: 1,
      processingTargetWorkingDays: 3,
      currency: "USD",
      automaticPayoutEnabled: false,
      workingDays: [1, 2, 3, 4, 5],
      publicHolidays: [],
      supportedCurrencies: ["USD"],
      supportedPayoutRegions: ["United States", "United Kingdom", "European Union", "Canada", "Australia", "Global Bank / Wise / PayPal"],
      manualProcessingEnabled: true,
      payoutVerificationRequired: true,
    },
    riskRules: {
      blockSelfReferral: true,
      holdOnSuspiciousActivity: true,
      escalateThresholdScore: 70,
    },
    notificationPreferences: {
      applicationReceived: true,
      applicationApproved: true,
      applicationRejected: true,
      commissionPending: true,
      commissionAvailable: true,
      withdrawalRequested: true,
      withdrawalProcessing: true,
      withdrawalPaid: true,
      withdrawalFailed: true,
    },
    changeReason: "Canonical GeFlow AI Direct-Referral Commission Configuration v1.0.0",
    createdBy: "system",
    updatedByEmail: "system@geflowai.com",
    createdAt: now,
  };
}

export function getStructureForPlan(
  config: ReferralRuleConfig,
  plan: PaidReferralPlanTier
): LevelRuleTier[] {
  if (plan === "monthly") return config.monthlyCommissionStructure;
  if (plan === "yearly") return config.yearlyCommissionStructure;
  return config.lifetimeCommissionStructure;
}

/**
 * Deterministic level computation based strictly on cumulative qualified direct referrals.
 *
 * Monthly:
 * - 0..9   => Level 1 (2%, target 10)
 * - 10..14 => Level 2 (3%, target 15)
 * - 15..19 => Level 3 (5%, target 20)
 * - 20..24 => Level 4 (7%, target 25)
 * - 25+    => Level 5 (10%, target 30 final milestone; capped at Level 5)
 *
 * Yearly & Lifetime:
 * - 0..4   => Level 1 (3%, target 5)
 * - 5..9   => Level 2 (5%, target 10)
 * - 10..14 => Level 3 (7%, target 15)
 * - 15..19 => Level 4 (10%, target 20)
 * - 20+    => Level 5 (15%, Final level; capped at Level 5)
 */
export function computeLevelForQualifiedCount(
  config: ReferralRuleConfig,
  plan: PaidReferralPlanTier,
  qualifiedDirectReferrals: number
): ReferralLevelNumber {
  const count = Math.max(0, Math.trunc(qualifiedDirectReferrals));
  const table = [...getStructureForPlan(config, plan)].sort((a, b) => a.level - b.level);

  let currentLevel: ReferralLevelNumber = 1;
  for (let i = 0; i < table.length - 1; i++) {
    const tier = table[i];
    const nextTier = table[i + 1];
    if (tier.progressionTarget !== null && count >= tier.progressionTarget) {
      currentLevel = nextTier.level;
    } else {
      break;
    }
  }
  return Math.min(5, Math.max(1, currentLevel)) as ReferralLevelNumber;
}

export function getRateBpsForPlanAndLevel(
  config: ReferralRuleConfig,
  plan: PaidReferralPlanTier,
  level: ReferralLevelNumber
): number {
  const clampedLevel = Math.min(5, Math.max(1, Math.trunc(level))) as ReferralLevelNumber;
  const table = getStructureForPlan(config, plan);
  const entry = table.find((t) => t.level === clampedLevel) || table[0];
  return entry ? entry.rateBps : 0;
}

export function validateConfigUpdate(candidate: Partial<ReferralRuleConfig>): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (candidate.eligiblePlans !== undefined) {
    if (!Array.isArray(candidate.eligiblePlans) || candidate.eligiblePlans.length === 0) {
      errors.push("At least one paid subscription plan must remain eligible.");
    } else if ((candidate.eligiblePlans as string[]).some((p) => String(p).toLowerCase() === "free")) {
      errors.push("Free plan users are permanently ineligible and cannot be added to eligiblePlans.");
    } else {
      const invalid = (candidate.eligiblePlans as string[]).filter(
        (p) => !["monthly", "yearly", "lifetime"].includes(p)
      );
      if (invalid.length > 0) {
        errors.push(`Unsupported eligible plan(s): ${invalid.join(", ")}.`);
      }
    }
  }

  if (candidate.customCodeMinLength !== undefined && (candidate.customCodeMinLength < 3 || candidate.customCodeMinLength > 16)) {
    errors.push("Custom code minimum length must be between 3 and 16 characters.");
  }
  if (candidate.customCodeMaxLength !== undefined && (candidate.customCodeMaxLength < 4 || candidate.customCodeMaxLength > 32)) {
    errors.push("Custom code maximum length must be between 4 and 32 characters.");
  }
  if (
    candidate.customCodeMinLength !== undefined &&
    candidate.customCodeMaxLength !== undefined &&
    candidate.customCodeMinLength > candidate.customCodeMaxLength
  ) {
    errors.push("Custom code minimum length cannot exceed maximum length.");
  }
  if (
    candidate.maxCustomCodeChangesPerUser !== undefined &&
    (!Number.isInteger(candidate.maxCustomCodeChangesPerUser) ||
      candidate.maxCustomCodeChangesPerUser < 0 ||
      candidate.maxCustomCodeChangesPerUser > 50)
  ) {
    errors.push("Max custom code changes per user must be an integer between 0 and 50.");
  }

  const checkTable = (name: string, rows?: LevelRuleTier[]) => {
    if (!rows) return;
    if (!Array.isArray(rows) || rows.length !== 5) {
      errors.push(`${name} must define exactly 5 levels (Level 1 through Level 5).`);
      return;
    }
    for (let i = 0; i < 5; i++) {
      const r = rows[i];
      if (r.level !== i + 1) {
        errors.push(`${name} row ${i + 1} has mismatched level ${r.level}.`);
      }
      if (!Number.isInteger(r.rateBps) || r.rateBps <= 0 || r.rateBps > 5000) {
        errors.push(`${name} Level ${r.level} rateBps must be between 1 and 5000 (0.01%–50%).`);
      }
      if (r.level < 5 && (r.progressionTarget === null || !Number.isInteger(r.progressionTarget) || r.progressionTarget <= 0)) {
        errors.push(`${name} Level ${r.level} must define a positive progression target.`);
      }
      if (i > 0 && r.progressionTarget !== null && rows[i - 1].progressionTarget !== null) {
        if (r.progressionTarget <= (rows[i - 1].progressionTarget as number)) {
          errors.push(`${name} Level ${r.level} progression target must exceed previous level.`);
        }
      }
    }
  };

  checkTable("Monthly Commission Structure", candidate.monthlyCommissionStructure);
  checkTable("Yearly Commission Structure", candidate.yearlyCommissionStructure);
  checkTable("Lifetime Commission Structure", candidate.lifetimeCommissionStructure);

  if (candidate.discounts) {
    const d = candidate.discounts;
    if (d.monthlyReferralDiscountBps < 0 || d.monthlyReferralDiscountBps > 9000) {
      errors.push("Monthly referral discount must be between 0% and 90%.");
    }
    if (d.yearlyReferralDiscountBps < 0 || d.yearlyReferralDiscountBps > 9000) {
      errors.push("Yearly referral discount must be between 0% and 90%.");
    }
    if (d.lifetimeReferralDiscountBps < 0 || d.lifetimeReferralDiscountBps > 9000) {
      errors.push("Lifetime referral discount must be between 0% and 90%.");
    }
  }

  if (candidate.withdrawals) {
    const w = candidate.withdrawals;
    if (w.minAmountCents < 100 || w.minAmountCents > w.maxAmountCents) {
      errors.push("Minimum withdrawal must be >= $1.00 and <= maximum withdrawal.");
    }
    if (w.maxRequestsPerCalendarMonth < 1) {
      errors.push("Max requests per calendar month must be at least 1.");
    }
    if (w.processingTargetWorkingDays < 1) {
      errors.push("Processing target working days must be at least 1.");
    }
    if (w.workingDays !== undefined && (!Array.isArray(w.workingDays) || w.workingDays.length === 0)) {
      errors.push("At least one business working day must be selected.");
    }
    if (w.supportedCurrencies !== undefined && (!Array.isArray(w.supportedCurrencies) || w.supportedCurrencies.length === 0)) {
      errors.push("At least one supported withdrawal currency is required.");
    }
  }

  if (candidate.holdingPeriodDays !== undefined && (candidate.holdingPeriodDays < 0 || candidate.holdingPeriodDays > 90)) {
    errors.push("Holding period days must be between 0 and 90.");
  }

  if (
    candidate.riskRules?.escalateThresholdScore !== undefined &&
    (candidate.riskRules.escalateThresholdScore < 1 || candidate.riskRules.escalateThresholdScore > 100)
  ) {
    errors.push("Risk escalation threshold score must be between 1 and 100.");
  }

  return { valid: errors.length === 0, errors };
}

export function bumpPatchVersion(version: string): string {
  const parts = String(version || "1.0.0").split(".").map((n) => parseInt(n, 10) || 0);
  return `${parts[0] || 1}.${parts[1] || 0}.${(parts[2] || 0) + 1}`;
}

export function createConfigVersionRecord(
  base: ReferralRuleConfig,
  patch: Partial<ReferralRuleConfig>,
  actorId: string,
  reason: string,
  actorEmail?: string
): ReferralRuleConfig {
  const now = new Date().toISOString();
  return {
    ...base,
    ...patch,
    discounts: {
      ...base.discounts,
      ...(patch.discounts || {}),
      discountActivationStatus: {
        ...(base.discounts.discountActivationStatus || { monthly: true, yearly: true, lifetime: true }),
        ...(patch.discounts?.discountActivationStatus || {}),
      },
    },
    calculationRules: { ...base.calculationRules, ...(patch.calculationRules || {}) },
    withdrawals: { ...base.withdrawals, ...(patch.withdrawals || {}) },
    riskRules: { ...base.riskRules, ...(patch.riskRules || {}) },
    notificationPreferences: { ...base.notificationPreferences, ...(patch.notificationPreferences || {}) },
    id: `ref_cfg_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
    version: bumpPatchVersion(base.version),
    status: "active",
    changeReason: reason,
    createdBy: actorId,
    updatedByEmail: actorEmail || base.updatedByEmail,
    effectiveAt: patch.effectiveAt || now,
    createdAt: now,
  };
}

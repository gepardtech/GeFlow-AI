/**
 * GeFlow AI — Referral Commission Policy, Discount Rules & Promo/Credit Ledger Service
 *
 * Implements:
 * - Part 4 & 5: Independent Monthly / Yearly / Lifetime 5-Level Commission Policy Engine
 *   with immutable versioning, zero cross-plan leakage, and Level 6 prevention.
 * - Part 6: Plan-Specific Referral Discount Engine (Yearly 20%, Lifetime 30%, Monthly configurable, Free 0%).
 * - Part 9: Isolated Promotional Tokens & Subscription Credits Ledger Operations.
 */

import crypto from "crypto";
import { referralStorage } from "./referralStorage";
import {
  LevelTierConfig,
  PaidPlanType,
  PlanCommissionStructurePolicy,
  ReferralDiscountRule,
  ReferralLevelNumber,
  ReferralPolicyVersion,
  SubscriptionPlanType,
} from "./referralTypes";
import { calculatePercentageCents, fromCents, toCents } from "./referralMath";

export interface CheckoutDiscountValidationInput {
  planType: SubscriptionPlanType;
  grossAmountCents: number;
  referralCode?: string;
  referredUserId?: string;
  isRenewal?: boolean;
  hasPromoCoupon?: boolean;
}

export interface CheckoutDiscountValidationResult {
  eligible: boolean;
  planType: SubscriptionPlanType;
  referralCode?: string;
  referrerUserId?: string;
  discountPercent: number;
  grossAmountCents: number;
  discountCents: number;
  netPostDiscountCents: number;
  grossAmount: number;
  discountAmount: number;
  netPostDiscountAmount: number;
  reason: string;
}

export class ReferralPolicyService {
  /**
   * Validates that a single paid plan structure strictly obeys the 5-level ceiling & boundaries.
   */
  public validatePlanStructure(
    planType: PaidPlanType,
    structure: PlanCommissionStructurePolicy
  ): { valid: boolean; errors: string[] } {
    const errors: string[] = [];

    if (!structure || typeof structure !== "object") {
      return { valid: false, errors: [`Missing structure for plan '${planType}'.`] };
    }
    if (structure.planType !== planType) {
      errors.push(`Plan mismatch: expected '${planType}', received '${structure.planType}'.`);
    }
    if (!Array.isArray(structure.levels)) {
      errors.push(`Levels for '${planType}' must be an array of exact length 5.`);
      return { valid: false, errors };
    }
    if (structure.levels.length > 5) {
      errors.push(
        `Commission structure for '${planType}' cannot exceed 5 levels. Level 6 is strictly prohibited.`
      );
    }
    if (structure.levels.length !== 5) {
      errors.push(`Commission structure for '${planType}' must contain exactly 5 levels (L1–L5).`);
      return { valid: false, errors };
    }

    let prevMin = -1;
    for (let idx = 0; idx < 5; idx++) {
      const expectedLevel = (idx + 1) as ReferralLevelNumber;
      const tier = structure.levels[idx];
      if (!tier) {
        errors.push(`Missing Level ${expectedLevel} tier for plan '${planType}'.`);
        continue;
      }
      if (Number(tier.level) !== expectedLevel) {
        errors.push(`Expected level ${expectedLevel} at position ${idx + 1} for plan '${planType}'.`);
      }
      if (typeof tier.ratePercent !== "number" || !Number.isFinite(tier.ratePercent)) {
        errors.push(`Invalid ratePercent at ${planType} Level ${expectedLevel}.`);
      } else if (tier.ratePercent < 0 || tier.ratePercent > 100) {
        errors.push(`ratePercent for ${planType} Level ${expectedLevel} must be between 0 and 100.`);
      }

      if (
        typeof tier.minQualifiedReferrals !== "number" ||
        !Number.isFinite(tier.minQualifiedReferrals) ||
        tier.minQualifiedReferrals < 0
      ) {
        errors.push(`minQualifiedReferrals for ${planType} Level ${expectedLevel} must be >= 0.`);
      } else if (tier.minQualifiedReferrals < prevMin) {
        errors.push(
          `minQualifiedReferrals for ${planType} Level ${expectedLevel} (${tier.minQualifiedReferrals}) cannot be less than previous level (${prevMin}).`
        );
      } else {
        prevMin = tier.minQualifiedReferrals;
      }

      if (typeof tier.targetToAdvance !== "number" || tier.targetToAdvance < 0) {
        errors.push(`targetToAdvance for ${planType} Level ${expectedLevel} must be >= 0.`);
      }

      if (expectedLevel === 5 && !tier.isFinalLevel) {
        errors.push(`Level 5 for '${planType}' must have isFinalLevel = true.`);
      }
      if (expectedLevel < 5 && tier.isFinalLevel) {
        errors.push(`Only Level 5 can be marked isFinalLevel for '${planType}'.`);
      }
    }

    return { valid: errors.length === 0, errors };
  }

  /**
   * Resolves the applicable level & rate for a referrer's plan and qualified referral count.
   * Respects active manual overrides without overwriting them.
   */
  public resolveTierForCount(
    planType: PaidPlanType,
    qualifiedCount: number,
    policy: ReferralPolicyVersion = referralStorage.getActivePolicy(),
    manualOverrideLevel?: ReferralLevelNumber
  ): {
    level: ReferralLevelNumber;
    ratePercent: number;
    tier: LevelTierConfig;
    nextLevelTarget: number | null;
    remainingToNextLevel: number;
    finalMilestoneReached: boolean;
  } {
    const structure = policy.structures[planType];
    const safeCount = Math.max(0, Math.floor(Number(qualifiedCount) || 0));

    let computedLevel: ReferralLevelNumber = 1;
    for (const t of structure.levels) {
      if (t.enabled && safeCount >= t.minQualifiedReferrals) {
        computedLevel = t.level;
      }
    }

    const effectiveLevel = manualOverrideLevel || computedLevel;
    const tier =
      structure.levels.find((l) => l.level === effectiveLevel) || structure.levels[0];

    const milestoneTarget = tier.finalMilestoneTarget || tier.targetToAdvance;
    const finalMilestoneReached =
      effectiveLevel === 5 && milestoneTarget > 0 ? safeCount >= milestoneTarget : false;

    const nextTier = structure.levels.find((l) => l.level === effectiveLevel + 1);
    const nextLevelTarget = nextTier
      ? nextTier.minQualifiedReferrals
      : tier.isFinalLevel && tier.finalMilestoneTarget && safeCount < tier.finalMilestoneTarget
      ? tier.finalMilestoneTarget
      : null;

    const remainingToNextLevel =
      nextLevelTarget !== null ? Math.max(0, nextLevelTarget - safeCount) : 0;

    return {
      level: effectiveLevel,
      ratePercent: tier.enabled ? tier.ratePercent : 0,
      tier,
      nextLevelTarget,
      remainingToNextLevel,
      finalMilestoneReached,
    };
  }

  /**
   * Updates ONLY ONE plan's commission structure (Monthly, Yearly, OR Lifetime)
   * by cloning the active policy into a new immutable version.
   * Guarantees zero cross-plan mutation.
   */
  public updateSinglePlanStructure(params: {
    planType: PaidPlanType;
    levels: LevelTierConfig[];
    enabled?: boolean;
    changeReason: string;
    actorId: string;
    holdingPeriodDays?: number;
    activateImmediately?: boolean;
  }): ReferralPolicyVersion {
    if (!params.changeReason || params.changeReason.trim().length < 3) {
      throw new Error("A changeReason of at least 3 characters is required when updating commission policies.");
    }
    if (!["monthly", "yearly", "lifetime"].includes(params.planType)) {
      throw new Error(`Invalid commission structure planType: '${params.planType}'.`);
    }
    if (Array.isArray(params.levels) && params.levels.length > 5) {
      throw new Error("Level 6 is prohibited. Plan structures must have strictly 5 levels (L1-L5).");
    }

    const now = new Date().toISOString();
    const current = referralStorage.getActivePolicy();
    const nextStructure: PlanCommissionStructurePolicy = {
      planType: params.planType,
      enabled: params.enabled !== undefined ? Boolean(params.enabled) : current.structures[params.planType].enabled,
      levels: params.levels.map((l, idx) => ({
        ...l,
        level: (l.level || idx + 1) as ReferralLevelNumber,
        isFinalLevel: (l.level || idx + 1) === 5,
        updatedAt: now,
        updatedBy: params.actorId,
      })) as [LevelTierConfig, LevelTierConfig, LevelTierConfig, LevelTierConfig, LevelTierConfig],
      updatedAt: now,
      updatedBy: params.actorId,
    };

    const validation = this.validatePlanStructure(params.planType, nextStructure);
    if (!validation.valid) {
      throw new Error(validation.errors.join(" "));
    }

    // Clone other two plan structures deeply so they remain strictly untouched
    const newVersionId = `pol_v${Date.now()}_${crypto.randomBytes(2).toString("hex")}`;
    const verMatch = /^(\d+)\.(\d+)\.(\d+)$/.exec(current.version);
    const nextSemver = verMatch
      ? `${verMatch[1]}.${Number(verMatch[2]) + 1}.0`
      : `2.${referralStorage.getAllPolicies().length + 1}.0`;

    const activate = params.activateImmediately !== false;
    const newPolicy: ReferralPolicyVersion = {
      id: newVersionId,
      version: nextSemver,
      status: activate ? "active" : "draft",
      holdingPeriodDays:
        params.holdingPeriodDays !== undefined
          ? Math.max(0, Math.min(90, Math.round(params.holdingPeriodDays)))
          : current.holdingPeriodDays,
      changeReason: params.changeReason.trim(),
      createdBy: params.actorId,
      approvedBy: activate ? params.actorId : null,
      effectiveAt: activate ? now : null,
      structures: {
        monthly: JSON.parse(JSON.stringify(current.structures.monthly)),
        yearly: JSON.parse(JSON.stringify(current.structures.yearly)),
        lifetime: JSON.parse(JSON.stringify(current.structures.lifetime)),
        [params.planType]: nextStructure,
      },
      createdAt: now,
      updatedAt: now,
    };

    referralStorage.savePolicy(newPolicy);

    referralStorage.recordAuditLog({
      id: `audit_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      actorId: params.actorId,
      actorType: "admin",
      action: "commission_policy_version_created",
      targetType: "commission_policy",
      targetId: newPolicy.id,
      previousValues: { version: current.version, planType: params.planType },
      newValues: {
        version: newPolicy.version,
        planType: params.planType,
        status: newPolicy.status,
        levels: nextStructure.levels.map((l) => ({
          level: l.level,
          ratePercent: l.ratePercent,
          minQualifiedReferrals: l.minQualifiedReferrals,
          targetToAdvance: l.targetToAdvance,
        })),
      },
      reason: params.changeReason,
      timestamp: now,
    });

    return newPolicy;
  }

  /**
   * Activates a specific existing draft or historical policy version (supports policy rollback).
   */
  public activatePolicyVersion(policyId: string, actorId: string, reason: string): ReferralPolicyVersion {
    const target = referralStorage.getPolicyById(policyId);
    if (!target) {
      throw new Error(`Policy version '${policyId}' not found.`);
    }
    const previous = referralStorage.getActivePolicy();
    const now = new Date().toISOString();

    const updated: ReferralPolicyVersion = {
      ...target,
      status: "active",
      approvedBy: actorId,
      effectiveAt: now,
      updatedAt: now,
    };
    referralStorage.savePolicy(updated);

    referralStorage.recordAuditLog({
      id: `audit_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      actorId,
      actorType: "admin",
      action: "commission_policy_activated",
      targetType: "commission_policy",
      targetId: updated.id,
      previousValues: { policyId: previous.id, version: previous.version },
      newValues: { policyId: updated.id, version: updated.version },
      reason: reason || "Admin policy activation",
      timestamp: now,
    });

    return updated;
  }

  // ==========================================
  // DISCOUNT RULES & CHECKOUT VALIDATION (PART 6)
  // ==========================================
  public updateDiscountRule(
    planType: SubscriptionPlanType,
    updates: Partial<ReferralDiscountRule>,
    actorId: string,
    reason?: string
  ): ReferralDiscountRule {
    if (planType === "free") {
      throw new Error("Free plan referral discount is permanently disabled and locked at 0%.");
    }
    const existing = referralStorage.getDiscountRules()[planType];
    const nextPercent =
      updates.discountPercent !== undefined ? Number(updates.discountPercent) : existing.discountPercent;
    if (!Number.isFinite(nextPercent) || nextPercent < 0 || nextPercent > 90) {
      throw new Error("Discount percentage must be between 0% and 90%.");
    }

    const updated: ReferralDiscountRule = {
      ...existing,
      ...updates,
      planType,
      discountPercent: nextPercent,
      updatedAt: new Date().toISOString(),
      updatedBy: actorId,
    };
    referralStorage.saveDiscountRule(updated);

    referralStorage.recordAuditLog({
      id: `audit_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      actorId,
      actorType: "admin",
      action: "discount_rule_updated",
      targetType: "discount_rule",
      targetId: planType,
      previousValues: { enabled: existing.enabled, discountPercent: existing.discountPercent },
      newValues: { enabled: updated.enabled, discountPercent: updated.discountPercent },
      reason: reason || `Updated ${planType} referral discount rule`,
      timestamp: new Date().toISOString(),
    });

    return updated;
  }

  /**
   * Backend authoritative validation of referral discount at checkout (Part 6).
   * Yearly default: 20%, Lifetime default: 30%, Monthly: configurable, Free: 0%.
   * Prevents self-referral discount abuse & respects stacking/eligibility rules.
   */
  public validateCheckoutDiscount(
    input: CheckoutDiscountValidationInput
  ): CheckoutDiscountValidationResult {
    const planType = input.planType;
    const grossCents = Math.max(0, Math.round(input.grossAmountCents || 0));
    const settings = referralStorage.getSettings();
    const rule = referralStorage.getDiscountRules()[planType];

    const zeroResult = (reason: string): CheckoutDiscountValidationResult => ({
      eligible: false,
      planType,
      referralCode: input.referralCode,
      discountPercent: 0,
      grossAmountCents: grossCents,
      discountCents: 0,
      netPostDiscountCents: grossCents,
      grossAmount: fromCents(grossCents),
      discountAmount: 0,
      netPostDiscountAmount: fromCents(grossCents),
      reason,
    });

    if (!settings.programEnabled) {
      return zeroResult("Referral program is currently disabled.");
    }
    if (planType === "free") {
      return zeroResult("Free plan does not carry a referral discount.");
    }
    if (!rule || !rule.enabled || rule.discountPercent <= 0) {
      return zeroResult(`Referral discount is not enabled for ${planType} plan.`);
    }

    const nowMs = Date.now();
    if (rule.validFrom && nowMs < new Date(rule.validFrom).getTime()) {
      return zeroResult("Referral discount window has not started yet.");
    }
    if (rule.validUntil && nowMs > new Date(rule.validUntil).getTime()) {
      return zeroResult("Referral discount window has expired.");
    }
    if (input.isRenewal && !rule.renewalEligible) {
      return zeroResult("Referral discount applies only to eligible new subscriptions, not renewals.");
    }
    if (input.hasPromoCoupon && !rule.allowStacking && !rule.promoCodeCompatible) {
      return zeroResult("Referral discount cannot be stacked with another promo coupon.");
    }

    // Resolve referrer either by user's locked attribution or by provided referral code
    let resolvedCode = input.referralCode?.trim().toUpperCase();
    let referrerUserId: string | undefined;

    if (input.referredUserId) {
      const existingAttr = referralStorage.getAttribution(input.referredUserId);
      if (existingAttr && existingAttr.attributionStatus !== "rejected") {
        referrerUserId = existingAttr.referrerUserId;
        resolvedCode = existingAttr.referralCode;
        if (existingAttr.qualifyingPaymentId && rule.newCustomerOnly) {
          return zeroResult("Customer already redeemed a first-purchase referral benefit.");
        }
      }
    }

    if (!referrerUserId && resolvedCode) {
      const codeRec = referralStorage.getCodeRecord(resolvedCode);
      if (!codeRec || !codeRec.isActive) {
        return zeroResult("Provided referral code is invalid or inactive.");
      }
      referrerUserId = codeRec.userId;
    }

    if (!referrerUserId) {
      return zeroResult("No valid referral attribution or referral code provided.");
    }

    if (input.referredUserId && referrerUserId === input.referredUserId) {
      return zeroResult("Self-referral discount is strictly prohibited.");
    }

    const referrerAcc = referralStorage.getAccountByUserId(referrerUserId);
    if (!referrerAcc || referrerAcc.accessStatus !== "approved" || !referrerAcc.isEligible) {
      return zeroResult("Referrer account is not currently approved or eligible.");
    }

    const discountCents = calculatePercentageCents(
      grossCents,
      rule.discountPercent,
      settings.roundingRule
    );
    const netPostDiscountCents = Math.max(0, grossCents - discountCents);

    return {
      eligible: true,
      planType,
      referralCode: resolvedCode,
      referrerUserId,
      discountPercent: rule.discountPercent,
      grossAmountCents: grossCents,
      discountCents,
      netPostDiscountCents,
      grossAmount: fromCents(grossCents),
      discountAmount: fromCents(discountCents),
      netPostDiscountAmount: fromCents(netPostDiscountCents),
      reason: `Verified ${rule.discountPercent}% referral discount for ${planType} plan.`,
    };
  }

  // ==========================================
  // ISOLATED PROMOTIONAL TOKENS & SUBSCRIPTION CREDITS (PART 9)
  // Never mixed with cashable Referral Commission Wallet
  // ==========================================
  public grantPromotionalTokens(params: {
    userId: string;
    tokens: number;
    description: string;
    actorId: string;
    idempotencyKey?: string;
  }) {
    const tokens = Math.round(Number(params.tokens) || 0);
    if (tokens <= 0) throw new Error("Promotional token grant amount must be positive.");
    const wallet = referralStorage.getWallet(params.userId);
    const idem = params.idempotencyKey || `promo_grant_${params.userId}_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`;
    const res = referralStorage.appendLedgerEntry({
      id: `led_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      walletId: wallet.id,
      userId: params.userId,
      walletType: "promotional_tokens",
      entryType: "promo_token_credit",
      direction: "credit",
      amountCents: 0, // Non-cashable! Never enters cents cashable balance
      amount: tokens,
      currency: "TOKENS",
      relatedPaymentId: null,
      description: params.description || "Promotional tokens credit (non-cashable)",
      actorSource: params.actorId,
      idempotencyKey: idem,
      createdAt: new Date().toISOString(),
    });
    const updated = referralStorage.reconcileWalletProjection(params.userId);
    return { created: res.created, entry: res.entry, wallet: updated };
  }

  public redeemPromotionalTokens(params: {
    userId: string;
    tokens: number;
    description: string;
    idempotencyKey?: string;
  }) {
    const tokens = Math.round(Number(params.tokens) || 0);
    if (tokens <= 0) throw new Error("Promotional token redeem amount must be positive.");
    const wallet = referralStorage.reconcileWalletProjection(params.userId);
    if (wallet.promoTokensBalance < tokens) {
      throw new Error(`Insufficient promotional tokens. Available: ${wallet.promoTokensBalance}, requested: ${tokens}.`);
    }
    const idem = params.idempotencyKey || `promo_spend_${params.userId}_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`;
    const res = referralStorage.appendLedgerEntry({
      id: `led_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      walletId: wallet.id,
      userId: params.userId,
      walletType: "promotional_tokens",
      entryType: "promo_token_debit",
      direction: "debit",
      amountCents: 0,
      amount: tokens,
      currency: "TOKENS",
      relatedPaymentId: null,
      description: params.description || "Promotional tokens redeemed inside GeFlow AI",
      actorSource: params.userId,
      idempotencyKey: idem,
      createdAt: new Date().toISOString(),
    });
    const updated = referralStorage.reconcileWalletProjection(params.userId);
    return { created: res.created, entry: res.entry, wallet: updated };
  }

  public grantSubscriptionCredits(params: {
    userId: string;
    amountDollars: number;
    description: string;
    actorId: string;
    idempotencyKey?: string;
  }) {
    const amountCents = toCents(params.amountDollars);
    if (amountCents <= 0) throw new Error("Subscription credit grant must be greater than $0.");
    const wallet = referralStorage.getWallet(params.userId);
    const idem = params.idempotencyKey || `sub_grant_${params.userId}_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`;
    const res = referralStorage.appendLedgerEntry({
      id: `led_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      walletId: wallet.id,
      userId: params.userId,
      walletType: "subscription_credits",
      entryType: "subscription_credit_grant",
      direction: "credit",
      amountCents,
      amount: fromCents(amountCents),
      currency: "USD",
      relatedPaymentId: null,
      description: params.description || "Non-withdrawable subscription credit grant",
      actorSource: params.actorId,
      idempotencyKey: idem,
      createdAt: new Date().toISOString(),
    });
    const updated = referralStorage.reconcileWalletProjection(params.userId);
    return { created: res.created, entry: res.entry, wallet: updated };
  }
}

export const referralPolicyService = new ReferralPolicyService();

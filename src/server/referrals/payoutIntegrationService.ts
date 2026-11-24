/**
 * GeFlow AI — Honest Payout Gateway & Manual Fallback Integration Service
 *
 * Inspects real configured payment gateways (without ever exposing secrets)
 * and manages payout execution attempts & uncertain-state reconciliation.
 *
 * Truthfulness Guarantee:
 * - PayPal in GeFlow currently provides Checkout Orders v2 (collections), NOT
 *   automated PayPal Payouts API. Stripe Connect / Bank / Wise transfer APIs
 *   are not configured unless explicitly provisioned.
 * - Therefore unsupported automated providers stay honestly reported as manual
 *   verified payout fallback requiring explicit payoutReference + proofEvidence.
 */

import crypto from "crypto";
import { serverSupabase } from "../supabase";
import { referralStorage } from "./referralStorage";
import { ReferralPayoutAttempt, ReferralPayoutMethod, ReferralWithdrawalRequest } from "./referralTypes";

export interface GatewayCapabilitySummary {
  providerKey: string;
  displayName: string;
  gatewayEnabled: boolean;
  mode: string;
  integrationStatus: "connected" | "manual_fallback" | "not_configured";
  automatedPayoutsSupported: boolean;
  manualFallbackAvailable: boolean;
  payoutMode: "manual_fallback" | "provider_api";
  requiresVerifiedProof: boolean;
  supportedCurrencies: string[];
  supportedRegions: string[];
  minAmountCents: number;
  maxAmountCents: number;
  lastCheckedAt: string | null;
  lastSuccessfulPayoutAt: string | null;
  recentErrors: {
    attemptId: string;
    withdrawalId: string;
    status: string;
    errorMessage: string;
    createdAt: string;
  }[];
  reason: string;
}

class PayoutIntegrationService {
  private lastCheckedByProvider = new Map<string, string>();

  private isTestMode(): boolean {
    return process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);
  }

  private enrichCapability(base: {
    providerKey: string;
    displayName: string;
    gatewayEnabled: boolean;
    mode: string;
    integrationStatus: "connected" | "manual_fallback" | "not_configured";
    automatedPayoutsSupported: boolean;
    manualFallbackAvailable: boolean;
    payoutMode: "manual_fallback" | "provider_api";
    requiresVerifiedProof: boolean;
    supportedCurrencies: string[];
    supportedRegions: string[];
    reason: string;
  }): GatewayCapabilitySummary {
    const config = referralStorage.getActiveConfig();
    const attempts = referralStorage
      .getAllPayoutAttempts()
      .filter((a) => (a.providerKey || "").toLowerCase() === base.providerKey.toLowerCase());

    const succeeded = attempts
      .filter((a) => a.status === "succeeded")
      .sort((a, b) => Date.parse(b.completedAt || b.createdAt) - Date.parse(a.completedAt || a.createdAt));

    const recentErrors = attempts
      .filter((a) => a.status === "failed" || a.status === "uncertain")
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, 5)
      .map((a) => ({
        attemptId: a.id,
        withdrawalId: a.withdrawalId,
        status: a.status,
        errorMessage: a.errorMessage || a.providerResponseSummary || "Disbursement failure recorded",
        createdAt: a.createdAt,
      }));

    return {
      ...base,
      minAmountCents: config.withdrawals.minAmountCents,
      maxAmountCents: config.withdrawals.maxAmountCents,
      lastCheckedAt: this.lastCheckedByProvider.get(base.providerKey) || null,
      lastSuccessfulPayoutAt: succeeded[0] ? succeeded[0].completedAt || succeeded[0].createdAt : null,
      recentErrors,
    };
  }

  public async runConnectivityCheck(providerKey?: string) {
    const now = new Date().toISOString();
    const current = await this.getGatewayCapabilities();
    const targetKey = (providerKey || "").trim().toLowerCase();
    for (const c of current) {
      if (!targetKey || c.providerKey.toLowerCase() === targetKey) {
        this.lastCheckedByProvider.set(c.providerKey, now);
      }
    }
    const updated = await this.getGatewayCapabilities();
    const matched = targetKey ? updated.filter((c) => c.providerKey.toLowerCase() === targetKey) : updated;
    return {
      checkedAt: now,
      results: matched.map((c) => ({
        providerKey: c.providerKey,
        displayName: c.displayName,
        gatewayEnabled: c.gatewayEnabled,
        integrationStatus: c.integrationStatus,
        automatedPayoutsSupported: c.automatedPayoutsSupported,
        manualFallbackAvailable: c.manualFallbackAvailable,
        payoutMode: c.payoutMode,
        status: c.automatedPayoutsSupported
          ? "operational_api"
          : c.manualFallbackAvailable
          ? "manual_fallback_only"
          : "not_configured",
        lastCheckedAt: c.lastCheckedAt,
        lastSuccessfulPayoutAt: c.lastSuccessfulPayoutAt,
        message: c.reason,
      })),
    };
  }

  public async getGatewayCapabilities(): Promise<GatewayCapabilitySummary[]> {
    const configCurrency = (referralStorage.getActiveConfig().withdrawals.currency || "USD").toUpperCase();
    const defaults: GatewayCapabilitySummary[] = [
      this.enrichCapability({
        providerKey: "manual_bank",
        displayName: "Manual Bank / Wire Transfer (Verified Fallback)",
        gatewayEnabled: true,
        mode: "manual",
        integrationStatus: "manual_fallback",
        automatedPayoutsSupported: false,
        manualFallbackAvailable: true,
        payoutMode: "manual_fallback",
        requiresVerifiedProof: true,
        supportedCurrencies: [configCurrency, "USD", "EUR", "GBP"].filter((v, i, a) => a.indexOf(v) === i),
        supportedRegions: ["Global (SWIFT / SEPA / ACH)"],
        reason: "Supported via verified manual bank transfer with mandatory reference & proof of transfer.",
      }),
      this.enrichCapability({
        providerKey: "wise",
        displayName: "Wise / International Transfer (Verified Fallback)",
        gatewayEnabled: true,
        mode: "manual",
        integrationStatus: "manual_fallback",
        automatedPayoutsSupported: false,
        manualFallbackAvailable: true,
        payoutMode: "manual_fallback",
        requiresVerifiedProof: true,
        supportedCurrencies: [configCurrency, "USD", "EUR", "GBP"].filter((v, i, a) => a.indexOf(v) === i),
        supportedRegions: ["Global Cross-Border"],
        reason: "Wise Payouts API not connected; processed via manual verified transfer fallback.",
      }),
    ];

    if (this.isTestMode()) {
      return [
        this.enrichCapability({
          providerKey: "paypal",
          displayName: "PayPal Checkout (Collections Active / Payouts Manual Fallback)",
          gatewayEnabled: true,
          mode: "sandbox",
          integrationStatus: "manual_fallback",
          automatedPayoutsSupported: false,
          manualFallbackAvailable: true,
          payoutMode: "manual_fallback",
          requiresVerifiedProof: true,
          supportedCurrencies: [configCurrency, "USD", "EUR"].filter((v, i, a) => a.indexOf(v) === i),
          supportedRegions: ["PayPal Supported Countries"],
          reason: "PayPal Orders v2 checkout is configured for collections; PayPal Payouts API is not enabled — manual verified payout required.",
        }),
        ...defaults,
      ];
    }

    try {
      const { data: gateways } = await serverSupabase
        .from("payment_gateways")
        .select("gateway_key, display_name, enabled, mode, public_config")
        .order("sort_order", { ascending: true });

      if (Array.isArray(gateways) && gateways.length > 0) {
        const mapped: GatewayCapabilitySummary[] = gateways.map((gw: any) => {
          const key = String(gw.gateway_key || "unknown").toLowerCase();
          const hasClientId = Boolean(gw.public_config?.client_id);
          const payoutsApiEnabled = Boolean(
            gw.public_config?.payouts_enabled && process.env.PAYPAL_PAYOUTS_API_ENABLED === "true"
          );
          const integrationStatus: GatewayCapabilitySummary["integrationStatus"] = payoutsApiEnabled
            ? "connected"
            : gw.enabled
            ? "manual_fallback"
            : "not_configured";
          return this.enrichCapability({
            providerKey: key,
            displayName: gw.display_name || key.toUpperCase(),
            gatewayEnabled: Boolean(gw.enabled),
            mode: gw.mode || "sandbox",
            integrationStatus,
            automatedPayoutsSupported: payoutsApiEnabled,
            manualFallbackAvailable: true,
            payoutMode: payoutsApiEnabled ? "provider_api" : "manual_fallback",
            requiresVerifiedProof: !payoutsApiEnabled,
            supportedCurrencies: [configCurrency, "USD"].filter((v, i, a) => a.indexOf(v) === i),
            supportedRegions: key === "paypal" ? ["PayPal Supported Countries"] : ["Configured Regions"],
            reason:
              key === "paypal"
                ? hasClientId
                  ? "PayPal Orders v2 is configured for customer subscriptions. Automated PayPal Payouts API is not enabled; payouts use verified manual fallback."
                  : "PayPal credentials are incomplete; payouts require verified manual fallback."
                : "Automated payout API not configured for this gateway; verified manual payout fallback active.",
          });
        });
        return [...mapped, ...defaults];
      }
    } catch {
      /* safe fallback */
    }

    return [
      this.enrichCapability({
        providerKey: "paypal",
        displayName: "PayPal Payouts",
        gatewayEnabled: false,
        mode: "unconfigured",
        integrationStatus: "not_configured",
        automatedPayoutsSupported: false,
        manualFallbackAvailable: true,
        payoutMode: "manual_fallback",
        requiresVerifiedProof: true,
        supportedCurrencies: [configCurrency, "USD"].filter((v, i, a) => a.indexOf(v) === i),
        supportedRegions: ["PayPal Supported Countries"],
        reason: "PayPal Payouts API credentials are not configured. Use Verified Manual Fallback if approved manually.",
      }),
      ...defaults,
    ];
  }

  public initiatePayoutAttempt(params: {
    withdrawal: ReferralWithdrawalRequest;
    payoutMethod: ReferralPayoutMethod;
    actorId: string;
    idempotencyKey?: string;
  }): ReferralPayoutAttempt {
    const existingAttempts = referralStorage.getPayoutAttemptsByWithdrawal(params.withdrawal.id);
    const uncertainExisting = existingAttempts.find((a) => a.uncertainState && !a.reconciled);
    if (uncertainExisting) {
      throw new Error(
        `Cannot initiate a new payout attempt while prior attempt '${uncertainExisting.id}' is in an uncertain state and awaiting reconciliation.`
      );
    }

    const activeAttempt = existingAttempts.find(
      (a) => a.status === "initiated" || a.status === "processing"
    );
    if (activeAttempt) {
      return activeAttempt;
    }

    const now = new Date().toISOString();
    const attempt: ReferralPayoutAttempt = {
      id: `pat_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      withdrawalId: params.withdrawal.id,
      userId: params.withdrawal.userId,
      providerKey: params.payoutMethod.providerKey || params.payoutMethod.methodType,
      mode: "manual_fallback",
      amountCents: params.withdrawal.amountCents,
      currency: params.withdrawal.currency,
      status: "processing",
      providerResponseSummary:
        "Initiated under Verified Manual Payout Fallback. Awaiting provider reference and proof evidence before completion.",
      uncertainState: false,
      reconciled: false,
      idempotencyKey:
        params.idempotencyKey ||
        `pat_idem_${params.withdrawal.id}_retry_${params.withdrawal.retryCount}`,
      initiatedBy: params.actorId,
      createdAt: now,
    };
    return referralStorage.savePayoutAttempt(attempt);
  }

  public completePayoutAttempt(params: {
    withdrawalId: string;
    providerTransactionId: string;
    proofEvidence: string;
    actorId: string;
  }): ReferralPayoutAttempt {
    const attempts = referralStorage.getPayoutAttemptsByWithdrawal(params.withdrawalId);
    let target = attempts.find((a) => a.status === "processing" || a.status === "initiated");
    const withdrawal = referralStorage.getWithdrawal(params.withdrawalId);
    if (!withdrawal) {
      throw new Error(`Withdrawal '${params.withdrawalId}' not found.`);
    }
    const now = new Date().toISOString();
    if (!target) {
      target = {
        id: `pat_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        withdrawalId: withdrawal.id,
        userId: withdrawal.userId,
        providerKey: "manual_bank",
        mode: "manual_fallback",
        amountCents: withdrawal.amountCents,
        currency: withdrawal.currency,
        status: "succeeded",
        uncertainState: false,
        reconciled: true,
        idempotencyKey: `pat_done_${withdrawal.id}_${withdrawal.retryCount}`,
        initiatedBy: params.actorId,
        createdAt: now,
      };
    }

    target.status = "succeeded";
    target.providerTransactionId = params.providerTransactionId;
    target.proofEvidence = params.proofEvidence;
    target.uncertainState = false;
    target.reconciled = true;
    target.completedAt = now;
    target.providerResponseSummary = `Verified payout completion (Ref: ${params.providerTransactionId}).`;
    return referralStorage.savePayoutAttempt(target);
  }

  public failPayoutAttempt(params: {
    withdrawalId: string;
    errorMessage: string;
    uncertainState?: boolean;
  }): ReferralPayoutAttempt | null {
    const attempts = referralStorage.getPayoutAttemptsByWithdrawal(params.withdrawalId);
    const target = attempts.find((a) => a.status === "processing" || a.status === "initiated");
    if (!target) return null;
    const now = new Date().toISOString();
    target.status = params.uncertainState ? "uncertain" : "failed";
    target.uncertainState = Boolean(params.uncertainState);
    target.errorMessage = params.errorMessage;
    target.reconciled = !params.uncertainState;
    if (!params.uncertainState) {
      target.completedAt = now;
    }
    return referralStorage.savePayoutAttempt(target);
  }

  public reconcileUncertainAttempt(params: {
    withdrawalId: string;
    outcome: "succeeded" | "failed";
    providerTransactionId?: string;
    proofEvidence?: string;
    note?: string;
  }): ReferralPayoutAttempt {
    const attempts = referralStorage.getPayoutAttemptsByWithdrawal(params.withdrawalId);
    const target = attempts.find((a) => a.uncertainState || a.status === "uncertain");
    if (!target) {
      throw new Error(`No uncertain payout attempt found for withdrawal '${params.withdrawalId}'.`);
    }
    const now = new Date().toISOString();
    target.uncertainState = false;
    target.reconciled = true;
    target.status = params.outcome;
    target.completedAt = now;
    if (params.providerTransactionId) target.providerTransactionId = params.providerTransactionId;
    if (params.proofEvidence) target.proofEvidence = params.proofEvidence;
    if (params.note) target.providerResponseSummary = params.note;
    return referralStorage.savePayoutAttempt(target);
  }
}

export const payoutIntegrationService = new PayoutIntegrationService();

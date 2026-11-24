/**
 * GeFlow AI — Honest Payout Provider Adapters
 *
 * Strictly executes automated payouts ONLY when real provider credentials are
 * configured AND the provider is enabled in Referral Settings.
 * NEVER fakes or simulates external transfers.
 */

import { serverSupabase } from "../supabase";
import { PayoutProviderType, ReferralPayoutMethod, ReferralWithdrawalRequest } from "./referralTypes";
import { referralStorage } from "./referralStorage";

export interface ProviderCapabilityStatus {
  provider: PayoutProviderType;
  displayName: string;
  enabledInSettings: boolean;
  credentialsConfigured: boolean;
  mode: "sandbox" | "live";
  automatedSupported: boolean;
  readyForAutomatedPayout: boolean;
  configurationSource: "environment" | "payment_gateways_db" | "none";
  missingRequirements: string[];
}

export interface PayoutExecutionResult {
  executed: boolean;
  provider: PayoutProviderType;
  status: "paid" | "processing" | "failed" | "unconfigured";
  providerBatchId?: string;
  payoutReference?: string;
  error?: string;
  rawSummary?: string;
}

/**
 * Inspects real credential availability across PayPal, Stripe Connect, Wise, and Manual.
 */
export async function inspectPayoutProviders(): Promise<ProviderCapabilityStatus[]> {
  const settings = referralStorage.getSettings();
  const providers = settings.payoutProviders;

  // Check Supabase payment_gateways table for PayPal / Stripe credentials if env vars aren't set
  let dbGateways: any[] = [];
  if (!process.env.VITEST && process.env.NODE_ENV !== "test") {
    try {
      const { data } = await serverSupabase
        .from("payment_gateways")
        .select("provider, enabled, mode, credentials");
      if (Array.isArray(data)) dbGateways = data;
    } catch {
      /* ignore if DB offline */
    }
  }

  const paypalDb = dbGateways.find((g) => String(g.provider || "").toLowerCase() === "paypal");
  const stripeDb = dbGateways.find((g) => String(g.provider || "").toLowerCase() === "stripe");

  // 1. Manual
  const manualCfg = providers.manual;
  const manualStatus: ProviderCapabilityStatus = {
    provider: "manual",
    displayName: manualCfg.displayName || "Manual Admin Payout",
    enabledInSettings: manualCfg.enabled,
    credentialsConfigured: true,
    mode: "live",
    automatedSupported: false,
    readyForAutomatedPayout: false,
    configurationSource: "environment",
    missingRequirements: [],
  };

  // 2. PayPal Payouts
  const paypalCfg = providers.paypal;
  const paypalEnvConfigured = Boolean(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET);
  const paypalDbConfigured = Boolean(paypalDb?.credentials?.client_id && paypalDb?.credentials?.secret);
  const paypalConfigured = paypalEnvConfigured || paypalDbConfigured;
  const paypalStatus: ProviderCapabilityStatus = {
    provider: "paypal",
    displayName: paypalCfg.displayName || "PayPal Payouts API",
    enabledInSettings: paypalCfg.enabled,
    credentialsConfigured: paypalConfigured,
    mode: paypalDb?.mode === "live" || paypalCfg.mode === "live" ? "live" : "sandbox",
    automatedSupported: true,
    readyForAutomatedPayout: Boolean(paypalCfg.enabled && paypalConfigured),
    configurationSource: paypalEnvConfigured
      ? "environment"
      : paypalDbConfigured
      ? "payment_gateways_db"
      : "none",
    missingRequirements: paypalConfigured
      ? []
      : ["PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET (or PayPal credentials in Payment Gateways)"],
  };

  // 3. Stripe Connect Transfers
  const stripeCfg = providers.stripe;
  const stripeEnvConfigured = Boolean(process.env.STRIPE_SECRET_KEY);
  const stripeDbConfigured = Boolean(stripeDb?.credentials?.secret_key);
  const stripeConfigured = stripeEnvConfigured || stripeDbConfigured;
  const stripeStatus: ProviderCapabilityStatus = {
    provider: "stripe",
    displayName: stripeCfg.displayName || "Stripe Connect Transfers",
    enabledInSettings: stripeCfg.enabled,
    credentialsConfigured: stripeConfigured,
    mode: stripeCfg.mode,
    automatedSupported: true,
    readyForAutomatedPayout: Boolean(stripeCfg.enabled && stripeConfigured),
    configurationSource: stripeEnvConfigured
      ? "environment"
      : stripeDbConfigured
      ? "payment_gateways_db"
      : "none",
    missingRequirements: stripeConfigured
      ? ["Verified Stripe Connect destination account ID on payout method"]
      : ["STRIPE_SECRET_KEY (or Stripe secret in Payment Gateways)"],
  };

  // 4. Wise Business Payouts
  const wiseCfg = providers.wise;
  const wiseConfigured = Boolean(process.env.WISE_API_TOKEN && process.env.WISE_PROFILE_ID);
  const wiseStatus: ProviderCapabilityStatus = {
    provider: "wise",
    displayName: wiseCfg.displayName || "Wise Business Payouts",
    enabledInSettings: wiseCfg.enabled,
    credentialsConfigured: wiseConfigured,
    mode: wiseCfg.mode,
    automatedSupported: true,
    readyForAutomatedPayout: Boolean(wiseCfg.enabled && wiseConfigured),
    configurationSource: wiseConfigured ? "environment" : "none",
    missingRequirements: wiseConfigured
      ? []
      : ["WISE_API_TOKEN and WISE_PROFILE_ID environment variables"],
  };

  return [manualStatus, paypalStatus, stripeStatus, wiseStatus];
}

async function resolvePayPalCredentials(): Promise<{ clientId: string; clientSecret: string; baseUrl: string } | null> {
  if (process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET) {
    const settings = referralStorage.getSettings();
    const isLive = settings.payoutProviders.paypal.mode === "live";
    return {
      clientId: process.env.PAYPAL_CLIENT_ID,
      clientSecret: process.env.PAYPAL_CLIENT_SECRET,
      baseUrl: isLive ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com",
    };
  }

  if (!process.env.VITEST && process.env.NODE_ENV !== "test") {
    try {
      const { data } = await serverSupabase
        .from("payment_gateways")
        .select("mode, credentials")
        .eq("provider", "paypal")
        .maybeSingle();
      if (data?.credentials?.client_id && data?.credentials?.secret) {
        const isLive = data.mode === "live";
        return {
          clientId: data.credentials.client_id,
          clientSecret: data.credentials.secret,
          baseUrl: isLive ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com",
        };
      }
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Executes a real payout via an enabled, configured provider.
 * NEVER simulates or fakes automated transfer success.
 */
export async function executeAutomatedPayout(params: {
  withdrawal: ReferralWithdrawalRequest;
  payoutMethod: ReferralPayoutMethod;
  provider?: PayoutProviderType;
}): Promise<PayoutExecutionResult> {
  const { withdrawal, payoutMethod } = params;
  const settings = referralStorage.getSettings();
  const targetProvider: PayoutProviderType =
    params.provider ||
    (payoutMethod.type === "paypal"
      ? "paypal"
      : payoutMethod.type === "stripe"
      ? "stripe"
      : payoutMethod.type === "wise"
      ? "wise"
      : "manual");

  if (targetProvider === "manual") {
    return {
      executed: false,
      provider: "manual",
      status: "unconfigured",
      error: "Manual payout mode requires an administrator to enter the confirmed bank/transfer reference via mark_paid.",
    };
  }

  const providerCfg = settings.payoutProviders[targetProvider];
  if (!providerCfg || !providerCfg.enabled) {
    return {
      executed: false,
      provider: targetProvider,
      status: "unconfigured",
      error: `Automated payout provider '${targetProvider}' is currently disabled in Referral Settings. Use Manual Admin Payout or enable and configure '${targetProvider}'.`,
    };
  }

  if (targetProvider === "paypal") {
    const creds = await resolvePayPalCredentials();
    if (!creds) {
      return {
        executed: false,
        provider: "paypal",
        status: "unconfigured",
        error: "PayPal Payouts credentials (client_id / secret) are not configured. Automated transfer skipped — use Manual Admin Payout.",
      };
    }

    const receiverEmail = payoutMethod.details?.email || payoutMethod.details?.paypalEmail;
    if (!receiverEmail || !String(receiverEmail).includes("@")) {
      return {
        executed: false,
        provider: "paypal",
        status: "failed",
        error: "PayPal payout method does not have a valid recipient PayPal email address.",
      };
    }

    try {
      const authHeader = Buffer.from(`${creds.clientId}:${creds.clientSecret}`).toString("base64");
      const tokenRes = await fetch(`${creds.baseUrl}/v1/oauth2/token`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${authHeader}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "grant_type=client_credentials",
      });
      const tokenData: any = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenData.access_token) {
        return {
          executed: false,
          provider: "paypal",
          status: "failed",
          error: `PayPal OAuth authentication failed (${tokenRes.status}): ${tokenData.error_description || tokenData.error || "Unknown error"}`,
        };
      }

      const payoutPayload = {
        sender_batch_header: {
          sender_batch_id: `geflow_${withdrawal.id}_r${withdrawal.retryCount || 0}`,
          email_subject: "GeFlow AI Referral Payout",
          email_message: `Your GeFlow AI referral withdrawal (${withdrawal.id}) has been sent.`,
        },
        items: [
          {
            recipient_type: "EMAIL",
            amount: {
              value: withdrawal.amount.toFixed(2),
              currency: withdrawal.currency || "USD",
            },
            receiver: String(receiverEmail).trim(),
            note: `GeFlow Referral Withdrawal ${withdrawal.id}`,
            sender_item_id: withdrawal.id,
          },
        ],
      };

      const payoutRes = await fetch(`${creds.baseUrl}/v1/payments/payouts`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payoutPayload),
      });
      const payoutData: any = await payoutRes.json().catch(() => ({}));
      if (!payoutRes.ok) {
        return {
          executed: false,
          provider: "paypal",
          status: "failed",
          error: `PayPal Payouts API rejected transfer (${payoutRes.status}): ${payoutData.message || payoutData.name || "Unknown error"}`,
          rawSummary: JSON.stringify(payoutData).slice(0, 400),
        };
      }

      const batchId = payoutData?.batch_header?.payout_batch_id || `pp_batch_${Date.now()}`;
      const batchStatus = String(payoutData?.batch_header?.batch_status || "").toUpperCase();
      return {
        executed: true,
        provider: "paypal",
        status: batchStatus === "SUCCESS" ? "paid" : "processing",
        providerBatchId: batchId,
        payoutReference: batchId,
        rawSummary: `PayPal batch ${batchId} (${batchStatus || "PENDING"})`,
      };
    } catch (err: any) {
      return {
        executed: false,
        provider: "paypal",
        status: "failed",
        error: `PayPal Payouts network/execution error: ${err?.message || "Unknown failure"}`,
      };
    }
  }

  if (targetProvider === "stripe") {
    const stripeKey = process.env.STRIPE_SECRET_KEY;
    if (!stripeKey) {
      return {
        executed: false,
        provider: "stripe",
        status: "unconfigured",
        error: "STRIPE_SECRET_KEY is not configured. Automated Stripe Connect payout unavailable.",
      };
    }
    const destinationAccount = payoutMethod.details?.stripeAccountId || payoutMethod.details?.accountId;
    if (!destinationAccount) {
      return {
        executed: false,
        provider: "stripe",
        status: "failed",
        error: "Payout method is missing a connected Stripe account ID (acct_...).",
      };
    }

    try {
      const formBody = new URLSearchParams({
        amount: String(withdrawal.amountCents),
        currency: (withdrawal.currency || "usd").toLowerCase(),
        destination: String(destinationAccount).trim(),
        transfer_group: withdrawal.id,
        description: `GeFlow Referral Withdrawal ${withdrawal.id}`,
      });

      const stripeRes = await fetch("https://api.stripe.com/v1/transfers", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${stripeKey}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: formBody.toString(),
      });
      const stripeData: any = await stripeRes.json().catch(() => ({}));
      if (!stripeRes.ok || !stripeData.id) {
        return {
          executed: false,
          provider: "stripe",
          status: "failed",
          error: `Stripe transfer failed (${stripeRes.status}): ${stripeData?.error?.message || "Unknown Stripe error"}`,
        };
      }

      return {
        executed: true,
        provider: "stripe",
        status: "paid",
        providerBatchId: stripeData.id,
        payoutReference: stripeData.id,
        rawSummary: `Stripe transfer ${stripeData.id}`,
      };
    } catch (err: any) {
      return {
        executed: false,
        provider: "stripe",
        status: "failed",
        error: `Stripe Connect execution error: ${err?.message || "Unknown error"}`,
      };
    }
  }

  if (targetProvider === "wise") {
    const wiseToken = process.env.WISE_API_TOKEN;
    const wiseProfile = process.env.WISE_PROFILE_ID;
    if (!wiseToken || !wiseProfile) {
      return {
        executed: false,
        provider: "wise",
        status: "unconfigured",
        error: "WISE_API_TOKEN and WISE_PROFILE_ID are not configured. Automated Wise payout unavailable.",
      };
    }
    return {
      executed: false,
      provider: "wise",
      status: "unconfigured",
      error: "Wise automated multi-step quote/recipient funding requires manual Wise verification in this workspace. Use Manual Admin Payout.",
    };
  }

  return {
    executed: false,
    provider: targetProvider,
    status: "unconfigured",
    error: `Unsupported automated payout provider '${targetProvider}'.`,
  };
}

/**
 * GeFlow AI — Withdrawal Payout Provider Adapter & Verification Service
 *
 * Implements Part 10, 23, 24, and 38:
 * - Encrypted storage & strict masking for saved payout methods
 * - Honest provider capability detection (PayPal Payouts API vs Manual Admin Settlement)
 * - ZERO fake/simulated payout execution: automatic payout only executes when real
 *   provider API credentials exist AND automatic payout is enabled; otherwise cleanly
 *   routes/reports Manual Admin Payout workflow.
 */

import crypto from "crypto";
import { referralStorage } from "./referralStorage";
import {
  PayoutMethodType,
  PayoutProviderKey,
  ReferralPayoutMethod,
  ReferralPayoutProviderConfig,
  ReferralPayoutTransaction,
  ReferralWithdrawalRequest,
} from "./referralTypes";
import { fromCents } from "./referralMath";

const CIPHER_ALGO = "aes-256-gcm";

function getPayoutEncryptionKey(): Buffer {
  const secret =
    process.env.REFERRAL_PAYOUT_ENCRYPTION_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "geflow_local_dev_payout_key_fallback_32b";
  return crypto.createHash("sha256").update(secret).digest();
}

export function encryptPayoutDetails(details: Record<string, any>): string {
  const key = getPayoutEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(CIPHER_ALGO, key, iv);
  const payload = JSON.stringify(details || {});
  const encrypted = Buffer.concat([cipher.update(payload, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

export function decryptPayoutDetails(encryptedBlob: string): Record<string, any> {
  if (!encryptedBlob || typeof encryptedBlob !== "string" || !encryptedBlob.includes(":")) {
    return {};
  }
  try {
    const [ivHex, tagHex, dataHex] = encryptedBlob.split(":");
    const key = getPayoutEncryptionKey();
    const decipher = crypto.createDecipheriv(CIPHER_ALGO, key, Buffer.from(ivHex, "hex"));
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataHex, "hex")),
      decipher.final(),
    ]);
    return JSON.parse(decrypted.toString("utf8"));
  } catch {
    return {};
  }
}

export function maskPayoutDetails(
  methodType: PayoutMethodType,
  details: Record<string, any>
): { maskedDetails: Record<string, string>; maskedLabel: string } {
  const masked: Record<string, string> = {};

  if (details.bankName) masked.bankName = String(details.bankName);
  if (details.swiftCode) masked.swiftCode = String(details.swiftCode);
  if (details.currency) masked.currency = String(details.currency).toUpperCase();

  if (details.accountNumber) {
    const raw = String(details.accountNumber).replace(/\s+/g, "");
    masked.accountNumber = raw.length > 4 ? `•••• •••• ${raw.slice(-4)}` : "••••";
  }
  if (details.iban) {
    const raw = String(details.iban).replace(/\s+/g, "");
    masked.iban = raw.length > 6 ? `${raw.slice(0, 4)} •••• ${raw.slice(-4)}` : "••••";
  }
  if (details.routingNumber) {
    const raw = String(details.routingNumber).replace(/\s+/g, "");
    masked.routingNumber = raw.length > 4 ? `••••${raw.slice(-4)}` : "••••";
  }
  const emailField = details.paypalEmail || details.payoneerEmail || details.email;
  if (emailField) {
    const str = String(emailField);
    const [local, domain] = str.split("@");
    const maskedLocal =
      local && local.length > 2
        ? `${local.slice(0, 2)}${"•".repeat(Math.min(6, local.length - 2))}`
        : "••";
    masked.email = domain ? `${maskedLocal}@${domain}` : maskedLocal;
  }

  let maskedLabel = methodType.toUpperCase();
  if (methodType === "bank_transfer") {
    maskedLabel = `${masked.bankName || "Bank"} (${masked.iban || masked.accountNumber || "••••"})`;
  } else if (methodType === "paypal") {
    maskedLabel = `PayPal (${masked.email || "verified"})`;
  } else if (methodType === "payoneer") {
    maskedLabel = `Payoneer (${masked.email || "account"})`;
  } else if (methodType === "wise") {
    maskedLabel = `Wise (${masked.email || masked.accountNumber || "account"})`;
  } else if (methodType === "stripe_connect") {
    maskedLabel = `Stripe Connect`;
  }

  return { maskedDetails: masked, maskedLabel };
}

export class ReferralPayoutService {
  /**
   * Maps a user's saved payout method type to the candidate platform payout provider key.
   */
  public resolveProviderForMethod(methodType: PayoutMethodType): PayoutProviderKey {
    if (methodType === "paypal") return "paypal";
    if (methodType === "stripe_connect") return "stripe_connect";
    if (methodType === "payoneer") return "payoneer";
    return "bank_manual";
  }

  /**
   * Evaluates truthfully whether automatic payout can execute for a given method type.
   */
  public checkAutomaticPayoutCapability(methodType: PayoutMethodType): {
    automatedAvailable: boolean;
    providerKey: PayoutProviderKey;
    mode: "automatic" | "manual";
    reason: string;
  } {
    const settings = referralStorage.getSettings();
    const providerKey = this.resolveProviderForMethod(methodType);
    const provider = referralStorage.getPayoutProvider(providerKey);

    if (!settings.automaticPayoutEnabled) {
      return {
        automatedAvailable: false,
        providerKey,
        mode: "manual",
        reason: "Automatic payout mode is disabled in program settings; manual admin review & settlement active.",
      };
    }

    if (!provider || !provider.automatedCapable) {
      return {
        automatedAvailable: false,
        providerKey,
        mode: "manual",
        reason: `Provider '${provider?.displayName || providerKey}' supports manual admin settlement only.`,
      };
    }

    if (providerKey === "paypal") {
      const hasCreds = Boolean(
        process.env.PAYPAL_PAYOUTS_CLIENT_ID && process.env.PAYPAL_PAYOUTS_CLIENT_SECRET
      );
      if (!hasCreds) {
        return {
          automatedAvailable: false,
          providerKey,
          mode: "manual",
          reason:
            "PayPal Payouts API credentials (PAYPAL_PAYOUTS_CLIENT_ID / PAYPAL_PAYOUTS_CLIENT_SECRET) are not configured.",
        };
      }
      return {
        automatedAvailable: true,
        providerKey: "paypal",
        mode: "automatic",
        reason: "PayPal Payouts API credentials configured and active.",
      };
    }

    return {
      automatedAvailable: false,
      providerKey,
      mode: "manual",
      reason: `Automated adapter for '${providerKey}' is not configured; manual settlement required.`,
    };
  }

  /**
   * Lists providers with refreshed live configuration status.
   */
  public listProvidersWithStatus(): ReferralPayoutProviderConfig[] {
    const providers = referralStorage.getPayoutProviders();
    const hasPayPal = Boolean(
      process.env.PAYPAL_PAYOUTS_CLIENT_ID && process.env.PAYPAL_PAYOUTS_CLIENT_SECRET
    );
    return providers.map((p) => {
      if (p.providerKey === "paypal") {
        return {
          ...p,
          enabled: hasPayPal,
          integrationStatus: hasPayPal ? "credentials_configured" : "not_configured",
        };
      }
      return p;
    });
  }

  /**
   * Executes a REAL PayPal Payouts API request when credentials exist.
   * Throws/returns failure cleanly if credentials are missing or the API rejects.
   */
  public async executeAutomaticPayPalPayout(
    withdrawal: ReferralWithdrawalRequest,
    method: ReferralPayoutMethod,
    actorId: string
  ): Promise<{
    success: boolean;
    payoutTx: ReferralPayoutTransaction;
    batchId?: string;
    itemId?: string;
    error?: string;
  }> {
    const clientId = process.env.PAYPAL_PAYOUTS_CLIENT_ID;
    const clientSecret = process.env.PAYPAL_PAYOUTS_CLIENT_SECRET;
    const mode = process.env.PAYPAL_PAYOUTS_MODE === "live" ? "live" : "sandbox";

    if (!clientId || !clientSecret) {
      throw new Error(
        "PayPal Payouts API is not configured. Configure PAYPAL_PAYOUTS_CLIENT_ID & PAYPAL_PAYOUTS_CLIENT_SECRET or use Manual Admin Payout."
      );
    }

    const details = decryptPayoutDetails(method.encryptedDetails);
    const receiverEmail = details.paypalEmail || details.email;
    if (!receiverEmail || typeof receiverEmail !== "string" || !receiverEmail.includes("@")) {
      throw new Error("Recipient PayPal payout email is missing or invalid.");
    }

    const baseUrl =
      mode === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com";
    const payoutTxId = `ptx_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const senderBatchId = `GEFLOW_WD_${withdrawal.id}_${Date.now()}`;
    const senderItemId = `ITEM_${withdrawal.id}`;

    const txRecord: ReferralPayoutTransaction = {
      id: payoutTxId,
      withdrawalRequestId: withdrawal.id,
      userId: withdrawal.userId,
      providerKey: "paypal",
      amountCents: withdrawal.amountCents,
      amount: fromCents(withdrawal.amountCents),
      currency: withdrawal.currency || "USD",
      status: "initiated",
      idempotencyKey: `payout_${withdrawal.id}_paypal_${withdrawal.retryCount + 1}`,
      processedBy: actorId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    referralStorage.savePayoutTransaction(txRecord);

    try {
      // 1. Obtain PayPal OAuth token
      const authHeader = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
      const tokenRes = await fetch(`${baseUrl}/v1/oauth2/token`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${authHeader}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "grant_type=client_credentials",
      });

      const tokenJson: any = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenJson.access_token) {
        const errMsg = tokenJson.error_description || tokenJson.error || `HTTP ${tokenRes.status}`;
        txRecord.status = "failed";
        txRecord.failureCode = "PAYPAL_AUTH_ERROR";
        txRecord.failureMessage = errMsg;
        referralStorage.savePayoutTransaction(txRecord);
        return { success: false, payoutTx: txRecord, error: errMsg };
      }

      // 2. Submit Batch Payout
      const payoutRes = await fetch(`${baseUrl}/v1/payments/payouts`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${tokenJson.access_token}`,
          "Content-Type": "application/json",
          "PayPal-Request-Id": txRecord.idempotencyKey,
        },
        body: JSON.stringify({
          sender_batch_header: {
            sender_batch_id: senderBatchId,
            email_subject: "GeFlow AI Referral Commission Payout",
            email_message: `Your GeFlow AI referral withdrawal (${withdrawal.id}) has been processed.`,
          },
          items: [
            {
              recipient_type: "EMAIL",
              amount: {
                value: fromCents(withdrawal.amountCents).toFixed(2),
                currency: (withdrawal.currency || "USD").toUpperCase(),
              },
              note: `GeFlow AI Referral Commission Payout ${withdrawal.id}`,
              sender_item_id: senderItemId,
              receiver: receiverEmail.trim(),
            },
          ],
        }),
      });

      const payoutJson: any = await payoutRes.json().catch(() => ({}));
      if (!payoutRes.ok) {
        const errMsg = payoutJson.message || payoutJson.name || `PayPal API HTTP ${payoutRes.status}`;
        txRecord.status = "failed";
        txRecord.failureCode = payoutJson.name || `HTTP_${payoutRes.status}`;
        txRecord.failureMessage = errMsg;
        txRecord.providerRawStatus = payoutJson.name;
        referralStorage.savePayoutTransaction(txRecord);
        return { success: false, payoutTx: txRecord, error: errMsg };
      }

      const batchId = payoutJson.batch_header?.payout_batch_id;
      const batchStatus = payoutJson.batch_header?.batch_status || "PENDING";
      txRecord.providerBatchId = batchId;
      txRecord.providerRawStatus = batchStatus;
      txRecord.status = batchStatus === "SUCCESS" ? "succeeded" : "processing";
      referralStorage.savePayoutTransaction(txRecord);

      return {
        success: true,
        payoutTx: txRecord,
        batchId,
      };
    } catch (err: any) {
      txRecord.status = "failed";
      txRecord.failureCode = "NETWORK_EXCEPTION";
      txRecord.failureMessage = err?.message || "PayPal API connection failure";
      referralStorage.savePayoutTransaction(txRecord);
      return { success: false, payoutTx: txRecord, error: txRecord.failureMessage };
    }
  }

  /**
   * Queries PayPal Batch Payout status for reconciliation scheduler.
   */
  public async syncPayPalBatchStatus(batchId: string): Promise<{ status: string; raw?: any }> {
    const clientId = process.env.PAYPAL_PAYOUTS_CLIENT_ID;
    const clientSecret = process.env.PAYPAL_PAYOUTS_CLIENT_SECRET;
    const mode = process.env.PAYPAL_PAYOUTS_MODE === "live" ? "live" : "sandbox";
    if (!clientId || !clientSecret || !batchId) {
      return { status: "unconfigured" };
    }
    const baseUrl =
      mode === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com";
    const authHeader = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
    const tokenRes = await fetch(`${baseUrl}/v1/oauth2/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${authHeader}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    });
    const tokenJson: any = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenJson.access_token) {
      return { status: "auth_error" };
    }
    const statusRes = await fetch(`${baseUrl}/v1/payments/payouts/${encodeURIComponent(batchId)}`, {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });
    const statusJson: any = await statusRes.json().catch(() => ({}));
    return {
      status: statusJson?.batch_header?.batch_status || "UNKNOWN",
      raw: statusJson,
    };
  }
}

export const referralPayoutService = new ReferralPayoutService();

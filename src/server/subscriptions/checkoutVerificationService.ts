import crypto from "crypto";
import fs from "fs";
import path from "path";
import { bgSupabase, serverSupabase } from "../supabase";
import { normalizePlanTier, referralService } from "../referrals/referralService";
import { referralStorage } from "../referrals/referralStorage";
import { parseDecimalToCents } from "../referrals/moneyMath";
import {
  recordRefundOrChargebackLifecycle,
  recordVerifiedSubscriptionActivation,
  registerLiveAutoRenewChargeExecutor,
  type AutoRenewChargeResult,
} from "./subscriptionLifecycleService";

export type PaidPlanKey = "standard" | "premium";
export type BillingCycleKey = "monthly" | "yearly" | "lifetime";
export type CheckoutOrderStatus =
  | "created"
  | "pending"
  | "completed"
  | "failed"
  | "cancelled"
  | "refunded";

export interface CheckoutOrderRecord {
  orderId: string;
  userId: string;
  email: string;
  fullName: string;
  plan: PaidPlanKey;
  cycle: BillingCycleKey;
  currency: string;
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  expectedAmountCents: number;
  couponCode: string | null;
  referralCode: string | null;
  discountSource: "coupon" | "referral" | "none";
  isRenewal?: boolean;
  recurringConsent?: boolean;
  consentSource?: string | null;
  providerCustomerId?: string | null;
  providerPaymentMethodId?: string | null;
  status: CheckoutOrderStatus;
  gateway?: "paypal" | "stripe";
  paymentMethod: string;
  captureId: string | null;
  payerEmail: string | null;
  consumedAt: string | null;
  invoiceNumber: string | null;
  createdAt: string;
  updatedAt: string;
  failureReason?: string | null;
}

export interface PayPalCaptureInspection {
  orderId: string;
  status: "CREATED" | "APPROVED" | "COMPLETED" | "PENDING" | "DECLINED" | "FAILED" | "VOIDED" | "CANCELLED";
  captureId?: string;
  customerId?: string;
  paymentMethodId?: string;
  amountCents: number;
  currency: string;
  payerEmail?: string;
  raw?: any;
}

export interface PayPalGatewayAdapter {
  createOrder: (params: {
    amountCents: number;
    currency: string;
    description: string;
    customId: string;
  }) => Promise<{ orderId: string; approveUrl?: string }>;
  captureOrInspectOrder: (orderId: string) => Promise<PayPalCaptureInspection>;
  verifyWebhookSignature: (params: {
    headers: Record<string, string | string[] | undefined>;
    rawBody: string;
    body: any;
  }) => Promise<boolean>;
}

export interface StripeGatewayAdapter {
  createPaymentIntent: (params: {
    amountCents: number;
    currency: string;
    description: string;
    receiptEmail?: string;
    customerId?: string;
    setupFutureUsage?: "off_session" | null;
    metadata: Record<string, string>;
  }) => Promise<{ paymentIntentId: string; clientSecret: string; customerId?: string }>;
  inspectPaymentIntent: (paymentIntentId: string) => Promise<PayPalCaptureInspection>;
}

const DEFAULT_FALLBACK_PRICING: Record<PaidPlanKey, Record<BillingCycleKey, number>> = {
  standard: { monthly: 9.99, yearly: 49.99, lifetime: 299.99 },
  premium: { monthly: 19.99, yearly: 149.99, lifetime: 499.99 },
};

let testGatewayAdapter: PayPalGatewayAdapter | null = null;
let testStripeAdapter: StripeGatewayAdapter | null = null;
let testDataDirOverride: string | null = null;
const inFlightOrderLocks = new Set<string>();

function isTestRuntime(): boolean {
  return Boolean(process.env.VITEST || process.env.NODE_ENV === "test");
}

export function setPayPalGatewayAdapterForTests(adapter: PayPalGatewayAdapter | null): void {
  if (!isTestRuntime()) return;
  testGatewayAdapter = adapter;
}

export function setStripeGatewayAdapterForTests(adapter: StripeGatewayAdapter | null): void {
  if (!isTestRuntime()) return;
  testStripeAdapter = adapter;
}

export function setCheckoutStoreDirForTests(dirPath: string | null): void {
  if (!isTestRuntime()) return;
  testDataDirOverride = dirPath;
}

function getStorePath(): string {
  const baseDir = testDataDirOverride || path.join(process.cwd(), "data");
  return path.join(baseDir, "checkout_verification_store.json");
}

interface StoreShape {
  orders: Record<string, CheckoutOrderRecord>;
  processedWebhooks: Record<string, { eventId: string; eventType: string; processedAt: string }>;
}

function readStore(): StoreShape {
  const filePath = getStorePath();
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(filePath)) {
      return { orders: {}, processedWebhooks: {} };
    }
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw || "{}");
    return {
      orders: parsed.orders && typeof parsed.orders === "object" ? parsed.orders : {},
      processedWebhooks:
        parsed.processedWebhooks && typeof parsed.processedWebhooks === "object" ? parsed.processedWebhooks : {},
    };
  } catch {
    return { orders: {}, processedWebhooks: {} };
  }
}

function writeStore(store: StoreShape): void {
  const filePath = getStorePath();
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(store, null, 2), "utf8");
  } catch (err) {
    console.warn("Notice persisting checkout store:", err);
  }
}

export function normalizeCheckoutPlanAndCycle(
  rawPlan?: string | null,
  rawCycle?: string | null
): { valid: boolean; plan?: PaidPlanKey; cycle?: BillingCycleKey; error?: string } {
  const p = String(rawPlan || "").toLowerCase().trim();
  const c = String(rawCycle || "monthly").toLowerCase().trim();

  if (!p || p === "free") {
    return { valid: false, error: "Only paid subscription plans (Standard or Premium) require checkout." };
  }

  let plan: PaidPlanKey | undefined;
  if (p === "standard" || p.startsWith("standard_") || p.includes("standard")) {
    plan = "standard";
  } else if (p === "premium" || p.startsWith("premium_") || p === "lifetime" || p === "unlimited" || p.includes("premium")) {
    plan = "premium";
  }

  if (!plan) {
    return { valid: false, error: `Unsupported plan tier: ${rawPlan}` };
  }

  let cycle: BillingCycleKey | undefined;
  if (c === "monthly" || p.includes("monthly")) cycle = "monthly";
  else if (c === "yearly" || c === "annual" || p.includes("yearly")) cycle = "yearly";
  else if (c === "lifetime" || p.includes("lifetime")) cycle = "lifetime";

  if (!cycle) {
    return { valid: false, error: `Unsupported billing cycle: ${rawCycle}` };
  }

  return { valid: true, plan, cycle };
}

export async function resolveAuthoritativePlanQuote(params: {
  plan: PaidPlanKey;
  cycle: BillingCycleKey;
  userId?: string;
  couponCode?: string | null;
  referralCode?: string | null;
  requestedCurrency?: string | null;
  isRenewal?: boolean;
}): Promise<{
  plan: PaidPlanKey;
  cycle: BillingCycleKey;
  currency: string;
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  expectedAmountCents: number;
  couponCode: string | null;
  referralCode: string | null;
  discountSource: "coupon" | "referral" | "none";
  discountLabel: string | null;
  warning?: string;
}> {
  let basePrice = DEFAULT_FALLBACK_PRICING[params.plan][params.cycle];
  let taxPercentage = 0;
  const currency = "USD";

  try {
    const [{ data: planRows }, { data: platSettings }, { data: paySettings }] = await Promise.all([
      serverSupabase.from("pricing_plans").select("*").eq("plan_key", params.plan).maybeSingle(),
      serverSupabase.from("platform_settings").select("alerts").limit(1).maybeSingle(),
      serverSupabase.from("payment_settings").select("currency, tax_percentage").limit(1).maybeSingle(),
    ]);

    if (planRows) {
      const customs = (platSettings?.alerts as any)?.lifetime_customizations?.[params.plan];
      if (params.cycle === "monthly" && Number(planRows.monthly_price) > 0) {
        basePrice = Number(planRows.monthly_price);
      } else if (params.cycle === "yearly" && Number(planRows.yearly_price) > 0) {
        basePrice = Number(planRows.yearly_price);
      } else if (params.cycle === "lifetime") {
        const customLifetime = Number(customs?.lifetime_price);
        const rowLifetime = Number(planRows.lifetime_price);
        if (Number.isFinite(customLifetime) && customLifetime > 0) {
          basePrice = customLifetime;
        } else if (Number.isFinite(rowLifetime) && rowLifetime > 0) {
          basePrice = rowLifetime;
        }
      }
    }

    if (paySettings && Number(paySettings.tax_percentage) > 0) {
      taxPercentage = Number(paySettings.tax_percentage);
    }
  } catch {
    // Use fallback pricing when DB query is unavailable
  }

  const subtotalCents = Math.max(100, parseDecimalToCents(basePrice));
  const cleanCoupon = params.couponCode ? String(params.couponCode).trim().toUpperCase() : "";
  const cleanReferral = params.referralCode ? String(params.referralCode).trim().toUpperCase() : "";

  if (cleanCoupon && cleanReferral) {
    throw new CheckoutValidationError(
      400,
      "Coupon codes and referral discounts cannot be stacked on the same order."
    );
  }

  let discountCents = 0;
  let couponCode: string | null = null;
  let referralCode: string | null = null;
  let discountSource: "coupon" | "referral" | "none" = "none";
  let discountLabel: string | null = null;

  if (cleanCoupon) {
    const { data: coupon } = await serverSupabase
      .from("coupons")
      .select("*")
      .ilike("code", cleanCoupon)
      .maybeSingle();

    if (!coupon || !coupon.active) {
      throw new CheckoutValidationError(400, "Invalid or inactive promo code.");
    }
    if (coupon.expires_at && new Date(coupon.expires_at).getTime() < Date.now()) {
      throw new CheckoutValidationError(400, "This coupon has expired.");
    }
    if (coupon.max_uses && (coupon.used_count || 0) >= coupon.max_uses) {
      throw new CheckoutValidationError(400, "Coupon usage limit reached.");
    }
    if (coupon.applies_to_plan && coupon.applies_to_plan.toLowerCase() !== "all") {
      const allowed = String(coupon.applies_to_plan).toLowerCase().trim();
      const targetPlan = params.plan;
      const targetPeriod = params.cycle;
      const matches =
        allowed === targetPlan ||
        allowed === `${targetPlan}_${targetPeriod}` ||
        allowed === `${targetPeriod}_${targetPlan}`;
      if (!matches) {
        throw new CheckoutValidationError(400, `Coupon ${cleanCoupon} is not valid for ${params.plan} (${params.cycle}).`);
      }
    }

    if (coupon.discount_type === "percent") {
      discountCents = Math.round((subtotalCents * Number(coupon.discount_value || 0)) / 100);
    } else {
      discountCents = parseDecimalToCents(Number(coupon.discount_value || 0));
    }
    discountCents = Math.max(0, Math.min(discountCents, subtotalCents));
    couponCode = String(coupon.code).toUpperCase();
    discountSource = "coupon";
    discountLabel = coupon.description || `${coupon.discount_value}${coupon.discount_type === "percent" ? "%" : "$"} OFF`;
  } else {
    await referralStorage.ensureHydrated();
    const refCfg = referralStorage.getActiveConfig();
    if (params.isRenewal && !refCfg.discounts.applyOnRenewals) {
      if (cleanReferral) {
        throw new CheckoutValidationError(
          400,
          "Referral discounts apply only to eligible first-time purchases, not recurring subscription renewals."
        );
      }
    } else {
      const preview = await referralService.previewReferralDiscount({
        referralCode: cleanReferral || undefined,
        referredUserId: params.userId,
        plan: params.plan,
        cycle: params.cycle,
        subtotalCents,
      });
      if (preview.valid) {
        discountCents = Math.max(0, Math.min(preview.discountCents, subtotalCents));
        referralCode = (preview.codeUsed || cleanReferral).toUpperCase() || null;
        discountSource = "referral";
        discountLabel = `${Math.round((preview.discountBps || 0) / 100)}% REFERRAL OFF`;
      } else if (cleanReferral) {
        throw new CheckoutValidationError(400, preview.reason || "Referral code is not eligible on this order.");
      }
    }
  }

  const taxCents = Math.round(Math.max(0, subtotalCents) * (taxPercentage / 100));
  const expectedAmountCents = Math.max(0, subtotalCents - discountCents) + taxCents;

  return {
    plan: params.plan,
    cycle: params.cycle,
    currency,
    subtotalCents,
    discountCents,
    taxCents,
    expectedAmountCents,
    couponCode,
    referralCode,
    discountSource,
    discountLabel,
  };
}

export class CheckoutValidationError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const LEGACY_INVALID_PAYPAL_CLIENT_IDS = new Set([
  "BAAxlkvHkBSK_FKe9MeTzSTeTyQGBrs3nTkbrWKlwRBgoy6iBFxfQtHQknHKoneEY_D-B22eJ1bjkX-LRo",
]);

interface CachedPayPalSdkValidation {
  valid: boolean;
  supportsCardFields: boolean;
  reason?: string;
  checkedAt: number;
}

const paypalSdkValidationCache = new Map<string, CachedPayPalSdkValidation>();
const PAYPAL_SDK_CACHE_TTL_MS = 10 * 60 * 1000;

export function invalidatePayPalConfigCache(): void {
  paypalSdkValidationCache.clear();
}

async function validatePayPalSdkClientId(clientId: string): Promise<CachedPayPalSdkValidation> {
  const cleanId = clientId.trim();
  if (!cleanId || LEGACY_INVALID_PAYPAL_CLIENT_IDS.has(cleanId)) {
    return {
      valid: false,
      supportsCardFields: false,
      reason: "PayPal Checkout is using an unrecognized placeholder Client ID. Update your PayPal REST App Client ID in Admin → Payment Settings.",
      checkedAt: Date.now(),
    };
  }

  const cached = paypalSdkValidationCache.get(cleanId);
  if (cached && Date.now() - cached.checkedAt < PAYPAL_SDK_CACHE_TTL_MS) {
    return cached;
  }

  const probe = async (components: string): Promise<{ status: number; body: string } | null> => {
    try {
      const resp = await fetch(
        `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(cleanId)}&currency=USD&intent=capture&components=${components}`,
        { signal: AbortSignal.timeout(3500) }
      );
      const body = resp.ok ? "" : await resp.text().catch(() => "");
      return { status: resp.status, body };
    } catch {
      return null;
    }
  };

  const fullProbe = await probe("buttons,card-fields");
  if (!fullProbe) {
    // Network unavailable to PayPal CDN during probe; do not false-fail valid configured IDs
    const result: CachedPayPalSdkValidation = {
      valid: true,
      supportsCardFields: true,
      checkedAt: Date.now(),
    };
    paypalSdkValidationCache.set(cleanId, result);
    return result;
  }

  if (fullProbe.status >= 200 && fullProbe.status < 300) {
    const result: CachedPayPalSdkValidation = {
      valid: true,
      supportsCardFields: true,
      checkedAt: Date.now(),
    };
    paypalSdkValidationCache.set(cleanId, result);
    return result;
  }

  const buttonsProbe = await probe("buttons");
  if (buttonsProbe && buttonsProbe.status >= 200 && buttonsProbe.status < 300) {
    const result: CachedPayPalSdkValidation = {
      valid: true,
      supportsCardFields: false,
      checkedAt: Date.now(),
    };
    paypalSdkValidationCache.set(cleanId, result);
    return result;
  }

  const result: CachedPayPalSdkValidation = {
    valid: false,
    supportsCardFields: false,
    reason:
      "The configured PayPal Client ID was rejected by PayPal Checkout SDK. Update your PayPal REST App Client ID in Admin → Payment Settings.",
    checkedAt: Date.now(),
  };
  paypalSdkValidationCache.set(cleanId, result);
  return result;
}

export async function getPublicPayPalGatewayConfig(): Promise<{
  enabled: boolean;
  configured: boolean;
  clientId: string | null;
  mode: string;
  supportsCardFields: boolean;
  reason?: string;
}> {
  let gw: any = null;
  try {
    const { data } = await serverSupabase
      .from("payment_gateways")
      .select("enabled, mode, public_config")
      .eq("gateway_key", "paypal")
      .maybeSingle();
    gw = data;
  } catch {
    gw = null;
  }

  const dbClientId = String((gw?.public_config as any)?.client_id || "").trim();
  const envClientId = String(process.env.PAYPAL_CLIENT_ID || process.env.VITE_PAYPAL_CLIENT_ID || "").trim();
  const candidateId = dbClientId || envClientId;
  const mode = String(gw?.mode || process.env.PAYPAL_MODE || "live").toLowerCase();
  const enabledInDb = gw ? gw.enabled !== false : Boolean(candidateId);

  if (!enabledInDb) {
    return {
      enabled: false,
      configured: false,
      clientId: null,
      mode,
      supportsCardFields: false,
      reason: "PayPal checkout is currently disabled in Admin → Payment Settings.",
    };
  }

  if (!candidateId) {
    return {
      enabled: false,
      configured: false,
      clientId: null,
      mode,
      supportsCardFields: false,
      reason: "PayPal Client ID is not configured yet. Configure it in Admin → Payment Settings.",
    };
  }

  const sdkCheck = await validatePayPalSdkClientId(candidateId);
  if (!sdkCheck.valid) {
    return {
      enabled: false,
      configured: false,
      clientId: null,
      mode,
      supportsCardFields: false,
      reason: sdkCheck.reason,
    };
  }

  return {
    enabled: true,
    configured: true,
    clientId: candidateId,
    mode,
    supportsCardFields: sdkCheck.supportsCardFields,
  };
}

async function resolvePayPalCredentials(): Promise<{
  clientId: string;
  secret: string;
  baseUrl: string;
  webhookId?: string;
} | null> {
  try {
    const { data: gw } = await serverSupabase
      .from("payment_gateways")
      .select("enabled, mode, public_config, credentials")
      .eq("gateway_key", "paypal")
      .maybeSingle();

    const dbClientId = (gw?.public_config as any)?.client_id || "";
    const credsObj = (gw as any)?.credentials || (gw as any)?.secret_config || {};
    const dbSecret = credsObj?.client_secret || credsObj?.secret || "";
    const dbWebhookId = (gw?.public_config as any)?.webhook_id || credsObj?.webhook_id || "";
    const envClientId = process.env.PAYPAL_CLIENT_ID || "";
    const envSecret = process.env.PAYPAL_SECRET || "";
    const clientId = String(dbClientId || envClientId).trim();
    const secret = String(dbSecret || envSecret).trim();

    if (!clientId || !secret) {
      return null;
    }

    const mode = String(gw?.mode || process.env.PAYPAL_MODE || "live").toLowerCase();
    const baseUrl = mode === "sandbox" ? "https://api-m.sandbox.paypal.com" : "https://api-m.paypal.com";
    return {
      clientId,
      secret,
      baseUrl,
      webhookId: String(dbWebhookId || process.env.PAYPAL_WEBHOOK_ID || "").trim() || undefined,
    };
  } catch {
    const clientId = String(process.env.PAYPAL_CLIENT_ID || "").trim();
    const secret = String(process.env.PAYPAL_SECRET || "").trim();
    if (!clientId || !secret) return null;
    const baseUrl = String(process.env.PAYPAL_MODE || "live").toLowerCase() === "sandbox"
      ? "https://api-m.sandbox.paypal.com"
      : "https://api-m.paypal.com";
    return {
      clientId,
      secret,
      baseUrl,
      webhookId: String(process.env.PAYPAL_WEBHOOK_ID || "").trim() || undefined,
    };
  }
}

async function getPayPalAccessToken(creds: { clientId: string; secret: string; baseUrl: string }): Promise<string> {
  const auth = Buffer.from(`${creds.clientId}:${creds.secret}`).toString("base64");
  const resp = await fetch(`${creds.baseUrl}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${auth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  const data: any = await resp.json().catch(() => ({}));
  if (!resp.ok || !data?.access_token) {
    throw new CheckoutValidationError(503, data?.error_description || "Unable to authenticate with payment gateway.");
  }
  return data.access_token;
}

const livePayPalAdapter: PayPalGatewayAdapter = {
  async createOrder({ amountCents, currency, description, customId }) {
    const creds = await resolvePayPalCredentials();
    if (!creds) {
      throw new CheckoutValidationError(
        503,
        "Payment gateway credentials are not configured on the server. Please configure PayPal API secret keys."
      );
    }
    const token = await getPayPalAccessToken(creds);
    const resp = await fetch(`${creds.baseUrl}/v2/checkout/orders`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        intent: "CAPTURE",
        purchase_units: [
          {
            description,
            custom_id: customId.slice(0, 127),
            amount: {
              currency_code: currency.toUpperCase(),
              value: (Math.max(amountCents, 1) / 100).toFixed(2),
            },
          },
        ],
        application_context: {
          shipping_preference: "NO_SHIPPING",
          user_action: "PAY_NOW",
          brand_name: "GeFlow",
        },
      }),
    });
    const order: any = await resp.json().catch(() => ({}));
    if (!resp.ok || !order?.id) {
      throw new CheckoutValidationError(502, order?.message || "Payment gateway rejected order creation.");
    }
    const approveUrl = Array.isArray(order.links)
      ? order.links.find((l: any) => l.rel === "approve")?.href
      : undefined;
    return { orderId: order.id, approveUrl };
  },

  async captureOrInspectOrder(orderId: string): Promise<PayPalCaptureInspection> {
    const creds = await resolvePayPalCredentials();
    if (!creds) {
      throw new CheckoutValidationError(
        503,
        "Payment gateway verification is unavailable because PayPal server credentials are not configured."
      );
    }
    const token = await getPayPalAccessToken(creds);

    // First inspect current order status on PayPal
    const inspectResp = await fetch(`${creds.baseUrl}/v2/checkout/orders/${encodeURIComponent(orderId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const inspected: any = await inspectResp.json().catch(() => ({}));
    if (!inspectResp.ok || !inspected?.id) {
      throw new CheckoutValidationError(402, inspected?.message || "Payment order could not be verified with PayPal.");
    }

    let finalOrder = inspected;
    if (inspected.status === "APPROVED") {
      const capResp = await fetch(
        `${creds.baseUrl}/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
        }
      );
      finalOrder = await capResp.json().catch(() => ({}));
      if (!capResp.ok) {
        throw new CheckoutValidationError(402, finalOrder?.message || "Payment capture failed at PayPal.");
      }
    }

    const pu = finalOrder?.purchase_units?.[0];
    const capture = pu?.payments?.captures?.[0];
    const rawStatus = String(capture?.status || finalOrder?.status || "FAILED").toUpperCase();
    const rawAmount = capture?.amount?.value ?? pu?.amount?.value ?? "0";
    const currency = String(capture?.amount?.currency_code || pu?.amount?.currency_code || "USD").toUpperCase();
    const payerEmail = finalOrder?.payer?.email_address || undefined;

    let normalizedStatus: PayPalCaptureInspection["status"] = "FAILED";
    if (rawStatus === "COMPLETED") normalizedStatus = "COMPLETED";
    else if (rawStatus === "PENDING") normalizedStatus = "PENDING";
    else if (rawStatus === "DECLINED") normalizedStatus = "DECLINED";
    else if (rawStatus === "VOIDED") normalizedStatus = "VOIDED";
    else if (rawStatus === "CREATED") normalizedStatus = "CREATED";
    else if (rawStatus === "APPROVED") normalizedStatus = "APPROVED";

    return {
      orderId: finalOrder.id || orderId,
      status: normalizedStatus,
      captureId: capture?.id,
      amountCents: parseDecimalToCents(Number(rawAmount)),
      currency,
      payerEmail,
      raw: finalOrder,
    };
  },

  async verifyWebhookSignature({ headers, rawBody, body }) {
    const sharedSecret = String(process.env.PAYPAL_WEBHOOK_SECRET || "").trim();
    const providedHmac = String(headers["x-paypal-webhook-signature"] || headers["x-webhook-signature"] || "").trim();
    if (sharedSecret && providedHmac) {
      const expected = crypto.createHmac("sha256", sharedSecret).update(rawBody).digest("hex");
      const bufA = Buffer.from(expected, "utf8");
      const bufB = Buffer.from(providedHmac, "utf8");
      if (bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB)) {
        return true;
      }
      return false;
    }

    const creds = await resolvePayPalCredentials();
    if (!creds || !creds.webhookId) {
      return false;
    }
    const transmissionId = headers["paypal-transmission-id"];
    const transmissionTime = headers["paypal-transmission-time"];
    const transmissionSig = headers["paypal-transmission-sig"];
    const certUrl = headers["paypal-cert-url"];
    const authAlgo = headers["paypal-auth-algo"];
    if (!transmissionId || !transmissionTime || !transmissionSig || !certUrl || !authAlgo) {
      return false;
    }

    try {
      const token = await getPayPalAccessToken(creds);
      const verifyResp = await fetch(`${creds.baseUrl}/v1/notifications/verify-webhook-signature`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          auth_algo: String(authAlgo),
          cert_url: String(certUrl),
          transmission_id: String(transmissionId),
          transmission_sig: String(transmissionSig),
          transmission_time: String(transmissionTime),
          webhook_id: creds.webhookId,
          webhook_event: body,
        }),
      });
      const verifyJson: any = await verifyResp.json().catch(() => ({}));
      return verifyResp.ok && verifyJson?.verification_status === "SUCCESS";
    } catch {
      return false;
    }
  },
};

function getGatewayAdapter(): PayPalGatewayAdapter {
  if (isTestRuntime() && testGatewayAdapter) {
    return testGatewayAdapter;
  }
  return livePayPalAdapter;
}

export function isValidStripeSecretKeyFormat(secretKey: string): boolean {
  const s = secretKey.trim();
  return /^(sk|rk)_(live|test)_[0-9A-Za-z]{16,}$/.test(s);
}

export function isValidStripePublishableKeyFormat(pubKey: string): boolean {
  const p = pubKey.trim();
  return /^pk_(live|test)_[0-9A-Za-z]{16,}$/.test(p);
}

export async function resolveStripeCredentials(): Promise<{
  publishableKey: string;
  secretKey: string;
  webhookSecret?: string;
  mode: string;
  enabled: boolean;
} | null> {
  let gw: any = null;
  try {
    const { data } = await serverSupabase
      .from("payment_gateways")
      .select("enabled, mode, public_config, credentials")
      .eq("gateway_key", "stripe")
      .maybeSingle();
    gw = data;
  } catch {
    gw = null;
  }

  const dbPub = String((gw?.public_config as any)?.publishable_key || "").trim();
  const credsObj = (gw?.credentials as any) || {};
  const dbSecret = String(credsObj?.secret_key || "").trim();
  const dbWebhook = String(credsObj?.webhook_secret || "").trim();

  const publishableKey = (dbPub || String(process.env.STRIPE_PUBLISHABLE_KEY || "").trim());
  const secretKey = (dbSecret || String(process.env.STRIPE_SECRET_KEY || "").trim());
  const webhookSecret = (dbWebhook || String(process.env.STRIPE_WEBHOOK_SECRET || "").trim()) || undefined;
  const mode = String(gw?.mode || (publishableKey.startsWith("pk_test_") ? "sandbox" : "live")).toLowerCase();
  const enabled = gw ? Boolean(gw.enabled) : Boolean(publishableKey && secretKey);

  if (!secretKey || !isValidStripeSecretKeyFormat(secretKey)) {
    return null;
  }

  return {
    publishableKey,
    secretKey,
    webhookSecret,
    mode,
    enabled,
  };
}

export async function getPublicStripeGatewayConfig(): Promise<{
  enabled: boolean;
  configured: boolean;
  publishableKey: string | null;
  mode: string;
  reason?: string;
}> {
  let gw: any = null;
  try {
    const { data } = await serverSupabase
      .from("payment_gateways")
      .select("enabled, mode, public_config, credentials")
      .eq("gateway_key", "stripe")
      .maybeSingle();
    gw = data;
  } catch {
    gw = null;
  }

  const dbPub = String((gw?.public_config as any)?.publishable_key || "").trim();
  const credsObj = (gw?.credentials as any) || {};
  const dbSecret = String(credsObj?.secret_key || "").trim();

  const publishableKey = dbPub || String(process.env.STRIPE_PUBLISHABLE_KEY || "").trim();
  const secretKey = dbSecret || String(process.env.STRIPE_SECRET_KEY || "").trim();
  const mode = String(gw?.mode || (publishableKey.startsWith("pk_test_") ? "sandbox" : "live")).toLowerCase();
  const enabledInDb = gw ? Boolean(gw.enabled) : Boolean(publishableKey && secretKey);

  if (!enabledInDb) {
    return {
      enabled: false,
      configured: false,
      publishableKey: null,
      mode,
      reason: "Stripe checkout is currently disabled in Admin → Payment Settings.",
    };
  }

  if (!publishableKey || !isValidStripePublishableKeyFormat(publishableKey)) {
    return {
      enabled: enabledInDb,
      configured: false,
      publishableKey: null,
      mode,
      reason: "Stripe Publishable Key (pk_live_... or pk_test_...) is missing or invalid in Admin → Payment Settings.",
    };
  }

  if (!secretKey) {
    return {
      enabled: enabledInDb,
      configured: false,
      publishableKey: null,
      mode,
      reason: "Stripe is enabled, but Stripe Secret Key (sk_live_... or sk_test_...) is missing in Admin → Payment Settings.",
    };
  }

  if (secretKey.startsWith("whsec_")) {
    return {
      enabled: enabledInDb,
      configured: false,
      publishableKey: null,
      mode,
      reason: "A Stripe Webhook Signing Secret (whsec_...) was entered into Secret Key. Move whsec_... to Webhook Secret and enter your Secret API Key (sk_live_... or sk_test_...).",
    };
  }

  if (!isValidStripeSecretKeyFormat(secretKey)) {
    return {
      enabled: enabledInDb,
      configured: false,
      publishableKey: null,
      mode,
      reason: "Stripe Secret Key format is invalid. Expected sk_live_..., sk_test_..., rk_live_..., or rk_test_....",
    };
  }

  return {
    enabled: true,
    configured: true,
    publishableKey,
    mode,
  };
}

async function ensureStripeCustomerId(
  secretKey: string,
  email: string,
  userId: string,
  fullName?: string
): Promise<string | undefined> {
  if (!email || !email.includes("@")) return undefined;
  try {
    const searchResp = await fetch(
      `https://api.stripe.com/v1/customers/search?query=${encodeURIComponent(`metadata['user_id']:'${userId}'`)}&limit=1`,
      { headers: { Authorization: `Bearer ${secretKey}` } }
    );
    const searchJson: any = await searchResp.json().catch(() => ({}));
    if (searchResp.ok && Array.isArray(searchJson?.data) && searchJson.data[0]?.id) {
      return String(searchJson.data[0].id);
    }

    const createForm = new URLSearchParams();
    createForm.set("email", email);
    if (fullName) createForm.set("name", fullName.slice(0, 120));
    createForm.set("metadata[user_id]", userId);
    const createResp = await fetch("https://api.stripe.com/v1/customers", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: createForm.toString(),
    });
    const created: any = await createResp.json().catch(() => ({}));
    if (createResp.ok && created?.id) return String(created.id);
  } catch {
    /* non-blocking: proceed without pre-bound customer if Stripe search fails */
  }
  return undefined;
}

const liveStripeAdapter: StripeGatewayAdapter = {
  async createPaymentIntent({ amountCents, currency, description, receiptEmail, customerId, setupFutureUsage, metadata }) {
    const creds = await resolveStripeCredentials();
    if (!creds) {
      throw new CheckoutValidationError(
        503,
        "Stripe Secret Key (sk_live_... or sk_test_...) is not configured. Configure it in Admin → Payment Settings."
      );
    }

    let resolvedCustomerId = customerId;
    if (!resolvedCustomerId && setupFutureUsage === "off_session" && receiptEmail && metadata?.user_id) {
      resolvedCustomerId = await ensureStripeCustomerId(creds.secretKey, receiptEmail, metadata.user_id);
    }

    const form = new URLSearchParams();
    form.set("amount", String(Math.max(50, Math.trunc(amountCents))));
    form.set("currency", currency.toLowerCase());
    form.set("automatic_payment_methods[enabled]", "true");
    form.set("description", description.slice(0, 200));
    if (resolvedCustomerId) {
      form.set("customer", resolvedCustomerId);
    }
    if (setupFutureUsage === "off_session") {
      form.set("setup_future_usage", "off_session");
    }
    if (receiptEmail && receiptEmail.includes("@")) {
      form.set("receipt_email", receiptEmail);
    }
    for (const [k, v] of Object.entries(metadata || {})) {
      if (v !== undefined && v !== null) {
        form.set(`metadata[${k}]`, String(v).slice(0, 450));
      }
    }

    const resp = await fetch("https://api.stripe.com/v1/payment_intents", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${creds.secretKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
    });
    const pi: any = await resp.json().catch(() => ({}));
    if (!resp.ok || !pi?.id || !pi?.client_secret) {
      const rawErr = String(pi?.error?.message || "");
      const low = rawErr.toLowerCase();
      if (
        low.includes("no valid payment method types") ||
        low.includes("cannot currently make live charges") ||
        low.includes("account must be activated")
      ) {
        throw new CheckoutValidationError(
          400,
          "Stripe keys are valid, but your Stripe account has not completed live activation yet (charges_enabled: false / card_payments: inactive). Finish verification in Stripe Dashboard → Settings → Account & Payment methods."
        );
      }
      throw new CheckoutValidationError(
        502,
        rawErr || "Stripe could not initialize payment intent."
      );
    }

    return {
      paymentIntentId: String(pi.id),
      clientSecret: String(pi.client_secret),
      customerId: pi.customer ? String(pi.customer) : resolvedCustomerId,
    };
  },

  async inspectPaymentIntent(paymentIntentId: string): Promise<PayPalCaptureInspection> {
    const creds = await resolveStripeCredentials();
    if (!creds) {
      throw new CheckoutValidationError(
        503,
        "Stripe Secret Key is not configured on the server."
      );
    }

    const resp = await fetch(
      `https://api.stripe.com/v1/payment_intents/${encodeURIComponent(paymentIntentId)}?expand[]=latest_charge`,
      {
        headers: {
          Authorization: `Bearer ${creds.secretKey}`,
        },
      }
    );
    const pi: any = await resp.json().catch(() => ({}));
    if (!resp.ok || !pi?.id) {
      throw new CheckoutValidationError(
        402,
        pi?.error?.message || "PaymentIntent could not be verified with Stripe."
      );
    }

    const st = String(pi.status || "").toLowerCase();
    let normalizedStatus: PayPalCaptureInspection["status"] = "FAILED";
    if (st === "succeeded") normalizedStatus = "COMPLETED";
    else if (st === "processing" || st === "requires_action" || st === "requires_capture") normalizedStatus = "PENDING";
    else if (st === "canceled") normalizedStatus = "CANCELLED";
    else if (st === "requires_payment_method" || st === "requires_confirmation") normalizedStatus = "CREATED";

    const chargeObj = pi.latest_charge && typeof pi.latest_charge === "object" ? pi.latest_charge : null;
    const captureId = chargeObj?.id || (typeof pi.latest_charge === "string" ? pi.latest_charge : pi.id);
    const payerEmail =
      pi.receipt_email ||
      chargeObj?.billing_details?.email ||
      chargeObj?.receipt_email ||
      undefined;
    const customerId = pi.customer ? String(pi.customer) : undefined;
    const paymentMethodId =
      typeof pi.payment_method === "string"
        ? pi.payment_method
        : pi.payment_method?.id
        ? String(pi.payment_method.id)
        : undefined;

    return {
      orderId: String(pi.id),
      status: normalizedStatus,
      captureId: String(captureId),
      customerId,
      paymentMethodId,
      amountCents: Number(pi.amount_received || pi.amount || 0),
      currency: String(pi.currency || "usd").toUpperCase(),
      payerEmail,
      raw: pi,
    };
  },
};

function getStripeAdapter(): StripeGatewayAdapter {
  if (isTestRuntime() && testStripeAdapter) {
    return testStripeAdapter;
  }
  return liveStripeAdapter;
}

registerLiveAutoRenewChargeExecutor(async ({ record, periodKey, attemptNumber, amountCents, currency }): Promise<AutoRenewChargeResult> => {
  if (!record.recurringConsent || !record.autoRenew || record.provider !== "stripe" || !record.providerCustomerId || !record.providerPaymentMethodId) {
    return {
      status: "FAILED",
      failureCode: "consent_or_method_missing",
      failureReason: "No valid recurring Stripe authorization and payment method on file.",
    };
  }
  const creds = await resolveStripeCredentials();
  if (!creds) {
    return {
      status: "FAILED",
      failureCode: "gateway_not_configured",
      failureReason: "Stripe server credentials are not configured.",
    };
  }

  const idempotencyKey = `geflow_autorenew_${record.userId}_${periodKey}_${attemptNumber}`;
  const form = new URLSearchParams();
  form.set("amount", String(Math.max(50, Math.trunc(amountCents))));
  form.set("currency", currency.toLowerCase());
  form.set("customer", record.providerCustomerId);
  form.set("payment_method", record.providerPaymentMethodId);
  form.set("off_session", "true");
  form.set("confirm", "true");
  form.set("description", `GeFlow ${record.plan} (${record.cycle}) automatic renewal`);
  form.set("metadata[user_id]", record.userId);
  form.set("metadata[plan]", record.paidTier || record.plan);
  form.set("metadata[cycle]", record.upcomingCycle || record.cycle);
  form.set("metadata[is_renewal]", "true");
  form.set("metadata[period_key]", periodKey);

  try {
    const resp = await fetch("https://api.stripe.com/v1/payment_intents", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${creds.secretKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
        "Idempotency-Key": idempotencyKey,
      },
      body: form.toString(),
    });
    const pi: any = await resp.json().catch(() => ({}));
    if (resp.ok && pi?.status === "succeeded") {
      return {
        status: "SUCCEEDED",
        orderId: String(pi.id),
        captureId: typeof pi.latest_charge === "string" ? pi.latest_charge : pi.id,
        amountCents: Number(pi.amount_received || pi.amount || amountCents),
        currency: String(pi.currency || currency).toUpperCase(),
        paymentMethodLabel: record.paymentMethodLabel,
      };
    }

    const piErr = pi?.error || pi?.last_payment_error || {};
    const status = String(pi?.status || "").toLowerCase();
    if (status === "requires_action" || piErr?.code === "authentication_required") {
      return {
        status: "REQUIRES_ACTION",
        orderId: pi?.id ? String(pi.id) : null,
        failureCode: "authentication_required",
        failureReason: piErr?.message || "Card issuer requires 3D Secure authentication for renewal.",
      };
    }
    if (status === "processing") {
      return {
        status: "PENDING",
        orderId: pi?.id ? String(pi.id) : null,
        failureCode: "processing",
        failureReason: "Renewal payment is processing at bank.",
      };
    }
    return {
      status: "FAILED",
      orderId: pi?.id ? String(pi.id) : null,
      failureCode: String(piErr?.decline_code || piErr?.code || "payment_failed"),
      failureReason: String(piErr?.message || "Automatic renewal payment was declined by card issuer."),
    };
  } catch (err: any) {
    return {
      status: "FAILED",
      failureCode: "network_error",
      failureReason: err?.message || "Network error communicating with Stripe for renewal.",
    };
  }
});

export function verifyStripeWebhookSignature(
  signatureHeader: string | undefined,
  rawBody: string,
  webhookSecret: string,
  toleranceSeconds = 300
): boolean {
  if (!signatureHeader || !rawBody || !webhookSecret) return false;
  const parts = signatureHeader.split(",").map((p) => p.trim());
  let timestampStr = "";
  const signatures: string[] = [];
  for (const part of parts) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const k = part.slice(0, eqIdx).trim();
    const v = part.slice(eqIdx + 1).trim();
    if (k === "t") timestampStr = v;
    else if (k === "v1" && v) signatures.push(v);
  }
  const timestamp = Number(timestampStr);
  if (!Number.isFinite(timestamp) || signatures.length === 0) return false;

  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - timestamp) > toleranceSeconds) {
    return false;
  }

  const expected = crypto
    .createHmac("sha256", webhookSecret)
    .update(`${timestampStr}.${rawBody}`, "utf8")
    .digest("hex");
  const expectedBuf = Buffer.from(expected, "utf8");

  return signatures.some((sig) => {
    const sigBuf = Buffer.from(sig, "utf8");
    return sigBuf.length === expectedBuf.length && crypto.timingSafeEqual(expectedBuf, sigBuf);
  });
}

export async function createCheckoutOrder(params: {
  userId: string;
  email: string;
  fullName?: string;
  plan: string;
  cycle: string;
  couponCode?: string | null;
  referralCode?: string | null;
  currency?: string | null;
  gateway?: "paypal" | "stripe";
  isRenewal?: boolean;
  recurringConsent?: boolean;
  consentSource?: string | null;
}): Promise<{
  orderId: string;
  approveUrl?: string;
  clientSecret?: string;
  gateway: "paypal" | "stripe";
  quote: Awaited<ReturnType<typeof resolveAuthoritativePlanQuote>>;
}> {
  const norm = normalizeCheckoutPlanAndCycle(params.plan, params.cycle);
  if (!norm.valid || !norm.plan || !norm.cycle) {
    throw new CheckoutValidationError(400, norm.error || "Invalid plan or billing cycle.");
  }

  const quote = await resolveAuthoritativePlanQuote({
    plan: norm.plan,
    cycle: norm.cycle,
    userId: params.userId,
    couponCode: params.couponCode,
    referralCode: params.referralCode,
    requestedCurrency: params.currency,
    isRenewal: params.isRenewal,
  });

  if (quote.expectedAmountCents <= 0) {
    throw new CheckoutValidationError(400, "Order total must be greater than zero for gateway checkout.");
  }

  const chosenGateway: "paypal" | "stripe" = params.gateway === "stripe" ? "stripe" : "paypal";
  const now = new Date().toISOString();
  // Only store recurring consent when explicitly checked by user on Monthly/Yearly Stripe checkout
  const recurringConsent = chosenGateway === "stripe" && quote.cycle !== "lifetime" && Boolean(params.recurringConsent);

  if (chosenGateway === "stripe") {
    const stripeAdapter = getStripeAdapter();
    const createdPi = await stripeAdapter.createPaymentIntent({
      amountCents: quote.expectedAmountCents,
      currency: quote.currency,
      description: `GeFlow ${quote.plan} plan (${quote.cycle})`,
      receiptEmail: params.email,
      setupFutureUsage: recurringConsent ? "off_session" : null,
      metadata: {
        user_id: params.userId,
        plan: quote.plan,
        cycle: quote.cycle,
        coupon_code: quote.couponCode || "",
        referral_code: quote.referralCode || "",
        is_renewal: params.isRenewal ? "true" : "false",
        recurring_consent: recurringConsent ? "true" : "false",
      },
    });

    const orderRecord: CheckoutOrderRecord = {
      orderId: createdPi.paymentIntentId,
      userId: params.userId,
      email: params.email,
      fullName: params.fullName || params.email.split("@")[0] || "Customer",
      plan: quote.plan,
      cycle: quote.cycle,
      currency: quote.currency,
      subtotalCents: quote.subtotalCents,
      discountCents: quote.discountCents,
      taxCents: quote.taxCents,
      expectedAmountCents: quote.expectedAmountCents,
      couponCode: quote.couponCode,
      referralCode: quote.referralCode,
      discountSource: quote.discountSource,
      isRenewal: Boolean(params.isRenewal),
      recurringConsent,
      consentSource: recurringConsent ? (params.consentSource || "checkout_checkbox") : null,
      providerCustomerId: createdPi.customerId || null,
      providerPaymentMethodId: null,
      status: "created",
      gateway: "stripe",
      paymentMethod: "Stripe Card",
      captureId: null,
      payerEmail: null,
      consumedAt: null,
      invoiceNumber: null,
      createdAt: now,
      updatedAt: now,
    };

    const store = readStore();
    store.orders[createdPi.paymentIntentId] = orderRecord;
    writeStore(store);

    try {
      await serverSupabase.from("payment_transactions").insert({
        user_id: params.userId,
        provider: "stripe",
        provider_order_id: createdPi.paymentIntentId,
        plan: quote.plan,
        cycle: quote.cycle,
        amount: +(quote.expectedAmountCents / 100).toFixed(2),
        currency: quote.currency,
        status: "created",
        payer_email: params.email,
        method: "stripe",
        created_at: now,
        updated_at: now,
      });
    } catch {
      /* local checkout store still enforces authoritative order state */
    }

    return {
      orderId: createdPi.paymentIntentId,
      clientSecret: createdPi.clientSecret,
      gateway: "stripe",
      quote,
    };
  }

  const adapter = getGatewayAdapter();
  const created = await adapter.createOrder({
    amountCents: quote.expectedAmountCents,
    currency: quote.currency,
    description: `GeFlow ${quote.plan} plan (${quote.cycle})`,
    customId: `${params.userId}:${quote.plan}:${quote.cycle}`,
  });

  const orderRecord: CheckoutOrderRecord = {
    orderId: created.orderId,
    userId: params.userId,
    email: params.email,
    fullName: params.fullName || params.email.split("@")[0] || "Customer",
    plan: quote.plan,
    cycle: quote.cycle,
    currency: quote.currency,
    subtotalCents: quote.subtotalCents,
    discountCents: quote.discountCents,
    taxCents: quote.taxCents,
    expectedAmountCents: quote.expectedAmountCents,
    couponCode: quote.couponCode,
    referralCode: quote.referralCode,
    discountSource: quote.discountSource,
    isRenewal: Boolean(params.isRenewal),
    recurringConsent: false,
    consentSource: null,
    status: "created",
    gateway: "paypal",
    paymentMethod: "PayPal",
    captureId: null,
    payerEmail: null,
    consumedAt: null,
    invoiceNumber: null,
    createdAt: now,
    updatedAt: now,
  };

  const store = readStore();
  store.orders[created.orderId] = orderRecord;
  writeStore(store);

  // Best-effort mirror to payment_transactions table
  try {
    await serverSupabase.from("payment_transactions").insert({
      user_id: params.userId,
      provider: "paypal",
      provider_order_id: created.orderId,
      plan: quote.plan,
      cycle: quote.cycle,
      amount: +(quote.expectedAmountCents / 100).toFixed(2),
      currency: quote.currency,
      status: "created",
      payer_email: params.email,
      method: "paypal",
      created_at: now,
      updated_at: now,
    });
  } catch {
    /* local checkout store still enforces authoritative order state */
  }

  return {
    orderId: created.orderId,
    approveUrl: created.approveUrl,
    gateway: "paypal",
    quote,
  };
}

async function checkUserHasOwnedBusiness(userId: string): Promise<boolean> {
  if (!userId) return false;
  try {
    const queryDb = async (client: any): Promise<number> => {
      try {
        const res = await client
          .from("businesses")
          .select("id")
          .eq("owner_user_id", userId)
          .limit(1);
        return Array.isArray(res?.data) ? res.data.length : 0;
      } catch {
        return 0;
      }
    };
    const [srvCount, bgCount] = await Promise.all([
      queryDb(serverSupabase),
      queryDb(bgSupabase),
    ]);
    return srvCount > 0 || bgCount > 0;
  } catch {
    return false;
  }
}

export async function getCheckoutOrderStatus(params: {
  orderId: string;
  callerUserId: string;
  callerEmail?: string | null;
  isAdminCaller?: boolean;
}): Promise<{
  success: true;
  orderId: string;
  status: CheckoutOrderStatus;
  plan: PaidPlanKey;
  cycle: BillingCycleKey;
  amount: number;
  currency: string;
  invoiceNumber: string | null;
  hasBusiness: boolean;
  needsBusinessSetup: boolean;
}> {
  const cleanOrderId = String(params.orderId || "").trim();
  if (!cleanOrderId) {
    throw new CheckoutValidationError(400, "Order ID is required.");
  }
  const store = readStore();
  let order = store.orders[cleanOrderId];
  if (!order) {
    const { data: txRow } = await serverSupabase
      .from("payment_transactions")
      .select("*")
      .eq("provider_order_id", cleanOrderId)
      .maybeSingle();
    if (!txRow) {
      throw new CheckoutValidationError(404, "Payment order record not found.");
    }
    const norm = normalizeCheckoutPlanAndCycle(txRow.plan, txRow.cycle);
    if (!norm.valid || !norm.plan || !norm.cycle) {
      throw new CheckoutValidationError(400, "Stored order has an invalid plan or cycle.");
    }
    order = {
      orderId: cleanOrderId,
      userId: String(txRow.user_id || ""),
      email: String(txRow.payer_email || params.callerEmail || ""),
      fullName: String(txRow.payer_email || "Customer").split("@")[0],
      plan: norm.plan,
      cycle: norm.cycle,
      currency: String(txRow.currency || "USD").toUpperCase(),
      subtotalCents: parseDecimalToCents(Number(txRow.amount || 0)),
      discountCents: 0,
      taxCents: 0,
      expectedAmountCents: parseDecimalToCents(Number(txRow.amount || 0)),
      couponCode: null,
      referralCode: null,
      discountSource: "none",
      status: (String(txRow.status || "created").toLowerCase() as CheckoutOrderStatus) || "created",
      paymentMethod: "PayPal",
      captureId: txRow.provider_capture_id || null,
      payerEmail: txRow.payer_email || null,
      consumedAt: txRow.status === "completed" || txRow.status === "captured" ? txRow.updated_at || txRow.created_at : null,
      invoiceNumber: `INV-${cleanOrderId.slice(-8).toUpperCase()}`,
      createdAt: txRow.created_at || new Date().toISOString(),
      updatedAt: txRow.updated_at || new Date().toISOString(),
    };
  }
  if (!params.isAdminCaller && order.userId && order.userId !== params.callerUserId) {
    throw new CheckoutValidationError(403, "This payment order belongs to a different user account.");
  }
  const targetUserId = order.userId || params.callerUserId;
  const hasBusiness = await checkUserHasOwnedBusiness(targetUserId);
  const ownerEmail = String(order.payerEmail || order.email || params.callerEmail || "").toLowerCase();
  const isAdminAccount = ownerEmail === "gepardwebs@gmail.com";
  return {
    success: true,
    orderId: cleanOrderId,
    status: order.status,
    plan: order.plan,
    cycle: order.cycle,
    amount: +(order.expectedAmountCents / 100).toFixed(2),
    currency: order.currency,
    invoiceNumber: order.invoiceNumber || null,
    hasBusiness,
    needsBusinessSetup: order.status === "completed" && !isAdminAccount && !hasBusiness,
  };
}

export async function verifyAndActivateCheckoutOrder(params: {
  orderId: string;
  callerUserId: string | null;
  callerEmail?: string | null;
  isAdminCaller?: boolean;
  requestedPlan?: string | null;
  requestedCycle?: string | null;
  fullName?: string | null;
  referralCode?: string | null;
  source?: "client_capture" | "webhook";
}): Promise<{
  success: true;
  status: "COMPLETED";
  alreadyActivated?: boolean;
  orderId: string;
  plan: PaidPlanKey;
  cycle: BillingCycleKey;
  amount: number;
  currency: string;
  method: string;
  payerEmail: string;
  invoiceNumber: string;
  userId: string;
  hasBusiness: boolean;
  needsBusinessSetup: boolean;
}> {
  const orderId = String(params.orderId || "").trim();
  if (!orderId) {
    throw new CheckoutValidationError(400, "Verified payment orderId is required.");
  }

  if (inFlightOrderLocks.has(orderId)) {
    throw new CheckoutValidationError(409, "Order verification is already in progress.");
  }
  inFlightOrderLocks.add(orderId);

  try {
    const store = readStore();
    let order = store.orders[orderId];

    if (!order) {
      // Check Supabase payment_transactions for orders created earlier
      const { data: txRow } = await serverSupabase
        .from("payment_transactions")
        .select("*")
        .eq("provider_order_id", orderId)
        .maybeSingle();

      if (!txRow) {
        throw new CheckoutValidationError(404, "Payment order record not found. Initiate checkout before activating.");
      }

      const norm = normalizeCheckoutPlanAndCycle(txRow.plan, txRow.cycle);
      if (!norm.valid || !norm.plan || !norm.cycle) {
        throw new CheckoutValidationError(400, "Stored order has an invalid plan or cycle.");
      }
      order = {
        orderId,
        userId: String(txRow.user_id || ""),
        email: String(txRow.payer_email || params.callerEmail || ""),
        fullName: params.fullName || String(txRow.payer_email || "Customer").split("@")[0],
        plan: norm.plan,
        cycle: norm.cycle,
        currency: String(txRow.currency || "USD").toUpperCase(),
        subtotalCents: parseDecimalToCents(Number(txRow.amount || 0)),
        discountCents: 0,
        taxCents: 0,
        expectedAmountCents: parseDecimalToCents(Number(txRow.amount || 0)),
        couponCode: null,
        referralCode: null,
        discountSource: "none",
        status: (String(txRow.status || "created").toLowerCase() as CheckoutOrderStatus) || "created",
        paymentMethod: "PayPal",
        captureId: txRow.provider_capture_id || null,
        payerEmail: txRow.payer_email || null,
        consumedAt: txRow.status === "completed" || txRow.status === "captured" ? txRow.updated_at || txRow.created_at : null,
        invoiceNumber: `INV-${orderId.slice(-8).toUpperCase()}`,
        createdAt: txRow.created_at || new Date().toISOString(),
        updatedAt: txRow.updated_at || new Date().toISOString(),
      };
      store.orders[orderId] = order;
      writeStore(store);
    }

    // 1. Ownership check (cannot claim another user's order!)
    if (params.source !== "webhook") {
      if (!params.callerUserId) {
        throw new CheckoutValidationError(401, "Authentication required to verify and activate a subscription.");
      }
      if (!params.isAdminCaller && order.userId && order.userId !== params.callerUserId) {
        throw new CheckoutValidationError(403, "This payment order belongs to a different user account.");
      }
    }

    // 2. Plan & cycle integrity check (cannot swap standard order for premium/lifetime!)
    if (params.requestedPlan || params.requestedCycle) {
      const reqNorm = normalizeCheckoutPlanAndCycle(
        params.requestedPlan || order.plan,
        params.requestedCycle || order.cycle
      );
      if (!reqNorm.valid || reqNorm.plan !== order.plan || reqNorm.cycle !== order.cycle) {
        throw new CheckoutValidationError(
          403,
          `Order plan mismatch: order was created for ${order.plan} (${order.cycle}), not ${params.requestedPlan}/${params.requestedCycle}.`
        );
      }
    }

    // 3. Idempotent return if this order already completed activation for the same user & plan
    if (order.status === "completed" && order.consumedAt) {
      const invoiceNumber = order.invoiceNumber || `INV-${orderId.slice(-8).toUpperCase()}`;
      const hasBusiness = await checkUserHasOwnedBusiness(order.userId);
      const ownerEmail = String(order.payerEmail || order.email || params.callerEmail || "").toLowerCase();
      const isAdminAccount = ownerEmail === "gepardwebs@gmail.com";
      return {
        success: true,
        status: "COMPLETED",
        alreadyActivated: true,
        orderId,
        plan: order.plan,
        cycle: order.cycle,
        amount: +(order.expectedAmountCents / 100).toFixed(2),
        currency: order.currency,
        method: order.paymentMethod,
        payerEmail: order.payerEmail || order.email,
        invoiceNumber,
        userId: order.userId,
        hasBusiness,
        needsBusinessSetup: !isAdminAccount && !hasBusiness,
      };
    }

    if (order.status === "refunded" || order.status === "cancelled") {
      throw new CheckoutValidationError(402, `Payment order cannot be activated because its status is ${order.status}.`);
    }

    // 4. Authoritative payment gateway verification (Stripe PaymentIntent or PayPal Order)
    const isStripeOrder =
      order.gateway === "stripe" ||
      orderId.startsWith("pi_") ||
      String(order.paymentMethod || "").toLowerCase().includes("stripe");

    const inspection = isStripeOrder
      ? await getStripeAdapter().inspectPaymentIntent(orderId)
      : await getGatewayAdapter().captureOrInspectOrder(orderId);

    if (inspection.status !== "COMPLETED") {
      order.status =
        inspection.status === "PENDING"
          ? "pending"
          : inspection.status === "CANCELLED"
          ? "cancelled"
          : "failed";
      order.failureReason = `Payment gateway status: ${inspection.status}`;
      order.updatedAt = new Date().toISOString();
      store.orders[orderId] = order;
      writeStore(store);

      try {
        await serverSupabase
          .from("payment_transactions")
          .update({ status: order.status, updated_at: order.updatedAt })
          .eq("provider_order_id", orderId);
      } catch {
        /* ignore */
      }

      throw new CheckoutValidationError(
        402,
        `Payment not completed (gateway status: ${inspection.status}). Subscription access was not granted.`
      );
    }

    // 5. Strict amount and currency match check (allows 1 cent rounding difference)
    if (inspection.currency.toUpperCase() !== order.currency.toUpperCase()) {
      order.status = "failed";
      order.failureReason = `Currency mismatch: expected ${order.currency}, got ${inspection.currency}`;
      order.updatedAt = new Date().toISOString();
      store.orders[orderId] = order;
      writeStore(store);
      throw new CheckoutValidationError(403, "Payment currency mismatch. Activation blocked.");
    }

    if (inspection.amountCents + 1 < order.expectedAmountCents) {
      order.status = "failed";
      order.failureReason = `Amount mismatch: expected ${order.expectedAmountCents} cents, got ${inspection.amountCents} cents`;
      order.updatedAt = new Date().toISOString();
      store.orders[orderId] = order;
      writeStore(store);
      throw new CheckoutValidationError(
        403,
        "Captured payment amount does not match the required plan price. Activation blocked."
      );
    }

    // 6. Atomically consume order BEFORE writing entitlements
    const now = new Date().toISOString();
    let invoicePrefix = "INV";
    try {
      const { data: platCfg } = await serverSupabase
        .from("platform_settings")
        .select("invoice_prefix")
        .limit(1)
        .maybeSingle();
      const rawPrefix = String((platCfg as any)?.invoice_prefix || "").trim().replace(/-+$/, "");
      if (rawPrefix) invoicePrefix = rawPrefix;
    } catch {
      /* default INV */
    }
    const invoiceNum = order.invoiceNumber || `${invoicePrefix}-${orderId.slice(-8).toUpperCase()}`;
    const payerEmail = inspection.payerEmail || order.email;
    const paidAmount = +(order.expectedAmountCents / 100).toFixed(2);
    const paymentLabel = isStripeOrder
      ? `Stripe Card (${payerEmail || "Verified"})`
      : `PayPal (${payerEmail || "Verified"})`;

    order.gateway = isStripeOrder ? "stripe" : "paypal";
    order.status = "completed";
    order.consumedAt = now;
    order.captureId = inspection.captureId || orderId;
    order.payerEmail = payerEmail;
    order.paymentMethod = paymentLabel;
    order.invoiceNumber = invoiceNum;
    order.providerCustomerId = inspection.customerId || order.providerCustomerId || null;
    order.providerPaymentMethodId = inspection.paymentMethodId || order.providerPaymentMethodId || null;
    order.updatedAt = now;
    store.orders[orderId] = order;
    writeStore(store);

    // 7. Persist verified entitlement records using lifecycle engine (calendar-accurate UTC & period extension)
    const resolvedFullName = params.fullName || order.fullName || payerEmail?.split("@")[0] || "Customer";
    const profilePlanSlug = order.plan;
    const lifecycleRec = await recordVerifiedSubscriptionActivation({
      userId: order.userId,
      plan: order.plan,
      cycle: order.cycle,
      amount: paidAmount,
      currency: order.currency,
      orderId,
      provider: isStripeOrder ? "stripe" : "paypal",
      paymentMethodLabel: paymentLabel,
      isRenewal: Boolean(order.isRenewal),
      recurringConsent: Boolean(order.recurringConsent),
      consentSource: order.consentSource || undefined,
      providerCustomerId: order.providerCustomerId || null,
      providerPaymentMethodId: order.providerPaymentMethodId || null,
    });
    const nextBillingIso = lifecycleRec.expiryDate;

    try {
      await serverSupabase
        .from("subscriptions")
        .update({ status: "superseded", updated_at: now })
        .eq("owner_user_id", order.userId)
        .in("status", ["active", "trialing", "suspended"]);
    } catch {
      /* continue */
    }

    await Promise.allSettled([
      serverSupabase
        .from("payment_transactions")
        .update({
          status: "completed",
          provider_capture_id: order.captureId,
          payer_email: payerEmail,
          updated_at: now,
        })
        .eq("provider_order_id", orderId),
      serverSupabase
        .from("profiles")
        .update({
          plan: profilePlanSlug,
          status: "active",
          last_active: now,
          updated_at: now,
        })
        .eq("user_id", order.userId),
      bgSupabase
        .from("profiles")
        .update({
          plan: profilePlanSlug,
          status: "active",
          last_active: now,
          updated_at: now,
        })
        .eq("user_id", order.userId),
      serverSupabase.auth.admin.updateUserById(order.userId, {
        user_metadata: {
          plan: profilePlanSlug,
          ...(resolvedFullName ? { full_name: resolvedFullName } : {}),
        },
      }),
      serverSupabase.from("subscriptions").insert({
        owner_user_id: order.userId,
        tier: order.plan,
        cycle: order.cycle,
        status: "active",
        amount: paidAmount,
        next_billing_date: nextBillingIso,
        created_at: now,
        updated_at: now,
      }),
      serverSupabase.from("invoices").insert({
        invoice_number: invoiceNum,
        owner_user_id: order.userId,
        client_name: resolvedFullName,
        billing_email: order.email || payerEmail || "billing@customer.com",
        plan: order.plan,
        payment_method: paymentLabel,
        amount: paidAmount,
        status: "paid",
        issue_date: now.slice(0, 10),
        created_at: now,
      }),
    ]);

    // Increment coupon usage when applicable
    if (order.couponCode) {
      try {
        const { data: cRow } = await serverSupabase
          .from("coupons")
          .select("id, used_count")
          .ilike("code", order.couponCode)
          .maybeSingle();
        if (cRow?.id) {
          await serverSupabase
            .from("coupons")
            .update({ used_count: Number(cRow.used_count || 0) + 1 })
            .eq("id", cRow.id);
        }
      } catch {
        /* ignore */
      }
    }

    // Referral attribution & verified commission
    try {
      const normalizedPlan = normalizePlanTier(order.plan, order.cycle);
      referralService.syncUserEligibilityOnSubscriptionChange({
        userId: order.userId,
        newPlan: normalizedPlan,
        newStatus: "active",
        reason: `Verified payment completed (${order.plan}/${order.cycle})`,
      });

      const effectiveRefCode = order.referralCode || (params.referralCode ? String(params.referralCode).trim().toUpperCase() : "");
      if (effectiveRefCode) {
        await referralService.attributeReferral({
          referredUserId: order.userId,
          referredEmail: order.email || payerEmail || undefined,
          referralCode: effectiveRefCode,
          source: "checkout_code",
        });
      }

      await referralService.processVerifiedPaymentEvent({
        paymentId: order.captureId || orderId,
        userId: order.userId,
        planTier: normalizedPlan,
        cycle: order.cycle,
        grossAmountCents: order.subtotalCents,
        discountAmountCents: order.discountCents,
        taxCents: order.taxCents,
        feeCents: 0,
        addOnCents: 0,
        netEligibleCents: Math.max(0, order.subtotalCents - order.discountCents),
        webhookVerified: true,
        eventType: order.isRenewal ? "subscription_renewal" : "subscription_purchase",
      });
    } catch (refErr) {
      console.warn("Notice running referral hook after verified payment:", refErr);
    }

    const hasBusiness = await checkUserHasOwnedBusiness(order.userId);
    const ownerEmail = String(payerEmail || order.email || params.callerEmail || "").toLowerCase();
    const isAdminAccount = ownerEmail === "gepardwebs@gmail.com";

    return {
      success: true,
      status: "COMPLETED",
      orderId,
      plan: order.plan,
      cycle: order.cycle,
      amount: paidAmount,
      currency: order.currency,
      method: paymentLabel,
      payerEmail: payerEmail || order.email,
      invoiceNumber: invoiceNum,
      userId: order.userId,
      hasBusiness,
      needsBusinessSetup: !isAdminAccount && !hasBusiness,
    };
  } finally {
    inFlightOrderLocks.delete(orderId);
  }
}

export async function processPayPalWebhookEvent(params: {
  headers: Record<string, string | string[] | undefined>;
  rawBody: string;
  body: any;
}): Promise<{ status: number; payload: Record<string, any> }> {
  const adapter = getGatewayAdapter();
  const signatureOk = await adapter.verifyWebhookSignature({
    headers: params.headers,
    rawBody: params.rawBody,
    body: params.body,
  });

  if (!signatureOk) {
    return {
      status: 401,
      payload: { success: false, error: "Invalid or unverified webhook signature." },
    };
  }

  const event = params.body || {};
  const eventId = String(event.id || "").trim();
  const eventType = String(event.event_type || "").toUpperCase().trim();
  if (!eventId || !eventType) {
    return {
      status: 400,
      payload: { success: false, error: "Malformed webhook payload: id and event_type required." },
    };
  }

  const store = readStore();
  if (store.processedWebhooks[eventId]) {
    return {
      status: 200,
      payload: { success: true, duplicate: true, eventId, eventType },
    };
  }

  const resource = event.resource || {};
  const orderId = String(
    resource?.supplementary_data?.related_ids?.order_id ||
      resource?.order_id ||
      resource?.id ||
      ""
  ).trim();
  const captureId = String(resource?.id || "").trim();

  if (eventType === "PAYMENT.CAPTURE.COMPLETED") {
    if (orderId && store.orders[orderId]) {
      await verifyAndActivateCheckoutOrder({
        orderId,
        callerUserId: store.orders[orderId].userId,
        source: "webhook",
      });
    }
  } else if (eventType === "PAYMENT.CAPTURE.DENIED" || eventType === "PAYMENT.CAPTURE.DECLINED") {
    if (orderId && store.orders[orderId]) {
      store.orders[orderId].status = "failed";
      store.orders[orderId].failureReason = `Webhook ${eventType}`;
      store.orders[orderId].updatedAt = new Date().toISOString();
      writeStore(store);
    }
  } else if (eventType === "PAYMENT.CAPTURE.REFUNDED" || eventType === "PAYMENT.CAPTURE.REVERSED") {
    const matchedOrder =
      (orderId && store.orders[orderId]) ||
      Object.values(store.orders).find((o) => o.captureId === captureId);

    if (matchedOrder) {
      matchedOrder.status = "refunded";
      matchedOrder.updatedAt = new Date().toISOString();
      store.orders[matchedOrder.orderId] = matchedOrder;
      writeStore(store);

      const now = matchedOrder.updatedAt;
      await Promise.allSettled([
        serverSupabase
          .from("payment_transactions")
          .update({ status: "refunded", updated_at: now })
          .eq("provider_order_id", matchedOrder.orderId),
        serverSupabase
          .from("profiles")
          .update({ plan: "free", updated_at: now })
          .eq("user_id", matchedOrder.userId),
        serverSupabase
          .from("subscriptions")
          .update({ status: "refunded", updated_at: now })
          .eq("owner_user_id", matchedOrder.userId)
          .eq("status", "active"),
      ]);

      try {
        await recordRefundOrChargebackLifecycle({
          userId: matchedOrder.userId,
          orderId: matchedOrder.orderId,
          type: eventType === "PAYMENT.CAPTURE.REVERSED" ? "chargeback" : "refund",
          reason: `PayPal webhook ${eventType}`,
        });
      } catch {
        /* ignore */
      }
      try {
        await referralService.processRefundOrChargeback({
          paymentId: matchedOrder.captureId || matchedOrder.orderId,
          userId: matchedOrder.userId,
          type: eventType === "PAYMENT.CAPTURE.REVERSED" ? "chargeback" : "refund",
          reason: `PayPal webhook ${eventType}`,
        });
      } catch {
        /* ignore */
      }
    }
  }

  const latestStore = readStore();
  latestStore.processedWebhooks[eventId] = {
    eventId,
    eventType,
    processedAt: new Date().toISOString(),
  };
  writeStore(latestStore);

  return {
    status: 200,
    payload: { success: true, eventId, eventType },
  };
}

export async function processStripeWebhookEvent(params: {
  signatureHeader: string | undefined;
  rawBody: string;
  body: any;
}): Promise<{ status: number; payload: Record<string, any> }> {
  const creds = await resolveStripeCredentials();
  const webhookSecret = creds?.webhookSecret || String(process.env.STRIPE_WEBHOOK_SECRET || "").trim();

  if (!webhookSecret) {
    return {
      status: 503,
      payload: { success: false, error: "Stripe webhook secret is not configured." },
    };
  }

  const signatureOk = verifyStripeWebhookSignature(params.signatureHeader, params.rawBody, webhookSecret);
  if (!signatureOk) {
    return {
      status: 401,
      payload: { success: false, error: "Invalid Stripe webhook signature." },
    };
  }

  const event = params.body || {};
  const eventId = String(event.id || "").trim();
  const eventType = String(event.type || "").trim();
  if (!eventId || !eventType) {
    return {
      status: 400,
      payload: { success: false, error: "Malformed Stripe webhook payload: id and type required." },
    };
  }

  const store = readStore();
  if (store.processedWebhooks[eventId]) {
    return {
      status: 200,
      payload: { success: true, duplicate: true, eventId, eventType },
    };
  }

  const obj = event?.data?.object || {};
  const paymentIntentId = String(
    obj?.object === "payment_intent" ? obj.id : obj?.payment_intent || ""
  ).trim();

  if (eventType === "payment_intent.succeeded") {
    if (paymentIntentId && store.orders[paymentIntentId]) {
      await verifyAndActivateCheckoutOrder({
        orderId: paymentIntentId,
        callerUserId: store.orders[paymentIntentId].userId,
        source: "webhook",
      });
    }
  } else if (eventType === "payment_intent.payment_failed" || eventType === "payment_intent.canceled") {
    if (paymentIntentId && store.orders[paymentIntentId]) {
      store.orders[paymentIntentId].status = eventType === "payment_intent.canceled" ? "cancelled" : "failed";
      store.orders[paymentIntentId].failureReason = `Stripe webhook ${eventType}`;
      store.orders[paymentIntentId].updatedAt = new Date().toISOString();
      writeStore(store);
    }
  } else if (eventType === "charge.refunded" || eventType === "charge.dispute.created") {
    const matchedOrder =
      (paymentIntentId && store.orders[paymentIntentId]) ||
      Object.values(store.orders).find((o) => o.captureId === String(obj?.id || ""));

    if (matchedOrder) {
      matchedOrder.status = "refunded";
      matchedOrder.updatedAt = new Date().toISOString();
      store.orders[matchedOrder.orderId] = matchedOrder;
      writeStore(store);

      const now = matchedOrder.updatedAt;
      await Promise.allSettled([
        serverSupabase
          .from("payment_transactions")
          .update({ status: "refunded", updated_at: now })
          .eq("provider_order_id", matchedOrder.orderId),
        serverSupabase
          .from("profiles")
          .update({ plan: "free", updated_at: now })
          .eq("user_id", matchedOrder.userId),
        serverSupabase
          .from("subscriptions")
          .update({ status: "refunded", updated_at: now })
          .eq("owner_user_id", matchedOrder.userId)
          .eq("status", "active"),
      ]);

      try {
        await recordRefundOrChargebackLifecycle({
          userId: matchedOrder.userId,
          orderId: matchedOrder.orderId,
          type: eventType === "charge.dispute.created" ? "chargeback" : "refund",
          reason: `Stripe webhook ${eventType}`,
        });
      } catch {
        /* ignore */
      }
      try {
        await referralService.processRefundOrChargeback({
          paymentId: matchedOrder.captureId || matchedOrder.orderId,
          userId: matchedOrder.userId,
          type: eventType === "charge.dispute.created" ? "chargeback" : "refund",
          reason: `Stripe webhook ${eventType}`,
        });
      } catch {
        /* ignore */
      }
    }
  }

  const latestStore = readStore();
  latestStore.processedWebhooks[eventId] = {
    eventId,
    eventType,
    processedAt: new Date().toISOString(),
  };
  writeStore(latestStore);

  return {
    status: 200,
    payload: { success: true, eventId, eventType },
  };
}

export function getCheckoutOrderForTests(orderId: string): CheckoutOrderRecord | null {
  const store = readStore();
  return store.orders[orderId] || null;
}

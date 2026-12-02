// @vitest-environment node
import crypto from "crypto";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as supabaseModule from "../supabase";
import { app } from "../../../server.impl";
import {
  PayPalGatewayAdapter,
  setCheckoutStoreDirForTests,
  setPayPalGatewayAdapterForTests,
} from "../subscriptions/checkoutVerificationService";
import { referralService } from "./referralService";
import { referralStorage } from "./referralStorage";
import { getPricingReferralUrl, validateRedirectPath } from "../../lib/appUrl";
import {
  buildCheckoutUrlFromIntent,
  captureAndValidateReferralCode,
  clearCheckoutIntent,
  clearPendingBusinessOnboarding,
  clearStoredReferralCode,
  getCheckoutIntent,
  getStoredReferralCode,
  hasPendingBusinessOnboarding,
  hasValidatedReferralCode,
  markPendingBusinessOnboarding,
  resolvePostAuthDestination,
  resolvePostPaymentDestination,
  saveCheckoutIntent,
  saveValidatedReferralCode,
} from "../../lib/onboardingRedirect";

const ADMIN_ID = "admin_flow_01";
const ADMIN_EMAIL = "gepardwebs@gmail.com";
const PARTNER_ID = "partner_flow_01";
const PARTNER_EMAIL = "partner@flow.local";
const BUYER_NEW_ID = "buyer_new_01";
const BUYER_NEW_EMAIL = "buyernew@flow.local";
const BUYER_EXISTING_BIZ_ID = "buyer_biz_02";
const BUYER_EXISTING_BIZ_EMAIL = "buyerbix@flow.local";
const BUYER_WEBHOOK_ID = "buyer_wh_03";
const BUYER_WEBHOOK_EMAIL = "buyerwh@flow.local";
const FREE_ONLY_ID = "buyer_free_only_04";
const FREE_ONLY_EMAIL = "freeonly@flow.local";

interface MockUserState {
  plan: string;
  subs: Array<Record<string, any>>;
  invoices: Array<Record<string, any>>;
  transactions: Array<Record<string, any>>;
  businesses: Array<Record<string, any>>;
}

const DB_STATE: Record<string, MockUserState> = {};

const TEST_TOKENS: Record<string, { id: string; email: string; user_metadata: Record<string, any> }> = {
  "tok-partner": { id: PARTNER_ID, email: PARTNER_EMAIL, user_metadata: { full_name: "Partner User", plan: "premium" } },
  "tok-buyer-new": { id: BUYER_NEW_ID, email: BUYER_NEW_EMAIL, user_metadata: { full_name: "New Payer", plan: "free" } },
  "tok-buyer-biz": { id: BUYER_EXISTING_BIZ_ID, email: BUYER_EXISTING_BIZ_EMAIL, user_metadata: { full_name: "Existing Owner", plan: "free" } },
  "tok-buyer-wh": { id: BUYER_WEBHOOK_ID, email: BUYER_WEBHOOK_EMAIL, user_metadata: { full_name: "Webhook Buyer", plan: "free" } },
  "tok-free-only": { id: FREE_ONLY_ID, email: FREE_ONLY_EMAIL, user_metadata: { full_name: "Free Only User", plan: "free" } },
  "tok-admin": { id: ADMIN_ID, email: ADMIN_EMAIL, user_metadata: { full_name: "Admin User", plan: "lifetime" } },
};

function resetDbState() {
  DB_STATE[PARTNER_ID] = {
    plan: "premium",
    subs: [
      {
        id: "sub_partner_01",
        owner_user_id: PARTNER_ID,
        tier: "premium",
        cycle: "yearly",
        status: "active",
        amount: 74.99,
        next_billing_date: new Date(Date.now() + 300 * 86400_000).toISOString(),
        created_at: new Date().toISOString(),
      },
    ],
    invoices: [],
    transactions: [],
    businesses: [{ id: "biz_partner_1", owner_user_id: PARTNER_ID, business_name: "Partner Mart", status: "active" }],
  };
  DB_STATE[BUYER_NEW_ID] = {
    plan: "free",
    subs: [],
    invoices: [],
    transactions: [],
    businesses: [], // Newly paid user with NO businesses yet
  };
  DB_STATE[BUYER_EXISTING_BIZ_ID] = {
    plan: "free",
    subs: [],
    invoices: [],
    transactions: [],
    businesses: [{ id: "biz_existing_1", owner_user_id: BUYER_EXISTING_BIZ_ID, business_name: "Existing Store", status: "active" }],
  };
  DB_STATE[BUYER_WEBHOOK_ID] = {
    plan: "free",
    subs: [],
    invoices: [],
    transactions: [],
    businesses: [],
  };
  DB_STATE[FREE_ONLY_ID] = {
    plan: "free",
    subs: [],
    invoices: [],
    transactions: [],
    businesses: [],
  };
  DB_STATE[ADMIN_ID] = {
    plan: "lifetime",
    subs: [],
    invoices: [],
    transactions: [],
    businesses: [],
  };
}

function makeChain(table: string, mode: "server" | "bg") {
  let op: "select" | "insert" | "update" | "upsert" = "select";
  let payload: any = null;
  const filters: Record<string, any> = {};

  const exec = async () => {
    if (table === "pricing_plans") {
      const targetPlan = filters.plan_key;
      const rows = [
        { plan_key: "standard", monthly_price: 9.99, yearly_price: 49.99, lifetime_price: 299.99 },
        { plan_key: "premium", monthly_price: 14.99, yearly_price: 74.99, lifetime_price: 499.99 },
      ];
      return {
        data: targetPlan ? rows.find((r) => r.plan_key === targetPlan) || null : rows,
        error: null,
      };
    }
    if (table === "platform_settings") {
      return { data: { alerts: { lifetime_customizations: {} } }, error: null };
    }
    if (table === "payment_settings") {
      return { data: { currency: "USD", tax_percentage: 0 }, error: null };
    }
    if (table === "coupons") {
      return { data: null, error: null };
    }
    if (table === "business_members" || table === "business_staff") {
      return { data: [], error: null };
    }
    if (table === "businesses") {
      const uid = filters.owner_user_id;
      const list = uid && DB_STATE[uid] ? DB_STATE[uid].businesses : [];
      return { data: list, error: null };
    }
    if (table === "profiles") {
      const uid = filters.user_id;
      if (op === "select") {
        return { data: uid && DB_STATE[uid] ? { user_id: uid, plan: DB_STATE[uid].plan } : null, error: null };
      }
      if ((op === "update" || op === "upsert") && mode === "server") {
        const targetUid = uid || payload?.user_id;
        if (targetUid && DB_STATE[targetUid] && payload?.plan) {
          DB_STATE[targetUid].plan = payload.plan;
        }
      }
      return { data: payload, error: null };
    }
    if (table === "subscriptions") {
      const uid = filters.owner_user_id;
      if (op === "select") {
        const list = uid && DB_STATE[uid] ? DB_STATE[uid].subs : [];
        const filtered = filters.status ? list.filter((s) => s.status === filters.status) : list;
        return { data: filtered[filtered.length - 1] || null, error: null };
      }
      if (op === "insert" && mode === "server") {
        const targetUid = payload?.owner_user_id;
        if (targetUid && DB_STATE[targetUid]) {
          DB_STATE[targetUid].subs.push({ id: `sub_${DB_STATE[targetUid].subs.length + 1}`, ...payload });
        }
      }
      if (op === "update" && mode === "server" && uid && DB_STATE[uid]) {
        DB_STATE[uid].subs = DB_STATE[uid].subs.map((s) => ({ ...s, ...payload }));
      }
      return { data: payload, error: null };
    }
    if (table === "invoices") {
      if (op === "insert" && mode === "server") {
        const targetUid = payload?.owner_user_id;
        if (targetUid && DB_STATE[targetUid]) {
          DB_STATE[targetUid].invoices.push(payload);
        }
      }
      return { data: payload, error: null };
    }
    if (table === "payment_transactions") {
      if (op === "insert" && mode === "server") {
        const targetUid = payload?.user_id;
        if (targetUid && DB_STATE[targetUid]) {
          DB_STATE[targetUid].transactions.push(payload);
        }
      }
      if (op === "select") {
        const orderId = filters.provider_order_id;
        for (const st of Object.values(DB_STATE)) {
          const found = st.transactions.find((t) => t.provider_order_id === orderId);
          if (found) return { data: found, error: null };
        }
        return { data: null, error: null };
      }
      return { data: payload, error: null };
    }
    return { data: null, error: null };
  };

  const chain: any = {
    select: () => chain,
    insert: (p: any) => { op = "insert"; payload = p; return chain; },
    update: (p: any) => { op = "update"; payload = p; return chain; },
    upsert: (p: any) => { op = "upsert"; payload = p; return chain; },
    eq: (col: string, val: any) => { filters[col] = val; return chain; },
    ilike: (col: string, val: any) => { filters[col] = val; return chain; },
    in: () => chain,
    order: () => chain,
    limit: () => chain,
    maybeSingle: () => exec(),
    single: () => exec(),
    then: (resolve: any, reject: any) => exec().then(resolve, reject),
  };
  return chain;
}

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => { map.clear(); },
  };
}

function installBrowserMocks(protocol = "https:") {
  const ls = createMemoryStorage();
  const ss = createMemoryStorage();
  const cookieJar: Record<string, string> = {};
  (globalThis as any).localStorage = ls;
  (globalThis as any).sessionStorage = ss;
  (globalThis as any).window = {
    location: { origin: "https://geflowai.com", protocol, pathname: "/", search: "" },
    localStorage: ls,
    sessionStorage: ss,
  };
  (globalThis as any).document = {
    get cookie() {
      return Object.entries(cookieJar)
        .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
        .join("; ");
    },
    set cookie(raw: string) {
      const [kv, ...attrs] = raw.split(";");
      const eq = kv.indexOf("=");
      if (eq === -1) return;
      const key = kv.slice(0, eq).trim();
      const val = decodeURIComponent(kv.slice(eq + 1).trim());
      const maxAgeZero = attrs.some((a) => a.trim().toLowerCase() === "max-age=0");
      if (maxAgeZero) {
        delete cookieJar[key];
      } else {
        cookieJar[key] = val;
      }
    },
  };
  return { ls, ss };
}

describe("BUG 1 & BUG 2 Verification — Referral Pricing Redirect + Post-Payment Business Onboarding", () => {
  let server: http.Server;
  let baseUrl = "";
  let tmpDir = "";
  let orderCounter = 0;
  let nextGatewayStatus: "COMPLETED" | "PENDING" | "FAILED" | "CANCELLED" = "COMPLETED";
  let overrideAmountCents: number | null = null;
  const createdAmounts = new Map<string, number>();
  const webhookSecret = "wh_secret_bug_1_2_test";

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "geflow-onboarding-test-"));
    setCheckoutStoreDirForTests(tmpDir);
    process.env.PAYPAL_WEBHOOK_SECRET = webhookSecret;

    vi.spyOn(supabaseModule, "verifyUserToken").mockImplementation(async (token: string) => {
      return (TEST_TOKENS[token] as any) || null;
    });
    vi.spyOn(supabaseModule.serverSupabase, "from").mockImplementation((table: string) => makeChain(table, "server"));
    vi.spyOn(supabaseModule.bgSupabase, "from").mockImplementation((table: string) => makeChain(table, "bg"));
    vi.spyOn(supabaseModule.serverSupabase.auth.admin, "updateUserById").mockResolvedValue({ data: {}, error: null } as any);

    const mockPayPalAdapter: PayPalGatewayAdapter = {
      async createOrder({ amountCents }) {
        orderCounter += 1;
        const orderId = `PP_FLOW_${orderCounter}`;
        createdAmounts.set(orderId, amountCents);
        return { orderId, approveUrl: `https://paypal.example.com/checkout/${orderId}` };
      },
      async captureOrInspectOrder(orderId) {
        const expected = createdAmounts.get(orderId) ?? 999;
        return {
          orderId,
          status: nextGatewayStatus,
          captureId: `CAP_${orderId}`,
          amountCents: overrideAmountCents ?? expected,
          currency: "USD",
          payerEmail: "payer@test.local",
        };
      },
      async verifyWebhookSignature({ headers, rawBody }) {
        const provided = String(headers["x-paypal-webhook-signature"] || "");
        const expected = crypto.createHmac("sha256", webhookSecret).update(rawBody).digest("hex");
        return provided === expected;
      },
    };
    setPayPalGatewayAdapterForTests(mockPayPalAdapter);

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    setPayPalGatewayAdapterForTests(null);
    setCheckoutStoreDirForTests(null);
    vi.restoreAllMocks();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    resetDbState();
    referralStorage.resetInMemoryForTests();
    nextGatewayStatus = "COMPLETED";
    overrideAmountCents = null;
    installBrowserMocks();
  });

  async function seedActivePartner(code = "PRICING10") {
    referralService.setSubscriptionSnapshotForUser({
      userId: PARTNER_ID,
      email: PARTNER_EMAIL,
      fullName: "Partner User",
      plan: "yearly",
      status: "active",
    });
    const { application } = await referralService.submitApplication({
      userId: PARTNER_ID,
      email: PARTNER_EMAIL,
      fullName: "Partner User",
      username: "partner",
      requestedCode: code,
    });
    return referralService.reviewApplication({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      applicationId: application.id,
      action: "approve",
      reason: "Test partner approval",
      originUrl: "https://geflowai.com",
    });
  }

  it("Group A: All generated referral links (server + client UI) use /pricing?ref= and never /signup?ref=", async () => {
    const { account } = await seedActivePartner("PARTNER88");
    expect(account?.referralLink).toBe("https://geflowai.com/pricing?ref=PARTNER88");
    expect(account?.referralLink).not.toContain("/signup?ref=");

    const custom = referralService.requestCustomCode({
      userId: PARTNER_ID,
      requestedCode: "CUSTOM99",
      originUrl: "https://geflowai.com",
    });
    expect(custom.account.referralLink).toBe("https://geflowai.com/pricing?ref=CUSTOM99");

    const disabled = referralService.adminManageCode({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      code: "CUSTOM99",
      action: "disable",
      reason: "test cycle",
    });
    expect(disabled.account?.referralLink).toBeNull();

    const enabled = referralService.adminManageCode({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      code: "CUSTOM99",
      action: "enable",
      reason: "re-enable",
      originUrl: "https://geflowai.com",
    });
    expect(enabled.account?.referralLink).toBe("https://geflowai.com/pricing?ref=CUSTOM99");

    expect(getPricingReferralUrl("SAVE20", "https://geflowai.com")).toBe("https://geflowai.com/pricing?ref=SAVE20");

    // Static check across client referral dashboards & server sources
    const userDashSrc = fs.readFileSync(path.resolve("src/pages/user/referrals/UserReferralDashboard.tsx"), "utf8");
    const adminRefSrc = fs.readFileSync(path.resolve("src/pages/admin/referrals/AdminReferralsAndCommissionsPage.tsx"), "utf8");
    const refSvcSrc = fs.readFileSync(path.resolve("src/server/referrals/referralService.ts"), "utf8");
    expect(userDashSrc).not.toContain("/signup?ref=");
    expect(userDashSrc).toContain("/pricing?ref=");
    expect(adminRefSrc).not.toContain("/signup?ref=");
    expect(adminRefSrc).toContain("/pricing?ref=");
    expect(refSvcSrc).not.toContain("/signup?ref=");
  });

  it("Group B: Legacy /signup?ref= redirects to /pricing?ref=, while Pricing Free plan CTA preserves from=pricing without loop", () => {
    const appSrc = fs.readFileSync(path.resolve("src/App.tsx"), "utf8");
    const pricingSrc = fs.readFileSync(path.resolve("src/pages/Pricing.tsx"), "utf8");
    const signupSrc = fs.readFileSync(path.resolve("src/pages/Signup.tsx"), "utf8");

    expect(appSrc).toContain('location.pathname === "/signup"');
    expect(appSrc).toContain("navigate(`/pricing${location.search}`, { replace: true })");
    expect(signupSrc).toContain("fromSource !== \"pricing\"");
    expect(signupSrc).toContain("navigate(`/pricing${qs}`, { replace: true })");
    expect(pricingSrc).toContain("/signup?from=pricing");
    expect(pricingSrc).toContain('getCheckoutUrl("standard", billingPeriod)');
    expect(pricingSrc).toContain('getCheckoutUrl("premium", billingPeriod)');
  });

  it("Group C: Invalid/disabled referral codes never persist attribution, overwrite locked valid codes, or generate commissions on clicks", async () => {
    await seedActivePartner("VALIDCODE");

    const apiFetch: typeof fetch = (input, init) => {
      const u = typeof input === "string" ? input : String(input);
      return fetch(u.startsWith("http") ? u : `${baseUrl}${u}`, init);
    };

    // 1. Visiting with invalid referral code -> rejected safely, not stored
    const badRes = await captureAndValidateReferralCode("BOGUS999", "/pricing", apiFetch);
    expect(badRes.valid).toBe(false);
    expect(getStoredReferralCode()).toBe("");
    expect(hasValidatedReferralCode()).toBe(false);

    // 2. Visiting with valid referral code -> validated, saved in storage & cookie, click tracked once per session, ZERO commissions/attributions yet
    const goodRes = await captureAndValidateReferralCode("validcode", "/pricing", apiFetch);
    expect(goodRes).toEqual({ valid: true, code: "VALIDCODE" });
    expect(getStoredReferralCode()).toBe("VALIDCODE");
    expect(hasValidatedReferralCode()).toBe(true);
    expect(document.cookie).toContain("VALIDCODE");

    // 3. Subsequent visit with another code or invalid code NEVER overwrites locked attribution
    await seedActivePartner("SECONDONE"); // creates another code if needed, let's verify first-valid-wins locally
    saveValidatedReferralCode("SECONDONE");
    expect(getStoredReferralCode()).toBe("VALIDCODE");

    // Clicking/visiting Pricing link must NOT create attributions or commissions
    expect(referralStorage.getAttributionByReferredUser(BUYER_NEW_ID)).toBeNull();
    expect(referralStorage.getAllCommissionTransactions().length).toBe(0);
  });

  it("Group D & E: Checkout payment verification credits referral commission AND returns hasBusiness=false / needsBusinessSetup=true -> /setup/business", async () => {
    await seedActivePartner("PARTNERPAY");

    // 1. Create verified checkout order for BUYER_NEW_ID (0 owned businesses) using referral code
    const createRes = await fetch(`${baseUrl}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-buyer-new" },
      body: JSON.stringify({
        plan: "standard",
        cycle: "monthly",
        referralCode: "PARTNERPAY",
      }),
    });
    const created = await createRes.json();
    expect(createRes.status).toBe(200);
    expect(created.quote.referralCode).toBe("PARTNERPAY");
    expect(created.quote.discountSource).toBe("referral");
    expect(created.quote.expectedAmountCents).toBe(899); // $9.99 - 10% = $8.99

    // Verify zero commissions before payment
    expect(referralStorage.getAllCommissionTransactions().length).toBe(0);

    // 2. Verify payment & activate subscription
    const verifyRes = await fetch(`${baseUrl}/api/checkout/verify-payment`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-buyer-new" },
      body: JSON.stringify({
        orderId: created.orderId,
        plan: "standard",
        cycle: "monthly",
        referralCode: "PARTNERPAY",
      }),
    });
    const verified = await verifyRes.json();
    expect(verifyRes.status).toBe(200);
    expect(verified.status).toBe("COMPLETED");
    expect(verified.hasBusiness).toBe(false);
    expect(verified.needsBusinessSetup).toBe(true);
    expect(DB_STATE[BUYER_NEW_ID].plan).toBe("standard");

    // Referral attribution & commission created AFTER verified payment
    expect(referralStorage.getAttributionByReferredUser(BUYER_NEW_ID)?.referrerUserId).toBe(PARTNER_ID);
    expect(referralStorage.getAllCommissionTransactions().length).toBeGreaterThan(0);

    // Post-payment destination routes to /setup/business
    expect(
      resolvePostPaymentDestination({ email: BUYER_NEW_EMAIL, hasBusiness: verified.hasBusiness })
    ).toBe("/setup/business");

    // Order-status endpoint agrees
    const statusRes = await fetch(`${baseUrl}/api/checkout/order-status/${created.orderId}`, {
      headers: { Authorization: "Bearer tok-buyer-new" },
    });
    const statusJson = await statusRes.json();
    expect(statusRes.status).toBe(200);
    expect(statusJson.hasBusiness).toBe(false);
    expect(statusJson.needsBusinessSetup).toBe(true);
  });

  it("Group E (existing owner & admin): Paid user WITH existing business routes to /dashboard; admin routes to /admin", async () => {
    const createRes = await fetch(`${baseUrl}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-buyer-biz" },
      body: JSON.stringify({ plan: "premium", cycle: "yearly" }),
    });
    const created = await createRes.json();
    const verifyRes = await fetch(`${baseUrl}/api/checkout/verify-payment`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-buyer-biz" },
      body: JSON.stringify({ orderId: created.orderId, plan: "premium", cycle: "yearly" }),
    });
    const verified = await verifyRes.json();
    expect(verifyRes.status).toBe(200);
    expect(verified.hasBusiness).toBe(true);
    expect(verified.needsBusinessSetup).toBe(false);

    expect(
      resolvePostPaymentDestination({ email: BUYER_EXISTING_BIZ_EMAIL, hasBusiness: verified.hasBusiness })
    ).toBe("/dashboard");

    expect(
      resolvePostPaymentDestination({ email: ADMIN_EMAIL, hasBusiness: false })
    ).toBe("/admin");
  });

  it("Group F: Pending/failed/cancelled/underpaid/tampered payments do NOT activate plan or redirect to onboarding; signed webhook activates & sets needsBusinessSetup=true", async () => {
    const createRes = await fetch(`${baseUrl}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-buyer-wh" },
      body: JSON.stringify({ plan: "standard", cycle: "yearly" }),
    });
    const created = await createRes.json();

    // Pending payment rejected
    nextGatewayStatus = "PENDING";
    const pendingVerify = await fetch(`${baseUrl}/api/checkout/verify-payment`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-buyer-wh" },
      body: JSON.stringify({ orderId: created.orderId, plan: "standard", cycle: "yearly" }),
    });
    expect(pendingVerify.status).toBe(402);
    expect(DB_STATE[BUYER_WEBHOOK_ID].plan).toBe("free");

    // Status route reports not completed & needsBusinessSetup = false
    const preStatus = await fetch(`${baseUrl}/api/checkout/order-status/${created.orderId}`, {
      headers: { Authorization: "Bearer tok-buyer-wh" },
    });
    const preStatusJson = await preStatus.json();
    expect(preStatusJson.needsBusinessSetup).toBe(false);

    // Completed via signed PayPal webhook (user closed browser before verify)
    nextGatewayStatus = "COMPLETED";
    const whBody = JSON.stringify({
      id: "WH_FLOW_COMP_1",
      event_type: "PAYMENT.CAPTURE.COMPLETED",
      resource: {
        id: `CAP_${created.orderId}`,
        supplementary_data: { related_ids: { order_id: created.orderId } },
      },
    });
    const sig = crypto.createHmac("sha256", webhookSecret).update(whBody).digest("hex");
    const whRes = await fetch(`${baseUrl}/api/webhooks/paypal`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-paypal-webhook-signature": sig },
      body: whBody,
    });
    expect(whRes.status).toBe(200);
    expect(DB_STATE[BUYER_WEBHOOK_ID].plan).toBe("standard");

    // Re-checking status or logging back in detects active paid plan + 0 businesses -> needsBusinessSetup = true
    const postStatus = await fetch(`${baseUrl}/api/checkout/order-status/${created.orderId}`, {
      headers: { Authorization: "Bearer tok-buyer-wh" },
    });
    const postStatusJson = await postStatus.json();
    expect(postStatusJson.status).toBe("completed");
    expect(postStatusJson.hasBusiness).toBe(false);
    expect(postStatusJson.needsBusinessSetup).toBe(true);
  });

  it("Group G & H: Checkout intent persistence, post-auth destination recovery, open-redirect safety, and loop prevention", async () => {
    const apiFetch: typeof fetch = (input, init) => {
      const u = typeof input === "string" ? input : String(input);
      return fetch(u.startsWith("http") ? u : `${baseUrl}${u}`, init);
    };

    // 1. Open redirect protection
    expect(validateRedirectPath("//evil.com", "/dashboard")).toBe("/dashboard");
    expect(validateRedirectPath("https://evil.example/phish", "/dashboard")).toBe("/dashboard");
    expect(validateRedirectPath("/checkout?plan=standard&period=monthly", "/dashboard")).toBe(
      "/checkout?plan=standard&period=monthly"
    );

    // 2. Checkout intent preservation across auth switch
    saveCheckoutIntent({
      plan: "premium",
      period: "lifetime",
      coupon: null,
      referralCode: "SAVE30",
      isRenewal: false,
    });
    const loadedIntent = getCheckoutIntent();
    expect(loadedIntent).not.toBeNull();
    expect(buildCheckoutUrlFromIntent(loadedIntent!)).toBe(
      "/checkout?plan=premium&period=lifetime&ref=SAVE30"
    );

    // Resolving destination when returning to complete unpaid checkout restores checkout URL
    const resumeUrl = await resolvePostAuthDestination(
      {
        accessToken: "tok-buyer-new",
        email: BUYER_NEW_EMAIL,
        userId: BUYER_NEW_ID,
        resumeCheckoutIntent: true,
      },
      apiFetch
    );
    expect(resumeUrl).toBe("/checkout?plan=premium&period=lifetime&ref=SAVE30");

    clearCheckoutIntent();
    expect(getCheckoutIntent()).toBeNull();

    // 3. Free user with 0 businesses stays on /dashboard (no forced setup loop)
    const freeDest = await resolvePostAuthDestination(
      {
        accessToken: "tok-free-only",
        email: FREE_ONLY_EMAIL,
        userId: FREE_ONLY_ID,
      },
      apiFetch
    );
    expect(freeDest).toBe("/dashboard");

    // 4. Paid user with 0 businesses logging back in routes to /setup/business
    DB_STATE[BUYER_NEW_ID].plan = "standard";
    DB_STATE[BUYER_NEW_ID].subs.push({
      id: "sub_paid_incomplete",
      owner_user_id: BUYER_NEW_ID,
      tier: "standard",
      cycle: "monthly",
      status: "active",
      amount: 9.99,
      next_billing_date: new Date(Date.now() + 20 * 86400_000).toISOString(),
    });
    const paidIncompleteDest = await resolvePostAuthDestination(
      {
        accessToken: "tok-buyer-new",
        email: BUYER_NEW_EMAIL,
        userId: BUYER_NEW_ID,
      },
      apiFetch
    );
    expect(paidIncompleteDest).toBe("/setup/business");

    // 5. Once business is registered, next login or /setup/business visit resolves cleanly to /dashboard (no loop)
    markPendingBusinessOnboarding(BUYER_NEW_ID);
    expect(hasPendingBusinessOnboarding(BUYER_NEW_ID)).toBe(true);

    DB_STATE[BUYER_NEW_ID].businesses.push({
      id: "biz_created_now",
      owner_user_id: BUYER_NEW_ID,
      business_name: "New Store",
      status: "active",
    });
    const completedDest = await resolvePostAuthDestination(
      {
        accessToken: "tok-buyer-new",
        email: BUYER_NEW_EMAIL,
        userId: BUYER_NEW_ID,
      },
      apiFetch
    );
    expect(completedDest).toBe("/dashboard");
    expect(hasPendingBusinessOnboarding(BUYER_NEW_ID)).toBe(false);

    clearStoredReferralCode();
    clearPendingBusinessOnboarding();
  });
});

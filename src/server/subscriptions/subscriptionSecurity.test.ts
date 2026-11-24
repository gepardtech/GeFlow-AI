// @vitest-environment node
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import crypto from "crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as supabaseModule from "../supabase";
import { app } from "../../../server.impl";
import {
  getCheckoutOrderForTests,
  PayPalGatewayAdapter,
  setCheckoutStoreDirForTests,
  setPayPalGatewayAdapterForTests,
  setStripeGatewayAdapterForTests,
  StripeGatewayAdapter,
} from "./checkoutVerificationService";
import { referralStorage } from "../referrals/referralStorage";

interface UserState {
  plan: string;
  subs: Array<Record<string, any>>;
  invoices: Array<Record<string, any>>;
  transactions: Array<Record<string, any>>;
}

const USER_STANDARD_ID = "user_std_01";
const USER_OTHER_ID = "user_other_02";
const USER_FREE_ID = "user_free_03";

const TEST_TOKENS: Record<string, { id: string; email: string; user_metadata: Record<string, any> }> = {
  "tok-std": { id: USER_STANDARD_ID, email: "std@test.local", user_metadata: { full_name: "Std Owner", plan: "standard" } },
  "tok-other": { id: USER_OTHER_ID, email: "other@test.local", user_metadata: { full_name: "Other Owner", plan: "free" } },
  "tok-free": { id: USER_FREE_ID, email: "free@test.local", user_metadata: { full_name: "Free Owner", plan: "free" } },
};

const DB_STATE: Record<string, UserState> = {};

function resetDbState() {
  DB_STATE[USER_STANDARD_ID] = {
    plan: "standard",
    subs: [
      {
        id: "sub_std_01",
        owner_user_id: USER_STANDARD_ID,
        tier: "standard",
        cycle: "monthly",
        status: "active",
        amount: 9.99,
        next_billing_date: new Date(Date.now() + 20 * 86400_000).toISOString(),
        created_at: new Date().toISOString(),
      },
    ],
    invoices: [],
    transactions: [],
  };
  DB_STATE[USER_OTHER_ID] = {
    plan: "free",
    subs: [],
    invoices: [],
    transactions: [],
  };
  DB_STATE[USER_FREE_ID] = {
    plan: "free",
    subs: [],
    invoices: [],
    transactions: [],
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
          DB_STATE[targetUid].subs.push({ id: `sub_${Date.now()}`, ...payload });
        }
      }
      if (op === "update" && mode === "server") {
        const targetUid = filters.owner_user_id;
        const subId = filters.id;
        for (const u of Object.values(DB_STATE)) {
          for (const s of u.subs) {
            if ((subId && s.id === subId) || (targetUid && s.owner_user_id === targetUid)) {
              Object.assign(s, payload);
            }
          }
        }
      }
      return { data: payload, error: null };
    }

    if (table === "invoices" && op === "insert" && mode === "server") {
      const targetUid = payload?.owner_user_id;
      if (targetUid && DB_STATE[targetUid]) {
        DB_STATE[targetUid].invoices.push(payload);
      }
      return { data: payload, error: null };
    }

    if (table === "payment_transactions" && mode === "server") {
      if (op === "insert") {
        const targetUid = payload?.user_id;
        if (targetUid && DB_STATE[targetUid]) {
          DB_STATE[targetUid].transactions.push(payload);
        }
      }
      return { data: null, error: null };
    }

    return { data: null, error: null };
  };

  const chain: any = {
    select() { return chain; },
    insert(p: any) { op = "insert"; payload = p; return chain; },
    update(p: any) { op = "update"; payload = p; return chain; },
    upsert(p: any) { op = "upsert"; payload = p; return chain; },
    eq(k: string, v: any) { filters[k] = v; return chain; },
    ilike(k: string, v: any) { filters[k] = v; return chain; },
    in() { return chain; },
    order() { return chain; },
    limit() { return chain; },
    maybeSingle() { return exec(); },
    then(resolve: any, reject: any) { return exec().then(resolve, reject); },
  };
  return chain;
}

describe("P0 Subscriptions Security & Payment Verification Tests (Tests 1-13)", () => {
  let server: http.Server;
  let baseUrl = "";
  let tmpDir = "";
  let mockOrderSeq = 0;
  let nextGatewayCaptureStatus: "COMPLETED" | "PENDING" | "DECLINED" | "VOIDED" | "CANCELLED" = "COMPLETED";
  let overrideCapturedAmountCents: number | null = null;
  const webhookSecret = "whsec_test_secret_12345";

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "geflow-sub-sec-"));
    setCheckoutStoreDirForTests(tmpDir);
    referralStorage.resetInMemoryForTests();

    vi.spyOn(supabaseModule, "verifyUserToken").mockImplementation(async (token: string) => {
      return (TEST_TOKENS[token] as any) || null;
    });
    vi.spyOn(supabaseModule.serverSupabase, "from").mockImplementation((t: string) => makeChain(t, "server"));
    vi.spyOn(supabaseModule.bgSupabase, "from").mockImplementation((t: string) => makeChain(t, "bg"));
    vi.spyOn(supabaseModule.serverSupabase.auth.admin, "updateUserById").mockResolvedValue({ data: {} as any, error: null });

    server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    setPayPalGatewayAdapterForTests(null);
    setStripeGatewayAdapterForTests(null);
    setCheckoutStoreDirForTests(null);
    vi.restoreAllMocks();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    resetDbState();
    referralStorage.resetInMemoryForTests();
    mockOrderSeq = 0;
    nextGatewayCaptureStatus = "COMPLETED";
    overrideCapturedAmountCents = null;

    const orderAmounts = new Map<string, number>();
    const adapter: PayPalGatewayAdapter = {
      async createOrder({ amountCents }) {
        mockOrderSeq += 1;
        const oid = `PAYPAL_ORD_${Date.now()}_${mockOrderSeq}`;
        orderAmounts.set(oid, amountCents);
        return { orderId: oid, approveUrl: `https://paypal.test/checkout/${oid}` };
      },
      async captureOrInspectOrder(orderId) {
        const expected = orderAmounts.get(orderId) ?? 49999;
        return {
          orderId,
          status: nextGatewayCaptureStatus,
          captureId: `CAP_${orderId}`,
          amountCents: overrideCapturedAmountCents !== null ? overrideCapturedAmountCents : expected,
          currency: "USD",
          payerEmail: "buyer@paypal.test",
        };
      },
      async verifyWebhookSignature({ headers, rawBody }) {
        const sig = String(headers["x-paypal-webhook-signature"] || "");
        const expected = crypto.createHmac("sha256", webhookSecret).update(rawBody).digest("hex");
        return Boolean(sig) && sig === expected;
      },
    };
    setPayPalGatewayAdapterForTests(adapter);

    const piAmounts = new Map<string, number>();
    const stripeAdapter: StripeGatewayAdapter = {
      async createPaymentIntent({ amountCents }) {
        mockOrderSeq += 1;
        const pid = `pi_test_${Date.now()}_${mockOrderSeq}`;
        piAmounts.set(pid, amountCents);
        return {
          paymentIntentId: pid,
          clientSecret: `${pid}_secret_test`,
        };
      },
      async inspectPaymentIntent(paymentIntentId) {
        const expected = piAmounts.get(paymentIntentId) ?? 49999;
        return {
          orderId: paymentIntentId,
          status: nextGatewayCaptureStatus,
          captureId: `ch_${paymentIntentId}`,
          amountCents: overrideCapturedAmountCents !== null ? overrideCapturedAmountCents : expected,
          currency: "USD",
          payerEmail: "cardbuyer@stripe.test",
        };
      },
    };
    setStripeGatewayAdapterForTests(stripeAdapter);
  });

  it("Test 1 & Test 2: Standard Monthly user cannot switch to Premium Lifetime via direct API or upgrade modal bypass without payment", async () => {
    // Direct POST /api/user/plan attempt to escalate without paying
    const resPlan = await fetch(`${baseUrl}/api/user/plan`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-std" },
      body: JSON.stringify({ plan: "premium", period: "lifetime" }),
    });
    expect(resPlan.status).toBe(403);
    expect(DB_STATE[USER_STANDARD_ID].plan).toBe("standard");

    // Direct POST /api/user/subscription/change-upcoming-cycle attempt to escalate tier or lifetime
    const resCycle = await fetch(`${baseUrl}/api/user/subscription/change-upcoming-cycle`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-std" },
      body: JSON.stringify({ userId: USER_STANDARD_ID, upcomingCycle: "lifetime", upcomingTier: "premium" }),
    });
    expect(resCycle.status).toBe(403);
    expect(DB_STATE[USER_STANDARD_ID].plan).toBe("standard");
  });

  it("Test 3: Direct POST /api/checkout/activate-plan with fake orderId is rejected", async () => {
    const res = await fetch(`${baseUrl}/api/checkout/activate-plan`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-std" },
      body: JSON.stringify({ orderId: "INV-FAKE-99999", plan: "premium", cycle: "lifetime", amount: 0 }),
    });
    expect(res.status).toBe(404);
    expect(DB_STATE[USER_STANDARD_ID].plan).toBe("standard");
  });

  it("Test 4: Client-submitted price tampering (amount: 0.01) is ignored; server charges authoritative Premium Lifetime price", async () => {
    const createRes = await fetch(`${baseUrl}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-std" },
      body: JSON.stringify({ plan: "premium", cycle: "lifetime", amount: 0.01, price: 0.01 }),
    });
    const createJson = await createRes.json();
    expect(createRes.status).toBe(200);
    expect(createJson.quote.expectedAmountCents).toBe(49999);
    expect(createJson.quote.total).toBe(499.99);
  });

  it("Test 5 & Test 6: Incomplete / failed / pending / cancelled checkout does NOT upgrade plan", async () => {
    const createRes = await fetch(`${baseUrl}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-std" },
      body: JSON.stringify({ plan: "premium", cycle: "lifetime" }),
    });
    const { orderId } = await createRes.json();

    for (const status of ["CANCELLED", "PENDING", "DECLINED", "VOIDED"] as const) {
      nextGatewayCaptureStatus = status;
      const verifyRes = await fetch(`${baseUrl}/api/checkout/verify-payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer tok-std" },
        body: JSON.stringify({ orderId, plan: "premium", cycle: "lifetime" }),
      });
      expect(verifyRes.status).toBe(402);
      expect(DB_STATE[USER_STANDARD_ID].plan).toBe("standard");
    }
  });

  it("Test 7 & Test 9: Captured amount mismatch or plan swap on existing order is rejected with 403", async () => {
    const createRes = await fetch(`${baseUrl}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-std" },
      body: JSON.stringify({ plan: "standard", cycle: "monthly" }),
    });
    const { orderId } = await createRes.json();

    // Try swapping Standard Monthly order for Premium Lifetime
    const swapRes = await fetch(`${baseUrl}/api/checkout/verify-payment`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-std" },
      body: JSON.stringify({ orderId, plan: "premium", cycle: "lifetime" }),
    });
    expect(swapRes.status).toBe(403);

    // Underpaid capture rejected
    overrideCapturedAmountCents = 100; // $1.00 instead of $9.99
    const underpayRes = await fetch(`${baseUrl}/api/checkout/verify-payment`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-std" },
      body: JSON.stringify({ orderId, plan: "standard", cycle: "monthly" }),
    });
    expect(underpayRes.status).toBe(403);
    expect(DB_STATE[USER_STANDARD_ID].subs.length).toBe(1);
  });

  it("Test 8: Completed PayPal checkout grants verified Premium Lifetime plan, invoice, and prevents double-grant on replay", async () => {
    const createRes = await fetch(`${baseUrl}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-std" },
      body: JSON.stringify({ plan: "premium", cycle: "lifetime" }),
    });
    const { orderId } = await createRes.json();

    const verify1 = await fetch(`${baseUrl}/api/checkout/verify-payment`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-std" },
      body: JSON.stringify({ orderId, plan: "premium", cycle: "lifetime" }),
    });
    const json1 = await verify1.json();
    expect(verify1.status).toBe(200);
    expect(json1.status).toBe("COMPLETED");
    expect(json1.plan).toBe("premium");
    expect(json1.cycle).toBe("lifetime");
    expect(DB_STATE[USER_STANDARD_ID].plan).toBe("premium");
    expect(DB_STATE[USER_STANDARD_ID].invoices.length).toBe(1);

    // Test 9/Idempotency: replaying the same orderId returns alreadyActivated without creating duplicate invoices/subscriptions
    const verify2 = await fetch(`${baseUrl}/api/checkout/verify-payment`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-std" },
      body: JSON.stringify({ orderId, plan: "premium", cycle: "lifetime" }),
    });
    const json2 = await verify2.json();
    expect(verify2.status).toBe(200);
    expect(json2.alreadyActivated).toBe(true);
    expect(DB_STATE[USER_STANDARD_ID].invoices.length).toBe(1);
    expect(DB_STATE[USER_STANDARD_ID].subs.length).toBe(2);
  });

  it("Test 9b: Cross-user order hijack attempt is rejected with 403", async () => {
    const createRes = await fetch(`${baseUrl}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-std" },
      body: JSON.stringify({ plan: "premium", cycle: "lifetime" }),
    });
    const { orderId } = await createRes.json();

    const hijackRes = await fetch(`${baseUrl}/api/checkout/verify-payment`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-other" },
      body: JSON.stringify({ orderId, plan: "premium", cycle: "lifetime" }),
    });
    expect(hijackRes.status).toBe(403);
    expect(DB_STATE[USER_OTHER_ID].plan).toBe("free");
  });

  it("Test 10 & Test 11: Unsigned/forged PayPal webhook rejected; valid signed webhook completes order idempotently and refund revokes entitlement", async () => {
    const createRes = await fetch(`${baseUrl}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-free" },
      body: JSON.stringify({ plan: "premium", cycle: "lifetime" }),
    });
    const { orderId } = await createRes.json();

    const evtBody = JSON.stringify({
      id: "WH_EVT_001",
      event_type: "PAYMENT.CAPTURE.COMPLETED",
      resource: {
        id: `CAP_${orderId}`,
        supplementary_data: { related_ids: { order_id: orderId } },
      },
    });

    // Forged signature rejected
    const badRes = await fetch(`${baseUrl}/api/webhooks/paypal`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-paypal-webhook-signature": "forged_sig" },
      body: evtBody,
    });
    expect(badRes.status).toBe(401);
    expect(DB_STATE[USER_FREE_ID].plan).toBe("free");

    // Valid signature activates
    const goodSig = crypto.createHmac("sha256", webhookSecret).update(evtBody).digest("hex");
    const goodRes = await fetch(`${baseUrl}/api/webhooks/paypal`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-paypal-webhook-signature": goodSig },
      body: evtBody,
    });
    expect(goodRes.status).toBe(200);
    expect(DB_STATE[USER_FREE_ID].plan).toBe("premium");

    // Duplicate webhook event is idempotent
    const dupRes = await fetch(`${baseUrl}/api/webhooks/paypal`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-paypal-webhook-signature": goodSig },
      body: evtBody,
    });
    const dupJson = await dupRes.json();
    expect(dupJson.duplicate).toBe(true);
    expect(DB_STATE[USER_FREE_ID].invoices.length).toBe(1);

    // Refund webhook revokes plan back to free
    const refundBody = JSON.stringify({
      id: "WH_EVT_REFUND_001",
      event_type: "PAYMENT.CAPTURE.REFUNDED",
      resource: { id: `CAP_${orderId}`, supplementary_data: { related_ids: { order_id: orderId } } },
    });
    const refundSig = crypto.createHmac("sha256", webhookSecret).update(refundBody).digest("hex");
    const refundRes = await fetch(`${baseUrl}/api/webhooks/paypal`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-paypal-webhook-signature": refundSig },
      body: refundBody,
    });
    expect(refundRes.status).toBe(200);
    expect(DB_STATE[USER_FREE_ID].plan).toBe("free");
    expect(getCheckoutOrderForTests(orderId)?.status).toBe("refunded");
  });

  it("Test 12 & Test 13: Client bundle contains no fake COMPLETED fallback and UserSubscription contains no direct profile/subscription mutation on paid upgrade", () => {
    const supabaseClientSrc = fs.readFileSync(path.resolve("src/integrations/supabase/client.ts"), "utf8");
    const paypalCompSrc = fs.readFileSync(path.resolve("src/components/checkout/PayPalPayment.tsx"), "utf8");
    const subPageSrc = fs.readFileSync(path.resolve("src/pages/user/UserSubscription.tsx"), "utf8");

    expect(supabaseClientSrc).not.toContain("demo_paypal_order");
    expect(paypalCompSrc).not.toContain('.from("profiles").update');
    expect(paypalCompSrc).not.toContain('.from("subscriptions").insert');
    expect(subPageSrc).not.toContain("handleConfirmUpgrade");
    expect(subPageSrc).toContain("PayPalCardSection");
    expect(subPageSrc).toContain("PayPalWalletSection");
    expect(subPageSrc).toContain("StripeCardSection");
  });

  it("Test 14: Stripe checkout verifies PaymentIntent server-side, blocks unconfirmed/underpaid payments, and enforces HMAC webhook signatures", async () => {
    process.env.STRIPE_WEBHOOK_SECRET = webhookSecret;

    // 1. Create a Stripe PaymentIntent order for Standard -> Premium Lifetime upgrade
    const createRes = await fetch(`${baseUrl}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-std" },
      body: JSON.stringify({ gateway: "stripe", plan: "premium", cycle: "lifetime" }),
    });
    const created = await createRes.json();
    expect(createRes.status).toBe(200);
    expect(created.gateway).toBe("stripe");
    expect(created.orderId).toMatch(/^pi_test_/);
    expect(created.clientSecret).toContain("_secret_");

    // 2. Unconfirmed / pending Stripe PaymentIntent cannot activate plan
    nextGatewayCaptureStatus = "PENDING";
    const pendingVerify = await fetch(`${baseUrl}/api/checkout/verify-payment`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-std" },
      body: JSON.stringify({ orderId: created.orderId, plan: "premium", cycle: "lifetime" }),
    });
    expect(pendingVerify.status).toBe(402);
    expect(DB_STATE[USER_STANDARD_ID].plan).toBe("standard");

    // 3. Underpaid Stripe PaymentIntent rejected
    nextGatewayCaptureStatus = "COMPLETED";
    overrideCapturedAmountCents = 100;
    const underpaidVerify = await fetch(`${baseUrl}/api/checkout/verify-payment`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-std" },
      body: JSON.stringify({ orderId: created.orderId, plan: "premium", cycle: "lifetime" }),
    });
    expect(underpaidVerify.status).toBe(403);
    expect(DB_STATE[USER_STANDARD_ID].plan).toBe("standard");

    // 4. Forged Stripe-Signature webhook rejected with 401
    const whBody = JSON.stringify({
      id: "evt_stripe_001",
      type: "payment_intent.succeeded",
      data: { object: { id: created.orderId, object: "payment_intent" } },
    });
    const badWh = await fetch(`${baseUrl}/api/webhooks/stripe`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "stripe-signature": "t=1700000000,v1=forged" },
      body: whBody,
    });
    expect(badWh.status).toBe(401);
    expect(DB_STATE[USER_STANDARD_ID].plan).toBe("standard");

    // 5. Valid signed Stripe payment_intent.succeeded webhook activates plan
    overrideCapturedAmountCents = null;
    const ts = Math.floor(Date.now() / 1000);
    const sigHex = crypto.createHmac("sha256", webhookSecret).update(`${ts}.${whBody}`, "utf8").digest("hex");
    const goodWh = await fetch(`${baseUrl}/api/webhooks/stripe`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "stripe-signature": `t=${ts},v1=${sigHex}` },
      body: whBody,
    });
    expect(goodWh.status).toBe(200);
    expect(DB_STATE[USER_STANDARD_ID].plan).toBe("premium");

    // 6. Refund webhook revokes entitlement cleanly
    const refundBody = JSON.stringify({
      id: "evt_stripe_refund_001",
      type: "charge.refunded",
      data: { object: { id: `ch_${created.orderId}`, object: "charge", payment_intent: created.orderId } },
    });
    const refundSig = crypto.createHmac("sha256", webhookSecret).update(`${ts}.${refundBody}`, "utf8").digest("hex");
    const refundWh = await fetch(`${baseUrl}/api/webhooks/stripe`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "stripe-signature": `t=${ts},v1=${refundSig}` },
      body: refundBody,
    });
    expect(refundWh.status).toBe(200);
    expect(DB_STATE[USER_STANDARD_ID].plan).toBe("free");
    expect(getCheckoutOrderForTests(created.orderId)?.status).toBe("refunded");
  });
});

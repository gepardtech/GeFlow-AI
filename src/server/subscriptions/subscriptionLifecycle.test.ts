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
  StripeGatewayAdapter,
  getCheckoutOrderForTests,
  setCheckoutStoreDirForTests,
  setPayPalGatewayAdapterForTests,
  setStripeGatewayAdapterForTests,
} from "./checkoutVerificationService";
import {
  APPROVED_SUBSCRIPTION_GRACE_PERIOD_DAYS,
  addCalendarMonthsUTC,
  addCalendarYearsUTC,
  adminReviewSubscriptionLifecycle,
  computePeriodEndUTC,
  evaluateUserSubscriptionLifecycle,
  getAdminSubscriptionMonitoringOverview,
  getLifecycleRecordForTests,
  getUserSubscriptionNotifications,
  recordAdminSubscriptionAssignment,
  recordRefundOrChargebackLifecycle,
  recordVerifiedSubscriptionActivation,
  runSubscriptionLifecycleScheduler,
  seedLifecycleRecordForTests,
  sendDeduplicatedManualRenewalReminder,
  setAutoRenewChargeExecutorForTests,
  setLifecycleNowForTests,
  setLifecycleStoreDirForTests,
} from "./subscriptionLifecycleService";
import {
  removeUserPaymentMethod,
  saveUserPaymentMethod,
} from "./userPaymentMethodService";
import { referralService } from "../referrals/referralService";
import { referralStorage } from "../referrals/referralStorage";
import { teamService } from "../team/teamService";
import { agentResolutionService } from "../agents/agentResolutionService";

const USER_MONTHLY_ID = "11111111-1111-4111-8111-111111111111";
const USER_YEARLY_ID = "22222222-2222-4222-8222-222222222222";
const USER_LIFETIME_ID = "33333333-3333-4333-8333-333333333333";
const USER_FREE_ID = "44444444-4444-4444-8444-444444444444";
const USER_ADMIN_ID = "55555555-5555-4555-8555-555555555555";
const BIZ_MONTHLY_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PROD_EXISTING_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const TOKENS: Record<string, { id: string; email: string; user_metadata: Record<string, any> }> = {
  "tok-monthly": {
    id: USER_MONTHLY_ID,
    email: "monthly@geflow.test",
    user_metadata: { full_name: "Monthly Owner", plan: "standard" },
  },
  "tok-yearly": {
    id: USER_YEARLY_ID,
    email: "yearly@geflow.test",
    user_metadata: { full_name: "Yearly Owner", plan: "premium" },
  },
  "tok-lifetime": {
    id: USER_LIFETIME_ID,
    email: "lifetime@geflow.test",
    user_metadata: { full_name: "Lifetime VIP", plan: "lifetime" },
  },
  "tok-free": {
    id: USER_FREE_ID,
    email: "free@geflow.test",
    user_metadata: { full_name: "Free Owner", plan: "free" },
  },
  "tok-admin": {
    id: USER_ADMIN_ID,
    email: "gepardwebs@gmail.com",
    user_metadata: { full_name: "Platform Admin", plan: "lifetime" },
  },
};

interface MockUserDb {
  plan: string;
  subs: Array<Record<string, any>>;
  businesses: Array<Record<string, any>>;
  products: Array<Record<string, any>>;
  invoices: Array<Record<string, any>>;
  transactions: Array<Record<string, any>>;
}

const DB_STATE: Record<string, MockUserDb> = {};

function resetMockDb(baseNowIso = "2026-01-15T12:00:00.000Z") {
  const in10Days = new Date(new Date(baseNowIso).getTime() + 10 * 86400_000).toISOString();
  const in200Days = new Date(new Date(baseNowIso).getTime() + 200 * 86400_000).toISOString();

  DB_STATE[USER_MONTHLY_ID] = {
    plan: "standard",
    subs: [
      {
        id: "sub_monthly_seed",
        owner_user_id: USER_MONTHLY_ID,
        tier: "standard",
        cycle: "monthly",
        status: "active",
        amount: 9.99,
        next_billing_date: in10Days,
        created_at: baseNowIso,
        updated_at: baseNowIso,
      },
    ],
    businesses: [
      {
        id: BIZ_MONTHLY_ID,
        owner_user_id: USER_MONTHLY_ID,
        business_name: "Monthly Flagship Store",
        currency: "USD",
        base_currency: "USD",
        status: "active",
        created_at: baseNowIso,
      },
    ],
    products: Array.from({ length: 50 }, (_, idx) => ({
      id: idx === 0 ? PROD_EXISTING_ID : `00000000-0000-4000-8000-${String(idx + 1).padStart(12, "0")}`,
      business_id: BIZ_MONTHLY_ID,
      owner_user_id: USER_MONTHLY_ID,
      name: `Preserved Product #${idx + 1}`,
      stock_units: 12,
      retail_price: 19.99,
    })),
    invoices: [],
    transactions: [],
  };

  DB_STATE[USER_YEARLY_ID] = {
    plan: "premium",
    subs: [
      {
        id: "sub_yearly_seed",
        owner_user_id: USER_YEARLY_ID,
        tier: "premium",
        cycle: "yearly",
        status: "active",
        amount: 74.99,
        next_billing_date: in200Days,
        created_at: baseNowIso,
        updated_at: baseNowIso,
      },
    ],
    businesses: [],
    products: [],
    invoices: [],
    transactions: [],
  };

  DB_STATE[USER_LIFETIME_ID] = {
    plan: "lifetime",
    subs: [
      {
        id: "sub_lifetime_seed",
        owner_user_id: USER_LIFETIME_ID,
        tier: "premium",
        cycle: "lifetime",
        status: "active",
        amount: 499.99,
        next_billing_date: null,
        created_at: baseNowIso,
        updated_at: baseNowIso,
      },
    ],
    businesses: [],
    products: [],
    invoices: [],
    transactions: [],
  };

  DB_STATE[USER_FREE_ID] = {
    plan: "free",
    subs: [],
    businesses: [],
    products: [],
    invoices: [],
    transactions: [],
  };

  DB_STATE[USER_ADMIN_ID] = {
    plan: "lifetime",
    subs: [],
    businesses: [],
    products: [],
    invoices: [],
    transactions: [],
  };
}

function makeChain(table: string, mode: "server" | "bg") {
  let op: "select" | "insert" | "update" | "upsert" = "select";
  let payload: any = null;
  let headCount = false;
  let wantSingle = false;
  const filters: Record<string, any> = {};
  const inFilters: Record<string, any[]> = {};
  const ilikeFilters: Record<string, string> = {};

  const exec = async (): Promise<{ data: any; error: any; count?: number }> => {
    if (table === "pricing_plans") {
      const rows = [
        { plan_key: "standard", monthly_price: 9.99, yearly_price: 49.99, lifetime_price: 299.99 },
        { plan_key: "premium", monthly_price: 14.99, yearly_price: 74.99, lifetime_price: 499.99 },
      ];
      return {
        data: filters.plan_key ? rows.find((r) => r.plan_key === filters.plan_key) || null : rows,
        error: null,
      };
    }
    if (table === "platform_settings") {
      return { data: { alerts: { lifetime_customizations: {} } }, error: null };
    }
    if (table === "payment_settings") {
      return { data: { currency: "USD", tax_percentage: 0 }, error: null };
    }
    if (table === "plan_limits" || table === "coupons" || table === "user_roles") {
      return { data: null, error: null };
    }
    if (table === "subscription_lifecycle_events" || table === "subscription_scheduler_runs") {
      return { data: null, error: null };
    }

    if (table === "profiles") {
      const uid = filters.user_id;
      if (op === "select") {
        if (!uid) {
          return {
            data: Object.entries(DB_STATE).map(([user_id, u]) => ({
              user_id,
              plan: u.plan,
              email: Object.values(TOKENS).find((t) => t.id === user_id)?.email || `${user_id}@geflow.test`,
              full_name: Object.values(TOKENS).find((t) => t.id === user_id)?.user_metadata.full_name || "Owner",
              status: "active",
            })),
            error: null,
          };
        }
        return {
          data: DB_STATE[uid] ? { user_id: uid, plan: DB_STATE[uid].plan, status: "active" } : null,
          error: null,
        };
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
        let rows: Array<Record<string, any>> = [];
        if (uid && DB_STATE[uid]) {
          rows = [...DB_STATE[uid].subs];
        } else {
          for (const u of Object.values(DB_STATE)) {
            rows.push(...u.subs);
          }
        }
        if (filters.status) rows = rows.filter((r) => r.status === filters.status);
        if (inFilters.status) rows = rows.filter((r) => inFilters.status.includes(r.status));
        if (wantSingle) {
          return { data: rows[rows.length - 1] || null, error: null };
        }
        return { data: rows, error: null };
      }
      if (op === "insert" && mode === "server") {
        const targetUid = payload?.owner_user_id;
        if (targetUid && DB_STATE[targetUid]) {
          const inserted = { id: `sub_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`, ...payload };
          DB_STATE[targetUid].subs.push(inserted);
          return { data: inserted, error: null };
        }
      }
      if (op === "update" && mode === "server") {
        const targetUid = filters.owner_user_id;
        const subId = filters.id;
        for (const u of Object.values(DB_STATE)) {
          for (const s of u.subs) {
            const matchId = !subId || s.id === subId;
            const matchUid = !targetUid || s.owner_user_id === targetUid;
            const matchStatus = !filters.status || s.status === filters.status;
            const matchInStatus = !inFilters.status || inFilters.status.includes(s.status);
            if (matchId && matchUid && matchStatus && matchInStatus) {
              Object.assign(s, payload);
            }
          }
        }
      }
      return { data: payload, error: null };
    }

    if (table === "businesses") {
      const uid = filters.owner_user_id;
      const bid = filters.id;
      let rows: Array<Record<string, any>> = [];
      for (const u of Object.values(DB_STATE)) rows.push(...u.businesses);
      if (uid) rows = rows.filter((b) => b.owner_user_id === uid);
      if (bid) rows = rows.filter((b) => b.id === bid);

      if (op === "select") {
        if (headCount) return { data: null, count: rows.length, error: null };
        if (wantSingle) return { data: rows[0] || null, error: null };
        return { data: rows, error: null };
      }
      if (op === "insert" && mode === "server") {
        const targetUid = payload?.owner_user_id;
        if (targetUid && DB_STATE[targetUid]) {
          DB_STATE[targetUid].businesses.push(payload);
        }
        return { data: payload, error: null };
      }
      return { data: payload, error: null };
    }

    if (table === "products") {
      let rows: Array<Record<string, any>> = [];
      for (const u of Object.values(DB_STATE)) rows.push(...u.products);
      if (filters.owner_user_id) rows = rows.filter((p) => p.owner_user_id === filters.owner_user_id);
      if (filters.business_id) rows = rows.filter((p) => p.business_id === filters.business_id);
      if (filters.id) rows = rows.filter((p) => p.id === filters.id);
      if (ilikeFilters.name) {
        const target = ilikeFilters.name.toLowerCase();
        rows = rows.filter((p) => String(p.name || "").toLowerCase() === target);
      }

      if (op === "select") {
        if (headCount) return { data: null, count: rows.length, error: null };
        if (wantSingle) return { data: rows[0] || null, error: null };
        return { data: rows, error: null };
      }
      if ((op === "insert" || op === "update" || op === "upsert") && mode === "server") {
        const targetUid = payload?.owner_user_id || filters.owner_user_id || USER_MONTHLY_ID;
        if (DB_STATE[targetUid]) {
          const idx = DB_STATE[targetUid].products.findIndex((p) => p.id === (filters.id || payload?.id));
          if (idx >= 0) {
            Object.assign(DB_STATE[targetUid].products[idx], payload);
            return { data: DB_STATE[targetUid].products[idx], error: null };
          }
          const created = { id: payload?.id || crypto.randomUUID(), ...payload };
          DB_STATE[targetUid].products.push(created);
          return { data: created, error: null };
        }
      }
      return { data: payload, error: null };
    }

    if (table === "invoices") {
      if (op === "select") {
        const rows: Array<Record<string, any>> = [];
        for (const u of Object.values(DB_STATE)) rows.push(...u.invoices);
        return { data: rows, error: null };
      }
      if (op === "insert" && mode === "server") {
        const targetUid = payload?.owner_user_id;
        if (targetUid && DB_STATE[targetUid]) {
          DB_STATE[targetUid].invoices.push(payload);
        }
        return { data: payload, error: null };
      }
    }

    if (table === "payment_transactions" && op === "insert" && mode === "server") {
      const targetUid = payload?.user_id;
      if (targetUid && DB_STATE[targetUid]) {
        DB_STATE[targetUid].transactions.push(payload);
      }
      return { data: payload, error: null };
    }

    return { data: null, error: null };
  };

  const chain: any = {
    select(_cols?: string, opts?: { count?: string; head?: boolean }) {
      if (opts?.head || opts?.count) headCount = true;
      return chain;
    },
    insert(p: any) { op = "insert"; payload = p; return chain; },
    update(p: any) { op = "update"; payload = p; return chain; },
    upsert(p: any) { op = "upsert"; payload = p; return chain; },
    eq(k: string, v: any) { filters[k] = v; return chain; },
    or(expr: string) {
      const m = String(expr || "").match(/(?:user_id|owner_user_id|id)\.eq\.([^,]+)/);
      if (m && m[1]) {
        if (table === "subscriptions") filters.owner_user_id = filters.owner_user_id || m[1];
        else filters.user_id = filters.user_id || m[1];
      }
      return chain;
    },
    ilike(k: string, v: any) { ilikeFilters[k] = String(v); return chain; },
    in(k: string, v: any[]) { inFilters[k] = v; return chain; },
    neq() { return chain; },
    order() { return chain; },
    limit() { return chain; },
    maybeSingle() { wantSingle = true; return exec(); },
    single() { wantSingle = true; return exec(); },
    then(resolve: any, reject: any) { return exec().then(resolve, reject); },
  };
  return chain;
}

describe("GeFlow AI Automated Subscription Lifecycle, Renewal & Expiry System (Groups A-H & Edge Cases 1-12)", () => {
  let server: http.Server;
  let baseUrl = "";
  let tmpCheckoutDir = "";
  let tmpLifecycleDir = "";
  let seq = 0;
  let simulatedNowMs = Date.parse("2026-01-15T12:00:00.000Z");
  let nextGatewayStatus: "COMPLETED" | "PENDING" | "DECLINED" | "FAILED" | "CANCELLED" = "COMPLETED";
  const webhookSecret = "whsec_lifecycle_test_999";

  const advanceClockTo = (iso: string) => {
    simulatedNowMs = Date.parse(iso);
    setLifecycleNowForTests(() => new Date(simulatedNowMs));
  };

  beforeAll(async () => {
    tmpCheckoutDir = fs.mkdtempSync(path.join(os.tmpdir(), "geflow-life-chk-"));
    tmpLifecycleDir = fs.mkdtempSync(path.join(os.tmpdir(), "geflow-life-eng-"));
    setCheckoutStoreDirForTests(tmpCheckoutDir);
    setLifecycleStoreDirForTests(tmpLifecycleDir);

    vi.spyOn(supabaseModule, "verifyUserToken").mockImplementation(async (raw: string) => {
      const clean = String(raw || "").replace(/^Bearer\s+/i, "").trim();
      return (TOKENS[clean] as any) || null;
    });
    vi.spyOn(supabaseModule.serverSupabase, "from").mockImplementation((t: string) => makeChain(t, "server"));
    vi.spyOn(supabaseModule.bgSupabase, "from").mockImplementation((t: string) => makeChain(t, "bg"));
    vi.spyOn(supabaseModule.serverSupabase.auth.admin, "updateUserById").mockResolvedValue({ data: {} as any, error: null });
    vi.spyOn(agentResolutionService, "executeAssistantRequest").mockResolvedValue({
      success: true,
      httpStatus: 200,
      answer: "Free Analyst response ok.",
    } as any);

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
    setLifecycleNowForTests(null);
    setAutoRenewChargeExecutorForTests(null);
    setPayPalGatewayAdapterForTests(null);
    setStripeGatewayAdapterForTests(null);
    setCheckoutStoreDirForTests(null);
    setLifecycleStoreDirForTests(null);
    await Promise.allSettled([
      removeUserPaymentMethod(USER_MONTHLY_ID),
      removeUserPaymentMethod(USER_FREE_ID),
    ]);
    vi.restoreAllMocks();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpCheckoutDir, { recursive: true, force: true });
    fs.rmSync(tmpLifecycleDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    simulatedNowMs = Date.parse("2026-01-15T12:00:00.000Z");
    setLifecycleNowForTests(() => new Date(simulatedNowMs));
    setAutoRenewChargeExecutorForTests(null);
    nextGatewayStatus = "COMPLETED";
    seq = 0;

    // Reset isolated lifecycle & checkout store files between tests
    const lcFile = path.join(tmpLifecycleDir, "subscription_lifecycle_store.json");
    if (fs.existsSync(lcFile)) fs.unlinkSync(lcFile);

    resetMockDb("2026-01-15T12:00:00.000Z");
    referralStorage.resetInMemoryForTests();

    const orderAmounts = new Map<string, number>();
    const paypalAdapter: PayPalGatewayAdapter = {
      async createOrder({ amountCents }) {
        seq += 1;
        const oid = `PP_ORD_${seq}`;
        orderAmounts.set(oid, amountCents);
        return { orderId: oid, approveUrl: `https://paypal.test/${oid}` };
      },
      async captureOrInspectOrder(orderId) {
        return {
          orderId,
          status: nextGatewayStatus,
          captureId: `CAP_${orderId}`,
          amountCents: orderAmounts.get(orderId) ?? 999,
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
    setPayPalGatewayAdapterForTests(paypalAdapter);

    const piMeta = new Map<string, { amountCents: number; setupFutureUsage?: "off_session" | null }>();
    const stripeAdapter: StripeGatewayAdapter = {
      async createPaymentIntent({ amountCents, setupFutureUsage }) {
        seq += 1;
        const pid = `pi_life_${seq}`;
        piMeta.set(pid, { amountCents, setupFutureUsage });
        return {
          paymentIntentId: pid,
          clientSecret: `${pid}_secret`,
          customerId: setupFutureUsage === "off_session" ? `cus_${pid}` : undefined,
        };
      },
      async inspectPaymentIntent(paymentIntentId) {
        const meta = piMeta.get(paymentIntentId);
        return {
          orderId: paymentIntentId,
          status: nextGatewayStatus,
          captureId: `ch_${paymentIntentId}`,
          customerId: meta?.setupFutureUsage === "off_session" ? `cus_${paymentIntentId}` : undefined,
          paymentMethodId: meta?.setupFutureUsage === "off_session" ? `pm_${paymentIntentId}` : undefined,
          amountCents: meta?.amountCents ?? 999,
          currency: "USD",
          payerEmail: "card@stripe.test",
        };
      },
    };
    setStripeGatewayAdapterForTests(stripeAdapter);
  });

  it("Group A — Calendar UTC Date Math: Jan 31 -> Feb 28 (non-leap) / Feb 29 (leap), Yearly leap year, early extension & Lifetime non-expiry", async () => {
    expect(APPROVED_SUBSCRIPTION_GRACE_PERIOD_DAYS).toBe(0);

    // Non-leap 2025: Jan 31 + 1 month -> Feb 28 23:45:00Z
    expect(addCalendarMonthsUTC("2025-01-31T23:45:00.000Z", 1).toISOString()).toBe("2025-02-28T23:45:00.000Z");
    // Leap year 2024: Jan 31 + 1 month -> Feb 29
    expect(addCalendarMonthsUTC("2024-01-31T10:00:00.000Z", 1).toISOString()).toBe("2024-02-29T10:00:00.000Z");
    // Yearly leap day: Feb 29, 2024 + 1 year -> Feb 28, 2025
    expect(addCalendarYearsUTC("2024-02-29T08:30:00.000Z", 1).toISOString()).toBe("2025-02-28T08:30:00.000Z");
    expect(computePeriodEndUTC("2026-01-15T12:00:00.000Z", "lifetime")).toBeNull();

    // Case 1: Early renewal before expiry extends from existing expiryDate without shrinking paid period
    advanceClockTo("2026-01-15T12:00:00.000Z");
    const first = await recordVerifiedSubscriptionActivation({
      userId: USER_FREE_ID,
      plan: "standard",
      cycle: "monthly",
      amount: 9.99,
      currency: "USD",
      orderId: "ord_early_1",
      provider: "stripe",
      paymentMethodLabel: "VISA •••• 4242",
    });
    expect(first.expiryDate).toBe("2026-02-15T12:00:00.000Z");

    advanceClockTo("2026-02-10T12:00:00.000Z"); // 5 days before expiry
    const earlyRenewed = await recordVerifiedSubscriptionActivation({
      userId: USER_FREE_ID,
      plan: "standard",
      cycle: "monthly",
      amount: 9.99,
      currency: "USD",
      orderId: "ord_early_2",
      provider: "stripe",
      paymentMethodLabel: "VISA •••• 4242",
      isRenewal: true,
    });
    expect(earlyRenewed.expiryDate).toBe("2026-03-15T12:00:00.000Z");
    expect(earlyRenewed.subscriptionId).toBe("sub_ord_early_2");

    // Group C — Lifetime subscription never receives expiry date or recurring reminders
    const lifetime = await recordVerifiedSubscriptionActivation({
      userId: USER_LIFETIME_ID,
      plan: "premium",
      cycle: "lifetime",
      amount: 499.99,
      currency: "USD",
      orderId: "ord_lt_1",
      provider: "paypal",
      paymentMethodLabel: "PayPal",
    });
    expect(lifetime.plan).toBe("lifetime");
    expect(lifetime.expiryDate).toBeNull();
    expect(lifetime.nextRenewalDate).toBeNull();

    // Advance 5 years into the future and run scheduler -> Lifetime untouched
    advanceClockTo("2031-01-15T12:00:00.000Z");
    await runSubscriptionLifecycleScheduler("test");
    const ltAfter = await evaluateUserSubscriptionLifecycle(USER_LIFETIME_ID, {
      email: "lifetime@geflow.test",
      processTransitions: true,
    });
    expect(ltAfter.effectivePlan).toBe("lifetime");
    expect(ltAfter.isExpired).toBe(false);
    expect(getUserSubscriptionNotifications(USER_LIFETIME_ID).filter((n) => n.reminderType)).toHaveLength(0);
  });

  it("Group B & Edge Case 6 — Offline scheduler & startup recovery automatically downgrade overdue Monthly/Yearly to Free, preserve history/products, and block stale profile metadata leaks", async () => {
    // Seed overdue Monthly & Yearly subscriptions in DB + store as if server was offline across expiry
    advanceClockTo("2026-03-01T12:00:00.000Z");
    DB_STATE[USER_MONTHLY_ID].subs[0].next_billing_date = "2026-01-25T12:00:00.000Z";
    DB_STATE[USER_YEARLY_ID].subs[0].next_billing_date = "2026-02-20T12:00:00.000Z";
    // Even if profiles.plan / user_metadata.plan still falsely say standard/premium/lifetime, evaluation must ignore them
    DB_STATE[USER_MONTHLY_ID].plan = "standard";
    DB_STATE[USER_YEARLY_ID].plan = "premium";

    // Run startup_catchup sweep without users logging in
    const sched = await runSubscriptionLifecycleScheduler("startup_catchup");
    expect(sched.status).toBe("completed");
    expect(sched.expiredDowngradedCount).toBeGreaterThanOrEqual(2);

    // Monthly & Yearly users downgraded to Free; Lifetime & Admin unaffected
    const monthlyRes = await fetch(`${baseUrl}/api/user/plan`, {
      headers: { Authorization: "Bearer tok-monthly" },
    });
    const monthlyJson = await monthlyRes.json();
    expect(monthlyJson.planId).toBe("free");
    expect(monthlyJson.isExpired).toBe(true);
    expect(monthlyJson.previousPaidPlan).toBe("standard");
    expect(monthlyJson.previousPaidCycle).toBe("monthly");

    const yearlyRes = await fetch(`${baseUrl}/api/user/plan`, {
      headers: { Authorization: "Bearer tok-yearly" },
    });
    const yearlyJson = await yearlyRes.json();
    expect(yearlyJson.planId).toBe("free");
    expect(yearlyJson.isExpired).toBe(true);
    expect(yearlyJson.previousPaidPlan).toBe("premium");

    // Stale profile plan was repaired to free in DB, products & history preserved
    expect(DB_STATE[USER_MONTHLY_ID].plan).toBe("free");
    expect(DB_STATE[USER_MONTHLY_ID].products.length).toBe(50);
    expect(DB_STATE[USER_MONTHLY_ID].businesses.length).toBe(1);

    // Referral eligibility check must NOT honor stale profiles.plan for expired user
    const refSub = await referralService.resolveUserSubscription(USER_MONTHLY_ID);
    expect(refSub.plan).toBe("free");
    expect(refSub.isPaidEligible).toBe(false);

    // Admin & Lifetime remain intact
    const adminRes = await fetch(`${baseUrl}/api/user/plan`, {
      headers: { Authorization: "Bearer tok-admin" },
    });
    expect((await adminRes.json()).planId).toBe("lifetime");

    const ltRes = await fetch(`${baseUrl}/api/user/plan`, {
      headers: { Authorization: "Bearer tok-lifetime" },
    });
    expect((await ltRes.json()).planId).toBe("lifetime");
  });

  it("Group C — Renewal reminders (7d, 3d, 1d, on_expiry, after_expiry) deduplicate per period, reset on renewal, and enforce auth/honest email capability", async () => {
    advanceClockTo("2026-01-01T00:00:00.000Z");
    await recordVerifiedSubscriptionActivation({
      userId: USER_MONTHLY_ID,
      plan: "standard",
      cycle: "monthly",
      amount: 9.99,
      currency: "USD",
      orderId: "ord_rem_01",
      provider: "paypal",
      paymentMethodLabel: "PayPal",
    }); // expiry: 2026-02-01T00:00:00.000Z

    // Unauthenticated & cross-user manual reminder attempts blocked
    const unauth = await fetch(`${baseUrl}/api/user/subscription/send-renewal-reminder`, { method: "POST" });
    expect(unauth.status).toBe(401);
    const crossUser = await fetch(`${baseUrl}/api/user/subscription/send-renewal-reminder`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-free" },
      body: JSON.stringify({ userId: USER_MONTHLY_ID }),
    });
    expect(crossUser.status).toBe(403);

    // 7d window (6 days remaining -> 2026-01-26)
    advanceClockTo("2026-01-26T00:00:00.000Z");
    await runSubscriptionLifecycleScheduler("interval");
    await runSubscriptionLifecycleScheduler("interval"); // repeat run must NOT duplicate
    let notifs = getUserSubscriptionNotifications(USER_MONTHLY_ID);
    expect(notifs.filter((n) => n.reminderType === "7d")).toHaveLength(1);

    // Manual reminder in same 7d window reports alreadySent: true and emailConfigured: false honestly
    const manualSameWindow = await fetch(`${baseUrl}/api/user/subscription/send-renewal-reminder`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-monthly" },
      body: JSON.stringify({}),
    });
    const manualJson = await manualSameWindow.json();
    expect(manualJson.alreadySent).toBe(true);
    expect(manualJson.channelCapabilities.inApp).toBe(true);
    expect(manualJson.channelCapabilities.emailConfigured).toBe(false);

    // 3d window (2026-01-29T12:00:00Z -> ~2.5 days left -> daysRemaining=3)
    advanceClockTo("2026-01-29T12:00:00.000Z");
    await runSubscriptionLifecycleScheduler("interval");
    expect(getUserSubscriptionNotifications(USER_MONTHLY_ID).filter((n) => n.reminderType === "3d")).toHaveLength(1);

    // 1d window (2026-01-31T12:00:00Z)
    advanceClockTo("2026-01-31T12:00:00.000Z");
    await runSubscriptionLifecycleScheduler("interval");
    expect(getUserSubscriptionNotifications(USER_MONTHLY_ID).filter((n) => n.reminderType === "1d")).toHaveLength(1);

    // Exact expiry boundary (2026-02-01T00:00:00Z) -> on_expiry
    advanceClockTo("2026-02-01T00:00:00.000Z");
    await runSubscriptionLifecycleScheduler("interval");
    notifs = getUserSubscriptionNotifications(USER_MONTHLY_ID);
    expect(notifs.filter((n) => n.reminderType === "on_expiry")).toHaveLength(1);

    // After expiry (+25 hours -> 2026-02-02T01:00:00Z) -> after_expiry once
    advanceClockTo("2026-02-02T01:00:00.000Z");
    await runSubscriptionLifecycleScheduler("interval");
    await runSubscriptionLifecycleScheduler("interval");
    notifs = getUserSubscriptionNotifications(USER_MONTHLY_ID);
    expect(notifs.filter((n) => n.reminderType === "after_expiry")).toHaveLength(1);
    expect(notifs[0].deliveryStatus.email).toBe("not_configured");

    // Mark-read endpoint clears unread badge for owner only
    const markRes = await fetch(`${baseUrl}/api/user/notifications/mark-read`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-monthly" },
      body: JSON.stringify({}),
    });
    expect((await markRes.json()).updatedCount).toBeGreaterThanOrEqual(1);
    expect(getUserSubscriptionNotifications(USER_MONTHLY_ID).every((n) => !n.unread)).toBe(true);

    // Free user manual reminder is safe no-op or non-paid state without throwing
    const freeRem = await sendDeduplicatedManualRenewalReminder({ userId: USER_FREE_ID });
    expect(freeRem.channelCapabilities.emailConfigured).toBe(false);
  });

  it("Group D — Manual Renewal Checkout Flow (Renew Now) restores expired access, creates invoice, and respects referral applyOnRenewals=false policy", async () => {
    // Seed active referral partner (default policy: applyOnRenewals = false)
    referralStorage.resetInMemoryForTests();
    referralService.setSubscriptionSnapshotForUser({
      userId: USER_YEARLY_ID,
      email: "yearly@geflow.test",
      fullName: "Yearly Owner",
      plan: "yearly",
      status: "active",
    });
    const { application } = await referralService.submitApplication({
      userId: USER_YEARLY_ID,
      email: "yearly@geflow.test",
      fullName: "Yearly Owner",
      username: "yearlyowner",
      requestedCode: "REF10OFF",
    });
    await referralService.reviewApplication({
      adminId: USER_ADMIN_ID,
      adminEmail: "gepardwebs@gmail.com",
      applicationId: application.id,
      action: "approve",
      reason: "Lifecycle renewal policy test",
    });

    // Seed USER_MONTHLY_ID as expired
    advanceClockTo("2026-02-05T12:00:00.000Z");
    DB_STATE[USER_MONTHLY_ID].subs[0].next_billing_date = "2026-02-01T12:00:00.000Z";
    await runSubscriptionLifecycleScheduler("test");
    expect(getLifecycleRecordForTests(USER_MONTHLY_ID)?.status).toBe("expired");

    // Attribute referral to USER_MONTHLY_ID so we test both explicit code & auto-attribution on renewal
    await referralService.attributeReferral({
      referredUserId: USER_MONTHLY_ID,
      referredEmail: "monthly@geflow.test",
      referralCode: "REF10OFF",
      source: "signup_code",
    });

    // 1. Explicit referralCode on renewal when applyOnRenewals=false is rejected with 400
    const rejectedRefRenewal = await fetch(`${baseUrl}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-monthly" },
      body: JSON.stringify({
        gateway: "stripe",
        plan: "standard",
        cycle: "monthly",
        isRenewal: true,
        recurringConsent: false,
        referralCode: "REF10OFF",
      }),
    });
    expect(rejectedRefRenewal.status).toBe(400);

    // 2. Renew Now checkout without manual referral code succeeds at standard price (no auto-applied attribution discount)
    const createRes = await fetch(`${baseUrl}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-monthly" },
      body: JSON.stringify({
        gateway: "stripe",
        plan: "standard",
        cycle: "monthly",
        isRenewal: true,
        recurringConsent: false,
      }),
    });
    const created = await createRes.json();
    expect(createRes.status).toBe(200);
    // applyOnRenewals=false -> no referral discount on renewal, full $9.99 (999 cents) charged
    expect(created.quote.expectedAmountCents).toBe(999);
    expect(created.quote.discountSource).toBe("none");

    // Complete verified payment
    const verifyRes = await fetch(`${baseUrl}/api/checkout/verify-payment`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-monthly" },
      body: JSON.stringify({ orderId: created.orderId, plan: "standard", cycle: "monthly" }),
    });
    const verified = await verifyRes.json();
    expect(verifyRes.status).toBe(200);
    expect(verified.success).toBe(true);

    const rec = getLifecycleRecordForTests(USER_MONTHLY_ID)!;
    expect(rec.plan).toBe("standard");
    expect(rec.status).toBe("active");
    expect(rec.autoRenew).toBe(false); // checkbox unchecked -> stays false
    expect(rec.expiryDate).toBe("2026-03-05T12:00:00.000Z");
    expect(rec.renewalAttemptCount).toBe(0);
    expect(DB_STATE[USER_MONTHLY_ID].invoices.length).toBe(1);
    expect(getCheckoutOrderForTests(created.orderId)?.status).toBe("completed");
  });

  it("Group E — Auto-Renew requires explicit consent + Stripe off-session PM, handles SUCCEEDED / REQUIRES_ACTION / PENDING / FAILED safely", async () => {
    // 1. Checkout WITHOUT recurringConsent leaves autoRenew false, and API rejects enabling auto-renew without consent/PM
    advanceClockTo("2026-01-01T12:00:00.000Z");
    const noConsentOrder = await fetch(`${baseUrl}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-free" },
      body: JSON.stringify({ gateway: "paypal", plan: "standard", cycle: "monthly", recurringConsent: false }),
    });
    const noConsentJson = await noConsentOrder.json();
    await fetch(`${baseUrl}/api/checkout/verify-payment`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-free" },
      body: JSON.stringify({ orderId: noConsentJson.orderId, plan: "standard", cycle: "monthly" }),
    });
    const enableNoConsent = await fetch(`${baseUrl}/api/user/subscription/auto-renew`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-free" },
      body: JSON.stringify({ autoRenew: true }),
    });
    expect(enableNoConsent.status).toBe(400);

    // 2. Stripe checkout WITH explicit recurringConsent captures cus_ & pm_ and enables autoRenew
    const consentOrder = await fetch(`${baseUrl}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-free" },
      body: JSON.stringify({
        gateway: "stripe",
        plan: "standard",
        cycle: "monthly",
        recurringConsent: true,
        consentSource: "checkout_test_checkbox",
      }),
    });
    const consentJson = await consentOrder.json();
    await fetch(`${baseUrl}/api/checkout/verify-payment`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-free" },
      body: JSON.stringify({ orderId: consentJson.orderId, plan: "standard", cycle: "monthly" }),
    });

    let rec = getLifecycleRecordForTests(USER_FREE_ID)!;
    expect(rec.autoRenew).toBe(true);
    expect(rec.recurringConsent).toBe(true);
    expect(rec.providerCustomerId).toContain("cus_");
    expect(rec.providerPaymentMethodId).toContain("pm_");
    expect(rec.expiryDate).toBe("2026-02-01T12:00:00.000Z");

    // 3. Auto-renew SUCCEEDED extends period cleanly
    setAutoRenewChargeExecutorForTests(async ({ amountCents }) => ({
      status: "SUCCEEDED",
      orderId: `pi_auto_ok_${amountCents}`,
      captureId: "ch_auto_ok_1",
      amountCents,
      currency: "USD",
    }));
    advanceClockTo("2026-02-01T12:00:00.000Z");
    const runOk = await runSubscriptionLifecycleScheduler("test");
    expect(runOk.autoRenewedCount).toBeGreaterThanOrEqual(1);
    rec = getLifecycleRecordForTests(USER_FREE_ID)!;
    expect(rec.status).toBe("active");
    expect(rec.expiryDate).toBe("2026-03-01T12:00:00.000Z");

    // 4. Auto-renew REQUIRES_ACTION notifies user, does NOT extend period, and downgrades on expiry
    setAutoRenewChargeExecutorForTests(async () => ({
      status: "REQUIRES_ACTION",
      orderId: "pi_3ds_req",
      failureCode: "authentication_required",
      failureReason: "3D Secure authentication required.",
    }));
    advanceClockTo("2026-03-01T12:00:00.000Z");
    await runSubscriptionLifecycleScheduler("test");
    rec = getLifecycleRecordForTests(USER_FREE_ID)!;
    expect(rec.plan).toBe("free");
    expect(rec.status).toBe("expired");
    expect(rec.lastLifecycleError).toContain("3D Secure");
    expect(getUserSubscriptionNotifications(USER_FREE_ID).some((n) => n.eventType === "payment_requires_action")).toBe(true);

    // 5. Re-seed active auto-renew and simulate PENDING / FAILED -> must NOT extend period
    seedLifecycleRecordForTests({
      ...rec,
      plan: "standard",
      paidTier: "standard",
      rawPlan: "standard_monthly",
      cycle: "monthly",
      status: "active",
      expiryDate: "2026-04-01T12:00:00.000Z",
      currentPeriodEnd: "2026-04-01T12:00:00.000Z",
      autoRenew: true,
      recurringConsent: true,
      provider: "stripe",
      providerCustomerId: "cus_test_fail",
      providerPaymentMethodId: "pm_test_fail",
      renewalAttemptCount: 0,
    });
    setAutoRenewChargeExecutorForTests(async () => ({
      status: "FAILED",
      orderId: "pi_auto_declined",
      failureCode: "card_declined",
      failureReason: "Insufficient funds on card.",
    }));
    advanceClockTo("2026-04-01T12:00:00.000Z");
    await runSubscriptionLifecycleScheduler("test");
    rec = getLifecycleRecordForTests(USER_FREE_ID)!;
    expect(rec.plan).toBe("free");
    expect(rec.status).toBe("expired");
    expect(rec.renewalAttemptCount).toBe(1);
    expect(getUserSubscriptionNotifications(USER_FREE_ID).some((n) => n.eventType === "renewal_failed")).toBe(true);
  });

  it("Group F — Scheduled cancellation (cancelAtPeriodEnd) preserves already-paid days until expiry, then transitions cleanly to cancelled/Free", async () => {
    advanceClockTo("2026-01-01T12:00:00.000Z");
    await recordVerifiedSubscriptionActivation({
      userId: USER_MONTHLY_ID,
      plan: "standard",
      cycle: "monthly",
      amount: 9.99,
      currency: "USD",
      orderId: "ord_cancel_1",
      provider: "stripe",
      paymentMethodLabel: "VISA •••• 4242",
      recurringConsent: true,
      providerCustomerId: "cus_cancel",
      providerPaymentMethodId: "pm_cancel",
    }); // expires 2026-02-01T12:00:00Z

    // User cancels via /api/user/plan with cancelAtPeriodEnd: true
    advanceClockTo("2026-01-10T12:00:00.000Z");
    const cancelRes = await fetch(`${baseUrl}/api/user/plan`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-monthly" },
      body: JSON.stringify({ plan: "free", cancelAtPeriodEnd: true }),
    });
    const cancelJson = await cancelRes.json();
    expect(cancelRes.status).toBe(200);
    expect(cancelJson.planId).toBe("standard"); // Paid access preserved!
    expect(cancelJson.cancelAtPeriodEnd).toBe(true);

    // Mid-month check still grants standard access
    const midRes = await fetch(`${baseUrl}/api/user/plan`, {
      headers: { Authorization: "Bearer tok-monthly" },
    });
    expect((await midRes.json()).planId).toBe("standard");

    // After period end, scheduler transitions to cancelled/free WITHOUT running auto-renew charge
    let autoChargeCalled = false;
    setAutoRenewChargeExecutorForTests(async () => {
      autoChargeCalled = true;
      return { status: "SUCCEEDED" };
    });
    advanceClockTo("2026-02-01T12:00:00.000Z");
    await runSubscriptionLifecycleScheduler("test");
    expect(autoChargeCalled).toBe(false);

    const endRec = getLifecycleRecordForTests(USER_MONTHLY_ID)!;
    expect(endRec.plan).toBe("free");
    expect(endRec.status).toBe("cancelled");
  });

  it("Group G — Server-side paid gates enforce 403 on expired plans (businesses, team invites, new products, advanced AI) while preserving edits & Free AI; Admin review APIs enforce auth & audit reasons", async () => {
    // Expire USER_MONTHLY_ID cleanly
    advanceClockTo("2026-03-01T12:00:00.000Z");
    DB_STATE[USER_MONTHLY_ID].subs[0].next_billing_date = "2026-02-01T12:00:00.000Z";
    await runSubscriptionLifecycleScheduler("test");

    // 1. Expired user already has 1 business (Free limit=1) -> creating a 2nd business rejected with 403
    const bizRes = await fetch(`${baseUrl}/api/user/businesses/create`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-monthly" },
      body: JSON.stringify({ business_name: "Second Store Blocked" }),
    });
    const bizJson = await bizRes.json();
    expect(bizRes.status).toBe(403);
    expect(bizJson.code).toBe("SUBSCRIPTION_EXPIRED");

    // 2. Expired user inviting team member -> team_members locked on Free -> 403
    vi.spyOn(teamService, "getTeamMembers").mockReturnValue([]);
    const teamRes = await fetch(`${baseUrl}/api/team/add-or-invite-user`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-monthly" },
      body: JSON.stringify({
        ownerId: USER_MONTHLY_ID,
        businessId: BIZ_MONTHLY_ID,
        email: "cashier@geflow.test",
        role: "cashier",
      }),
    });
    expect(teamRes.status).toBe(403);
    expect((await teamRes.json()).code).toBe("SUBSCRIPTION_EXPIRED");

    // 3. Expired user has 50 products -> adding NEW 51st product returns 403, while EDITING existing product succeeds!
    const newProdRes = await fetch(`${baseUrl}/api/user/products/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-monthly" },
      body: JSON.stringify({
        businessId: BIZ_MONTHLY_ID,
        ownerUserId: USER_MONTHLY_ID,
        product: { name: "Brand New 51st Product", retail_price: 10 },
      }),
    });
    expect(newProdRes.status).toBe(403);
    expect((await newProdRes.json()).code).toBe("SUBSCRIPTION_EXPIRED");

    const editExistingRes = await fetch(`${baseUrl}/api/user/products/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-monthly" },
      body: JSON.stringify({
        businessId: BIZ_MONTHLY_ID,
        ownerUserId: USER_MONTHLY_ID,
        product: { id: PROD_EXISTING_ID, name: "Preserved Product #1 Updated", retail_price: 24.99 },
      }),
    });
    expect(editExistingRes.status).toBe(200);
    expect((await editExistingRes.json()).success).toBe(true);

    // 4. AI Assistant: operator / advisor modes blocked (403) when expired, basic analyst allowed (200)
    const aiAdvRes = await fetch(`${baseUrl}/api/ai/assistant`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-monthly" },
      body: JSON.stringify({
        businessId: BIZ_MONTHLY_ID,
        mode: "advisor",
        messages: [{ role: "user", content: "Forecast revenue" }],
      }),
    });
    expect(aiAdvRes.status).toBe(403);
    expect((await aiAdvRes.json()).code).toBe("SUBSCRIPTION_EXPIRED");

    const aiFreeRes = await fetch(`${baseUrl}/api/ai/assistant`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-monthly" },
      body: JSON.stringify({
        businessId: BIZ_MONTHLY_ID,
        mode: "analyst",
        messages: [{ role: "user", content: "Show summary" }],
      }),
    });
    expect(aiFreeRes.status).toBe(200);

    // 5. Admin monitoring & audited actions require platform admin + mandatory audit reason
    const nonAdminMon = await fetch(`${baseUrl}/api/admin/subscriptions/lifecycle`, {
      headers: { Authorization: "Bearer tok-monthly" },
    });
    expect(nonAdminMon.status).toBe(403);

    const adminMon = await fetch(`${baseUrl}/api/admin/subscriptions/lifecycle`, {
      headers: { Authorization: "Bearer tok-admin" },
    });
    const adminMonJson = await adminMon.json();
    expect(adminMon.status).toBe(200);
    expect(adminMonJson.metrics.expired).toBeGreaterThanOrEqual(1);

    const missingReason = await fetch(`${baseUrl}/api/admin/subscriptions/${USER_MONTHLY_ID}/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-admin" },
      body: JSON.stringify({ action: "grant_complimentary", plan: "standard", cycle: "monthly", reason: "" }),
    });
    expect(missingReason.status).toBe(400);

    const compGrant = await fetch(`${baseUrl}/api/admin/subscriptions/${USER_MONTHLY_ID}/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-admin" },
      body: JSON.stringify({
        action: "grant_complimentary",
        plan: "standard",
        cycle: "monthly",
        reason: "Support goodwill extension #402",
      }),
    });
    const compJson = await compGrant.json();
    expect(compGrant.status).toBe(200);
    expect(compJson.result.source).toBe("admin_manual");
    expect(compJson.result.amount).toBe(0); // Never forges a paid transaction
    expect(compJson.result.autoRenew).toBe(false);
  });

  it("Group H — Concurrency protection, scheduler overlap lock, CVV/CVC rejection, refund revocation & cycle-change security", async () => {
    // 1. Overlapping scheduler sweep records skipped_overlap without double-processing
    advanceClockTo("2026-01-10T12:00:00.000Z");
    await recordVerifiedSubscriptionActivation({
      userId: USER_FREE_ID,
      plan: "standard",
      cycle: "monthly",
      amount: 9.99,
      currency: "USD",
      orderId: "ord_conc_1",
      provider: "stripe",
      paymentMethodLabel: "VISA •••• 4242",
      recurringConsent: true,
      providerCustomerId: "cus_conc",
      providerPaymentMethodId: "pm_conc",
    });

    let slowCalls = 0;
    setAutoRenewChargeExecutorForTests(async ({ amountCents }) => {
      slowCalls++;
      await new Promise((r) => setTimeout(r, 40));
      return { status: "SUCCEEDED", orderId: `pi_slow_${slowCalls}`, amountCents, currency: "USD" };
    });

    advanceClockTo("2026-02-10T12:00:00.000Z");
    const [runA, runB] = await Promise.all([
      runSubscriptionLifecycleScheduler("interval"),
      runSubscriptionLifecycleScheduler("interval"),
    ]);
    const statuses = [runA.status, runB.status].sort();
    expect(statuses).toEqual(["completed", "skipped_overlap"]);
    expect(slowCalls).toBe(1); // Only charged ONCE!
    expect(getLifecycleRecordForTests(USER_FREE_ID)?.expiryDate).toBe("2026-03-10T12:00:00.000Z");

    // 2. Concurrent evaluateUserSubscriptionLifecycle calls serialize cleanly via user lock
    const evals = await Promise.all([
      evaluateUserSubscriptionLifecycle(USER_FREE_ID, { processTransitions: true }),
      evaluateUserSubscriptionLifecycle(USER_FREE_ID, { processTransitions: true }),
      evaluateUserSubscriptionLifecycle(USER_FREE_ID, { processTransitions: true }),
    ]);
    expect(evals.every((e) => e.effectivePlan === "standard")).toBe(true);

    // 3. saveUserPaymentMethod strictly rejects raw CVC/CVV submission
    await expect(
      saveUserPaymentMethod(USER_MONTHLY_ID, {
        type: "card",
        card: { last4: "4242", brand: "VISA", expMonth: "12", expYear: "2030", holderName: "Owner", cvc: "999" },
      })
    ).rejects.toThrow(/CVC\/CVV/i);

    // 4. Upcoming cycle switch blocks lifetime escalation (403) and works for monthly <-> yearly when active
    const cycleLifetime = await fetch(`${baseUrl}/api/user/subscription/change-upcoming-cycle`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-free" },
      body: JSON.stringify({ upcomingCycle: "lifetime" }),
    });
    expect(cycleLifetime.status).toBe(403);

    // 5. Refund / Chargeback immediately revokes active paid entitlement
    await recordRefundOrChargebackLifecycle({
      userId: USER_FREE_ID,
      orderId: "ord_conc_1",
      type: "refund",
      reason: "Customer refund verified",
    });
    const afterRefund = await evaluateUserSubscriptionLifecycle(USER_FREE_ID, { processTransitions: true });
    expect(afterRefund.effectivePlan).toBe("free");
    expect(afterRefund.record.status).toBe("refunded");

    // 6. Expired/refunded user cannot switch upcoming billing cycle (404)
    const cycleAfterRefund = await fetch(`${baseUrl}/api/user/subscription/change-upcoming-cycle`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-free" },
      body: JSON.stringify({ upcomingCycle: "yearly" }),
    });
    expect(cycleAfterRefund.status).toBe(404);

    // 7. Admin manual assignment clears prior Stripe recurring authorization
    await recordAdminSubscriptionAssignment({
      userId: USER_FREE_ID,
      plan: "premium",
      cycle: "monthly",
      status: "active",
      nextBillingDate: "2026-04-10T12:00:00.000Z",
      adminUserId: USER_ADMIN_ID,
      reason: "Manual admin tier correction",
    });
    const manualRec = getLifecycleRecordForTests(USER_FREE_ID)!;
    expect(manualRec.autoRenew).toBe(false);
    expect(manualRec.recurringConsent).toBe(false);
    expect(manualRec.providerPaymentMethodId).toBeNull();

    // 8. Admin review helper rejects revoking Lifetime without explicit revoke reason
    await recordVerifiedSubscriptionActivation({
      userId: USER_LIFETIME_ID,
      plan: "premium",
      cycle: "lifetime",
      amount: 499.99,
      currency: "USD",
      orderId: "ord_lt_keep",
      provider: "stripe",
      paymentMethodLabel: "VISA •••• 4242",
    });
    await expect(
      adminReviewSubscriptionLifecycle({
        targetUserId: USER_LIFETIME_ID,
        adminUserId: USER_ADMIN_ID,
        action: "force_expire_to_free",
        reason: "Routine sweep",
      })
    ).rejects.toThrow(/Lifetime/i);

    const overview = await getAdminSubscriptionMonitoringOverview();
    expect(overview.metrics.activeLifetime).toBeGreaterThanOrEqual(1);
    expect(overview.recentSchedulerRuns.length).toBeGreaterThanOrEqual(1);
  });

  it("Group I — Standard Lifetime, Pro normalization, stale free store reconciliation, and /api/user/invoices scoping", async () => {
    // 1. Seed initial free synthetic store record by calling /api/user/plan for USER_FREE_ID
    const freeInitial = await fetch(`${baseUrl}/api/user/plan`, {
      headers: { Authorization: "Bearer tok-free" },
    });
    expect(freeInitial.status).toBe(200);
    expect((await freeInitial.json()).planId).toBe("free");

    // 2. Now User receives an active Standard Lifetime row directly in DB (e.g. migration/admin/checkout)
    DB_STATE[USER_FREE_ID].subs = [
      {
        id: "sub_std_lifetime_reconcile",
        owner_user_id: USER_FREE_ID,
        tier: "standard",
        cycle: "lifetime",
        status: "active",
        amount: 199.99,
        next_billing_date: null,
        created_at: "2026-01-15T12:05:00.000Z",
        updated_at: "2026-01-15T12:05:00.000Z",
      },
    ];

    const stdLtRes = await fetch(`${baseUrl}/api/user/plan`, {
      headers: { Authorization: "Bearer tok-free" },
    });
    expect(stdLtRes.status).toBe(200);
    const stdLtJson = await stdLtRes.json();
    expect(stdLtJson.planId).toBe("lifetime");
    expect(stdLtJson.rawPlan).toBe("standard_lifetime");
    expect(stdLtJson.paidTier).toBe("standard");
    expect(stdLtJson.planCycle).toBe("lifetime");

    // 3. Also verify legacy "pro" tier normalizes cleanly to "premium"
    DB_STATE[USER_FREE_ID].subs = [
      {
        id: "sub_pro_legacy",
        owner_user_id: USER_FREE_ID,
        tier: "pro",
        cycle: "monthly",
        status: "active",
        amount: 14.99,
        next_billing_date: "2026-02-15T12:00:00.000Z",
        created_at: "2026-01-15T12:10:00.000Z",
        updated_at: "2026-01-15T12:10:00.000Z",
      },
    ];
    const proRes = await fetch(`${baseUrl}/api/user/plan`, {
      headers: { Authorization: "Bearer tok-free" },
    });
    const proJson = await proRes.json();
    expect(proJson.planId).toBe("premium");
    expect(proJson.paidTier).toBe("premium");

    // 4. Verify /api/user/invoices requires authentication and only returns caller's invoices
    const unauthInv = await fetch(`${baseUrl}/api/user/invoices`);
    expect(unauthInv.status).toBe(401);

    DB_STATE[USER_FREE_ID].invoices.push({
      id: "inv_free_1",
      owner_user_id: USER_FREE_ID,
      billing_email: "free@geflow.test",
      amount: 199.99,
      status: "paid",
      created_at: "2026-01-15T12:05:00.000Z",
    });
    DB_STATE[USER_MONTHLY_ID].invoices.push({
      id: "inv_other_1",
      owner_user_id: USER_MONTHLY_ID,
      billing_email: "monthly@geflow.test",
      amount: 9.99,
      status: "paid",
      created_at: "2026-01-15T12:05:00.000Z",
    });

    const freeInvRes = await fetch(`${baseUrl}/api/user/invoices`, {
      headers: { Authorization: "Bearer tok-free" },
    });
    expect(freeInvRes.status).toBe(200);
    const freeInvJson = await freeInvRes.json();
    expect(freeInvJson.success).toBe(true);
    expect(freeInvJson.invoices.some((i: any) => i.id === "inv_free_1")).toBe(true);
    expect(freeInvJson.invoices.some((i: any) => i.id === "inv_other_1")).toBe(false);
  });

  it("Group J — Admin manual plan & trial management: custom days/months/years trial, pre-expiry Monthly extension preserving days, downgrade & auth/validation guards", async () => {
    advanceClockTo("2026-01-12T10:00:00.000Z");

    // 1. Security checks: non-admin rejected (403); invalid custom duration rejected (400)
    const nonAdminRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-free" },
      body: JSON.stringify({
        action: "managePlan",
        user_id: USER_FREE_ID,
        operation: "set",
        tier: "standard",
        durationMode: "custom",
        customValue: 14,
        customUnit: "days",
        isTrial: true,
      }),
    });
    expect(nonAdminRes.status).toBe(403);

    const badDurationRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-admin" },
      body: JSON.stringify({
        action: "managePlan",
        user_id: USER_FREE_ID,
        operation: "set",
        tier: "standard",
        durationMode: "custom",
        customValue: 0,
        customUnit: "days",
        isTrial: true,
      }),
    });
    expect(badDurationRes.status).toBe(400);

    // 2. Grant 14-day custom Standard Trial access
    const trialRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-admin" },
      body: JSON.stringify({
        action: "managePlan",
        user_id: USER_FREE_ID,
        operation: "set",
        tier: "standard",
        durationMode: "custom",
        customValue: 14,
        customUnit: "days",
        isTrial: true,
        reason: "14-day pilot store trial",
      }),
    });
    const trialJson = await trialRes.json();
    expect(trialRes.status).toBe(200);
    expect(trialJson.success).toBe(true);
    expect(trialJson.plan).toBe("standard_custom");
    expect(trialJson.subscription.status).toBe("trialing");
    expect(trialJson.subscription.isTrial).toBe(true);
    expect(trialJson.subscription.customDurationLabel).toBe("14 Days");
    expect(trialJson.subscription.expiryDate).toBe("2026-01-26T10:00:00.000Z");
    expect(trialJson.subscription.amount).toBe(0);
    expect(trialJson.subscription.source).toBe("admin_manual");

    // Verify user receives Standard entitlements while trialing
    const userPlanDuringTrial = await fetch(`${baseUrl}/api/user/plan`, {
      headers: { Authorization: "Bearer tok-free" },
    });
    const userPlanTrialJson = await userPlanDuringTrial.json();
    expect(userPlanTrialJson.planId).toBe("standard");
    expect(userPlanTrialJson.status).toBe("trialing");
    expect(userPlanTrialJson.planCycle).toBe("custom");
    expect(userPlanTrialJson.expiryDate).toBe("2026-01-26T10:00:00.000Z");

    // Advance past 14-day trial -> scheduler automatically downgrades back to Free
    advanceClockTo("2026-01-27T10:00:00.000Z");
    await runSubscriptionLifecycleScheduler("test");
    const afterTrialEnd = await fetch(`${baseUrl}/api/user/plan`, {
      headers: { Authorization: "Bearer tok-free" },
    });
    const afterTrialJson = await afterTrialEnd.json();
    expect(afterTrialJson.planId).toBe("free");
    expect(afterTrialJson.isExpired).toBe(true);

    // 3. Example flow: Admin upgrades user manually to Standard Monthly (Feb 01 -> Mar 01),
    // then user pays manually on Feb 22 before month end, and admin extends Monthly -> preserves remaining days to Apr 01!
    advanceClockTo("2026-02-01T12:00:00.000Z");
    const manualMonthlyRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-admin" },
      body: JSON.stringify({
        action: "managePlan",
        user_id: USER_FREE_ID,
        operation: "set",
        tier: "standard",
        durationMode: "monthly",
        isTrial: false,
        reason: "Manual cash payment Month 1",
      }),
    });
    const manualMonthlyJson = await manualMonthlyRes.json();
    expect(manualMonthlyRes.status).toBe(200);
    expect(manualMonthlyJson.plan).toBe("standard_monthly");
    expect(manualMonthlyJson.subscription.expiryDate).toBe("2026-03-01T12:00:00.000Z");

    // User pays manually before month end on Feb 22
    advanceClockTo("2026-02-22T12:00:00.000Z");
    const extendRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-admin" },
      body: JSON.stringify({
        action: "managePlan",
        user_id: USER_FREE_ID,
        operation: "extend",
        tier: "standard",
        durationMode: "monthly",
        isTrial: false,
        reason: "Manual payment received before month end — extended next month",
      }),
    });
    const extendJson = await extendRes.json();
    expect(extendRes.status).toBe(200);
    expect(extendJson.plan).toBe("standard_monthly");
    expect(extendJson.subscription.status).toBe("active");
    expect(extendJson.subscription.expiryDate).toBe("2026-04-01T12:00:00.000Z");
    expect(extendJson.subscription.amount).toBe(0);

    // 4. Upgrade to Premium with custom months & custom years
    const threeMonthsRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-admin" },
      body: JSON.stringify({
        action: "managePlan",
        user_id: USER_FREE_ID,
        operation: "set",
        tier: "premium",
        durationMode: "custom",
        customValue: 3,
        customUnit: "months",
        isTrial: false,
      }),
    });
    const threeMonthsJson = await threeMonthsRes.json();
    expect(threeMonthsRes.status).toBe(200);
    expect(threeMonthsJson.plan).toBe("premium_custom");
    expect(threeMonthsJson.subscription.customDurationLabel).toBe("3 Months");
    expect(threeMonthsJson.subscription.expiryDate).toBe("2026-05-22T12:00:00.000Z");

    const twoYearsRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-admin" },
      body: JSON.stringify({
        action: "managePlan",
        user_id: USER_FREE_ID,
        operation: "set",
        tier: "premium",
        durationMode: "custom",
        customValue: 2,
        customUnit: "years",
        isTrial: true,
      }),
    });
    const twoYearsJson = await twoYearsRes.json();
    expect(twoYearsRes.status).toBe(200);
    expect(twoYearsJson.subscription.status).toBe("trialing");
    expect(twoYearsJson.subscription.customDurationLabel).toBe("2 Years");
    expect(twoYearsJson.subscription.expiryDate).toBe("2028-02-22T12:00:00.000Z");

    // 5. Downgrade manually back to Free
    const downgradeRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-admin" },
      body: JSON.stringify({
        action: "managePlan",
        user_id: USER_FREE_ID,
        operation: "set",
        tier: "free",
        durationMode: "monthly",
        reason: "Manual downgrade to Free",
      }),
    });
    const downgradeJson = await downgradeRes.json();
    expect(downgradeRes.status).toBe(200);
    expect(downgradeJson.plan).toBe("free");
    expect(downgradeJson.subscription.plan).toBe("free");
    expect(downgradeJson.subscription.expiryDate).toBeNull();
  });

  it("Group K — Admin-appointed Monthly plan expires strictly after 1-2 months, moves user to Free in DB, and updates /api/admin/users-overview", async () => {
    vi.spyOn(supabaseModule.serverSupabase.auth.admin, "listUsers").mockResolvedValue({
      data: {
        users: Object.values(TOKENS).map((t) => ({
          id: t.id,
          email: t.email,
          user_metadata: t.user_metadata,
          created_at: "2026-01-01T00:00:00.000Z",
          last_sign_in_at: "2026-01-15T00:00:00.000Z",
        })),
      },
      error: null,
    } as any);

    // 1. Admin appoints a Monthly Standard plan on Feb 01, 2026 (expires Mar 01, 2026)
    advanceClockTo("2026-02-01T10:00:00.000Z");
    const assignRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-admin" },
      body: JSON.stringify({
        action: "managePlan",
        user_id: USER_FREE_ID,
        operation: "set",
        tier: "standard",
        durationMode: "monthly",
        isTrial: false,
        reason: "Manual 1-month appointment",
      }),
    });
    expect(assignRes.status).toBe(200);
    expect(DB_STATE[USER_FREE_ID].plan).toBe("standard_monthly");

    // 2. Simulate 2 months passing (Apr 05, 2026) AND verify /api/admin/users-overview proactively expires user to Free
    // Wait: align real Date.now() used inside /api/admin/users-overview with simulated expired subscription date
    const realDate = new Date("2025-11-01T10:00:00.000Z");
    const pastExpiry = new Date("2025-12-01T10:00:00.000Z");
    advanceClockTo("2026-02-05T10:00:00.000Z"); // >2 months past 2025-12-01 expiry, also > real wall clock if tested cleanly
    DB_STATE[USER_FREE_ID].plan = "standard_monthly";
    DB_STATE[USER_FREE_ID].subs = [
      {
        id: "sub_overdue_2mo",
        owner_user_id: USER_FREE_ID,
        tier: "standard",
        cycle: "monthly",
        status: "active",
        amount: 0,
        source: "admin_manual",
        start_date: realDate.toISOString(),
        current_period_end: pastExpiry.toISOString(),
        next_billing_date: pastExpiry.toISOString(),
        created_at: realDate.toISOString(),
        updated_at: realDate.toISOString(),
      },
    ];
    seedLifecycleRecordForTests({
      ...getLifecycleRecordForTests(USER_FREE_ID)!,
      plan: "standard",
      paidTier: "standard",
      rawPlan: "standard_monthly",
      cycle: "monthly",
      status: "active",
      source: "admin_manual",
      startDate: realDate.toISOString(),
      currentPeriodStart: realDate.toISOString(),
      currentPeriodEnd: pastExpiry.toISOString(),
      expiryDate: pastExpiry.toISOString(),
      nextRenewalDate: pastExpiry.toISOString(),
      autoRenew: false,
      recurringConsent: false,
      updatedAt: realDate.toISOString(),
    });

    const overviewRes = await fetch(`${baseUrl}/api/admin/users-overview`, {
      headers: { Authorization: "Bearer tok-admin" },
    });
    const overviewJson = await overviewRes.json();
    expect(overviewRes.status, JSON.stringify(overviewJson)).toBe(200);
    const targetUser = (overviewJson.users || []).find((u: any) => u.user_id === USER_FREE_ID);
    expect(targetUser).toBeTruthy();
    expect(targetUser.plan).toBe("free");
    expect(targetUser.is_expired).toBe(true);
    expect(targetUser.previous_paid_plan).toBe("standard");
    expect(targetUser.subscription_start).toBe(realDate.toISOString());
    expect(targetUser.previous_expiry_date).toBe(pastExpiry.toISOString());

    // Confirm underlying DB tables were updated cleanly to free / expired
    expect(DB_STATE[USER_FREE_ID].plan).toBe("free");
    expect(DB_STATE[USER_FREE_ID].subs[0].status).toBe("expired");

    // 3. Confirm /api/user/plan also enforces Free after expiry
    const userPlanRes = await fetch(`${baseUrl}/api/user/plan`, {
      headers: { Authorization: "Bearer tok-free" },
    });
    const userPlanJson = await userPlanRes.json();
    expect(userPlanJson.planId).toBe("free");
    expect(userPlanJson.isExpired).toBe(true);

    // 4. Confirm scheduler sweep also catches an expired Edit-Permission (updateUser) paid plan even after local store resets
    advanceClockTo("2026-04-01T10:00:00.000Z");
    const editRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer tok-admin" },
      body: JSON.stringify({
        action: "updateUser",
        user_id: USER_FREE_ID,
        plan: "premium_monthly",
        role: "user",
        status: "active",
      }),
    });
    expect(editRes.status).toBe(200);
    expect(DB_STATE[USER_FREE_ID].plan).toBe("premium_monthly");

    // Advance 2 months past Apr 01 -> Jun 01
    advanceClockTo("2026-06-01T10:00:00.000Z");
    await runSubscriptionLifecycleScheduler("interval");
    expect(DB_STATE[USER_FREE_ID].plan).toBe("free");
    const afterSched = await evaluateUserSubscriptionLifecycle(USER_FREE_ID, { processTransitions: true });
    expect(afterSched.effectivePlan).toBe("free");
    expect(afterSched.isExpired).toBe(true);
  });
});




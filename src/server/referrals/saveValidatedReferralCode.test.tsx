/**
 * @vitest-environment jsdom
 */
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import * as supabaseModule from "../supabase";
import { referralRouter } from "./referralRoutes";
import {
  PayPalGatewayAdapter,
  createCheckoutOrder,
  setCheckoutStoreDirForTests,
  setPayPalGatewayAdapterForTests,
  verifyAndActivateCheckoutOrder,
} from "../subscriptions/checkoutVerificationService";
import { referralService } from "./referralService";
import { referralStorage } from "./referralStorage";
import {
  REFERRAL_CODE_KEY,
  REFERRAL_VALIDATED_KEY,
  buildCheckoutUrlFromIntent,
  captureAndValidateReferralCode,
  clearCheckoutIntent,
  clearStoredReferralCode,
  getCheckoutIntent,
  getStoredReferralCode,
  hasValidatedReferralCode,
  resolvePostAuthDestination,
  saveCheckoutIntent,
  saveValidatedReferralCode,
} from "../../lib/onboardingRedirect";
import Checkout from "../../pages/Checkout";

const mockToast = vi.fn();

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      signInWithPassword: vi.fn(),
      signUp: vi.fn(),
    },
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    })),
  },
}));

vi.mock("@/components/Layout", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div data-testid="layout">{children}</div>,
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));

vi.mock("@/lib/currency", () => ({
  useMoney: () => ({
    symbol: "$",
    taxRate: 0,
    invoiceNo: (s: string) => `INV-${s}`,
    price: (n: number) => `$${Number(n).toFixed(2)}`,
  }),
}));

vi.mock("@/hooks/usePricingPlans", () => ({
  usePricingPlans: () => ({
    priceOf: (plan: string, period: string, fallback?: number) => {
      if (typeof fallback === "number") return fallback;
      if (plan === "standard" && period === "monthly") return 9.99;
      if (plan === "standard" && period === "yearly") return 49.99;
      if (plan === "premium" && period === "lifetime") return 499.99;
      return 9.99;
    },
    featuresOf: () => [],
    byKey: () => ({ name: "Standard Plan" }),
  }),
}));

vi.mock("@/hooks/usePaymentGateways", () => ({
  usePaymentGateways: () => ({
    paypalEnabled: false,
    paypalClientId: "",
    loading: false,
    paypalCardFieldsSupported: false,
    paypalConfigReason: "",
    stripeEnabled: false,
    stripePublishableKey: "",
    stripeConfigReason: "Test stub",
  }),
}));

vi.mock("@/components/InvoiceDialog", () => ({
  default: () => null,
}));

vi.mock("@/components/checkout/PayPalPayment", () => ({
  PayPalCardSection: () => null,
  PayPalWalletSection: () => null,
}));

vi.mock("@/components/checkout/StripePayment", () => ({
  StripeCardSection: () => null,
}));

const ADMIN_ID = "admin_save_ref_01";
const ADMIN_EMAIL = "gepardwebs@gmail.com";
const PARTNER_ID = "partner_save_ref_01";
const PARTNER_EMAIL = "partnersaveref@flow.local";
const PARTNER2_ID = "partner_save_ref_02";
const PARTNER2_EMAIL = "partner2saveref@flow.local";
const BUYER_ID = "buyer_save_ref_01";
const BUYER_EMAIL = "buyersaveref@flow.local";

const DB_STATE: Record<
  string,
  {
    plan: string;
    subs: Array<Record<string, any>>;
    invoices: Array<Record<string, any>>;
    transactions: Array<Record<string, any>>;
    businesses: Array<Record<string, any>>;
  }
> = {};

const TEST_TOKENS: Record<string, { id: string; email: string; user_metadata: Record<string, any> }> = {
  "tok-buyer-save": {
    id: BUYER_ID,
    email: BUYER_EMAIL,
    user_metadata: { full_name: "Buyer SaveRef", plan: "free" },
  },
  "tok-admin-save": {
    id: ADMIN_ID,
    email: ADMIN_EMAIL,
    user_metadata: { full_name: "Admin", plan: "lifetime" },
  },
};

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
      return { data: targetPlan ? rows.find((r) => r.plan_key === targetPlan) || null : rows, error: null };
    }
    if (table === "platform_settings") return { data: { alerts: { lifetime_customizations: {} } }, error: null };
    if (table === "payment_settings") return { data: { currency: "USD", tax_percentage: 0 }, error: null };
    if (table === "coupons") return { data: null, error: null };
    if (table === "business_members" || table === "business_staff") return { data: [], error: null };
    if (table === "businesses") {
      const uid = filters.owner_user_id;
      return { data: uid && DB_STATE[uid] ? DB_STATE[uid].businesses : [], error: null };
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
        return { data: list[list.length - 1] || null, error: null };
      }
      if (op === "insert" && mode === "server" && payload?.owner_user_id && DB_STATE[payload.owner_user_id]) {
        DB_STATE[payload.owner_user_id].subs.push({ id: `sub_${Date.now()}`, ...payload });
      }
      return { data: payload, error: null };
    }
    if (table === "invoices") {
      if (op === "insert" && mode === "server" && payload?.owner_user_id && DB_STATE[payload.owner_user_id]) {
        DB_STATE[payload.owner_user_id].invoices.push(payload);
      }
      return { data: payload, error: null };
    }
    if (table === "payment_transactions") {
      if (op === "insert" && mode === "server" && payload?.user_id && DB_STATE[payload.user_id]) {
        DB_STATE[payload.user_id].transactions.push(payload);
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

function resetCookies() {
  document.cookie.split(";").forEach((c) => {
    const k = c.split("=")[0]?.trim();
    if (k) document.cookie = `${k}=; Path=/; Max-Age=0`;
  });
}

describe("saveValidatedReferralCode Fix & Checkout Referral Workflow (Tests A-H)", () => {
  let server: http.Server;
  let baseUrl = "";
  let tmpDir = "";
  let orderSeq = 0;
  const createdAmounts = new Map<string, number>();
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "geflow-saveref-test-"));
    setCheckoutStoreDirForTests(tmpDir);

    vi.spyOn(supabaseModule, "verifyUserToken").mockImplementation(async (token: string) => {
      return (TEST_TOKENS[token] as any) || null;
    });
    vi.spyOn(supabaseModule.serverSupabase, "from").mockImplementation((t: string) => makeChain(t, "server"));
    vi.spyOn(supabaseModule.bgSupabase, "from").mockImplementation((t: string) => makeChain(t, "bg"));
    vi.spyOn(supabaseModule.serverSupabase.auth.admin, "updateUserById").mockResolvedValue({ data: {}, error: null } as any);

    const mockAdapter: PayPalGatewayAdapter = {
      async createOrder({ amountCents }) {
        orderSeq += 1;
        const orderId = `PP_SAVEREF_${orderSeq}`;
        createdAmounts.set(orderId, amountCents);
        return { orderId, approveUrl: `https://paypal.example/pay/${orderId}` };
      },
      async captureOrInspectOrder(orderId) {
        return {
          orderId,
          status: "COMPLETED",
          captureId: `CAP_${orderId}`,
          amountCents: createdAmounts.get(orderId) ?? 899,
          currency: "USD",
          payerEmail: BUYER_EMAIL,
        };
      },
      async verifyWebhookSignature() {
        return true;
      },
    };
    setPayPalGatewayAdapterForTests(mockAdapter);

    const app = express();
    app.use(express.json());
    app.use("/api/referrals", referralRouter);
    app.get("/api/user/businesses", (req, res) => {
      const auth = req.headers.authorization || "";
      const token = auth.replace(/^Bearer\s+/i, "");
      const u = TEST_TOKENS[token];
      if (!u) return res.status(401).json({ success: false });
      const st = DB_STATE[u.id];
      return res.json({
        success: true,
        owned: st?.businesses || [],
        staff: [],
        plan: st?.plan || "free",
        user: { email: u.email, isAdmin: u.id === ADMIN_ID },
      });
    });

    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    globalThis.fetch = originalFetch;
    setPayPalGatewayAdapterForTests(null);
    setCheckoutStoreDirForTests(null);
    vi.restoreAllMocks();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    cleanup();
    mockToast.mockReset();
    localStorage.clear();
    sessionStorage.clear();
    resetCookies();
    referralStorage.resetInMemoryForTests();

    DB_STATE[PARTNER_ID] = { plan: "premium", subs: [], invoices: [], transactions: [], businesses: [] };
    DB_STATE[PARTNER2_ID] = { plan: "premium", subs: [], invoices: [], transactions: [], businesses: [] };
    DB_STATE[BUYER_ID] = { plan: "free", subs: [], invoices: [], transactions: [], businesses: [] };
    DB_STATE[ADMIN_ID] = { plan: "lifetime", subs: [], invoices: [], transactions: [], businesses: [] };

    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const target = url.startsWith("/") ? `${baseUrl}${url}` : url;
      return originalFetch(target, init);
    }) as typeof fetch;
  });

  async function seedPartner(userId: string, email: string, username: string, code: string) {
    referralService.setSubscriptionSnapshotForUser({
      userId,
      email,
      fullName: username,
      plan: "yearly",
      status: "active",
    });
    const { application } = await referralService.submitApplication({
      userId,
      email,
      fullName: username,
      username,
      requestedCode: code,
    });
    return referralService.reviewApplication({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      applicationId: application.id,
      action: "approve",
      reason: "Test seed",
      originUrl: "https://geflowai.com",
    });
  }

  function renderCheckout(search = "?plan=standard&period=monthly") {
    return render(
      <MemoryRouter initialEntries={[`/checkout${search}`]}>
        <Checkout />
      </MemoryRouter>
    );
  }

  it("Test A: saveValidatedReferralCode is exported, imported in Checkout.tsx, and calls without ReferenceError", () => {
    expect(typeof saveValidatedReferralCode).toBe("function");
    const checkoutSrc = fs.readFileSync(path.resolve("src/pages/Checkout.tsx"), "utf8");
    const importMatch = checkoutSrc.match(/import\s*\{[\s\S]*?\}\s*from\s*["']@\/lib\/onboardingRedirect["']/);
    expect(importMatch?.[0]).toContain("saveValidatedReferralCode");

    renderCheckout();
    expect(screen.getByPlaceholderText("GEF-XXXX")).toBeInTheDocument();
  });

  it("Test B: Valid referral code entered on Checkout validates via backend, saves via saveValidatedReferralCode, and shows success UI", async () => {
    await seedPartner(PARTNER_ID, PARTNER_EMAIL, "partnerone", "VALID10");

    renderCheckout();

    const refInput = screen.getByPlaceholderText("GEF-XXXX") as HTMLInputElement;
    fireEvent.change(refInput, { target: { value: "valid10" } });

    const section = refInput.closest("div")!.parentElement!;
    const applyBtn = section.querySelector("button")!;
    fireEvent.click(applyBtn);

    await waitFor(() => {
      expect(screen.getByText(/VALID10\) active/i)).toBeInTheDocument();
    });

    expect(hasValidatedReferralCode()).toBe(true);
    expect(getStoredReferralCode()).toBe("VALID10");
    expect(localStorage.getItem(REFERRAL_CODE_KEY)).toBe("VALID10");
    expect(localStorage.getItem(REFERRAL_VALIDATED_KEY)).toBe("1");
    expect(document.cookie).toContain("VALID10");
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Referral Discount Applied" })
    );
  });

  it("Test C: Invalid or disabled referral code fails backend validation, never saves attribution, shows error, and allows correction", async () => {
    await seedPartner(PARTNER_ID, PARTNER_EMAIL, "partnerone", "GOODCODE");

    renderCheckout();

    const refInput = screen.getByPlaceholderText("GEF-XXXX") as HTMLInputElement;
    const section = refInput.closest("div")!.parentElement!;
    const applyBtn = section.querySelector("button")!;

    fireEvent.change(refInput, { target: { value: "INVALID999" } });
    fireEvent.click(applyBtn);

    await waitFor(() => {
      expect(screen.getByText(/was not found|invalid|inactive/i)).toBeInTheDocument();
    });

    expect(hasValidatedReferralCode()).toBe(false);
    expect(getStoredReferralCode()).toBe("");
    expect(localStorage.getItem(REFERRAL_CODE_KEY)).toBeNull();

    // User corrects code and retries with valid code
    fireEvent.change(refInput, { target: { value: "GOODCODE" } });
    fireEvent.click(applyBtn);

    await waitFor(() => {
      expect(screen.getByText(/GOODCODE\) active/i)).toBeInTheDocument();
    });
    expect(getStoredReferralCode()).toBe("GOODCODE");
  });

  it("Test D: Existing locked attribution cannot be overwritten by applying another referral code", async () => {
    await seedPartner(PARTNER_ID, PARTNER_EMAIL, "partnerone", "FIRSTLOCK");
    await seedPartner(PARTNER2_ID, PARTNER2_EMAIL, "partnertwo", "SECONDTRY");

    expect(saveValidatedReferralCode("FIRSTLOCK")).toBe(true);
    expect(saveValidatedReferralCode("SECONDTRY")).toBe(false);
    expect(getStoredReferralCode()).toBe("FIRSTLOCK");

    renderCheckout();

    await waitFor(() => {
      expect(screen.getByText(/FIRSTLOCK\) active/i)).toBeInTheDocument();
    });

    const refInput = screen.getByPlaceholderText("GEF-XXXX") as HTMLInputElement;
    const section = refInput.closest("div")!.parentElement!;
    const applyBtn = section.querySelector("button")!;

    fireEvent.change(refInput, { target: { value: "SECONDTRY" } });
    fireEvent.click(applyBtn);

    await waitFor(() => {
      expect(screen.getByText(/locked and cannot be overwritten/i)).toBeInTheDocument();
    });

    expect(getStoredReferralCode()).toBe("FIRSTLOCK");
    expect(localStorage.getItem(REFERRAL_CODE_KEY)).toBe("FIRSTLOCK");
  });

  it("Test E: Validated referral code persists across page remount/refresh and signup/login transitions", async () => {
    await seedPartner(PARTNER_ID, PARTNER_EMAIL, "partnerone", "PERSIST20");

    const first = renderCheckout();
    const refInput = screen.getByPlaceholderText("GEF-XXXX") as HTMLInputElement;
    const section = refInput.closest("div")!.parentElement!;
    fireEvent.change(refInput, { target: { value: "PERSIST20" } });
    fireEvent.click(section.querySelector("button")!);

    await waitFor(() => {
      expect(screen.getByText(/PERSIST20\) active/i)).toBeInTheDocument();
    });

    // Simulate page refresh
    first.unmount();
    renderCheckout();

    await waitFor(() => {
      expect(screen.getByText(/PERSIST20\) active/i)).toBeInTheDocument();
    });

    // Verify checkout intent + post-auth destination retains referral code
    saveCheckoutIntent({
      plan: "standard",
      period: "monthly",
      referralCode: getStoredReferralCode(),
    });
    const intent = getCheckoutIntent();
    expect(intent?.referralCode).toBe("PERSIST20");
    expect(buildCheckoutUrlFromIntent(intent!)).toContain("ref=PERSIST20");

    const dest = await resolvePostAuthDestination({
      accessToken: "tok-buyer-save",
      email: BUYER_EMAIL,
      userId: BUYER_ID,
      resumeCheckoutIntent: true,
    });
    expect(dest).toBe("/checkout?plan=standard&period=monthly&ref=PERSIST20");
    clearCheckoutIntent();
  });

  it("Test F: Checkout order & payment verification use validated referral code without duplicate attribution or pre-payment commissions", async () => {
    await seedPartner(PARTNER_ID, PARTNER_EMAIL, "partnerone", "PAYFLOW10");

    expect(referralStorage.getAllCommissionTransactions().length).toBe(0);

    const created = await createCheckoutOrder({
      userId: BUYER_ID,
      email: BUYER_EMAIL,
      fullName: "Buyer SaveRef",
      plan: "standard",
      cycle: "monthly",
      referralCode: "PAYFLOW10",
    });
    expect(created.quote.referralCode).toBe("PAYFLOW10");
    expect(created.quote.expectedAmountCents).toBe(899);
    expect(referralStorage.getAllCommissionTransactions().length).toBe(0);

    const verified = await verifyAndActivateCheckoutOrder({
      orderId: created.orderId,
      callerUserId: BUYER_ID,
      callerEmail: BUYER_EMAIL,
      fullName: "Buyer SaveRef",
      requestedPlan: "standard",
      requestedCycle: "monthly",
      referralCode: "PAYFLOW10",
    });
    expect(verified.status).toBe("COMPLETED");
    expect(referralStorage.getAttributionByReferredUser(BUYER_ID)?.referralCode).toBe("PAYFLOW10");
    expect(referralStorage.getAllCommissionTransactions().length).toBe(1);
  });

  it("Test G: Error handling for backend 500, network failure, empty input, repeated clicks, and unvalidated storage", async () => {
    await seedPartner(PARTNER_ID, PARTNER_EMAIL, "partnerone", "RETRY10");

    // Invalid persisted state without validated flag is cleared when bogus
    localStorage.setItem(REFERRAL_CODE_KEY, "UNTRUSTED");
    expect(hasValidatedReferralCode()).toBe(false);
    const rejected = await captureAndValidateReferralCode("UNTRUSTED", "/pricing");
    expect(rejected.valid).toBe(false);
    expect(localStorage.getItem(REFERRAL_CODE_KEY)).toBeNull();

    // Backend 500 failure
    let previewCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/referrals/discount-preview")) {
        previewCalls += 1;
        return new Response(JSON.stringify({ success: false, error: "Temporary server failure" }), {
          status: 500,
          headers: { "Content-Type": "application/json" },
        });
      }
      const target = url.startsWith("/") ? `${baseUrl}${url}` : url;
      return originalFetch(target, init);
    }) as typeof fetch;

    const view = renderCheckout();
    const refInput = screen.getByPlaceholderText("GEF-XXXX") as HTMLInputElement;
    const section = refInput.closest("div")!.parentElement!;
    const applyBtn = section.querySelector("button") as HTMLButtonElement;

    // Empty / whitespace input keeps Apply disabled
    expect(applyBtn).toBeDisabled();
    fireEvent.change(refInput, { target: { value: "   " } });
    expect(applyBtn).toBeDisabled();

    // Click with backend 500 -> shows retryable error, does not persist
    fireEvent.change(refInput, { target: { value: "RETRY10" } });
    fireEvent.click(applyBtn);

    await waitFor(() => {
      expect(screen.getByText(/Temporary server failure/i)).toBeInTheDocument();
    });
    expect(hasValidatedReferralCode()).toBe(false);

    // Network failure
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/referrals/discount-preview")) {
        throw new Error("Network disconnected");
      }
      const target = url.startsWith("/") ? `${baseUrl}${url}` : url;
      return originalFetch(target, init);
    }) as typeof fetch;

    fireEvent.click(applyBtn);
    await waitFor(() => {
      expect(screen.getByText(/Network disconnected/i)).toBeInTheDocument();
    });
    expect(hasValidatedReferralCode()).toBe(false);

    // Rapid repeated clicks when healthy -> single in-flight request while loading
    let resolveSlow!: (v: Response) => void;
    let slowCount = 0;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/referrals/discount-preview")) {
        slowCount += 1;
        return new Promise<Response>((res) => {
          resolveSlow = res;
        });
      }
      const target = url.startsWith("/") ? `${baseUrl}${url}` : url;
      return originalFetch(target, init);
    }) as typeof fetch;

    fireEvent.click(applyBtn);
    fireEvent.click(applyBtn);
    expect(applyBtn).toBeDisabled();
    await waitFor(() => {
      expect(slowCount).toBe(1);
    });

    resolveSlow(
      new Response(
        JSON.stringify({
          success: true,
          valid: true,
          codeUsed: "RETRY10",
          discountBps: 1000,
          discountCents: 100,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    await waitFor(() => {
      expect(screen.getByText(/RETRY10\) active/i)).toBeInTheDocument();
    });
    expect(previewCalls).toBe(1);
    clearStoredReferralCode();
    view.unmount();
  });
});

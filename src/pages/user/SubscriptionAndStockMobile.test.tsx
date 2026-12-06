import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const mockUsePlanState = {
  loading: false,
  planId: "premium" as "free" | "standard" | "premium" | "lifetime",
  rawPlan: "premium_lifetime",
  paidTier: "premium" as string | null,
  plan: { id: "premium", label: "Premium (Lifetime)" },
  planCycle: "lifetime" as "monthly" | "yearly" | "lifetime",
  subscriptionStatus: "lifetime",
  expiryDate: null as string | null,
  nextRenewalDate: null as string | null,
  cancelAtPeriodEnd: false,
  autoRenew: false,
  isExpired: false,
  previousPaidPlan: null,
  previousExpiryDate: null,
  fullName: "Demo Owner",
  email: "owner@geflow.ai",
  userId: "user-1",
  isPremiumOrLifetime: true,
  isStandardOrHigher: true,
  isLifetime: true,
  isPaid: true,
  refreshPlan: vi.fn().mockResolvedValue(undefined),
};

let mockSubRows: any[] = [
  {
    id: "sub-life-1",
    owner_user_id: "user-1",
    tier: "premium",
    cycle: "lifetime",
    status: "active",
    amount: 499.99,
    next_billing_date: null,
    created_at: "2026-01-01T00:00:00.000Z",
    source: "admin_manual",
    payment_method: "Admin Manual Assignment",
  },
];

const mockProducts: any[] = [
  {
    id: "prod-1",
    name: "Thermal Receipt Roll 80mm",
    internal_sku: "SKU-TR80",
    barcode: "8901234567890",
    category_id: "cat-1",
    purchase_cost: 2.5,
    retail_price: 5.0,
    stock_units: 3,
    min_stock_alert: 10,
    uom: "Pack",
    units_per_uom: 1,
    base_unit: "Pack",
  },
  {
    id: "prod-oos-1",
    name: "Barcode Scanner Pro",
    internal_sku: "SKU-BSP1",
    barcode: "8900001112223",
    category_id: "cat-1",
    purchase_cost: 35,
    retail_price: 65,
    stock_units: 0,
    min_stock_alert: 5,
    status: "active",
  },
];

vi.mock("@/components/UserPanelGate", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/components/PanelLayout", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/components/BillingTabs", () => ({
  default: () => <div data-testid="billing-tabs" />,
}));

vi.mock("@/hooks/usePlan", () => ({
  usePlan: () => mockUsePlanState,
}));

vi.mock("@/hooks/usePlanLimits", () => ({
  usePlanLimits: () => ({
    getLimit: () => null,
  }),
}));

vi.mock("@/hooks/usePricingPlans", () => ({
  usePricingPlans: () => ({
    plans: [
      { plan_key: "free", monthly_price: 0, yearly_price: 0, lifetime_price: 0 },
      { plan_key: "standard", monthly_price: 4.99, yearly_price: 49.9, lifetime_price: 199.99 },
      { plan_key: "premium", monthly_price: 9.99, yearly_price: 99.9, lifetime_price: 349.99 },
    ],
    loading: false,
    priceOf: (_p: string, _c: string, fallback: number) => fallback,
    ctaTextOf: (_p: string, fallback: string) => fallback,
    badgeOf: () => null,
  }),
}));

vi.mock("@/hooks/usePaymentGateways", () => ({
  usePaymentGateways: () => ({
    paypalClientId: null,
    paypal: { enabled: false },
    loading: false,
    paypalCardFieldsSupported: false,
    paypalConfigReason: "",
    stripeEnabled: false,
    stripePublishableKey: null,
    stripeConfigReason: "",
  }),
}));

vi.mock("@/hooks/useActiveBusiness", () => ({
  useActiveBusiness: () => ({
    active: { id: "biz-1", business_name: "GeFlow Mart", currency: "USD", stock_alert_limit: 10 },
    activeId: "biz-1",
    industryType: "retail",
    categoryName: "Retail",
    loading: false,
  }),
}));

vi.mock("@/hooks/useProductCategories", () => ({
  useProductCategories: () => ({
    all: [{ id: "cat-1", name: "Hardware" }],
  }),
}));

vi.mock("@/components/PlatformSettingsProvider", () => ({
  usePlatformSettings: () => ({
    settings: { app_name: "GeFlow", tagline: "Fast POS", logo_url: "", invoice_branding: {} },
  }),
}));

vi.mock("@/lib/currency", () => ({
  useMoney: () => ({
    format: (v: number) => `$${Number(v || 0).toFixed(2)}`,
    price: (v: number) => `$${Number(v || 0).toFixed(2)}`,
  }),
}));

vi.mock("@/lib/businessSync", () => ({
  fetchSyncedProducts: vi.fn().mockImplementation(async () => mockProducts),
  isDemoProduct: () => false,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1", email: "owner@geflow.ai" } } }),
      getSession: vi.fn().mockResolvedValue({
        data: { session: { access_token: "tok-1", user: { id: "user-1", email: "owner@geflow.ai" } } },
      }),
    },
    from: vi.fn((table: string) => {
      const chain: any = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        lte: vi.fn().mockReturnThis(),
        or: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockImplementation(async () => {
          if (table === "subscriptions") {
            return { data: mockSubRows[0] || null, error: null };
          }
          return { data: null, error: null };
        }),
        then: vi.fn((cb: any) => {
          if (table === "subscriptions") return Promise.resolve(cb({ data: mockSubRows, error: null }));
          if (table === "products") return Promise.resolve(cb({ data: mockProducts, error: null }));
          if (table === "profiles") {
            return Promise.resolve(
              cb({ data: [{ user_id: "user-1", full_name: "Demo Owner", email: "owner@geflow.ai" }], error: null })
            );
          }
          if (table === "businesses") {
            return Promise.resolve(cb({ data: [{ id: "biz-1", business_name: "GeFlow Mart" }], error: null }));
          }
          return Promise.resolve(cb({ data: [], error: null }));
        }),
      };
      return chain;
    }),
    channel: vi.fn(() => ({
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn().mockReturnThis(),
    })),
    removeChannel: vi.fn(),
  },
}));

import UserLowStock from "@/pages/user/UserLowStock";
import UserOutOfStock from "@/pages/user/UserOutOfStock";
import UserSubscription from "@/pages/user/UserSubscription";
import AdminBillingSubscriptions from "@/pages/admin/AdminBillingSubscriptions";

beforeEach(() => {
  localStorage.clear();
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/user/subscription/lifecycle")) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            subscription: {
              effectivePlan: mockUsePlanState.planId,
              paidTier: mockUsePlanState.paidTier,
              cycle: mockUsePlanState.planCycle,
              status: mockUsePlanState.subscriptionStatus,
              expiryDate: mockUsePlanState.expiryDate,
              nextRenewalDate: mockUsePlanState.nextRenewalDate,
              startDate: "2026-01-01T00:00:00.000Z",
              source: mockSubRows[0]?.source || "checkout",
              autoRenew: false,
            },
            events: [],
            renewalAttempts: [],
          }),
        };
      }
      if (url.includes("/api/admin/subscriptions/lifecycle")) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            metrics: { activeMonthly: 1, activeYearly: 0, activeLifetime: 1 },
            users: [],
          }),
        };
      }
      return { ok: true, json: async () => ({ success: true, invoices: [], paymentMethod: null }) };
    })
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Mobile non-scrollable tables & Lifetime Subscription display regressions", () => {
  it("renders non-scrollable mobile card list alongside responsive desktop table on Low Stock page", async () => {
    render(
      <MemoryRouter>
        <UserLowStock />
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByTestId("low-stock-mobile-list")).toBeInTheDocument());
    const mobileList = screen.getByTestId("low-stock-mobile-list");
    expect(mobileList).toHaveTextContent("Thermal Receipt Roll 80mm");
    expect(mobileList).toHaveTextContent("CRITICAL");
    expect(mobileList.closest(".overflow-x-auto")).toBeNull();
  });

  it("renders non-scrollable mobile card list alongside responsive desktop table on Out of Stock page", async () => {
    render(
      <MemoryRouter>
        <UserOutOfStock />
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByTestId("out-of-stock-mobile-list")).toBeInTheDocument());
    const mobileList = screen.getByTestId("out-of-stock-mobile-list");
    expect(mobileList).toHaveTextContent("Barcode Scanner Pro");
    expect(mobileList).toHaveTextContent("ZERO STOCK");
    expect(mobileList.closest(".overflow-x-auto")).toBeNull();
  });

  it("never displays '999 DAYS REMAINING' on Lifetime plans and renders non-scrollable comparison cards", async () => {
    mockUsePlanState.planId = "premium";
    mockUsePlanState.rawPlan = "premium_lifetime";
    mockUsePlanState.planCycle = "lifetime";
    mockUsePlanState.subscriptionStatus = "lifetime";
    mockUsePlanState.expiryDate = null;
    mockUsePlanState.isLifetime = true;
    mockSubRows = [
      {
        id: "sub-life-1",
        owner_user_id: "user-1",
        tier: "premium",
        cycle: "lifetime",
        status: "active",
        amount: 0,
        next_billing_date: null,
        created_at: "2026-01-01T00:00:00.000Z",
        source: "admin_manual",
        payment_method: "Admin Manual Assignment",
      },
    ];

    render(
      <MemoryRouter>
        <UserSubscription />
      </MemoryRouter>
    );

    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Premium Lifetime Plan" })).toBeInTheDocument()
    );
    expect(screen.queryByText(/999\s*DAYS\s*REMAINING/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId("subscription-days-remaining")).not.toBeInTheDocument();
    expect(screen.getByText(/PERPETUAL LIFETIME ACCESS/i)).toBeInTheDocument();
    expect(screen.getByTestId("subscription-comparison-mobile")).toBeInTheDocument();
    expect(screen.getByTestId("subscription-comparison-mobile").closest(".overflow-x-auto")).toBeNull();
  });

  it("displays remaining days strictly for Monthly / Yearly subscription plan users", async () => {
    const tenDaysLater = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString();
    mockUsePlanState.planId = "standard";
    mockUsePlanState.rawPlan = "standard_monthly";
    mockUsePlanState.paidTier = "standard";
    mockUsePlanState.planCycle = "monthly";
    mockUsePlanState.subscriptionStatus = "active";
    mockUsePlanState.expiryDate = tenDaysLater;
    mockUsePlanState.isLifetime = false;
    mockSubRows = [
      {
        id: "sub-mo-1",
        owner_user_id: "user-1",
        tier: "standard",
        cycle: "monthly",
        status: "active",
        amount: 4.99,
        next_billing_date: tenDaysLater,
        created_at: "2026-01-01T00:00:00.000Z",
      },
    ];

    render(
      <MemoryRouter>
        <UserSubscription />
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByTestId("subscription-days-remaining")).toBeInTheDocument());
    const remBadge = screen.getByTestId("subscription-days-remaining");
    expect(remBadge.textContent).toMatch(/10\s*DAYS\s*REMAINING/i);
    expect(screen.queryByText(/999\s*DAYS/i)).not.toBeInTheDocument();
  });

  it("renders non-scrollable Admin Subscriptions list with perpetual Lifetime labels and no 999 countdown", async () => {
    const fiveDaysLater = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString();
    mockSubRows = [
      {
        id: "sub-life-1",
        owner_user_id: "user-1",
        business_id: "biz-1",
        tier: "premium",
        cycle: "lifetime",
        status: "active",
        amount: 499.99,
        next_billing_date: null,
        created_at: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "sub-mo-2",
        owner_user_id: "user-1",
        business_id: "biz-1",
        tier: "standard",
        cycle: "monthly",
        status: "active",
        amount: 4.99,
        next_billing_date: fiveDaysLater,
        created_at: "2026-02-01T00:00:00.000Z",
      },
    ];

    render(
      <MemoryRouter>
        <AdminBillingSubscriptions />
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByTestId("admin-subs-mobile-list")).toBeInTheDocument());
    const adminMobileList = screen.getByTestId("admin-subs-mobile-list");
    expect(adminMobileList).toHaveTextContent("Lifetime — Never Expires");
    expect(adminMobileList).toHaveTextContent("5d left");
    expect(screen.queryByText(/999/i)).not.toBeInTheDocument();
  });
});

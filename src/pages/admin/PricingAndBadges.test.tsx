// @vitest-environment jsdom
import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { renderHook } from "@testing-library/react";

vi.mock("@/integrations/supabase/client", () => {
  const session = {
    access_token: "admin-bearer-token-xyz",
    user: { id: "admin-1", email: "admin@geflow.com" },
  };
  const channelMock = () => ({
    on: () => channelMock(),
    subscribe: () => ({}),
  });
  return {
    supabase: {
      auth: {
        getSession: vi.fn().mockResolvedValue({ data: { session } }),
        getUser: vi.fn().mockResolvedValue({ data: { user: session.user } }),
        onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
      },
      channel: channelMock,
      removeChannel: vi.fn(),
      from: () => {
        const chain: any = {
          select: () => chain,
          eq: () => chain,
          in: () => chain,
          order: () => chain,
          limit: () => chain,
          maybeSingle: () => Promise.resolve({ data: null, error: null }),
          single: () => Promise.resolve({ data: null, error: null }),
          then: (resolve: any) => Promise.resolve({ data: [], error: null }).then(resolve),
        };
        return chain;
      },
    },
  };
});

vi.mock("@/components/Layout", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/components/AdminLayout", () => ({
  AdminLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock("@/hooks/usePlanLimits", () => ({
  usePlanLimits: () => ({ limits: [] }),
}));

vi.mock("@/lib/currency", () => ({
  useMoney: () => ({
    symbol: "$",
    price: (n: number) => `$${Number(n).toFixed(2).replace(/\.00$/, "")}`,
  }),
}));

vi.mock("@/lib/onboardingRedirect", () => ({
  captureAndValidateReferralCode: vi.fn().mockResolvedValue({ valid: false }),
  getStoredReferralCode: () => "",
  hasValidatedReferralCode: () => false,
}));

vi.mock("@/lib/couponHelper", () => ({
  getPendingCoupon: () => "",
}));

import { usePricingPlans } from "@/hooks/usePricingPlans";
import Pricing from "@/pages/Pricing";
import AdminBillingPricing from "@/pages/admin/AdminBillingPricing";

describe("Exact Pricing, Cycle-Specific Badges & Admin Pricing Auth", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (global as any).fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        plans: [
          {
            id: "1",
            plan_key: "free",
            name: "Free",
            tagline: "Always free",
            monthly_price: 0,
            yearly_price: 0,
            lifetime_price: 0,
            features: ["50 items limit"],
            is_active: true,
            is_popular: false,
            sort_order: 1,
            badge_text: "Forever Free",
            badge_position: "top",
            badge_cycle: "all",
          },
          {
            id: "2",
            plan_key: "standard",
            name: "Standard",
            tagline: "Growing shops",
            monthly_price: 9.99,
            yearly_price: 49.99,
            lifetime_price: 299.99,
            features: ["1,000 items"],
            is_active: true,
            is_popular: true,
            sort_order: 2,
            badge_text: "Most Popular",
            badge_position: "top",
            badge_cycle: "monthly",
          },
          {
            id: "3",
            plan_key: "premium",
            name: "Premium",
            tagline: "Advanced shops",
            monthly_price: 19.99,
            yearly_price: 149.99,
            lifetime_price: 499.99,
            features: ["Unlimited items"],
            is_active: true,
            is_popular: false,
            sort_order: 3,
            badge_text: "25% off",
            badge_position: "top",
            badge_cycle: "yearly",
          },
        ],
        lifetime_customizations: {
          standard: { badge_text: "Most Popular", is_popular: true, lifetime_price: 299.99 },
          premium: { badge_text: "Best Value", is_popular: false, lifetime_price: 499.99 },
        },
        limits: { standard: 25, premium: 25 },
        counts: { standard: 0, premium: 0 },
      }),
    });
  });

  it("enforces cycle-specific badges and exact prices in usePricingPlans", async () => {
    const { result } = renderHook(() => usePricingPlans());
    await waitFor(() => expect(result.current.loading).toBe(false));

    expect(result.current.badgeOf("free", "monthly")).toBe("Forever Free");
    expect(result.current.badgeOf("standard", "monthly")).toBe("Most Popular");
    expect(result.current.badgeOf("standard", "yearly")).toBeNull();
    expect(result.current.badgeOf("premium", "monthly")).toBeNull();
    expect(result.current.badgeOf("premium", "yearly")).toBe("25% off");
    expect(result.current.badgeOf("standard", "lifetime")).toBe("Most Popular");
    expect(result.current.badgeOf("premium", "lifetime")).toBe("Best Value");

    expect(result.current.priceOf("free", "monthly")).toBe(0);
    expect(result.current.priceOf("standard", "monthly")).toBe(9.99);
    expect(result.current.priceOf("standard", "yearly")).toBe(49.99);
    expect(result.current.priceOf("premium", "monthly")).toBe(19.99);
    expect(result.current.priceOf("premium", "yearly")).toBe(149.99);
    expect(result.current.priceOf("standard", "lifetime")).toBe(299.99);
    expect(result.current.priceOf("premium", "lifetime")).toBe(499.99);
  });

  it("renders exact badges, prices, and signup/checkout CTAs across Monthly and Yearly on Pricing page", async () => {
    render(
      <MemoryRouter>
        <Pricing />
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByText("Forever Free")).toBeTruthy());
    expect(screen.getByText("No Card Needed")).toBeTruthy();
    expect(screen.getByText("$9.99")).toBeTruthy();
    expect(screen.getByText("$19.99")).toBeTruthy();
    expect(screen.getAllByText("$299.99").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("$499.99").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Best Value")).toBeTruthy();
    // Monthly: Standard has "Most Popular" (once on subscription card + once on Standard Lifetime card) and Premium does NOT show "25% off"
    expect(screen.queryByText("25% off")).toBeNull();
    expect(screen.getAllByText("Most Popular").length).toBe(2);

    // Toggle to Yearly
    fireEvent.click(screen.getByText(/Yearly/i));
    await waitFor(() => expect(screen.getByText("$49.99")).toBeTruthy());
    expect(screen.getByText("$149.99")).toBeTruthy();
    expect(screen.getByText("25% off")).toBeTruthy();
    // Only Standard Lifetime card keeps "Most Popular" while Standard yearly card hides it
    expect(screen.getAllByText("Most Popular").length).toBe(1);
  });

  it("sends Bearer Authorization header when AdminBillingPricing loads and saves lifetime customization", async () => {
    render(
      <MemoryRouter>
        <AdminBillingPricing />
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByText("Standard")).toBeTruthy());
    expect((global as any).fetch).toHaveBeenCalledWith(
      "/api/admin/pricing-plans",
      expect.objectContaining({
        cache: "no-store",
        headers: expect.objectContaining({
          Authorization: "Bearer admin-bearer-token-xyz",
        }),
      })
    );

    let savedCustomizations = {
      standard: { badge_text: "Most Popular", is_popular: true, lifetime_price: 299.99 },
      premium: { badge_text: "Best Value", is_popular: false, lifetime_price: 499.99 },
    };

    (global as any).fetch = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/admin/pricing-plans/lifetime-customizations" && init?.method === "POST") {
        const body = JSON.parse(String(init.body || "{}"));
        savedCustomizations = {
          ...savedCustomizations,
          [body.plan_key]: {
            badge_text: body.badge_text,
            badge_position: body.badge_position,
            is_popular: body.is_popular,
            lifetime_price: body.lifetime_price,
            cta_button_text: body.cta_button_text,
          },
        };
        return { ok: true, json: async () => ({ success: true, lifetime_customizations: savedCustomizations }) };
      }
      if (url === "/api/admin/pricing-plans/lifetime-limits" && init?.method === "POST") {
        return { ok: true, json: async () => ({ success: true, lifetime_plan_limits: { standard: 25, premium: 25 } }) };
      }
      return {
        ok: true,
        json: async () => ({
          success: true,
          plans: [
            { id: "1", plan_key: "free", name: "Free", monthly_price: 0, yearly_price: 0, lifetime_price: 0, features: [], is_active: true, is_popular: false, sort_order: 1, badge_text: "Forever Free", badge_position: "top", badge_cycle: "all" },
            { id: "2", plan_key: "standard", name: "Standard", monthly_price: 9.99, yearly_price: 49.99, lifetime_price: 299.99, features: [], is_active: true, is_popular: true, sort_order: 2, badge_text: "Most Popular", badge_position: "top", badge_cycle: "monthly" },
            { id: "3", plan_key: "premium", name: "Premium", monthly_price: 19.99, yearly_price: 149.99, lifetime_price: 499.99, features: [], is_active: true, is_popular: false, sort_order: 3, badge_text: "25% off", badge_position: "top", badge_cycle: "yearly" },
          ],
          lifetime_customizations: savedCustomizations,
          lifetime_plan_limits: { standard: 25, premium: 25 },
          lifetime_offer_counts: { standard: 0, premium: 0 },
        }),
      };
    });

    const editButtons = screen.getAllByText(/Edit Lifetime/i);
    fireEvent.click(editButtons[1]);
    await waitFor(() => expect(screen.getByText(/Edit Lifetime Plan: Premium/i)).toBeTruthy());

    const badgeInput = screen.getByPlaceholderText(/e\.g\. 58% OFF/i);
    fireEvent.change(badgeInput, { target: { value: "VIP ACCESS" } });
    fireEvent.click(screen.getByText(/Save Lifetime Settings & Badge/i));

    await waitFor(() => {
      expect(screen.getAllByText("VIP ACCESS").length).toBeGreaterThanOrEqual(1);
    });
  });
});

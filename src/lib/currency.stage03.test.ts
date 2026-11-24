import { describe, it, expect, beforeEach, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { renderHook, act, waitFor } from "@testing-library/react";

const mockPlatformSettings = {
  base_currency: "USD",
  universal_tax: 0,
  invoice_prefix: "INV",
};

const mockSessionState: { user: any; access_token?: string } = {
  user: {
    id: "user-1",
    user_metadata: {
      user_currency: "USD",
      user_default_tax: 5,
    },
  },
  access_token: "token-1",
};

const mockAuthListeners = new Set<() => void>();

vi.mock("@/components/PlatformSettingsProvider", () => ({
  usePlatformSettings: () => ({ settings: mockPlatformSettings }),
}));

vi.mock("@/integrations/supabase/client", () => {
  const makeQuery = (table: string) => {
    const state: any = { table };
    const q: any = {
      select: () => q,
      eq: () => q,
      in: () => q,
      order: () => {
        if (table === "businesses") {
          return Promise.resolve({ data: [] });
        }
        return Promise.resolve({ data: [] });
      },
      maybeSingle: () => Promise.resolve({ data: null }),
    };
    return q;
  };
  return {
    supabase: {
      auth: {
        getSession: vi.fn(async () => ({ data: { session: mockSessionState } })),
        onAuthStateChange: vi.fn((cb: () => void) => {
          mockAuthListeners.add(cb);
          return { data: { subscription: { unsubscribe: () => mockAuthListeners.delete(cb) } } };
        }),
      },
      from: vi.fn((table: string) => makeQuery(table)),
      channel: vi.fn(() => ({
        on: vi.fn().mockReturnThis(),
        subscribe: vi.fn().mockReturnThis(),
      })),
    },
  };
});

import {
  currencySymbol,
  resolveActiveBusinessMoneyFromLists,
  readCachedBusinessMoney,
  refreshBusinessMoney,
  useMoney,
} from "./currency";

describe("Stage 03 — Business Currency & Tax Resolution", () => {
  beforeEach(() => {
    localStorage.clear();
    mockPlatformSettings.base_currency = "USD";
    mockPlatformSettings.universal_tax = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/api/currency/rates")) {
          return {
            ok: true,
            json: async () => ({ rates: { USD: 1, PKR: 280, GBP: 0.8 } }),
          } as any;
        }
        return {
          ok: true,
          json: async () => ({ success: true, owned: [], staff: [] }),
        } as any;
      })
    );
  });

  it("maps currency codes to exact display symbols without USD fallback for supported codes", () => {
    expect(currencySymbol("USD")).toBe("$");
    expect(currencySymbol("PKR")).toBe("₨");
    expect(currencySymbol("GBP")).toBe("£");
    expect(currencySymbol("EUR")).toBe("€");
    expect(currencySymbol("AED")).toBe("د.إ");
    expect(currencySymbol("pkr")).toBe("₨");
  });

  it("prioritizes active business currency and explicit 0 tax over user_metadata defaults", () => {
    const res = resolveActiveBusinessMoneyFromLists({
      owned: [
        { id: "biz-pkr", currency: "PKR", default_tax: 0, category_id: "cat-1" },
      ],
      staff: [],
      activeId: "biz-pkr",
      mode: "business",
      userMeta: { user_currency: "USD", user_default_tax: 12 },
      catCurrency: "USD",
      catTax: 15,
    });

    expect(res.matchedRow?.id).toBe("biz-pkr");
    expect(res.money.currency).toBe("PKR");
    expect(res.money.baseCurrency).toBe("PKR");
    expect(res.money.taxRate).toBe(0);
  });

  it("resolves active staff store currency in employee mode so PKR store never falls back to USD", () => {
    const res = resolveActiveBusinessMoneyFromLists({
      owned: [{ id: "biz-usd", currency: "USD", default_tax: 10 }],
      staff: [{ id: "staff-pkr", currency: "PKR", default_tax: 16 }],
      activeId: "staff-pkr",
      mode: "employee",
      userMeta: { user_currency: "USD", user_default_tax: 8 },
    });

    expect(res.matchedRow?.id).toBe("staff-pkr");
    expect(res.money.currency).toBe("PKR");
    expect(res.money.taxRate).toBe(16);
  });

  it("respects per-business settingsOverride when tax calculation is disabled vs enabled", () => {
    const disabled = resolveActiveBusinessMoneyFromLists({
      owned: [{ id: "biz-1", currency: "PKR", default_tax: 17 }],
      activeId: "biz-1",
      mode: "business",
      settingsOverride: { enabled: false, rate: 17 },
    });
    expect(disabled.money.taxRate).toBe(0);

    const enabled = resolveActiveBusinessMoneyFromLists({
      owned: [{ id: "biz-1", currency: "PKR", default_tax: 0 }],
      activeId: "biz-1",
      mode: "business",
      settingsOverride: { enabled: true, rate: 18 },
    });
    expect(enabled.money.taxRate).toBe(18);
  });

  it("synchronously hydrates cached business currency from localStorage on refresh", () => {
    localStorage.setItem(
      "geflow_cached_owned_businesses",
      JSON.stringify([
        { id: "biz-1", currency: "PKR", default_tax: 0 },
        { id: "biz-2", currency: "GBP", default_tax: 20 },
      ])
    );
    localStorage.setItem("geflow.activeBusinessId", "biz-1");
    localStorage.setItem("geflow.workspaceMode", "business");
    localStorage.setItem(
      "geflow_settings_biz-1",
      JSON.stringify({ enableTaxCalculation: false, defaultTaxRate: 16 })
    );

    const cached = readCachedBusinessMoney();
    expect(cached.currency).toBe("PKR");
    expect(cached.taxRate).toBe(0);

    // Employee store cached hydration
    localStorage.setItem(
      "geflow_cached_staff_businesses",
      JSON.stringify([{ id: "staff-1", currency: "PKR", default_tax: 5 }])
    );
    localStorage.setItem("geflow.workspaceMode", "employee");
    localStorage.setItem("geflow.activeBusinessId", "staff-1");

    const staffCached = readCachedBusinessMoney();
    expect(staffCached.currency).toBe("PKR");
    expect(staffCached.taxRate).toBe(5);
  });

  it("keeps business store values unconverted (rate=1) while converting platform subscription prices", async () => {
    localStorage.setItem(
      "geflow_cached_owned_businesses",
      JSON.stringify([{ id: "biz-pkr", currency: "PKR", default_tax: 0 }])
    );
    localStorage.setItem("geflow.activeBusinessId", "biz-pkr");
    localStorage.setItem("geflow.workspaceMode", "business");

    await act(async () => {
      await refreshBusinessMoney();
    });

    const { result: storeHook } = renderHook(() => useMoney());
    await waitFor(() => {
      expect(storeHook.current.currency).toBe("PKR");
    });
    expect(storeHook.current.symbol).toBe("₨");
    expect(storeHook.current.rate).toBe(1);
    expect(storeHook.current.format(1500)).toBe("₨1,500");
    expect(storeHook.current.format(0)).toBe("₨0");

    // Platform scope stays USD base unless platform base_currency changes
    const { result: platformHook } = renderHook(() => useMoney({ scope: "platform" }));
    expect(platformHook.current.currency).toBe("USD");
    expect(platformHook.current.symbol).toBe("$");
    expect(platformHook.current.format(29)).toBe("$29");
  });

  it("updates reactive currency & tax immediately when switching between Store A and Store B", async () => {
    localStorage.setItem(
      "geflow_cached_owned_businesses",
      JSON.stringify([
        { id: "store-a", currency: "PKR", default_tax: 0 },
        { id: "store-b", currency: "GBP", default_tax: 20 },
      ])
    );
    localStorage.setItem("geflow.workspaceMode", "business");
    localStorage.setItem("geflow.activeBusinessId", "store-a");

    await act(async () => {
      await refreshBusinessMoney();
    });

    const { result } = renderHook(() => useMoney());
    await waitFor(() => {
      expect(result.current.currency).toBe("PKR");
    });
    expect(result.current.symbol).toBe("₨");
    expect(result.current.taxRate).toBe(0);

    // Switch to Store B
    localStorage.setItem("geflow.activeBusinessId", "store-b");
    await act(async () => {
      window.dispatchEvent(new CustomEvent("geflow:business-changed"));
    });

    await waitFor(() => {
      expect(result.current.currency).toBe("GBP");
    });
    expect(result.current.symbol).toBe("£");
    expect(result.current.taxRate).toBe(20);
    expect(result.current.format(100)).toBe("£100");
  });
});

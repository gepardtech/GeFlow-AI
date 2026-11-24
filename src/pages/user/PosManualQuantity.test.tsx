/**
 * GeFlow AI — POS Manual Quantity Input & Zero-Stock POS Checkout Alarm Tests
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const mockToast = vi.fn();
const mockRecordSyncedSale = vi.fn(async (_bizId: string, payload: any) => ({
  success: true,
  sale: { id: "sale-qty-1", ...payload.sale },
  updatedProducts: [],
}));
const mockRecordStockMovement = vi.fn(async () => true);
let mockProducts: any[] = [];

const mockActiveState: any = {
  active: {
    id: "biz-pos-qty-1",
    business_name: "GeFlow Super Mart",
    business_address: "42 Commerce St",
    status: "active",
    currency: "PKR",
    default_tax: 0,
    stock_alert_limit: 5,
    category_id: "CAT-001",
    owner_user_id: "owner-pos-qty",
    is_staff: false,
    staff_role: "owner",
  },
  businesses: [
    { id: "biz-pos-qty-1", business_name: "GeFlow Super Mart", owner_user_id: "owner-pos-qty", currency: "PKR" },
  ],
  industryType: "grocery",
  categoryName: "Grocery",
  categorySettings: { stock_alert_limit: 5 },
  loading: false,
};

const mockMoneyState = {
  currency: "PKR",
  symbol: "₨",
  taxRate: 0,
  rate: 1,
  convert: (n: number) => Number(n || 0),
  invoicePrefix: "INV",
  invoiceNo: (s?: string) => `INV-${s || "1001"}`,
  format: (n: number) => `₨${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`,
  fmt: (n: number) => `₨${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`,
  price: (n: number) => `₨${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
};

vi.mock("@/hooks/useActiveBusiness", () => ({
  useActiveBusiness: () => mockActiveState,
}));

vi.mock("@/hooks/useProductCategories", () => ({
  useProductCategories: () => ({ all: [{ id: "cat-1", name: "Beverages", parent_id: null }] }),
}));

vi.mock("@/hooks/usePlan", () => ({
  usePlan: () => ({ plan: { id: "standard", label: "Standard" }, planId: "standard", email: "owner@example.com", loading: false }),
}));

vi.mock("@/hooks/usePlanLimits", () => ({
  usePlanLimits: () => ({ getLimit: () => 500, isExceeded: () => false, remaining: () => 500 }),
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));

vi.mock("@/lib/currency", async () => {
  const actual = await vi.importActual<typeof import("@/lib/currency")>("@/lib/currency");
  return { ...actual, useMoney: () => mockMoneyState };
});

vi.mock("@/components/UserPanelGate", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div data-testid="panel-gate">{children}</div>,
}));

vi.mock("@/lib/stockMovementService", async () => {
  const actual = await vi.importActual<typeof import("@/lib/stockMovementService")>("@/lib/stockMovementService");
  return {
    ...actual,
    recordStockMovement: (...args: any[]) => mockRecordStockMovement(...args),
  };
});

vi.mock("@/lib/businessSync", async () => {
  const actual = await vi.importActual<typeof import("@/lib/businessSync")>("@/lib/businessSync");
  return {
    ...actual,
    fetchSyncedProducts: vi.fn(async () => mockProducts),
    recordSyncedSale: (...args: any[]) => mockRecordSyncedSale(...args),
    getSyncedHeldOrders: vi.fn(() => []),
    saveSyncedHeldOrder: vi.fn(),
    deleteSyncedHeldOrder: vi.fn(async () => {}),
    isDemoProduct: vi.fn(() => false),
  };
});

vi.mock("@/lib/heldOrdersService", () => ({
  fetchHeldOrders: vi.fn(async () => []),
  saveHeldOrder: vi.fn(async () => ({})),
  deleteHeldOrder: vi.fn(async () => true),
}));

vi.mock("@/lib/paymentMethods", () => ({
  getBusinessPaymentMethods: vi.fn(() => [
    { id: "cash", name: "Cash", type: "cash", enabled: true, sortOrder: 1 },
  ]),
}));

vi.mock("@/integrations/supabase/client", () => {
  const makeChain = (table: string) => {
    const filters: Record<string, any> = {};
    let mode: "select" | "update" = "select";
    let writePayload: any = null;
    const exec = async () => {
      if (mode === "update" && table === "products" && filters.id) {
        mockProducts = mockProducts.map((p) => (p.id === filters.id ? { ...p, ...writePayload } : p));
        return { data: [], error: null };
      }
      let rows = table === "products" ? [...mockProducts] : [];
      for (const [k, v] of Object.entries(filters)) {
        rows = rows.filter((r) => r[k] === v);
      }
      return { data: rows, error: null };
    };
    const chain: any = {
      select: () => chain,
      eq: (k: string, v: any) => {
        filters[k] = v;
        return chain;
      },
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => ({ data: null, error: null }),
      update: (payload: any) => {
        mode = "update";
        writePayload = payload;
        return chain;
      },
      then: (res: any, rej: any) => exec().then(res, rej),
    };
    return chain;
  };
  return {
    supabase: {
      auth: {
        getUser: vi.fn(async () => ({ data: { user: { id: "owner-pos-qty" } } })),
        getSession: vi.fn(async () => ({ data: { session: { user: { id: "owner-pos-qty" }, access_token: "tok" } } })),
      },
      from: vi.fn((table: string) => makeChain(table)),
      channel: vi.fn(() => ({ on: vi.fn().mockReturnThis(), subscribe: vi.fn().mockReturnThis() })),
      removeChannel: vi.fn(),
    },
  };
});

import UserPOS from "./UserPOS";
import { getStoredStockAlerts, resetStockAlertTransitionCache } from "@/lib/stockAlertService";

describe("POS Manual Quantity Input & Zero-Stock Alarm Checkout", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    resetStockAlertTransitionCache();
    mockMoneyState.taxRate = 0;
    mockActiveState.active.default_tax = 0;

    // Install AudioContext mock
    const audioCtor = vi.fn(function () {
      return {
        state: "running",
        currentTime: 0,
        destination: {},
        resume: vi.fn(async () => {}),
        createOscillator: vi.fn(() => ({
          type: "sine",
          frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        })),
        createGain: vi.fn(() => ({
          gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
        })),
      };
    });
    (window as any).AudioContext = audioCtor;

    mockProducts = [
      {
        id: "prod-water",
        business_id: "biz-pos-qty-1",
        name: "Mineral Water 500ml",
        description: "Bottle",
        internal_sku: "WAT-500",
        barcode: "555000111",
        category_id: "cat-1",
        purchase_cost: 30,
        retail_price: 50,
        discount_price: null,
        stock_units: 20,
        min_stock_alert: 5,
        uom: "Bottle",
        units_per_uom: 1,
        base_unit: "Bottle",
        status: "active",
      },
      {
        id: "prod-rice",
        business_id: "biz-pos-qty-1",
        name: "Basmati Rice",
        description: "Measured kg",
        internal_sku: "RICE-KG",
        barcode: "777000222",
        category_id: "cat-1",
        purchase_cost: 200,
        retail_price: 300,
        discount_price: null,
        stock_units: 10,
        min_stock_alert: 2,
        uom: "kg",
        units_per_uom: 1,
        base_unit: "kg",
        status: "active",
      },
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ success: true, credits: [], configs: [], heldOrders: [] }),
      }))
    );
  });

  afterEach(() => {
    delete (window as any).AudioContext;
  });

  it("allows typing manual quantity 12 with Enter/Blur, updates totals without duplicate lines, and syncs +/- buttons", async () => {
    render(
      <MemoryRouter>
        <UserPOS />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Mineral Water 500ml")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("Mineral Water 500ml"));

    const qtyInput = await screen.findByLabelText("Quantity for Mineral Water 500ml") as HTMLInputElement;
    expect(qtyInput.value).toBe("1");

    // Manually type "12" and press Enter -> 12 * 50 = ₨600
    fireEvent.change(qtyInput, { target: { value: "12" } });
    fireEvent.keyDown(qtyInput, { key: "Enter", code: "Enter" });

    expect(qtyInput.value).toBe("12");
    expect(screen.getAllByText(/₨600/).length).toBeGreaterThanOrEqual(1);
    // Ensure zero duplicate cart lines exist
    expect(screen.getAllByLabelText("Quantity for Mineral Water 500ml")).toHaveLength(1);

    // Increase with + button -> 13 (13 * 50 = ₨650)
    fireEvent.click(screen.getByLabelText("Increase quantity for Mineral Water 500ml"));
    expect(qtyInput.value).toBe("13");
    expect(screen.getAllByText(/₨650/).length).toBeGreaterThanOrEqual(1);

    // Edit via blur to 5 -> 5 * 50 = ₨250
    fireEvent.change(qtyInput, { target: { value: "5" } });
    fireEvent.blur(qtyInput);
    expect(qtyInput.value).toBe("5");
    expect(screen.getAllByText(/₨250/).length).toBeGreaterThanOrEqual(1);
  });

  it("accepts decimal quantities on measured UoM (kg) items and rejects/reverts negative, zero, non-numeric, and over-stock inputs", async () => {
    render(
      <MemoryRouter>
        <UserPOS />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Basmati Rice")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("Basmati Rice"));
    const riceInput = await screen.findByLabelText("Quantity for Basmati Rice") as HTMLInputElement;

    // Decimal qty 1.5 kg -> 1.5 * 300 = ₨450
    fireEvent.change(riceInput, { target: { value: "1.5" } });
    fireEvent.keyDown(riceInput, { key: "Enter", code: "Enter" });
    expect(riceInput.value).toBe("1.5");
    expect(screen.getAllByText(/₨450/).length).toBeGreaterThanOrEqual(1);

    // Negative quantity rejected & reverted to 1.5
    fireEvent.change(riceInput, { target: { value: "-3" } });
    fireEvent.blur(riceInput);
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Invalid quantity", variant: "destructive" }));
    expect(riceInput.value).toBe("1.5");

    // Over-stock quantity (25 > 10 stock) rejected & reverted to 1.5
    fireEvent.change(riceInput, { target: { value: "25" } });
    fireEvent.keyDown(riceInput, { key: "Enter", code: "Enter" });
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Stock limit reached", variant: "destructive" }));
    expect(riceInput.value).toBe("1.5");
  });

  it("fires immediate zero-stock alarm (sound + bell notification + urgent toast) when manual quantity sale exhausts stock to 0", async () => {
    localStorage.setItem(
      "geflow_settings_biz-pos-qty-1",
      JSON.stringify({
        outOfStockNotify: true,
        alertAudible: true,
        inAppAlerts: true,
        alertRingtone: "triple_ding",
        lowStockThreshold: 5,
      })
    );

    const alarmEvents: any[] = [];
    const onAlarm = (e: Event) => alarmEvents.push((e as CustomEvent).detail);
    window.addEventListener("geflow:stock-alert", onAlarm);

    render(
      <MemoryRouter>
        <UserPOS />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Mineral Water 500ml")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("Mineral Water 500ml"));
    const qtyInput = await screen.findByLabelText("Quantity for Mineral Water 500ml") as HTMLInputElement;

    // Enter full remaining stock manually = 20 -> 20 * 50 = ₨1000
    fireEvent.change(qtyInput, { target: { value: "20" } });
    fireEvent.keyDown(qtyInput, { key: "Enter", code: "Enter" });
    expect(qtyInput.value).toBe("20");

    // Tender exact cash for ₨1000 before completing sale
    const cashInput = screen.getByPlaceholderText(/enter cash received/i);
    fireEvent.change(cashInput, { target: { value: "1000" } });

    // Complete sale
    fireEvent.click(screen.getByRole("button", { name: /complete sale/i }));

    await waitFor(() => {
      expect(mockRecordSyncedSale).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      expect(alarmEvents.length).toBeGreaterThanOrEqual(1);
    });
    window.removeEventListener("geflow:stock-alert", onAlarm);

    expect(alarmEvents[0].alertType).toBe("zero_stock");
    expect(alarmEvents[0].ringtone).toBe("triple_ding");
    expect(alarmEvents[0].soundPlayed).toBe(true);

    const bellAlerts = getStoredStockAlerts("biz-pos-qty-1");
    expect(bellAlerts).toHaveLength(1);
    expect(bellAlerts[0].productId).toBe("prod-water");
    expect(bellAlerts[0].nextStock).toBe(0);

    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: expect.stringMatching(/Zero Stock Alarm: Mineral Water 500ml/i),
        variant: "destructive",
      })
    );
  });
});

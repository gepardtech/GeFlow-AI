/**
 * GeFlow AI — Offline-First POS UI, Automatic Connectivity Detection & Checkout Fallback Tests
 * Covers Test Cases 1, 2 (and UI indicators, Cash allowed offline, Card blocked offline, Queue badge, Offline Receipt).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

function installPersistentIndexedDbMock() {
  const storesData = new Map<string, Map<string, any>>();
  const ensureStore = (name: string) => {
    if (!storesData.has(name)) storesData.set(name, new Map());
    return storesData.get(name)!;
  };
  const makeReq = <T,>(execFn: () => T) => {
    const req: any = { result: undefined, error: null, onsuccess: null, onerror: null };
    Promise.resolve().then(() => {
      try {
        req.result = execFn();
        req.onsuccess?.({ target: req });
      } catch (err) {
        req.error = err;
        req.onerror?.({ target: req });
      }
    });
    return req;
  };
  const dbInstance: any = {
    objectStoreNames: { contains: (name: string) => storesData.has(name) },
    createObjectStore: (name: string) => {
      ensureStore(name);
      return { createIndex: () => ({}) };
    },
    transaction: (storeName: string) => {
      const storeMap = ensureStore(storeName);
      return {
        objectStore: () => ({
          put: (value: any) =>
            makeReq(() => {
              const key = value.idempotencyKey || value.scopeKey || value.id;
              storeMap.set(String(key), JSON.parse(JSON.stringify(value)));
              return key;
            }),
          get: (key: string) =>
            makeReq(() => {
              const v = storeMap.get(String(key));
              return v ? JSON.parse(JSON.stringify(v)) : undefined;
            }),
          getAll: () =>
            makeReq(() => Array.from(storeMap.values()).map((v) => JSON.parse(JSON.stringify(v)))),
          delete: (key: string) =>
            makeReq(() => {
              storeMap.delete(String(key));
              return undefined;
            }),
        }),
      };
    },
    close: () => {},
    onversionchange: null,
  };
  (globalThis as any).indexedDB = {
    open: () => {
      const req: any = { result: dbInstance, onsuccess: null, onerror: null, onupgradeneeded: null };
      Promise.resolve().then(() => {
        if (storesData.size === 0) req.onupgradeneeded?.({ target: req });
        req.onsuccess?.({ target: req });
      });
      return req;
    },
  };
}

const mockToast = vi.fn();
const mockRecordSyncedSale = vi.fn();
const mockRecordStockMovement = vi.fn(async () => true);
let mockProducts: any[] = [];
const mockCategories = [{ id: "cat-1", name: "Beverages", parent_id: null }];

const mockActiveState: any = {
  active: {
    id: "biz-pos-offline-ui-1",
    business_name: "GeFlow Cafe",
    business_address: "100 Main St",
    status: "active",
    currency: "PKR",
    default_tax: 0,
    stock_alert_limit: 5,
    category_id: "CAT-001",
    owner_user_id: "owner-off-ui",
    is_staff: false,
    staff_role: "owner",
  },
  businesses: [
    { id: "biz-pos-offline-ui-1", business_name: "GeFlow Cafe", owner_user_id: "owner-off-ui", currency: "PKR" },
  ],
  industryType: "cafe",
  categoryName: "Cafe",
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
  format: (n: number) => `₨${Number(n || 0).toLocaleString()}`,
  fmt: (n: number) => `₨${Number(n || 0).toLocaleString()}`,
  price: (n: number) => `₨${Number(n || 0).toFixed(2)}`,
};

const mockPaymentMethods = [
  { id: "cash", name: "Cash", type: "cash", enabled: true, sortOrder: 1 },
  { id: "card_1", name: "Visa Card", type: "card", enabled: true, sortOrder: 2 },
];

vi.mock("@/hooks/useActiveBusiness", () => ({
  useActiveBusiness: () => mockActiveState,
}));

vi.mock("@/hooks/useProductCategories", () => ({
  useProductCategories: () => ({ all: mockCategories }),
}));

vi.mock("@/hooks/usePlan", () => ({
  usePlan: () => ({ plan: { id: "standard", label: "Standard" }, planId: "standard", email: "owner@geflow.test", loading: false }),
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
  getBusinessPaymentMethods: vi.fn(() => mockPaymentMethods),
}));

vi.mock("@/integrations/supabase/client", () => {
  const makeChain = (table: string) => {
    const filters: Record<string, any> = {};
    const exec = async () => {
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
      update: () => chain,
      then: (res: any, rej: any) => exec().then(res, rej),
    };
    return chain;
  };
  return {
    supabase: {
      auth: {
        getUser: vi.fn(async () => ({ data: { user: { id: "owner-off-ui", email: "owner@geflow.test" } } })),
        getSession: vi.fn(async () => ({
          data: { session: { user: { id: "owner-off-ui", email: "owner@geflow.test" }, access_token: "tok-ui" } },
        })),
        onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
      },
      from: vi.fn((table: string) => makeChain(table)),
      channel: vi.fn(() => ({ on: vi.fn().mockReturnThis(), subscribe: vi.fn().mockReturnThis() })),
      removeChannel: vi.fn(),
    },
  };
});

import UserPOS from "./UserPOS";
import { clearMemoryFallbackForTests, resetOfflineDbConnection } from "@/lib/offlinePosDb";
import { offlineSyncEngine } from "@/lib/offlineSyncEngine";

describe("Offline-First POS UI — Connectivity Banner, Offline Cash Checkout, Payment Guard & Mid-Checkout Drop Fallback", () => {
  let healthReachable = true;

  beforeEach(() => {
    vi.clearAllMocks();
    resetOfflineDbConnection();
    clearMemoryFallbackForTests();
    installPersistentIndexedDbMock();
    localStorage.clear();
    healthReachable = true;
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });

    mockRecordSyncedSale.mockImplementation(async (_bizId: string, payload: any) => ({
      success: true,
      sale: { id: "sale-online-1", ...payload.sale },
      updatedProducts: [],
    }));

    mockProducts = [
      {
        id: "prod-espresso-ui",
        business_id: "biz-pos-offline-ui-1",
        name: "Offline Espresso",
        description: "Single Shot",
        internal_sku: "ESP-01",
        barcode: "888000111",
        category_id: "cat-1",
        purchase_cost: 60,
        retail_price: 120,
        discount_price: null,
        stock_units: 15,
        min_stock_alert: 3,
        uom: "Cup",
        units_per_uom: 1,
        base_unit: "Cup",
        status: "active",
      },
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/api/health")) {
          if (!healthReachable) throw new TypeError("Failed to fetch");
          return { ok: true, status: 200, json: async () => ({ ok: true }) } as any;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, credits: [], configs: [], heldOrders: [] }),
        } as any;
      })
    );
  });

  afterEach(() => {
    resetOfflineDbConnection();
  });

  it("Test Cases 1 & 2 (UI): automatically switches to Offline Mode, allows Cash sales with Offline Receipt + Queue badge, and blocks Card payments offline", async () => {
    render(
      <MemoryRouter>
        <UserPOS />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Offline Espresso")).toBeInTheDocument();
    });

    expect(screen.getByTestId("pos-connectivity-banner")).toHaveTextContent("Online");

    // Simulate sudden internet loss
    healthReachable = false;
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
      await new Promise((r) => setTimeout(r, 20));
    });

    await waitFor(() => {
      expect(screen.getByTestId("pos-connectivity-banner")).toHaveTextContent(/Offline Mode/i);
    });

    // Add Offline Espresso to cart while offline
    fireEvent.click(screen.getByText("Offline Espresso"));
    expect(await screen.findByLabelText("Quantity for Offline Espresso")).toBeInTheDocument();

    // Verify online-only payment method (Visa Card) is clearly marked & blocked while offline
    const visaBtn = screen.getByRole("button", { name: /Visa Card/i });
    fireEvent.click(visaBtn);

    const ctaBtn = screen.getByRole("button", { name: /Complete Sale/i });
    expect(ctaBtn).toHaveTextContent(/Offline/i);
    fireEvent.click(ctaBtn);

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({
          title: "Online Verification Required",
          variant: "destructive",
        })
      );
    });
    // Cart was preserved untouched
    expect(screen.getByLabelText("Quantity for Offline Espresso")).toBeInTheDocument();

    // Switch back to Cash and complete offline sale
    fireEvent.click(screen.getByRole("button", { name: /^Cash$/i }));
    const cashInput = screen.getByPlaceholderText(/enter cash received/i);
    fireEvent.change(cashInput, { target: { value: "120" } });
    fireEvent.click(screen.getByRole("button", { name: /Complete Sale/i }));

    // Persisted locally in IndexedDB and opens Offline Mode Receipt without hitting online endpoint
    await waitFor(() => {
      expect(screen.getByText(/Offline Mode Receipt/i)).toBeInTheDocument();
    });
    expect(mockRecordSyncedSale).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(screen.getByTestId("pos-open-sync-queue")).toHaveTextContent("Queue (1)");
    });

    const details = await offlineSyncEngine.getSummaryAndDetails("biz-pos-offline-ui-1", "owner-off-ui");
    expect(details.transactions).toHaveLength(1);
    expect(details.transactions[0].status).toBe("pending");
    expect(details.transactions[0].sale.total).toBe(120);
  });

  it("Test Case 2 (Mid-Checkout Network Drop): transparently falls back to persistent IndexedDB queue when server disconnects right on checkout", async () => {
    healthReachable = false;
    mockRecordSyncedSale.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    render(
      <MemoryRouter>
        <UserPOS />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Offline Espresso")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("Offline Espresso"));
    const cashInput = await screen.findByPlaceholderText(/enter cash received/i);
    fireEvent.change(cashInput, { target: { value: "120" } });

    fireEvent.click(screen.getByRole("button", { name: /Complete Sale/i }));

    // Even though navigator started online, sudden TypeError("Failed to fetch") + unreachable server
    // seamlessly queues transaction in IndexedDB and shows Offline Mode Receipt instead of losing the sale
    await waitFor(() => {
      expect(screen.getByText(/Offline Mode Receipt/i)).toBeInTheDocument();
    });

    await waitFor(() => {
      expect(screen.getByTestId("pos-connectivity-banner")).toHaveTextContent(/Offline Mode/i);
      expect(screen.getByTestId("pos-open-sync-queue")).toHaveTextContent("Queue (1)");
    });
  });
});

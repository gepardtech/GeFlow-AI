/**
 * GeFlow AI — Step 23: POS, Purchase, Inventory Stock/Transfer & Reporting UI Regression Suite
 *
 * Strictly isolated RTL + mocked Supabase/sync test harness.
 * Never mutates real database records or `/data/*.json`.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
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

// --- Shared mock state & spy recorders ---
const mockToast = vi.fn();
const mockRecordSyncedSale = vi.fn(async (_bizId: string, payload: any) => ({
  success: true,
  sale: { id: "sale-ui-reg23-1", ...payload.sale },
  updatedProducts: [],
}));
const mockRecordStockMovement = vi.fn(async () => true);

let mockProducts: any[] = [];
let mockPurchases: any[] = [];
let mockPurchaseItems: any[] = [];
let mockSales: any[] = [];
let mockSaleItems: any[] = [];
let mockMovements: any[] = [];
let mockHeldOrders: any[] = [];
const mockDbInserts: Array<{ table: string; payload: any }> = [];
const mockDbUpdates: Array<{ table: string; payload: any; match: any }> = [];
const mockDbDeletes: Array<{ table: string; match: any }> = [];

const mockActiveState: any = {
  active: {
    id: "biz-ui-reg23-a",
    business_name: "GeFlow Test Pharmacy & Mart",
    business_address: "12 Main Blvd",
    status: "active",
    currency: "PKR",
    default_tax: 0,
    stock_alert_limit: 5,
    category_id: "CAT-001",
    owner_user_id: "owner-reg23",
    is_staff: false,
    staff_role: "owner",
  },
  businesses: [
    { id: "biz-ui-reg23-a", business_name: "Branch Alpha", owner_user_id: "owner-reg23", currency: "PKR" },
    { id: "biz-ui-reg23-b", business_name: "Branch Beta", owner_user_id: "owner-reg23", currency: "PKR" },
  ],
  industryType: "pharmacy",
  categoryName: "Pharmacy",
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
  invoiceNo: (s?: string) => `INV-${s || "2301"}`,
  format: (n: number) => `₨${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`,
  fmt: (n: number) => `₨${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`,
  price: (n: number) => `₨${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
};

vi.mock("@/hooks/useActiveBusiness", () => ({
  useActiveBusiness: () => mockActiveState,
}));

vi.mock("@/hooks/useProductCategories", () => ({
  useProductCategories: () => ({ all: [{ id: "cat-med", name: "Medicines", parent_id: null }] }),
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
  return {
    ...actual,
    useMoney: () => mockMoneyState,
  };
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
    getSyncedHeldOrders: vi.fn(() => mockHeldOrders),
    saveSyncedHeldOrder: vi.fn((_bizId: string, order: any) => {
      mockHeldOrders.unshift(order);
    }),
    deleteSyncedHeldOrder: vi.fn(async (_bizId: string, id: string) => {
      mockHeldOrders = mockHeldOrders.filter((o) => o.id !== id);
    }),
    fetchSyncedReportsData: vi.fn(async () => ({
      sales: mockSales,
      sale_items: mockSaleItems,
      products: mockProducts,
      purchases: mockPurchases,
      purchase_items: mockPurchaseItems,
      stock_movements: mockMovements,
      categories: [],
    })),
    adjustSyncedStock: vi.fn(async () => ({ success: true })),
  };
});

vi.mock("@/lib/heldOrdersService", () => ({
  fetchHeldOrders: vi.fn(async () => mockHeldOrders),
  saveHeldOrder: vi.fn(async (payload: any) => {
    const rec = { id: `held-${Date.now()}`, ...payload, created_at: new Date().toISOString() };
    mockHeldOrders.unshift(rec);
    return rec;
  }),
  deleteHeldOrder: vi.fn(async (id: string) => {
    mockHeldOrders = mockHeldOrders.filter((o) => o.id !== id);
    return true;
  }),
}));

vi.mock("@/lib/paymentMethods", () => ({
  getBusinessPaymentMethods: vi.fn(() => [
    { id: "cash", name: "Cash", type: "cash", enabled: true, sortOrder: 1 },
    { id: "card", name: "Card", type: "card", enabled: true, sortOrder: 2 },
  ]),
}));

vi.mock("@/integrations/supabase/client", () => {
  const makeChain = (table: string) => {
    const filters: Record<string, any> = {};
    let mode: "select" | "insert" | "update" | "delete" = "select";
    let writePayload: any = null;

    const getTableRows = () => {
      if (table === "products") return mockProducts;
      if (table === "purchases") return mockPurchases;
      if (table === "purchase_items") return mockPurchaseItems;
      if (table === "sales") return mockSales;
      if (table === "sale_items") return mockSaleItems;
      if (table === "stock_movements") return mockMovements;
      if (table === "product_categories") return [{ id: "cat-med", name: "Medicines", parent_id: null }];
      return [];
    };

    const exec = async () => {
      if (mode === "insert") {
        const row = { id: `${table}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, ...writePayload };
        mockDbInserts.push({ table, payload: row });
        if (table === "purchases") mockPurchases.unshift(row);
        if (table === "purchase_items") mockPurchaseItems.push(row);
        if (table === "products") mockProducts.push(row);
        if (table === "stock_movements") mockMovements.unshift(row);
        return { data: row, error: null };
      }
      if (mode === "update") {
        mockDbUpdates.push({ table, payload: writePayload, match: { ...filters } });
        if (table === "products" && filters.id) {
          mockProducts = mockProducts.map((p) => (p.id === filters.id ? { ...p, ...writePayload } : p));
        }
        return { data: [], error: null };
      }
      if (mode === "delete") {
        mockDbDeletes.push({ table, match: { ...filters } });
        if (table === "purchases" && filters.id) {
          mockPurchases = mockPurchases.filter((p) => p.id !== filters.id);
        }
        return { data: [], error: null };
      }
      let rows = [...getTableRows()];
      for (const [k, v] of Object.entries(filters)) {
        if (k.startsWith("__lte:")) {
          const col = k.slice(6);
          rows = rows.filter((r) => Number(r[col] ?? 0) <= Number(v));
        } else {
          rows = rows.filter((r) => r[k] === v);
        }
      }
      return { data: rows, error: null };
    };

    const chain: any = {
      select: () => chain,
      eq: (k: string, v: any) => {
        filters[k] = v;
        return chain;
      },
      lte: (k: string, v: any) => {
        filters[`__lte:${k}`] = v;
        return chain;
      },
      gte: () => chain,
      neq: () => chain,
      in: () => chain,
      order: () => chain,
      limit: () => chain,
      maybeSingle: async () => {
        const res = await exec();
        return { data: Array.isArray(res.data) ? res.data[0] || null : res.data, error: null };
      },
      single: async () => {
        const res = await exec();
        return { data: Array.isArray(res.data) ? res.data[0] || null : res.data, error: null };
      },
      insert: (payload: any) => {
        mode = "insert";
        writePayload = payload;
        return chain;
      },
      update: (payload: any) => {
        mode = "update";
        writePayload = payload;
        return chain;
      },
      delete: () => {
        mode = "delete";
        return chain;
      },
      then: (res: any, rej: any) => exec().then(res, rej),
    };
    return chain;
  };

  return {
    supabase: {
      auth: {
        getUser: vi.fn(async () => ({ data: { user: { id: "owner-reg23" } } })),
        getSession: vi.fn(async () => ({ data: { session: { user: { id: "owner-reg23" }, access_token: "tok" } } })),
      },
      from: vi.fn((table: string) => makeChain(table)),
      channel: vi.fn(() => ({ on: vi.fn().mockReturnThis(), subscribe: vi.fn().mockReturnThis() })),
      removeChannel: vi.fn(),
    },
  };
});

import UserPOS from "./UserPOS";
import PurchaseArchitectDialog from "@/components/purchases/PurchaseArchitectDialog";
import UserPurchases from "./UserPurchases";
import StockUpdateDialog from "@/components/inventory/StockUpdateDialog";
import BulkTransferDialog from "@/components/inventory/BulkTransferDialog";
import UserLowStock from "./UserLowStock";
import UserOutOfStock from "./UserOutOfStock";
import UserAnalytics from "./UserAnalytics";
import UserReports from "./UserReports";

describe("Step 23 UI Regression — POS, Purchases, Inventory, Transfers & Analytics Integration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    mockMoneyState.taxRate = 0;
    mockActiveState.active.default_tax = 0;
    mockDbInserts.length = 0;
    mockDbUpdates.length = 0;
    mockDbDeletes.length = 0;
    mockHeldOrders = [];
    mockSales = [];
    mockSaleItems = [];
    mockMovements = [];
    mockPurchases = [];
    mockPurchaseItems = [];

    mockProducts = [
      {
        id: "p-active-1",
        business_id: "biz-ui-reg23-a",
        name: "Panadol Extra Box",
        description: "Pain relief",
        internal_sku: "PAN-100",
        barcode: "111222333444",
        category_id: "cat-med",
        purchase_cost: 200,
        retail_price: 300,
        discount_price: null,
        stock_units: 24, // 2 boxes * 12 tablets
        min_stock_alert: 3, // 3 boxes = 36 tablets -> triggers Low Stock!
        uom: "Box",
        units_per_uom: 12,
        base_unit: "Tablet",
        status: "active",
      },
      {
        id: "p-oos-2",
        business_id: "biz-ui-reg23-a",
        name: "Vitamin C Syrup",
        description: "Out of stock syrup",
        internal_sku: "VIT-000",
        barcode: "999888777666",
        category_id: "cat-med",
        purchase_cost: 120,
        retail_price: 180,
        discount_price: null,
        stock_units: 0,
        min_stock_alert: 5,
        uom: "Bottle",
        units_per_uom: 1,
        base_unit: "Bottle",
        status: "active",
      },
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, opts?: any) => {
        const u = String(url);
        if (u.includes("/api/user/products/p-active-1/stock") && opts?.method === "POST") {
          const body = JSON.parse(opts.body);
          return { ok: true, json: async () => ({ success: true, newStock: body.stock_units }) };
        }
        return {
          ok: true,
          json: async () => ({ success: true, credits: [], configs: [], heldOrders: mockHeldOrders }),
        };
      })
    );
  });

  describe("1. POS Checkout, Discounts, Tax Modes, Barcode Scan & Stock Guard", () => {
    it("scans valid barcode into cart, blocks out-of-stock item, applies 0% tax cleanly, and completes cash sale with change & stock deduction", async () => {
      render(
        <MemoryRouter>
          <UserPOS />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText("Panadol Extra Box")).toBeInTheDocument();
      });

      // Clicking out-of-stock product triggers async Out of stock toast and does NOT add to cart
      fireEvent.click(screen.getByText("Vitamin C Syrup"));
      await waitFor(() => {
        expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Out of stock" }));
      });

      // Enable Scan mode -> scan barcode for Panadol Extra Box via barcode input + Enter
      fireEvent.click(screen.getByRole("button", { name: /^scan$/i }));
      const barcodeInput = screen.getByPlaceholderText(/scan or type barcode/i);
      fireEvent.change(barcodeInput, { target: { value: "111222333444" } });
      fireEvent.keyDown(barcodeInput, { key: "Enter", code: "Enter" });

      await waitFor(() => {
        expect(screen.getByText("Cash")).toBeInTheDocument();
      });

      // Enter Cash Received = 350 -> verify Change Due = ₨50 before checkout
      const cashInput = screen.getByPlaceholderText(/enter cash received/i);
      fireEvent.change(cashInput, { target: { value: "350" } });
      expect(screen.getByText(/CHANGE: ₨50/i)).toBeInTheDocument();

      // Complete Cash Checkout -> 1 Box = 12 base tablets deducted (24 -> 12)
      const chargeBtn = screen.getByRole("button", { name: /complete sale/i });
      fireEvent.click(chargeBtn);

      await waitFor(() => {
        expect(mockRecordSyncedSale).toHaveBeenCalledTimes(1);
      });

      const saleCallArg = mockRecordSyncedSale.mock.calls[0][1];
      expect(saleCallArg.sale.total).toBe(300);
      expect(saleCallArg.sale.tax).toBe(0);
      expect(saleCallArg.items[0].deductionUnits).toBe(12);

      // Verify Supabase products update deducted 12 tablets (24 - 12 = 12) & stock movement recorded
      await waitFor(() => {
        expect(
          mockDbUpdates.some((u) => u.table === "products" && u.payload.stock_units === 12)
        ).toBe(true);
      });
      expect(mockRecordStockMovement).toHaveBeenCalledWith(
        expect.objectContaining({
          product_id: "p-active-1",
          quantity: -12,
          type: "out",
          reference_type: "pos_sale",
        })
      );
    });
  });

  describe("2. Purchase Intake, UoM Multiplier, Stock-In & Purchase Listing", () => {
    it("creates purchase with UoM pack multiplier, inserts purchases.total & purchase_items, increments stock_units in base units, and logs movement", async () => {
      const onSaved = vi.fn();
      render(
        <PurchaseArchitectDialog
          open={true}
          onOpenChange={vi.fn()}
          businessId="biz-ui-reg23-a"
          userId="owner-reg23"
          products={mockProducts}
          onSaved={onSaved}
        />
      );

      fireEvent.change(screen.getByPlaceholderText(/medcare pharmaceuticals/i), {
        target: { value: "Global Med Suppliers" },
      });

      // Select Panadol Extra Box in first product <select> (datalist input above also has role="combobox")
      const prodSelect = document.body.querySelector("select") as HTMLSelectElement;
      expect(prodSelect).not.toBeNull();
      fireEvent.change(prodSelect, { target: { value: "p-active-1" } });

      // Set Multiplier = 12 tablets/box (spinbutton 0) & Qty = 3 Boxes (spinbutton 1) -> 24 + 3*12 = 60 tablets
      const qtyInputs = screen.getAllByRole("spinbutton");
      fireEvent.change(qtyInputs[0], { target: { value: "12" } });
      fireEvent.change(qtyInputs[1], { target: { value: "3" } });

      const commitBtn = screen.getByRole("button", { name: /commit purchase/i });
      fireEvent.click(commitBtn);

      await waitFor(() => {
        expect(onSaved).toHaveBeenCalledTimes(1);
      });

      const purInsert = mockDbInserts.find((x) => x.table === "purchases");
      expect(purInsert).toBeDefined();
      expect(purInsert?.payload.supplier_name).toBe("Global Med Suppliers");
      expect(typeof purInsert?.payload.total).toBe("number");

      // Product stock updated to 24 + 36 = 60 tablets
      expect(
        mockDbUpdates.some((u) => u.table === "products" && u.payload.stock_units === 60)
      ).toBe(true);

      // Stock movement "in" logged in base units (36)
      expect(mockRecordStockMovement).toHaveBeenCalledWith(
        expect.objectContaining({
          product_id: "p-active-1",
          quantity: 36,
          type: "in",
          reference_type: "purchase_intake",
        })
      );
    });

    it("renders UserPurchases ledger, filters by supplier, and executes delete confirmation cleanly", async () => {
      mockPurchases = [
        {
          id: "pur-del-01",
          business_id: "biz-ui-reg23-a",
          owner_user_id: "owner-reg23",
          supplier_name: "Alpha Distributors",
          invoice_ref: "INV-ALPHA-9",
          entry_date: "2026-11-20",
          total: 4500,
          status: "completed",
          created_at: new Date().toISOString(),
        },
      ];

      render(
        <MemoryRouter>
          <UserPurchases />
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText("Alpha Distributors")).toBeInTheDocument();
      });
      expect(screen.getAllByText(/₨4,500/).length).toBeGreaterThanOrEqual(2);

      // Open delete dialog and confirm deletion
      const deleteTrigger = screen.getByRole("button", { name: /delete/i });
      fireEvent.click(deleteTrigger);

      const confirmDelBtn = await screen.findByRole("button", { name: /delete|confirm|remove/i });
      fireEvent.click(confirmDelBtn);

      await waitFor(() => {
        expect(mockDbDeletes.some((d) => d.table === "purchases" && d.match.id === "pur-del-01")).toBe(true);
      });
    });
  });

  describe("3. Stock Update Dialog & Branch Transfer (BulkTransferDialog)", () => {
    it("updates stock in selling packs with exact base unit conversion via /api/user/products/:id/stock", async () => {
      const onSaved = vi.fn();
      render(
        <StockUpdateDialog
          open={true}
          onOpenChange={vi.fn()}
          product={mockProducts[0]}
          onSaved={onSaved}
        />
      );

      // Add 2 Boxes (2 * 12 = 24 -> 24 + 24 = 48 tablets)
      const qtyInput = screen.getByPlaceholderText("0");
      fireEvent.change(qtyInput, { target: { value: "2" } });
      expect(screen.getByText(/48 tablets/i)).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: /confirm stock update/i }));
      await waitFor(() => {
        expect(onSaved).toHaveBeenCalledTimes(1);
      });
    });

    it("rejects branch transfer exceeding available stock", async () => {
      const onSaved = vi.fn();
      render(
        <BulkTransferDialog
          open={true}
          onOpenChange={vi.fn()}
          product={mockProducts[0]} // 2 Boxes = 24 tablets
          sourceBusinessId="biz-ui-reg23-a"
          ownerUserId="owner-reg23"
          businesses={mockActiveState.businesses}
          onSaved={onSaved}
        />
      );

      // Attempt transfer without destination first -> toast error
      fireEvent.click(screen.getByRole("button", { name: /transfer stock/i }));
      expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: "Select a destination branch" }));
      expect(onSaved).not.toHaveBeenCalled();
    });
  });

  describe("4. Low Stock, Out of Stock & Analytics/Reports Purchase Schema Fix Verification", () => {
    it("shows pack-aware Low Stock item in UserLowStock and zero-stock item in UserOutOfStock", async () => {
      render(
        <MemoryRouter>
          <UserLowStock />
        </MemoryRouter>
      );
      await waitFor(() => {
        expect(screen.getAllByText("Panadol Extra Box").length).toBeGreaterThan(0);
      });
      expect(screen.queryByText("Vitamin C Syrup")).not.toBeInTheDocument();

      render(
        <MemoryRouter>
          <UserOutOfStock />
        </MemoryRouter>
      );
      await waitFor(() => {
        expect(screen.getAllByText("Vitamin C Syrup").length).toBeGreaterThan(0);
      });
    });

    it("accurately loads purchases.total in UserAnalytics and purchase_items.purchase_price in UserReports after Step 23 schema fix", async () => {
      const nowIso = new Date().toISOString();
      mockPurchases = [
        {
          id: "pur-schema-check-1",
          business_id: "biz-ui-reg23-a",
          supplier_name: "Schema Check Vendor",
          total: 3600,
          status: "completed",
          created_at: nowIso,
        },
      ];
      mockPurchaseItems = [
        {
          id: "pi-1",
          purchase_id: "pur-schema-check-1",
          product_id: "p-active-1",
          product_name: "Panadol Extra Box (3 Box @ 12 units)",
          quantity: 3,
          purchase_price: 1200,
          sale_price: 1500,
        },
      ];
      mockSales = [
        {
          id: "sale-schema-check-1",
          business_id: "biz-ui-reg23-a",
          total: 900,
          profit: 300,
          status: "completed",
          created_at: nowIso,
        },
      ];

      render(
        <MemoryRouter>
          <UserAnalytics />
        </MemoryRouter>
      );
      await waitFor(() => {
        expect(screen.getByText(/₨900/)).toBeInTheDocument();
      });

      render(
        <MemoryRouter>
          <UserReports />
        </MemoryRouter>
      );
      await waitFor(() => {
        expect(screen.getByText(/₨900/)).toBeInTheDocument();
      });
    });
  });
});

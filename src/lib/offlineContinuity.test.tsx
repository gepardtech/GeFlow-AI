// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor, fireEvent, act } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import {
  canResumeOfflineAccount,
  clearExplicitSignOutFlag,
  clearOfflineAuthSnapshot,
  getCachedUserPlan,
  saveCachedUserPlan,
  saveOfflineAuthSnapshot,
  wasExplicitSignOut,
} from "./offlineAuth";
import {
  mergeOfflineTransactionsIntoWorkspaceData,
  overlayPendingStockOnProducts,
  saveOfflineWorkspaceSnapshot,
  getOfflineWorkspaceSnapshot,
} from "./offlineDataOverlay";
import type { OfflineTransactionRecord } from "./offlinePosDb";

let authStateCallback: ((event: string, session: any) => void) | null = null;
const mockGetSession = vi.fn();
const mockGetUser = vi.fn();

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: (...args: any[]) => mockGetSession(...args),
      getUser: (...args: any[]) => mockGetUser(...args),
      onAuthStateChange: (cb: any) => {
        authStateCallback = cb;
        return {
          data: {
            subscription: {
              unsubscribe: vi.fn(),
            },
          },
        };
      },
    },
  },
}));

vi.mock("@/lib/currency", () => ({
  useMoney: () => ({
    symbol: "$",
    format: (n: number) => `$${Number(n || 0).toFixed(2)}`,
  }),
}));

import AuthGuard from "@/components/AuthGuard";
import { POSVariantSelectionModal } from "@/components/pos/POSVariantSelectionModal";

function setNavigatorOnline(online: boolean) {
  Object.defineProperty(window.navigator, "onLine", {
    configurable: true,
    value: online,
  });
}

function makeOfflineTx(overrides: Partial<OfflineTransactionRecord> = {}): OfflineTransactionRecord {
  const txId = overrides.transactionId || "tx-offline-1";
  const receiptNo = overrides.receiptNo || "RCP-OFF-001";
  return {
    idempotencyKey: overrides.idempotencyKey || `pos_off_${txId}`,
    transactionId: txId,
    receiptNo,
    businessId: "biz-1",
    branchId: "biz-1",
    ownerUserId: "user-1",
    cashierUserId: "user-1",
    cashierName: "Alex Cashier",
    staffRole: "owner",
    createdAt: "2026-12-05T10:00:00.000Z",
    sequenceNo: 1,
    sale: {
      id: txId,
      invoice_no: receiptNo,
      receipt_no: receiptNo,
      subtotal: 40,
      discount: 0,
      tax: 0,
      secondary_tax: 0,
      tax_rate: 0,
      tax_pricing_mode: "exclusive",
      currency: "USD",
      payment_method: "Cash",
      total: 40,
      profit: 16,
      status: "completed",
      processed_by: "Alex Cashier",
      owner_user_id: "user-1",
    },
    items: [
      {
        product_id: "prod-1",
        product_name: "Espresso Beans",
        quantity: 2,
        unit_price: 20,
        unit_cost: 12,
        deductionUnits: 2,
      },
    ],
    payment: {
      methodId: "cash",
      methodType: "cash",
      methodName: "Cash",
      cashGiven: 50,
      changeDue: 10,
      isOfflineCash: true,
    },
    status: "pending",
    retryCount: 0,
    nextRetryAt: null,
    lastAttemptAt: null,
    lastError: null,
    serverConfirmed: false,
    ...overrides,
  };
}

describe("Offline Auth Continuity & Snapshot Overlay", () => {
  beforeEach(() => {
    localStorage.clear();
    clearExplicitSignOutFlag();
    setNavigatorOnline(true);
    authStateCallback = null;
    mockGetSession.mockReset();
    mockGetUser.mockReset();
  });

  afterEach(() => {
    setNavigatorOnline(true);
  });

  it("saves/resumes offline auth snapshot and blocks resume after explicit sign-out", () => {
    saveOfflineAuthSnapshot({
      userId: "user-1",
      email: "Owner@Shop.com",
      fullName: "Owner One",
    });
    saveCachedUserPlan("user-1", {
      planId: "standard",
      rawPlan: "standard_lifetime",
      paidTier: "standard",
      planCycle: "lifetime",
      subscriptionStatus: "active",
      expiryDate: null,
      nextRenewalDate: null,
      cancelAtPeriodEnd: false,
      autoRenew: false,
      isExpired: false,
      previousPaidPlan: null,
      previousExpiryDate: null,
      fullName: "Owner One",
      email: "owner@shop.com",
      userId: "user-1",
    });

    expect(canResumeOfflineAccount("owner@shop.com")?.userId).toBe("user-1");
    expect(canResumeOfflineAccount("other@shop.com")).toBeNull();
    expect(getCachedUserPlan("user-1")?.planCycle).toBe("lifetime");

    clearOfflineAuthSnapshot();
    expect(wasExplicitSignOut()).toBe(true);
    expect(canResumeOfflineAccount("owner@shop.com")).toBeNull();
    expect(getCachedUserPlan("user-1")).toBeNull();
  });

  it("AuthGuard keeps user signed in offline (even on token-refresh SIGNED_OUT) and redirects after explicit sign-out", async () => {
    saveOfflineAuthSnapshot({
      userId: "user-offline-1",
      email: "cashier@shop.com",
      fullName: "Cashier",
    });
    setNavigatorOnline(false);
    mockGetSession.mockResolvedValue({ data: { session: null } });
    mockGetUser.mockResolvedValue({ data: { user: null } });

    render(
      <MemoryRouter initialEntries={["/dashboard/pos"]}>
        <Routes>
          <Route
            path="/dashboard/pos"
            element={
              <AuthGuard>
                <div data-testid="pos-protected">POS Ready</div>
              </AuthGuard>
            }
          />
          <Route path="/login" element={<div data-testid="login-screen">Login Screen</div>} />
        </Routes>
      </MemoryRouter>
    );

    expect(await screen.findByTestId("pos-protected")).toBeInTheDocument();

    // Simulate Supabase firing SIGNED_OUT offline due to token refresh failure
    act(() => {
      authStateCallback?.("SIGNED_OUT", null);
    });
    expect(screen.getByTestId("pos-protected")).toBeInTheDocument();

    // Explicit sign-out must block offline bypass and redirect to /login
    clearOfflineAuthSnapshot();
    act(() => {
      authStateCallback?.("SIGNED_OUT", null);
    });

    await waitFor(() => {
      expect(screen.getByTestId("login-screen")).toBeInTheDocument();
    });
  });

  it("merges unconfirmed offline sales/profit/items, deduplicates synced server sales, and avoids double stock deduction", () => {
    const pendingTx = makeOfflineTx({
      transactionId: "tx-pending-1",
      receiptNo: "RCP-OFF-001",
    });
    const alreadyInServerTx = makeOfflineTx({
      transactionId: "tx-server-dup",
      receiptNo: "RCP-SRV-002",
    });
    const syncedTx = makeOfflineTx({
      transactionId: "tx-synced-old",
      receiptNo: "RCP-SYNC-003",
      status: "synced",
      serverConfirmed: true,
    });

    const serverSales = [
      {
        id: "tx-server-dup",
        invoice_no: "RCP-SRV-002",
        total: 40,
        profit: 16,
        status: "completed",
        created_at: "2026-12-05T09:50:00.000Z",
      },
    ];
    const serverItems = [
      {
        id: "item-srv-1",
        sale_id: "tx-server-dup",
        product_name: "Espresso Beans",
        quantity: 2,
        unit_price: 20,
        unit_cost: 12,
      },
    ];

    const merged = mergeOfflineTransactionsIntoWorkspaceData({
      sales: serverSales,
      saleItems: serverItems,
      offlineTransactions: [pendingTx, alreadyInServerTx, syncedTx],
    });

    expect(merged.mergedPendingCount).toBe(1);
    expect(merged.sales).toHaveLength(2);
    expect(merged.sales[0].id).toBe("tx-pending-1");
    expect(merged.sales[0].profit).toBe(16);
    expect(merged.saleItems).toHaveLength(2);

    const serverProducts = [
      { id: "prod-1", name: "Espresso Beans", stock_units: 10 },
      { id: "prod-2", name: "Milk Carton", stock_units: 5 },
    ];
    const deducted = overlayPendingStockOnProducts(serverProducts, [pendingTx, syncedTx]);
    expect(deducted[0].stock_units).toBe(8);
    expect(deducted[1].stock_units).toBe(5);

    // Pre-adjusted IDB catalog snapshots must NOT subtract twice
    const notDoubleDeducted = overlayPendingStockOnProducts(deducted, [pendingTx], {
      alreadyAdjusted: true,
    });
    expect(notDoubleDeducted[0].stock_units).toBe(8);

    // Workspace snapshot save/restore check
    saveOfflineWorkspaceSnapshot("user-1", "biz-1", {
      products: serverProducts,
      sales: serverSales,
    });
    expect(getOfflineWorkspaceSnapshot("user-1", "biz-1")?.products).toHaveLength(2);
  });

  it("POSVariantSelectionModal renders variants & malformed modifier groups safely and confirms with Add to Cart", () => {
    const onConfirm = vi.fn();
    const product: any = {
      id: "prod-var-1",
      name: "Artisan Pizza",
      description: "",
      internal_sku: "PZA-01",
      barcode: null,
      category_id: null,
      retail_price: 12,
      discount_price: null,
      purchase_cost: 5,
      stock_units: 25,
      min_stock_alert: 3,
    };

    const config: any = {
      product_id: "prod-var-1",
      business_id: "biz-1",
      product_type: "variable",
      attributes: [{ id: "a1", name: "Size", values: ["Small", "Large"] }],
      variants: [
        {
          id: "v1",
          name: "Small",
          sku: "PZA-S",
          retail_price: 12,
          stock_units: 10,
          attributes: { Size: "Small" },
        },
        {
          id: "v2",
          name: "Large",
          sku: "PZA-L",
          retail_price: 18,
          stock_units: 15,
          attributes: { Size: "Large" },
        },
      ],
      modifiers: [
        // Valid group + defensive malformed object without `.options` array
        {
          id: "m1",
          name: "Extra Toppings",
          required: false,
          options: [{ id: "opt-1", name: "Extra Cheese", price: 2.5, is_default: false }],
        },
        { id: "m-legacy", name: "Legacy Addon", price: 1.5 },
      ],
    };

    render(
      <POSVariantSelectionModal
        open={true}
        onOpenChange={vi.fn()}
        product={product}
        config={config}
        onConfirm={onConfirm}
      />
    );

    fireEvent.click(screen.getAllByRole("button", { name: /Large/i })[0]);
    fireEvent.click(screen.getByRole("button", { name: /Extra Cheese/i }));

    const addBtn = screen.getByRole("button", { name: /Add to Cart/i });
    expect(addBtn).toBeInTheDocument();
    fireEvent.click(addBtn);

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm.mock.calls[0][0].variant.id).toBe("v2");
    expect(onConfirm.mock.calls[0][0].effectivePrice).toBe(20.5);
  });
});

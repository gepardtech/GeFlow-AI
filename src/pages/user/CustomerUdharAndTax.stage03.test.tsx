import { describe, it, expect, beforeEach, vi } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";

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

vi.mock("@/lib/currency", async () => {
  const actual = await vi.importActual<typeof import("@/lib/currency")>("@/lib/currency");
  return {
    ...actual,
    useMoney: () => mockMoneyState,
  };
});

vi.mock("@/server/supabase", () => ({
  serverSupabase: {
    from: vi.fn(() => ({
      select: () => ({ limit: () => ({ maybeSingle: async () => ({ data: null }) }) }),
      update: () => ({ eq: async () => ({ error: null }) }),
    })),
  },
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: "user-1" } } })),
      getSession: vi.fn(async () => ({ data: { session: { user: { id: "user-1" }, access_token: "tok" } } })),
    },
    from: vi.fn(() => ({
      select: () => ({
        eq: () => Promise.resolve({ data: [] }),
      }),
    })),
  },
}));

vi.mock("fs", async () => {
  const actual = await vi.importActual<typeof import("fs")>("fs");
  return {
    ...actual,
    default: {
      ...actual,
      existsSync: vi.fn(() => false),
      mkdirSync: vi.fn(),
      writeFileSync: vi.fn(),
      readFileSync: vi.fn(() => "{}"),
    },
    existsSync: vi.fn(() => false),
    mkdirSync: vi.fn(),
    writeFileSync: vi.fn(),
    readFileSync: vi.fn(() => "{}"),
  };
});

import { storeCreditsStorage } from "@/server/storeCreditsStorage";
import { POSBuyerSelectionModal } from "@/components/pos/POSBuyerSelectionModal";
import { SaleReceiptDialog } from "@/components/pos/SaleReceiptDialog";
import PurchaseLedgerDialog from "@/components/purchases/PurchaseLedgerDialog";
import { ReturnReceiptModal } from "@/components/returns/ReturnReceiptModal";
import { computeReportSaleProfit, computeReportSaleTax } from "@/pages/user/UserReports";

describe("Stage 03 — Customer Udhar, POS Receipts, Purchases, Returns & Tax Reporting", () => {
  beforeEach(() => {
    mockMoneyState.currency = "PKR";
    mockMoneyState.symbol = "₨";
    mockMoneyState.taxRate = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ credits: [] }),
      })
    );
  });

  describe("Store Credits & Customer Udhar Ledger", () => {
    it("preserves explicit credit_limit of 0 and defaults omitted limit to 50000", () => {
      const zeroLimit = storeCreditsStorage.upsert("biz-pkr-1", {
        customer_name: "Bilal Ahmed",
        credit_limit: 0,
      });
      expect(zeroLimit.credit_limit).toBe(0);

      const defaultLimit = storeCreditsStorage.upsert("biz-pkr-1", {
        customer_name: "Sana Tariq",
      });
      expect(defaultLimit.credit_limit).toBe(50000);
    });

    it("records opening udhar_charge and maintains separated Udhar vs Deposit ledger balances across charges and repayments", () => {
      const buyer = storeCreditsStorage.upsert("biz-pkr-2", {
        customer_name: "Hassan Raza",
        customer_phone: "03001234567",
        outstanding_udhar: 1200,
        available_deposit: 500,
      });

      expect(buyer.outstanding_udhar).toBe(1200);
      expect(buyer.available_deposit).toBe(500);
      expect(buyer.transactions.some((t) => t.type === "udhar_charge" && t.amount === 1200)).toBe(true);
      expect(buyer.transactions.some((t) => t.type === "deposit_add" && t.amount === 500)).toBe(true);

      // Additional Udhar purchase (+800) does NOT touch deposit
      const afterCharge = storeCreditsStorage.adjustBalance(
        "biz-pkr-2",
        buyer.id,
        800,
        "udhar_charge",
        "Grocery credit",
        "INV-201"
      );
      expect(afterCharge?.outstanding_udhar).toBe(2000);
      expect(afterCharge?.available_deposit).toBe(500);

      // Partial repayment (-750)
      const afterPartial = storeCreditsStorage.adjustBalance(
        "biz-pkr-2",
        buyer.id,
        750,
        "udhar_repayment",
        "Cash partial",
        "INV-201-PAY1",
        "Cashier",
        "Cash"
      );
      expect(afterPartial?.outstanding_udhar).toBe(1250);
      expect(afterPartial?.available_deposit).toBe(500);

      // Full settlement (-1250 -> 0)
      const afterFull = storeCreditsStorage.adjustBalance(
        "biz-pkr-2",
        buyer.id,
        1250,
        "udhar_repayment",
        "Final settlement"
      );
      expect(afterFull?.outstanding_udhar).toBe(0);
      expect(afterFull?.balance).toBe(0);
      expect(afterFull?.available_deposit).toBe(500);
    });
  });

  describe("POS Buyer Selection Modal Currency Label & Business Isolation", () => {
    it("displays clean Credit Limit symbol (₨) without stray zero and clears stale buyers on business switch", async () => {
      const fetchMock = vi.fn(async (url: string) => {
        if (String(url).includes("businessId=biz-a")) {
          return {
            ok: true,
            json: async () => ({
              credits: [
                {
                  id: "c1",
                  buyerId: "BUY-10001",
                  customerName: "Store A Buyer",
                  creditLimit: 50000,
                  availableDeposit: 0,
                  outstandingUdhar: 1500,
                },
              ],
            }),
          };
        }
        return { ok: true, json: async () => ({ credits: [] }) };
      });
      vi.stubGlobal("fetch", fetchMock);

      const { rerender } = render(
        <POSBuyerSelectionModal
          open={true}
          onOpenChange={vi.fn()}
          businessId="biz-a"
          onSelectBuyer={vi.fn()}
        />
      );

      await waitFor(() => {
        expect(screen.getByText("Store A Buyer")).toBeInTheDocument();
      });
      expect(screen.getByText(/Outstanding Udhar:\s*₨1,500/i)).toBeInTheDocument();
      expect(screen.getByText(/Available Deposit:\s*₨0/i)).toBeInTheDocument();

      // Switch to Create tab to verify Credit Limit label uses symbol (₨) instead of (₨0)
      fireEvent.click(screen.getByRole("button", { name: /register new buyer profile/i }));
      await waitFor(() => {
        expect(screen.getByText("Credit Limit (₨)")).toBeInTheDocument();
      });

      // Switch business to biz-b -> stale Store A Buyer must be cleared
      fireEvent.click(screen.getByRole("button", { name: /search existing buyers/i }));
      rerender(
        <POSBuyerSelectionModal
          open={true}
          onOpenChange={vi.fn()}
          businessId="biz-b"
          onSelectBuyer={vi.fn()}
        />
      );

      await waitFor(() => {
        expect(screen.queryByText("Store A Buyer")).not.toBeInTheDocument();
      });
    });
  });

  describe("SaleReceiptDialog Case-Insensitive Cash Tender & Tax Display", () => {
    it("renders Cash Tendered and Change Due for mixed-case 'Cash' even when changeDue is 0 and hides 0% tax", () => {
      render(
        <SaleReceiptDialog
          open={true}
          onOpenChange={vi.fn()}
          onNewCustomer={vi.fn()}
          data={{
            invoiceNo: "INV-3001",
            date: new Date("2026-11-18T12:00:00Z"),
            businessName: "Lahore Fresh Mart",
            lines: [{ name: "Basmati Rice 5kg", qty: 2, unit: 1200, total: 2400 }],
            subtotal: 2400,
            discount: 0,
            taxRate: 0,
            tax: 0,
            total: 2400,
            payMethod: "Cash",
            cashGiven: 2400,
            changeDue: 0,
            symbol: "₨",
          }}
        />
      );

      expect(screen.getByText("TENDER (CASH)")).toBeInTheDocument();
      expect(screen.getByText("CHANGE")).toBeInTheDocument();
      expect(screen.queryByText(/TAX \(0%\)/i)).not.toBeInTheDocument();
    });
  });

  describe("Tax & Profit Reporting Integrity (UserReports helpers)", () => {
    it("preserves explicit zero tax and profit without falling back to 8.5% or 28%", () => {
      expect(computeReportSaleProfit({ total: 1000, profit: 0 })).toBe(0);
      expect(computeReportSaleProfit({ total: 1000, profit: null })).toBe(280);

      // Explicit zero tax stays zero even if activeTaxRate > 0
      expect(computeReportSaleTax({ total: 1000, tax: 0 }, 16)).toBe(0);
      expect(computeReportSaleTax({ total: 1000, tax_amount: 0 }, 16)).toBe(0);

      // Disabled store tax returns 0 when sale.tax is missing (no 8.5% fabrication)
      expect(computeReportSaleTax({ total: 1000 }, 0)).toBe(0);

      // Missing sale.tax on tax-enabled store uses active store rate accurately
      expect(computeReportSaleTax({ total: 116 }, 16)).toBeCloseTo(16, 4);
    });
  });

  describe("PurchaseLedgerDialog & ReturnReceiptModal Consistency", () => {
    it("displays 0% tax cleanly in PurchaseLedgerDialog using store currency", async () => {
      render(
        <PurchaseLedgerDialog
          purchase={{
            id: "pur-12345678",
            business_id: "biz-pkr",
            owner_user_id: "user-1",
            supplier_name: "Punjab Mills",
            invoice_ref: "SUP-99",
            entry_date: "2026-11-18",
            total: 5000,
            status: "received",
            created_at: "2026-11-18T10:00:00Z",
          }}
          onOpenChange={vi.fn()}
          businessName="Lahore Fresh Mart"
          taxRate={0}
        />
      );

      await waitFor(() => {
        expect(screen.getByText(/Tax \(0%\)/i)).toBeInTheDocument();
      });
      expect(screen.getAllByText("₨5,000").length).toBeGreaterThan(0);
    });

    it("renders ReturnReceiptModal safely when original_sale_total is null", () => {
      render(
        <ReturnReceiptModal
          open={true}
          onClose={vi.fn()}
          currencySymbol="₨"
          record={{
            id: "RET-101",
            sale_id: "SALE-55",
            invoice_no: "INV-55",
            cashier_name: "Ali",
            refund_method: "cash",
            original_sale_total: null as any,
            total_refund: 450,
            restocked_count: 1,
            created_at: "2026-11-18T11:00:00Z",
            items: [
              {
                product_id: "p1",
                product_name: "Tea Pack",
                return_qty: 1,
                unit_price: 450,
                refund_amount: 450,
                reason: "damaged",
                restock: true,
              },
            ],
          }}
        />
      );

      expect(screen.queryByText("ORIGINAL PURCHASE TOTAL")).not.toBeInTheDocument();
      expect(screen.getAllByText(/₨450\.00/).length).toBeGreaterThan(0);
    });
  });
});

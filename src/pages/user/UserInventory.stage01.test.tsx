import { describe, it, expect, vi, beforeEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import UserInventory, { resolveInventoryViewState } from "./UserInventory";

const mockActiveBusinessState = {
  active: {
    id: "biz-1",
    business_name: "Sunrise Bakery",
    status: "active",
    currency: "USD",
    default_tax: 0,
    stock_alert_limit: 5,
    category_id: null,
    owner_user_id: "user-1",
    is_staff: false,
    staff_role: "owner",
  } as any,
  businesses: [] as any[],
  industryType: "bakery",
  categoryName: "Bakery",
  categorySettings: { stock_alert_limit: 5 },
  loading: false,
};

let supabaseQueryHandler: (businessId: string) => Promise<{ data: any[] | null; error: any }>;

vi.mock("@/hooks/useActiveBusiness", () => ({
  useActiveBusiness: () => mockActiveBusinessState,
}));

vi.mock("@/hooks/usePlan", () => ({
  usePlan: () => ({ plan: { id: "standard", label: "Standard" }, planId: "standard", loading: false }),
}));

vi.mock("@/hooks/usePlanLimits", () => ({
  usePlanLimits: () => ({
    getLimit: () => 500,
    isExceeded: () => false,
    remaining: () => 500,
  }),
}));

vi.mock("@/hooks/useProductCategories", () => ({
  useProductCategories: () => ({ all: [] }),
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock("@/lib/currency", () => ({
  useMoney: () => ({ format: (n: number) => `$${Number(n || 0).toFixed(2)}` }),
}));

vi.mock("@/components/UserPanelGate", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div data-testid="gate">{children}</div>,
}));

vi.mock("@/components/inventory/ProductDialog", () => ({
  default: ({ open }: { open: boolean }) => (open ? <div data-testid="product-dialog" /> : null),
}));
vi.mock("@/components/inventory/ProductViewDialog", () => ({ default: () => null }));
vi.mock("@/components/inventory/StockUpdateDialog", () => ({ default: () => null }));
vi.mock("@/components/inventory/BulkTransferDialog", () => ({ default: () => null }));
vi.mock("@/components/inventory/ExportLedgerDialog", () => ({ default: () => null }));
vi.mock("@/components/inventory/BulkImportDialog", () => ({
  default: ({ open }: { open: boolean }) => (open ? <div data-testid="bulk-import-dialog" /> : null),
}));
vi.mock("@/components/inventory/BarcodeLookupDialog", () => ({ default: () => null }));
vi.mock("@/components/inventory/RestockWorkflowDialog", () => ({ default: () => null }));
vi.mock("@/components/inventory/StockLedgerModal", () => ({ StockLedgerModal: () => null }));
vi.mock("@/components/inventory/BusinessCategorySetupWizard", () => ({ BusinessCategorySetupWizard: () => null }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1" } } }),
    },
    from: vi.fn(() => {
      let bizId = "biz-1";
      const chain: any = {
        select: vi.fn(() => chain),
        eq: vi.fn((col: string, val: string) => {
          if (col === "business_id") bizId = val;
          return chain;
        }),
        order: vi.fn(() => supabaseQueryHandler(bizId)),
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

beforeEach(() => {
  mockActiveBusinessState.loading = false;
  mockActiveBusinessState.active = {
    id: "biz-1",
    business_name: "Sunrise Bakery",
    status: "active",
    currency: "USD",
    default_tax: 0,
    stock_alert_limit: 5,
    category_id: null,
    owner_user_id: "user-1",
    is_staff: false,
    staff_role: "owner",
  };
  supabaseQueryHandler = async () => ({ data: [], error: null });
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, products: [], configs: [] }),
    })
  );
});

describe("resolveInventoryViewState state machine (Stage 01 Bug A)", () => {
  it("prioritizes loading, no_business, error, empty, no_matches, and ready cleanly", () => {
    expect(
      resolveInventoryViewState({
        bizLoading: true,
        loading: false,
        hasActiveBusiness: false,
        error: null,
        totalProducts: 0,
        filteredProducts: 0,
      })
    ).toBe("loading");

    expect(
      resolveInventoryViewState({
        bizLoading: false,
        loading: false,
        hasActiveBusiness: false,
        error: null,
        totalProducts: 0,
        filteredProducts: 0,
      })
    ).toBe("no_business");

    expect(
      resolveInventoryViewState({
        bizLoading: false,
        loading: false,
        hasActiveBusiness: true,
        error: "Network error",
        totalProducts: 0,
        filteredProducts: 0,
      })
    ).toBe("error");

    expect(
      resolveInventoryViewState({
        bizLoading: false,
        loading: false,
        hasActiveBusiness: true,
        error: null,
        totalProducts: 0,
        filteredProducts: 0,
      })
    ).toBe("empty");

    expect(
      resolveInventoryViewState({
        bizLoading: false,
        loading: false,
        hasActiveBusiness: true,
        error: null,
        totalProducts: 3,
        filteredProducts: 0,
      })
    ).toBe("no_matches");

    expect(
      resolveInventoryViewState({
        bizLoading: false,
        loading: false,
        hasActiveBusiness: true,
        error: null,
        totalProducts: 3,
        filteredProducts: 2,
      })
    ).toBe("ready");
  });
});

describe("UserInventory loading, empty, error, and filter states (Stage 01 Bug A)", () => {
  it("shows loading skeleton initially and transitions to 'No Products Yet' with Add & Import CTAs when business has 0 products", async () => {
    let resolveQuery!: (v: { data: any[]; error: null }) => void;
    supabaseQueryHandler = () =>
      new Promise((resolve) => {
        resolveQuery = resolve;
      });

    render(
      <MemoryRouter>
        <UserInventory />
      </MemoryRouter>
    );

    // Loading state visible while pending
    expect(screen.getByRole("status", { name: /loading inventory/i })).toBeInTheDocument();
    expect(screen.queryByText("No Products Yet")).not.toBeInTheDocument();

    // Complete with zero products
    resolveQuery({ data: [], error: null });

    await waitFor(() => {
      expect(screen.getByText("No Products Yet")).toBeInTheDocument();
    });

    expect(
      screen.getByText("Your inventory is currently empty. Add your first product to get started.")
    ).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: /loading inventory/i })).not.toBeInTheDocument();

    // Primary & secondary CTAs open existing modals
    fireEvent.click(screen.getByRole("button", { name: /add product/i }));
    expect(screen.getByTestId("product-dialog")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /import products/i }));
    expect(screen.getByTestId("bulk-import-dialog")).toBeInTheDocument();
  });

  it("never gets stuck in loading skeleton when user has no active business", async () => {
    mockActiveBusinessState.loading = false;
    mockActiveBusinessState.active = null;

    render(
      <MemoryRouter>
        <UserInventory />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("No business selected")).toBeInTheDocument();
    });
    expect(screen.queryByRole("status", { name: /loading inventory/i })).not.toBeInTheDocument();
  });

  it("displays explicit Error state with Retry CTA instead of empty state when all inventory fetches fail, and recovers on Retry", async () => {
    supabaseQueryHandler = async () => ({ data: null, error: { message: "Database unavailable" } });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({ success: false, error: "Service unavailable" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter>
        <UserInventory />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("Unable to Load Inventory")).toBeInTheDocument();
    });
    expect(screen.queryByText("No Products Yet")).not.toBeInTheDocument();

    // Now simulate backend recovery and click Retry
    supabaseQueryHandler = async () => ({
      data: [
        {
          id: "p-1",
          name: "Sourdough Loaf",
          internal_sku: "SRD-01",
          purchase_cost: 2,
          retail_price: 6,
          stock_units: 12,
          min_stock_alert: 0,
          status: "active",
        },
      ],
      error: null,
    });
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, configs: [] }),
    });

    fireEvent.click(screen.getByRole("button", { name: /retry/i }));

    await waitFor(() => {
      expect(screen.getAllByText("Sourdough Loaf").length).toBeGreaterThan(0);
    });
  });

  it("shows 'No Matching Products' with 'Clear Filters' CTA when products exist but search/filter returns no results", async () => {
    supabaseQueryHandler = async () => ({
      data: [
        {
          id: "p-1",
          name: "Butter Croissant",
          internal_sku: "CRS-01",
          purchase_cost: 1.5,
          retail_price: 4,
          stock_units: 18,
          min_stock_alert: 0,
          status: "active",
        },
      ],
      error: null,
    });

    render(
      <MemoryRouter>
        <UserInventory />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getAllByText("Butter Croissant").length).toBeGreaterThan(0);
    });

    const searchInput = screen.getByPlaceholderText(/search products by name, sku or barcode/i);
    fireEvent.change(searchInput, { target: { value: "NonExistentSku999" } });

    expect(screen.getByText("No Matching Products")).toBeInTheDocument();
    expect(
      screen.getByText("Try adjusting your search or filters to find the products you're looking for.")
    ).toBeInTheDocument();
    expect(screen.queryByText("No Products Yet")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /clear filters/i }));

    expect(screen.getAllByText("Butter Croissant").length).toBeGreaterThan(0);
  });

  it("prevents stale business-1 responses from overwriting business-2 empty inventory after rapid business switch", async () => {
    let resolveBiz1!: (v: { data: any[]; error: null }) => void;
    supabaseQueryHandler = (bizId: string) => {
      if (bizId === "biz-1") {
        return new Promise((resolve) => {
          resolveBiz1 = resolve;
        });
      }
      return Promise.resolve({ data: [], error: null });
    };

    const { rerender } = render(
      <MemoryRouter>
        <UserInventory />
      </MemoryRouter>
    );

    expect(screen.getByRole("status", { name: /loading inventory/i })).toBeInTheDocument();

    // Switch quickly to biz-2 before biz-1 settles
    mockActiveBusinessState.active = {
      ...mockActiveBusinessState.active,
      id: "biz-2",
      business_name: "Second Store",
    };

    rerender(
      <MemoryRouter>
        <UserInventory />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText("No Products Yet")).toBeInTheDocument();
    });

    // Stale biz-1 query finally settles with products; must NOT overwrite biz-2 empty state
    resolveBiz1({
      data: [
        {
          id: "stale-p",
          name: "Stale Product From Biz 1",
          purchase_cost: 1,
          retail_price: 5,
          stock_units: 10,
          min_stock_alert: 2,
          status: "active",
        },
      ],
      error: null,
    });

    await waitFor(() => {
      expect(screen.getByText("No Products Yet")).toBeInTheDocument();
      expect(screen.queryByText("Stale Product From Biz 1")).not.toBeInTheDocument();
    });
  });
});

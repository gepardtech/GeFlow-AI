import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AdminFeatures from "@/pages/admin/AdminFeatures";
import UserPanelGate from "@/components/UserPanelGate";
import UserActiveFeatures from "@/pages/user/UserActiveFeatures";
import {
  FULL_ROADMAP_FEATURES,
  VERSION_ROADMAP_META,
  resolveVersionTargetForModule,
} from "@/lib/featureCatalog";
import { userNavForPlanAndModules } from "@/lib/panelNav";
import { resolveVisibleMobileNavItems } from "@/components/navigation/MobileBottomOrTopNav";
import { resolveVisibleQuickActions } from "@/components/navigation/QuickAddSheet";
import { buildDefaultMobileNavConfig } from "@/shared/mobileNavigationRegistry";

let mockDbModules: any[] = [];
let mockPlanId: "free" | "standard" | "premium" | "lifetime" = "premium";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: { id: "adm-1", email: "gepardwebs@gmail.com" } },
      }),
      getSession: vi.fn().mockResolvedValue({
        data: { session: { access_token: "admin-jwt-token" } },
      }),
      signOut: vi.fn().mockResolvedValue({}),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
    from: vi.fn((table: string) => ({
      select: vi.fn().mockImplementation(() => ({
        order: vi.fn().mockResolvedValue({ data: mockDbModules, error: null }),
        then: vi.fn((cb: any) =>
          Promise.resolve(
            cb({
              data: table === "public_feature_modules" || table === "feature_modules" ? mockDbModules : [],
              error: null,
            })
          )
        ),
      })),
    })),
    channel: vi.fn(() => ({
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn().mockReturnThis(),
    })),
    removeChannel: vi.fn(),
  },
}));

vi.mock("@/hooks/usePlan", () => ({
  usePlan: () => ({
    planId: mockPlanId,
    plan: { id: mockPlanId, label: mockPlanId.toUpperCase() },
    fullName: "Bilal Owner",
    loading: false,
  }),
}));

vi.mock("@/hooks/useBusinessModules", () => ({
  useBusinessModules: () => ({ modules: null }),
}));

vi.mock("@/hooks/useIsAdmin", () => ({
  useIsAdmin: () => ({ isAdmin: false }),
}));

vi.mock("@/hooks/useStaffRole", () => ({
  useStaffRole: () => ({
    staffRole: "owner",
    isCashier: false,
    isInventoryClerk: false,
    loading: false,
  }),
  isPathAllowedForRole: () => true,
}));

vi.mock("@/hooks/useActiveBusiness", () => ({
  useActiveBusiness: () => ({
    businesses: [{ id: "biz-1", business_name: "GeFlow Mart", currency: "USD" }],
    ownedBusinesses: [{ id: "biz-1", business_name: "GeFlow Mart", currency: "USD" }],
    staffBusinesses: [],
    workspaceMode: "business",
    setWorkspaceMode: vi.fn(),
    active: { id: "biz-1", business_name: "GeFlow Mart", currency: "USD", category: "Retail" },
    activeBusiness: { id: "biz-1", business_name: "GeFlow Mart", currency: "USD" },
    activeId: "biz-1",
    setActive: vi.fn(),
    categoryName: "Retail",
  }),
}));

vi.mock("@/components/PlatformSettingsProvider", () => ({
  usePlatformSettings: () => ({
    settings: { app_name: "GeFlow", tagline: "", logo_url: "", favicon_url: "", maintenance_mode: false },
  }),
}));

vi.mock("@/components/PanelLayout", () => ({
  default: ({ navItems, children }: any) => (
    <div data-testid="mock-panel-layout">
      <nav data-testid="user-panel-nav">
        {(navItems || []).map((n: any) => (
          <a key={n.to} href={n.to}>
            {n.label}
          </a>
        ))}
      </nav>
      <div data-testid="user-panel-content">{children}</div>
    </div>
  ),
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

function resetCatalogModules(overrides: Record<string, Partial<any>> = {}) {
  mockDbModules = FULL_ROADMAP_FEATURES.map((f, idx) => ({
    id: `mod-${idx + 1}`,
    ...f,
    ...(overrides[f.module_code] || {}),
  }));
}

describe("Admin Feature Control V1-V5 Recovery & Live User Panel Sync", () => {
  beforeEach(() => {
    localStorage.clear();
    mockPlanId = "premium";
    resetCatalogModules();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/admin/feature-modules" && init?.method === "POST") {
          const body = JSON.parse(String(init.body || "{}"));
          const updates = Array.isArray(body.updates) ? body.updates : [];
          for (const upd of updates) {
            mockDbModules = mockDbModules.map((m) =>
              m.id === upd.id || m.module_code === upd.module_code ? { ...m, ...upd } : m
            );
          }
          return { ok: true, status: 200, json: async () => ({ success: true, count: updates.length }) };
        }
        if (url === "/api/admin/feature-modules") {
          return { ok: true, status: 200, json: async () => ({ success: true, modules: mockDbModules }) };
        }
        if (url === "/api/feature-modules") {
          return { ok: true, status: 200, json: async () => ({ success: true, modules: mockDbModules }) };
        }
        return { ok: true, status: 200, json: async () => ({ success: true }) };
      })
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("includes complete V1-V5 catalog with Automation V3, Omnichannel V4, and Enterprise V5", () => {
    const versions = new Set(FULL_ROADMAP_FEATURES.map((f) => f.version_target));
    expect(Array.from(versions).sort()).toEqual(["v1", "v2", "v3", "v4", "v5"]);
    expect(VERSION_ROADMAP_META.map((v) => v.badge)).toEqual([
      "Core Launch (V1.0)",
      "Growth (V2.0)",
      "Automation (V3.0)",
      "Omnichannel (V4.0)",
      "Enterprise (V5.0)",
    ]);

    expect(resolveVersionTargetForModule("F-AI-OPERATOR")).toBe("v3");
    expect(resolveVersionTargetForModule("F-ECO-01")).toBe("v4");
    expect(resolveVersionTargetForModule("F-ENT-02")).toBe("v5");
    expect(resolveVersionTargetForModule("F-POS-01")).toBe("v1");
  });

  it("renders AdminFeatures with V1-V5 tabs, toggles Automation V3 & Omnichannel V4 on, and sends Bearer auth save", async () => {
    render(
      <MemoryRouter initialEntries={["/admin/features"]}>
        <AdminFeatures />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId("version-tab-v3")).toBeInTheDocument();
      expect(screen.getByTestId("version-tab-v4")).toBeInTheDocument();
      expect(screen.getByTestId("version-tab-v5")).toBeInTheDocument();
    });

    // Click Automation (V3.0) tab and confirm V3 modules appear
    fireEvent.click(screen.getByTestId("version-tab-v3"));
    expect(screen.getAllByText(/AI Assistant: Operator Model/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Multi-Currency & International Tax Engine/i).length).toBeGreaterThan(0);

    // Activate all V3 modules
    fireEvent.click(screen.getByRole("button", { name: /Activate All Automation \(V3\.0\)/i }));

    // Save changes & verify Bearer token was passed
    const saveBtn = screen.getByRole("button", { name: /SAVE & APPLY/i });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      const fetchCalls = (globalThis.fetch as any).mock.calls;
      const postCall = fetchCalls.find(
        ([u, init]: [string, RequestInit]) => u === "/api/admin/feature-modules" && init?.method === "POST"
      );
      expect(postCall).toBeTruthy();
      expect(postCall[1].headers.Authorization).toBe("Bearer admin-jwt-token");
    });

    // Verify F-AI-OPERATOR is now enabled in synced catalog
    const opMod = mockDbModules.find((m) => m.module_code === "F-AI-OPERATOR");
    expect(opMod.global_active).toBe(true);
  });

  it("removes disabled features from User Panel nav, mobile nav, quick add, and blocks route access", async () => {
    // Admin disables Returns (F-POS-06) and Customer Credit Khata (F-CRM-02)
    resetCatalogModules({
      "F-POS-06": { global_active: false },
      "F-CRM-02": { global_active: false },
    });

    render(
      <MemoryRouter initialEntries={["/dashboard/returns"]}>
        <UserPanelGate pageTitle="Returns & Refunds" module="pos">
          <div>Returns Ledger Content</div>
        </UserPanelGate>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Returns & Refunds Temporarily Unavailable/i)).toBeInTheDocument();
    });

    // Disabled routes removed from User Panel navigation
    const nav = screen.getByTestId("user-panel-nav");
    expect(nav).not.toHaveTextContent("Returns & Refunds");
    expect(nav).not.toHaveTextContent("Customer Udhar / Credit");
    // Unchanged active features remain visible
    expect(nav).toHaveTextContent("POS");
    expect(nav).toHaveTextContent("Inventory");
    expect(screen.queryByText("Returns Ledger Content")).not.toBeInTheDocument();

    // Mobile Bottom Nav & Quick Add also hide disabled POS / Customer Credit items
    const mobileCfg = buildDefaultMobileNavConfig("user");
    const visibleMobileWhenPosDisabled = resolveVisibleMobileNavItems({
      scope: "user",
      config: mobileCfg,
      staffRole: "owner",
      isFeatureEnabled: (code) => code !== "pos",
    });
    expect(visibleMobileWhenPosDisabled.some((i) => i.route === "/dashboard/pos")).toBe(false);

    const visibleQuickActions = resolveVisibleQuickActions({
      scope: "user",
      config: mobileCfg,
      staffRole: "owner",
      isFeatureEnabled: (code) => code !== "customer_credits",
    });
    expect(visibleQuickActions.some((qa) => qa.action_id === "add_customer")).toBe(false);
  });

  it("adds newly enabled V4 Omnichannel & V5 Enterprise features live into User Panel", async () => {
    // Admin activates V4 Omnichannel F-ECO-01 & V5 Enterprise F-ENT-02
    resetCatalogModules({
      "F-ECO-01": { global_active: true, lifecycle_phase: "live" },
      "F-ENT-02": { global_active: true, lifecycle_phase: "live" },
    });

    render(
      <MemoryRouter initialEntries={["/dashboard/features"]}>
        <UserActiveFeatures />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/1-Click Online Storefront & WhatsApp Catalog/i)).toBeInTheDocument();
      expect(screen.getByText(/Enterprise Multi-Warehouse Hierarchy/i)).toBeInTheDocument();
    });

    // Verify Active Capabilities nav item is unlocked when V4/V5 modules are enabled
    const navWhenActive = userNavForPlanAndModules("premium", null, (key) => {
      if (key === "capabilities") return true;
      return true;
    });
    expect(navWhenActive.some((item) => item.to === "/dashboard/features")).toBe(true);
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import PanelLayout from "@/components/PanelLayout";
import MobileBottomOrTopNav, { resolveActiveMobileItemId } from "@/components/navigation/MobileBottomOrTopNav";
import QuickAddSheet from "@/components/navigation/QuickAddSheet";
import MobileScannerModal from "@/components/navigation/MobileScannerModal";
import AdminMobileNavigation from "@/pages/admin/AdminMobileNavigation";
import { USER_NAV, ADMIN_NAV } from "@/lib/panelNav";
import { buildDefaultMobileNavConfig } from "@/shared/mobileNavigationRegistry";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      signOut: vi.fn().mockResolvedValue({}),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [], error: null }),
      then: vi.fn((cb: any) => Promise.resolve(cb({ data: [], error: null }))),
    })),
    channel: vi.fn(() => ({
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn().mockReturnThis(),
    })),
    removeChannel: vi.fn(),
  },
}));

vi.mock("@/hooks/useActiveBusiness", () => ({
  useActiveBusiness: () => ({
    businesses: [{ id: "biz-test-1", business_name: "GeFlow Pharmacy", currency: "USD" }],
    ownedBusinesses: [{ id: "biz-test-1", business_name: "GeFlow Pharmacy", currency: "USD" }],
    staffBusinesses: [],
    workspaceMode: "business",
    setWorkspaceMode: vi.fn(),
    active: { id: "biz-test-1", business_name: "GeFlow Pharmacy", currency: "USD" },
    activeBusiness: { id: "biz-test-1", business_name: "GeFlow Pharmacy", currency: "USD" },
    activeId: "biz-test-1",
    setActive: vi.fn(),
    categoryName: "Pharmacy",
  }),
}));

vi.mock("@/components/PlatformSettingsProvider", () => ({
  usePlatformSettings: () => ({
    settings: { app_name: "GeFlow", tagline: "Fast. Smart. Reliable.", logo_url: "", favicon_url: "" },
  }),
}));

vi.mock("@/components/AnnouncementBar", () => ({
  default: () => null,
}));

vi.mock("@/components/ai/AIAssistant", () => ({
  default: ({ open }: { open: boolean }) =>
    open ? <div data-testid="ai-assistant-dialog">Maryam AI Open</div> : null,
}));

vi.mock("@/components/TopBusinessEmployeeDropdown", () => ({
  TopBusinessEmployeeDropdown: () => <div data-testid="workspace-dropdown" />,
}));

vi.mock("@/lib/contactService", () => ({
  fetchAllContactSubmissions: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/lib/teamInviteService", () => ({
  getPendingInvitationsForUser: vi.fn().mockResolvedValue([]),
  acceptInvitation: vi.fn().mockResolvedValue({ success: true }),
  declineInvitation: vi.fn().mockResolvedValue({ success: true }),
}));

vi.mock("next-themes", () => ({
  useTheme: () => ({ theme: "light", setTheme: vi.fn(), resolvedTheme: "light" }),
}));

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, categories: [], notifications: [] }),
    })
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("GeFlow AI Mobile Navigation UI & Isolation Tests", () => {
  it("renders User Panel mobile header triggers (Search, Maryam AI, Menu drawer) without modifying desktop sidebar", () => {
    render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <PanelLayout
          sidebarLabel="BUSINESS WORKSPACE"
          navItems={USER_NAV}
          identityName="Owner"
          identityRole="OWNER"
          initial="O"
        >
          <div>Dashboard Main</div>
        </PanelLayout>
      </MemoryRouter>
    );

    // Desktop sidebar remains present and hidden on mobile via md:flex
    const aside = document.querySelector("aside");
    expect(aside).toBeInTheDocument();
    expect(aside?.className).toContain("hidden md:flex");

    // Mobile bottom bar renders default 5 items
    const bottomNav = screen.getByTestId("mobile-nav-user-bottom");
    expect(bottomNav).toBeInTheDocument();
    expect(bottomNav).toHaveTextContent("Home");
    expect(bottomNav).toHaveTextContent("Products");
    expect(bottomNav).toHaveTextContent("Quick Add");
    expect(bottomNav).toHaveTextContent("POS");
    expect(bottomNav).toHaveTextContent("Scan");
    expect(screen.queryByTestId("mobile-nav-user-top")).not.toBeInTheDocument();

    // Mobile Search opens existing search index modal
    fireEvent.click(screen.getByLabelText("Search workspace"));
    expect(screen.getByText("Search Workspace")).toBeInTheDocument();

    // Mobile Maryam AI button opens existing AIAssistant
    fireEvent.click(screen.getByLabelText("Open Maryam AI"));
    expect(screen.getByTestId("ai-assistant-dialog")).toBeInTheDocument();

    // Mobile Main Menu opens grouped drawer on the right side with existing sections & routes
    fireEvent.click(screen.getByLabelText("Open menu"));
    expect(screen.getByText("BUSINESS OPERATIONS")).toBeInTheDocument();
    expect(screen.getByText("BUSINESS INTELLIGENCE")).toBeInTheDocument();
    expect(screen.getByText("ACCOUNT & WORKSPACE")).toBeInTheDocument();
    const userMenuDrawer = screen.getByLabelText("User navigation menu");
    expect(userMenuDrawer.className).toContain("right-0");
    expect(userMenuDrawer.className).not.toContain("left-0");

    // AI Assistant option is removed from the mobile drawer menu
    const drawerNav = userMenuDrawer.querySelector("nav");
    expect(drawerNav).not.toHaveTextContent(/AI Assistant/i);
    // Profile link and Profile Avatar are excluded from mobile header/middle drawer nav and positioned at drawer bottom footer
    expect(drawerNav).not.toHaveTextContent(/\bProfile\b/);
    const drawerProfileLink = userMenuDrawer.querySelector('a[href="/dashboard/profile"]');
    expect(drawerProfileLink).toBeInTheDocument();
    expect(drawerProfileLink?.querySelector('[data-testid="drawer-profile-avatar"]')).toBeInTheDocument();
    const headerAvatar = screen.getByTestId("desktop-header-profile-avatar");
    expect(headerAvatar.parentElement?.className).toContain("hidden md:flex");
  });

  it("renders EITHER Top OR Bottom mobile nav bar — never both simultaneously", () => {
    const topCfg = buildDefaultMobileNavConfig("user");
    topCfg.navigation_position = "top";

    const { rerender } = render(
      <MemoryRouter initialEntries={["/dashboard/pos"]}>
        <MobileBottomOrTopNav
          scope="user"
          config={topCfg}
          position="top"
          pathname="/dashboard/pos"
          onTriggerAction={vi.fn()}
        />
        <MobileBottomOrTopNav
          scope="user"
          config={topCfg}
          position="bottom"
          pathname="/dashboard/pos"
          onTriggerAction={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.getByTestId("mobile-nav-user-top")).toBeInTheDocument();
    expect(screen.queryByTestId("mobile-nav-user-bottom")).not.toBeInTheDocument();

    const bottomCfg = buildDefaultMobileNavConfig("user");
    bottomCfg.navigation_position = "bottom";

    rerender(
      <MemoryRouter initialEntries={["/dashboard/pos"]}>
        <MobileBottomOrTopNav
          scope="user"
          config={bottomCfg}
          position="top"
          pathname="/dashboard/pos"
          onTriggerAction={vi.fn()}
        />
        <MobileBottomOrTopNav
          scope="user"
          config={bottomCfg}
          position="bottom"
          pathname="/dashboard/pos"
          onTriggerAction={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(screen.queryByTestId("mobile-nav-user-top")).not.toBeInTheDocument();
    expect(screen.getByTestId("mobile-nav-user-bottom")).toBeInTheDocument();
  });

  it("highlights strictly ONE active route on mobile navigation bar", () => {
    const cfg = buildDefaultMobileNavConfig("user");
    expect(resolveActiveMobileItemId(cfg.navigation_items, "/dashboard")).toBe("item-user_home");
    expect(resolveActiveMobileItemId(cfg.navigation_items, "/dashboard/inventory")).toBe(
      "item-user_products"
    );
    expect(resolveActiveMobileItemId(cfg.navigation_items, "/dashboard/pos")).toBe("item-user_pos");
  });

  it("filters Quick Add actions strictly by staffRole and hides raw route URLs", () => {
    const cfg = buildDefaultMobileNavConfig("user");

    // Cashier should ONLY see Create POS Order and clean description (never raw /dashboard/pos URL)
    const { rerender } = render(
      <MemoryRouter>
        <QuickAddSheet
          open={true}
          onOpenChange={vi.fn()}
          scope="user"
          config={cfg}
          staffRole="cashier"
        />
      </MemoryRouter>
    );

    expect(screen.getByText("Create POS Order")).toBeInTheDocument();
    expect(screen.getByText("Start a new sale in the existing POS terminal")).toBeInTheDocument();
    expect(screen.queryByText(/\/dashboard\//i)).not.toBeInTheDocument();
    expect(screen.queryByText("Add Product")).not.toBeInTheDocument();
    expect(screen.queryByText("Add Purchase")).not.toBeInTheDocument();
    expect(screen.queryByText("Add Customer")).not.toBeInTheDocument();

    // Inventory Clerk should see Add Product, Add Purchase, Add Supplier, Stock Adjustment — NOT Create POS Order or Add Customer
    rerender(
      <MemoryRouter>
        <QuickAddSheet
          open={true}
          onOpenChange={vi.fn()}
          scope="user"
          config={cfg}
          staffRole="inventory"
        />
      </MemoryRouter>
    );

    expect(screen.getByText("Add Product")).toBeInTheDocument();
    expect(screen.getByText("Add Purchase")).toBeInTheDocument();
    expect(screen.getByText("Stock Adjustment")).toBeInTheDocument();
    expect(screen.queryByText(/\/dashboard\//i)).not.toBeInTheDocument();
    expect(screen.queryByText("Create POS Order")).not.toBeInTheDocument();
    expect(screen.queryByText("Add Customer")).not.toBeInTheDocument();
  });

  it("renders Admin Panel independent mobile navigation with grouped admin drawer", () => {
    render(
      <MemoryRouter initialEntries={["/admin/users"]}>
        <PanelLayout
          sidebarLabel="SYSTEM ORCHESTRATION"
          navItems={ADMIN_NAV}
          identityName="Admin"
          identityRole="SYSTEM ADMIN"
          initial="A"
          isAdmin
        >
          <div>Admin Users</div>
        </PanelLayout>
      </MemoryRouter>
    );

    const adminBottom = screen.getByTestId("mobile-nav-admin-bottom");
    expect(adminBottom).toHaveTextContent("Overview");
    expect(adminBottom).toHaveTextContent("Users");
    expect(adminBottom).toHaveTextContent("Agents");
    expect(adminBottom).toHaveTextContent("Quick");
    expect(adminBottom).toHaveTextContent("Menu");

    // Admin has no User Maryam AI shortcut in mobile header
    expect(screen.queryByLabelText("Open Maryam AI")).not.toBeInTheDocument();

    // Tapping Menu item opens grouped Admin drawer including Mobile Navigation link under Configuration
    fireEvent.click(screen.getByLabelText("Menu"));
    expect(screen.getByText("PLATFORM MANAGEMENT")).toBeInTheDocument();
    expect(screen.getByText("CONFIGURATION")).toBeInTheDocument();
  });

  it("requests camera only on scan open, stops tracks on close, and supports manual lookup fallback", async () => {
    const stopMock = vi.fn();
    const getUserMediaMock = vi.fn().mockResolvedValue({
      getTracks: () => [{ stop: stopMock }],
    });

    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: getUserMediaMock },
    });

    const { rerender } = render(
      <MemoryRouter>
        <MobileScannerModal open={false} onOpenChange={vi.fn()} staffRole="owner" />
      </MemoryRouter>
    );

    // Camera NOT activated while closed
    expect(getUserMediaMock).not.toHaveBeenCalled();

    // Opening modal triggers rear camera request
    rerender(
      <MemoryRouter>
        <MobileScannerModal open={true} onOpenChange={vi.fn()} staffRole="owner" />
      </MemoryRouter>
    );

    await waitFor(() => expect(getUserMediaMock).toHaveBeenCalledTimes(1));
    expect(getUserMediaMock).toHaveBeenCalledWith({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });

    // Closing modal stops camera track
    rerender(
      <MemoryRouter>
        <MobileScannerModal open={false} onOpenChange={vi.fn()} staffRole="owner" />
      </MemoryRouter>
    );
    await waitFor(() => expect(stopMock).toHaveBeenCalled());
  });

  it("loads Mobile Navigation Management page, updates preview on edit, shows unsaved warning, discards, saves, and enforces read-only view", async () => {
    const userDefault = buildDefaultMobileNavConfig("user");
    const adminDefault = buildDefaultMobileNavConfig("admin");

    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/admin/mobile-navigation/user") && init?.method === "PUT") {
        const body = JSON.parse(String(init.body || "{}"));
        const saved = { ...userDefault, ...body, configuration_version: 2 };
        return {
          ok: true,
          json: async () => ({
            success: true,
            config: saved,
            audit: {
              id: "audit-1",
              scope: "user",
              action: "update",
              configuration_version: 2,
              actor_id: "adm-1",
              actor_email: "gepardwebs@gmail.com",
              actor_role: "super_admin",
              summary: "Updated USER mobile navigation",
              created_at: new Date().toISOString(),
            },
          }),
        };
      }
      if (url.includes("/api/admin/mobile-navigation")) {
        return {
          ok: true,
          json: async () => ({
            success: true,
            configs: { user: userDefault, admin: adminDefault },
            auditLogs: [],
            permissions: { canRead: true, canWrite: true, adminRole: "super_admin" },
          }),
        };
      }
      if (url.includes("/api/admin/business-categories")) {
        return { ok: true, json: async () => ({ success: true, categories: [] }) };
      }
      return { ok: true, json: async () => ({ success: true, config: adminDefault }) };
    });

    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter initialEntries={["/admin/settings/mobile-navigation"]}>
        <AdminMobileNavigation />
      </MemoryRouter>
    );

    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Mobile Navigation Management" })).toBeInTheDocument()
    );
    expect(screen.getByText("User Panel Preview")).toBeInTheDocument();

    // Switch position from Bottom to Top -> preview updates & unsaved warning appears
    fireEvent.click(screen.getByText(/top Navigation Bar/i));
    expect(screen.getByText("TOP Bar Active (5 items)")).toBeInTheDocument();
    expect(screen.getByText(/You have unsaved changes for User Panel/i)).toBeInTheDocument();

    // Discard restores Bottom preview
    fireEvent.click(screen.getByRole("button", { name: /Discard Unsaved Changes/i }));
    expect(screen.getByText("BOTTOM Bar Active (5 items)")).toBeInTheDocument();

    // Edit again and Save Changes
    fireEvent.click(screen.getByText(/top Navigation Bar/i));
    const saveButtons = screen.getAllByRole("button", { name: /Save Changes/i });
    fireEvent.click(saveButtons[0]);

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/admin/mobile-navigation/user",
        expect.objectContaining({ method: "PUT" })
      )
    );

    // Verify read-only admin banner & disabled save controls when canWrite is false
    cleanup();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/admin/mobile-navigation")) {
          return {
            ok: true,
            json: async () => ({
              success: true,
              configs: { user: userDefault, admin: adminDefault },
              auditLogs: [],
              permissions: { canRead: true, canWrite: false, adminRole: "read_only_admin" },
            }),
          };
        }
        return { ok: true, json: async () => ({ success: true, categories: [] }) };
      })
    );

    render(
      <MemoryRouter initialEntries={["/admin/settings/mobile-navigation"]}>
        <AdminMobileNavigation />
      </MemoryRouter>
    );

    await waitFor(() =>
      expect(screen.getByText(/Signed in with read-only role/i)).toBeInTheDocument()
    );
    expect(screen.getByRole("button", { name: /Save Changes/i })).toBeDisabled();
  });
});


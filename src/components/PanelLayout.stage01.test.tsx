import { describe, it, expect, vi, beforeEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useNavigate } from "react-router-dom";
import PanelLayout, {
  normalizeNavPath,
  isNavItemActive,
  getActiveNavChildTo,
  getActiveNavItemTo,
} from "./PanelLayout";
import { USER_NAV, ADMIN_NAV } from "@/lib/panelNav";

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
    businesses: [],
    ownedBusinesses: [],
    staffBusinesses: [],
    workspaceMode: "business",
    setWorkspaceMode: vi.fn(),
    activeBusiness: null,
    activeId: null,
    setActive: vi.fn(),
  }),
}));

vi.mock("@/components/PlatformSettingsProvider", () => ({
  usePlatformSettings: () => ({
    settings: { app_name: "GeFlow", tagline: "", logo_url: "", favicon_url: "" },
  }),
}));

vi.mock("@/components/AnnouncementBar", () => ({
  default: () => null,
}));

vi.mock("@/components/ai/AIAssistant", () => ({
  default: () => null,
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
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, categories: [], notifications: [] }),
    })
  );
});

describe("Sidebar navigation route matching helpers (Stage 01 Bug B)", () => {
  it("normalizes trailing slashes, queries, and hashes", () => {
    expect(normalizeNavPath("/dashboard/")).toBe("/dashboard");
    expect(normalizeNavPath("/dashboard/inventory/?tab=all#top")).toBe("/dashboard/inventory");
    expect(normalizeNavPath("/")).toBe("/");
  });

  it("never highlights Dashboard when on /dashboard/inventory or any sub-route", () => {
    const dashboardItem = USER_NAV.find((i) => i.to === "/dashboard")!;
    const inventoryItem = USER_NAV.find((i) => i.to === "/dashboard/inventory")!;

    expect(isNavItemActive(dashboardItem, USER_NAV, "/dashboard")).toBe(true);
    expect(isNavItemActive(dashboardItem, USER_NAV, "/dashboard/")).toBe(true);
    expect(isNavItemActive(inventoryItem, USER_NAV, "/dashboard")).toBe(false);

    expect(isNavItemActive(dashboardItem, USER_NAV, "/dashboard/inventory")).toBe(false);
    expect(isNavItemActive(inventoryItem, USER_NAV, "/dashboard/inventory")).toBe(true);

    expect(isNavItemActive(dashboardItem, USER_NAV, "/dashboard/inventory/batch-42")).toBe(false);
    expect(isNavItemActive(inventoryItem, USER_NAV, "/dashboard/inventory/batch-42")).toBe(true);
  });

  it("highlights only the single exact child inside grouped nav items with prefix overlap", () => {
    const announcementsItem = USER_NAV.find((i) => i.to === "/dashboard/announcements")!;
    expect(
      getActiveNavChildTo(announcementsItem.children, "/dashboard/announcements")
    ).toBe("/dashboard/announcements");
    expect(
      getActiveNavChildTo(announcementsItem.children, "/dashboard/announcements/notifications")
    ).toBe("/dashboard/announcements/notifications");

    const bizCatsItem = ADMIN_NAV.find((i) => i.to === "/admin/business-categories")!;
    const adminDashboard = ADMIN_NAV.find((i) => i.to === "/admin")!;
    expect(isNavItemActive(adminDashboard, ADMIN_NAV, "/admin/business-categories/uom")).toBe(false);
    expect(isNavItemActive(bizCatsItem, ADMIN_NAV, "/admin/business-categories/uom")).toBe(true);
    expect(
      getActiveNavChildTo(bizCatsItem.children, "/admin/business-categories/uom")
    ).toBe("/admin/business-categories/uom");
  });

  it("handles mixed case, repeated slashes, and route aliases while maintaining a single active item", () => {
    expect(getActiveNavItemTo(USER_NAV, "/Dashboard/Inventory/")).toBe("/dashboard/inventory");
    expect(getActiveNavItemTo(USER_NAV, "/dashboard//inventory?tab=low")).toBe("/dashboard/inventory");
    expect(getActiveNavItemTo(USER_NAV, "/Dashboard/")).toBe("/dashboard");
    expect(getActiveNavItemTo(USER_NAV, "/dashboard/purchase")).toBe("/dashboard/purchases");
    expect(getActiveNavItemTo(USER_NAV, "/dashboard/udhar")).toBe("/dashboard/customer-credits");
    expect(getActiveNavItemTo(USER_NAV, "/businesses")).toBe("/dashboard/businesses");
    expect(getActiveNavItemTo(ADMIN_NAV, "/admin/dashboard")).toBe("/admin");
    expect(getActiveNavItemTo(ADMIN_NAV, "/admin/uom")).toBe("/admin/business-categories");
  });

  it("guarantees strictly ONE top-level active item across every USER_NAV and ADMIN_NAV route", () => {
    for (const item of USER_NAV) {
      const paths = [item.to, ...(item.children?.map((c) => c.to) ?? [])];
      for (const p of paths) {
        const activeTop = USER_NAV.filter((candidate) => isNavItemActive(candidate, USER_NAV, p));
        expect(activeTop).toHaveLength(1);
        expect(activeTop[0].to).toBe(item.to);
      }
    }

    for (const item of ADMIN_NAV) {
      const paths = [item.to, ...(item.children?.map((c) => c.to) ?? [])];
      for (const p of paths) {
        const activeTop = ADMIN_NAV.filter((candidate) => isNavItemActive(candidate, ADMIN_NAV, p));
        expect(activeTop).toHaveLength(1);
        expect(activeTop[0].to).toBe(item.to);
      }
    }
  });
});

function RouterControlHarness() {
  const navigate = useNavigate();
  return (
    <div>
      <button type="button" onClick={() => navigate("/dashboard")}>
        Go Dashboard
      </button>
      <button type="button" onClick={() => navigate("/dashboard/inventory")}>
        Go Inventory
      </button>
      <button type="button" onClick={() => navigate(-1)}>
        Go Back
      </button>
    </div>
  );
}

describe("PanelLayout active sidebar state (Stage 01 Bug B)", () => {
  it("highlights only Inventory (never Dashboard) when navigating directly to /dashboard/inventory", () => {
    render(
      <MemoryRouter initialEntries={["/dashboard/inventory"]}>
        <PanelLayout
          sidebarLabel="BUSINESS WORKSPACE"
          navItems={USER_NAV}
          identityName="Owner"
          identityRole="OWNER"
          initial="O"
        >
          <div>Inventory Content</div>
        </PanelLayout>
      </MemoryRouter>
    );

    const activeLinks = document.querySelectorAll('aside nav [aria-current="page"]');
    expect(activeLinks).toHaveLength(1);
    expect(activeLinks[0].textContent).toContain("Inventory");
    expect(activeLinks[0].textContent).not.toContain("Dashboard");
  });

  it("updates active state cleanly across internal navigation and back navigation, and preserves single active item when collapsed", () => {
    render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <Routes>
          <Route
            path="*"
            element={
              <PanelLayout
                sidebarLabel="BUSINESS WORKSPACE"
                navItems={USER_NAV}
                identityName="Owner"
                identityRole="OWNER"
                initial="O"
              >
                <RouterControlHarness />
              </PanelLayout>
            }
          />
        </Routes>
      </MemoryRouter>
    );

    // Initially on /dashboard -> only Dashboard is active
    let activeLinks = document.querySelectorAll('aside nav [aria-current="page"]');
    expect(activeLinks).toHaveLength(1);
    expect(activeLinks[0].textContent).toContain("Dashboard");

    // Navigate to /dashboard/inventory -> only Inventory is active
    fireEvent.click(screen.getByText("Go Inventory"));
    activeLinks = document.querySelectorAll('aside nav [aria-current="page"]');
    expect(activeLinks).toHaveLength(1);
    expect(activeLinks[0].textContent).toContain("Inventory");

    // Collapse desktop sidebar -> only Inventory remains active
    const aside = document.querySelector("aside")!;
    const collapseBtn = aside.querySelector("button")!;
    fireEvent.click(collapseBtn);
    activeLinks = document.querySelectorAll('aside nav [aria-current="page"]');
    expect(activeLinks).toHaveLength(1);
    expect(activeLinks[0].getAttribute("title")).toBe("Inventory");

    // Browser back -> returns to /dashboard -> only Dashboard is active
    fireEvent.click(screen.getByText("Go Back"));
    activeLinks = document.querySelectorAll('aside nav [aria-current="page"]');
    expect(activeLinks).toHaveLength(1);
    expect(activeLinks[0].getAttribute("title")).toBe("Dashboard");
  });

  it("highlights Referral parent and exact child on nested route /dashboard/referrals/program without highlighting Dashboard", () => {
    render(
      <MemoryRouter initialEntries={["/dashboard/referrals/program"]}>
        <PanelLayout
          sidebarLabel="BUSINESS WORKSPACE"
          navItems={USER_NAV}
          identityName="Owner"
          identityRole="OWNER"
          initial="O"
        >
          <div>Referral Program</div>
        </PanelLayout>
      </MemoryRouter>
    );

    const activeEls = Array.from(document.querySelectorAll('aside nav [aria-current="page"]'));
    const labels = activeEls.map((el) => el.textContent?.trim());
    expect(labels).toContain("Referral");
    expect(labels).toContain("Referral Program");
    expect(labels).not.toContain("Dashboard");
    expect(labels).not.toContain("Inventory");
  });

  it("renders uploaded profile avatar in sidebar bottom Profile & Identity and live-updates in both User and Admin panels", () => {
    localStorage.setItem("geflow_user_avatar", "https://cdn.example.com/user-avatar.png");
    const { unmount } = render(
      <MemoryRouter initialEntries={["/dashboard"]}>
        <PanelLayout
          sidebarLabel="BUSINESS WORKSPACE"
          navItems={USER_NAV}
          identityName="Owner"
          identityRole="OWNER"
          initial="O"
        >
          <div>Dashboard</div>
        </PanelLayout>
      </MemoryRouter>
    );

    const drawerAvatar = screen.getByTestId("drawer-profile-avatar");
    expect(drawerAvatar.querySelector("img")).toHaveAttribute("src", "https://cdn.example.com/user-avatar.png");
    const headerAvatar = screen.getByTestId("desktop-header-profile-avatar");
    expect(headerAvatar.querySelector("img")).toHaveAttribute("src", "https://cdn.example.com/user-avatar.png");

    fireEvent(
      window,
      new CustomEvent("geflow:profile-updated", {
        detail: { scope: "user", avatarUrl: "https://cdn.example.com/user-avatar-v2.png" },
      })
    );
    expect(drawerAvatar.querySelector("img")).toHaveAttribute("src", "https://cdn.example.com/user-avatar-v2.png");
    unmount();

    localStorage.setItem("geflow_admin_avatar", "https://cdn.example.com/admin-avatar.png");
    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <PanelLayout
          sidebarLabel="PLATFORM ADMIN"
          navItems={ADMIN_NAV}
          identityName="SG Bilal"
          identityRole="FOUNDER"
          initial="S"
          isAdmin
        >
          <div>Admin</div>
        </PanelLayout>
      </MemoryRouter>
    );

    const adminDrawerAvatar = screen.getByTestId("drawer-profile-avatar");
    expect(adminDrawerAvatar.querySelector("img")).toHaveAttribute("src", "https://cdn.example.com/admin-avatar.png");
    localStorage.removeItem("geflow_user_avatar");
    localStorage.removeItem("geflow_admin_avatar");
  });
});

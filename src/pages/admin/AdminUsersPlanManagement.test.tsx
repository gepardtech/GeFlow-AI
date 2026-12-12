import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, cleanup, waitFor, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const { mockToast } = vi.hoisted(() => ({
  mockToast: vi.fn(),
}));

let mockUsersResponse: any[] = [];

vi.mock("@/components/PanelLayout", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/components/ExportReportDialog", () => ({
  default: () => <button type="button">Export</button>,
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));

vi.mock("@/lib/panelNav", () => ({
  ADMIN_NAV: [],
  ADMIN_IDENTITY: { brand: "GeFlow", subtitle: "Admin" },
}));

vi.mock("@/lib/appUrl", () => ({
  getPasswordResetRedirectUrl: () => "http://localhost:3000/reset-password",
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({
        data: { session: { access_token: "admin-tok-123", user: { id: "admin-1", email: "gepardwebs@gmail.com" } } },
      }),
      resetPasswordForEmail: vi.fn().mockResolvedValue({ error: null }),
    },
    from: vi.fn(() => {
      const chain: any = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockReturnThis(),
        update: vi.fn().mockReturnThis(),
        insert: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        then: vi.fn((cb: any) => Promise.resolve(cb({ data: [], error: null }))),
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

import AdminUsers from "@/pages/admin/AdminUsers";

describe("Admin Panel -> Users: Manual Plan, Trial & Extension UI", () => {
  beforeEach(() => {
    localStorage.clear();
    if (typeof globalThis.ResizeObserver === "undefined") {
      globalThis.ResizeObserver = class ResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    }

    const futureMonthIso = new Date(Date.now() + 10 * 86400000).toISOString();
    mockUsersResponse = [
      {
        user_id: "usr-free-1",
        full_name: "Alice Merchant",
        email: "alice@store.test",
        plan: "free",
        status: "active",
        usage: 1,
        listed_products: 12,
        created_at: "2026-01-01T00:00:00.000Z",
        last_active: "2026-01-15T00:00:00.000Z",
        role: "user",
      },
      {
        user_id: "usr-monthly-2",
        full_name: "Bob Retail",
        email: "bob@retail.test",
        plan: "standard_monthly",
        status: "active",
        usage: 2,
        listed_products: 48,
        created_at: "2026-01-02T00:00:00.000Z",
        last_active: "2026-01-15T00:00:00.000Z",
        subscription_tier: "standard",
        subscription_cycle: "monthly",
        subscription_status: "active",
        subscription_start: new Date(Date.now() - 20 * 86400000).toISOString(),
        subscription_expiry: futureMonthIso,
        is_trial: false,
        role: "user",
      },
      {
        user_id: "usr-expired-3",
        full_name: "Charlie Expired",
        email: "charlie@expired.test",
        plan: "free",
        status: "active",
        usage: 0,
        listed_products: 5,
        created_at: "2025-10-01T00:00:00.000Z",
        last_active: "2026-01-15T00:00:00.000Z",
        subscription_tier: "standard",
        subscription_cycle: "monthly",
        subscription_status: "expired",
        subscription_start: "2025-11-01T00:00:00.000Z",
        subscription_expiry: "2025-12-01T00:00:00.000Z",
        is_expired: true,
        previous_paid_plan: "standard_monthly",
        previous_expiry_date: "2025-12-01T00:00:00.000Z",
        is_trial: false,
        role: "user",
      },
    ];
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("grants custom Days/Months/Years Trial Access to a Free user via Manage Plan dialog", async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/admin/users-overview")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, users: mockUsersResponse }),
        };
      }
      if (url.includes("/api/admin/users") && init?.method === "POST") {
        const body = JSON.parse(String(init.body || "{}"));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            user_id: body.user_id,
            plan: `${body.tier}_${body.durationMode}`,
            subscription: {
              cycle: body.durationMode,
              status: body.isTrial ? "trialing" : "active",
              isTrial: Boolean(body.isTrial),
              expiryDate: new Date(Date.now() + 14 * 86400000).toISOString(),
              customDurationLabel: "14 Days",
            },
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter>
        <AdminUsers />
      </MemoryRouter>
    );

    await waitFor(() =>
      expect(screen.getByTestId("admin-users-mobile-list")).toHaveTextContent("Alice Merchant")
    );

    // Open Manage Plan dialog using quick Plan button for Alice
    const planButtons = screen.getAllByRole("button", { name: /^Plan$/i });
    fireEvent.click(planButtons[0]);

    const dialog = await screen.findByTestId("manage-plan-dialog");
    expect(dialog).toHaveTextContent("Alice Merchant");

    // Select Standard tier + 14 Days preset + Trial Access
    fireEvent.click(screen.getByRole("button", { name: /standard/i }));
    fireEvent.click(screen.getByRole("button", { name: "14 Days" }));
    fireEvent.click(screen.getByRole("button", { name: /Trial Access/i }));

    const preview = screen.getByTestId("manage-plan-preview");
    expect(preview).toHaveTextContent(/Standard.*Trial/i);
    expect(preview).toHaveTextContent(/14 Days/i);
    expect(preview).toHaveTextContent(/TRIAL ACCESS/i);

    fireEvent.click(screen.getByRole("button", { name: /Apply Plan Change/i }));

    await waitFor(() => {
      const postCall = fetchMock.mock.calls.find((c) => String(c[0]).includes("/api/admin/users") && c[1]?.method === "POST");
      expect(postCall).toBeTruthy();
      const sent = JSON.parse(String(postCall![1]!.body));
      expect(sent).toMatchObject({
        action: "managePlan",
        user_id: "usr-free-1",
        operation: "set",
        tier: "standard",
        durationMode: "custom",
        customValue: 14,
        customUnit: "days",
        isTrial: true,
      });
    });
  });

  it("supports extending an active Monthly user before expiry (preserving remaining days) and downgrading to Free", async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/admin/users-overview")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, users: mockUsersResponse }),
        };
      }
      if (url.includes("/api/admin/users") && init?.method === "POST") {
        const body = JSON.parse(String(init.body || "{}"));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            user_id: body.user_id,
            plan: body.tier === "free" ? "free" : `${body.tier}_${body.durationMode}`,
            subscription: {
              cycle: body.durationMode,
              status: body.isTrial ? "trialing" : "active",
              isTrial: false,
              expiryDate: body.tier === "free" ? null : new Date(Date.now() + 40 * 86400000).toISOString(),
            },
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter>
        <AdminUsers />
      </MemoryRouter>
    );

    await waitFor(() =>
      expect(screen.getByTestId("admin-users-mobile-list")).toHaveTextContent("Bob Retail")
    );
    const planButtons = screen.getAllByRole("button", { name: /^Plan$/i });
    // Second row is Bob Retail (active Standard Monthly with ~10 days remaining)
    fireEvent.click(planButtons[1]);

    await screen.findByTestId("manage-plan-dialog");
    // Dialog defaults to Extend Current Plan + Manual Paid Access for active non-lifetime user
    const preview = screen.getByTestId("manage-plan-preview");
    expect(preview).toHaveTextContent(/Extends from current expiry/i);

    fireEvent.click(screen.getByRole("button", { name: /Extend Plan Now/i }));

    await waitFor(() => {
      const postCalls = fetchMock.mock.calls.filter((c) => String(c[0]).includes("/api/admin/users") && c[1]?.method === "POST");
      expect(postCalls.length).toBeGreaterThanOrEqual(1);
      const sent = JSON.parse(String(postCalls[0][1]!.body));
      expect(sent).toMatchObject({
        action: "managePlan",
        user_id: "usr-monthly-2",
        operation: "extend",
        tier: "standard",
        durationMode: "monthly",
        isTrial: false,
      });
    });

    // Re-open dialog for Bob and verify manual Downgrade to Free
    fireEvent.click(screen.getAllByRole("button", { name: /^Plan$/i })[1]);
    await screen.findByTestId("manage-plan-dialog");
    fireEvent.click(screen.getByRole("button", { name: /Assign \/ Change Plan/i }));
    fireEvent.click(screen.getByRole("button", { name: /^free/i }));
    fireEvent.click(screen.getByRole("button", { name: /Apply Plan Change/i }));

    await waitFor(() => {
      const postCalls = fetchMock.mock.calls.filter((c) => String(c[0]).includes("/api/admin/users") && c[1]?.method === "POST");
      const last = JSON.parse(String(postCalls[postCalls.length - 1][1]!.body));
      expect(last).toMatchObject({
        action: "managePlan",
        user_id: "usr-monthly-2",
        operation: "set",
        tier: "free",
      });
    });
  });

  it("displays active time/duration and expiry date (including expired-to-Free history) in the Plan column", async () => {
    const fetchMock = vi.fn().mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/admin/users-overview")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, users: mockUsersResponse }),
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <MemoryRouter>
        <AdminUsers />
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getAllByTestId("user-plan-cell").length).toBe(3));
    const planCells = screen.getAllByTestId("user-plan-cell");

    // 1. Free user shows active free timeline and no expiry
    expect(planCells[0]).toHaveTextContent(/Free \(Forever\)/i);
    expect(planCells[0]).toHaveTextContent(/Active: Free/i);
    expect(planCells[0]).toHaveTextContent(/No expiry/i);

    // 2. Active Monthly user shows active 1 Month + elapsed days and upcoming expiry countdown
    expect(planCells[1]).toHaveTextContent(/Standard \(Monthly\)/i);
    expect(planCells[1]).toHaveTextContent(/Active: 1 Month.*20d active/i);
    expect(planCells[1]).toHaveTextContent(/Expires:.*10d left/i);

    // 3. Expired user shows Free (Forever), EXPIRED badge, previous paid plan & expired date -> Moved to Free
    expect(planCells[2]).toHaveTextContent(/Free \(Forever\)/i);
    expect(planCells[2]).toHaveTextContent(/EXPIRED/i);
    expect(planCells[2]).toHaveTextContent(/Prev: Standard \(Monthly\)/i);
    expect(planCells[2]).toHaveTextContent(/Expired Dec 1, 2025.*Moved to Free/i);
  });
});

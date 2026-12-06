import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import UserNotifications from "@/pages/user/UserNotifications";
import UserReferralProgramPage from "@/pages/user/referrals/UserReferralProgramPage";

vi.mock("@/components/UserPanelGate", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("@/hooks/useActiveBusiness", () => ({
  useActiveBusiness: () => ({
    active: { id: "biz-1", business_name: "GeFlow Demo", currency: "USD" },
    activeId: "biz-1",
    businesses: [{ id: "biz-1", business_name: "GeFlow Demo", currency: "USD" }],
  }),
}));

vi.mock("@/lib/aiReportSchedulerService", () => ({
  getStoredAIReports: () => [],
  getStoredRestockReports: () => [],
}));

vi.mock("@/lib/teamInviteService", () => ({
  getPendingInvitationsForUser: vi.fn().mockResolvedValue([]),
  acceptInvitation: vi.fn().mockResolvedValue({ success: true }),
  declineInvitation: vi.fn().mockResolvedValue({ success: true }),
}));

vi.mock("@/lib/stockAlertService", () => ({
  clearStoredStockAlerts: vi.fn(),
  getResolvedStockAlertSettings: () => ({ inAppAlerts: true }),
  getStoredStockAlerts: () => [],
  markStockAlertsSeen: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1", email: "demo@geflow.ai" } } }),
      getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: "tok" } } }),
    },
    from: vi.fn((table: string) => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({
        data:
          table === "announcements"
            ? [
                {
                  id: "ann-1",
                  title: "Release Update",
                  body: "Offline sync improved",
                  audience: "all",
                  link_url: null,
                  link_label: null,
                  created_at: new Date().toISOString(),
                },
              ]
            : [],
        error: null,
      }),
    })),
    channel: vi.fn(() => ({
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn().mockReturnThis(),
    })),
    removeChannel: vi.fn(),
  },
}));

vi.mock("@/lib/referralApi", async () => {
  const actual = await vi.importActual<typeof import("@/lib/referralApi")>("@/lib/referralApi");
  return {
    ...actual,
    referralFetch: vi.fn().mockResolvedValue({
      subscription: { plan: "monthly", status: "active", fullName: "Demo Owner", email: "demo@geflow.ai" },
      userProfile: { fullName: "Demo Owner", email: "demo@geflow.ai", username: "demo" },
      account: null,
      latestApplication: null,
      applicationHistory: [],
      eligibility: { eligible: true, canApply: true, reapplicationAllowed: true, upgradeAvailable: false },
      statusState: "eligible_not_applied",
      configSummary: {
        version: 1,
        eligiblePlans: ["monthly", "yearly", "lifetime"],
        holdingPeriodDays: 7,
        withdrawals: { minAmountCents: 10000, maxAmountCents: 50000, maxRequestsPerCalendarMonth: 1, processingTargetWorkingDays: 3 },
        discounts: {
          monthlyReferralDiscountBps: 1000,
          yearlyReferralDiscountBps: 2000,
          lifetimeReferralDiscountBps: 3000,
          discountActivationStatus: { monthly: true, yearly: true, lifetime: true },
          preventDiscountStacking: true,
        },
        allStructures: {
          monthly: [{ level: 1, rateBps: 1000, progressionTarget: 5 }],
          yearly: [{ level: 1, rateBps: 1500, progressionTarget: 5 }],
          lifetime: [{ level: 1, rateBps: 2000, progressionTarget: 5 }],
        },
      },
    }),
  };
});

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Mobile UI Fixes — Notifications Filter Dialog & Referral Commission Toggler", () => {
  it("opens Notification category filter dialog from sleek Filter icon button and filters items", async () => {
    render(
      <MemoryRouter>
        <UserNotifications />
      </MemoryRouter>
    );

    await waitFor(() => expect(screen.getByText("Release Update")).toBeInTheDocument());

    const filterBtn = screen.getByLabelText("Filter notifications");
    expect(filterBtn).toBeInTheDocument();

    // Open filter popup
    fireEvent.click(filterBtn);
    expect(screen.getByText("Filter Notifications")).toBeInTheDocument();

    // Select Support filter -> Release Update announcement should be filtered out
    fireEvent.click(screen.getByRole("button", { name: "Support" }));
    expect(screen.queryByText("Release Update")).not.toBeInTheDocument();

    // Reopen and reset filter
    fireEvent.click(screen.getByLabelText("Filter notifications"));
    fireEvent.click(screen.getByRole("button", { name: "Reset Filter" }));
    expect(screen.getByText("Release Update")).toBeInTheDocument();
  });

  it("switches Monthly / Yearly / Lifetime Commission Structure on mobile Referral Program switcher", async () => {
    render(
      <MemoryRouter>
        <UserReferralProgramPage />
      </MemoryRouter>
    );

    await waitFor(() =>
      expect(screen.getByTestId("referral-commission-mobile-switcher")).toBeInTheDocument()
    );

    const switcher = screen.getByTestId("referral-commission-mobile-switcher");
    expect(switcher).toHaveTextContent("Monthly Subscription Commission Structure");
    expect(switcher).toHaveTextContent("10%");

    fireEvent.click(switcher.querySelectorAll("button")[1]);
    expect(switcher).toHaveTextContent("Yearly Subscription Commission Structure");
    expect(switcher).toHaveTextContent("15%");

    fireEvent.click(switcher.querySelectorAll("button")[2]);
    expect(switcher).toHaveTextContent("Lifetime Subscription Commission Structure");
    expect(switcher).toHaveTextContent("20%");
  });
});

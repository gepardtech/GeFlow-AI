import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AIAssistant from "@/components/ai/AIAssistant";
import UserSettings from "@/pages/user/UserSettings";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user-1", email: "owner@example.com" } } }),
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      updateUser: vi.fn().mockResolvedValue({ data: {}, error: null }),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [], error: null }),
      update: vi.fn().mockReturnThis(),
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
    active: {
      id: "biz-1",
      business_name: "GeFlow Mart",
      business_address: "101 Market St",
      currency: "USD",
      default_tax: 0,
      stock_alert_limit: 10,
    },
    activeBusiness: {
      id: "biz-1",
      business_name: "GeFlow Mart",
      business_address: "101 Market St",
      currency: "USD",
      default_tax: 0,
      stock_alert_limit: 10,
    },
    activeId: "biz-1",
    businesses: [{ id: "biz-1", business_name: "GeFlow Mart", currency: "USD" }],
    workspaceMode: "business",
    categorySettings: { stock_alert_limit: 10 },
    categoryName: "Retail",
    refresh: vi.fn(),
  }),
}));

vi.mock("@/hooks/usePlan", () => ({
  usePlan: () => ({
    planId: "pro",
    plan: { id: "pro", label: "Pro" },
  }),
}));

vi.mock("@/components/PlatformSettingsProvider", () => ({
  usePlatformSettings: () => ({
    settings: { app_name: "GeFlow", base_currency: "USD" },
  }),
}));

vi.mock("@/components/UserPanelGate", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock("next-themes", () => ({
  useTheme: () => ({
    theme: "dark",
    resolvedTheme: "dark",
    setTheme: vi.fn(),
  }),
}));

beforeEach(() => {
  localStorage.clear();
  document.documentElement.classList.remove("dark", "light");
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: 375,
  });
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, settings: null, categories: [], notifications: [] }),
    })
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Mobile & Small-Device UI/UX Regression Tests", () => {
  it("renders AIAssistant full-screen on mobile with clean ChatGPT layout, collapsed history on launch, and opaque bg-card when toggled", () => {
    render(
      <MemoryRouter>
        <AIAssistant open={true} onOpenChange={vi.fn()} />
      </MemoryRouter>
    );

    // Full-screen on mobile (<640px), centered max-w-4xl modal on sm+
    const dialog = screen.getByTestId("ai-assistant-dialog");
    expect(dialog.className).toContain("max-sm:w-screen");
    expect(dialog.className).toContain("max-sm:h-[100dvh]");
    expect(dialog.className).toContain("max-sm:!max-w-none");
    expect(dialog.className).toContain("max-sm:rounded-none");
    expect(dialog.className).toContain("sm:max-w-4xl");
    expect(dialog.className).toContain("sm:rounded-3xl");

    // Clean ChatGPT-style controls visible; fluffy badges/headings removed
    expect(screen.getByRole("button", { name: /New Chat/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/Select AI Assistant Language/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Analyst$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Knowledge$/i })).toBeInTheDocument();
    const srOnlyMatches = screen.queryAllByText(/GeFlow Business AI Agent/i);
    expect(srOnlyMatches.every((el) => el.className.includes("sr-only"))).toBe(true);
    expect(screen.queryByText(/Pro Plan/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Show History/i)).not.toBeInTheDocument();

    // Collapsed on 375px mobile viewport so chat isn't covered on open
    expect(screen.queryByTestId("ai-history-sidebar")).not.toBeInTheDocument();

    // Toggling History opens an opaque bg-card sidebar (never transparent bg-muted/20)
    fireEvent.click(screen.getByLabelText(/Expand chat history sidebar/i));
    const sidebar = screen.getByTestId("ai-history-sidebar");
    expect(sidebar).toBeInTheDocument();
    expect(sidebar.className).toContain("bg-card");
    expect(sidebar.className).not.toContain("bg-muted/20");
  });

  it("synchronizes Night Dark Mode status accurately in Settings > Preferences even with stale light cache", () => {
    // Seed stale per-business localStorage saying selectedTheme: "light" while active theme is "dark"
    localStorage.setItem(
      "geflow_settings_biz-1",
      JSON.stringify({ selectedTheme: "light" })
    );
    document.documentElement.classList.add("dark");

    render(
      <MemoryRouter>
        <UserSettings />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole("button", { name: /Preferences/i }));

    // Night Dark Mode card must be ACTIVE, Day Light Mode card must be SELECT
    const lightBtn = screen.getByRole("button", { name: /Day Light Mode/i });
    const darkBtn = screen.getByRole("button", { name: /Night Dark Mode/i });
    expect(darkBtn).toHaveTextContent("ACTIVE");
    expect(lightBtn).toHaveTextContent("SELECT");
    expect(lightBtn).not.toHaveTextContent("ACTIVE");

    // Display Summary reflects Night Dark Mode
    expect(screen.getByText("Display Summary")).toBeInTheDocument();
    expect(screen.getAllByText("Night Dark Mode").length).toBeGreaterThanOrEqual(2);
  });

  it("clamps DialogContent width to the mobile viewport with overflow-x-hidden", () => {
    render(
      <Dialog open={true} onOpenChange={vi.fn()}>
        <DialogContent>
          <DialogTitle>Add New Product</DialogTitle>
          <div>Form body</div>
        </DialogContent>
      </Dialog>
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("w-[calc(100vw-1rem)]");
    expect(dialog.className).toContain("overflow-x-hidden");
  });
});

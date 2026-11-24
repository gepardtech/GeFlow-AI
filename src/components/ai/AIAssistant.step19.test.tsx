/**
 * GeFlow AI — Step 19 UI Component Integration Tests (AIAssistant.tsx)
 *
 * Validates:
 * 1. Authorized execution for available agent (AGT-019 Cafe) with Bearer auth & Markdown output
 * 2. Honest unavailable UI (AGT-027 incomplete) with zero fake fallback calls
 * 3. Access restricted UI (403) blocking execution
 * 4. Transient runtime errors, HTML error pages, empty replies, and safe idempotent retry
 * 5. Business context switching isolation (Cafe -> Fashion) with stale-response race guard
 * 6. Responsive history sidebar toggle and layout preservation
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AIAssistant from "./AIAssistant";

let mockActiveBusinessState = {
  activeId: "biz_cafe_ui_01" as string | null,
  workspaceMode: "business" as const,
  businesses: [
    { id: "biz_cafe_ui_01", business_name: "Mocha Corner Cafe", currency: "USD" },
    { id: "biz_fashion_ui_02", business_name: "Loom Fashion Studio", currency: "PKR" },
  ],
};

const mockFunctionsInvoke = vi.fn();

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: { id: "user_ui_01", email: "owner@geflow.test" } },
      }),
      getSession: vi.fn().mockResolvedValue({
        data: { session: { access_token: "test_jwt_token_123" } },
      }),
    },
    functions: {
      invoke: (...args: any[]) => mockFunctionsInvoke(...args),
    },
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [], error: null }),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
      then: vi.fn((cb: any) => Promise.resolve(cb({ data: [], error: null }))),
    })),
  },
}));

vi.mock("@/hooks/useActiveBusiness", () => ({
  useActiveBusiness: () => mockActiveBusinessState,
}));

vi.mock("@/hooks/usePlan", () => ({
  usePlan: () => ({
    planId: "premium",
    plan: { id: "premium", label: "Premium" },
  }),
}));

vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

function jsonResponse(body: any, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ "content-type": "application/json; charset=utf-8" }),
    json: async () => body,
  } as unknown as Response;
}

function htmlResponse(html: string, status = 502): Response {
  return {
    ok: false,
    status,
    headers: new Headers({ "content-type": "text/html; charset=utf-8" }),
    json: async () => {
      throw new Error("Should not parse HTML as JSON");
    },
    text: async () => html,
  } as unknown as Response;
}

function renderAssistant(open = true) {
  return render(
    <MemoryRouter>
      <AIAssistant open={open} onOpenChange={vi.fn()} />
    </MemoryRouter>
  );
}

describe("Step 19: AIAssistant Controlled Agent Integration", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    mockFunctionsInvoke.mockReset();
    mockActiveBusinessState = {
      activeId: "biz_cafe_ui_01",
      workspaceMode: "business",
      businesses: [
        { id: "biz_cafe_ui_01", business_name: "Mocha Corner Cafe", currency: "USD" },
        { id: "biz_fashion_ui_02", business_name: "Loom Fashion Studio", currency: "PKR" },
      ],
    };
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("resolves AGT-019 available context with Bearer auth, executes query, prevents double submit, and renders long response", async () => {
    const longMarkdown = [
      "### ☕ Mocha Corner Cafe — Sales & Stock Briefing",
      "",
      "• **Today's Sales**: $245.50 across 14 orders",
      "• **Low Stock Alert**: Espresso Beans (2 kg left)",
      "• **Operational Note**: " + "Detailed coffee margin directive. ".repeat(40),
    ].join("\n");

    let resolveExec!: (v: Response) => void;
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url.startsWith("/api/ai/agent-context")) {
        expect((init?.headers as Record<string, string>)?.Authorization).toBe(
          "Bearer test_jwt_token_123"
        );
        return Promise.resolve(
          jsonResponse({
            success: true,
            availability_status: "available",
            availability_code: "AVAILABLE",
            availability_reason: "Coffee Shop & Cafe Agent (AGT-019) is active and ready.",
            business: {
              id: "biz_cafe_ui_01",
              name: "Mocha Corner Cafe",
              category_id: "CAT-019",
              standard_category_id: "CAT-019",
              category_name: "Coffee Shop & Cafe",
              industry_type: "Food & Beverage",
            },
            actor: { user_id: "user_ui_01", role: "owner", is_owner: true },
            agent: {
              agent_id: "AGT-019",
              agent_name: "Coffee Shop & Cafe Agent",
              description: "Cafe operations agent",
              registry_status: "active",
              active_version: "1.0.0",
              contract_version: "1.0",
              implementation_complete: true,
              capabilities: ["inventory_audit", "sales_summary"],
              allowed_tools: ["inventory.products.list", "reports.sales.summary"],
            },
            resolved_at: new Date().toISOString(),
          })
        );
      }

      if (url === "/api/ai/assistant") {
        const body = JSON.parse(String(init?.body || "{}"));
        expect(body.businessId).toBe("biz_cafe_ui_01");
        expect(body.requestedAgentId).toBe("AGT-019");
        expect(typeof body.idempotencyKey).toBe("string");
        expect(body.idempotencyKey.length).toBeGreaterThan(5);
        return new Promise<Response>((resolve) => {
          resolveExec = resolve;
        });
      }

      return Promise.resolve(jsonResponse({}));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderAssistant(true);

    await waitFor(() => {
      expect(screen.getByTestId("agent-status-badge")).toHaveTextContent("AGT-019 • Available");
    });

    const textarea = screen.getByPlaceholderText(/Ask anything about store sales/i);
    fireEvent.change(textarea, { target: { value: "Show my cafe margin report" } });

    const submitBtn = screen.getByTitle("Send query to Business AI Agent");
    // Rapid double click should only trigger ONE POST /api/ai/assistant call
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByTestId("agent-loading-indicator")).toBeInTheDocument();
    });

    const postCalls = fetchMock.mock.calls.filter(([u]) => u === "/api/ai/assistant");
    expect(postCalls).toHaveLength(1);

    await act(async () => {
      resolveExec(
        jsonResponse({
          success: true,
          code: "EXECUTED",
          availability_status: "available",
          reply: longMarkdown,
          agentId: "AGT-019",
          agentName: "Coffee Shop & Cafe Agent",
          categoryId: "CAT-019",
        })
      );
    });

    await waitFor(() => {
      expect(screen.getByText(/Mocha Corner Cafe — Sales & Stock Briefing/i)).toBeInTheDocument();
      expect(screen.getByText(/Espresso Beans \(2 kg left\)/i)).toBeInTheDocument();
    });
    expect(mockFunctionsInvoke).not.toHaveBeenCalled();
  });

  it("displays honest Unavailable state for unimplemented category agents (AGT-027) and blocks execution without fake fallback", async () => {
    mockActiveBusinessState.activeId = "biz_fashion_ui_02";

    const fetchMock = vi.fn((url: string) => {
      if (url.startsWith("/api/ai/agent-context")) {
        return Promise.resolve(
          jsonResponse(
            {
              success: false,
              availability_status: "unavailable",
              availability_code: "IMPLEMENTATION_INCOMPLETE",
              availability_reason:
                "Clothing & Fashion Agent (AGT-027) is mapped to Clothing, Apparel & Fashion, but its specialized runtime module is not yet implemented.",
              business: {
                id: "biz_fashion_ui_02",
                name: "Loom Fashion Studio",
                category_id: "CAT-027",
                standard_category_id: "CAT-027",
                category_name: "Clothing, Apparel & Fashion",
                industry_type: "Apparel",
              },
              actor: { user_id: "user_ui_01", role: "owner", is_owner: true },
              agent: {
                agent_id: "AGT-027",
                agent_name: "Clothing & Fashion Agent",
                description: "Fashion store agent",
                registry_status: "active",
                active_version: "1.0.0",
                contract_version: "1.0",
                implementation_complete: false,
                capabilities: [],
                allowed_tools: [],
              },
              resolved_at: new Date().toISOString(),
            },
            409
          )
        );
      }
      return Promise.resolve(jsonResponse({}));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderAssistant(true);

    await waitFor(() => {
      expect(screen.getByTestId("agent-status-badge")).toHaveTextContent("AGT-027 • Unavailable");
    });

    expect(screen.getByTestId("agent-availability-banner")).toHaveTextContent(
      /specialized runtime module is not yet implemented/i
    );

    const submitBtn = screen.getByTitle("Send query to Business AI Agent");
    expect(submitBtn).toBeDisabled();
    expect(fetchMock.mock.calls.filter(([u]) => u === "/api/ai/assistant")).toHaveLength(0);
    expect(mockFunctionsInvoke).not.toHaveBeenCalled();
  });

  it("displays Access Restricted state on 403 authorization failure and disables composer", async () => {
    const fetchMock = vi.fn((url: string) => {
      if (url.startsWith("/api/ai/agent-context")) {
        return Promise.resolve(
          jsonResponse(
            {
              success: false,
              availability_status: "access_restricted",
              availability_code: "ORG_ACCESS_DENIED",
              availability_reason: "User has no authorized ownership or active membership in this organization.",
              business: null,
              actor: null,
              agent: null,
              resolved_at: new Date().toISOString(),
            },
            403
          )
        );
      }
      return Promise.resolve(jsonResponse({}));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderAssistant(true);

    await waitFor(() => {
      expect(screen.getByTestId("agent-status-badge")).toHaveTextContent("Access Restricted");
    });
    expect(screen.getByTestId("agent-availability-banner")).toHaveTextContent(
      "Agent Access Restricted"
    );
    expect(screen.getByTitle("Send query to Business AI Agent")).toBeDisabled();
  });

  it("handles temporary 503 failure, HTML gateway error, and empty backend replies safely with idempotent Retry", async () => {
    let execAttempt = 0;
    const seenKeys: string[] = [];

    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url.startsWith("/api/ai/agent-context")) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            availability_status: "available",
            availability_code: "AVAILABLE",
            availability_reason: "Ready",
            business: {
              id: "biz_cafe_ui_01",
              name: "Mocha Corner Cafe",
              category_id: "CAT-019",
              standard_category_id: "CAT-019",
              category_name: "Coffee Shop & Cafe",
              industry_type: "Food & Beverage",
            },
            actor: { user_id: "user_ui_01", role: "owner", is_owner: true },
            agent: {
              agent_id: "AGT-019",
              agent_name: "Coffee Shop & Cafe Agent",
              description: "Cafe operations agent",
              registry_status: "active",
              active_version: "1.0.0",
              contract_version: "1.0",
              implementation_complete: true,
              capabilities: [],
              allowed_tools: [],
            },
            resolved_at: new Date().toISOString(),
          })
        );
      }

      if (url === "/api/ai/assistant") {
        execAttempt++;
        const body = JSON.parse(String(init?.body || "{}"));
        seenKeys.push(body.idempotencyKey);

        if (execAttempt === 1) {
          // Non-JSON HTML error page
          return Promise.resolve(htmlResponse("<html>502 Bad Gateway</html>", 502));
        }
        if (execAttempt === 2) {
          // Malformed empty reply payload
          return Promise.resolve(
            jsonResponse({ success: true, code: "EXECUTED", availability_status: "available", reply: "   " })
          );
        }
        return Promise.resolve(
          jsonResponse({
            success: true,
            code: "EXECUTED",
            availability_status: "available",
            reply: "### ☕ Recovered Cafe Report\n\n• **Status**: Execution succeeded on retry.",
            agentId: "AGT-019",
            agentName: "Coffee Shop & Cafe Agent",
          })
        );
      }

      return Promise.resolve(jsonResponse({}));
    });
    vi.stubGlobal("fetch", fetchMock);

    renderAssistant(true);

    await waitFor(() => {
      expect(screen.getByTestId("agent-status-badge")).toHaveTextContent("AGT-019 • Available");
    });

    const textarea = screen.getByPlaceholderText(/Ask anything about store sales/i);
    fireEvent.change(textarea, { target: { value: "Check cafe stock" } });
    fireEvent.click(screen.getByTitle("Send query to Business AI Agent"));

    // Attempt 1 failed (HTML 502) -> Retry button appears, only 1 user message bubble in chat
    await waitFor(() => {
      expect(screen.getByTestId("agent-request-error")).toHaveTextContent(/non-JSON/i);
    });
    const getUserBubbles = () =>
      screen
        .getAllByText("Check cafe stock")
        .filter((el) => el.classList.contains("whitespace-pre-wrap"));
    expect(getUserBubbles()).toHaveLength(1);

    // Click Retry -> Attempt 2 returns empty reply -> treated as recoverable error
    fireEvent.click(screen.getByRole("button", { name: /Retry/i }));
    await waitFor(() => {
      expect(screen.getByTestId("agent-request-error")).toHaveTextContent(/without returning a response/i);
    });
    expect(getUserBubbles()).toHaveLength(1);

    // Click Retry -> Attempt 3 succeeds and renders assistant reply
    fireEvent.click(screen.getByRole("button", { name: /Retry/i }));
    await waitFor(() => {
      expect(screen.getByText(/Recovered Cafe Report/i)).toBeInTheDocument();
    });

    expect(seenKeys).toHaveLength(3);
    expect(seenKeys[0]).toBe(seenKeys[1]);
    expect(seenKeys[1]).toBe(seenKeys[2]);
    expect(getUserBubbles()).toHaveLength(1);
  });

  it("isolates sessions, resets availability banner, and ignores stale responses on business context switch", async () => {
    const fetchMock = vi.fn((url: string) => {
      if (url.includes("businessId=biz_cafe_ui_01")) {
        return Promise.resolve(
          jsonResponse({
            success: true,
            availability_status: "available",
            availability_code: "AVAILABLE",
            availability_reason: "Ready",
            business: {
              id: "biz_cafe_ui_01",
              name: "Mocha Corner Cafe",
              category_id: "CAT-019",
              standard_category_id: "CAT-019",
              category_name: "Coffee Shop & Cafe",
              industry_type: "Food & Beverage",
            },
            actor: { user_id: "user_ui_01", role: "owner", is_owner: true },
            agent: {
              agent_id: "AGT-019",
              agent_name: "Coffee Shop & Cafe Agent",
              description: "Cafe agent",
              registry_status: "active",
              active_version: "1.0.0",
              contract_version: "1.0",
              implementation_complete: true,
              capabilities: [],
              allowed_tools: [],
            },
            resolved_at: new Date().toISOString(),
          })
        );
      }

      if (url.includes("businessId=biz_fashion_ui_02")) {
        return Promise.resolve(
          jsonResponse(
            {
              success: false,
              availability_status: "unavailable",
              availability_code: "IMPLEMENTATION_INCOMPLETE",
              availability_reason: "Clothing & Fashion Agent (AGT-027) runtime is not implemented yet.",
              business: {
                id: "biz_fashion_ui_02",
                name: "Loom Fashion Studio",
                category_id: "CAT-027",
                standard_category_id: "CAT-027",
                category_name: "Clothing, Apparel & Fashion",
                industry_type: "Apparel",
              },
              actor: { user_id: "user_ui_01", role: "owner", is_owner: true },
              agent: {
                agent_id: "AGT-027",
                agent_name: "Clothing & Fashion Agent",
                description: "Fashion agent",
                registry_status: "active",
                active_version: "1.0.0",
                contract_version: "1.0",
                implementation_complete: false,
                capabilities: [],
                allowed_tools: [],
              },
              resolved_at: new Date().toISOString(),
            },
            409
          )
        );
      }

      if (url === "/api/ai/assistant") {
        return Promise.resolve(
          jsonResponse({
            success: true,
            code: "EXECUTED",
            availability_status: "available",
            reply: "### ☕ Cafe Exclusive Data\n\n• **Latte Sales**: $120.00",
            agentId: "AGT-019",
          })
        );
      }

      return Promise.resolve(jsonResponse({}));
    });
    vi.stubGlobal("fetch", fetchMock);

    const { rerender } = render(
      <MemoryRouter>
        <AIAssistant open={true} onOpenChange={vi.fn()} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId("agent-status-badge")).toHaveTextContent("AGT-019 • Available");
    });

    const textarea = screen.getByPlaceholderText(/Ask anything about store sales/i);
    fireEvent.change(textarea, { target: { value: "Latte sales today?" } });
    fireEvent.click(screen.getByTitle("Send query to Business AI Agent"));

    await waitFor(() => {
      expect(screen.getByText(/Cafe Exclusive Data/i)).toBeInTheDocument();
    });

    // Switch active business from Cafe -> Fashion
    mockActiveBusinessState = {
      ...mockActiveBusinessState,
      activeId: "biz_fashion_ui_02",
    };

    rerender(
      <MemoryRouter>
        <AIAssistant open={true} onOpenChange={vi.fn()} />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByTestId("agent-status-badge")).toHaveTextContent("AGT-027 • Unavailable");
    });

    // Cafe conversation must NOT leak into Fashion studio view
    expect(screen.queryByText(/Cafe Exclusive Data/i)).not.toBeInTheDocument();
    expect(screen.queryByText("Latte sales today?")).not.toBeInTheDocument();

    // History sidebar toggle preserves layout responsiveness
    const collapseBtn = screen.getByLabelText("Collapse history sidebar");
    fireEvent.click(collapseBtn);
    expect(screen.getByLabelText("Expand chat history sidebar")).toBeInTheDocument();
  });
});

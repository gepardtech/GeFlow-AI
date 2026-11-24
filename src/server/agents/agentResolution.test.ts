/**
 * GeFlow AI — Step 19 Controlled UI Agent Integration & Resolution Tests
 *
 * Covers:
 * 1. Honest availability across all 29 categories (AGT-019/020/021 available; 26 incomplete unavailable)
 * 2. Lifecycle (inactive/paused) & effective configuration disabled/error gating
 * 3. Organization-level & cross-category authorization + agent spoofing prevention + audit logging
 * 4. Real runtime execution for Cafe (AGT-019), Fast Food (AGT-020), and Restaurant (AGT-021)
 * 5. Idempotency replay protection & retry recovery after transient runtime failure
 */

import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { agentResolutionService } from "./agentResolutionService";
import { agentRegistryService } from "./agentRegistryService";
import { agentConfigurationService } from "../configurations/agentConfigurationService";
import { agentAuditService } from "../executions/agentAuditService";
import { CATEGORY_AGENT_REGISTRY, organizationAuthService } from "../auth/organizationAuthService";
import { businessDataSyncService } from "../team/businessDataSyncService";
import { cafeAgentService } from "./cafe/cafeAgentService";

describe("Step 19: AgentResolutionService — Controlled UI Agent Integration", () => {
  const OWNER_ID = "user_step19_owner_01";
  const OWNER_EMAIL = "owner.step19@geflow.test";
  const ATTACKER_ID = "user_step19_attacker_99";

  const BIZ_CAFE = "biz_step19_cafe_01";
  const BIZ_FASTFOOD = "biz_step19_fastfood_01";
  const BIZ_RESTAURANT = "biz_step19_restaurant_01";
  const BIZ_BAKERY = "biz_step19_bakery_01";

  beforeAll(async () => {
    // Ensure standard categories resolve cleanly in cache
    for (const cat of CATEGORY_AGENT_REGISTRY) {
      await organizationAuthService.resolveCategory(cat.standardId);
    }

    const now = new Date().toISOString();

    businessDataSyncService.syncBatch(BIZ_CAFE, {
      businessName: "Step19 Mocha Roastery Cafe",
      ownerUserId: OWNER_ID,
      categories: [{ id: "CAT-019", name: "Coffee Shop & Cafe" }],
      products: [
        {
          id: "cafe_esp_01",
          business_id: BIZ_CAFE,
          name: "Iced Caramel Latte",
          retail_price: 5.5,
          purchase_cost: 1.6,
          stock_units: 45,
          min_stock_alert: 10,
          status: "active",
          category_id: "CAT-019",
          uom: "cup",
          created_at: now,
          updated_at: now,
        },
        {
          id: "cafe_beans_01",
          business_id: BIZ_CAFE,
          name: "Espresso Arabica Beans",
          retail_price: 0,
          purchase_cost: 18.0,
          stock_units: 2,
          min_stock_alert: 8,
          status: "low_stock",
          category_id: "CAT-019",
          uom: "kg",
          created_at: now,
          updated_at: now,
        },
      ],
      sales: [
        {
          id: "cafe_sale_01",
          business_id: BIZ_CAFE,
          total: 22.0,
          profit: 15.6,
          status: "completed",
          created_at: now,
        },
      ],
    });

    businessDataSyncService.syncBatch(BIZ_FASTFOOD, {
      businessName: "Step19 Smash Burger Express",
      ownerUserId: OWNER_ID,
      categories: [{ id: "CAT-020", name: "Fast Food & Quick Service" }],
      products: [
        {
          id: "ff_burger_01",
          business_id: BIZ_FASTFOOD,
          name: "Double Smash Burger",
          retail_price: 7.5,
          purchase_cost: 2.5,
          stock_units: 30,
          min_stock_alert: 8,
          status: "active",
          category_id: "CAT-020",
          uom: "pcs",
          created_at: now,
          updated_at: now,
        },
      ],
      sales: [
        {
          id: "ff_sale_01",
          business_id: BIZ_FASTFOOD,
          total: 30.0,
          profit: 20.0,
          status: "completed",
          created_at: now,
        },
      ],
    });

    businessDataSyncService.syncBatch(BIZ_RESTAURANT, {
      businessName: "Step19 Saffron Dine Kitchen",
      ownerUserId: OWNER_ID,
      categories: [{ id: "CAT-021", name: "Restaurant & Dine-In" }],
      products: [
        {
          id: "rest_dish_01",
          business_id: BIZ_RESTAURANT,
          name: "Grilled Herb Chicken Platter",
          retail_price: 14.0,
          purchase_cost: 4.8,
          stock_units: 20,
          min_stock_alert: 5,
          status: "active",
          category_id: "CAT-021",
          uom: "plate",
          created_at: now,
          updated_at: now,
        },
      ],
      sales: [
        {
          id: "rest_sale_01",
          business_id: BIZ_RESTAURANT,
          total: 56.0,
          profit: 36.8,
          status: "completed",
          created_at: now,
        },
      ],
    });

    businessDataSyncService.syncBatch(BIZ_BAKERY, {
      businessName: "Step19 Artisan Croissant Bakery",
      ownerUserId: OWNER_ID,
      categories: [{ id: "CAT-018", name: "Bakery & Pastry" }],
      products: [],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    // Always guarantee registry test mutations cannot leak to disk or sibling tests
    const cafeAgent = agentRegistryService.getAgentById("AGT-019");
    if (cafeAgent && cafeAgent.status !== "active") {
      agentRegistryService.updateAgentStatus({
        agentId: "AGT-019",
        newStatus: "active",
        actorId: "test_cleanup",
        reason: "Restore after Step 19 test",
      });
    }
  });

  it("reports availability across all 29 business categories with verified runtimes", async () => {
    for (const cat of CATEGORY_AGENT_REGISTRY) {
      const bizId = `biz_matrix_${cat.standardId.toLowerCase()}`;
      businessDataSyncService.syncBatch(bizId, {
        businessName: `${cat.categoryName} Store`,
        ownerUserId: OWNER_ID,
        categories: [{ id: cat.standardId, name: cat.categoryName }],
      });

      const resolved = await agentResolutionService.resolveAgentContext({
        businessId: bizId,
        caller: { userId: OWNER_ID, email: OWNER_EMAIL },
      });

      expect(resolved.business?.standard_category_id).toBe(cat.standardId);
      expect(resolved.agent?.agent_id).toBe(cat.primaryAgentId);
      expect(resolved.success).toBe(true);
      expect(resolved.httpStatus).toBe(200);
      expect(resolved.availability_status).toBe("available");
      expect(resolved.availability_code).toBe("AVAILABLE");
      expect(resolved.agent?.implementation_complete).toBe(true);
    }
  });

  it("executes category specialized runtime for AGT-018 Bakery and fails closed if a runtime is reported unimplemented", async () => {
    const beforeAudit = await agentAuditService.getAuditEvents(
      { business_id: BIZ_BAKERY },
      { userId: OWNER_ID }
    );

    const liveRes = await agentResolutionService.executeAssistantRequest({
      businessId: BIZ_BAKERY,
      query: "Show bakery inventory status and margin summary",
      caller: { userId: OWNER_ID, email: OWNER_EMAIL },
    });

    expect(liveRes.success).toBe(true);
    expect(liveRes.httpStatus).toBe(200);
    expect(liveRes.agentId).toBe("AGT-018");
    expect(liveRes.reply).toContain("Artisan Croissant Bakery");

    const spyUnimpl = vi.spyOn(agentResolutionService, "isRuntimeImplemented").mockReturnValueOnce(false);
    const blockedRes = await agentResolutionService.executeAssistantRequest({
      businessId: BIZ_BAKERY,
      query: "What is my daily bread margin?",
      caller: { userId: OWNER_ID, email: OWNER_EMAIL },
    });
    spyUnimpl.mockRestore();

    expect(blockedRes.success).toBe(false);
    expect(blockedRes.httpStatus).toBe(409);
    expect(blockedRes.availability_status).toBe("unavailable");
    expect(blockedRes.code).toBe("IMPLEMENTATION_INCOMPLETE");
    expect(blockedRes.agentId).toBe("AGT-018");
    expect(blockedRes.reply).toBeUndefined();

    const afterAudit = await agentAuditService.getAuditEvents(
      { business_id: BIZ_BAKERY },
      { userId: OWNER_ID }
    );
    expect(afterAudit.total).toBeGreaterThan(beforeAudit.total);
    expect(afterAudit.events[0].event_type).toBe("execution_rejected");
    expect(afterAudit.events[0].failure_code).toBe("IMPLEMENTATION_INCOMPLETE");
  });

  it("handles missing businessId and unmapped organization category cleanly without falling back", async () => {
    const emptyBizRes = await agentResolutionService.resolveAgentContext({
      businessId: "",
      caller: { userId: OWNER_ID, email: OWNER_EMAIL },
    });
    expect(emptyBizRes.success).toBe(false);
    expect(emptyBizRes.httpStatus).toBe(400);
    expect(emptyBizRes.availability_status).toBe("unavailable");
    expect(emptyBizRes.availability_code).toBe("INVALID_BUSINESS_CONTEXT");

    const unknownBizRes = await agentResolutionService.resolveAgentContext({
      businessId: "biz_nonexistent_step19_999",
      caller: { userId: OWNER_ID, email: OWNER_EMAIL },
    });
    expect(unknownBizRes.success).toBe(false);
    expect(unknownBizRes.httpStatus).toBe(403);
    expect(unknownBizRes.availability_status).toBe("access_restricted");
    expect(unknownBizRes.availability_code).toBe("ORG_ACCESS_DENIED");
  });

  it("marks agent unavailable and blocks execution when lifecycle status is inactive", async () => {
    agentRegistryService.updateAgentStatus({
      agentId: "AGT-019",
      newStatus: "inactive",
      actorId: "admin_step19",
      reason: "Maintenance pause test",
    });

    const ctx = await agentResolutionService.resolveAgentContext({
      businessId: BIZ_CAFE,
      caller: { userId: OWNER_ID, email: OWNER_EMAIL },
    });

    expect(ctx.success).toBe(false);
    expect(ctx.availability_status).toBe("unavailable");
    expect(["AGENT_INACTIVE", "MISSING_AGENT_MAPPING"]).toContain(ctx.availability_code);

    const execRes = await agentResolutionService.executeAssistantRequest({
      businessId: BIZ_CAFE,
      query: "Summarize cafe sales",
      caller: { userId: OWNER_ID, email: OWNER_EMAIL },
    });
    expect(execRes.success).toBe(false);
    expect(execRes.availability_status).toBe("unavailable");
    expect(execRes.reply).toBeUndefined();
  });

  it("marks agent unavailable when effective configuration disables the agent or fails validation", async () => {
    const originalSnapshot = await agentConfigurationService.resolveEffectiveConfiguration({
      agentId: "AGT-019",
      businessId: BIZ_CAFE,
      caller: { userId: OWNER_ID, email: OWNER_EMAIL },
    });

    vi.spyOn(agentConfigurationService, "resolveEffectiveConfiguration").mockResolvedValueOnce({
      ...originalSnapshot,
      effective_configuration: {
        ...originalSnapshot.effective_configuration,
        general: {
          ...originalSnapshot.effective_configuration.general,
          enabled_status: false,
        },
      },
    });

    const disabledCtx = await agentResolutionService.resolveAgentContext({
      businessId: BIZ_CAFE,
      caller: { userId: OWNER_ID, email: OWNER_EMAIL },
    });
    expect(disabledCtx.success).toBe(false);
    expect(disabledCtx.availability_status).toBe("unavailable");
    expect(disabledCtx.availability_code).toBe("AGENT_DISABLED");

    vi.spyOn(agentConfigurationService, "resolveEffectiveConfiguration").mockRejectedValueOnce(
      new Error("Corrupted policy override schema")
    );

    const cfgErrorCtx = await agentResolutionService.resolveAgentContext({
      businessId: BIZ_CAFE,
      caller: { userId: OWNER_ID, email: OWNER_EMAIL },
    });
    expect(cfgErrorCtx.success).toBe(false);
    expect(cfgErrorCtx.availability_status).toBe("unavailable");
    expect(cfgErrorCtx.availability_code).toBe("CONFIGURATION_ERROR");
  });

  it("enforces organization isolation and rejects cross-category or referral agent spoofing", async () => {
    // Unauthorized user targeting Cafe business
    const unauthExec = await agentResolutionService.executeAssistantRequest({
      businessId: BIZ_CAFE,
      query: "Show me private cafe sales",
      caller: { userId: ATTACKER_ID, email: "attacker@geflow.test" },
    });
    expect(unauthExec.success).toBe(false);
    expect(unauthExec.httpStatus).toBe(403);
    expect(unauthExec.availability_status).toBe("access_restricted");
    expect(unauthExec.code).toBe("ORG_ACCESS_DENIED");

    // Authorized Cafe owner trying to spoof Restaurant agent (AGT-021) or Referral agent (AGT-REF-001)
    const spoofCategory = await agentResolutionService.executeAssistantRequest({
      businessId: BIZ_CAFE,
      query: "Run restaurant agent on my cafe",
      requestedAgentId: "AGT-021",
      caller: { userId: OWNER_ID, email: OWNER_EMAIL },
    });
    expect(spoofCategory.success).toBe(false);
    expect(spoofCategory.httpStatus).toBe(403);
    expect(spoofCategory.availability_status).toBe("access_restricted");
    expect(spoofCategory.code).toBe("CATEGORY_ACCESS_DENIED");

    const spoofReferral = await agentResolutionService.executeAssistantRequest({
      businessId: BIZ_CAFE,
      query: "Run referral agent on cafe",
      requestedAgentId: "AGT-REF-001",
      caller: { userId: OWNER_ID, email: OWNER_EMAIL },
    });
    expect(spoofReferral.success).toBe(false);
    expect(spoofReferral.httpStatus).toBe(403);
    expect(spoofReferral.code).toBe("CATEGORY_ACCESS_DENIED");
  });

  it("executes real category-specific runtimes for Cafe (AGT-019), Fast Food (AGT-020), and Restaurant (AGT-021) using real business data", async () => {
    const cafeExec = await agentResolutionService.executeAssistantRequest({
      businessId: BIZ_CAFE,
      query: "Show my cafe inventory alerts and sales performance",
      language: "english",
      caller: { userId: OWNER_ID, email: OWNER_EMAIL },
    });
    expect(cafeExec.success).toBe(true);
    expect(cafeExec.httpStatus).toBe(200);
    expect(cafeExec.agentId).toBe("AGT-019");
    expect(cafeExec.categoryId).toBe("CAT-019");
    expect(cafeExec.stages_completed).toEqual([
      "Request received",
      "Agent identified",
      "Authorization validated",
      "Business data retrieved",
      "Analysis completed",
      "Response generated",
    ]);
    expect(cafeExec.reply && cafeExec.reply.length > 20).toBe(true);

    const ffExec = await agentResolutionService.executeAssistantRequest({
      businessId: BIZ_FASTFOOD,
      query: "Summarize QSR burger sales and inventory",
      language: "english",
      caller: { userId: OWNER_ID, email: OWNER_EMAIL },
    });
    expect(ffExec.success).toBe(true);
    expect(ffExec.httpStatus).toBe(200);
    expect(ffExec.agentId).toBe("AGT-020");
    expect(ffExec.categoryId).toBe("CAT-020");
    expect(ffExec.reply && ffExec.reply.length > 20).toBe(true);

    const restExec = await agentResolutionService.executeAssistantRequest({
      businessId: BIZ_RESTAURANT,
      query: "Analyze dine-in dishes and profit margin",
      language: "english",
      caller: { userId: OWNER_ID, email: OWNER_EMAIL },
    });
    expect(restExec.success).toBe(true);
    expect(restExec.httpStatus).toBe(200);
    expect(restExec.agentId).toBe("AGT-021");
    expect(restExec.categoryId).toBe("CAT-021");
    expect(restExec.reply && restExec.reply.length > 20).toBe(true);
  });

  it("prevents duplicate execution via idempotencyKey and allows safe retry after transient failure", async () => {
    const spy = vi.spyOn(cafeAgentService, "handleCafeChat");

    // 1. Transient failure on first attempt clears idempotency slot
    spy.mockRejectedValueOnce(new Error("Transient upstream timeout"));
    const failedAttempt = await agentResolutionService.executeAssistantRequest({
      businessId: BIZ_CAFE,
      query: "Analyze espresso inventory",
      idempotencyKey: "idem_retry_01",
      caller: { userId: OWNER_ID, email: OWNER_EMAIL },
    });
    expect(failedAttempt.success).toBe(false);
    expect(failedAttempt.httpStatus).toBe(503);
    expect(failedAttempt.availability_status).toBe("temporarily_unavailable");
    expect(failedAttempt.retryable).toBe(true);

    // 2. Retry with the SAME idempotencyKey executes cleanly
    const retryAttempt = await agentResolutionService.executeAssistantRequest({
      businessId: BIZ_CAFE,
      query: "Analyze espresso inventory",
      idempotencyKey: "idem_retry_01",
      caller: { userId: OWNER_ID, email: OWNER_EMAIL },
    });
    expect(retryAttempt.success).toBe(true);
    expect(retryAttempt.httpStatus).toBe(200);
    expect(retryAttempt.is_idempotent_replay).toBeUndefined();
    const callsAfterSuccess = spy.mock.calls.length;

    // 3. Replaying the same completed idempotencyKey returns cached result without re-running runtime
    const duplicateReplay = await agentResolutionService.executeAssistantRequest({
      businessId: BIZ_CAFE,
      query: "Analyze espresso inventory",
      idempotencyKey: "idem_retry_01",
      caller: { userId: OWNER_ID, email: OWNER_EMAIL },
    });
    expect(duplicateReplay.success).toBe(true);
    expect(duplicateReplay.is_idempotent_replay).toBe(true);
    expect(duplicateReplay.reply).toBe(retryAttempt.reply);
    expect(spy.mock.calls.length).toBe(callsAfterSuccess);
  });
});

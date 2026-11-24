/**
 * GeFlow AI — AGT-020 Fast Food & Quick Service Agent Test Suite (Step 17)
 *
 * Validates agent registration, CAT-020 authorization, cross-tenant & cross-category
 * isolation, shared Tool Gateway usage, controlled 8-step execution pipeline,
 * audit logging, multilingual chat, and non-collision with AGT-019 / AGT-021.
 */

import { describe, it, expect, beforeAll } from "vitest";
import {
  fastFoodAgentService,
  FAST_FOOD_AGENT_ID,
  FAST_FOOD_CATEGORY_ID,
  FAST_FOOD_PILOT_STATUS,
} from "./fastFoodAgentService";
import { cafeAgentService, CAFE_AGENT_ID, CAFE_CATEGORY_ID } from "../cafe/cafeAgentService";
import { restaurantAgentService, RESTAURANT_AGENT_ID, RESTAURANT_CATEGORY_ID } from "../restaurant/restaurantAgentService";
import { agentRegistryService } from "../agentRegistryService";
import { agentConfigurationService } from "../../configurations/agentConfigurationService";
import { organizationAuthService } from "../../auth/organizationAuthService";
import { businessDataSyncService } from "../../team/businessDataSyncService";
import { productVariationsStorage } from "../../productVariationsStorage";
import { agentAuditService } from "../../executions/agentAuditService";

describe("Step 17: Fast Food & Quick Service Agent (AGT-020)", () => {
  const TEST_BIZ_FASTFOOD = "biz_fastfood_qsr_01";
  const TEST_BIZ_RESTAURANT = "biz_restaurant_isolation_02";
  const TEST_OWNER = "user_fastfood_owner_01";
  const TEST_ATTACKER = "user_fastfood_attacker_01";

  beforeAll(async () => {
    await organizationAuthService.resolveCategory("CAT-020");
    await organizationAuthService.resolveCategory("CAT-021");

    const now = new Date().toISOString();
    businessDataSyncService.syncBatch(TEST_BIZ_FASTFOOD, {
      businessName: "Crisp & Grill QSR",
      ownerUserId: TEST_OWNER,
      categories: [{ id: "CAT-020", name: "Fast Food & Quick Service" }],
      products: [
        {
          id: "ff_zinger_01",
          business_id: TEST_BIZ_FASTFOOD,
          name: "Crispy Zinger Burger",
          retail_price: 6.5,
          purchase_cost: 2.1,
          stock_units: 40,
          min_stock_alert: 10,
          status: "active",
          category_id: "CAT-020",
          uom: "pcs",
          created_at: now,
          updated_at: now,
        },
        {
          id: "ff_fries_01",
          business_id: TEST_BIZ_FASTFOOD,
          name: "Large French Fries",
          retail_price: 2.5,
          purchase_cost: 0.65,
          stock_units: 60,
          min_stock_alert: 15,
          status: "active",
          category_id: "CAT-020",
          uom: "portion",
          created_at: now,
          updated_at: now,
        },
        {
          id: "ff_cola_01",
          business_id: TEST_BIZ_FASTFOOD,
          name: "Chilled Cola Drink",
          retail_price: 1.5,
          purchase_cost: 0.4,
          stock_units: 80,
          min_stock_alert: 20,
          status: "active",
          category_id: "CAT-020",
          uom: "cup",
          created_at: now,
          updated_at: now,
        },
        {
          id: "ff_combo_01",
          business_id: TEST_BIZ_FASTFOOD,
          name: "Zinger Combo Meal",
          retail_price: 9.0,
          purchase_cost: 3.15,
          stock_units: 25,
          min_stock_alert: 5,
          status: "active",
          category_id: "CAT-020",
          uom: "set",
          created_at: now,
          updated_at: now,
        },
        {
          id: "ff_ing_chicken_01",
          business_id: TEST_BIZ_FASTFOOD,
          name: "Raw Chicken Fillet",
          retail_price: 0,
          purchase_cost: 5.0,
          stock_units: 3, // Low stock!
          min_stock_alert: 8,
          status: "low_stock",
          category_id: "CAT-020",
          uom: "kg",
          created_at: now,
          updated_at: now,
        },
        {
          id: "ff_pkg_box_01",
          business_id: TEST_BIZ_FASTFOOD,
          name: "Burger Box Wrapper",
          retail_price: 0,
          purchase_cost: 0.15,
          stock_units: 200,
          min_stock_alert: 50,
          status: "active",
          category_id: "CAT-020",
          uom: "pcs",
          created_at: now,
          updated_at: now,
        },
      ],
      sales: [
        {
          id: "sale_ff_01",
          business_id: TEST_BIZ_FASTFOOD,
          total: 15.5,
          profit: 10.2,
          status: "completed",
          order_type: "drive_thru",
          notes: "Drive-thru lane 1",
          created_at: "2026-11-18T13:15:00.000Z",
        },
        {
          id: "sale_ff_02",
          business_id: TEST_BIZ_FASTFOOD,
          total: 9.0,
          profit: 5.85,
          status: "completed",
          order_type: "takeaway",
          notes: "Counter pickup",
          created_at: "2026-11-18T19:30:00.000Z",
        },
      ],
      sale_items: [
        {
          id: "si_ff_01",
          sale_id: "sale_ff_01",
          product_id: "ff_zinger_01",
          product_name: "Crispy Zinger Burger",
          quantity: 2,
          unit_price: 6.5,
          unit_cost: 2.1,
        },
        {
          id: "si_ff_02",
          sale_id: "sale_ff_02",
          product_id: "ff_combo_01",
          product_name: "Zinger Combo Meal",
          quantity: 1,
          unit_price: 9.0,
          unit_cost: 3.15,
        },
      ],
    });

    // Save recipe BOM for Crispy Zinger Burger (200g chicken fillet @ $5/kg = $1.00 + 1 burger box @ $0.15 = $0.15)
    productVariationsStorage.saveConfig({
      product_id: "ff_zinger_01",
      business_id: TEST_BIZ_FASTFOOD,
      product_type: "recipe",
      attributes: [],
      variants: [
        {
          id: "var_zinger_double",
          parent_id: "ff_zinger_01",
          name: "Double Patty",
          sku: "ZNG-DBL",
          retail_price: 8.5,
          purchase_cost: 3.2,
          stock_units: 20,
          attributes: { Size: "Double" },
          active: true,
        },
      ],
      modifiers: [
        {
          id: "mod_cheese",
          name: "Extra Toppings",
          required: false,
          options: [{ id: "opt_cheddar", name: "Cheddar Slice", price: 0.75 }],
        },
      ],
      bundle_items: [
        { product_id: "ff_ing_chicken_01", name: "Raw Chicken Fillet", quantity: 200, uom: "g" } as any,
        { product_id: "ff_pkg_box_01", name: "Burger Box Wrapper", quantity: 1, uom: "pcs" } as any,
      ],
      updated_at: now,
    });

    // Save bundle configuration for Zinger Combo Meal
    productVariationsStorage.saveConfig({
      product_id: "ff_combo_01",
      business_id: TEST_BIZ_FASTFOOD,
      product_type: "bundle",
      attributes: [],
      variants: [],
      modifiers: [],
      bundle_items: [
        { product_id: "ff_zinger_01", name: "Crispy Zinger Burger", quantity: 1 },
        { product_id: "ff_fries_01", name: "Large French Fries", quantity: 1 },
        { product_id: "ff_cola_01", name: "Chilled Cola Drink", quantity: 1 },
      ],
      updated_at: now,
    });

    // Seed non-CAT-020 restaurant store for cross-category isolation tests
    businessDataSyncService.syncBatch(TEST_BIZ_RESTAURANT, {
      businessName: "Fine Dining Spot",
      ownerUserId: TEST_OWNER,
      categories: [{ id: "CAT-021", name: "Restaurant & Dine-In" }],
      products: [],
      sales: [],
    });
  });

  describe("1. Agent Identity, Registry & Configuration", () => {
    it("retrieves AGT-020 from Agent Registry with CAT-020 mapping", () => {
      const agent = agentRegistryService.getAgentById(FAST_FOOD_AGENT_ID);
      expect(agent).toBeDefined();
      expect(agent?.agent_id).toBe("AGT-020");
      expect(agent?.name).toBe("Fast Food & Quick Service Agent");
      expect(agent?.primary_category_id).toBe("CAT-020");
      expect(agent?.capabilities).toContain("pos.combo_builder");
      expect(agent?.capabilities).toContain("inventory.made_on_order");
      expect(agent?.capabilities).toContain("reports.speed_of_service");
    });

    it("returns status without colliding with Cafe (AGT-019) or Restaurant (AGT-021)", async () => {
      const ffStatus = await fastFoodAgentService.getPilotStatus(TEST_BIZ_FASTFOOD);
      expect(ffStatus.agent_id).toBe(FAST_FOOD_AGENT_ID);
      expect(ffStatus.primary_category_id).toBe(FAST_FOOD_CATEGORY_ID);
      expect(ffStatus.pilot_status).toBe(FAST_FOOD_PILOT_STATUS);
      expect(ffStatus.active_version).toBe("1.0.0");
      expect(ffStatus.contract_version).toBe("1.0");
      expect(ffStatus.agent_id).not.toBe(CAFE_AGENT_ID);
      expect(ffStatus.agent_id).not.toBe(RESTAURANT_AGENT_ID);
      expect(ffStatus.primary_category_id).not.toBe(CAFE_CATEGORY_ID);
      expect(ffStatus.primary_category_id).not.toBe(RESTAURANT_CATEGORY_ID);

      const cafeStatus = await cafeAgentService.getPilotStatus();
      const restStatus = await restaurantAgentService.getPilotStatus();
      expect(cafeStatus.agent_id).toBe("AGT-019");
      expect(restStatus.agent_id).toBe("AGT-021");
    });

    it("loads AGT-020 configuration parameters from AgentConfigurationService", () => {
      const config = agentConfigurationService.getConfiguration(FAST_FOOD_AGENT_ID);
      expect(config).toBeDefined();
      expect(config?.agent_specific_parameters?.fryer_oil_test_frequency_hours).toBe(12);
      expect(config?.agent_specific_parameters?.drive_thru_order_target_seconds).toBe(180);
      expect(config?.agent_specific_parameters?.combo_meal_auto_upsell).toBe(true);
    });
  });

  describe("2. Authorization, Cross-Tenant & Cross-Category Isolation", () => {
    it("allows authorized CAT-020 business owner", async () => {
      const auth = await fastFoodAgentService.validateAccess({
        userId: TEST_OWNER,
        businessId: TEST_BIZ_FASTFOOD,
      });
      expect(auth.allowed).toBe(true);
      expect(auth.role).toBe("owner");
      expect(auth.categoryId).toBe(FAST_FOOD_CATEGORY_ID);
    });

    it("denies unauthorized external user", async () => {
      const auth = await fastFoodAgentService.validateAccess({
        userId: TEST_ATTACKER,
        businessId: TEST_BIZ_FASTFOOD,
      });
      expect(auth.allowed).toBe(false);
      expect(auth.role).toBe("none");
    });

    it("denies AGT-020 access on a CAT-021 Restaurant business", async () => {
      const auth = await fastFoodAgentService.validateAccess({
        userId: TEST_OWNER,
        businessId: TEST_BIZ_RESTAURANT,
      });
      expect(auth.allowed).toBe(false);
      expect(auth.reason).toContain("not authorized for business category");
    });

    it("denies mismatched requestedAgentId", async () => {
      const auth = await fastFoodAgentService.validateAccess({
        userId: TEST_OWNER,
        businessId: TEST_BIZ_FASTFOOD,
        requestedAgentId: "AGT-021",
      });
      expect(auth.allowed).toBe(false);
      expect(auth.reason).toContain("Agent identity mismatch");
    });
  });

  describe("3. Tool Gateway Execution Pipeline & Audit Logging", () => {
    it("executes menu query through Tool Gateway and records audit events without mutating stock", async () => {
      const stockBefore = businessDataSyncService
        .getBusinessData(TEST_BIZ_FASTFOOD, "manager")
        .products.find((p) => p.id === "ff_ing_chicken_01")?.stock_units;

      const response = await fastFoodAgentService.executeTask(
        {
          business_id: TEST_BIZ_FASTFOOD,
          query: "List our fast food menu items",
          task_type: "fast_food_menu_query",
        },
        { userId: TEST_OWNER, email: "owner@qsr.com" }
      );

      expect(response.response_status).toBe("success");
      expect(response.agent_id).toBe("AGT-020");
      expect(response.primary_category_id).toBe("CAT-020");
      expect(response.data_references).toContain("tool_gateway:inventory.products.list");
      expect(response.structured_data?.menu_items?.length).toBeGreaterThanOrEqual(4);

      const stockAfter = businessDataSyncService
        .getBusinessData(TEST_BIZ_FASTFOOD, "manager")
        .products.find((p) => p.id === "ff_ing_chicken_01")?.stock_units;
      expect(stockAfter).toBe(stockBefore);

      const audits = await agentAuditService.getAuditEvents(
        { business_id: TEST_BIZ_FASTFOOD, agent_id: FAST_FOOD_AGENT_ID },
        { userId: TEST_OWNER, isPlatformAdmin: true }
      );
      expect(audits.events.some((e) => e.event_type === "execution_requested")).toBe(true);
      expect(audits.events.some((e) => e.event_type === "execution_completed")).toBe(true);
    });

    it("records authorization_denied audit event when unauthorized actor executes task", async () => {
      const response = await fastFoodAgentService.executeTask(
        {
          business_id: TEST_BIZ_FASTFOOD,
          query: "Show combo margins",
          task_type: "fast_food_combo_analysis",
        },
        { userId: TEST_ATTACKER, email: "attacker@example.com" }
      );

      expect(response.response_status).toBe("error");
      expect(response.error_code).toBe("UNAUTHORIZED_CATEGORY_OR_ORG");

      const audits = await agentAuditService.getAuditEvents(
        { business_id: TEST_BIZ_FASTFOOD, agent_id: FAST_FOOD_AGENT_ID },
        { userId: TEST_OWNER, isPlatformAdmin: true }
      );
      expect(
        audits.events.some(
          (e) => e.event_type === "authorization_denied" && e.actor_id === TEST_ATTACKER
        )
      ).toBe(true);
    });
  });

  describe("4. Multilingual Chat Dispatch & Accounting Disclaimers", () => {
    it("responds in English with verified recipe + packaging cost breakdown and gross profit disclaimer", async () => {
      const chat = await fastFoodAgentService.handleFastFoodChat(
        {
          business_id: TEST_BIZ_FASTFOOD,
          query: "Calculate recipe costing and margin for Crispy Zinger Burger",
          language: "english",
        },
        { userId: TEST_OWNER }
      );

      expect(chat.task_response.response_status).toBe("success");
      expect(chat.reply).toContain("Crispy Zinger Burger");
      expect(chat.reply).toContain("Recipe Cost");
      expect(chat.reply).toContain("Packaging Cost");
      expect(chat.reply).toContain("Excluded overheads");
      expect(chat.reply).toContain("distinct from net operating profit");
    });

    it("responds in Roman Urdu with overhead disclosure", async () => {
      const chat = await fastFoodAgentService.handleFastFoodChat(
        {
          business_id: TEST_BIZ_FASTFOOD,
          query: "Crispy Zinger Burger ka recipe costing aur munafa batao",
          language: "roman_urdu",
        },
        { userId: TEST_OWNER }
      );

      expect(chat.task_response.response_status).toBe("success");
      expect(chat.reply).toContain("Farokht Qimat");
      expect(chat.reply).toContain("Kham Munafa (Gross Profit)");
      expect(chat.reply).toContain("bijli, commercial gas aur dukaan ka kiraya shaamil nahi hain");
    });

    it("responds in Urdu script", async () => {
      const chat = await fastFoodAgentService.handleFastFoodChat(
        {
          business_id: TEST_BIZ_FASTFOOD,
          query: "Crispy Zinger Burger cost and profit",
          language: "urdu",
        },
        { userId: TEST_OWNER }
      );

      expect(chat.task_response.response_status).toBe("success");
      expect(chat.reply).toContain("فروخت کی قیمت");
      expect(chat.reply).toContain("خام منافع");
    });
  });
});

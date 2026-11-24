/**
 * GeFlow AI — AGT-021 Restaurant Agent Test Suite (Step 15)
 *
 * Validates agent identity, CAT-021 association, configuration schema,
 * access control, multi-tenant isolation, task execution pipeline,
 * and centralized audit logging for the Restaurant Agent.
 */

import { describe, it, expect, beforeAll } from "vitest";
import {
  restaurantAgentService,
  RESTAURANT_AGENT_ID,
  RESTAURANT_CATEGORY_ID,
  RESTAURANT_PILOT_STATUS,
} from "./restaurantAgentService";
import { cafeAgentService, CAFE_AGENT_ID, CAFE_CATEGORY_ID } from "../cafe/cafeAgentService";
import { agentRegistryService } from "../agentRegistryService";
import { agentVersioningService } from "../agentVersioningService";
import { agentConfigurationService } from "../../configurations/agentConfigurationService";
import { businessDataSyncService } from "../../team/businessDataSyncService";
import { productVariationsStorage } from "../../productVariationsStorage";
import { agentAuditService } from "../../executions/agentAuditService";
import { organizationAuthService } from "../../auth/organizationAuthService";

describe("Step 15: Restaurant Agent (AGT-021) Pilot Implementation", () => {
  const TEST_BUSINESS_RESTAURANT = "biz_restaurant_fine_dine_01";
  const TEST_USER_OWNER = "user_restaurant_owner_01";
  const TEST_USER_ATTACKER = "user_attacker_01";
  const TEST_BUSINESS_CAFE = "biz_cafe_artisan_02";

  beforeAll(async () => {
    // Warm up category caches
    await organizationAuthService.resolveCategory("CAT-021");
    await organizationAuthService.resolveCategory("CAT-019");

    // Seed mock restaurant business with CAT-021
    businessDataSyncService.syncBatch(TEST_BUSINESS_RESTAURANT, {
      businessName: "The Grand Royal Restaurant",
      ownerUserId: TEST_USER_OWNER,
      categories: [
        { id: "CAT-021", name: "Restaurant & Dine-In" },
        { id: "cat_mains", name: "Main Courses" },
      ],
      products: [
        {
          id: "rest_biryani_01",
          business_id: TEST_BUSINESS_RESTAURANT,
          name: "Special Chicken Dum Biryani",
          retail_price: 14.5,
          purchase_cost: 4.8,
          stock_units: 35,
          min_stock_alert: 10,
          status: "active",
          category_id: "CAT-021",
          uom: "plate",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        {
          id: "rest_chicken_raw_01",
          business_id: TEST_BUSINESS_RESTAURANT,
          name: "Fresh Boneless Chicken",
          retail_price: 9.0,
          purchase_cost: 6.0,
          stock_units: 4, // Low stock (< 10)
          min_stock_alert: 10,
          status: "low_stock",
          category_id: "CAT-021",
          uom: "kg",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        {
          id: "rest_beef_steak_01",
          business_id: TEST_BUSINESS_RESTAURANT,
          name: "Charbroiled Beef Steak",
          retail_price: 26.0,
          purchase_cost: 11.5,
          stock_units: 20,
          min_stock_alert: 5,
          status: "active",
          category_id: "CAT-021",
          uom: "portion",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        {
          id: "rest_rice_basmati_01",
          business_id: TEST_BUSINESS_RESTAURANT,
          name: "Aged Basmati Rice",
          retail_price: 3.5,
          purchase_cost: 2.1,
          stock_units: 50,
          min_stock_alert: 15,
          status: "active",
          category_id: "CAT-021",
          uom: "kg",
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ],
      sales: [
        {
          id: "sale_rest_01",
          business_id: TEST_BUSINESS_RESTAURANT,
          total: 45.0,
          profit: 26.0,
          status: "completed",
          order_type: "dine_in",
          notes: "Table 4 - 3 guests",
          created_at: new Date().toISOString(),
        },
        {
          id: "sale_rest_02",
          business_id: TEST_BUSINESS_RESTAURANT,
          total: 28.0,
          profit: 16.0,
          status: "completed",
          order_type: "takeaway",
          notes: "Counter Takeaway",
          created_at: new Date().toISOString(),
        },
      ],
      sale_items: [
        {
          id: "si_rest_01",
          sale_id: "sale_rest_01",
          product_id: "rest_biryani_01",
          product_name: "Special Chicken Dum Biryani",
          quantity: 2,
          unit_price: 14.5,
          unit_cost: 4.8,
        },
        {
          id: "si_rest_02",
          sale_id: "sale_rest_02",
          product_id: "rest_beef_steak_01",
          product_name: "Charbroiled Beef Steak",
          quantity: 1,
          unit_price: 26.0,
          unit_cost: 11.5,
        },
      ],
    });

    // Seed mock cafe business for cross-category tests
    businessDataSyncService.syncBatch(TEST_BUSINESS_CAFE, {
      businessName: "Artisan Cafe Central",
      ownerUserId: TEST_USER_OWNER,
      categories: [{ id: "CAT-019", name: "Cafe & Coffee Shop" }],
      products: [],
      sales: [],
    });
  });

  // ==========================================
  // 1. AGENT IDENTITY & REGISTRY INTEGRITY
  // ==========================================
  describe("1. Agent Identity & Registry Integrity", () => {
    it("retrieves AGT-021 from Agent Registry with correct metadata", () => {
      const agent = agentRegistryService.getAgentById(RESTAURANT_AGENT_ID);
      expect(agent).toBeDefined();
      expect(agent?.agent_id).toBe("AGT-021");
      expect(agent?.name).toBe("Restaurant Agent");
      expect(agent?.primary_category_id).toBe("CAT-021");
      expect(agent?.capabilities).toContain("pos.table_management");
      expect(agent?.capabilities).toContain("pos.kot_routing");
      expect(agent?.capabilities).toContain("inventory.perishable_meat");
      expect(agent?.capabilities).toContain("reports.cover_analytics");
    });

    it("verifies pilot status and contract versioning without collision with AGT-019", async () => {
      const restStatus = await restaurantAgentService.getPilotStatus(TEST_BUSINESS_RESTAURANT);
      expect(restStatus.agent_id).toBe(RESTAURANT_AGENT_ID);
      expect(restStatus.agent_name).toBe("Restaurant Agent");
      expect(restStatus.primary_category_id).toBe(RESTAURANT_CATEGORY_ID);
      expect(restStatus.pilot_status).toBe(RESTAURANT_PILOT_STATUS);
      expect(restStatus.active_version).toBe("1.0.0");
      expect(restStatus.contract_version).toBe("1.0");

      // Verify no identity collision with Cafe Agent AGT-019
      expect(restStatus.agent_id).not.toBe(CAFE_AGENT_ID);
      expect(restStatus.primary_category_id).not.toBe(CAFE_CATEGORY_ID);

      const cafeStatus = await cafeAgentService.getPilotStatus(TEST_BUSINESS_CAFE);
      expect(cafeStatus.agent_id).toBe("AGT-019");
      expect(cafeStatus.primary_category_id).toBe("CAT-019");
    });

    it("has dedicated configuration parameters matching restaurant schema", () => {
      const config = agentConfigurationService.getConfiguration(RESTAURANT_AGENT_ID);
      expect(config).toBeDefined();
      expect(config?.agent_specific_parameters).toBeDefined();
      expect(config?.agent_specific_parameters?.table_turnover_target_minutes).toBe(60);
      expect(config?.agent_specific_parameters?.kitchen_display_kot_routing_enabled).toBe(true);
      expect(config?.agent_specific_parameters?.alcohol_beverage_age_verification_prompt).toBe(true);
    });
  });

  // ==========================================
  // 2. AUTHORIZATION & DATA ISOLATION
  // ==========================================
  describe("2. Authorization & Data Isolation", () => {
    it("allows authorized restaurant business owner to access AGT-021", async () => {
      const auth = await restaurantAgentService.validateAccess({
        userId: TEST_USER_OWNER,
        businessId: TEST_BUSINESS_RESTAURANT,
      });

      expect(auth.allowed).toBe(true);
      expect(auth.role).toBe("owner");
      expect(auth.categoryId).toBe(RESTAURANT_CATEGORY_ID);
    });

    it("rejects unauthorized external user with access denied", async () => {
      const auth = await restaurantAgentService.validateAccess({
        userId: TEST_USER_ATTACKER,
        businessId: TEST_BUSINESS_RESTAURANT,
      });

      expect(auth.allowed).toBe(false);
      expect(auth.role).toBe("none");
      expect(auth.reason).toContain("User has no authorized ownership or active membership");
    });

    it("rejects AGT-021 access when business category does not match CAT-021", async () => {
      const auth = await restaurantAgentService.validateAccess({
        userId: TEST_USER_OWNER,
        businessId: TEST_BUSINESS_CAFE, // Has CAT-019, not CAT-021
      });

      expect(auth.allowed).toBe(false);
      expect(auth.reason).toContain("not authorized for business category");
    });

    it("rejects mismatched agent ID validation parameter", async () => {
      const auth = await restaurantAgentService.validateAccess({
        userId: TEST_USER_OWNER,
        businessId: TEST_BUSINESS_RESTAURANT,
        requestedAgentId: "AGT-099",
      });

      expect(auth.allowed).toBe(false);
      expect(auth.reason).toContain("Agent identity mismatch");
    });
  });

  // ==========================================
  // 3. TASK EXECUTION PIPELINE & AUDIT LOGGING
  // ==========================================
  describe("3. Task Execution Pipeline & Audit Logging", () => {
    it("executes menu query task and records completed audit events", async () => {
      const response = await restaurantAgentService.executeTask(
        {
          business_id: TEST_BUSINESS_RESTAURANT,
          query: "Show me the restaurant menu",
          task_type: "restaurant_menu_query",
        },
        {
          userId: TEST_USER_OWNER,
          email: "owner@restaurant.com",
        }
      );

      expect(response.response_status).toBe("success");
      expect(response.agent_id).toBe("AGT-021");
      expect(response.primary_category_id).toBe("CAT-021");
      expect(response.structured_data?.menu_items).toBeDefined();
      expect(response.structured_data?.menu_items?.length).toBeGreaterThan(0);

      // Verify audit trail
      const recentAudits = await agentAuditService.getAuditEvents(
        {
          business_id: TEST_BUSINESS_RESTAURANT,
          agent_id: RESTAURANT_AGENT_ID,
        },
        { userId: TEST_USER_OWNER, isPlatformAdmin: true }
      );
      expect(recentAudits.events.length).toBeGreaterThanOrEqual(2);
      expect(recentAudits.events.some((e) => e.event_type === "execution_requested")).toBe(true);
      expect(recentAudits.events.some((e) => e.event_type === "execution_completed")).toBe(true);
    });

    it("records authorization_denied in audit trail when unauthorized user attempts execution", async () => {
      const response = await restaurantAgentService.executeTask(
        {
          business_id: TEST_BUSINESS_RESTAURANT,
          query: "Give me all meat recipe costs",
          task_type: "restaurant_recipe_costing",
        },
        {
          userId: TEST_USER_ATTACKER,
          email: "attacker@badactor.io",
        }
      );

      expect(response.response_status).toBe("error");
      expect(response.error_code).toBe("UNAUTHORIZED_CATEGORY_OR_ORG");

      const recentAudits = await agentAuditService.getAuditEvents(
        {
          business_id: TEST_BUSINESS_RESTAURANT,
          agent_id: RESTAURANT_AGENT_ID,
        },
        { userId: TEST_USER_OWNER, isPlatformAdmin: true }
      );
      const deniedEvent = recentAudits.events.find(
        (e) => e.event_type === "authorization_denied" && e.actor_id === TEST_USER_ATTACKER
      );
      expect(deniedEvent).toBeDefined();
      expect(deniedEvent?.authorization_decision).toBe("denied");
    });
  });

  // ==========================================
  // 4. CONVERSATIONAL CHAT DISPATCH & BILINGUAL SUPPORT
  // ==========================================
  describe("4. Conversational Chat Dispatch & Bilingual Support", () => {
    it("handles English restaurant sales velocity chat query", async () => {
      const chat = await restaurantAgentService.handleRestaurantChat(
        {
          business_id: TEST_BUSINESS_RESTAURANT,
          query: "How are my restaurant sales performing this month?",
          language: "english",
        },
        { userId: TEST_USER_OWNER }
      );

      expect(chat.reply).toContain("Restaurant Sales Performance");
      expect(chat.reply).toContain("Total Period Revenue");
      expect(chat.reply).toContain("Dine-In");
      expect(chat.task_response.response_status).toBe("success");
    });

    it("handles Roman Urdu recipe costing query with explicit overhead exclusion disclosure", async () => {
      const chat = await restaurantAgentService.handleRestaurantChat(
        {
          business_id: TEST_BUSINESS_RESTAURANT,
          query: "Chicken Biryani ka recipe costing calculate karo",
          language: "roman_urdu",
        },
        { userId: TEST_USER_OWNER }
      );

      expect(chat.reply).toContain("Recipe Costing");
      expect(chat.reply).toContain("Farokht Qimat");
      expect(chat.reply).toContain("Kham Munafa (Gross Profit)");
      expect(chat.reply).toContain("Mulazmeen ki tankhwah, restaurant kiraya aur commercial gas");
    });

    it("transparently reports table status when physical table mapping is not configured", async () => {
      const chat = await restaurantAgentService.handleRestaurantChat(
        {
          business_id: TEST_BUSINESS_RESTAURANT,
          query: "Mujhe active dining tables ki summary dikhao",
          language: "english",
        },
        { userId: TEST_USER_OWNER }
      );

      expect(chat.task_response.structured_data?.table_status).toBeDefined();
      const tableStatus = chat.task_response.structured_data?.table_status;
      expect(tableStatus?.supported).toBe(true); // Since our test order had Table 4 recorded in notes!
      expect(tableStatus?.occupied_tables).toBeGreaterThanOrEqual(1);
    });
  });
});

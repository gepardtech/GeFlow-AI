/**
 * GeFlow AI — AGT-021 Restaurant Agent Calculations & Domain Logic Test Suite (Step 15)
 *
 * Validates recipe costing formulas, food cost percentage, meat cooking shrinkage yields,
 * production capacity bottleneck, UoM conversions, supplier comparisons,
 * order type breakdowns, perishable audits, and regression integrity.
 */

import { describe, it, expect, beforeAll } from "vitest";
import { restaurantAgentService, RESTAURANT_AGENT_ID } from "./restaurantAgentService";
import { cafeAgentService, CAFE_AGENT_ID } from "../cafe/cafeAgentService";
import { businessDataSyncService } from "../../team/businessDataSyncService";
import { productVariationsStorage } from "../../productVariationsStorage";

describe("Step 15: Restaurant Agent (AGT-021) Calculations & Workflows", () => {
  const TEST_BUSINESS_RESTAURANT = "biz_restaurant_calculations_01";
  const TEST_USER = "user_rest_calc_owner";

  beforeAll(() => {
    // Seed detailed restaurant inventory and products
    businessDataSyncService.syncBatch(TEST_BUSINESS_RESTAURANT, {
      businessName: "Gourmet Bistro & Grill",
      ownerUserId: TEST_USER,
      categories: [
        { id: "CAT-021", name: "Restaurant & Dine-In" },
        { id: "cat_grill", name: "Grill & Steaks" },
      ],
      products: [
        {
          id: "prod_ribeye_steak",
          business_id: TEST_BUSINESS_RESTAURANT,
          name: "Angus Ribeye Steak 300g",
          retail_price: 32.0,
          purchase_cost: 11.2,
          stock_units: 25,
          min_stock_alert: 5,
          status: "active",
          category_id: "CAT-021",
          uom: "portion",
        },
        {
          id: "prod_mutton_karahi",
          business_id: TEST_BUSINESS_RESTAURANT,
          name: "Desi Mutton Karahi 1kg",
          retail_price: 28.0,
          purchase_cost: 12.0,
          stock_units: 18,
          min_stock_alert: 5,
          status: "active",
          category_id: "CAT-021",
          uom: "handi",
        },
        {
          id: "prod_raw_beef",
          business_id: TEST_BUSINESS_RESTAURANT,
          name: "Prime Raw Beef Cut",
          retail_price: 15.0,
          purchase_cost: 10.0,
          stock_units: 8, // kg
          min_stock_alert: 15,
          status: "low_stock",
          category_id: "CAT-021",
          uom: "kg",
        },
        {
          id: "prod_raw_chicken",
          business_id: TEST_BUSINESS_RESTAURANT,
          name: "Fresh Whole Chicken",
          retail_price: 7.5,
          purchase_cost: 5.0,
          stock_units: 2, // kg - critically low
          min_stock_alert: 10,
          status: "low_stock",
          category_id: "CAT-021",
          uom: "kg",
        },
        {
          id: "prod_cooking_oil",
          business_id: TEST_BUSINESS_RESTAURANT,
          name: "Pure Corn Cooking Oil",
          retail_price: 4.0,
          purchase_cost: 2.5,
          stock_units: 20, // liters
          min_stock_alert: 5,
          status: "active",
          category_id: "CAT-021",
          uom: "l",
        },
      ],
      sales: [
        {
          id: "sale_01",
          business_id: TEST_BUSINESS_RESTAURANT,
          total: 64.0,
          order_type: "dine_in",
          notes: "Table 12",
        },
        {
          id: "sale_02",
          business_id: TEST_BUSINESS_RESTAURANT,
          total: 32.0,
          order_type: "takeaway",
          notes: "Takeaway order",
        },
        {
          id: "sale_03",
          business_id: TEST_BUSINESS_RESTAURANT,
          total: 28.0,
          order_type: "delivery",
          notes: "Home Delivery",
        },
      ],
      sale_items: [
        {
          id: "si_01",
          sale_id: "sale_01",
          product_id: "prod_ribeye_steak",
          product_name: "Angus Ribeye Steak 300g",
          quantity: 2,
          unit_price: 32.0,
          unit_cost: 11.2,
        },
        {
          id: "si_02",
          sale_id: "sale_02",
          product_id: "prod_ribeye_steak",
          product_name: "Angus Ribeye Steak 300g",
          quantity: 1,
          unit_price: 32.0,
          unit_cost: 11.2,
        },
        {
          id: "si_03",
          sale_id: "sale_03",
          product_id: "prod_mutton_karahi",
          product_name: "Desi Mutton Karahi 1kg",
          quantity: 1,
          unit_price: 28.0,
          unit_cost: 12.0,
        },
      ],
    });
  });

  // ==========================================
  // 1. RECIPE COSTING, FOOD COST % & MARGINS
  // ==========================================
  describe("1. Recipe Costing, Food Cost % & Margins", () => {
    it("computes accurate recipe costing with custom itemized ingredients", () => {
      const costing = restaurantAgentService.calculateRecipeCosting({
        businessId: TEST_BUSINESS_RESTAURANT,
        productId: "prod_ribeye_steak",
        customIngredients: [
          {
            ingredient_id: "ing_beef_cut",
            name: "Prime Angus Beef 300g",
            quantity: 0.3,
            uom: "kg",
            unit_cost: 25.0, // $7.50
            total_cost: 7.5,
          },
          {
            ingredient_id: "ing_butter",
            name: "Herb Garlic Butter",
            quantity: 0.05,
            uom: "kg",
            unit_cost: 12.0, // $0.60
            total_cost: 0.6,
          },
          {
            ingredient_id: "ing_sides",
            name: "Mashed Potatoes & Greens",
            quantity: 1,
            uom: "portion",
            unit_cost: 1.4, // $1.40
            total_cost: 1.4,
          },
        ],
      });

      // Total Cost = 7.50 + 0.60 + 1.40 = 9.50
      expect(costing.total_recipe_cost).toBe(9.5);
      expect(costing.selling_price).toBe(32.0);

      // Food Cost % = (9.50 / 32.00) * 100 = 29.6875% -> 29.7%
      expect(costing.food_cost_percentage).toBe(29.7);

      // Gross Profit = 32.00 - 9.50 = 22.50
      expect(costing.gross_profit).toBe(22.5);

      // Gross Margin % = (22.50 / 32.00) * 100 = 70.3125% -> 70.3%
      expect(costing.gross_margin_percent).toBe(70.3);

      // Highest cost contributor: Prime Angus Beef (7.50 / 9.50 = ~79%)
      expect(costing.highest_cost_ingredient?.name).toBe("Prime Angus Beef 300g");
      expect(costing.highest_cost_ingredient?.total_cost).toBe(7.5);

      // Explicitly verifies gross profit distinction & excluded overheads
      expect(costing.profit_type).toBe("gross_profit");
      expect(costing.excluded_costs).toContain("labor");
      expect(costing.excluded_costs).toContain("rent");
      expect(costing.excluded_costs).toContain("commercial_gas");
    });

    it("calculates standalone food cost percentage correctly", () => {
      const foodCostPct = restaurantAgentService.calculateFoodCostPercentage(8.4, 28.0);
      // (8.40 / 28.00) * 100 = 30.0%
      expect(foodCostPct).toBe(30.0);
    });

    it("handles zero selling price safely without division by zero in food cost %", () => {
      const foodCostPct = restaurantAgentService.calculateFoodCostPercentage(8.4, 0);
      expect(foodCostPct).toBe(0);
    });

    it("calculates markup percentage based on gross profit and recipe cost", () => {
      // Selling: $30, Cost: $10 -> Profit: $20 -> Markup: (20/10)*100 = 200%
      const markup = restaurantAgentService.calculateMarkup(20, 10);
      expect(markup).toBe(200);
    });
  });

  // ==========================================
  // 2. MEAT COOKING SHRINKAGE & YIELD AUDIT
  // ==========================================
  describe("2. Meat Cooking Shrinkage & Yield Audit", () => {
    it("accurately factors 20% cooking shrinkage into effective cooked meat cost", () => {
      // 10kg raw beef @ $120 ($12/kg raw).
      // After 20% cooking moisture/fat shrinkage, cooked yield is 8kg.
      // Effective cooked cost = $120 / 8kg = $15.00/kg.
      // Shrinkage cost impact = $15.00 - $12.00 = +$3.00/kg.
      const audit = restaurantAgentService.calculateMeatShrinkageAdjustment({
        ingredientName: "Boneless Beef Shank",
        rawWeightKg: 10,
        rawCost: 120,
        shrinkageRate: 0.2, // 20%
      });

      expect(audit.raw_weight).toBe(10);
      expect(audit.shrinkage_rate_percent).toBe(20);
      expect(audit.cooked_yield_weight).toBe(8);
      expect(audit.effective_cooked_cost_per_unit).toBe(15.0);
      expect(audit.shrinkage_cost_impact).toBe(3.0);
    });

    it("applies meat shrinkage rate inside calculateRecipeCosting", () => {
      const costing = restaurantAgentService.calculateRecipeCosting({
        businessId: TEST_BUSINESS_RESTAURANT,
        productId: "prod_ribeye_steak",
        customIngredients: [
          {
            ingredient_id: "ing_beef",
            name: "Angus Beef Steak Cut",
            quantity: 0.35, // 350g raw
            uom: "kg",
            unit_cost: 20.0,
            total_cost: 7.0,
          },
        ],
        meatShrinkageRate: 0.15, // 15% shrinkage
      });

      expect(costing.meat_shrinkage_applied).toBeDefined();
      expect(costing.meat_shrinkage_applied?.raw_weight_kg).toBe(0.35);
      expect(costing.meat_shrinkage_applied?.shrinkage_percent).toBe(15);
      // Cooked weight = 0.35 * 0.85 = 0.2975 -> 0.298 kg
      expect(costing.meat_shrinkage_applied?.cooked_weight_kg).toBe(0.298);
      expect(costing.meat_shrinkage_applied?.effective_cost_per_cooked_kg).toBeGreaterThan(20.0);
    });
  });

  // ==========================================
  // 3. PRODUCTION CAPACITY & LIMITING INGREDIENT BOTTLENECK
  // ==========================================
  describe("3. Production Capacity & Limiting Ingredient Bottleneck", () => {
    it("correctly identifies the bottleneck ingredient restricting serving capacity", () => {
      // Dish requires: 0.25kg Chicken, 0.2kg Rice, 0.05L Oil
      // Stock available: Chicken: 2kg, Rice: 20kg, Oil: 5L
      // Capacities:
      // - Chicken: 2 / 0.25 = 8 servings
      // - Rice: 20 / 0.2 = 100 servings
      // - Oil: 5 / 0.05 = 100 servings
      // Limiting bottleneck: Chicken (8 servings)
      const capacity = restaurantAgentService.calculateProductionCapacity({
        businessId: TEST_BUSINESS_RESTAURANT,
        recipeIngredients: [
          { name: "Chicken", quantityRequired: 0.25, uom: "kg" },
          { name: "Rice", quantityRequired: 0.2, uom: "kg" },
          { name: "Cooking Oil", quantityRequired: 0.05, uom: "l" },
        ],
        availableStockOverride: {
          chicken: { stock: 2, uom: "kg" },
          rice: { stock: 20, uom: "kg" },
          "cooking oil": { stock: 5, uom: "l" },
        },
      });

      expect(capacity.maxCapacity).toBe(8);
      expect(capacity.limitingIngredient.toLowerCase()).toContain("chicken");
      expect(capacity.ingredientCapacities.find((c) => c.ingredient === "Chicken")?.capacity).toBe(8);
    });

    it("handles zero stock gracefully without crashing", () => {
      const capacity = restaurantAgentService.calculateProductionCapacity({
        businessId: TEST_BUSINESS_RESTAURANT,
        recipeIngredients: [{ name: "Saffron", quantityRequired: 0.001, uom: "kg" }],
        availableStockOverride: {
          saffron: { stock: 0, uom: "kg" },
        },
      });

      expect(capacity.maxCapacity).toBe(0);
      expect(capacity.limitingIngredient).toBe("Saffron");
    });
  });

  // ==========================================
  // 4. UNIT OF MEASURE (UoM) CONVERSIONS
  // ==========================================
  describe("4. Unit of Measure (UoM) Conversions", () => {
    it("converts kg to grams and vice versa with precision", () => {
      const toGrams = restaurantAgentService.convertUoM(2.5, "kg", "g");
      expect(toGrams.success).toBe(true);
      expect(toGrams.converted).toBe(2500);

      const toKg = restaurantAgentService.convertUoM(750, "g", "kg");
      expect(toKg.success).toBe(true);
      expect(toKg.converted).toBe(0.75);
    });

    it("converts liters to milliliters and vice versa", () => {
      const toMl = restaurantAgentService.convertUoM(1.5, "l", "ml");
      expect(toMl.success).toBe(true);
      expect(toMl.converted).toBe(1500);

      const toL = restaurantAgentService.convertUoM(250, "ml", "l");
      expect(toL.success).toBe(true);
      expect(toL.converted).toBe(0.25);
    });

    it("rejects incompatible cross-dimension conversions (e.g., kg to liter)", () => {
      const cross = restaurantAgentService.convertUoM(5, "kg", "l");
      expect(cross.success).toBe(false);
      expect(cross.reason).toContain("Cannot convert incompatible units");
    });
  });

  // ==========================================
  // 5. RECOMMENDED SELLING PRICE CALCULATION
  // ==========================================
  describe("5. Recommended Selling Price Calculation", () => {
    it("calculates selling price based on 70% target gross margin", () => {
      // Recipe Cost = $9.00, Target Margin = 70% (0.70)
      // Price = 9.00 / (1 - 0.70) = 9.00 / 0.30 = $30.00
      const rec = restaurantAgentService.calculateRecommendedSellingPrice(9.0, 70);
      expect(rec.recommendedPrice).toBe(30.0);
      expect(rec.displayedPrice).toBe("$30.00");
      expect(rec.targetMarginPercent).toBe(70);
      expect(rec.expectedFoodCostPercent).toBe(30.0);
    });

    it("rejects target margin >= 100% with mathematical validation error", () => {
      expect(() => {
        restaurantAgentService.calculateRecommendedSellingPrice(10.0, 100);
      }).toThrow(/mathematically invalid/);

      expect(() => {
        restaurantAgentService.calculateRecommendedSellingPrice(10.0, 105);
      }).toThrow(/mathematically invalid/);
    });
  });

  // ==========================================
  // 6. RESTAURANT SUPPLIER QUOTE COMPARISONS
  // ==========================================
  describe("6. Restaurant Supplier Quote Comparisons", () => {
    it("compares food supplier quotes and identifies lowest and total savings", () => {
      const comparison = restaurantAgentService.compareSuppliers([
        { supplier: "Al-Barakah Fresh Meat", unitPrice: 7.9, uom: "kg", quantity: 100 },
        { supplier: "Metro Wholesale", unitPrice: 8.5, uom: "kg", quantity: 100 },
        { supplier: "Kisan Farm Supply", unitPrice: 8.1, uom: "kg", quantity: 100 },
      ]);

      expect(comparison.lowestSupplier).toBe("Al-Barakah Fresh Meat");
      expect(comparison.lowestPrice).toBe(7.9);
      expect(comparison.highestSupplier).toBe("Metro Wholesale");
      expect(comparison.highestPrice).toBe(8.5);

      // Variance = 8.50 - 7.90 = $0.60/kg
      expect(comparison.priceDifferencePerUnit).toBe(0.6);
      // Total Difference on 100kg = $60.00
      expect(comparison.totalDifference).toBe(60.0);
    });
  });

  // ==========================================
  // 7. RESTAURANT SALES VELOCITY & ORDER TYPE BREAKDOWN
  // ==========================================
  describe("7. Restaurant Sales Velocity & Order Type Breakdown", () => {
    it("breaks down sales by Dine-In, Takeaway, and Delivery", () => {
      const sales = restaurantAgentService.analyzeSalesPerformance(TEST_BUSINESS_RESTAURANT);

      expect(sales.total_period_revenue).toBe(124.0); // 64 + 32 + 28
      expect(sales.total_transactions).toBe(3);
      expect(sales.average_order_value).toBe(41.33);

      // Order type breakdown
      expect(sales.order_type_breakdown.dine_in_orders).toBe(1);
      expect(sales.order_type_breakdown.dine_in_revenue).toBe(64.0);
      expect(sales.order_type_breakdown.takeaway_orders).toBe(1);
      expect(sales.order_type_breakdown.takeaway_revenue).toBe(32.0);
      expect(sales.order_type_breakdown.delivery_orders).toBe(1);
      expect(sales.order_type_breakdown.delivery_revenue).toBe(28.0);

      // Best selling items
      expect(sales.best_selling_items[0].product_name).toBe("Angus Ribeye Steak 300g");
      expect(sales.best_selling_items[0].quantity_sold).toBe(3);
    });
  });

  // ==========================================
  // 8. STOCK AVAILABILITY & PERISHABLE MEAT AUDIT
  // ==========================================
  describe("8. Stock Availability & Perishable Meat Audit", () => {
    it("audits perishable meats and links low stock ingredients to affected menu dishes", () => {
      const audit = restaurantAgentService.auditStockAvailability(TEST_BUSINESS_RESTAURANT);

      expect(audit.summary.total_items_checked).toBeGreaterThan(0);
      expect(audit.perishables.length).toBeGreaterThan(0);

      // Fresh Whole Chicken is critically low (2kg vs alert 10kg)
      const lowChicken = audit.low_stock_ingredients.find((i) => i.name.toLowerCase().includes("chicken"));
      expect(lowChicken).toBeDefined();
      expect(lowChicken?.status).toBe("low_stock");
      expect(lowChicken?.is_perishable).toBe(true);

      // Affected dishes must include chicken dishes
      expect(audit.affected_menu_items.length).toBeGreaterThan(0);
      expect(audit.affected_menu_items).toContain("Chicken Biryani");
    });
  });

  // ==========================================
  // 9. NON-REGRESSION: CAFE AGENT (AGT-019) REMAINS UNAFFECTED
  // ==========================================
  describe("9. Non-Regression: Cafe Agent (AGT-019) Integrity", () => {
    it("ensures Cafe Agent (AGT-019) functions independently without side-effects", async () => {
      const cafeStatus = await cafeAgentService.getPilotStatus();
      expect(cafeStatus.agent_id).toBe("AGT-019");
      expect(cafeStatus.primary_category_id).toBe("CAT-019");

      // Verify UoM conversion on cafe service is independent
      const cafeUom = cafeAgentService.convertUoM(1000, "g", "kg");
      expect(cafeUom.success).toBe(true);
      expect(cafeUom.converted).toBe(1);
    });
  });
});

/**
 * GeFlow AI — AGT-020 Fast Food Calculations & Domain Logic Test Suite (Step 17)
 *
 * Tests all Fast Food calculations and edge cases:
 * - Ingredient cost w/ UoM conversions (g->kg, ml->l, doz->pcs)
 * - Incompatible UoM rejection (never guesses conversions)
 * - Recipe cost + Packaging cost + Total Product Cost + Gross Profit/Margin/Markup
 * - Batch cost & Usable Yield & Portion cost
 * - Combo meal bundle costing, savings & margin (plus missing bundle transparency)
 * - Ingredient cost variation simulation
 * - Kitchen serving capacity & bottleneck detection
 * - Stock, packaging & expiry audit
 * - Waste audit (recorded events vs transparent no-data reporting)
 * - Sales performance & peak hours & channel tags
 * - Demand forecasting (insufficient data vs multi-day projection)
 * - Supplier comparison (no auto-submission)
 */

import { describe, it, expect, beforeAll } from "vitest";
import { fastFoodAgentService } from "./fastFoodAgentService";
import { businessDataSyncService } from "../../team/businessDataSyncService";
import { productVariationsStorage } from "../../productVariationsStorage";
import { organizationAuthService } from "../../auth/organizationAuthService";

describe("Step 17: Fast Food Agent (AGT-020) Calculations & Domain Intelligence", () => {
  const TEST_BIZ = "biz_fastfood_calc_01";
  const TEST_USER = "user_fastfood_calc_owner";

  beforeAll(async () => {
    await organizationAuthService.resolveCategory("CAT-020");

    const pastExpired = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const soonExpiry = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
    const now = new Date().toISOString();

    businessDataSyncService.syncBatch(TEST_BIZ, {
      businessName: "Metro Burger & Chicken QSR",
      ownerUserId: TEST_USER,
      categories: [{ id: "CAT-020", name: "Fast Food & Quick Service" }],
      products: [
        {
          id: "calc_burger_01",
          business_id: TEST_BIZ,
          name: "Smash Beef Burger",
          retail_price: 10.0,
          purchase_cost: 3.5,
          stock_units: 30,
          min_stock_alert: 8,
          status: "active",
          category_id: "CAT-020",
          uom: "pcs",
          created_at: now,
          updated_at: now,
        },
        {
          id: "calc_fries_01",
          business_id: TEST_BIZ,
          name: "Crispy Fries Regular",
          retail_price: 3.0,
          purchase_cost: 0.75,
          stock_units: 50,
          min_stock_alert: 10,
          status: "active",
          category_id: "CAT-020",
          uom: "portion",
          created_at: now,
          updated_at: now,
        },
        {
          id: "calc_drink_01",
          business_id: TEST_BIZ,
          name: "Fountain Soda",
          retail_price: 2.0,
          purchase_cost: 0.35,
          stock_units: 100,
          min_stock_alert: 20,
          status: "active",
          category_id: "CAT-020",
          uom: "cup",
          created_at: now,
          updated_at: now,
        },
        {
          id: "calc_combo_01",
          business_id: TEST_BIZ,
          name: "Smash Burger Combo Meal",
          retail_price: 12.5,
          purchase_cost: 4.6,
          stock_units: 20,
          min_stock_alert: 5,
          status: "active",
          category_id: "CAT-020",
          uom: "set",
          created_at: now,
          updated_at: now,
        },
        {
          id: "calc_nocost_01",
          business_id: TEST_BIZ,
          name: "Secret Menu Wrap",
          retail_price: 5.5,
          purchase_cost: 0,
          stock_units: 15,
          min_stock_alert: 5,
          status: "active",
          category_id: "CAT-020",
          uom: "pcs",
          created_at: now,
          updated_at: now,
        },
        {
          id: "calc_ing_beef_01",
          business_id: TEST_BIZ,
          name: "Fresh Beef Patty Mince",
          retail_price: 0,
          purchase_cost: 10.0, // $10 per kg
          stock_units: 2, // low stock (<= 5)
          min_stock_alert: 5,
          expiry_date: soonExpiry,
          status: "low_stock",
          category_id: "CAT-020",
          uom: "kg",
          created_at: now,
          updated_at: now,
        },
        {
          id: "calc_ing_cheese_01",
          business_id: TEST_BIZ,
          name: "Cheddar Cheese Slices",
          retail_price: 0,
          purchase_cost: 8.0, // $8 per kg
          stock_units: 4,
          min_stock_alert: 2,
          expiry_date: pastExpired,
          status: "active",
          category_id: "CAT-020",
          uom: "kg",
          created_at: now,
          updated_at: now,
        },
        {
          id: "calc_pkg_box_01",
          business_id: TEST_BIZ,
          name: "Clamshell Burger Box",
          retail_price: 0,
          purchase_cost: 0.25,
          stock_units: 300,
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
          id: "s_calc_01",
          business_id: TEST_BIZ,
          total: 25.0,
          profit: 15.8,
          status: "completed",
          order_type: "drive_thru",
          created_at: "2026-11-15T12:30:00.000Z",
        },
        {
          id: "s_calc_02",
          business_id: TEST_BIZ,
          total: 12.5,
          profit: 7.9,
          status: "completed",
          order_type: "delivery",
          created_at: "2026-11-16T20:10:00.000Z",
        },
        {
          id: "s_calc_03",
          business_id: TEST_BIZ,
          total: 15.0,
          profit: 9.5,
          status: "completed",
          order_type: "takeaway",
          created_at: "2026-11-17T20:45:00.000Z",
        },
        {
          id: "s_calc_04",
          business_id: TEST_BIZ,
          total: 12.5,
          profit: 7.9,
          status: "completed",
          order_type: "drive_thru",
          created_at: "2026-11-18T12:15:00.000Z",
        },
        {
          id: "s_calc_05",
          business_id: TEST_BIZ,
          total: 10.0,
          profit: 6.5,
          status: "completed",
          order_type: "takeaway",
          created_at: "2026-11-19T20:05:00.000Z",
        },
      ],
      sale_items: [
        { id: "si_c1", sale_id: "s_calc_01", product_id: "calc_combo_01", product_name: "Smash Burger Combo Meal", quantity: 2, unit_price: 12.5, unit_cost: 4.6 },
        { id: "si_c2", sale_id: "s_calc_02", product_id: "calc_combo_01", product_name: "Smash Burger Combo Meal", quantity: 1, unit_price: 12.5, unit_cost: 4.6 },
        { id: "si_c3", sale_id: "s_calc_03", product_id: "calc_fries_01", product_name: "Crispy Fries Regular", quantity: 5, unit_price: 3.0, unit_cost: 0.75 },
        { id: "si_c4", sale_id: "s_calc_04", product_id: "calc_combo_01", product_name: "Smash Burger Combo Meal", quantity: 1, unit_price: 12.5, unit_cost: 4.6 },
        { id: "si_c5", sale_id: "s_calc_05", product_id: "calc_burger_01", product_name: "Smash Beef Burger", quantity: 1, unit_price: 10.0, unit_cost: 3.5 },
      ],
      stock_movements: [
        {
          id: "mov_waste_01",
          business_id: TEST_BIZ,
          product_id: "calc_ing_cheese_01",
          type: "spoilage",
          quantity: 1.5,
          reason: "Expired batch discarded",
          created_at: now,
        },
      ],
    });

    productVariationsStorage.saveConfig({
      product_id: "calc_burger_01",
      business_id: TEST_BIZ,
      product_type: "recipe",
      attributes: [],
      variants: [],
      modifiers: [],
      bundle_items: [
        // 250g beef @ $10/kg = $2.50
        { product_id: "calc_ing_beef_01", name: "Fresh Beef Patty Mince", quantity: 250, uom: "g" } as any,
        // 50g cheese @ $8/kg = $0.40
        { product_id: "calc_ing_cheese_01", name: "Cheddar Cheese Slices", quantity: 50, uom: "g" } as any,
        // 1 box @ $0.25 = $0.25
        { product_id: "calc_pkg_box_01", name: "Clamshell Burger Box", quantity: 1, uom: "pcs" } as any,
      ],
      updated_at: now,
    });

    productVariationsStorage.saveConfig({
      product_id: "calc_combo_01",
      business_id: TEST_BIZ,
      product_type: "bundle",
      attributes: [],
      variants: [],
      modifiers: [],
      bundle_items: [
        { product_id: "calc_burger_01", name: "Smash Beef Burger", quantity: 1 },
        { product_id: "calc_fries_01", name: "Crispy Fries Regular", quantity: 1 },
        { product_id: "calc_drink_01", name: "Fountain Soda", quantity: 1 },
      ],
      updated_at: now,
    });
  });

  describe("1. UoM Conversions & Ingredient Costing", () => {
    it("converts compatible weight, volume, and count units accurately", () => {
      expect(fastFoodAgentService.convertUoM(250, "g", "kg")).toEqual({ success: true, converted: 0.25 });
      expect(fastFoodAgentService.convertUoM(500, "ml", "l")).toEqual({ success: true, converted: 0.5 });
      expect(fastFoodAgentService.convertUoM(2, "doz", "pcs")).toEqual({ success: true, converted: 24 });
    });

    it("rejects incompatible UoM conversions instead of guessing", () => {
      const wToV = fastFoodAgentService.convertUoM(250, "g", "ml");
      expect(wToV.success).toBe(false);
      expect(wToV.reason).toContain("Cannot convert incompatible units");

      const wToC = fastFoodAgentService.convertUoM(1, "kg", "pcs");
      expect(wToC.success).toBe(false);
    });

    it("computes recipe cost + packaging cost + gross profit/margin/markup accurately", () => {
      const costing = fastFoodAgentService.calculateProductCosting({
        businessId: TEST_BIZ,
        productId: "calc_burger_01",
      });

      // Recipe: 0.25kg beef * $10 = $2.50 + 0.05kg cheese * $8 = $0.40 => $2.90
      // Packaging: 1 box * $0.25 => $0.25
      // Total Product Cost = $3.15
      expect(costing.recipe_status).toBe("complete");
      expect(costing.total_recipe_cost).toBe(2.9);
      expect(costing.total_packaging_cost).toBe(0.25);
      expect(costing.total_product_cost).toBe(3.15);
      expect(costing.selling_price).toBe(10.0);
      expect(costing.gross_profit).toBe(6.85);
      expect(costing.gross_margin_percent).toBe(68.5);
      expect(costing.food_cost_percentage).toBe(31.5);
      expect(costing.highest_cost_ingredient?.name).toBe("Fresh Beef Patty Mince");
    });

    it("reports missing recipe and cost transparently without inventing values", () => {
      const missingCost = fastFoodAgentService.calculateProductCosting({
        businessId: TEST_BIZ,
        productId: "calc_nocost_01",
      });
      expect(missingCost.recipe_status).toBe("missing");
      expect(missingCost.calculation_basis).toBe("unavailable");
      expect(missingCost.total_product_cost).toBe(0);
      expect(missingCost.notes).toContain("No recipe ingredients or purchase costs");
    });

    it("rejects invalid >= 100% target gross margins", () => {
      expect(() => fastFoodAgentService.calculateRecommendedSellingPrice(3.15, 100)).toThrow(
        "mathematically invalid"
      );
      const rec = fastFoodAgentService.calculateRecommendedSellingPrice(3.0, 70);
      expect(rec.recommendedPrice).toBe(10.0);
      expect(rec.expectedFoodCostPercent).toBe(30);
    });
  });

  describe("2. Batch, Combo & Ingredient Cost Variation Calculations", () => {
    it("computes batch cost, usable yield after prep waste, and portion cost accurately", () => {
      const batch = fastFoodAgentService.calculateBatchAndPortionCost({
        batchName: "Garlic Mayo Sauce Batch",
        ingredients: [
          { name: "Mayonnaise Base", quantity: 4, uom: "kg", unit_cost: 4.0 }, // $16.00
          { name: "Garlic & Spices", quantity: 1000, uom: "g", purchase_uom: "kg", unit_cost: 6.0 }, // $6.00
        ],
        grossYield: 5000, // 5000g
        prepWasteRate: 0.04, // 4% -> usable = 4800g
        yieldUom: "g",
        portionSize: 60, // 60g per cup -> 80 portions
        packagingCostPerPortion: 0.05,
        sellingPricePerPortion: 0.75,
      });

      expect(batch.total_batch_cost).toBe(22.0);
      expect(batch.usable_batch_yield).toBe(4800);
      expect(batch.total_portions).toBe(80);
      expect(batch.portion_cost).toBe(0.28); // 22 / 80 = 0.275 -> 0.28
      expect(batch.total_cost_per_portion).toBe(0.33);
      expect(batch.gross_profit_per_portion).toBe(0.42);
    });

    it("calculates combo bundle savings, total cost, and margin cleanly", () => {
      const combo = fastFoodAgentService.analyzeComboMeal({
        businessId: TEST_BIZ,
        productId: "calc_combo_01",
      });

      // Standalone: Burger ($10) + Fries ($3) + Soda ($2) = $15.00
      // Combo Price: $12.50 -> Customer Saves $2.50 (16.7%)
      // Costs: Burger BOM ($3.15) + Fries ($0.75) + Soda ($0.35) = $4.25
      // Gross Profit: $12.50 - $4.25 = $8.25 (66% margin)
      expect(combo.supported).toBe(true);
      expect(combo.standalone_total_price).toBe(15.0);
      expect(combo.combo_selling_price).toBe(12.5);
      expect(combo.customer_savings).toBe(2.5);
      expect(combo.discount_percentage).toBe(16.7);
      expect(combo.total_combo_cost).toBe(4.25);
      expect(combo.combo_gross_profit).toBe(8.25);
      expect(combo.combo_gross_margin_percent).toBe(66);
      expect(combo.cost_completeness).toBe("complete");
    });

    it("handles items without combo bundle configuration transparently", () => {
      const noCombo = fastFoodAgentService.analyzeComboMeal({
        businessId: TEST_BIZ,
        productId: "calc_nocost_01",
      });
      expect(noCombo.supported).toBe(false);
      expect(noCombo.message).toContain("No combo bundle definition");
    });

    it("simulates ingredient cost variation impact on gross profit & margin", () => {
      const variation = fastFoodAgentService.analyzeIngredientCostVariation({
        businessId: TEST_BIZ,
        productId: "calc_burger_01",
        ingredientName: "Beef",
        priceChangePercent: 20, // +20% on $2.50 beef = +$0.50 -> new cost $3.65
      });

      expect(variation.original_total_cost).toBe(3.15);
      expect(variation.new_ingredient_cost).toBe(3.0);
      expect(variation.new_total_cost).toBe(3.65);
      expect(variation.new_gross_profit).toBe(6.35);
      expect(variation.new_margin_percent).toBe(63.5);
      expect(variation.margin_impact_points).toBe(-5);
    });
  });

  describe("3. Kitchen Capacity, Stock/Expiry Audit, Waste, Sales, Forecast & Suppliers", () => {
    it("calculates kitchen serving capacity with UoM normalization and limiting bottleneck", () => {
      const cap = fastFoodAgentService.calculateServingCapacity({
        businessId: TEST_BIZ,
        recipeIngredients: [
          { name: "Fresh Beef Patty Mince", quantityRequired: 250, uom: "g" }, // 2kg = 2000g -> 8 burgers
          { name: "Cheddar Cheese Slices", quantityRequired: 50, uom: "g" }, // 4kg = 4000g -> 80 burgers
          { name: "Clamshell Burger Box", quantityRequired: 1, uom: "pcs" }, // 300 -> 300 burgers
        ],
      });

      expect(cap.maxCapacity).toBe(8);
      expect(cap.limitingIngredient).toBe("Fresh Beef Patty Mince");
    });

    it("audits stock levels, expiry dates, and affected fast food menu items", () => {
      const audit = fastFoodAgentService.auditStockAvailability(TEST_BIZ);
      expect(audit.low_stock_ingredients.some((i) => i.name === "Fresh Beef Patty Mince")).toBe(true);
      expect(audit.expiring_or_expired_items.some((i) => i.expiry_status === "expired")).toBe(true);
      expect(audit.expiring_or_expired_items.some((i) => i.expiry_status === "expiring_soon")).toBe(true);
      expect(audit.affected_menu_items.length).toBeGreaterThan(0);
    });

    it("audits recorded food waste movements and refuses to invent waste when unrecorded", () => {
      const waste = fastFoodAgentService.auditFoodWaste(TEST_BIZ);
      expect(waste.has_recorded_waste_data).toBe(true);
      expect(waste.recorded_events_count).toBe(1);
      expect(waste.total_wasted_quantity).toBe(1.5);
      expect(waste.total_estimated_loss_value).toBe(12.0); // 1.5kg * $8/kg

      const emptyWaste = fastFoodAgentService.auditFoodWaste("biz_empty_waste_01");
      expect(emptyWaste.has_recorded_waste_data).toBe(false);
      expect(emptyWaste.recorded_events_count).toBe(0);
      expect(emptyWaste.notes).toContain("Assumed waste percentages are never fabricated");
    });

    it("analyzes sales performance, AOV, channels, and peak hours", () => {
      const sales = fastFoodAgentService.analyzeSalesPerformance(TEST_BIZ, "this_month");
      expect(sales.total_transactions).toBe(5);
      expect(sales.total_period_revenue).toBe(75.0);
      expect(sales.average_order_value).toBe(15.0);
      expect(sales.channel_breakdown.has_channel_tags).toBe(true);
      expect(sales.channel_breakdown.drive_thru_orders).toBe(2);
      expect(sales.channel_breakdown.delivery_orders).toBe(1);
      expect(sales.best_selling_items[0].product_name).toBe("Crispy Fries Regular");
      expect(sales.peak_hours.length).toBeGreaterThan(0);
    });

    it("forecasts demand when sufficient history exists and refuses when history is insufficient", () => {
      const forecast = fastFoodAgentService.forecastDemand(TEST_BIZ, 7);
      expect(forecast.sufficient_history).toBe(true);
      expect(forecast.historical_days_observed).toBe(5);
      expect(forecast.is_estimate).toBe(true);
      expect(forecast.projected_period_orders).toBe(7);

      const insufficient = fastFoodAgentService.forecastDemand("biz_fastfood_no_history", 7);
      expect(insufficient.sufficient_history).toBe(false);
      expect(insufficient.confidence).toBe("insufficient_data");
      expect(insufficient.message).toContain("Insufficient historical sales data");
    });

    it("compares supplier quotes deterministically and marks authorization required", () => {
      const comp = fastFoodAgentService.compareSuppliers([
        { supplier: "Prime Meats", unitPrice: 10.5, uom: "kg", quantity: 40 },
        { supplier: "Metro QSR Supply", unitPrice: 9.25, uom: "kg", quantity: 40 },
      ]);
      expect(comp.lowestSupplier).toBe("Metro QSR Supply");
      expect(comp.lowestPrice).toBe(9.25);
      expect(comp.priceDifferencePerUnit).toBe(1.25);
      expect(comp.totalDifference).toBe(50.0);
      expect(comp.requires_authorization).toBe(true);
    });
  });
});

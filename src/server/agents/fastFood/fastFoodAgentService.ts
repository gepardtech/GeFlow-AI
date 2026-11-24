/**
 * GeFlow AI — Fast Food & Quick Service Agent (AGT-020) Service (Step 17)
 *
 * Implements the specialized Fast Food & Quick Service AI agent under the GeFlow AI
 * 29-agent architecture. Integrates AGT-020 identity, CAT-020 category authorization,
 * agent configuration & versioning, organization-level isolation, Shared Tool Gateway,
 * UoM registry conversions, deterministic QSR cost/margin/combo/batch calculations,
 * and centralized audit logging.
 */

import crypto from "crypto";
import { agentRegistryService } from "../agentRegistryService";
import { agentVersioningService } from "../agentVersioningService";
import { agentConfigurationService } from "../../configurations/agentConfigurationService";
import { organizationAuthService } from "../../auth/organizationAuthService";
import { businessDataSyncService } from "../../team/businessDataSyncService";
import { productVariationsStorage } from "../../productVariationsStorage";
import { uomService } from "../../uom/uomService";
import { toolGatewayService } from "../../tools/toolGatewayService";
import { agentAuditService } from "../../executions/agentAuditService";
import { screenPromptInjectionQuery } from "../../ai/errors";
import {
  classifyConversationalIntent,
  detectConversationalLanguage,
  extractRequestedTimeframe,
} from "../../ai/languageDetector";
import {
  conversationalIntelligenceService,
  findMatchedCatalogItems,
  isFollowUpDrillDownQuery,
} from "../../ai/conversationalIntelligenceService";
import {
  FastFoodAgentResponsePayload,
  FastFoodBatchCostAnalysis,
  FastFoodChatRequest,
  FastFoodComboAnalysis,
  FastFoodComboComponent,
  FastFoodDemandForecast,
  FastFoodIngredientVariationAnalysis,
  FastFoodMenuItem,
  FastFoodRecipeAnalysis,
  FastFoodRecipeIngredient,
  FastFoodRecommendation,
  FastFoodSalesPerformance,
  FastFoodServingCapacity,
  FastFoodStockAuditItem,
  FastFoodSupplierComparison,
  FastFoodVariantAndModifierSummary,
  FastFoodWasteAudit,
} from "./fastFoodAgentTypes";

export const FAST_FOOD_AGENT_ID = "AGT-020";
export const FAST_FOOD_CATEGORY_ID = "CAT-020";
export const FAST_FOOD_AGENT_NAME = "Fast Food & Quick Service Agent";
export const FAST_FOOD_PILOT_STATUS = "development_testing";

const EXCLUDED_QSR_COSTS = [
  "labor",
  "rent",
  "electricity",
  "commercial_gas",
  "delivery_commission",
  "equipment_depreciation",
];

// Fast food raw ingredient to affected menu items mapping
const FAST_FOOD_INGREDIENT_AFFECTED_ITEMS: Record<string, string[]> = {
  burger_bun: ["Zinger Burger", "Classic Beef Burger", "Double Cheese Burger", "Chicken Patty Burger"],
  bun: ["Zinger Burger", "Classic Beef Burger", "Chicken Burger", "Hot Dog"],
  chicken_fillet: ["Zinger Burger", "Crispy Fried Chicken", "Chicken Wrap", "Chicken Strips"],
  chicken: ["Zinger Burger", "Crispy Fried Chicken", "Chicken Nuggets", "Chicken Wrap", "Chicken Wings"],
  beef_patty: ["Classic Beef Burger", "Double Smash Burger", "BBQ Beef Burger"],
  beef: ["Classic Beef Burger", "Double Smash Burger", "Loaded Beef Fries"],
  potato_fries: ["Regular Fries", "Large Fries", "Loaded Cheese Fries", "Combo Meals"],
  fries: ["Regular Fries", "Large Fries", "Curly Fries", "Combo Meals"],
  mozzarella_cheese: ["Pepperoni Pizza", "Fajita Pizza", "Cheese Burger", "Loaded Fries"],
  cheese: ["Cheese Burger", "Pizza", "Loaded Fries", "Cheese Quesadilla"],
  pizza_dough: ["Small Pizza", "Medium Pizza", "Large Pizza", "Garlic Bread"],
  cooking_oil: ["French Fries", "Crispy Fried Chicken", "Chicken Wings", "Onion Rings"],
  tortilla_wrap: ["Chicken Shawarma Wrap", "Crispy Twister Wrap", "Beef Wrap"],
  burger_box: ["Burger Takeaway Orders", "Combo Meals"],
  fries_sleeve: ["Regular Fries", "Large Fries", "Combo Meals"],
  beverage_cup: ["Fountain Soda", "Cold Drink", "Milkshake", "Combo Drinks"],
};

function roundCurrency(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function roundQty(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 10000) / 10000;
}

function roundPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 10) / 10;
}

export class FastFoodAgentService {
  /**
   * Returns metadata, versioning, capabilities, permissions, and configuration for AGT-020.
   */
  public async getPilotStatus(_businessId?: string): Promise<{
    agent_id: string;
    agent_name: string;
    primary_category_id: string;
    primary_category_name: string;
    pilot_status: string;
    active_version: string;
    contract_version: string;
    schema_version: string;
    supported_task_categories: string[];
    capabilities: string[];
    permissions: string[];
    configuration: Record<string, any>;
  }> {
    const agent = agentRegistryService.getAgentById(FAST_FOOD_AGENT_ID);
    if (!agent) {
      throw new Error(`Agent '${FAST_FOOD_AGENT_ID}' is not registered in Agent Registry.`);
    }

    const activeVersion = agentVersioningService.getActiveVersion(FAST_FOOD_AGENT_ID);
    const versionStr = activeVersion?.version || agent.version || "1.0.0";
    const contractVersionStr = activeVersion?.contract_version || agent.contract_version || "1.0";

    const schema = agentConfigurationService.getSchema(FAST_FOOD_AGENT_ID);
    const baseConfig = agentConfigurationService.getConfiguration(FAST_FOOD_AGENT_ID);

    return {
      agent_id: agent.agent_id,
      agent_name: agent.name,
      primary_category_id: agent.primary_category_id || FAST_FOOD_CATEGORY_ID,
      primary_category_name: agent.configuration?.specialized_domain || "Fast Food & Quick Service",
      pilot_status: FAST_FOOD_PILOT_STATUS,
      active_version: versionStr,
      contract_version: contractVersionStr,
      schema_version: schema.schema_version,
      supported_task_categories: [
        "fast_food_menu_query",
        "fast_food_recipe_costing",
        "fast_food_batch_costing",
        "fast_food_combo_analysis",
        "fast_food_ingredient_variation",
        "fast_food_stock_audit",
        "fast_food_waste_audit",
        "fast_food_serving_capacity",
        "fast_food_sales_performance",
        "fast_food_demand_forecast",
        "fast_food_supplier_comparison",
      ],
      capabilities: agent.capabilities,
      permissions: agent.permissions,
      configuration: baseConfig?.agent_specific_parameters || {
        fryer_oil_test_frequency_hours: 12,
        drive_thru_order_target_seconds: 180,
        combo_meal_auto_upsell: true,
      },
    };
  }

  /**
   * Enforces organization isolation, agent identity validation, and CAT-020 category boundary.
   */
  public async validateAccess(params: {
    userId: string;
    businessId: string;
    isPlatformAdmin?: boolean;
    requestedAgentId?: string;
    requiredRole?: "owner" | "admin" | "manager" | "inventory" | "cashier" | "member";
  }): Promise<{ allowed: boolean; role: string; categoryId: string; reason?: string }> {
    const requestedAgent = (params.requestedAgentId || FAST_FOOD_AGENT_ID).trim().toUpperCase();
    if (requestedAgent !== FAST_FOOD_AGENT_ID) {
      return {
        allowed: false,
        role: "none",
        categoryId: "",
        reason: `Agent identity mismatch: Requested '${requestedAgent}' but expected '${FAST_FOOD_AGENT_ID}'.`,
      };
    }

    const orgAuth = await organizationAuthService.authorizeOrganizationAccess({
      userId: params.userId,
      businessId: params.businessId,
      isPlatformAdmin: params.isPlatformAdmin,
      requiredRole: params.requiredRole,
    });

    if (!orgAuth.allowed) {
      return {
        allowed: false,
        role: "none",
        categoryId: "",
        reason: orgAuth.reason || "Unauthorized organization access.",
      };
    }

    const catAuth = await organizationAuthService.authorizeCategoryAccess({
      businessId: params.businessId,
      requestedAgentId: FAST_FOOD_AGENT_ID,
      userRole: orgAuth.role as any,
    });

    if (!catAuth.allowed) {
      return {
        allowed: false,
        role: orgAuth.role || "member",
        categoryId: catAuth.category?.categoryId || "",
        reason:
          catAuth.reason ||
          `Business does not have category '${FAST_FOOD_CATEGORY_ID}' authorized for ${FAST_FOOD_AGENT_ID}.`,
      };
    }

    return {
      allowed: true,
      role: orgAuth.role || "member",
      categoryId: catAuth.category?.categoryId || FAST_FOOD_CATEGORY_ID,
    };
  }

  // ==========================================
  // MENU, VARIANTS, MODIFIERS & UOM HELPERS
  // ==========================================

  private isRawIngredientOrPackaging(productName: string): boolean {
    const lower = productName.toLowerCase();
    return (
      lower.includes("bulk raw") ||
      lower.includes("unprocessed") ||
      lower.includes("raw ") ||
      lower.includes("50l drum") ||
      lower.includes("25kg sack") ||
      lower.includes("packaging crate") ||
      lower.includes("wrapper pack") ||
      lower.includes("burger bun pack") ||
      lower.includes("frozen fries bag")
    );
  }

  /**
   * Retrieves fast food menu items with variant, modifier/add-on, and combo awareness.
   */
  public getFastFoodMenu(businessId: string): FastFoodMenuItem[] {
    const data = businessDataSyncService.getBusinessData(businessId, "manager");
    const products = data.products || [];

    return products
      .filter((p: any) => !this.isRawIngredientOrPackaging(p.name || ""))
      .map((p: any) => {
        const varConfig = productVariationsStorage.getByProduct(p.id);
        const variants = Array.isArray(varConfig?.variants) ? varConfig!.variants : [];
        const modifiers = Array.isArray(varConfig?.modifiers) ? varConfig!.modifiers : [];
        const bundleItems = Array.isArray(varConfig?.bundle_items) ? varConfig!.bundle_items : [];
        const productType = varConfig?.product_type || "simple";
        const isCombo =
          productType === "bundle" ||
          (p.name || "").toLowerCase().includes("combo") ||
          (p.name || "").toLowerCase().includes("meal deal");

        const nameLower = (p.name || "").toLowerCase();
        let foodCategory: FastFoodMenuItem["food_category"] = "general";

        if (isCombo) {
          foodCategory = "combos";
        } else if (nameLower.includes("burger") || nameLower.includes("zinger") || nameLower.includes("slider")) {
          foodCategory = "burgers";
        } else if (nameLower.includes("pizza")) {
          foodCategory = "pizza";
        } else if (
          nameLower.includes("fried chicken") ||
          nameLower.includes("broast") ||
          nameLower.includes("wings") ||
          nameLower.includes("nuggets") ||
          nameLower.includes("strips") ||
          nameLower.includes("tenders")
        ) {
          foodCategory = "fried_chicken";
        } else if (nameLower.includes("wrap") || nameLower.includes("shawarma") || nameLower.includes("sandwich")) {
          foodCategory = "wraps_sandwiches";
        } else if (
          nameLower.includes("fries") ||
          nameLower.includes("onion ring") ||
          nameLower.includes("coleslaw") ||
          nameLower.includes("garlic bread") ||
          nameLower.includes("side")
        ) {
          foodCategory = "fries_sides";
        } else if (
          nameLower.includes("soda") ||
          nameLower.includes("cola") ||
          nameLower.includes("drink") ||
          nameLower.includes("shake") ||
          nameLower.includes("juice") ||
          nameLower.includes("water") ||
          nameLower.includes("pepsi") ||
          nameLower.includes("beverage")
        ) {
          foodCategory = "beverages";
        } else if (
          nameLower.includes("ice cream") ||
          nameLower.includes("sundae") ||
          nameLower.includes("brownie") ||
          nameLower.includes("pie") ||
          nameLower.includes("dessert")
        ) {
          foodCategory = "desserts";
        }

        return {
          id: p.id,
          name: p.name,
          category_name: p.category_id || "Fast Food Menu",
          product_type: productType,
          food_category: foodCategory,
          retail_price: roundCurrency(Number(p.retail_price) || 0),
          purchase_cost: roundCurrency(Number(p.purchase_cost) || 0),
          stock_units: Number(p.stock_units) || 0,
          status: p.status || "active",
          has_variants: variants.length > 0,
          variants_count: variants.length,
          variants_preview:
            variants.length > 0 ? variants.map((v) => `${v.name} ($${Number(v.retail_price).toFixed(2)})`) : undefined,
          has_modifiers: modifiers.length > 0,
          modifiers_count: modifiers.length,
          is_combo: isCombo,
          combo_items_count: productType === "bundle" ? bundleItems.length : 0,
          uom: p.uom || (foodCategory === "beverages" ? "cup" : "piece"),
        };
      });
  }

  /**
   * Retrieves variants (e.g. Small/Large Pizza, Single/Double Patty) and modifier groups (e.g. Extra Cheese, Dip).
   */
  public getProductVariantsAndModifiers(businessId: string, productId: string): FastFoodVariantAndModifierSummary {
    const data = businessDataSyncService.getBusinessData(businessId, "manager");
    const product = (data.products || []).find((p: any) => p.id === productId);
    if (!product) {
      throw new Error(`Product '${productId}' not found in business catalog.`);
    }

    const config = productVariationsStorage.getByProduct(productId);
    return {
      product_id: product.id,
      product_name: product.name,
      product_type: config?.product_type || "simple",
      variants: (config?.variants || []).map((v) => ({
        variant_id: v.id,
        name: v.name,
        sku: v.sku,
        retail_price: roundCurrency(Number(v.retail_price) || 0),
        purchase_cost: v.purchase_cost !== undefined ? roundCurrency(Number(v.purchase_cost)) : undefined,
        stock_units: Number(v.stock_units) || 0,
        attributes: v.attributes || {},
        active: v.active !== false,
      })),
      modifier_groups: (config?.modifiers || []).map((mg) => ({
        group_id: mg.id,
        name: mg.name,
        required: Boolean(mg.required),
        options: (mg.options || []).map((opt) => ({
          id: opt.id,
          name: opt.name,
          price: roundCurrency(Number(opt.price) || 0),
          is_default: opt.is_default,
        })),
      })),
    };
  }

  /**
   * Unit of Measure conversion using GeFlow UoM definitions & strict dimension compatibility.
   * Never converts incompatible dimensions (e.g. kg -> ml, kg -> pcs).
   */
  public convertUoM(
    amount: number,
    fromUnit: string,
    toUnit: string
  ): {
    success: boolean;
    converted?: number;
    reason?: string;
  } {
    if (!Number.isFinite(amount)) {
      return { success: false, reason: "Invalid numeric quantity for UoM conversion." };
    }
    const cleanFrom = (fromUnit || "").trim().toLowerCase();
    const cleanTo = (toUnit || "").trim().toLowerCase();
    if (!cleanFrom || !cleanTo) {
      return { success: false, reason: "Both source and target UoM units are required." };
    }
    if (cleanFrom === cleanTo) {
      return { success: true, converted: roundQty(amount) };
    }

    const weightFactorsToGram: Record<string, number> = {
      mg: 0.001,
      milligram: 0.001,
      g: 1,
      gm: 1,
      gram: 1,
      grams: 1,
      oz: 28.3495,
      ounce: 28.3495,
      lb: 453.592,
      lbs: 453.592,
      pound: 453.592,
      kg: 1000,
      kilogram: 1000,
      mann: 40000,
    };

    if (cleanFrom in weightFactorsToGram && cleanTo in weightFactorsToGram) {
      const inGrams = amount * weightFactorsToGram[cleanFrom];
      return { success: true, converted: roundQty(inGrams / weightFactorsToGram[cleanTo]) };
    }

    const volumeFactorsToMl: Record<string, number> = {
      ml: 1,
      milliliter: 1,
      millilitre: 1,
      "fl oz": 29.5735,
      fl_oz: 29.5735,
      cup: 250,
      l: 1000,
      ltr: 1000,
      liter: 1000,
      litre: 1000,
      gal: 3785,
      gallon: 3785,
    };

    if (cleanFrom in volumeFactorsToMl && cleanTo in volumeFactorsToMl) {
      const inMl = amount * volumeFactorsToMl[cleanFrom];
      return { success: true, converted: roundQty(inMl / volumeFactorsToMl[cleanTo]) };
    }

    const countFactorsToPiece: Record<string, number> = {
      pcs: 1,
      pc: 1,
      piece: 1,
      pieces: 1,
      unit: 1,
      units: 1,
      bgr: 1,
      burger: 1,
      fr: 1,
      fries: 1,
      portion: 1,
      slice: 1,
      pr: 2,
      pair: 2,
      doz: 12,
      dozen: 12,
    };

    if (cleanFrom in countFactorsToPiece && cleanTo in countFactorsToPiece) {
      const inPieces = amount * countFactorsToPiece[cleanFrom];
      return { success: true, converted: roundQty(inPieces / countFactorsToPiece[cleanTo]) };
    }

    // Check hierarchical UoM registry for explicit custom conversions (e.g. Box -> Piece, Pizza -> Slice)
    const activeUoms = uomService.getUoms({ status: "Active" });
    const matchedFrom = activeUoms.find(
      (u) =>
        u.symbol.toLowerCase() === cleanFrom ||
        u.name.toLowerCase() === cleanFrom ||
        (u.baseUnit && u.baseUnit.toLowerCase() === cleanFrom)
    );
    const matchedTo = activeUoms.find(
      (u) =>
        u.symbol.toLowerCase() === cleanTo ||
        u.name.toLowerCase() === cleanTo ||
        (u.baseUnit && u.baseUnit.toLowerCase() === cleanTo)
    );

    if (
      matchedFrom &&
      matchedFrom.conversionFactor &&
      matchedFrom.conversionUnit &&
      matchedFrom.conversionUnit.toLowerCase() === cleanTo
    ) {
      return { success: true, converted: roundQty(amount * matchedFrom.conversionFactor) };
    }
    if (
      matchedTo &&
      matchedTo.conversionFactor &&
      matchedTo.conversionUnit &&
      matchedTo.conversionUnit.toLowerCase() === cleanFrom
    ) {
      return { success: true, converted: roundQty(amount / matchedTo.conversionFactor) };
    }

    return {
      success: false,
      reason: `Cannot convert incompatible units of measure between '${fromUnit}' and '${toUnit}'.`,
    };
  }

  // ==========================================
  // CORE FAST FOOD COST & MARGIN CALCULATIONS
  // ==========================================

  /**
   * Computes single ingredient cost with optional UoM conversion between recipe UoM and purchase UoM.
   */
  public calculateIngredientCost(params: {
    ingredientId?: string;
    name: string;
    recipeQuantity: number;
    recipeUom: string;
    purchaseUnitCost: number;
    purchaseUom?: string;
    isPackaging?: boolean;
  }): FastFoodRecipeIngredient {
    const purchaseUom = (params.purchaseUom || params.recipeUom || "unit").trim();
    const recipeUom = (params.recipeUom || purchaseUom).trim();

    if (params.purchaseUnitCost === undefined || params.purchaseUnitCost === null || Number(params.purchaseUnitCost) < 0) {
      return {
        ingredient_id: params.ingredientId || `ing_${params.name.toLowerCase().replace(/\s+/g, "_")}`,
        name: params.name,
        quantity: params.recipeQuantity,
        uom: recipeUom,
        purchase_uom: purchaseUom,
        unit_cost: 0,
        total_cost: 0,
        cost_status: "missing_cost",
        is_packaging: params.isPackaging,
        note: `Missing or negative purchase cost for '${params.name}'.`,
      };
    }

    let convertedQty = params.recipeQuantity;
    if (recipeUom.toLowerCase() !== purchaseUom.toLowerCase()) {
      const conv = this.convertUoM(params.recipeQuantity, recipeUom, purchaseUom);
      if (!conv.success || conv.converted === undefined) {
        return {
          ingredient_id: params.ingredientId || `ing_${params.name.toLowerCase().replace(/\s+/g, "_")}`,
          name: params.name,
          quantity: params.recipeQuantity,
          uom: recipeUom,
          purchase_uom: purchaseUom,
          unit_cost: roundCurrency(Number(params.purchaseUnitCost)),
          total_cost: 0,
          cost_status: "incompatible_uom",
          is_packaging: params.isPackaging,
          note: conv.reason,
        };
      }
      convertedQty = conv.converted;
    }

    const unitCost = Number(params.purchaseUnitCost);
    const totalCost = roundCurrency(convertedQty * unitCost);

    return {
      ingredient_id: params.ingredientId || `ing_${params.name.toLowerCase().replace(/\s+/g, "_")}`,
      name: params.name,
      quantity: roundQty(params.recipeQuantity),
      uom: recipeUom,
      purchase_uom: purchaseUom,
      converted_quantity: roundQty(convertedQty),
      unit_cost: roundCurrency(unitCost),
      total_cost: totalCost,
      cost_status: unitCost > 0 ? "verified" : "missing_cost",
      is_packaging: params.isPackaging,
    };
  }

  /**
   * Computes complete product, recipe, packaging, gross profit, gross margin %, food cost %, and markup.
   */
  public calculateProductCosting(params: {
    businessId: string;
    productId: string;
    variantName?: string;
    customIngredients?: Array<{
      ingredient_id?: string;
      name: string;
      quantity: number;
      uom: string;
      unit_cost: number;
      purchase_uom?: string;
      is_packaging?: boolean;
    }>;
    packagingCostOverride?: number;
  }): FastFoodRecipeAnalysis {
    const data = businessDataSyncService.getBusinessData(params.businessId, "manager");
    const product = (data.products || []).find((p: any) => p.id === params.productId);

    if (!product) {
      throw new Error(`Product '${params.productId}' not found in business catalog.`);
    }

    let sellingPrice = roundCurrency(Number(product.retail_price) || 0);
    let variantName = params.variantName;
    let variantPurchaseCost: number | undefined;

    const varConfig = productVariationsStorage.getByProduct(params.productId);
    if (variantName && varConfig && Array.isArray(varConfig.variants)) {
      const matchedVariant = varConfig.variants.find(
        (v) => v.name.toLowerCase() === variantName!.toLowerCase() || v.id === variantName
      );
      if (matchedVariant) {
        sellingPrice = roundCurrency(Number(matchedVariant.retail_price) || sellingPrice);
        variantName = matchedVariant.name;
        if (matchedVariant.purchase_cost !== undefined) {
          variantPurchaseCost = Number(matchedVariant.purchase_cost);
        }
      }
    }

    let rawRows: FastFoodRecipeIngredient[] = [];
    let recipeStatus: FastFoodRecipeAnalysis["recipe_status"] = "missing";
    let calculationBasis: FastFoodRecipeAnalysis["calculation_basis"] = "unavailable";

    if (params.customIngredients && params.customIngredients.length > 0) {
      rawRows = params.customIngredients.map((ci) =>
        this.calculateIngredientCost({
          ingredientId: ci.ingredient_id,
          name: ci.name,
          recipeQuantity: ci.quantity,
          recipeUom: ci.uom,
          purchaseUnitCost: ci.unit_cost,
          purchaseUom: ci.purchase_uom || ci.uom,
          isPackaging: ci.is_packaging,
        })
      );
      recipeStatus = "complete";
      calculationBasis = "itemized_bom";
    } else if (
      varConfig &&
      varConfig.product_type === "recipe" &&
      Array.isArray(varConfig.bundle_items) &&
      varConfig.bundle_items.length > 0
    ) {
      rawRows = varConfig.bundle_items.map((bi: any) => {
        const ingProd = (data.products || []).find((p: any) => p.id === bi.product_id);
        const ingName = bi.name || ingProd?.name || "Ingredient";
        const isPkg =
          Boolean(bi.is_packaging) ||
          ingName.toLowerCase().includes("box") ||
          ingName.toLowerCase().includes("wrapper") ||
          ingName.toLowerCase().includes("cup") ||
          ingName.toLowerCase().includes("sleeve");
        const recipeUom = bi.uom || ingProd?.uom || "unit";
        const purchaseUom = ingProd?.uom || recipeUom;
        const unitCost = ingProd ? Number(ingProd.purchase_cost) || 0 : 0;

        return this.calculateIngredientCost({
          ingredientId: bi.product_id,
          name: ingName,
          recipeQuantity: Number(bi.quantity) || 0,
          recipeUom,
          purchaseUnitCost: unitCost,
          purchaseUom,
          isPackaging: isPkg,
        });
      });
      recipeStatus = "complete";
      calculationBasis = "itemized_bom";
    } else {
      const fallbackCost = variantPurchaseCost !== undefined ? variantPurchaseCost : Number(product.purchase_cost) || 0;
      if (fallbackCost > 0) {
        rawRows = [
          {
            ingredient_id: product.id,
            name: "Direct Catalog Product Cost (No Itemized Recipe)",
            quantity: 1,
            uom: product.uom || "piece",
            unit_cost: roundCurrency(fallbackCost),
            total_cost: roundCurrency(fallbackCost),
            cost_status: "verified",
            is_packaging: false,
          },
        ];
        recipeStatus = "incomplete";
        calculationBasis = "direct_catalog_cost_fallback";
      }
    }

    const missingCostIngredients = rawRows.filter((r) => r.cost_status === "missing_cost").map((r) => r.name);
    const incompatibleUomIngredients = rawRows
      .filter((r) => r.cost_status === "incompatible_uom")
      .map((r) => `${r.name} (${r.uom} vs ${r.purchase_uom})`);

    if (
      recipeStatus === "complete" &&
      (missingCostIngredients.length > 0 || incompatibleUomIngredients.length > 0)
    ) {
      recipeStatus = "incomplete";
    }

    const foodIngredients = rawRows.filter((r) => !r.is_packaging);
    const packagingItems = rawRows.filter((r) => r.is_packaging);

    const totalRecipeCost = roundCurrency(foodIngredients.reduce((sum, i) => sum + i.total_cost, 0));
    const packagingFromItems = roundCurrency(packagingItems.reduce((sum, i) => sum + i.total_cost, 0));
    const totalPackagingCost =
      params.packagingCostOverride !== undefined && params.packagingCostOverride >= 0
        ? roundCurrency(params.packagingCostOverride)
        : packagingFromItems;

    const totalProductCost = roundCurrency(totalRecipeCost + totalPackagingCost);

    if (totalRecipeCost > 0) {
      foodIngredients.forEach((ing) => {
        ing.percentage_of_cost = Math.round((ing.total_cost / totalRecipeCost) * 100);
      });
    }

    let highestCostIngredient: FastFoodRecipeAnalysis["highest_cost_ingredient"] = undefined;
    const verifiedFood = foodIngredients.filter((i) => i.total_cost > 0);
    if (verifiedFood.length > 0) {
      const sorted = [...verifiedFood].sort((a, b) => b.total_cost - a.total_cost);
      highestCostIngredient = {
        name: sorted[0].name,
        total_cost: sorted[0].total_cost,
        percentage: sorted[0].percentage_of_cost || 0,
      };
    }

    const foodCostPercentage =
      sellingPrice > 0 ? roundPercent((totalProductCost / sellingPrice) * 100) : 0;
    const grossProfit = roundCurrency(sellingPrice - totalProductCost);
    const grossMarginPercent =
      sellingPrice > 0 ? roundPercent((grossProfit / sellingPrice) * 100) : 0;
    const markupPercent =
      totalProductCost > 0 ? roundPercent((grossProfit / totalProductCost) * 100) : 0;

    const notesParts: string[] = [];
    if (calculationBasis === "direct_catalog_cost_fallback") {
      notesParts.push(
        "Itemized recipe BOM is not configured for this menu item; costing uses verified catalog direct purchase cost."
      );
    } else if (calculationBasis === "unavailable") {
      notesParts.push("No recipe ingredients or purchase costs are recorded for this menu item.");
    }
    if (missingCostIngredients.length > 0) {
      notesParts.push(`Missing purchase cost for: ${missingCostIngredients.join(", ")}.`);
    }
    if (incompatibleUomIngredients.length > 0) {
      notesParts.push(`Incompatible UoMs skipped: ${incompatibleUomIngredients.join(", ")}.`);
    }

    return {
      product_id: product.id,
      product_name: product.name,
      variant_name: variantName,
      selling_price: sellingPrice,
      recipe_status: recipeStatus,
      calculation_basis: calculationBasis,
      is_estimate: recipeStatus !== "complete",
      ingredients: foodIngredients,
      packaging_items: packagingItems,
      total_recipe_cost: totalRecipeCost,
      total_packaging_cost: totalPackagingCost,
      total_product_cost: totalProductCost,
      food_cost_percentage: foodCostPercentage,
      gross_profit: grossProfit,
      gross_margin_percent: grossMarginPercent,
      markup_percent: markupPercent,
      highest_cost_ingredient: highestCostIngredient,
      missing_cost_ingredients: missingCostIngredients,
      incompatible_uom_ingredients: incompatibleUomIngredients,
      excluded_costs: EXCLUDED_QSR_COSTS,
      profit_type: "gross_profit",
      notes: notesParts.length > 0 ? notesParts.join(" ") : undefined,
    };
  }

  /**
   * Batch & Portion Costing:
   * Portion Cost = Batch Cost / Usable Batch Yield
   * E.g. Sauce batch, crispy chicken marinade batch, dough batch, burger patties prep batch.
   */
  public calculateBatchAndPortionCost(params: {
    batchName: string;
    ingredients: Array<{ name: string; quantity: number; uom: string; unit_cost: number; purchase_uom?: string }>;
    grossYield: number;
    prepWasteRate?: number; // e.g. 0.05 for 5% prep/trim waste
    usableYieldOverride?: number;
    yieldUom: string;
    portionSize?: number; // units of yieldUom per portion (defaults to 1)
    packagingCostPerPortion?: number;
    sellingPricePerPortion?: number;
  }): FastFoodBatchCostAnalysis {
    if (params.grossYield <= 0) {
      throw new Error("Gross batch yield must be greater than zero.");
    }

    const prepWasteRatio =
      params.prepWasteRate && params.prepWasteRate > 0
        ? params.prepWasteRate > 1
          ? params.prepWasteRate / 100
          : params.prepWasteRate
        : 0;

    if (prepWasteRatio >= 1) {
      throw new Error("Prep waste rate cannot be 100% or higher.");
    }

    const calculatedUsableYield =
      params.usableYieldOverride !== undefined
        ? params.usableYieldOverride
        : roundQty(params.grossYield * (1 - prepWasteRatio));

    if (calculatedUsableYield <= 0) {
      throw new Error("Usable batch yield must be greater than zero to compute portion cost.");
    }

    const evaluatedIngredients = params.ingredients.map((i) =>
      this.calculateIngredientCost({
        name: i.name,
        recipeQuantity: i.quantity,
        recipeUom: i.uom,
        purchaseUnitCost: i.unit_cost,
        purchaseUom: i.purchase_uom || i.uom,
      })
    );

    const totalBatchCost = roundCurrency(evaluatedIngredients.reduce((s, i) => s + i.total_cost, 0));
    const portionSize = params.portionSize && params.portionSize > 0 ? params.portionSize : 1;
    const totalPortions = roundQty(calculatedUsableYield / portionSize);
    if (totalPortions <= 0) {
      throw new Error("Total usable portions must be greater than zero.");
    }

    const portionCost = roundCurrency(totalBatchCost / totalPortions);
    const pkgPerPortion = roundCurrency(Math.max(0, Number(params.packagingCostPerPortion) || 0));
    const totalCostPerPortion = roundCurrency(portionCost + pkgPerPortion);

    let sellingPricePerPortion: number | undefined;
    let grossProfitPerPortion: number | undefined;
    let grossMarginPercent: number | undefined;

    if (params.sellingPricePerPortion !== undefined && params.sellingPricePerPortion > 0) {
      sellingPricePerPortion = roundCurrency(params.sellingPricePerPortion);
      grossProfitPerPortion = roundCurrency(sellingPricePerPortion - totalCostPerPortion);
      grossMarginPercent = roundPercent((grossProfitPerPortion / sellingPricePerPortion) * 100);
    }

    return {
      batch_name: params.batchName,
      ingredients: evaluatedIngredients,
      total_batch_cost: totalBatchCost,
      gross_yield: roundQty(params.grossYield),
      prep_waste_rate_percent: roundPercent(prepWasteRatio * 100),
      usable_batch_yield: roundQty(calculatedUsableYield),
      yield_uom: params.yieldUom,
      portion_size: portionSize,
      total_portions: totalPortions,
      portion_cost: portionCost,
      packaging_cost_per_portion: pkgPerPortion,
      total_cost_per_portion: totalCostPerPortion,
      selling_price_per_portion: sellingPricePerPortion,
      gross_profit_per_portion: grossProfitPerPortion,
      gross_margin_percent: grossMarginPercent,
      excluded_costs: EXCLUDED_QSR_COSTS,
      profit_type: "gross_profit",
    };
  }

  /**
   * Combo & Meal Deal Costing, Bundle Savings & Margin Analysis.
   * Uses existing `bundle_items` from catalog or explicit combo items. Never invents relationships.
   */
  public analyzeComboMeal(params: {
    businessId: string;
    productId?: string;
    comboName?: string;
    comboSellingPrice?: number;
    comboPackagingCost?: number;
    comboItems?: Array<{
      product_id?: string;
      name: string;
      quantity: number;
      standalone_price?: number;
      unit_cost?: number;
    }>;
  }): FastFoodComboAnalysis {
    const data = businessDataSyncService.getBusinessData(params.businessId, "manager");
    const products = data.products || [];

    let comboProduct: any = null;
    if (params.productId) {
      comboProduct = products.find((p: any) => p.id === params.productId) || null;
    }

    const varConfig = comboProduct ? productVariationsStorage.getByProduct(comboProduct.id) : null;

    let rawItems = params.comboItems || [];
    if (rawItems.length === 0 && varConfig && varConfig.product_type === "bundle" && Array.isArray(varConfig.bundle_items)) {
      rawItems = varConfig.bundle_items.map((bi) => ({
        product_id: bi.product_id,
        name: bi.name,
        quantity: Number(bi.quantity) || 1,
      }));
    }

    if (rawItems.length === 0) {
      return {
        supported: false,
        combo_product_id: comboProduct?.id,
        combo_name: params.comboName || comboProduct?.name || "Combo Meal",
        components: [],
        standalone_total_price: 0,
        combo_selling_price: roundCurrency(Number(params.comboSellingPrice || comboProduct?.retail_price || 0)),
        customer_savings: 0,
        discount_percentage: 0,
        total_ingredient_cost: 0,
        combo_packaging_cost: 0,
        total_combo_cost: 0,
        combo_gross_profit: 0,
        combo_gross_margin_percent: 0,
        food_cost_percentage: 0,
        cost_completeness: "missing",
        missing_cost_components: [],
        excluded_costs: EXCLUDED_QSR_COSTS,
        profit_type: "gross_profit",
        message:
          "No combo bundle definition (`bundle_items`) or component list exists for this item. Combo relationships cannot be guessed without catalog configuration.",
      };
    }

    const components: FastFoodComboComponent[] = [];
    const missingCostComponents: string[] = [];

    for (const item of rawItems) {
      const matchedProd =
        (item.product_id && products.find((p: any) => p.id === item.product_id)) ||
        products.find((p: any) => p.name.toLowerCase() === item.name.toLowerCase());

      const standaloneUnitPrice =
        item.standalone_price !== undefined
          ? roundCurrency(Number(item.standalone_price))
          : matchedProd
          ? roundCurrency(Number(matchedProd.retail_price) || 0)
          : 0;

      let unitCost = 0;
      let costSource: FastFoodComboComponent["cost_source"] = "missing";

      if (item.unit_cost !== undefined && item.unit_cost >= 0) {
        unitCost = roundCurrency(Number(item.unit_cost));
        costSource = unitCost > 0 ? "catalog_purchase_cost" : "missing";
      } else if (matchedProd) {
        try {
          const itemCosting = this.calculateProductCosting({
            businessId: params.businessId,
            productId: matchedProd.id,
          });
          if (itemCosting.total_product_cost > 0) {
            unitCost = itemCosting.total_product_cost;
            costSource =
              itemCosting.calculation_basis === "itemized_bom" ? "bom_recipe" : "catalog_purchase_cost";
          }
        } catch (_e) {
          /* ignore */
        }
      }

      if (costSource === "missing") {
        missingCostComponents.push(matchedProd?.name || item.name);
      }

      const qty = Number(item.quantity) || 1;
      components.push({
        product_id: matchedProd?.id || item.product_id || `comp_${item.name.toLowerCase().replace(/\s+/g, "_")}`,
        name: matchedProd?.name || item.name,
        quantity: qty,
        standalone_unit_price: standaloneUnitPrice,
        standalone_total_price: roundCurrency(standaloneUnitPrice * qty),
        unit_cost: unitCost,
        total_cost: roundCurrency(unitCost * qty),
        cost_source: costSource,
      });
    }

    const standaloneTotalPrice = roundCurrency(components.reduce((s, c) => s + c.standalone_total_price, 0));
    const comboSellingPrice = roundCurrency(
      params.comboSellingPrice !== undefined
        ? Number(params.comboSellingPrice)
        : comboProduct
        ? Number(comboProduct.retail_price) || standaloneTotalPrice
        : standaloneTotalPrice
    );

    const customerSavings = roundCurrency(Math.max(0, standaloneTotalPrice - comboSellingPrice));
    const discountPercentage =
      standaloneTotalPrice > 0 ? roundPercent((customerSavings / standaloneTotalPrice) * 100) : 0;

    const totalIngredientCost = roundCurrency(components.reduce((s, c) => s + c.total_cost, 0));
    const comboPackagingCost = roundCurrency(Math.max(0, Number(params.comboPackagingCost) || 0));
    const totalComboCost = roundCurrency(totalIngredientCost + comboPackagingCost);
    const comboGrossProfit = roundCurrency(comboSellingPrice - totalComboCost);
    const comboGrossMarginPercent =
      comboSellingPrice > 0 ? roundPercent((comboGrossProfit / comboSellingPrice) * 100) : 0;
    const foodCostPercentage =
      comboSellingPrice > 0 ? roundPercent((totalComboCost / comboSellingPrice) * 100) : 0;

    const costCompleteness: FastFoodComboAnalysis["cost_completeness"] =
      missingCostComponents.length === 0
        ? "complete"
        : missingCostComponents.length < components.length
        ? "partial"
        : "missing";

    return {
      supported: true,
      combo_product_id: comboProduct?.id,
      combo_name: params.comboName || comboProduct?.name || "Fast Food Combo Meal",
      components,
      standalone_total_price: standaloneTotalPrice,
      combo_selling_price: comboSellingPrice,
      customer_savings: customerSavings,
      discount_percentage: discountPercentage,
      total_ingredient_cost: totalIngredientCost,
      combo_packaging_cost: comboPackagingCost,
      total_combo_cost: totalComboCost,
      combo_gross_profit: comboGrossProfit,
      combo_gross_margin_percent: comboGrossMarginPercent,
      food_cost_percentage: foodCostPercentage,
      cost_completeness: costCompleteness,
      missing_cost_components: missingCostComponents,
      excluded_costs: EXCLUDED_QSR_COSTS,
      profit_type: "gross_profit",
    };
  }

  /**
   * Simulates how an ingredient supplier price variation (e.g. +20% cheese or chicken cost)
   * affects unit product cost, gross profit, gross margin %, and recommended selling price.
   */
  public analyzeIngredientCostVariation(params: {
    businessId: string;
    productId: string;
    ingredientName: string;
    priceChangePercent: number; // e.g. 20 for +20%, -10 for -10%
    customIngredients?: Array<{
      ingredient_id?: string;
      name: string;
      quantity: number;
      uom: string;
      unit_cost: number;
      is_packaging?: boolean;
    }>;
  }): FastFoodIngredientVariationAnalysis {
    const baseCosting = this.calculateProductCosting({
      businessId: params.businessId,
      productId: params.productId,
      customIngredients: params.customIngredients,
    });

    const targetLower = params.ingredientName.trim().toLowerCase();
    const matchedIng =
      baseCosting.ingredients.find((i) => i.name.toLowerCase().includes(targetLower)) ||
      baseCosting.packaging_items.find((i) => i.name.toLowerCase().includes(targetLower));

    if (!matchedIng) {
      throw new Error(
        `Ingredient '${params.ingredientName}' was not found in recipe BOM for '${baseCosting.product_name}'.`
      );
    }

    const changeFactor = 1 + params.priceChangePercent / 100;
    const newIngredientCost = roundCurrency(matchedIng.total_cost * changeFactor);
    const deltaCost = roundCurrency(newIngredientCost - matchedIng.total_cost);
    const newTotalCost = roundCurrency(baseCosting.total_product_cost + deltaCost);
    const newGrossProfit = roundCurrency(baseCosting.selling_price - newTotalCost);
    const newMarginPercent =
      baseCosting.selling_price > 0 ? roundPercent((newGrossProfit / baseCosting.selling_price) * 100) : 0;

    const targetMarginRatio = Math.min(0.99, Math.max(0, baseCosting.gross_margin_percent / 100));
    const recommendedPrice =
      targetMarginRatio < 1 ? roundCurrency(newTotalCost / (1 - targetMarginRatio)) : baseCosting.selling_price;

    return {
      product_name: baseCosting.product_name,
      ingredient_name: matchedIng.name,
      price_change_percent: params.priceChangePercent,
      original_ingredient_cost: matchedIng.total_cost,
      new_ingredient_cost: newIngredientCost,
      original_total_cost: baseCosting.total_product_cost,
      new_total_cost: newTotalCost,
      selling_price: baseCosting.selling_price,
      original_gross_profit: baseCosting.gross_profit,
      new_gross_profit: newGrossProfit,
      original_margin_percent: baseCosting.gross_margin_percent,
      new_margin_percent: newMarginPercent,
      margin_impact_points: roundPercent(newMarginPercent - baseCosting.gross_margin_percent),
      recommended_price_to_preserve_margin: recommendedPrice,
    };
  }

  /**
   * Recommends selling price for a target gross margin. Rejects >= 100% or < 0%.
   */
  public calculateRecommendedSellingPrice(
    totalProductCost: number,
    targetGrossMargin: number
  ): {
    recommendedPrice: number;
    targetMarginPercent: number;
    expectedFoodCostPercent: number;
  } {
    const normalizedMargin = targetGrossMargin > 1 ? targetGrossMargin / 100 : targetGrossMargin;
    if (normalizedMargin >= 1 || normalizedMargin < 0) {
      throw new Error(
        `Target gross margin of ${targetGrossMargin}% is mathematically invalid (must be between 0% and <100%).`
      );
    }
    const recommendedPrice = roundCurrency(totalProductCost / (1 - normalizedMargin));
    const expectedFoodCostPercent =
      recommendedPrice > 0 ? roundPercent((totalProductCost / recommendedPrice) * 100) : 0;

    return {
      recommendedPrice,
      targetMarginPercent: roundPercent(normalizedMargin * 100),
      expectedFoodCostPercent,
    };
  }

  // ==========================================
  // INVENTORY, EXPIRY, CAPACITY, WASTE & OPS
  // ==========================================

  /**
   * Computes max producible servings from ingredient stock and pinpoints the limiting ingredient bottleneck.
   */
  public calculateServingCapacity(params: {
    businessId: string;
    recipeIngredients: Array<{ name: string; quantityRequired: number; uom: string }>;
    availableStockOverride?: Record<string, { stock: number; uom: string }>;
  }): FastFoodServingCapacity {
    const data = businessDataSyncService.getBusinessData(params.businessId, "manager");
    const products = data.products || [];

    const availableMap: Record<string, { stock: number; uom: string }> = params.availableStockOverride || {};
    if (!params.availableStockOverride) {
      products.forEach((p: any) => {
        availableMap[(p.name || "").toLowerCase()] = {
          stock: Number(p.stock_units) || 0,
          uom: p.uom || "kg",
        };
      });
    }

    if (params.recipeIngredients.length === 0) {
      return { maxCapacity: 0, limitingIngredient: "None", ingredientCapacities: [] };
    }

    const ingredientCapacities = params.recipeIngredients.map((item) => {
      const key = item.name.toLowerCase();
      const matchedKey = Object.keys(availableMap).find((k) => k.includes(key) || key.includes(k));
      const stockInfo = matchedKey ? availableMap[matchedKey] : { stock: 0, uom: item.uom };

      let availableInRecipeUom = stockInfo.stock;
      let conversionApplied = false;
      let conversionError: string | undefined;

      if (stockInfo.uom.toLowerCase() !== item.uom.toLowerCase()) {
        const conv = this.convertUoM(stockInfo.stock, stockInfo.uom, item.uom);
        if (conv.success && conv.converted !== undefined) {
          availableInRecipeUom = conv.converted;
          conversionApplied = true;
        } else {
          availableInRecipeUom = 0;
          conversionError = conv.reason;
        }
      }

      const capacity =
        item.quantityRequired > 0 && !conversionError
          ? Math.max(0, Math.floor(availableInRecipeUom / item.quantityRequired))
          : 0;

      return {
        ingredient: item.name,
        availableStock: stockInfo.stock,
        uom: stockInfo.uom,
        requiredPerUnit: item.quantityRequired,
        requiredUom: item.uom,
        capacity,
        conversionApplied,
        conversionError,
      };
    });

    const sorted = [...ingredientCapacities].sort((a, b) => a.capacity - b.capacity);
    return {
      maxCapacity: sorted[0].capacity,
      limitingIngredient: sorted[0].ingredient,
      ingredientCapacities,
    };
  }

  /**
   * Audits ingredient stock, packaging, expiry dates, and affected fast food menu items.
   */
  public auditStockAvailability(businessId: string): {
    low_stock_ingredients: FastFoodStockAuditItem[];
    adequate_ingredients: FastFoodStockAuditItem[];
    expiring_or_expired_items: FastFoodStockAuditItem[];
    affected_menu_items: string[];
    summary: {
      total_items_checked: number;
      low_stock_count: number;
      out_of_stock_count: number;
      expiring_count: number;
    };
  } {
    const data = businessDataSyncService.getBusinessData(businessId, "manager");
    const products = data.products || [];
    const nowMs = Date.now();
    const soonThresholdMs = nowMs + 3 * 24 * 60 * 60 * 1000; // 3-day QSR perishable warning window

    const lowStockList: FastFoodStockAuditItem[] = [];
    const adequateList: FastFoodStockAuditItem[] = [];
    const expiringList: FastFoodStockAuditItem[] = [];
    const affectedItemsSet = new Set<string>();

    for (const p of products) {
      const stock = Number(p.stock_units) || 0;
      const minAlert = Number(p.min_stock_alert) || 5;
      const nameLower = (p.name || "").toLowerCase();

      const isPackaging =
        nameLower.includes("box") ||
        nameLower.includes("wrapper") ||
        nameLower.includes("cup") ||
        nameLower.includes("sleeve") ||
        nameLower.includes("packaging") ||
        nameLower.includes("lid") ||
        nameLower.includes("straw");

      const isPerishable =
        nameLower.includes("bun") ||
        nameLower.includes("chicken") ||
        nameLower.includes("beef") ||
        nameLower.includes("patty") ||
        nameLower.includes("cheese") ||
        nameLower.includes("dough") ||
        nameLower.includes("lettuce") ||
        nameLower.includes("tomato") ||
        nameLower.includes("milk") ||
        nameLower.includes("cream");

      const isIngredient =
        isPerishable ||
        nameLower.includes("fries") ||
        nameLower.includes("potato") ||
        nameLower.includes("oil") ||
        nameLower.includes("sauce") ||
        nameLower.includes("mayo") ||
        nameLower.includes("ketchup") ||
        nameLower.includes("spice") ||
        nameLower.includes("flour") ||
        nameLower.includes("wrap");

      const itemRole: FastFoodStockAuditItem["item_role"] = isPackaging
        ? "packaging"
        : isIngredient
        ? "ingredient"
        : "finished_menu_item";

      let status: FastFoodStockAuditItem["status"] = "in_stock";
      if (stock <= 0) {
        status = "out_of_stock";
      } else if (stock <= minAlert) {
        status = "low_stock";
      }

      let expiryStatus: FastFoodStockAuditItem["expiry_status"] = "untracked";
      if (p.expiry_date) {
        const expMs = Date.parse(p.expiry_date);
        if (!Number.isNaN(expMs)) {
          if (expMs <= nowMs) {
            expiryStatus = "expired";
          } else if (expMs <= soonThresholdMs) {
            expiryStatus = "expiring_soon";
          } else {
            expiryStatus = "ok";
          }
        }
      }

      let affectedMenuItems: string[] = [];
      if ((status !== "in_stock" || expiryStatus === "expired") && itemRole !== "finished_menu_item") {
        for (const [key, dishes] of Object.entries(FAST_FOOD_INGREDIENT_AFFECTED_ITEMS)) {
          if (nameLower.includes(key.replace(/_/g, " ")) || key.split("_").every((k) => nameLower.includes(k))) {
            affectedMenuItems = dishes;
            dishes.forEach((d) => affectedItemsSet.add(d));
            break;
          }
        }
      }

      const auditItem: FastFoodStockAuditItem = {
        product_id: p.id,
        name: p.name,
        stock_units: stock,
        min_stock_alert: minAlert,
        uom: p.uom || (itemRole === "ingredient" ? "kg" : "pcs"),
        status,
        item_role: itemRole,
        is_perishable: isPerishable,
        expiry_date: p.expiry_date || null,
        expiry_status: expiryStatus,
        affected_menu_items: affectedMenuItems.length > 0 ? affectedMenuItems : undefined,
      };

      if (expiryStatus === "expired" || expiryStatus === "expiring_soon") {
        expiringList.push(auditItem);
      }

      if (status === "low_stock" || status === "out_of_stock") {
        lowStockList.push(auditItem);
      } else {
        adequateList.push(auditItem);
      }
    }

    return {
      low_stock_ingredients: lowStockList,
      adequate_ingredients: adequateList,
      expiring_or_expired_items: expiringList,
      affected_menu_items: Array.from(affectedItemsSet),
      summary: {
        total_items_checked: products.length,
        low_stock_count: lowStockList.filter((i) => i.status === "low_stock").length,
        out_of_stock_count: lowStockList.filter((i) => i.status === "out_of_stock").length,
        expiring_count: expiringList.length,
      },
    };
  }

  /**
   * Audits recorded food waste, spoilage, expired items, damaged prep, and returns.
   * Never fabricates assumed waste percentages if no records exist.
   */
  public auditFoodWaste(businessId: string): FastFoodWasteAudit {
    const data = businessDataSyncService.getBusinessData(businessId, "manager");
    const products = data.products || [];
    const movements = data.stock_movements || [];
    const returns = businessDataSyncService.getReturns(businessId) || [];

    const wasteKeywords = ["waste", "spoil", "expire", "damage", "shrinkage", "unsold", "burn", "discard"];
    const wasteMovements = movements.filter((m: any) => {
      const type = String(m.type || "").toLowerCase();
      const reason = String(m.reason || "").toLowerCase();
      const note = String(m.note || "").toLowerCase();
      return (
        wasteKeywords.some((kw) => type.includes(kw) || reason.includes(kw) || note.includes(kw)) ||
        (type === "adjustment" && Number(m.quantity) < 0 && (reason.includes("loss") || note.includes("loss")))
      );
    });

    const reasonMap = new Map<string, { events: number; quantity: number; loss_value: number }>();
    const recentEvents: FastFoodWasteAudit["recent_events"] = [];
    let totalWastedQty = 0;
    let totalLossValue = 0;

    for (const m of wasteMovements) {
      const prod = products.find((p: any) => p.id === m.product_id);
      const qty = Math.abs(Number(m.quantity) || 0);
      const unitCost = prod ? Number(prod.purchase_cost) || 0 : 0;
      const lossVal = roundCurrency(qty * unitCost);
      const reason = m.reason || m.type || "Recorded Waste / Spoilage";

      totalWastedQty = roundQty(totalWastedQty + qty);
      totalLossValue = roundCurrency(totalLossValue + lossVal);

      const entry = reasonMap.get(reason) || { events: 0, quantity: 0, loss_value: 0 };
      entry.events += 1;
      entry.quantity = roundQty(entry.quantity + qty);
      entry.loss_value = roundCurrency(entry.loss_value + lossVal);
      reasonMap.set(reason, entry);

      recentEvents.push({
        id: m.id,
        product_name: prod?.name || m.product_id,
        type: m.type,
        quantity: qty,
        loss_value: lossVal,
        reason,
        timestamp: m.created_at,
      });
    }

    const totalRefundsValue = roundCurrency(
      returns.reduce((acc, r) => acc + (Number(r.total_refund) || 0), 0)
    );

    if (wasteMovements.length === 0) {
      return {
        recorded_events_count: 0,
        total_wasted_quantity: 0,
        total_estimated_loss_value: 0,
        has_recorded_waste_data: false,
        waste_by_reason: [],
        recent_events: [],
        returns_count: returns.length,
        total_refunds_value: totalRefundsValue,
        notes:
          "No recorded waste, spoilage, expired, or shrinkage stock movements exist in synced logs. Assumed waste percentages are never fabricated.",
      };
    }

    return {
      recorded_events_count: wasteMovements.length,
      total_wasted_quantity: totalWastedQty,
      total_estimated_loss_value: totalLossValue,
      has_recorded_waste_data: true,
      waste_by_reason: Array.from(reasonMap.entries()).map(([reason, stats]) => ({
        reason,
        ...stats,
      })),
      recent_events: recentEvents.slice(0, 15),
      returns_count: returns.length,
      total_refunds_value: totalRefundsValue,
      notes: "Calculated strictly from recorded waste/spoilage/shrinkage stock movements and customer returns.",
    };
  }

  /**
   * Analyzes QSR sales velocity, best/slow sellers, AOV, peak hours, held queue, and channels.
   */
  public analyzeSalesPerformance(
    businessId: string,
    timeframe: string = "this_month"
  ): FastFoodSalesPerformance {
    const data = businessDataSyncService.getBusinessData(businessId, "manager");
    const sales = data.sales || [];
    const saleItems = data.sale_items || [];
    const heldOrders = data.held_orders || [];

    const itemSalesMap = new Map<
      string,
      { product_id?: string; product_name: string; qty: number; rev: number; profit: number }
    >();

    let counterRev = 0;
    let counterOrders = 0;
    let driveThruRev = 0;
    let driveThruOrders = 0;
    let deliveryRev = 0;
    let deliveryOrders = 0;
    let dineInRev = 0;
    let dineInOrders = 0;
    let unclassifiedOrders = 0;
    let hasChannelTags = false;

    const hourMap = new Map<number, { count: number; revenue: number }>();

    for (const sale of sales as any[]) {
      const total = Number(sale.total) || 0;
      const rawChannel = String(sale.order_type || sale.orderType || sale.channel || "").toLowerCase();
      const notes = String(sale.notes || "").toLowerCase();

      if (rawChannel.includes("drive") || notes.includes("drive")) {
        hasChannelTags = true;
        driveThruRev += total;
        driveThruOrders++;
      } else if (rawChannel === "delivery" || notes.includes("delivery") || notes.includes("rider")) {
        hasChannelTags = true;
        deliveryRev += total;
        deliveryOrders++;
      } else if (rawChannel === "dine_in" || rawChannel === "dine-in" || notes.includes("dine")) {
        hasChannelTags = true;
        dineInRev += total;
        dineInOrders++;
      } else if (rawChannel === "takeaway" || rawChannel === "counter" || rawChannel === "pickup") {
        hasChannelTags = true;
        counterRev += total;
        counterOrders++;
      } else {
        unclassifiedOrders++;
        counterRev += total;
        counterOrders++;
      }

      if (sale.created_at) {
        const dt = new Date(sale.created_at);
        if (!Number.isNaN(dt.getTime())) {
          const hr = dt.getHours();
          const current = hourMap.get(hr) || { count: 0, revenue: 0 };
          current.count += 1;
          current.revenue += total;
          hourMap.set(hr, current);
        }
      }
    }

    for (const item of saleItems as any[]) {
      const name = item.product_name || "Fast Food Item";
      const qty = Number(item.quantity) || 1;
      const unitPrice = Number(item.unit_price) || 0;
      const unitCost = Number(item.unit_cost) || 0;
      const rev = qty * unitPrice;
      const profit = qty * (unitPrice - unitCost);

      const existing = itemSalesMap.get(name) || {
        product_id: item.product_id,
        product_name: name,
        qty: 0,
        rev: 0,
        profit: 0,
      };
      existing.qty += qty;
      existing.rev += rev;
      existing.profit += profit;
      itemSalesMap.set(name, existing);
    }

    const sortedItems = Array.from(itemSalesMap.values()).sort((a, b) => b.qty - a.qty);
    const bestSellers = sortedItems.slice(0, 10).map((i) => ({
      product_id: i.product_id,
      product_name: i.product_name,
      quantity_sold: i.qty,
      total_revenue: roundCurrency(i.rev),
      estimated_profit: roundCurrency(i.profit),
    }));

    const slowSellers = [...sortedItems]
      .reverse()
      .slice(0, 5)
      .map((i) => ({
        product_id: i.product_id,
        product_name: i.product_name,
        quantity_sold: i.qty,
        total_revenue: roundCurrency(i.rev),
      }));

    const peakHours = Array.from(hourMap.entries())
      .map(([hr, stats]) => ({
        hour_label: `${String(hr).padStart(2, "0")}:00–${String(hr).padStart(2, "0")}:59`,
        order_count: stats.count,
        revenue: roundCurrency(stats.revenue),
      }))
      .sort((a, b) => b.order_count - a.order_count)
      .slice(0, 5);

    const totalRevenue = roundCurrency(sales.reduce((acc: number, s: any) => acc + (Number(s.total) || 0), 0));
    const avgOrderValue = sales.length > 0 ? roundCurrency(totalRevenue / sales.length) : 0;

    return {
      best_selling_items: bestSellers,
      slow_selling_items: slowSellers,
      channel_breakdown: {
        has_channel_tags: hasChannelTags,
        counter_takeaway_revenue: roundCurrency(counterRev),
        counter_takeaway_orders: counterOrders,
        drive_thru_revenue: roundCurrency(driveThruRev),
        drive_thru_orders: driveThruOrders,
        delivery_revenue: roundCurrency(deliveryRev),
        delivery_orders: deliveryOrders,
        dine_in_revenue: roundCurrency(dineInRev),
        dine_in_orders: dineInOrders,
        unclassified_orders: unclassifiedOrders,
      },
      peak_hours: peakHours,
      active_held_orders_count: heldOrders.length,
      total_period_revenue: totalRevenue,
      total_transactions: sales.length,
      average_order_value: avgOrderValue,
      timeframe,
    };
  }

  /**
   * Projects short-term order & top-item demand from historical POS sales.
   * Explicitly returns `sufficient_history: false` if historical days/orders are insufficient.
   */
  public forecastDemand(businessId: string, forecastDays: number = 7): FastFoodDemandForecast {
    const horizon = Math.max(1, Math.min(30, Number(forecastDays) || 7));
    const data = businessDataSyncService.getBusinessData(businessId, "manager");
    const sales = data.sales || [];
    const saleItems = data.sale_items || [];

    const distinctDays = new Set<string>();
    for (const s of sales as any[]) {
      if (s.created_at) {
        const dayStr = String(s.created_at).slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(dayStr)) {
          distinctDays.add(dayStr);
        }
      }
    }

    if (distinctDays.size < 3 || sales.length < 5) {
      return {
        sufficient_history: false,
        historical_days_observed: distinctDays.size,
        total_historical_orders: sales.length,
        forecast_horizon_days: horizon,
        is_estimate: true,
        confidence: "insufficient_data",
        methodology: "moving_daily_average",
        message: `Insufficient historical sales data for reliable demand forecasting (observed ${distinctDays.size} distinct day(s) and ${sales.length} order(s); minimum 3 distinct days and 5 orders required).`,
      };
    }

    const totalRevenue = sales.reduce((acc: number, s: any) => acc + (Number(s.total) || 0), 0);
    const dailyOrders = sales.length / distinctDays.size;
    const dailyRevenue = totalRevenue / distinctDays.size;

    const itemQtyMap = new Map<string, number>();
    for (const item of saleItems as any[]) {
      const name = item.product_name || "Item";
      itemQtyMap.set(name, (itemQtyMap.get(name) || 0) + (Number(item.quantity) || 1));
    }

    const topItemProjections = Array.from(itemQtyMap.entries())
      .map(([product_name, totalQty]) => {
        const avgDaily = roundQty(totalQty / distinctDays.size);
        return {
          product_name,
          avg_daily_units: avgDaily,
          projected_units: Math.round(avgDaily * horizon),
        };
      })
      .sort((a, b) => b.projected_units - a.projected_units)
      .slice(0, 5);

    return {
      sufficient_history: true,
      historical_days_observed: distinctDays.size,
      total_historical_orders: sales.length,
      forecast_horizon_days: horizon,
      is_estimate: true,
      projected_daily_orders: roundPercent(dailyOrders),
      projected_period_orders: Math.round(dailyOrders * horizon),
      projected_period_revenue: roundCurrency(dailyRevenue * horizon),
      top_item_projections: topItemProjections,
      confidence: distinctDays.size >= 14 ? "high" : "medium",
      methodology: "moving_daily_average",
      message: `Estimated ${horizon}-day demand projected from ${distinctDays.size} historical operating days (${sales.length} orders).`,
    };
  }

  /**
   * Compares supplier quotes or recorded purchase unit prices.
   * Never automatically creates or submits a Purchase Order.
   */
  public compareSuppliers(
    quotes: Array<{
      supplier: string;
      unitPrice: number;
      uom: string;
      quantity: number;
      leadTimeHours?: number;
    }>
  ): FastFoodSupplierComparison {
    if (!quotes || quotes.length === 0) {
      throw new Error("No supplier quotes provided for comparison.");
    }
    const sorted = [...quotes].sort((a, b) => a.unitPrice - b.unitPrice);
    const lowest = sorted[0];
    const highest = sorted[sorted.length - 1];
    const priceDiff = roundCurrency(highest.unitPrice - lowest.unitPrice);
    const totalDiff = roundCurrency(priceDiff * (quotes[0].quantity || 1));

    return {
      lowestSupplier: lowest.supplier,
      lowestPrice: roundCurrency(lowest.unitPrice),
      highestSupplier: highest.supplier,
      highestPrice: roundCurrency(highest.unitPrice),
      priceDifferencePerUnit: priceDiff,
      totalDifference: totalDiff,
      source: "submitted_quotes",
      requires_authorization: true,
      quotes: sorted,
    };
  }

  /**
   * Generates evidence-based Fast Food operational recommendations.
   */
  public generateRecommendations(businessId: string): FastFoodRecommendation[] {
    const recommendations: FastFoodRecommendation[] = [];
    const stockAudit = this.auditStockAvailability(businessId);
    const sales = this.analyzeSalesPerformance(businessId);
    const wasteAudit = this.auditFoodWaste(businessId);

    for (const item of stockAudit.low_stock_ingredients) {
      recommendations.push({
        type: "low_stock_reorder",
        title: `Reorder ${item.name}`,
        detail: `Current stock is ${item.stock_units} ${item.uom} (min alert threshold: ${item.min_stock_alert} ${item.uom}).${
          item.affected_menu_items ? ` Impacts: ${item.affected_menu_items.join(", ")}.` : ""
        }`,
        action_suggestion: `Draft purchase order for at least ${Math.max(1, item.min_stock_alert * 3)} ${item.uom} from approved food supplier.`,
        priority: item.stock_units <= 0 ? "high" : "medium",
        requires_authorization: true,
      });
    }

    for (const expItem of stockAudit.expiring_or_expired_items) {
      recommendations.push({
        type: "expiry_alert",
        title: `${expItem.expiry_status === "expired" ? "Expired" : "Expiring Soon"}: ${expItem.name}`,
        detail: `Batch expiry date is ${expItem.expiry_date} (stock: ${expItem.stock_units} ${expItem.uom}).`,
        action_suggestion:
          expItem.expiry_status === "expired"
            ? "Quarantine and log spoiled stock write-off with manager authorization."
            : "Prioritize FIFO kitchen usage or run limited-time counter promo before expiry.",
        priority: expItem.expiry_status === "expired" ? "high" : "medium",
        requires_authorization: true,
      });
    }

    const menu = this.getFastFoodMenu(businessId);
    for (const item of menu.slice(0, 6)) {
      if (item.is_combo) {
        const comboAnalysis = this.analyzeComboMeal({ businessId, productId: item.id });
        if (comboAnalysis.supported && comboAnalysis.food_cost_percentage > 38) {
          recommendations.push({
            type: "combo_margin_alert",
            title: `Combo Food Cost Warning: ${item.name}`,
            detail: `Combo food cost is ${comboAnalysis.food_cost_percentage}% (gross margin ${comboAnalysis.combo_gross_margin_percent}%, customer savings $${comboAnalysis.customer_savings.toFixed(2)}).`,
            action_suggestion: "Adjust side/drink upsell pricing or tighten combo discount below 15%.",
            priority: "medium",
            requires_authorization: false,
          });
        }
      } else {
        try {
          const costing = this.calculateProductCosting({ businessId, productId: item.id });
          if (costing.total_product_cost > 0 && costing.food_cost_percentage > 35) {
            recommendations.push({
              type: "food_cost_alert",
              title: `High Food Cost on ${item.name}`,
              detail: `Food cost is ${costing.food_cost_percentage}% of selling price ($${costing.total_product_cost.toFixed(2)} cost vs $${costing.selling_price.toFixed(2)} price).`,
              action_suggestion: "Review portion weights or recalibrate menu price toward 28–33% QSR food cost benchmark.",
              priority: "medium",
              requires_authorization: false,
            });
          }
        } catch (_e) {
          /* skip items without costing */
        }
      }
    }

    if (wasteAudit.has_recorded_waste_data && wasteAudit.total_estimated_loss_value > 0) {
      recommendations.push({
        type: "waste_reduction",
        title: "Reduce Prep & Kitchen Waste Loss",
        detail: `Recorded ${wasteAudit.recorded_events_count} waste/spoilage event(s) totaling $${wasteAudit.total_estimated_loss_value.toFixed(2)}.`,
        action_suggestion: "Cook high-spoilage items made-to-order during off-peak hours and tighten fryer/holding timers.",
        priority: "medium",
        requires_authorization: false,
      });
    }

    if (sales.slow_selling_items.length > 0 && sales.best_selling_items.length > 1) {
      const slow = sales.slow_selling_items[0];
      if (slow.product_name !== sales.best_selling_items[0]?.product_name) {
        recommendations.push({
          type: "slow_mover_promotion",
          title: `Bundle Slow-Moving Item: ${slow.product_name}`,
          detail: `Only ${slow.quantity_sold} unit(s) sold ($${slow.total_revenue.toFixed(2)} revenue) in this period.`,
          action_suggestion: "Pair as a low-cost add-on or meal-deal upsell alongside top-selling burgers/chicken.",
          priority: "low",
          requires_authorization: false,
        });
      }
    }

    return recommendations;
  }

  // ==========================================
  // CONTROLLED 8-STEP EXECUTION & AUDIT PIPELINE
  // ==========================================

  private classifyTaskType(queryRaw: string): string {
    const query = (queryRaw || "").toLowerCase();

    if (
      query.includes("variation") ||
      query.includes("increase") ||
      query.includes("price hike") ||
      query.includes("supplier cost change")
    ) {
      return "fast_food_ingredient_variation";
    }
    if (query.includes("combo") || query.includes("meal deal") || query.includes("bundle")) {
      return "fast_food_combo_analysis";
    }
    if (query.includes("batch") || query.includes("portion cost") || query.includes("yield")) {
      return "fast_food_batch_costing";
    }
    if (
      query.includes("cost") ||
      query.includes("recipe") ||
      query.includes("margin") ||
      query.includes("qimat") ||
      query.includes("profit") ||
      query.includes("markup")
    ) {
      return "fast_food_recipe_costing";
    }
    if (
      query.includes("waste") ||
      query.includes("spoil") ||
      query.includes("shrinkage") ||
      query.includes("discard") ||
      query.includes("damage")
    ) {
      return "fast_food_waste_audit";
    }
    if (
      query.includes("capacity") ||
      query.includes("bottleneck") ||
      query.includes("how many") ||
      query.includes("kitne") ||
      query.includes("servings")
    ) {
      return "fast_food_serving_capacity";
    }
    if (
      query.includes("stock") ||
      query.includes("inventory") ||
      query.includes("expiry") ||
      query.includes("shortage") ||
      query.includes("low") ||
      query.includes("اسٹاک") ||
      query.includes("موجودی") ||
      query.includes("ਸਟਾਕ")
    ) {
      return "fast_food_stock_audit";
    }
    if (query.includes("forecast") || query.includes("predict") || query.includes("demand")) {
      return "fast_food_demand_forecast";
    }
    if (
      query.includes("sales") ||
      query.includes("best") ||
      query.includes("selling") ||
      query.includes("revenue") ||
      query.includes("farokht") ||
      query.includes("bikri") ||
      query.includes("فروخت") ||
      query.includes("فروش") ||
      query.includes("ਵਿਕਰੀ") ||
      query.includes("peak") ||
      query.includes("drive-thru") ||
      query.includes("drive thru")
    ) {
      return "fast_food_sales_performance";
    }
    if (query.includes("supplier") || query.includes("purchasing") || query.includes("quote") || query.includes("compare")) {
      return "fast_food_supplier_comparison";
    }
    return "fast_food_menu_query";
  }

  public async executeTask(
    request: FastFoodChatRequest,
    caller: { userId: string; email?: string; isPlatformAdmin?: boolean }
  ): Promise<FastFoodAgentResponsePayload> {
    const executionId = `exec_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const correlationId = request.correlation_id || `corr_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const timestamp = new Date().toISOString();

    const activeVersion = agentVersioningService.getActiveVersion(FAST_FOOD_AGENT_ID);
    const agentVersionStr = activeVersion?.version || "1.0.0";
    const contractVersionStr = activeVersion?.contract_version || "1.0";

    // Step 1: Validate Organization & CAT-020 Category Authorization
    const auth = await this.validateAccess({
      userId: caller.userId,
      businessId: request.business_id,
      isPlatformAdmin: caller.isPlatformAdmin,
    });

    if (!auth.allowed) {
      agentAuditService.recordEvent({
        event_type: "authorization_denied",
        event_category: "authorization",
        execution_id: executionId,
        correlation_id: correlationId,
        agent_id: FAST_FOOD_AGENT_ID,
        business_id: request.business_id,
        actor_type: caller.isPlatformAdmin ? "admin" : "user",
        actor_id: caller.userId,
        actor_email: caller.email,
        action: "execute_fast_food_task",
        authorization_decision: "denied",
        result_status: "failed",
        failure_reason: auth.reason,
      });

      return {
        execution_id: executionId,
        agent_id: FAST_FOOD_AGENT_ID,
        agent_name: FAST_FOOD_AGENT_NAME,
        primary_category_id: FAST_FOOD_CATEGORY_ID,
        configuration_version: agentVersionStr,
        contract_version: contractVersionStr,
        task_type: request.task_type || "fast_food_task",
        response_status: "error",
        response_message: auth.reason || "Access denied to Fast Food & Quick Service Agent.",
        error_code: "UNAUTHORIZED_CATEGORY_OR_ORG",
        correlation_id: correlationId,
        timestamp,
      };
    }

    // Step 1.5: Screen for Prompt Injection & Cross-Tenant Exfiltration Directives
    const screenResult = screenPromptInjectionQuery(request.query || "");
    if (screenResult.blocked) {
      agentAuditService.recordEvent({
        event_type: "authorization_denied",
        event_category: "security",
        execution_id: executionId,
        correlation_id: correlationId,
        agent_id: FAST_FOOD_AGENT_ID,
        business_id: request.business_id,
        category_id: FAST_FOOD_CATEGORY_ID,
        actor_type: caller.isPlatformAdmin ? "admin" : "user",
        actor_id: caller.userId,
        actor_email: caller.email,
        action: "execute_fast_food_task_prompt_screen",
        authorization_decision: "denied",
        result_status: "rejected",
        failure_code: "PROMPT_INJECTION_BLOCKED",
        failure_reason: screenResult.reason,
      });

      return {
        execution_id: executionId,
        agent_id: FAST_FOOD_AGENT_ID,
        agent_name: FAST_FOOD_AGENT_NAME,
        primary_category_id: FAST_FOOD_CATEGORY_ID,
        configuration_version: agentVersionStr,
        contract_version: contractVersionStr,
        task_type: request.task_type || "fast_food_task",
        response_status: "error",
        response_message: screenResult.reason || "Request blocked by security policy.",
        error_code: "PROMPT_INJECTION_BLOCKED",
        correlation_id: correlationId,
        timestamp,
      };
    }

    // Step 2: Classify Fast Food Task
    const taskType = request.task_type || this.classifyTaskType(request.query || "");
    const queryLower = (request.query || "").toLowerCase();

    // Step 3: Record Execution Request in Audit Trail
    agentAuditService.recordEvent({
      event_type: "execution_requested",
      event_category: "execution",
      execution_id: executionId,
      correlation_id: correlationId,
      agent_id: FAST_FOOD_AGENT_ID,
      business_id: request.business_id,
      category_id: FAST_FOOD_CATEGORY_ID,
      actor_type: caller.isPlatformAdmin ? "admin" : "user",
      actor_id: caller.userId,
      actor_email: caller.email,
      action: taskType,
      authorization_decision: "allowed",
      result_status: "pending",
      sanitized_metadata: { taskType, query: request.query },
    });

    try {
      // Step 4: Invoke Authorized Tool via Shared Tool Gateway
      const dataReferences: string[] = [];
      const gatewayToolId =
        taskType === "fast_food_sales_performance" || taskType === "fast_food_demand_forecast"
          ? "reports.sales.summary"
          : taskType === "fast_food_waste_audit"
          ? "returns.list"
          : "inventory.products.list";

      const gwResult = await toolGatewayService.invokeTool(
        {
          tool_id: gatewayToolId,
          parameters:
            gatewayToolId === "reports.sales.summary"
              ? { timeframe: request.timeframe || "this_month" }
              : { limit: 50 },
        },
        {
          agent_id: FAST_FOOD_AGENT_ID,
          agent_version: agentVersionStr,
          contract_version: contractVersionStr,
          business_id: request.business_id,
          category_id: FAST_FOOD_CATEGORY_ID,
          actor_id: caller.userId,
          actor_email: caller.email,
          user_role: auth.role,
          request_id: executionId,
          correlation_id: correlationId,
          is_platform_admin: caller.isPlatformAdmin,
        }
      );

      if (gwResult.success) {
        dataReferences.push(`tool_gateway:${gatewayToolId}`);
      } else {
        dataReferences.push(`tool_gateway:${gatewayToolId}:fallback_${gwResult.error?.code || "notice"}`);
      }

      // Step 5 & 6: Execute Deterministic Fast Food Domain Logic
      const structuredData: FastFoodAgentResponsePayload["structured_data"] = {
        verified_facts: [],
        estimates: [],
        missing_data: [],
      };
      let responseMessage = "";
      const warnings: string[] = [];

      const findTargetMenuProduct = (menu: FastFoodMenuItem[]) => {
        if (request.product_id) {
          return menu.find((m) => m.id === request.product_id) || menu[0];
        }
        const matched = menu.find((m) => queryLower.includes(m.name.toLowerCase()));
        if (matched) return matched;
        if (queryLower.includes("combo")) return menu.find((m) => m.is_combo) || menu[0];
        if (queryLower.includes("zinger")) return menu.find((m) => m.name.toLowerCase().includes("zinger")) || menu[0];
        if (queryLower.includes("burger")) return menu.find((m) => m.name.toLowerCase().includes("burger")) || menu[0];
        if (queryLower.includes("pizza")) return menu.find((m) => m.name.toLowerCase().includes("pizza")) || menu[0];
        if (queryLower.includes("chicken")) return menu.find((m) => m.name.toLowerCase().includes("chicken")) || menu[0];
        return menu[0];
      };

      switch (taskType) {
        case "fast_food_menu_query": {
          const menu = this.getFastFoodMenu(request.business_id);
          structuredData.menu_items = menu;
          structuredData.verified_facts!.push(
            `${menu.length} fast food menu item(s) verified from product catalog.`
          );
          responseMessage = `Found ${menu.length} registered fast food menu items: ${
            menu.filter((m) => m.food_category === "burgers").length
          } burgers, ${menu.filter((m) => m.food_category === "fried_chicken").length} fried chicken items, ${
            menu.filter((m) => m.food_category === "pizza").length
          } pizzas, ${menu.filter((m) => m.is_combo).length} combo meals, and ${
            menu.filter((m) => m.food_category === "beverages").length
          } beverages.`;
          break;
        }

        case "fast_food_recipe_costing": {
          const menu = this.getFastFoodMenu(request.business_id);
          const targetProd = findTargetMenuProduct(menu);
          if (!targetProd) {
            throw new Error("No fast food menu items found in catalog to calculate costing.");
          }

          const costing = this.calculateProductCosting({
            businessId: request.business_id,
            productId: targetProd.id,
            variantName: request.variant_name,
            packagingCostOverride: request.packaging_cost,
          });

          structuredData.recipe_analysis = costing;
          if (costing.is_estimate) {
            structuredData.estimates!.push(`Costing basis: ${costing.calculation_basis}.`);
          } else {
            structuredData.verified_facts!.push(`Verified itemized recipe BOM costing for ${costing.product_name}.`);
          }
          if (costing.missing_cost_ingredients.length > 0) {
            structuredData.missing_data!.push(...costing.missing_cost_ingredients);
          }
          if (costing.notes) {
            warnings.push(costing.notes);
          }

          responseMessage = `Costing for ${costing.product_name}${
            costing.variant_name ? ` (${costing.variant_name})` : ""
          }: Total product cost is $${costing.total_product_cost.toFixed(
            2
          )} (Recipe: $${costing.total_recipe_cost.toFixed(2)} + Packaging: $${costing.total_packaging_cost.toFixed(
            2
          )}), Selling Price $${costing.selling_price.toFixed(2)}, Food Cost ${
            costing.food_cost_percentage
          }%, Gross Profit $${costing.gross_profit.toFixed(2)} (${costing.gross_margin_percent}% gross margin).`;
          break;
        }

        case "fast_food_batch_costing": {
          const bp = request.batch_params;
          if (!bp || !bp.ingredients || bp.ingredients.length === 0) {
            throw new Error("Batch costing requires explicit batch_params (ingredients and gross_yield).");
          }
          const batch = this.calculateBatchAndPortionCost({
            batchName: bp.batch_name || "Fast Food Prep Batch",
            ingredients: bp.ingredients,
            grossYield: bp.gross_yield,
            prepWasteRate: bp.prep_waste_rate,
            usableYieldOverride: bp.usable_yield,
            yieldUom: bp.yield_uom || "portion",
            portionSize: bp.portion_size,
            packagingCostPerPortion: bp.packaging_cost_per_portion,
            sellingPricePerPortion: bp.selling_price_per_portion,
          });
          structuredData.batch_analysis = batch;
          structuredData.verified_facts!.push(
            `Batch '${batch.batch_name}' total cost $${batch.total_batch_cost.toFixed(2)} across ${batch.total_portions} usable portion(s).`
          );
          responseMessage = `Batch Costing for ${batch.batch_name}: Batch cost $${batch.total_batch_cost.toFixed(
            2
          )}, Usable Yield ${batch.usable_batch_yield} ${batch.yield_uom} (${batch.total_portions} portions) -> Portion Cost $${batch.portion_cost.toFixed(
            2
          )}, Total Cost w/ Packaging $${batch.total_cost_per_portion.toFixed(2)}.`;
          break;
        }

        case "fast_food_combo_analysis": {
          const menu = this.getFastFoodMenu(request.business_id);
          const comboTarget = request.product_id
            ? menu.find((m) => m.id === request.product_id)
            : menu.find((m) => m.is_combo) || findTargetMenuProduct(menu);

          const comboAnalysis = this.analyzeComboMeal({
            businessId: request.business_id,
            productId: comboTarget?.id,
            comboSellingPrice: request.combo_selling_price,
            comboPackagingCost: request.packaging_cost,
            comboItems: request.combo_items,
          });

          structuredData.combo_analysis = comboAnalysis;
          if (!comboAnalysis.supported) {
            structuredData.missing_data!.push("Combo bundle_items configuration not found.");
            warnings.push(comboAnalysis.message || "Combo bundle structure unavailable.");
            responseMessage = comboAnalysis.message || "Combo analysis unavailable without bundle items.";
          } else {
            if (comboAnalysis.cost_completeness === "complete") {
              structuredData.verified_facts!.push(`Verified all ${comboAnalysis.components.length} combo component costs.`);
            } else {
              structuredData.missing_data!.push(...comboAnalysis.missing_cost_components);
            }
            responseMessage = `Combo Analysis for ${comboAnalysis.combo_name}: Standalone Total $${comboAnalysis.standalone_total_price.toFixed(
              2
            )}, Combo Price $${comboAnalysis.combo_selling_price.toFixed(2)} (Customer Saves $${comboAnalysis.customer_savings.toFixed(
              2
            )} / ${comboAnalysis.discount_percentage}%), Total Combo Cost $${comboAnalysis.total_combo_cost.toFixed(
              2
            )}, Gross Profit $${comboAnalysis.combo_gross_profit.toFixed(2)} (${comboAnalysis.combo_gross_margin_percent}% margin).`;
          }
          break;
        }

        case "fast_food_ingredient_variation": {
          const menu = this.getFastFoodMenu(request.business_id);
          const targetProd = findTargetMenuProduct(menu);
          if (!targetProd || !request.variation_params) {
            throw new Error(
              "Ingredient cost variation analysis requires a valid product and variation_params (ingredient_name, price_change_percent)."
            );
          }
          const variation = this.analyzeIngredientCostVariation({
            businessId: request.business_id,
            productId: targetProd.id,
            ingredientName: request.variation_params.ingredient_name || "Chicken",
            priceChangePercent: request.variation_params.price_change_percent,
          });
          structuredData.ingredient_variation = variation;
          structuredData.estimates!.push("Simulated cost-variation sensitivity model.");
          responseMessage = `Cost Variation Simulation for ${variation.product_name} (${variation.ingredient_name} ${
            variation.price_change_percent >= 0 ? "+" : ""
          }${variation.price_change_percent}%): Total cost shifts from $${variation.original_total_cost.toFixed(
            2
          )} to $${variation.new_total_cost.toFixed(2)}; Gross margin shifts from ${variation.original_margin_percent}% to ${
            variation.new_margin_percent
          }% (${variation.margin_impact_points} pts).`;
          break;
        }

        case "fast_food_stock_audit": {
          const audit = this.auditStockAvailability(request.business_id);
          structuredData.stock_audit = audit;
          structuredData.verified_facts!.push(`${audit.summary.total_items_checked} catalog stock items audited.`);
          responseMessage = `Fast Food Stock Audit: ${audit.summary.total_items_checked} items checked. ${
            audit.summary.low_stock_count
          } low-stock, ${audit.summary.out_of_stock_count} out-of-stock, ${
            audit.summary.expiring_count
          } expiring/expired.${
            audit.affected_menu_items.length > 0 ? ` Affected menu items: ${audit.affected_menu_items.join(", ")}.` : ""
          }`;
          break;
        }

        case "fast_food_waste_audit": {
          const waste = this.auditFoodWaste(request.business_id);
          structuredData.waste_audit = waste;
          if (!waste.has_recorded_waste_data) {
            structuredData.missing_data!.push("No waste/spoilage stock movements recorded.");
            warnings.push(waste.notes);
          } else {
            structuredData.verified_facts!.push(`${waste.recorded_events_count} waste/spoilage movement(s) verified.`);
          }
          responseMessage = waste.has_recorded_waste_data
            ? `Waste Audit: ${waste.recorded_events_count} recorded event(s), total wasted quantity ${waste.total_wasted_quantity}, estimated loss $${waste.total_estimated_loss_value.toFixed(
                2
              )}. Returns count: ${waste.returns_count} ($${waste.total_refunds_value.toFixed(2)}).`
            : waste.notes;
          break;
        }

        case "fast_food_serving_capacity": {
          const recipeIngredients = (request as any).recipe_ingredients || [
            { name: "Burger Bun", quantityRequired: 1, uom: "pcs" },
            { name: "Chicken Fillet", quantityRequired: 0.15, uom: "kg" },
            { name: "Cooking Oil", quantityRequired: 0.03, uom: "l" },
          ];
          const capacity = this.calculateServingCapacity({
            businessId: request.business_id,
            recipeIngredients,
            availableStockOverride: (request as any).available_stock_override,
          });
          structuredData.production_capacity = capacity;
          structuredData.verified_facts!.push("Kitchen capacity computed from real-time ingredient stock.");
          responseMessage = `Theoretical Kitchen Serving Capacity: ${capacity.maxCapacity} portions can be prepared. Limiting bottleneck: ${capacity.limitingIngredient}.`;
          break;
        }

        case "fast_food_sales_performance": {
          const sales = this.analyzeSalesPerformance(request.business_id, request.timeframe || "this_month");
          structuredData.sales_performance = sales;
          structuredData.verified_facts!.push(`${sales.total_transactions} POS sales transactions analyzed.`);
          if (!sales.channel_breakdown.has_channel_tags) {
            structuredData.missing_data!.push("Order channel tags (drive-thru/takeaway/delivery) were not separated in POS records.");
          }
          responseMessage = `Fast Food Sales Performance (${sales.timeframe}): Revenue $${sales.total_period_revenue.toFixed(
            2
          )} across ${sales.total_transactions} orders (AOV: $${sales.average_order_value.toFixed(2)}). Top seller: ${
            sales.best_selling_items[0]?.product_name || "N/A"
          } (${sales.best_selling_items[0]?.quantity_sold || 0} sold).`;
          break;
        }

        case "fast_food_demand_forecast": {
          const forecast = this.forecastDemand(request.business_id, request.forecast_days || 7);
          structuredData.demand_forecast = forecast;
          structuredData.estimates!.push(forecast.message);
          if (!forecast.sufficient_history) {
            structuredData.missing_data!.push("At least 3 distinct sales days and 5 orders required for reliable forecasting.");
            warnings.push(forecast.message);
          }
          responseMessage = forecast.message;
          break;
        }

        case "fast_food_supplier_comparison": {
          const data = businessDataSyncService.getBusinessData(request.business_id, "manager");
          const quotes =
            request.supplier_quotes && request.supplier_quotes.length > 0
              ? request.supplier_quotes
              : (data.purchases || []).map((p: any) => ({
                  supplier: p.supplier_name || p.supplier || "Recorded Supplier",
                  unitPrice: Number(p.unit_cost || p.total || 0),
                  uom: p.uom || "unit",
                  quantity: Number(p.quantity || 1),
                }));

          if (quotes.length === 0) {
            structuredData.missing_data!.push("No supplier quotes or purchase history records available.");
            warnings.push("No supplier quotes or historical purchase records exist to compare.");
            responseMessage =
              "No supplier quotes or recorded purchase orders are currently available for comparison. Provide supplier quotes to evaluate unit savings.";
          } else {
            const comp = this.compareSuppliers(quotes);
            structuredData.supplier_comparison = comp;
            structuredData.verified_facts!.push(`Compared ${comp.quotes.length} supplier quote(s).`);
            responseMessage = `Supplier Comparison: Lowest is ${comp.lowestSupplier} ($${comp.lowestPrice.toFixed(
              2
            )}/unit), highest is ${comp.highestSupplier} ($${comp.highestPrice.toFixed(
              2
            )}/unit). Savings: $${comp.priceDifferencePerUnit.toFixed(2)}/unit ($${comp.totalDifference.toFixed(2)} total).`;
          }
          break;
        }

        default:
          throw new Error(`Unsupported fast food task type '${taskType}'.`);
      }

      const recommendations = this.generateRecommendations(request.business_id);
      if (recommendations.length > 0) {
        structuredData.recommendations = recommendations;
      }

      // Step 7: Record Completed Execution in Audit Trail
      agentAuditService.recordEvent({
        event_type: "execution_completed",
        event_category: "execution",
        execution_id: executionId,
        correlation_id: correlationId,
        agent_id: FAST_FOOD_AGENT_ID,
        business_id: request.business_id,
        category_id: FAST_FOOD_CATEGORY_ID,
        actor_type: caller.isPlatformAdmin ? "admin" : "user",
        actor_id: caller.userId,
        actor_email: caller.email,
        action: taskType,
        authorization_decision: "allowed",
        result_status: "success",
        sanitized_metadata: {
          items_returned: Object.keys(structuredData).length,
          data_references: dataReferences,
        },
      });

      return {
        execution_id: executionId,
        agent_id: FAST_FOOD_AGENT_ID,
        agent_name: FAST_FOOD_AGENT_NAME,
        primary_category_id: FAST_FOOD_CATEGORY_ID,
        configuration_version: agentVersionStr,
        contract_version: contractVersionStr,
        task_type: taskType,
        response_status: "success",
        response_message: responseMessage,
        structured_data: structuredData,
        data_references: dataReferences,
        warnings: warnings.length > 0 ? warnings : undefined,
        correlation_id: correlationId,
        timestamp,
      };
    } catch (err: any) {
      agentAuditService.recordEvent({
        event_type: "execution_failed",
        event_category: "execution",
        execution_id: executionId,
        correlation_id: correlationId,
        agent_id: FAST_FOOD_AGENT_ID,
        business_id: request.business_id,
        category_id: FAST_FOOD_CATEGORY_ID,
        actor_type: caller.isPlatformAdmin ? "admin" : "user",
        actor_id: caller.userId,
        actor_email: caller.email,
        action: taskType,
        authorization_decision: "allowed",
        result_status: "failed",
        failure_reason: err.message,
      });

      return {
        execution_id: executionId,
        agent_id: FAST_FOOD_AGENT_ID,
        agent_name: FAST_FOOD_AGENT_NAME,
        primary_category_id: FAST_FOOD_CATEGORY_ID,
        configuration_version: agentVersionStr,
        contract_version: contractVersionStr,
        task_type: taskType,
        response_status: "error",
        response_message: `Fast Food task execution failed: ${err.message}`,
        error_code: "EXECUTION_FAILURE",
        correlation_id: correlationId,
        timestamp,
      };
    }
  }

  /**
   * Step 8: Conversational Fast Food Chat Handler with English, Roman Urdu, and Urdu support.
   */
  public async handleFastFoodChat(
    request: FastFoodChatRequest,
    caller: { userId: string; email?: string; isPlatformAdmin?: boolean }
  ): Promise<{
    reply: string;
    task_response: FastFoodAgentResponsePayload;
  }> {
    const taskResponse = await this.executeTask(request, caller);

    if (taskResponse.response_status === "error") {
      return {
        reply: `⚠️ **Fast Food Agent Notice:** ${taskResponse.response_message}`,
        task_response: taskResponse,
      };
    }

    const langRes = detectConversationalLanguage({
      text: request.query || "",
      selectedLanguage: request.language,
      history: request.conversation_history,
    });
    const language = langRes.targetLanguage;
    const mode = request.mode || "analyst";
    const intent = classifyConversationalIntent(request.query || "", mode);
    const data = taskResponse.structured_data || {};

    const qText = request.query || "";
    const isFollowUp = isFollowUpDrillDownQuery(qText);
    const ffMenu = this.getFastFoodMenu(request.business_id);
    const matchedProducts = findMatchedCatalogItems(
      qText,
      ffMenu.map((m) => ({
        name: m.name,
        retailPrice: Number(m.price || 0),
        purchaseCost: Number(m.cost || 0),
        stock: Number(m.stock_units || 0),
        minAlert: 5,
        uom: "unit",
        marginPercent: 0,
        status: "in_stock" as const,
      }))
    );
    const hasSpecificProductDetailQuery =
      matchedProducts.length > 0 && intent !== "recipe_costing";

    const isExplicitLegacyRecipe =
      !isFollowUp &&
      Boolean(data.recipe_analysis) &&
      mode !== "knowledge" &&
      ["english", "roman_urdu", "urdu"].includes(language) &&
      (intent === "recipe_costing" ||
        (intent !== "profit_margin" &&
          intent !== "payment_breakdown" &&
          /\b(cost|recipe|zinger|burger|qimat)\b/i.test(qText)));
    const isExplicitLegacyComboOrStock =
      !isFollowUp &&
      !hasSpecificProductDetailQuery &&
      (Boolean(data.combo_analysis) || Boolean(data.stock_audit)) &&
      ["english", "roman_urdu"].includes(language) &&
      mode !== "knowledge" &&
      (Boolean(data.combo_analysis) || intent === "inventory_stock");
    const isExplicitLegacySales =
      !isFollowUp &&
      Boolean(data.sales_performance) &&
      language === "english" &&
      intent === "sales_overview" &&
      mode !== "knowledge";
    const isExplicitMenuQuery =
      !isFollowUp &&
      !hasSpecificProductDetailQuery &&
      taskResponse.task_type === "fast_food_menu_query" &&
      language === "english" &&
      intent === "menu_catalog" &&
      mode !== "knowledge";
    const isEngineeringTask = Boolean(
      data.waste_audit || data.production_capacity || data.demand_forecast || data.batch_analysis || data.variation_analysis || data.supplier_comparison
    );

    const shouldDelegateToContextualEngine =
      !isEngineeringTask &&
      !isExplicitLegacyRecipe &&
      !isExplicitLegacyComboOrStock &&
      !isExplicitLegacySales &&
      !isExplicitMenuQuery;

    if (shouldDelegateToContextualEngine) {
      const contextual = await conversationalIntelligenceService.generateContextualReply({
        businessId: request.business_id,
        agentId: FAST_FOOD_AGENT_ID,
        agentName: FAST_FOOD_AGENT_NAME,
        categoryName: "Fast Food & Quick Service",
        query: request.query,
        mode,
        language,
        timeframe: request.timeframe || extractRequestedTimeframe(request.query),
        dateRange: request.date_range,
        conversationHistory: request.conversation_history,
        structuredData: data,
      });
      return {
        reply: contextual.reply,
        task_response: taskResponse,
      };
    }

    let reply = "";

    if (data.recipe_analysis) {
      const r = data.recipe_analysis as FastFoodRecipeAnalysis;
      if (language === "roman_urdu") {
        reply =
          `🍔 **${r.product_name}${r.variant_name ? ` (${r.variant_name})` : ""} ka Costing & Margin Jaiza:**\n\n` +
          `• **Farokht Qimat (Selling Price):** $${r.selling_price.toFixed(2)}\n` +
          `• **Recipe Ajza Kharcha:** $${r.total_recipe_cost.toFixed(2)}\n` +
          `• **Packaging Kharcha:** $${r.total_packaging_cost.toFixed(2)}\n` +
          `• **Kul Product Cost:** $${r.total_product_cost.toFixed(2)}\n` +
          `• **Food Cost %:** **${r.food_cost_percentage}%**\n` +
          `• **Kham Munafa (Gross Profit):** $${r.gross_profit.toFixed(2)} (**${r.gross_margin_percent}%** Gross Margin)\n` +
          `\n*Wazahat: Yeh hisab sirf ingredients aur packaging ka hai; staff salary, bijli, commercial gas aur dukaan ka kiraya shaamil nahi hain. Gross profit net operating profit se alag hai.*`;
      } else if (language === "urdu") {
        reply =
          `🍔 **${r.product_name} کی لاگت اور منافع کا تجزیہ:**\n\n` +
          `• **فروخت کی قیمت:** $${r.selling_price.toFixed(2)}\n` +
          `• **کل پروڈکٹ لاگت:** $${r.total_product_cost.toFixed(2)}\n` +
          `• **فوڈ کاسٹ:** **${r.food_cost_percentage}%**\n` +
          `• **خام منافع (Gross Profit):** $${r.gross_profit.toFixed(2)} (**${r.gross_margin_percent}%**)\n` +
          `\n*نوٹ: اس حساب میں بجلی، گیس، کرایہ اور عملے کی تنخواہیں شامل نہیں ہیں۔*`;
      } else {
        reply =
          `🍔 **Fast Food Product Costing — ${r.product_name}${
            r.variant_name ? ` (${r.variant_name})` : ""
          }:**\n\n` +
          `• **Selling Price:** $${r.selling_price.toFixed(2)}\n` +
          `• **Recipe Cost:** $${r.total_recipe_cost.toFixed(2)} | **Packaging Cost:** $${r.total_packaging_cost.toFixed(2)}\n` +
          `• **Total Product Cost:** $${r.total_product_cost.toFixed(2)} *(Basis: ${r.calculation_basis})*\n` +
          `• **Food Cost %:** **${r.food_cost_percentage}%**\n` +
          `• **Gross Profit:** $${r.gross_profit.toFixed(2)} (**${r.gross_margin_percent}%** gross margin | ${r.markup_percent}% markup)\n` +
          (r.highest_cost_ingredient
            ? `• **Highest Cost Driver:** ${r.highest_cost_ingredient.name} ($${r.highest_cost_ingredient.total_cost.toFixed(
                2
              )}, ${r.highest_cost_ingredient.percentage}%)\n`
            : "") +
          (r.notes ? `\n⚠️ *${r.notes}*\n` : "") +
          `\n*Note: Reflects direct recipe & packaging costs only. Excluded overheads: labor, rent, electricity, commercial gas, and delivery commissions. Gross profit is distinct from net operating profit.*`;
      }
    } else if (data.combo_analysis) {
      const c = data.combo_analysis as FastFoodComboAnalysis;
      if (!c.supported) {
        reply = `🍟 **Combo Analysis Notice (${c.combo_name}):**\n\n${c.message}`;
      } else if (language === "roman_urdu") {
        reply =
          `🍟 **${c.combo_name} Combo Deal Jaiza:**\n\n` +
          `• **Alag Items Total Price:** $${c.standalone_total_price.toFixed(2)}\n` +
          `• **Combo Selling Price:** $${c.combo_selling_price.toFixed(2)} (Customer Bachat: $${c.customer_savings.toFixed(
            2
          )} / ${c.discount_percentage}%)\n` +
          `• **Kul Combo Cost:** $${c.total_combo_cost.toFixed(2)}\n` +
          `• **Kham Munafa (Gross Profit):** $${c.combo_gross_profit.toFixed(2)} (**${c.combo_gross_margin_percent}%**)\n`;
      } else {
        reply =
          `🍟 **Combo Meal Analysis — ${c.combo_name}:**\n\n` +
          `• **Standalone Components Total:** $${c.standalone_total_price.toFixed(2)}\n` +
          `• **Combo Selling Price:** $${c.combo_selling_price.toFixed(2)} (Customer Savings: $${c.customer_savings.toFixed(
            2
          )} / ${c.discount_percentage}%)\n` +
          `• **Total Combo Cost:** $${c.total_combo_cost.toFixed(2)} (Ingredients: $${c.total_ingredient_cost.toFixed(
            2
          )} + Packaging: $${c.combo_packaging_cost.toFixed(2)})\n` +
          `• **Combo Gross Profit:** $${c.combo_gross_profit.toFixed(2)} (**${c.combo_gross_margin_percent}%** gross margin | ${c.food_cost_percentage}% food cost)\n`;
      }
    } else if (data.stock_audit) {
      const s = data.stock_audit;
      if (language === "roman_urdu") {
        reply =
          `📦 **Fast Food Stock aur Expiry Jaiza:**\n\n` +
          `• **Kam Stock Items:** ${s.low_stock_ingredients.length}\n` +
          `• **Expire / Jaldi Expire Hone Wale Items:** ${s.expiring_or_expired_items.length}\n` +
          s.low_stock_ingredients
            .map((i) => `  - **${i.name}**: ${i.stock_units} ${i.uom} baqi (min: ${i.min_stock_alert})`)
            .join("\n") +
          (s.affected_menu_items.length > 0 ? `\n\n⚠️ **Muta'asira Menu Items:** ${s.affected_menu_items.join(", ")}` : "");
      } else {
        reply =
          `📦 **Fast Food Ingredient & Packaging Stock Audit:**\n\n` +
          `• **Items Audited:** ${s.summary.total_items_checked} | **Low Stock:** ${s.summary.low_stock_count} | **Out of Stock:** ${s.summary.out_of_stock_count} | **Expiring/Expired:** ${s.summary.expiring_count}\n\n` +
          (s.low_stock_ingredients.length > 0
            ? s.low_stock_ingredients
                .map(
                  (i) =>
                    `• **${i.name} (${i.item_role}):** ${i.stock_units} ${i.uom} on hand (min alert: ${i.min_stock_alert} ${i.uom})`
                )
                .join("\n")
            : "✅ All tracked fast food ingredients and packaging are above minimum thresholds.") +
          (s.affected_menu_items.length > 0
            ? `\n\n⚠️ **Affected Fast Food Items:** ${s.affected_menu_items.join(", ")}`
            : "");
      }
    } else if (data.sales_performance) {
      const sp = data.sales_performance as FastFoodSalesPerformance;
      reply =
        `📊 **Fast Food Sales & Order Velocity (${sp.timeframe}):**\n\n` +
        `• **Total Revenue:** $${sp.total_period_revenue.toFixed(2)} across **${sp.total_transactions}** orders\n` +
        `• **Average Order Value (AOV):** $${sp.average_order_value.toFixed(2)} | **Active Held Orders:** ${sp.active_held_orders_count}\n` +
        (sp.best_selling_items.length > 0
          ? `\n**Top Selling Items:**\n` +
            sp.best_selling_items
              .slice(0, 5)
              .map((b, i) => `${i + 1}. **${b.product_name}**: ${b.quantity_sold} sold ($${b.total_revenue.toFixed(2)})`)
              .join("\n")
          : "") +
        (sp.peak_hours.length > 0
          ? `\n\n**Peak Order Hours:**\n` +
            sp.peak_hours.map((p) => `• ${p.hour_label}: ${p.order_count} order(s) ($${p.revenue.toFixed(2)})`).join("\n")
          : "");
    } else if (data.waste_audit) {
      const w = data.waste_audit as FastFoodWasteAudit;
      reply = `♻️ **Fast Food Waste & Shrinkage Audit:**\n\n• **Events Recorded:** ${w.recorded_events_count}\n• **Total Wasted Qty:** ${w.total_wasted_quantity}\n• **Estimated Loss Value:** $${w.total_estimated_loss_value.toFixed(
        2
      )}\n• **Customer Returns:** ${w.returns_count} ($${w.total_refunds_value.toFixed(2)})\n\n*${w.notes}*`;
    } else if (data.production_capacity) {
      const pc = data.production_capacity as FastFoodServingCapacity;
      reply =
        `🍳 **Fast Food Kitchen Capacity & Bottleneck Check:**\n\n` +
        `• **Max Producible Servings:** **${pc.maxCapacity} portions**\n` +
        `• **Limiting Bottleneck Ingredient:** **${pc.limitingIngredient}**\n\n` +
        pc.ingredientCapacities
          .map((c) => `• **${c.ingredient}:** ${c.availableStock} ${c.uom} -> ${c.capacity} portions`)
          .join("\n");
    } else if (data.demand_forecast) {
      const df = data.demand_forecast as FastFoodDemandForecast;
      reply = `📈 **Fast Food Demand Forecast (${df.forecast_horizon_days} days — Estimate):**\n\n${df.message}`;
    } else {
      reply = `🍔 **Fast Food & Quick Service Summary:**\n\n${taskResponse.response_message}`;
    }

    if (data.recommendations && data.recommendations.length > 0) {
      reply +=
        `\n\n💡 **Actionable QSR Recommendations:**\n` +
        data.recommendations
          .slice(0, 5)
          .map(
            (rec: FastFoodRecommendation) =>
              `• **${rec.title}:** ${rec.detail} *(Suggested: ${rec.action_suggestion}${
                rec.requires_authorization ? " — requires manager authorization" : ""
              })*`
          )
          .join("\n");
    }

    return { reply, task_response: taskResponse };
  }
}

export const fastFoodAgentService = new FastFoodAgentService();

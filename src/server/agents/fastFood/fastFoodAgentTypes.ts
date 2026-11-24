/**
 * GeFlow AI — Fast Food & Quick Service Agent (AGT-020) Types (Step 17)
 *
 * Defines data structures, calculation contracts, and response schemas for
 * AGT-020 under CAT-020 (Fast Food & Quick Service).
 */

export type FastFoodTaskType =
  | "fast_food_menu_query"
  | "fast_food_recipe_costing"
  | "fast_food_batch_costing"
  | "fast_food_combo_analysis"
  | "fast_food_ingredient_variation"
  | "fast_food_stock_audit"
  | "fast_food_waste_audit"
  | "fast_food_serving_capacity"
  | "fast_food_sales_performance"
  | "fast_food_demand_forecast"
  | "fast_food_supplier_comparison";

export interface FastFoodMenuItem {
  id: string;
  name: string;
  category_name?: string;
  product_type: "simple" | "variable" | "addons" | "bundle" | "measured" | "recipe" | "service";
  food_category:
    | "burgers"
    | "pizza"
    | "fried_chicken"
    | "wraps_sandwiches"
    | "fries_sides"
    | "beverages"
    | "combos"
    | "desserts"
    | "general";
  retail_price: number;
  purchase_cost: number;
  stock_units: number;
  status: string;
  has_variants: boolean;
  variants_count: number;
  variants_preview?: string[];
  has_modifiers: boolean;
  modifiers_count: number;
  is_combo: boolean;
  combo_items_count: number;
  uom?: string;
}

export interface FastFoodVariantAndModifierSummary {
  product_id: string;
  product_name: string;
  product_type: string;
  variants: Array<{
    variant_id: string;
    name: string;
    sku: string;
    retail_price: number;
    purchase_cost?: number;
    stock_units: number;
    attributes: Record<string, string>;
    active: boolean;
  }>;
  modifier_groups: Array<{
    group_id: string;
    name: string;
    required: boolean;
    options: Array<{ id: string; name: string; price: number; is_default?: boolean }>;
  }>;
}

export interface FastFoodRecipeIngredient {
  ingredient_id: string;
  name: string;
  quantity: number;
  uom: string;
  purchase_uom?: string;
  converted_quantity?: number;
  unit_cost: number;
  total_cost: number;
  percentage_of_cost?: number;
  cost_status: "verified" | "missing_cost" | "incompatible_uom";
  is_packaging?: boolean;
  note?: string;
}

export interface FastFoodRecipeAnalysis {
  product_id: string;
  product_name: string;
  variant_name?: string;
  selling_price: number;
  recipe_status: "complete" | "incomplete" | "missing";
  calculation_basis: "itemized_bom" | "direct_catalog_cost_fallback" | "unavailable";
  is_estimate: boolean;
  ingredients: FastFoodRecipeIngredient[];
  packaging_items: FastFoodRecipeIngredient[];
  total_recipe_cost: number;
  total_packaging_cost: number;
  total_product_cost: number;
  food_cost_percentage: number;
  gross_profit: number;
  gross_margin_percent: number;
  markup_percent: number;
  highest_cost_ingredient?: {
    name: string;
    total_cost: number;
    percentage: number;
  };
  missing_cost_ingredients: string[];
  incompatible_uom_ingredients: string[];
  excluded_costs: string[];
  profit_type: "gross_profit";
  notes?: string;
}

export interface FastFoodBatchCostAnalysis {
  batch_name: string;
  ingredients: FastFoodRecipeIngredient[];
  total_batch_cost: number;
  gross_yield: number;
  prep_waste_rate_percent: number;
  usable_batch_yield: number;
  yield_uom: string;
  portion_size: number;
  total_portions: number;
  portion_cost: number;
  packaging_cost_per_portion: number;
  total_cost_per_portion: number;
  selling_price_per_portion?: number;
  gross_profit_per_portion?: number;
  gross_margin_percent?: number;
  excluded_costs: string[];
  profit_type: "gross_profit";
}

export interface FastFoodComboComponent {
  product_id: string;
  name: string;
  quantity: number;
  standalone_unit_price: number;
  standalone_total_price: number;
  unit_cost: number;
  total_cost: number;
  cost_source: "bom_recipe" | "catalog_purchase_cost" | "missing";
}

export interface FastFoodComboAnalysis {
  supported: boolean;
  combo_product_id?: string;
  combo_name: string;
  components: FastFoodComboComponent[];
  standalone_total_price: number;
  combo_selling_price: number;
  customer_savings: number;
  discount_percentage: number;
  total_ingredient_cost: number;
  combo_packaging_cost: number;
  total_combo_cost: number;
  combo_gross_profit: number;
  combo_gross_margin_percent: number;
  food_cost_percentage: number;
  cost_completeness: "complete" | "partial" | "missing";
  missing_cost_components: string[];
  excluded_costs: string[];
  profit_type: "gross_profit";
  message?: string;
}

export interface FastFoodIngredientVariationAnalysis {
  product_name: string;
  ingredient_name: string;
  price_change_percent: number;
  original_ingredient_cost: number;
  new_ingredient_cost: number;
  original_total_cost: number;
  new_total_cost: number;
  selling_price: number;
  original_gross_profit: number;
  new_gross_profit: number;
  original_margin_percent: number;
  new_margin_percent: number;
  margin_impact_points: number;
  recommended_price_to_preserve_margin: number;
}

export interface FastFoodStockAuditItem {
  product_id: string;
  name: string;
  stock_units: number;
  min_stock_alert: number;
  uom: string;
  status: "in_stock" | "low_stock" | "out_of_stock";
  item_role: "ingredient" | "packaging" | "finished_menu_item";
  is_perishable: boolean;
  expiry_date?: string | null;
  expiry_status?: "ok" | "expiring_soon" | "expired" | "untracked";
  affected_menu_items?: string[];
}

export interface FastFoodWasteAudit {
  recorded_events_count: number;
  total_wasted_quantity: number;
  total_estimated_loss_value: number;
  has_recorded_waste_data: boolean;
  waste_by_reason: Array<{ reason: string; events: number; quantity: number; loss_value: number }>;
  recent_events: Array<{
    id: string;
    product_name: string;
    type: string;
    quantity: number;
    loss_value: number;
    reason: string;
    timestamp: string;
  }>;
  returns_count: number;
  total_refunds_value: number;
  notes: string;
}

export interface FastFoodServingCapacity {
  maxCapacity: number;
  limitingIngredient: string;
  ingredientCapacities: Array<{
    ingredient: string;
    availableStock: number;
    uom: string;
    requiredPerUnit: number;
    requiredUom: string;
    capacity: number;
    conversionApplied: boolean;
    conversionError?: string;
  }>;
}

export interface FastFoodSalesPerformance {
  best_selling_items: Array<{
    product_id?: string;
    product_name: string;
    quantity_sold: number;
    total_revenue: number;
    estimated_profit?: number;
  }>;
  slow_selling_items: Array<{
    product_id?: string;
    product_name: string;
    quantity_sold: number;
    total_revenue: number;
  }>;
  channel_breakdown: {
    has_channel_tags: boolean;
    counter_takeaway_revenue: number;
    counter_takeaway_orders: number;
    drive_thru_revenue: number;
    drive_thru_orders: number;
    delivery_revenue: number;
    delivery_orders: number;
    dine_in_revenue: number;
    dine_in_orders: number;
    unclassified_orders: number;
  };
  peak_hours: Array<{ hour_label: string; order_count: number; revenue: number }>;
  active_held_orders_count: number;
  total_period_revenue: number;
  total_transactions: number;
  average_order_value: number;
  timeframe: string;
}

export interface FastFoodDemandForecast {
  sufficient_history: boolean;
  historical_days_observed: number;
  total_historical_orders: number;
  forecast_horizon_days: number;
  is_estimate: true;
  projected_daily_orders?: number;
  projected_period_orders?: number;
  projected_period_revenue?: number;
  top_item_projections?: Array<{
    product_name: string;
    avg_daily_units: number;
    projected_units: number;
  }>;
  confidence: "high" | "medium" | "low" | "insufficient_data";
  methodology: string;
  message: string;
}

export interface FastFoodSupplierComparison {
  lowestSupplier: string;
  lowestPrice: number;
  highestSupplier: string;
  highestPrice: number;
  priceDifferencePerUnit: number;
  totalDifference: number;
  source: "recorded_purchases" | "submitted_quotes";
  requires_authorization: true;
  quotes: Array<{
    supplier: string;
    unitPrice: number;
    uom: string;
    quantity: number;
    leadTimeHours?: number;
  }>;
}

export interface FastFoodRecommendation {
  type:
    | "low_stock_reorder"
    | "expiry_alert"
    | "food_cost_alert"
    | "combo_margin_alert"
    | "slow_mover_promotion"
    | "waste_reduction";
  title: string;
  detail: string;
  action_suggestion: string;
  priority: "high" | "medium" | "low";
  requires_authorization: boolean;
}

export interface FastFoodAgentResponsePayload {
  execution_id: string;
  agent_id: "AGT-020";
  agent_name: "Fast Food & Quick Service Agent";
  primary_category_id: "CAT-020";
  configuration_version: string;
  contract_version: string;
  task_type: string;
  response_status: "success" | "warning" | "error" | "awaiting_approval";
  response_message: string;
  structured_data?: {
    menu_items?: FastFoodMenuItem[];
    recipe_analysis?: FastFoodRecipeAnalysis;
    batch_analysis?: FastFoodBatchCostAnalysis;
    combo_analysis?: FastFoodComboAnalysis;
    ingredient_variation?: FastFoodIngredientVariationAnalysis;
    production_capacity?: FastFoodServingCapacity;
    stock_audit?: {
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
    };
    waste_audit?: FastFoodWasteAudit;
    sales_performance?: FastFoodSalesPerformance;
    demand_forecast?: FastFoodDemandForecast;
    supplier_comparison?: FastFoodSupplierComparison;
    recommendations?: FastFoodRecommendation[];
    verified_facts?: string[];
    estimates?: string[];
    missing_data?: string[];
    [key: string]: any;
  };
  data_references?: string[];
  warnings?: string[];
  approval_required?: boolean;
  approval_reference?: string;
  error_code?: string;
  correlation_id: string;
  timestamp: string;
}

export interface FastFoodChatRequest {
  business_id: string;
  query: string;
  task_type?: FastFoodTaskType | string;
  language?: string;
  mode?: "analyst" | "knowledge";
  conversation_history?: Array<{ role: string; content: string }>;
  date_range?: { from?: string; to?: string };
  product_id?: string;
  variant_name?: string;
  timeframe?: "today" | "this_week" | "this_month" | "all_time";
  target_margin?: number;
  packaging_cost?: number;
  combo_selling_price?: number;
  combo_items?: Array<{
    product_id?: string;
    name: string;
    quantity: number;
    standalone_price?: number;
    unit_cost?: number;
  }>;
  batch_params?: {
    batch_name?: string;
    ingredients?: Array<{ name: string; quantity: number; uom: string; unit_cost: number }>;
    gross_yield: number;
    prep_waste_rate?: number;
    usable_yield?: number;
    yield_uom?: string;
    portion_size?: number;
    packaging_cost_per_portion?: number;
    selling_price_per_portion?: number;
  };
  variation_params?: {
    ingredient_name?: string;
    price_change_percent: number;
  };
  forecast_days?: number;
  supplier_quotes?: Array<{
    supplier: string;
    unitPrice: number;
    uom: string;
    quantity: number;
    leadTimeHours?: number;
  }>;
  correlation_id?: string;
}

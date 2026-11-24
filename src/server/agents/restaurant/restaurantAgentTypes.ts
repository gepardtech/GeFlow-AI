/**
 * GeFlow AI — Restaurant Agent (AGT-021) Types (Step 15)
 *
 * Implements data structures, task contracts, and response schemas for the
 * specialized AGT-021 pilot, complying with the common Agent Contract and
 * CAT-021 (Restaurant & Dine-In) operational boundaries.
 */

export interface RestaurantRecipeIngredient {
  ingredient_id: string;
  name: string;
  quantity: number;
  uom: string;
  unit_cost: number;
  total_cost: number;
  percentage_of_cost?: number;
  shrinkage_rate_percent?: number;
  cooked_yield_uom?: string;
}

export interface RestaurantRecipeAnalysis {
  product_id: string;
  product_name: string;
  variant_name?: string;
  selling_price: number;
  recipe_status: "complete" | "incomplete" | "missing";
  ingredients: RestaurantRecipeIngredient[];
  total_recipe_cost: number;
  food_cost_percentage: number;
  gross_profit: number;
  gross_margin_percent: number;
  highest_cost_ingredient?: {
    name: string;
    total_cost: number;
    percentage: number;
  };
  meat_shrinkage_applied?: {
    raw_weight_kg: number;
    shrinkage_percent: number;
    cooked_weight_kg: number;
    effective_cost_per_cooked_kg: number;
  };
  excluded_costs: string[]; // ["labor", "rent", "commercial_gas", "electricity", "tableware_breakage"]
  profit_type: "gross_profit"; // Strict accounting distinction from net operating profit
  notes?: string;
}

export interface RestaurantMeatShrinkageAudit {
  ingredient_name: string;
  raw_weight: number;
  raw_cost: number;
  shrinkage_rate_percent: number;
  cooked_yield_weight: number;
  effective_cooked_cost_per_unit: number;
  shrinkage_cost_impact: number;
}

export interface RestaurantMenuItem {
  id: string;
  name: string;
  category_name?: string;
  retail_price: number;
  purchase_cost: number;
  stock_units: number;
  status: string;
  food_category: "mains" | "appetizers" | "desserts" | "beverages" | "sides" | "general";
  has_variants: boolean;
  variants_count?: number;
  variants_preview?: string[];
  uom?: string;
}

export interface RestaurantVariantPricing {
  variant_id: string;
  name: string;
  sku: string;
  retail_price: number;
  purchase_cost?: number;
  stock_units: number;
  attributes: Record<string, string>;
  active: boolean;
}

export interface RestaurantTableStatus {
  supported: boolean;
  status: "configured" | "pending_layout_setup" | "unsupported";
  total_tables: number;
  occupied_tables: number;
  available_tables: number;
  active_dine_in_orders: number;
  tables_summary: Array<{
    table_number: string | number;
    status: "occupied" | "available" | "reserved";
    guest_count?: number;
    current_order_id?: string;
    order_total?: number;
  }>;
  message: string;
}

export interface RestaurantStockAuditItem {
  product_id: string;
  name: string;
  stock_units: number;
  min_stock_alert: number;
  uom: string;
  status: "in_stock" | "low_stock" | "out_of_stock";
  is_ingredient: boolean;
  is_perishable: boolean;
  affected_menu_items?: string[];
}

export interface RestaurantSalesPerformance {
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
  order_type_breakdown: {
    dine_in_revenue: number;
    dine_in_orders: number;
    takeaway_revenue: number;
    takeaway_orders: number;
    delivery_revenue: number;
    delivery_orders: number;
  };
  total_period_revenue: number;
  total_transactions: number;
  average_order_value: number;
  timeframe: string;
}

export interface RestaurantServingCapacity {
  maxCapacity: number;
  limitingIngredient: string;
  ingredientCapacities: Array<{
    ingredient: string;
    availableStock: number;
    uom: string;
    requiredPerUnit: number;
    capacity: number;
  }>;
}

export interface RestaurantRecommendation {
  type:
    | "food_cost_alert"
    | "low_stock_reorder"
    | "slow_mover_promotion"
    | "portion_shrinkage_optimization"
    | "margin_warning";
  title: string;
  detail: string;
  action_suggestion: string;
  priority: "high" | "medium" | "low";
  requires_authorization: boolean;
}

export interface RestaurantAgentResponsePayload {
  execution_id: string;
  agent_id: "AGT-021";
  agent_name: "Restaurant Agent";
  primary_category_id: "CAT-021";
  configuration_version: string;
  contract_version: string;
  task_type: string;
  response_status: "success" | "warning" | "error" | "awaiting_approval";
  response_message: string;
  structured_data?: {
    menu_items?: RestaurantMenuItem[];
    recipe_analysis?: RestaurantRecipeAnalysis;
    variants?: RestaurantVariantPricing[];
    table_status?: RestaurantTableStatus;
    shrinkage_audit?: RestaurantMeatShrinkageAudit;
    production_capacity?: RestaurantServingCapacity;
    stock_audit?: {
      low_stock_ingredients: RestaurantStockAuditItem[];
      adequate_ingredients: RestaurantStockAuditItem[];
      perishables: RestaurantStockAuditItem[];
      affected_menu_items: string[];
      summary: {
        total_items_checked: number;
        low_stock_count: number;
        out_of_stock_count: number;
      };
    };
    sales_performance?: RestaurantSalesPerformance;
    supplier_comparison?: {
      lowestSupplier: string;
      lowestPrice: number;
      highestSupplier: string;
      highestPrice: number;
      priceDifferencePerUnit: number;
      totalDifference: number;
      quotes: any[];
    };
    recommendations?: RestaurantRecommendation[];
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

export interface RestaurantChatRequest {
  business_id: string;
  query: string;
  task_type?: string;
  language?: string;
  mode?: "analyst" | "knowledge";
  conversation_history?: Array<{ role: string; content: string }>;
  date_range?: { from?: string; to?: string };
  product_id?: string;
  variant_name?: string;
  timeframe?: "today" | "this_week" | "this_month" | "all_time";
  target_margin?: number;
  correlation_id?: string;
}

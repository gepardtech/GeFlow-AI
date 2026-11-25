/**
 * GeFlow AI — Single Authoritative Mobile Navigation Registry & Validator
 *
 * Strictly maps to real verified routes, modules, roles, plans, and approved UI actions
 * discovered from src/App.tsx, src/lib/panelNav.ts, src/hooks/useStaffRole.ts, and
 * src/components/UserPanelGate.tsx.
 *
 * Security: Arbitrary administrator-entered URLs, external links, or executable code
 * strings are never permitted. Every item must resolve to an approved registry entry.
 */

export type MobileNavScope = "user" | "admin";
export type MobileNavPosition = "bottom" | "top";
export type MobileNavItemType = "route" | "action";

export const APPROVED_MOBILE_NAV_ICONS = [
  "Home",
  "LayoutDashboard",
  "Package",
  "Plus",
  "ShoppingCart",
  "ScanLine",
  "ShoppingBag",
  "BarChart3",
  "FileText",
  "Sparkles",
  "Bot",
  "Users",
  "Building2",
  "CreditCard",
  "Gift",
  "Settings",
  "SlidersHorizontal",
  "Bell",
  "Menu",
  "LifeBuoy",
  "Wallet",
  "TriangleAlert",
  "AlertCircle",
  "Undo2",
  "Megaphone",
  "Tag",
  "ScrollText",
  "Eye",
  "Activity",
  "User",
] as const;

export type ApprovedMobileNavIcon = (typeof APPROVED_MOBILE_NAV_ICONS)[number];

export const APPROVED_MOBILE_NAV_ICON_SET = new Set<string>(APPROVED_MOBILE_NAV_ICONS);

export const KNOWN_STAFF_ROLES = ["owner", "admin", "manager", "cashier", "inventory"] as const;
export type KnownStaffRole = (typeof KNOWN_STAFF_ROLES)[number];

export interface RegistryNavCatalogItem {
  catalogId: string;
  scope: MobileNavScope;
  type: MobileNavItemType;
  defaultLabel: string;
  defaultIcon: ApprovedMobileNavIcon;
  route: string | null;
  actionId: string | null;
  module?: string;
  minPlan?: "free" | "standard" | "premium" | "lifetime";
  allowedRoles?: KnownStaffRole[];
  description: string;
  supportsCenterAccent?: boolean;
}

export interface RegistryQuickActionItem {
  actionId: string;
  scope: MobileNavScope;
  defaultLabel: string;
  defaultIcon: ApprovedMobileNavIcon;
  route: string;
  module?: string;
  minPlan?: "free" | "standard" | "premium" | "lifetime";
  allowedRoles?: KnownStaffRole[];
  description: string;
}

export interface MobileNavItemConfig {
  id: string;
  catalog_id: string;
  label: string;
  icon: ApprovedMobileNavIcon;
  type: MobileNavItemType;
  route: string | null;
  action_id: string | null;
  order: number;
  enabled: boolean;
  allowed_roles: KnownStaffRole[];
  allowed_categories: string[];
  required_permissions: string[];
  is_center_prominent?: boolean;
}

export interface MobileQuickActionConfig {
  id: string;
  action_id: string;
  label: string;
  icon: ApprovedMobileNavIcon;
  route: string;
  order: number;
  enabled: boolean;
  allowed_roles: KnownStaffRole[];
  allowed_categories: string[];
}

export interface MobileNavigationScopeConfig {
  id: string;
  scope: MobileNavScope;
  enabled: boolean;
  navigation_position: MobileNavPosition;
  max_items: number;
  navigation_items: MobileNavItemConfig[];
  quick_add_enabled: boolean;
  quick_actions: MobileQuickActionConfig[];
  configuration_version: number;
  status: "active";
  created_at: string;
  updated_at: string;
  updated_by: string | null;
  updated_by_email: string | null;
}

export interface MobileNavigationAuditRecord {
  id: string;
  scope: MobileNavScope;
  action: "update" | "reset";
  configuration_version: number;
  actor_id: string;
  actor_email: string | null;
  actor_role: string | null;
  summary: string;
  created_at: string;
}

/**
 * Approved User Panel Navigation Catalog (only real verified routes & actions)
 */
export const USER_MOBILE_NAV_REGISTRY: RegistryNavCatalogItem[] = [
  {
    catalogId: "user_home",
    scope: "user",
    type: "route",
    defaultLabel: "Home",
    defaultIcon: "Home",
    route: "/dashboard",
    actionId: null,
    module: "dashboard",
    allowedRoles: ["owner", "admin", "manager"],
    description: "Main GeFlow AI User Dashboard overview",
  },
  {
    catalogId: "user_products",
    scope: "user",
    type: "route",
    defaultLabel: "Products",
    defaultIcon: "Package",
    route: "/dashboard/inventory",
    actionId: null,
    module: "inventory",
    allowedRoles: ["owner", "admin", "manager", "inventory"],
    description: "Product catalog and inventory management",
  },
  {
    catalogId: "user_quick_add",
    scope: "user",
    type: "action",
    defaultLabel: "Quick Add",
    defaultIcon: "Plus",
    route: null,
    actionId: "quick_add",
    supportsCenterAccent: true,
    description: "Contextual Quick Actions menu for authorized workflows",
  },
  {
    catalogId: "user_pos",
    scope: "user",
    type: "route",
    defaultLabel: "POS",
    defaultIcon: "ShoppingCart",
    route: "/dashboard/pos",
    actionId: null,
    module: "pos",
    allowedRoles: ["owner", "admin", "manager", "cashier"],
    description: "Point of Sale terminal and order checkout",
  },
  {
    catalogId: "user_scan",
    scope: "user",
    type: "action",
    defaultLabel: "Scan",
    defaultIcon: "ScanLine",
    route: null,
    actionId: "open_scan",
    module: "inventory",
    allowedRoles: ["owner", "admin", "manager", "cashier", "inventory"],
    description: "On-demand mobile camera barcode/QR product lookup with manual fallback",
  },
  {
    catalogId: "user_purchases",
    scope: "user",
    type: "route",
    defaultLabel: "Purchases",
    defaultIcon: "ShoppingBag",
    route: "/dashboard/purchases",
    actionId: null,
    module: "purchases",
    minPlan: "standard",
    allowedRoles: ["owner", "admin", "manager", "inventory"],
    description: "Supplier stock-in and purchase ledger",
  },
  {
    catalogId: "user_customers",
    scope: "user",
    type: "route",
    defaultLabel: "Customers",
    defaultIcon: "Wallet",
    route: "/dashboard/customer-credits",
    actionId: null,
    module: "pos",
    allowedRoles: ["owner", "admin"],
    description: "Customer credit and deposit accounts",
  },
  {
    catalogId: "user_returns",
    scope: "user",
    type: "route",
    defaultLabel: "Returns",
    defaultIcon: "Undo2",
    route: "/dashboard/returns",
    actionId: null,
    module: "pos",
    minPlan: "standard",
    allowedRoles: ["owner", "admin", "manager", "cashier", "inventory"],
    description: "Returns and refunds management",
  },
  {
    catalogId: "user_reports",
    scope: "user",
    type: "route",
    defaultLabel: "Reports",
    defaultIcon: "FileText",
    route: "/dashboard/reports",
    actionId: null,
    module: "reports",
    minPlan: "standard",
    allowedRoles: ["owner", "admin", "manager", "cashier"],
    description: "Financial and operational reports",
  },
  {
    catalogId: "user_analytics",
    scope: "user",
    type: "route",
    defaultLabel: "Analytics",
    defaultIcon: "BarChart3",
    route: "/dashboard/analytics",
    actionId: null,
    module: "analytics",
    minPlan: "premium",
    allowedRoles: ["owner", "admin", "manager"],
    description: "Business intelligence and revenue analytics",
  },
  {
    catalogId: "user_low_stock",
    scope: "user",
    type: "route",
    defaultLabel: "Low Stock",
    defaultIcon: "TriangleAlert",
    route: "/dashboard/low-stock",
    actionId: null,
    module: "inventory",
    allowedRoles: ["owner", "admin", "manager", "inventory"],
    description: "Products approaching stock threshold",
  },
  {
    catalogId: "user_ai_assistant",
    scope: "user",
    type: "action",
    defaultLabel: "AI Copilot",
    defaultIcon: "Sparkles",
    route: null,
    actionId: "open_ai_assistant",
    description: "Open Maryam AI Assistant copilot",
  },
  {
    catalogId: "user_referrals",
    scope: "user",
    type: "route",
    defaultLabel: "Referrals",
    defaultIcon: "Gift",
    route: "/dashboard/referrals",
    actionId: null,
    module: "referrals",
    allowedRoles: ["owner", "admin"],
    description: "Referral program dashboard and commissions",
  },
  {
    catalogId: "user_subscription",
    scope: "user",
    type: "route",
    defaultLabel: "Billing",
    defaultIcon: "CreditCard",
    route: "/dashboard/subscription",
    actionId: null,
    module: "subscription",
    allowedRoles: ["owner", "admin"],
    description: "Plan subscription and billing management",
  },
  {
    catalogId: "user_settings",
    scope: "user",
    type: "route",
    defaultLabel: "Settings",
    defaultIcon: "Settings",
    route: "/dashboard/settings",
    actionId: null,
    module: "settings",
    allowedRoles: ["owner", "admin"],
    description: "Workspace and store settings",
  },
  {
    catalogId: "user_menu",
    scope: "user",
    type: "action",
    defaultLabel: "Menu",
    defaultIcon: "Menu",
    route: null,
    actionId: "open_menu",
    description: "Open the complete User Panel navigation drawer",
  },
];

/**
 * Approved User Quick Add Actions
 */
export const USER_QUICK_ADD_REGISTRY: RegistryQuickActionItem[] = [
  {
    actionId: "add_product",
    scope: "user",
    defaultLabel: "Add Product",
    defaultIcon: "Package",
    route: "/dashboard/inventory?quickAction=add-product",
    module: "inventory",
    allowedRoles: ["owner", "admin", "manager", "inventory"],
    description: "Open the existing Add Product dialog in Inventory",
  },
  {
    actionId: "create_pos_order",
    scope: "user",
    defaultLabel: "Create POS Order",
    defaultIcon: "ShoppingCart",
    route: "/dashboard/pos",
    module: "pos",
    allowedRoles: ["owner", "admin", "manager", "cashier"],
    description: "Start a new sale in the existing POS terminal",
  },
  {
    actionId: "add_purchase",
    scope: "user",
    defaultLabel: "Add Purchase",
    defaultIcon: "ShoppingBag",
    route: "/dashboard/purchases?quickAction=add-purchase",
    module: "purchases",
    minPlan: "standard",
    allowedRoles: ["owner", "admin", "manager", "inventory"],
    description: "Open the existing Purchase stock-in dialog",
  },
  {
    actionId: "add_customer",
    scope: "user",
    defaultLabel: "Add Customer",
    defaultIcon: "Users",
    route: "/dashboard/customer-credits?quickAction=add-customer",
    module: "pos",
    allowedRoles: ["owner", "admin"],
    description: "Open the existing Add Customer / Credit account dialog",
  },
  {
    actionId: "add_supplier",
    scope: "user",
    defaultLabel: "Add Supplier",
    defaultIcon: "Building2",
    route: "/dashboard/purchases?quickAction=add-purchase",
    module: "purchases",
    minPlan: "standard",
    allowedRoles: ["owner", "admin", "manager", "inventory"],
    description: "Record incoming supplier delivery in Purchases",
  },
  {
    actionId: "stock_adjustment",
    scope: "user",
    defaultLabel: "Stock Adjustment",
    defaultIcon: "SlidersHorizontal",
    route: "/dashboard/inventory?quickAction=stock-adjust",
    module: "inventory",
    allowedRoles: ["owner", "admin", "manager", "inventory"],
    description: "Open the existing Restock / Stock Adjustment workflow",
  },
];

/**
 * Approved Admin Panel Navigation Catalog (strictly admin routes & actions)
 */
export const ADMIN_MOBILE_NAV_REGISTRY: RegistryNavCatalogItem[] = [
  {
    catalogId: "admin_overview",
    scope: "admin",
    type: "route",
    defaultLabel: "Overview",
    defaultIcon: "Activity",
    route: "/admin",
    actionId: null,
    description: "Admin platform overview dashboard",
  },
  {
    catalogId: "admin_users",
    scope: "admin",
    type: "route",
    defaultLabel: "Users",
    defaultIcon: "Users",
    route: "/admin/users",
    actionId: null,
    description: "Platform user directory",
  },
  {
    catalogId: "admin_agents",
    scope: "admin",
    type: "route",
    defaultLabel: "Agents",
    defaultIcon: "Bot",
    route: "/admin/agents/overview",
    actionId: null,
    description: "29 AI Agents management overview",
  },
  {
    catalogId: "admin_quick_actions",
    scope: "admin",
    type: "action",
    defaultLabel: "Quick",
    defaultIcon: "Plus",
    route: null,
    actionId: "admin_quick_actions",
    supportsCenterAccent: true,
    description: "Admin Quick Actions menu",
  },
  {
    catalogId: "admin_menu",
    scope: "admin",
    type: "action",
    defaultLabel: "Menu",
    defaultIcon: "Menu",
    route: null,
    actionId: "open_menu",
    description: "Open the complete Admin Panel navigation drawer",
  },
  {
    catalogId: "admin_businesses",
    scope: "admin",
    type: "route",
    defaultLabel: "Businesses",
    defaultIcon: "Building2",
    route: "/admin/businesses",
    actionId: null,
    description: "Platform business organizations",
  },
  {
    catalogId: "admin_billing",
    scope: "admin",
    type: "route",
    defaultLabel: "Billing",
    defaultIcon: "CreditCard",
    route: "/admin/billing/subscriptions",
    actionId: null,
    description: "Subscriptions and platform billing",
  },
  {
    catalogId: "admin_payments",
    scope: "admin",
    type: "route",
    defaultLabel: "Payments",
    defaultIcon: "Wallet",
    route: "/admin/payments",
    actionId: null,
    description: "Payment gateways and transactions",
  },
  {
    catalogId: "admin_referrals",
    scope: "admin",
    type: "route",
    defaultLabel: "Referrals",
    defaultIcon: "Gift",
    route: "/admin/referrals/overview",
    actionId: null,
    description: "Platform referral management",
  },
  {
    catalogId: "admin_notifications",
    scope: "admin",
    type: "route",
    defaultLabel: "Alerts",
    defaultIcon: "Bell",
    route: "/admin/notifications",
    actionId: null,
    description: "Platform notifications and announcements",
  },
  {
    catalogId: "admin_logs",
    scope: "admin",
    type: "route",
    defaultLabel: "Logs",
    defaultIcon: "ScrollText",
    route: "/admin/logs",
    actionId: null,
    description: "System and security audit logs",
  },
  {
    catalogId: "admin_analytics",
    scope: "admin",
    type: "route",
    defaultLabel: "Analytics",
    defaultIcon: "BarChart3",
    route: "/admin/analytics",
    actionId: null,
    description: "Platform analytics",
  },
  {
    catalogId: "admin_support",
    scope: "admin",
    type: "route",
    defaultLabel: "Support",
    defaultIcon: "LifeBuoy",
    route: "/admin/support",
    actionId: null,
    description: "Support tickets and contact requests",
  },
  {
    catalogId: "admin_settings",
    scope: "admin",
    type: "route",
    defaultLabel: "Settings",
    defaultIcon: "Settings",
    route: "/admin/settings",
    actionId: null,
    description: "System platform settings",
  },
  {
    catalogId: "admin_mobile_nav",
    scope: "admin",
    type: "route",
    defaultLabel: "Mobile Nav",
    defaultIcon: "SlidersHorizontal",
    route: "/admin/settings/mobile-navigation",
    actionId: null,
    description: "Mobile Navigation Management",
  },
];

export const ADMIN_QUICK_ACTIONS_REGISTRY: RegistryQuickActionItem[] = [
  {
    actionId: "admin_go_users",
    scope: "admin",
    defaultLabel: "Manage Users",
    defaultIcon: "Users",
    route: "/admin/users",
    description: "Open Admin User Directory",
  },
  {
    actionId: "admin_go_agents",
    scope: "admin",
    defaultLabel: "AI Agents",
    defaultIcon: "Bot",
    route: "/admin/agents/overview",
    description: "Open AI Agent Management",
  },
  {
    actionId: "admin_go_notifications",
    scope: "admin",
    defaultLabel: "Notifications",
    defaultIcon: "Bell",
    route: "/admin/notifications",
    description: "Open Admin Notifications",
  },
  {
    actionId: "admin_go_payments",
    scope: "admin",
    defaultLabel: "Payments",
    defaultIcon: "Wallet",
    route: "/admin/payments",
    description: "Open Payment Management",
  },
  {
    actionId: "admin_go_subscriptions",
    scope: "admin",
    defaultLabel: "Subscriptions",
    defaultIcon: "CreditCard",
    route: "/admin/billing/subscriptions",
    description: "Open Subscription Management",
  },
  {
    actionId: "admin_go_mobile_nav",
    scope: "admin",
    defaultLabel: "Mobile Nav Settings",
    defaultIcon: "SlidersHorizontal",
    route: "/admin/settings/mobile-navigation",
    description: "Configure User and Admin mobile navigation",
  },
];

export function getRegistryForScope(scope: MobileNavScope): RegistryNavCatalogItem[] {
  return scope === "admin" ? ADMIN_MOBILE_NAV_REGISTRY : USER_MOBILE_NAV_REGISTRY;
}

export function getQuickActionsRegistryForScope(scope: MobileNavScope): RegistryQuickActionItem[] {
  return scope === "admin" ? ADMIN_QUICK_ACTIONS_REGISTRY : USER_QUICK_ADD_REGISTRY;
}

export function buildDefaultMobileNavConfig(scope: MobileNavScope): MobileNavigationScopeConfig {
  const now = new Date().toISOString();
  if (scope === "admin") {
    const defaults: Array<{ catalogId: string; label?: string; center?: boolean }> = [
      { catalogId: "admin_overview", label: "Overview" },
      { catalogId: "admin_users", label: "Users" },
      { catalogId: "admin_agents", label: "Agents" },
      { catalogId: "admin_quick_actions", label: "Quick", center: true },
      { catalogId: "admin_menu", label: "Menu" },
    ];
    return {
      id: "mobnav-admin-default",
      scope: "admin",
      enabled: true,
      navigation_position: "bottom",
      max_items: 5,
      navigation_items: defaults.map((d, idx) => {
        const entry = ADMIN_MOBILE_NAV_REGISTRY.find((r) => r.catalogId === d.catalogId)!;
        return {
          id: `item-${entry.catalogId}`,
          catalog_id: entry.catalogId,
          label: d.label || entry.defaultLabel,
          icon: entry.defaultIcon,
          type: entry.type,
          route: entry.route,
          action_id: entry.actionId,
          order: idx,
          enabled: true,
          allowed_roles: entry.allowedRoles ? [...entry.allowedRoles] : [],
          allowed_categories: [],
          required_permissions: [],
          is_center_prominent: Boolean(d.center || entry.supportsCenterAccent),
        };
      }),
      quick_add_enabled: true,
      quick_actions: ADMIN_QUICK_ACTIONS_REGISTRY.map((qa, idx) => ({
        id: `qa-${qa.actionId}`,
        action_id: qa.actionId,
        label: qa.defaultLabel,
        icon: qa.defaultIcon,
        route: qa.route,
        order: idx,
        enabled: true,
        allowed_roles: qa.allowedRoles ? [...qa.allowedRoles] : [],
        allowed_categories: [],
      })),
      configuration_version: 1,
      status: "active",
      created_at: now,
      updated_at: now,
      updated_by: null,
      updated_by_email: null,
    };
  }

  const userDefaults: Array<{ catalogId: string; label?: string; center?: boolean }> = [
    { catalogId: "user_home", label: "Home" },
    { catalogId: "user_products", label: "Products" },
    { catalogId: "user_quick_add", label: "Quick Add", center: true },
    { catalogId: "user_pos", label: "POS" },
    { catalogId: "user_scan", label: "Scan" },
  ];

  return {
    id: "mobnav-user-default",
    scope: "user",
    enabled: true,
    navigation_position: "bottom",
    max_items: 5,
    navigation_items: userDefaults.map((d, idx) => {
      const entry = USER_MOBILE_NAV_REGISTRY.find((r) => r.catalogId === d.catalogId)!;
      return {
        id: `item-${entry.catalogId}`,
        catalog_id: entry.catalogId,
        label: d.label || entry.defaultLabel,
        icon: entry.defaultIcon,
        type: entry.type,
        route: entry.route,
        action_id: entry.actionId,
        order: idx,
        enabled: true,
        allowed_roles: entry.allowedRoles ? [...entry.allowedRoles] : [],
        allowed_categories: [],
        required_permissions: [],
        is_center_prominent: Boolean(d.center || entry.supportsCenterAccent),
      };
    }),
    quick_add_enabled: true,
    quick_actions: USER_QUICK_ADD_REGISTRY.map((qa, idx) => ({
      id: `qa-${qa.actionId}`,
      action_id: qa.actionId,
      label: qa.defaultLabel,
      icon: qa.defaultIcon,
      route: qa.route,
      order: idx,
      enabled: true,
      allowed_roles: qa.allowedRoles ? [...qa.allowedRoles] : [],
      allowed_categories: [],
    })),
    configuration_version: 1,
    status: "active",
    created_at: now,
    updated_at: now,
    updated_by: null,
    updated_by_email: null,
  };
}

const UNSAFE_PATTERN = /(<script|javascript:|vbscript:|data:text\/html|on\w+\s*=|https?:\/\/)/i;

function sanitizeText(input: unknown, maxLen: number): string {
  const s = typeof input === "string" ? input.trim() : "";
  return s.slice(0, maxLen);
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
  sanitized?: {
    enabled: boolean;
    navigation_position: MobileNavPosition;
    max_items: number;
    navigation_items: MobileNavItemConfig[];
    quick_add_enabled: boolean;
    quick_actions: MobileQuickActionConfig[];
  };
}

/**
 * Authoritative configuration validator used on both backend API writes and client preview/validation.
 * Rejects unapproved routes, cross-scope items, unsupported actions, invalid icons, arbitrary URLs/JS,
 * and configurations exceeding the maximum primary navigation item limit (5).
 */
export function validateMobileNavigationConfigPayload(
  scope: MobileNavScope,
  rawPayload: any
): ValidationResult {
  const errors: string[] = [];
  if (scope !== "user" && scope !== "admin") {
    return { valid: false, errors: ["Invalid navigation scope."] };
  }
  if (!rawPayload || typeof rawPayload !== "object") {
    return { valid: false, errors: ["Configuration payload must be an object."] };
  }

  const enabled = typeof rawPayload.enabled === "boolean" ? rawPayload.enabled : true;
  const pos = rawPayload.navigation_position;
  if (pos !== "bottom" && pos !== "top") {
    errors.push("navigation_position must be either 'bottom' or 'top'.");
  }

  const maxItemsRaw = rawPayload.max_items ?? 5;
  const maxItems = Number(maxItemsRaw);
  if (!Number.isInteger(maxItems) || maxItems < 1 || maxItems > 5) {
    errors.push("max_items must be an integer between 1 and 5.");
  }

  const rawItems = rawPayload.navigation_items;
  if (!Array.isArray(rawItems)) {
    errors.push("navigation_items must be an array.");
  }

  const registry = getRegistryForScope(scope);
  const registryByCatalogId = new Map(registry.map((r) => [r.catalogId, r]));
  const seenCatalogIds = new Set<string>();
  const sanitizedItems: MobileNavItemConfig[] = [];

  if (Array.isArray(rawItems)) {
    const sortedInput = [...rawItems].sort((a, b) => Number(a?.order ?? 0) - Number(b?.order ?? 0));
    sortedInput.forEach((item, idx) => {
      if (!item || typeof item !== "object") {
        errors.push(`Navigation item at index ${idx} is invalid.`);
        return;
      }

      const catalogId = sanitizeText(item.catalog_id, 64);
      const regEntry = registryByCatalogId.get(catalogId);
      if (!regEntry) {
        errors.push(`Navigation item '${catalogId || idx}' is not in the approved ${scope} registry.`);
        return;
      }

      if (seenCatalogIds.has(catalogId)) {
        errors.push(`Duplicate navigation item '${catalogId}' is not permitted.`);
        return;
      }
      seenCatalogIds.add(catalogId);

      // Verify caller didn't attempt to inject an arbitrary or mismatched route/action
      if (item.route !== undefined && item.route !== null && item.route !== regEntry.route) {
        errors.push(`Arbitrary or mismatched route '${String(item.route)}' is rejected for '${catalogId}'.`);
        return;
      }
      if (item.action_id !== undefined && item.action_id !== null && item.action_id !== regEntry.actionId) {
        errors.push(`Unregistered action '${String(item.action_id)}' is rejected for '${catalogId}'.`);
        return;
      }
      if (item.type !== undefined && item.type !== regEntry.type) {
        errors.push(`Invalid item type '${String(item.type)}' for '${catalogId}'.`);
        return;
      }

      const labelRaw = typeof item.label === "string" ? item.label : regEntry.defaultLabel;
      if (UNSAFE_PATTERN.test(labelRaw)) {
        errors.push(`Navigation label for '${catalogId}' contains disallowed URL or script syntax.`);
        return;
      }
      const label = sanitizeText(labelRaw, 24) || regEntry.defaultLabel;

      const iconKey = sanitizeText(item.icon || regEntry.defaultIcon, 40);
      if (!APPROVED_MOBILE_NAV_ICON_SET.has(iconKey)) {
        errors.push(`Unsupported icon '${iconKey}' for '${catalogId}'.`);
        return;
      }

      const allowedRoles = Array.isArray(item.allowed_roles)
        ? item.allowed_roles.filter((r: any): r is KnownStaffRole =>
            (KNOWN_STAFF_ROLES as readonly string[]).includes(String(r))
          )
        : regEntry.allowedRoles
          ? [...regEntry.allowedRoles]
          : [];

      const allowedCategories = Array.isArray(item.allowed_categories)
        ? item.allowed_categories
            .map((c: any) => sanitizeText(String(c), 64))
            .filter((c: string) => c && !UNSAFE_PATTERN.test(c))
            .slice(0, 30)
        : [];

      sanitizedItems.push({
        id: sanitizeText(item.id, 64) || `item-${catalogId}`,
        catalog_id: catalogId,
        label,
        icon: iconKey as ApprovedMobileNavIcon,
        type: regEntry.type,
        route: regEntry.route,
        action_id: regEntry.actionId,
        order: sanitizedItems.length,
        enabled: typeof item.enabled === "boolean" ? item.enabled : true,
        allowed_roles: allowedRoles,
        allowed_categories: allowedCategories,
        required_permissions: regEntry.module ? [regEntry.module] : [],
        is_center_prominent: Boolean(item.is_center_prominent ?? regEntry.supportsCenterAccent),
      });
    });
  }

  const enabledItems = sanitizedItems.filter((i) => i.enabled);
  const effectiveMax = Number.isInteger(maxItems) && maxItems >= 1 && maxItems <= 5 ? maxItems : 5;
  if (enabledItems.length > effectiveMax) {
    errors.push(
      `Primary mobile navigation allows at most ${effectiveMax} enabled items (received ${enabledItems.length}).`
    );
  }
  if (enabled && enabledItems.length === 0) {
    errors.push("At least one primary navigation item must remain enabled when mobile navigation is active.");
  }

  const quickAddEnabled =
    typeof rawPayload.quick_add_enabled === "boolean" ? rawPayload.quick_add_enabled : true;

  const qaRegistry = getQuickActionsRegistryForScope(scope);
  const qaMap = new Map(qaRegistry.map((q) => [q.actionId, q]));
  const seenQa = new Set<string>();
  const sanitizedQuickActions: MobileQuickActionConfig[] = [];

  if (Array.isArray(rawPayload.quick_actions)) {
    const sortedQa = [...rawPayload.quick_actions].sort(
      (a, b) => Number(a?.order ?? 0) - Number(b?.order ?? 0)
    );
    sortedQa.forEach((qa, idx) => {
      if (!qa || typeof qa !== "object") {
        errors.push(`Quick action at index ${idx} is invalid.`);
        return;
      }
      const actionId = sanitizeText(qa.action_id, 64);
      const regQa = qaMap.get(actionId);
      if (!regQa) {
        errors.push(`Quick action '${actionId || idx}' is not registered for ${scope}.`);
        return;
      }
      if (seenQa.has(actionId)) return;
      seenQa.add(actionId);

      if (qa.route !== undefined && qa.route !== regQa.route) {
        errors.push(`Quick action '${actionId}' cannot override registered route '${regQa.route}'.`);
        return;
      }

      const labelRaw = typeof qa.label === "string" ? qa.label : regQa.defaultLabel;
      if (UNSAFE_PATTERN.test(labelRaw)) {
        errors.push(`Quick action label for '${actionId}' contains disallowed script/URL content.`);
        return;
      }
      const label = sanitizeText(labelRaw, 32) || regQa.defaultLabel;

      const iconKey = sanitizeText(qa.icon || regQa.defaultIcon, 40);
      if (!APPROVED_MOBILE_NAV_ICON_SET.has(iconKey)) {
        errors.push(`Unsupported quick action icon '${iconKey}'.`);
        return;
      }

      const allowedRoles = Array.isArray(qa.allowed_roles)
        ? qa.allowed_roles.filter((r: any): r is KnownStaffRole =>
            (KNOWN_STAFF_ROLES as readonly string[]).includes(String(r))
          )
        : regQa.allowedRoles
          ? [...regQa.allowedRoles]
          : [];

      const allowedCategories = Array.isArray(qa.allowed_categories)
        ? qa.allowed_categories
            .map((c: any) => sanitizeText(String(c), 64))
            .filter((c: string) => c && !UNSAFE_PATTERN.test(c))
            .slice(0, 30)
        : [];

      sanitizedQuickActions.push({
        id: sanitizeText(qa.id, 64) || `qa-${actionId}`,
        action_id: actionId,
        label,
        icon: iconKey as ApprovedMobileNavIcon,
        route: regQa.route,
        order: sanitizedQuickActions.length,
        enabled: typeof qa.enabled === "boolean" ? qa.enabled : true,
        allowed_roles: allowedRoles,
        allowed_categories: allowedCategories,
      });
    });
  } else {
    // Keep defaults if quick_actions omitted
    sanitizedQuickActions.push(...buildDefaultMobileNavConfig(scope).quick_actions);
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    sanitized: {
      enabled,
      navigation_position: pos,
      max_items: effectiveMax,
      navigation_items: sanitizedItems,
      quick_add_enabled: quickAddEnabled,
      quick_actions: sanitizedQuickActions,
    },
  };
}

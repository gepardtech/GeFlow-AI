import {
  Activity, Users, Building2, Tag, Package, CreditCard, Eye, BarChart3, Wallet,
  LifeBuoy, Settings, LayoutDashboard, AlertCircle, ShoppingCart, ShoppingBag,
  FileText, Settings as SettingsIcon, Repeat, DollarSign, Receipt, Undo2,
  SlidersHorizontal, Megaphone, TriangleAlert, Bell, ScrollText, GitBranch, Mail,
  User, Gift, Bot,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { PlanId } from "@/hooks/usePlan";

export interface NavChild { label: string; to: string; }
export interface NavItem {
  label: string;
  to: string;
  icon: LucideIcon;
  children?: NavChild[];
  /** Plans allowed to access this item. Undefined = all plans. */
  plans?: PlanId[];
  /** Business-category module id required to see this item. Undefined = always visible. */
  module?: string;
}

export const ADMIN_NAV: NavItem[] = [
  { label: "Dashboard", to: "/admin", icon: Activity },
  { label: "User Directory", to: "/admin/users", icon: Users },
  { label: "Businesses", to: "/admin/businesses", icon: Building2 },
  {
    label: "Business Categories",
    to: "/admin/business-categories",
    icon: Tag,
    children: [
      { label: "All Categories", to: "/admin/business-categories" },
      { label: "UoM", to: "/admin/business-categories/uom" },
    ],
  },
  { label: "Product Categories", to: "/admin/product-categories", icon: Package },
  {
    label: "Billing & Subs", to: "/admin/billing", icon: CreditCard,
    children: [
      { label: "Subscriptions", to: "/admin/billing/subscriptions" },
      { label: "Pricing Plans", to: "/admin/billing/pricing-plans" },
      { label: "Invoices", to: "/admin/billing/invoices" },
      { label: "Refunds", to: "/admin/billing/refunds" },
      { label: "Coupon Codes", to: "/admin/billing/coupons" },
    ],
  },
  {
    label: "Referral Management",
    to: "/admin/referrals",
    icon: Gift,
    children: [
      { label: "Overview", to: "/admin/referrals/overview" },
      { label: "Applications & Users", to: "/admin/referrals/applications-users" },
      { label: "Referrals & Commissions", to: "/admin/referrals/referrals-commissions" },
      { label: "Wallets & Withdrawals", to: "/admin/referrals/wallets-withdrawals" },
      { label: "Settings & AI Automation", to: "/admin/referrals/settings-automation" },
    ],
  },
  {
    label: "AI Agent Management",
    to: "/admin/agents",
    icon: Bot,
    children: [
      { label: "Overview", to: "/admin/agents/overview" },
      { label: "All Agents", to: "/admin/agents/directory" },
      { label: "Config & Mappings", to: "/admin/agents/configuration" },
      { label: "Executions & Audit", to: "/admin/agents/executions" },
    ],
  },
  { label: "Payment", to: "/admin/payments", icon: Wallet },
  { label: "Feature Control", to: "/admin/features", icon: Eye },
  { label: "Plan Limits", to: "/admin/plan-limits", icon: SlidersHorizontal },
  { label: "Logs", to: "/admin/logs", icon: ScrollText },
  { label: "Analytics", to: "/admin/analytics", icon: BarChart3 },
  { label: "Notifications", to: "/admin/notifications", icon: Bell },
  { label: "Newsletter", to: "/admin/newsletter", icon: Mail },
  { label: "Support", to: "/admin/support", icon: LifeBuoy },
  {
    label: "Settings",
    to: "/admin/settings",
    icon: Settings,
    children: [
      { label: "System Settings", to: "/admin/settings" },
      { label: "Mobile Navigation", to: "/admin/settings/mobile-navigation" },
    ],
  },
  { label: "Profile", to: "/admin/profile", icon: User },
];

/**
 * Core GeFlow platform & account-level modules.
 * These modules represent fundamental SaaS infrastructure (account billing, subscription management,
 * workspace settings, support, notifications, multi-business directory, dashboard) and are NEVER gated
 * by business category mappings (e.g. Pharmacy, Retail, Grocery, etc. all have full access).
 */
export const CORE_MODULE_IDS = [
  "dashboard",
  "inventory",
  "low_stock",
  "low-stock",
  "out_of_stock",
  "out-of-stock",
  "pos",
  "purchases",
  "purchase",
  "reports",
  "report",
  "analytics",
  "businesses",
  "my_businesses",
  "team",
  "team_hub",
  "team-hub",
  "subscription",
  "billing",
  "settings",
  "workspace",
  "account",
  "support",
  "announcements",
  "notifications",
  "security",
  "referrals",
  "referral",
] as const;

export type CoreModuleId = (typeof CORE_MODULE_IDS)[number];

/** Returns true if the given module is a platform-wide core module (not category-specific). */
export const isCoreModule = (moduleCode?: string | null): boolean => {
  if (!moduleCode) return true;
  const normalized = moduleCode.toLowerCase().trim();
  return (CORE_MODULE_IDS as readonly string[]).includes(normalized);
};

export const USER_NAV: NavItem[] = [
  { label: "Dashboard", to: "/dashboard", icon: LayoutDashboard, module: "dashboard" },
  { label: "Inventory", to: "/dashboard/inventory", icon: Package, module: "inventory" },
  { label: "Low Stock", to: "/dashboard/low-stock", icon: TriangleAlert, module: "inventory" },
  { label: "Out of Stock", to: "/dashboard/out-of-stock", icon: AlertCircle, module: "inventory" },
  { label: "POS", to: "/dashboard/pos", icon: ShoppingCart, module: "pos" },
  { label: "Returns & Refunds", to: "/dashboard/returns", icon: Undo2, module: "pos" },
  { label: "Customer Udhar / Credit", to: "/dashboard/customer-credits", icon: Wallet, module: "pos" },
  { label: "Purchase", to: "/dashboard/purchases", icon: ShoppingBag, module: "purchases" },
  { label: "Report", to: "/dashboard/reports", icon: FileText, module: "reports" },
  { label: "Analytics", to: "/dashboard/analytics", icon: BarChart3, module: "analytics" },
  { label: "My Businesses", to: "/dashboard/businesses", icon: Building2, module: "businesses" },
  { label: "Team Hub", to: "/dashboard/team", icon: Users, module: "team" },
  {
    label: "Referral",
    to: "/dashboard/referrals",
    icon: Gift,
    module: "referrals",
    children: [
      { label: "Referral Program", to: "/dashboard/referrals/program" },
      { label: "Referral Dashboard", to: "/dashboard/referrals/dashboard" },
      { label: "Referrals & Commissions", to: "/dashboard/referrals/referrals-commissions" },
      { label: "Wallet & Withdrawals", to: "/dashboard/referrals/wallet-withdrawals" },
    ],
  },
  { label: "Subscription", to: "/dashboard/subscription", icon: CreditCard, module: "subscription" },
  {
    label: "Announcements", to: "/dashboard/announcements", icon: Megaphone, module: "announcements",
    children: [
      { label: "All Updates", to: "/dashboard/announcements" },
      { label: "Notifications", to: "/dashboard/announcements/notifications" },
    ],
  },
  { label: "Support", to: "/dashboard/support", icon: LifeBuoy, module: "support" },
  { label: "Settings", to: "/dashboard/settings", icon: SettingsIcon, module: "settings" },
  { label: "Profile", to: "/dashboard/profile", icon: User, module: "settings" },
];

/** Returns the nav items a given plan is allowed to see. */
export const userNavForPlan = (planId?: PlanId): NavItem[] => {
  return userNavForPlanAndModules(planId);
};

/**
 * Returns nav items allowed by the user workspace, business category modules, and plan feature controls.
 */
export const userNavForPlanAndModules = (
  _planId?: PlanId,
  modules?: string[] | null,
  isFeatureEnabled: (code?: string | null) => boolean = () => true,
): NavItem[] => {
  return USER_NAV.filter((item) => {
    // Core platform modules are always available
    if (isCoreModule(item.module)) return true;

    // Check business category module assignment
    if (modules && modules.length > 0 && item.module) {
      const mod = item.module.toLowerCase();
      const hasCategoryModule = modules.some((m) => m.toLowerCase() === mod);
      if (!hasCategoryModule) return false;
    }

    // Check platform Feature Control (global active + plan tier)
    if (item.module && !isFeatureEnabled(item.module)) {
      return false;
    }

    return true;
  });
};



export const ADMIN_IDENTITY = {
  sidebarLabel: "SYSTEM ORCHESTRATION",
  identityName: "Admin Bilal",
  identityRole: "SYSTEM ADMIN",
  identityBadgeClass: "bg-rose-500/15 text-rose-500",
  initial: "A",
};

export const USER_IDENTITY = {
  sidebarLabel: "BUSINESS WORKSPACE",
  identityName: "Operator",
  identityRole: "ACCOUNT OWNER",
  identityBadgeClass: "bg-sky-400/15 text-sky-500",
  initial: "U",
};

// re-export icons used by other files if needed
export { Repeat, DollarSign, Receipt, Undo2 };

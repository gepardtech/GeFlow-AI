import { Link } from "react-router-dom";
import { Lock } from "lucide-react";
import { isPathAllowedForRole, type StaffRole } from "@/hooks/useStaffRole";
import { isCoreModule } from "@/lib/panelNav";
import {
  getRegistryForScope,
  type MobileNavigationScopeConfig,
  type MobileNavItemConfig,
  type MobileNavPosition,
  type MobileNavScope,
} from "@/shared/mobileNavigationRegistry";
import { MobileNavIcon } from "./MobileNavIcon";
import { normalizeNavPath } from "@/components/PanelLayout";

interface MobileBottomOrTopNavProps {
  scope: MobileNavScope;
  config: MobileNavigationScopeConfig;
  position: MobileNavPosition;
  pathname: string;
  staffRole?: StaffRole;
  lockedPaths?: string[];
  categoryModules?: string[] | null;
  activeBusinessCategory?: string | null;
  isFeatureEnabled?: (code?: string | null) => boolean;
  onTriggerAction: (actionId: string) => void;
  onPrefetch?: (route: string) => void;
}

export function resolveVisibleMobileNavItems(params: {
  scope: MobileNavScope;
  config: MobileNavigationScopeConfig;
  staffRole?: StaffRole;
  categoryModules?: string[] | null;
  activeBusinessCategory?: string | null;
  isFeatureEnabled?: (code?: string | null) => boolean;
}): MobileNavItemConfig[] {
  const { scope, config, staffRole, categoryModules, activeBusinessCategory, isFeatureEnabled } = params;
  if (!config?.enabled) return [];

  const registry = getRegistryForScope(scope);
  const regMap = new Map(registry.map((r) => [r.catalogId, r]));
  const maxItems = Math.min(Math.max(Number(config.max_items || 5), 1), 5);

  const filtered = [...(config.navigation_items || [])]
    .sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0))
    .filter((item) => {
      if (!item.enabled) return false;
      const regEntry = regMap.get(item.catalog_id);
      if (!regEntry) return false;

      if (item.action_id === "quick_add" && !config.quick_add_enabled) {
        return false;
      }
      if (item.action_id === "admin_quick_actions" && !config.quick_add_enabled) {
        return false;
      }

      if (scope === "user") {
        const effectiveRole: StaffRole = staffRole || "owner";
        if (
          item.allowed_roles &&
          item.allowed_roles.length > 0 &&
          effectiveRole !== "owner" &&
          effectiveRole !== "admin" &&
          !item.allowed_roles.includes(effectiveRole)
        ) {
          return false;
        }
        if (item.type === "route" && item.route && !isPathAllowedForRole(effectiveRole, item.route)) {
          return false;
        }
        if (isFeatureEnabled && regEntry.module && !isFeatureEnabled(regEntry.module)) {
          return false;
        }
        if (regEntry.module && !isCoreModule(regEntry.module)) {
          if (categoryModules && categoryModules.length > 0) {
            const hasCatMod = categoryModules.some(
              (m) => m.toLowerCase() === regEntry.module!.toLowerCase()
            );
            if (!hasCatMod) return false;
          }
        }
        if (item.allowed_categories && item.allowed_categories.length > 0 && activeBusinessCategory) {
          const cur = activeBusinessCategory.toLowerCase().trim();
          const matched = item.allowed_categories.some((c) => c.toLowerCase().trim() === cur);
          if (!matched) return false;
        }
      }

      return true;
    });

  return filtered.slice(0, maxItems);
}

export function resolveActiveMobileItemId(
  items: MobileNavItemConfig[],
  pathname: string
): string | null {
  const cur = normalizeNavPath(pathname);
  let bestId: string | null = null;
  let bestLen = -1;

  for (const item of items) {
    if (item.type !== "route" || !item.route) continue;
    const tgt = normalizeNavPath(item.route);
    if (tgt === "/dashboard" || tgt === "/admin") {
      if (cur === tgt) return item.id;
      continue;
    }
    if (cur === tgt || cur.startsWith(tgt + "/")) {
      if (tgt.length > bestLen) {
        bestLen = tgt.length;
        bestId = item.id;
      }
    }
  }
  return bestId;
}

export default function MobileBottomOrTopNav({
  scope,
  config,
  position,
  pathname,
  staffRole,
  lockedPaths = [],
  categoryModules,
  activeBusinessCategory,
  isFeatureEnabled,
  onTriggerAction,
  onPrefetch,
}: MobileBottomOrTopNavProps) {
  if (!config?.enabled || config.navigation_position !== position) {
    return null;
  }

  const visibleItems = resolveVisibleMobileNavItems({
    scope,
    config,
    staffRole,
    categoryModules,
    activeBusinessCategory,
    isFeatureEnabled,
  });

  if (visibleItems.length === 0) return null;

  const activeItemId = resolveActiveMobileItemId(visibleItems, pathname);
  const isLocked = (route: string | null) =>
    Boolean(route && lockedPaths.some((p) => route === p || route.startsWith(p + "/")));

  const wrapperClass =
    position === "bottom"
      ? "fixed bottom-0 inset-x-0 z-40 md:hidden border-t border-border/80 bg-background/95 backdrop-blur-lg pb-[env(safe-area-inset-bottom)] shadow-[0_-4px_20px_-6px_rgba(0,0,0,0.08)]"
      : "md:hidden border-b border-border/80 bg-background/95 backdrop-blur-md z-30 shrink-0";

  return (
    <nav
      aria-label={scope === "admin" ? "Admin mobile navigation" : "User mobile navigation"}
      data-testid={`mobile-nav-${scope}-${position}`}
      className={wrapperClass}
    >
      <div
        className="grid items-center px-1.5 py-1 gap-0.5 max-w-screen-sm mx-auto"
        style={{ gridTemplateColumns: `repeat(${visibleItems.length}, minmax(0, 1fr))` }}
      >
        {visibleItems.map((item) => {
          const active = activeItemId === item.id;
          const locked = isLocked(item.route);
          const isCenterProminent =
            Boolean(item.is_center_prominent) ||
            item.action_id === "quick_add" ||
            item.action_id === "admin_quick_actions";

          if (isCenterProminent && item.type === "action") {
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => item.action_id && onTriggerAction(item.action_id)}
                aria-label={item.label}
                className="min-h-[48px] min-w-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-foreground active:scale-95 transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary cursor-pointer"
              >
                <span className="h-9 w-9 rounded-2xl bg-gradient-to-br from-sky-500 to-blue-600 text-white shadow-md shadow-sky-500/25 flex items-center justify-center">
                  <MobileNavIcon icon={item.icon} className="h-5 w-5" />
                </span>
                <span className="text-[10px] font-bold leading-none truncate max-w-full text-sky-600 dark:text-sky-400">
                  {item.label}
                </span>
              </button>
            );
          }

          const content = (
            <>
              <div className="relative flex items-center justify-center">
                <MobileNavIcon
                  icon={item.icon}
                  className={`h-5 w-5 transition-colors ${
                    active ? "text-sky-600 dark:text-sky-400" : "text-muted-foreground"
                  }`}
                />
                {locked && (
                  <Lock className="h-2.5 w-2.5 text-amber-500 absolute -top-1 -right-1.5" aria-hidden="true" />
                )}
              </div>
              <span
                className={`text-[10px] leading-tight truncate max-w-full ${
                  active ? "font-bold text-sky-600 dark:text-sky-400" : "font-medium text-muted-foreground"
                }`}
              >
                {item.label}
              </span>
              {active && (
                <span
                  aria-hidden="true"
                  className="h-0.5 w-5 rounded-full bg-sky-500 mt-0.5"
                />
              )}
            </>
          );

          const baseItemClass = `min-h-[48px] min-w-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 transition-colors active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary cursor-pointer ${
            active
              ? "bg-sky-500/12 text-sky-600 dark:text-sky-400"
              : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
          }`;

          if (item.type === "action") {
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => item.action_id && onTriggerAction(item.action_id)}
                aria-label={item.label}
                className={baseItemClass}
              >
                {content}
              </button>
            );
          }

          return (
            <Link
              key={item.id}
              to={item.route || (scope === "admin" ? "/admin" : "/dashboard")}
              onMouseEnter={() => item.route && onPrefetch?.(item.route)}
              aria-current={active ? "page" : undefined}
              aria-label={locked ? `${item.label} (Upgrade required)` : item.label}
              className={baseItemClass}
            >
              {content}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

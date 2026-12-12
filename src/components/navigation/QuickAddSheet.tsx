import { useNavigate } from "react-router-dom";
import { ChevronRight, Lock } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { isPathAllowedForRole, type StaffRole } from "@/hooks/useStaffRole";
import { isCoreModule } from "@/lib/panelNav";
import {
  getQuickActionsRegistryForScope,
  type MobileNavigationScopeConfig,
  type MobileNavScope,
  type MobileQuickActionConfig,
} from "@/shared/mobileNavigationRegistry";
import { MobileNavIcon } from "./MobileNavIcon";

interface QuickAddSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scope: MobileNavScope;
  config: MobileNavigationScopeConfig;
  staffRole?: StaffRole;
  lockedPaths?: string[];
  categoryModules?: string[] | null;
  activeBusinessCategory?: string | null;
  isFeatureEnabled?: (code?: string | null) => boolean;
}

export function resolveVisibleQuickActions(params: {
  scope: MobileNavScope;
  config: MobileNavigationScopeConfig;
  staffRole?: StaffRole;
  categoryModules?: string[] | null;
  activeBusinessCategory?: string | null;
  isFeatureEnabled?: (code?: string | null) => boolean;
}): MobileQuickActionConfig[] {
  const { scope, config, staffRole, categoryModules, activeBusinessCategory, isFeatureEnabled } = params;
  if (!config?.quick_add_enabled) return [];

  const registry = getQuickActionsRegistryForScope(scope);
  const regMap = new Map(registry.map((r) => [r.actionId, r]));

  return [...(config.quick_actions || [])]
    .sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0))
    .filter((qa) => {
      if (!qa.enabled) return false;
      const regEntry = regMap.get(qa.action_id);
      if (!regEntry) return false;

      if (scope === "user") {
        const effectiveRole: StaffRole = staffRole || "owner";
        if (
          qa.allowed_roles &&
          qa.allowed_roles.length > 0 &&
          effectiveRole !== "owner" &&
          effectiveRole !== "admin" &&
          !qa.allowed_roles.includes(effectiveRole)
        ) {
          return false;
        }
        if (!isPathAllowedForRole(effectiveRole, regEntry.route)) {
          return false;
        }
        const featureCheckKey =
          qa.action_id === "add_customer" ? "customer_credits" : regEntry.module;
        if (isFeatureEnabled && featureCheckKey && !isFeatureEnabled(featureCheckKey)) {
          return false;
        }
        if (regEntry.module && !isCoreModule(regEntry.module)) {
          if (categoryModules && categoryModules.length > 0) {
            const hasMod = categoryModules.some(
              (m) => m.toLowerCase() === regEntry.module!.toLowerCase()
            );
            if (!hasMod) return false;
          }
        }
        if (qa.allowed_categories && qa.allowed_categories.length > 0 && activeBusinessCategory) {
          const cur = activeBusinessCategory.toLowerCase().trim();
          const matched = qa.allowed_categories.some((c) => c.toLowerCase().trim() === cur);
          if (!matched) return false;
        }
      }

      return true;
    });
}

export default function QuickAddSheet({
  open,
  onOpenChange,
  scope,
  config,
  staffRole,
  lockedPaths = [],
  categoryModules,
  activeBusinessCategory,
  isFeatureEnabled,
}: QuickAddSheetProps) {
  const navigate = useNavigate();

  const actions = resolveVisibleQuickActions({
    scope,
    config,
    staffRole,
    categoryModules,
    activeBusinessCategory,
    isFeatureEnabled,
  });

  const registryMap = new Map(
    getQuickActionsRegistryForScope(scope).map((entry) => [entry.actionId, entry])
  );

  const isLocked = (route: string) =>
    lockedPaths.some((p) => route === p || route.startsWith(p + "/"));

  const handleSelect = (action: MobileQuickActionConfig) => {
    onOpenChange(false);
    navigate(action.route);
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        className="rounded-t-2xl p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] max-h-[80vh] overflow-y-auto md:hidden bg-background"
        aria-label={scope === "admin" ? "Admin Quick Actions" : "Quick Add"}
      >
        <SheetHeader className="text-left mb-3 pr-8">
          <SheetTitle className="text-base font-bold">
            {scope === "admin" ? "Admin Quick Actions" : "Quick Add"}
          </SheetTitle>
          <SheetDescription className="text-xs">
            {scope === "admin"
              ? "Jump straight into authorized platform management workflows."
              : "Launch an authorized GeFlow workflow using existing forms and safeguards."}
          </SheetDescription>
        </SheetHeader>

        {actions.length === 0 ? (
          <div className="py-6 text-center text-xs text-muted-foreground border border-dashed border-border rounded-xl">
            No quick actions are currently available for your role or configuration.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2">
            {actions.map((action) => {
              const locked = isLocked(action.route);
              const regEntry = registryMap.get(action.action_id);
              const subtitle = regEntry?.description || "Quick workflow shortcut";
              return (
                <button
                  key={action.id}
                  type="button"
                  onClick={() => handleSelect(action)}
                  className="w-full min-h-[52px] flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-border/80 bg-card hover:bg-muted/60 active:scale-[0.99] transition-all text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="h-9 w-9 rounded-xl bg-sky-500/12 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                      <MobileNavIcon icon={action.icon} className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-foreground truncate">
                        {action.label}
                      </p>
                      <p className="text-[11px] text-muted-foreground truncate">
                        {subtitle}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {locked && <Lock className="h-3.5 w-3.5 text-amber-500" />}
                    <ChevronRight className="h-4 w-4 text-muted-foreground" />
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

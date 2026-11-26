import { Link } from "react-router-dom";
import { ChevronDown, Lock, Sparkles } from "lucide-react";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import type { NavItem } from "@/components/PanelLayout";
import {
  getActiveNavChildTo,
  getActiveNavItemTo,
  normalizeNavPath,
} from "@/components/PanelLayout";

interface MobileMainMenuDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  isPathAdmin: boolean;
  navItems: NavItem[];
  pathname: string;
  openGroups: Record<string, boolean>;
  onToggleGroup: (groupTo: string) => void;
  isLocked: (to: string) => boolean;
  brandLogo: React.ReactNode;
  workspaceSwitcher: React.ReactNode;
  identityFooter: React.ReactNode;
  onPrefetch?: (to: string) => void;
  onOpenAi?: () => void;
}

interface NavSectionGroup {
  title: string;
  items: NavItem[];
}

function classifyUserNavSections(navItems: NavItem[]): NavSectionGroup[] {
  const overviewPaths = new Set(["/dashboard"]);
  const operationsPaths = new Set([
    "/dashboard/inventory",
    "/dashboard/low-stock",
    "/dashboard/out-of-stock",
    "/dashboard/pos",
    "/dashboard/returns",
    "/dashboard/customer-credits",
    "/dashboard/purchases",
  ]);
  const biPaths = new Set(["/dashboard/reports", "/dashboard/analytics"]);
  const accountPaths = new Set([
    "/dashboard/businesses",
    "/dashboard/team",
    "/dashboard/referrals",
    "/dashboard/subscription",
    "/dashboard/announcements",
    "/dashboard/support",
    "/dashboard/settings",
    "/dashboard/profile",
  ]);

  const overview: NavItem[] = [];
  const operations: NavItem[] = [];
  const bi: NavItem[] = [];
  const account: NavItem[] = [];
  const other: NavItem[] = [];

  for (const item of navItems) {
    const p = normalizeNavPath(item.to);
    if (overviewPaths.has(p)) overview.push(item);
    else if (operationsPaths.has(p)) operations.push(item);
    else if (biPaths.has(p)) bi.push(item);
    else if (accountPaths.has(p)) account.push(item);
    else other.push(item);
  }

  return [
    { title: "OVERVIEW", items: overview },
    { title: "BUSINESS OPERATIONS", items: operations },
    { title: "BUSINESS INTELLIGENCE", items: bi },
    { title: "ACCOUNT & WORKSPACE", items: account },
    { title: "OTHER", items: other },
  ].filter((g) => g.items.length > 0);
}

function classifyAdminNavSections(navItems: NavItem[]): NavSectionGroup[] {
  const overviewPaths = new Set(["/admin"]);
  const platformPaths = new Set([
    "/admin/users",
    "/admin/businesses",
    "/admin/business-categories",
    "/admin/product-categories",
    "/admin/billing",
    "/admin/payments",
    "/admin/features",
    "/admin/plan-limits",
  ]);
  const aiPaths = new Set(["/admin/agents"]);
  const referralPaths = new Set(["/admin/referrals"]);
  const operationsPaths = new Set([
    "/admin/analytics",
    "/admin/logs",
    "/admin/notifications",
    "/admin/newsletter",
    "/admin/support",
  ]);
  const configPaths = new Set(["/admin/settings", "/admin/profile"]);

  const overview: NavItem[] = [];
  const platform: NavItem[] = [];
  const ai: NavItem[] = [];
  const referrals: NavItem[] = [];
  const operations: NavItem[] = [];
  const config: NavItem[] = [];
  const other: NavItem[] = [];

  for (const item of navItems) {
    const p = normalizeNavPath(item.to);
    if (overviewPaths.has(p)) overview.push(item);
    else if (platformPaths.has(p)) platform.push(item);
    else if (aiPaths.has(p)) ai.push(item);
    else if (referralPaths.has(p)) referrals.push(item);
    else if (operationsPaths.has(p)) operations.push(item);
    else if (configPaths.has(p)) config.push(item);
    else other.push(item);
  }

  return [
    { title: "OVERVIEW", items: overview },
    { title: "PLATFORM MANAGEMENT", items: platform },
    { title: "AI MANAGEMENT", items: ai },
    { title: "REFERRAL MANAGEMENT", items: referrals },
    { title: "OPERATIONS", items: operations },
    { title: "CONFIGURATION", items: config },
    { title: "OTHER", items: other },
  ].filter((g) => g.items.length > 0);
}

export default function MobileMainMenuDrawer({
  open,
  onOpenChange,
  isPathAdmin,
  navItems,
  pathname,
  openGroups,
  onToggleGroup,
  isLocked,
  brandLogo,
  workspaceSwitcher,
  identityFooter,
  onPrefetch,
  onOpenAi,
}: MobileMainMenuDrawerProps) {
  const activeTopTo = getActiveNavItemTo(navItems, pathname);
  const groups = isPathAdmin ? classifyAdminNavSections(navItems) : classifyUserNavSections(navItems);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-[85vw] max-w-xs p-0 flex flex-col md:hidden bg-background"
        aria-label={isPathAdmin ? "Admin navigation menu" : "User navigation menu"}
      >
        <SheetTitle className="sr-only">
          {isPathAdmin ? "Admin Main Menu" : "GeFlow Main Menu"}
        </SheetTitle>
        <div className="flex items-center p-4 pr-12 border-b border-border h-14 flex-shrink-0">
          {brandLogo}
        </div>
        {workspaceSwitcher}
        <nav className="flex-1 p-3 overflow-y-auto min-h-0 space-y-4">
          {groups.map((group) => (
            <div key={group.title}>
              <p className="text-[10px] font-bold tracking-widest text-muted-foreground px-3 mb-1.5">
                {group.title}
              </p>
              <ul className="space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const isGroup = !!item.children?.length;
                  const groupOpen = openGroups[item.to] ?? false;
                  const active = activeTopTo === item.to;
                  const activeChildTo =
                    isGroup && active ? getActiveNavChildTo(item.children, pathname) : null;
                  const locked = isLocked(item.to);

                  if (isGroup) {
                    return (
                      <li key={item.to}>
                        <button
                          type="button"
                          onClick={() => onToggleGroup(item.to)}
                          aria-expanded={groupOpen}
                          aria-current={active ? "page" : undefined}
                          className={`w-full min-h-[44px] flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                            active
                              ? "bg-sky-500 text-white shadow-sm"
                              : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                          }`}
                        >
                          <Icon className="h-4 w-4 flex-shrink-0" />
                          <span className="flex-1 text-left">{item.label}</span>
                          <ChevronDown
                            className={`h-3.5 w-3.5 transition-transform duration-150 ${
                              groupOpen ? "rotate-180" : ""
                            }`}
                          />
                        </button>
                        {groupOpen && (
                          <ul className="mt-1 ml-6 space-y-0.5 border-l border-border pl-2">
                            {item.children!.map((c) => {
                              const cActive = activeChildTo === c.to;
                              return (
                                <li key={c.to}>
                                  <Link
                                    to={c.to}
                                    onClick={() => onOpenChange(false)}
                                    onMouseEnter={() => onPrefetch?.(c.to)}
                                    aria-current={cActive ? "page" : undefined}
                                    className={`min-h-[40px] flex items-center px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                                      cActive
                                        ? "bg-sky-500/15 text-sky-600 dark:text-sky-300 font-semibold"
                                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                                    }`}
                                  >
                                    {c.label}
                                  </Link>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </li>
                    );
                  }

                  return (
                    <li key={item.to}>
                      <Link
                        to={item.to}
                        onClick={() => onOpenChange(false)}
                        onMouseEnter={() => onPrefetch?.(item.to)}
                        aria-current={active ? "page" : undefined}
                        className={`min-h-[44px] flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                          active
                            ? "bg-sky-500 text-white shadow-sm"
                            : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
                        } ${locked ? "opacity-75" : ""}`}
                      >
                        <Icon className="h-4 w-4 flex-shrink-0" />
                        <span className="flex-1 truncate">{item.label}</span>
                        {locked && <Lock className="h-3.5 w-3.5 text-amber-500 flex-shrink-0" />}
                      </Link>
                    </li>
                  );
                })}
              </ul>
              {!isPathAdmin && group.title === "BUSINESS INTELLIGENCE" && onOpenAi && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenAi();
                  }}
                  className="mt-1 w-full min-h-[44px] flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-violet-600 dark:text-violet-400 hover:bg-violet-500/10 transition-colors cursor-pointer"
                >
                  <Sparkles className="h-4 w-4 flex-shrink-0" />
                  <span className="flex-1 text-left">AI Assistant (Maryam AI)</span>
                </button>
              )}
            </div>
          ))}
        </nav>
        {identityFooter}
      </SheetContent>
    </Sheet>
  );
}

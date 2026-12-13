import { ReactNode, useState, useEffect, useCallback, useMemo } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllContactSubmissions } from "@/lib/contactService";
import {
  Bell, ChevronLeft, ChevronDown, ChevronRight, LogOut, RefreshCw, Search, Sun, Moon,
  Settings, LifeBuoy, LogIn, Lock, Menu, Sparkles, LucideIcon,
  Building2, Briefcase, Check, ChevronsUpDown, Store, UserCheck, Plus,
  UserPlus, CheckCircle2, X, Megaphone, User, AlertTriangle
} from "lucide-react";
import { useTheme } from "next-themes";
import { useToast } from "@/hooks/use-toast";
import { useActiveBusiness } from "@/hooks/useActiveBusiness";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import AnnouncementBar from "@/components/AnnouncementBar";
import AIAssistant from "@/components/ai/AIAssistant";
import { AiAssistantAvatarBadge } from "@/components/ai/AiAssistantAvatarBadge";
import { useAiAssistantMobileSettings } from "@/hooks/useAiAssistantMobileSettings";
import { usePlatformSettings } from "@/components/PlatformSettingsProvider";
import { TopBusinessEmployeeDropdown } from "@/components/TopBusinessEmployeeDropdown";
import { getPendingInvitationsForUser, acceptInvitation, declineInvitation } from "@/lib/teamInviteService";
import {
  getResolvedStockAlertSettings,
  getStoredStockAlerts,
  markStockAlertsSeen,
  playAlarmSound,
  syncStockAlertSettingsFromServer,
} from "@/lib/stockAlertService";
import type { StaffRole } from "@/hooks/useStaffRole";
import { useMobileNavConfig } from "@/components/navigation/useMobileNavConfig";
import MobileBottomOrTopNav from "@/components/navigation/MobileBottomOrTopNav";
import MobileMainMenuDrawer from "@/components/navigation/MobileMainMenuDrawer";
import QuickAddSheet from "@/components/navigation/QuickAddSheet";
import MobileScannerModal from "@/components/navigation/MobileScannerModal";
import MobileSearchDialog from "@/components/navigation/MobileSearchDialog";
import {
  clearOfflineAuthSnapshot,
  isBrowserOnline,
  resolveEffectiveUserId,
} from "@/lib/offlineAuth";

export interface NavChild { label: string; to: string; }
export interface NavItem { label: string; to: string; icon: LucideIcon; children?: NavChild[]; }

interface Notification {
  id: string;
  title: string;
  description: string;
  createdAt: string;
  unread: boolean;
  type?: "team_invite" | "invite_accepted" | "general" | "announcement" | "contact" | "stock_alert";
  inviteId?: string;
  businessId?: string;
  businessName?: string;
  role?: string;
  ownerName?: string;
  link?: string;
  alertType?: string;
  productId?: string;
}

interface Props {
  children: ReactNode;
  sidebarLabel: string;
  navItems: NavItem[];
  identityName: string;
  identityRole: string;
  identityBadgeClass?: string;
  initial: string;
  isAdmin?: boolean;
  lockedPaths?: string[];
  staffRole?: StaffRole;
  categoryModules?: string[] | null;
  activeBusinessCategory?: string | null;
  isFeatureEnabled?: (code?: string | null) => boolean;
}

const routeModuleMap: Record<string, () => Promise<any>> = {
  "/dashboard": () => import("@/pages/Dashboard"),
  "/dashboard/pos": () => import("@/pages/user/UserPOS"),
  "/dashboard/inventory": () => import("@/pages/user/UserInventory"),
  "/dashboard/low-stock": () => import("@/pages/user/UserLowStock"),
  "/dashboard/out-of-stock": () => import("@/pages/user/UserOutOfStock"),
  "/dashboard/returns": () => import("@/pages/user/UserReturns"),
  "/dashboard/purchases": () => import("@/pages/user/UserPurchases"),
  "/dashboard/reports": () => import("@/pages/user/UserReports"),
  "/dashboard/analytics": () => import("@/pages/user/UserAnalytics"),
  "/dashboard/team": () => import("@/pages/user/UserTeam"),
  "/dashboard/customer-credits": () => import("@/pages/user/UserCustomerCredits"),
  "/dashboard/referrals": () => import("@/pages/user/UserReferrals"),
  "/dashboard/referrals/program": () => import("@/pages/user/referrals/UserReferralProgramPage"),
  "/dashboard/referrals/dashboard": () => import("@/pages/user/referrals/UserReferralDashboard"),
  "/dashboard/referrals/referrals-commissions": () => import("@/pages/user/referrals/UserReferralsAndCommissionsPage"),
  "/dashboard/referrals/wallet-withdrawals": () => import("@/pages/user/referrals/UserWalletAndWithdrawalsPage"),
  "/dashboard/subscription": () => import("@/pages/user/UserSubscription"),
  "/dashboard/businesses": () => import("@/pages/user/UserBusinesses"),
  "/dashboard/workspace": () => import("@/pages/user/UserWorkspace"),
  "/dashboard/settings": () => import("@/pages/user/UserSettings"),
  "/dashboard/announcements": () => import("@/pages/user/UserAnnouncements"),
  "/dashboard/notifications": () => import("@/pages/user/UserNotifications"),
  "/dashboard/support": () => import("@/pages/user/UserSupport"),
  "/dashboard/profile": () => import("@/pages/user/UserProfile"),
  "/admin": () => import("@/pages/Admin"),
  "/admin/users": () => import("@/pages/admin/AdminUsers"),
  "/admin/businesses": () => import("@/pages/admin/AdminBusinesses"),
  "/admin/referrals": () => import("@/pages/admin/AdminReferrals"),
  "/admin/referrals/overview": () => import("@/pages/admin/referrals/AdminReferralOverview"),
  "/admin/referrals/applications-users": () => import("@/pages/admin/referrals/AdminApplicationsAndUsersPage"),
  "/admin/referrals/referrals-commissions": () => import("@/pages/admin/referrals/AdminReferralsAndCommissionsPage"),
  "/admin/referrals/wallets-withdrawals": () => import("@/pages/admin/referrals/AdminWalletsAndWithdrawalsPage"),
  "/admin/referrals/settings-automation": () => import("@/pages/admin/referrals/AdminSettingsAndAutomationPage"),
  "/admin/billing": () => import("@/pages/admin/AdminBilling"),
  "/admin/analytics": () => import("@/pages/admin/AdminAnalytics"),
  "/admin/support": () => import("@/pages/admin/AdminSupport"),
  "/admin/settings": () => import("@/pages/admin/AdminSettings"),
  "/admin/settings/mobile-navigation": () => import("@/pages/admin/AdminMobileNavigation"),
  "/admin/profile": () => import("@/pages/admin/AdminProfile"),
};

const prefetchRoute = (path: string) => {
  if (!isBrowserOnline()) return;
  try {
    const loader = routeModuleMap[path];
    if (loader) {
      loader().catch(() => {});
    }
  } catch {
    /* ignore */
  }
};

// Preload primary user routes during browser idle time when online
if (typeof window !== "undefined") {
  const preloadCommonUserRoutes = () => {
    if (!isBrowserOnline()) return;
    routeModuleMap["/dashboard/pos"]?.().catch(() => {});
    routeModuleMap["/dashboard/inventory"]?.().catch(() => {});
    routeModuleMap["/dashboard/customer-credits"]?.().catch(() => {});
  };
  if ("requestIdleCallback" in window) {
    (window as any).requestIdleCallback(preloadCommonUserRoutes);
  } else {
    setTimeout(preloadCommonUserRoutes, 1500);
  }
}

const ROUTE_PATH_ALIASES: Record<string, string> = {
  "/admin/dashboard": "/admin",
  "/admin/uom": "/admin/business-categories/uom",
  "/dashboard/my-businesses": "/dashboard/businesses",
  "/businesses": "/dashboard/businesses",
  "/dashboard/udhar": "/dashboard/customer-credits",
  "/customer-credits": "/dashboard/customer-credits",
  "/returns": "/dashboard/returns",
  "/dashboard/purchase": "/dashboard/purchases",
  "/dashboard/report": "/dashboard/reports",
  "/reports": "/dashboard/reports",
  "/report": "/dashboard/reports",
  "/dashboard/team-hub": "/dashboard/team",
  "/dashboard/referral": "/dashboard/referrals",
  "/referrals": "/dashboard/referrals",
  "/dashboard/workspace": "/dashboard/settings",
  "/profile": "/dashboard/profile",
  "/app/profile": "/dashboard/profile",
};

export function normalizeNavPath(path: string): string {
  const withoutQueryOrHash = (path || "/").split(/[?#]/)[0].trim().replace(/\/{2,}/g, "/").toLowerCase();
  const stripped =
    withoutQueryOrHash.length > 1 && withoutQueryOrHash.endsWith("/")
      ? withoutQueryOrHash.slice(0, -1)
      : withoutQueryOrHash || "/";
  return ROUTE_PATH_ALIASES[stripped] ?? stripped;
}

function isSegmentPrefixMatch(currentPath: string, targetPath: string): boolean {
  const cur = normalizeNavPath(currentPath);
  const tgt = normalizeNavPath(targetPath);
  return cur === tgt || cur.startsWith(tgt + "/");
}

function isRootOverviewItem(item: NavItem): boolean {
  const tgt = normalizeNavPath(item.to);
  return !item.children?.length && (tgt === "/" || tgt === "/dashboard" || tgt === "/admin");
}

export function getActiveNavChildTo(
  children: NavChild[] | undefined,
  pathname: string
): string | null {
  if (!children || children.length === 0) return null;
  const normalized = normalizeNavPath(pathname);
  let bestTo: string | null = null;
  let bestLen = -1;
  for (const child of children) {
    const childPath = normalizeNavPath(child.to);
    if (isSegmentPrefixMatch(normalized, childPath) && childPath.length > bestLen) {
      bestTo = child.to;
      bestLen = childPath.length;
    }
  }
  return bestTo;
}

/**
 * Resolves at most ONE top-level NavItem as active for a given pathname.
 * Guarantees two sibling top-level items (e.g., Dashboard and Inventory) can never
 * be highlighted simultaneously.
 */
export function getActiveNavItemTo(
  navItems: NavItem[],
  pathname: string
): string | null {
  const normalized = normalizeNavPath(pathname);

  // 1. Exact match for root overview routes (/dashboard, /admin, /)
  for (const item of navItems) {
    if (isRootOverviewItem(item) && normalized === normalizeNavPath(item.to)) {
      return item.to;
    }
  }

  // 2. Longest segment-prefix match across non-root items and their children
  let winningTo: string | null = null;
  let winningLen = -1;
  for (const item of navItems) {
    if (isRootOverviewItem(item)) continue;
    const itemTo = normalizeNavPath(item.to);
    const directMatch = isSegmentPrefixMatch(normalized, itemTo);
    const activeChildTo = getActiveNavChildTo(item.children, normalized);
    const candidateLen = Math.max(
      directMatch ? itemTo.length : -1,
      activeChildTo ? normalizeNavPath(activeChildTo).length : -1
    );
    if (candidateLen > winningLen) {
      winningLen = candidateLen;
      winningTo = item.to;
    }
  }

  return winningTo;
}

export function isNavItemActive(
  item: NavItem,
  navItems: NavItem[],
  pathname: string
): boolean {
  const activeTo = getActiveNavItemTo(navItems, pathname);
  if (!activeTo) return false;
  return activeTo === item.to;
}

interface NavListProps {
  navItems: NavItem[];
  pathname: string;
  openGroups: Record<string, boolean>;
  onToggleGroup: (groupTo: string) => void;
  isLocked: (to: string) => boolean;
  mini?: boolean;
}

const NavList = ({
  navItems,
  pathname,
  openGroups,
  onToggleGroup,
  isLocked,
  mini = false,
}: NavListProps) => {
  const activeTopTo = getActiveNavItemTo(navItems, pathname);
  return (
    <ul className="space-y-1">
      {navItems.map((item) => {
        const Icon = item.icon;
        const isGroup = !!item.children?.length;
        const groupOpen = openGroups[item.to] ?? false;
        const active = activeTopTo === item.to;
        const activeChildTo = isGroup && active ? getActiveNavChildTo(item.children, pathname) : null;

        if (isGroup && !mini) {
          return (
            <li key={item.to}>
              <button
                type="button"
                onClick={() => onToggleGroup(item.to)}
                onMouseEnter={() => prefetchRoute(item.to)}
                aria-expanded={groupOpen}
                aria-current={active ? "page" : undefined}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 cursor-pointer ${
                  active
                    ? "bg-sky-500 text-white shadow-md shadow-sky-500/25 dark:bg-sky-500/95"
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
                <ul className="mt-1 ml-7 space-y-0.5 border-l border-border pl-2">
                  {item.children!.map((c) => {
                    const cActive = activeChildTo === c.to;
                    return (
                      <li key={c.to}>
                        <Link
                          to={c.to}
                          onMouseEnter={() => prefetchRoute(c.to)}
                          onFocus={() => prefetchRoute(c.to)}
                          aria-current={cActive ? "page" : undefined}
                          className={`block px-3 py-2 rounded-lg text-xs font-medium transition-all duration-150 cursor-pointer ${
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

        const locked = isLocked(item.to);
        return (
          <li key={item.to}>
            <Link
              to={item.to}
              onMouseEnter={() => prefetchRoute(item.to)}
              onFocus={() => prefetchRoute(item.to)}
              aria-current={active ? "page" : undefined}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 cursor-pointer ${
                active
                  ? "bg-sky-500 text-white shadow-md shadow-sky-500/25 dark:bg-sky-500/95"
                  : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
              } ${locked ? "opacity-70" : ""}`}
              title={locked ? `${item.label} — Upgrade required` : item.label}
            >
              <Icon className="h-4 w-4 flex-shrink-0" />
              {!mini && <span className="flex-1">{item.label}</span>}
              {!mini && locked && (
                <Lock className="h-3.5 w-3.5 text-amber-500 flex-shrink-0" />
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
};

interface SidebarIdentityFooterProps {
  profilePath: string;
  onNavigate?: () => void;
  profileAvatarUrl: string;
  avatarImgError: boolean;
  onAvatarImgError: () => void;
  identityName: string;
  initial: string;
  identityBadgeClass: string;
  identityRole: string;
  isDark: boolean;
  onToggleTheme: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  onLogout: () => void;
}

const SidebarIdentityFooter = ({
  profilePath,
  onNavigate,
  profileAvatarUrl,
  avatarImgError,
  onAvatarImgError,
  identityName,
  initial,
  identityBadgeClass,
  identityRole,
  isDark,
  onToggleTheme,
  onRefresh,
  refreshing,
  onLogout,
}: SidebarIdentityFooterProps) => (
  <div className="p-3 border-t border-border flex-shrink-0 bg-background">
    <Link
      to={profilePath}
      onClick={onNavigate}
      className="block glass-card card-glow-sky rounded-xl p-3 mb-2 cursor-pointer group"
      title="View Profile"
    >
      <div className="flex items-center justify-between mb-2">
        <p className="text-[10px] font-bold tracking-widest text-muted-foreground group-hover:text-sky-500 transition-colors">
          PROFILE &amp; IDENTITY
        </p>
        <span className="text-[10px] text-muted-foreground group-hover:text-foreground flex items-center font-medium">
          Profile <ChevronRight className="w-3 h-3 ml-0.5 transition-transform group-hover:translate-x-0.5" />
        </span>
      </div>
      <div className="flex items-center gap-2.5 min-w-0">
        <div
          data-testid="drawer-profile-avatar"
          className="h-10 w-10 rounded-full bg-gradient-to-br from-primary to-secondary flex items-center justify-center text-primary-foreground font-bold text-sm shrink-0 shadow-sm ring-2 ring-background overflow-hidden"
        >
          {profileAvatarUrl && !avatarImgError ? (
            <img
              src={profileAvatarUrl}
              alt={identityName}
              onError={onAvatarImgError}
              className="h-full w-full object-cover"
            />
          ) : (
            <span>{initial}</span>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="font-bold text-sm text-foreground truncate leading-tight">{identityName}</p>
          <span className={`inline-block text-[9px] font-bold tracking-wider px-2 py-0.5 rounded-full mt-1 ${identityBadgeClass}`}>
            {identityRole}
          </span>
        </div>
      </div>
    </Link>
    <div className="md:hidden grid grid-cols-2 gap-1.5 mb-2">
      <button
        type="button"
        onClick={onToggleTheme}
        className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border border-border/70 bg-muted/30 text-xs font-semibold text-foreground hover:bg-muted transition-colors cursor-pointer"
      >
        {isDark ? <Sun className="h-3.5 w-3.5 text-amber-400 shrink-0" /> : <Moon className="h-3.5 w-3.5 shrink-0" />}
        <span>{isDark ? "Light" : "Dark"}</span>
      </button>
      <button
        type="button"
        onClick={onRefresh}
        className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border border-border/70 bg-muted/30 text-xs font-semibold text-foreground hover:bg-muted transition-colors cursor-pointer"
      >
        <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${refreshing ? "animate-spin" : ""}`} />
        <span>Refresh</span>
      </button>
    </div>
    <button onClick={onLogout} className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400 transition-all cursor-pointer">
      <LogOut className="h-4 w-4" /> Logout
    </button>
  </div>
);

const PanelLayout = ({ children, sidebarLabel, navItems, identityName, identityRole, identityBadgeClass = "bg-primary/10 text-primary", initial, isAdmin = false, lockedPaths = [], staffRole = "owner", categoryModules = null, activeBusinessCategory = null, isFeatureEnabled }: Props) => {
  const location = useLocation();
  const navigate = useNavigate();
  const {
    businesses,
    ownedBusinesses,
    staffBusinesses,
    workspaceMode,
    setWorkspaceMode,
    activeBusiness,
    activeId,
    setActive,
  } = useActiveBusiness();

  // Automatically treat any /admin route as an admin view
  const isPathAdmin = Boolean(isAdmin) || location.pathname.startsWith("/admin");
  const mobileScope = isPathAdmin ? "admin" : "user";
  const { config: mobileNavConfig } = useMobileNavConfig(mobileScope);
  const { settings: aiMobileSettings } = useAiAssistantMobileSettings();
  const dashboardLink = isPathAdmin ? "/admin" : "/dashboard";
  const isLocked = (to: string) => lockedPaths.some((p) => to === p || to.startsWith(p + "/"));
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [notifPopoverOpen, setNotifPopoverOpen] = useState(false);
  const [actionLoadingId, setActionLoadingId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const { theme, setTheme, resolvedTheme } = useTheme();
  const { toast } = useToast();
  const [mounted, setMounted] = useState(false);
  const { settings } = usePlatformSettings();
  const avatarStorageKey = isPathAdmin ? "geflow_admin_avatar" : "geflow_user_avatar";
  const [profileAvatarUrl, setProfileAvatarUrl] = useState<string>(() => {
    try {
      return localStorage.getItem(avatarStorageKey) || "";
    } catch {
      return "";
    }
  });
  const [avatarImgError, setAvatarImgError] = useState(false);

  useEffect(() => { setMounted(true); }, []);

  // Sync profile avatar from localStorage & Supabase user_metadata and subscribe to live profile updates
  useEffect(() => {
    let active = true;
    const loadAvatarFromStorageAndSession = async () => {
      let cached = "";
      try {
        cached = localStorage.getItem(avatarStorageKey) || "";
      } catch {
        cached = "";
      }
      if (active) {
        setProfileAvatarUrl(cached);
        setAvatarImgError(false);
      }
      try {
        if (isBrowserOnline() && typeof supabase?.auth?.getUser === "function") {
          const { data } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
          const metaAvatar =
            typeof data?.user?.user_metadata?.avatar_url === "string"
              ? data.user.user_metadata.avatar_url.trim()
              : "";
          if (active && metaAvatar) {
            setProfileAvatarUrl(metaAvatar);
            setAvatarImgError(false);
            try {
              localStorage.setItem(avatarStorageKey, metaAvatar);
            } catch {
              /* ignore */
            }
          }
        }
      } catch {
        /* keep local avatar fallback */
      }
    };

    loadAvatarFromStorageAndSession();

    const onProfileUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail && detail.avatarUrl !== undefined) {
        if (detail.scope && detail.scope !== (isPathAdmin ? "admin" : "user")) return;
        const nextUrl = String(detail.avatarUrl || "").trim();
        setProfileAvatarUrl(nextUrl);
        setAvatarImgError(false);
      } else {
        loadAvatarFromStorageAndSession();
      }
    };
    const onStorageChange = (e: StorageEvent) => {
      if (e.key === avatarStorageKey || e.key === null) {
        loadAvatarFromStorageAndSession();
      }
    };

    window.addEventListener("geflow:profile-updated", onProfileUpdated as EventListener);
    window.addEventListener("storage", onStorageChange);

    let authSub: { unsubscribe?: () => void } | null = null;
    try {
      if (typeof supabase?.auth?.onAuthStateChange === "function") {
        const res = supabase.auth.onAuthStateChange((event) => {
          if (event === "SIGNED_IN" || event === "USER_UPDATED" || event === "TOKEN_REFRESHED") {
            loadAvatarFromStorageAndSession();
          } else if (event === "SIGNED_OUT") {
            setProfileAvatarUrl("");
            setAvatarImgError(false);
          }
        });
        authSub = res?.data?.subscription ?? null;
      }
    } catch {
      /* ignore */
    }

    return () => {
      active = false;
      window.removeEventListener("geflow:profile-updated", onProfileUpdated as EventListener);
      window.removeEventListener("storage", onStorageChange);
      authSub?.unsubscribe?.();
    };
  }, [avatarStorageKey, isPathAdmin]);

  const isDark = mounted && (resolvedTheme === "dark" || theme === "dark" || (typeof document !== "undefined" && document.documentElement.classList.contains("dark")));

  // Listen to theme change events
  useEffect(() => {
    const handleThemeChange = (e: any) => {
      const newTheme = e.detail?.theme;
      if (newTheme) {
        setTheme(newTheme);
      }
    };
    window.addEventListener("geflow:theme-changed", handleThemeChange);
    return () => window.removeEventListener("geflow:theme-changed", handleThemeChange);
  }, [setTheme]);

  // Listen to open AI assistant event
  useEffect(() => {
    const handleOpenAi = () => setAiOpen(true);
    window.addEventListener("geflow:open-ai-assistant", handleOpenAi);
    return () => window.removeEventListener("geflow:open-ai-assistant", handleOpenAi);
  }, []);

  // Close mobile overlays whenever the route changes.
  useEffect(() => {
    setMobileOpen(false);
    setMobileSearchOpen(false);
    setQuickAddOpen(false);
    setScannerOpen(false);
  }, [location.pathname]);

  const handleMobileActionTrigger = useCallback((actionId: string) => {
    if (actionId === "quick_add" || actionId === "admin_quick_actions") {
      setQuickAddOpen(true);
    } else if (actionId === "open_scan") {
      setScannerOpen(true);
    } else if (actionId === "open_menu") {
      setMobileOpen(true);
    } else if (actionId === "open_ai_assistant") {
      setAiOpen(true);
    }
  }, []);

  // Auto-open groups containing the active route with memoized keys to prevent re-render flickers
  const navKey = useMemo(() => navItems.map((n) => `${n.to}:${n.label}`).join("|"), [navItems]);
  useEffect(() => {
    const normalizedPath = normalizeNavPath(location.pathname);
    const initialGroups: Record<string, boolean> = {};
    navItems.forEach((item) => {
      if (
        item.children &&
        (isSegmentPrefixMatch(normalizedPath, item.to) ||
          item.children.some((c) => isSegmentPrefixMatch(normalizedPath, c.to)))
      ) {
        initialGroups[item.to] = true;
      }
    });
    setOpenGroups((prev) => {
      const hasDiff = Object.keys(initialGroups).some((k) => !prev[k]);
      return hasDiff ? { ...initialGroups, ...prev } : prev;
    });
  }, [location.pathname, navKey]);

  const settingsPath = isPathAdmin ? "/admin/settings" : "/dashboard/workspace";
  const supportPath = isPathAdmin ? "/admin/support" : "/contact";
  const profilePath = isPathAdmin ? "/admin/profile" : "/dashboard/profile";

  const handleLogout = async () => {
    clearOfflineAuthSnapshot();
    try {
      localStorage.removeItem("geflow_admin_avatar");
      localStorage.removeItem("geflow_user_avatar");
    } catch {
      /* ignore */
    }
    await supabase.auth.signOut().catch(() => {});
    navigate("/login");
  };

  const fetchNotifications = useCallback(async () => {
    if (isPathAdmin) {
      try {
        const { data: sessData } = await supabase.auth.getSession();
        const token = sessData?.session?.access_token;
        const res = await fetch("/api/admin/notifications", {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (res.ok) {
          const json = await res.json();
          if (json.success && Array.isArray(json.notifications) && json.notifications.length > 0) {
            setNotifications(json.notifications);
            return;
          }
        }
      } catch {
        /* fallback */
      }
      const data = await fetchAllContactSubmissions();
      setNotifications(
        (data ?? []).slice(0, 8).map((d: any) => ({
          id: d.id,
          title: `New message from ${d.name}`,
          description: d.message?.slice(0, 80) ?? "",
          createdAt: d.created_at,
          unread: !d.is_read,
          link: "/admin/support",
        }))
      );
    } else {
      const effectiveUid = await resolveEffectiveUserId();
      if (!effectiveUid) return;

      let user: any = {
        id: effectiveUid,
        email: typeof window !== "undefined" ? localStorage.getItem("geflow.user_email") || "" : "",
        created_at: new Date().toISOString(),
      };
      if (isBrowserOnline() && typeof supabase?.auth?.getUser === "function") {
        const { data } = await supabase.auth.getUser().catch(() => ({ data: { user: null } }));
        if (data?.user) user = data.user;
      }

      if (user) {
        const currentBizId = activeBusiness?.id || activeId || "";
        const alertSettings =
          currentBizId && isBrowserOnline()
            ? await syncStockAlertSettingsFromServer(currentBizId).catch(() => getResolvedStockAlertSettings(currentBizId))
            : getResolvedStockAlertSettings(currentBizId || null);
        const allowStockBell = alertSettings.inAppAlerts !== false;
        const localStockNotifs: Notification[] =
          allowStockBell && currentBizId
            ? getStoredStockAlerts(currentBizId).map((a) => ({
                id: a.id,
                title: a.title,
                description: a.description,
                createdAt: a.createdAt,
                unread: a.unread,
                type: "stock_alert" as const,
                businessId: a.businessId,
                productId: a.productId,
                alertType: a.alertType,
                link: a.link || "/dashboard/out-of-stock",
              }))
            : [];

        if (!isBrowserOnline()) {
          localStockNotifs.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
          setNotifications(localStockNotifs);
          return;
        }

        try {
          const { data: sessData } = await supabase.auth.getSession();
          const headers: Record<string, string> = {};
          if (sessData?.session?.access_token) {
            headers.Authorization = `Bearer ${sessData.session.access_token}`;
          }
          const bizParam = currentBizId ? `&businessId=${encodeURIComponent(currentBizId)}` : "";
          const res = await fetch(
            `/api/user/notifications?email=${encodeURIComponent(user.email || "")}&userId=${user.id}${bizParam}`,
            { headers }
          );
          if (res.ok) {
            const json = await res.json();
            if (json.success && Array.isArray(json.notifications) && (json.notifications.length > 0 || localStockNotifs.length > 0)) {
              const serverList: Notification[] = json.notifications.filter((n: Notification) => {
                if (n.type === "stock_alert" && !allowStockBell) return false;
                if (n.type === "stock_alert" && currentBizId && n.businessId && n.businessId !== currentBizId) return false;
                return true;
              });
              const merged = [...serverList];
              for (const localAlert of localStockNotifs) {
                if (!merged.some((m) => m.id === localAlert.id)) {
                  merged.push(localAlert);
                }
              }
              merged.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
              setNotifications(merged);
              return;
            }
          }
        } catch {
          /* fallback */
        }

        const notifList: Notification[] = [...localStockNotifs];

        // 1. Fetch pending invitations with real business names
        try {
          const invites = await getPendingInvitationsForUser(user.id, user.email);
          invites.forEach((inv) => {
            notifList.push({
              id: `team-inv-${inv.id}`,
              title: `Team Invitation: ${inv.businessName}`,
              description: `${inv.ownerName} invited you to join "${inv.businessName}" as ${inv.role.toUpperCase()}.`,
              createdAt: inv.createdAt,
              unread: true,
              type: "team_invite",
              inviteId: inv.id,
              businessId: inv.businessId,
              businessName: inv.businessName,
              role: inv.role,
              ownerName: inv.ownerName,
            });
          });
        } catch (invErr) {
          console.warn("Notice loading pending invites in header:", invErr);
        }

        // 2. Fetch server team notifications (e.g. accepted notifications)
        try {
          const res = await fetch(`/api/team/notifications?email=${encodeURIComponent(user.email || "")}&userId=${user.id}`);
          if (res.ok) {
            const teamData = await res.json();
            if (teamData.success && Array.isArray(teamData.notifications)) {
              teamData.notifications.forEach((tn: any) => {
                if (!notifList.some((existing) => existing.inviteId === tn.inviteId || existing.id === tn.id)) {
                  notifList.push({
                    id: tn.id,
                    title: tn.title,
                    description: tn.description,
                    createdAt: tn.createdAt,
                    unread: tn.unread ?? true,
                    type: tn.type || "general",
                    inviteId: tn.inviteId,
                    businessName: tn.businessName,
                    role: tn.role,
                    ownerName: tn.ownerName,
                  });
                }
              });
            }
          }
        } catch {
          /* ignore */
        }

        // 3. Announcements
        try {
          const { data: anns } = await supabase
            .from("announcements")
            .select("id, title, body, created_at")
            .order("created_at", { ascending: false })
            .limit(5);

          (anns || []).forEach((a: any) => {
            notifList.push({
              id: `ann-${a.id}`,
              title: a.title,
              description: a.body?.slice(0, 80) || "",
              createdAt: a.created_at,
              unread: false,
              type: "announcement",
              link: "/dashboard/announcements",
            });
          });
        } catch {
          /* ignore */
        }

        if (notifList.length === 0) {
          notifList.push({
            id: "welcome",
            title: "Welcome to GeFlow",
            description: "Your workspace is live and synchronized.",
            createdAt: user.created_at,
            unread: false,
            type: "general",
          });
        }

        notifList.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
        setNotifications(notifList);
      }
    }
  }, [isPathAdmin, activeBusiness?.id, activeId]);

  const handleAcceptInvite = async (inviteId: string, bizName?: string, role?: string) => {
    setActionLoadingId(inviteId);
    try {
      const res = await acceptInvitation(inviteId, bizName, role);
      if (res.success) {
        toast({
          title: "Invitation Accepted! 🎉",
          description: `You are now active in "${bizName || 'the store'}" as ${role?.toUpperCase() || 'staff'}.`,
        });
        setNotifPopoverOpen(false);
        await fetchNotifications();
        // Redirect to store workspace with proper role view
        const target = role === "cashier" ? "/dashboard/pos" : role === "inventory" ? "/dashboard/inventory" : "/dashboard";
        navigate(target);
      } else {
        toast({
          title: "Failed to Accept",
          description: res.error || "Could not accept invitation.",
          variant: "destructive",
        });
      }
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleDeclineInvite = async (inviteId: string) => {
    setActionLoadingId(inviteId);
    try {
      const res = await declineInvitation(inviteId);
      if (res.success) {
        toast({
          title: "Invitation Declined",
          description: "Invitation was removed.",
        });
        await fetchNotifications();
      } else {
        toast({
          title: "Failed to Decline",
          description: res.error || "Could not decline invitation.",
          variant: "destructive",
        });
      }
    } finally {
      setActionLoadingId(null);
    }
  };

  useEffect(() => { fetchNotifications(); }, [fetchNotifications]);

  // Realtime updates for all notifications, team invites & stock alerts
  useEffect(() => {
    const onNotifEvent = () => fetchNotifications();
    const onStockAlert = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.shouldPlaySound && !detail?.soundPlayed) {
        playAlarmSound(detail.ringtone || "single_bell");
      }
      fetchNotifications();
    };
    const onNotificationsSeen = () => {
      const bizId = activeBusiness?.id || activeId;
      if (bizId) markStockAlertsSeen(bizId);
      fetchNotifications();
    };

    window.addEventListener("geflow:invitation-sent", onNotifEvent);
    window.addEventListener("geflow:invitation-resent", onNotifEvent);
    window.addEventListener("geflow:team-invite-accepted", onNotifEvent);
    window.addEventListener("geflow:stock-alert", onStockAlert as EventListener);
    window.addEventListener("geflow:settings-changed", onNotifEvent);
    window.addEventListener("geflow:notifications-seen", onNotificationsSeen);
    window.addEventListener("panel:refresh", onNotifEvent);

    return () => {
      window.removeEventListener("geflow:invitation-sent", onNotifEvent);
      window.removeEventListener("geflow:invitation-resent", onNotifEvent);
      window.removeEventListener("geflow:team-invite-accepted", onNotifEvent);
      window.removeEventListener("geflow:stock-alert", onStockAlert as EventListener);
      window.removeEventListener("geflow:settings-changed", onNotifEvent);
      window.removeEventListener("geflow:notifications-seen", onNotificationsSeen);
      window.removeEventListener("panel:refresh", onNotifEvent);
    };
  }, [fetchNotifications, activeBusiness?.id, activeId]);

  // Realtime updates for admin
  useEffect(() => {
    if (!isPathAdmin) return;
    const onSubmissionChange = () => fetchNotifications();
    const onAdminNotifsRead = (e: Event) => {
      const detail = (e as CustomEvent)?.detail || {};
      const readIds = new Set<string>(Array.isArray(detail.ids) ? detail.ids : []);
      setNotifications((prev) =>
        prev.map((n) => (detail.markAll || readIds.has(n.id) ? { ...n, unread: false } : n))
      );
    };
    window.addEventListener("geflow:contact-submission-added", onSubmissionChange);
    window.addEventListener("geflow:contact-submission-updated", onSubmissionChange);
    window.addEventListener("geflow:contact-submission-deleted", onSubmissionChange);
    window.addEventListener("geflow:ai-report-created", onSubmissionChange);
    window.addEventListener("geflow:ai-restock-created", onSubmissionChange);
    window.addEventListener("geflow:admin-notifications-read", onAdminNotifsRead as EventListener);
    const channelId = `contact_notifications_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    let channel: any = null;
    try {
      channel = supabase
        .channel(channelId)
        .on("postgres_changes", { event: "*", schema: "public", table: "contact_submissions" }, () => fetchNotifications())
        .subscribe();
    } catch (chErr) {
      console.warn("Notice subscribing to contact notifications:", chErr);
    }
    return () => {
      window.removeEventListener("geflow:contact-submission-added", onSubmissionChange);
      window.removeEventListener("geflow:contact-submission-updated", onSubmissionChange);
      window.removeEventListener("geflow:contact-submission-deleted", onSubmissionChange);
      window.removeEventListener("geflow:ai-report-created", onSubmissionChange);
      window.removeEventListener("geflow:ai-restock-created", onSubmissionChange);
      window.removeEventListener("geflow:admin-notifications-read", onAdminNotifsRead as EventListener);
      if (channel) {
        try {
          supabase.removeChannel(channel);
        } catch {
          /* ignore */
        }
      }
    };
  }, [isPathAdmin, fetchNotifications]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await fetchNotifications();
    window.dispatchEvent(new CustomEvent("panel:refresh"));
    window.dispatchEvent(new CustomEvent("geflow:data-refresh"));
    window.dispatchEvent(new CustomEvent("geflow:products-updated"));
    window.dispatchEvent(new CustomEvent("geflow:business-updated"));
    toast({ title: "Refreshed", description: "Workspace data and notifications refreshed." });
    setTimeout(() => setRefreshing(false), 600);
  };

  const unreadCount = notifications.filter((n) => n.unread).length;

  const handleToggleGroup = useCallback((groupTo: string) => {
    setOpenGroups((s) => ({ ...s, [groupTo]: !s[groupTo] }));
  }, []);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [allBizCategories, setAllBizCategories] = useState<{ id: string; name: string; industry_type: string }[]>([]);

  useEffect(() => {
    if (!isBrowserOnline()) return;
    fetch("/api/admin/business-categories")
      .then((r) => r.json())
      .then((d) => {
        if (d?.success && Array.isArray(d?.categories)) {
          setAllBizCategories(d.categories);
        } else {
          supabase
            .from("business_categories")
            .select("id, name, industry_type")
            .then(({ data }) => {
              if (data) setAllBizCategories(data as any);
            })
            .catch(() => {});
        }
      })
      .catch(() => {
        supabase
          .from("business_categories")
          .select("id, name, industry_type")
          .then(({ data }) => {
            if (data) setAllBizCategories(data as any);
          })
          .catch(() => {});
      });
  }, []);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const results: { label: string; sub: string; to: string; badge?: string }[] = [];

    // 1. Navigation items
    navItems.forEach((item) => {
      if (item.label.toLowerCase().includes(q)) {
        results.push({ label: item.label, sub: "Navigation Page", to: item.to, badge: "PAGE" });
      }
      if (item.children) {
        item.children.forEach((c) => {
          if (c.label.toLowerCase().includes(q)) {
            results.push({ label: `${item.label} → ${c.label}`, sub: "Subpage", to: c.to, badge: "PAGE" });
          }
        });
      }
    });

    // 2. Business Categories (Admin or User)
    allBizCategories.forEach((cat) => {
      if (cat.name.toLowerCase().includes(q) || cat.industry_type?.toLowerCase().includes(q)) {
        results.push({
          label: cat.name,
          sub: `Category: ${cat.industry_type || "Retail"}`,
          to: isPathAdmin ? `/admin/business-categories?search=${encodeURIComponent(cat.name)}` : `/dashboard/inventory?category=${encodeURIComponent(cat.id)}`,
          badge: "CATEGORY",
        });
      }
    });

    // 3. Businesses / Stores
    businesses.forEach((b) => {
      if (b.business_name?.toLowerCase().includes(q)) {
        results.push({
          label: b.business_name,
          sub: `Store (${b.currency})`,
          to: isPathAdmin ? `/admin/businesses?search=${encodeURIComponent(b.business_name)}` : `/dashboard`,
          badge: "STORE",
        });
      }
    });

    // 4. Quick Shortcuts
    if ("pos terminal billing checkout counter".includes(q)) {
      results.push({ label: "POS Terminal", sub: "Point of Sale Checkout", to: "/dashboard/pos", badge: "POS" });
    }
    if ("inventory products stock catalog items".includes(q)) {
      results.push({ label: "Inventory Catalog", sub: "Stock & Products", to: isPathAdmin ? "/admin/products" : "/dashboard/inventory", badge: "STOCK" });
    }
    if ("users customers accounts signups".includes(q) && isPathAdmin) {
      results.push({ label: "Users & Accounts", sub: "Admin User Management", to: "/admin/users", badge: "USERS" });
    }
    if ("billing invoices pricing subscriptions".includes(q)) {
      results.push({ label: "Billing & Invoices", sub: "Plans & Revenue", to: isPathAdmin ? "/admin/billing" : "/dashboard/subscription", badge: "BILLING" });
    }

    return results.slice(0, 8);
  }, [searchQuery, navItems, allBizCategories, businesses, isPathAdmin]);

  const BrandLogo = () => (
    <Link to={dashboardLink} className="flex items-center gap-2.5 min-w-0 group">
      <img
        src={settings?.logo_url || "/logo.png"}
        alt={settings?.app_name ?? "GeFlow"}
        className="h-9 max-w-[150px] object-contain"
        onError={(e) => {
          const target = e.currentTarget as HTMLElement;
          target.style.display = "none";
          const nextEl = target.nextElementSibling as HTMLElement;
          if (nextEl) nextEl.style.display = "flex";
        }}
      />
      <div className="hidden items-center gap-2">
        <div className="h-9 w-9 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center p-1.5 shrink-0 shadow-xs overflow-hidden">
          <img src={settings?.favicon_url || "/favicon.png"} alt="Logo" className="w-full h-full object-contain" />
        </div>
        <div className="flex flex-col min-w-0">
          <span className="font-bold text-base bg-gradient-to-r from-violet-500 to-sky-400 bg-clip-text text-transparent truncate leading-none">
            {settings?.app_name ?? "GeFlow"}
          </span>
          {settings?.tagline && (
            <span className="text-[10px] text-muted-foreground font-medium truncate leading-tight mt-0.5 max-w-[130px]">
              {settings.tagline}
            </span>
          )}
        </div>
      </div>
    </Link>
  );

  const handleToggleFooterTheme = () => {
    const next = isDark ? "light" : "dark";
    setTheme(next);
    localStorage.setItem("theme", next);
    localStorage.setItem("geflow_theme", next);
    if (typeof document !== "undefined") {
      document.documentElement.classList.toggle("dark", next === "dark");
      document.documentElement.classList.toggle("light", next === "light");
    }
    window.dispatchEvent(new CustomEvent("geflow:theme-changed", { detail: { theme: next } }));
  };

  const WorkspaceSwitcher = ({ mini = false }: { mini?: boolean }) => {
    if (isPathAdmin) return null;
    return (
      <div className="p-2.5 border-b border-border/80 bg-muted/10">
        <TopBusinessEmployeeDropdown variant="sidebar" collapsed={mini} />
      </div>
    );
  };

  return (
    <div className="h-screen flex bg-background overflow-hidden">
      {/* Desktop sidebar — fixed height, internal scroll only on nav */}
      <aside className={`${collapsed ? "w-20" : "w-64"} hidden md:flex flex-col border-r border-border bg-background transition-all duration-300`}>
        <div className={`flex items-center ${collapsed ? "justify-center" : "justify-between"} p-3 border-b border-border h-16 flex-shrink-0`}>
          {!collapsed ? (
            <BrandLogo />
          ) : (
            <Link to={dashboardLink} className="h-9 w-9 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center p-1.5 shadow-xs overflow-hidden" title={settings?.app_name ?? "GeFlow"}>
              <img src={settings?.favicon_url || "/favicon.ico"} alt="Logo" className="w-full h-full object-contain" />
            </Link>
          )}
          <button onClick={() => setCollapsed(!collapsed)} className={`h-8 w-8 rounded-lg hover:bg-muted flex items-center justify-center transition-colors ${collapsed ? "ml-1" : ""}`}>
            <ChevronLeft className={`h-4 w-4 transition-transform ${collapsed ? "rotate-180" : ""}`} />
          </button>
        </div>

        <WorkspaceSwitcher mini={collapsed} />

        <nav className="flex-1 p-3 overflow-y-auto min-h-0">
          {!collapsed && <p className="text-[10px] font-bold tracking-widest text-muted-foreground px-3 mb-3 mt-2">{sidebarLabel}</p>}
          <NavList
            navItems={navItems}
            pathname={location.pathname}
            openGroups={openGroups}
            onToggleGroup={handleToggleGroup}
            isLocked={isLocked}
            mini={collapsed}
          />
        </nav>

        {!collapsed ? (
          <SidebarIdentityFooter
            profilePath={profilePath}
            profileAvatarUrl={profileAvatarUrl}
            avatarImgError={avatarImgError}
            onAvatarImgError={() => setAvatarImgError(true)}
            identityName={identityName}
            initial={initial}
            identityBadgeClass={identityBadgeClass}
            identityRole={identityRole}
            isDark={isDark}
            onToggleTheme={handleToggleFooterTheme}
            onRefresh={() => {
              handleRefresh();
            }}
            refreshing={refreshing}
            onLogout={handleLogout}
          />
        ) : (
          <div className="p-2.5 border-t border-border flex flex-col items-center gap-2 flex-shrink-0 bg-background">
            <Link
              to={profilePath}
              title={`${identityName} — View Profile`}
              className="h-10 w-10 rounded-full bg-gradient-to-br from-primary to-secondary flex items-center justify-center text-primary-foreground font-bold text-sm shadow-sm ring-2 ring-background overflow-hidden hover:ring-sky-500/60 transition-all"
            >
              {profileAvatarUrl && !avatarImgError ? (
                <img
                  src={profileAvatarUrl}
                  alt={identityName}
                  onError={() => setAvatarImgError(true)}
                  className="h-full w-full object-cover"
                />
              ) : (
                <span>{initial}</span>
              )}
            </Link>
            <button
              onClick={handleLogout}
              title="Logout"
              aria-label="Logout"
              className="h-9 w-9 rounded-xl flex items-center justify-center text-muted-foreground hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        )}
      </aside>

      {/* Mobile / tablet grouped drawer (< md only) */}
      <MobileMainMenuDrawer
        open={mobileOpen}
        onOpenChange={setMobileOpen}
        isPathAdmin={isPathAdmin}
        navItems={navItems}
        pathname={location.pathname}
        openGroups={openGroups}
        onToggleGroup={handleToggleGroup}
        isLocked={isLocked}
        brandLogo={<BrandLogo />}
        workspaceSwitcher={<WorkspaceSwitcher />}
        identityFooter={
          <SidebarIdentityFooter
            profilePath={profilePath}
            onNavigate={() => setMobileOpen(false)}
            profileAvatarUrl={profileAvatarUrl}
            avatarImgError={avatarImgError}
            onAvatarImgError={() => setAvatarImgError(true)}
            identityName={identityName}
            initial={initial}
            identityBadgeClass={identityBadgeClass}
            identityRole={identityRole}
            isDark={isDark}
            onToggleTheme={handleToggleFooterTheme}
            onRefresh={() => {
              handleRefresh();
            }}
            refreshing={refreshing}
            onLogout={handleLogout}
          />
        }
        onPrefetch={prefetchRoute}
      />

      {/* Main */}
      <div className="flex-1 flex flex-col min-w-0 h-screen">
        <AnnouncementBar audience={isPathAdmin ? "admins" : "users"} position="top" />
        <header className="h-14 md:h-16 pt-[env(safe-area-inset-top)] md:pt-0 border-b border-border bg-background flex items-center justify-between gap-2 sm:gap-3 px-2.5 sm:px-4 md:px-6 flex-shrink-0">
          {/* Compact mobile brand logo (left side) */}
          <div className="flex items-center gap-2 md:hidden min-w-0 shrink-0">
            <Link to={dashboardLink} className="flex items-center gap-1.5 min-w-0 shrink-0" aria-label={settings?.app_name ?? "GeFlow Home"}>
              <img
                src={settings?.logo_url || "/logo.png"}
                alt={settings?.app_name ?? "GeFlow"}
                className="h-7 max-w-[115px] object-contain shrink-0"
                onError={(e) => {
                  const target = e.currentTarget as HTMLElement;
                  target.style.display = "none";
                  const nextEl = target.nextElementSibling as HTMLElement;
                  if (nextEl) nextEl.style.display = "flex";
                }}
              />
              <div className="hidden items-center gap-1.5">
                <span className="font-bold text-sm bg-gradient-to-r from-violet-500 to-sky-400 bg-clip-text text-transparent truncate">
                  {settings?.app_name ?? "GeFlow"}
                </span>
              </div>
            </Link>
          </div>

          <div className="flex-1 max-w-xl relative hidden md:block">
            <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setSearchOpen(true);
              }}
              onFocus={() => setSearchOpen(true)}
              onBlur={() => setTimeout(() => setSearchOpen(false), 250)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && searchResults.length > 0) {
                  navigate(searchResults[0].to);
                  setSearchOpen(false);
                  setSearchQuery("");
                } else if (e.key === "Escape") {
                  setSearchOpen(false);
                }
              }}
              placeholder={isPathAdmin ? "Search categories, businesses, users, settings..." : "Search products, categories, pos, orders..."}
              className="w-full h-10 pl-10 pr-8 bg-muted/40 border border-border/50 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => { setSearchQuery(""); setSearchOpen(false); }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground text-xs font-bold"
              >
                ✕
              </button>
            )}

            {/* Live Search Results Dropdown */}
            {searchOpen && searchQuery.trim().length > 0 && (
              <div
                className="absolute left-0 right-0 top-12 bg-popover/95 backdrop-blur-md border border-border shadow-2xl rounded-2xl p-2 z-50 animate-in fade-in slide-in-from-top-2 max-h-80 overflow-y-auto"
                onMouseDown={(e) => e.preventDefault()}
              >
                {searchResults.length === 0 ? (
                  <div className="p-4 text-center text-xs text-muted-foreground">
                    No results found for "<span className="font-semibold text-foreground">{searchQuery}</span>".
                  </div>
                ) : (
                  <div className="space-y-1">
                    <p className="text-[10px] font-bold tracking-wider text-muted-foreground px-2.5 py-1">
                      MATCHING RESULTS ({searchResults.length})
                    </p>
                    {searchResults.map((r, idx) => (
                      <button
                        key={`${r.to}-${idx}`}
                        type="button"
                        onClick={() => {
                          navigate(r.to);
                          setSearchOpen(false);
                          setSearchQuery("");
                        }}
                        className="w-full flex items-center justify-between p-2.5 rounded-xl hover:bg-muted text-left transition-colors group cursor-pointer"
                      >
                        <div className="min-w-0 pr-2">
                          <p className="text-xs font-bold text-foreground group-hover:text-primary transition-colors truncate">
                            {r.label}
                          </p>
                          <p className="text-[11px] text-muted-foreground truncate">
                            {r.sub}
                          </p>
                        </div>
                        {r.badge && (
                          <span className="text-[9px] font-mono font-bold tracking-wider px-2 py-0.5 rounded-full bg-primary/10 text-primary shrink-0">
                            {r.badge}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
          <div className="flex items-center gap-1 sm:gap-1.5 ml-auto shrink-0 pl-1">
            {/* Mobile search trigger (< md only, opens existing search index) */}
            <button
              type="button"
              onClick={() => setMobileSearchOpen(true)}
              className="md:hidden h-10 w-10 rounded-xl hover:bg-muted flex items-center justify-center transition-colors text-muted-foreground hover:text-foreground shrink-0 cursor-pointer"
              aria-label="Search workspace"
              title="Search"
            >
              <Search className="h-4 w-4" />
            </button>
            {!isPathAdmin && (isFeatureEnabled ? isFeatureEnabled("ai") : true) && (
              <button
                onClick={() => setAiOpen(true)}
                className="cta-btn hidden md:flex h-10 pl-2.5 pr-3.5 rounded-xl bg-gradient-to-r from-violet-600 to-sky-500 hover:from-violet-500 hover:to-sky-400 text-white items-center justify-center gap-1.5 text-xs font-extrabold shadow-md shadow-violet-500/25 hover:shadow-lg hover:shadow-sky-500/30 shrink-0 cursor-pointer"
                title={aiMobileSettings.display_name || "Maryam AI Copilot"}
              >
                <Sparkles className="h-4 w-4 shrink-0" />
                <span>Maryam AI</span>
              </button>
            )}
            <button
              onClick={() => {
                const next = isDark ? "light" : "dark";
                setTheme(next);
                localStorage.setItem("theme", next);
                localStorage.setItem("geflow_theme", next);
                if (typeof document !== "undefined") {
                  document.documentElement.classList.toggle("dark", next === "dark");
                  document.documentElement.classList.toggle("light", next === "light");
                }
                window.dispatchEvent(new CustomEvent("geflow:theme-changed", { detail: { theme: next } }));
              }}
              className="hidden md:flex h-10 w-10 rounded-xl hover:bg-muted items-center justify-center transition-all hover:scale-105 shrink-0"
              aria-label="Toggle theme"
            >
              {mounted && (isDark ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-foreground" />)}
            </button>

            <Popover
              open={notifPopoverOpen}
              onOpenChange={(open) => {
                setNotifPopoverOpen(open);
                if (open && isPathAdmin) {
                  const unreadIds = notifications.filter((n) => n.unread).map((n) => n.id);
                  if (unreadIds.length > 0) {
                    setNotifications((prev) => prev.map((n) => ({ ...n, unread: false })));
                    supabase.auth.getSession().then(({ data }) => {
                      const token = data?.session?.access_token;
                      fetch("/api/admin/notifications/read", {
                        method: "POST",
                        headers: {
                          "Content-Type": "application/json",
                          ...(token ? { Authorization: `Bearer ${token}` } : {}),
                        },
                        body: JSON.stringify({ ids: unreadIds }),
                      }).catch(() => {});
                    });
                    window.dispatchEvent(new CustomEvent("geflow:admin-notifications-read", { detail: { ids: unreadIds } }));
                  }
                }
              }}
            >
              <PopoverTrigger asChild>
                <button
                  className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl hover:bg-muted/80 border border-border/50 hover:border-border flex items-center justify-center relative transition-all duration-200 cursor-pointer text-muted-foreground hover:text-foreground active:scale-95 shadow-2xs shrink-0"
                  aria-label="Notifications"
                >
                  <Bell className="h-4 w-4" />
                  {unreadCount > 0 && (
                    <span className="absolute -top-1 -right-1 h-4 min-w-4 sm:h-5 sm:min-w-5 px-1 rounded-full bg-rose-500 text-[9px] sm:text-[10px] font-extrabold text-white flex items-center justify-center shadow-xs">
                      {unreadCount > 9 ? "9+" : unreadCount}
                    </span>
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-88 sm:w-96 p-0 shadow-2xl rounded-2xl border border-border overflow-hidden bg-card">
                <div className="p-3.5 border-b border-border flex items-center justify-between bg-muted/40">
                  <div className="flex items-center gap-2.5">
                    <div className="h-8 w-8 rounded-xl bg-primary/10 text-primary border border-primary/20 flex items-center justify-center">
                      <Bell className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="font-bold text-sm leading-none text-foreground">Notifications</p>
                      <p className="text-[10px] text-muted-foreground mt-0.5">Workspace Activity &amp; Alerts</p>
                    </div>
                  </div>
                  <span className="text-[10px] font-black tracking-wider px-2.5 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20">
                    {unreadCount} NEW
                  </span>
                </div>
                <div className="max-h-96 overflow-y-auto divide-y divide-border/60">
                  {notifications.length === 0 ? (
                    <div className="p-8 text-center text-xs text-muted-foreground">
                      <Bell className="w-8 h-8 mx-auto text-muted-foreground/40 mb-2" />
                      <p className="font-semibold">No notifications right now</p>
                      <p className="text-[11px] text-muted-foreground/70 mt-0.5">You're all caught up!</p>
                    </div>
                  ) : (
                    notifications.map((n) => {
                      if (n.type === "team_invite" && n.inviteId) {
                        return (
                          <div
                            key={n.id}
                            className="p-3.5 bg-emerald-500/5 hover:bg-emerald-500/10 transition-colors border-l-4 border-l-emerald-500"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <div className="w-7 h-7 rounded-lg bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                                  <Store className="w-4 h-4" />
                                </div>
                                <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-700 dark:text-emerald-300">
                                  STORE INVITATION
                                </span>
                              </div>
                              <span className="text-[10px] text-muted-foreground font-mono">
                                {new Date(n.createdAt).toLocaleDateString()}
                              </span>
                            </div>

                            <p className="text-xs font-bold text-foreground mt-2">
                              {n.businessName || "Store Workspace"}
                            </p>
                            <p className="text-[11px] text-muted-foreground mt-0.5 leading-snug">
                              {n.ownerName || "The store owner"} invited you to join this business as{" "}
                              <strong className="text-emerald-600 dark:text-emerald-400 uppercase font-black">
                                {n.role || "staff"}
                              </strong>
                              . Accept to activate your employee access.
                            </p>

                            <div className="flex items-center gap-2 mt-3">
                              <button
                                type="button"
                                disabled={actionLoadingId === n.inviteId}
                                onClick={() => handleAcceptInvite(n.inviteId!, n.businessName, n.role)}
                                className="cta-btn flex-1 h-8 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm shadow-emerald-500/25 hover:shadow-md hover:shadow-emerald-500/35 disabled:opacity-50 cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                {actionLoadingId === n.inviteId ? "Accepting..." : "Accept Invitation"}
                              </button>
                              <button
                                type="button"
                                disabled={actionLoadingId === n.inviteId}
                                onClick={() => handleDeclineInvite(n.inviteId!)}
                                className="cta-btn-outline h-8 px-3 rounded-lg border border-border bg-card text-foreground text-xs font-semibold disabled:opacity-50 cursor-pointer"
                              >
                                Decline
                              </button>
                            </div>
                          </div>
                        );
                      }

                      if (n.type === "stock_alert") {
                        const isZero = n.alertType === "zero_stock" || n.alertType === "test_alert";
                        return (
                          <Link
                            key={n.id}
                            to={n.link || "/dashboard/out-of-stock"}
                            onClick={() => {
                              setNotifPopoverOpen(false);
                              const bizId = n.businessId || activeBusiness?.id || activeId;
                              if (bizId) {
                                markStockAlertsSeen(bizId);
                                setNotifications((prev) =>
                                  prev.map((item) => (item.id === n.id ? { ...item, unread: false } : item))
                                );
                              }
                            }}
                            className={`block p-3.5 hover:bg-muted/40 transition-colors border-l-4 ${
                              isZero ? "border-l-rose-500 bg-rose-500/5" : "border-l-amber-500 bg-amber-500/5"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <div className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 ${isZero ? "bg-rose-500/20 text-rose-500" : "bg-amber-500/20 text-amber-500"}`}>
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                </div>
                                <p className="text-xs font-bold text-foreground truncate">{n.title}</p>
                              </div>
                              {n.unread && (
                                <span className={`w-2 h-2 rounded-full shrink-0 mt-1 ${isZero ? "bg-rose-500" : "bg-amber-500"}`} />
                              )}
                            </div>
                            <p className="text-[11px] text-muted-foreground line-clamp-2 mt-1">
                              {n.description}
                            </p>
                            <p className="text-[10px] text-muted-foreground/70 mt-1 font-mono">
                              {new Date(n.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                            </p>
                          </Link>
                        );
                      }

                      return (
                        <Link
                          key={n.id}
                          to={n.link || (isPathAdmin ? "/admin/notifications" : "/dashboard/announcements/notifications")}
                          onClick={() => setNotifPopoverOpen(false)}
                          className={`block p-3.5 hover:bg-muted/40 transition-colors ${
                            n.unread ? "bg-primary/5" : ""
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-xs font-semibold text-foreground">{n.title}</p>
                            {n.unread && (
                              <span className="w-2 h-2 rounded-full bg-primary shrink-0 mt-1" />
                            )}
                          </div>
                          <p className="text-[11px] text-muted-foreground line-clamp-2 mt-0.5">
                            {n.description}
                          </p>
                          <p className="text-[10px] text-muted-foreground/70 mt-1 font-mono">
                            {new Date(n.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                          </p>
                        </Link>
                      );
                    })
                  )}
                </div>
                <div className="p-3 border-t border-border space-y-2 bg-muted/20">
                  <Link
                    to={isPathAdmin ? "/admin/notifications" : "/dashboard/announcements/notifications"}
                    onClick={() => setNotifPopoverOpen(false)}
                    className="cta-btn w-full h-10 rounded-xl bg-sky-500 hover:bg-sky-600 text-white text-xs font-semibold tracking-wide flex items-center justify-center gap-2 shadow-md shadow-sky-500/25 hover:shadow-lg hover:shadow-sky-500/35 cursor-pointer"
                  >
                    <Bell className="w-3.5 h-3.5" />
                    <span>View All Notifications &amp; Invites</span>
                  </Link>
                  {!isAdmin && (
                    <Link
                      to="/dashboard/announcements"
                      onClick={() => setNotifPopoverOpen(false)}
                      className="cta-btn-outline w-full h-9 rounded-xl border border-border bg-background text-xs font-medium text-foreground flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Megaphone className="w-3.5 h-3.5 text-muted-foreground" />
                      <span>Company Announcements</span>
                    </Link>
                  )}
                </div>
              </PopoverContent>
            </Popover>

            {/* Refresh button: hidden on mobile (<md), accessible via avatar dropdown */}
            <button
              onClick={handleRefresh}
              className="hidden md:flex h-10 w-10 rounded-xl hover:bg-muted border border-transparent hover:border-border/60 items-center justify-center transition-colors text-muted-foreground hover:text-foreground shrink-0"
              aria-label="Refresh Workspace"
              title="Refresh Workspace"
            >
              <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
            </button>

            {/* Logout button: hidden on mobile (<md), accessible via avatar dropdown & sidebar drawer */}
            <button
              onClick={handleLogout}
              className="hidden md:flex h-10 w-10 rounded-xl hover:bg-muted border border-transparent hover:border-border/60 items-center justify-center transition-colors text-muted-foreground hover:text-foreground shrink-0"
              aria-label="Logout"
              title="Logout"
            >
              <LogIn className="h-4 w-4 rotate-180" />
            </button>

            {/* User Avatar Dropdown (Desktop >= md only; mobile Profile Avatar lives at bottom of 3-dots menu drawer) */}
            <div className="hidden md:flex items-center">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    aria-label="Account profile menu"
                    data-testid="desktop-header-profile-avatar"
                    className="h-10 w-10 rounded-full bg-gradient-to-br from-primary to-secondary flex items-center justify-center text-primary-foreground font-bold text-sm ml-0.5 transition-all hover:opacity-90 shrink-0 overflow-hidden ring-2 ring-border/40"
                  >
                    {profileAvatarUrl && !avatarImgError ? (
                      <img
                        src={profileAvatarUrl}
                        alt={identityName}
                        onError={() => setAvatarImgError(true)}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <span>{initial}</span>
                    )}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuLabel>
                    <p className="font-bold">{identityName}</p>
                    <p className="text-[10px] font-bold tracking-widest text-muted-foreground mt-0.5">{identityRole}</p>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => navigate(profilePath)}>
                    <User className="h-4 w-4 mr-2" /> Profile
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate(settingsPath)}>
                    <Settings className="h-4 w-4 mr-2" /> Settings
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate(supportPath)}>
                    <LifeBuoy className="h-4 w-4 mr-2" /> Support
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={handleLogout} className="text-destructive focus:text-destructive">
                    <LogOut className="h-4 w-4 mr-2" /> Logout
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            {/* Mobile main menu trigger (< md only) */}
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="md:hidden h-10 w-10 rounded-xl hover:bg-muted flex items-center justify-center transition-colors shrink-0 cursor-pointer"
              aria-label="Open menu"
              title="Menu"
            >
              <Menu className="h-5 w-5" />
            </button>
          </div>
        </header>
        <MobileBottomOrTopNav
          scope={mobileScope}
          config={mobileNavConfig}
          position="top"
          pathname={location.pathname}
          staffRole={staffRole}
          lockedPaths={lockedPaths}
          categoryModules={categoryModules}
          activeBusinessCategory={activeBusinessCategory}
          isFeatureEnabled={isFeatureEnabled}
          onTriggerAction={handleMobileActionTrigger}
          onPrefetch={prefetchRoute}
        />
        <main
          className={`flex-1 overflow-y-auto overflow-x-hidden p-3.5 sm:p-5 md:p-8 min-w-0 w-full ${
            mobileNavConfig.enabled && mobileNavConfig.navigation_position === "bottom"
              ? "pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:pb-8"
              : ""
          }`}
        >
          {children}
        </main>
        <MobileBottomOrTopNav
          scope={mobileScope}
          config={mobileNavConfig}
          position="bottom"
          pathname={location.pathname}
          staffRole={staffRole}
          lockedPaths={lockedPaths}
          categoryModules={categoryModules}
          activeBusinessCategory={activeBusinessCategory}
          isFeatureEnabled={isFeatureEnabled}
          onTriggerAction={handleMobileActionTrigger}
          onPrefetch={prefetchRoute}
        />
        <AnnouncementBar audience={isPathAdmin ? "admins" : "users"} position="bottom" />
      </div>
      <MobileSearchDialog
        open={mobileSearchOpen}
        onOpenChange={setMobileSearchOpen}
        isPathAdmin={isPathAdmin}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        searchResults={searchResults}
      />
      <QuickAddSheet
        open={quickAddOpen}
        onOpenChange={setQuickAddOpen}
        scope={mobileScope}
        config={mobileNavConfig}
        staffRole={staffRole}
        lockedPaths={lockedPaths}
        categoryModules={categoryModules}
        activeBusinessCategory={activeBusinessCategory}
        isFeatureEnabled={isFeatureEnabled}
      />
      {!isPathAdmin && (
        <MobileScannerModal
          open={scannerOpen}
          onOpenChange={setScannerOpen}
          staffRole={staffRole}
        />
      )}
      {!isPathAdmin && aiMobileSettings.enabled_on_mobile !== false && (isFeatureEnabled ? isFeatureEnabled("ai") : true) && (
        <button
          type="button"
          onClick={() => setAiOpen(true)}
          aria-label="Open Maryam AI"
          title={aiMobileSettings.display_name || "Maryam AI"}
          className={`md:hidden fixed right-3.5 z-40 h-11 w-11 rounded-full flex items-center justify-center transition-transform active:scale-95 cursor-pointer ${
            mobileNavConfig.enabled && mobileNavConfig.navigation_position === "bottom"
              ? "bottom-[calc(4.85rem+env(safe-area-inset-bottom))]"
              : "bottom-[calc(1rem+env(safe-area-inset-bottom))]"
          }`}
        >
          <AiAssistantAvatarBadge
            avatarUrl={aiMobileSettings.avatar_url}
            displayName={aiMobileSettings.display_name || "Maryam AI"}
            sizeClassName="h-11 w-11"
            iconClassName="h-5 w-5"
            className="ring-2 ring-background shadow-xl"
          />
        </button>
      )}
      {!isPathAdmin && (isFeatureEnabled ? isFeatureEnabled("ai") : true) && (
        <AIAssistant open={aiOpen} onOpenChange={setAiOpen} />
      )}
    </div>
  );
};

export default PanelLayout;

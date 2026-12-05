import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { CategorySettings } from "@/lib/settingsHierarchy";
import { getEmployeeBusinesses } from "@/lib/teamInviteService";
import {
  getAnyStoredSupabaseUser,
  getCachedBusinessCategory,
  getCachedBusinessesForUser,
  getOfflineAuthSnapshot,
  isBrowserOnline,
  isOfflineSessionActive,
  resolveEffectiveUserId,
  saveCachedBusinessCategory,
  saveCachedBusinessesForUser,
  saveOfflineAuthSnapshot,
  wasExplicitSignOut,
} from "@/lib/offlineAuth";

export interface BusinessRow {
  id: string;
  business_name: string;
  business_address?: string | null;
  status: string;
  currency: string;
  base_currency?: string | null;
  default_tax: number;
  stock_alert_limit: number;
  category_id: string | null;
  owner_user_id?: string;
  is_staff?: boolean;
  staff_role?: string;
}

const LS_KEY = "geflow.activeBusinessId";
const LS_MODE_KEY = "geflow.workspaceMode";
const LS_OWNED_KEY = "geflow_cached_owned_businesses";
const LS_STAFF_KEY = "geflow_cached_staff_businesses";

const getCachedBusinesses = (key: string): BusinessRow[] => {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // Ignore JSON error
  }
  return [];
};

const initialStoredUser = typeof window !== "undefined" ? getAnyStoredSupabaseUser() : null;
const initialUserScoped = initialStoredUser?.id
  ? getCachedBusinessesForUser(initialStoredUser.id)
  : { owned: [], staff: [] };
const initialOwned =
  initialUserScoped.owned.length > 0 ? initialUserScoped.owned : getCachedBusinesses(LS_OWNED_KEY);
const initialStaff =
  initialUserScoped.staff.length > 0 ? initialUserScoped.staff : getCachedBusinesses(LS_STAFF_KEY);
const initialActiveId =
  (typeof window !== "undefined" ? localStorage.getItem(LS_KEY) : null) ||
  (initialOwned[0]?.id ?? null) ||
  (initialStaff[0]?.id ?? null);
const initialCatMeta = initialActiveId ? getCachedBusinessCategory(initialActiveId) : null;
const hasInitialCached = initialOwned.length > 0 || initialStaff.length > 0;

interface GlobalBusinessStore {
  owned: BusinessRow[];
  staff: BusinessRow[];
  mode: "business" | "employee";
  activeId: string | null;
  industryType: string | null;
  categoryName: string | null;
  categorySettings: CategorySettings | null;
  enabledModules: string[] | null;
  enabledFeatures: string[] | null;
  loading: boolean;
  hasLoaded: boolean;
  currentUserId: string | null;
}

const store: GlobalBusinessStore = {
  owned: initialOwned,
  staff: initialStaff,
  mode: ((typeof window !== "undefined" ? localStorage.getItem(LS_MODE_KEY) : null) as "business" | "employee") || "business",
  activeId: initialActiveId,
  industryType: initialCatMeta?.industryType ?? null,
  categoryName: initialCatMeta?.categoryName ?? null,
  categorySettings: initialCatMeta?.categorySettings ?? null,
  enabledModules: initialCatMeta?.enabledModules ?? null,
  enabledFeatures: initialCatMeta?.enabledFeatures ?? null,
  loading: !hasInitialCached,
  hasLoaded: hasInitialCached,
  currentUserId: initialStoredUser?.id ?? null,
};

const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch (e) {
      console.error("Error in useActiveBusiness listener:", e);
    }
  });
}

let isFetching = false;
let fetchPromise: Promise<void> | null = null;
let lastFetchTime = 0;
const FETCH_COOLDOWN_MS = 6000;

async function fetchBusinessData(force = false): Promise<void> {
  if (isFetching && fetchPromise) {
    return fetchPromise;
  }

  // Prevent thrashing and flickering from multiple mounting components
  if (!force && store.hasLoaded && Date.now() - lastFetchTime < FETCH_COOLDOWN_MS) {
    return;
  }

  isFetching = true;
  lastFetchTime = Date.now();
  const prevSnapshot = `${store.activeId}|${store.mode}|${store.loading}|${store.owned.length}|${store.staff.length}|${store.industryType}|${store.categoryName}`;
  fetchPromise = (async () => {
    try {
      let user: any = null;
      let token: string | null = null;
      if (typeof supabase?.auth?.getSession === "function") {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        user = session?.user;
        token = session?.access_token || null;
      }

      if (!user && typeof supabase?.auth?.getUser === "function") {
        const { data: userData } = await supabase.auth.getUser();
        user = userData?.user;
      }

      if (!user) {
        const effectiveUid = await resolveEffectiveUserId();
        if (effectiveUid && !wasExplicitSignOut()) {
          const snap = getOfflineAuthSnapshot(effectiveUid);
          user = {
            id: effectiveUid,
            email: snap?.email || getAnyStoredSupabaseUser()?.email || undefined,
          };
        } else {
          // Only clear store if explicitly signed out or never logged in
          if (!store.currentUserId || wasExplicitSignOut()) {
            store.owned = [];
            store.staff = [];
            store.activeId = null;
            store.loading = false;
            store.hasLoaded = true;
            notifyListeners();
          }
          return;
        }
      }

      // Strict per-user isolation: if user changed or store had unverified businesses, purge immediately
      if (store.currentUserId !== user.id) {
        store.owned = store.owned.filter((b) => b.owner_user_id === user.id);
        store.staff = [];
        if (!store.owned.some((b) => b.id === store.activeId)) {
          store.activeId = null;
        }
      }

      store.currentUserId = user.id;

      // Offline short-circuit: restore from per-user cached stores + cached category metadata
      if (!isBrowserOnline()) {
        const userCached = getCachedBusinessesForUser(user.id);
        let offlineOwned = userCached.owned.length > 0 ? userCached.owned : store.owned.filter((b) => b.owner_user_id === user.id);
        let offlineStaff = userCached.staff.length > 0 ? userCached.staff : store.staff;
        if (offlineOwned.length === 0) {
          offlineOwned = getCachedBusinesses(LS_OWNED_KEY).filter((b) => b.owner_user_id === user.id);
        }
        if (offlineStaff.length === 0) {
          offlineStaff = getCachedBusinesses(LS_STAFF_KEY);
        }
        offlineStaff = offlineStaff.filter((sb) => !offlineOwned.some((ob) => ob.id === sb.id));

        store.owned = offlineOwned;
        store.staff = offlineStaff;
        const offlineMode = (localStorage.getItem(LS_MODE_KEY) as "business" | "employee") || store.mode || "business";
        store.mode = offlineMode;
        const activePool = offlineMode === "employee" ? offlineStaff : offlineOwned;
        const savedId = localStorage.getItem(LS_KEY);
        const chosen = activePool.find((r) => r.id === savedId)?.id || activePool[0]?.id || null;
        store.activeId = chosen;
        if (chosen) {
          const catMeta = getCachedBusinessCategory(chosen);
          if (catMeta) {
            store.industryType = catMeta.industryType;
            store.categoryName = catMeta.categoryName;
            store.categorySettings = catMeta.categorySettings;
            store.enabledModules = catMeta.enabledModules;
            store.enabledFeatures = catMeta.enabledFeatures;
          }
        }
        store.loading = false;
        store.hasLoaded = true;
        return;
      }

      // 1. Fetch businesses owned by current user
      let ownedData: any[] | null = null;
      let ownedErr: any = null;
      try {
        const res = await supabase
          .from("businesses")
          .select("id, business_name, business_address, status, currency, base_currency, default_tax, stock_alert_limit, category_id, owner_user_id")
          .eq("owner_user_id", user.id)
          .order("created_at", { ascending: true });
        ownedData = res.data;
        ownedErr = res.error;
      } catch (qErr) {
        ownedErr = qErr;
      }

      let staffRows: BusinessRow[] = [];

      if (ownedErr || !ownedData || ownedData.length === 0) {
        try {
          if (!token && typeof supabase?.auth?.getSession === "function") {
            const { data: sessionData } = await supabase.auth.getSession();
            token = sessionData?.session?.access_token || null;
          }
          const apiRes = await fetch("/api/user/businesses", {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
          });
          if (apiRes.ok) {
            const apiJson = await apiRes.json();
            if (apiJson?.success) {
              if (Array.isArray(apiJson.owned) && apiJson.owned.length > 0) ownedData = apiJson.owned;
              if (Array.isArray(apiJson.staff)) staffRows = apiJson.staff;
            }
          }
        } catch (apiErr) {
          console.warn("Notice calling /api/user/businesses fallback:", apiErr);
        }
      }

      let ownedRows: BusinessRow[] = (ownedData ?? []) as BusinessRow[];

      // 2. Fetch businesses where user is invited as staff / member
      try {
        const { data: directStaff } = await supabase
          .from("business_staff")
          .select("business_id, role, status")
          .eq("user_id", user.id)
          .eq("status", "active");

        if (directStaff && directStaff.length > 0) {
          const bizIds = directStaff.map((s) => s.business_id);
          const { data: staffBizs } = await supabase
            .from("businesses")
            .select("id, business_name, business_address, status, currency, base_currency, default_tax, stock_alert_limit, category_id, owner_user_id")
            .in("id", bizIds);

          if (staffBizs) {
            staffBizs.forEach((b) => {
              const s = directStaff.find((x) => x.business_id === b.id);
              if (!staffRows.some((sr) => sr.id === b.id)) {
                staffRows.push({ ...b, is_staff: true, staff_role: s?.role || "cashier" });
              }
            });
          }
        }
      } catch {
        /* ignore */
      }

      // Also check business_members table
      try {
        const { data: directMembers } = await supabase
          .from("business_members")
          .select("business_id, role, status")
          .eq("user_id", user.id)
          .eq("status", "active");

        if (directMembers && directMembers.length > 0) {
          const bizIds = directMembers.map((s) => s.business_id);
          const { data: memberBizs } = await supabase
            .from("businesses")
            .select("id, business_name, business_address, status, currency, base_currency, default_tax, stock_alert_limit, category_id, owner_user_id")
            .in("id", bizIds);

          if (memberBizs) {
            memberBizs.forEach((b) => {
              const m = directMembers.find((x) => x.business_id === b.id);
              if (!staffRows.some((sr) => sr.id === b.id)) {
                staffRows.push({ ...b, is_staff: true, staff_role: m?.role || "cashier" });
              }
            });
          }
        }
      } catch {
        /* ignore */
      }

      // 2. Fetch businesses where user is invited as staff member
      // Find direct support_team_members for user.id
      const userIdsToCheck = new Set<string>([user.id]);

      // Also check if any profile with matching email exists that was invited before user signup
      if (user.email) {
        const { data: invitedProfiles } = await supabase
          .from("profiles")
          .select("user_id")
          .eq("email", user.email);

        if (invitedProfiles) {
          invitedProfiles.forEach((p) => {
            if (p.user_id) userIdsToCheck.add(p.user_id);
          });
        }
      }

      const { data: staffMemberships, error: staffErr } = await supabase
        .from("support_team_members")
        .select("id, user_id, appointed_by_user_id, role, is_active")
        .in("user_id", Array.from(userIdsToCheck))
        .eq("is_active", true);

      if (staffErr) {
        console.warn("Error fetching staff memberships:", staffErr);
      }

      if (staffMemberships && staffMemberships.length > 0) {
        // If any membership was stored under another user_id for the same email, link it to user.id
        for (const sm of staffMemberships) {
          if (sm.user_id !== user.id) {
            await supabase
              .from("support_team_members")
              .update({ user_id: user.id })
              .eq("id", sm.id);
          }
        }

        const specificBizIds = new Set<string>();
        const fallbackOwnerIds = new Set<string>();

        staffMemberships.forEach((sm) => {
          if (sm.role && sm.role.includes("::")) {
            const [, bId] = sm.role.split("::");
            if (bId) specificBizIds.add(bId);
          } else if (sm.appointed_by_user_id) {
            fallbackOwnerIds.add(sm.appointed_by_user_id);
          }
        });

        const bizQueries = [];
        if (specificBizIds.size > 0) {
          bizQueries.push(
            supabase
              .from("businesses")
              .select("id, business_name, business_address, status, currency, base_currency, default_tax, stock_alert_limit, category_id, owner_user_id")
              .in("id", Array.from(specificBizIds))
          );
        }
        if (fallbackOwnerIds.size > 0) {
          bizQueries.push(
            supabase
              .from("businesses")
              .select("id, business_name, business_address, status, currency, base_currency, default_tax, stock_alert_limit, category_id, owner_user_id")
              .in("owner_user_id", Array.from(fallbackOwnerIds))
          );
        }

        if (bizQueries.length > 0) {
          const results = await Promise.all(bizQueries);
          const combinedBizMap = new Map<string, any>();
          results.forEach((res) => {
            if (res.data) {
              res.data.forEach((b: any) => combinedBizMap.set(b.id, b));
            }
          });

          staffRows = Array.from(combinedBizMap.values()).map((b) => {
            const membership =
              staffMemberships.find((m) => m.role?.endsWith("::" + b.id)) ||
              staffMemberships.find((m) => m.appointed_by_user_id === b.owner_user_id);
            const rawRole = membership?.role || "cashier";
            const cleanRole = rawRole.includes("::") ? rawRole.split("::")[0] : rawRole;
            return {
              ...b,
              is_staff: true,
              staff_role: cleanRole,
            };
          });
        }
      }

      // Merge verified employee businesses from team service (guarantees real names)
      try {
        const apiStaff = await getEmployeeBusinesses(user?.id, user?.email);
        if (apiStaff && apiStaff.length > 0) {
          apiStaff.forEach((as) => {
            const existingIndex = staffRows.findIndex((sr) => sr.id === as.id);
            if (existingIndex >= 0) {
              staffRows[existingIndex] = { ...staffRows[existingIndex], ...as };
            } else {
              staffRows.push(as);
            }
          });
        }
      } catch (staffErr) {
        console.warn("Notice loading api staff businesses:", staffErr);
      }

      // If fetch returned empty due to error, token refresh gap, or network drop, preserve existing businesses belonging to this user
      if (ownedRows.length === 0 && store.owned.length > 0) {
        ownedRows = store.owned.filter((ob) => ob.owner_user_id === user.id);
      } else if (ownedRows.length === 0) {
        try {
          const cached = localStorage.getItem(LS_OWNED_KEY);
          if (cached) {
            const parsed = JSON.parse(cached);
            if (Array.isArray(parsed) && parsed.length > 0) {
              ownedRows = parsed.filter((ob: any) => ob.owner_user_id === user.id);
            }
          }
        } catch {
          /* ignore cache read error */
        }
      }

      if (staffRows.length === 0 && store.staff.length > 0) {
        staffRows = store.staff;
      } else if (staffRows.length === 0) {
        try {
          const cached = localStorage.getItem(LS_STAFF_KEY);
          if (cached) {
            const parsed = JSON.parse(cached);
            if (Array.isArray(parsed) && parsed.length > 0) {
              staffRows = parsed;
            }
          }
        } catch {
          /* ignore cache read error */
        }
      }

      // Deduplicate: If a business is already in ownedRows, it MUST NOT be in staffRows!
      staffRows = staffRows.filter((sb) => !ownedRows.some((ob) => ob.id === sb.id));

      // If user has no owned businesses, keep ownedRows empty so user is guided to business setup
      store.owned = ownedRows;
      store.staff = staffRows;
      saveCachedBusinessesForUser(user.id, ownedRows, staffRows);
      try {
        localStorage.setItem(LS_OWNED_KEY, JSON.stringify(ownedRows));
        localStorage.setItem(LS_STAFF_KEY, JSON.stringify(staffRows));
      } catch {
        // Ignore storage errors
      }

      // Determine active pool based on stored mode
      let currentMode = (localStorage.getItem(LS_MODE_KEY) as "business" | "employee") || store.mode;
      store.mode = currentMode;

      // Auto switch mode only on initial state if user has no stores in current mode and hasn't explicitly chosen business mode
      const explicitMode = typeof window !== "undefined" ? localStorage.getItem(LS_MODE_KEY) : null;
      const pathname = typeof window !== "undefined" ? window.location.pathname : "";
      const isSetupRoute =
        pathname.startsWith("/setup") ||
        pathname.startsWith("/business-setup") ||
        pathname.startsWith("/business/setup") ||
        pathname.startsWith("/onboarding");

      if (currentMode === "business" && ownedRows.length === 0 && staffRows.length > 0) {
        if (explicitMode === "business" || isSetupRoute) {
          currentMode = "business";
          store.mode = "business";
        } else {
          currentMode = "employee";
          store.mode = "employee";
          localStorage.setItem(LS_MODE_KEY, "employee");
        }
      } else if (currentMode === "employee" && staffRows.length === 0 && ownedRows.length > 0) {
        currentMode = "business";
        store.mode = "business";
        localStorage.setItem(LS_MODE_KEY, "business");
      }

      const activePool = currentMode === "employee" ? staffRows : ownedRows;

      // Select active business ID
      const savedId = localStorage.getItem(LS_KEY);
      const exists = activePool.find((r) => r.id === savedId);
      const chosen = exists ? exists.id : (activePool[0]?.id || null);

      if (chosen) {
        store.activeId = chosen;
        try {
          localStorage.setItem(LS_KEY, chosen);
          localStorage.setItem("geflow_active_business_id", chosen);
        } catch {
          // Ignore storage errors
        }
      } else {
        store.activeId = null;
        try {
          localStorage.removeItem(LS_KEY);
          localStorage.removeItem("geflow_active_business_id");
        } catch {
          // Ignore storage errors
        }
      }

      // Sync active staff role for permission gates
      const activeRow = activePool.find((r) => r.id === chosen);
      if (currentMode === "employee" && activeRow?.staff_role) {
        localStorage.setItem("geflow_cached_staff_role", activeRow.staff_role);
        localStorage.setItem("geflow_employee_role", activeRow.staff_role);
      } else if (currentMode === "employee") {
        localStorage.setItem("geflow_cached_staff_role", "cashier");
        localStorage.setItem("geflow_employee_role", "cashier");
      } else if (currentMode === "business") {
        localStorage.setItem("geflow_cached_staff_role", "owner");
      }

      // Load category settings if category_id exists
      if (activeRow?.category_id) {
        const { data: cat } = await supabase
          .from("business_categories")
          .select("id, industry_type, name, currency, default_tax, stock_alert_limit, enabled_modules, enabled_features")
          .eq("id", activeRow.category_id)
          .maybeSingle();

        store.industryType = (cat?.industry_type as string) ?? null;
        store.categoryName = (cat?.name as string) ?? null;
        store.categorySettings = cat
          ? {
              id: cat.id,
              name: cat.name,
              industry_type: cat.industry_type,
              currency: cat.currency,
              default_tax: cat.default_tax,
              stock_alert_limit: cat.stock_alert_limit,
            }
          : null;
        store.enabledModules = (cat?.enabled_modules as string[]) ?? null;
        store.enabledFeatures = (cat?.enabled_features as string[]) ?? null;

        if (chosen && cat) {
          saveCachedBusinessCategory(chosen, {
            categoryId: activeRow.category_id,
            industryType: store.industryType,
            categoryName: store.categoryName,
            categorySettings: store.categorySettings,
            enabledModules: store.enabledModules,
            enabledFeatures: store.enabledFeatures,
          });
        }
      } else {
        store.industryType = null;
        store.categoryName = null;
        store.categorySettings = null;
        store.enabledModules = null;
        store.enabledFeatures = null;
      }

      saveOfflineAuthSnapshot({
        userId: user.id,
        email: user.email,
        activeMode: currentMode,
      });

      store.loading = false;
      store.hasLoaded = true;
    } catch (err) {
      console.warn("Failed to load active business:", err);
      store.loading = false;
      store.hasLoaded = true;
    } finally {
      isFetching = false;
      fetchPromise = null;
      const nextSnapshot = `${store.activeId}|${store.mode}|${store.loading}|${store.owned.length}|${store.staff.length}|${store.industryType}|${store.categoryName}`;
      if (force || prevSnapshot !== nextSnapshot) {
        notifyListeners();
      }
    }
  })();

  return fetchPromise;
}

// Initialize single realtime subscriber
let isRealtimeSubscribed = false;
function ensureRealtime() {
  if (isRealtimeSubscribed) return;
  isRealtimeSubscribed = true;

  try {
    const channelId = `active_business_global_sync_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    supabase
      .channel(channelId)
      .on("postgres_changes", { event: "*", schema: "public", table: "businesses" }, () => {
        fetchBusinessData();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "support_team_members" }, () => {
        fetchBusinessData();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "business_categories" }, () => {
        fetchBusinessData();
      })
      .subscribe();
  } catch (err) {
    console.warn("Notice subscribing to active business realtime sync:", err);
  }

  supabase.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED" || event === "USER_UPDATED") {
      fetchBusinessData();
    } else if (event === "SIGNED_OUT") {
      if (!wasExplicitSignOut() && (!isBrowserOnline() || isOfflineSessionActive())) {
        return;
      }
      store.owned = [];
      store.staff = [];
      store.activeId = null;
      store.currentUserId = null;
      store.loading = false;
      store.hasLoaded = true;
      try {
        localStorage.removeItem(LS_KEY);
        localStorage.removeItem(LS_OWNED_KEY);
        localStorage.removeItem(LS_STAFF_KEY);
      } catch {
        // Ignore storage errors
      }
      notifyListeners();
    }
  });

  let customSyncTimeout: any = null;
  const handleCustomSync = () => {
    if (customSyncTimeout) clearTimeout(customSyncTimeout);
    customSyncTimeout = setTimeout(() => {
      fetchBusinessData(true);
    }, 50);
  };

  window.addEventListener("geflow:business-updated", handleCustomSync);
  window.addEventListener("geflow:settings-changed", handleCustomSync);
  window.addEventListener("geflow:team-invite-accepted", handleCustomSync);
  window.addEventListener("geflow:invitation-sent", handleCustomSync);
  window.addEventListener("geflow:invitation-resent", handleCustomSync);
  window.addEventListener("panel:refresh", handleCustomSync);
  window.addEventListener("online", handleCustomSync);
}

export const useActiveBusiness = () => {
  const [, setTick] = useState(0);

  useEffect(() => {
    ensureRealtime();
    const update = () => setTick((t) => t + 1);
    listeners.add(update);

    // Ensure fresh data on initial mount without thrashing already loaded state
    if (!isFetching && !store.hasLoaded) {
      fetchBusinessData();
    }

    return () => {
      listeners.delete(update);
    };
  }, []);

  const setWorkspaceMode = useCallback((newMode: "business" | "employee") => {
    localStorage.setItem(LS_MODE_KEY, newMode);
    store.mode = newMode;

    const pool = newMode === "employee" ? store.staff : store.owned;
    const stillThere = pool.find((b) => b.id === store.activeId);
    const newChosen = stillThere ? stillThere.id : pool[0]?.id || null;

    store.activeId = newChosen;
    if (newChosen) {
      localStorage.setItem(LS_KEY, newChosen);
    } else {
      localStorage.removeItem(LS_KEY);
    }

    const activeRow = pool.find((r) => r.id === newChosen);
    if (newMode === "employee" && activeRow?.staff_role) {
      localStorage.setItem("geflow_cached_staff_role", activeRow.staff_role);
      localStorage.setItem("geflow_employee_role", activeRow.staff_role);
    } else if (newMode === "employee") {
      localStorage.setItem("geflow_cached_staff_role", "cashier");
      localStorage.setItem("geflow_employee_role", "cashier");
    } else if (newMode === "business") {
      localStorage.setItem("geflow_cached_staff_role", "owner");
    }

    notifyListeners();
    window.dispatchEvent(new CustomEvent("geflow:mode-changed", { detail: { mode: newMode } }));
    window.dispatchEvent(new CustomEvent("geflow:business-changed", { detail: { businessId: newChosen } }));
  }, []);

  const setActive = useCallback((id: string) => {
    localStorage.setItem(LS_KEY, id);
    store.activeId = id;
    const pool = store.mode === "employee" ? store.staff : store.owned;
    const activeRow = pool.find((r) => r.id === id);
    if (store.mode === "employee" && activeRow?.staff_role) {
      localStorage.setItem("geflow_cached_staff_role", activeRow.staff_role);
      localStorage.setItem("geflow_employee_role", activeRow.staff_role);
    } else if (store.mode === "business") {
      localStorage.setItem("geflow_cached_staff_role", "owner");
    }
    notifyListeners();
    window.dispatchEvent(new CustomEvent("geflow:business-changed", { detail: { businessId: id } }));
  }, []);

  const reload = useCallback(() => {
    return fetchBusinessData(true);
  }, []);

  const pool = store.mode === "employee" ? store.staff : store.owned;
  const active = pool.find((b) => b.id === store.activeId) ?? null;

  return {
    businesses: pool,
    ownedBusinesses: store.owned,
    staffBusinesses: store.staff,
    workspaceMode: store.mode,
    setWorkspaceMode,
    active,
    activeBusiness: active,
    activeId: store.activeId,
    setActive,
    industryType: store.industryType,
    categoryName: store.categoryName,
    categorySettings: store.categorySettings,
    enabledModules: store.enabledModules,
    enabledFeatures: store.enabledFeatures,
    loading: store.loading,
    hasLoaded: store.hasLoaded,
    reload,
    refresh: reload,
  };
};

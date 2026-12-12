import { supabase } from "@/integrations/supabase/client";

const SNAPSHOT_KEY = "geflow.offlineAuthSnapshot";
const SNAPSHOT_USER_PREFIX = "geflow.offlineAuthSnapshot.";
const EXPLICIT_SIGNOUT_KEY = "geflow.explicitSignOut";
const OFFLINE_SESSION_ACTIVE_KEY = "geflow.offlineSessionActive";
const PLAN_CACHE_PREFIX = "geflow.cachedPlan.";
const BIZ_CAT_CACHE_PREFIX = "geflow.cachedBizCategory.";
const OWNED_BIZ_USER_PREFIX = "geflow.cachedOwnedBiz.";
const STAFF_BIZ_USER_PREFIX = "geflow.cachedStaffBiz.";

export interface OfflineAuthSnapshot {
  userId: string;
  email: string;
  fullName?: string | null;
  avatarUrl?: string | null;
  isAdmin?: boolean;
  activeMode?: "business" | "employee";
  updatedAt: number;
}

export interface CachedPlanSnapshot {
  planId: "free" | "standard" | "premium" | "lifetime";
  rawPlan: string;
  paidTier: string | null;
  planCycle: "monthly" | "yearly" | "lifetime" | "custom";
  subscriptionStatus: string | null;
  expiryDate: string | null;
  nextRenewalDate: string | null;
  cancelAtPeriodEnd: boolean;
  autoRenew: boolean;
  isExpired: boolean;
  previousPaidPlan: string | null;
  previousExpiryDate: string | null;
  fullName: string | null;
  email: string | null;
  userId: string | null;
  isAdmin?: boolean;
  updatedAt: number;
}

export interface CachedCategoryMeta {
  categoryId: string | null;
  industryType: string | null;
  categoryName: string | null;
  categorySettings: {
    id: string;
    name: string;
    industry_type: string;
    currency: string;
    default_tax: number;
    stock_alert_limit: number;
  } | null;
  enabledModules: string[] | null;
  enabledFeatures: string[] | null;
  updatedAt: number;
}

export function isBrowserOnline(): boolean {
  if (typeof navigator === "undefined") return true;
  return navigator.onLine !== false;
}

export function wasExplicitSignOut(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(EXPLICIT_SIGNOUT_KEY) === "1";
  } catch {
    return false;
  }
}

export function clearExplicitSignOutFlag(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(EXPLICIT_SIGNOUT_KEY);
  } catch {
    /* ignore */
  }
}

export function setOfflineSessionActive(active: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (active) {
      localStorage.setItem(OFFLINE_SESSION_ACTIVE_KEY, "1");
    } else {
      localStorage.removeItem(OFFLINE_SESSION_ACTIVE_KEY);
    }
  } catch {
    /* ignore */
  }
}

export function isOfflineSessionActive(): boolean {
  if (typeof window === "undefined" || wasExplicitSignOut()) return false;
  try {
    return localStorage.getItem(OFFLINE_SESSION_ACTIVE_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveOfflineAuthSnapshot(
  input: Partial<OfflineAuthSnapshot> & { userId: string; email?: string | null }
): void {
  if (typeof window === "undefined" || !input.userId) return;
  try {
    clearExplicitSignOutFlag();
    const existing = getOfflineAuthSnapshot(input.userId);
    const next: OfflineAuthSnapshot = {
      userId: input.userId,
      email: (input.email ?? existing?.email ?? "").trim().toLowerCase(),
      fullName: input.fullName !== undefined ? input.fullName : existing?.fullName ?? null,
      avatarUrl: input.avatarUrl !== undefined ? input.avatarUrl : existing?.avatarUrl ?? null,
      isAdmin: input.isAdmin !== undefined ? input.isAdmin : existing?.isAdmin,
      activeMode: input.activeMode !== undefined ? input.activeMode : existing?.activeMode,
      updatedAt: Date.now(),
    };
    const serialized = JSON.stringify(next);
    localStorage.setItem(SNAPSHOT_KEY, serialized);
    localStorage.setItem(`${SNAPSHOT_USER_PREFIX}${input.userId}`, serialized);
    localStorage.setItem("geflow.user_id", input.userId);
    if (next.email) {
      localStorage.setItem("geflow.user_email", next.email);
    }
  } catch {
    /* ignore storage errors */
  }
}

export function getOfflineAuthSnapshot(userId?: string): OfflineAuthSnapshot | null {
  if (typeof window === "undefined" || wasExplicitSignOut()) return null;
  try {
    const raw = userId
      ? localStorage.getItem(`${SNAPSHOT_USER_PREFIX}${userId}`) || localStorage.getItem(SNAPSHOT_KEY)
      : localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OfflineAuthSnapshot;
    if (!parsed?.userId) return null;
    if (userId && parsed.userId !== userId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function getAnyStoredSupabaseUser(): {
  id: string;
  email?: string;
  fullName?: string;
  accessToken?: string;
} | null {
  if (typeof window === "undefined" || wasExplicitSignOut()) return null;
  try {
    const knownKeys = [
      "sb-jwdztevnodxoeyhcmrnf-auth-token",
      "sb-gvkvljxhufsrgyfsqrkc-auth-token",
      "supabase.auth.token",
    ];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith("sb-") && k.endsWith("-auth-token") && !knownKeys.includes(k)) {
        knownKeys.push(k);
      }
    }

    for (const key of knownKeys) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      const session = parsed?.currentSession || parsed?.session || parsed;
      const user = session?.user;
      if (user?.id) {
        return {
          id: String(user.id),
          email: user.email ? String(user.email) : undefined,
          fullName:
            typeof user.user_metadata?.full_name === "string"
              ? user.user_metadata.full_name
              : undefined,
          accessToken: typeof session?.access_token === "string" ? session.access_token : undefined,
        };
      }
    }
  } catch {
    /* ignore parse errors */
  }

  const snap = getOfflineAuthSnapshot();
  if (snap?.userId) {
    return {
      id: snap.userId,
      email: snap.email || undefined,
      fullName: snap.fullName || undefined,
    };
  }
  return null;
}

export function canResumeOfflineAccount(email?: string): OfflineAuthSnapshot | null {
  if (wasExplicitSignOut()) return null;
  let snap = getOfflineAuthSnapshot();
  if (!snap) {
    const stored = getAnyStoredSupabaseUser();
    if (stored?.id) {
      snap = {
        userId: stored.id,
        email: (stored.email || localStorage.getItem("geflow.user_email") || "").trim().toLowerCase(),
        fullName: stored.fullName || null,
        updatedAt: Date.now(),
      };
    }
  }
  if (!snap?.userId) return null;
  if (email !== undefined) {
    const clean = email.trim().toLowerCase();
    if (!clean || snap.email.trim().toLowerCase() !== clean) {
      return null;
    }
  }
  return snap;
}

export async function resolveEffectiveUserId(): Promise<string | null> {
  if (wasExplicitSignOut()) return null;

  try {
    if (typeof supabase?.auth?.getSession === "function") {
      const { data } = await supabase.auth.getSession();
      if (data?.session?.user?.id) {
        return data.session.user.id;
      }
    }
  } catch {
    /* fallback below */
  }

  try {
    if (typeof supabase?.auth?.getUser === "function") {
      const { data } = await supabase.auth.getUser();
      if (data?.user?.id) {
        return data.user.id;
      }
    }
  } catch {
    /* fallback below */
  }

  const stored = getAnyStoredSupabaseUser();
  if (stored?.id) return stored.id;

  const snap = getOfflineAuthSnapshot();
  if (snap?.userId) return snap.userId;

  if (typeof window !== "undefined") {
    try {
      const lsUid = localStorage.getItem("geflow.user_id");
      if (lsUid) return lsUid;
    } catch {
      /* ignore */
    }
  }

  return null;
}

export function clearOfflineAuthSnapshot(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(EXPLICIT_SIGNOUT_KEY, "1");
    localStorage.removeItem(OFFLINE_SESSION_ACTIVE_KEY);
    localStorage.removeItem(SNAPSHOT_KEY);

    const keysToRemove: string[] = [
      "geflow.user_id",
      "geflow.user_email",
      "geflow_is_admin",
      "geflow_admin_auth",
      "geflow_cached_owned_businesses",
      "geflow_cached_staff_businesses",
      "geflow_staff_businesses",
      "geflow.activeBusinessId",
      "geflow_active_business_id",
      "geflow_cached_staff_role",
      "geflow_employee_role",
    ];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(SNAPSHOT_USER_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    /* ignore */
  }
}

export function saveCachedUserPlan(
  userId: string,
  snapshot: Omit<CachedPlanSnapshot, "updatedAt">
): void {
  if (typeof window === "undefined" || !userId) return;
  try {
    const payload: CachedPlanSnapshot = {
      ...snapshot,
      userId,
      updatedAt: Date.now(),
    };
    localStorage.setItem(`${PLAN_CACHE_PREFIX}${userId}`, JSON.stringify(payload));
  } catch {
    /* ignore */
  }
}

export function getCachedUserPlan(userId: string): CachedPlanSnapshot | null {
  if (typeof window === "undefined" || !userId || wasExplicitSignOut()) return null;
  try {
    const raw = localStorage.getItem(`${PLAN_CACHE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedPlanSnapshot;
    if (!parsed?.planId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveCachedBusinessCategory(
  businessId: string,
  meta: Omit<CachedCategoryMeta, "updatedAt">
): void {
  if (typeof window === "undefined" || !businessId) return;
  try {
    const payload: CachedCategoryMeta = {
      ...meta,
      updatedAt: Date.now(),
    };
    localStorage.setItem(`${BIZ_CAT_CACHE_PREFIX}${businessId}`, JSON.stringify(payload));
  } catch {
    /* ignore */
  }
}

export function getCachedBusinessCategory(businessId: string): CachedCategoryMeta | null {
  if (typeof window === "undefined" || !businessId || wasExplicitSignOut()) return null;
  try {
    const raw = localStorage.getItem(`${BIZ_CAT_CACHE_PREFIX}${businessId}`);
    if (!raw) return null;
    return JSON.parse(raw) as CachedCategoryMeta;
  } catch {
    return null;
  }
}

export function saveCachedBusinessesForUser(userId: string, owned: any[], staff: any[]): void {
  if (typeof window === "undefined" || !userId) return;
  try {
    localStorage.setItem(`${OWNED_BIZ_USER_PREFIX}${userId}`, JSON.stringify(owned || []));
    localStorage.setItem(`${STAFF_BIZ_USER_PREFIX}${userId}`, JSON.stringify(staff || []));
  } catch {
    /* ignore */
  }
}

export function getCachedBusinessesForUser(userId: string): { owned: any[]; staff: any[] } {
  if (typeof window === "undefined" || !userId || wasExplicitSignOut()) {
    return { owned: [], staff: [] };
  }
  try {
    const rawOwned = localStorage.getItem(`${OWNED_BIZ_USER_PREFIX}${userId}`);
    const rawStaff = localStorage.getItem(`${STAFF_BIZ_USER_PREFIX}${userId}`);
    const owned = rawOwned ? JSON.parse(rawOwned) : [];
    const staff = rawStaff ? JSON.parse(rawStaff) : [];
    return {
      owned: Array.isArray(owned) ? owned : [],
      staff: Array.isArray(staff) ? staff : [],
    };
  } catch {
    return { owned: [], staff: [] };
  }
}

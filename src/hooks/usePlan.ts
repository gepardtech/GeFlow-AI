import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import {
  getAnyStoredSupabaseUser,
  getCachedUserPlan,
  isBrowserOnline,
  isOfflineSessionActive,
  resolveEffectiveUserId,
  saveCachedUserPlan,
  saveOfflineAuthSnapshot,
  wasExplicitSignOut,
} from "@/lib/offlineAuth";

export type PlanId = "free" | "standard" | "premium" | "lifetime";

export interface PlanSummary {
  id: PlanId;
  label: string;
}

export interface PlanState {
  loading: boolean;
  planId: PlanId;
  rawPlan: string;
  paidTier: string | null;
  plan: PlanSummary;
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
  isPremiumOrLifetime: boolean;
  isStandardOrHigher: boolean;
  isLifetime: boolean;
  isPaid: boolean;
  refreshPlan: () => Promise<void>;
}

const PLAN_LABELS: Record<string, string> = {
  free: "Free",
  standard: "Standard",
  standard_monthly: "Standard (Monthly)",
  standard_yearly: "Standard (Yearly)",
  standard_custom: "Standard (Custom)",
  standard_trial: "Standard (Trial)",
  standard_lifetime: "Standard (Lifetime)",
  premium: "Premium",
  premium_monthly: "Premium (Monthly)",
  premium_yearly: "Premium (Yearly)",
  premium_custom: "Premium (Custom)",
  premium_trial: "Premium (Trial)",
  premium_lifetime: "Premium (Lifetime)",
  pro: "Premium",
  lifetime: "Lifetime VIP",
  unlimited: "Unlimited Lifetime",
};

export const normalizePlan = (raw?: string | null): PlanId => {
  const p = (raw || "free").toLowerCase().trim();
  if (!p || p === "free") return "free";
  if (p === "lifetime" || p === "unlimited") return "lifetime";
  if (p === "premium_lifetime" || p.startsWith("premium") || p.includes("premium") || p === "pro" || p.startsWith("pro_")) return "premium";
  if (p === "standard_lifetime" || p.startsWith("standard") || p.includes("standard")) return "standard";
  return "free";
};

const toSummary = (id: PlanId, raw?: string): PlanSummary => ({
  id,
  label: (raw && PLAN_LABELS[raw.toLowerCase()]) || PLAN_LABELS[id] || "Standard",
});

interface InternalPlanStore {
  loading: boolean;
  hasLoadedFromSupabase: boolean;
  planId: PlanId;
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
}

const initialStoredUser = typeof window !== "undefined" ? getAnyStoredSupabaseUser() : null;
const initialCachedPlan = initialStoredUser?.id ? getCachedUserPlan(initialStoredUser.id) : null;

const planStore: InternalPlanStore = {
  loading: !initialCachedPlan,
  hasLoadedFromSupabase: false,
  planId: initialCachedPlan?.planId ?? "free",
  rawPlan: initialCachedPlan?.rawPlan ?? "free",
  paidTier: initialCachedPlan?.paidTier ?? null,
  planCycle: initialCachedPlan?.planCycle ?? "monthly",
  subscriptionStatus: initialCachedPlan?.subscriptionStatus ?? null,
  expiryDate: initialCachedPlan?.expiryDate ?? null,
  nextRenewalDate: initialCachedPlan?.nextRenewalDate ?? null,
  cancelAtPeriodEnd: initialCachedPlan?.cancelAtPeriodEnd ?? false,
  autoRenew: initialCachedPlan?.autoRenew ?? false,
  isExpired: initialCachedPlan?.isExpired ?? false,
  previousPaidPlan: initialCachedPlan?.previousPaidPlan ?? null,
  previousExpiryDate: initialCachedPlan?.previousExpiryDate ?? null,
  fullName: initialCachedPlan?.fullName ?? initialStoredUser?.fullName ?? null,
  email: initialCachedPlan?.email ?? initialStoredUser?.email ?? null,
  userId: initialCachedPlan?.userId ?? initialStoredUser?.id ?? null,
};

const listeners = new Set<() => void>();

function notifyPlanListeners() {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      /* ignore */
    }
  });
}

let isPlanFetching = false;
let planFetchPromise: Promise<void> | null = null;

function applyCachedPlanWithExpiryGuard(cached: NonNullable<ReturnType<typeof getCachedUserPlan>>) {
  const isLifetimePlan =
    cached.planId === "lifetime" ||
    cached.planCycle === "lifetime" ||
    String(cached.rawPlan || "").toLowerCase().includes("lifetime");
  const expMs = cached.expiryDate ? new Date(cached.expiryDate).getTime() : NaN;
  const expiredOffline =
    !isLifetimePlan &&
    cached.planId !== "free" &&
    Number.isFinite(expMs) &&
    expMs <= Date.now();

  if (expiredOffline) {
    planStore.planId = "free";
    planStore.rawPlan = "free";
    planStore.paidTier = null;
    planStore.planCycle = "monthly";
    planStore.subscriptionStatus = "expired";
    planStore.expiryDate = null;
    planStore.nextRenewalDate = null;
    planStore.cancelAtPeriodEnd = false;
    planStore.autoRenew = false;
    planStore.isExpired = true;
    planStore.previousPaidPlan = cached.rawPlan || cached.planId;
    planStore.previousExpiryDate = cached.expiryDate;
  } else {
    planStore.planId = cached.planId;
    planStore.rawPlan = cached.rawPlan;
    planStore.paidTier = cached.paidTier;
    planStore.planCycle = cached.planCycle;
    planStore.subscriptionStatus = cached.subscriptionStatus;
    planStore.expiryDate = cached.expiryDate;
    planStore.nextRenewalDate = cached.nextRenewalDate;
    planStore.cancelAtPeriodEnd = cached.cancelAtPeriodEnd;
    planStore.autoRenew = cached.autoRenew;
    planStore.isExpired = cached.isExpired;
    planStore.previousPaidPlan = cached.previousPaidPlan;
    planStore.previousExpiryDate = cached.previousExpiryDate;
  }
  planStore.fullName = cached.fullName;
  planStore.email = cached.email;
  planStore.userId = cached.userId;
}

async function fetchAuthoritativePlan(): Promise<void> {
  if (isPlanFetching && planFetchPromise) {
    return planFetchPromise;
  }

  isPlanFetching = true;
  planFetchPromise = (async () => {
    try {
      let token: string | null = null;
      let user: any = null;
      if (typeof supabase?.auth?.getSession === "function") {
        const { data: sessionData } = await supabase.auth.getSession();
        token = sessionData?.session?.access_token || null;
        user = sessionData?.session?.user || null;
      }
      if (!user && typeof supabase?.auth?.getUser === "function") {
        const { data: authData } = await supabase.auth.getUser();
        user = authData?.user || null;
      }

      if (!user && !token) {
        const effectiveUid = await resolveEffectiveUserId();
        const storedUser = getAnyStoredSupabaseUser();
        const cached = effectiveUid ? getCachedUserPlan(effectiveUid) : null;

        if (effectiveUid && !wasExplicitSignOut() && (cached || !isBrowserOnline() || isOfflineSessionActive())) {
          if (cached) {
            applyCachedPlanWithExpiryGuard(cached);
          } else if (storedUser) {
            planStore.userId = storedUser.id;
            planStore.email = storedUser.email ?? planStore.email;
            planStore.fullName = storedUser.fullName ?? planStore.fullName;
          }
          planStore.loading = false;
          planStore.hasLoadedFromSupabase = true;
          notifyPlanListeners();
          return;
        }

        planStore.loading = false;
        planStore.hasLoadedFromSupabase = true;
        planStore.planId = "free";
        planStore.rawPlan = "free";
        planStore.paidTier = null;
        planStore.planCycle = "monthly";
        planStore.subscriptionStatus = "free";
        planStore.expiryDate = null;
        planStore.nextRenewalDate = null;
        planStore.cancelAtPeriodEnd = false;
        planStore.autoRenew = false;
        planStore.isExpired = false;
        planStore.previousPaidPlan = null;
        planStore.previousExpiryDate = null;
        planStore.fullName = null;
        planStore.email = null;
        planStore.userId = null;
        notifyPlanListeners();
        return;
      }

      if (user) {
        planStore.userId = user.id;
        planStore.email = user.email ?? null;
        planStore.fullName = (user.user_metadata?.full_name as string) || null;

        if (!isBrowserOnline()) {
          const cached = getCachedUserPlan(user.id);
          if (cached) {
            applyCachedPlanWithExpiryGuard(cached);
          }
          planStore.loading = false;
          planStore.hasLoadedFromSupabase = true;
          notifyPlanListeners();
          return;
        }
      }

      let isAdmin = user?.email?.toLowerCase() === "gepardwebs@gmail.com";
      let resolvedPlan: PlanId = "free";
      let resolvedRaw = "free";
      let resolvedPaidTier: string | null = null;
      let resolvedCycle: "monthly" | "yearly" | "lifetime" | "custom" = "monthly";

      // 1. Authoritative backend lifecycle check FIRST whenever session token is available
      let serverAuthoritativeResolved = false;
      if (token) {
        try {
          const planRes = await fetch("/api/user/plan", {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (planRes.ok) {
            const planJson = await planRes.json();
            if (planJson?.success && planJson.planId) {
              serverAuthoritativeResolved = true;
              resolvedPlan = normalizePlan(planJson.planId);
              resolvedRaw = planJson.rawPlan || planJson.planId;
              resolvedPaidTier = planJson.paidTier || (resolvedRaw.includes("standard") ? "standard" : resolvedRaw.includes("premium") ? "premium" : null);
              const cy = String(planJson.planCycle || "").toLowerCase();
              resolvedCycle = cy === "lifetime" ? "lifetime" : cy === "yearly" ? "yearly" : cy === "custom" ? "custom" : "monthly";
              planStore.subscriptionStatus = planJson.status || null;
              planStore.expiryDate = planJson.expiryDate || null;
              planStore.nextRenewalDate = planJson.nextRenewalDate || null;
              planStore.cancelAtPeriodEnd = Boolean(planJson.cancelAtPeriodEnd);
              planStore.autoRenew = Boolean(planJson.autoRenew);
              planStore.isExpired = Boolean(planJson.isExpired);
              planStore.previousPaidPlan = planJson.previousPaidPlan || null;
              planStore.previousExpiryDate = planJson.previousExpiryDate || null;
              if (planJson.fullName) planStore.fullName = planJson.fullName;
              if (planJson.email) planStore.email = planJson.email;
              if (planJson.userId) planStore.userId = planJson.userId;
              if (planJson.isAdmin) isAdmin = true;
            }
          }
        } catch {
          /* fallback to direct Supabase queries below */
        }
      }

      // 2. Direct Supabase fallback if backend plan endpoint did not resolve
      if (!serverAuthoritativeResolved && user) {
        try {
          const { data: profData } = await supabase
            .from("profiles")
            .select("full_name, email, plan")
            .eq("user_id", user.id)
            .maybeSingle();

          if (profData?.full_name) planStore.fullName = profData.full_name;
          if (profData?.email) planStore.email = profData.email;
        } catch {
          /* ignore */
        }

        if (!isAdmin) {
          try {
            const { data: roleRow } = await supabase
              .from("user_roles")
              .select("role")
              .eq("user_id", user.id)
              .eq("role", "admin")
              .maybeSingle();
            isAdmin = Boolean(roleRow);
          } catch {
            /* ignore */
          }
        }

        if (isAdmin) {
          resolvedPlan = "lifetime";
          resolvedRaw = "premium_lifetime";
          resolvedPaidTier = "premium";
          resolvedCycle = "lifetime";
          planStore.subscriptionStatus = "lifetime";
          planStore.isExpired = false;
        } else {
          const subRes = await supabase
            .from("subscriptions")
            .select("tier, cycle, status, next_billing_date, current_period_end, start_date, created_at" as any)
            .eq("owner_user_id", user.id)
            .in("status", ["active", "trialing"])
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          let subData: any = subRes.data;
          if (!subData && subRes.error) {
            const baseSubRes = await supabase
              .from("subscriptions")
              .select("tier, cycle, status, next_billing_date, created_at")
              .eq("owner_user_id", user.id)
              .in("status", ["active", "trialing"])
              .order("created_at", { ascending: false })
              .limit(1)
              .maybeSingle();
            subData = baseSubRes.data;
          }

          const subCycleNorm = String(subData?.cycle || "").toLowerCase();
          const subTierNorm = String(subData?.tier || "").toLowerCase();
          const subIsLifetime = subCycleNorm === "lifetime" || subTierNorm.includes("lifetime");
          let resolvedEndIso: string | null = subData?.next_billing_date || (subData as any)?.current_period_end || null;
          if (!resolvedEndIso && !subIsLifetime && subData && subTierNorm && subTierNorm !== "free") {
            const startRaw = (subData as any)?.start_date || (subData as any)?.created_at;
            if (startRaw) {
              const startDt = new Date(startRaw);
              if (Number.isFinite(startDt.getTime())) {
                const addMonths = subCycleNorm === "yearly" ? 12 : 1;
                startDt.setUTCMonth(startDt.getUTCMonth() + addMonths);
                resolvedEndIso = startDt.toISOString();
              }
            }
          }
          const endMs = resolvedEndIso ? new Date(resolvedEndIso).getTime() : NaN;
          const subIsExpired = !subIsLifetime && Number.isFinite(endMs) && endMs <= Date.now();

          if (subData && !subIsExpired) {
            const subPlanRaw = subData.tier
              ? subData.tier === "free"
                ? "free"
                : subData.cycle && !String(subData.tier).includes("_")
                ? `${subData.tier}_${subData.cycle}`
                : String(subData.tier)
              : "free";
            resolvedPlan = subIsLifetime ? "lifetime" : normalizePlan(subPlanRaw);
            resolvedRaw = subPlanRaw;
            resolvedPaidTier = subTierNorm.includes("standard") ? "standard" : subTierNorm.includes("premium") || subTierNorm.includes("pro") ? "premium" : null;
            resolvedCycle = subIsLifetime ? "lifetime" : subCycleNorm === "yearly" ? "yearly" : subCycleNorm === "custom" ? "custom" : "monthly";
            planStore.subscriptionStatus = resolvedPlan === "lifetime" ? "lifetime" : String(subData.status || "active").toLowerCase();
            planStore.expiryDate = resolvedEndIso;
            planStore.nextRenewalDate = subIsLifetime ? null : resolvedEndIso;
            planStore.isExpired = false;
          } else {
            resolvedPlan = "free";
            resolvedRaw = "free";
            resolvedPaidTier = null;
            resolvedCycle = "monthly";
            planStore.subscriptionStatus = subIsExpired ? "expired" : "free";
            planStore.expiryDate = null;
            planStore.nextRenewalDate = null;
            planStore.isExpired = subIsExpired;
            if (subIsExpired && subData?.tier) {
              planStore.previousPaidPlan = `${subData.tier}_${subData.cycle || "monthly"}`;
              planStore.previousExpiryDate = resolvedEndIso;
            }
          }
        }
      }

      const activeUid = planStore.userId || user?.id;
      if (!serverAuthoritativeResolved && resolvedPlan === "free" && activeUid) {
        const cached = getCachedUserPlan(activeUid);
        if (cached && cached.planId !== "free" && !isBrowserOnline()) {
          applyCachedPlanWithExpiryGuard(cached);
          resolvedPlan = planStore.planId;
          resolvedRaw = planStore.rawPlan;
          resolvedPaidTier = planStore.paidTier;
          resolvedCycle = planStore.planCycle;
        }
      }

      planStore.planId = resolvedPlan;
      planStore.rawPlan = resolvedRaw;
      planStore.paidTier = resolvedPaidTier;
      planStore.planCycle = resolvedCycle;
      planStore.hasLoadedFromSupabase = true;
      planStore.loading = false;

      if (activeUid) {
        saveCachedUserPlan(activeUid, {
          planId: resolvedPlan,
          rawPlan: resolvedRaw,
          paidTier: resolvedPaidTier,
          planCycle: resolvedCycle,
          subscriptionStatus: planStore.subscriptionStatus,
          expiryDate: planStore.expiryDate,
          nextRenewalDate: planStore.nextRenewalDate,
          cancelAtPeriodEnd: planStore.cancelAtPeriodEnd,
          autoRenew: planStore.autoRenew,
          isExpired: planStore.isExpired,
          previousPaidPlan: planStore.previousPaidPlan,
          previousExpiryDate: planStore.previousExpiryDate,
          fullName: planStore.fullName,
          email: planStore.email,
          userId: activeUid,
          isAdmin,
        });
        saveOfflineAuthSnapshot({
          userId: activeUid,
          email: planStore.email,
          fullName: planStore.fullName,
          isAdmin,
        });
      }
    } catch (err) {
      console.error("Failed to resolve plan from Supabase:", err);
      planStore.loading = false;
      planStore.hasLoadedFromSupabase = true;
    } finally {
      isPlanFetching = false;
      planFetchPromise = null;
      notifyPlanListeners();
    }
  })();

  return planFetchPromise;
}

let isGlobalPlanSubscribed = false;
function setupGlobalPlanSubscriber() {
  if (isGlobalPlanSubscribed) return;
  isGlobalPlanSubscribed = true;

  supabase.auth.onAuthStateChange((event) => {
    if (
      event === "SIGNED_IN" ||
      event === "TOKEN_REFRESHED" ||
      event === "USER_UPDATED"
    ) {
      fetchAuthoritativePlan();
    } else if (event === "SIGNED_OUT") {
      if (!wasExplicitSignOut() && (!isBrowserOnline() || isOfflineSessionActive())) {
        return;
      }
      planStore.planId = "free";
      planStore.rawPlan = "free";
      planStore.paidTier = null;
      planStore.planCycle = "monthly";
      planStore.subscriptionStatus = "free";
      planStore.expiryDate = null;
      planStore.nextRenewalDate = null;
      planStore.cancelAtPeriodEnd = false;
      planStore.autoRenew = false;
      planStore.isExpired = false;
      planStore.previousPaidPlan = null;
      planStore.previousExpiryDate = null;
      planStore.fullName = null;
      planStore.email = null;
      planStore.userId = null;
      planStore.loading = false;
      planStore.hasLoadedFromSupabase = true;
      notifyPlanListeners();
    }
  });

  try {
    const channelId = `global_user_plan_sync_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    supabase
      .channel(channelId)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "profiles" },
        () => fetchAuthoritativePlan()
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "subscriptions" },
        () => fetchAuthoritativePlan()
      )
      .subscribe();
  } catch (err) {
    console.warn("Notice subscribing to plan realtime changes:", err);
  }

  window.addEventListener("geflow:plan-changed", () => {
    fetchAuthoritativePlan();
  });
  window.addEventListener("geflow:cache-purged", () => {
    fetchAuthoritativePlan();
  });
  window.addEventListener("online", () => {
    fetchAuthoritativePlan();
  });
}

/**
 * Current user plan — backend-authoritative via /api/user/plan + Supabase subscriptions.
 */
export const usePlan = (): PlanState => {
  const [, setTick] = useState(0);

  useEffect(() => {
    setupGlobalPlanSubscriber();

    const handleChange = () => setTick((t) => t + 1);
    listeners.add(handleChange);

    if (!planStore.hasLoadedFromSupabase && !isPlanFetching) {
      fetchAuthoritativePlan();
    }

    return () => {
      listeners.delete(handleChange);
    };
  }, []);

  const refreshPlan = useCallback(async () => {
    await fetchAuthoritativePlan();
  }, []);

  const planId = planStore.planId;
  const rawPlan = planStore.rawPlan || planId;
  const paidTier = planStore.paidTier || (rawPlan.includes("standard") ? "standard" : rawPlan.includes("premium") ? "premium" : null);
  const isPremiumOrLifetime = planId === "premium" || planId === "lifetime";
  const isStandardOrHigher = planId === "standard" || isPremiumOrLifetime;
  const isLifetime = planId === "lifetime" || rawPlan.includes("lifetime") || rawPlan === "unlimited";
  const isPaid = planId !== "free" && rawPlan !== "free";

  return {
    loading: planStore.loading,
    planId,
    rawPlan,
    paidTier,
    plan: toSummary(planId, rawPlan),
    planCycle: planStore.planCycle,
    subscriptionStatus: planStore.subscriptionStatus,
    expiryDate: planStore.expiryDate,
    nextRenewalDate: planStore.nextRenewalDate,
    cancelAtPeriodEnd: planStore.cancelAtPeriodEnd,
    autoRenew: planStore.autoRenew,
    isExpired: planStore.isExpired,
    previousPaidPlan: planStore.previousPaidPlan,
    previousExpiryDate: planStore.previousExpiryDate,
    fullName: planStore.fullName,
    email: planStore.email,
    userId: planStore.userId,
    isPremiumOrLifetime,
    isStandardOrHigher,
    isLifetime,
    isPaid,
    refreshPlan,
  };
};
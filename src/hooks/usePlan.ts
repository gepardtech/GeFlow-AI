import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";

export type PlanId = "free" | "standard" | "premium" | "lifetime";

export interface PlanSummary {
  id: PlanId;
  label: string;
}

export interface PlanState {
  loading: boolean;
  planId: PlanId;
  plan: PlanSummary;
  planCycle: "monthly" | "yearly" | "lifetime";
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
  standard_lifetime: "Standard (Lifetime)",
  premium: "Premium",
  premium_monthly: "Premium (Monthly)",
  premium_yearly: "Premium (Yearly)",
  premium_lifetime: "Premium (Lifetime)",
  lifetime: "Lifetime VIP",
  unlimited: "Unlimited Lifetime",
};

export const normalizePlan = (raw?: string | null): PlanId => {
  const p = (raw || "free").toLowerCase().trim();
  if (!p || p === "free") return "free";
  if (p === "lifetime" || p === "unlimited") return "lifetime";
  if (p === "premium_lifetime" || p.startsWith("premium") || p.includes("premium")) return "premium";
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
  planCycle: "monthly" | "yearly" | "lifetime";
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

const planStore: InternalPlanStore = {
  loading: true,
  hasLoadedFromSupabase: false,
  planId: "free",
  rawPlan: "free",
  planCycle: "monthly",
  subscriptionStatus: null,
  expiryDate: null,
  nextRenewalDate: null,
  cancelAtPeriodEnd: false,
  autoRenew: false,
  isExpired: false,
  previousPaidPlan: null,
  previousExpiryDate: null,
  fullName: null,
  email: null,
  userId: null,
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

async function fetchAuthoritativePlan(): Promise<void> {
  if (isPlanFetching && planFetchPromise) {
    return planFetchPromise;
  }

  isPlanFetching = true;
  planFetchPromise = (async () => {
    try {
      const { data: authData } = await supabase.auth.getUser();
      const user = authData?.user;

      if (!user) {
        planStore.loading = false;
        planStore.hasLoadedFromSupabase = true;
        planStore.planId = "free";
        planStore.rawPlan = "free";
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

      planStore.userId = user.id;
      planStore.email = user.email ?? null;
      planStore.fullName = (user.user_metadata?.full_name as string) || null;

      // 1. Profile from Supabase (identity metadata only — never overrides missing/expired subscription)
      const { data: profData } = await supabase
        .from("profiles")
        .select("full_name, email, plan")
        .eq("user_id", user.id)
        .maybeSingle();

      if (profData?.full_name) planStore.fullName = profData.full_name;
      if (profData?.email) planStore.email = profData.email;

      // 2. Admin → lifetime
      let isAdmin = user.email?.toLowerCase() === "gepardwebs@gmail.com";
      if (!isAdmin) {
        const { data: roleRow } = await supabase
          .from("user_roles")
          .select("role")
          .eq("user_id", user.id)
          .eq("role", "admin")
          .maybeSingle();
        isAdmin = Boolean(roleRow);
      }

      // 3. Active subscription from Supabase (validate expiry date strictly)
      const { data: subData } = await supabase
        .from("subscriptions")
        .select("tier, cycle, status, next_billing_date")
        .eq("owner_user_id", user.id)
        .eq("status", "active")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      let resolvedPlan: PlanId = "free";
      let resolvedRaw = "free";
      let resolvedCycle: "monthly" | "yearly" | "lifetime" = "monthly";

      if (isAdmin) {
        resolvedPlan = "lifetime";
        resolvedRaw = "premium_lifetime";
        resolvedCycle = "lifetime";
        planStore.subscriptionStatus = "lifetime";
        planStore.isExpired = false;
      } else {
        const subCycleNorm = String(subData?.cycle || "").toLowerCase();
        const subTierNorm = String(subData?.tier || "").toLowerCase();
        const subIsLifetime = subCycleNorm === "lifetime" || subTierNorm.includes("lifetime");
        const endMs = subData?.next_billing_date ? new Date(subData.next_billing_date).getTime() : NaN;
        const subIsExpired = !subIsLifetime && Number.isFinite(endMs) && endMs <= Date.now();

        if (subData && !subIsExpired) {
          const subPlanRaw = subData.tier
            ? subData.tier === "free"
              ? "free"
              : subData.cycle && !String(subData.tier).includes("_")
              ? `${subData.tier}_${subData.cycle}`
              : String(subData.tier)
            : "free";
          resolvedPlan = normalizePlan(subPlanRaw);
          resolvedRaw = subPlanRaw;
          resolvedCycle = subIsLifetime ? "lifetime" : subCycleNorm === "yearly" ? "yearly" : "monthly";
          planStore.subscriptionStatus = resolvedPlan === "lifetime" ? "lifetime" : "active";
          planStore.expiryDate = subData.next_billing_date || null;
          planStore.nextRenewalDate = subIsLifetime ? null : subData.next_billing_date || null;
          planStore.isExpired = false;
        } else {
          resolvedPlan = "free";
          resolvedRaw = "free";
          resolvedCycle = "monthly";
          planStore.subscriptionStatus = subIsExpired ? "expired" : "free";
          planStore.isExpired = subIsExpired;
        }

        // Authoritative backend lifecycle check (single source of truth)
        try {
          const { data: sessionData } = await supabase.auth.getSession();
          const token = sessionData?.session?.access_token;
          if (token) {
            const planRes = await fetch("/api/user/plan", {
              headers: { Authorization: `Bearer ${token}` },
            });
            if (planRes.ok) {
              const planJson = await planRes.json();
              if (planJson?.success && planJson.planId) {
                resolvedPlan = normalizePlan(planJson.planId);
                resolvedRaw = planJson.rawPlan || planJson.planId;
                const cy = String(planJson.planCycle || "").toLowerCase();
                resolvedCycle = cy === "lifetime" ? "lifetime" : cy === "yearly" ? "yearly" : "monthly";
                planStore.subscriptionStatus = planJson.status || null;
                planStore.expiryDate = planJson.expiryDate || null;
                planStore.nextRenewalDate = planJson.nextRenewalDate || null;
                planStore.cancelAtPeriodEnd = Boolean(planJson.cancelAtPeriodEnd);
                planStore.autoRenew = Boolean(planJson.autoRenew);
                planStore.isExpired = Boolean(planJson.isExpired);
                planStore.previousPaidPlan = planJson.previousPaidPlan || null;
                planStore.previousExpiryDate = planJson.previousExpiryDate || null;
                if (planJson.fullName) planStore.fullName = planJson.fullName;
              }
            }
          }
        } catch {
          /* ignore network errors */
        }
      }

      planStore.planId = resolvedPlan;
      planStore.rawPlan = resolvedRaw;
      planStore.planCycle = resolvedCycle;
      planStore.hasLoadedFromSupabase = true;
      planStore.loading = false;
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
      planStore.planId = "free";
      planStore.rawPlan = "free";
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
  const isPremiumOrLifetime = planId === "premium" || planId === "lifetime";
  const isStandardOrHigher = planId === "standard" || isPremiumOrLifetime;
  const isLifetime = planId === "lifetime" || rawPlan.includes("lifetime") || rawPlan === "unlimited";
  const isPaid = planId !== "free" && rawPlan !== "free";

  return {
    loading: planStore.loading,
    planId,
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
import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { isCoreModule } from "@/lib/panelNav";
import {
  getCachedBusinessCategory,
  isBrowserOnline,
  resolveEffectiveUserId,
  saveCachedBusinessCategory,
} from "@/lib/offlineAuth";

const LS_KEY = "geflow.activeBusinessId";

export interface BusinessModulesState {
  loading: boolean;
  /** enabled module ids for the active business category. null = no category yet (allow defaults) */
  modules: string[] | null;
  /** enabled feature ids for the active business category */
  features: string[];
  hasModule: (id: string) => boolean;
  hasFeature: (id: string) => boolean;
}

/**
 * Resolves which dashboard modules/features are appointed by the admin for the
 * active business's category (admin > Business Categories > enabled modules).
 * Core SaaS modules (Subscription, Settings, Support, Dashboard, etc.) are always granted.
 */
export const useBusinessModules = (): BusinessModulesState => {
  const initialBizId = typeof window !== "undefined" ? localStorage.getItem(LS_KEY) : null;
  const initialCached = initialBizId ? getCachedBusinessCategory(initialBizId) : null;

  const [modules, setModules] = useState<string[] | null>(initialCached?.enabledModules ?? null);
  const [features, setFeatures] = useState<string[]>(initialCached?.enabledFeatures ?? []);
  const [loading, setLoading] = useState(!initialCached);

  const load = useCallback(async () => {
    try {
      const effectiveUid = await resolveEffectiveUserId();
      if (!effectiveUid) {
        setModules(null);
        setFeatures([]);
        setLoading(false);
        return;
      }

      const saved = localStorage.getItem(LS_KEY);
      if (saved) {
        const cached = getCachedBusinessCategory(saved);
        if (cached && !isBrowserOnline()) {
          setModules(cached.enabledModules);
          setFeatures(cached.enabledFeatures ?? []);
          setLoading(false);
          return;
        }
      }

      if (!isBrowserOnline()) {
        setLoading(false);
        return;
      }

      let categoryId: string | null = null;
      let resolvedBizId: string | null = saved;

      if (saved) {
        const { data: directBiz } = await supabase
          .from("businesses")
          .select("id, category_id")
          .eq("id", saved)
          .maybeSingle();

        if (directBiz) {
          categoryId = directBiz.category_id;
          resolvedBizId = directBiz.id;
        }
      }

      if (!categoryId) {
        const { data: bizRows } = await supabase
          .from("businesses")
          .select("id, category_id, created_at")
          .eq("owner_user_id", effectiveUid)
          .order("created_at", { ascending: true });

        const rows = bizRows ?? [];
        const activeBiz = rows.find((r) => r.id === saved) ?? rows[0];
        categoryId = activeBiz?.category_id ?? null;
        if (activeBiz?.id) resolvedBizId = activeBiz.id;
      }

      if (!categoryId) {
        setModules(null);
        setFeatures([]);
        setLoading(false);
        return;
      }

      const { data: cat } = await supabase
        .from("business_categories")
        .select("id, industry_type, name, currency, default_tax, stock_alert_limit, enabled_modules, enabled_features")
        .eq("id", categoryId)
        .maybeSingle();

      const nextModules = (cat?.enabled_modules as string[]) ?? [];
      const nextFeatures = (cat?.enabled_features as string[]) ?? [];
      setModules(nextModules);
      setFeatures(nextFeatures);

      if (resolvedBizId && cat) {
        const existing = getCachedBusinessCategory(resolvedBizId);
        saveCachedBusinessCategory(resolvedBizId, {
          categoryId,
          industryType: (cat.industry_type as string) ?? existing?.industryType ?? null,
          categoryName: (cat.name as string) ?? existing?.categoryName ?? null,
          categorySettings: existing?.categorySettings ?? {
            id: cat.id,
            name: cat.name,
            industry_type: cat.industry_type,
            currency: cat.currency,
            default_tax: cat.default_tax,
            stock_alert_limit: cat.stock_alert_limit,
          },
          enabledModules: nextModules,
          enabledFeatures: nextFeatures,
        });
      }
      setLoading(false);
    } catch {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const onChange = () => load();
    window.addEventListener("geflow:business-changed", onChange);
    window.addEventListener("geflow:business-updated", onChange);
    window.addEventListener("online", onChange);
    const channelId = `biz_modules_rt_${Math.random().toString(36).slice(2, 9)}`;
    const ch = supabase
      .channel(channelId)
      .on("postgres_changes", { event: "*", schema: "public", table: "business_categories" }, () => load())
      .on("postgres_changes", { event: "*", schema: "public", table: "businesses" }, () => load())
      .subscribe();
    return () => {
      window.removeEventListener("geflow:business-changed", onChange);
      window.removeEventListener("geflow:business-updated", onChange);
      window.removeEventListener("online", onChange);
      supabase.removeChannel(ch);
    };
  }, [load]);

  return {
    loading,
    modules,
    features,
    hasModule: (id: string) => {
      if (isCoreModule(id)) return true;
      return modules === null ? true : modules.includes(id);
    },
    hasFeature: (id: string) => features.includes(id),
  };
};

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import {
  CORE_V1_PANEL_CODES,
  USER_FEATURE_KEY_CODES,
  resolveVersionTargetForModule,
  type FeatureVersionTarget,
} from "@/lib/featureCatalog";

export interface PublicFeatureModule {
  id: string;
  module_code: string;
  name: string;
  function_group: string;
  description: string | null;
  global_active: boolean;
  plan_free: boolean;
  plan_standard: boolean;
  plan_premium: boolean;
  version_target?: FeatureVersionTarget;
  lifecycle_phase?: string;
}

function isRowEnabledForPlan(row: PublicFeatureModule, planId?: string): boolean {
  if (!row.global_active) return false;
  const p = String(planId ?? "free").toLowerCase().trim();
  if (p === "premium" || p === "lifetime" || p === "unlimited" || p.startsWith("premium_")) {
    return Boolean(row.plan_premium);
  }
  if (p === "standard" || p.startsWith("standard_")) {
    return Boolean(row.plan_standard);
  }
  return Boolean(row.plan_free);
}

/**
 * Live platform Feature Control synchronized between Admin (`/admin/features`) and the User Panel.
 * Reads Supabase `public_feature_modules` + `/api/feature-modules` (with V1–V5 version metadata),
 * subscribes to Supabase Realtime changes, custom browser broadcast events, and storage sync events.
 */
export const usePlatformFeatures = (planId?: string) => {
  const [rows, setRows] = useState<PublicFeatureModule[]>([]);
  const [loading, setLoading] = useState(true);
  const [versionStamp, setVersionStamp] = useState(0);

  const load = useCallback(async () => {
    try {
      const [{ data, error }, apiRes] = await Promise.all([
        supabase
          .from("public_feature_modules")
          .select(
            "id, module_code, name, function_group, description, global_active, plan_free, plan_standard, plan_premium"
          ),
        typeof fetch === "function"
          ? fetch("/api/feature-modules")
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null)
          : Promise.resolve(null),
      ]);

      const apiModules: any[] =
        apiRes?.success && Array.isArray(apiRes.modules) ? apiRes.modules : [];
      const apiByCode = new Map<string, any>(
        apiModules.map((m) => [String(m.module_code || "").toUpperCase().trim(), m])
      );

      let mergedRows: PublicFeatureModule[] = [];

      if (!error && Array.isArray(data) && data.length > 0) {
        mergedRows = (data as PublicFeatureModule[]).map((row) => {
          const codeKey = String(row.module_code || "").toUpperCase().trim();
          const apiMatch = apiByCode.get(codeKey);
          return {
            ...row,
            version_target: resolveVersionTargetForModule(
              row.module_code,
              row.function_group,
              apiMatch?.version_target,
              apiMatch?.lifecycle_phase
            ),
            lifecycle_phase: apiMatch?.lifecycle_phase,
          };
        });

        // Include any modules returned by /api/feature-modules not yet present in public_feature_modules
        const seenCodes = new Set(
          mergedRows.map((r) => String(r.module_code || "").toUpperCase().trim())
        );
        for (const am of apiModules) {
          const codeKey = String(am.module_code || "").toUpperCase().trim();
          if (codeKey && !seenCodes.has(codeKey)) {
            mergedRows.push({
              id: am.id,
              module_code: am.module_code,
              name: am.name,
              function_group: am.function_group,
              description: am.description ?? null,
              global_active: Boolean(am.global_active),
              plan_free: Boolean(am.plan_free),
              plan_standard: Boolean(am.plan_standard),
              plan_premium: Boolean(am.plan_premium),
              version_target: resolveVersionTargetForModule(
                am.module_code,
                am.function_group,
                am.version_target,
                am.lifecycle_phase
              ),
              lifecycle_phase: am.lifecycle_phase,
            });
          }
        }
      } else if (apiModules.length > 0) {
        mergedRows = apiModules.map((am) => ({
          id: am.id,
          module_code: am.module_code,
          name: am.name,
          function_group: am.function_group,
          description: am.description ?? null,
          global_active: Boolean(am.global_active),
          plan_free: Boolean(am.plan_free),
          plan_standard: Boolean(am.plan_standard),
          plan_premium: Boolean(am.plan_premium),
          version_target: resolveVersionTargetForModule(
            am.module_code,
            am.function_group,
            am.version_target,
            am.lifecycle_phase
          ),
          lifecycle_phase: am.lifecycle_phase,
        }));
      } else {
        if (error) {
          console.error("Failed to load public_feature_modules:", error.message);
        }
        mergedRows = [];
      }

      setRows(mergedRows);
      setVersionStamp((v) => v + 1);
    } catch (err) {
      console.error("public_feature_modules load exception:", err);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    load();

    const channelId = `pub_features_rt_${Math.random().toString(36).slice(2, 9)}`;
    const ch =
      typeof supabase?.channel === "function"
        ? supabase
            .channel(channelId)
            .on(
              "postgres_changes",
              { event: "*", schema: "public", table: "public_feature_modules" },
              () => {
                load();
              }
            )
            .subscribe()
        : null;

    const onFeatureRefresh = () => {
      load();
    };
    const onStorageSync = (e: StorageEvent) => {
      if (e.key === "geflow:features-sync-ts") {
        load();
      }
    };

    window.addEventListener("geflow:features-updated", onFeatureRefresh);
    window.addEventListener("geflow:plan-changed", onFeatureRefresh);
    window.addEventListener("geflow:data-refresh", onFeatureRefresh);
    window.addEventListener("storage", onStorageSync);

    return () => {
      if (ch && typeof supabase?.removeChannel === "function") {
        supabase.removeChannel(ch);
      }
      window.removeEventListener("geflow:features-updated", onFeatureRefresh);
      window.removeEventListener("geflow:plan-changed", onFeatureRefresh);
      window.removeEventListener("geflow:data-refresh", onFeatureRefresh);
      window.removeEventListener("storage", onStorageSync);
    };
  }, [load]);

  const rowsByCode = useMemo(() => {
    const map = new Map<string, PublicFeatureModule>();
    for (const r of rows) {
      const code = String(r.module_code || "").toUpperCase().trim();
      if (code) map.set(code, r);
    }
    return map;
  }, [rows]);

  /** Feature codes that are globally off, or off for the given plan. */
  const disabledCodes = useMemo(
    () =>
      rows
        .filter((r) => !isRowEnabledForPlan(r, planId))
        .map((r) => (r.module_code ?? "").toLowerCase()),
    [rows, planId]
  );

  const enabledModules = useMemo(
    () => rows.filter((r) => isRowEnabledForPlan(r, planId)),
    [rows, planId]
  );

  /** Expansion / future / newly registered modules active for this user's plan (V2–V5 expansion or custom admin modules). */
  const expansionModules = useMemo(
    () =>
      enabledModules.filter((r) => {
        const code = String(r.module_code || "").toUpperCase().trim();
        const ver = r.version_target || resolveVersionTargetForModule(code, r.function_group);
        if (ver === "v3" || ver === "v4" || ver === "v5") return true;
        return !CORE_V1_PANEL_CODES.has(code);
      }),
    [enabledModules]
  );

  const isCodeEnabled = useCallback(
    (code?: string | null): boolean => {
      if (!code) return true;
      const upper = code.toUpperCase().trim();
      const lower = code.toLowerCase().trim();
      const matched =
        rowsByCode.get(upper) ||
        rows.find(
          (r) =>
            r.id.toLowerCase() === lower ||
            r.name.toLowerCase().replace(/\s+/g, "_") === lower
        );
      if (!matched) return true;
      return isRowEnabledForPlan(matched, planId);
    },
    [rows, rowsByCode, planId]
  );

  const isEnabled = useCallback(
    (code?: string | null): boolean => {
      if (!code) return true;
      const raw = code.trim();
      const lower = raw.toLowerCase();
      const upper = raw.toUpperCase();

      // 1) Direct module code / id / slug check
      const directMatch =
        rowsByCode.get(upper) ||
        rows.find(
          (r) =>
            r.id.toLowerCase() === lower ||
            r.name.toLowerCase().replace(/\s+/g, "_") === lower
        );
      if (directMatch) {
        return isRowEnabledForPlan(directMatch, planId);
      }

      // 2) Active Capabilities dynamic hub (enabled whenever Admin activates V3–V5 or custom modules)
      if (lower === "capabilities" || lower === "expansion_features") {
        return expansionModules.length > 0;
      }

      // If catalog hasn't finished loading yet or is empty, fail open to prevent UI flicker
      if (rows.length === 0) return true;

      // 3) Dedicated granular feature aliases
      if (lower === "returns") {
        const retRow = rowsByCode.get("F-POS-06");
        if (retRow) return isRowEnabledForPlan(retRow, planId);
        const altRow = rowsByCode.get("F-POS-03");
        return altRow ? isRowEnabledForPlan(altRow, planId) : true;
      }

      if (lower === "customer_credits" || lower === "udhar") {
        const khataRow = rowsByCode.get("F-CRM-02");
        if (khataRow) return isRowEnabledForPlan(khataRow, planId);
        const dirRow = rowsByCode.get("F-CRM-01");
        return dirRow ? isRowEnabledForPlan(dirRow, planId) : true;
      }

      if (lower === "low_stock" || lower === "low-stock" || lower === "out_of_stock" || lower === "out-of-stock") {
        const invMaster = rowsByCode.get("F-INV-01");
        if (invMaster && !isRowEnabledForPlan(invMaster, planId)) return false;
        const lowRow = rowsByCode.get("F-INV-02");
        return lowRow ? isRowEnabledForPlan(lowRow, planId) : true;
      }

      if (lower === "businesses" || lower === "my_businesses") {
        const corRow = rowsByCode.get("F-COR-01");
        return corRow ? isRowEnabledForPlan(corRow, planId) : true;
      }

      // 4) Keyed module groups (e.g. "pos", "inventory", "purchases", "reports", "analytics", "team", "ai")
      const mappedCodes = USER_FEATURE_KEY_CODES[lower];
      if (mappedCodes && mappedCodes.length > 0) {
        const matchingRows = mappedCodes
          .map((mc) => rowsByCode.get(mc))
          .filter((r): r is PublicFeatureModule => Boolean(r));
        if (matchingRows.length > 0) {
          return matchingRows.some((r) => isRowEnabledForPlan(r, planId));
        }
      }

      // 5) Fallback to function_group match
      const groupRows = rows.filter((r) => (r.function_group || "").toLowerCase() === lower);
      if (groupRows.length > 0) {
        return groupRows.some((r) => isRowEnabledForPlan(r, planId));
      }

      return true;
    },
    [rows, rowsByCode, planId, expansionModules.length]
  );

  return {
    rows,
    enabledModules,
    expansionModules,
    disabledCodes,
    loading,
    versionStamp,
    isCodeEnabled,
    isEnabled,
    reload: load,
  };
};
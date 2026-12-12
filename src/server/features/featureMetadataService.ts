import fs from "node:fs";
import path from "node:path";
import {
  FULL_ROADMAP_FEATURES,
  ROADMAP_BY_CODE,
  buildDefaultTestScenario,
  resolveVersionTargetForModule,
  type FeatureVersionTarget,
  type FeatureLifecyclePhase,
  type FeatureFunctionGroup,
} from "../../lib/featureCatalog";
import { serverSupabase, bgSupabase } from "../supabase";

export interface FeatureMetadataEntry {
  version_target?: FeatureVersionTarget;
  source_file_url?: string;
}

const VALID_VERSIONS = new Set<FeatureVersionTarget>(["v1", "v2", "v3", "v4", "v5"]);
const VALID_PHASES = new Set<FeatureLifecyclePhase>(["live", "beta", "staging", "deactivated"]);
const VALID_GROUPS = new Set<FeatureFunctionGroup>([
  "pos",
  "inventory",
  "ai",
  "crm",
  "finance",
  "purchases",
  "reports",
  "team",
  "ecommerce",
  "enterprise",
  "hardware",
  "developer",
]);

class FeatureMetadataService {
  private metadataFile = path.resolve(process.cwd(), "data", "feature-module-overrides.json");
  private metadataCache: Record<string, FeatureMetadataEntry> = {};
  private loaded = false;
  private ensurePromise: Promise<any[]> | null = null;

  private loadMetadata(): Record<string, FeatureMetadataEntry> {
    if (this.loaded) return this.metadataCache;
    this.loaded = true;
    try {
      if (fs.existsSync(this.metadataFile)) {
        const raw = fs.readFileSync(this.metadataFile, "utf8");
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          this.metadataCache = parsed;
        }
      }
    } catch {
      this.metadataCache = {};
    }
    return this.metadataCache;
  }

  private persistMetadata() {
    try {
      const dir = path.dirname(this.metadataFile);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(this.metadataFile, JSON.stringify(this.metadataCache, null, 2), "utf8");
    } catch {
      /* ignore write errors on read-only environments */
    }
  }

  public getMetadata(moduleCode?: string | null): FeatureMetadataEntry {
    const store = this.loadMetadata();
    const key = String(moduleCode || "").toUpperCase().trim();
    return (key && store[key]) || {};
  }

  public setMetadata(moduleCode: string, entry: FeatureMetadataEntry) {
    const store = this.loadMetadata();
    const key = String(moduleCode || "").toUpperCase().trim();
    if (!key) return;
    const next: FeatureMetadataEntry = { ...(store[key] || {}) };
    if (entry.version_target && VALID_VERSIONS.has(entry.version_target)) {
      next.version_target = entry.version_target;
    }
    if (typeof entry.source_file_url === "string") {
      next.source_file_url = entry.source_file_url.trim().slice(0, 300);
    }
    store[key] = next;
    this.metadataCache = store;
    this.persistMetadata();
  }

  public deleteMetadata(moduleCode?: string | null) {
    const store = this.loadMetadata();
    const key = String(moduleCode || "").toUpperCase().trim();
    if (!key || !store[key]) return;
    delete store[key];
    this.persistMetadata();
  }

  public sanitizeVersionTarget(input: unknown): FeatureVersionTarget | undefined {
    const v = String(input || "").toLowerCase().trim() as FeatureVersionTarget;
    return VALID_VERSIONS.has(v) ? v : undefined;
  }

  public sanitizeLifecyclePhase(input: unknown): FeatureLifecyclePhase | undefined {
    const p = String(input || "").toLowerCase().trim() as FeatureLifecyclePhase;
    return VALID_PHASES.has(p) ? p : undefined;
  }

  public sanitizeFunctionGroup(input: unknown): FeatureFunctionGroup | undefined {
    const g = String(input || "").toLowerCase().trim() as FeatureFunctionGroup;
    return VALID_GROUPS.has(g) ? g : undefined;
  }

  public enrichModuleRow<T extends Record<string, any>>(row: T): T & {
    version_target: FeatureVersionTarget;
    test_scenario: ReturnType<typeof buildDefaultTestScenario>;
  } {
    const meta = this.getMetadata(row.module_code);
    const version_target = resolveVersionTargetForModule(
      row.module_code,
      row.function_group,
      meta.version_target || row.version_target,
      row.lifecycle_phase
    );
    const known = ROADMAP_BY_CODE.get(String(row.module_code || "").toUpperCase().trim());
    return {
      ...row,
      version_target,
      source_file_url: meta.source_file_url || row.source_file_url || known?.source_file_url,
      test_scenario: buildDefaultTestScenario(
        String(row.module_code || "FEAT"),
        String(row.name || "Feature Module"),
        String(row.function_group || "pos")
      ),
    };
  }

  /**
   * Ensures all V1–V5 catalog modules exist in Supabase `feature_modules` (inserts ONLY missing module_codes,
   * never overwriting existing admin toggles). Also repairs missing public_feature_modules mirror rows.
   */
  public async ensureCatalogSeeded(forceRestoreAllDefaults = false): Promise<any[]> {
    if (this.ensurePromise && !forceRestoreAllDefaults) {
      return this.ensurePromise;
    }

    const run = async (): Promise<any[]> => {
      try {
        const { data: initialData, error } = await serverSupabase
          .from("feature_modules")
          .select("*")
          .order("created_at", { ascending: true });

        if (error) {
          return FULL_ROADMAP_FEATURES.map((f, idx) =>
            this.enrichModuleRow({
              id: `roadmap-${idx}-${f.module_code}`,
              ...f,
            })
          );
        }

        const existingRows = initialData || [];
        const existingByCode = new Map(
          existingRows.map((m: any) => [String(m.module_code || "").toUpperCase().trim(), m])
        );

        const missingSeeds = FULL_ROADMAP_FEATURES.filter(
          (f) => !existingByCode.has(f.module_code.toUpperCase())
        );

        const now = new Date().toISOString();
        if (missingSeeds.length > 0) {
          const inserts = missingSeeds.map((seed) => ({
            module_code: seed.module_code,
            name: seed.name,
            function_group: seed.function_group,
            description: seed.description,
            source_file_url: seed.source_file_url,
            lifecycle_phase: seed.lifecycle_phase,
            global_active: seed.global_active,
            plan_free: seed.plan_free,
            plan_standard: seed.plan_standard,
            plan_premium: seed.plan_premium,
            health: seed.health,
            latency_ms: seed.latency_ms,
            created_by_user_id: "a375b057-debe-4239-9549-9f83b5557df2",
            created_at: now,
            updated_at: now,
          }));

          try {
            await serverSupabase.from("feature_modules").insert(inserts);
          } catch {
            /* ignore duplicate conflict on concurrent seed */
          }
          try {
            await bgSupabase.from("feature_modules").insert(inserts);
          } catch {
            /* ignore background seed error */
          }
        }

        const refreshed = await serverSupabase
          .from("feature_modules")
          .select("*")
          .order("created_at", { ascending: true });

        const finalRows = refreshed.data && refreshed.data.length > 0 ? refreshed.data : existingRows;

        // Ensure public_feature_modules mirror stays synced for every module
        try {
          const { data: pubRows } = await serverSupabase
            .from("public_feature_modules")
            .select("id, module_code");
          const pubCodes = new Set(
            (pubRows || []).map((p: any) => String(p.module_code || "").toUpperCase().trim())
          );
          const missingPub = finalRows.filter(
            (r: any) => !pubCodes.has(String(r.module_code || "").toUpperCase().trim())
          );
          if (missingPub.length > 0) {
            await serverSupabase.from("public_feature_modules").upsert(
              missingPub.map((r: any) => ({
                id: r.id,
                module_code: r.module_code,
                name: r.name,
                function_group: r.function_group,
                description: r.description,
                global_active: r.global_active,
                plan_free: r.plan_free,
                plan_standard: r.plan_standard,
                plan_premium: r.plan_premium,
              })),
              { onConflict: "module_code" }
            );
          }
        } catch {
          /* ignore mirror upsert issues if trigger already owns table */
        }

        // Persist default version_target metadata if not customized yet
        for (const row of finalRows) {
          const known = ROADMAP_BY_CODE.get(String(row.module_code || "").toUpperCase().trim());
          if (known && !this.getMetadata(row.module_code).version_target) {
            this.setMetadata(row.module_code, {
              version_target: known.version_target,
              source_file_url: row.source_file_url || known.source_file_url,
            });
          }
        }

        return finalRows.map((r: any) => this.enrichModuleRow(r));
      } catch {
        return FULL_ROADMAP_FEATURES.map((f, idx) =>
          this.enrichModuleRow({
            id: `roadmap-${idx}-${f.module_code}`,
            ...f,
          })
        );
      }
    };

    if (forceRestoreAllDefaults) {
      return run();
    }

    this.ensurePromise = run().finally(() => {
      this.ensurePromise = null;
    });
    return this.ensurePromise;
  }

  /** Checks live global + plan status for a module code directly from DB (used by backend routes). */
  public async isModuleEnabledOnServer(
    moduleCode: string,
    effectivePlan: string
  ): Promise<{ enabled: boolean; reason?: string }> {
    try {
      const code = String(moduleCode || "").trim();
      if (!code) return { enabled: true };
      const { data, error } = await serverSupabase
        .from("feature_modules")
        .select("module_code, name, global_active, plan_free, plan_standard, plan_premium")
        .ilike("module_code", code)
        .maybeSingle();

      if (error || !data) return { enabled: true };
      if (!data.global_active) {
        return {
          enabled: false,
          reason: `${data.name || data.module_code} is currently disabled by platform Feature Control.`,
        };
      }
      const p = (effectivePlan || "free").toLowerCase();
      const allowed =
        p === "premium" || p === "lifetime" || p === "unlimited"
          ? Boolean(data.plan_premium)
          : p === "standard"
          ? Boolean(data.plan_standard)
          : Boolean(data.plan_free);
      if (!allowed) {
        return {
          enabled: false,
          reason: `${data.name || data.module_code} is not enabled for your current plan tier.`,
        };
      }
      return { enabled: true };
    } catch {
      return { enabled: true };
    }
  }
}

export const featureMetadataService = new FeatureMetadataService();

import fs from "fs";
import path from "path";
import type { Request, Response } from "express";
import { serverSupabase } from "../supabase";
import { organizationAuthService } from "../auth/organizationAuthService";
import { adminAgentManagementService } from "../agents/adminAgentManagementService";
import {
  buildDefaultMobileNavConfig,
  getQuickActionsRegistryForScope,
  getRegistryForScope,
  MobileNavigationAuditRecord,
  MobileNavigationScopeConfig,
  MobileNavScope,
  validateMobileNavigationConfigPayload,
} from "../../shared/mobileNavigationRegistry";

const STORE_PATH = path.join(process.cwd(), "data", "mobile_navigation_store.json");

interface MobileNavigationStoreData {
  configs: {
    user: MobileNavigationScopeConfig;
    admin: MobileNavigationScopeConfig;
  };
  auditLogs: MobileNavigationAuditRecord[];
}

export interface MobileNavActor {
  userId: string;
  email?: string;
  isPlatformAdmin: boolean;
  adminRole: string;
  canReadAdminNav: boolean;
  canWriteAdminNav: boolean;
}

class MobileNavigationService {
  private cache: MobileNavigationStoreData | null = null;
  private initializedFromDb = false;

  private defaultStore(): MobileNavigationStoreData {
    return {
      configs: {
        user: buildDefaultMobileNavConfig("user"),
        admin: buildDefaultMobileNavConfig("admin"),
      },
      auditLogs: [],
    };
  }

  private readLocalStore(): MobileNavigationStoreData {
    if (this.cache) return this.cache;
    try {
      if (fs.existsSync(STORE_PATH)) {
        const raw = fs.readFileSync(STORE_PATH, "utf8");
        const parsed = JSON.parse(raw);
        if (parsed?.configs?.user && parsed?.configs?.admin) {
          this.cache = {
            configs: {
              user: this.sanitizeStoredConfig("user", parsed.configs.user),
              admin: this.sanitizeStoredConfig("admin", parsed.configs.admin),
            },
            auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs.slice(0, 200) : [],
          };
          return this.cache;
        }
      }
    } catch (err) {
      console.warn("[MobileNav] Notice reading local store, falling back to safe defaults:", err);
    }
    this.cache = this.defaultStore();
    return this.cache;
  }

  private writeLocalStore(data: MobileNavigationStoreData): void {
    this.cache = data;
    try {
      const dir = path.dirname(STORE_PATH);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(STORE_PATH, JSON.stringify(data, null, 2), "utf8");
    } catch (err) {
      console.warn("[MobileNav] Failed writing local store cache:", err);
    }
  }

  /**
   * Re-validates any stored/cached config against the current registry so
   * invalid/removed routes never render or leak.
   */
  private sanitizeStoredConfig(scope: MobileNavScope, raw: any): MobileNavigationScopeConfig {
    const fallback = buildDefaultMobileNavConfig(scope);
    const check = validateMobileNavigationConfigPayload(scope, raw);
    if (!check.valid || !check.sanitized) {
      return fallback;
    }
    return {
      id: typeof raw?.id === "string" && raw.id ? raw.id : fallback.id,
      scope,
      enabled: check.sanitized.enabled,
      navigation_position: check.sanitized.navigation_position,
      max_items: check.sanitized.max_items,
      navigation_items: check.sanitized.navigation_items,
      quick_add_enabled: check.sanitized.quick_add_enabled,
      quick_actions: check.sanitized.quick_actions,
      configuration_version:
        Number.isInteger(Number(raw?.configuration_version)) && Number(raw?.configuration_version) >= 1
          ? Number(raw.configuration_version)
          : fallback.configuration_version,
      status: "active",
      created_at: typeof raw?.created_at === "string" ? raw.created_at : fallback.created_at,
      updated_at: typeof raw?.updated_at === "string" ? raw.updated_at : fallback.updated_at,
      updated_by: typeof raw?.updated_by === "string" ? raw.updated_by : null,
      updated_by_email: typeof raw?.updated_by_email === "string" ? raw.updated_by_email : null,
    };
  }

  private async hydrateFromSupabaseIfNeeded(): Promise<MobileNavigationStoreData> {
    const store = this.readLocalStore();
    if (this.initializedFromDb || process.env.NODE_ENV === "test" || process.env.VITEST === "true") {
      return store;
    }

    try {
      const [{ data: cfgRows, error: cfgErr }, { data: auditRows, error: auditErr }] = await Promise.all([
        serverSupabase
          .from("mobile_navigation_configurations")
          .select("*")
          .eq("status", "active"),
        serverSupabase
          .from("mobile_navigation_audit_logs")
          .select("*")
          .order("created_at", { ascending: false })
          .limit(100),
      ]);

      if (!cfgErr && Array.isArray(cfgRows) && cfgRows.length > 0) {
        const next: MobileNavigationStoreData = {
          configs: { ...store.configs },
          auditLogs: !auditErr && Array.isArray(auditRows) ? (auditRows as any[]) : store.auditLogs,
        };
        for (const row of cfgRows as any[]) {
          if (row?.scope === "user" || row?.scope === "admin") {
            next.configs[row.scope] = this.sanitizeStoredConfig(row.scope, row);
          }
        }
        this.writeLocalStore(next);
      }
      this.initializedFromDb = true;
    } catch {
      // Supabase table might not exist yet in offline/local preview; local store/defaults remain active.
      this.initializedFromDb = true;
    }

    return this.readLocalStore();
  }

  public async resolveActor(req: Request): Promise<MobileNavActor | null> {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) return null;

    let isAdmin = user.isPlatformAdmin;
    let dbRole: string | null = null;

    if (process.env.NODE_ENV !== "test" && process.env.VITEST !== "true") {
      try {
        const { data: roleRow } = await serverSupabase
          .from("user_roles")
          .select("role")
          .eq("user_id", user.userId)
          .maybeSingle();
        if (roleRow?.role) {
          dbRole = String(roleRow.role).toLowerCase();
          if (["admin", "super_admin", "agent_admin", "read_only_admin", "security_auditor"].includes(dbRole)) {
            isAdmin = true;
          }
        }
      } catch {
        /* ignore role lookup failures */
      }
    }

    const agentActor = adminAgentManagementService.resolveActorPermissions({
      userId: user.userId,
      email: user.email,
      isPlatformAdmin: isAdmin,
      dbRole,
    });

    const isReadOnly =
      agentActor.adminRole === "read_only_admin" || agentActor.adminRole === "security_auditor";
    const canReadAdminNav = agentActor.isPlatformAdmin;
    const canWriteAdminNav =
      agentActor.isPlatformAdmin && !isReadOnly && (agentActor.adminRole === "super_admin" || agentActor.adminRole === "agent_admin");

    return {
      userId: user.userId,
      email: user.email,
      isPlatformAdmin: agentActor.isPlatformAdmin,
      adminRole: agentActor.adminRole,
      canReadAdminNav,
      canWriteAdminNav,
    };
  }

  public async requireAdmin(req: Request, res: Response, mode: "read" | "write"): Promise<MobileNavActor | null> {
    const actor = await this.resolveActor(req);
    if (!actor) {
      res.status(401).json({ success: false, error: "Authentication required." });
      return null;
    }

    if (!actor.canReadAdminNav) {
      res.status(403).json({
        success: false,
        error: "Forbidden: Platform administrator privileges required.",
      });
      return null;
    }

    if (mode === "write" && !actor.canWriteAdminNav) {
      res.status(403).json({
        success: false,
        error: `Forbidden: Role '${actor.adminRole}' has read-only access and cannot modify mobile navigation configuration.`,
      });
      return null;
    }

    return actor;
  }

  public async getConfigForScope(scope: MobileNavScope): Promise<MobileNavigationScopeConfig> {
    const store = await this.hydrateFromSupabaseIfNeeded();
    return this.sanitizeStoredConfig(scope, store.configs[scope]);
  }

  public async getAdminSnapshot(actor: MobileNavActor): Promise<{
    configs: { user: MobileNavigationScopeConfig; admin: MobileNavigationScopeConfig };
    registries: {
      user: { navItems: ReturnType<typeof getRegistryForScope>; quickActions: ReturnType<typeof getQuickActionsRegistryForScope> };
      admin: { navItems: ReturnType<typeof getRegistryForScope>; quickActions: ReturnType<typeof getQuickActionsRegistryForScope> };
    };
    auditLogs: MobileNavigationAuditRecord[];
    permissions: { canRead: boolean; canWrite: boolean; adminRole: string };
  }> {
    const store = await this.hydrateFromSupabaseIfNeeded();
    return {
      configs: {
        user: this.sanitizeStoredConfig("user", store.configs.user),
        admin: this.sanitizeStoredConfig("admin", store.configs.admin),
      },
      registries: {
        user: {
          navItems: getRegistryForScope("user"),
          quickActions: getQuickActionsRegistryForScope("user"),
        },
        admin: {
          navItems: getRegistryForScope("admin"),
          quickActions: getQuickActionsRegistryForScope("admin"),
        },
      },
      auditLogs: store.auditLogs.slice(0, 50),
      permissions: {
        canRead: actor.canReadAdminNav,
        canWrite: actor.canWriteAdminNav,
        adminRole: actor.adminRole,
      },
    };
  }

  public async saveConfig(params: {
    scope: MobileNavScope;
    payload: any;
    actor: MobileNavActor;
    expectedVersion?: number;
  }): Promise<{ success: boolean; status: number; error?: string; errors?: string[]; config?: MobileNavigationScopeConfig; audit?: MobileNavigationAuditRecord }> {
    const { scope, payload, actor, expectedVersion } = params;
    const validation = validateMobileNavigationConfigPayload(scope, payload);
    if (!validation.valid || !validation.sanitized) {
      return {
        success: false,
        status: 400,
        error: validation.errors[0] || "Invalid mobile navigation configuration.",
        errors: validation.errors,
      };
    }

    const store = await this.hydrateFromSupabaseIfNeeded();
    const current = this.sanitizeStoredConfig(scope, store.configs[scope]);

    if (
      expectedVersion !== undefined &&
      Number.isInteger(expectedVersion) &&
      expectedVersion !== current.configuration_version
    ) {
      return {
        success: false,
        status: 409,
        error: `Configuration version conflict (expected v${expectedVersion}, current is v${current.configuration_version}). Reload and review latest changes before saving.`,
      };
    }

    const now = new Date().toISOString();
    const nextVersion = current.configuration_version + 1;
    const nextConfig: MobileNavigationScopeConfig = {
      id: `mobnav-${scope}-active`,
      scope,
      enabled: validation.sanitized.enabled,
      navigation_position: validation.sanitized.navigation_position,
      max_items: validation.sanitized.max_items,
      navigation_items: validation.sanitized.navigation_items,
      quick_add_enabled: validation.sanitized.quick_add_enabled,
      quick_actions: validation.sanitized.quick_actions,
      configuration_version: nextVersion,
      status: "active",
      created_at: current.created_at || now,
      updated_at: now,
      updated_by: actor.userId,
      updated_by_email: actor.email || null,
    };

    const enabledCount = nextConfig.navigation_items.filter((i) => i.enabled).length;
    const auditRecord: MobileNavigationAuditRecord = {
      id: `mobnav-audit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      scope,
      action: "update",
      configuration_version: nextVersion,
      actor_id: actor.userId,
      actor_email: actor.email || null,
      actor_role: actor.adminRole,
      summary: `Updated ${scope.toUpperCase()} mobile navigation (position=${nextConfig.navigation_position}, enabled=${nextConfig.enabled}, items=${enabledCount}, v${nextVersion})`,
      created_at: now,
    };

    const nextStore: MobileNavigationStoreData = {
      configs: {
        ...store.configs,
        [scope]: nextConfig,
      },
      auditLogs: [auditRecord, ...store.auditLogs].slice(0, 200),
    };

    this.writeLocalStore(nextStore);
    await this.persistToSupabase(nextConfig, auditRecord, current);

    return {
      success: true,
      status: 200,
      config: nextConfig,
      audit: auditRecord,
    };
  }

  public async resetConfig(params: {
    scope: MobileNavScope;
    actor: MobileNavActor;
  }): Promise<{ success: boolean; status: number; config: MobileNavigationScopeConfig; audit: MobileNavigationAuditRecord }> {
    const { scope, actor } = params;
    const store = await this.hydrateFromSupabaseIfNeeded();
    const current = this.sanitizeStoredConfig(scope, store.configs[scope]);
    const defaults = buildDefaultMobileNavConfig(scope);
    const now = new Date().toISOString();
    const nextVersion = current.configuration_version + 1;

    const resetConfig: MobileNavigationScopeConfig = {
      ...defaults,
      id: `mobnav-${scope}-active`,
      configuration_version: nextVersion,
      created_at: current.created_at || now,
      updated_at: now,
      updated_by: actor.userId,
      updated_by_email: actor.email || null,
    };

    const auditRecord: MobileNavigationAuditRecord = {
      id: `mobnav-audit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      scope,
      action: "reset",
      configuration_version: nextVersion,
      actor_id: actor.userId,
      actor_email: actor.email || null,
      actor_role: actor.adminRole,
      summary: `Reset ${scope.toUpperCase()} mobile navigation to defaults (v${nextVersion})`,
      created_at: now,
    };

    const nextStore: MobileNavigationStoreData = {
      configs: {
        ...store.configs,
        [scope]: resetConfig,
      },
      auditLogs: [auditRecord, ...store.auditLogs].slice(0, 200),
    };

    this.writeLocalStore(nextStore);
    await this.persistToSupabase(resetConfig, auditRecord, current);

    return {
      success: true,
      status: 200,
      config: resetConfig,
      audit: auditRecord,
    };
  }

  private async persistToSupabase(
    config: MobileNavigationScopeConfig,
    audit: MobileNavigationAuditRecord,
    previousConfig: MobileNavigationScopeConfig
  ): Promise<void> {
    if (process.env.NODE_ENV === "test" || process.env.VITEST === "true") {
      return;
    }
    try {
      await serverSupabase.from("mobile_navigation_configurations").upsert(
        {
          id: config.id,
          scope: config.scope,
          enabled: config.enabled,
          navigation_position: config.navigation_position,
          max_items: config.max_items,
          navigation_items: config.navigation_items,
          quick_add_enabled: config.quick_add_enabled,
          quick_actions: config.quick_actions,
          configuration_version: config.configuration_version,
          status: "active",
          created_at: config.created_at,
          updated_at: config.updated_at,
          updated_by: config.updated_by,
          updated_by_email: config.updated_by_email,
        },
        { onConflict: "id" }
      );

      await serverSupabase.from("mobile_navigation_audit_logs").insert({
        id: audit.id,
        scope: audit.scope,
        action: audit.action,
        configuration_version: audit.configuration_version,
        actor_id: audit.actor_id,
        actor_email: audit.actor_email,
        actor_role: audit.actor_role,
        summary: audit.summary,
        previous_config: previousConfig,
        next_config: config,
        created_at: audit.created_at,
      });
    } catch {
      // Non-fatal if Supabase table is not migrated in local preview; JSON cache remains authoritative.
    }
  }

  public resetCacheForTests(): void {
    this.cache = null;
    this.initializedFromDb = false;
    try {
      if (fs.existsSync(STORE_PATH)) fs.unlinkSync(STORE_PATH);
    } catch {
      /* ignore */
    }
  }
}

export const mobileNavigationService = new MobileNavigationService();

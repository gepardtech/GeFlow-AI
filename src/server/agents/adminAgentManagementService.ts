/**
 * GeFlow AI — Step 20: Centralized Admin Agent Management Service
 *
 * Orchestrates RBAC-enforced governance, registry/runtime inspection,
 * pre-activation validation, concurrency-locked lifecycle transitions,
 * schema-validated configuration updates, tool/capability dependency checks,
 * 1:1 category mapping management, version inspection & rollback,
 * cross-organization execution observability with redaction & safe retries,
 * organization-level access overrides, and tamper-evident audit queries.
 */

import { serverSupabase } from "../supabase";
import { businessDataSyncService } from "../team/businessDataSyncService";
import { agentRegistryService } from "./agentRegistryService";
import { agentVersioningService } from "./agentVersioningService";
import { agentResolutionService } from "./agentResolutionService";
import { agentConfigurationService } from "../configurations/agentConfigurationService";
import { CommonAgentConfiguration } from "../configurations/agentConfigurationTypes";
import { toolGatewayService } from "../tools/toolGatewayService";
import { agentExecutionEngine, TOOL_ALIASES } from "../executions/agentExecutionEngine";
import { agentAuditService } from "../executions/agentAuditService";
import { CATEGORY_AGENT_REGISTRY } from "../auth/organizationAuthService";
import { AgentLifecycleStatus } from "./agentRegistryTypes";
import { AgentExecutionRecord, TaskType } from "../executions/agentExecutionTypes";
import {
  ADMIN_AGENT_ROLE_PERMISSIONS,
  AdminAgentActor,
  AdminAgentPermission,
  AdminAgentRole,
  AgentOverviewMetrics,
  CategoryMappingOverviewItem,
  FailureInvestigationSummary,
  ManagedAgentDetail,
  ManagedAgentSummary,
  OrganizationAgentAccessItem,
  PreActivationCheckItem,
} from "./adminAgentManagementTypes";

const READ_ONLY_SAFE_TASKS: Set<TaskType> = new Set([
  "inventory_audit",
  "sales_summary",
  "held_orders_review",
  "returns_inspection",
  "catalog_lookup",
  "diagnostic_echo",
  "cafe_menu_query",
  "cafe_recipe_costing",
  "cafe_stock_audit",
  "cafe_sales_velocity",
  "referral_audit",
  "commission_audit",
  "withdrawal_screen",
]);

const MUTATING_OR_FINANCIAL_TOOLS = new Set([
  "pos.sale.create",
  "pos_process_cart",
  "inventory.stock.adjust",
  "inv_adjust_stock",
  "referrals.escalate.human",
]);

const FORBIDDEN_SECRET_KEY_PATTERN = /(api_?key|secret|password|token|private_?key|credential|auth_header)/i;
const ALLOWED_CONFIG_UPDATE_TOP_KEYS = new Set([
  "general",
  "behavior",
  "capabilities",
  "tools",
  "execution",
  "context",
  "agent_specific_parameters",
  "reason",
  "change_summary",
  "create_version",
  "change_type",
]);

export class AdminAgentManagementService {
  private adminRoleOverrides = new Map<string, AdminAgentRole>();
  private adminPermissionOverrides = new Map<string, Set<AdminAgentPermission>>();
  private inFlightLifecycleOps = new Set<string>();

  // ==========================================
  // 1. ADMIN RBAC & PERMISSION RESOLUTION
  // ==========================================

  public setAdminRoleForUser(userId: string, role: AdminAgentRole | null): void {
    if (!role) {
      this.adminRoleOverrides.delete(userId);
    } else {
      this.adminRoleOverrides.set(userId, role);
    }
  }

  public setAdminPermissionsForUser(userId: string, permissions: AdminAgentPermission[] | null): void {
    if (!permissions) {
      this.adminPermissionOverrides.delete(userId);
    } else {
      this.adminPermissionOverrides.set(userId, new Set(permissions));
    }
  }

  public clearAdminPermissionOverrides(): void {
    this.adminRoleOverrides.clear();
    this.adminPermissionOverrides.clear();
  }

  public resolveActorPermissions(params: {
    userId: string;
    email?: string;
    isPlatformAdmin: boolean;
    dbRole?: string | null;
  }): AdminAgentActor {
    const { userId, email, isPlatformAdmin, dbRole } = params;

    if (!isPlatformAdmin) {
      return {
        userId,
        email,
        isPlatformAdmin: false,
        adminRole: "none",
        permissions: [],
      };
    }

    const explicitPerms = this.adminPermissionOverrides.get(userId);
    const explicitRole = this.adminRoleOverrides.get(userId);

    let resolvedRole: AdminAgentRole = "super_admin";
    if (explicitRole) {
      resolvedRole = explicitRole;
    } else if (
      dbRole === "super_admin" ||
      dbRole === "agent_admin" ||
      dbRole === "read_only_admin" ||
      dbRole === "security_auditor"
    ) {
      resolvedRole = dbRole;
    }

    const basePerms = explicitPerms
      ? Array.from(explicitPerms)
      : [...ADMIN_AGENT_ROLE_PERMISSIONS[resolvedRole]];

    return {
      userId,
      email,
      isPlatformAdmin: true,
      adminRole: resolvedRole,
      permissions: basePerms,
    };
  }

  public hasPermission(actor: AdminAgentActor, permission: AdminAgentPermission): boolean {
    return actor.isPlatformAdmin && actor.permissions.includes(permission);
  }

  public recordSecurityDenial(params: {
    actor: AdminAgentActor;
    action: string;
    targetType: "agent" | "execution" | "policy";
    targetId: string;
    requiredPermission: AdminAgentPermission;
  }): void {
    agentAuditService.recordEvent({
      event_type: "admin_permission_denied",
      event_category: "security",
      agent_id: targetIdIfAgent(params.targetId),
      business_id: "PLATFORM-ADMIN",
      actor_type: "admin",
      actor_id: params.actor.userId,
      actor_email: params.actor.email,
      target_type: params.targetType,
      target_id: params.targetId,
      action: params.action,
      authorization_decision: "denied",
      result_status: "rejected",
      failure_code: "ADMIN_PERMISSION_DENIED",
      sanitized_metadata: {
        required_permission: params.requiredPermission,
        admin_role: params.actor.adminRole,
      },
    });
  }

  // ==========================================
  // 2. ORGANIZATION / BUSINESS LOOKUP HELPERS
  // ==========================================

  private async fetchAllKnownOrganizations(): Promise<
    Array<{
      id: string;
      business_name: string;
      owner_user_id?: string;
      category_id?: string | null;
      industry_type?: string | null;
      status: string;
      currency?: string;
      created_at?: string;
    }>
  > {
    const map = new Map<string, any>();

    // 1. In-memory synced units (active runtime & tests)
    const inMemUnits = (businessDataSyncService as any).units || (businessDataSyncService as any).store?.businesses || {};
    for (const [bizId, unit] of Object.entries<any>(inMemUnits)) {
      if (!bizId || bizId === "PLATFORM-REFERRALS") continue;
      map.set(bizId, {
        id: bizId,
        business_name: unit?.settings?.business_name || unit?.businessName || unit?.business_name || bizId,
        owner_user_id: unit?.owner_user_id || unit?.ownerUserId || "",
        category_id: unit?.settings?.category_id || unit?.categoryId || unit?.category_id || null,
        industry_type: unit?.settings?.industry_type || unit?.industryType || null,
        status: unit?.settings?.status || unit?.status || "active",
        currency: unit?.settings?.currency || "USD",
        created_at: unit?.created_at || undefined,
      });
    }

    // 2. Database businesses table (if reachable)
    if (process.env.NODE_ENV !== "test" && !process.env.VITEST) {
      try {
        const { data } = await serverSupabase
          .from("businesses")
          .select("id, business_name, owner_user_id, category_id, industry_type, status, currency, created_at");
        if (Array.isArray(data)) {
          for (const b of data) {
            if (!b?.id) continue;
            const existing = map.get(b.id);
            map.set(b.id, {
              ...existing,
              ...b,
              status: b.status || existing?.status || "active",
            });
          }
        }
      } catch {
        /* ignore offline/mock DB failure */
      }
    }

    return Array.from(map.values());
  }

  private resolveStandardCategoryForOrg(org: {
    id: string;
    business_name?: string;
    category_id?: string | null;
    industry_type?: string | null;
  }): { standardId: string | null; categoryName: string | null } {
    const rawCat = (org.category_id || "").trim();
    if (rawCat) {
      const matched = CATEGORY_AGENT_REGISTRY.find(
        (c) =>
          c.standardId.toUpperCase() === rawCat.toUpperCase() ||
          c.categoryName.toLowerCase() === rawCat.toLowerCase() ||
          c.industryType.toLowerCase() === rawCat.toLowerCase()
      );
      if (matched) return { standardId: matched.standardId, categoryName: matched.categoryName };
    }
    if (org.industry_type) {
      const ind = org.industry_type.trim().toLowerCase();
      const matched = CATEGORY_AGENT_REGISTRY.find(
        (c) => c.industryType.toLowerCase() === ind || c.categoryName.toLowerCase() === ind
      );
      if (matched) return { standardId: matched.standardId, categoryName: matched.categoryName };
    }
    // Fallback heuristic consistent with organizationAuthService for unnamed test units
    if (org.id.toLowerCase().includes("restaurant")) {
      return { standardId: "CAT-021", categoryName: "Restaurant & Dine-In" };
    }
    if (org.id.toLowerCase().includes("cafe")) {
      return { standardId: "CAT-019", categoryName: "Cafe & Coffee Shop" };
    }
    if (org.id.toLowerCase().includes("fast")) {
      return { standardId: "CAT-020", categoryName: "Fast Food & Quick Service" };
    }
    if (org.id.startsWith("biz_") || org.id.startsWith("test_")) {
      return { standardId: "CAT-001", categoryName: "General Retail & Department Store" };
    }
    return { standardId: rawCat || null, categoryName: org.industry_type || null };
  }

  // ==========================================
  // 3. AGENT HEALTH, VALIDATION & DIRECTORY
  // ==========================================

  public validatePreActivation(agentId: string): {
    eligible: boolean;
    checks: PreActivationCheckItem[];
    failed_reasons: string[];
  } {
    const cleanId = (agentId || "").trim().toUpperCase();
    const agent = agentRegistryService.getAgentById(cleanId);
    const checks: PreActivationCheckItem[] = [];

    if (!agent) {
      checks.push({
        key: "registry_exists",
        label: "Registry Existence",
        passed: false,
        detail: `Agent '${cleanId}' is not registered.`,
      });
      return {
        eligible: false,
        checks,
        failed_reasons: [`Agent '${cleanId}' does not exist in registry.`],
      };
    }

    checks.push({
      key: "registry_exists",
      label: "Registry Existence",
      passed: true,
      detail: `Registered as ${agent.name} (${agent.agent_id}).`,
    });

    // Check 2: Runtime implementation completeness
    const isOperationalRef = agent.agent_type === "operational_referral";
    const runtimeReady = isOperationalRef || agentResolutionService.isRuntimeImplemented(agent.agent_id);
    checks.push({
      key: "runtime_implemented",
      label: "Specialized Runtime Implemented",
      passed: runtimeReady,
      detail: runtimeReady
        ? "Verified domain runtime service is implemented and wired."
        : "Specialized conversational domain runtime is not yet implemented for this agent.",
    });

    // Check 3: Configuration & schema validity
    const config = agentConfigurationService.getConfiguration(agent.agent_id);
    const cfgValidation = agentConfigurationService.validateConfiguration(config, agent.agent_id);
    const configActiveFlag = config.general?.enabled_status !== false;
    const configPassed = cfgValidation.is_valid && configActiveFlag;
    checks.push({
      key: "configuration_valid",
      label: "Configuration & Schema Valid",
      passed: configPassed,
      detail: configPassed
        ? `Schema ${cfgValidation.schema_version} valid and enabled.`
        : [!configActiveFlag ? "general.enabled_status is disabled" : "", ...cfgValidation.validation_errors]
            .filter(Boolean)
            .join("; "),
    });

    // Check 4: Tools registered and active
    const allowedTools = config.tools?.allowed_tool_ids || [];
    const missingOrInactiveTools = allowedTools.filter((tid) => {
      const def = toolGatewayService.getToolById(TOOL_ALIASES[tid] || tid);
      return !def || def.status !== "active";
    });
    const toolsPassed = allowedTools.length > 0 && missingOrInactiveTools.length === 0;
    checks.push({
      key: "tools_registered",
      label: "Required Tools Registered & Active",
      passed: toolsPassed,
      detail: toolsPassed
        ? `${allowedTools.length} tool(s) verified active in Tool Gateway.`
        : allowedTools.length === 0
        ? "No allowed tools configured."
        : `Missing or inactive tools: ${missingOrInactiveTools.join(", ")}.`,
    });

    // Check 5: Category mapping valid & 1:1 unique
    let mappingPassed = false;
    let mappingDetail = "No category mapping.";
    if (isOperationalRef) {
      mappingPassed = agent.primary_category_id === "PLATFORM-REFERRALS";
      mappingDetail = mappingPassed ? "Scoped to PLATFORM-REFERRALS." : "Invalid referral scope.";
    } else {
      const assocs = agentRegistryService.getAllAssociations();
      const matchingAssocs = assocs.filter((a) => a.is_primary && a.agent_id.toUpperCase() === agent.agent_id);
      const catAssoc = matchingAssocs.find((a) => a.standard_category_id === agent.primary_category_id);
      mappingPassed = matchingAssocs.length === 1 && Boolean(catAssoc);
      mappingDetail = mappingPassed
        ? `1:1 mapped to ${catAssoc!.standard_category_id} (${catAssoc!.category_name}).`
        : matchingAssocs.length > 1
        ? `Duplicate mappings detected (${matchingAssocs.length}).`
        : `Missing or mismatched primary mapping for category '${agent.primary_category_id}'.`;
    }
    checks.push({
      key: "category_mapping_valid",
      label: "1:1 Category Mapping Valid",
      passed: mappingPassed,
      detail: mappingDetail,
    });

    // Check 6: Active version & contract compatibility
    const activeVer = agentVersioningService.getActiveVersion(agent.agent_id);
    const contractCheck = agentVersioningService.validateContractCompatibility(
      activeVer?.contract_version || agent.contract_version
    );
    const versionPassed = Boolean(activeVer) && contractCheck.compatible;
    checks.push({
      key: "version_compatible",
      label: "Approved Version & Contract Compatibility",
      passed: versionPassed,
      detail: versionPassed
        ? `Active version v${activeVer!.version} (contract ${activeVer!.contract_version}).`
        : contractCheck.error || "Missing active approved version snapshot.",
    });

    // Check 7: Authorization & tenant boundaries
    const unsafePerm = (agent.permissions || []).some((p) => p === "*" || p.includes("unrestricted") || p === "db:*");
    const tenantBoundaryOk =
      config.context?.organization_context_policy === "strict_tenant_isolation" && !unsafePerm;
    checks.push({
      key: "authorization_boundaries",
      label: "Authorization & Tenant Isolation Valid",
      passed: tenantBoundaryOk,
      detail: tenantBoundaryOk
        ? "Strict tenant isolation & scoped permissions verified."
        : "Agent violates strict tenant isolation or holds wildcard permissions.",
    });

    const failedReasons = checks.filter((c) => !c.passed).map((c) => `${c.label}: ${c.detail}`);
    return {
      eligible: failedReasons.length === 0,
      checks,
      failed_reasons: failedReasons,
    };
  }

  public async buildAgentSummaries(options?: { includeReferralAgents?: boolean }): Promise<ManagedAgentSummary[]> {
    const includeReferral = options?.includeReferralAgents === true;
    const allAgents = agentRegistryService.getAllAgents().filter((a) =>
      includeReferral ? true : a.agent_type === "category_specialized"
    );

    const allExecs = agentExecutionEngine.listPlatformExecutions({ limit: 5000 }).executions;
    const orgs = await this.fetchAllKnownOrganizations();
    const associations = agentRegistryService.getAllAssociations();

    const execsByAgent = new Map<string, AgentExecutionRecord[]>();
    for (const ex of allExecs) {
      const list = execsByAgent.get(ex.agent_id.toUpperCase()) || [];
      list.push(ex);
      execsByAgent.set(ex.agent_id.toUpperCase(), list);
    }

    const orgCountByCat = new Map<string, number>();
    for (const org of orgs) {
      const resolved = this.resolveStandardCategoryForOrg(org);
      if (resolved.standardId) {
        orgCountByCat.set(resolved.standardId, (orgCountByCat.get(resolved.standardId) || 0) + 1);
      }
    }

    return allAgents.map((agent) => {
      const catEntry = CATEGORY_AGENT_REGISTRY.find((c) => c.standardId === agent.primary_category_id);
      const assoc = associations.find(
        (a) => a.is_primary && a.agent_id.toUpperCase() === agent.agent_id.toUpperCase()
      );
      const config = agentConfigurationService.getConfiguration(agent.agent_id);
      const cfgVal = agentConfigurationService.validateConfiguration(config, agent.agent_id);
      const isOperationalRef = agent.agent_type === "operational_referral";
      const runtimeImplemented = isOperationalRef || agentResolutionService.isRuntimeImplemented(agent.agent_id);

      const allowedTools = config.tools?.allowed_tool_ids || [];
      const missingOrInactiveTools = allowedTools.filter((tid) => {
        const t = toolGatewayService.getToolById(TOOL_ALIASES[tid] || tid);
        return !t || t.status !== "active";
      });
      const toolsValid = allowedTools.length > 0 && missingOrInactiveTools.length === 0;
      const mappingValid = isOperationalRef
        ? agent.primary_category_id === "PLATFORM-REFERRALS"
        : Boolean(assoc && assoc.standard_category_id === agent.primary_category_id);
      const configValid = cfgVal.is_valid && config.general?.enabled_status !== false;

      const issues: string[] = [];
      const knownLimitations: string[] = [];

      if (!runtimeImplemented) {
        issues.push("Specialized category conversational runtime is incomplete.");
        knownLimitations.push(
          "Domain chat runtime not yet implemented; UI Assistant blocks direct conversations while Tool Gateway tasks remain governed by configuration."
        );
      }
      if (!cfgVal.is_valid) {
        issues.push(...cfgVal.validation_errors);
      }
      if (config.general?.enabled_status === false) {
        issues.push("Disabled via agent configuration (general.enabled_status = false).");
      }
      if (!toolsValid) {
        issues.push(
          allowedTools.length === 0
            ? "No active tools enabled in configuration."
            : `Tool dependency issue: ${missingOrInactiveTools.join(", ")}.`
        );
      }
      if (!mappingValid) {
        issues.push(`Category mapping for '${agent.primary_category_id}' is missing or out of sync.`);
      }

      const implementation_status = runtimeImplemented ? "implemented" : "incomplete";
      let operational_status: ManagedAgentSummary["operational_status"] = "operational";
      if (agent.status !== "active" || config.general?.enabled_status === false) {
        operational_status = "inactive";
      } else if (!runtimeImplemented || !configValid || !toolsValid || !mappingValid) {
        operational_status = "attention_required";
      }

      const agentExecs = execsByAgent.get(agent.agent_id.toUpperCase()) || [];
      const completed = agentExecs.filter((e) => e.status === "completed");
      const failed = agentExecs.filter((e) => e.status === "failed");
      const rejected = agentExecs.filter((e) => e.status === "rejected");
      const timed_out = agentExecs.filter((e) => e.status === "timed_out");
      const awaiting_approval = agentExecs.filter((e) => e.status === "awaiting_approval");
      const durations = completed.map((e) => e.duration_ms || 0).filter((d) => d > 0);
      const avgDur = durations.length > 0 ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : 0;

      return {
        agent_id: agent.agent_id,
        name: agent.name,
        description: agent.description,
        agent_type: agent.agent_type,
        primary_category_id: agent.primary_category_id,
        category_name: assoc?.category_name || catEntry?.categoryName || agent.primary_category_id,
        industry_type: catEntry?.industryType || agent.configuration?.specialized_domain || "General",
        version: agent.version,
        contract_version: agent.contract_version,
        active_status: agent.status,
        implementation_status,
        operational_status,
        runtime_implemented: runtimeImplemented,
        config_valid: configValid,
        mapping_valid: mappingValid,
        tools_valid: toolsValid,
        issues,
        known_limitations: knownLimitations,
        capabilities: config.capabilities?.enabled_capabilities || agent.capabilities || [],
        permissions: agent.permissions || [],
        allowed_tools: allowedTools,
        supported_modules: agent.configuration?.supported_modules || [],
        execution_stats: {
          total: agentExecs.length,
          completed: completed.length,
          failed: failed.length,
          rejected: rejected.length,
          timed_out: timed_out.length,
          awaiting_approval: awaiting_approval.length,
          avg_duration_ms: avgDur,
          last_execution_at: agentExecs[0]?.created_at || null,
        },
        organization_count: orgCountByCat.get(agent.primary_category_id) || 0,
        created_at: agent.created_at,
        updated_at: agent.updated_at,
        updated_by: agent.updated_by,
      };
    });
  }

  public async getAgentDetail(agentId: string, actor: AdminAgentActor): Promise<ManagedAgentDetail | null> {
    const cleanId = (agentId || "").trim().toUpperCase();
    const summaries = await this.buildAgentSummaries({ includeReferralAgents: true });
    const summary = summaries.find((s) => s.agent_id.toUpperCase() === cleanId);
    const rawAgent = agentRegistryService.getAgentById(cleanId);
    if (!summary || !rawAgent) return null;

    const config = agentConfigurationService.getConfiguration(cleanId);
    const assoc = agentRegistryService.getAssociationByCategory(rawAgent.primary_category_id);
    const preActivation = this.validatePreActivation(cleanId);
    const versions = agentVersioningService.getAgentVersionHistory(cleanId);
    const allTools = toolGatewayService.getAllTools();
    const canSeePayloads = this.hasPermission(actor, "agents:view_sensitive_payloads");

    const allowedSet = new Set(config.tools?.allowed_tool_ids || []);
    const toolDetails = Array.from(
      new Set([...(config.tools?.allowed_tool_ids || []), ...allTools.filter((t) => allowedSet.has(t.tool_id)).map((t) => t.tool_id)])
    ).map((tid) => {
      const def = toolGatewayService.getToolById(TOOL_ALIASES[tid] || tid);
      const hasPerms = def
        ? def.module_id === "system" || def.required_permissions.every((p) => (rawAgent.permissions || []).includes(p))
        : false;
      return {
        tool_id: tid,
        name: def?.name || tid,
        status: def?.status || "unregistered",
        risk_tier: def?.risk_tier || "unknown",
        module_id: def?.module_id || "unknown",
        registered: Boolean(def),
        permitted: Boolean(def) && hasPerms,
      };
    });

    const recentExecs = agentExecutionEngine
      .listPlatformExecutions({ agent_id: cleanId, limit: 15 })
      .executions.map((ex) => this.sanitizeExecutionForActor(ex, canSeePayloads));

    const recentAudit = agentAuditService.getPlatformAuditEvents({ agent_id: cleanId, limit: 25 }).events;

    return {
      ...summary,
      configuration: config,
      registry_configuration: {
        responsibilities: rawAgent.configuration?.responsibilities || [],
        operational_boundaries: rawAgent.configuration?.operational_boundaries || [],
        supported_modules: rawAgent.configuration?.supported_modules || [],
        specialized_domain: rawAgent.configuration?.specialized_domain || "",
        default_risk_tier: rawAgent.configuration?.default_risk_tier || "low",
      },
      tool_details: toolDetails,
      category_mapping: assoc
        ? {
            category_id: assoc.category_id,
            standard_category_id: assoc.standard_category_id,
            category_name: assoc.category_name,
            mapping_version: assoc.mapping_version,
            status: assoc.status,
          }
        : null,
      pre_activation_validation: preActivation,
      versions,
      recent_executions: recentExecs,
      recent_audit_events: recentAudit,
    };
  }

  // ==========================================
  // 4. OVERVIEW METRICS (REAL & FILTERED)
  // ==========================================

  public async getOverviewMetrics(filters: {
    range?: string;
    category_id?: string;
    agent_id?: string;
    status?: string;
    business_id?: string;
  }): Promise<AgentOverviewMetrics> {
    const range = filters.range || "30d";
    const nowMs = Date.now();
    let startDateIso: string | null = null;
    if (range === "24h") startDateIso = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString();
    else if (range === "7d") startDateIso = new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString();
    else if (range === "30d") startDateIso = new Date(nowMs - 30 * 24 * 60 * 60 * 1000).toISOString();
    else if (range === "90d") startDateIso = new Date(nowMs - 90 * 24 * 60 * 60 * 1000).toISOString();

    const allWithRef = await this.buildAgentSummaries({ includeReferralAgents: true });
    let businessAgents = allWithRef.filter((a) => a.agent_type === "category_specialized");
    const referralAgents = allWithRef.filter((a) => a.agent_type === "operational_referral");

    if (filters.category_id && filters.category_id !== "all") {
      businessAgents = businessAgents.filter(
        (a) => a.primary_category_id.toUpperCase() === filters.category_id!.toUpperCase()
      );
    }
    if (filters.agent_id && filters.agent_id !== "all") {
      businessAgents = businessAgents.filter(
        (a) => a.agent_id.toUpperCase() === filters.agent_id!.toUpperCase()
      );
    }
    if (filters.status && filters.status !== "all") {
      businessAgents = businessAgents.filter(
        (a) => a.active_status === filters.status || a.operational_status === filters.status
      );
    }

    const filteredExecs = agentExecutionEngine.listPlatformExecutions({
      agent_id: filters.agent_id && filters.agent_id !== "all" ? filters.agent_id : undefined,
      category_id: filters.category_id && filters.category_id !== "all" ? filters.category_id : undefined,
      business_id: filters.business_id && filters.business_id !== "all" ? filters.business_id : undefined,
      start_date: startDateIso || undefined,
      limit: 5000,
    }).executions;

    const completed = filteredExecs.filter((e) => e.status === "completed");
    const failed = filteredExecs.filter((e) => e.status === "failed");
    const rejected = filteredExecs.filter((e) => e.status === "rejected");
    const timedOut = filteredExecs.filter((e) => e.status === "timed_out");
    const cancelled = filteredExecs.filter((e) => e.status === "cancelled");
    const awaitingApproval = filteredExecs.filter((e) => e.status === "awaiting_approval");

    const durations = completed.map((e) => e.duration_ms || 0).filter((d) => d > 0);
    const avgDurationMs =
      durations.length > 0 ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : 0;

    const totalToolInvocations = filteredExecs.reduce((sum, e) => sum + (e.tool_invocations?.length || 0), 0);
    const failedToolInvocations = filteredExecs.reduce(
      (sum, e) => sum + (e.tool_invocations || []).filter((t) => t.status === "failed").length,
      0
    );

    const terminalDenom = filteredExecs.length;
    const successRatePct =
      terminalDenom > 0 ? Number(((completed.length / terminalDenom) * 100).toFixed(1)) : null;

    const attentionAgents = businessAgents
      .filter((a) => a.operational_status === "attention_required" || a.issues.length > 0)
      .map((a) => ({
        agent_id: a.agent_id,
        name: a.name,
        category_name: a.category_name,
        operational_status: a.operational_status,
        reasons: a.issues,
      }));

    const auditEvents = agentAuditService.getPlatformAuditEvents({
      agent_id: filters.agent_id && filters.agent_id !== "all" ? filters.agent_id : undefined,
      category_id: filters.category_id && filters.category_id !== "all" ? filters.category_id : undefined,
      business_id: filters.business_id && filters.business_id !== "all" ? filters.business_id : undefined,
      start_date: startDateIso || undefined,
      limit: 15,
    }).events;

    const recentActivity = [
      ...filteredExecs.slice(0, 10).map((ex) => ({
        id: ex.execution_id,
        source: "execution" as const,
        timestamp: ex.created_at,
        agent_id: ex.agent_id,
        business_id: ex.business_id,
        action: `Execution: ${ex.task_type}`,
        status: ex.status,
        actor: ex.requesting_user_email || ex.requesting_user_id,
        detail: ex.failure_reason || `Completed in ${ex.duration_ms || 0}ms`,
      })),
      ...auditEvents.slice(0, 10).map((ev) => ({
        id: ev.audit_event_id,
        source: "audit" as const,
        timestamp: ev.event_timestamp,
        agent_id: ev.agent_id || "SYSTEM",
        business_id: ev.business_id,
        action: ev.action,
        status: ev.result_status,
        actor: ev.actor_email || ev.actor_id,
        detail: ev.failure_code || ev.event_type,
      })),
    ]
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 12);

    return {
      reporting_period: {
        range,
        start_date: startDateIso,
        end_date: new Date(nowMs).toISOString(),
        filters: {
          category_id: filters.category_id,
          agent_id: filters.agent_id,
          status: filters.status,
          business_id: filters.business_id,
        },
      },
      agent_counts: {
        total_business_agents: businessAgents.length,
        operational_ready_agents: businessAgents.filter((a) => a.operational_status === "operational").length,
        registry_active_agents: businessAgents.filter((a) => a.active_status === "active").length,
        inactive_agents: businessAgents.filter((a) => a.active_status !== "active").length,
        incomplete_implementations: businessAgents.filter((a) => a.implementation_status === "incomplete").length,
        requiring_attention: attentionAgents.length,
        operational_referral_agents: referralAgents.length,
      },
      execution_metrics: {
        total_executions: filteredExecs.length,
        completed_executions: completed.length,
        failed_executions: failed.length,
        rejected_executions: rejected.length,
        timed_out_executions: timedOut.length,
        cancelled_executions: cancelled.length,
        awaiting_approval_executions: awaitingApproval.length,
        success_rate_pct: successRatePct,
        success_rate_numerator: completed.length,
        success_rate_denominator: terminalDenom,
        avg_duration_ms: avgDurationMs,
        total_tool_invocations: totalToolInvocations,
        failed_tool_invocations: failedToolInvocations,
      },
      attention_agents: attentionAgents,
      recent_activity: recentActivity,
    };
  }

  // ==========================================
  // 5. LIFECYCLE MANAGEMENT (ACTIVATE / DEACTIVATE)
  // ==========================================

  public async getLifecycleImpact(agentId: string, targetStatus: AgentLifecycleStatus): Promise<{
    agent_id: string;
    agent_name: string;
    current_status: AgentLifecycleStatus;
    target_status: AgentLifecycleStatus;
    affected_category_id: string;
    affected_category_name: string;
    affected_organizations_count: number;
    affected_organizations_sample: Array<{ business_id: string; business_name: string }>;
    behavior_notice: string;
    pre_activation_validation: ReturnType<AdminAgentManagementService["validatePreActivation"]>;
  } | null> {
    const cleanId = (agentId || "").trim().toUpperCase();
    const agent = agentRegistryService.getAgentById(cleanId);
    if (!agent) return null;

    const catEntry = CATEGORY_AGENT_REGISTRY.find((c) => c.standardId === agent.primary_category_id);
    const orgs = await this.fetchAllKnownOrganizations();
    const affectedOrgs = orgs.filter((o) => {
      const std = this.resolveStandardCategoryForOrg(o).standardId;
      return std && std.toUpperCase() === agent.primary_category_id.toUpperCase();
    });

    const isActivating = targetStatus === "active";
    const behaviorNotice = isActivating
      ? `Activating ${agent.name} (${agent.agent_id}) will allow authorized organizations in ${catEntry?.categoryName || agent.primary_category_id} to invoke this agent.`
      : `Deactivating ${agent.name} (${agent.agent_id}) will immediately block all new executions and UI assistant requests for ${catEntry?.categoryName || agent.primary_category_id}. Existing audit logs, version snapshots, and saved configurations will remain preserved.`;

    return {
      agent_id: agent.agent_id,
      agent_name: agent.name,
      current_status: agent.status,
      target_status: targetStatus,
      affected_category_id: agent.primary_category_id,
      affected_category_name: catEntry?.categoryName || agent.primary_category_id,
      affected_organizations_count: affectedOrgs.length,
      affected_organizations_sample: affectedOrgs.slice(0, 8).map((o) => ({
        business_id: o.id,
        business_name: o.business_name,
      })),
      behavior_notice: behaviorNotice,
      pre_activation_validation: this.validatePreActivation(cleanId),
    };
  }

  public async updateAgentLifecycleStatus(params: {
    agentId: string;
    targetStatus: AgentLifecycleStatus;
    reason?: string;
    actor: AdminAgentActor;
  }): Promise<{
    success: boolean;
    statusCode: number;
    agent?: any;
    impact?: any;
    failed_checks?: PreActivationCheckItem[];
    error?: string;
  }> {
    const cleanId = (params.agentId || "").trim().toUpperCase();
    if (!cleanId) {
      return { success: false, statusCode: 400, error: "agentId is required." };
    }

    if (this.inFlightLifecycleOps.has(cleanId)) {
      return {
        success: false,
        statusCode: 409,
        error: `A lifecycle status update for agent '${cleanId}' is already in progress. Please retry shortly.`,
      };
    }

    this.inFlightLifecycleOps.add(cleanId);
    try {
      const agent = agentRegistryService.getAgentById(cleanId);
      if (!agent) {
        return { success: false, statusCode: 404, error: `Agent '${cleanId}' not found in registry.` };
      }

      const impact = await this.getLifecycleImpact(cleanId, params.targetStatus);

      // Strict pre-activation gate
      if (params.targetStatus === "active") {
        const validation = this.validatePreActivation(cleanId);
        if (!validation.eligible) {
          agentAuditService.recordEvent({
            event_type: "agent_activation_blocked",
            event_category: "governance",
            agent_id: cleanId,
            business_id: "PLATFORM-ADMIN",
            category_id: agent.primary_category_id,
            actor_type: "admin",
            actor_id: params.actor.userId,
            actor_email: params.actor.email,
            target_type: "agent",
            target_id: cleanId,
            action: "activate_agent",
            authorization_decision: "denied",
            result_status: "rejected",
            failure_code: "PRE_ACTIVATION_VALIDATION_FAILED",
            sanitized_metadata: { failed_reasons: validation.failed_reasons },
          });

          return {
            success: false,
            statusCode: 400,
            error: `Activation blocked: ${validation.failed_reasons.join(" | ")}`,
            failed_checks: validation.checks.filter((c) => !c.passed),
            impact,
          };
        }
      }

      const prevStatus = agent.status;
      const updateRes = agentRegistryService.updateAgentStatus({
        agentId: cleanId,
        newStatus: params.targetStatus,
        actorId: params.actor.userId,
        actorEmail: params.actor.email,
        reason: params.reason || `Admin updated lifecycle status from ${prevStatus} to ${params.targetStatus}`,
      });

      if (!updateRes.success) {
        return { success: false, statusCode: 400, error: updateRes.error };
      }

      agentAuditService.recordEvent({
        event_type: params.targetStatus === "active" ? "agent_activated" : "agent_deactivated",
        event_category: "governance",
        agent_id: cleanId,
        business_id: "PLATFORM-ADMIN",
        category_id: agent.primary_category_id,
        actor_type: "admin",
        actor_id: params.actor.userId,
        actor_email: params.actor.email,
        target_type: "agent",
        target_id: cleanId,
        action: `update_lifecycle_status:${params.targetStatus}`,
        authorization_decision: "allowed",
        result_status: "success",
        sanitized_metadata: {
          previous_status: prevStatus,
          new_status: params.targetStatus,
          affected_organizations: impact?.affected_organizations_count ?? 0,
          reason: params.reason || "",
        },
      });

      return {
        success: true,
        statusCode: 200,
        agent: updateRes.agent,
        impact,
      };
    } finally {
      this.inFlightLifecycleOps.delete(cleanId);
    }
  }

  // ==========================================
  // 6. CONFIGURATION & TOOL PERMISSION MANAGEMENT
  // ==========================================

  private scanForDisallowedSecrets(obj: any, pathPrefix = ""): string[] {
    const violations: string[] = [];
    if (!obj || typeof obj !== "object") return violations;
    for (const [k, v] of Object.entries(obj)) {
      const fullPath = pathPrefix ? `${pathPrefix}.${k}` : k;
      if (FORBIDDEN_SECRET_KEY_PATTERN.test(k)) {
        violations.push(`Secret or credential field '${fullPath}' cannot be stored in agent configuration.`);
      } else if (v && typeof v === "object" && !Array.isArray(v)) {
        violations.push(...this.scanForDisallowedSecrets(v, fullPath));
      }
    }
    return violations;
  }

  public updateConfiguration(params: {
    agentId: string;
    payload: Record<string, any>;
    actor: AdminAgentActor;
  }): {
    success: boolean;
    statusCode: number;
    configuration?: CommonAgentConfiguration;
    created_version?: string;
    error?: string;
  } {
    const cleanId = (params.agentId || "").trim().toUpperCase();
    const agent = agentRegistryService.getAgentById(cleanId);
    if (!agent) {
      return { success: false, statusCode: 404, error: `Agent '${cleanId}' not found in registry.` };
    }

    const body = params.payload;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return { success: false, statusCode: 400, error: "Configuration payload must be a JSON object." };
    }

    // Reject unsupported top-level keys
    for (const key of Object.keys(body)) {
      if (!ALLOWED_CONFIG_UPDATE_TOP_KEYS.has(key)) {
        return {
          success: false,
          statusCode: 400,
          error: `Unsupported configuration field '${key}'. Only supported contract sections may be updated.`,
        };
      }
    }

    // Reject secrets anywhere in payload
    const secretViolations = this.scanForDisallowedSecrets(body);
    if (secretViolations.length > 0) {
      return { success: false, statusCode: 400, error: secretViolations.join(" ") };
    }

    const currentCfg = agentConfigurationService.getConfiguration(cleanId);
    const merged: CommonAgentConfiguration = JSON.parse(JSON.stringify(currentCfg));

    if (body.general) {
      if (typeof body.general.display_name === "string") merged.general.display_name = body.general.display_name.trim();
      if (typeof body.general.description === "string") merged.general.description = body.general.description.trim();
      if (typeof body.general.enabled_status === "boolean") merged.general.enabled_status = body.general.enabled_status;
      if (typeof body.general.default_locale === "string") merged.general.default_locale = body.general.default_locale.trim();
      if (typeof body.general.timezone_behavior === "string") {
        if (!["business_local", "utc", "user_device"].includes(body.general.timezone_behavior)) {
          return { success: false, statusCode: 400, error: `Invalid timezone_behavior '${body.general.timezone_behavior}'.` };
        }
        merged.general.timezone_behavior = body.general.timezone_behavior;
      }
      if (Array.isArray(body.general.supported_languages)) {
        merged.general.supported_languages = body.general.supported_languages.map(String);
      }
    }

    if (body.behavior) {
      if (body.behavior.response_style !== undefined) merged.behavior.response_style = body.behavior.response_style;
      if (body.behavior.response_detail_level !== undefined) merged.behavior.response_detail_level = body.behavior.response_detail_level;
      if (body.behavior.confirmation_behavior !== undefined) {
        if (!["always_confirm_high_risk", "standard", "autonomous"].includes(body.behavior.confirmation_behavior)) {
          return {
            success: false,
            statusCode: 400,
            error: `Invalid confirmation_behavior '${body.behavior.confirmation_behavior}'.`,
          };
        }
        merged.behavior.confirmation_behavior = body.behavior.confirmation_behavior;
      }
      if (body.behavior.task_handling_preferences) {
        merged.behavior.task_handling_preferences = {
          ...merged.behavior.task_handling_preferences,
          ...body.behavior.task_handling_preferences,
        };
      }
      if (body.behavior.error_handling_preferences) {
        merged.behavior.error_handling_preferences = {
          ...merged.behavior.error_handling_preferences,
          ...body.behavior.error_handling_preferences,
        };
      }
    }

    if (body.execution) {
      if (body.execution.execution_timeout !== undefined) {
        if (typeof body.execution.execution_timeout !== "number" || Number.isNaN(body.execution.execution_timeout)) {
          return { success: false, statusCode: 400, error: "execution.execution_timeout must be a valid number." };
        }
        merged.execution.execution_timeout = body.execution.execution_timeout;
      }
      if (body.execution.retry_policy_reference !== undefined) {
        if (!["standard_exponential", "no_retry", "linear"].includes(body.execution.retry_policy_reference)) {
          return { success: false, statusCode: 400, error: `Invalid retry_policy_reference '${body.execution.retry_policy_reference}'.` };
        }
        merged.execution.retry_policy_reference = body.execution.retry_policy_reference;
      }
      if (body.execution.concurrency_policy_reference !== undefined) {
        if (!["sequential", "concurrent_read"].includes(body.execution.concurrency_policy_reference)) {
          return { success: false, statusCode: 400, error: `Invalid concurrency_policy_reference '${body.execution.concurrency_policy_reference}'.` };
        }
        merged.execution.concurrency_policy_reference = body.execution.concurrency_policy_reference;
      }
      if (body.execution.approval_policy_reference !== undefined) {
        if (!["gateway_risk_tier", "manager_only", "automatic"].includes(body.execution.approval_policy_reference)) {
          return { success: false, statusCode: 400, error: `Invalid approval_policy_reference '${body.execution.approval_policy_reference}'.` };
        }
        merged.execution.approval_policy_reference = body.execution.approval_policy_reference;
      }
      if (body.execution.execution_mode !== undefined) {
        if (!["standard", "dry_run", "simulation"].includes(body.execution.execution_mode)) {
          return { success: false, statusCode: 400, error: `Invalid execution_mode '${body.execution.execution_mode}'.` };
        }
        merged.execution.execution_mode = body.execution.execution_mode;
      }
    }

    if (body.context) {
      if (body.context.organization_context_policy !== undefined) {
        if (!["strict_tenant_isolation", "read_tenant_catalog"].includes(body.context.organization_context_policy)) {
          return {
            success: false,
            statusCode: 400,
            error: `Invalid organization_context_policy '${body.context.organization_context_policy}'. Unrestricted cross-tenant access is forbidden.`,
          };
        }
        merged.context.organization_context_policy = body.context.organization_context_policy;
      }
      if (body.context.category_context_policy !== undefined) {
        if (!["strict_category_boundary", "permissive_category_read"].includes(body.context.category_context_policy)) {
          return {
            success: false,
            statusCode: 400,
            error: `Invalid category_context_policy '${body.context.category_context_policy}'.`,
          };
        }
        merged.context.category_context_policy = body.context.category_context_policy;
      }
      if (body.context.data_access_scope !== undefined) {
        if (!["business_operational_only", "full_organization"].includes(body.context.data_access_scope)) {
          return {
            success: false,
            statusCode: 400,
            error: `Invalid data_access_scope '${body.context.data_access_scope}'. Unrestricted database access is prohibited.`,
          };
        }
        merged.context.data_access_scope = body.context.data_access_scope;
      }
      if (body.context.context_visibility_rules) {
        merged.context.context_visibility_rules = {
          ...merged.context.context_visibility_rules,
          ...body.context.context_visibility_rules,
        };
      }
    }

    // Tool checks (must exist, be active, and be permitted)
    if (body.tools) {
      if (Array.isArray(body.tools.allowed_tool_ids)) {
        for (const tid of body.tools.allowed_tool_ids) {
          if (tid === "*" || String(tid).includes("*")) {
            return { success: false, statusCode: 400, error: "Wildcard tool grants ('*') are prohibited." };
          }
          const canonical = TOOL_ALIASES[tid] || tid;
          const toolDef = toolGatewayService.getToolById(canonical);
          if (!toolDef) {
            return {
              success: false,
              statusCode: 400,
              error: `Tool '${tid}' is not registered in Shared Tool Gateway and cannot be granted.`,
            };
          }
          if (toolDef.status !== "active") {
            return {
              success: false,
              statusCode: 400,
              error: `Tool '${tid}' has status '${toolDef.status}' and cannot be activated for agent '${cleanId}'.`,
            };
          }
          if (toolDef.allowed_agent_ids !== "*" && !toolDef.allowed_agent_ids.includes(cleanId)) {
            return {
              success: false,
              statusCode: 403,
              error: `Tool '${tid}' is restricted and does not permit agent '${cleanId}'.`,
            };
          }
          if (toolDef.module_id !== "system") {
            const hasPerms = toolDef.required_permissions.every((rp) => (agent.permissions || []).includes(rp));
            if (!hasPerms) {
              return {
                success: false,
                statusCode: 403,
                error: `Agent '${cleanId}' lacks required tool permissions [${toolDef.required_permissions.join(", ")}] for '${tid}'.`,
              };
            }
          }
        }
        merged.tools.allowed_tool_ids = Array.from(new Set(body.tools.allowed_tool_ids.map(String)));
      }
      if (Array.isArray(body.tools.restricted_tool_ids)) {
        merged.tools.restricted_tool_ids = Array.from(new Set(body.tools.restricted_tool_ids.map(String)));
      }
      if (body.tools.tool_execution_preferences) {
        merged.tools.tool_execution_preferences = {
          ...merged.tools.tool_execution_preferences,
          ...body.tools.tool_execution_preferences,
        };
      }
    }

    // Capabilities validation + tool dependency check
    if (body.capabilities) {
      if (Array.isArray(body.capabilities.enabled_capabilities)) {
        for (const cap of body.capabilities.enabled_capabilities) {
          if (!agent.capabilities.includes(cap)) {
            return {
              success: false,
              statusCode: 400,
              error: `Capability '${cap}' is not part of registered contract for agent '${cleanId}'.`,
            };
          }
        }
        if (body.capabilities.enabled_capabilities.length > 0 && merged.tools.allowed_tool_ids.length === 0) {
          return {
            success: false,
            statusCode: 400,
            error: "Cannot enable capabilities when no active tools are permitted for execution.",
          };
        }
        // Check capability <-> active tool availability for any restricted/stripped tools
        const activeToolIds = merged.tools.allowed_tool_ids.filter(
          (tid) => !merged.tools.restricted_tool_ids.includes(tid)
        );
        if (body.capabilities.enabled_capabilities.length > 0 && activeToolIds.length === 0) {
          return {
            success: false,
            statusCode: 400,
            error: "Cannot activate capabilities when all allowed tools are restricted.",
          };
        }
        merged.capabilities.enabled_capabilities = body.capabilities.enabled_capabilities;
      }
      if (Array.isArray(body.capabilities.disabled_capabilities)) {
        merged.capabilities.disabled_capabilities = body.capabilities.disabled_capabilities;
      }
      if (body.capabilities.capability_limits) {
        merged.capabilities.capability_limits = {
          ...merged.capabilities.capability_limits,
          ...body.capabilities.capability_limits,
        };
      }
    }

    if (body.agent_specific_parameters && typeof body.agent_specific_parameters === "object") {
      merged.agent_specific_parameters = {
        ...(merged.agent_specific_parameters || {}),
        ...body.agent_specific_parameters,
      };
    }

    // Final schema validation via existing AgentConfigurationService
    const validation = agentConfigurationService.validateConfiguration(merged, cleanId);
    if (!validation.is_valid) {
      return {
        success: false,
        statusCode: 400,
        error: `Configuration validation failed: ${validation.validation_errors.join("; ")}`,
      };
    }

    const saved = agentConfigurationService.updateBaseConfiguration(cleanId, merged, {
      userId: params.actor.userId,
      email: params.actor.email,
    });

    // Optional explicit version snapshot creation + activation so config history is tracked
    let createdVersionStr: string | undefined;
    if (body.create_version !== false) {
      const curSem = agentVersioningService.parseSemanticVersion(agent.version) || { major: 1, minor: 0, patch: 0 };
      const changeType = body.change_type === "minor" ? "minor" : "patch";
      const nextVersion =
        changeType === "minor"
          ? `${curSem.major}.${curSem.minor + 1}.0`
          : `${curSem.major}.${curSem.minor}.${curSem.patch + 1}`;
      const verRes = agentVersioningService.createVersion({
        agentId: cleanId,
        version: nextVersion,
        changeType,
        changeSummary:
          body.change_summary || body.reason || `Admin configuration update by ${params.actor.email || params.actor.userId}`,
        configuration: {
          parameters: {
            response_style: saved.behavior.response_style,
            response_detail_level: saved.behavior.response_detail_level,
            execution_timeout: saved.execution.execution_timeout,
            enabled_status: saved.general.enabled_status,
            allowed_tool_ids: saved.tools.allowed_tool_ids,
            ...(saved.agent_specific_parameters || {}),
          },
        },
        capabilities: saved.capabilities.enabled_capabilities,
        actorId: params.actor.userId,
        actorEmail: params.actor.email,
      });

      if (verRes.success && verRes.versionRecord) {
        agentVersioningService.approveVersion({
          agentId: cleanId,
          version: nextVersion,
          actorId: params.actor.userId,
          actorEmail: params.actor.email,
        });
        agentVersioningService.activateVersion({
          agentId: cleanId,
          version: nextVersion,
          actorId: params.actor.userId,
          actorEmail: params.actor.email,
          reason: body.reason || "Configuration update snapshot activation",
        });
        createdVersionStr = nextVersion;
      }
    }

    agentAuditService.recordEvent({
      event_type: "configuration_updated",
      event_category: "governance",
      agent_id: cleanId,
      agent_configuration_version: createdVersionStr || agent.version,
      business_id: "PLATFORM-ADMIN",
      category_id: agent.primary_category_id,
      actor_type: "admin",
      actor_id: params.actor.userId,
      actor_email: params.actor.email,
      target_type: "policy",
      target_id: saved.identity.configuration_id,
      action: "update_agent_configuration",
      authorization_decision: "allowed",
      result_status: "success",
      sanitized_metadata: {
        version: createdVersionStr || agent.version,
        reason: body.reason || body.change_summary || "Admin configuration update",
      },
    });

    return {
      success: true,
      statusCode: 200,
      configuration: saved,
      created_version: createdVersionStr,
    };
  }

  // ==========================================
  // 7. CATEGORY & AGENT MAPPING MANAGEMENT
  // ==========================================

  public async getCategoryMappingsOverview(): Promise<{
    mappings: CategoryMappingOverviewItem[];
    summary: {
      total_categories: number;
      valid_mappings: number;
      missing_mappings: number;
      duplicate_assignments: number;
      inactive_agent_mappings: number;
      anomalies: string[];
    };
  }> {
    const associations = agentRegistryService.getAllAssociations();
    const agents = agentRegistryService.getAllAgents().filter((a) => a.agent_type === "category_specialized");
    const agentById = new Map(agents.map((a) => [a.agent_id.toUpperCase(), a]));
    const orgs = await this.fetchAllKnownOrganizations();

    const orgCounts = new Map<string, number>();
    for (const org of orgs) {
      const std = this.resolveStandardCategoryForOrg(org).standardId;
      if (std) orgCounts.set(std, (orgCounts.get(std) || 0) + 1);
    }

    // Count duplicate primary agent usages
    const agentUsageCount = new Map<string, number>();
    for (const a of associations) {
      if (a.is_primary) {
        agentUsageCount.set(a.agent_id.toUpperCase(), (agentUsageCount.get(a.agent_id.toUpperCase()) || 0) + 1);
      }
    }

    const globalAnomalies: string[] = [];
    let validCount = 0;
    let missingCount = 0;
    let duplicateCount = 0;
    let inactiveCount = 0;

    const mappings: CategoryMappingOverviewItem[] = CATEGORY_AGENT_REGISTRY.map((cat) => {
      const assoc = associations.find(
        (a) => a.is_primary && a.standard_category_id.toUpperCase() === cat.standardId.toUpperCase()
      );
      const assignedAgent = assoc ? agentById.get(assoc.agent_id.toUpperCase()) : undefined;
      const anomalies: string[] = [];

      if (!assoc) {
        missingCount++;
        anomalies.push(`Missing 1:1 association for ${cat.standardId}.`);
      } else {
        if (!assignedAgent) {
          missingCount++;
          anomalies.push(`Mapped agent '${assoc.agent_id}' not found in registry.`);
        } else {
          if ((agentUsageCount.get(assignedAgent.agent_id.toUpperCase()) || 0) > 1) {
            duplicateCount++;
            anomalies.push(`Agent '${assignedAgent.agent_id}' is assigned to multiple categories.`);
          }
          if (assignedAgent.status !== "active") {
            inactiveCount++;
            anomalies.push(`Assigned agent '${assignedAgent.agent_id}' is '${assignedAgent.status}'.`);
          }
          if (assignedAgent.primary_category_id !== cat.standardId) {
            anomalies.push(
              `Agent primary_category_id ('${assignedAgent.primary_category_id}') differs from category '${cat.standardId}'.`
            );
          }
        }
      }

      if (anomalies.length === 0) {
        validCount++;
      } else {
        globalAnomalies.push(...anomalies.map((m) => `${cat.standardId}: ${m}`));
      }

      const implStatus = assignedAgent
        ? agentResolutionService.isRuntimeImplemented(assignedAgent.agent_id)
          ? "implemented"
          : "incomplete"
        : "missing";

      return {
        standard_category_id: cat.standardId,
        category_id: assoc?.category_id || cat.categoryId,
        category_name: cat.categoryName,
        industry_type: cat.industryType,
        assigned_agent_id: assignedAgent?.agent_id || assoc?.agent_id || null,
        assigned_agent_name: assignedAgent?.name || assoc?.agent_name || null,
        agent_status: assignedAgent?.status || "missing",
        implementation_status: implStatus,
        mapping_status: assoc ? assoc.status : "missing",
        mapping_version: assoc?.mapping_version || "1.0",
        organization_count: orgCounts.get(cat.standardId) || 0,
        anomalies,
        updated_at: assoc?.updated_at || new Date().toISOString(),
      };
    });

    return {
      mappings,
      summary: {
        total_categories: CATEGORY_AGENT_REGISTRY.length,
        valid_mappings: validCount,
        missing_mappings: missingCount,
        duplicate_assignments: duplicateCount,
        inactive_agent_mappings: inactiveCount,
        anomalies: globalAnomalies,
      },
    };
  }

  public async updateCategoryMapping(params: {
    categoryId: string;
    newAgentId: string;
    reason?: string;
    confirmImpact?: boolean;
    actor: AdminAgentActor;
  }): Promise<{
    success: boolean;
    statusCode: number;
    requires_confirmation?: boolean;
    impact?: {
      category_id: string;
      category_name: string;
      current_agent_id: string | null;
      new_agent_id: string;
      affected_organizations_count: number;
    };
    association?: any;
    error?: string;
  }> {
    const cleanCat = (params.categoryId || "").trim().toUpperCase();
    const cleanAgent = (params.newAgentId || "").trim().toUpperCase();
    const catMeta = CATEGORY_AGENT_REGISTRY.find((c) => c.standardId.toUpperCase() === cleanCat);
    if (!catMeta) {
      return { success: false, statusCode: 404, error: `Unknown category '${params.categoryId}'.` };
    }

    const currentAssoc = agentRegistryService.getAssociationByCategory(cleanCat);
    const orgs = await this.fetchAllKnownOrganizations();
    const affectedOrgs = orgs.filter((o) => this.resolveStandardCategoryForOrg(o).standardId === cleanCat);

    const impact = {
      category_id: cleanCat,
      category_name: catMeta.categoryName,
      current_agent_id: currentAssoc?.agent_id || null,
      new_agent_id: cleanAgent,
      affected_organizations_count: affectedOrgs.length,
    };

    if (!params.confirmImpact) {
      return {
        success: false,
        statusCode: 409,
        requires_confirmation: true,
        impact,
        error: "Explicit confirmation (confirmImpact: true) is required before updating category-to-agent mapping.",
      };
    }

    const res = agentRegistryService.updateCategoryAssociation({
      categoryId: cleanCat,
      newAgentId: cleanAgent,
      actorId: params.actor.userId,
      actorEmail: params.actor.email,
      reason: params.reason,
    });

    if (!res.success) {
      return { success: false, statusCode: 400, error: res.error, impact };
    }

    agentAuditService.recordEvent({
      event_type: "category_mapping_updated",
      event_category: "governance",
      agent_id: cleanAgent,
      business_id: "PLATFORM-ADMIN",
      category_id: cleanCat,
      actor_type: "admin",
      actor_id: params.actor.userId,
      actor_email: params.actor.email,
      target_type: "policy",
      target_id: res.association!.id,
      action: "update_category_mapping",
      authorization_decision: "allowed",
      result_status: "success",
      sanitized_metadata: {
        previous_agent_id: impact.current_agent_id,
        new_agent_id: cleanAgent,
        affected_organizations: affectedOrgs.length,
        reason: params.reason || "",
      },
    });

    return {
      success: true,
      statusCode: 200,
      impact,
      association: res.association,
    };
  }

  // ==========================================
  // 8. EXECUTION MONITORING, REDACTION & SAFE RETRY
  // ==========================================

  private categorizeFailure(exec: AgentExecutionRecord): FailureInvestigationSummary["failure_category"] {
    const code = (exec.failure_code || "").toLowerCase();
    if (code.includes("auth")) return "authorization";
    if (code.includes("validation")) return "validation";
    if (code.includes("config")) return "configuration";
    if (code.includes("timeout")) return "timeout";
    if (code.includes("tool")) return "tool_error";
    if (code.includes("unavailable")) return "agent_unavailable";
    return "unknown";
  }

  public evaluateRetrySafety(exec: AgentExecutionRecord): { eligible: boolean; reason: string } {
    if (!["failed", "timed_out"].includes(exec.status)) {
      return {
        eligible: false,
        reason: `Executions in status '${exec.status}' cannot be retried (must be 'failed' or 'timed_out').`,
      };
    }

    if (!READ_ONLY_SAFE_TASKS.has(exec.task_type)) {
      return {
        eligible: false,
        reason: `Task type '${exec.task_type}' may modify business or financial state and cannot be automatically retried.`,
      };
    }

    const usedTools = [
      ...(exec.requested_tool_ids || []),
      ...(exec.tool_invocations || []).map((t) => t.tool_id),
    ];

    for (const tid of usedTools) {
      if (MUTATING_OR_FINANCIAL_TOOLS.has(tid)) {
        return {
          eligible: false,
          reason: `Execution involves state-changing/financial tool '${tid}' and is blocked from retry to prevent duplicate transactions.`,
        };
      }
      const toolDef = toolGatewayService.getToolById(TOOL_ALIASES[tid] || tid);
      if (toolDef && (toolDef.risk_tier === "high" || toolDef.side_effect_type === "write")) {
        return {
          eligible: false,
          reason: `Tool '${tid}' is marked '${toolDef.side_effect_type}/${toolDef.risk_tier}' and cannot be safely retried.`,
        };
      }
    }

    return { eligible: true, reason: "Read-only idempotent task eligible for safe manual retry." };
  }

  public sanitizeExecutionForActor(exec: AgentExecutionRecord, canViewSensitivePayloads: boolean): AgentExecutionRecord {
    if (canViewSensitivePayloads) {
      return exec;
    }

    const redactedNotice = "[REDACTED — Requires agents:view_sensitive_payloads permission]";
    return {
      ...exec,
      task_input: { redacted: true, message: redactedNotice },
      result_data: exec.result_data ? { redacted: true, message: redactedNotice } : undefined,
      failure_reason: exec.failure_reason ? exec.failure_reason.replace(/sk-[a-zA-Z0-9]+/g, "[REDACTED]") : undefined,
      tool_invocations: (exec.tool_invocations || []).map((t) => ({
        ...t,
        parameters: { redacted: true },
        result_data: t.result_data ? { redacted: true } : undefined,
      })),
    };
  }

  public listExecutionsForAdmin(
    filter: {
      business_id?: string;
      agent_id?: string;
      category_id?: string;
      status?: any;
      failure_code?: string;
      start_date?: string;
      end_date?: string;
      search?: string;
      limit?: number;
      offset?: number;
    },
    actor: AdminAgentActor
  ) {
    const canSeePayloads = this.hasPermission(actor, "agents:view_sensitive_payloads");
    const result = agentExecutionEngine.listPlatformExecutions(filter);
    return {
      ...result,
      payloads_redacted: !canSeePayloads,
      executions: result.executions.map((ex) => {
        const sanitized = this.sanitizeExecutionForActor(ex, canSeePayloads);
        const retryCheck = this.evaluateRetrySafety(ex);
        return {
          ...sanitized,
          investigation: {
            failure_category: this.categorizeFailure(ex),
            failure_code: ex.failure_code || "none",
            failure_reason: sanitized.failure_reason || "",
            retry_eligible: retryCheck.eligible,
            retry_blocked_reason: retryCheck.eligible ? undefined : retryCheck.reason,
            payload_redacted: !canSeePayloads,
          } satisfies FailureInvestigationSummary,
        };
      }),
    };
  }

  public async retrySafeExecution(
    executionId: string,
    actor: AdminAgentActor
  ): Promise<{
    success: boolean;
    statusCode: number;
    execution?: AgentExecutionRecord;
    error?: string;
  }> {
    const original = agentExecutionEngine.getPlatformExecutionById(executionId);
    if (!original) {
      return { success: false, statusCode: 404, error: `Execution '${executionId}' not found.` };
    }

    const safety = this.evaluateRetrySafety(original);
    if (!safety.eligible) {
      agentAuditService.recordEvent({
        event_type: "execution_retry_blocked",
        event_category: "governance",
        execution_id: executionId,
        correlation_id: original.correlation_id,
        agent_id: original.agent_id,
        business_id: original.business_id,
        actor_type: "admin",
        actor_id: actor.userId,
        actor_email: actor.email,
        target_type: "execution",
        target_id: executionId,
        action: "retry_execution",
        authorization_decision: "denied",
        result_status: "rejected",
        failure_code: "UNSAFE_RETRY_BLOCKED",
        sanitized_metadata: { reason: safety.reason },
      });
      return { success: false, statusCode: 400, error: safety.reason };
    }

    const res = await agentExecutionEngine.submitExecution(
      {
        agent_id: original.agent_id,
        business_id: original.business_id,
        task_type: original.task_type,
        task_input: original.task_input || {},
        requested_tool_ids: original.requested_tool_ids,
        idempotency_key: `admin_retry_${executionId}_${Date.now()}`,
        correlation_id: original.correlation_id,
      },
      {
        userId: actor.userId,
        email: actor.email,
        isPlatformAdmin: true,
      }
    );

    agentAuditService.recordEvent({
      event_type: "execution_admin_retried",
      event_category: "governance",
      execution_id: res.execution.execution_id,
      correlation_id: original.correlation_id,
      agent_id: original.agent_id,
      business_id: original.business_id,
      actor_type: "admin",
      actor_id: actor.userId,
      actor_email: actor.email,
      target_type: "execution",
      target_id: executionId,
      action: "retry_execution",
      authorization_decision: "allowed",
      result_status: res.execution.status === "completed" ? "success" : "failed",
      sanitized_metadata: { new_execution_id: res.execution.execution_id },
    });

    return {
      success: true,
      statusCode: 200,
      execution: this.sanitizeExecutionForActor(
        res.execution,
        this.hasPermission(actor, "agents:view_sensitive_payloads")
      ),
    };
  }

  // ==========================================
  // 9. ORGANIZATION-LEVEL AGENT ACCESS & OVERRIDES
  // ==========================================

  public async listOrganizationAgentAccess(filters?: {
    search?: string;
    category_id?: string;
    agent_id?: string;
  }): Promise<OrganizationAgentAccessItem[]> {
    const orgs = await this.fetchAllKnownOrganizations();
    const overrides = agentConfigurationService.listAllOrganizationOverrides();
    const overrideMap = new Map(overrides.map((o) => [`${o.business_id}:${o.agent_id.toUpperCase()}`, o]));

    const items: OrganizationAgentAccessItem[] = orgs.map((org) => {
      const catResolved = this.resolveStandardCategoryForOrg(org);
      const assoc = catResolved.standardId
        ? agentRegistryService.getAssociationByCategory(catResolved.standardId)
        : null;
      const agent = assoc ? agentRegistryService.getAgentById(assoc.agent_id) : null;
      const runtimeImplemented = agent ? agentResolutionService.isRuntimeImplemented(agent.agent_id) : false;
      const override = agent ? overrideMap.get(`${org.id}:${agent.agent_id.toUpperCase()}`) || null : null;
      const config = agent ? agentConfigurationService.getConfiguration(agent.agent_id) : null;

      let effectiveAvailability: "available" | "unavailable" = "unavailable";
      let availabilityReason = "No mapped business agent.";

      if (!catResolved.standardId || !assoc) {
        availabilityReason = "Organization has no active category-to-agent mapping.";
      } else if (!agent) {
        availabilityReason = `Assigned agent '${assoc.agent_id}' is not registered.`;
      } else if (org.status && org.status !== "active") {
        availabilityReason = `Organization status is '${org.status}'.`;
      } else if (agent.status !== "active") {
        availabilityReason = `Assigned agent '${agent.agent_id}' is currently '${agent.status}'.`;
      } else if (config?.general?.enabled_status === false) {
        availabilityReason = `Assigned agent '${agent.agent_id}' is disabled in configuration.`;
      } else if (!runtimeImplemented) {
        availabilityReason = `Specialized conversational runtime for ${agent.agent_id} is not yet implemented.`;
      } else {
        effectiveAvailability = "available";
        availabilityReason = `Active, authorized, and runtime-ready (${agent.agent_id}).`;
      }

      return {
        business_id: org.id,
        business_name: org.business_name || org.id,
        status: org.status || "active",
        category_id: org.category_id || catResolved.standardId,
        standard_category_id: catResolved.standardId,
        category_name: catResolved.categoryName,
        assigned_agent_id: agent?.agent_id || assoc?.agent_id || null,
        assigned_agent_name: agent?.name || assoc?.agent_name || null,
        agent_active_status: agent?.status || "missing",
        runtime_implemented: runtimeImplemented,
        effective_availability: effectiveAvailability,
        availability_reason: availabilityReason,
        has_override: Boolean(override),
        override,
      };
    });

    return items.filter((item) => {
      if (filters?.category_id && filters.category_id !== "all") {
        if ((item.standard_category_id || "").toUpperCase() !== filters.category_id.toUpperCase()) return false;
      }
      if (filters?.agent_id && filters.agent_id !== "all") {
        if ((item.assigned_agent_id || "").toUpperCase() !== filters.agent_id.toUpperCase()) return false;
      }
      if (filters?.search) {
        const q = filters.search.toLowerCase().trim();
        const match =
          item.business_name.toLowerCase().includes(q) ||
          item.business_id.toLowerCase().includes(q) ||
          (item.category_name || "").toLowerCase().includes(q) ||
          (item.assigned_agent_id || "").toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }

  public async updateOrganizationOverrideForAdmin(params: {
    businessId: string;
    agentId: string;
    overridePayload: {
      display_name_override?: string;
      response_style_override?: CommonAgentConfiguration["behavior"]["response_style"];
      response_detail_level_override?: CommonAgentConfiguration["behavior"]["response_detail_level"];
      execution_timeout_override?: number;
      disabled_capabilities_override?: string[];
      restricted_tool_ids_override?: string[];
      custom_parameters?: Record<string, any>;
    };
    actor: AdminAgentActor;
  }) {
    const secretViolations = this.scanForDisallowedSecrets(params.overridePayload);
    if (secretViolations.length > 0) {
      throw new Error(secretViolations.join(" "));
    }

    return agentConfigurationService.saveOrganizationOverride(
      {
        businessId: params.businessId,
        agentId: params.agentId,
        displayNameOverride: params.overridePayload.display_name_override,
        responseStyleOverride: params.overridePayload.response_style_override,
        responseDetailLevelOverride: params.overridePayload.response_detail_level_override,
        executionTimeoutOverride: params.overridePayload.execution_timeout_override,
        disabledCapabilitiesOverride: params.overridePayload.disabled_capabilities_override,
        restrictedToolIdsOverride: params.overridePayload.restricted_tool_ids_override,
        customParameters: params.overridePayload.custom_parameters,
      },
      {
        userId: params.actor.userId,
        email: params.actor.email,
        isPlatformAdmin: true,
      }
    );
  }
}

function targetIdIfAgent(id: string): string | undefined {
  const upper = (id || "").trim().toUpperCase();
  return upper.startsWith("AGT-") ? upper : undefined;
}

export const adminAgentManagementService = new AdminAgentManagementService();

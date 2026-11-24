/**
 * GeFlow AI — Step 20: Admin Agent Management API Routes (/api/admin/agents)
 *
 * Strictly authenticated, RBAC-permissioned, fail-closed administrative API
 * for governing the 29 specialized business AI agents.
 */

import { Router, Request, Response, NextFunction } from "express";
import { organizationAuthService } from "../auth/organizationAuthService";
import { serverSupabase } from "../supabase";
import { agentRegistryService } from "./agentRegistryService";
import { agentVersioningService } from "./agentVersioningService";
import { agentConfigurationService } from "../configurations/agentConfigurationService";
import { agentAuditService } from "../executions/agentAuditService";
import { toolGatewayService } from "../tools/toolGatewayService";
import { adminAgentManagementService } from "./adminAgentManagementService";
import { AdminAgentActor, AdminAgentPermission } from "./adminAgentManagementTypes";

export const adminAgentRouter = Router();

async function resolveAdminActorMiddleware(req: Request, res: Response, next: NextFunction) {
  try {
    const resolved = await organizationAuthService.resolveUser(req);
    if (!resolved) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }

    let isAdmin = resolved.isPlatformAdmin;
    let dbRole: string | null = null;

    if (process.env.NODE_ENV !== "test" && !process.env.VITEST) {
      try {
        const { data: roleRow } = await serverSupabase
          .from("user_roles")
          .select("role")
          .eq("user_id", resolved.userId)
          .maybeSingle();
        if (roleRow?.role) {
          dbRole = String(roleRow.role);
          if (
            ["admin", "super_admin", "agent_admin", "read_only_admin", "security_auditor"].includes(
              dbRole.toLowerCase()
            )
          ) {
            isAdmin = true;
          }
        }
      } catch {
        /* ignore offline DB errors */
      }
    }

    const actor = adminAgentManagementService.resolveActorPermissions({
      userId: resolved.userId,
      email: resolved.email,
      isPlatformAdmin: isAdmin,
      dbRole: dbRole?.toLowerCase() || null,
    });

    if (!actor.isPlatformAdmin || actor.adminRole === "none") {
      return res.status(403).json({
        success: false,
        error: "Administrator privileges are required to access AI Agent Management.",
      });
    }

    (req as any).adminAgentActor = actor;
    return next();
  } catch (err: any) {
    return res.status(401).json({ success: false, error: err?.message || "Unauthorized" });
  }
}

function requirePermission(permission: AdminAgentPermission) {
  return (req: Request, res: Response, next: NextFunction) => {
    const actor = (req as any).adminAgentActor as AdminAgentActor | undefined;
    if (!actor) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    if (!adminAgentManagementService.hasPermission(actor, permission)) {
      adminAgentManagementService.recordSecurityDenial({
        actor,
        action: `${req.method} ${req.path}`,
        targetType: req.path.includes("executions")
          ? "execution"
          : req.params.agentId
          ? "agent"
          : "policy",
        targetId: req.params.agentId || req.params.executionId || req.params.categoryId || req.path,
        requiredPermission: permission,
      });
      return res.status(403).json({
        success: false,
        error: `Forbidden: Missing required admin permission '${permission}'.`,
        requiredPermission: permission,
        adminRole: actor.adminRole,
      });
    }
    return next();
  };
}

adminAgentRouter.use(resolveAdminActorMiddleware);

// 1. Current Admin Permissions & Role
adminAgentRouter.get("/me/permissions", (req: Request, res: Response) => {
  const actor = (req as any).adminAgentActor as AdminAgentActor;
  return res.json({
    success: true,
    userId: actor.userId,
    email: actor.email,
    adminRole: actor.adminRole,
    permissions: actor.permissions,
  });
});

// 2. Overview Metrics
adminAgentRouter.get("/overview", requirePermission("agents:read"), async (req: Request, res: Response) => {
  try {
    const overview = await adminAgentManagementService.getOverviewMetrics({
      range: (req.query.range as string) || "30d",
      category_id: req.query.category_id as string | undefined,
      agent_id: req.query.agent_id as string | undefined,
      status: req.query.status as string | undefined,
      business_id: req.query.business_id as string | undefined,
    });
    return res.json({ success: true, overview });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 3. List Registered Agents (with filtering)
adminAgentRouter.get("/", requirePermission("agents:read"), async (req: Request, res: Response) => {
  try {
    const includeReferral = req.query.include_referral === "true";
    const search = ((req.query.search as string) || "").trim().toLowerCase();
    const categoryId = (req.query.category_id as string) || "";
    const status = (req.query.status as string) || "";
    const operationalStatus = (req.query.operational_status as string) || "";
    const implementationStatus = (req.query.implementation_status as string) || "";

    let agents = await adminAgentManagementService.buildAgentSummaries({
      includeReferralAgents: includeReferral,
    });

    if (search) {
      agents = agents.filter(
        (a) =>
          a.agent_id.toLowerCase().includes(search) ||
          a.name.toLowerCase().includes(search) ||
          a.category_name.toLowerCase().includes(search) ||
          a.primary_category_id.toLowerCase().includes(search)
      );
    }
    if (categoryId && categoryId !== "all") {
      agents = agents.filter((a) => a.primary_category_id.toUpperCase() === categoryId.toUpperCase());
    }
    if (status && status !== "all") {
      agents = agents.filter((a) => a.active_status === status);
    }
    if (operationalStatus && operationalStatus !== "all") {
      agents = agents.filter((a) => a.operational_status === operationalStatus);
    }
    if (implementationStatus && implementationStatus !== "all") {
      agents = agents.filter((a) => a.implementation_status === implementationStatus);
    }

    return res.json({ success: true, count: agents.length, agents });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 4. Registered Tools Catalog (for Admin Configuration inspection)
adminAgentRouter.get("/tools", requirePermission("agents:read"), (_req: Request, res: Response) => {
  try {
    const tools = toolGatewayService.getAllTools();
    return res.json({ success: true, count: tools.length, tools });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 5. Category-to-Agent Mappings Overview & Anomaly Detection
adminAgentRouter.get("/mappings", requirePermission("agents:read"), async (_req: Request, res: Response) => {
  try {
    const result = await adminAgentManagementService.getCategoryMappingsOverview();
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 6. Update Category-to-Agent Mapping (Enforces 1:1 Uniqueness + Confirmation)
adminAgentRouter.post(
  "/mappings/:categoryId",
  requirePermission("agents:manage_mappings"),
  async (req: Request, res: Response) => {
    try {
      const actor = (req as any).adminAgentActor as AdminAgentActor;
      const { categoryId } = req.params;
      const { new_agent_id, reason, confirm_impact } = req.body || {};

      if (!new_agent_id) {
        return res.status(400).json({ success: false, error: "new_agent_id is required." });
      }

      const result = await adminAgentManagementService.updateCategoryMapping({
        categoryId,
        newAgentId: new_agent_id,
        reason,
        confirmImpact: confirm_impact === true,
        actor,
      });

      return res.status(result.statusCode).json(result);
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

// 7. Cross-Organization Execution Monitoring & Failure Investigation
adminAgentRouter.get(
  "/executions",
  requirePermission("agents:view_executions"),
  (req: Request, res: Response) => {
    try {
      const actor = (req as any).adminAgentActor as AdminAgentActor;
      const data = adminAgentManagementService.listExecutionsForAdmin(
        {
          business_id: req.query.business_id as string | undefined,
          agent_id: req.query.agent_id as string | undefined,
          category_id: req.query.category_id as string | undefined,
          status: req.query.status as any,
          failure_code: req.query.failure_code as string | undefined,
          start_date: req.query.start_date as string | undefined,
          end_date: req.query.end_date as string | undefined,
          search: req.query.search as string | undefined,
          limit: req.query.limit ? Number(req.query.limit) : 50,
          offset: req.query.offset ? Number(req.query.offset) : 0,
        },
        actor
      );
      return res.json({ success: true, ...data });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

// 8. Safe Manual Retry for Idempotent Read-Only Executions
adminAgentRouter.post(
  "/executions/:executionId/retry",
  requirePermission("agents:manage_lifecycle"),
  async (req: Request, res: Response) => {
    try {
      const actor = (req as any).adminAgentActor as AdminAgentActor;
      const { executionId } = req.params;
      const result = await adminAgentManagementService.retrySafeExecution(executionId, actor);
      return res.status(result.statusCode).json(result);
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

// 9. Organization-Level Agent Access & Overrides List
adminAgentRouter.get(
  "/organizations",
  requirePermission("agents:read"),
  async (req: Request, res: Response) => {
    try {
      const organizations = await adminAgentManagementService.listOrganizationAgentAccess({
        search: req.query.search as string | undefined,
        category_id: req.query.category_id as string | undefined,
        agent_id: req.query.agent_id as string | undefined,
      });
      return res.json({ success: true, count: organizations.length, organizations });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

// 10. Save Organization-Level Agent Override
adminAgentRouter.post(
  "/organizations/:businessId/agents/:agentId/override",
  requirePermission("agents:manage_org_access"),
  async (req: Request, res: Response) => {
    try {
      const actor = (req as any).adminAgentActor as AdminAgentActor;
      const { businessId, agentId } = req.params;
      const override = await adminAgentManagementService.updateOrganizationOverrideForAdmin({
        businessId,
        agentId,
        overridePayload: req.body || {},
        actor,
      });
      return res.json({ success: true, override });
    } catch (err: any) {
      const msg = err?.message || "Failed to update organization override.";
      const code = msg.toLowerCase().includes("unauthorized") || msg.toLowerCase().includes("denied") ? 403 : 400;
      return res.status(code).json({ success: false, error: msg });
    }
  }
);

// 11. Delete Organization-Level Agent Override
adminAgentRouter.delete(
  "/organizations/:businessId/agents/:agentId/override",
  requirePermission("agents:manage_org_access"),
  async (req: Request, res: Response) => {
    try {
      const actor = (req as any).adminAgentActor as AdminAgentActor;
      const { businessId, agentId } = req.params;
      const result = await agentConfigurationService.deleteOrganizationOverride(businessId, agentId, {
        userId: actor.userId,
        email: actor.email,
        isPlatformAdmin: true,
      });
      if (!result.success) {
        return res.status(404).json({ success: false, error: "Organization override not found." });
      }
      return res.json({ success: true });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

// 12. Tamper-Evident Audit History & Cryptographic Integrity Check
adminAgentRouter.get(
  "/audit-events",
  requirePermission("agents:view_audit"),
  (req: Request, res: Response) => {
    try {
      const ledgerResult = agentAuditService.getPlatformAuditEvents({
        business_id: req.query.business_id as string | undefined,
        agent_id: req.query.agent_id as string | undefined,
        category_id: req.query.category_id as string | undefined,
        event_category: req.query.event_category as any,
        event_type: req.query.event_type as string | undefined,
        result_status: req.query.result_status as string | undefined,
        start_date: req.query.start_date as string | undefined,
        end_date: req.query.end_date as string | undefined,
        search: req.query.search as string | undefined,
        limit: req.query.limit ? Number(req.query.limit) : 50,
        offset: req.query.offset ? Number(req.query.offset) : 0,
      });
      const integrity = agentAuditService.verifyAuditIntegrity();
      const registryHistory = agentRegistryService.getAuditHistory(
        (req.query.agent_id as string | undefined) || undefined
      );

      return res.json({
        success: true,
        ...ledgerResult,
        integrity,
        registry_history: registryHistory.slice(0, 50),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

// 13. Single Agent Detail (MUST come after static subroutes!)
adminAgentRouter.get("/:agentId", requirePermission("agents:read"), async (req: Request, res: Response) => {
  try {
    const actor = (req as any).adminAgentActor as AdminAgentActor;
    const detail = await adminAgentManagementService.getAgentDetail(req.params.agentId, actor);
    if (!detail) {
      return res.status(404).json({ success: false, error: `Agent '${req.params.agentId}' not found.` });
    }
    return res.json({ success: true, agent: detail });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 14. Pre-Activation & Lifecycle Impact Check
adminAgentRouter.get(
  "/:agentId/lifecycle-impact",
  requirePermission("agents:read"),
  async (req: Request, res: Response) => {
    try {
      const targetStatus = ((req.query.target_status as string) || "inactive") as any;
      const impact = await adminAgentManagementService.getLifecycleImpact(req.params.agentId, targetStatus);
      if (!impact) {
        return res.status(404).json({ success: false, error: `Agent '${req.params.agentId}' not found.` });
      }
      return res.json({ success: true, impact });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

// 15. Activate / Deactivate Agent Status (Strict Pre-Activation Gate + Concurrency Lock)
adminAgentRouter.patch(
  "/:agentId/status",
  requirePermission("agents:manage_lifecycle"),
  async (req: Request, res: Response) => {
    try {
      const actor = (req as any).adminAgentActor as AdminAgentActor;
      const { status, reason } = req.body || {};
      if (!status) {
        return res.status(400).json({ success: false, error: "Target status is required." });
      }
      const result = await adminAgentManagementService.updateAgentLifecycleStatus({
        agentId: req.params.agentId,
        targetStatus: status,
        reason,
        actor,
      });
      return res.status(result.statusCode).json(result);
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

// 16. Update Agent Configuration & Tool/Capability Permissions
adminAgentRouter.patch(
  "/:agentId/configuration",
  requirePermission("agents:manage_config"),
  (req: Request, res: Response) => {
    try {
      const actor = (req as any).adminAgentActor as AdminAgentActor;
      const result = adminAgentManagementService.updateConfiguration({
        agentId: req.params.agentId,
        payload: req.body || {},
        actor,
      });
      return res.status(result.statusCode).json(result);
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

// 17. List Agent Versions & Contracts
adminAgentRouter.get("/:agentId/versions", requirePermission("agents:read"), (req: Request, res: Response) => {
  try {
    const cleanId = req.params.agentId.trim().toUpperCase();
    const agent = agentRegistryService.getAgentById(cleanId);
    if (!agent) {
      return res.status(404).json({ success: false, error: `Agent '${cleanId}' not found.` });
    }
    const versions = agentVersioningService.getAgentVersionHistory(cleanId);
    const active = agentVersioningService.getActiveVersion(cleanId);
    const contracts = agentRegistryService.getContractVersions();
    return res.json({
      success: true,
      agent_id: cleanId,
      active_version: active?.version || agent.version,
      versions,
      contracts,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 18. Compare Two Agent Versions
adminAgentRouter.get(
  "/:agentId/versions/compare",
  requirePermission("agents:read"),
  (req: Request, res: Response) => {
    try {
      const from = req.query.from as string;
      const to = req.query.to as string;
      if (!from || !to) {
        return res.status(400).json({ success: false, error: "Both 'from' and 'to' version parameters are required." });
      }
      const comparison = agentVersioningService.compareVersions(req.params.agentId, from, to);
      if (!comparison) {
        return res.status(404).json({ success: false, error: "One or both specified versions do not exist." });
      }
      return res.json({ success: true, comparison });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

// 19. Approve a Version
adminAgentRouter.post(
  "/:agentId/versions/:version/approve",
  requirePermission("agents:manage_versions"),
  (req: Request, res: Response) => {
    try {
      const actor = (req as any).adminAgentActor as AdminAgentActor;
      const result = agentVersioningService.approveVersion({
        agentId: req.params.agentId,
        version: req.params.version,
        actorId: actor.userId,
        actorEmail: actor.email,
        notes: req.body?.notes,
      });
      if (!result.success) {
        return res.status(400).json(result);
      }
      agentAuditService.recordEvent({
        event_type: "version_approved",
        event_category: "governance",
        agent_id: req.params.agentId.toUpperCase(),
        agent_configuration_version: req.params.version,
        business_id: "PLATFORM-ADMIN",
        actor_type: "admin",
        actor_id: actor.userId,
        actor_email: actor.email,
        target_type: "agent",
        target_id: req.params.agentId.toUpperCase(),
        action: "approve_version",
        authorization_decision: "allowed",
        result_status: "success",
        sanitized_metadata: { version: req.params.version },
      });
      return res.json(result);
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

// 20. Activate an Approved Version
adminAgentRouter.post(
  "/:agentId/versions/:version/activate",
  requirePermission("agents:manage_versions"),
  (req: Request, res: Response) => {
    try {
      const actor = (req as any).adminAgentActor as AdminAgentActor;
      const cleanId = req.params.agentId.trim().toUpperCase();
      const targetVer = agentVersioningService.getAgentVersion(cleanId, req.params.version);
      if (!targetVer) {
        return res.status(404).json({ success: false, error: `Version '${req.params.version}' not found.` });
      }

      const compat = agentVersioningService.validateContractCompatibility(targetVer.contract_version);
      if (!compat.compatible) {
        return res.status(400).json({ success: false, error: compat.error });
      }

      const result = agentVersioningService.activateVersion({
        agentId: cleanId,
        version: req.params.version,
        actorId: actor.userId,
        actorEmail: actor.email,
        reason: req.body?.reason,
      });
      if (!result.success) {
        return res.status(400).json(result);
      }

      // Sync restored parameters back into CommonAgentConfiguration if present
      syncVersionSnapshotToBaseConfig(cleanId, targetVer, actor);

      agentAuditService.recordEvent({
        event_type: "version_activated",
        event_category: "governance",
        agent_id: cleanId,
        agent_configuration_version: req.params.version,
        business_id: "PLATFORM-ADMIN",
        actor_type: "admin",
        actor_id: actor.userId,
        actor_email: actor.email,
        target_type: "agent",
        target_id: cleanId,
        action: "activate_version",
        authorization_decision: "allowed",
        result_status: "success",
        sanitized_metadata: { version: req.params.version, reason: req.body?.reason || "" },
      });

      return res.json(result);
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

// 21. Controlled Non-Destructive Rollback to Historical Version
adminAgentRouter.post(
  "/:agentId/rollback",
  requirePermission("agents:manage_versions"),
  (req: Request, res: Response) => {
    try {
      const actor = (req as any).adminAgentActor as AdminAgentActor;
      const cleanId = req.params.agentId.trim().toUpperCase();
      const { target_version, rollback_reason } = req.body || {};

      if (!target_version || !rollback_reason || !String(rollback_reason).trim()) {
        return res.status(400).json({
          success: false,
          error: "Both 'target_version' and 'rollback_reason' are mandatory for version rollback.",
        });
      }

      const result = agentVersioningService.rollbackVersion({
        agentId: cleanId,
        targetVersion: target_version,
        rollbackReason: String(rollback_reason).trim(),
        actorId: actor.userId,
        actorEmail: actor.email,
      });

      if (!result.success || !result.newVersionRecord) {
        return res.status(400).json(result);
      }

      syncVersionSnapshotToBaseConfig(cleanId, result.newVersionRecord, actor);

      agentAuditService.recordEvent({
        event_type: "version_rolled_back",
        event_category: "governance",
        agent_id: cleanId,
        agent_configuration_version: result.newVersionRecord.version,
        business_id: "PLATFORM-ADMIN",
        actor_type: "admin",
        actor_id: actor.userId,
        actor_email: actor.email,
        target_type: "agent",
        target_id: cleanId,
        action: "rollback_version",
        authorization_decision: "allowed",
        result_status: "success",
        sanitized_metadata: {
          restored_from_version: target_version,
          new_active_version: result.newVersionRecord.version,
          reason: rollback_reason,
        },
      });

      return res.json(result);
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

function syncVersionSnapshotToBaseConfig(agentId: string, versionRecord: any, actor: AdminAgentActor): void {
  try {
    const current = agentConfigurationService.getConfiguration(agentId);
    const params = versionRecord?.configuration?.parameters || {};
    const updated = JSON.parse(JSON.stringify(current));

    if (params.response_style) updated.behavior.response_style = params.response_style;
    if (params.response_detail_level) updated.behavior.response_detail_level = params.response_detail_level;
    if (typeof params.execution_timeout === "number") updated.execution.execution_timeout = params.execution_timeout;
    if (typeof params.enabled_status === "boolean") updated.general.enabled_status = params.enabled_status;
    if (Array.isArray(params.allowed_tool_ids)) updated.tools.allowed_tool_ids = params.allowed_tool_ids;
    if (Array.isArray(versionRecord.capabilities)) {
      updated.capabilities.enabled_capabilities = versionRecord.capabilities;
    }
    updated.identity.configuration_version = versionRecord.version;

    agentConfigurationService.updateBaseConfiguration(agentId, updated, {
      userId: actor.userId,
      email: actor.email,
    });
  } catch (err) {
    console.warn("Notice syncing version snapshot to base configuration:", err);
  }
}

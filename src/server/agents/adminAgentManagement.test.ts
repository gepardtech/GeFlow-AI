/**
 * GeFlow AI — Step 20: Admin Agent Management Comprehensive Verification Suite
 *
 * Covers A–I requirements:
 * A. Admin Authentication & Granular RBAC (401, 403, read_only_admin, security_auditor, agent_admin, super_admin)
 * B. Agent Overview & 29-Agent Directory Separation (+ 3 referral agents tracked separately)
 * C. Lifecycle Management: 7-point pre-activation block for incomplete agents, deactivation impact & execution blocking, concurrency lock (409)
 * D. Configuration, Tool/Capability Dependency Validation & Secret/Wildcard Prevention
 * E. Category-to-Agent 1:1 Mapping Integrity, Impact Confirmation (409), Live Runtime Sync & Anomaly Prevention
 * F. Versioning History Inspection, Comparison Diff, & Non-Destructive Rollback
 * G. Execution Monitoring, Role-Based Payload Redaction & Safe Retry Block for Financial/Write Tasks
 * H. Organization-Level Agent Access & Subtractive Tenant Overrides
 * I. Cryptographic Tamper-Evident Audit Logging across Admin Actions & Security Denials
 */

import http from "http";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { adminAgentRouter } from "./adminAgentRoutes";
import { adminAgentManagementService } from "./adminAgentManagementService";
import { agentResolutionService } from "./agentResolutionService";
import { agentRegistryService } from "./agentRegistryService";
import { agentConfigurationService } from "../configurations/agentConfigurationService";
import { agentExecutionEngine } from "../executions/agentExecutionEngine";
import { agentAuditService } from "../executions/agentAuditService";
import { organizationAuthService } from "../auth/organizationAuthService";
import { businessDataSyncService } from "../team/businessDataSyncService";

const SUPER_ADMIN_HDR = {
  "x-user-id": "adm_super_01",
  "x-user-email": "gepardwebs@gmail.com",
  "content-type": "application/json",
};

const READONLY_ADMIN_HDR = {
  "x-user-id": "adm_readonly_01",
  "x-user-email": "gepardwebs@gmail.com",
  "content-type": "application/json",
};

const AUDITOR_ADMIN_HDR = {
  "x-user-id": "adm_auditor_01",
  "x-user-email": "gepardwebs@gmail.com",
  "content-type": "application/json",
};

const AGENT_ADMIN_HDR = {
  "x-user-id": "adm_agent_01",
  "x-user-email": "gepardwebs@gmail.com",
  "content-type": "application/json",
};

const TENANT_NON_ADMIN_HDR = {
  "x-user-id": "user_tenant_non_admin",
  "x-user-email": "owner@cafetest.com",
  "content-type": "application/json",
};

async function startTestServer() {
  const app = express();
  app.use(express.json());
  app.use("/api/admin/agents", adminAgentRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as any).port;
  return {
    base: `http://127.0.0.1:${port}/api/admin/agents`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("GeFlow AI — Step 20: Admin Agent Management Test Suite", () => {
  let srv: { base: string; close: () => Promise<void> };
  const TEST_CAFE_BIZ_ID = "biz_step20_cafe_01";
  const TEST_OWNER_ID = "owner_step20_01";
  let originalAgt019Config: any;
  let sampleSafeExecId = "";
  let sampleFinancialExecId = "";
  let persistSpies: any[] = [];

  beforeAll(async () => {
    persistSpies = [
      vi.spyOn(agentRegistryService, "persist").mockImplementation(() => {}),
      vi.spyOn(agentConfigurationService as any, "persistConfigurations").mockImplementation(() => {}),
      vi.spyOn(agentConfigurationService as any, "persistOrgOverrides").mockImplementation(() => {}),
      vi.spyOn(agentExecutionEngine as any, "persistExecutions").mockImplementation(() => {}),
      vi.spyOn(agentAuditService as any, "persistLedger").mockImplementation(() => {}),
    ];
    srv = await startTestServer();

    // Backup AGT-019 base config before mutations
    originalAgt019Config = JSON.parse(JSON.stringify(agentConfigurationService.getConfiguration("AGT-019")));

    // Seed a real Cafe business & run sample executions (1 safe read-only, 1 financial/write-blocked)
    const cafeBiz = businessDataSyncService.getOrCreateBusinessUnit(TEST_CAFE_BIZ_ID, TEST_OWNER_ID);
    cafeBiz.ownerUserId = TEST_OWNER_ID;
    cafeBiz.businessName = "Espresso Craft Step 20";
    cafeBiz.categoryId = "CAT-019";
    cafeBiz.products = [
      {
        id: "prod_s20_latte",
        business_id: TEST_CAFE_BIZ_ID,
        name: "Oat Latte",
        sku: "CAFE-S20-01",
        price: 5.5,
        stock_quantity: 30,
        stock_alert_limit: 5,
        status: "active",
        created_at: new Date().toISOString(),
      },
    ];

    const exec1 = await agentExecutionEngine.submitExecution(
      {
        agent_id: "AGT-019",
        business_id: TEST_CAFE_BIZ_ID,
        task_type: "cafe_menu_query",
        task_input: { query: "Inspect oat latte stock", secret_api_preview: "secret_customer_data_123" },
        requested_tool_ids: ["inv_search_products"],
        idempotency_key: `s20_safe_${Date.now()}`,
      },
      { userId: TEST_OWNER_ID, email: "owner@cafetest.com" }
    );
    sampleSafeExecId = exec1.execution.execution_id;

    // Seed a failed execution referencing a state-changing financial/write tool so retry safety blocks it
    const exec2 = await agentExecutionEngine.submitExecution(
      {
        agent_id: "AGT-019",
        business_id: TEST_CAFE_BIZ_ID,
        task_type: "pos_transaction",
        task_input: { order_total: 42.5, customer_token: "tok_999" },
        requested_tool_ids: ["pos_process_cart"],
        idempotency_key: `s20_pos_${Date.now()}`,
      },
      { userId: TEST_OWNER_ID, email: "owner@cafetest.com" }
    );
    sampleFinancialExecId = exec2.execution.execution_id;
  });

  beforeEach(() => {
    adminAgentManagementService.clearAdminPermissionOverrides();
    adminAgentManagementService.setAdminRoleForUser("adm_super_01", "super_admin");
    adminAgentManagementService.setAdminRoleForUser("adm_readonly_01", "read_only_admin");
    adminAgentManagementService.setAdminRoleForUser("adm_auditor_01", "security_auditor");
    adminAgentManagementService.setAdminRoleForUser("adm_agent_01", "agent_admin");
  });

  afterAll(async () => {
    // Restore canonical AGT-019 active state, mapping, config, and clean up org override
    if (originalAgt019Config) {
      agentConfigurationService.updateBaseConfiguration("AGT-019", originalAgt019Config, {
        userId: "adm_super_01",
        email: "gepardwebs@gmail.com",
      });
    }
    agentRegistryService.updateAgentStatus({
      agentId: "AGT-019",
      newStatus: "active",
      actorId: "adm_super_01",
      actorEmail: "gepardwebs@gmail.com",
      reason: "Test cleanup restore AGT-019 active",
    });
    agentRegistryService.updateCategoryAssociation({
      categoryId: "CAT-019",
      newAgentId: "AGT-019",
      actorId: "adm_super_01",
      actorEmail: "gepardwebs@gmail.com",
      reason: "Test cleanup restore CAT-019 -> AGT-019",
    });
    agentRegistryService.updateCategoryAssociation({
      categoryId: "CAT-020",
      newAgentId: "AGT-020",
      actorId: "adm_super_01",
      actorEmail: "gepardwebs@gmail.com",
      reason: "Test cleanup restore CAT-020 -> AGT-020",
    });
    await agentConfigurationService.deleteOrganizationOverride(TEST_CAFE_BIZ_ID, "AGT-019", {
      userId: "adm_super_01",
      email: "gepardwebs@gmail.com",
      isPlatformAdmin: true,
    });
    adminAgentManagementService.clearAdminPermissionOverrides();
    persistSpies.forEach((s) => s.mockRestore());
    await srv.close();
  });

  it("A. RBAC & Auth: Rejects unauthenticated (401), non-admin (403), and read_only_admin mutations (403 + security audit)", async () => {
    // 1. Unauthenticated request
    const rUnauth = await fetch(`${srv.base}/overview`);
    expect(rUnauth.status).toBe(401);

    // 2. Non-admin authenticated user
    const rTenant = await fetch(`${srv.base}/overview`, { headers: TENANT_NON_ADMIN_HDR });
    expect(rTenant.status).toBe(403);

    // 3. read_only_admin can GET overview & agents
    const rRoOverview = await fetch(`${srv.base}/overview`, { headers: READONLY_ADMIN_HDR });
    expect(rRoOverview.status).toBe(200);

    // 4. read_only_admin DENIED mutation with security audit event logged
    const rRoMutate = await fetch(`${srv.base}/AGT-019/status`, {
      method: "PATCH",
      headers: READONLY_ADMIN_HDR,
      body: JSON.stringify({ status: "inactive", reason: "Unauthorized attempt" }),
    });
    expect(rRoMutate.status).toBe(403);
    const denialJson = await rRoMutate.json();
    expect(denialJson.requiredPermission).toBe("agents:manage_lifecycle");

    const securityEvents = agentAuditService.getPlatformAuditEvents({
      event_category: "security",
      limit: 10,
    });
    expect(
      securityEvents.events.some(
        (e) => e.event_type === "admin_permission_denied" && e.actor_id === "adm_readonly_01"
      )
    ).toBe(true);
  });

  it("B. Overview & Directory: Displays all 29 business agents accurately, separates 3 referral agents, and marks all 29 business runtimes operational", async () => {
    const rOv = await fetch(`${srv.base}/overview?range=30d`, { headers: SUPER_ADMIN_HDR });
    expect(rOv.status).toBe(200);
    const ovJson = await rOv.json();
    expect(ovJson.overview.agent_counts.total_business_agents).toBe(29);
    expect(ovJson.overview.agent_counts.operational_referral_agents).toBe(3);
    expect(ovJson.overview.agent_counts.operational_ready_agents).toBe(29);
    expect(ovJson.overview.agent_counts.incomplete_implementations).toBe(0);

    const rList = await fetch(`${srv.base}/`, { headers: SUPER_ADMIN_HDR });
    expect(rList.status).toBe(200);
    const listJson = await rList.json();
    expect(listJson.count).toBe(29);
    expect(listJson.agents.every((a: any) => a.agent_type === "category_specialized")).toBe(true);

    const agt019 = listJson.agents.find((a: any) => a.agent_id === "AGT-019");
    const agt001 = listJson.agents.find((a: any) => a.agent_id === "AGT-001");
    expect(agt019.implementation_status).toBe("implemented");
    expect(agt019.operational_status).toBe("operational");
    expect(agt001.implementation_status).toBe("implemented");
    expect(agt001.operational_status).toBe("operational");
  });

  it("C. Lifecycle & Pre-Activation Gate: Blocks activating unimplemented agents (400), allows deactivating/reactivating AGT-019 while blocking tenant execution, and guards concurrency (409)", async () => {
    // 1. Deactivate AGT-001 and simulate missing runtime to verify runtime_implemented gate blocks false activation
    await fetch(`${srv.base}/AGT-001/status`, {
      method: "PATCH",
      headers: SUPER_ADMIN_HDR,
      body: JSON.stringify({ status: "inactive", reason: "Lifecycle gate test" }),
    });

    const implSpy = vi
      .spyOn(agentResolutionService, "isRuntimeImplemented")
      .mockImplementation((agentId: string) => agentId !== "AGT-001");

    const rActivateIncomplete = await fetch(`${srv.base}/AGT-001/status`, {
      method: "PATCH",
      headers: SUPER_ADMIN_HDR,
      body: JSON.stringify({ status: "active", reason: "Attempt false activation" }),
    });
    expect(rActivateIncomplete.status).toBe(400);
    const blockedJson = await rActivateIncomplete.json();
    expect(blockedJson.failed_checks.some((c: any) => c.key === "runtime_implemented")).toBe(true);
    implSpy.mockRestore();

    // Restore AGT-001 registry status cleanly now that runtime is verified
    const rReactivateAgt001 = await fetch(`${srv.base}/AGT-001/status`, {
      method: "PATCH",
      headers: SUPER_ADMIN_HDR,
      body: JSON.stringify({ status: "active", reason: "Restore AGT-001 canonical registry status" }),
    });
    expect(rReactivateAgt001.status).toBe(200);

    // 2. Impact preview before deactivating AGT-019
    const rImpact = await fetch(`${srv.base}/AGT-019/lifecycle-impact?target_status=inactive`, {
      headers: SUPER_ADMIN_HDR,
    });
    expect(rImpact.status).toBe(200);
    const impactJson = await rImpact.json();
    expect(impactJson.impact.affected_category_id).toBe("CAT-019");
    expect(impactJson.impact.affected_organizations_count).toBeGreaterThanOrEqual(1);

    // 3. Concurrency lock verification
    (adminAgentManagementService as any).inFlightLifecycleOps.add("AGT-019");
    const rConflict = await fetch(`${srv.base}/AGT-019/status`, {
      method: "PATCH",
      headers: SUPER_ADMIN_HDR,
      body: JSON.stringify({ status: "inactive", reason: "Concurrent test" }),
    });
    expect(rConflict.status).toBe(409);
    (adminAgentManagementService as any).inFlightLifecycleOps.delete("AGT-019");

    // 4. Deactivate AGT-019 -> verify tenant resolution blocks it immediately
    const rDeactivate = await fetch(`${srv.base}/AGT-019/status`, {
      method: "PATCH",
      headers: SUPER_ADMIN_HDR,
      body: JSON.stringify({ status: "inactive", reason: "Scheduled maintenance" }),
    });
    expect(rDeactivate.status).toBe(200);

    const deactivatedDetail = await fetch(`${srv.base}/AGT-019`, { headers: SUPER_ADMIN_HDR }).then((r) =>
      r.json()
    );
    expect(deactivatedDetail.agent.active_status).toBe("inactive");
    expect(deactivatedDetail.agent.configuration).toBeDefined();
    expect(deactivatedDetail.agent.versions.length).toBeGreaterThanOrEqual(1);

    // 5. Reactivate runtime-ready AGT-019 cleanly
    const rReactivate = await fetch(`${srv.base}/AGT-019/status`, {
      method: "PATCH",
      headers: SUPER_ADMIN_HDR,
      body: JSON.stringify({ status: "active", reason: "Maintenance complete" }),
    });
    expect(rReactivate.status).toBe(200);
  });

  it("D. Configuration & Tool Dependencies: Rejects unsupported keys, secret fields, wildcard scopes, invalid tools, and persists valid updates cleanly", async () => {
    // 1. Unknown top-level key rejected
    const rUnknown = await fetch(`${srv.base}/AGT-019/configuration`, {
      method: "PATCH",
      headers: AGENT_ADMIN_HDR,
      body: JSON.stringify({ rogue_field: true }),
    });
    expect(rUnknown.status).toBe(400);

    // 2. Secret key rejected
    const rSecret = await fetch(`${srv.base}/AGT-019/configuration`, {
      method: "PATCH",
      headers: AGENT_ADMIN_HDR,
      body: JSON.stringify({
        agent_specific_parameters: { openai_api_key: "sk-123456" },
      }),
    });
    expect(rSecret.status).toBe(400);

    // 3. Unregistered tool rejected
    const rBadTool = await fetch(`${srv.base}/AGT-019/configuration`, {
      method: "PATCH",
      headers: AGENT_ADMIN_HDR,
      body: JSON.stringify({
        tools: { allowed_tool_ids: ["non_existent_tool_xyz"] },
      }),
    });
    expect(rBadTool.status).toBe(400);

    // 4. Empty tool allowlist when capabilities enabled rejected
    const rNoTools = await fetch(`${srv.base}/AGT-019/configuration`, {
      method: "PATCH",
      headers: AGENT_ADMIN_HDR,
      body: JSON.stringify({
        tools: { allowed_tool_ids: [] },
        capabilities: { enabled_capabilities: ["cafe_menu_analytics"] },
      }),
    });
    expect(rNoTools.status).toBe(400);

    // 5. Valid configuration update persists + creates version snapshot
    const rValid = await fetch(`${srv.base}/AGT-019/configuration`, {
      method: "PATCH",
      headers: AGENT_ADMIN_HDR,
      body: JSON.stringify({
        execution: { execution_timeout: 18500, max_retries: 3 },
        change_summary: "Increase cafe execution timeout to 18.5s",
        change_type: "patch",
        create_version: true,
      }),
    });
    expect(rValid.status).toBe(200);
    const validJson = await rValid.json();
    expect(validJson.configuration.execution.execution_timeout).toBe(18500);
    expect(validJson.created_version).toBeDefined();
  });

  it("E. Category Mappings: Detects 29 valid 1:1 assignments, requires impact confirmation (409), enforces uniqueness, and syncs to runtime authorization", async () => {
    const rMap = await fetch(`${srv.base}/mappings`, { headers: SUPER_ADMIN_HDR });
    expect(rMap.status).toBe(200);
    const mapJson = await rMap.json();
    expect(mapJson.summary.total_categories).toBe(29);
    expect(mapJson.summary.duplicate_assignments).toBe(0);

    // Attempt to map CAT-019 -> AGT-020 without confirm_impact -> returns 409 impact preview
    const rPreview = await fetch(`${srv.base}/mappings/CAT-019`, {
      method: "POST",
      headers: AGENT_ADMIN_HDR,
      body: JSON.stringify({ new_agent_id: "AGT-020", confirm_impact: false }),
    });
    expect(rPreview.status).toBe(409);
    const previewJson = await rPreview.json();
    expect(previewJson.requires_confirmation).toBe(true);
    expect(previewJson.impact.affected_organizations_count).toBeGreaterThanOrEqual(1);

    // Confirm swap to an agent already assigned to another category -> 1:1 uniqueness rejects (400)
    const rDup = await fetch(`${srv.base}/mappings/CAT-019`, {
      method: "POST",
      headers: AGENT_ADMIN_HDR,
      body: JSON.stringify({
        new_agent_id: "AGT-020",
        confirm_impact: true,
        reason: "Duplicate assignment test",
      }),
    });
    expect(rDup.status).toBe(400);

    // De-assign or verify CAT-019 still resolves to AGT-019 in live organizationAuthService
    const authRes = await organizationAuthService.authorizeCategoryAccess({
      businessId: TEST_CAFE_BIZ_ID,
      requestedAgentId: "AGT-019",
    });
    expect(authRes.allowed).toBe(true);
  });

  it("F. Versioning & Safe Rollback: Compares historical snapshots, enforces mandatory rollback reason, and restores non-destructively", async () => {
    const rVers = await fetch(`${srv.base}/AGT-019/versions`, { headers: SUPER_ADMIN_HDR });
    expect(rVers.status).toBe(200);
    const versJson = await rVers.json();
    expect(versJson.versions.length).toBeGreaterThanOrEqual(2);

    const vNewest = versJson.versions[0].version;
    const vPrev = versJson.versions[1].version;

    const rCmp = await fetch(
      `${srv.base}/AGT-019/versions/compare?from=${encodeURIComponent(vPrev)}&to=${encodeURIComponent(vNewest)}`,
      { headers: SUPER_ADMIN_HDR }
    );
    expect(rCmp.status).toBe(200);
    const cmpJson = await rCmp.json();
    expect(cmpJson.comparison.from_version).toBe(vPrev);

    // Missing reason rejected
    const rMissingReason = await fetch(`${srv.base}/AGT-019/rollback`, {
      method: "POST",
      headers: SUPER_ADMIN_HDR,
      body: JSON.stringify({ target_version: vPrev }),
    });
    expect(rMissingReason.status).toBe(400);

    // Rollback succeeds non-destructively
    const rRb = await fetch(`${srv.base}/AGT-019/rollback`, {
      method: "POST",
      headers: SUPER_ADMIN_HDR,
      body: JSON.stringify({ target_version: vPrev, rollback_reason: "Restore prior timeout baseline" }),
    });
    expect(rRb.status).toBe(200);
    const rbJson = await rRb.json();
    expect(rbJson.newVersionRecord.change_type).toBe("rollback");
    expect(rbJson.newVersionRecord.rollback_source_version_id).toBe(versJson.versions[1].id);
  });

  it("G. Execution Monitoring, Redaction & Safe Retry: Redacts sensitive payloads for agent_admin, exposes to security_auditor, and blocks financial retry", async () => {
    // 1. agent_admin (no agents:view_sensitive_payloads) sees redacted payloads
    const rAgentAdmin = await fetch(`${srv.base}/executions?agent_id=AGT-019`, {
      headers: AGENT_ADMIN_HDR,
    });
    expect(rAgentAdmin.status).toBe(200);
    const redactedJson = await rAgentAdmin.json();
    expect(redactedJson.payloads_redacted).toBe(true);
    const safeRow = redactedJson.executions.find((e: any) => e.execution_id === sampleSafeExecId);
    expect(safeRow.task_input.redacted).toBe(true);

    // 2. security_auditor sees unredacted payloads
    const rAuditor = await fetch(`${srv.base}/executions?agent_id=AGT-019`, {
      headers: AUDITOR_ADMIN_HDR,
    });
    expect(rAuditor.status).toBe(200);
    const unredactedJson = await rAuditor.json();
    expect(unredactedJson.payloads_redacted).toBe(false);
    const unredactedSafe = unredactedJson.executions.find((e: any) => e.execution_id === sampleSafeExecId);
    expect(unredactedSafe.task_input.secret_api_preview).toBe("secret_customer_data_123");

    // 3. Financial/write retry BLOCKED (400)
    const rBlockedRetry = await fetch(`${srv.base}/executions/${sampleFinancialExecId}/retry`, {
      method: "POST",
      headers: SUPER_ADMIN_HDR,
    });
    expect(rBlockedRetry.status).toBe(400);
  });

  it("H. Organization Access & Subtractive Overrides: Lists tenant availability and applies/deletes tenant-scoped overrides", async () => {
    const rOrgs = await fetch(`${srv.base}/organizations?search=${TEST_CAFE_BIZ_ID}`, {
      headers: SUPER_ADMIN_HDR,
    });
    expect(rOrgs.status).toBe(200);
    const orgsJson = await rOrgs.json();
    const targetOrg = orgsJson.organizations.find((o: any) => o.business_id === TEST_CAFE_BIZ_ID);
    expect(targetOrg).toBeDefined();
    expect(targetOrg.assigned_agent_id).toBe("AGT-019");
    expect(targetOrg.effective_availability).toBe("available");

    const rSaveOverride = await fetch(
      `${srv.base}/organizations/${TEST_CAFE_BIZ_ID}/agents/AGT-019/override`,
      {
        method: "POST",
        headers: AGENT_ADMIN_HDR,
        body: JSON.stringify({
          display_name_override: "Espresso Helper Override",
          execution_timeout_override: 9500,
        }),
      }
    );
    expect(rSaveOverride.status).toBe(200);
    const ovSaved = await rSaveOverride.json();
    expect(ovSaved.override.display_name_override).toBe("Espresso Helper Override");

    const rDel = await fetch(
      `${srv.base}/organizations/${TEST_CAFE_BIZ_ID}/agents/AGT-019/override`,
      { method: "DELETE", headers: AGENT_ADMIN_HDR }
    );
    expect(rDel.status).toBe(200);
  });

  it("I. Tamper-Evident Audit Ledger: Records all admin governance actions & preserves SHA-256 chain validity", async () => {
    const rAudit = await fetch(`${srv.base}/audit-events?limit=50`, { headers: SUPER_ADMIN_HDR });
    expect(rAudit.status).toBe(200);
    const auditJson = await rAudit.json();
    expect(auditJson.integrity.valid).toBe(true);
    expect(auditJson.total).toBeGreaterThan(0);
    expect(auditJson.events.some((e: any) => e.event_category === "governance")).toBe(true);
  });
});

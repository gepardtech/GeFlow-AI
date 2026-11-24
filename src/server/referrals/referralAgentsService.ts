/**
 * GeFlow AI — Referral Operational Agents Service
 *
 * Manages the 3 dedicated operational AI agents:
 *  - AGT-REF-001 (Referral Management Agent)
 *  - AGT-REF-002 (Commission Management Agent)
 *  - AGT-REF-003 (Withdrawal Management Agent)
 *
 * Routes executions through AgentExecutionEngine + ToolGatewayService + AgentRegistryService
 * with strict financial safety guardrails (zero direct wallet/ledger/commission/payout edits).
 */

import crypto from "crypto";
import { agentRegistryService } from "../agents/agentRegistryService";
import { AgentLifecycleStatus, AgentRegistryEntry } from "../agents/agentRegistryTypes";
import { aiConfigurationService } from "../ai/config/aiConfigurationService";
import { agentExecutionEngine } from "../executions/agentExecutionEngine";
import { TaskType } from "../executions/agentExecutionTypes";
import { agentAuditService } from "../executions/agentAuditService";
import { toolGatewayService } from "../tools/toolGatewayService";
import { referralStorage } from "./referralStorage";
import { REFERRAL_OPERATIONAL_AGENTS } from "./referralAgentsSeed";
import { ReferralAgentAutomationConfig } from "./referralTypes";

export const PLATFORM_REFERRALS_SCOPE = "PLATFORM-REFERRALS";

const DEFAULT_TASK_BY_AGENT: Record<string, TaskType> = {
  "AGT-REF-001": "referral_audit",
  "AGT-REF-002": "commission_audit",
  "AGT-REF-003": "withdrawal_screen",
};

function buildDefaultAutomationConfig(agentId: string): ReferralAgentAutomationConfig {
  const now = new Date().toISOString();
  if (agentId === "AGT-REF-001") {
    return {
      agentId: "AGT-REF-001",
      monitoringFrequency: "realtime_event",
      notificationRecipients: [],
      escalationRules: {
        autoEscalateHighSeverity: true,
        escalateOnToolFailure: true,
        slaWarningHours: 24,
      },
      automations: [
        {
          id: "auto_ref_app_screen",
          key: "application_eligibility_screen",
          name: "Application & Plan Eligibility Screen",
          description: "Validates applicant paid subscription tier against live Supabase plan records and prepares admin review summaries.",
          triggerType: "event_driven",
          enabled: true,
          eventTrigger: "On new partner application or review inspect",
          implementedBackendTool: "referrals.application.assess",
        },
        {
          id: "auto_ref_self_audit",
          key: "attribution_self_referral_audit",
          name: "Attribution & Self-Referral Screening",
          description: "Screens attributions for self-referral, normalized email matches, or suspicious partner concentration.",
          triggerType: "event_driven",
          enabled: true,
          eventTrigger: "On referral code validation & attribution check",
          implementedBackendTool: "referrals.risk.screen",
        },
        {
          id: "auto_ref_manual_diag",
          key: "manual_referral_diagnostic",
          name: "Manual Partner Program Diagnostic",
          description: "Runs an administrator-triggered diagnostic over pending applications, codes, and risk alerts.",
          triggerType: "manual_diagnostic",
          enabled: true,
          implementedBackendTool: "referrals.application.assess",
        },
      ],
      updatedAt: now,
      updatedBy: "system",
    };
  }

  if (agentId === "AGT-REF-002") {
    return {
      agentId: "AGT-REF-002",
      monitoringFrequency: "every_15m",
      notificationRecipients: [],
      escalationRules: {
        autoEscalateHighSeverity: true,
        escalateOnToolFailure: true,
        slaWarningHours: 24,
      },
      automations: [
        {
          id: "auto_comm_hold_sweep",
          key: "holding_period_release_audit",
          name: "Holding Period Release Audit Sweep",
          description: "Works alongside the 15-minute backend scheduler (releaseEligiblePendingCommissions) to audit matured holds.",
          triggerType: "scheduled",
          enabled: true,
          scheduleFrequency: "Every 15 minutes (backend scheduler)",
          implementedBackendTool: "referrals.commission.audit",
        },
        {
          id: "auto_comm_reversal_audit",
          key: "refund_reversal_verification",
          name: "Refund & Chargeback Reversal Audit",
          description: "Checks that verified refunds and chargebacks have complete compensating ledger clawbacks.",
          triggerType: "event_driven",
          enabled: true,
          eventTrigger: "On refund/chargeback reversal verification",
          implementedBackendTool: "referrals.commission.audit",
        },
        {
          id: "auto_comm_manual_recon",
          key: "manual_ledger_parity_audit",
          name: "Manual Wallet-to-Ledger Parity Audit",
          description: "Recomputes integer-cent ledger balances across all partner wallets to verify zero discrepancy.",
          triggerType: "manual_diagnostic",
          enabled: true,
          implementedBackendTool: "referrals.commission.audit",
        },
      ],
      updatedAt: now,
      updatedBy: "system",
    };
  }

  return {
    agentId: "AGT-REF-003",
    monitoringFrequency: "realtime_event",
    notificationRecipients: [],
    escalationRules: {
      autoEscalateHighSeverity: true,
      escalateOnToolFailure: true,
      slaWarningHours: 48,
    },
    automations: [
      {
        id: "auto_wdr_precheck",
        key: "withdrawal_precheck_screen",
        name: "Withdrawal Pre-Payout Risk & Limit Check",
        description: "Checks $100–$500 bounds, 1/month cadence, verified payout method, and open risk flags.",
        triggerType: "event_driven",
        enabled: true,
        eventTrigger: "On withdrawal inspection or screening",
        implementedBackendTool: "referrals.withdrawal.screen",
      },
      {
        id: "auto_wdr_sla_monitor",
        key: "manual_sla_uncertain_payout_audit",
        name: "Manual 3-Working-Day SLA & Uncertain Payout Audit",
        description: "Surfaces pending withdrawals approaching 3-working-day SLA and uncertain provider attempts requiring human proof.",
        triggerType: "manual_diagnostic",
        enabled: true,
        implementedBackendTool: "referrals.withdrawal.screen",
      },
    ],
    updatedAt: now,
    updatedBy: "system",
  };
}

export class ReferralAgentsService {
  public ensureAgentAutomationConfig(agentId: string): ReferralAgentAutomationConfig {
    const clean = agentId.trim().toUpperCase();
    const existing = referralStorage.getAgentConfig(clean);
    if (existing) return existing;
    const def = buildDefaultAutomationConfig(clean);
    return referralStorage.saveAgentConfig(def);
  }

  public getSafeProviderSummary() {
    try {
      const views = aiConfigurationService.getProviderViews();
      const defaultProvider =
        views.find((v) => v.provider.is_default && v.provider.is_active) ||
        views.find((v) => v.provider.is_active) ||
        views[0];
      return {
        defaultProvider: defaultProvider
          ? {
              slug: defaultProvider.provider.slug,
              displayName: defaultProvider.provider.display_name,
              defaultModel: defaultProvider.defaultModel,
              isConfigured: defaultProvider.isConfigured,
              healthStatus: defaultProvider.provider.health_status,
            }
          : null,
        providers: views.map((v) => ({
          slug: v.provider.slug,
          displayName: v.provider.display_name,
          isActive: v.provider.is_active,
          isDefault: v.provider.is_default,
          isConfigured: v.isConfigured,
          defaultModel: v.defaultModel,
          healthStatus: v.provider.health_status,
        })),
      };
    } catch {
      return { defaultProvider: null, providers: [] };
    }
  }

  public listOperationalAgents(): AgentRegistryEntry[] {
    const all = agentRegistryService.getAllAgents();
    return REFERRAL_OPERATIONAL_AGENTS.map((seed) => {
      const reg = all.find((a) => a.agent_id === seed.agent_id);
      if (!reg) return null;
      return {
        ...reg,
        agent_name: (reg as any).agent_name || reg.name || seed.name,
        name: reg.name || (reg as any).agent_name || seed.name,
      } as AgentRegistryEntry;
    }).filter(Boolean) as AgentRegistryEntry[];
  }

  public async listOperationalAgentsWithTelemetry(caller: { userId: string }) {
    const baseAgents = this.listOperationalAgents();
    const executions = await this.listExecutions(caller, 100);
    const metrics = await this.getMetrics(caller);
    const logs = await this.listErrorsAndAudit(100, caller.userId);
    const providerSummary = this.getSafeProviderSummary();

    const enrichedAgents = baseAgents.map((agent) => {
      const seed = REFERRAL_OPERATIONAL_AGENTS.find((s) => s.agent_id === agent.agent_id);
      const automationConfig = this.ensureAgentAutomationConfig(agent.agent_id);
      const agentExecs = executions.filter((ex) => ex.agent_id === agent.agent_id);
      const lastExec = agentExecs[0] || null;
      const failedExecs = agentExecs.filter((ex) => ex.status === "failed");
      const succeededExecs = agentExecs.filter((ex) => ex.status === "completed");
      const lastErr = failedExecs[0]?.error || logs.errors.find((e) => e.agent_id === agent.agent_id)?.error_message || null;

      return {
        ...agent,
        agent_name: (agent as any).agent_name || agent.name || seed?.name,
        responsibilities: seed?.responsibilities || [],
        operational_boundaries: seed?.operational_boundaries || [],
        automationConfig,
        modelRouting: {
          executionMode: "deterministic_tool_gateway",
          configuredProvider: providerSummary.defaultProvider?.displayName || "Deterministic Tool Runtime",
          configuredModel: providerSummary.defaultProvider?.defaultModel || "N/A (Rule & Tool Execution)",
          providerConfigured: Boolean(providerSummary.defaultProvider?.isConfigured),
        },
        telemetry: {
          totalRuns: agentExecs.length,
          succeededRuns: succeededExecs.length,
          failedRuns: failedExecs.length,
          lastExecutionAt: lastExec?.started_at || lastExec?.created_at || null,
          lastStatus: lastExec?.status || null,
          lastError: lastErr,
        },
      };
    });

    return {
      agents: enrichedAgents,
      executions,
      metrics,
      providerSummary,
      gatewayAudit: logs.gatewayAudit,
      engineAudit: logs.engineAudit,
      errors: logs.errors,
    };
  }

  public async getAgentDetail(agentId: string, caller: { userId: string }) {
    const clean = agentId.trim().toUpperCase();
    if (!clean.startsWith("AGT-REF-")) return null;
    const reg = agentRegistryService.getAgentById(clean);
    if (!reg) return null;

    const seed = REFERRAL_OPERATIONAL_AGENTS.find((s) => s.agent_id === clean) || null;
    const automationConfig = this.ensureAgentAutomationConfig(clean);
    const executions = (await this.listExecutions(caller, 100)).filter((ex) => ex.agent_id === clean);
    const versionRecords = agentRegistryService.getVersionRecords(clean);
    const registryAudit = agentRegistryService.getAuditHistory(clean);
    const gatewayAudit = toolGatewayService
      .getAuditHistory({ businessId: PLATFORM_REFERRALS_SCOPE, limit: 100 })
      .filter((a) => a.agent_id === clean);
    const providerSummary = this.getSafeProviderSummary();

    const succeeded = executions.filter((e) => e.status === "completed").length;
    const failed = executions.filter((e) => e.status === "failed").length;
    const totalDuration = executions.reduce((s, e) => s + Number((e as any).duration_ms || 0), 0);

    return {
      agent: {
        ...reg,
        agent_name: (reg as any).agent_name || reg.name || seed?.name,
        name: reg.name || (reg as any).agent_name || seed?.name,
      },
      seedInfo: seed,
      permissionsAndTools: {
        permissions: reg.permissions || seed?.permissions || [],
        allowedTools: reg.allowed_tools || seed?.allowed_tools || [],
        capabilities: reg.capabilities || seed?.capabilities || [],
        riskTier: reg.risk_tier || seed?.default_risk_tier || "medium",
        forbiddenCapabilities: seed?.operational_boundaries || [],
      },
      automationConfig,
      executions,
      metrics: {
        totalExecutions: executions.length,
        succeededExecutions: succeeded,
        failedExecutions: failed,
        avgLatencyMs: executions.length > 0 ? Math.round(totalDuration / executions.length) : 0,
        lastExecutionAt: executions[0]?.started_at || executions[0]?.created_at || null,
        tokenUsageNote: "Current execution engine uses deterministic gateway tools (0 LLM tokens consumed).",
      },
      providerSummary,
      versionRecords,
      auditHistory: registryAudit,
      gatewayAudit,
    };
  }

  public updateAgentConfig(params: {
    agentId: string;
    patch: {
      status?: "active" | "inactive";
      monitoringFrequency?: ReferralAgentAutomationConfig["monitoringFrequency"];
      notificationRecipients?: string[];
      escalationRules?: Partial<ReferralAgentAutomationConfig["escalationRules"]>;
      automations?: ReferralAgentAutomationConfig["automations"];
      configuration?: Partial<AgentRegistryEntry["configuration"]>;
    };
    actorId: string;
    actorEmail?: string;
    reason: string;
  }) {
    const clean = params.agentId.trim().toUpperCase();
    if (!clean.startsWith("AGT-REF-")) {
      throw new Error(`Agent '${params.agentId}' is not a referral operational agent.`);
    }
    if (!params.reason?.trim()) {
      throw new Error("A change reason is mandatory when updating referral AI agent configuration.");
    }

    const currentAuto = this.ensureAgentAutomationConfig(clean);
    const now = new Date().toISOString();

    if (params.patch.status && (params.patch.status === "active" || params.patch.status === "inactive")) {
      const statusRes = agentRegistryService.updateAgentStatus({
        agentId: clean,
        newStatus: params.patch.status as AgentLifecycleStatus,
        actorId: params.actorId,
        actorEmail: params.actorEmail,
        reason: params.reason.trim(),
      });
      if (!statusRes.success) {
        throw new Error(statusRes.error || "Failed to update agent lifecycle status.");
      }
    }

    if (params.patch.configuration) {
      const regRes = agentRegistryService.updateAgentConfiguration({
        agentId: clean,
        configuration: params.patch.configuration,
        actorId: params.actorId,
        actorEmail: params.actorEmail,
        reason: params.reason.trim(),
      });
      if (!regRes.success) {
        throw new Error(regRes.error || "Failed to update agent configuration.");
      }
    }

    const nextAuto: ReferralAgentAutomationConfig = {
      agentId: clean,
      monitoringFrequency: params.patch.monitoringFrequency || currentAuto.monitoringFrequency,
      notificationRecipients: Array.isArray(params.patch.notificationRecipients)
        ? params.patch.notificationRecipients.map((r) => String(r).trim()).filter(Boolean)
        : currentAuto.notificationRecipients,
      escalationRules: {
        ...currentAuto.escalationRules,
        ...(params.patch.escalationRules || {}),
      },
      automations: Array.isArray(params.patch.automations)
        ? params.patch.automations.map((incoming) => {
            const orig = currentAuto.automations.find((a) => a.key === incoming.key || a.id === incoming.id);
            return orig
              ? {
                  ...orig,
                  enabled: Boolean(incoming.enabled),
                }
              : incoming;
          })
        : currentAuto.automations,
      updatedAt: now,
      updatedBy: params.actorEmail || params.actorId,
    };

    referralStorage.saveAgentConfig(nextAuto);

    referralStorage.recordAuditLog({
      id: `aud_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      actorId: params.actorId,
      actorEmail: params.actorEmail,
      actorType: "admin",
      action: `referral_agent_config_updated:${clean}`,
      entityType: "agent",
      entityId: clean,
      previousValues: {
        monitoringFrequency: currentAuto.monitoringFrequency,
        escalationRules: currentAuto.escalationRules,
      },
      newValues: {
        monitoringFrequency: nextAuto.monitoringFrequency,
        escalationRules: nextAuto.escalationRules,
        status: params.patch.status,
      },
      reason: params.reason.trim(),
      result: "success",
      timestamp: now,
    });

    return {
      agent: agentRegistryService.getAgentById(clean),
      automationConfig: nextAuto,
    };
  }

  public getOperationalAgent(agentId: string): AgentRegistryEntry | null {
    const clean = agentId.trim().toUpperCase();
    if (!clean.startsWith("AGT-REF-")) return null;
    return agentRegistryService.getAgentById(clean);
  }

  public setAgentStatus(params: {
    agentId: string;
    status: "active" | "inactive";
    actorId: string;
    actorEmail?: string;
    reason?: string;
  }) {
    const clean = params.agentId.trim().toUpperCase();
    if (!clean.startsWith("AGT-REF-")) {
      throw new Error(`Agent '${params.agentId}' is not a referral operational agent.`);
    }
    const res = agentRegistryService.updateAgentStatus({
      agentId: clean,
      newStatus: params.status as AgentLifecycleStatus,
      actorId: params.actorId,
      actorEmail: params.actorEmail,
      reason: params.reason || `Admin set status to ${params.status}`,
    });

    if (!res.success) {
      throw new Error(res.error || "Failed to update agent status.");
    }

    referralStorage.recordAuditLog({
      id: `aud_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      actorId: params.actorId,
      actorEmail: params.actorEmail,
      actorType: "admin",
      action: `referral_agent_${params.status}`,
      entityType: "agent",
      entityId: clean,
      newValues: { status: params.status },
      reason: params.reason,
      result: "success",
      timestamp: new Date().toISOString(),
    });

    return res.agent!;
  }

  public async runOperationalAgent(params: {
    agentId: string;
    taskInput?: Record<string, any>;
    requestedToolIds?: string[];
    actorId: string;
    actorEmail?: string;
  }) {
    const clean = params.agentId.trim().toUpperCase();
    if (!clean.startsWith("AGT-REF-")) {
      throw new Error(`Agent '${params.agentId}' is not a referral operational agent.`);
    }

    const agent = agentRegistryService.getAgentById(clean);
    if (!agent) {
      throw new Error(`Operational agent '${clean}' is not registered.`);
    }

    const defaultTask = DEFAULT_TASK_BY_AGENT[clean] || "custom_tool_run";
    const taskType: TaskType =
      params.requestedToolIds && params.requestedToolIds.length > 0
        ? "custom_tool_run"
        : defaultTask;

    const result = await agentExecutionEngine.submitExecution(
      {
        agent_id: clean,
        business_id: PLATFORM_REFERRALS_SCOPE,
        task_type: taskType,
        task_input: params.taskInput || {},
        requested_tool_ids: params.requestedToolIds,
      },
      {
        userId: params.actorId,
        email: params.actorEmail,
        isPlatformAdmin: true,
      }
    );

    // Update lastTriggeredAt on matching manual diagnostic automation rule
    const autoCfg = this.ensureAgentAutomationConfig(clean);
    const now = new Date().toISOString();
    autoCfg.automations = autoCfg.automations.map((rule) =>
      rule.triggerType === "manual_diagnostic" ? { ...rule, lastTriggeredAt: now } : rule
    );
    referralStorage.saveAgentConfig(autoCfg);

    referralStorage.recordAuditLog({
      id: `aud_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      actorId: params.actorId,
      actorEmail: params.actorEmail,
      actorType: "agent",
      action: `run_agent:${clean}`,
      entityType: "agent_execution",
      entityId: result.execution.execution_id,
      newValues: {
        status: result.execution.status,
        taskType: result.execution.task_type,
        tools: result.execution.requested_tool_ids,
      },
      result: result.execution.status === "completed" ? "success" : "failed",
      timestamp: now,
    });

    return result.execution;
  }

  public async escalateToHuman(params: {
    agentId: string;
    userId: string;
    summary: string;
    severity?: "low" | "medium" | "high" | "critical";
    actorId: string;
    actorEmail?: string;
  }) {
    const clean = params.agentId.trim().toUpperCase();
    if (!clean.startsWith("AGT-REF-")) {
      throw new Error(`Agent '${params.agentId}' is not a referral operational agent.`);
    }
    return this.runOperationalAgent({
      agentId: clean,
      requestedToolIds: ["referrals.escalate.human"],
      taskInput: {
        userId: params.userId,
        summary: params.summary,
        severity: params.severity || "high",
      },
      actorId: params.actorId,
      actorEmail: params.actorEmail,
    });
  }

  public async listExecutions(caller: { userId: string }, limit = 50) {
    const res = await agentExecutionEngine.listExecutions(
      {
        business_id: PLATFORM_REFERRALS_SCOPE,
        limit,
      },
      { userId: caller.userId, isPlatformAdmin: true }
    );
    return res.executions;
  }

  public async getMetrics(caller: { userId: string }) {
    return agentExecutionEngine.getExecutionMetrics(PLATFORM_REFERRALS_SCOPE, {
      userId: caller.userId,
      isPlatformAdmin: true,
    });
  }

  public async listErrorsAndAudit(limit = 100, callerId = "system") {
    const gatewayAudit = toolGatewayService
      .getAuditHistory({ businessId: PLATFORM_REFERRALS_SCOPE, limit })
      .filter((a) => a.agent_id.startsWith("AGT-REF-"));

    const auditRes = await agentAuditService.getAuditEvents(
      { business_id: PLATFORM_REFERRALS_SCOPE, limit },
      { userId: callerId, isPlatformAdmin: true }
    );
    const engineAudit = auditRes.events.filter(
      (e) => !e.agent_id || e.agent_id.startsWith("AGT-REF-")
    );

    return {
      gatewayAudit,
      engineAudit,
      errors: gatewayAudit.filter((g) => g.status !== "success"),
    };
  }
}

export const referralAgentsService = new ReferralAgentsService();

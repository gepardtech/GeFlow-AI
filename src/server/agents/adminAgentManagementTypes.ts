/**
 * GeFlow AI — Step 20: Admin Agent Management Types & RBAC Contracts
 */

import { AgentLifecycleStatus, AgentVersionRecord, ConfigurationComparisonResult } from "./agentRegistryTypes";
import { CommonAgentConfiguration, OrganizationAgentConfigurationOverride } from "../configurations/agentConfigurationTypes";
import { AgentAuditEventRecord, AgentExecutionRecord, ExecutionStatus } from "../executions/agentExecutionTypes";

export type AdminAgentRole =
  | "super_admin"
  | "agent_admin"
  | "read_only_admin"
  | "security_auditor";

export type AdminAgentPermission =
  | "agents:read"
  | "agents:manage_lifecycle"
  | "agents:manage_config"
  | "agents:manage_versions"
  | "agents:manage_mappings"
  | "agents:view_executions"
  | "agents:view_sensitive_payloads"
  | "agents:manage_org_access"
  | "agents:view_audit";

export const ALL_ADMIN_AGENT_PERMISSIONS: AdminAgentPermission[] = [
  "agents:read",
  "agents:manage_lifecycle",
  "agents:manage_config",
  "agents:manage_versions",
  "agents:manage_mappings",
  "agents:view_executions",
  "agents:view_sensitive_payloads",
  "agents:manage_org_access",
  "agents:view_audit",
];

export const ADMIN_AGENT_ROLE_PERMISSIONS: Record<AdminAgentRole, AdminAgentPermission[]> = {
  super_admin: [...ALL_ADMIN_AGENT_PERMISSIONS],
  agent_admin: [
    "agents:read",
    "agents:manage_lifecycle",
    "agents:manage_config",
    "agents:manage_versions",
    "agents:manage_mappings",
    "agents:view_executions",
    "agents:manage_org_access",
    "agents:view_audit",
  ],
  read_only_admin: [
    "agents:read",
    "agents:view_executions",
    "agents:view_audit",
  ],
  security_auditor: [
    "agents:read",
    "agents:view_executions",
    "agents:view_sensitive_payloads",
    "agents:view_audit",
  ],
};

export interface AdminAgentActor {
  userId: string;
  email?: string;
  isPlatformAdmin: boolean;
  adminRole: AdminAgentRole | "none";
  permissions: AdminAgentPermission[];
}

export type ImplementationStatus = "implemented" | "incomplete";
export type OperationalStatus = "operational" | "attention_required" | "inactive";

export interface PreActivationCheckItem {
  key: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface ManagedAgentSummary {
  agent_id: string;
  name: string;
  description: string;
  agent_type: "category_specialized" | "operational_referral";
  primary_category_id: string;
  category_name: string;
  industry_type: string;
  version: string;
  contract_version: string;
  active_status: AgentLifecycleStatus;
  implementation_status: ImplementationStatus;
  operational_status: OperationalStatus;
  runtime_implemented: boolean;
  config_valid: boolean;
  mapping_valid: boolean;
  tools_valid: boolean;
  issues: string[];
  known_limitations: string[];
  capabilities: string[];
  permissions: string[];
  allowed_tools: string[];
  supported_modules: string[];
  execution_stats: {
    total: number;
    completed: number;
    failed: number;
    rejected: number;
    timed_out: number;
    awaiting_approval: number;
    avg_duration_ms: number;
    last_execution_at: string | null;
  };
  organization_count: number;
  created_at: string;
  updated_at: string;
  updated_by?: string;
}

export interface ManagedAgentDetail extends ManagedAgentSummary {
  configuration: CommonAgentConfiguration;
  registry_configuration: {
    responsibilities: string[];
    operational_boundaries: string[];
    supported_modules: string[];
    specialized_domain: string;
    default_risk_tier: "low" | "medium" | "high";
  };
  tool_details: Array<{
    tool_id: string;
    name: string;
    status: string;
    risk_tier: string;
    module_id: string;
    registered: boolean;
    permitted: boolean;
  }>;
  category_mapping: {
    category_id: string;
    standard_category_id: string;
    category_name: string;
    mapping_version: string;
    status: "active" | "inactive";
  } | null;
  pre_activation_validation: {
    eligible: boolean;
    checks: PreActivationCheckItem[];
    failed_reasons: string[];
  };
  versions: AgentVersionRecord[];
  recent_executions: AgentExecutionRecord[];
  recent_audit_events: AgentAuditEventRecord[];
}

export interface AgentOverviewMetrics {
  reporting_period: {
    range: string;
    start_date: string | null;
    end_date: string;
    filters: {
      category_id?: string;
      agent_id?: string;
      status?: string;
      business_id?: string;
    };
  };
  agent_counts: {
    total_business_agents: number;
    operational_ready_agents: number;
    registry_active_agents: number;
    inactive_agents: number;
    incomplete_implementations: number;
    requiring_attention: number;
    operational_referral_agents: number;
  };
  execution_metrics: {
    total_executions: number;
    completed_executions: number;
    failed_executions: number;
    rejected_executions: number;
    timed_out_executions: number;
    cancelled_executions: number;
    awaiting_approval_executions: number;
    success_rate_pct: number | null;
    success_rate_numerator: number;
    success_rate_denominator: number;
    avg_duration_ms: number;
    total_tool_invocations: number;
    failed_tool_invocations: number;
  };
  attention_agents: Array<{
    agent_id: string;
    name: string;
    category_name: string;
    operational_status: OperationalStatus;
    reasons: string[];
  }>;
  recent_activity: Array<{
    id: string;
    source: "execution" | "audit";
    timestamp: string;
    agent_id: string;
    business_id?: string;
    action: string;
    status: string;
    actor?: string;
    detail: string;
  }>;
}

export interface CategoryMappingOverviewItem {
  standard_category_id: string;
  category_id: string;
  category_name: string;
  industry_type: string;
  assigned_agent_id: string | null;
  assigned_agent_name: string | null;
  agent_status: AgentLifecycleStatus | "missing";
  implementation_status: ImplementationStatus | "missing";
  mapping_status: "active" | "inactive" | "missing";
  mapping_version: string;
  organization_count: number;
  anomalies: string[];
  updated_at: string;
}

export interface OrganizationAgentAccessItem {
  business_id: string;
  business_name: string;
  status: string;
  category_id: string | null;
  standard_category_id: string | null;
  category_name: string | null;
  assigned_agent_id: string | null;
  assigned_agent_name: string | null;
  agent_active_status: string;
  runtime_implemented: boolean;
  effective_availability: "available" | "unavailable";
  availability_reason: string;
  has_override: boolean;
  override: OrganizationAgentConfigurationOverride | null;
}

export interface FailureInvestigationSummary {
  failure_category:
    | "authorization"
    | "validation"
    | "configuration"
    | "tool_error"
    | "timeout"
    | "agent_unavailable"
    | "unknown";
  failure_code: string;
  failure_reason: string;
  retry_eligible: boolean;
  retry_blocked_reason?: string;
  payload_redacted: boolean;
}

export type SafeConfigurationComparison = ConfigurationComparisonResult;
export type SafeExecutionStatus = ExecutionStatus;

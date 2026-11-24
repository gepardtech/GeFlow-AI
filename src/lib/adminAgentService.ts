import { supabase } from "@/integrations/supabase/client";

export type AdminAgentRole =
  | "super_admin"
  | "agent_admin"
  | "read_only_admin"
  | "security_auditor"
  | "none";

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

export type ImplementationStatus = "implemented" | "incomplete";
export type OperationalStatus = "operational" | "attention_required" | "inactive";
export type AgentLifecycleStatus = "active" | "inactive" | "deprecated" | "archived";

export interface AdminPermissionsResponse {
  success: boolean;
  userId: string;
  email?: string;
  adminRole: AdminAgentRole;
  permissions: AdminAgentPermission[];
}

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

export interface AgentVersionRecord {
  id: string;
  agent_id: string;
  version: string;
  contract_version: string;
  change_type: "major" | "minor" | "patch" | "rollback" | "initial";
  status: "draft" | "approved" | "active" | "deprecated" | "rolled_back";
  change_summary: string;
  changelog: string;
  capabilities: string[];
  permissions: string[];
  configuration: {
    responsibilities: string[];
    operational_boundaries: string[];
    supported_modules: string[];
    specialized_domain: string;
    default_risk_tier: "low" | "medium" | "high";
    prompt_persona?: string;
    parameters?: Record<string, any>;
  };
  configuration_hash: string;
  created_at: string;
  created_by: string;
  approved_at?: string;
  approved_by?: string;
  activated_at?: string;
  activated_by?: string;
  rollback_source_version?: string;
}

export interface CommonAgentConfiguration {
  identity: {
    agent_id: string;
    agent_version: string;
    contract_version: string;
    configuration_version: string;
    last_updated_at: string;
    last_updated_by: string;
  };
  general: {
    display_name: string;
    description: string;
    enabled_status: boolean;
    default_locale: string;
    timezone_behavior: "business_local" | "utc" | "user_device";
    supported_languages: string[];
  };
  behavior: {
    response_style: string;
    response_detail_level: string;
    confirmation_behavior: "always_confirm_high_risk" | "standard" | "autonomous";
    task_handling_preferences: Record<string, any>;
    error_handling_preferences: Record<string, any>;
  };
  capabilities: {
    enabled_capabilities: string[];
    disabled_capabilities: string[];
    capability_parameters: Record<string, Record<string, any>>;
  };
  tools: {
    allowed_tool_ids: string[];
    blocked_tool_ids: string[];
    tool_approval_mode_overrides: Record<string, string>;
    tool_scope_restrictions: Record<string, any>;
  };
  execution: {
    execution_timeout: number;
    max_retries: number;
    retry_policy_reference: "standard_exponential" | "no_retry" | "linear";
    concurrency_limit: number;
    approval_escalation_rules: Record<string, any>;
    rate_limit_profile: string;
  };
  context: {
    data_scope_limits: Record<string, any>;
    time_window_defaults: Record<string, any>;
    entity_access_rules: Record<string, any>;
  };
  agent_specific_parameters: Record<string, any>;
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
  recent_executions: AdminExecutionRecord[];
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

export interface ToolCatalogItem {
  tool_id: string;
  name: string;
  description: string;
  module_id: string;
  status: string;
  risk_tier: string;
  side_effect_type: string;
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

export interface CategoryMappingsResponse {
  success: boolean;
  mappings: CategoryMappingOverviewItem[];
  summary: {
    total_categories: number;
    valid_mappings: number;
    missing_mappings: number;
    duplicate_assignments: number;
    inactive_agent_mappings: number;
    anomalies: string[];
  };
}

export interface AdminExecutionRecord {
  execution_id: string;
  correlation_id: string;
  idempotency_key: string;
  agent_id: string;
  agent_version: string;
  agent_configuration_version: string;
  business_id: string;
  category_id: string;
  actor_user_id: string;
  actor_role: string;
  task_type: string;
  task_input: Record<string, any>;
  status: string;
  started_at: string;
  completed_at?: string;
  duration_ms?: number;
  failure_code?: string;
  failure_reason?: string;
  result_summary?: string;
  result_data?: Record<string, any>;
  tool_invocations: Array<{
    invocation_id: string;
    tool_id: string;
    status: string;
    duration_ms?: number;
    error_message?: string;
    parameters?: Record<string, any>;
    result_data?: Record<string, any>;
  }>;
  investigation: {
    failure_category: string;
    failure_code: string;
    failure_reason: string;
    retry_eligible: boolean;
    retry_blocked_reason?: string;
    payload_redacted: boolean;
  };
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
  override: {
    id: string;
    business_id: string;
    agent_id: string;
    display_name_override?: string;
    response_style_override?: string;
    response_detail_level_override?: string;
    execution_timeout_override?: number;
    disabled_capabilities_override?: string[];
    restricted_tool_ids_override?: string[];
    custom_parameters?: Record<string, any>;
    updated_at: string;
    updated_by: string;
  } | null;
}

export interface AgentAuditEventRecord {
  audit_event_id?: string;
  event_id?: string;
  sequence_number?: number;
  event_type: string;
  event_category: "execution" | "authorization" | "tool" | "governance" | "security";
  event_timestamp?: string;
  timestamp?: string;
  execution_id?: string;
  correlation_id?: string;
  agent_id?: string;
  agent_version?: string;
  agent_configuration_version?: string;
  business_id?: string;
  category_id?: string;
  actor_type: string;
  actor_id: string;
  actor_email?: string;
  target_type: string;
  target_id: string;
  action: string;
  authorization_decision?: string;
  result_status: string;
  failure_code?: string;
  sanitized_metadata: Record<string, any>;
  previous_event_hash?: string;
  previous_hash?: string;
  event_hash: string;
}

export interface LifecycleImpact {
  agent_id: string;
  agent_name: string;
  current_status: AgentLifecycleStatus;
  target_status: AgentLifecycleStatus;
  affected_category_id: string;
  affected_category_name: string;
  affected_organizations_count: number;
  affected_organizations_sample: Array<{ business_id: string; business_name: string }>;
  behavior_notice: string;
  pre_activation_validation: {
    eligible: boolean;
    checks: PreActivationCheckItem[];
    failed_reasons: string[];
  };
}

export class AdminAgentApiError extends Error {
  public readonly status: number;
  public readonly data: any;
  constructor(message: string, status: number, data?: any) {
    super(message);
    this.name = "AdminAgentApiError";
    this.status = status;
    this.data = data;
  }
}

export async function adminAgentFetch<T = any>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  const user = sessionData?.session?.user;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string> | undefined),
  };

  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  } else if (user?.id) {
    headers["x-user-id"] = user.id;
    if (user.email) headers["x-user-email"] = user.email;
  }

  const res = await fetch(url, { ...options, headers });
  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) {
    const text = await res.text();
    throw new AdminAgentApiError(
      `API endpoint ${url} returned unexpected non-JSON response (${res.status}): ${text.slice(0, 120)}`,
      res.status
    );
  }

  const json = await res.json();
  if (!res.ok || json?.success === false) {
    throw new AdminAgentApiError(
      json?.error || json?.message || `Request failed (${res.status})`,
      res.status,
      json
    );
  }
  return json as T;
}

export function formatAgentTimestamp(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export const adminAgentApi = {
  getMyPermissions: () => adminAgentFetch<AdminPermissionsResponse>("/api/admin/agents/me/permissions"),

  getOverview: (params?: {
    range?: string;
    category_id?: string;
    agent_id?: string;
    status?: string;
    business_id?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.range) qs.set("range", params.range);
    if (params?.category_id && params.category_id !== "all") qs.set("category_id", params.category_id);
    if (params?.agent_id && params.agent_id !== "all") qs.set("agent_id", params.agent_id);
    if (params?.status && params.status !== "all") qs.set("status", params.status);
    if (params?.business_id) qs.set("business_id", params.business_id);
    return adminAgentFetch<{ success: boolean; overview: AgentOverviewMetrics }>(
      `/api/admin/agents/overview?${qs.toString()}`
    );
  },

  listAgents: (params?: {
    search?: string;
    category_id?: string;
    status?: string;
    operational_status?: string;
    implementation_status?: string;
    include_referral?: boolean;
  }) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set("search", params.search);
    if (params?.category_id && params.category_id !== "all") qs.set("category_id", params.category_id);
    if (params?.status && params.status !== "all") qs.set("status", params.status);
    if (params?.operational_status && params.operational_status !== "all") {
      qs.set("operational_status", params.operational_status);
    }
    if (params?.implementation_status && params.implementation_status !== "all") {
      qs.set("implementation_status", params.implementation_status);
    }
    if (params?.include_referral) qs.set("include_referral", "true");
    return adminAgentFetch<{ success: boolean; count: number; agents: ManagedAgentSummary[] }>(
      `/api/admin/agents?${qs.toString()}`
    );
  },

  getAgentDetail: (agentId: string) =>
    adminAgentFetch<{ success: boolean; agent: ManagedAgentDetail }>(
      `/api/admin/agents/${encodeURIComponent(agentId)}`
    ),

  getLifecycleImpact: (agentId: string, targetStatus: AgentLifecycleStatus) =>
    adminAgentFetch<{ success: boolean; impact: LifecycleImpact }>(
      `/api/admin/agents/${encodeURIComponent(agentId)}/lifecycle-impact?target_status=${encodeURIComponent(targetStatus)}`
    ),

  updateLifecycleStatus: (agentId: string, status: AgentLifecycleStatus, reason: string) =>
    adminAgentFetch<{ success: boolean; agent: any; impact: LifecycleImpact }>(
      `/api/admin/agents/${encodeURIComponent(agentId)}/status`,
      {
        method: "PATCH",
        body: JSON.stringify({ status, reason }),
      }
    ),

  getToolsCatalog: () =>
    adminAgentFetch<{ success: boolean; count: number; tools: ToolCatalogItem[] }>("/api/admin/agents/tools"),

  updateConfiguration: (agentId: string, payload: Record<string, any>) =>
    adminAgentFetch<{
      success: boolean;
      configuration: CommonAgentConfiguration;
      created_version?: string;
    }>(`/api/admin/agents/${encodeURIComponent(agentId)}/configuration`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  getVersions: (agentId: string) =>
    adminAgentFetch<{
      success: boolean;
      agent_id: string;
      active_version: string;
      versions: AgentVersionRecord[];
      contracts: any[];
    }>(`/api/admin/agents/${encodeURIComponent(agentId)}/versions`),

  compareVersions: (agentId: string, from: string, to: string) =>
    adminAgentFetch<{ success: boolean; comparison: any }>(
      `/api/admin/agents/${encodeURIComponent(agentId)}/versions/compare?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`
    ),

  approveVersion: (agentId: string, version: string, notes?: string) =>
    adminAgentFetch<{ success: boolean; record?: AgentVersionRecord }>(
      `/api/admin/agents/${encodeURIComponent(agentId)}/versions/${encodeURIComponent(version)}/approve`,
      { method: "POST", body: JSON.stringify({ notes }) }
    ),

  activateVersion: (agentId: string, version: string, reason?: string) =>
    adminAgentFetch<{ success: boolean; activeVersion?: AgentVersionRecord }>(
      `/api/admin/agents/${encodeURIComponent(agentId)}/versions/${encodeURIComponent(version)}/activate`,
      { method: "POST", body: JSON.stringify({ reason }) }
    ),

  rollbackVersion: (agentId: string, targetVersion: string, rollbackReason: string) =>
    adminAgentFetch<{ success: boolean; newVersionRecord?: AgentVersionRecord }>(
      `/api/admin/agents/${encodeURIComponent(agentId)}/rollback`,
      {
        method: "POST",
        body: JSON.stringify({ target_version: targetVersion, rollback_reason: rollbackReason }),
      }
    ),

  getMappings: () => adminAgentFetch<CategoryMappingsResponse>("/api/admin/agents/mappings"),

  updateMapping: (
    categoryId: string,
    payload: { new_agent_id: string; reason: string; confirm_impact: boolean }
  ) =>
    adminAgentFetch<{ success: boolean; impact: any; association: any }>(
      `/api/admin/agents/mappings/${encodeURIComponent(categoryId)}`,
      { method: "POST", body: JSON.stringify(payload) }
    ),

  listExecutions: (params?: {
    business_id?: string;
    agent_id?: string;
    category_id?: string;
    status?: string;
    failure_code?: string;
    start_date?: string;
    end_date?: string;
    search?: string;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.business_id) qs.set("business_id", params.business_id);
    if (params?.agent_id && params.agent_id !== "all") qs.set("agent_id", params.agent_id);
    if (params?.category_id && params.category_id !== "all") qs.set("category_id", params.category_id);
    if (params?.status && params.status !== "all") qs.set("status", params.status);
    if (params?.failure_code) qs.set("failure_code", params.failure_code);
    if (params?.start_date) qs.set("start_date", params.start_date);
    if (params?.end_date) qs.set("end_date", params.end_date);
    if (params?.search) qs.set("search", params.search);
    if (params?.limit) qs.set("limit", String(params.limit));
    return adminAgentFetch<{
      success: boolean;
      total: number;
      payloads_redacted: boolean;
      executions: AdminExecutionRecord[];
    }>(`/api/admin/agents/executions?${qs.toString()}`);
  },

  retryExecution: (executionId: string) =>
    adminAgentFetch<{ success: boolean; execution: AdminExecutionRecord }>(
      `/api/admin/agents/executions/${encodeURIComponent(executionId)}/retry`,
      { method: "POST" }
    ),

  listOrganizations: (params?: { search?: string; category_id?: string; agent_id?: string }) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set("search", params.search);
    if (params?.category_id && params.category_id !== "all") qs.set("category_id", params.category_id);
    if (params?.agent_id && params.agent_id !== "all") qs.set("agent_id", params.agent_id);
    return adminAgentFetch<{
      success: boolean;
      count: number;
      organizations: OrganizationAgentAccessItem[];
    }>(`/api/admin/agents/organizations?${qs.toString()}`);
  },

  saveOrganizationOverride: (
    businessId: string,
    agentId: string,
    payload: {
      display_name_override?: string;
      response_style_override?: string;
      response_detail_level_override?: string;
      execution_timeout_override?: number;
      disabled_capabilities_override?: string[];
      restricted_tool_ids_override?: string[];
      custom_parameters?: Record<string, any>;
    }
  ) =>
    adminAgentFetch<{ success: boolean; override: any }>(
      `/api/admin/agents/organizations/${encodeURIComponent(businessId)}/agents/${encodeURIComponent(agentId)}/override`,
      { method: "POST", body: JSON.stringify(payload) }
    ),

  deleteOrganizationOverride: (businessId: string, agentId: string) =>
    adminAgentFetch<{ success: boolean }>(
      `/api/admin/agents/organizations/${encodeURIComponent(businessId)}/agents/${encodeURIComponent(agentId)}/override`,
      { method: "DELETE" }
    ),

  listAuditEvents: (params?: {
    business_id?: string;
    agent_id?: string;
    category_id?: string;
    event_category?: string;
    result_status?: string;
    search?: string;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.business_id) qs.set("business_id", params.business_id);
    if (params?.agent_id && params.agent_id !== "all") qs.set("agent_id", params.agent_id);
    if (params?.category_id && params?.category_id !== "all") qs.set("category_id", params.category_id);
    if (params?.event_category && params.event_category !== "all") {
      qs.set("event_category", params.event_category);
    }
    if (params?.result_status && params.result_status !== "all") qs.set("result_status", params.result_status);
    if (params?.search) qs.set("search", params.search);
    if (params?.limit) qs.set("limit", String(params.limit));
    return adminAgentFetch<{
      success: boolean;
      total: number;
      events: AgentAuditEventRecord[];
      integrity: {
        valid: boolean;
        totalEvents: number;
        brokenAtSequence?: number;
        brokenAtEventId?: string;
        reason?: string;
        message?: string;
      };
      registry_history: any[];
    }>(`/api/admin/agents/audit-events?${qs.toString()}`);
  },
};

import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Activity,
  AlertCircle,
  Building2,
  CheckCircle2,
  Eye,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sliders,
} from "lucide-react";
import PanelLayout from "@/components/PanelLayout";
import { ADMIN_IDENTITY, ADMIN_NAV } from "@/lib/panelNav";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AdminExecutionRecord,
  AgentAuditEventRecord,
  ManagedAgentSummary,
  OrganizationAgentAccessItem,
  adminAgentApi,
  formatAgentTimestamp,
} from "@/lib/adminAgentService";
import {
  AgentPageHeader,
  AgentPanelError,
  AgentPanelLoading,
  AgentStatusBadge,
  ReadOnlyPermissionNotice,
  RedactedPayloadNotice,
  useAdminAgentPermissions,
} from "@/components/agents/AgentManagementUi";

export const AdminAgentExecutionsPage: React.FC = () => {
  const { toast } = useToast();
  const [searchParams] = useSearchParams();
  const { role, hasPerm } = useAdminAgentPermissions();

  const [tab, setTab] = useState(searchParams.get("tab") || "executions");
  const [agentOptions, setAgentOptions] = useState<ManagedAgentSummary[]>([]);

  // Executions state
  const [execAgentFilter, setExecAgentFilter] = useState("all");
  const [execStatusFilter, setExecStatusFilter] = useState("all");
  const [execBusinessFilter, setExecBusinessFilter] = useState("");
  const [execSearch, setExecSearch] = useState("");
  const [executions, setExecutions] = useState<AdminExecutionRecord[]>([]);
  const [payloadsRedacted, setPayloadsRedacted] = useState(true);
  const [selectedExec, setSelectedExec] = useState<AdminExecutionRecord | null>(null);
  const [retryBusyId, setRetryBusyId] = useState<string | null>(null);

  // Organizations state
  const [orgSearch, setOrgSearch] = useState("");
  const [organizations, setOrganizations] = useState<OrganizationAgentAccessItem[]>([]);
  const [overrideTarget, setOverrideTarget] = useState<OrganizationAgentAccessItem | null>(null);
  const [overrideDisplayName, setOverrideDisplayName] = useState("");
  const [overrideStyle, setOverrideStyle] = useState("operational_concise");
  const [overrideTimeout, setOverrideTimeout] = useState<number>(15000);
  const [overrideBusy, setOverrideBusy] = useState(false);

  // Audit history state
  const [auditAgentFilter, setAuditAgentFilter] = useState("all");
  const [auditCatFilter, setAuditCatFilter] = useState("all");
  const [auditSearch, setAuditSearch] = useState("");
  const [auditEvents, setAuditEvents] = useState<AgentAuditEventRecord[]>([]);
  const [auditIntegrity, setAuditIntegrity] = useState<{
    valid: boolean;
    totalEvents: number;
    brokenAtSequence?: number;
    brokenAtEventId?: string;
    reason?: string;
    message?: string;
  } | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const canManageLifecycle = hasPerm("agents:manage_lifecycle");
  const canManageOrgAccess = hasPerm("agents:manage_org_access");

  const loadAllData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [agentsRes, execRes, orgRes, auditRes] = await Promise.all([
        adminAgentApi.listAgents({ include_referral: true }),
        adminAgentApi.listExecutions({
          agent_id: execAgentFilter,
          status: execStatusFilter,
          business_id: execBusinessFilter.trim() || undefined,
          search: execSearch.trim() || undefined,
          limit: 50,
        }),
        adminAgentApi.listOrganizations({
          search: orgSearch.trim() || undefined,
        }),
        adminAgentApi.listAuditEvents({
          agent_id: auditAgentFilter,
          event_category: auditCatFilter,
          search: auditSearch.trim() || undefined,
          limit: 50,
        }),
      ]);
      setAgentOptions(agentsRes.agents);
      setExecutions(execRes.executions);
      setPayloadsRedacted(execRes.payloads_redacted);
      setOrganizations(orgRes.organizations);
      setAuditEvents(auditRes.events);
      setAuditIntegrity(auditRes.integrity);
    } catch (err: any) {
      setError(err?.message || "Failed to load execution, organization access, and audit data.");
    } finally {
      setLoading(false);
    }
  }, [
    execAgentFilter,
    execStatusFilter,
    execBusinessFilter,
    execSearch,
    orgSearch,
    auditAgentFilter,
    auditCatFilter,
    auditSearch,
  ]);

  useEffect(() => {
    loadAllData();
  }, [loadAllData]);

  const handleRetryExecution = async (executionId: string) => {
    setRetryBusyId(executionId);
    try {
      const res = await adminAgentApi.retryExecution(executionId);
      toast({
        title: "Safe Manual Retry Submitted",
        description: `New execution ${res.execution.execution_id} finished with status '${res.execution.status}'.`,
      });
      await loadAllData();
    } catch (err: any) {
      toast({
        title: "Retry Blocked",
        description: err?.message || "Execution could not be safely retried.",
        variant: "destructive",
      });
    } finally {
      setRetryBusyId(null);
    }
  };

  const openOverrideDialog = (org: OrganizationAgentAccessItem) => {
    setOverrideTarget(org);
    setOverrideDisplayName(org.override?.display_name_override || "");
    setOverrideStyle(org.override?.response_style_override || "operational_concise");
    setOverrideTimeout(org.override?.execution_timeout_override || 15000);
  };

  const handleSaveOverride = async () => {
    if (!overrideTarget || !overrideTarget.assigned_agent_id) return;
    setOverrideBusy(true);
    try {
      await adminAgentApi.saveOrganizationOverride(
        overrideTarget.business_id,
        overrideTarget.assigned_agent_id,
        {
          display_name_override: overrideDisplayName.trim() || undefined,
          response_style_override: overrideStyle,
          execution_timeout_override: Number(overrideTimeout),
        }
      );
      toast({
        title: "Organization Override Saved",
        description: `Updated policy for ${overrideTarget.business_name} (${overrideTarget.assigned_agent_id}).`,
      });
      setOverrideTarget(null);
      await loadAllData();
    } catch (err: any) {
      toast({
        title: "Override Rejected",
        description: err?.message || "Failed to save organization-level agent override.",
        variant: "destructive",
      });
    } finally {
      setOverrideBusy(false);
    }
  };

  const handleDeleteOverride = async (org: OrganizationAgentAccessItem) => {
    if (!org.assigned_agent_id) return;
    try {
      await adminAgentApi.deleteOrganizationOverride(org.business_id, org.assigned_agent_id);
      toast({
        title: "Override Removed",
        description: `${org.business_name} reverted to canonical base agent settings.`,
      });
      await loadAllData();
    } catch (err: any) {
      toast({
        title: "Delete Failed",
        description: err?.message || "Failed to remove override.",
        variant: "destructive",
      });
    }
  };

  return (
    <PanelLayout navItems={ADMIN_NAV} {...ADMIN_IDENTITY} isAdmin>
      <div className="space-y-5">
        <AgentPageHeader
          title="Executions, Organization Access & Audit"
          description="Investigate cross-organization executions with role-gated payload redaction, manage organization agent overrides, and verify tamper-evident cryptographic audit logs."
          role={role}
          actions={
            <Button variant="outline" size="sm" onClick={loadAllData} disabled={loading} className="gap-1.5">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
            </Button>
          }
        />

        <ReadOnlyPermissionNotice role={role} />

        {loading && executions.length === 0 && organizations.length === 0 ? <AgentPanelLoading /> : null}
        {error ? <AgentPanelError message={error} onRetry={loadAllData} /> : null}

        <Tabs value={tab} onValueChange={setTab} className="space-y-4">
          <TabsList>
            <TabsTrigger value="executions" className="gap-1.5 text-xs">
              <Activity className="h-3.5 w-3.5" /> Executions & Failures ({executions.length})
            </TabsTrigger>
            <TabsTrigger value="organizations" className="gap-1.5 text-xs">
              <Building2 className="h-3.5 w-3.5" /> Organization Access ({organizations.length})
            </TabsTrigger>
            <TabsTrigger value="audit" className="gap-1.5 text-xs">
              <ScrollText className="h-3.5 w-3.5" /> Tamper-Evident Audit ({auditEvents.length})
            </TabsTrigger>
          </TabsList>

          {/* Tab 1: Executions */}
          <TabsContent value="executions" className="space-y-4">
            {payloadsRedacted ? <RedactedPayloadNotice /> : null}

            <div className="rounded-xl border border-border bg-card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="relative">
                <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  value={execSearch}
                  onChange={(e) => setExecSearch(e.target.value)}
                  placeholder="Search ID, task, failure..."
                  className="pl-9 h-9 text-xs"
                />
              </div>

              <Select value={execAgentFilter} onValueChange={setExecAgentFilter}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="All Agents" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Agents</SelectItem>
                  {agentOptions.map((a, idx) => (
                    <SelectItem key={a.agent_id || `exec-agent-${idx}`} value={a.agent_id}>
                      {a.agent_id} · {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={execStatusFilter} onValueChange={setExecStatusFilter}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="All Statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Execution Statuses</SelectItem>
                  <SelectItem value="completed">Completed</SelectItem>
                  <SelectItem value="failed">Failed</SelectItem>
                  <SelectItem value="rejected">Rejected</SelectItem>
                  <SelectItem value="timed_out">Timed Out</SelectItem>
                  <SelectItem value="awaiting_approval">Awaiting Approval</SelectItem>
                </SelectContent>
              </Select>

              <Input
                value={execBusinessFilter}
                onChange={(e) => setExecBusinessFilter(e.target.value)}
                placeholder="Filter by Business ID..."
                className="h-9 text-xs"
              />
            </div>

            {executions.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center text-xs text-muted-foreground">
                No agent execution records found matching these filters.
              </div>
            ) : (
              <div className="rounded-xl border border-border bg-card overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                        <th className="py-3 px-4 font-semibold">Execution</th>
                        <th className="py-3 px-4 font-semibold">Agent</th>
                        <th className="py-3 px-4 font-semibold">Business ID</th>
                        <th className="py-3 px-4 font-semibold">Task Type</th>
                        <th className="py-3 px-4 font-semibold">Status</th>
                        <th className="py-3 px-4 font-semibold">Failure Class</th>
                        <th className="py-3 px-4 font-semibold">Timestamp</th>
                        <th className="py-3 px-4 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {executions.map((ex, idx) => (
                        <tr key={ex.execution_id || `${ex.correlation_id || "exec"}-${idx}`} className="hover:bg-muted/20">
                          <td className="py-2.5 px-4 font-mono text-[11px] font-semibold">{ex.execution_id}</td>
                          <td className="py-2.5 px-4 font-mono">{ex.agent_id}</td>
                          <td className="py-2.5 px-4 font-mono text-muted-foreground">{ex.business_id}</td>
                          <td className="py-2.5 px-4 font-mono">{ex.task_type}</td>
                          <td className="py-2.5 px-4">
                            <AgentStatusBadge status={ex.status} kind="audit" />
                          </td>
                          <td className="py-2.5 px-4 text-muted-foreground">
                            {ex.failure_code ? (
                              <span className="font-mono text-rose-600 dark:text-rose-400">
                                {ex.investigation.failure_category} · {ex.failure_code}
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-muted-foreground whitespace-nowrap">
                            {formatAgentTimestamp(ex.started_at)}
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs gap-1"
                                onClick={() => setSelectedExec(ex)}
                              >
                                <Eye className="h-3 w-3" /> Trace
                              </Button>
                              {canManageLifecycle && ex.investigation.retry_eligible ? (
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-7 px-2 text-xs gap-1"
                                  disabled={retryBusyId === ex.execution_id}
                                  onClick={() => handleRetryExecution(ex.execution_id)}
                                >
                                  <RotateCcw className="h-3 w-3" /> Retry
                                </Button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </TabsContent>

          {/* Tab 2: Organization Access */}
          <TabsContent value="organizations" className="space-y-4">
            <div className="rounded-xl border border-border bg-card p-4">
              <div className="relative max-w-sm">
                <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  value={orgSearch}
                  onChange={(e) => setOrgSearch(e.target.value)}
                  placeholder="Search organization name, ID, category, or agent..."
                  className="pl-9 h-9 text-xs"
                />
              </div>
            </div>

            {organizations.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center text-xs text-muted-foreground">
                No registered business organizations found in storage.
              </div>
            ) : (
              <div className="rounded-xl border border-border bg-card overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                        <th className="py-3 px-4 font-semibold">Organization</th>
                        <th className="py-3 px-4 font-semibold">Category</th>
                        <th className="py-3 px-4 font-semibold">Assigned Agent</th>
                        <th className="py-3 px-4 font-semibold">Effective Availability</th>
                        <th className="py-3 px-4 font-semibold">Override</th>
                        <th className="py-3 px-4 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {organizations.map((org, idx) => (
                        <tr key={org.business_id || `org-${idx}`} className="hover:bg-muted/20">
                          <td className="py-2.5 px-4">
                            <p className="font-semibold text-foreground">{org.business_name}</p>
                            <p className="font-mono text-[11px] text-muted-foreground">{org.business_id}</p>
                          </td>
                          <td className="py-2.5 px-4">
                            <span>{org.category_name || "Unmapped"}</span>
                            <span className="block font-mono text-[11px] text-muted-foreground">
                              {org.standard_category_id || "—"}
                            </span>
                          </td>
                          <td className="py-2.5 px-4">
                            <span className="font-mono font-bold">{org.assigned_agent_id || "—"}</span>
                            <span className="block text-[11px] text-muted-foreground">
                              {org.assigned_agent_name || "Unassigned"}
                            </span>
                          </td>
                          <td className="py-2.5 px-4">
                            <AgentStatusBadge status={org.effective_availability} kind="audit" />
                            <p className="text-[11px] text-muted-foreground mt-0.5 max-w-xs">
                              {org.availability_reason}
                            </p>
                          </td>
                          <td className="py-2.5 px-4">
                            {org.has_override ? (
                              <span className="px-2 py-0.5 rounded bg-sky-500/10 border border-sky-500/30 text-sky-700 dark:text-sky-300 font-semibold">
                                Custom Override
                              </span>
                            ) : (
                              <span className="text-muted-foreground">Canonical Base</span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            {canManageOrgAccess && org.assigned_agent_id ? (
                              <div className="inline-flex items-center gap-1.5">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  className="h-7 text-xs gap-1"
                                  onClick={() => openOverrideDialog(org)}
                                >
                                  <Sliders className="h-3 w-3" /> Override
                                </Button>
                                {org.has_override ? (
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    className="h-7 text-xs text-rose-600"
                                    onClick={() => handleDeleteOverride(org)}
                                  >
                                    Reset
                                  </Button>
                                ) : null}
                              </div>
                            ) : (
                              <span className="text-muted-foreground">View-only</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </TabsContent>

          {/* Tab 3: Tamper-Evident Audit History */}
          <TabsContent value="audit" className="space-y-4">
            {auditIntegrity ? (
              <div
                className={`rounded-xl border px-4 py-3 flex items-center justify-between gap-3 text-xs ${
                  auditIntegrity.valid
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"
                    : "border-destructive/40 bg-destructive/10 text-destructive"
                }`}
              >
                <div className="flex items-center gap-2.5">
                  {auditIntegrity.valid ? (
                    <ShieldCheck className="h-4 w-4 shrink-0" />
                  ) : (
                    <ShieldAlert className="h-4 w-4 shrink-0" />
                  )}
                  <span>
                    {auditIntegrity.valid
                      ? `Cryptographic SHA-256 hash chain verified intact across ${auditIntegrity.totalEvents} append-only audit records.`
                      : `Audit integrity warning${
                          auditIntegrity.brokenAtSequence !== undefined
                            ? ` at sequence ${auditIntegrity.brokenAtSequence}`
                            : auditIntegrity.brokenAtEventId
                            ? ` at event ${auditIntegrity.brokenAtEventId}`
                            : ""
                        }: ${auditIntegrity.reason || auditIntegrity.message || "Integrity check failed."}`}
                  </span>
                </div>
                <span className="font-mono font-semibold uppercase">Immutable Ledger</span>
              </div>
            ) : null}

            <div className="rounded-xl border border-border bg-card p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="relative">
                <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="Search event, actor, correlation..."
                  className="pl-9 h-9 text-xs"
                />
              </div>
              <Select value={auditAgentFilter} onValueChange={setAuditAgentFilter}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="All Agents" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Agents</SelectItem>
                  {agentOptions.map((a, idx) => (
                    <SelectItem key={a.agent_id || `audit-agent-${idx}`} value={a.agent_id}>
                      {a.agent_id} · {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={auditCatFilter} onValueChange={setAuditCatFilter}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="All Categories" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Audit Categories</SelectItem>
                  <SelectItem value="governance">Governance</SelectItem>
                  <SelectItem value="security">Security</SelectItem>
                  <SelectItem value="execution">Execution</SelectItem>
                  <SelectItem value="authorization">Authorization</SelectItem>
                  <SelectItem value="tool">Tool</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {auditEvents.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center text-xs text-muted-foreground">
                No audit events matched the selected filters.
              </div>
            ) : (
              <div className="rounded-xl border border-border bg-card overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                        <th className="py-3 px-4 font-semibold">Seq #</th>
                        <th className="py-3 px-4 font-semibold">Event Type</th>
                        <th className="py-3 px-4 font-semibold">Category</th>
                        <th className="py-3 px-4 font-semibold">Agent / Target</th>
                        <th className="py-3 px-4 font-semibold">Actor</th>
                        <th className="py-3 px-4 font-semibold">Outcome</th>
                        <th className="py-3 px-4 font-semibold">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {auditEvents.map((ev, idx) => {
                        const rowKey = ev.audit_event_id || ev.event_id || ev.event_hash || `audit-${idx}`;
                        const seqNum = ev.sequence_number ?? idx + 1;
                        const ts = ev.event_timestamp || ev.timestamp;
                        return (
                          <tr key={rowKey} className="hover:bg-muted/20">
                            <td className="py-2.5 px-4 font-mono text-muted-foreground">#{seqNum}</td>
                            <td className="py-2.5 px-4 font-mono font-semibold text-foreground">{ev.event_type}</td>
                            <td className="py-2.5 px-4 uppercase text-[11px]">{ev.event_category}</td>
                            <td className="py-2.5 px-4 font-mono">
                              {ev.agent_id || ev.target_id}
                              <span className="block text-[10px] text-muted-foreground">{ev.action}</span>
                            </td>
                            <td className="py-2.5 px-4">
                              <span className="font-mono text-foreground">{ev.actor_id}</span>
                              {ev.actor_email ? (
                                <span className="block text-[11px] text-muted-foreground">{ev.actor_email}</span>
                              ) : null}
                            </td>
                            <td className="py-2.5 px-4">
                              <AgentStatusBadge status={ev.result_status} kind="audit" />
                            </td>
                            <td className="py-2.5 px-4 text-muted-foreground whitespace-nowrap">
                              {formatAgentTimestamp(ts)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </TabsContent>
        </Tabs>
      </div>

      {/* Execution Trace Investigation Dialog */}
      <Dialog open={Boolean(selectedExec)} onOpenChange={(o) => !o && setSelectedExec(null)}>
        <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="font-mono text-sm">{selectedExec?.execution_id}</DialogTitle>
            <DialogDescription>
              {selectedExec?.agent_id} · Business {selectedExec?.business_id} · Correlation{" "}
              {selectedExec?.correlation_id}
            </DialogDescription>
          </DialogHeader>
          {selectedExec ? (
            <div className="space-y-4 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <AgentStatusBadge status={selectedExec.status} kind="audit" />
                <span className="font-mono text-muted-foreground">Task: {selectedExec.task_type}</span>
                {selectedExec.duration_ms !== undefined ? (
                  <span className="font-mono text-muted-foreground">{selectedExec.duration_ms} ms</span>
                ) : null}
              </div>

              {selectedExec.failure_reason ? (
                <div className="rounded-lg border border-destructive/30 bg-destructive/10 p-3 flex items-start gap-2 text-destructive">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      {selectedExec.investigation.failure_category} · {selectedExec.failure_code}
                    </p>
                    <p>{selectedExec.failure_reason}</p>
                  </div>
                </div>
              ) : null}

              <div className="rounded-lg border border-border p-3 bg-muted/20 space-y-1">
                <p className="font-semibold text-foreground">Safe Retry Assessment</p>
                {selectedExec.investigation.retry_eligible ? (
                  <p className="text-emerald-600 flex items-center gap-1.5">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Read-only idempotent execution eligible for safe
                    retry.
                  </p>
                ) : (
                  <p className="text-muted-foreground">
                    Retry blocked: {selectedExec.investigation.retry_blocked_reason}
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <p className="font-semibold text-foreground">
                  Task Input {selectedExec.investigation.payload_redacted ? "(Redacted)" : ""}
                </p>
                <pre className="rounded-lg border border-border bg-muted/30 p-3 overflow-x-auto text-[11px] font-mono">
                  {JSON.stringify(selectedExec.task_input, null, 2)}
                </pre>
              </div>

              <div className="space-y-1">
                <p className="font-semibold text-foreground">
                  Tool Invocations ({selectedExec.tool_invocations.length})
                </p>
                {selectedExec.tool_invocations.length === 0 ? (
                  <p className="text-muted-foreground">No tools invoked.</p>
                ) : (
                  <div className="space-y-1.5">
                    {selectedExec.tool_invocations.map((ti, idx) => (
                      <div key={ti.invocation_id || `${ti.tool_id}-${idx}`} className="rounded border border-border p-2.5 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-semibold">{ti.tool_id}</span>
                          <AgentStatusBadge status={ti.status} kind="audit" />
                        </div>
                        {ti.error_message ? <p className="text-rose-600">{ti.error_message}</p> : null}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setSelectedExec(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Organization Agent Override Dialog */}
      <Dialog open={Boolean(overrideTarget)} onOpenChange={(o) => !o && setOverrideTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Organization Agent Override</DialogTitle>
            <DialogDescription>
              {overrideTarget?.business_name} · {overrideTarget?.assigned_agent_id} (subtractive tenant scoping
              only)
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Display Name Override</label>
              <Input
                value={overrideDisplayName}
                onChange={(e) => setOverrideDisplayName(e.target.value)}
                placeholder="Optional tenant-specific assistant title..."
                className="text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Response Style Override</label>
              <Select value={overrideStyle} onValueChange={setOverrideStyle}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="operational_concise">Operational Concise</SelectItem>
                  <SelectItem value="executive_summary">Executive Summary</SelectItem>
                  <SelectItem value="step_by_step">Step-by-Step</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Timeout Override (ms)</label>
              <Input
                type="number"
                min={1000}
                max={120000}
                value={overrideTimeout}
                onChange={(e) => setOverrideTimeout(Number(e.target.value))}
                className="text-xs font-mono"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOverrideTarget(null)} disabled={overrideBusy}>
              Cancel
            </Button>
            <Button disabled={overrideBusy} onClick={handleSaveOverride}>
              {overrideBusy ? "Saving..." : "Save Override"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PanelLayout>
  );
};

export default AdminAgentExecutionsPage;

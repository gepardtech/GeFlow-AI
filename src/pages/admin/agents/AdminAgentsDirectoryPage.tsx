import React, { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Eye,
  Power,
  PowerOff,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import PanelLayout from "@/components/PanelLayout";
import { ADMIN_IDENTITY, ADMIN_NAV } from "@/lib/panelNav";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  AgentLifecycleStatus,
  LifecycleImpact,
  ManagedAgentDetail,
  ManagedAgentSummary,
  adminAgentApi,
  formatAgentTimestamp,
} from "@/lib/adminAgentService";
import {
  AgentPageHeader,
  AgentPanelError,
  AgentPanelLoading,
  AgentStatusBadge,
  LifecycleConfirmationDialog,
  ReadOnlyPermissionNotice,
  useAdminAgentPermissions,
} from "@/components/agents/AgentManagementUi";

export const AdminAgentsDirectoryPage: React.FC = () => {
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const { role, hasPerm } = useAdminAgentPermissions();

  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState("all");
  const [operationalStatus, setOperationalStatus] = useState(
    searchParams.get("operational_status") || "all"
  );
  const [implementationStatus, setImplementationStatus] = useState("all");
  const [activeStatus, setActiveStatus] = useState("all");
  const [includeReferral, setIncludeReferral] = useState(false);

  const [agents, setAgents] = useState<ManagedAgentSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(
    searchParams.get("agentId")
  );
  const [detail, setDetail] = useState<ManagedAgentDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [impactDialogOpen, setImpactDialogOpen] = useState(false);
  const [lifecycleImpact, setLifecycleImpact] = useState<LifecycleImpact | null>(null);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);

  const canManageLifecycle = hasPerm("agents:manage_lifecycle");

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminAgentApi.listAgents({
        search: search.trim() || undefined,
        category_id: categoryId,
        status: activeStatus,
        operational_status: operationalStatus,
        implementation_status: implementationStatus,
        include_referral: includeReferral,
      });
      setAgents(res.agents);
    } catch (err: any) {
      setError(err?.message || "Failed to load registered agents.");
    } finally {
      setLoading(false);
    }
  }, [search, categoryId, activeStatus, operationalStatus, implementationStatus, includeReferral]);

  useEffect(() => {
    loadDirectory();
  }, [loadDirectory]);

  const loadAgentDetail = useCallback(
    async (agentId: string) => {
      setDetailLoading(true);
      try {
        const res = await adminAgentApi.getAgentDetail(agentId);
        setDetail(res.agent);
      } catch (err: any) {
        toast({
          title: "Unable to load agent details",
          description: err?.message || "Failed to inspect agent.",
          variant: "destructive",
        });
      } finally {
        setDetailLoading(false);
      }
    },
    [toast]
  );

  useEffect(() => {
    if (selectedAgentId) {
      loadAgentDetail(selectedAgentId);
    } else {
      setDetail(null);
    }
  }, [selectedAgentId, loadAgentDetail]);

  const openAgentSheet = (agentId: string) => {
    setSelectedAgentId(agentId);
    const next = new URLSearchParams(searchParams);
    next.set("agentId", agentId);
    setSearchParams(next, { replace: true });
  };

  const closeAgentSheet = (open: boolean) => {
    if (!open) {
      setSelectedAgentId(null);
      const next = new URLSearchParams(searchParams);
      next.delete("agentId");
      setSearchParams(next, { replace: true });
    }
  };

  const triggerLifecycleCheck = async (agentId: string, targetStatus: AgentLifecycleStatus) => {
    try {
      const res = await adminAgentApi.getLifecycleImpact(agentId, targetStatus);
      setLifecycleImpact(res.impact);
      setImpactDialogOpen(true);
    } catch (err: any) {
      toast({
        title: "Lifecycle Check Failed",
        description: err?.message || "Could not assess lifecycle impact.",
        variant: "destructive",
      });
    }
  };

  const handleConfirmLifecycleChange = async (reason: string) => {
    if (!lifecycleImpact) return;
    setLifecycleBusy(true);
    try {
      await adminAgentApi.updateLifecycleStatus(
        lifecycleImpact.agent_id,
        lifecycleImpact.target_status,
        reason
      );
      toast({
        title: `Agent ${lifecycleImpact.agent_id} updated`,
        description: `Status transitioned to ${lifecycleImpact.target_status}.`,
      });
      setImpactDialogOpen(false);
      await loadDirectory();
      if (selectedAgentId === lifecycleImpact.agent_id) {
        await loadAgentDetail(lifecycleImpact.agent_id);
      }
    } catch (err: any) {
      toast({
        title: "Transition Blocked",
        description: err?.message || "Lifecycle status transition was rejected by backend policy.",
        variant: "destructive",
      });
    } finally {
      setLifecycleBusy(false);
    }
  };

  return (
    <PanelLayout navItems={ADMIN_NAV} {...ADMIN_IDENTITY} isAdmin>
      <div className="space-y-5">
        <AgentPageHeader
          title="Registered Business AI Agents"
          description="Inspect all 29 category-specialized business agents, verify pre-activation runtime readiness, review permitted tools, and control lifecycle availability."
          role={role}
          actions={
            <Button variant="outline" size="sm" onClick={loadDirectory} disabled={loading} className="gap-1.5">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
            </Button>
          }
        />

        <ReadOnlyPermissionNotice role={role} />

        {/* Filter Bar */}
        <div className="rounded-xl border border-border bg-card p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="relative lg:col-span-2">
              <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Agent ID, name, or category..."
                className="pl-9 h-9 text-xs"
              />
            </div>

            <Select value={operationalStatus} onValueChange={setOperationalStatus}>
              <SelectTrigger className="h-9 text-xs">
                <SelectValue placeholder="Operational Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Operational States</SelectItem>
                <SelectItem value="operational">Operational</SelectItem>
                <SelectItem value="attention_required">Attention Required</SelectItem>
                <SelectItem value="inactive">Inactive</SelectItem>
              </SelectContent>
            </Select>

            <Select value={implementationStatus} onValueChange={setImplementationStatus}>
              <SelectTrigger className="h-9 text-xs">
                <SelectValue placeholder="Implementation Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Runtimes</SelectItem>
                <SelectItem value="implemented">Runtime Implemented</SelectItem>
                <SelectItem value="incomplete">Incomplete Runtime</SelectItem>
              </SelectContent>
            </Select>

            <Select value={activeStatus} onValueChange={setActiveStatus}>
              <SelectTrigger className="h-9 text-xs">
                <SelectValue placeholder="Registry Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Registry Statuses</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="inactive">Inactive</SelectItem>
                <SelectItem value="deprecated">Deprecated</SelectItem>
                <SelectItem value="archived">Archived</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-border/60 text-xs">
            <span className="text-muted-foreground">
              Showing <strong className="text-foreground font-mono">{agents.length}</strong> agents
            </span>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <Switch checked={includeReferral} onCheckedChange={setIncludeReferral} />
              <span className="text-muted-foreground">Include Operational Referral Agents (AGT-REF-001..003)</span>
            </label>
          </div>
        </div>

        {loading && agents.length === 0 ? <AgentPanelLoading /> : null}
        {error ? <AgentPanelError message={error} onRetry={loadDirectory} /> : null}

        {!loading && !error && agents.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border bg-card p-8 text-center text-xs text-muted-foreground">
            No registered agents matched your search and filter criteria.
          </div>
        ) : null}

        {agents.length > 0 ? (
          <div className="rounded-xl border border-border bg-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                    <th className="py-3 px-4 font-semibold">Agent ID</th>
                    <th className="py-3 px-4 font-semibold">Agent Name</th>
                    <th className="py-3 px-4 font-semibold">Category</th>
                    <th className="py-3 px-4 font-semibold">Version</th>
                    <th className="py-3 px-4 font-semibold">Implementation</th>
                    <th className="py-3 px-4 font-semibold">Operational Status</th>
                    <th className="py-3 px-4 font-semibold">Active Status</th>
                    <th className="py-3 px-4 font-semibold">Last Execution</th>
                    <th className="py-3 px-4 font-semibold">Last Updated</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {agents.map((ag) => (
                    <tr
                      key={ag.agent_id}
                      className="hover:bg-muted/30 transition-colors cursor-pointer"
                      onClick={() => openAgentSheet(ag.agent_id)}
                    >
                      <td className="py-3 px-4 font-mono font-bold text-foreground whitespace-nowrap">
                        {ag.agent_id}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-semibold text-foreground">{ag.name}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {ag.capabilities.length} capabilities · {ag.allowed_tools.length} tools ·{" "}
                          {ag.organization_count} orgs
                        </p>
                      </td>
                      <td className="py-3 px-4">
                        <span className="font-mono text-[11px] text-muted-foreground block">
                          {ag.primary_category_id}
                        </span>
                        <span className="text-foreground">{ag.category_name}</span>
                      </td>
                      <td className="py-3 px-4 font-mono text-foreground">{ag.version}</td>
                      <td className="py-3 px-4">
                        <AgentStatusBadge status={ag.implementation_status} kind="implementation" />
                      </td>
                      <td className="py-3 px-4">
                        <AgentStatusBadge status={ag.operational_status} kind="operational" />
                      </td>
                      <td className="py-3 px-4">
                        <AgentStatusBadge status={ag.active_status} kind="active" />
                      </td>
                      <td className="py-3 px-4 text-muted-foreground whitespace-nowrap">
                        {formatAgentTimestamp(ag.execution_stats.last_execution_at)}
                      </td>
                      <td className="py-3 px-4 text-muted-foreground whitespace-nowrap">
                        {formatAgentTimestamp(ag.updated_at)}
                      </td>
                      <td
                        className="py-3 px-4 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-xs gap-1"
                            onClick={() => openAgentSheet(ag.agent_id)}
                          >
                            <Eye className="h-3 w-3" /> Details
                          </Button>
                          {canManageLifecycle ? (
                            ag.active_status === "active" ? (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs text-rose-600 hover:text-rose-700 gap-1"
                                onClick={() => triggerLifecycleCheck(ag.agent_id, "inactive")}
                              >
                                <PowerOff className="h-3 w-3" /> Deactivate
                              </Button>
                            ) : (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 px-2 text-xs text-emerald-600 hover:text-emerald-700 gap-1"
                                onClick={() => triggerLifecycleCheck(ag.agent_id, "active")}
                              >
                                <Power className="h-3 w-3" /> Activate
                              </Button>
                            )
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </div>

      {/* Agent Details Drawer */}
      <Sheet open={Boolean(selectedAgentId)} onOpenChange={closeAgentSheet}>
        <SheetContent className="w-full sm:max-w-2xl overflow-y-auto">
          <SheetHeader className="pb-4 border-b border-border">
            <SheetTitle className="flex items-center gap-2 flex-wrap">
              <Bot className="h-5 w-5 text-sky-500" />
              <span>{detail?.name || selectedAgentId}</span>
              {detail ? <span className="font-mono text-xs text-muted-foreground">{detail.agent_id}</span> : null}
            </SheetTitle>
            <SheetDescription>
              {detail
                ? `${detail.category_name} (${detail.primary_category_id}) · Version v${detail.version} · Contract ${detail.contract_version}`
                : "Loading agent metadata..."}
            </SheetDescription>
          </SheetHeader>

          {detailLoading ? <div className="py-8 text-xs text-muted-foreground">Loading detailed diagnostics...</div> : null}

          {!detailLoading && detail ? (
            <div className="space-y-5 py-4 text-xs">
              {/* Status Strip & Quick Controls */}
              <div className="rounded-xl border border-border bg-muted/30 p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <AgentStatusBadge status={detail.operational_status} kind="operational" />
                  <AgentStatusBadge status={detail.implementation_status} kind="implementation" />
                  <AgentStatusBadge status={detail.active_status} kind="active" />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" asChild className="h-7 text-xs gap-1">
                    <Link to={`/admin/agents/configuration?agentId=${detail.agent_id}`}>
                      <Settings2 className="h-3 w-3" /> Configure
                    </Link>
                  </Button>
                  {canManageLifecycle ? (
                    detail.active_status === "active" ? (
                      <Button
                        variant="destructive"
                        size="sm"
                        className="h-7 text-xs gap-1"
                        onClick={() => triggerLifecycleCheck(detail.agent_id, "inactive")}
                      >
                        <PowerOff className="h-3 w-3" /> Deactivate
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        className="h-7 text-xs gap-1"
                        onClick={() => triggerLifecycleCheck(detail.agent_id, "active")}
                      >
                        <Power className="h-3 w-3" /> Activate
                      </Button>
                    )
                  ) : null}
                </div>
              </div>

              {/* Pre-Activation Validation Checklist */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold text-foreground flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4 text-sky-500" /> Pre-Activation Readiness Checks
                  </h3>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {detail.pre_activation_validation.checks.filter((c) => c.passed).length} /{" "}
                    {detail.pre_activation_validation.checks.length} Passed
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-1.5">
                  {detail.pre_activation_validation.checks.map((chk) => (
                    <div
                      key={chk.key}
                      className={`rounded-lg border px-3 py-2 flex items-start gap-2 ${
                        chk.passed
                          ? "border-emerald-500/20 bg-emerald-500/5"
                          : "border-destructive/30 bg-destructive/10"
                      }`}
                    >
                      {chk.passed ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <AlertCircle className="h-3.5 w-3.5 text-destructive shrink-0 mt-0.5" />
                      )}
                      <div>
                        <p className="font-semibold text-foreground">{chk.label}</p>
                        <p className="text-muted-foreground">{chk.detail}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Description & Responsibilities */}
              <div className="space-y-2">
                <h3 className="font-semibold text-foreground">Domain Responsibilities & Boundaries</h3>
                <p className="text-muted-foreground">{detail.description}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-lg border border-border p-3 space-y-1">
                    <p className="font-semibold text-foreground">Core Responsibilities</p>
                    <ul className="list-disc pl-4 space-y-0.5 text-muted-foreground">
                      {detail.registry_configuration.responsibilities.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded-lg border border-border p-3 space-y-1">
                    <p className="font-semibold text-foreground">Operational Boundaries</p>
                    <ul className="list-disc pl-4 space-y-0.5 text-muted-foreground">
                      {detail.registry_configuration.operational_boundaries.map((b, i) => (
                        <li key={i}>{b}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>

              {/* Capabilities & Tools */}
              <div className="space-y-2">
                <h3 className="font-semibold text-foreground flex items-center gap-1.5">
                  <Wrench className="h-4 w-4 text-indigo-500" /> Permitted Tools ({detail.tool_details.length})
                </h3>
                <div className="rounded-lg border border-border overflow-hidden">
                  <table className="w-full text-[11px]">
                    <thead>
                      <tr className="bg-muted/40 border-b border-border text-left text-muted-foreground">
                        <th className="py-2 px-3">Tool ID</th>
                        <th className="py-2 px-3">Module</th>
                        <th className="py-2 px-3">Risk</th>
                        <th className="py-2 px-3">Registry State</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {detail.tool_details.map((t) => (
                        <tr key={t.tool_id}>
                          <td className="py-2 px-3 font-mono font-medium text-foreground">{t.tool_id}</td>
                          <td className="py-2 px-3 text-muted-foreground">{t.module_id}</td>
                          <td className="py-2 px-3 uppercase">{t.risk_tier}</td>
                          <td className="py-2 px-3">
                            <AgentStatusBadge status={t.status} kind="audit" />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Execution Stats & Versions Summary */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="rounded-lg border border-border p-2.5">
                  <span className="text-[10px] uppercase text-muted-foreground block">Executions</span>
                  <span className="font-mono font-bold text-sm">{detail.execution_stats.total}</span>
                </div>
                <div className="rounded-lg border border-border p-2.5">
                  <span className="text-[10px] uppercase text-muted-foreground block">Completed</span>
                  <span className="font-mono font-bold text-sm text-emerald-600">
                    {detail.execution_stats.completed}
                  </span>
                </div>
                <div className="rounded-lg border border-border p-2.5">
                  <span className="text-[10px] uppercase text-muted-foreground block">Failed</span>
                  <span className="font-mono font-bold text-sm text-rose-600">
                    {detail.execution_stats.failed}
                  </span>
                </div>
                <div className="rounded-lg border border-border p-2.5">
                  <span className="text-[10px] uppercase text-muted-foreground block">Versions</span>
                  <span className="font-mono font-bold text-sm">{detail.versions.length}</span>
                </div>
              </div>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>

      <LifecycleConfirmationDialog
        open={impactDialogOpen}
        onOpenChange={setImpactDialogOpen}
        impact={lifecycleImpact}
        busy={lifecycleBusy}
        onConfirm={handleConfirmLifecycleChange}
      />
    </PanelLayout>
  );
};

export default AdminAgentsDirectoryPage;

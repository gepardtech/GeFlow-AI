import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  Clock,
  Cpu,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Terminal,
  Wrench,
} from "lucide-react";
import PanelLayout from "@/components/PanelLayout";
import { ADMIN_IDENTITY, ADMIN_NAV } from "@/lib/panelNav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AgentOverviewMetrics,
  ManagedAgentSummary,
  adminAgentApi,
  formatAgentTimestamp,
} from "@/lib/adminAgentService";
import {
  AgentPageHeader,
  AgentPanelError,
  AgentPanelLoading,
  AgentStatusBadge,
  ReadOnlyPermissionNotice,
  useAdminAgentPermissions,
} from "@/components/agents/AgentManagementUi";

export const AdminAgentOverviewPage: React.FC = () => {
  const { role } = useAdminAgentPermissions();
  const [range, setRange] = useState<string>("30d");
  const [categoryId, setCategoryId] = useState<string>("all");
  const [agentId, setAgentId] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [businessId, setBusinessId] = useState<string>("");

  const [overview, setOverview] = useState<AgentOverviewMetrics | null>(null);
  const [agentOptions, setAgentOptions] = useState<ManagedAgentSummary[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [ovRes, listRes] = await Promise.all([
        adminAgentApi.getOverview({
          range,
          category_id: categoryId,
          agent_id: agentId,
          status: statusFilter,
          business_id: businessId.trim() || undefined,
        }),
        adminAgentApi.listAgents(),
      ]);
      setOverview(ovRes.overview);
      setAgentOptions(listRes.agents);
    } catch (err: any) {
      setError(err?.message || "Failed to fetch AI Agent overview metrics.");
    } finally {
      setLoading(false);
    }
  }, [range, categoryId, agentId, statusFilter, businessId]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const counts = overview?.agent_counts;
  const execs = overview?.execution_metrics;

  return (
    <PanelLayout navItems={ADMIN_NAV} {...ADMIN_IDENTITY} isAdmin>
      <div className="space-y-6">
        <AgentPageHeader
          title="AI Agent Management Overview"
          description="Monitor live operational readiness, registry status, execution reliability, and governance activity across all 29 specialized business AI agents."
          role={role}
          actions={
            <>
              <Button variant="outline" size="sm" asChild className="gap-1.5">
                <Link to="/admin/agents/directory">
                  <Bot className="h-3.5 w-3.5" /> All 29 Agents
                </Link>
              </Button>
              <Button variant="outline" size="sm" asChild className="gap-1.5">
                <Link to="/admin/agents/configuration">
                  <Sliders className="h-3.5 w-3.5" /> Config & Mappings
                </Link>
              </Button>
              <Button variant="outline" size="sm" onClick={loadOverview} disabled={loading} className="gap-1.5">
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
              </Button>
            </>
          }
        />

        <ReadOnlyPermissionNotice role={role} />

        {/* Filter Controls */}
        <div className="rounded-xl border border-border bg-card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div>
            <label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1">
              Date Range
            </label>
            <Select value={range} onValueChange={setRange}>
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="today">Today (24h)</SelectItem>
                <SelectItem value="7d">Last 7 Days</SelectItem>
                <SelectItem value="30d">Last 30 Days</SelectItem>
                <SelectItem value="90d">Last 90 Days</SelectItem>
                <SelectItem value="all">All Time</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div>
            <label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1">
              Category
            </label>
            <Select value={categoryId} onValueChange={setCategoryId}>
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Categories</SelectItem>
                {agentOptions.map((a) => (
                  <SelectItem key={a.primary_category_id} value={a.primary_category_id}>
                    {a.primary_category_id} · {a.category_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div>
            <label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1">
              Agent
            </label>
            <Select value={agentId} onValueChange={setAgentId}>
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Business Agents</SelectItem>
                {agentOptions.map((a) => (
                  <SelectItem key={a.agent_id} value={a.agent_id}>
                    {a.agent_id} · {a.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div>
            <label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1">
              Operational Status
            </label>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Statuses</SelectItem>
                <SelectItem value="operational">Operational Only</SelectItem>
                <SelectItem value="attention_required">Attention Required</SelectItem>
                <SelectItem value="inactive">Inactive / Deactivated</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div>
            <label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground block mb-1">
              Business / Organization ID
            </label>
            <Input
              value={businessId}
              onChange={(e) => setBusinessId(e.target.value)}
              placeholder="Optional business UUID..."
              className="h-9 text-xs"
            />
          </div>
        </div>

        {loading && !overview ? <AgentPanelLoading /> : null}
        {error ? <AgentPanelError message={error} onRetry={loadOverview} /> : null}

        {overview && counts && execs ? (
          <>
            {/* KPI Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-xl border border-border bg-card p-4 space-y-2">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-semibold uppercase tracking-wider">Registered Business Agents</span>
                  <Bot className="h-4 w-4 text-sky-500" />
                </div>
                <p className="text-2xl font-bold font-mono tabular-nums text-foreground">
                  {counts.total_business_agents}
                </p>
                <p className="text-xs text-muted-foreground">
                  {counts.registry_active_agents} / {counts.total_business_agents} active in registry ·{" "}
                  {counts.operational_referral_agents} operational referral agents tracked separately
                </p>
              </div>

              <div className="rounded-xl border border-border bg-card p-4 space-y-2">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-semibold uppercase tracking-wider">Operational Runtime Ready</span>
                  <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                </div>
                <p className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {counts.operational_ready_agents} / {counts.total_business_agents}
                </p>
                <p className="text-xs text-muted-foreground">
                  {counts.incomplete_implementations} incomplete specialized runtimes · {counts.inactive_agents} deactivated
                </p>
              </div>

              <div className="rounded-xl border border-border bg-card p-4 space-y-2">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-semibold uppercase tracking-wider">Executions & Success Rate</span>
                  <Activity className="h-4 w-4 text-indigo-500" />
                </div>
                <p className="text-2xl font-bold font-mono tabular-nums text-foreground">
                  {execs.success_rate_pct !== null ? `${execs.success_rate_pct}%` : "No terminal runs"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {execs.success_rate_numerator} completed / {execs.success_rate_denominator} terminal (
                  {execs.total_executions} total · {execs.failed_executions} failed · {execs.rejected_executions} rejected)
                </p>
              </div>

              <div className="rounded-xl border border-border bg-card p-4 space-y-2">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-semibold uppercase tracking-wider">Latency & Attention Queue</span>
                  <Clock className="h-4 w-4 text-amber-500" />
                </div>
                <p className="text-2xl font-bold font-mono tabular-nums text-foreground">
                  {execs.avg_duration_ms} ms
                </p>
                <p className="text-xs text-muted-foreground">
                  {counts.requiring_attention} agents requiring attention · {execs.failed_tool_invocations} /{" "}
                  {execs.total_tool_invocations} failed tool calls
                </p>
              </div>
            </div>

            {/* Secondary Governance Panels */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Attention Required Agents */}
              <div className="rounded-xl border border-border bg-card overflow-hidden flex flex-col">
                <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-amber-500" />
                    <h2 className="text-sm font-semibold text-foreground">
                      Agents Requiring Attention ({overview.attention_agents.length})
                    </h2>
                  </div>
                  <Link
                    to="/admin/agents/directory?operational_status=attention_required"
                    className="text-xs text-sky-600 dark:text-sky-400 hover:underline inline-flex items-center gap-1"
                  >
                    Inspect All <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>

                {overview.attention_agents.length === 0 ? (
                  <div className="p-6 text-center text-xs text-muted-foreground">
                    All filtered agents are healthy and operationally ready.
                  </div>
                ) : (
                  <div className="divide-y divide-border max-h-96 overflow-y-auto">
                    {overview.attention_agents.slice(0, 10).map((item) => (
                      <div key={item.agent_id} className="px-4 py-3 flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-bold text-foreground">{item.agent_id}</span>
                            <span className="text-xs font-medium text-foreground">{item.name}</span>
                            <AgentStatusBadge status={item.operational_status} kind="operational" />
                          </div>
                          <p className="text-[11px] text-muted-foreground">{item.category_name}</p>
                          <p className="text-xs text-amber-700 dark:text-amber-300">
                            {item.reasons.join(" · ")}
                          </p>
                        </div>
                        <Button variant="outline" size="sm" asChild className="shrink-0 text-xs h-7">
                          <Link to={`/admin/agents/directory?agentId=${item.agent_id}`}>Inspect</Link>
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Recent Execution & Audit Activity */}
              <div className="rounded-xl border border-border bg-card overflow-hidden flex flex-col">
                <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Terminal className="h-4 w-4 text-sky-500" />
                    <h2 className="text-sm font-semibold text-foreground">Recent Activity Stream</h2>
                  </div>
                  <Link
                    to="/admin/agents/executions"
                    className="text-xs text-sky-600 dark:text-sky-400 hover:underline inline-flex items-center gap-1"
                  >
                    Executions & Audit <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>

                {overview.recent_activity.length === 0 ? (
                  <div className="p-6 text-center text-xs text-muted-foreground">
                    No executions or agent governance events recorded in this reporting window.
                  </div>
                ) : (
                  <div className="divide-y divide-border max-h-96 overflow-y-auto">
                    {overview.recent_activity.map((ev) => (
                      <div key={`${ev.source}-${ev.id}`} className="px-4 py-3 flex items-start justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-muted text-[10px] font-mono uppercase">
                              {ev.source}
                            </span>
                            <span className="font-mono text-xs font-semibold text-foreground">{ev.agent_id}</span>
                            <span className="text-xs font-medium text-foreground">{ev.action}</span>
                            <AgentStatusBadge status={ev.status} kind="audit" />
                          </div>
                          <p className="text-xs text-muted-foreground truncate">{ev.detail}</p>
                        </div>
                        <span className="text-[11px] font-mono text-muted-foreground whitespace-nowrap shrink-0">
                          {formatAgentTimestamp(ev.timestamp)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Quick Navigation Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Link
                to="/admin/agents/directory"
                className="rounded-xl border border-border bg-card p-4 hover:border-sky-500/40 transition-colors flex items-start gap-3"
              >
                <Cpu className="h-5 w-5 text-sky-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-foreground">All Agents & Pre-Activation Gates</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Inspect capabilities, permitted tools, validation checks, and activate or deactivate agents safely.
                  </p>
                </div>
              </Link>
              <Link
                to="/admin/agents/configuration"
                className="rounded-xl border border-border bg-card p-4 hover:border-sky-500/40 transition-colors flex items-start gap-3"
              >
                <Wrench className="h-5 w-5 text-indigo-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-foreground">Config, Versions & 1:1 Mappings</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Govern behavior schemas, compare versions, execute safe rollbacks, and manage category mappings.
                  </p>
                </div>
              </Link>
              <Link
                to="/admin/agents/executions"
                className="rounded-xl border border-border bg-card p-4 hover:border-sky-500/40 transition-colors flex items-start gap-3"
              >
                <ShieldCheck className="h-5 w-5 text-emerald-500 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-foreground">Executions, Org Access & Audit</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Investigate failures, configure per-organization overrides, and verify tamper-evident audit hashes.
                  </p>
                </div>
              </Link>
            </div>
          </>
        ) : null}
      </div>
    </PanelLayout>
  );
};

export default AdminAgentOverviewPage;

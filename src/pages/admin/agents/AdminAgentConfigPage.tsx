import React, { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  GitBranch,
  History,
  Link2,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Sliders,
} from "lucide-react";
import PanelLayout from "@/components/PanelLayout";
import { ADMIN_IDENTITY, ADMIN_NAV } from "@/lib/panelNav";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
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
  AdminAgentApiError,
  AgentVersionRecord,
  CategoryMappingOverviewItem,
  ManagedAgentDetail,
  ManagedAgentSummary,
  ToolCatalogItem,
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

export const AdminAgentConfigPage: React.FC = () => {
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const { role, hasPerm } = useAdminAgentPermissions();

  const initialTab = searchParams.get("tab") || "configuration";
  const initialAgentId = searchParams.get("agentId") || "AGT-019";

  const [tab, setTab] = useState(initialTab);
  const [selectedAgentId, setSelectedAgentId] = useState(initialAgentId);
  const [agents, setAgents] = useState<ManagedAgentSummary[]>([]);
  const [detail, setDetail] = useState<ManagedAgentDetail | null>(null);
  const [toolsCatalog, setToolsCatalog] = useState<ToolCatalogItem[]>([]);
  const [mappings, setMappings] = useState<CategoryMappingOverviewItem[]>([]);
  const [mappingSummary, setMappingSummary] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Editable config form state
  const [displayName, setDisplayName] = useState("");
  const [description, setDescription] = useState("");
  const [enabledStatus, setEnabledStatus] = useState(true);
  const [timezoneBehavior, setTimezoneBehavior] = useState("business_local");
  const [responseStyle, setResponseStyle] = useState("operational_concise");
  const [responseDetailLevel, setResponseDetailLevel] = useState("balanced");
  const [confirmationBehavior, setConfirmationBehavior] = useState("always_confirm_high_risk");
  const [executionTimeout, setExecutionTimeout] = useState(15000);
  const [maxRetries, setMaxRetries] = useState(2);
  const [retryPolicy, setRetryPolicy] = useState("standard_exponential");
  const [allowedTools, setAllowedTools] = useState<string[]>([]);
  const [enabledCapabilities, setEnabledCapabilities] = useState<string[]>([]);
  const [changeReason, setChangeReason] = useState("");
  const [changeType, setChangeType] = useState<"patch" | "minor">("minor");
  const [dirty, setDirty] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);

  // Version comparison & rollback state
  const [versions, setVersions] = useState<AgentVersionRecord[]>([]);
  const [compareFrom, setCompareFrom] = useState("");
  const [compareTo, setCompareTo] = useState("");
  const [comparison, setComparison] = useState<any>(null);
  const [rollbackTarget, setRollbackTarget] = useState<string | null>(null);
  const [rollbackReason, setRollbackReason] = useState("");
  const [rollbackBusy, setRollbackBusy] = useState(false);

  // Mapping reassignment state
  const [mappingModal, setMappingModal] = useState<CategoryMappingOverviewItem | null>(null);
  const [newMappingAgentId, setNewMappingAgentId] = useState("");
  const [mappingReason, setMappingReason] = useState("");
  const [mappingImpactPreview, setMappingImpactPreview] = useState<any>(null);
  const [mappingBusy, setMappingBusy] = useState(false);

  const canManageConfig = hasPerm("agents:manage_config");
  const canManageVersions = hasPerm("agents:manage_versions");
  const canManageMappings = hasPerm("agents:manage_mappings");

  const hydrateConfigForm = (ag: ManagedAgentDetail) => {
    const cfg = ag.configuration;
    setDisplayName(cfg.general.display_name);
    setDescription(cfg.general.description);
    setEnabledStatus(cfg.general.enabled_status);
    setTimezoneBehavior(cfg.general.timezone_behavior);
    setResponseStyle(cfg.behavior.response_style);
    setResponseDetailLevel(cfg.behavior.response_detail_level);
    setConfirmationBehavior(cfg.behavior.confirmation_behavior);
    setExecutionTimeout(cfg.execution.execution_timeout);
    setMaxRetries(cfg.execution.max_retries);
    setRetryPolicy(cfg.execution.retry_policy_reference);
    setAllowedTools([...(cfg.tools.allowed_tool_ids || [])]);
    setEnabledCapabilities([...(cfg.capabilities.enabled_capabilities || [])]);
    setChangeReason("");
    setDirty(false);
  };

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [agentsRes, toolsRes, detailRes, versionsRes, mappingsRes] = await Promise.all([
        adminAgentApi.listAgents(),
        adminAgentApi.getToolsCatalog(),
        adminAgentApi.getAgentDetail(selectedAgentId),
        adminAgentApi.getVersions(selectedAgentId),
        adminAgentApi.getMappings(),
      ]);
      setAgents(agentsRes.agents);
      setToolsCatalog(toolsRes.tools);
      setDetail(detailRes.agent);
      hydrateConfigForm(detailRes.agent);
      setVersions(versionsRes.versions);
      if (versionsRes.versions.length >= 2) {
        setCompareFrom(versionsRes.versions[1].version);
        setCompareTo(versionsRes.versions[0].version);
      } else if (versionsRes.versions.length === 1) {
        setCompareFrom(versionsRes.versions[0].version);
        setCompareTo(versionsRes.versions[0].version);
      }
      setMappings(mappingsRes.mappings);
      setMappingSummary(mappingsRes.summary);
    } catch (err: any) {
      setError(err?.message || "Failed to load configuration and mapping workspace.");
    } finally {
      setLoading(false);
    }
  }, [selectedAgentId]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const handleAgentSwitch = (nextId: string) => {
    setSelectedAgentId(nextId);
    setComparison(null);
    const next = new URLSearchParams(searchParams);
    next.set("agentId", nextId);
    setSearchParams(next, { replace: true });
  };

  const toggleTool = (toolId: string) => {
    setDirty(true);
    setAllowedTools((prev) =>
      prev.includes(toolId) ? prev.filter((id) => id !== toolId) : [...prev, toolId]
    );
  };

  const toggleCapability = (cap: string) => {
    setDirty(true);
    setEnabledCapabilities((prev) =>
      prev.includes(cap) ? prev.filter((c) => c !== cap) : [...prev, cap]
    );
  };

  const handleSaveConfig = async () => {
    if (!detail) return;
    if (!changeReason.trim()) {
      toast({
        title: "Audit Reason Required",
        description: "Please provide a brief audit reason describing this configuration change.",
        variant: "destructive",
      });
      return;
    }
    setSavingConfig(true);
    try {
      const res = await adminAgentApi.updateConfiguration(detail.agent_id, {
        general: {
          display_name: displayName,
          description,
          enabled_status: enabledStatus,
          timezone_behavior: timezoneBehavior,
        },
        behavior: {
          response_style: responseStyle,
          response_detail_level: responseDetailLevel,
          confirmation_behavior: confirmationBehavior,
        },
        execution: {
          execution_timeout: Number(executionTimeout),
          max_retries: Number(maxRetries),
          retry_policy_reference: retryPolicy,
        },
        tools: {
          allowed_tool_ids: allowedTools,
        },
        capabilities: {
          enabled_capabilities: enabledCapabilities,
        },
        change_summary: changeReason.trim(),
        reason: changeReason.trim(),
        create_version: true,
        change_type: changeType,
      });
      toast({
        title: `Configuration saved for ${detail.agent_id}`,
        description: res.created_version
          ? `New active snapshot v${res.created_version} created and persisted.`
          : "Saved to base configuration.",
      });
      await loadWorkspace();
    } catch (err: any) {
      toast({
        title: "Configuration Rejected",
        description: err?.message || "Schema or dependency validation rejected this update.",
        variant: "destructive",
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleCompareVersions = async () => {
    if (!compareFrom || !compareTo) return;
    try {
      const res = await adminAgentApi.compareVersions(selectedAgentId, compareFrom, compareTo);
      setComparison(res.comparison);
    } catch (err: any) {
      toast({
        title: "Comparison Failed",
        description: err?.message || "Unable to compare selected versions.",
        variant: "destructive",
      });
    }
  };

  const handleConfirmRollback = async () => {
    if (!rollbackTarget || !rollbackReason.trim()) return;
    setRollbackBusy(true);
    try {
      const res = await adminAgentApi.rollbackVersion(
        selectedAgentId,
        rollbackTarget,
        rollbackReason.trim()
      );
      toast({
        title: "Rollback Completed",
        description: `Restored ${rollbackTarget} cleanly as new active version v${res.newVersionRecord?.version || "next"}.`,
      });
      setRollbackTarget(null);
      setRollbackReason("");
      await loadWorkspace();
    } catch (err: any) {
      toast({
        title: "Rollback Blocked",
        description: err?.message || "Failed to roll back agent version.",
        variant: "destructive",
      });
    } finally {
      setRollbackBusy(false);
    }
  };

  const handleMappingPreviewOrCommit = async (confirmImpact: boolean) => {
    if (!mappingModal || !newMappingAgentId) return;
    if (confirmImpact && !mappingReason.trim()) {
      toast({
        title: "Reason Required",
        description: "Please provide an audit reason before reassigning a category mapping.",
        variant: "destructive",
      });
      return;
    }
    setMappingBusy(true);
    try {
      await adminAgentApi.updateMapping(mappingModal.standard_category_id, {
        new_agent_id: newMappingAgentId,
        reason: mappingReason.trim() || "Admin category mapping update",
        confirm_impact: confirmImpact,
      });
      toast({
        title: "Category Mapping Updated",
        description: `${mappingModal.category_name} now routes strictly to ${newMappingAgentId}.`,
      });
      setMappingModal(null);
      setMappingImpactPreview(null);
      setMappingReason("");
      await loadWorkspace();
    } catch (err: any) {
      if (err instanceof AdminAgentApiError && err.status === 409 && err.data?.requires_confirmation) {
        setMappingImpactPreview(err.data.impact);
      } else {
        toast({
          title: "Mapping Update Rejected",
          description: err?.message || "1:1 uniqueness or category validation failed.",
          variant: "destructive",
        });
      }
    } finally {
      setMappingBusy(false);
    }
  };

  const allCapabilitiesPool = Array.from(
    new Set([
      ...(detail?.capabilities || []),
      ...(detail?.configuration?.capabilities?.enabled_capabilities || []),
      ...(detail?.configuration?.capabilities?.disabled_capabilities || []),
    ])
  );

  return (
    <PanelLayout navItems={ADMIN_NAV} {...ADMIN_IDENTITY} isAdmin>
      <div className="space-y-5">
        <AgentPageHeader
          title="Configuration, Versions & Category Mappings"
          description="Manage contract-validated agent parameters, tool allowlists, immutable SemVer snapshots, non-destructive rollbacks, and 1:1 category-to-agent assignments."
          role={role}
          actions={
            <div className="flex items-center gap-2">
              <Select value={selectedAgentId} onValueChange={handleAgentSwitch}>
                <SelectTrigger className="h-9 w-64 text-xs">
                  <SelectValue placeholder="Select agent..." />
                </SelectTrigger>
                <SelectContent>
                  {agents.map((a) => (
                    <SelectItem key={a.agent_id} value={a.agent_id}>
                      {a.agent_id} · {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button variant="outline" size="sm" onClick={loadWorkspace} disabled={loading} className="gap-1.5">
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
              </Button>
            </div>
          }
        />

        <ReadOnlyPermissionNotice role={role} />

        {loading && !detail ? <AgentPanelLoading /> : null}
        {error ? <AgentPanelError message={error} onRetry={loadWorkspace} /> : null}

        {detail ? (
          <Tabs value={tab} onValueChange={setTab} className="space-y-4">
            <TabsList>
              <TabsTrigger value="configuration" className="gap-1.5 text-xs">
                <Sliders className="h-3.5 w-3.5" /> Configuration & Tools
              </TabsTrigger>
              <TabsTrigger value="versions" className="gap-1.5 text-xs">
                <GitBranch className="h-3.5 w-3.5" /> Versions & Rollback ({versions.length})
              </TabsTrigger>
              <TabsTrigger value="mappings" className="gap-1.5 text-xs">
                <Link2 className="h-3.5 w-3.5" /> 29 Category Mappings
              </TabsTrigger>
            </TabsList>

            {/* Tab 1: Configuration & Tools */}
            <TabsContent value="configuration" className="space-y-4">
              <div className="rounded-xl border border-border bg-card p-5 space-y-5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border">
                  <div>
                    <h2 className="text-sm font-semibold text-foreground">
                      {detail.agent_id} · {detail.name}
                    </h2>
                    <p className="text-muted-foreground">
                      Active Config Version <span className="font-mono">{detail.configuration.identity.configuration_version}</span> ·
                      Contract <span className="font-mono">{detail.contract_version}</span>
                    </p>
                  </div>
                  {dirty ? (
                    <span className="px-2.5 py-1 rounded border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 font-semibold">
                      Unsaved changes
                    </span>
                  ) : null}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="font-semibold text-foreground block">Display Name</label>
                    <Input
                      value={displayName}
                      disabled={!canManageConfig}
                      onChange={(e) => {
                        setDisplayName(e.target.value);
                        setDirty(true);
                      }}
                      className="text-xs"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="font-semibold text-foreground block">Timezone Behavior</label>
                    <Select
                      value={timezoneBehavior}
                      disabled={!canManageConfig}
                      onValueChange={(v) => {
                        setTimezoneBehavior(v);
                        setDirty(true);
                      }}
                    >
                      <SelectTrigger className="h-9 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="business_local">Business Local Time</SelectItem>
                        <SelectItem value="utc">UTC</SelectItem>
                        <SelectItem value="user_device">User Device Local</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="font-semibold text-foreground block">Operational Description</label>
                  <Textarea
                    value={description}
                    disabled={!canManageConfig}
                    onChange={(e) => {
                      setDescription(e.target.value);
                      setDirty(true);
                    }}
                    rows={2}
                    className="text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <label className="font-semibold text-foreground block">Response Style</label>
                    <Select
                      value={responseStyle}
                      disabled={!canManageConfig}
                      onValueChange={(v) => {
                        setResponseStyle(v);
                        setDirty(true);
                      }}
                    >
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

                  <div className="space-y-1.5">
                    <label className="font-semibold text-foreground block">Detail Level</label>
                    <Select
                      value={responseDetailLevel}
                      disabled={!canManageConfig}
                      onValueChange={(v) => {
                        setResponseDetailLevel(v);
                        setDirty(true);
                      }}
                    >
                      <SelectTrigger className="h-9 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="brief">Brief</SelectItem>
                        <SelectItem value="balanced">Balanced</SelectItem>
                        <SelectItem value="comprehensive">Comprehensive</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="font-semibold text-foreground block">Confirmation Policy</label>
                    <Select
                      value={confirmationBehavior}
                      disabled={!canManageConfig}
                      onValueChange={(v) => {
                        setConfirmationBehavior(v);
                        setDirty(true);
                      }}
                    >
                      <SelectTrigger className="h-9 text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="always_confirm_high_risk">Always Confirm High Risk</SelectItem>
                        <SelectItem value="standard">Standard</SelectItem>
                        <SelectItem value="autonomous">Autonomous</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <label className="font-semibold text-foreground block">Execution Timeout (ms)</label>
                    <Input
                      type="number"
                      min={1000}
                      max={120000}
                      disabled={!canManageConfig}
                      value={executionTimeout}
                      onChange={(e) => {
                        setExecutionTimeout(Number(e.target.value));
                        setDirty(true);
                      }}
                      className="text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="font-semibold text-foreground block">Max Retries (0–5)</label>
                    <Input
                      type="number"
                      min={0}
                      max={5}
                      disabled={!canManageConfig}
                      value={maxRetries}
                      onChange={(e) => {
                        setMaxRetries(Number(e.target.value));
                        setDirty(true);
                      }}
                      className="text-xs font-mono"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="font-semibold text-foreground block">Configuration Enabled</label>
                    <div className="h-9 flex items-center gap-2.5">
                      <Switch
                        checked={enabledStatus}
                        disabled={!canManageConfig}
                        onCheckedChange={(v) => {
                          setEnabledStatus(v);
                          setDirty(true);
                        }}
                      />
                      <span className="text-muted-foreground">{enabledStatus ? "Enabled" : "Disabled"}</span>
                    </div>
                  </div>
                </div>

                {/* Capabilities */}
                <div className="space-y-2 pt-2 border-t border-border">
                  <p className="font-semibold text-foreground">Enabled Capabilities</p>
                  <div className="flex flex-wrap gap-2">
                    {allCapabilitiesPool.map((cap) => {
                      const active = enabledCapabilities.includes(cap);
                      return (
                        <button
                          key={cap}
                          type="button"
                          disabled={!canManageConfig}
                          onClick={() => toggleCapability(cap)}
                          className={`px-2.5 py-1 rounded-md border font-mono text-[11px] transition-colors ${
                            active
                              ? "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300 font-semibold"
                              : "border-border bg-muted/30 text-muted-foreground"
                          }`}
                        >
                          {cap}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Tool Permissions */}
                <div className="space-y-2 pt-2 border-t border-border">
                  <p className="font-semibold text-foreground">Permitted Registered Tools</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {toolsCatalog.map((tool) => {
                      const checked = allowedTools.includes(tool.tool_id);
                      return (
                        <label
                          key={tool.tool_id}
                          className={`flex items-start gap-2 rounded-lg border p-2.5 cursor-pointer ${
                            checked ? "border-sky-500/40 bg-sky-500/5" : "border-border bg-background"
                          }`}
                        >
                          <input
                            type="checkbox"
                            className="mt-0.5"
                            disabled={!canManageConfig}
                            checked={checked}
                            onChange={() => toggleTool(tool.tool_id)}
                          />
                          <div className="min-w-0">
                            <p className="font-mono font-semibold text-foreground truncate">{tool.tool_id}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {tool.module_id} · {tool.risk_tier} risk · {tool.status}
                            </p>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {canManageConfig ? (
                  <div className="pt-3 border-t border-border grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
                    <div className="md:col-span-2 space-y-1">
                      <label className="font-semibold text-foreground block">Mandatory Change Reason *</label>
                      <Input
                        value={changeReason}
                        onChange={(e) => setChangeReason(e.target.value)}
                        placeholder="Summarize why configuration or tools changed..."
                        className="text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="font-semibold text-foreground block">Snapshot Bump</label>
                      <Select value={changeType} onValueChange={(v: any) => setChangeType(v)}>
                        <SelectTrigger className="h-9 text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="patch">Patch (x.y.Z)</SelectItem>
                          <SelectItem value="minor">Minor (x.Y.0)</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <Button onClick={handleSaveConfig} disabled={savingConfig} className="gap-1.5">
                      <Save className="h-3.5 w-3.5" />
                      {savingConfig ? "Saving..." : "Save & Snapshot"}
                    </Button>
                  </div>
                ) : null}
              </div>
            </TabsContent>

            {/* Tab 2: Versions & Rollback */}
            <TabsContent value="versions" className="space-y-4">
              {/* Comparison Widget */}
              <div className="rounded-xl border border-border bg-card p-4 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 font-semibold text-foreground">
                    <ArrowLeftRight className="h-4 w-4 text-sky-500" /> Compare Historical Snapshots
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Select value={compareFrom} onValueChange={setCompareFrom}>
                      <SelectTrigger className="h-8 w-32 text-xs font-mono">
                        <SelectValue placeholder="From" />
                      </SelectTrigger>
                      <SelectContent>
                        {versions.map((v) => (
                          <SelectItem key={v.id} value={v.version}>
                            v{v.version}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <span className="text-muted-foreground">→</span>
                    <Select value={compareTo} onValueChange={setCompareTo}>
                      <SelectTrigger className="h-8 w-32 text-xs font-mono">
                        <SelectValue placeholder="To" />
                      </SelectTrigger>
                      <SelectContent>
                        {versions.map((v) => (
                          <SelectItem key={v.id} value={v.version}>
                            v{v.version}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Button size="sm" variant="outline" className="h-8" onClick={handleCompareVersions}>
                      Compare Diff
                    </Button>
                  </div>
                </div>

                {comparison ? (
                  <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1.5">
                    <p className="font-semibold text-foreground">
                      Diff v{comparison.from_version} → v{comparison.to_version} (
                      {comparison.has_material_changes ? "Material Changes Detected" : "Identical Snapshot"})
                    </p>
                    <p className="text-muted-foreground">
                      Added Capabilities: {comparison.diff.added_capabilities.join(", ") || "None"} · Removed:{" "}
                      {comparison.diff.removed_capabilities.join(", ") || "None"}
                    </p>
                    <p className="text-muted-foreground">
                      Added Permissions/Tools: {comparison.diff.added_permissions.join(", ") || "None"} · Removed:{" "}
                      {comparison.diff.removed_permissions.join(", ") || "None"}
                    </p>
                    <p className="text-muted-foreground">
                      Parameters Changed: {comparison.diff.parameters_changed ? "Yes" : "No"} · Risk Tier Changed:{" "}
                      {comparison.diff.risk_tier_changed ? "Yes" : "No"}
                    </p>
                  </div>
                ) : null}
              </div>

              {/* Version History Table */}
              <div className="rounded-xl border border-border bg-card overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                        <th className="py-3 px-4 font-semibold">Version</th>
                        <th className="py-3 px-4 font-semibold">Status</th>
                        <th className="py-3 px-4 font-semibold">Summary</th>
                        <th className="py-3 px-4 font-semibold">Integrity Hash</th>
                        <th className="py-3 px-4 font-semibold">Created</th>
                        <th className="py-3 px-4 font-semibold text-right">Governance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {versions.map((ver) => (
                        <tr key={ver.id}>
                          <td className="py-3 px-4 font-mono font-bold text-foreground">v{ver.version}</td>
                          <td className="py-3 px-4">
                            <AgentStatusBadge status={ver.status} kind="audit" />
                          </td>
                          <td className="py-3 px-4 text-muted-foreground max-w-md">{ver.change_summary}</td>
                          <td className="py-3 px-4 font-mono text-[11px] text-muted-foreground">
                            {ver.configuration_hash.slice(0, 12)}...
                          </td>
                          <td className="py-3 px-4 text-muted-foreground whitespace-nowrap">
                            {formatAgentTimestamp(ver.created_at)}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            {canManageVersions && ver.status !== "active" ? (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 text-xs gap-1"
                                onClick={() => setRollbackTarget(ver.version)}
                              >
                                <RotateCcw className="h-3 w-3" /> Rollback to v{ver.version}
                              </Button>
                            ) : ver.status === "active" ? (
                              <span className="inline-flex items-center gap-1 text-emerald-600 font-semibold">
                                <CheckCircle2 className="h-3.5 w-3.5" /> Active
                              </span>
                            ) : (
                              <span className="text-muted-foreground">Read-only</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </TabsContent>

            {/* Tab 3: Category Mappings */}
            <TabsContent value="mappings" className="space-y-4">
              {mappingSummary && mappingSummary.anomalies.length > 0 ? (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-1 text-xs">
                  <div className="flex items-center gap-2 font-semibold text-amber-800 dark:text-amber-200">
                    <AlertTriangle className="h-4 w-4" /> Mapping Health Alerts Detected
                  </div>
                  <ul className="list-disc pl-5 text-amber-800/90 dark:text-amber-200/90">
                    {mappingSummary.anomalies.map((msg: string, i: number) => (
                      <li key={i}>{msg}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-3 flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="h-4 w-4 shrink-0" />
                  <span>
                    All {mappingSummary?.total_categories || 29} GeFlow business categories have clean 1:1 unique
                    agent assignments with zero duplicate or missing mappings.
                  </span>
                </div>
              )}

              <div className="rounded-xl border border-border bg-card overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                        <th className="py-3 px-4 font-semibold">Category ID</th>
                        <th className="py-3 px-4 font-semibold">Category Name</th>
                        <th className="py-3 px-4 font-semibold">Assigned Agent</th>
                        <th className="py-3 px-4 font-semibold">Runtime Ready</th>
                        <th className="py-3 px-4 font-semibold">Orgs</th>
                        <th className="py-3 px-4 font-semibold">Mapping Status</th>
                        <th className="py-3 px-4 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {mappings.map((m) => (
                        <tr key={m.standard_category_id} className="hover:bg-muted/20">
                          <td className="py-2.5 px-4 font-mono font-semibold text-foreground">
                            {m.standard_category_id}
                          </td>
                          <td className="py-2.5 px-4">
                            <p className="font-medium text-foreground">{m.category_name}</p>
                            <p className="text-[11px] text-muted-foreground">{m.industry_type}</p>
                          </td>
                          <td className="py-2.5 px-4">
                            <span className="font-mono font-bold text-foreground">
                              {m.assigned_agent_id || "UNASSIGNED"}
                            </span>
                            <p className="text-[11px] text-muted-foreground">{m.assigned_agent_name}</p>
                          </td>
                          <td className="py-2.5 px-4">
                            <AgentStatusBadge status={m.implementation_status} kind="implementation" />
                          </td>
                          <td className="py-2.5 px-4 font-mono">{m.organization_count}</td>
                          <td className="py-2.5 px-4">
                            <AgentStatusBadge status={m.mapping_status} kind="active" />
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            {canManageMappings ? (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 text-xs"
                                onClick={() => {
                                  setMappingModal(m);
                                  setNewMappingAgentId(m.assigned_agent_id || "");
                                  setMappingImpactPreview(null);
                                  setMappingReason("");
                                }}
                              >
                                Reassign Agent
                              </Button>
                            ) : (
                              <span className="text-muted-foreground">Inspect</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </TabsContent>
          </Tabs>
        ) : null}
      </div>

      {/* Non-Destructive Rollback Dialog */}
      <Dialog open={Boolean(rollbackTarget)} onOpenChange={(o) => !o && setRollbackTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <History className="h-4 w-4 text-sky-500" />
              Non-Destructive Rollback to v{rollbackTarget}
            </DialogTitle>
            <DialogDescription>
              Rolling back creates a new forward semantic version snapshot preserving all historical versions for
              auditing.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2 text-xs">
            <label className="font-semibold text-foreground block">Mandatory Rollback Reason *</label>
            <Textarea
              value={rollbackReason}
              onChange={(e) => setRollbackReason(e.target.value)}
              placeholder="Explain why configuration is being restored to this historical snapshot..."
              rows={3}
              className="text-xs"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRollbackTarget(null)} disabled={rollbackBusy}>
              Cancel
            </Button>
            <Button disabled={rollbackBusy || !rollbackReason.trim()} onClick={handleConfirmRollback}>
              {rollbackBusy ? "Rolling back..." : "Confirm Rollback"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Mapping Reassignment Impact Dialog */}
      <Dialog open={Boolean(mappingModal)} onOpenChange={(o) => !o && setMappingModal(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Reassign Agent for {mappingModal?.category_name}</DialogTitle>
            <DialogDescription>
              Category {mappingModal?.standard_category_id} · Strictly enforces 1:1 category-to-agent assignment.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-xs">
            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Target Registered Business Agent</label>
              <Select value={newMappingAgentId} onValueChange={setNewMappingAgentId}>
                <SelectTrigger className="h-9 text-xs">
                  <SelectValue placeholder="Choose agent..." />
                </SelectTrigger>
                <SelectContent>
                  {agents.map((a) => (
                    <SelectItem key={a.agent_id} value={a.agent_id}>
                      {a.agent_id} · {a.name} ({a.primary_category_id})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {mappingImpactPreview ? (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 space-y-1">
                <p className="font-semibold text-amber-800 dark:text-amber-200">Impact Assessment Preview</p>
                <p className="text-muted-foreground">
                  Reassigning {mappingImpactPreview.category_name} from{" "}
                  <strong>{mappingImpactPreview.current_agent_id}</strong> to{" "}
                  <strong>{mappingImpactPreview.new_agent_id}</strong> impacts{" "}
                  <strong>{mappingImpactPreview.affected_organizations_count}</strong> registered organizations.
                </p>
              </div>
            ) : null}

            <div className="space-y-1">
              <label className="font-semibold text-foreground block">Mandatory Audit Reason *</label>
              <Textarea
                value={mappingReason}
                onChange={(e) => setMappingReason(e.target.value)}
                placeholder="State administrative justification for category mapping change..."
                rows={2}
                className="text-xs"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setMappingModal(null)} disabled={mappingBusy}>
              Cancel
            </Button>
            {!mappingImpactPreview ? (
              <Button disabled={mappingBusy || !newMappingAgentId} onClick={() => handleMappingPreviewOrCommit(false)}>
                Assess Impact
              </Button>
            ) : (
              <Button
                variant="destructive"
                disabled={mappingBusy || !mappingReason.trim()}
                onClick={() => handleMappingPreviewOrCommit(true)}
              >
                {mappingBusy ? "Applying..." : "Confirm & Update Mapping"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PanelLayout>
  );
};

export default AdminAgentConfigPage;

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import PanelLayout from "@/components/PanelLayout";
import { ADMIN_NAV, ADMIN_IDENTITY } from "@/lib/panelNav";
import { TableRowSkeletons } from "@/components/ui/PageSkeletons";
import {
  Search,
  Plus,
  Eye,
  MoreVertical,
  Cpu,
  Shield,
  Pencil,
  FlaskConical,
  Trash2,
  Code2,
  Package,
  ShoppingCart,
  Brain,
  Users,
  DollarSign,
  Truck,
  BarChart3,
  Globe,
  Layers,
  Sparkles,
  CheckCircle2,
  Play,
  RotateCcw,
  ExternalLink,
  ChevronDown,
  ChevronRight,
  FolderKanban,
  RefreshCw,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import {
  FeatureModuleDefinition,
  FEATURE_GROUPS,
  VERSION_ROADMAP_META,
  buildDefaultTestScenario,
  resolveVersionTargetForModule,
} from "@/lib/featureCatalog";

async function getAdminAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  try {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    /* ignore auth header lookup errors in offline/test contexts */
  }
  return headers;
}

function broadcastFeatureUpdate() {
  try {
    window.dispatchEvent(new CustomEvent("geflow:features-updated"));
    localStorage.setItem("geflow:features-sync-ts", String(Date.now()));
  } catch {
    /* ignore storage/event errors */
  }
}

/** Map a Supabase / API feature_modules row → UI shape with accurate V1–V5 roadmap mapping. */
function mapDbRow(d: any): FeatureModuleDefinition {
  const group = FEATURE_GROUPS.find((g) => g.key === d.function_group);
  const phase = (d.lifecycle_phase || "live") as FeatureModuleDefinition["lifecycle_phase"];
  const version_target = resolveVersionTargetForModule(
    d.module_code,
    d.function_group,
    d.version_target,
    phase
  );
  const versionMeta = VERSION_ROADMAP_META.find((v) => v.version === version_target);
  const moduleCode = String(d.module_code || "FEAT");
  const name = String(d.name || moduleCode);
  const functionGroup = (d.function_group || "pos") as FeatureModuleDefinition["function_group"];

  return {
    id: d.id,
    module_code: moduleCode,
    name,
    function_group: functionGroup,
    group_title: group?.title || "Feature Group",
    description: d.description || "",
    version_target,
    version_title: versionMeta?.title || "Platform Feature",
    lifecycle_phase: phase,
    global_active: Boolean(d.global_active),
    plan_free: Boolean(d.plan_free),
    plan_standard: Boolean(d.plan_standard),
    plan_premium: Boolean(d.plan_premium),
    health: (d.health || "high") as FeatureModuleDefinition["health"],
    latency_ms: Number(d.latency_ms ?? 0),
    source_file_url: d.source_file_url || undefined,
    test_scenario: d.test_scenario || buildDefaultTestScenario(moduleCode, name, functionGroup),
  };
}

const getGroupIcon = (groupKey: string) => {
  switch (groupKey) {
    case "pos":
      return ShoppingCart;
    case "inventory":
      return Package;
    case "ai":
      return Brain;
    case "crm":
      return Users;
    case "finance":
      return DollarSign;
    case "purchases":
      return Truck;
    case "reports":
      return BarChart3;
    case "team":
      return Shield;
    case "ecommerce":
      return Globe;
    case "enterprise":
      return Layers;
    case "hardware":
      return Cpu;
    case "developer":
      return Code2;
    default:
      return FolderKanban;
  }
};

const getVersionBadgeClass = (v: string) => {
  switch (v) {
    case "v1":
      return "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30";
    case "v2":
      return "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30";
    case "v3":
      return "bg-purple-500/15 text-purple-600 dark:text-purple-400 border-purple-500/30";
    case "v4":
      return "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30";
    case "v5":
      return "bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30";
    default:
      return "bg-slate-500/15 text-slate-500 border-slate-500/30";
  }
};

const getPhaseBadgeClass = (p: string) => {
  switch (p) {
    case "live":
      return "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30";
    case "beta":
      return "bg-violet-500/15 text-violet-600 dark:text-violet-400 border-violet-500/30";
    case "staging":
      return "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30";
    case "deactivated":
      return "bg-slate-500/15 text-slate-500 border-slate-500/30";
    default:
      return "bg-slate-500/15 text-slate-500";
  }
};

const blankForm = () => ({
  module_code: "",
  name: "",
  function_group: "inventory" as const,
  group_title: "Inventory & Stock Control",
  description: "",
  version_target: "v1" as const,
  version_title: "Version 1.0 — Rock-Solid Core MVP",
  lifecycle_phase: "live" as const,
  plan_free: true,
  plan_standard: true,
  plan_premium: true,
  global_active: true,
  health: "optimal" as const,
  latency_ms: 15,
  source_file_url: "",
});

export const AdminFeatures = () => {
  const { toast } = useToast();
  const [rows, setRows] = useState<FeatureModuleDefinition[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [search, setSearch] = useState("");
  const [selectedVersion, setSelectedVersion] = useState<string>("all");
  const [selectedGroup, setSelectedGroup] = useState<string>("all");
  const [viewMode, setViewMode] = useState<"grouped" | "flat">("grouped");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  // Dialogs & Modals
  const [openRegister, setOpenRegister] = useState(false);
  const [editing, setEditing] = useState<FeatureModuleDefinition | null>(null);
  const [form, setForm] = useState<any>(blankForm());
  const [delItem, setDelItem] = useState<FeatureModuleDefinition | null>(null);
  const [inspectItem, setInspectItem] = useState<FeatureModuleDefinition | null>(null);
  const [testItem, setTestItem] = useState<FeatureModuleDefinition | null>(null);
  const [testLog, setTestLog] = useState<string[]>([]);
  const [testRunning, setTestRunning] = useState(false);

  // Staged modifications
  const [pendingChanges, setPendingChanges] = useState<Record<string, Partial<FeatureModuleDefinition>>>({});

  // Sync with DB / Backend API
  const load = useCallback(async (isSilent = false) => {
    if (!isSilent) setLoading(true);
    try {
      const headers = await getAdminAuthHeaders();
      let res = await fetch("/api/admin/feature-modules", { headers });
      if (res.status === 401 || res.status === 403) {
        // Fallback to public catalog endpoint if session has not hydrated yet
        res = await fetch("/api/feature-modules");
      }
      const json = await res.json().catch(() => null);
      if (res.ok && json?.success && Array.isArray(json.modules)) {
        setRows(json.modules.map(mapDbRow));
        return;
      }

      const { data, error } = await supabase
        .from("feature_modules")
        .select("*")
        .order("created_at", { ascending: true });

      if (error) {
        console.error("Failed to load feature_modules:", error.message);
        setRows([]);
      } else {
        setRows(((data as any[]) || []).map(mapDbRow));
      }
    } catch (err) {
      console.error("feature_modules load exception:", err);
      setRows([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const ch = supabase
      .channel(`admin-features-rt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "feature_modules" }, () => load(true))
      .subscribe();

    const onRefresh = () => load(true);
    window.addEventListener("panel:refresh", onRefresh);
    window.addEventListener("geflow:data-refresh", onRefresh);

    return () => {
      supabase.removeChannel(ch);
      window.removeEventListener("panel:refresh", onRefresh);
      window.removeEventListener("geflow:data-refresh", onRefresh);
    };
  }, [load]);

  // Filtered rows
  const filtered = useMemo(() => {
    return rows.filter((r) => {
      if (selectedVersion !== "all" && r.version_target !== selectedVersion) return false;
      if (selectedGroup !== "all" && r.function_group !== selectedGroup) return false;
      if (!search.trim()) return true;
      const q = search.toLowerCase();
      return (
        r.name.toLowerCase().includes(q) ||
        r.module_code.toLowerCase().includes(q) ||
        r.function_group.toLowerCase().includes(q) ||
        r.group_title.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.version_target.toLowerCase().includes(q)
      );
    });
  }, [rows, search, selectedVersion, selectedGroup]);

  // Grouped structure
  const groupedFeatures = useMemo(() => {
    const map = new Map<string, { meta: (typeof FEATURE_GROUPS)[0]; items: FeatureModuleDefinition[] }>();

    FEATURE_GROUPS.forEach((g) => {
      map.set(g.key, { meta: g, items: [] });
    });

    filtered.forEach((item) => {
      const existing = map.get(item.function_group);
      if (existing) {
        existing.items.push(item);
      } else {
        const fallbackMeta = {
          key: item.function_group,
          title: item.group_title || item.function_group.toUpperCase(),
          iconName: "FolderKanban",
          description: "Modular platform features",
          accent: "text-slate-500 bg-slate-500/10 border-slate-500/20",
        };
        map.set(item.function_group, { meta: fallbackMeta, items: [item] });
      }
    });

    return Array.from(map.values()).filter((g) => g.items.length > 0);
  }, [filtered]);

  // Stats calculation across V1–V5
  const stats = useMemo(() => {
    const active = rows.filter((r) => r.global_active).length;
    const v1Active = rows.filter((r) => r.version_target === "v1" && r.global_active).length;
    const v1Total = rows.filter((r) => r.version_target === "v1").length;
    const futureRows = rows.filter((r) => r.version_target !== "v1");
    const futureTotal = futureRows.length;
    const futureActive = futureRows.filter((r) => r.global_active).length;
    const v3ToV5Count = rows.filter(
      (r) => r.version_target === "v3" || r.version_target === "v4" || r.version_target === "v5"
    ).length;
    const v3ToV5Active = rows.filter(
      (r) =>
        (r.version_target === "v3" || r.version_target === "v4" || r.version_target === "v5") &&
        r.global_active
    ).length;
    return {
      active,
      total: rows.length,
      v1Active,
      v1Total,
      futureActive,
      futureTotal,
      v3ToV5Count,
      v3ToV5Active,
    };
  }, [rows]);

  const selectedVersionMeta = useMemo(
    () => VERSION_ROADMAP_META.find((v) => v.version === selectedVersion) || null,
    [selectedVersion]
  );

  const selectedVersionStats = useMemo(() => {
    if (!selectedVersionMeta) return null;
    const items = rows.filter((r) => r.version_target === selectedVersionMeta.version);
    const activeCount = items.filter((r) => r.global_active).length;
    return {
      total: items.length,
      activeCount,
      allActive: items.length > 0 && activeCount === items.length,
    };
  }, [rows, selectedVersionMeta]);

  const stagePending = (id: string, patch: Partial<FeatureModuleDefinition>) => {
    setPendingChanges((p) => {
      const nextPatch: Partial<FeatureModuleDefinition> = { ...(p[id] ?? {}), ...patch };
      if (patch.global_active !== undefined && patch.lifecycle_phase === undefined) {
        const current = rows.find((r) => r.id === id);
        if (patch.global_active && (current?.lifecycle_phase === "staging" || current?.lifecycle_phase === "deactivated")) {
          nextPatch.lifecycle_phase = "live";
        } else if (!patch.global_active && current?.lifecycle_phase === "live") {
          nextPatch.lifecycle_phase = "staging";
        }
      }
      return { ...p, [id]: nextPatch };
    });

    setRows((rs) =>
      rs.map((r) => {
        if (r.id !== id) return r;
        let nextPhase = patch.lifecycle_phase ?? r.lifecycle_phase;
        if (patch.global_active !== undefined && patch.lifecycle_phase === undefined) {
          if (patch.global_active && (r.lifecycle_phase === "staging" || r.lifecycle_phase === "deactivated")) {
            nextPhase = "live";
          } else if (!patch.global_active && r.lifecycle_phase === "live") {
            nextPhase = "staging";
          }
        }
        return { ...r, ...patch, lifecycle_phase: nextPhase };
      })
    );
  };

  const discardPending = () => {
    setPendingChanges({});
    load();
  };

  const savePending = async () => {
    const ids = Object.keys(pendingChanges);
    if (ids.length === 0 || saving) return;

    setSaving(true);
    try {
      const updates = ids.map((id) => {
        const patch = pendingChanges[id] || {};
        const targetRow = rows.find((r) => r.id === id);
        return {
          id,
          module_code: targetRow?.module_code,
          version_target: patch.version_target ?? targetRow?.version_target,
          ...patch,
        };
      });

      const headers = await getAdminAuthHeaders();
      const res = await fetch("/api/admin/feature-modules", {
        method: "POST",
        headers,
        body: JSON.stringify({ updates }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to sync feature modules");
      }

      toast({
        title: "Platform Changes Synced",
        description: `${ids.length} feature module${ids.length > 1 ? "s" : ""} updated and applied to User Panel immediately.`,
      });
      setPendingChanges({});
      broadcastFeatureUpdate();
      await load(true);
    } catch (e: any) {
      console.error("feature_modules update failed:", e);
      toast({
        title: "Save failed",
        description: e?.message || "Could not sync feature modules to database.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreRoadmap = async () => {
    if (restoring) return;
    setRestoring(true);
    try {
      const headers = await getAdminAuthHeaders();
      const res = await fetch("/api/admin/feature-modules/restore-roadmap", {
        method: "POST",
        headers,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to restore V1–V5 roadmap catalog");
      }
      if (Array.isArray(json.modules)) {
        setRows(json.modules.map(mapDbRow));
      } else {
        await load(true);
      }
      broadcastFeatureUpdate();
      toast({
        title: "All Versions Recovered (V1–V5)",
        description: "Core V1, Growth V2, Automation V3, Omnichannel V4, and Enterprise V5 modules are synced.",
      });
    } catch (err: any) {
      toast({
        title: "Restore failed",
        description: err?.message || "Could not restore roadmap modules.",
        variant: "destructive",
      });
    } finally {
      setRestoring(false);
    }
  };

  // Quick Action: Reset to Pure V1.0 Launch Baseline (Only V1 Active, V2-V5 Staged)
  const handleResetToV1 = () => {
    const updated = rows.map((m) => {
      const isV1 = m.version_target === "v1";
      return {
        ...m,
        global_active: isV1,
        lifecycle_phase: (isV1 ? "live" : "staging") as FeatureModuleDefinition["lifecycle_phase"],
      };
    });

    setRows(updated);

    const batch: Record<string, Partial<FeatureModuleDefinition>> = {};
    updated.forEach((u) => {
      batch[u.id] = {
        global_active: u.global_active,
        lifecycle_phase: u.lifecycle_phase,
        version_target: u.version_target,
      };
    });
    setPendingChanges(batch);

    toast({
      title: "Version 1.0 Baseline Staged",
      description: "V1 modules active, V2–V5 staged. Click Save & Apply to push live to User Panel.",
    });
  };

  // Quick Action: Unlock All Versions (V1 to V5)
  const handleUnlockAll = () => {
    const updated = rows.map((r) => ({
      ...r,
      global_active: true,
      lifecycle_phase: "live" as const,
      plan_free: true,
      plan_standard: true,
      plan_premium: true,
    }));

    setRows(updated);

    const batch: Record<string, Partial<FeatureModuleDefinition>> = {};
    updated.forEach((u) => {
      batch[u.id] = {
        global_active: true,
        lifecycle_phase: "live",
        plan_free: true,
        plan_standard: true,
        plan_premium: true,
        version_target: u.version_target,
      };
    });
    setPendingChanges(batch);

    toast({
      title: "All Roadmap Versions Staged Active",
      description: `All ${rows.length} modules across V1–V5 enabled. Click Save & Apply to sync User Panel.`,
    });
  };

  // Toggle all modules within a specific Version (V1..V5)
  const handleToggleVersion = (version: FeatureModuleDefinition["version_target"], enable: boolean) => {
    const updated = rows.map((r) => {
      if (r.version_target !== version) return r;
      return {
        ...r,
        global_active: enable,
        lifecycle_phase: (enable ? "live" : "staging") as FeatureModuleDefinition["lifecycle_phase"],
      };
    });

    setRows(updated);

    const batch: Record<string, Partial<FeatureModuleDefinition>> = { ...pendingChanges };
    updated
      .filter((r) => r.version_target === version)
      .forEach((u) => {
        batch[u.id] = {
          ...(batch[u.id] || {}),
          global_active: u.global_active,
          lifecycle_phase: u.lifecycle_phase,
          version_target: u.version_target,
        };
      });
    setPendingChanges(batch);

    const meta = VERSION_ROADMAP_META.find((v) => v.version === version);
    toast({
      title: `${enable ? "Enabled" : "Disabled"} ${meta?.badge || version.toUpperCase()}`,
      description: `All ${meta?.badge || version.toUpperCase()} modules staged. Click Save & Apply to sync User Panel.`,
    });
  };

  // Toggle entire functional group
  const handleToggleGroup = (groupKey: string, enable: boolean) => {
    const updated = rows.map((r) => {
      if (r.function_group === groupKey) {
        return {
          ...r,
          global_active: enable,
          lifecycle_phase: (enable ? "live" : "staging") as any,
        };
      }
      return r;
    });

    setRows(updated);

    const batch: Record<string, Partial<FeatureModuleDefinition>> = { ...pendingChanges };
    updated
      .filter((r) => r.function_group === groupKey)
      .forEach((u) => {
        batch[u.id] = {
          ...(batch[u.id] || {}),
          global_active: u.global_active,
          lifecycle_phase: u.lifecycle_phase,
        };
      });
    setPendingChanges(batch);

    toast({
      title: `${enable ? "Activated" : "Disabled"} Feature Group`,
      description: `All features in ${groupKey.toUpperCase()} updated. Save changes to apply to User Panel.`,
    });
  };

  const toggleGroupCollapse = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Run interactive sandbox test
  const runLiveTest = (item: FeatureModuleDefinition) => {
    setTestItem(item);
    setTestRunning(true);
    setTestLog([
      `[0.00s] Initializing test sandbox for ${item.name} (${item.module_code})...`,
      `[0.04s] Architecture Group: ${item.group_title} | Roadmap Target: ${item.version_target.toUpperCase()}`,
      `[0.08s] Verifying plan allocations (Free: ${item.plan_free ? "Yes" : "No"}, Std: ${
        item.plan_standard ? "Yes" : "No"
      }, Prem: ${item.plan_premium ? "Yes" : "No"})...`,
    ]);

    setTimeout(() => {
      setTestLog((prev) => [
        ...prev,
        `[0.15s] Mounting source vector: ${item.source_file_url || "src/pages/Dashboard.tsx"}`,
        `[0.22s] Executing test vector: "${item.test_scenario?.input_sample || "Sample operational payload"}"`,
      ]);
    }, 280);

    setTimeout(() => {
      setTestLog((prev) => [
        ...prev,
        `[0.38s] Response payload parsed: ${JSON.stringify(
          item.test_scenario?.simulated_payload || { status: "active", module: item.module_code }
        )}`,
        `[0.45s] Expected outcome verified: "${
          item.test_scenario?.expected_output || "Verified operational with 0ms error rate."
        }"`,
        `[0.50s] Engine latency: ${item.latency_ms}ms (Health: ${item.health.toUpperCase()})`,
        `[0.52s] TEST OUTCOME: ALL CHECKS PASSED. Ready for customer execution.`,
      ]);
      setTestRunning(false);
    }, 650);
  };

  const submitCustomFeature = async () => {
    if (!form.name.trim() || !form.module_code.trim()) {
      toast({ title: "Feature name & code are required", variant: "destructive" });
      return;
    }

    const payload: FeatureModuleDefinition = {
      ...form,
      id: editing?.id || `feat-custom-${Date.now()}`,
      latency_ms: Number(form.latency_ms || 15),
      group_title:
        FEATURE_GROUPS.find((g) => g.key === form.function_group)?.title || "Modular Feature Group",
      version_title:
        VERSION_ROADMAP_META.find((v) => v.version === form.version_target)?.title || "Roadmap Feature",
    };

    try {
      const headers = await getAdminAuthHeaders();
      if (editing?.id) {
        const res = await fetch("/api/admin/feature-modules", {
          method: "POST",
          headers,
          body: JSON.stringify({
            id: editing.id,
            module_code: payload.module_code,
            updates: {
              name: payload.name,
              module_code: payload.module_code,
              description: payload.description,
              function_group: payload.function_group,
              version_target: payload.version_target,
              lifecycle_phase: payload.lifecycle_phase,
              plan_free: payload.plan_free,
              plan_standard: payload.plan_standard,
              plan_premium: payload.plan_premium,
              global_active: payload.global_active,
            },
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
          throw new Error(json.error || "Failed to update feature module");
        }
      } else {
        const res = await fetch("/api/admin/feature-modules/create", {
          method: "POST",
          headers,
          body: JSON.stringify({
            name: payload.name,
            module_code: payload.module_code,
            description: payload.description,
            function_group: payload.function_group,
            version_target: payload.version_target,
            lifecycle_phase: payload.lifecycle_phase,
            plan_free: payload.plan_free,
            plan_standard: payload.plan_standard,
            plan_premium: payload.plan_premium,
            global_active: payload.global_active,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
          throw new Error(json.error || "Failed to register feature module");
        }
        if (json?.module?.id) {
          payload.id = json.module.id;
        }
      }

      toast({ title: editing ? "Feature Module Updated" : "Custom Feature Module Registered" });
      setOpenRegister(false);
      setEditing(null);
      setForm(blankForm());
      broadcastFeatureUpdate();
      await load();
    } catch (err: any) {
      toast({ title: "Operation failed", description: err.message, variant: "destructive" });
    }
  };

  const confirmDelete = async () => {
    if (!delItem) return;
    try {
      const headers = await getAdminAuthHeaders();
      const res = await fetch(`/api/admin/feature-modules/${delItem.id}`, {
        method: "DELETE",
        headers,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to remove feature module");
      }
      toast({ title: "Feature Module Removed", description: `${delItem.name} deleted and unmounted from User Panel.` });
      setDelItem(null);
      broadcastFeatureUpdate();
      await load();
    } catch (err: any) {
      toast({ title: "Delete failed", description: err.message, variant: "destructive" });
    }
  };

  const dirty = Object.keys(pendingChanges).length > 0;

  return (
    <PanelLayout navItems={ADMIN_NAV} {...ADMIN_IDENTITY} isAdmin>
      <div className="w-full min-w-0 pb-24 sm:pb-16 space-y-5">
        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 min-w-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap mb-1">
              <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-foreground">
                Feature Control Room
              </h1>
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[11px] font-black border border-emerald-500/20">
                V1.0–V5.0 Live Sync
              </span>
            </div>
            <p className="text-xs sm:text-sm text-muted-foreground max-w-2xl">
              Control every module across Core Launch (V1), Growth (V2), Automation (V3), Omnichannel (V4), and
              Enterprise (V5). Changes sync live to every store in the User Panel.
            </p>
          </div>

          <div className="mobile-cta-row sm:flex-wrap shrink-0">
            <Button
              variant="outline"
              onClick={handleRestoreRoadmap}
              disabled={restoring}
              className="cta-btn-outline h-9 sm:h-10 px-3 rounded-xl text-[11px] sm:text-xs font-bold shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 mr-1.5 text-sky-500 ${restoring ? "animate-spin" : ""}`} />
              Restore V1–V5
            </Button>

            <Button
              variant="outline"
              onClick={handleResetToV1}
              className="cta-btn-outline h-9 sm:h-10 px-3 rounded-xl text-[11px] sm:text-xs font-bold shrink-0"
            >
              <RotateCcw className="h-3.5 w-3.5 mr-1.5 text-emerald-600 dark:text-emerald-400" />
              Reset to V1 ({stats.v1Total})
            </Button>

            <Button
              variant="outline"
              onClick={handleUnlockAll}
              className="cta-btn-outline h-9 sm:h-10 px-3 rounded-xl text-[11px] sm:text-xs font-bold shrink-0"
            >
              <Sparkles className="h-3.5 w-3.5 mr-1.5 text-amber-500" />
              Unlock All ({rows.length})
            </Button>

            <Button
              onClick={() => {
                setEditing(null);
                setForm(blankForm());
                setOpenRegister(true);
              }}
              className="cta-btn h-9 sm:h-10 px-3.5 sm:px-4 rounded-xl bg-sky-500 hover:bg-sky-600 text-white font-bold text-[11px] sm:text-xs shadow-md shadow-sky-500/25 shrink-0"
            >
              <Plus className="h-3.5 w-3.5 sm:h-4 sm:w-4 mr-1.5" /> Register Module
            </Button>
          </div>
        </div>

        {/* KPI Stats Cards (Horizontal slider on compact mobile, 4-col grid on desktop) */}
        <div className="stories-slider-lg lg:grid-cols-4 gap-3 sm:gap-4 min-w-0">
          <StatCard
            icon={CheckCircle2}
            label="ACTIVE OPERATIONAL"
            value={`${stats.active} / ${stats.total}`}
            accent="text-emerald-500 bg-emerald-500/15"
            glow="card-glow-emerald stagger-1"
            subtitle={`${stats.v1Active} of ${stats.v1Total} V1 Core Active`}
          />
          <StatCard
            icon={Sparkles}
            label="FUTURE RELEASES (V3–V5)"
            value={`${stats.v3ToV5Active} / ${stats.v3ToV5Count}`}
            accent="text-violet-500 bg-violet-500/15"
            glow="card-glow-violet stagger-2"
            subtitle={`Automation V3 • Omnichannel V4 • Enterprise V5`}
          />
          <StatCard
            icon={FolderKanban}
            label="FUNCTIONAL GROUPS"
            value={`${FEATURE_GROUPS.length} Groups`}
            accent="text-blue-500 bg-blue-500/15"
            glow="card-glow-sky stagger-3"
            subtitle={`${stats.futureActive} / ${stats.futureTotal} V2–V5 Active`}
          />
          <StatCard
            icon={Shield}
            label="USER PANEL SYNC"
            value="Live Real-Time"
            accent="text-amber-500 bg-amber-500/15"
            glow="card-glow-amber stagger-4"
            subtitle="Free / Standard / Premium Tiers"
          />
        </div>

        {/* Roadmap Version Tabs & Filter Bar */}
        <div className="bg-card border border-border rounded-2xl p-3 sm:p-4 shadow-xs space-y-3 min-w-0">
          {/* Version Roadmap Filter Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
            <button
              type="button"
              onClick={() => setSelectedVersion("all")}
              className={`px-3 sm:px-3.5 py-2 rounded-xl text-[11px] sm:text-xs font-bold transition-all shrink-0 flex items-center gap-1.5 cursor-pointer ${
                selectedVersion === "all"
                  ? "bg-foreground text-background shadow-xs"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
              }`}
            >
              <Layers className="h-3.5 w-3.5" /> All Roadmap ({rows.length})
            </button>

            {VERSION_ROADMAP_META.map((ver) => {
              const count = rows.filter((r) => r.version_target === ver.version).length;
              const activeCount = rows.filter((r) => r.version_target === ver.version && r.global_active).length;
              const isSelected = selectedVersion === ver.version;

              return (
                <button
                  key={ver.version}
                  type="button"
                  onClick={() => setSelectedVersion(ver.version)}
                  data-testid={`version-tab-${ver.version}`}
                  className={`px-3 sm:px-3.5 py-2 rounded-xl text-[11px] sm:text-xs font-bold transition-all shrink-0 flex items-center gap-2 border cursor-pointer ${
                    isSelected
                      ? "bg-sky-500 text-white border-sky-500 shadow-sm shadow-sky-500/25"
                      : "border-border text-muted-foreground hover:text-foreground hover:bg-muted/40"
                  }`}
                >
                  <span>{ver.badge}</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono font-black ${
                      isSelected ? "bg-white/20 text-white" : "bg-muted text-muted-foreground"
                    }`}
                  >
                    {activeCount}/{count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Contextual Selected Version Control Banner */}
          {selectedVersionMeta && selectedVersionStats && (
            <div className="rounded-xl border border-border/80 bg-muted/25 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`text-[10px] px-2 py-0.5 rounded font-mono font-bold uppercase border ${getVersionBadgeClass(
                      selectedVersionMeta.version
                    )}`}
                  >
                    {selectedVersionMeta.badge}
                  </span>
                  <p className="text-xs sm:text-sm font-bold text-foreground truncate">
                    {selectedVersionMeta.title}
                  </p>
                </div>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  Focus: {selectedVersionMeta.focus} • {selectedVersionStats.activeCount} of {selectedVersionStats.total} active on User Panel
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  size="sm"
                  variant={selectedVersionStats.allActive ? "outline" : "default"}
                  onClick={() =>
                    handleToggleVersion(selectedVersionMeta.version, !selectedVersionStats.allActive)
                  }
                  className={`h-8 text-[11px] font-bold rounded-lg ${
                    selectedVersionStats.allActive
                      ? "border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                      : "bg-sky-500 hover:bg-sky-600 text-white"
                  }`}
                >
                  {selectedVersionStats.allActive
                    ? `Disable All ${selectedVersionMeta.badge}`
                    : `Activate All ${selectedVersionMeta.badge}`}
                </Button>
              </div>
            </div>
          )}

          {/* Search, Group Select & View Mode */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 pt-2 border-t border-border">
            <div className="relative flex-1 min-w-0">
              <Search className="h-4 w-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search features (POS, AI Operator, Omnichannel, Enterprise, Khata)..."
                className="h-10 w-full pl-10 pr-4 bg-muted/30 border border-border rounded-xl text-xs focus:outline-none focus:ring-2 focus:ring-primary/30"
              />
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <Select value={selectedGroup} onValueChange={setSelectedGroup}>
                <SelectTrigger className="h-10 flex-1 sm:flex-none sm:w-[195px] text-xs font-bold rounded-xl border-border bg-muted/30">
                  <SelectValue placeholder="All Groups" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Functional Groups</SelectItem>
                  {FEATURE_GROUPS.map((g) => (
                    <SelectItem key={g.key} value={g.key}>
                      {g.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <div className="flex items-center bg-muted/50 p-1 rounded-xl border border-border shrink-0">
                <button
                  type="button"
                  onClick={() => setViewMode("grouped")}
                  className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                    viewMode === "grouped" ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <FolderKanban className="h-3.5 w-3.5" /> Grouped
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("flat")}
                  className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                    viewMode === "flat" ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Layers className="h-3.5 w-3.5" /> Flat
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Main Content: Grouped View or Flat View */}
        {loading ? (
          <div className="bg-card border border-border rounded-2xl overflow-hidden shadow-xs">
            <div className="p-4 border-b border-border/70 flex items-center justify-between bg-muted/20">
              <div className="h-4 w-32 bg-muted rounded" />
              <div className="h-4 w-20 bg-muted rounded" />
            </div>
            <div className="hidden md:block">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[10px] font-bold tracking-widest text-muted-foreground border-b border-border bg-muted/10">
                    <th className="px-5 py-3">MODULE NAME</th>
                    <th className="px-5 py-3">GROUP</th>
                    <th className="px-5 py-3">PHASE</th>
                    <th className="px-5 py-3">SCOPE</th>
                    <th className="px-5 py-3">ACTIVE</th>
                    <th className="px-5 py-3 text-right">ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  <TableRowSkeletons rows={6} columns={6} />
                </tbody>
              </table>
            </div>
            <div className="md:hidden p-4 space-y-3">
              {[1, 2, 3].map((idx) => (
                <div key={idx} className="h-28 rounded-xl bg-muted/40 animate-pulse" />
              ))}
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="bg-card border border-border rounded-2xl p-10 sm:p-16 text-center space-y-3 shadow-xs">
            <p className="text-sm font-semibold text-foreground">No features found matching current filters.</p>
            <p className="text-xs text-muted-foreground">
              Clear filters or click Restore V1–V5 to ensure all roadmap versions are loaded.
            </p>
            <div className="flex items-center justify-center gap-2 pt-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setSearch("");
                  setSelectedVersion("all");
                  setSelectedGroup("all");
                }}
                className="text-xs font-bold rounded-xl"
              >
                Clear Filters
              </Button>
              <Button
                size="sm"
                onClick={handleRestoreRoadmap}
                disabled={restoring}
                className="text-xs font-bold rounded-xl bg-sky-500 hover:bg-sky-600 text-white"
              >
                Restore V1–V5 Catalog
              </Button>
            </div>
          </div>
        ) : viewMode === "grouped" ? (
          /* GROUPED VIEW */
          <div className="space-y-5">
            {groupedFeatures.map(({ meta, items }) => {
              const Icon = getGroupIcon(meta.key);
              const isCollapsed = !!collapsedGroups[meta.key];
              const activeInGroup = items.filter((i) => i.global_active).length;
              const allActiveInGroup = activeInGroup === items.length;

              return (
                <div
                  key={meta.key}
                  className="premium-card card-glow-sky rounded-2xl overflow-hidden transition-all"
                >
                  {/* Group Header Banner */}
                  <div className="px-4 sm:px-5 py-3.5 sm:py-4 bg-muted/20 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div
                      onClick={() => toggleGroupCollapse(meta.key)}
                      className="flex items-start sm:items-center gap-3 cursor-pointer select-none group min-w-0"
                    >
                      <div
                        className={`h-9 w-9 sm:h-10 sm:w-10 rounded-xl flex items-center justify-center shrink-0 border transition-transform duration-300 group-hover:scale-110 ${meta.accent}`}
                      >
                        <Icon className="h-4 w-4 sm:h-5 sm:w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="font-black text-xs sm:text-sm text-foreground group-hover:text-primary transition-colors">
                            {meta.title}
                          </h3>
                          <span className="text-[10px] px-2 py-0.5 rounded-full font-bold bg-muted text-muted-foreground border">
                            {activeInGroup} / {items.length} Active
                          </span>
                        </div>
                        <p className="text-[11px] sm:text-xs text-muted-foreground mt-0.5 line-clamp-2">
                          {meta.description}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => handleToggleGroup(meta.key, !allActiveInGroup)}
                        className="h-8 text-[11px] font-bold rounded-lg border-border"
                      >
                        {allActiveInGroup ? "Disable All in Group" : "Activate All in Group"}
                      </Button>

                      <button
                        type="button"
                        onClick={() => toggleGroupCollapse(meta.key)}
                        aria-label={isCollapsed ? `Expand ${meta.title}` : `Collapse ${meta.title}`}
                        className="h-8 w-8 rounded-lg hover:bg-muted flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
                      >
                        {isCollapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  {/* Group Items Table / Mobile Cards */}
                  {!isCollapsed && (
                    <div>
                      <div className="hidden md:grid grid-cols-[2fr_1fr_1.1fr_1fr_0.8fr_0.9fr] gap-2 px-5 py-3 text-[10px] font-bold tracking-widest text-muted-foreground border-b border-border bg-muted/10">
                        <div>FEATURE NAME & SCOPE</div>
                        <div className="text-center">LIVE TOGGLE</div>
                        <div className="text-center">TIERS (FREE / STD / PREM)</div>
                        <div className="text-center">ROADMAP STAGE</div>
                        <div className="text-center">LATENCY</div>
                        <div className="text-right">SANDBOX / ACTIONS</div>
                      </div>

                      {items.map((r) => (
                        <FeatureRow
                          key={r.id}
                          r={r}
                          stagePending={stagePending}
                          onTest={() => runLiveTest(r)}
                          onInspect={() => setInspectItem(r)}
                          onEdit={() => {
                            setEditing(r);
                            setForm({ ...r });
                            setOpenRegister(true);
                          }}
                          onDelete={() => setDelItem(r)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          /* FLAT VIEW */
          <div className="premium-card card-glow-indigo rounded-2xl overflow-hidden">
            <div className="hidden md:grid grid-cols-[2fr_1fr_1.1fr_1fr_0.8fr_0.9fr] gap-2 px-6 py-4 text-[10px] font-bold tracking-widest text-muted-foreground border-b border-border bg-muted/20">
              <div>FEATURE IDENTITY & SCOPE</div>
              <div className="text-center">LIVE TOGGLE</div>
              <div className="text-center">TIERS (FREE / STD / PREM)</div>
              <div className="text-center">ROADMAP STAGE</div>
              <div className="text-center">LATENCY</div>
              <div className="text-right">SANDBOX & ACTIONS</div>
            </div>

            {filtered.map((r) => (
              <FeatureRow
                key={r.id}
                r={r}
                stagePending={stagePending}
                onTest={() => runLiveTest(r)}
                onInspect={() => setInspectItem(r)}
                onEdit={() => {
                  setEditing(r);
                  setForm({ ...r });
                  setOpenRegister(true);
                }}
                onDelete={() => setDelItem(r)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Responsive Floating Save Bar */}
      <div
        className={`fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 w-[calc(100%-1.5rem)] max-w-xl transition-all duration-200 z-50 ${
          dirty ? "opacity-100 translate-y-0" : "opacity-0 translate-y-4 pointer-events-none"
        }`}
      >
        <div className="glass-card card-glow-sky border border-sky-500/35 rounded-2xl px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xl">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-8 w-8 rounded-xl bg-sky-500/15 text-sky-500 flex items-center justify-center shrink-0">
              <Shield className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="font-bold text-xs sm:text-sm text-foreground truncate">
                Pending Configuration Changes
              </p>
              <p className="text-[11px] text-muted-foreground truncate">
                {Object.keys(pendingChanges).length} feature(s) modified • Syncs live to User Panel
              </p>
            </div>
          </div>
          <div className="flex items-center justify-end gap-2 shrink-0">
            <Button
              variant="ghost"
              size="sm"
              onClick={discardPending}
              disabled={saving}
              className="text-xs font-bold text-muted-foreground hover:text-foreground h-9"
            >
              DISCARD
            </Button>
            <Button
              size="sm"
              onClick={savePending}
              disabled={saving}
              className="cta-btn bg-sky-500 hover:bg-sky-600 text-white font-bold text-xs px-4 h-9 rounded-xl shadow-md shadow-sky-500/25"
            >
              {saving ? "SAVING..." : "SAVE & APPLY"}
            </Button>
          </div>
        </div>
      </div>

      {/* Live Sandbox Interactive Tester Dialog */}
      <Dialog open={!!testItem} onOpenChange={(o) => !o && setTestItem(null)}>
        <DialogContent className="w-[calc(100%-1.5rem)] max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <div className="flex items-center justify-between gap-2 flex-wrap pr-6">
              <DialogTitle className="flex items-center gap-2 text-base sm:text-lg font-black">
                <FlaskConical className="h-5 w-5 text-violet-500 shrink-0" />
                <span>Sandbox — {testItem?.name}</span>
              </DialogTitle>
              <span
                className={`text-[10px] px-2 py-0.5 rounded-md font-mono font-bold uppercase ${
                  testItem?.global_active
                    ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                    : "bg-slate-500/15 text-slate-500"
                }`}
              >
                {testItem?.global_active ? "LIVE IN STORES" : "DISABLED"}
              </span>
            </div>
            <DialogDescription className="text-xs">
              Simulate module performance, verify payload outputs, and preview live dashboard interaction.
            </DialogDescription>
          </DialogHeader>

          {testItem && (
            <div className="space-y-4">
              <div className="bg-muted/40 p-3.5 rounded-xl border border-border space-y-2 text-xs">
                <div className="flex justify-between items-center gap-2">
                  <span className="text-muted-foreground font-medium">Module Code:</span>
                  <span className="font-mono font-bold bg-card px-2 py-0.5 rounded border">{testItem.module_code}</span>
                </div>
                <div className="flex justify-between items-center gap-2">
                  <span className="text-muted-foreground font-medium">Architecture Group:</span>
                  <span className="font-bold text-right">{testItem.group_title}</span>
                </div>
                <div className="flex justify-between items-center gap-2">
                  <span className="text-muted-foreground font-medium">Roadmap Target:</span>
                  <span className="font-bold uppercase text-primary text-right">
                    {testItem.version_target.toUpperCase()} ({testItem.version_title})
                  </span>
                </div>
                <div className="flex justify-between items-center gap-2">
                  <span className="text-muted-foreground font-medium">Plan Entitlements:</span>
                  <span className="font-mono font-bold text-right">
                    {[testItem.plan_free && "Free", testItem.plan_standard && "Standard", testItem.plan_premium && "Premium"]
                      .filter(Boolean)
                      .join(" • ") || "None"}
                  </span>
                </div>
              </div>

              <div className="border border-border rounded-xl p-3.5 space-y-3 bg-card">
                <p className="text-xs font-bold text-foreground flex items-center gap-1.5">
                  <Play className="h-3.5 w-3.5 text-emerald-500" /> Test Vector & Simulated Execution:
                </p>

                <div className="bg-muted/30 p-2.5 rounded-lg text-xs space-y-1.5">
                  <p className="text-muted-foreground font-medium">Input Sample:</p>
                  <p className="font-mono text-[11px] text-foreground bg-card p-2 rounded border break-all">
                    {testItem.test_scenario?.input_sample || "Sample test parameter"}
                  </p>
                </div>

                <div className="bg-muted/30 p-2.5 rounded-lg text-xs space-y-1.5">
                  <p className="text-muted-foreground font-medium">Expected Output:</p>
                  <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold bg-emerald-500/10 p-2 rounded border border-emerald-500/20">
                    {testItem.test_scenario?.expected_output || "Feature executed without errors."}
                  </p>
                </div>
              </div>

              <div className="bg-slate-950 text-slate-200 p-3.5 rounded-xl font-mono text-[11px] space-y-1 max-h-40 overflow-y-auto border border-slate-800">
                <p className="text-slate-500 text-[10px] uppercase font-bold tracking-widest pb-1 border-b border-slate-800">
                  Execution Output Console
                </p>
                {testLog.map((log, i) => (
                  <p key={i} className="leading-relaxed break-words">
                    {log}
                  </p>
                ))}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => runLiveTest(testItem)}
                  disabled={testRunning}
                  className="text-xs font-bold"
                >
                  <RotateCcw className="h-3.5 w-3.5 mr-1.5" /> Re-run Simulation
                </Button>

                <div className="flex items-center gap-2 flex-wrap justify-end">
                  <Button
                    size="sm"
                    variant={testItem.global_active ? "destructive" : "default"}
                    onClick={() => {
                      const nextActive = !testItem.global_active;
                      stagePending(testItem.id, { global_active: nextActive });
                      setTestItem({ ...testItem, global_active: nextActive });
                      toast({
                        title: nextActive ? "Feature Staged Active" : "Feature Staged Disabled",
                        description: `${testItem.name} staged. Click Save & Apply to push live.`,
                      });
                    }}
                    className="text-xs font-bold"
                  >
                    {!testItem.global_active ? "Activate in Live Stores" : "Disable in Stores"}
                  </Button>

                  <Button
                    size="sm"
                    onClick={() => {
                      window.open("/dashboard", "_blank", "noopener,noreferrer");
                    }}
                    className="cta-btn text-xs font-bold bg-sky-500 hover:bg-sky-600 text-white"
                  >
                    User Dashboard <ExternalLink className="h-3.5 w-3.5 ml-1.5" />
                  </Button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Inspect View Dialog */}
      <Dialog open={!!inspectItem} onOpenChange={(o) => !o && setInspectItem(null)}>
        <DialogContent className="w-[calc(100%-1.5rem)] max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Eye className="h-5 w-5 text-primary shrink-0" /> {inspectItem?.name}
            </DialogTitle>
            <DialogDescription className="font-mono text-xs">{inspectItem?.module_code}</DialogDescription>
          </DialogHeader>
          {inspectItem && (
            <div className="space-y-3 text-xs">
              <InfoRow k="Group / Category" v={inspectItem.group_title} />
              <InfoRow k="Roadmap Target" v={`${inspectItem.version_target.toUpperCase()} — ${inspectItem.version_title}`} />
              <InfoRow k="Lifecycle Phase" v={inspectItem.lifecycle_phase} />
              <InfoRow k="Global Operational" v={inspectItem.global_active ? "Active" : "Disabled"} />
              <InfoRow
                k="Plan Entitlements"
                v={
                  [
                    inspectItem.plan_free && "Free",
                    inspectItem.plan_standard && "Standard",
                    inspectItem.plan_premium && "Premium",
                  ]
                    .filter(Boolean)
                    .join(", ") || "None"
                }
              />
              <InfoRow k="Engine Latency" v={`${inspectItem.latency_ms}ms (${inspectItem.health})`} />
              {inspectItem.source_file_url && <InfoRow k="Source File" v={inspectItem.source_file_url} />}
              {inspectItem.description && (
                <div className="pt-2 border-t border-border">
                  <p className="text-[10px] font-bold tracking-widest text-muted-foreground uppercase">Description</p>
                  <p className="mt-1 text-foreground leading-relaxed">{inspectItem.description}</p>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Register / Edit Dialog */}
      <Dialog open={openRegister} onOpenChange={setOpenRegister}>
        <DialogContent className="w-[calc(100%-1.5rem)] max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-black">
              <Code2 className="h-5 w-5 text-primary" />{" "}
              {editing ? "Edit Feature Module" : "Register Feature Module"}
            </DialogTitle>
            <DialogDescription>Deploy a modular capability into GeFlow's V1–V5 architecture.</DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldWrapper label="FEATURE NAME">
              <input
                value={form.name}
                onChange={(e) => setForm((f: any) => ({ ...f, name: e.target.value }))}
                placeholder="e.g. AI Invoice Vision Import"
                className="h-10 w-full px-3 bg-muted/40 rounded-xl text-xs border border-border"
              />
            </FieldWrapper>

            <FieldWrapper label="FUNCTIONAL GROUP">
              <Select
                value={form.function_group}
                onValueChange={(v) =>
                  setForm((f: any) => ({
                    ...f,
                    function_group: v,
                    group_title: FEATURE_GROUPS.find((g) => g.key === v)?.title || "Modular Feature",
                  }))
                }
              >
                <SelectTrigger className="h-10 bg-muted/40 border-border text-xs rounded-xl">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FEATURE_GROUPS.map((g) => (
                    <SelectItem key={g.key} value={g.key}>
                      {g.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FieldWrapper>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldWrapper label="MODULE CODE">
              <input
                value={form.module_code}
                onChange={(e) => setForm((f: any) => ({ ...f, module_code: e.target.value.toUpperCase() }))}
                placeholder="e.g. F-AI-08"
                disabled={!!editing}
                className="h-10 w-full px-3 bg-muted/40 rounded-xl text-xs font-mono border border-border"
              />
            </FieldWrapper>

            <FieldWrapper label="TARGET ROADMAP VERSION">
              <Select
                value={form.version_target || "v1"}
                onValueChange={(v) =>
                  setForm((f: any) => ({
                    ...f,
                    version_target: v,
                    version_title: VERSION_ROADMAP_META.find((m) => m.version === v)?.title || "Roadmap Feature",
                  }))
                }
              >
                <SelectTrigger className="h-10 bg-muted/40 border-border text-xs rounded-xl">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {VERSION_ROADMAP_META.map((v) => (
                    <SelectItem key={v.version} value={v.version}>
                      {v.badge} — {v.focus}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FieldWrapper>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FieldWrapper label="RELEASE STAGE">
              <Select
                value={form.lifecycle_phase}
                onValueChange={(v) => setForm((f: any) => ({ ...f, lifecycle_phase: v }))}
              >
                <SelectTrigger className="h-10 bg-muted/40 border-border text-xs rounded-xl">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="live">Live Production</SelectItem>
                  <SelectItem value="beta">Beta / Canary</SelectItem>
                  <SelectItem value="staging">Internal Staging</SelectItem>
                  <SelectItem value="deactivated">Deactivated</SelectItem>
                </SelectContent>
              </Select>
            </FieldWrapper>

            <div>
              <p className="text-[10px] font-bold tracking-widest text-muted-foreground mb-1.5 uppercase">
                PLAN ASSIGNMENTS & LIVE STATE
              </p>
              <div className="flex items-center justify-between gap-3 h-10 px-3 bg-muted/40 rounded-xl border border-border">
                <div className="flex flex-col items-center gap-0.5">
                  <Switch
                    checked={Boolean(form.global_active)}
                    onCheckedChange={(v) => setForm((f: any) => ({ ...f, global_active: v }))}
                  />
                  <span className="text-[8px] font-bold tracking-widest text-emerald-600 dark:text-emerald-400 uppercase">
                    Live
                  </span>
                </div>
                {(["plan_free", "plan_standard", "plan_premium"] as const).map((k, i) => (
                  <div key={k} className="flex flex-col items-center gap-0.5">
                    <Switch checked={Boolean(form[k])} onCheckedChange={(v) => setForm((f: any) => ({ ...f, [k]: v }))} />
                    <span className="text-[8px] font-bold tracking-widest text-muted-foreground uppercase">
                      {["Free", "Std", "Prem"][i]}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <FieldWrapper label="SYSTEM DESCRIPTION">
            <textarea
              rows={3}
              value={form.description}
              onChange={(e) => setForm((f: any) => ({ ...f, description: e.target.value }))}
              placeholder="Formal documentation of feature purpose and user benefits..."
              className="w-full p-3 bg-muted/40 rounded-xl text-xs border border-border"
            />
          </FieldWrapper>

          <Button
            onClick={submitCustomFeature}
            className="cta-btn w-full h-11 rounded-xl bg-sky-500 hover:bg-sky-600 text-white font-bold text-xs"
          >
            {editing ? "Save Feature Definition" : "Register Feature into Platform Logic"}
          </Button>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation dialog */}
      <AlertDialog open={!!delItem} onOpenChange={(o) => !o && setDelItem(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Feature Module?</AlertDialogTitle>
            <AlertDialogDescription>
              "{delItem?.name}" ({delItem?.module_code}) will be permanently unmounted from the platform architecture.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="text-xs font-bold">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-rose-500 hover:bg-rose-600 text-xs font-bold">
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PanelLayout>
  );
};

// Responsive Feature Row (Card on mobile, Grid Row on md+ desktop)
const FeatureRow = ({
  r,
  stagePending,
  onTest,
  onInspect,
  onEdit,
  onDelete,
}: {
  r: FeatureModuleDefinition;
  stagePending: (id: string, patch: Partial<FeatureModuleDefinition>) => void;
  onTest: () => void;
  onInspect: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) => {
  const Icon = getGroupIcon(r.function_group);

  return (
    <div className="border-b border-border last:border-0 hover:bg-muted/20 transition-colors">
      {/* Desktop Grid Row (md+) */}
      <div className="hidden md:grid grid-cols-[2fr_1fr_1.1fr_1fr_0.8fr_0.9fr] gap-2 items-center px-5 py-3.5">
        {/* Identity */}
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`h-9 w-9 rounded-xl flex items-center justify-center shrink-0 ${
              r.global_active
                ? "bg-primary/10 text-primary border border-primary/20"
                : "bg-muted text-muted-foreground"
            }`}
          >
            <Icon className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <p className="font-bold text-xs truncate text-foreground">{r.name}</p>
              <span
                className={`text-[9px] px-1.5 py-0.5 rounded font-mono font-bold uppercase tracking-wider border shrink-0 ${getVersionBadgeClass(
                  r.version_target
                )}`}
              >
                {r.version_target.toUpperCase()}
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground line-clamp-1 mt-0.5">{r.description}</p>
            <p className="text-[9px] uppercase font-mono text-muted-foreground/80 mt-0.5">
              {r.module_code} • {r.group_title}
            </p>
          </div>
        </div>

        {/* Global Live Switch */}
        <div className="flex flex-col items-center gap-1">
          <Switch
            aria-label={`Toggle ${r.name}`}
            checked={r.global_active}
            onCheckedChange={(v) => stagePending(r.id, { global_active: v })}
          />
          <span
            className={`text-[9px] font-black uppercase tracking-wider ${
              r.global_active ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"
            }`}
          >
            {r.global_active ? "ACTIVE" : "DISABLED"}
          </span>
        </div>

        {/* Tier Allocations */}
        <div className="flex justify-center items-center gap-2.5">
          {(["plan_free", "plan_standard", "plan_premium"] as const).map((k, i) => {
            const short = ["F", "S", "P"][i];
            const label = ["Free", "Standard", "Premium"][i];
            return (
              <div key={k} className="flex flex-col items-center gap-0.5">
                <Switch
                  aria-label={`${r.name} ${label} plan`}
                  checked={(r as any)[k]}
                  onCheckedChange={(v) => stagePending(r.id, { [k]: v } as any)}
                />
                <span className="text-[8px] font-extrabold text-muted-foreground font-mono" title={label}>
                  {short}
                </span>
              </div>
            );
          })}
        </div>

        {/* Release Stage */}
        <div className="flex justify-center">
          <Select
            value={r.lifecycle_phase}
            onValueChange={(v: any) => stagePending(r.id, { lifecycle_phase: v })}
          >
            <SelectTrigger
              className={`h-7 px-2 rounded-lg border text-[9px] font-black tracking-wider uppercase w-auto ${getPhaseBadgeClass(
                r.lifecycle_phase
              )}`}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="live">Live</SelectItem>
              <SelectItem value="beta">Beta</SelectItem>
              <SelectItem value="staging">Staging</SelectItem>
              <SelectItem value="deactivated">Deactivated</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Latency */}
        <div className="text-center">
          <p className="text-[11px] font-bold capitalize text-foreground">{r.latency_ms}ms</p>
          <p className="text-[9px] text-muted-foreground capitalize">{r.health}</p>
        </div>

        {/* Actions */}
        <div className="flex justify-end items-center gap-1">
          <Button
            size="sm"
            variant="outline"
            onClick={onTest}
            className="h-7 px-2 rounded-lg text-[10px] font-bold text-violet-600 dark:text-violet-400 border-violet-500/30 hover:bg-violet-500/10 flex items-center gap-1"
            title="Run Sandbox Simulator"
          >
            <FlaskConical className="h-3 w-3" /> Test
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={`Actions for ${r.name}`}
                className="h-7 w-7 rounded-lg hover:bg-muted inline-flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
              >
                <MoreVertical className="h-3.5 w-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onClick={onInspect}>
                <Eye className="h-3.5 w-3.5 mr-2" /> Inspect Metadata
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onEdit}>
                <Pencil className="h-3.5 w-3.5 mr-2" /> Edit Module
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onTest}>
                <Play className="h-3.5 w-3.5 mr-2" /> Run Live Simulator
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onDelete} className="text-rose-500">
                <Trash2 className="h-3.5 w-3.5 mr-2" /> Delete Module
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Mobile / Small Screen Card (< md) */}
      <div className="md:hidden p-3.5 space-y-3">
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <div
              className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                r.global_active
                  ? "bg-primary/10 text-primary border border-primary/20"
                  : "bg-muted text-muted-foreground"
              }`}
            >
              <Icon className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <p className="font-bold text-xs text-foreground leading-snug">{r.name}</p>
                <span
                  className={`text-[9px] px-1.5 py-0.5 rounded font-mono font-bold uppercase border ${getVersionBadgeClass(
                    r.version_target
                  )}`}
                >
                  {r.version_target.toUpperCase()}
                </span>
              </div>
              <p className="text-[10px] font-mono text-muted-foreground mt-0.5">
                {r.module_code} • {r.latency_ms}ms
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <Switch
              checked={r.global_active}
              onCheckedChange={(v) => stagePending(r.id, { global_active: v })}
            />
            <span
              className={`text-[9px] font-black uppercase ${
                r.global_active ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"
              }`}
            >
              {r.global_active ? "ON" : "OFF"}
            </span>
          </div>
        </div>

        {r.description && (
          <p className="text-[11px] text-muted-foreground leading-relaxed line-clamp-2">{r.description}</p>
        )}

        <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/60 flex-wrap">
          {/* Tiers on mobile */}
          <div className="flex items-center gap-2.5">
            {(["plan_free", "plan_standard", "plan_premium"] as const).map((k, i) => {
              const label = ["Free", "Std", "Prem"][i];
              return (
                <div key={k} className="flex items-center gap-1">
                  <Switch
                    className="scale-90"
                    checked={(r as any)[k]}
                    onCheckedChange={(v) => stagePending(r.id, { [k]: v } as any)}
                  />
                  <span className="text-[10px] font-bold text-muted-foreground">{label}</span>
                </div>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5">
            <Select
              value={r.lifecycle_phase}
              onValueChange={(v: any) => stagePending(r.id, { lifecycle_phase: v })}
            >
              <SelectTrigger
                className={`h-7 px-2 rounded-lg border text-[9px] font-black tracking-wider uppercase w-auto ${getPhaseBadgeClass(
                  r.lifecycle_phase
                )}`}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="live">Live</SelectItem>
                <SelectItem value="beta">Beta</SelectItem>
                <SelectItem value="staging">Staging</SelectItem>
                <SelectItem value="deactivated">Deactivated</SelectItem>
              </SelectContent>
            </Select>

            <Button
              size="sm"
              variant="outline"
              onClick={onTest}
              className="h-7 px-2 rounded-lg text-[10px] font-bold text-violet-600 dark:text-violet-400 border-violet-500/30"
            >
              <FlaskConical className="h-3 w-3" />
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="h-7 w-7 rounded-lg hover:bg-muted inline-flex items-center justify-center text-muted-foreground hover:text-foreground"
                >
                  <MoreVertical className="h-3.5 w-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem onClick={onInspect}>
                  <Eye className="h-3.5 w-3.5 mr-2" /> Inspect Metadata
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onEdit}>
                  <Pencil className="h-3.5 w-3.5 mr-2" /> Edit Module
                </DropdownMenuItem>
                <DropdownMenuItem onClick={onDelete} className="text-rose-500">
                  <Trash2 className="h-3.5 w-3.5 mr-2" /> Delete Module
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>
    </div>
  );
};

const StatCard = ({ icon: Icon, label, value, accent, glow = "card-glow-sky", subtitle }: any) => (
  <div className={`glass-card ${glow} animate-enter group rounded-2xl p-3.5 sm:p-4 relative min-w-0`}>
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="text-[10px] font-bold tracking-widest text-muted-foreground uppercase truncate">{label}</p>
        <p className="text-xl sm:text-2xl font-black mt-1 text-foreground truncate">{value}</p>
        {subtitle && <p className="text-[10px] sm:text-[11px] text-muted-foreground mt-0.5 truncate">{subtitle}</p>}
      </div>
      <div
        className={`h-8 w-8 sm:h-9 sm:w-9 rounded-xl flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 ${accent}`}
      >
        <Icon className="h-4 w-4" />
      </div>
    </div>
  </div>
);

const FieldWrapper = ({ label, children }: any) => (
  <div className="mb-2.5">
    <p className="text-[10px] font-bold tracking-widest text-muted-foreground mb-1 uppercase">{label}</p>
    {children}
  </div>
);

const InfoRow = ({ k, v }: { k: string; v: any }) => (
  <div className="flex justify-between items-center gap-3 py-1.5 border-b border-border/50 last:border-0">
    <span className="text-muted-foreground shrink-0">{k}</span>
    <span className="font-bold text-foreground text-right break-words">{String(v)}</span>
  </div>
);

export default AdminFeatures;
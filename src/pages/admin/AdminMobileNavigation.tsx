import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import PanelLayout from "@/components/PanelLayout";
import { MobileNavIcon } from "@/components/navigation/MobileNavIcon";
import { AiAssistantAvatarBadge } from "@/components/ai/AiAssistantAvatarBadge";
import {
  AiAssistantMobileSettings,
  cacheAiAssistantMobileSettings,
  DEFAULT_AI_ASSISTANT_MOBILE_SETTINGS,
  useAiAssistantMobileSettings,
} from "@/hooks/useAiAssistantMobileSettings";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { ADMIN_IDENTITY, ADMIN_NAV } from "@/lib/panelNav";
import {
  APPROVED_MOBILE_NAV_ICONS,
  ApprovedMobileNavIcon,
  buildDefaultMobileNavConfig,
  getQuickActionsRegistryForScope,
  getRegistryForScope,
  KNOWN_STAFF_ROLES,
  KnownStaffRole,
  MobileNavigationAuditRecord,
  MobileNavigationScopeConfig,
  MobileNavItemConfig,
  MobileNavScope,
  validateMobileNavigationConfigPayload,
} from "@/shared/mobileNavigationRegistry";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Bell,
  ChevronDown,
  ChevronUp,
  GripVertical,
  History,
  ImagePlus,
  Loader2,
  Menu,
  Plus,
  RotateCcw,
  Save,
  Search,
  Shield,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
} from "lucide-react";

type ViewportSizeKey = "small" | "standard" | "large";

const VIEWPORT_WIDTHS: Record<ViewportSizeKey, { label: string; widthPx: number }> = {
  small: { label: "Small (360px)", widthPx: 320 },
  standard: { label: "Standard (390px)", widthPx: 350 },
  large: { label: "Large (430px)", widthPx: 380 },
};

function cloneConfig(cfg: MobileNavigationScopeConfig): MobileNavigationScopeConfig {
  return JSON.parse(JSON.stringify(cfg));
}

function serializeComparable(cfg: MobileNavigationScopeConfig): string {
  return JSON.stringify({
    enabled: cfg.enabled,
    navigation_position: cfg.navigation_position,
    max_items: cfg.max_items,
    navigation_items: cfg.navigation_items,
    quick_add_enabled: cfg.quick_add_enabled,
    quick_actions: cfg.quick_actions,
  });
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const sessionRes = await supabase.auth.getSession().catch(() => null);
  const token = sessionRes?.data?.session?.access_token;
  return token
    ? { "Content-Type": "application/json", Authorization: `Bearer ${token}` }
    : { "Content-Type": "application/json" };
}

export default function AdminMobileNavigation() {
  const { toast } = useToast();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [activeTab, setActiveTab] = useState<"user" | "admin" | "audit">("user");

  const [savedConfigs, setSavedConfigs] = useState<{
    user: MobileNavigationScopeConfig;
    admin: MobileNavigationScopeConfig;
  }>(() => ({
    user: buildDefaultMobileNavConfig("user"),
    admin: buildDefaultMobileNavConfig("admin"),
  }));

  const [draftConfigs, setDraftConfigs] = useState<{
    user: MobileNavigationScopeConfig;
    admin: MobileNavigationScopeConfig;
  }>(() => ({
    user: buildDefaultMobileNavConfig("user"),
    admin: buildDefaultMobileNavConfig("admin"),
  }));

  const [auditLogs, setAuditLogs] = useState<MobileNavigationAuditRecord[]>([]);
  const [canWrite, setCanWrite] = useState<boolean>(true);
  const [adminRole, setAdminRole] = useState<string>("admin");
  const [categoryOptions, setCategoryOptions] = useState<string[]>([]);

  const [selectedAddCatalogId, setSelectedAddCatalogId] = useState<Record<MobileNavScope, string>>({
    user: "",
    admin: "",
  });
  const [expandedRulesId, setExpandedRulesId] = useState<string | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [viewportPreset, setViewportPreset] = useState<ViewportSizeKey>("standard");
  const [previewQuickOpen, setPreviewQuickOpen] = useState<boolean>(false);
  const [resetConfirmScope, setResetConfirmScope] = useState<MobileNavScope | null>(null);

  const { settings: liveAiMobileSettings } = useAiAssistantMobileSettings();
  const [aiAvatarSaved, setAiAvatarSaved] = useState<AiAssistantMobileSettings>(
    DEFAULT_AI_ASSISTANT_MOBILE_SETTINGS
  );
  const [aiAvatarDraft, setAiAvatarDraft] = useState<AiAssistantMobileSettings>(
    DEFAULT_AI_ASSISTANT_MOBILE_SETTINGS
  );
  const [savingAiAvatar, setSavingAiAvatar] = useState(false);
  const [resettingAiAvatar, setResettingAiAvatar] = useState(false);
  const aiAvatarFileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (liveAiMobileSettings) {
      setAiAvatarSaved(liveAiMobileSettings);
      setAiAvatarDraft(liveAiMobileSettings);
    }
  }, [liveAiMobileSettings]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const [navRes, catRes, aiAvatarRes] = await Promise.all([
        fetch(`/api/admin/mobile-navigation?_t=${Date.now()}`, { headers, cache: "no-store" }),
        fetch("/api/admin/business-categories").catch(() => null),
        fetch(`/api/ai-assistant/mobile-settings?_t=${Date.now()}`, { cache: "no-store" }).catch(() => null),
      ]);

      if (!navRes.ok) {
        const err = await navRes.json().catch(() => ({}));
        throw new Error(err?.error || `Failed to load configuration (${navRes.status})`);
      }

      const json = await navRes.json();
      if (json?.configs?.user && json?.configs?.admin) {
        setSavedConfigs({
          user: cloneConfig(json.configs.user),
          admin: cloneConfig(json.configs.admin),
        });
        setDraftConfigs({
          user: cloneConfig(json.configs.user),
          admin: cloneConfig(json.configs.admin),
        });
      }
      if (Array.isArray(json?.auditLogs)) {
        setAuditLogs(json.auditLogs);
      }
      if (json?.permissions) {
        setCanWrite(Boolean(json.permissions.canWrite));
        setAdminRole(String(json.permissions.adminRole || "admin"));
      }

      if (catRes && catRes.ok) {
        const catJson = await catRes.json().catch(() => null);
        if (catJson?.success && Array.isArray(catJson.categories)) {
          setCategoryOptions(
            catJson.categories.map((c: any) => String(c.name || "").trim()).filter(Boolean)
          );
        }
      }

      if (aiAvatarRes && aiAvatarRes.ok) {
        const aiJson = await aiAvatarRes.json().catch(() => null);
        if (aiJson?.success && aiJson?.settings) {
          setAiAvatarSaved(aiJson.settings);
          setAiAvatarDraft(aiJson.settings);
          cacheAiAssistantMobileSettings(aiJson.settings);
        }
      }
    } catch (err: any) {
      toast({
        title: "Could not load Mobile Navigation settings",
        description: err?.message || "Verify your administrator session.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const userDirty = useMemo(
    () => serializeComparable(savedConfigs.user) !== serializeComparable(draftConfigs.user),
    [savedConfigs.user, draftConfigs.user]
  );
  const adminDirty = useMemo(
    () => serializeComparable(savedConfigs.admin) !== serializeComparable(draftConfigs.admin),
    [savedConfigs.admin, draftConfigs.admin]
  );
  const anyDirty = userDirty || adminDirty;

  // Browser close / reload unsaved-change protection
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!anyDirty) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [anyDirty]);

  const latestUpdateMeta = useMemo(() => {
    const uTime = +new Date(savedConfigs.user.updated_at || 0);
    const aTime = +new Date(savedConfigs.admin.updated_at || 0);
    const newer = aTime > uTime ? savedConfigs.admin : savedConfigs.user;
    return {
      updatedAt: newer.updated_at,
      updatedBy: newer.updated_by_email || newer.updated_by || "Default System",
    };
  }, [savedConfigs.user, savedConfigs.admin]);

  const updateDraft = (
    scope: MobileNavScope,
    updater: (prev: MobileNavigationScopeConfig) => MobileNavigationScopeConfig
  ) => {
    setDraftConfigs((prev) => ({
      ...prev,
      [scope]: updater(prev[scope]),
    }));
  };

  const handleSave = async (scope: MobileNavScope) => {
    if (!canWrite || saving) return;
    const draft = draftConfigs[scope];
    const check = validateMobileNavigationConfigPayload(scope, draft);
    if (!check.valid) {
      toast({
        title: "Validation failed",
        description: check.errors[0] || "Check configuration fields before saving.",
        variant: "destructive",
      });
      return;
    }

    setSaving(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/mobile-navigation/${scope}`, {
        method: "PUT",
        headers,
        body: JSON.stringify({
          enabled: draft.enabled,
          navigation_position: draft.navigation_position,
          max_items: draft.max_items,
          navigation_items: draft.navigation_items,
          quick_add_enabled: draft.quick_add_enabled,
          quick_actions: draft.quick_actions,
          expected_version: savedConfigs[scope].configuration_version,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success || !json?.config) {
        throw new Error(json?.error || `Save failed (${res.status})`);
      }

      setSavedConfigs((prev) => ({ ...prev, [scope]: cloneConfig(json.config) }));
      setDraftConfigs((prev) => ({ ...prev, [scope]: cloneConfig(json.config) }));
      if (json.audit) {
        setAuditLogs((prev) => [json.audit, ...prev].slice(0, 50));
      }

      window.dispatchEvent(
        new CustomEvent("geflow:mobile-nav-updated", {
          detail: { scope, config: json.config },
        })
      );

      toast({
        title: `${scope === "user" ? "User Panel" : "Admin Panel"} mobile navigation saved`,
        description: `Published configuration v${json.config.configuration_version}.`,
      });
    } catch (err: any) {
      toast({
        title: "Failed to save configuration",
        description: err?.message || "Server rejected the update.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDiscard = (scope: MobileNavScope) => {
    setDraftConfigs((prev) => ({
      ...prev,
      [scope]: cloneConfig(savedConfigs[scope]),
    }));
    toast({
      title: "Unsaved changes discarded",
      description: `Reverted ${scope === "user" ? "User Panel" : "Admin Panel"} draft to saved v${savedConfigs[scope].configuration_version}.`,
    });
  };

  const handleResetConfirm = async () => {
    if (!resetConfirmScope || !canWrite || resetting) return;
    const scope = resetConfirmScope;
    setResetting(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/admin/mobile-navigation/${scope}/reset`, {
        method: "POST",
        headers,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success || !json?.config) {
        throw new Error(json?.error || `Reset failed (${res.status})`);
      }

      setSavedConfigs((prev) => ({ ...prev, [scope]: cloneConfig(json.config) }));
      setDraftConfigs((prev) => ({ ...prev, [scope]: cloneConfig(json.config) }));
      if (json.audit) {
        setAuditLogs((prev) => [json.audit, ...prev].slice(0, 50));
      }

      window.dispatchEvent(
        new CustomEvent("geflow:mobile-nav-updated", {
          detail: { scope, config: json.config },
        })
      );

      toast({
        title: "Reset to defaults complete",
        description: `${scope === "user" ? "User Panel" : "Admin Panel"} navigation restored to default layout (v${json.config.configuration_version}).`,
      });
    } catch (err: any) {
      toast({
        title: "Reset failed",
        description: err?.message || "Unable to reset configuration.",
        variant: "destructive",
      });
    } finally {
      setResetting(false);
      setResetConfirmScope(null);
    }
  };

  const aiAvatarDirty = useMemo(() => {
    return (
      (aiAvatarSaved.avatar_url || "") !== (aiAvatarDraft.avatar_url || "") ||
      (aiAvatarSaved.display_name || "Maryam AI") !== (aiAvatarDraft.display_name || "Maryam AI") ||
      Boolean(aiAvatarSaved.enabled_on_mobile) !== Boolean(aiAvatarDraft.enabled_on_mobile)
    );
  }, [aiAvatarSaved, aiAvatarDraft]);

  const handleAiAvatarFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"].includes(file.type)) {
      toast({
        title: "Unsupported image format",
        description: "Please upload a PNG, JPG, WebP, or GIF image.",
        variant: "destructive",
      });
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      toast({
        title: "Image too large",
        description: "Please choose an image smaller than 4 MB.",
        variant: "destructive",
      });
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === "string" ? reader.result : "";
      if (!rawDataUrl) return;

      // Resize large photos cleanly in browser canvas so Supabase payload stays compact
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 256;
          const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
          const canvas = document.createElement("canvas");
          canvas.width = Math.max(64, Math.round((img.width || 128) * scale));
          canvas.height = Math.max(64, Math.round((img.height || 128) * scale));
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            const compressed = canvas.toDataURL(file.type === "image/png" ? "image/png" : "image/webp", 0.9);
            setAiAvatarDraft((prev) => ({ ...prev, avatar_url: compressed }));
            return;
          }
        } catch {
          /* fallback to original dataUrl */
        }
        setAiAvatarDraft((prev) => ({ ...prev, avatar_url: rawDataUrl }));
      };
      img.onerror = () => {
        setAiAvatarDraft((prev) => ({ ...prev, avatar_url: rawDataUrl }));
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  };

  const handleSaveAiAvatar = async () => {
    if (!canWrite || savingAiAvatar) return;
    setSavingAiAvatar(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch("/api/admin/ai-assistant/mobile-settings", {
        method: "PUT",
        headers,
        body: JSON.stringify({
          avatar_url: aiAvatarDraft.avatar_url || null,
          display_name: aiAvatarDraft.display_name || "Maryam AI",
          enabled_on_mobile: aiAvatarDraft.enabled_on_mobile !== false,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success || !json?.settings) {
        throw new Error(json?.error || `Failed to save AI avatar (${res.status})`);
      }
      setAiAvatarSaved(json.settings);
      setAiAvatarDraft(json.settings);
      cacheAiAssistantMobileSettings(json.settings);
      toast({
        title: "AI Assistant avatar synced",
        description: "Mobile AI Assistant avatar saved to database and pushed live to mobile users.",
      });
    } catch (err: any) {
      toast({
        title: "Save failed",
        description: err?.message || "Could not update AI Assistant mobile settings.",
        variant: "destructive",
      });
    } finally {
      setSavingAiAvatar(false);
    }
  };

  const handleResetAiAvatar = async () => {
    if (!canWrite || resettingAiAvatar) return;
    setResettingAiAvatar(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch("/api/admin/ai-assistant/mobile-settings/reset", {
        method: "POST",
        headers,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success || !json?.settings) {
        throw new Error(json?.error || "Failed to reset AI Assistant avatar.");
      }
      setAiAvatarSaved(json.settings);
      setAiAvatarDraft(json.settings);
      cacheAiAssistantMobileSettings(json.settings);
      toast({
        title: "AI Assistant avatar reset",
        description: "Restored default assistant avatar across mobile screens.",
      });
    } catch (err: any) {
      toast({
        title: "Reset failed",
        description: err?.message || "Could not reset AI Assistant avatar.",
        variant: "destructive",
      });
    } finally {
      setResettingAiAvatar(false);
    }
  };

  const renderScopeEditor = (scope: MobileNavScope) => {
    const draft = draftConfigs[scope];
    const isDirty = scope === "user" ? userDirty : adminDirty;
    const registry = getRegistryForScope(scope);
    const usedIds = new Set(draft.navigation_items.map((i) => i.catalog_id));
    const availableToAdd = registry.filter((r) => !usedIds.has(r.catalogId));
    const enabledCount = draft.navigation_items.filter((i) => i.enabled).length;
    const validation = validateMobileNavigationConfigPayload(scope, draft);
    const qaRegistry = getQuickActionsRegistryForScope(scope);

    const moveItem = (index: number, direction: -1 | 1) => {
      const target = index + direction;
      if (target < 0 || target >= draft.navigation_items.length) return;
      updateDraft(scope, (prev) => {
        const list = [...prev.navigation_items];
        const [moved] = list.splice(index, 1);
        list.splice(target, 0, moved);
        return {
          ...prev,
          navigation_items: list.map((item, idx) => ({ ...item, order: idx })),
        };
      });
    };

    const addFromRegistry = () => {
      const catId = selectedAddCatalogId[scope];
      const regEntry = registry.find((r) => r.catalogId === catId);
      if (!regEntry) return;
      const shouldEnable = enabledCount < draft.max_items;
      const newItem: MobileNavItemConfig = {
        id: `item-${regEntry.catalogId}`,
        catalog_id: regEntry.catalogId,
        label: regEntry.defaultLabel,
        icon: regEntry.defaultIcon,
        type: regEntry.type,
        route: regEntry.route,
        action_id: regEntry.actionId,
        order: draft.navigation_items.length,
        enabled: shouldEnable,
        allowed_roles: regEntry.allowedRoles ? [...regEntry.allowedRoles] : [],
        allowed_categories: [],
        required_permissions: regEntry.module ? [regEntry.module] : [],
        is_center_prominent: Boolean(regEntry.supportsCenterAccent),
      };
      updateDraft(scope, (prev) => ({
        ...prev,
        navigation_items: [...prev.navigation_items, newItem],
      }));
      setSelectedAddCatalogId((prev) => ({ ...prev, [scope]: "" }));
      if (!shouldEnable) {
        toast({
          title: "Added as disabled",
          description: `Primary bar already has ${draft.max_items} enabled items. Disable another item before enabling this one.`,
        });
      }
    };

    const previewItems = draft.navigation_items
      .filter((i) => i.enabled)
      .filter((i) => (i.action_id === "quick_add" || i.action_id === "admin_quick_actions" ? draft.quick_add_enabled : true))
      .slice(0, draft.max_items);

    const previewQuickActions = draft.quick_actions.filter((qa) => qa.enabled);

    return (
      <div className="space-y-5">
        {isDirty && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-700 dark:text-amber-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>You have unsaved changes for {scope === "user" ? "User Panel" : "Admin Panel"} mobile navigation.</span>
            </div>
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => handleDiscard(scope)}>
                <Undo2 className="h-3.5 w-3.5 mr-1.5" /> Discard
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!canWrite || saving || !validation.valid}
                onClick={() => handleSave(scope)}
                className="bg-sky-500 hover:bg-sky-600 text-white"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Save className="h-3.5 w-3.5 mr-1.5" />}
                Save Changes
              </Button>
            </div>
          </div>
        )}

        {!validation.valid && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300 space-y-1">
            <p className="font-bold">Configuration Validation Issues</p>
            <ul className="list-disc pl-4 space-y-0.5">
              {validation.errors.map((err, i) => (
                <li key={i}>{err}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="grid grid-cols-1 xl:grid-cols-[1fr_390px] gap-6 items-start">
          {/* Left Editor Column */}
          <div className="space-y-5 min-w-0">
            {/* Placement & Master Controls */}
            <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
              <div className="flex items-center justify-between gap-4 flex-wrap">
                <div>
                  <h2 className="text-base font-bold text-foreground">
                    {scope === "user" ? "User Panel" : "Admin Panel"} Navigation Placement
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Applies exclusively on mobile devices (&lt; 768px). Desktop layout remains unchanged.
                  </p>
                </div>
                <div className="flex items-center gap-2.5">
                  <Label htmlFor={`enable-${scope}`} className="text-xs font-semibold">
                    {draft.enabled ? "Enabled" : "Disabled"}
                  </Label>
                  <Switch
                    id={`enable-${scope}`}
                    checked={draft.enabled}
                    disabled={!canWrite}
                    onCheckedChange={(checked) =>
                      updateDraft(scope, (prev) => ({ ...prev, enabled: checked }))
                    }
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(["bottom", "top"] as const).map((pos) => {
                  const selected = draft.navigation_position === pos;
                  return (
                    <button
                      key={pos}
                      type="button"
                      disabled={!canWrite}
                      onClick={() =>
                        updateDraft(scope, (prev) => ({ ...prev, navigation_position: pos }))
                      }
                      className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                        selected
                          ? "border-sky-500 bg-sky-500/10 ring-1 ring-sky-500"
                          : "border-border hover:bg-muted/40"
                      } disabled:opacity-60`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-bold capitalize">{pos} Navigation Bar</span>
                        {pos === "bottom" && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-sky-500/15 text-sky-600 dark:text-sky-400">
                            DEFAULT
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        {pos === "bottom"
                          ? "Fixed thumb-friendly bar at bottom with safe-area padding."
                          : "Renders directly below the compact mobile header."}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Primary Navigation Items */}
            <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <h2 className="text-base font-bold text-foreground">Primary Navigation Items</h2>
                  <p className="text-xs text-muted-foreground">
                    Select and reorder up to 5 active items from the approved registry.
                  </p>
                </div>
                <span
                  className={`text-xs font-mono font-bold px-2.5 py-1 rounded-lg border ${
                    enabledCount > draft.max_items
                      ? "border-rose-500/40 bg-rose-500/10 text-rose-600"
                      : "border-border bg-muted/40 text-foreground"
                  }`}
                >
                  {enabledCount} / {draft.max_items} ACTIVE
                </span>
              </div>

              {/* Add Item from Registry */}
              <div className="flex flex-col sm:flex-row gap-2">
                <Select
                  value={selectedAddCatalogId[scope]}
                  onValueChange={(v) =>
                    setSelectedAddCatalogId((prev) => ({ ...prev, [scope]: v }))
                  }
                  disabled={!canWrite || availableToAdd.length === 0}
                >
                  <SelectTrigger className="flex-1">
                    <SelectValue
                      placeholder={
                        availableToAdd.length === 0
                          ? "All approved registry items already added"
                          : "Select an approved route or action to add..."
                      }
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {availableToAdd.map((entry) => (
                      <SelectItem key={entry.catalogId} value={entry.catalogId}>
                        {entry.defaultLabel} ({entry.type === "route" ? entry.route : `Action: ${entry.actionId}`})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!canWrite || !selectedAddCatalogId[scope]}
                  onClick={addFromRegistry}
                  className="shrink-0"
                >
                  <Plus className="h-4 w-4 mr-1.5" /> Add Item
                </Button>
              </div>

              {/* Reorderable Item List */}
              <div className="space-y-2.5">
                {draft.navigation_items.map((item, idx) => {
                  const rulesExpanded = expandedRulesId === `${scope}:${item.id}`;
                  return (
                    <div
                      key={item.id}
                      draggable={canWrite}
                      onDragStart={() => setDragIndex(idx)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (dragIndex === null || dragIndex === idx || !canWrite) return;
                        updateDraft(scope, (prev) => {
                          const list = [...prev.navigation_items];
                          const [moved] = list.splice(dragIndex, 1);
                          list.splice(idx, 0, moved);
                          return {
                            ...prev,
                            navigation_items: list.map((x, i) => ({ ...x, order: i })),
                          };
                        });
                        setDragIndex(null);
                      }}
                      className="rounded-xl border border-border bg-background/60 p-3 space-y-3"
                    >
                      <div className="flex flex-wrap items-center gap-2.5">
                        <GripVertical className="h-4 w-4 text-muted-foreground cursor-grab shrink-0" />

                        <div className="h-9 w-9 rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                          <MobileNavIcon icon={item.icon} className="h-4 w-4" />
                        </div>

                        <div className="flex-1 min-w-[150px] grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <Input
                            aria-label={`Label for ${item.catalog_id}`}
                            value={item.label}
                            maxLength={24}
                            disabled={!canWrite}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateDraft(scope, (prev) => ({
                                ...prev,
                                navigation_items: prev.navigation_items.map((x) =>
                                  x.id === item.id ? { ...x, label: val } : x
                                ),
                              }));
                            }}
                            className="h-9 text-xs font-semibold"
                          />
                          <Select
                            value={item.icon}
                            disabled={!canWrite}
                            onValueChange={(val) =>
                              updateDraft(scope, (prev) => ({
                                ...prev,
                                navigation_items: prev.navigation_items.map((x) =>
                                  x.id === item.id ? { ...x, icon: val as ApprovedMobileNavIcon } : x
                                ),
                              }))
                            }
                          >
                            <SelectTrigger className="h-9 text-xs">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent className="max-h-60">
                              {APPROVED_MOBILE_NAV_ICONS.map((iconKey) => (
                                <SelectItem key={iconKey} value={iconKey}>
                                  <span className="inline-flex items-center gap-2">
                                    <MobileNavIcon icon={iconKey} className="h-3.5 w-3.5" />
                                    {iconKey}
                                  </span>
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="flex items-center gap-1 ml-auto">
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            disabled={!canWrite || idx === 0}
                            onClick={() => moveItem(idx, -1)}
                            aria-label={`Move ${item.label} up`}
                            className="h-8 w-8"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            disabled={!canWrite || idx === draft.navigation_items.length - 1}
                            onClick={() => moveItem(idx, 1)}
                            aria-label={`Move ${item.label} down`}
                            className="h-8 w-8"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </Button>
                          <Switch
                            checked={item.enabled}
                            disabled={!canWrite}
                            aria-label={`Enable ${item.label}`}
                            onCheckedChange={(checked) => {
                              if (checked && enabledCount >= draft.max_items) {
                                toast({
                                  title: `Maximum ${draft.max_items} items allowed`,
                                  description: "Disable an active item before enabling another.",
                                  variant: "destructive",
                                });
                                return;
                              }
                              updateDraft(scope, (prev) => ({
                                ...prev,
                                navigation_items: prev.navigation_items.map((x) =>
                                  x.id === item.id ? { ...x, enabled: checked } : x
                                ),
                              }));
                            }}
                          />
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            disabled={!canWrite}
                            onClick={() =>
                              updateDraft(scope, (prev) => ({
                                ...prev,
                                navigation_items: prev.navigation_items
                                  .filter((x) => x.id !== item.id)
                                  .map((x, i) => ({ ...x, order: i })),
                              }))
                            }
                            aria-label={`Remove ${item.label}`}
                            className="h-8 w-8 text-rose-500 hover:text-rose-600"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground flex-wrap">
                        <span className="font-mono">
                          {item.type === "route"
                            ? `Route: ${item.route}`
                            : `Action: ${item.action_id}`}
                        </span>
                        {scope === "user" && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedRulesId(rulesExpanded ? null : `${scope}:${item.id}`)
                            }
                            className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
                          >
                            Visibility Rules ({item.allowed_roles.length || "All roles"})
                            {rulesExpanded ? (
                              <ChevronUp className="h-3 w-3" />
                            ) : (
                              <ChevronDown className="h-3 w-3" />
                            )}
                          </button>
                        )}
                      </div>

                      {scope === "user" && rulesExpanded && (
                        <div className="pt-2 border-t border-border/70 space-y-2.5 text-xs">
                          <div>
                            <p className="text-[11px] font-semibold text-muted-foreground mb-1.5">
                              Allowed Roles (server permissions always enforced independently)
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {KNOWN_STAFF_ROLES.map((role) => {
                                const activeRole = item.allowed_roles.includes(role);
                                return (
                                  <button
                                    key={role}
                                    type="button"
                                    disabled={!canWrite}
                                    onClick={() =>
                                      updateDraft(scope, (prev) => ({
                                        ...prev,
                                        navigation_items: prev.navigation_items.map((x) => {
                                          if (x.id !== item.id) return x;
                                          const nextRoles: KnownStaffRole[] = activeRole
                                            ? x.allowed_roles.filter((r) => r !== role)
                                            : [...x.allowed_roles, role];
                                          return { ...x, allowed_roles: nextRoles };
                                        }),
                                      }))
                                    }
                                    className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold capitalize cursor-pointer ${
                                      activeRole
                                        ? "bg-sky-500/15 border-sky-500 text-sky-600 dark:text-sky-400"
                                        : "border-border text-muted-foreground"
                                    }`}
                                  >
                                    {role}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {categoryOptions.length > 0 && (
                            <div>
                              <p className="text-[11px] font-semibold text-muted-foreground mb-1.5">
                                Business Categories (leave empty for all categories)
                              </p>
                              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                                {categoryOptions.slice(0, 12).map((cat) => {
                                  const selectedCat = item.allowed_categories.includes(cat);
                                  return (
                                    <button
                                      key={cat}
                                      type="button"
                                      disabled={!canWrite}
                                      onClick={() =>
                                        updateDraft(scope, (prev) => ({
                                          ...prev,
                                          navigation_items: prev.navigation_items.map((x) => {
                                            if (x.id !== item.id) return x;
                                            const nextCats = selectedCat
                                              ? x.allowed_categories.filter((c) => c !== cat)
                                              : [...x.allowed_categories, cat];
                                            return { ...x, allowed_categories: nextCats };
                                          }),
                                        }))
                                      }
                                      className={`px-2 py-0.5 rounded-md border text-[10px] font-medium cursor-pointer ${
                                        selectedCat
                                          ? "bg-violet-500/15 border-violet-500 text-violet-600 dark:text-violet-300"
                                          : "border-border text-muted-foreground"
                                      }`}
                                    >
                                      {cat}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Quick Add / Quick Actions Section */}
            <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-bold text-foreground">
                    {scope === "user" ? "Quick Add Menu Configuration" : "Admin Quick Actions Configuration"}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Only registered workflows are selectable. Backend permissions are verified on execution.
                  </p>
                </div>
                <Switch
                  checked={draft.quick_add_enabled}
                  disabled={!canWrite}
                  aria-label="Enable quick actions menu"
                  onCheckedChange={(checked) =>
                    updateDraft(scope, (prev) => ({ ...prev, quick_add_enabled: checked }))
                  }
                />
              </div>

              <div className="space-y-2">
                {draft.quick_actions.map((qa, idx) => {
                  const regQa = qaRegistry.find((r) => r.actionId === qa.action_id);
                  return (
                    <div
                      key={qa.id}
                      className="rounded-xl border border-border/80 bg-background/60 p-3 flex flex-wrap items-center gap-2.5"
                    >
                      <div className="h-8 w-8 rounded-lg bg-muted flex items-center justify-center shrink-0">
                        <MobileNavIcon icon={qa.icon} className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                      </div>
                      <div className="flex-1 min-w-[160px]">
                        <Input
                          value={qa.label}
                          maxLength={32}
                          disabled={!canWrite}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateDraft(scope, (prev) => ({
                              ...prev,
                              quick_actions: prev.quick_actions.map((x) =>
                                x.id === qa.id ? { ...x, label: val } : x
                              ),
                            }));
                          }}
                          className="h-8 text-xs font-semibold"
                        />
                        <p className="text-[10px] text-muted-foreground font-mono mt-0.5 truncate">
                          {regQa?.description || qa.route}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 ml-auto">
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          disabled={!canWrite || idx === 0}
                          onClick={() =>
                            updateDraft(scope, (prev) => {
                              const list = [...prev.quick_actions];
                              const [m] = list.splice(idx, 1);
                              list.splice(idx - 1, 0, m);
                              return {
                                ...prev,
                                quick_actions: list.map((x, i) => ({ ...x, order: i })),
                              };
                            })
                          }
                          className="h-8 w-8"
                          aria-label={`Move ${qa.label} up`}
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          disabled={!canWrite || idx === draft.quick_actions.length - 1}
                          onClick={() =>
                            updateDraft(scope, (prev) => {
                              const list = [...prev.quick_actions];
                              const [m] = list.splice(idx, 1);
                              list.splice(idx + 1, 0, m);
                              return {
                                ...prev,
                                quick_actions: list.map((x, i) => ({ ...x, order: i })),
                              };
                            })
                          }
                          className="h-8 w-8"
                          aria-label={`Move ${qa.label} down`}
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </Button>
                        <Switch
                          checked={qa.enabled}
                          disabled={!canWrite}
                          aria-label={`Enable ${qa.label}`}
                          onCheckedChange={(checked) =>
                            updateDraft(scope, (prev) => ({
                              ...prev,
                              quick_actions: prev.quick_actions.map((x) =>
                                x.id === qa.id ? { ...x, enabled: checked } : x
                              ),
                            }))
                          }
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* AI Assistant Mobile Avatar Settings (Synced with Supabase Table ai_assistant_mobile_settings) */}
            {scope === "user" && (
              <div className="rounded-2xl border border-border bg-card p-5 space-y-4">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-3">
                    <AiAssistantAvatarBadge
                      avatarUrl={aiAvatarDraft.avatar_url}
                      displayName={aiAvatarDraft.display_name}
                      sizeClassName="h-11 w-11"
                      iconClassName="h-5 w-5"
                    />
                    <div>
                      <h2 className="text-base font-bold text-foreground flex items-center gap-2">
                        AI Assistant Mobile Avatar
                        {aiAvatarDirty && (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30">
                            UNSAVED
                          </span>
                        )}
                      </h2>
                      <p className="text-xs text-muted-foreground">
                        Shown as a compact floating assistant avatar on mobile &amp; small screen devices (synced to database).
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Label htmlFor="enable-mobile-ai-avatar" className="text-xs font-semibold">
                      {aiAvatarDraft.enabled_on_mobile ? "Visible" : "Hidden"}
                    </Label>
                    <Switch
                      id="enable-mobile-ai-avatar"
                      checked={aiAvatarDraft.enabled_on_mobile !== false}
                      disabled={!canWrite}
                      onCheckedChange={(checked) =>
                        setAiAvatarDraft((prev) => ({ ...prev, enabled_on_mobile: checked }))
                      }
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="ai-avatar-display-name" className="text-xs font-semibold">
                      Assistant Label
                    </Label>
                    <Input
                      id="ai-avatar-display-name"
                      value={aiAvatarDraft.display_name}
                      maxLength={40}
                      disabled={!canWrite}
                      onChange={(e) =>
                        setAiAvatarDraft((prev) => ({ ...prev, display_name: e.target.value }))
                      }
                      placeholder="Maryam AI"
                      className="h-9 text-xs"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ai-avatar-url-input" className="text-xs font-semibold">
                      Avatar Image URL or Upload
                    </Label>
                    <div className="flex items-center gap-2">
                      <Input
                        id="ai-avatar-url-input"
                        value={aiAvatarDraft.avatar_url || ""}
                        disabled={!canWrite}
                        onChange={(e) =>
                          setAiAvatarDraft((prev) => ({
                            ...prev,
                            avatar_url: e.target.value || null,
                          }))
                        }
                        placeholder="https://... or upload image"
                        className="h-9 text-xs flex-1"
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={!canWrite}
                        onClick={() => aiAvatarFileRef.current?.click()}
                        className="h-9 px-3 text-xs shrink-0 gap-1.5"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        Upload
                      </Button>
                      <input
                        ref={aiAvatarFileRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        onChange={handleAiAvatarFileUpload}
                        className="hidden"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/70 flex-wrap">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={!canWrite || resettingAiAvatar}
                    onClick={handleResetAiAvatar}
                    className="text-xs text-muted-foreground hover:text-foreground gap-1.5"
                  >
                    {resettingAiAvatar ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RotateCcw className="h-3.5 w-3.5" />
                    )}
                    Reset Avatar
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!canWrite || savingAiAvatar}
                    onClick={handleSaveAiAvatar}
                    className="bg-gradient-to-r from-violet-600 to-sky-500 hover:from-violet-500 hover:to-sky-400 text-white font-bold gap-1.5"
                  >
                    {savingAiAvatar ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ImagePlus className="h-3.5 w-3.5" />
                    )}
                    Save AI Avatar
                  </Button>
                </div>
              </div>
            )}

            {/* Footer Action Buttons */}
            <div className="rounded-2xl border border-border bg-card p-4 flex items-center justify-between gap-3 flex-wrap">
              <Button
                type="button"
                variant="outline"
                disabled={!canWrite || resetting}
                onClick={() => setResetConfirmScope(scope)}
                className="text-rose-600 border-rose-500/30 hover:bg-rose-500/10"
              >
                <RotateCcw className="h-4 w-4 mr-1.5" /> Reset to Defaults
              </Button>
              <div className="flex items-center gap-2 ml-auto">
                <Button
                  type="button"
                  variant="outline"
                  disabled={!isDirty || saving}
                  onClick={() => handleDiscard(scope)}
                >
                  <Undo2 className="h-4 w-4 mr-1.5" /> Discard Unsaved Changes
                </Button>
                <Button
                  type="button"
                  disabled={!canWrite || saving || !validation.valid}
                  onClick={() => handleSave(scope)}
                  className="bg-sky-500 hover:bg-sky-600 text-white font-bold"
                >
                  {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
                  Save Changes
                </Button>
              </div>
            </div>
          </div>

          {/* Right Live Mobile Preview Column */}
          <div className="rounded-2xl border border-border bg-card p-4 space-y-4 xl:sticky xl:top-6">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-sky-500" />
                <h3 className="text-sm font-bold text-foreground">
                  {scope === "user" ? "User Panel Preview" : "Admin Panel Preview"}
                </h3>
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setPreviewQuickOpen((v) => !v)}
                className="h-7 px-2.5 text-[11px]"
              >
                {previewQuickOpen ? "Close Sheet" : "Preview Quick Menu"}
              </Button>
            </div>

            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-muted/60">
              {(Object.keys(VIEWPORT_WIDTHS) as ViewportSizeKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setViewportPreset(key)}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold cursor-pointer ${
                    viewportPreset === key
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground"
                  }`}
                >
                  {VIEWPORT_WIDTHS[key].label.split(" ")[0]}
                </button>
              ))}
            </div>

            {/* Simulated Mobile Viewport Frame (Non-destructive) */}
            <div className="flex justify-center overflow-x-auto py-1">
              <div
                style={{ width: `${VIEWPORT_WIDTHS[viewportPreset].widthPx}px` }}
                className="rounded-[28px] border-4 border-slate-800 dark:border-slate-700 bg-background shadow-xl overflow-hidden flex flex-col h-[560px] relative transition-all"
              >
                {/* Compact Mobile Header Preview */}
                <div className="h-12 px-3 border-b border-border flex items-center justify-between bg-background shrink-0">
                  <div className="flex items-center gap-1.5">
                    <div className="h-6 w-6 rounded-lg bg-gradient-to-br from-violet-500 to-sky-500 text-white text-[10px] font-black flex items-center justify-center">
                      G
                    </div>
                    <span className="text-xs font-bold truncate">
                      {scope === "admin" ? "GeFlow Admin" : "GeFlow AI"}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <Search className="h-3.5 w-3.5" />
                    {scope === "user" && (
                      <span className="h-6 w-6 rounded-md bg-gradient-to-r from-violet-600 to-sky-500 text-white flex items-center justify-center">
                        <Sparkles className="h-3 w-3" />
                      </span>
                    )}
                    <Bell className="h-3.5 w-3.5" />
                    <span className="h-6 w-6 rounded-full bg-primary/20 text-primary text-[10px] font-bold flex items-center justify-center">
                      {scope === "admin" ? "A" : "U"}
                    </span>
                    <Menu className="h-4 w-4" />
                  </div>
                </div>

                {/* Top Navigation Preview */}
                {draft.enabled && draft.navigation_position === "top" && previewItems.length > 0 && (
                  <div
                    className="grid border-b border-border bg-background/95 px-1 py-1 shrink-0"
                    style={{ gridTemplateColumns: `repeat(${previewItems.length}, minmax(0, 1fr))` }}
                  >
                    {previewItems.map((it, i) => (
                      <div
                        key={it.id}
                        className={`flex flex-col items-center justify-center py-1 rounded-lg ${
                          i === 0 ? "bg-sky-500/12 text-sky-600 dark:text-sky-400" : "text-muted-foreground"
                        }`}
                      >
                        <MobileNavIcon icon={it.icon} className="h-4 w-4" />
                        <span className="text-[9px] font-semibold truncate max-w-full px-0.5 mt-0.5">
                          {it.label}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Simulated Workspace Canvas */}
                <div className="flex-1 p-3 space-y-2.5 overflow-y-auto bg-muted/20">
                  <div className="rounded-xl border border-border bg-card p-3">
                    <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
                      {scope === "user" ? "User Workspace" : "Admin Console"}
                    </p>
                    <p className="text-xs font-bold mt-0.5">
                      {draft.enabled
                        ? `${draft.navigation_position.toUpperCase()} Bar Active (${previewItems.length} items)`
                        : "Mobile Bar Disabled (Drawer Only)"}
                    </p>
                    <p className="text-[11px] text-muted-foreground mt-1">
                      Preview mode is read-only. Tapping Quick Menu previews the configured action sheet safely.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="h-16 rounded-xl border border-border bg-card p-2.5">
                      <div className="h-2 w-12 rounded bg-muted" />
                      <div className="h-4 w-16 rounded bg-sky-500/20 mt-2" />
                    </div>
                    <div className="h-16 rounded-xl border border-border bg-card p-2.5">
                      <div className="h-2 w-14 rounded bg-muted" />
                      <div className="h-4 w-12 rounded bg-emerald-500/20 mt-2" />
                    </div>
                  </div>
                </div>

                {/* Live Mobile Floating AI Assistant Avatar Preview (User Panel) */}
                {scope === "user" && aiAvatarDraft.enabled_on_mobile !== false && (
                  <div
                    className={`absolute right-3 z-10 pointer-events-none ${
                      draft.enabled && draft.navigation_position === "bottom" ? "bottom-16" : "bottom-3"
                    }`}
                    title={aiAvatarDraft.display_name || "Maryam AI"}
                  >
                    <AiAssistantAvatarBadge
                      avatarUrl={aiAvatarDraft.avatar_url}
                      displayName={aiAvatarDraft.display_name}
                      sizeClassName="h-9 w-9"
                      iconClassName="h-4 w-4"
                      className="ring-2 ring-background shadow-lg"
                    />
                  </div>
                )}

                {/* Preview Quick Sheet Overlay */}
                {previewQuickOpen && draft.quick_add_enabled && (
                  <div className="absolute inset-x-0 bottom-0 top-16 bg-black/40 flex items-end z-20">
                    <div className="w-full rounded-t-2xl bg-card border-t border-border p-3 space-y-1.5 max-h-[70%] overflow-y-auto">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-xs font-bold">
                          {scope === "admin" ? "Admin Quick Actions" : "Quick Add"}
                        </span>
                        <button
                          type="button"
                          onClick={() => setPreviewQuickOpen(false)}
                          className="text-[11px] text-sky-500 font-semibold cursor-pointer"
                        >
                          Close
                        </button>
                      </div>
                      {previewQuickActions.length === 0 ? (
                        <p className="text-[11px] text-muted-foreground py-3 text-center">
                          No quick actions enabled.
                        </p>
                      ) : (
                        previewQuickActions.map((qa) => (
                          <div
                            key={qa.id}
                            className="flex items-center gap-2 p-2 rounded-lg border border-border/70 bg-background text-xs"
                          >
                            <MobileNavIcon icon={qa.icon} className="h-3.5 w-3.5 text-sky-500" />
                            <span className="font-medium truncate">{qa.label}</span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}

                {/* Bottom Navigation Preview */}
                {draft.enabled && draft.navigation_position === "bottom" && previewItems.length > 0 && (
                  <div
                    className="grid border-t border-border bg-background/95 px-1 py-1.5 shrink-0"
                    style={{ gridTemplateColumns: `repeat(${previewItems.length}, minmax(0, 1fr))` }}
                  >
                    {previewItems.map((it, i) => {
                      const isCenter =
                        Boolean(it.is_center_prominent) ||
                        it.action_id === "quick_add" ||
                        it.action_id === "admin_quick_actions";
                      if (isCenter) {
                        return (
                          <button
                            key={it.id}
                            type="button"
                            onClick={() => setPreviewQuickOpen(true)}
                            className="flex flex-col items-center justify-center cursor-pointer"
                          >
                            <span className="h-7 w-7 rounded-xl bg-gradient-to-br from-sky-500 to-blue-600 text-white flex items-center justify-center shadow-xs">
                              <MobileNavIcon icon={it.icon} className="h-3.5 w-3.5" />
                            </span>
                            <span className="text-[9px] font-bold text-sky-600 dark:text-sky-400 truncate max-w-full mt-0.5">
                              {it.label}
                            </span>
                          </button>
                        );
                      }
                      return (
                        <div
                          key={it.id}
                          className={`flex flex-col items-center justify-center py-0.5 rounded-lg ${
                            i === 0 ? "text-sky-600 dark:text-sky-400 font-bold" : "text-muted-foreground"
                          }`}
                        >
                          <MobileNavIcon icon={it.icon} className="h-4 w-4" />
                          <span className="text-[9px] truncate max-w-full px-0.5 mt-0.5">{it.label}</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  };

  if (loading) {
    return (
      <PanelLayout navItems={ADMIN_NAV} {...ADMIN_IDENTITY} isAdmin>
        <div className="space-y-5">
          <Skeleton className="h-9 w-72" />
          <Skeleton className="h-4 w-96" />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Skeleton className="h-24 rounded-2xl" />
            <Skeleton className="h-24 rounded-2xl" />
            <Skeleton className="h-24 rounded-2xl" />
            <Skeleton className="h-24 rounded-2xl" />
          </div>
          <Skeleton className="h-96 rounded-2xl" />
        </div>
      </PanelLayout>
    );
  }

  return (
    <PanelLayout navItems={ADMIN_NAV} {...ADMIN_IDENTITY} isAdmin>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
            Mobile Navigation Management
          </h1>
          <p className="text-sm text-muted-foreground mt-1 max-w-3xl">
            Configure mobile navigation for GeFlow AI users and administrators. Manage navigation
            placement, available items, ordering, visibility, and mobile quick actions without
            changing the desktop experience.
          </p>
        </div>

        {!canWrite && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 flex items-center gap-2.5 text-xs text-amber-700 dark:text-amber-300">
            <Shield className="h-4 w-4 shrink-0" />
            <span>
              Signed in with read-only role (<strong>{adminRole}</strong>). You can view current
              configurations and audit logs, while saving or resetting requires write permissions.
            </span>
          </div>
        )}

        {/* Real Configuration Overview Cards (No fabricated stats) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          <div className="rounded-2xl border border-border bg-card p-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              User Panel Mobile Nav
            </p>
            <p className="text-lg font-bold mt-1 font-mono tabular-nums">
              {savedConfigs.user.enabled ? "Active" : "Disabled"} •{" "}
              <span className="uppercase">{savedConfigs.user.navigation_position}</span>
            </p>
            <p className="text-xs text-muted-foreground mt-1 font-mono tabular-nums">
              {savedConfigs.user.navigation_items.filter((i) => i.enabled).length} /{" "}
              {savedConfigs.user.max_items} items • v{savedConfigs.user.configuration_version}
            </p>
          </div>

          <div className="rounded-2xl border border-border bg-card p-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Admin Panel Mobile Nav
            </p>
            <p className="text-lg font-bold mt-1 font-mono tabular-nums">
              {savedConfigs.admin.enabled ? "Active" : "Disabled"} •{" "}
              <span className="uppercase">{savedConfigs.admin.navigation_position}</span>
            </p>
            <p className="text-xs text-muted-foreground mt-1 font-mono tabular-nums">
              {savedConfigs.admin.navigation_items.filter((i) => i.enabled).length} /{" "}
              {savedConfigs.admin.max_items} items • v{savedConfigs.admin.configuration_version}
            </p>
          </div>

          <div className="rounded-2xl border border-border bg-card p-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Last Configuration Update
            </p>
            <p className="text-sm font-bold mt-1.5 font-mono tabular-nums">
              {latestUpdateMeta.updatedAt
                ? new Date(latestUpdateMeta.updatedAt).toLocaleString()
                : "Default"}
            </p>
            <p className="text-xs text-muted-foreground mt-1">Persisted server configuration</p>
          </div>

          <div className="rounded-2xl border border-border bg-card p-4">
            <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Last Updated By
            </p>
            <p className="text-sm font-bold mt-1.5 truncate" title={latestUpdateMeta.updatedBy}>
              {latestUpdateMeta.updatedBy}
            </p>
            <p className="text-xs text-muted-foreground mt-1">Audit trail active</p>
          </div>
        </div>

        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as "user" | "admin" | "audit")}>
          <TabsList className="bg-card border border-border rounded-xl p-1 inline-flex flex-wrap h-auto gap-1">
            <TabsTrigger value="user" className="rounded-lg gap-2 font-semibold">
              <Smartphone className="h-4 w-4" />
              User Panel Mobile Navigation
              {userDirty && <span className="h-2 w-2 rounded-full bg-amber-500" />}
            </TabsTrigger>
            <TabsTrigger value="admin" className="rounded-lg gap-2 font-semibold">
              <SlidersHorizontal className="h-4 w-4" />
              Admin Panel Mobile Navigation
              {adminDirty && <span className="h-2 w-2 rounded-full bg-amber-500" />}
            </TabsTrigger>
            <TabsTrigger value="audit" className="rounded-lg gap-2 font-semibold">
              <History className="h-4 w-4" />
              Audit History ({auditLogs.length})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="user" className="mt-5">
            {renderScopeEditor("user")}
          </TabsContent>

          <TabsContent value="admin" className="mt-5">
            {renderScopeEditor("admin")}
          </TabsContent>

          <TabsContent value="audit" className="mt-5">
            <div className="rounded-2xl border border-border bg-card overflow-hidden">
              <div className="p-4 border-b border-border flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold">Configuration Version &amp; Audit History</h2>
                  <p className="text-xs text-muted-foreground">
                    Every configuration save or reset is versioned and logged server-side.
                  </p>
                </div>
              </div>
              {auditLogs.length === 0 ? (
                <div className="p-8 text-center text-xs text-muted-foreground">
                  No configuration modifications recorded yet. Defaults are currently active.
                </div>
              ) : (
                <div className="divide-y divide-border overflow-x-auto">
                  {auditLogs.map((log) => (
                    <div
                      key={log.id}
                      className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-bold uppercase px-2 py-0.5 rounded bg-muted text-foreground">
                            {log.scope}
                          </span>
                          <span className="font-mono font-bold text-sky-600 dark:text-sky-400">
                            v{log.configuration_version}
                          </span>
                          <span className="capitalize font-semibold">{log.action}</span>
                        </div>
                        <p className="text-foreground font-medium">{log.summary}</p>
                        <p className="text-[11px] text-muted-foreground">
                          Actor: {log.actor_email || log.actor_id} ({log.actor_role || "admin"})
                        </p>
                      </div>
                      <span className="text-[11px] font-mono tabular-nums text-muted-foreground shrink-0">
                        {new Date(log.created_at).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </div>

      <AlertDialog
        open={Boolean(resetConfirmScope)}
        onOpenChange={(open) => {
          if (!open) setResetConfirmScope(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset mobile navigation to defaults?</AlertDialogTitle>
            <AlertDialogDescription>
              This will restore the{" "}
              <strong>{resetConfirmScope === "user" ? "User Panel" : "Admin Panel"}</strong> mobile
              navigation bar, ordering, and quick actions back to their default configuration and
              publish a new version immediately.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={resetting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={resetting}
              onClick={handleResetConfirm}
              className="bg-rose-500 hover:bg-rose-600 text-white"
            >
              {resetting ? "Resetting..." : "Reset to Defaults"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PanelLayout>
  );
}

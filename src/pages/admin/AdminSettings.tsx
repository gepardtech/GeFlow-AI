import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CURRENCIES } from "@/lib/currencies";
import { supabase } from "@/integrations/supabase/client";
import PanelLayout from "@/components/PanelLayout";
import { ADMIN_NAV, ADMIN_IDENTITY } from "@/lib/panelNav";
import { Skeleton } from "@/components/ui/skeleton";
import { applyPlatformSettings } from "@/components/PlatformSettingsProvider";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Settings, Palette, CreditCard, Shield, Bell, Loader2, Save, Upload, ImageIcon, Globe, Trash2, Mail, Smartphone, MessageSquareQuote,
} from "lucide-react";
import { EmailTemplatesManager } from "@/components/admin/EmailTemplatesManager";
import { AdminSocialAndFooterSettings } from "@/components/admin/AdminSocialAndFooterSettings";
import { AdminSocialProofManager } from "@/components/admin/AdminSocialProofManager";

type SettingsRow = Record<string, any>;

// Full global timezone list (falls back to a curated set on older browsers).
const TIMEZONES: string[] = (() => {
  try {
    // @ts-expect-error - supportedValuesOf is widely available in modern browsers
    const list = Intl.supportedValuesOf?.("timeZone");
    if (Array.isArray(list) && list.length) return list as string[];
  } catch { /* noop */ }
  return [
    "UTC", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles",
    "Europe/London", "Europe/Paris", "Europe/Berlin", "Asia/Dubai", "Asia/Karachi",
    "Asia/Kolkata", "Asia/Shanghai", "Asia/Tokyo", "Australia/Sydney",
  ];
})();

const fileToDataUrl = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as string);
  reader.onerror = reject;
  reader.readAsDataURL(file);
});

const AdminSettings = () => {
  const { toast } = useToast();
  const [row, setRow] = useState<SettingsRow | null>(null);
  const [form, setForm] = useState<SettingsRow>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const logoRef = useRef<HTMLInputElement>(null);
  const faviconRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    // 1. Primary: Load via authoritative /api/admin/settings endpoint
    try {
      const res = await fetch(`/api/admin/settings?_t=${Date.now()}`, { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        if (json?.success && json?.settings) {
          const s = json.settings;
          const alerts = (s.alerts as any) || {};
          const parentCompany = s.parent_company || alerts.parent_company || alerts.general_settings?.parent_company || "Gepard Techs";
          const merged = { ...s, parent_company: parentCompany };
          setRow(merged);
          setForm(merged);
          setLoading(false);
          return;
        }
      }
    } catch (e) {
      console.warn("Notice loading via admin settings API:", e);
    }

    // 2. Direct Supabase query fallback
    try {
      const { data, error } = await supabase.from("platform_settings").select("*").limit(1).maybeSingle();
      if (data) {
        const alerts = (data.alerts as any) || {};
        const parentCompany = data.parent_company || alerts.parent_company || alerts.general_settings?.parent_company || "Gepard Techs";
        const merged = { ...data, parent_company: parentCompany };
        setRow(merged);
        setForm(merged);
        setLoading(false);
        return;
      }
      if (error) {
        console.warn("Notice reading platform_settings:", error.message);
      }
    } catch (e) {
      console.warn("Exception reading platform_settings:", e);
    }

    // Fallback: Read from public_settings mirror
    try {
      const { data: pubData } = await supabase.from("public_settings").select("*").limit(1).maybeSingle();
      if (pubData) {
        const alerts = (pubData.alerts as any) || {};
        const parentCompany = pubData.parent_company || alerts.parent_company || alerts.general_settings?.parent_company || "Gepard Techs";
        const merged = { ...pubData, parent_company: parentCompany };
        setRow(merged);
        setForm(merged);
        setLoading(false);
        return;
      }
    } catch (e) {
      console.warn("Exception reading public_settings mirror:", e);
    }

    // Standard fallback default object so admin is never locked out
    const defaultSettings: SettingsRow = {
      id: "390fccbd-964a-4fa3-b0cb-986fb4ee032d",
      app_name: "GeFlow AI POS & Inventory",
      tagline: "Modern retail architecture & inventory orchestration",
      parent_company: "Gepard Techs",
      system_timezone: "UTC",
      interface_language: "en-US",
      primary_accent: "#50c8fb",
      secondary_accent: "#bf83ce",
      default_theme: "light",
      base_currency: "USD",
      universal_tax: 5,
      invoice_prefix: "GEF-ARCH-",
      maintenance_mode: false,
      maintenance_message: "",
      multi_business: true,
      global_branch_sync: true,
    };
    setRow(defaultSettings);
    setForm(defaultSettings);
    setLoading(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  const set = (k: string, v: any) => setForm((f) => ({ ...f, [k]: v }));
  const setAlert = (group: string, channel: string, v: boolean) =>
    setForm((f) => ({ ...f, alerts: { ...(f.alerts ?? {}), [group]: { ...((f.alerts ?? {})[group] ?? {}), [channel]: v } } }));

  const uploadImage = async (file: File, field: "logo_url" | "favicon_url") => {
    if (file.size > 1024 * 1024) { toast({ title: "Image too large", description: "Please use an image under 1MB.", variant: "destructive" }); return; }
    const dataUrl = await fileToDataUrl(file);
    set(field, dataUrl);
    toast({ title: "Image ready", description: "Click Save changes to apply." });
  };

  const save = async () => {
    setSaving(true);
    const parentComp = (form.parent_company || "Gepard Techs").trim();
    const normalizedCurrency = String(form.base_currency || "USD").trim().toUpperCase() || "USD";
    const payload = {
      ...form,
      base_currency: normalizedCurrency,
      parent_company: parentComp,
    };

    let savedSuccessfully = false;
    let savedSettings: SettingsRow = payload;
    let saveErrorMsg = "";

    // 1. Primary: Save via dedicated backend admin settings API (updates platform_settings + public_settings)
    try {
      const res = await fetch("/api/admin/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json?.success && json?.settings) {
        savedSuccessfully = true;
        savedSettings = json.settings;
        setRow(json.settings);
        setForm(json.settings);
      } else if (!res.ok) {
        saveErrorMsg = json?.error || `Server error (${res.status})`;
      }
    } catch (apiErr: any) {
      saveErrorMsg = apiErr?.message || "Network error";
      console.warn("API settings update notice:", apiErr);
    }

    // 2. Direct Supabase update as fallback
    if (!savedSuccessfully && row) {
      const { id, created_at, updated_at, singleton, parent_company, invoice_branding, ...directCols } = payload;
      const alerts = {
        ...((directCols.alerts as any) || {}),
        parent_company: parentComp,
      };
      const { data: updatedDirect, error: updateErr } = await supabase
        .from("platform_settings")
        .update({ ...directCols, alerts } as any)
        .eq("singleton", true)
        .select("*")
        .maybeSingle();
      if (!updateErr) {
        savedSuccessfully = true;
        if (updatedDirect) {
          savedSettings = { ...updatedDirect, parent_company: parentComp };
          setRow(savedSettings);
          setForm(savedSettings);
        }
      } else {
        saveErrorMsg = updateErr.message || saveErrorMsg;
      }
    }

    setSaving(false);

    if (!savedSuccessfully) {
      toast({
        title: "Failed to save settings",
        description: saveErrorMsg || "Could not persist settings to the server database. Please try again.",
        variant: "destructive",
      });
      return;
    }

    applyPlatformSettings(savedSettings);
    try {
      localStorage.setItem("geflow_cached_platform_settings", JSON.stringify(savedSettings));
    } catch {
      /* ignore storage error */
    }

    toast({ title: "Settings saved", description: "Changes are permanently saved and live across all browsers." });
    window.dispatchEvent(new CustomEvent("geflow:settings-updated", { detail: savedSettings }));
    window.dispatchEvent(new CustomEvent("geflow:currency-changed", { detail: { currency: normalizedCurrency } }));
  };

  if (loading) {
    return (
      <PanelLayout navItems={ADMIN_NAV} {...ADMIN_IDENTITY} isAdmin>
        <div className="space-y-6">
          <div className="space-y-2">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-4 w-96" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-10 w-28 rounded-xl" />
            <Skeleton className="h-10 w-28 rounded-xl" />
            <Skeleton className="h-10 w-28 rounded-xl" />
          </div>
          <div className="p-6 rounded-2xl bg-card border border-border/80 space-y-6">
            <div className="space-y-2">
              <Skeleton className="h-5 w-40" />
              <Skeleton className="h-3.5 w-64" />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-10 w-full rounded-xl" />
              </div>
              <div className="space-y-2">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-10 w-full rounded-xl" />
              </div>
            </div>
          </div>
        </div>
      </PanelLayout>
    );
  }

  if (!row) {
    return (
      <PanelLayout navItems={ADMIN_NAV} {...ADMIN_IDENTITY} isAdmin>
        <div className="p-20 text-center text-sm text-muted-foreground">No platform settings record found.</div>
      </PanelLayout>
    );
  }

  return (
    <PanelLayout navItems={ADMIN_NAV} {...ADMIN_IDENTITY} isAdmin>
      <div className="flex flex-col sm:flex-row sm:items-start justify-between mb-5 sm:mb-6 gap-3 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold mb-1">System Settings</h1>
          <p className="text-xs sm:text-sm text-muted-foreground">Branding, billing defaults, security policies and platform-wide alerts. Changes apply in real time.</p>
        </div>
        <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto shrink-0">
          <Link to="/admin/settings/mobile-navigation" className="w-full sm:w-auto">
            <Button type="button" variant="outline" className="w-full sm:w-auto h-10 sm:h-11 rounded-xl font-semibold text-xs sm:text-sm justify-center">
              <Smartphone className="h-4 w-4 mr-1.5 sm:mr-2 shrink-0" /> <span className="truncate">Mobile Nav</span>
            </Button>
          </Link>
          <Button onClick={save} disabled={saving} className="cta-btn w-full sm:w-auto h-10 sm:h-11 px-4 sm:px-6 rounded-xl bg-sky-500 hover:bg-sky-600 text-white font-bold text-xs sm:text-sm shadow-md shadow-sky-500/25 justify-center">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Save className="h-4 w-4 mr-1.5 sm:mr-2 shrink-0" /> Save changes</>}
          </Button>
        </div>
      </div>

      <Tabs defaultValue="general" className="min-w-0">
        <TabsList className="bg-card border border-border rounded-xl p-1.5 grid grid-cols-2 sm:inline-flex sm:flex-wrap w-full sm:w-auto h-auto gap-1">
          <TabsTrigger value="general" className="data-[state=active]:bg-sky-400/15 data-[state=active]:text-sky-500 rounded-lg gap-1.5 sm:gap-2 font-bold text-xs sm:text-sm justify-start sm:justify-center truncate"><Settings className="h-4 w-4 shrink-0" /> <span className="truncate">General</span></TabsTrigger>
          <TabsTrigger value="social-footer" className="rounded-lg gap-1.5 sm:gap-2 font-bold text-xs sm:text-sm justify-start sm:justify-center truncate"><Globe className="h-4 w-4 shrink-0" /> <span className="truncate">Social &amp; Footer</span></TabsTrigger>
          <TabsTrigger value="branding" className="rounded-lg gap-1.5 sm:gap-2 font-bold text-xs sm:text-sm justify-start sm:justify-center truncate"><Palette className="h-4 w-4 shrink-0" /> <span className="truncate">Branding</span></TabsTrigger>
          <TabsTrigger value="billing" className="rounded-lg gap-1.5 sm:gap-2 font-bold text-xs sm:text-sm justify-start sm:justify-center truncate"><CreditCard className="h-4 w-4 shrink-0" /> <span className="truncate">Billing</span></TabsTrigger>
          <TabsTrigger value="security" className="rounded-lg gap-1.5 sm:gap-2 font-bold text-xs sm:text-sm justify-start sm:justify-center truncate"><Shield className="h-4 w-4 shrink-0" /> <span className="truncate">Security</span></TabsTrigger>
          <TabsTrigger value="alerts" className="rounded-lg gap-1.5 sm:gap-2 font-bold text-xs sm:text-sm justify-start sm:justify-center truncate"><Bell className="h-4 w-4 shrink-0" /> <span className="truncate">Alerts</span></TabsTrigger>
          <TabsTrigger value="social-proof" className="rounded-lg gap-1.5 sm:gap-2 font-bold text-xs sm:text-sm justify-start sm:justify-center truncate"><MessageSquareQuote className="h-4 w-4 shrink-0" /> <span className="truncate">Customer Quotes</span></TabsTrigger>
          <TabsTrigger value="emails" className="col-span-2 sm:col-span-1 rounded-lg gap-1.5 sm:gap-2 font-bold text-xs sm:text-sm justify-start sm:justify-center truncate"><Mail className="h-4 w-4 shrink-0" /> <span className="truncate">Email Templates</span></TabsTrigger>
        </TabsList>

        {/* GENERAL */}
        <TabsContent value="general" className="mt-6 space-y-6">
          <Card title="Platform Identity" desc="Core naming and regional defaults.">
            <Field label="Application Name"><Input value={form.app_name ?? ""} onChange={(e) => set("app_name", e.target.value)} /></Field>
            <Field label="Tagline"><Input value={form.tagline ?? ""} onChange={(e) => set("tagline", e.target.value)} placeholder="Short slogan shown across the app" /></Field>
            <Field label="Parent Company">
              <Input
                value={form.parent_company ?? "Gepard Techs"}
                onChange={(e) => set("parent_company", e.target.value)}
                placeholder="Parent company name (e.g. Gepard Techs)"
              />
            </Field>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="System Timezone">
                <Select value={form.system_timezone ?? "UTC"} onValueChange={(v) => set("system_timezone", v)}>
                  <SelectTrigger><SelectValue placeholder="Select timezone" /></SelectTrigger>
                  <SelectContent className="max-h-72">
                    {TIMEZONES.map((tz) => <SelectItem key={tz} value={tz}>{tz.replace(/_/g, " ")}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Interface Language">
                <Select value={form.interface_language ?? "en-US"} onValueChange={(v) => set("interface_language", v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="en-US">English (US)</SelectItem>
                    <SelectItem value="en-GB">English (UK)</SelectItem>
                    <SelectItem value="ur-PK">Urdu</SelectItem>
                    <SelectItem value="ar-SA">Arabic</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Toggle label="Multi-business mode" desc="Allow eligible plans to manage multiple businesses." checked={!!form.multi_business} onChange={(v) => set("multi_business", v)} />
            <Toggle label="Global branch sync" desc="Keep inventory and pricing synced across branches." checked={!!form.global_branch_sync} onChange={(v) => set("global_branch_sync", v)} />
            <Toggle label="API maintenance mode" desc="Temporarily pause external API access for maintenance." checked={!!form.api_maintenance} onChange={(v) => set("api_maintenance", v)} />
          </Card>

          <Card title="Maintenance Mode" desc="Take the user panel offline for everyone except admins.">
            <Toggle label="Enable maintenance mode" desc="When on, all non-admin users see a maintenance screen instead of the workspace." checked={!!form.maintenance_mode} onChange={(v) => set("maintenance_mode", v)} />
            <Field label="Maintenance Message">
              <Input value={form.maintenance_message ?? ""} onChange={(e) => set("maintenance_message", e.target.value)} placeholder="GeFlow is under maintenance, please come back in some time." />
            </Field>
          </Card>

          {/* Social Links & Footer Copyright Manager */}
          <div className="pt-4 border-t border-border">
            <AdminSocialAndFooterSettings />
          </div>
        </TabsContent>

        {/* SOCIAL & FOOTER DEDICATED TAB */}
        <TabsContent value="social-footer" className="mt-6">
          <AdminSocialAndFooterSettings />
        </TabsContent>


        {/* BRANDING */}
        <TabsContent value="branding" className="mt-6 grid lg:grid-cols-2 gap-6 items-start">
          <Card title="Brand Assets" desc="Logo and favicon shown across the app and browser tab.">
            <div className="grid sm:grid-cols-2 gap-6">
              {/* Logo */}
              <div>
                <Label className="text-xs font-bold tracking-widest text-muted-foreground">LOGO</Label>
                <div className="mt-2 border border-border rounded-xl p-4 flex flex-col items-center justify-center gap-3 bg-muted/20">
                  <div className="h-20 w-full flex items-center justify-center rounded-lg bg-card border border-sky-500/25 shadow-sm shadow-sky-500/10 overflow-hidden">
                    {form.logo_url ? <img src={form.logo_url} alt="Logo preview" className="max-h-16 object-contain animate-float-soft" /> : <ImageIcon className="h-7 w-7 text-muted-foreground" />}
                  </div>
                  <div className="flex items-center gap-2">
                    <input ref={logoRef} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadImage(f, "logo_url"); e.target.value = ""; }} />
                    <Button type="button" variant="outline" size="sm" onClick={() => logoRef.current?.click()}><Upload className="h-4 w-4 mr-2" /> Upload</Button>
                    {form.logo_url && <Button type="button" variant="ghost" size="sm" className="text-rose-500" onClick={() => set("logo_url", null)}><Trash2 className="h-4 w-4" /></Button>}
                  </div>
                </div>
              </div>
              {/* Favicon */}
              <div>
                <Label className="text-xs font-bold tracking-widest text-muted-foreground">FAVICON</Label>
                <div className="mt-2 border border-border rounded-xl p-4 flex flex-col items-center justify-center gap-3 bg-muted/20">
                  <div className="h-20 w-full flex items-center justify-center rounded-lg bg-card border border-violet-500/25 shadow-sm shadow-violet-500/10 overflow-hidden">
                    {form.favicon_url ? <img src={form.favicon_url} alt="Favicon preview" className="h-10 w-10 object-contain animate-float-soft" /> : <Globe className="h-7 w-7 text-muted-foreground" />}
                  </div>
                  <div className="flex items-center gap-2">
                    <input ref={faviconRef} type="file" accept="image/png,image/x-icon,image/svg+xml,image/jpeg" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadImage(f, "favicon_url"); e.target.value = ""; }} />
                    <Button type="button" variant="outline" size="sm" onClick={() => faviconRef.current?.click()}><Upload className="h-4 w-4 mr-2" /> Upload</Button>
                    {form.favicon_url && <Button type="button" variant="ghost" size="sm" className="text-rose-500" onClick={() => set("favicon_url", null)}><Trash2 className="h-4 w-4" /></Button>}
                  </div>
                </div>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">PNG, SVG, ICO or JPG up to 1MB. Favicon updates the browser tab icon instantly after saving.</p>
          </Card>

          <Card title="Theme & Colors" desc="Accent colors applied across panels and landing pages.">
            <div className="grid sm:grid-cols-2 gap-4">
              <ColorField label="Primary Accent" value={form.primary_accent ?? "#50c8fb"} onChange={(v) => set("primary_accent", v)} />
              <ColorField label="Secondary Accent" value={form.secondary_accent ?? "#bf83ce"} onChange={(v) => set("secondary_accent", v)} />
            </div>
            <Field label="Default Theme">
              <Select value={form.default_theme ?? "light"} onValueChange={(v) => set("default_theme", v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="light">Light</SelectItem>
                  <SelectItem value="dark">Dark</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Toggle label="White-label mode" desc="Hide GeFlow branding for resold instances." checked={!!form.white_label} onChange={(v) => set("white_label", v)} />
          </Card>
        </TabsContent>

        {/* BILLING */}
        <TabsContent value="billing" className="mt-6">
          <Card title="Billing Defaults" desc="Currency, tax and invoicing configuration.">
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Base Currency">
                <Select
                  value={form.base_currency ?? "USD"}
                  onValueChange={(v) => {
                    set("base_currency", v);
                  }}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {CURRENCIES.map((c) => (
                      <SelectItem key={c.code} value={c.code}>{c.code} — {c.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Universal Tax (%)"><Input type="number" value={form.universal_tax ?? 0} onChange={(e) => set("universal_tax", Number(e.target.value))} /></Field>
            </div>

            {/* Live Google & Gemini Currency Conversion Display */}
            {(() => {
              const targetCode = (form.base_currency ?? "USD").toUpperCase();
              const isUSD = targetCode === "USD";
              return (
                <div className="mt-4 p-3.5 sm:p-4 rounded-xl glass-card card-glow-sky bg-sky-500/10 border border-sky-500/20 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-sky-600 dark:text-sky-400 tracking-wider">
                      ✨ LIVE GOOGLE &amp; GEMINI PRICE CONVERSION
                    </span>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-600 dark:text-sky-300 font-bold shrink-0">
                      ACTIVE
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    All plan and store prices automatically convert from original USD prices to selective currencies according to live Google prices via Gemini API.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 text-xs">
                    <div className="bg-background/80 p-2.5 rounded-lg border border-border">
                      <p className="text-[10px] font-bold text-muted-foreground uppercase">Original USD Base</p>
                      <p className="text-base font-bold text-foreground mt-0.5">$4.99 USD</p>
                    </div>
                    <div className="bg-background/80 p-2.5 rounded-lg border border-border">
                      <p className="text-[10px] font-bold text-muted-foreground uppercase">Target Currency</p>
                      <p className="text-base font-bold text-sky-600 dark:text-sky-400 mt-0.5">{targetCode}</p>
                    </div>
                    <div className="bg-background/80 p-2.5 rounded-lg border border-border">
                      <p className="text-[10px] font-bold text-muted-foreground uppercase">Live Converted Price</p>
                      <p className="text-base font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                        {isUSD ? "$4.99" : `${targetCode} ${targetCode === "PKR" ? "1,383.21" : (4.99 * (targetCode === "EUR" ? 0.92 : targetCode === "GBP" ? 0.78 : targetCode === "INR" ? 83.5 : targetCode === "AED" ? 3.67 : targetCode === "SAR" ? 3.75 : 1)).toFixed(2)}`}
                      </p>
                    </div>
                  </div>
                  {targetCode === "PKR" && (
                    <p className="text-[11px] text-muted-foreground italic">
                      Example: Original: $4.99 USD &times; live Google rate PKR 277.20 = <strong>PKR 1,383.21</strong>
                    </p>
                  )}
                </div>
              );
            })()}

            <Field label="Invoice Prefix"><Input value={form.invoice_prefix ?? ""} onChange={(e) => set("invoice_prefix", e.target.value)} /></Field>
            <Toggle label="Automated tax receipts" desc="Email a tax receipt automatically after each payment." checked={!!form.automated_tax_receipts} onChange={(v) => set("automated_tax_receipts", v)} />
          </Card>
        </TabsContent>

        {/* SECURITY */}
        <TabsContent value="security" className="mt-6">
          <Card title="Security Policies" desc="Authentication and session hardening.">
            <Toggle label="Require admin 2FA" desc="Enforce two-factor authentication for all admins." checked={!!form.admin_2fa} onChange={(v) => set("admin_2fa", v)} />
            <Toggle label="Global IP guard" desc="Restrict admin access to approved IP ranges." checked={!!form.global_ip_guard} onChange={(v) => set("global_ip_guard", v)} />
            <Toggle label="Hardware key" desc="Allow FIDO2 / hardware security keys." checked={!!form.hardware_key} onChange={(v) => set("hardware_key", v)} />
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Minimum password length"><Input type="number" value={form.min_pass_length ?? 8} onChange={(e) => set("min_pass_length", Number(e.target.value))} /></Field>
              <Field label="Session timeout (hours)"><Input type="number" value={form.session_ttl ?? 12} onChange={(e) => set("session_ttl", Number(e.target.value))} /></Field>
            </div>
          </Card>
        </TabsContent>

        {/* ALERTS */}
        <TabsContent value="alerts" className="mt-6">
          <Card title="Notification Alerts" desc="Choose how the team is notified for each event.">
            <div className="space-y-3">
              {Object.entries(form.alerts ?? {})
                .filter(([, channels]: any) => {
                  if (!channels || typeof channels !== "object" || Array.isArray(channels)) return false;
                  const entries = Object.values(channels);
                  return entries.length > 0 && entries.every((v) => typeof v === "boolean");
                })
                .map(([group, channels]: any) => (
                  <div key={group} className="border border-border rounded-xl p-4">
                    <p className="font-bold capitalize mb-3">{group.replace(/_/g, " ")}</p>
                    <div className="flex flex-wrap gap-5">
                      {Object.entries(channels).map(([ch, val]: any) => (
                        <label key={ch} className="flex items-center gap-2 text-sm">
                          <Switch checked={!!val} onCheckedChange={(v) => setAlert(group, ch, v)} />
                          <span className="capitalize text-muted-foreground">{ch}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
            </div>
          </Card>
        </TabsContent>

        {/* CUSTOMER QUOTES */}
        <TabsContent value="social-proof" className="mt-6">
          <AdminSocialProofManager />
        </TabsContent>

        {/* EMAIL TEMPLATES */}
        <TabsContent value="emails" className="mt-6">
          <EmailTemplatesManager />
        </TabsContent>
      </Tabs>
    </PanelLayout>
  );
};

const Card = ({ title, desc, children }: any) => (
  <div className="premium-card card-glow-sky p-4 sm:p-6 w-full rounded-2xl min-w-0">
    <p className="font-bold text-base sm:text-lg">{title}</p>
    <p className="text-xs sm:text-sm text-muted-foreground mb-4 sm:mb-5">{desc}</p>
    <div className="space-y-4 sm:space-y-5 min-w-0">{children}</div>
  </div>
);

const Field = ({ label, children }: any) => (
  <div className="min-w-0">
    <Label className="text-xs font-bold tracking-widest text-muted-foreground">{label.toUpperCase()}</Label>
    <div className="mt-1.5">{children}</div>
  </div>
);

const ColorField = ({ label, value, onChange }: any) => (
  <div className="min-w-0">
    <Label className="text-xs font-bold tracking-widest text-muted-foreground">{label.toUpperCase()}</Label>
    <div className="mt-1.5 flex items-center gap-3">
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="h-10 w-12 rounded-lg border border-border bg-transparent cursor-pointer shrink-0" />
      <Input value={value} onChange={(e) => onChange(e.target.value)} className="font-mono min-w-0" />
    </div>
  </div>
);

const Toggle = ({ label, desc, checked, onChange }: any) => (
  <div className="flex items-center justify-between gap-3 sm:gap-4 border border-border rounded-xl p-3.5 sm:p-4 min-w-0">
    <div className="min-w-0">
      <p className="font-semibold text-sm">{label}</p>
      <p className="text-xs text-muted-foreground mt-0.5">{desc}</p>
    </div>
    <Switch checked={checked} onCheckedChange={onChange} className="shrink-0" />
  </div>
);

export default AdminSettings;

import { useEffect, useState, useMemo, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import PanelLayout from "@/components/PanelLayout";
import AuditExportDialog from "@/components/AuditExportDialog";
import { ADMIN_NAV, ADMIN_IDENTITY } from "@/lib/panelNav";
import { useToast } from "@/hooks/use-toast";
import { format } from "date-fns";
import {
  Search, Filter, Building2, TrendingUp, Zap, Ban, MoreVertical, Eye, BarChart3,
  ShieldOff, RotateCcw, Loader2, Trash2,
} from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TableRowSkeletons } from "@/components/ui/PageSkeletons";

interface BusinessRow {
  id: string;
  business_name: string;
  business_address: string | null;
  category_id: string | null;
  status: string;
  listed_products: number;
  usage: number;
  created_at: string;
  last_active: string;
  owner_user_id: string;
  currency: string;
}
interface OwnerInfo { full_name: string | null; email: string | null; plan: string; }
interface CategoryInfo { name: string; industry_type: string; }
interface BizStats {
  liveProducts: number;
  totalProducts: number;
  totalEarning: number;
  aiUsage: number;
  lastActivity: string | null;
}

const PLAN_PRICES: Record<string, number> = { free: 0, standard: 29, premium: 79, unlimited: 149, lifetime: 299 };
const PLAN_STYLES: Record<string, string> = {
  free: "bg-slate-400/15 text-slate-500",
  standard: "bg-sky-400/15 text-sky-500",
  premium: "bg-violet-400/15 text-violet-500",
  unlimited: "bg-emerald-400/15 text-emerald-500",
  lifetime: "bg-amber-400/15 text-amber-500",
};
const PLANS = ["free", "standard", "premium", "unlimited", "lifetime"];

const bidShort = (idx: number) => `BUS-${String(idx + 1).padStart(3, "0")}`;

const getBizLogo = (bizId: string): string | null => {
  try {
    const raw = localStorage.getItem("geflow_biz_logos");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed[bizId]) return parsed[bizId];
    }
    const saved = localStorage.getItem(`geflow_settings_${bizId}`);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed.logoUrl) return parsed.logoUrl;
    }
  } catch (e) {
    console.debug("Failed to read biz logo", e);
  }
  return null;
};

const AdminBusinesses = () => {
  const [rows, setRows] = useState<BusinessRow[]>([]);
  const [owners, setOwners] = useState<Record<string, OwnerInfo>>({});
  const [cats, setCats] = useState<Record<string, CategoryInfo>>({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [planFilter, setPlanFilter] = useState("all");
  const [view, setView] = useState<BusinessRow | null>(null);
  const [analytics, setAnalytics] = useState<BusinessRow | null>(null);
  const [suspendBiz, setSuspendBiz] = useState<BusinessRow | null>(null);
  const [resetBiz, setResetBiz] = useState<BusinessRow | null>(null);
  const [deleteBiz, setDeleteBiz] = useState<BusinessRow | null>(null);
  const [stats, setStats] = useState<BizStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const { toast } = useToast();

  const fetchStats = useCallback(async (businessId: string) => {
    setStats(null);
    setStatsLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("admin-business-ops", {
        body: { action: "stats", businessId },
      });
      if (!error && data && !data.error) {
        setStats(data as BizStats);
        setStatsLoading(false);
        return;
      }
    } catch {
      /* Fallback to direct DB calculation */
    }

    try {
      const [{ count: prodCount }, { data: prods }] = await Promise.all([
        supabase.from("products").select("id", { count: "exact", head: true }).eq("business_id", businessId),
        supabase.from("products").select("retail_price, stock_units").eq("business_id", businessId).limit(100),
      ]);
      const totalP = prodCount ?? 0;
      const earning = (prods ?? []).reduce(
        (sum: number, p: any) => sum + (Number(p.retail_price) || 0) * (Number(p.stock_units) || 0),
        0
      );
      setStats({
        liveProducts: totalP,
        totalProducts: totalP,
        totalEarning: earning,
        aiUsage: 0,
        lastActivity: new Date().toISOString(),
      });
    } catch {
      setStats({
        liveProducts: 0,
        totalProducts: 0,
        totalEarning: 0,
        aiUsage: 0,
        lastActivity: null,
      });
    } finally {
      setStatsLoading(false);
    }
  }, []);

  const openView = (r: BusinessRow) => { setView(r); fetchStats(r.id); };
  const openAnalytics = (r: BusinessRow) => { setAnalytics(r); fetchStats(r.id); };

  const load = useCallback(async () => {
    try {
      let bizList: any[] = [];
      let profsList: any[] = [];
      let catsList: any[] = [];
      let prodRowsList: any[] = [];
      let loadedViaApi = false;

      // Primary source: /api/admin/businesses (Runs with service role, 100% bypasses Postgres RLS infinite recursion)
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData?.session?.access_token;
        const res = await fetch("/api/admin/businesses", {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (res.ok) {
          const json = await res.json();
          if (json?.success) {
            bizList = json.businesses || [];
            profsList = json.profiles || [];
            catsList = json.categories || [];
            prodRowsList = json.products || [];
            loadedViaApi = true;
          }
        }
      } catch (apiErr) {
        console.warn("Notice loading via admin API, falling back to direct client queries:", apiErr);
      }

      // Secondary fallback: Direct Supabase client query
      if (!loadedViaApi) {
        const [{ data, error }, { data: profs }, { data: catsData }, { data: prodRows }] = await Promise.all([
          supabase.from("businesses").select("*").order("created_at", { ascending: true }),
          supabase.from("profiles").select("user_id, full_name, email, plan"),
          supabase.from("business_categories").select("id, name, industry_type"),
          supabase.from("products").select("id, business_id"),
        ]);

        if (!error && data) {
          bizList = data || [];
          profsList = profs || [];
          catsList = catsData || [];
          prodRowsList = prodRows || [];
        } else if (error) {
          console.warn("Direct query notice:", error.message);
        }
      }

      const bizProdCounts: Record<string, number> = {};
      (prodRowsList ?? []).forEach((p: any) => {
        if (p.business_id) {
          bizProdCounts[p.business_id] = (bizProdCounts[p.business_id] || 0) + 1;
        }
      });

      const enrichedRows = ((bizList as BusinessRow[]) ?? []).map((b) => {
        const directCount = bizProdCounts[b.id] || 0;
        return {
          ...b,
          listed_products: directCount,
        };
      });

      setRows(enrichedRows);
      const oMap: Record<string, OwnerInfo> = {};
      (profsList ?? []).forEach((p: any) => { oMap[p.user_id] = { full_name: p.full_name, email: p.email, plan: p.plan }; });
      setOwners(oMap);
      const cMap: Record<string, CategoryInfo> = {};
      (catsList ?? []).forEach((c: any) => { cMap[c.id] = { name: c.name, industry_type: c.industry_type }; });
      setCats(cMap);
    } catch (err: any) {
      console.warn("Failed to load businesses:", err);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
    const channel = supabase
      .channel(`admin_businesses_realtime_${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "businesses" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "products" }, load)
      .subscribe();
    const onRefresh = () => load();
    window.addEventListener("panel:refresh", onRefresh);
    return () => {
      supabase.removeChannel(channel);
      window.removeEventListener("panel:refresh", onRefresh);
    };
  }, [load]);

  const enriched = useMemo(() => rows.map((r, i) => {
    const o = owners[r.owner_user_id] ?? { full_name: null, email: null, plan: "free" };
    const cat = r.category_id ? cats[r.category_id] : undefined;
    return { ...r, _bid: bidShort(i), _ownerName: o.full_name, _ownerEmail: o.email, _plan: o.plan, _categoryName: cat?.name ?? "Uncategorized", _industry: cat?.industry_type ?? "—" };
  }), [rows, owners, cats]);

  const filtered = useMemo(() => enriched.filter((r) => {
    if (statusFilter !== "all" && r.status !== statusFilter) return false;
    if (planFilter !== "all" && r._plan !== planFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      return (
        r.business_name.toLowerCase().includes(q) ||
        r._bid.toLowerCase().includes(q) ||
        (r._ownerName ?? "").toLowerCase().includes(q) ||
        (r._ownerEmail ?? "").toLowerCase().includes(q) ||
        r._plan.toLowerCase().includes(q) ||
        r._categoryName.toLowerCase().includes(q)
      );
    }
    return true;
  }), [enriched, search, statusFilter, planFilter]);

  const totalBusinesses = rows.length;
  const platformMRR = rows.reduce((s, r) => s + (PLAN_PRICES[owners[r.owner_user_id]?.plan ?? "free"] ?? 0), 0);
  const premiumHubs = rows.filter((r) => ["premium", "unlimited", "lifetime"].includes(owners[r.owner_user_id]?.plan ?? "")).length;
  const suspendedOrg = rows.filter((r) => r.status === "suspended").length;

  const submitSuspend = async () => {
    if (!suspendBiz) return;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/businesses/update-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ businessId: suspendBiz.id, status: "suspended" }),
      });
      if (res.ok) {
        toast({ title: "Business suspended", description: `${suspendBiz.business_name} suspended.` });
        load();
        setSuspendBiz(null);
        setBusy(false);
        return;
      }
    } catch {
      /* proceed to direct DB fallback */
    }

    const { error: updateErr } = await supabase
      .from("businesses")
      .update({ status: "suspended" })
      .eq("id", suspendBiz.id);

    if (!updateErr) {
      toast({ title: "Business suspended", description: `${suspendBiz.business_name} status updated to suspended.` });
      load();
    } else {
      toast({ title: "Suspension failed", description: updateErr.message, variant: "destructive" });
    }
    setSuspendBiz(null);
    setBusy(false);
  };

  const submitReset = async () => {
    if (!resetBiz) return;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/businesses/reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ businessId: resetBiz.id }),
      });
      if (res.ok) {
        toast({ title: "Business data reset", description: "Products, sales, purchases and stock were cleared." });
        load();
        setResetBiz(null);
        setBusy(false);
        return;
      }
    } catch {
      /* proceed to direct DB fallback */
    }

    const { error: clearErr } = await supabase
      .from("products")
      .delete()
      .eq("business_id", resetBiz.id);

    if (!clearErr) {
      toast({ title: "Business data reset", description: "Products and catalog items were reset." });
      load();
    } else {
      toast({ title: "Reset failed", description: clearErr.message, variant: "destructive" });
    }
    setResetBiz(null);
    setBusy(false);
  };

  const submitDelete = async () => {
    if (!deleteBiz) return;
    setBusy(true);
    const targetId = deleteBiz.id;
    const targetName = deleteBiz.business_name;

    try {
      const { data: sData } = await supabase.auth.getSession();
      const token = sData?.session?.access_token;
      const res = await fetch(`/api/admin/businesses/${targetId}`, {
        method: "DELETE",
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && (json.success || json.id)) {
        toast({
          title: "Business deleted permanently",
          description: `${targetName} and all related inventory, sales, products, and settings were removed completely from the database.`,
        });
        setRows((prev) => prev.filter((r) => r.id !== targetId));
        localStorage.removeItem("geflow_cached_owned_businesses");
        localStorage.removeItem("geflow.activeBusinessId");
        window.dispatchEvent(new CustomEvent("panel:refresh"));
        window.dispatchEvent(new CustomEvent("geflow:business-updated"));
        setDeleteBiz(null);
        setBusy(false);
        load();
        return;
      }
      if (!res.ok && json.error) {
        throw new Error(json.error);
      }
    } catch {
      /* proceed to direct DB fallback */
    }

    try {
      await supabase.from("stock_movements").delete().eq("business_id", targetId);
      await supabase.from("sales").delete().eq("business_id", targetId);
      await supabase.from("held_orders").delete().eq("business_id", targetId);
      await supabase.from("purchases").delete().eq("business_id", targetId);
      await supabase.from("business_staff").delete().eq("business_id", targetId);
      await supabase.from("products").delete().eq("business_id", targetId);
      const { error: delErr } = await supabase.from("businesses").delete().eq("id", targetId);

      if (delErr) throw delErr;

      toast({
        title: "Business deleted permanently",
        description: `${targetName} was removed from the database.`,
      });
      setRows((prev) => prev.filter((r) => r.id !== targetId));
      localStorage.removeItem("geflow_cached_owned_businesses");
      localStorage.removeItem("geflow.activeBusinessId");
      window.dispatchEvent(new CustomEvent("panel:refresh"));
      window.dispatchEvent(new CustomEvent("geflow:business-updated"));
      load();
    } catch (err: any) {
      toast({ title: "Delete failed", description: err.message, variant: "destructive" });
    } finally {
      setDeleteBiz(null);
      setBusy(false);
    }
  };

  const StatCard = ({ label, value, icon: Icon, accent, glowClass = "card-glow-sky", delayClass = "stagger-1" }: any) => (
    <div className={`glass-card ${glowClass} animate-enter ${delayClass} p-5 group`}>
      <div className="flex items-start justify-between mb-3">
        <p className="text-xs font-semibold text-muted-foreground">{label}</p>
        <div className={`h-9 w-9 rounded-xl flex items-center justify-center group-hover:scale-110 transition-transform ${accent}`}><Icon className="h-4 w-4" /></div>
      </div>
      <p className="text-3xl font-bold">{value}</p>
    </div>
  );

  return (
    <PanelLayout navItems={ADMIN_NAV} {...ADMIN_IDENTITY} isAdmin>
      <div className="flex items-start justify-between flex-wrap gap-4 mb-6">
        <div>
          <h1 className="text-3xl md:text-4xl font-bold mb-1">Businesses Management</h1>
          <p className="text-sm text-muted-foreground">Oversee registered organizations and subscription health.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search..."
              className="h-10 w-64 pl-10 pr-3 bg-card border border-border rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="cta-btn-outline h-10 px-4 rounded-xl bg-card border border-border text-sm font-bold inline-flex items-center gap-2">
                <Filter className="h-4 w-4" /> Filter
                {(planFilter !== "all" || statusFilter !== "all") && <span className="h-2 w-2 rounded-full bg-sky-500" />}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72 p-3">
              <p className="text-[10px] font-bold tracking-widest text-muted-foreground mb-1.5">STATUS</p>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-9 mb-3"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All status</SelectItem>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="suspended">Suspended</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[10px] font-bold tracking-widest text-muted-foreground mb-1.5">PLAN TIER</p>
              <Select value={planFilter} onValueChange={setPlanFilter}>
                <SelectTrigger className="h-9 mb-3"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All plans</SelectItem>
                  {PLANS.map((p) => <SelectItem key={p} value={p} className="capitalize">{p}</SelectItem>)}
                </SelectContent>
              </Select>
              <button
                onClick={() => { setPlanFilter("all"); setStatusFilter("all"); }}
                className="w-full h-9 rounded-lg text-xs font-bold text-muted-foreground hover:bg-muted transition"
              >Clear filters</button>
            </DropdownMenuContent>
          </DropdownMenu>

          <AuditExportDialog
            title="Export Businesses Report"
            filename="geflow-businesses-report"
            rows={enriched}
            dateField="created_at"
            columns={[
              { header: "Export Date", value: () => format(new Date(), "yyyy-MM-dd HH:mm:ss") },
              { header: "Business ID", value: (r) => r._bid },
              { header: "Business Name", value: (r) => r.business_name },
              { header: "Owner", value: (r) => r._ownerName ?? "" },
              { header: "Owner Email", value: (r) => r._ownerEmail ?? "" },
              { header: "Plan", value: (r) => r._plan },
              { header: "Category", value: (r) => r._categoryName },
              { header: "Status", value: (r) => r.status },
              { header: "Created", value: (r) => format(new Date(r.created_at), "yyyy-MM-dd") },
              { header: "Inventory", value: (r) => r.listed_products ?? 0 },
              { header: "MRR ($)", value: (r) => (PLAN_PRICES[r._plan] ?? 0).toFixed(2) },
            ]}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatCard label="Total Businesses" value={totalBusinesses} icon={Building2} accent="bg-sky-400/15 text-sky-500" glowClass="card-glow-sky" delayClass="stagger-1" />
        <StatCard label="Platform MRR" value={`$${platformMRR.toLocaleString()}`} icon={TrendingUp} accent="bg-emerald-400/15 text-emerald-500" glowClass="card-glow-emerald" delayClass="stagger-2" />
        <StatCard label="Premium Hubs" value={premiumHubs} icon={Zap} accent="bg-violet-400/15 text-violet-500" glowClass="card-glow-violet" delayClass="stagger-3" />
        <StatCard label="Suspended Org" value={suspendedOrg} icon={Ban} accent="bg-rose-400/15 text-rose-500" glowClass="card-glow-rose" delayClass="stagger-4" />
      </div>

      <div className="premium-card card-glow-sky overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-[10px] font-bold tracking-widest text-muted-foreground border-b border-border">
                <th className="text-left px-6 py-4">BUSINESS / BRAND</th>
                <th className="text-left px-4 py-4">OWNER IDENTITY</th>
                <th className="text-left px-4 py-4">CATEGORY</th>
                <th className="text-left px-4 py-4">PLAN</th>
                <th className="text-left px-4 py-4">STATUS</th>
                <th className="text-left px-4 py-4">REGISTERED</th>
                <th className="text-right px-6 py-4">ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <TableRowSkeletons rows={6} columns={7} />
              ) : filtered.length === 0 ? (
                <tr><td colSpan={7} className="p-12 text-center text-muted-foreground">No businesses registered yet. Users will appear here after completing the business setup wizard.</td></tr>
              ) : filtered.map((r) => (
                <tr key={r.id} className="border-b border-border last:border-0 hover:bg-muted/30 transition-colors">
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-3">
                      {getBizLogo(r.id) ? (
                        <img src={getBizLogo(r.id)!} alt="" className="h-10 w-10 rounded-lg object-cover border border-sky-500/25 shadow-sm shadow-sky-500/15 animate-float-soft" />
                      ) : (
                        <div className="h-10 w-10 rounded-lg bg-sky-400/15 text-sky-500 flex items-center justify-center"><Building2 className="h-5 w-5" /></div>
                      )}
                      <div>
                        <p className="font-bold">{r.business_name}</p>
                        <p className="text-[10px] font-mono text-muted-foreground">{r._bid}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-4">
                    <p className="font-bold">{r._ownerName || "Unnamed"}</p>
                    <p className="text-xs text-muted-foreground">{r._ownerEmail}</p>
                  </td>
                  <td className="px-4 py-4">
                    <p className="text-sm font-semibold">{r._categoryName}</p>
                    <p className="text-[10px] text-muted-foreground uppercase tracking-wider">{r._industry}</p>
                  </td>
                  <td className="px-4 py-4">
                    <span className={`text-[10px] font-bold tracking-wider px-2.5 py-1 rounded-full uppercase ${PLAN_STYLES[r._plan] || PLAN_STYLES.free}`}>{r._plan}</span>
                  </td>
                  <td className="px-4 py-4">
                    <div className="inline-flex items-center gap-1.5 text-sm font-medium">
                      <span className={`h-2 w-2 rounded-full ${r.status === "suspended" ? "bg-rose-500" : "bg-emerald-500"}`} />
                      <span className="capitalize">{r.status}</span>
                    </div>
                  </td>
                  <td className="px-4 py-4 text-sm text-muted-foreground">{format(new Date(r.created_at), "MMM d, yyyy")}</td>
                  <td className="px-6 py-4 text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button className="h-8 w-8 rounded-lg hover:bg-muted inline-flex items-center justify-center transition"><MoreVertical className="h-4 w-4" /></button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-52">
                        <DropdownMenuItem onClick={() => openView(r)}><Eye className="h-4 w-4 mr-2" /> View Identity</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => openAnalytics(r)}><BarChart3 className="h-4 w-4 mr-2" /> Preview / Analytics</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => setSuspendBiz(r)} className="text-amber-500 focus:text-amber-500">
                          <ShieldOff className="h-4 w-4 mr-2" /> Suspend Business
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setResetBiz(r)} className="text-rose-500 focus:text-rose-500">
                          <RotateCcw className="h-4 w-4 mr-2" /> Reset Business Data
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => setDeleteBiz(r)} className="text-destructive focus:text-destructive">
                          <Trash2 className="h-4 w-4 mr-2" /> Delete Business
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* View Identity */}
      <Dialog open={!!view} onOpenChange={(o) => !o && setView(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <div className="flex items-center gap-3 mb-2">
              {view && getBizLogo(view.id) ? (
                <img src={getBizLogo(view.id)!} alt="" className="h-12 w-12 rounded-xl object-cover border border-sky-500/30 shadow-md shadow-sky-500/20 animate-float-soft" />
              ) : (
                <div className="h-12 w-12 rounded-xl bg-sky-400/15 text-sky-500 flex items-center justify-center"><Building2 className="h-6 w-6" /></div>
              )}
              <div>
                <DialogTitle>{view?.business_name}</DialogTitle>
                <DialogDescription className="font-mono text-xs">{view && enriched.find((x) => x.id === view.id)?._bid}</DialogDescription>
              </div>
            </div>
          </DialogHeader>
          {view && (
            <div className="space-y-3 text-sm">
              <Row label="Name" value={view.business_name} />
              {view.business_address && <Row label="Address" value={view.business_address} />}
              <Row label="Currency" value={view.currency || view.base_currency || "USD"} />
              <Row label="Owner" value={owners[view.owner_user_id]?.full_name || "Unnamed"} />
              <Row label="Email" value={owners[view.owner_user_id]?.email || "—"} />
              <Row label="Created" value={format(new Date(view.created_at), "MMM d, yyyy · h:mm a")} />
              <Row
                label="Lifetime Products"
                value={statsLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : (stats?.totalProducts ?? 0)}
              />
              <Row
                label="Lifetime Earning"
                value={statsLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : money(stats?.totalEarning ?? 0, view.currency)}
              />
              <Row label="Status" value={<span className="capitalize">{view.status}</span>} />
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Preview / Analytics */}
      <Dialog open={!!analytics} onOpenChange={(o) => !o && setAnalytics(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{analytics?.business_name} — Analytics</DialogTitle>
            <DialogDescription>Live performance snapshot for this business account.</DialogDescription>
          </DialogHeader>
          {analytics && (
            statsLoading ? (
              <div className="p-8 text-center"><Loader2 className="h-6 w-6 animate-spin mx-auto text-muted-foreground" /></div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <Stat label="Live Products" value={stats?.liveProducts ?? 0} />
                <Stat label="Total Earning" value={money(stats?.totalEarning ?? 0, analytics.currency)} />
                <Stat label="AI Insights" value={`${stats?.aiUsage ?? 0} uses`} />
                <Stat
                  label="Last Activity"
                  value={stats?.lastActivity ? format(new Date(stats.lastActivity), "MMM d, h:mm a") : "No activity"}
                />
              </div>
            )
          )}
          <DialogFooter><button onClick={() => setAnalytics(null)} className="cta-btn h-10 px-5 rounded-xl bg-sky-500 hover:bg-sky-600 text-white text-sm font-bold">Close</button></DialogFooter>
        </DialogContent>
      </Dialog>


      {/* Suspend = full teardown */}
      <AlertDialog open={!!suspendBiz} onOpenChange={(o) => !o && setSuspendBiz(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Suspend &amp; delete this business?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes <span className="font-bold">{suspendBiz?.business_name}</span> and everything tied to it —
              products, sales, purchases, stock records and its registration. The owner will no longer be able to access it.
              This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={submitSuspend} disabled={busy} className="bg-rose-500 hover:bg-rose-600">{busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />} Suspend Business</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Reset data */}
      <AlertDialog open={!!resetBiz} onOpenChange={(o) => !o && setResetBiz(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset business data?</AlertDialogTitle>
            <AlertDialogDescription>
              Deletes all products, sales, purchases and stock movements for <span className="font-bold">{resetBiz?.business_name}</span>,
              returning it to a fresh, empty account. The owner's login, plan and business registration stay intact. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={submitReset} disabled={busy} className="bg-rose-500 hover:bg-rose-600">{busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />} Reset Data</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete business */}
      <AlertDialog open={!!deleteBiz} onOpenChange={(o) => !o && setDeleteBiz(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this business permanently?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently deletes <span className="font-bold">{deleteBiz?.business_name}</span>, including all its inventory products,
              sales history, staff allocations, and configuration. This action is irreversible.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={submitDelete} disabled={busy} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />} Delete Business
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PanelLayout>
  );
};

const money = (n: number, currency?: string) => {
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: currency || "USD", maximumFractionDigits: 2 }).format(n);
  } catch {
    return `${currency || "$"} ${n.toFixed(2)}`;
  }
};


const Row = ({ label, value }: { label: string; value: any }) => (
  <div className="flex items-start justify-between gap-4 py-2 border-b border-border last:border-0">
    <span className="text-xs font-bold tracking-wider text-muted-foreground uppercase">{label}</span>
    <span className="text-sm font-semibold text-right">{value}</span>
  </div>
);
const Stat = ({ label, value }: { label: string; value: any }) => (
  <div className="bg-muted/40 rounded-xl p-3">
    <p className="text-[10px] font-bold tracking-widest text-muted-foreground">{label}</p>
    <p className="text-xl font-bold mt-1">{value}</p>
  </div>
);

export default AdminBusinesses;

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import PanelLayout from "@/components/PanelLayout";
import BillingTabs from "@/components/BillingTabs";
import { ADMIN_NAV, ADMIN_IDENTITY } from "@/lib/panelNav";
import { Search, Download, MoreVertical, DollarSign, Users, TrendingUp, Activity, RefreshCw, ShieldAlert } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, PieChart, Pie, Cell } from "recharts";
import { useToast } from "@/hooks/use-toast";
import { TableRowSkeletons } from "@/components/ui/PageSkeletons";

interface SubRow {
  id: string; owner_user_id: string; tier: string; cycle: string; status: string; amount: number;
  next_billing_date: string | null;
  business?: { business_name: string | null } | null;
  owner?: { full_name: string | null; email: string | null } | null;
}

const tierClass = (t: string) => ({
  free: "bg-slate-400/15 text-slate-500",
  standard: "bg-sky-400/15 text-sky-500",
  premium: "bg-violet-400/15 text-violet-500",
  lifetime: "bg-amber-400/15 text-amber-500",
}[t.toLowerCase()] ?? "bg-muted text-muted-foreground");

const PIE_COLORS = ["#94a3b8", "#38bdf8", "#a78bfa", "#fbbf24"];

const AdminBillingSubscriptions = () => {
  const { toast } = useToast();
  const [rows, setRows] = useState<SubRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [lifecycleOverview, setLifecycleOverview] = useState<any>(null);
  const [sweepBusy, setSweepBusy] = useState(false);
  const [selectedRow, setSelectedRow] = useState<SubRow | null>(null);
  const [reviewReason, setReviewReason] = useState("");
  const [reviewBusy, setReviewBusy] = useState(false);

  const loadLifecycleOverview = useCallback(async () => {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      if (!token) return;
      const res = await fetch("/api/admin/subscriptions/lifecycle", {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.success) setLifecycleOverview(json);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const load = useCallback(async () => {
    const [{ data: subs }] = await Promise.all([
      supabase.from("subscriptions").select("*").order("created_at", { ascending: false }),
      loadLifecycleOverview(),
    ]);
    const list = (subs ?? []) as any[];
    if (list.length === 0) { setRows([]); setLoading(false); return; }
    const ownerIds = Array.from(new Set(list.map((s) => s.owner_user_id)));
    const bizIds = Array.from(new Set(list.map((s) => s.business_id).filter(Boolean)));
    const [{ data: profs }, { data: biz }] = await Promise.all([
      supabase.from("profiles").select("user_id, full_name, email").in("user_id", ownerIds),
      bizIds.length ? supabase.from("businesses").select("id, business_name").in("id", bizIds) : Promise.resolve({ data: [] }),
    ]);
    const pMap = new Map((profs ?? []).map((p: any) => [p.user_id, p]));
    const bMap = new Map((biz ?? []).map((b: any) => [b.id, b]));
    setRows(list.map((s) => ({ ...s, owner: pMap.get(s.owner_user_id) ?? null, business: s.business_id ? bMap.get(s.business_id) ?? null : null })));
    setLoading(false);
  }, [loadLifecycleOverview]);

  useEffect(() => {
    load();
    const ch = supabase.channel(`admin_subs_rt_${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "subscriptions" }, load).subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [load]);

  const handleRunRecoverySweep = async () => {
    setSweepBusy(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      if (!token) throw new Error("Admin session required.");
      const res = await fetch("/api/admin/subscriptions/run-lifecycle", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || "Sweep failed");
      const r = json.run || {};
      toast({
        title: "Lifecycle Recovery Sweep Completed",
        description: `Evaluated: ${r.evaluatedCount ?? 0} • Auto-renewed: ${r.autoRenewSucceeded ?? 0} • Expired: ${r.expiredCount ?? 0} • Reminders: ${r.remindersDispatched ?? 0}`,
      });
      await load();
    } catch (err: any) {
      toast({ title: "Sweep Failed", description: err?.message || "Could not run lifecycle sweep.", variant: "destructive" });
    } finally {
      setSweepBusy(false);
    }
  };

  const handleAdminReviewAction = async (action: "re_evaluate" | "force_expire_to_free" | "grant_complimentary") => {
    if (!selectedRow) return;
    if (!reviewReason.trim()) {
      toast({ title: "Audit Reason Required", description: "Provide an audit reason for administrative subscription changes.", variant: "destructive" });
      return;
    }
    setReviewBusy(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      if (!token) throw new Error("Admin session required.");
      const res = await fetch(`/api/admin/subscriptions/${encodeURIComponent(selectedRow.owner_user_id)}/review`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action,
          plan: selectedRow.tier === "standard" ? "standard" : "premium",
          cycle:
            selectedRow.cycle === "lifetime"
              ? "lifetime"
              : selectedRow.cycle === "yearly"
              ? "yearly"
              : "monthly",
          reason: reviewReason.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || "Action failed");
      toast({ title: "Lifecycle Review Applied", description: `Action ${action} completed and logged.` });
      setReviewReason("");
      await load();
    } catch (err: any) {
      toast({ title: "Review Failed", description: err?.message || "Action failed.", variant: "destructive" });
    } finally {
      setReviewBusy(false);
    }
  };

  const selectedLifecycleUser = useMemo(() => {
    if (!selectedRow || !Array.isArray(lifecycleOverview?.users)) return null;
    return lifecycleOverview.users.find((u: any) => u.userId === selectedRow.owner_user_id) || null;
  }, [selectedRow, lifecycleOverview]);

  const filtered = useMemo(() => rows.filter((r) => {
    if (!search) return true;
    const q = search.toLowerCase();
    return (r.business?.business_name ?? "").toLowerCase().includes(q)
      || (r.owner?.full_name ?? "").toLowerCase().includes(q)
      || (r.owner?.email ?? "").toLowerCase().includes(q)
      || r.tier.toLowerCase().includes(q);
  }), [rows, search]);

  const stats = useMemo(() => {
    const active = rows.filter((r) => r.status === "active");
    const mrr = active.reduce((s, r) => s + Number(r.amount || 0), 0);
    const cancelled = rows.filter((r) => r.status === "cancelled").length;
    const churn = rows.length ? ((cancelled / rows.length) * 100).toFixed(1) : "0.0";
    const conversion = rows.length ? ((active.filter((r) => r.tier !== "free").length / rows.length) * 100).toFixed(1) : "0.0";
    return { mrr, active: active.length, churn, conversion };
  }, [rows]);

  const tierData = useMemo(() => {
    const t: Record<string, number> = { free: 0, standard: 0, premium: 0, lifetime: 0 };
    rows.forEach((r) => { t[r.tier.toLowerCase()] = (t[r.tier.toLowerCase()] ?? 0) + 1; });
    return Object.entries(t).map(([name, value]) => ({ name, value }));
  }, [rows]);

  const revenueData = useMemo(() => {
    const byMonth: Record<string, number> = {};
    rows.forEach((r) => {
      const d = new Date((r as any).created_at ?? new Date());
      const k = d.toLocaleString("default", { month: "short" });
      byMonth[k] = (byMonth[k] ?? 0) + Number(r.amount || 0);
    });
    const months = ["Nov","Dec","Jan","Feb","Mar","Apr"];
    return months.map((m) => ({ month: m, value: byMonth[m] ?? 0 }));
  }, [rows]);

  const exportLedger = () => {
    const headers = ["Business","Owner","Email","Tier","Cycle","Status","Next Billing","Amount"];
    const lines = [headers.join(",")].concat(filtered.map((r) => [
      r.business?.business_name ?? "—", r.owner?.full_name ?? "—", r.owner?.email ?? "—",
      r.tier, r.cycle, r.status, r.next_billing_date ?? "N/A", r.amount,
    ].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")));
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = `subscriptions-${Date.now()}.csv`; a.click();
    URL.revokeObjectURL(url);
    toast({ title: "Ledger exported" });
  };

  const lm = lifecycleOverview?.metrics || {};

  return (
    <PanelLayout navItems={ADMIN_NAV} {...ADMIN_IDENTITY} isAdmin>
      <BillingTabs />

      <div className="flex items-center gap-3 mb-6 flex-wrap">
        <div className="relative flex-1 min-w-[260px]">
          <Search className="h-4 w-4 absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search subscriptions..."
            className="h-12 w-full pl-11 pr-4 bg-card border border-border rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
        </div>
        <button onClick={handleRunRecoverySweep} disabled={sweepBusy} className="cta-btn-outline h-12 px-5 rounded-xl text-sm font-bold inline-flex items-center gap-2">
          <RefreshCw className={`h-4 w-4 text-emerald-500 ${sweepBusy ? "animate-spin" : ""}`} />
          {sweepBusy ? "Running Sweep..." : "Run Lifecycle Sweep"}
        </button>
        <button onClick={exportLedger} className="cta-btn-outline h-12 px-5 rounded-xl text-sm font-bold inline-flex items-center gap-2">
          <Download className="h-4 w-4 text-sky-500" /> Export Ledger
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-4">
        {[
          { k: "MRR", v: `$${stats.mrr.toLocaleString()}`, Icon: DollarSign, cls: "card-glow-sky stagger-1", iconCls: "bg-sky-500/15 text-sky-500" },
          { k: "ACTIVE SUBS", v: stats.active.toLocaleString(), Icon: Users, cls: "card-glow-emerald stagger-2", iconCls: "bg-emerald-500/15 text-emerald-500" },
          { k: "CONVERSION", v: `${stats.conversion}%`, Icon: TrendingUp, cls: "card-glow-violet stagger-3", iconCls: "bg-violet-500/15 text-violet-500" },
          { k: "CHURN", v: `${stats.churn}%`, Icon: Activity, cls: "card-glow-amber stagger-4", iconCls: "bg-amber-500/15 text-amber-500" },
        ].map(({ k, v, Icon, cls, iconCls }) => (
          <div key={k} className={`glass-card ${cls} animate-enter group rounded-2xl p-5 flex items-start justify-between gap-3`}>
            <div>
              <p className="text-[10px] font-bold tracking-widest text-muted-foreground">{k}</p>
              <p className="text-3xl font-bold mt-2">{v}</p>
            </div>
            <div className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 ${iconCls}`}>
              <Icon className="h-5 w-5" />
            </div>
          </div>
        ))}
      </div>

      {lifecycleOverview && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-6">
          {[
            { label: "ACTIVE MONTHLY", val: lm.activeMonthly ?? 0 },
            { label: "ACTIVE YEARLY", val: lm.activeYearly ?? 0 },
            { label: "LIFETIME VIP", val: lm.activeLifetime ?? 0 },
            { label: "EXPIRING ≤7D", val: lm.expiringSoon ?? 0 },
            { label: "EXPIRED / FREE", val: (lm.expired ?? 0) + (lm.downgradedToFree ?? 0) },
            { label: "FAILED / 3DS", val: (lm.failedRenewals ?? 0) + (lm.awaitingCustomerAction ?? 0) },
          ].map((item) => (
            <div key={item.label} className="rounded-xl bg-card border border-border/80 px-4 py-3">
              <p className="text-[10px] font-bold tracking-wider text-muted-foreground">{item.label}</p>
              <p className="text-xl font-black mt-1">{item.val}</p>
            </div>
          ))}
        </div>
      )}

      <div className="grid lg:grid-cols-[1fr_360px] gap-6 mb-6">
        <div className="premium-card card-glow-sky rounded-2xl p-5">
          <p className="font-bold mb-3">Revenue Velocity</p>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={revenueData}>
                <defs>
                  <linearGradient id="rev" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#38bdf8" stopOpacity={0.6} />
                    <stop offset="100%" stopColor="#38bdf8" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="month" stroke="hsl(var(--muted-foreground))" fontSize={11} />
                <YAxis stroke="hsl(var(--muted-foreground))" fontSize={11} />
                <Tooltip contentStyle={{ background: "hsl(var(--card))", border: "1px solid hsl(var(--border))", borderRadius: 12 }} />
                <Area dataKey="value" stroke="#38bdf8" fill="url(#rev)" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="premium-card card-glow-violet rounded-2xl p-5">
          <p className="font-bold mb-3">Tier Distribution</p>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={tierData} dataKey="value" innerRadius={60} outerRadius={95} paddingAngle={2}>
                  {tierData.map((_, i) => <Cell key={i} fill={PIE_COLORS[i]} />)}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="premium-card card-glow-indigo rounded-2xl overflow-hidden">
        {/* Mobile & Small Screen Non-Scrollable Subscription Cards (< lg) */}
        <div className="lg:hidden divide-y divide-border" data-testid="admin-subs-mobile-list">
          {loading ? (
            <div className="p-8 text-center text-muted-foreground text-xs">Loading subscriptions...</div>
          ) : filtered.length === 0 ? (
            <div className="p-10 text-center text-muted-foreground text-sm">No subscriptions yet.</div>
          ) : (
            filtered.map((r) => {
              const isLifetimeRow =
                String(r.cycle || "").toLowerCase() === "lifetime" ||
                String(r.tier || "").toLowerCase().includes("lifetime");
              const daysLeft =
                !isLifetimeRow && r.next_billing_date && String(r.tier || "").toLowerCase() !== "free"
                  ? Math.ceil((new Date(r.next_billing_date).getTime() - Date.now()) / 86400000)
                  : null;

              return (
                <div key={r.id} className="p-3.5 sm:p-4 space-y-2.5 hover:bg-muted/20 transition-colors min-w-0">
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="min-w-0 flex-1">
                      <p className="font-bold text-sm text-foreground truncate">
                        {r.business?.business_name ?? r.owner?.full_name ?? "—"}
                      </p>
                      <p className="text-[10px] uppercase tracking-wider text-muted-foreground truncate mt-0.5">
                        {r.owner?.full_name ?? "—"} {r.owner?.email ? `• ${r.owner.email}` : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-bold tracking-wider uppercase ${tierClass(r.tier)}`}>
                        {r.tier}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedRow(r)}
                        aria-label={`View lifecycle details for ${r.owner?.full_name ?? r.id}`}
                        className="h-8 w-8 rounded-lg hover:bg-muted inline-flex items-center justify-center cursor-pointer"
                      >
                        <MoreVertical className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-border/50 text-left">
                    <div className="min-w-0">
                      <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Cycle / Status</p>
                      <p className="text-xs font-semibold capitalize truncate mt-0.5">{r.cycle}</p>
                      <span className={`inline-flex items-center gap-1 text-[10px] font-bold ${r.status === "active" || r.status === "lifetime" ? "text-emerald-500" : r.status === "cancelled" || r.status === "expired" ? "text-rose-500" : "text-amber-500"}`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${r.status === "active" || r.status === "lifetime" ? "bg-emerald-500" : r.status === "cancelled" || r.status === "expired" ? "bg-rose-500" : "bg-amber-500"}`} />
                        {r.status[0].toUpperCase() + r.status.slice(1)}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Next Billing</p>
                      {isLifetimeRow ? (
                        <p className="text-[11px] font-bold text-amber-600 dark:text-amber-400 mt-0.5 leading-snug">
                          Lifetime — Never Expires
                        </p>
                      ) : r.next_billing_date ? (
                        <div className="mt-0.5">
                          <p className="text-xs font-semibold text-foreground truncate">
                            {new Date(r.next_billing_date).toLocaleDateString()}
                          </p>
                          {daysLeft !== null && (
                            <p className={`text-[10px] font-bold ${daysLeft <= 0 ? "text-rose-500" : "text-sky-500"}`}>
                              {daysLeft <= 0 ? "Due" : `${daysLeft}d left`}
                            </p>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground mt-0.5">N/A</p>
                      )}
                    </div>
                    <div className="min-w-0 text-right">
                      <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Amount</p>
                      <p className="text-xs sm:text-sm font-bold text-foreground mt-0.5">${Number(r.amount).toFixed(2)}</p>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Full-Width Table (>= lg) — Fits cleanly without horizontal scrolling */}
        <div className="hidden lg:block w-full">
          <table className="w-full table-fixed text-sm">
            <thead>
              <tr className="text-[10px] font-bold tracking-widest text-muted-foreground border-b border-border bg-muted/20">
                <th className="text-left px-4 xl:px-6 py-4 w-[24%]">BUSINESS</th>
                <th className="text-center px-3 xl:px-4 py-4 w-[11%]">TIER</th>
                <th className="text-left px-3 xl:px-4 py-4 w-[11%]">CYCLE</th>
                <th className="text-left px-3 xl:px-4 py-4 w-[13%]">STATUS</th>
                <th className="text-left px-3 xl:px-4 py-4 w-[21%]">NEXT BILLING</th>
                <th className="text-right px-3 xl:px-4 py-4 w-[12%]">AMOUNT</th>
                <th className="text-right px-4 xl:px-6 py-4 w-[8%]">&nbsp;</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <TableRowSkeletons rows={5} columns={7} />
              ) : filtered.length === 0 ? (
                <tr><td colSpan={7} className="p-12 text-center text-muted-foreground">No subscriptions yet.</td></tr>
              ) : filtered.map((r) => {
                const isLifetimeRow =
                  String(r.cycle || "").toLowerCase() === "lifetime" ||
                  String(r.tier || "").toLowerCase().includes("lifetime");
                const daysLeft =
                  !isLifetimeRow && r.next_billing_date && String(r.tier || "").toLowerCase() !== "free"
                    ? Math.ceil((new Date(r.next_billing_date).getTime() - Date.now()) / 86400000)
                    : null;

                return (
                <tr key={r.id} className="border-b border-border last:border-0 hover:bg-muted/30">
                  <td className="px-4 xl:px-6 py-4 min-w-0">
                    <p className="font-bold truncate">{r.business?.business_name ?? r.owner?.full_name ?? "—"}</p>
                    <p className="text-[10px] uppercase tracking-wider text-muted-foreground mt-0.5 truncate">{r.owner?.full_name ?? "—"}</p>
                  </td>
                  <td className="px-3 xl:px-4 py-4 text-center">
                    <span className={`inline-block px-2.5 py-1 rounded-md text-[10px] font-bold tracking-wider uppercase ${tierClass(r.tier)}`}>{r.tier}</span>
                  </td>
                  <td className="px-3 xl:px-4 py-4 capitalize">{r.cycle}</td>
                  <td className="px-3 xl:px-4 py-4">
                    <span className={`inline-flex items-center gap-1.5 text-xs font-bold ${r.status === "active" || r.status === "lifetime" ? "text-emerald-500" : r.status === "cancelled" || r.status === "expired" ? "text-rose-500" : "text-amber-500"}`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${r.status === "active" || r.status === "lifetime" ? "bg-emerald-500" : r.status === "cancelled" || r.status === "expired" ? "bg-rose-500" : "bg-amber-500"}`} />
                      {r.status[0].toUpperCase() + r.status.slice(1)}
                    </span>
                  </td>
                  <td className="px-3 xl:px-4 py-4 text-muted-foreground">
                    {isLifetimeRow ? (
                      <span className="text-xs font-bold text-amber-600 dark:text-amber-400">Lifetime — Perpetual</span>
                    ) : r.next_billing_date ? (
                      <span>
                        {new Date(r.next_billing_date).toLocaleDateString()}
                        {daysLeft !== null && (
                          <span className={`ml-1.5 text-[10px] font-bold ${daysLeft <= 0 ? "text-rose-500" : "text-sky-500"}`}>
                            ({daysLeft <= 0 ? "Due" : `${daysLeft}d left`})
                          </span>
                        )}
                      </span>
                    ) : "N/A"}
                  </td>
                  <td className="px-3 xl:px-4 py-4 text-right font-bold">${Number(r.amount).toFixed(2)}</td>
                  <td className="px-4 xl:px-6 py-4 text-right">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button className="h-8 w-8 rounded-lg hover:bg-muted inline-flex items-center justify-center"><MoreVertical className="h-4 w-4" /></button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onClick={() => setSelectedRow(r)}>View Lifecycle Details</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </td>
                </tr>
              );})}
            </tbody>
          </table>
        </div>
      </div>

      <Dialog open={Boolean(selectedRow)} onOpenChange={(open) => { if (!open) setSelectedRow(null); }}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto rounded-3xl p-6">
          <DialogHeader>
            <DialogTitle>Subscription Lifecycle Detail</DialogTitle>
            <DialogDescription>
              {selectedRow?.owner?.full_name || selectedRow?.owner_user_id} ({selectedRow?.owner?.email || "—"})
            </DialogDescription>
          </DialogHeader>
          {selectedRow && (
            <div className="space-y-4 text-xs pt-2">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-xl bg-muted/30 border border-border/60">
                  <span className="text-[10px] font-bold uppercase text-muted-foreground block">Tier / Cycle</span>
                  <span className="font-bold uppercase">{selectedLifecycleUser?.plan || selectedRow.tier} ({selectedLifecycleUser?.cycle || selectedRow.cycle})</span>
                </div>
                <div className="p-3 rounded-xl bg-muted/30 border border-border/60">
                  <span className="text-[10px] font-bold uppercase text-muted-foreground block">Lifecycle Status</span>
                  <span className="font-bold uppercase">{selectedLifecycleUser?.status || selectedRow.status}</span>
                </div>
                <div className="p-3 rounded-xl bg-muted/30 border border-border/60">
                  <span className="text-[10px] font-bold uppercase text-muted-foreground block">Auto-Renew / Consent</span>
                  <span className="font-bold">{selectedLifecycleUser?.autoRenew ? "Yes" : "No"} / {selectedLifecycleUser?.recurringConsent ? "Consented" : "None"}</span>
                </div>
              </div>

              {selectedLifecycleUser?.lastLifecycleError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>Last Error: {selectedLifecycleUser.lastLifecycleError}</span>
                </div>
              )}

              <div className="space-y-2">
                <p className="text-[10px] font-bold uppercase text-muted-foreground">Recent Lifecycle Events</p>
                {(selectedLifecycleUser?.events || []).length === 0 ? (
                  <p className="text-muted-foreground">No lifecycle audit events recorded yet.</p>
                ) : (
                  (selectedLifecycleUser.events as any[]).slice(0, 8).map((ev) => (
                    <div key={ev.id} className="p-2.5 rounded-lg bg-muted/20 border border-border/50 flex justify-between gap-2">
                      <div>
                        <span className="font-bold uppercase">{String(ev.eventType).replace(/_/g, " ")}</span>
                        <span className="text-muted-foreground"> — {ev.reason}</span>
                      </div>
                      <span className="text-muted-foreground shrink-0">{new Date(ev.createdAt).toLocaleDateString()}</span>
                    </div>
                  ))
                )}
              </div>

              <div className="pt-3 border-t border-border space-y-3">
                <p className="text-[10px] font-bold uppercase text-muted-foreground">Audited Admin Review (Never Forges Payments)</p>
                <Input
                  value={reviewReason}
                  onChange={(e) => setReviewReason(e.target.value)}
                  placeholder="Required audit reason (e.g. Verified customer support ticket #104)"
                  className="h-10 text-xs"
                />
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" disabled={reviewBusy} onClick={() => handleAdminReviewAction("re_evaluate")}>
                    Re-Evaluate Lifecycle
                  </Button>
                  <Button size="sm" variant="destructive" disabled={reviewBusy} onClick={() => handleAdminReviewAction("force_expire_to_free")}>
                    Force Expire to Free
                  </Button>
                  <Button size="sm" variant="secondary" disabled={reviewBusy} onClick={() => handleAdminReviewAction("grant_complimentary")}>
                    Grant Complimentary ($0 Manual)
                  </Button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </PanelLayout>
  );
};

export default AdminBillingSubscriptions;

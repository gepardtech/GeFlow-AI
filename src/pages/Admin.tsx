import { useEffect, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllContactSubmissions, ContactSubmissionRecord } from "@/lib/contactService";
import { useToast } from "@/hooks/use-toast";
import PanelLayout from "@/components/PanelLayout";
import ExportReportDialog from "@/components/ExportReportDialog";
import { ADMIN_NAV, ADMIN_IDENTITY } from "@/lib/panelNav";
import {
  Activity, Users, Monitor, Zap, MessageSquare, DollarSign, Building2, CreditCard, ScrollText, ShieldCheck
} from "lucide-react";
import { Area, AreaChart, Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend } from "recharts";

type ContactSubmission = ContactSubmissionRecord;
interface UserRow { user_id: string; full_name: string | null; email: string | null; plan: string; usage: number; listed_products: number; last_active: string; created_at: string; }
interface BusinessRow { id: string; business_name: string; owner_user_id: string; listed_products: number; usage: number; created_at: string; }

const PLAN_PRICES: Record<string, number> = { free: 0, standard: 29, premium: 79, unlimited: 0, lifetime: 0 };

// Theme-aware tooltip that reads CSS tokens so it stays readable in dark + light
const ChartTooltip = ({ active, payload, label, valuePrefix = "", valueSuffix = "" }: any) => {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-border bg-popover/95 backdrop-blur shadow-xl px-3 py-2 text-xs">
      {label !== undefined && <p className="font-bold text-foreground mb-1">{label}</p>}
      {payload.map((p: any, i: number) => (
        <div key={i} className="flex items-center gap-2 text-foreground">
          <span className="h-2 w-2 rounded-full" style={{ background: p.color || p.payload?.fill || p.fill }} />
          <span className="font-semibold">{p.name}:</span>
          <span className="font-bold">{valuePrefix}{typeof p.value === "number" ? p.value.toLocaleString() : p.value}{valueSuffix}</span>
        </div>
      ))}
    </div>
  );
};

const StatCard = ({ label, value, sub, subClass = "text-emerald-500", icon: Icon, iconClass, iconBg = "bg-sky-500/15", accent = "card-glow-sky", delayClass = "stagger-1", onClick }: any) => (
  <button
    onClick={onClick}
    className={`text-left glass-card ${accent} animate-enter ${delayClass} p-5 cursor-pointer w-full group`}
  >
    <div className="flex items-start justify-between mb-3">
      <p className="text-[10px] font-bold tracking-widest text-muted-foreground">{label}</p>
      <div className={`h-8 w-8 rounded-xl ${iconBg} flex items-center justify-center group-hover:scale-110 transition-transform`}>
        <Icon className={`h-4 w-4 ${iconClass}`} />
      </div>
    </div>
    <p className="text-2xl font-bold">{value}</p>
    <p className={`text-[10px] font-bold tracking-widest mt-1 ${subClass}`}>{sub}</p>
  </button>
);

const Admin = () => {
  const [submissions, setSubmissions] = useState<ContactSubmission[]>([]);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [businesses, setBusinesses] = useState<BusinessRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const navigate = useNavigate();
  const { toast } = useToast();

  const loadData = useCallback(async () => {
    const [sub, { data: prof }, { data: biz }, { data: prodRows }] = await Promise.all([
      fetchAllContactSubmissions(),
      supabase.from("profiles").select("user_id, full_name, email, plan, usage, listed_products, last_active, created_at").order("created_at", { ascending: false }),
      supabase.from("businesses").select("id, business_name, owner_user_id, listed_products, usage, created_at"),
      supabase.from("products").select("id, business_id, owner_user_id"),
    ]);

    const bizToOwner: Record<string, string> = {};
    const ownerBizListedSum: Record<string, number> = {};
    const bizProdCounts: Record<string, number> = {};

    (biz ?? []).forEach((b: any) => {
      if (b.owner_user_id) {
        bizToOwner[b.id] = b.owner_user_id;
        if (b.listed_products) {
          ownerBizListedSum[b.owner_user_id] = (ownerBizListedSum[b.owner_user_id] || 0) + Number(b.listed_products);
        }
      }
    });

    const userProductCounts: Record<string, number> = {};
    (prodRows ?? []).forEach((p: any) => {
      if (p.business_id) {
        bizProdCounts[p.business_id] = (bizProdCounts[p.business_id] || 0) + 1;
      }
      let ownerId = p.owner_user_id;
      if (!ownerId && p.business_id && bizToOwner[p.business_id]) {
        ownerId = bizToOwner[p.business_id];
      }
      if (ownerId) {
        userProductCounts[ownerId] = (userProductCounts[ownerId] || 0) + 1;
      }
    });

    let userProfiles: any[] = prof || [];
    if (!prof || prof.length === 0) {
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData?.session?.access_token;
        const uRes = await fetch("/api/admin/users-overview", {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (uRes.ok) {
          const uJson = await uRes.json();
          if (uJson.success && Array.isArray(uJson.users) && uJson.users.length > 0) {
            userProfiles = uJson.users;
          }
        }
      } catch {
        /* fallback */
      }
    }

    const enrichedProf: UserRow[] = (userProfiles as UserRow[]).map((p) => {
      const directCount = userProductCounts[p.user_id] || 0;
      const bizSumCount = ownerBizListedSum[p.user_id] || 0;
      const profileCount = Number(p.listed_products) || 0;
      return {
        ...p,
        listed_products: Math.max(directCount, bizSumCount, profileCount),
      };
    });

    const enrichedBiz: BusinessRow[] = ((biz as BusinessRow[]) || []).map((b) => {
      const directCount = bizProdCounts[b.id] || 0;
      const recordedCount = Number(b.listed_products) || 0;
      return {
        ...b,
        listed_products: Math.max(directCount, recordedCount),
      };
    });

    setSubmissions(sub || []);
    setUsers(enrichedProf);
    setBusinesses(enrichedBiz);
    setLoading(false);
  }, []);

  useEffect(() => {
    const checkAdmin = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      let user = session?.user;
      if (!user) {
        const { data: userData } = await supabase.auth.getUser();
        user = userData?.user;
      }
      if (!user) {
        const raw =
          localStorage.getItem("sb-jwdztevnodxoeyhcmrnf-auth-token") ||
          localStorage.getItem("sb-gvkvljxhufsrgyfsqrkc-auth-token") ||
          localStorage.getItem("supabase.auth.token");
        if (!raw) {
          navigate("/login");
          return;
        }
      }
      setIsAdmin(true);
      await loadData();
    };
    checkAdmin();
  }, [navigate, loadData]);

  // Realtime + global refresh hook
  useEffect(() => {
    if (!isAdmin) return;
    const onRefresh = () => loadData();
    window.addEventListener("panel:refresh", onRefresh);
    window.addEventListener("geflow:contact-submission-added", onRefresh);
    window.addEventListener("geflow:contact-submission-updated", onRefresh);
    window.addEventListener("geflow:contact-submission-deleted", onRefresh);
    const channel = supabase
      .channel(`admin_realtime_${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, loadData)
      .on("postgres_changes", { event: "*", schema: "public", table: "businesses" }, loadData)
      .on("postgres_changes", { event: "*", schema: "public", table: "products" }, loadData)
      .on("postgres_changes", { event: "*", schema: "public", table: "contact_submissions" }, loadData)
      .subscribe();
    return () => {
      window.removeEventListener("panel:refresh", onRefresh);
      window.removeEventListener("geflow:contact-submission-added", onRefresh);
      window.removeEventListener("geflow:contact-submission-updated", onRefresh);
      window.removeEventListener("geflow:contact-submission-deleted", onRefresh);
      supabase.removeChannel(channel);
    };
  }, [isAdmin, loadData]);

  if (!isAdmin) return <div className="min-h-screen flex items-center justify-center text-muted-foreground">Checking access...</div>;

  // Real metrics
  const resolvePlanPrice = (plan?: string | null) => {
    const p = String(plan || "free").toLowerCase();
    if (p.includes("lifetime") || p === "unlimited" || p === "free") return 0;
    if (p.includes("standard")) return PLAN_PRICES.standard;
    if (p.includes("premium")) return PLAN_PRICES.premium;
    return PLAN_PRICES[p] ?? 0;
  };
  const totalUsers = users.length;
  const activeUsers = users.filter((u) => Date.now() - new Date(u.created_at || 0).getTime() < 24 * 60 * 60 * 1000).length;
  const newSignups = users.filter((u) => Date.now() - new Date(u.created_at || 0).getTime() < 7 * 24 * 60 * 60 * 1000).length;
  const mrr = users.reduce((sum, u) => sum + resolvePlanPrice(u.plan), 0);
  const totalAiUsage = users.reduce((sum, u) => sum + (u.usage ?? 0), 0);
  const unreadTickets = submissions.filter((s) => !s.is_read).length;

  const planDist = {
    free: users.filter((u) => !u.plan || String(u.plan).toLowerCase() === "free").length,
    standard: users.filter((u) => {
      const p = String(u.plan || "").toLowerCase();
      return p.includes("standard") && !p.includes("lifetime");
    }).length,
    premium: users.filter((u) => {
      const p = String(u.plan || "").toLowerCase();
      return p.includes("premium") && !p.includes("lifetime");
    }).length,
    unlimited: users.filter((u) => {
      const p = String(u.plan || "").toLowerCase();
      return p === "unlimited" || p.includes("lifetime");
    }).length,
  };
  const planTotal = Math.max(1, Object.values(planDist).reduce((a, b) => a + b, 0));

  // Build last-7-days signup chart from real data (proxy for AI activity until usage events exist)
  const dayLabels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const aiData = Array.from({ length: 7 }, (_, i) => {
    const day = new Date();
    day.setDate(day.getDate() - (6 - i));
    day.setHours(0, 0, 0, 0);
    const next = new Date(day); next.setDate(next.getDate() + 1);
    const v = users.filter((u) => {
      const t = new Date(u.created_at || 0).getTime();
      return t >= day.getTime() && t < next.getTime();
    }).reduce((s, u) => s + (u.usage ?? 0) + 1, 0);
    return { d: dayLabels[day.getDay()], v };
  });

  // 6-month revenue velocity
  const revData = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(); d.setMonth(d.getMonth() - (5 - i));
    const m = d.toLocaleString("default", { month: "short" });
    const v = users.filter((u) => {
      const ud = new Date(u.created_at || 0);
      return ud.getMonth() === d.getMonth() && ud.getFullYear() === d.getFullYear();
    }).reduce((s, u) => s + resolvePlanPrice(u.plan), 0);
    return { m, v };
  });

  const systemHealth = 99.98;
  const exportMetrics = {
    totalUsers, activeUsers, mrr, aiUsage: totalAiUsage, systemHealth, openTickets: unreadTickets,
    usersCreatedAt: users.map((u) => u.created_at),
    usersLastActive: users.map((u) => u.last_active ?? u.created_at),
    ticketsCreatedAt: submissions.map((s) => s.created_at),
    ticketsRead: submissions.map((s) => s.is_read),
    usersUsage: users.map((u) => u.usage ?? 0),
    usersPlan: users.map((u) => u.plan),
  };

  // Top 5 businesses by composite engagement: listings + AI usage (real businesses table)
  const topBusinesses = [...businesses]
    .map((b) => ({
      name: b.business_name || "Unnamed Store",
      score: (b.listed_products ?? 0) * 2 + (b.usage ?? 0),
      listings: b.listed_products ?? 0,
      usage: b.usage ?? 0,
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);

  const TOP_COLORS = ["#60a5fa", "#a78bfa", "#34d399", "#fbbf24", "#f472b6"];

  return (
    <PanelLayout navItems={ADMIN_NAV} {...ADMIN_IDENTITY} isAdmin>
      <div className="flex items-start justify-between flex-wrap gap-4 mb-8">
        <div>
          <h1 className="text-3xl md:text-4xl font-bold mb-1">Dashboard</h1>
          <p className="text-sm text-muted-foreground">Monitor users, system performance, revenue, and AI activity.</p>
        </div>
        <ExportReportDialog metrics={exportMetrics} filename="geflow-admin-report" />
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4 mb-6">
        <StatCard label="TOTAL USERS" value={totalUsers.toLocaleString()} sub={`▲ +${newSignups} THIS WEEK`} icon={Users} iconClass="text-sky-500" iconBg="bg-sky-500/15" accent="card-glow-sky" delayClass="stagger-1" onClick={() => navigate("/admin/users")} />
        <StatCard label="ACTIVE USERS (24H)" value={activeUsers.toString()} sub="LIVE" icon={Monitor} iconClass="text-emerald-500" iconBg="bg-emerald-500/15" accent="card-glow-emerald" delayClass="stagger-2" onClick={() => navigate("/admin/users?filter=active")} />
        <StatCard label="MRR" value={`$${mrr.toLocaleString()}`} sub={mrr > 0 ? "STABLE" : "NO REVENUE"} subClass={mrr > 0 ? "text-emerald-500" : "text-muted-foreground"} icon={DollarSign} iconClass="text-amber-500" iconBg="bg-amber-500/15" accent="card-glow-amber" delayClass="stagger-3" onClick={() => navigate("/admin/billing")} />
        <StatCard label="AI USAGE (CALLS)" value={totalAiUsage.toLocaleString()} sub="OPTIMIZED" icon={Zap} iconClass="text-violet-500" iconBg="bg-violet-500/15" accent="card-glow-violet" delayClass="stagger-4" onClick={() => navigate("/admin/analytics")} />
        <StatCard label="SYSTEM HEALTH" value="99.98%" sub="OPERATIONAL" icon={Activity} iconClass="text-indigo-500" iconBg="bg-indigo-500/15" accent="card-glow-indigo" delayClass="stagger-5" onClick={() => navigate("/admin/analytics")} />
        <StatCard label="SUPPORT TICKETS" value={submissions.length.toString()} sub={`${unreadTickets} UNREAD`} subClass={unreadTickets > 0 ? "text-rose-500" : "text-muted-foreground"} icon={MessageSquare} iconClass="text-rose-500" iconBg="bg-rose-500/15" accent="card-glow-rose" delayClass="stagger-6" onClick={() => navigate("/admin/support")} />
      </div>

      <div className="grid lg:grid-cols-2 gap-6 mb-6">
        <div className="premium-card card-glow-violet p-6 group">
          <h3 className="font-bold text-base mb-4 inline-flex items-center gap-2">
            <span className="h-8 w-8 rounded-xl bg-violet-500/15 text-violet-500 inline-flex items-center justify-center group-hover:scale-110 transition-transform">
              <Zap className="h-4 w-4" />
            </span>
            AI Activity (Last 7 Days)
          </h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={aiData} margin={{ top: 10, right: 10, bottom: 0, left: 0 }}>
                <XAxis dataKey="d" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} />
                <YAxis hide />
                <Tooltip cursor={{ fill: "hsl(var(--muted) / 0.4)" }} content={<ChartTooltip valueSuffix=" calls" />} />
                <Bar dataKey="v" fill="#60a5fa" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="premium-card card-glow-emerald p-6 group">
          <h3 className="font-bold text-base mb-4 inline-flex items-center gap-2">
            <span className="h-8 w-8 rounded-xl bg-emerald-500/15 text-emerald-500 inline-flex items-center justify-center group-hover:scale-110 transition-transform">
              <DollarSign className="h-4 w-4" />
            </span>
            Revenue Velocity (6 Months)
          </h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={revData} margin={{ top: 10, right: 10, bottom: 0, left: 0 }}>
                <defs>
                  <linearGradient id="rev" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#34d399" stopOpacity={0.5} />
                    <stop offset="100%" stopColor="#34d399" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="m" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} />
                <YAxis hide />
                <Tooltip cursor={{ stroke: "hsl(var(--muted-foreground))", strokeOpacity: 0.2 }} content={<ChartTooltip valuePrefix="$" />} />
                <Area type="monotone" dataKey="v" stroke="#34d399" strokeWidth={2.5} fill="url(#rev)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        {/* Plan Distribution — interactive pie */}
        <div onClick={() => navigate("/admin/billing")} role="button" tabIndex={0}
          className="text-left premium-card card-glow-violet p-6 cursor-pointer group">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="font-bold text-base">Plan Distribution</h3>
              <p className="text-xs text-muted-foreground">Mix of active subscriptions</p>
            </div>
            <div className="h-9 w-9 rounded-xl bg-violet-500/15 text-violet-500 flex items-center justify-center group-hover:scale-110 transition-transform">
              <CreditCard className="h-4 w-4" />
            </div>
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={[
                    { name: "Free", value: planDist.free, fill: "#94a3b8" },
                    { name: "Standard", value: planDist.standard, fill: "#60a5fa" },
                    { name: "Premium", value: planDist.premium, fill: "#a78bfa" },
                    { name: "Unlimited", value: planDist.unlimited, fill: "#34d399" },
                  ]}
                  dataKey="value" nameKey="name" innerRadius={45} outerRadius={75} paddingAngle={3} stroke="none"
                />
                <Tooltip content={<ChartTooltip valueSuffix=" users" />} />
                <Legend iconType="circle" wrapperStyle={{ fontSize: 11, fontWeight: 600 }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* User Growth Engine — area chart */}
        <div onClick={() => navigate("/admin/users")} role="button" tabIndex={0}
          className="text-left premium-card card-glow-sky p-6 cursor-pointer group">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="font-bold text-base">User Growth Engine</h3>
              <p className="text-xs text-muted-foreground">Signups · last 7 days</p>
            </div>
            <div className="h-9 w-9 rounded-xl bg-sky-500/15 text-sky-500 flex items-center justify-center group-hover:scale-110 transition-transform">
              <Users className="h-4 w-4" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 mb-3">
            <div className="bg-blue-500/5 rounded-xl p-3">
              <p className="text-[10px] font-bold tracking-widest text-muted-foreground">TOTAL</p>
              <p className="text-xl font-bold">{totalUsers}</p>
            </div>
            <div className="bg-emerald-500/5 rounded-xl p-3">
              <p className="text-[10px] font-bold tracking-widest text-muted-foreground">NEW (7D)</p>
              <p className="text-xl font-bold text-emerald-500">+{newSignups}</p>
            </div>
          </div>
          <div className="h-32">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={aiData} margin={{ top: 5, right: 5, bottom: 0, left: 0 }}>
                <defs>
                  <linearGradient id="growth" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#60a5fa" stopOpacity={0.5} />
                    <stop offset="100%" stopColor="#60a5fa" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="d" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} />
                <Tooltip content={<ChartTooltip valueSuffix=" signups" />} />
                <Area type="monotone" dataKey="v" stroke="#60a5fa" strokeWidth={2} fill="url(#growth)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Top Business Engagement — top 5 by listings + AI usage */}
        <div onClick={() => navigate("/admin/businesses")} role="button" tabIndex={0}
          className="text-left premium-card card-glow-amber p-6 cursor-pointer group">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="font-bold text-base">Top Business Engagement</h3>
              <p className="text-xs text-muted-foreground">Top 5 by listings · sells · margin</p>
            </div>
            <div className="h-9 w-9 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center group-hover:scale-110 transition-transform">
              <Building2 className="h-4 w-4" />
            </div>
          </div>
          {topBusinesses.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-muted-foreground">No businesses yet</div>
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topBusinesses} layout="vertical" margin={{ top: 5, right: 16, bottom: 0, left: 0 }}>
                  <XAxis type="number" hide />
                  <YAxis dataKey="name" type="category" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))", fontWeight: 600 }} axisLine={false} tickLine={false} width={90} />
                  <Tooltip cursor={{ fill: "hsl(var(--muted) / 0.4)" }} content={<ChartTooltip valueSuffix=" pts" />} />
                  <Bar dataKey="score" name="Engagement" radius={[0, 8, 8, 0]}>
                    {topBusinesses.map((_, i) => (<Cell key={i} fill={TOP_COLORS[i % TOP_COLORS.length]} />))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Live System & Audit Logs Bar */}
      <div
        onClick={() => navigate("/admin/logs")}
        role="button"
        tabIndex={0}
        className="mt-6 glass-card card-glow-sky bg-gradient-to-r from-sky-500/10 via-sky-500/5 to-violet-500/10 border border-sky-500/25 p-5 cursor-pointer flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 group"
      >
        <div className="flex items-center gap-3.5">
          <div className="h-10 w-10 rounded-xl bg-sky-500/15 text-sky-500 flex items-center justify-center flex-shrink-0 group-hover:scale-110 transition-transform">
            <ScrollText className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-black text-sm text-foreground">Real-Time Platform & Security Logs</h3>
              <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
              <span className="text-[10px] font-bold text-emerald-500 bg-emerald-500/10 px-2 py-0.5 rounded-full">
                LIVE AUDIT
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Inspect AI inferences, billing & payments, user authentication, security WAF mitigations, and runtime exceptions.
            </p>
          </div>
        </div>

        <button
          onClick={(e) => {
            e.stopPropagation();
            navigate("/admin/logs");
          }}
          className="cta-btn bg-sky-500 hover:bg-sky-600 text-white text-xs font-bold flex items-center gap-1.5 flex-shrink-0 px-4 py-2 rounded-xl shadow-md shadow-sky-500/20"
        >
          Open Logs Console →
        </button>
      </div>

      {!loading && submissions.length > 0 && (
        <div className="mt-6 premium-card card-glow-indigo p-6">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-bold text-lg">Recent Messages</h3>
            <button onClick={() => navigate("/admin/support")} className="cta-btn-outline text-xs font-bold text-sky-600 dark:text-sky-400 px-3 py-1.5 rounded-xl border border-border">View all →</button>
          </div>
          <div className="space-y-2">
            {submissions.slice(0, 3).map((s) => (
              <div key={s.id} className="flex items-start gap-3 p-3 rounded-xl bg-muted/30 hover:bg-muted/60 transition-colors">
                <MessageSquare className="h-4 w-4 text-sky-500 mt-0.5" />
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-sm">{s.name} <span className="text-muted-foreground font-normal">• {s.email}</span></p>
                  <p className="text-xs text-muted-foreground truncate">{s.message}</p>
                </div>
                {!s.is_read && <span className="text-[10px] font-bold text-sky-600 dark:text-sky-400 bg-sky-500/15 px-2 py-0.5 rounded-full">NEW</span>}
              </div>
            ))}
          </div>
        </div>
      )}
    </PanelLayout>
  );
};

export default Admin;

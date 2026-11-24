import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Banknote,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  Hourglass,
  RefreshCw,
  ShieldCheck,
  TrendingUp,
  UserPlus,
  Users,
  Wallet,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import AdminGuard from "@/components/AdminGuard";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  PanelEmptyState,
  PanelErrorState,
  ReferralPageHeader,
  StatusTag,
} from "@/components/referrals/ReferralUi";
import { formatCents, formatDateOnly, formatDateTime, referralFetch } from "@/lib/referralApi";

type OverviewRange =
  | "today"
  | "7d"
  | "30d"
  | "90d"
  | "this_month"
  | "previous_month"
  | "this_year"
  | "custom"
  | "all";

const RANGE_LABELS: Record<OverviewRange, string> = {
  today: "Today",
  "7d": "Last 7 Days",
  "30d": "Last 30 Days",
  "90d": "Last 90 Days",
  this_month: "This Month",
  previous_month: "Previous Month",
  this_year: "This Year",
  custom: "Custom Range",
  all: "All Time",
};

function getInitials(name?: string | null, email?: string | null): string {
  const source = (name || email || "U").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function formatDeltaBadge(current: number, previous: number | null | undefined): string | null {
  if (previous === null || previous === undefined) return null;
  if (previous === 0 && current === 0) return "No change vs prev. period";
  if (previous === 0) return `+${current} vs 0 prev. period`;
  const diff = current - previous;
  const pct = ((diff / previous) * 100).toFixed(1);
  const sign = diff >= 0 ? "+" : "";
  return `${sign}${pct}% vs prev. period`;
}

function formatMultiCurrencyList(
  totals: Record<string, any> | undefined,
  field: string
): string {
  if (!totals) return formatCents(0);
  const entries = Object.values(totals);
  if (entries.length === 0) return formatCents(0);
  if (entries.length === 1) {
    return formatCents(entries[0][field] || 0, entries[0].currency || "USD");
  }
  return entries
    .map((entry: any) => `${entry.currency}: ${formatCents(entry[field] || 0, entry.currency)}`)
    .join(" · ");
}

function OverviewKpiSkeletonGrid() {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div key={idx} className="rounded-xl border border-border bg-card p-5 space-y-3">
            <div className="h-3.5 w-32 rounded bg-muted animate-pulse" />
            <div className="h-7 w-24 rounded bg-muted animate-pulse" />
            <div className="h-3 w-44 rounded bg-muted/70 animate-pulse" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="h-24 rounded-xl border border-border bg-card p-5 animate-pulse bg-muted/20" />
        <div className="h-24 rounded-xl border border-border bg-card p-5 animate-pulse bg-muted/20" />
      </div>
    </div>
  );
}

function ChartSkeletonCard({ title }: { title: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-5 space-y-4">
      <div className="flex items-center justify-between">
        <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{title}</span>
        <div className="h-4 w-20 rounded bg-muted animate-pulse" />
      </div>
      <div className="h-60 rounded-lg bg-muted/50 animate-pulse" />
    </div>
  );
}

export const AdminReferralOverview: React.FC = () => {
  const navigate = useNavigate();
  const [range, setRange] = useState<OverviewRange>("30d");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [appliedCustom, setAppliedCustom] = useState<{ from: string; to: string } | null>(null);

  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Separate lightweight operational drawer & activity dialog (read-only inspection from Overview)
  const [selectedApplication, setSelectedApplication] = useState<any>(null);
  const [appDetailLoading, setAppDetailLoading] = useState(false);
  const [appDetailData, setAppDetailData] = useState<any>(null);
  const [appDetailError, setAppDetailError] = useState<string | null>(null);

  const [selectedActivity, setSelectedActivity] = useState<any>(null);

  const buildQueryUrl = useCallback(
    (targetRange: OverviewRange, customRange: { from: string; to: string } | null) => {
      const params = new URLSearchParams();
      params.set("range", targetRange);
      if (targetRange === "custom" && customRange) {
        if (customRange.from) params.set("from", customRange.from);
        if (customRange.to) params.set("to", customRange.to);
      }
      return `/api/admin/referrals/overview?${params.toString()}`;
    },
    []
  );

  const loadOverview = useCallback(
    async (
      targetRange: OverviewRange = range,
      customRange: { from: string; to: string } | null = appliedCustom,
      isRefresh = false
    ) => {
      if (isRefresh && data) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setError(null);
      try {
        const url = buildQueryUrl(targetRange, customRange);
        const json = await referralFetch(url);
        setData(json);
      } catch (e: any) {
        setError(e?.message || "Failed to load referral overview metrics.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [appliedCustom, buildQueryUrl, data, range]
  );

  useEffect(() => {
    if (range !== "custom") {
      loadOverview(range, null, Boolean(data));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range]);

  const handleApplyCustomRange = () => {
    if (!customFrom && !customTo) return;
    const next = { from: customFrom, to: customTo };
    setAppliedCustom(next);
    loadOverview("custom", next, Boolean(data));
  };

  const openApplicationDrawer = async (app: any) => {
    setSelectedApplication(app);
    setAppDetailData(null);
    setAppDetailError(null);
    setAppDetailLoading(true);
    try {
      const res = await referralFetch(`/api/admin/referrals/applications/${encodeURIComponent(app.id)}`);
      setAppDetailData(res);
    } catch (e: any) {
      setAppDetailError(e?.message || "Could not load application details.");
    } finally {
      setAppDetailLoading(false);
    }
  };

  const kpis = data?.kpis;
  const currencyTotals = data?.currencyTotals as Record<string, any> | undefined;
  const growthSeries = data?.charts?.growthSeries || [];
  const commissionSeries = data?.charts?.commissionSeries || [];
  const granularityLabel =
    data?.charts?.granularity === "day"
      ? "Daily"
      : data?.charts?.granularity === "week"
      ? "Weekly"
      : "Monthly";
  const recentApplications: any[] = (data?.recentApplications || []).slice(0, 5);
  const pendingWithdrawals: any[] = (data?.pendingWithdrawals || data?.recentWithdrawals || []).slice(0, 5);
  const recentActivity: any[] = data?.recentActivity || [];
  const operationalAlerts: any[] = data?.operationalAlerts || [];
  const reconciliation = data?.reconciliation;

  const periodDeltaDirect = useMemo(
    () => formatDeltaBadge(kpis?.totalAttributions ?? 0, kpis?.previousPeriod?.attributions),
    [kpis]
  );
  const periodDeltaQualified = useMemo(
    () => formatDeltaBadge(kpis?.qualifiedReferrals ?? 0, kpis?.previousPeriod?.qualifiedReferrals),
    [kpis]
  );

  return (
    <AdminGuard>
      <PanelLayout
        isAdmin
        navItems={ADMIN_NAV}
        sidebarLabel={ADMIN_IDENTITY.sidebarLabel}
        identityName={ADMIN_IDENTITY.identityName}
        identityRole={ADMIN_IDENTITY.identityRole}
        identityBadgeClass={ADMIN_IDENTITY.identityBadgeClass}
        initial={ADMIN_IDENTITY.initial}
      >
        <div className="space-y-6">
          <ReferralPageHeader
            title="Referral Overview"
            description="Monitor referral program performance, user growth and operational activity."
            actions={
              <div className="flex flex-wrap items-center gap-2">
                {data?.lastUpdatedAt ? (
                  <span className="text-[11px] font-mono text-muted-foreground flex items-center gap-1 mr-1">
                    <Clock className="h-3 w-3" />
                    Last updated {formatDateTime(data.lastUpdatedAt)}
                  </span>
                ) : null}
                <Select
                  value={range}
                  onValueChange={(val) => {
                    const next = val as OverviewRange;
                    setRange(next);
                  }}
                >
                  <SelectTrigger aria-label="Reporting date range" className="w-[168px] h-9 text-xs">
                    <Calendar className="h-3.5 w-3.5 mr-1.5 text-muted-foreground shrink-0" />
                    <SelectValue placeholder="Date range" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="today">Today</SelectItem>
                    <SelectItem value="7d">Last 7 Days</SelectItem>
                    <SelectItem value="30d">Last 30 Days</SelectItem>
                    <SelectItem value="90d">Last 90 Days</SelectItem>
                    <SelectItem value="this_month">This Month</SelectItem>
                    <SelectItem value="previous_month">Previous Month</SelectItem>
                    <SelectItem value="this_year">This Year</SelectItem>
                    <SelectItem value="all">All Time</SelectItem>
                    <SelectItem value="custom">Custom Range</SelectItem>
                  </SelectContent>
                </Select>

                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => loadOverview(range, appliedCustom, true)}
                  disabled={loading || refreshing}
                  className="cta-btn-outline h-9 text-xs gap-1.5 whitespace-nowrap shrink-0 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200 shadow-sm hover:shadow-md hover:shadow-sky-500/20"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading || refreshing ? "animate-spin" : ""}`} />
                  Refresh
                </Button>
              </div>
            }
          />

          {/* Custom Date Range Controls */}
          {range === "custom" ? (
            <div className="animate-enter rounded-xl border border-sky-500/25 bg-card p-3.5 shadow-md shadow-sky-500/10 flex flex-wrap items-end gap-3 transition-all duration-300">
              <div>
                <label htmlFor="overview-from" className="text-[11px] font-semibold text-muted-foreground block mb-1">
                  From Date
                </label>
                <Input
                  id="overview-from"
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="h-8 text-xs w-40"
                />
              </div>
              <div>
                <label htmlFor="overview-to" className="text-[11px] font-semibold text-muted-foreground block mb-1">
                  To Date
                </label>
                <Input
                  id="overview-to"
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="h-8 text-xs w-40"
                />
              </div>
              <Button
                size="sm"
                className="cta-btn h-8 text-xs bg-gradient-to-r from-sky-500 to-blue-600 text-white border-0 shadow-md shadow-sky-500/30 hover:shadow-lg hover:shadow-sky-500/45 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                onClick={handleApplyCustomRange}
                disabled={(!customFrom && !customTo) || loading || refreshing}
              >
                Apply Range
              </Button>
            </div>
          ) : null}

          {/* Inline partial refresh error banner (does not wipe already-rendered data) */}
          {error && data ? <PanelErrorState message={error} onRetry={() => loadOverview(range, appliedCustom, true)} /> : null}

          {loading && !data ? (
            <div className="space-y-6">
              <OverviewKpiSkeletonGrid />
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <ChartSkeletonCard title="Referral Growth" />
                <ChartSkeletonCard title="Commission Performance" />
              </div>
            </div>
          ) : error && !data ? (
            <PanelErrorState message={error} onRetry={() => loadOverview(range, appliedCustom)} />
          ) : (
            <>
              {/* 6 Primary KPI Cards */}
              <section aria-label="Key performance metrics" className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {/* Card 1 — Total Referral Users */}
                  <div className="animate-enter stagger-1 group rounded-xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-3 shadow-md shadow-sky-500/10 hover:shadow-xl hover:shadow-sky-500/25 hover:border-sky-400/50 hover:-translate-y-1 transition-all duration-300">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="h-8 w-8 rounded-lg bg-sky-500/12 text-sky-600 dark:text-sky-400 ring-1 ring-sky-500/20 flex items-center justify-center group-hover:scale-110 group-hover:bg-sky-500 group-hover:text-white group-hover:shadow-md group-hover:shadow-sky-500/35 transition-all duration-300">
                          <Users className="h-4 w-4" />
                        </span>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Total Referral Users
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-muted-foreground">All-time</span>
                    </div>
                    <div>
                      <p className="text-2xl font-bold font-mono tabular-nums tracking-tight text-foreground">
                        {kpis?.totalReferrers ?? 0}
                      </p>
                      <p className="text-xs text-muted-foreground mt-1">
                        {kpis?.activeReferrers ?? 0} active · {kpis?.suspendedReferrers ?? 0} suspended
                        {(kpis?.ineligibleReferrers ?? 0) > 0 ? ` · ${kpis.ineligibleReferrers} ineligible` : ""}
                      </p>
                    </div>
                    <div className="pt-2 border-t border-border/60">
                      <Link
                        to="/admin/referrals/applications-users?tab=approved"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-600 dark:text-sky-400 hover:text-sky-500 transition-colors"
                      >
                        Manage referral users <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform duration-200" />
                      </Link>
                    </div>
                  </div>

                  {/* Card 2 — Pending Applications */}
                  <div className="animate-enter stagger-2 group rounded-xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-3 shadow-md shadow-amber-500/10 hover:shadow-xl hover:shadow-amber-500/25 hover:border-amber-400/50 hover:-translate-y-1 transition-all duration-300">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="h-8 w-8 rounded-lg bg-amber-500/12 text-amber-600 dark:text-amber-400 ring-1 ring-amber-500/20 flex items-center justify-center group-hover:scale-110 group-hover:bg-amber-500 group-hover:text-white group-hover:shadow-md group-hover:shadow-amber-500/35 transition-all duration-300 relative">
                          <Clock className="h-4 w-4" />
                          {(kpis?.pendingApplications ?? 0) > 0 ? (
                            <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-amber-500 animate-ping" />
                          ) : null}
                        </span>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Pending Applications
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-muted-foreground">Current queue</span>
                    </div>
                    <div>
                      <p
                        className={`text-2xl font-bold font-mono tabular-nums tracking-tight ${
                          (kpis?.pendingApplications ?? 0) > 0
                            ? "text-amber-600 dark:text-amber-400"
                            : "text-foreground"
                        }`}
                      >
                        {kpis?.pendingApplications ?? 0}
                      </p>
                      <p className="text-xs text-muted-foreground mt-1">
                        {(kpis?.pendingApplications ?? 0) > 0 && kpis?.oldestPendingApplicationAt
                          ? `Oldest pending: ${formatDateOnly(kpis.oldestPendingApplicationAt)} (${kpis.oldestPendingAgeHours}h)`
                          : "Queue is clear"}
                      </p>
                    </div>
                    <div className="pt-2 border-t border-border/60">
                      <Link
                        to="/admin/referrals/applications-users?tab=applications&status=pending"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400 hover:text-amber-500 transition-colors"
                      >
                        Review pending applications <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform duration-200" />
                      </Link>
                    </div>
                  </div>

                  {/* Card 3 — Direct Referrals */}
                  <div className="animate-enter stagger-3 group rounded-xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-3 shadow-md shadow-indigo-500/10 hover:shadow-xl hover:shadow-indigo-500/25 hover:border-indigo-400/50 hover:-translate-y-1 transition-all duration-300">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="h-8 w-8 rounded-lg bg-indigo-500/12 text-indigo-600 dark:text-indigo-400 ring-1 ring-indigo-500/20 flex items-center justify-center group-hover:scale-110 group-hover:bg-indigo-500 group-hover:text-white group-hover:shadow-md group-hover:shadow-indigo-500/35 transition-all duration-300">
                          <UserPlus className="h-4 w-4" />
                        </span>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Direct Referrals
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-muted-foreground">
                        {RANGE_LABELS[range]}
                      </span>
                    </div>
                    <div>
                      <div className="flex items-baseline gap-2.5">
                        <p className="text-2xl font-bold font-mono tabular-nums tracking-tight text-foreground">
                          {kpis?.totalAttributions ?? 0}
                        </p>
                        <span className="text-xs font-mono text-muted-foreground">
                          ({kpis?.allTimeTotalAttributions ?? 0} all-time)
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        {periodDeltaDirect || "Total valid direct attributions tracked"}
                      </p>
                    </div>
                    <div className="pt-2 border-t border-border/60">
                      <Link
                        to="/admin/referrals/referrals-commissions?tab=tracking"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:text-indigo-500 transition-colors"
                      >
                        View referral attributions <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform duration-200" />
                      </Link>
                    </div>
                  </div>

                  {/* Card 4 — Qualified Referrals */}
                  <div className="animate-enter stagger-4 group rounded-xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-3 shadow-md shadow-emerald-500/10 hover:shadow-xl hover:shadow-emerald-500/25 hover:border-emerald-400/50 hover:-translate-y-1 transition-all duration-300">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="h-8 w-8 rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-emerald-500/20 flex items-center justify-center group-hover:scale-110 group-hover:bg-emerald-500 group-hover:text-white group-hover:shadow-md group-hover:shadow-emerald-500/35 transition-all duration-300">
                          <CheckCircle2 className="h-4 w-4" />
                        </span>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Qualified Referrals
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-muted-foreground">
                        {RANGE_LABELS[range]}
                      </span>
                    </div>
                    <div>
                      <div className="flex items-baseline gap-2.5">
                        <p className="text-2xl font-bold font-mono tabular-nums tracking-tight text-emerald-600 dark:text-emerald-400">
                          {kpis?.qualifiedReferrals ?? 0}
                        </p>
                        <span className="text-xs font-mono text-muted-foreground">
                          ({kpis?.allTimeQualifiedReferrals ?? 0} all-time)
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        Qualification rate: {kpis?.conversionRatePercent ?? 0}%
                        {periodDeltaQualified ? ` · ${periodDeltaQualified}` : ""}
                      </p>
                    </div>
                    <div className="pt-2 border-t border-border/60">
                      <Link
                        to="/admin/referrals/referrals-commissions?tab=tracking"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400 hover:text-emerald-500 transition-colors"
                      >
                        Inspect qualified conversions <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform duration-200" />
                      </Link>
                    </div>
                  </div>

                  {/* Card 5 — Commission Generated */}
                  <div className="animate-enter stagger-5 group rounded-xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-3 shadow-md shadow-violet-500/10 hover:shadow-xl hover:shadow-violet-500/25 hover:border-violet-400/50 hover:-translate-y-1 transition-all duration-300">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="h-8 w-8 rounded-lg bg-violet-500/12 text-violet-600 dark:text-violet-400 ring-1 ring-violet-500/20 flex items-center justify-center group-hover:scale-110 group-hover:bg-violet-500 group-hover:text-white group-hover:shadow-md group-hover:shadow-violet-500/35 transition-all duration-300">
                          <TrendingUp className="h-4 w-4" />
                        </span>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Commission Generated
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-muted-foreground">
                        {RANGE_LABELS[range]}
                      </span>
                    </div>
                    <div>
                      <p className="text-2xl font-bold font-mono tabular-nums tracking-tight text-foreground">
                        {formatMultiCurrencyList(currencyTotals, "commissionGeneratedCents")}
                      </p>
                      <p className="text-xs text-muted-foreground mt-1">
                        All-time: {formatMultiCurrencyList(currencyTotals, "allTimeGeneratedCents")} · Excludes reversed (
                        {formatMultiCurrencyList(currencyTotals, "reversedCommissionCents")})
                      </p>
                    </div>
                    <div className="pt-2 border-t border-border/60">
                      <Link
                        to="/admin/referrals/referrals-commissions?tab=transactions"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-600 dark:text-violet-400 hover:text-violet-500 transition-colors"
                      >
                        View commission ledger <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform duration-200" />
                      </Link>
                    </div>
                  </div>

                  {/* Card 6 — Pending Commission */}
                  <div className="animate-enter stagger-6 group rounded-xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-3 shadow-md shadow-rose-500/10 hover:shadow-xl hover:shadow-rose-500/25 hover:border-rose-400/50 hover:-translate-y-1 transition-all duration-300">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="h-8 w-8 rounded-lg bg-rose-500/12 text-rose-600 dark:text-rose-400 ring-1 ring-rose-500/20 flex items-center justify-center group-hover:scale-110 group-hover:bg-rose-500 group-hover:text-white group-hover:shadow-md group-hover:shadow-rose-500/35 transition-all duration-300">
                          <Hourglass className="h-4 w-4" />
                        </span>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Pending Commission
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-muted-foreground">Current balance</span>
                    </div>
                    <div>
                      <p className="text-2xl font-bold font-mono tabular-nums tracking-tight text-amber-600 dark:text-amber-400">
                        {formatMultiCurrencyList(currencyTotals, "pendingCommissionCents")}
                      </p>
                      <p className="text-xs text-muted-foreground mt-1">
                        {kpis?.pendingCommissionCount ?? 0} transaction(s) currently in holding or review
                      </p>
                    </div>
                    <div className="pt-2 border-t border-border/60">
                      <Link
                        to="/admin/referrals/referrals-commissions?tab=transactions"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:text-rose-500 transition-colors"
                      >
                        View pending commissions <ArrowRight className="h-3.5 w-3.5 group-hover:translate-x-1 transition-transform duration-200" />
                      </Link>
                    </div>
                  </div>
                </div>

                {/* 2 Compact Operational / Liability Cards */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="animate-enter stagger-3 group rounded-xl border border-emerald-500/20 bg-card p-4 flex items-center justify-between gap-4 shadow-md shadow-emerald-500/10 hover:shadow-xl hover:shadow-emerald-500/20 hover:border-emerald-400/50 hover:-translate-y-0.5 transition-all duration-300">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="h-6 w-6 rounded-md bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                          <Wallet className="h-3.5 w-3.5" />
                        </span>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Available Commission Liability
                        </span>
                        <span className="text-[11px] font-mono text-muted-foreground">· Current</span>
                      </div>
                      <p className="text-lg font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                        {formatMultiCurrencyList(currencyTotals, "availableLiabilityCents")}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Withdrawable balance across referral wallets (distinct from lifetime earnings). Reserved:{" "}
                        {formatMultiCurrencyList(currencyTotals, "reservedLiabilityCents")}
                      </p>
                      {reconciliation ? (
                        <p className="text-[11px] font-mono text-muted-foreground flex items-center gap-1 pt-0.5">
                          <ShieldCheck
                            className={`h-3.5 w-3.5 ${
                              reconciliation.mismatchedWallets === 0
                                ? "text-emerald-500"
                                : "text-destructive"
                            }`}
                          />
                          {reconciliation.mismatchedWallets === 0
                            ? `Ledger verified across ${reconciliation.checkedWallets} wallet(s)`
                            : `${reconciliation.mismatchedWallets} wallet reconciliation mismatch(es)`}
                        </p>
                      ) : null}
                    </div>
                    <Link
                      to="/admin/referrals/wallets-withdrawals?tab=wallets"
                      className="cta-btn inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-emerald-500 to-teal-600 text-white px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 shadow-md shadow-emerald-500/25 hover:shadow-lg hover:shadow-emerald-500/40 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                    >
                      View Wallets <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>

                  <div className="animate-enter stagger-4 group rounded-xl border border-violet-500/20 bg-card p-4 flex items-center justify-between gap-4 shadow-md shadow-violet-500/10 hover:shadow-xl hover:shadow-violet-500/20 hover:border-violet-400/50 hover:-translate-y-0.5 transition-all duration-300">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="h-6 w-6 rounded-md bg-violet-500/12 text-violet-600 dark:text-violet-400 flex items-center justify-center">
                          <Banknote className="h-3.5 w-3.5" />
                        </span>
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Pending Withdrawals
                        </span>
                        <span className="text-[11px] font-mono text-muted-foreground">· Current queue</span>
                      </div>
                      <p className="text-lg font-bold font-mono tabular-nums text-foreground">
                        {kpis?.pendingWithdrawalsCount ?? 0} request(s) ·{" "}
                        {formatMultiCurrencyList(currencyTotals, "pendingWithdrawalsCents")}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Includes requested, under verification, approved, and processing requests awaiting settlement.
                      </p>
                    </div>
                    <Link
                      to="/admin/referrals/wallets-withdrawals?tab=withdrawals"
                      className="cta-btn inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-violet-500 to-indigo-600 text-white px-3 py-2 text-xs font-semibold whitespace-nowrap shrink-0 shadow-md shadow-violet-500/25 hover:shadow-lg hover:shadow-violet-500/40 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                    >
                      View Withdrawals <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>
                </div>
              </section>

              {/* Performance Charts */}
              <section aria-label="Performance charts" className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Chart A — Referral Growth */}
                <div className="animate-enter stagger-4 premium-card rounded-xl border border-border/80 bg-card p-5 space-y-3 shadow-md shadow-sky-500/10 hover:shadow-xl hover:shadow-sky-500/20 hover:border-sky-400/40 transition-all duration-300">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-foreground">Referral Growth</h2>
                      <p className="text-xs text-muted-foreground">
                        New referral registrations vs. qualified paying referrals ({granularityLabel} · UTC)
                      </p>
                    </div>
                    <span className="text-[11px] font-mono text-muted-foreground">
                      {RANGE_LABELS[range]}
                    </span>
                  </div>
                  {growthSeries.length === 0 ? (
                    <PanelEmptyState
                      title="No referral registration data in range"
                      description="Direct referral signups and qualified referrals will appear chronologically as records are created."
                    />
                  ) : (
                    <div className="h-64 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={growthSeries} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" className="stroke-border/60" />
                          <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                          <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                          <Tooltip />
                          <Legend wrapperStyle={{ fontSize: "12px" }} />
                          <Line
                            type="monotone"
                            dataKey="registrations"
                            name="New Registrations"
                            stroke="#0ea5e9"
                            strokeWidth={2}
                            dot={{ r: 3 }}
                            activeDot={{ r: 5 }}
                          />
                          <Line
                            type="monotone"
                            dataKey="qualified"
                            name="Qualified Referrals"
                            stroke="#10b981"
                            strokeWidth={2}
                            dot={{ r: 3 }}
                            activeDot={{ r: 5 }}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>

                {/* Chart B — Commission Performance */}
                <div className="animate-enter stagger-5 premium-card rounded-xl border border-border/80 bg-card p-5 space-y-3 shadow-md shadow-violet-500/10 hover:shadow-xl hover:shadow-violet-500/20 hover:border-violet-400/40 transition-all duration-300">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-foreground">Commission Performance</h2>
                      <p className="text-xs text-muted-foreground">
                        Lifecycle events: pending generated, released to available, and reversed ({granularityLabel} · UTC)
                      </p>
                    </div>
                    <span className="text-[11px] font-mono text-muted-foreground">
                      {RANGE_LABELS[range]}
                    </span>
                  </div>
                  {commissionSeries.length === 0 ? (
                    <PanelEmptyState
                      title="No commission lifecycle events in range"
                      description="Verified subscription commissions, releases, and reversals plot by lifecycle timestamp without double-counting."
                    />
                  ) : (
                    <div className="h-64 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={commissionSeries} margin={{ top: 8, right: 12, left: -8, bottom: 0 }}>
                          <CartesianGrid strokeDasharray="3 3" className="stroke-border/60" />
                          <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                          <YAxis tick={{ fontSize: 11 }} />
                          <Tooltip />
                          <Legend wrapperStyle={{ fontSize: "12px" }} />
                          <Area
                            type="monotone"
                            dataKey="pendingGeneratedUsd"
                            name="Pending Generated ($)"
                            stroke="#f59e0b"
                            fill="#f59e0b22"
                            strokeWidth={2}
                          />
                          <Area
                            type="monotone"
                            dataKey="releasedAvailableUsd"
                            name="Released Available ($)"
                            stroke="#10b981"
                            fill="#10b98122"
                            strokeWidth={2}
                          />
                          <Area
                            type="monotone"
                            dataKey="reversedUsd"
                            name="Reversed ($)"
                            stroke="#ef4444"
                            fill="#ef444418"
                            strokeWidth={2}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>
              </section>

              {/* Operational Alerts (Compact) */}
              <section
                aria-label="Operational alerts"
                className={`animate-enter stagger-5 rounded-xl border bg-card overflow-hidden transition-all duration-300 ${
                  operationalAlerts.length > 0
                    ? "border-amber-500/35 shadow-md shadow-amber-500/10 hover:shadow-lg hover:shadow-amber-500/20"
                    : "border-emerald-500/20 shadow-md shadow-emerald-500/10 hover:shadow-lg hover:shadow-emerald-500/15"
                }`}
              >
                <div className="px-5 py-3.5 border-b border-border flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertTriangle
                      className={`h-4 w-4 ${
                        operationalAlerts.length > 0 ? "text-amber-500 animate-pulse" : "text-emerald-500"
                      }`}
                    />
                    <h2 className="text-sm font-semibold text-foreground">Operational Alerts</h2>
                  </div>
                  <span className="text-xs font-mono text-muted-foreground">
                    {operationalAlerts.length} active
                  </span>
                </div>
                {operationalAlerts.length === 0 ? (
                  <div className="px-5 py-4 flex items-center gap-2.5 text-xs text-muted-foreground">
                    <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                    <span>No critical alerts. Wallets reconciled cleanly and no unresolved critical incidents detected.</span>
                  </div>
                ) : (
                  <div className="divide-y divide-border/60">
                    {operationalAlerts.map((alert) => (
                      <div
                        key={alert.id}
                        className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs hover:bg-amber-500/5 transition-colors duration-200"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusTag status={alert.severity} />
                            <span className="font-semibold text-foreground">{alert.title}</span>
                            <span className="font-mono text-[11px] text-muted-foreground">
                              Ref: {alert.recordRef}
                            </span>
                          </div>
                          <p className="text-muted-foreground">{alert.description}</p>
                          <p className="text-[11px] font-mono text-muted-foreground">
                            Logged {formatDateTime(alert.createdAt)}
                          </p>
                        </div>
                        <Link
                          to={alert.destination}
                          className="cta-btn-outline inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground whitespace-nowrap shrink-0 hover:-translate-y-0.5 transition-all duration-200"
                        >
                          {alert.actionLabel} <ArrowRight className="h-3.5 w-3.5" />
                        </Link>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Operational Tables: Recent Applications & Pending Withdrawals */}
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Section A — Recent Applications (Max 5) */}
                <div className="animate-enter stagger-5 rounded-xl border border-border/80 bg-card overflow-hidden shadow-md shadow-sky-500/10 hover:shadow-xl hover:shadow-sky-500/20 hover:border-sky-400/40 transition-all duration-300">
                  <div className="px-5 py-3.5 border-b border-border flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-foreground">Recent Applications</h2>
                      <p className="text-xs text-muted-foreground">Latest partner program submissions (max 5)</p>
                    </div>
                    <Link
                      to="/admin/referrals/applications-users?tab=applications"
                      className="cta-btn inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-sky-500 to-blue-600 text-white px-3 py-1.5 text-xs font-semibold whitespace-nowrap shadow-md shadow-sky-500/25 hover:shadow-lg hover:shadow-sky-500/40 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                    >
                      View All Applications
                    </Link>
                  </div>
                  {recentApplications.length === 0 ? (
                    <div className="p-5">
                      <PanelEmptyState
                        title="No referral applications"
                        description="Submitted Monthly, Yearly, and Lifetime partner applications appear here."
                      />
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                            <th className="py-2.5 px-4 font-semibold">Applicant</th>
                            <th className="py-2.5 px-4 font-semibold">Subscription Plan</th>
                            <th className="py-2.5 px-4 font-semibold">Application Date</th>
                            <th className="py-2.5 px-4 font-semibold">Status</th>
                            <th className="py-2.5 px-4 font-semibold text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {recentApplications.map((app) => (
                            <tr
                              key={app.id}
                              onClick={() => openApplicationDrawer(app)}
                              className="border-b border-border/60 last:border-0 hover:bg-muted/30 cursor-pointer transition-colors"
                            >
                              <td className="py-2.5 px-4">
                                <div className="flex items-center gap-2.5">
                                  <div className="h-7 w-7 rounded-full bg-muted border border-border flex items-center justify-center text-[11px] font-mono font-semibold text-foreground shrink-0">
                                    {getInitials(app.fullName, app.email)}
                                  </div>
                                  <div className="min-w-0">
                                    <p className="font-semibold text-foreground truncate max-w-[140px]">
                                      {app.fullName || app.username || "Applicant"}
                                    </p>
                                    <p className="text-[11px] font-mono text-muted-foreground truncate max-w-[140px]">
                                      {app.email}
                                    </p>
                                  </div>
                                </div>
                              </td>
                              <td className="py-2.5 px-4 capitalize font-mono">
                                {app.subscriptionPlan}
                              </td>
                              <td className="py-2.5 px-4 font-mono text-muted-foreground whitespace-nowrap">
                                {formatDateOnly(app.createdAt)}
                              </td>
                              <td className="py-2.5 px-4">
                                <StatusTag status={app.status} />
                              </td>
                              <td className="py-2.5 px-4 text-right">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="cta-btn-outline h-7 px-2.5 text-xs hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openApplicationDrawer(app);
                                  }}
                                >
                                  Inspect
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Section B — Pending Withdrawals Summary */}
                <div className="animate-enter stagger-6 rounded-xl border border-border/80 bg-card overflow-hidden shadow-md shadow-violet-500/10 hover:shadow-xl hover:shadow-violet-500/20 hover:border-violet-400/40 transition-all duration-300">
                  <div className="px-5 py-3.5 border-b border-border flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-foreground">Pending Withdrawals</h2>
                      <p className="text-xs text-muted-foreground">Recent requests awaiting settlement</p>
                    </div>
                    <Link
                      to="/admin/referrals/wallets-withdrawals?tab=withdrawals"
                      className="cta-btn inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-violet-500 to-indigo-600 text-white px-3 py-1.5 text-xs font-semibold whitespace-nowrap shadow-md shadow-violet-500/25 hover:shadow-lg hover:shadow-violet-500/40 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                    >
                      View Withdrawals
                    </Link>
                  </div>
                  {pendingWithdrawals.length === 0 ? (
                    <div className="p-5">
                      <PanelEmptyState
                        title="No withdrawal requests"
                        description="Active withdrawal requests awaiting review or payout settlement appear here."
                      />
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                            <th className="py-2.5 px-4 font-semibold">Request ID</th>
                            <th className="py-2.5 px-4 font-semibold">User</th>
                            <th className="py-2.5 px-4 font-semibold text-right">Requested Amount</th>
                            <th className="py-2.5 px-4 font-semibold">Request Date</th>
                            <th className="py-2.5 px-4 font-semibold">Status</th>
                          </tr>
                        </thead>
                        <tbody>
                          {pendingWithdrawals.map((w) => (
                            <tr key={w.id} className="border-b border-border/60 last:border-0 hover:bg-violet-500/5 transition-colors duration-150">
                              <td className="py-2.5 px-4 font-mono text-[11px] text-muted-foreground">
                                {w.id.slice(0, 14)}
                              </td>
                              <td className="py-2.5 px-4">
                                <p className="font-semibold text-foreground truncate max-w-[140px]">
                                  {w.userName || w.userId}
                                </p>
                                {w.userEmail ? (
                                  <p className="text-[11px] font-mono text-muted-foreground truncate max-w-[140px]">
                                    {w.userEmail}
                                  </p>
                                ) : null}
                              </td>
                              <td className="py-2.5 px-4 font-mono tabular-nums text-right font-semibold text-foreground">
                                {formatCents(w.amountCents, w.currency)}
                              </td>
                              <td className="py-2.5 px-4 font-mono text-muted-foreground whitespace-nowrap">
                                {formatDateOnly(w.requestDate || w.createdAt)}
                              </td>
                              <td className="py-2.5 px-4">
                                <StatusTag status={w.status} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </section>

              {/* Section C — Recent Referral Activity */}
              <section
                aria-label="Recent referral activity"
                className="animate-enter stagger-6 rounded-xl border border-border/80 bg-card overflow-hidden shadow-md shadow-cyan-500/10 hover:shadow-xl hover:shadow-cyan-500/20 hover:border-cyan-400/40 transition-all duration-300"
              >
                <div className="px-5 py-3.5 border-b border-border flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-semibold text-foreground">Recent Referral Activity</h2>
                    <p className="text-xs text-muted-foreground">
                      Verified audit trail across applications, accounts, attributions, and commissions
                    </p>
                  </div>
                  <span className="text-xs font-mono text-muted-foreground">
                    Showing {recentActivity.length} latest
                  </span>
                </div>
                {recentActivity.length === 0 ? (
                  <div className="p-5">
                    <PanelEmptyState
                      title="No referral activity"
                      description="Application reviews, referral attributions, commission lifecycle events, and account actions appear chronologically here."
                    />
                  </div>
                ) : (
                  <div className="divide-y divide-border/60">
                    {recentActivity.map((event) => (
                      <div
                        key={event.id}
                        className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-sky-500/5 transition-colors duration-200"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusTag status={event.result} />
                            <span className="font-mono font-semibold text-foreground">
                              {event.action.replace(/_/g, " ")}
                            </span>
                            <span className="text-muted-foreground font-mono text-[11px]">
                              {event.entityType} · {event.entityId}
                            </span>
                          </div>
                          {event.reason ? (
                            <p className="text-muted-foreground truncate max-w-2xl">{event.reason}</p>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {formatDateTime(event.timestamp)}
                          </span>
                          <Button
                            size="sm"
                            variant="outline"
                            className="cta-btn-outline h-7 px-2.5 text-xs hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                            onClick={() => setSelectedActivity(event)}
                          >
                            Details
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>

        {/* Application Detail Quick Drawer (from Recent Applications row click) */}
        <Sheet
          open={Boolean(selectedApplication)}
          onOpenChange={(open) => {
            if (!open) {
              setSelectedApplication(null);
              setAppDetailData(null);
              setAppDetailError(null);
            }
          }}
        >
          <SheetContent className="sm:max-w-lg overflow-y-auto">
            <SheetHeader>
              <SheetTitle>Application Snapshot</SheetTitle>
            </SheetHeader>
            {appDetailLoading ? (
              <div className="py-8 space-y-3">
                <div className="h-20 rounded-lg bg-muted animate-pulse" />
                <div className="h-24 rounded-lg bg-muted animate-pulse" />
                <p className="text-xs text-muted-foreground">Loading verified application and subscription state...</p>
              </div>
            ) : appDetailError ? (
              <div className="mt-4">
                <PanelErrorState
                  message={appDetailError}
                  onRetry={() => selectedApplication && openApplicationDrawer(selectedApplication)}
                />
              </div>
            ) : selectedApplication ? (
              (() => {
                const app = appDetailData?.application || selectedApplication;
                const sub = appDetailData?.subscription;
                return (
                  <div className="space-y-4 mt-4 text-xs">
                    <div className="rounded-lg border border-border p-3.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-semibold text-sm text-foreground">
                          {app.fullName || app.username || "Applicant"}
                        </p>
                        <StatusTag status={app.status} />
                      </div>
                      <p className="font-mono text-muted-foreground">{app.email}</p>
                      <p className="font-mono text-muted-foreground">User ID: {app.userId}</p>
                      <p className="font-mono text-muted-foreground">
                        Applied: {formatDateTime(app.createdAt)}
                      </p>
                    </div>

                    <div className="rounded-lg border border-border p-3.5 space-y-1.5">
                      <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        Verified Subscription Status
                      </h3>
                      <p className="font-mono capitalize text-foreground">
                        Plan: {sub?.plan || app.subscriptionPlan} ({sub?.status || app.subscriptionStatus})
                      </p>
                      {sub ? (
                        <p className="font-mono text-muted-foreground">
                          Eligibility: {sub.isPaidEligible ? "Eligible Paid Subscriber" : "Ineligible"}
                        </p>
                      ) : null}
                      <p className="font-mono text-muted-foreground">
                        Requested Code: {app.requestedCode || "Auto-generate"}
                      </p>
                    </div>

                    {app.motivation ? (
                      <div className="rounded-lg border border-border p-3.5 space-y-1">
                        <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                          Submitted Notes
                        </h3>
                        <p className="text-muted-foreground whitespace-pre-wrap">{app.motivation}</p>
                      </div>
                    ) : null}

                    {app.rejectionReason ? (
                      <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3.5 space-y-1">
                        <h3 className="text-[11px] font-bold uppercase tracking-wider text-destructive">
                          Rejection Reason
                        </h3>
                        <p>{app.rejectionReason}</p>
                      </div>
                    ) : null}

                    <div className="pt-2 flex flex-wrap items-center justify-end gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="cta-btn-outline hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                        onClick={() => setSelectedApplication(null)}
                      >
                        Close
                      </Button>
                      <Button
                        size="sm"
                        className="cta-btn gap-1.5 bg-gradient-to-r from-sky-500 to-blue-600 text-white border-0 shadow-md shadow-sky-500/30 hover:shadow-lg hover:shadow-sky-500/45 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                        onClick={() => {
                          const targetId = app.id;
                          const targetStatus = app.status;
                          setSelectedApplication(null);
                          navigate(
                            `/admin/referrals/applications-users?tab=applications&status=${encodeURIComponent(
                              targetStatus
                            )}&appId=${encodeURIComponent(targetId)}`
                          );
                        }}
                      >
                        Open in Applications &amp; Users <ExternalLink className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })()
            ) : null}
          </SheetContent>
        </Sheet>

        {/* Activity Record Detail Modal */}
        <Dialog open={Boolean(selectedActivity)} onOpenChange={(open) => !open && setSelectedActivity(null)}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>Audit Event Details</DialogTitle>
              <DialogDescription className="font-mono text-xs">
                {selectedActivity?.id}
              </DialogDescription>
            </DialogHeader>
            {selectedActivity ? (
              <div className="space-y-3 text-xs">
                <div className="rounded-lg border border-border p-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-foreground">
                      {selectedActivity.action}
                    </span>
                    <StatusTag status={selectedActivity.result} />
                  </div>
                  <p className="font-mono text-muted-foreground">
                    Entity: {selectedActivity.entityType} ({selectedActivity.entityId})
                  </p>
                  <p className="font-mono text-muted-foreground">
                    Actor: {selectedActivity.actorEmail || selectedActivity.actorId} ({selectedActivity.actorType})
                  </p>
                  <p className="font-mono text-muted-foreground">
                    Timestamp: {formatDateTime(selectedActivity.timestamp)}
                  </p>
                </div>
                {selectedActivity.reason ? (
                  <div className="rounded-lg border border-border p-3">
                    <span className="font-semibold block mb-1">Reason / Context</span>
                    <p className="text-muted-foreground">{selectedActivity.reason}</p>
                  </div>
                ) : null}
                {selectedActivity.previousValues || selectedActivity.newValues ? (
                  <div className="rounded-lg border border-border p-3 space-y-1.5 font-mono text-[11px]">
                    {selectedActivity.previousValues ? (
                      <div>
                        <span className="text-muted-foreground">Previous: </span>
                        <span>{JSON.stringify(selectedActivity.previousValues)}</span>
                      </div>
                    ) : null}
                    {selectedActivity.newValues ? (
                      <div>
                        <span className="text-muted-foreground">New: </span>
                        <span>{JSON.stringify(selectedActivity.newValues)}</span>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
          </DialogContent>
        </Dialog>
      </PanelLayout>
    </AdminGuard>
  );
};

export default AdminReferralOverview;

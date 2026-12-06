import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Eye,
  FilterX,
  Info,
  Lock,
  RefreshCw,
  Search,
  ShieldAlert,
  TrendingUp,
  Users,
  Wallet,
  XCircle,
} from "lucide-react";
import UserPanelGate from "@/components/UserPanelGate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  PanelEmptyState,
  PanelErrorState,
  PanelLoadingState,
  StatusTag,
} from "@/components/referrals/ReferralUi";
import {
  exportRowsToCsv,
  formatBps,
  formatCents,
  formatDateOnly,
  formatDateTime,
  referralFetch,
} from "@/lib/referralApi";

interface ReferralRow {
  id: string;
  customerRef: string;
  referralCode: string;
  source: string;
  registrationDate: string;
  attributedAt: string;
  qualifiedAt: string | null;
  referredPlan: string;
  subscriptionStatus: string;
  qualificationStatus: string;
  referralStatusLabel: string;
  commissionsCount: number;
  commissionStatusSummary: string;
  totalCommissionCents: number;
  currency: string;
  latestActivityAt: string;
}

interface CommissionRow {
  id: string;
  attributionId: string;
  paymentId: string;
  referredCustomerRef: string;
  referralCode: string | null;
  attributedAt: string | null;
  referrerPlanAtEvent: string;
  referredPlanAtEvent: string;
  commissionLevel: number;
  rateBps: number;
  grossAmountCents: number;
  discountAmountCents: number;
  excludedTaxCents: number;
  excludedFeeCents: number;
  excludedAddOnCents: number;
  eligibleBaseCents: number;
  commissionAmountCents: number;
  currency: string;
  configVersion: string;
  status: string;
  holdUntil: string;
  holdReason: string | null;
  reversalReason: string | null;
  verifiedPaymentDate: string;
  createdAt: string;
  availableAt: string | null;
  reversedAt: string | null;
  cancelledAt: string | null;
  relatedWithdrawalId: string | null;
}

const PLAN_LABELS: Record<string, string> = {
  free: "Free",
  monthly: "Monthly",
  yearly: "Yearly",
  lifetime: "Lifetime",
};

function buildQuery(params: Record<string, string | number | undefined>) {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== "" && v !== "all") {
      qs.set(k, String(v));
    }
  });
  const str = qs.toString();
  return str ? `?${str}` : "";
}

export const UserReferralsAndCommissionsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get("tab") === "commissions" ? "commissions" : "referrals";
  const [activeTab, setActiveTab] = useState<"referrals" | "commissions">(initialTab);

  // Page-level auth/account & initial data state
  const [initialLoading, setInitialLoading] = useState(true);
  const [tabLoading, setTabLoading] = useState(false);
  const [error, setError] = useState<{ message: string; isAuth: boolean; isPermission: boolean } | null>(null);

  const [statusState, setStatusState] = useState<string>("not_applied");
  const [accountMeta, setAccountMeta] = useState<any>(null);
  const [latestApp, setLatestApp] = useState<any>(null);
  const [holdingDays, setHoldingDays] = useState<number>(14);

  const [summary, setSummary] = useState<any>(null);
  const [performance, setPerformance] = useState<any>(null);
  const [referrals, setReferrals] = useState<ReferralRow[]>([]);
  const [refPagination, setRefPagination] = useState({ total: 0, page: 1, pageSize: 15, totalPages: 1 });

  const [commSummary, setCommSummary] = useState<any>(null);
  const [commissions, setCommissions] = useState<CommissionRow[]>([]);
  const [commPagination, setCommPagination] = useState({ total: 0, page: 1, pageSize: 15, totalPages: 1 });

  // Tab 1 — My Referrals filters
  const [refSearch, setRefSearch] = useState("");
  const [refDebouncedSearch, setRefDebouncedSearch] = useState("");
  const [refPlan, setRefPlan] = useState("all");
  const [refSubStatus, setRefSubStatus] = useState("all");
  const [refQualStatus, setRefQualStatus] = useState("all");
  const [refCommStatus, setRefCommStatus] = useState("all");
  const [refDateFrom, setRefDateFrom] = useState("");
  const [refDateTo, setRefDateTo] = useState("");
  const [refSortBy, setRefSortBy] = useState("registration_desc");
  const [refPage, setRefPage] = useState(1);

  // Tab 2 — Commission History filters
  const [commSearch, setCommSearch] = useState("");
  const [commDebouncedSearch, setCommDebouncedSearch] = useState("");
  const [commStatus, setCommStatus] = useState("all");
  const [commLevel, setCommLevel] = useState("all");
  const [commPlan, setCommPlan] = useState("all");
  const [commDateRange, setCommDateRange] = useState("all");
  const [commDateFrom, setCommDateFrom] = useState("");
  const [commDateTo, setCommDateTo] = useState("");
  const [commSortBy, setCommSortBy] = useState("created_desc");
  const [commPage, setCommPage] = useState(1);

  // Details Drawers
  const [refDrawerOpen, setRefDrawerOpen] = useState(false);
  const [refDetailLoading, setRefDetailLoading] = useState(false);
  const [refDetailError, setRefDetailError] = useState<string | null>(null);
  const [refDetail, setRefDetail] = useState<any | null>(null);

  const [commDrawerOpen, setCommDrawerOpen] = useState(false);
  const [commDetailLoading, setCommDetailLoading] = useState(false);
  const [commDetailError, setCommDetailError] = useState<string | null>(null);
  const [commDetail, setCommDetail] = useState<any | null>(null);

  useEffect(() => {
    const t = searchParams.get("tab");
    if (t === "commissions" || t === "referrals") {
      setActiveTab(t);
    }
  }, [searchParams]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setRefDebouncedSearch(refSearch);
      setRefPage(1);
    }, 240);
    return () => clearTimeout(timer);
  }, [refSearch]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setCommDebouncedSearch(commSearch);
      setCommPage(1);
    }, 240);
    return () => clearTimeout(timer);
  }, [commSearch]);

  const handleTabChange = (v: string) => {
    const next = v === "commissions" ? "commissions" : "referrals";
    setActiveTab(next);
    setSearchParams({ tab: next }, { replace: true });
  };

  const fetchReferrals = useCallback(async () => {
    const qs = buildQuery({
      search: refDebouncedSearch.trim(),
      plan: refPlan,
      subStatus: refSubStatus,
      qualificationStatus: refQualStatus,
      commissionStatus: refCommStatus,
      dateFrom: refDateFrom,
      dateTo: refDateTo,
      sortBy: refSortBy,
      page: refPage,
      pageSize: 15,
    });
    return referralFetch(`/api/referrals/my-referrals${qs}`);
  }, [
    refDebouncedSearch,
    refPlan,
    refSubStatus,
    refQualStatus,
    refCommStatus,
    refDateFrom,
    refDateTo,
    refSortBy,
    refPage,
  ]);

  const fetchCommissions = useCallback(async () => {
    const qs = buildQuery({
      search: commDebouncedSearch.trim(),
      status: commStatus,
      level: commLevel,
      plan: commPlan,
      dateRange: commDateRange,
      dateFrom: commDateRange === "custom" ? commDateFrom : "",
      dateTo: commDateRange === "custom" ? commDateTo : "",
      sortBy: commSortBy,
      page: commPage,
      pageSize: 15,
    });
    return referralFetch(`/api/referrals/commissions${qs}`);
  }, [
    commDebouncedSearch,
    commStatus,
    commLevel,
    commPlan,
    commDateRange,
    commDateFrom,
    commDateTo,
    commSortBy,
    commPage,
  ]);

  const loadAll = useCallback(
    async (isInitial = false) => {
      if (isInitial) setInitialLoading(true);
      else setTabLoading(true);
      setError(null);
      try {
        const [refRes, commRes] = await Promise.all([fetchReferrals(), fetchCommissions()]);
        setStatusState(refRes.statusState || commRes.statusState || "not_applied");
        setAccountMeta(refRes.account || null);
        setLatestApp(refRes.latestApplication || null);
        if (typeof refRes.holdingPeriodDays === "number") {
          setHoldingDays(refRes.holdingPeriodDays);
        }
        setSummary(refRes.summary || null);
        setPerformance(refRes.performance || null);
        setReferrals(refRes.referrals || []);
        if (refRes.pagination) setRefPagination(refRes.pagination);

        setCommSummary(commRes.summary || null);
        setCommissions(commRes.commissions || []);
        if (commRes.pagination) setCommPagination(commRes.pagination);
      } catch (e: any) {
        const msg = String(e?.message || "Failed to load referrals and commission records.");
        const lower = msg.toLowerCase();
        setError({
          message: msg,
          isAuth:
            lower.includes("401") ||
            lower.includes("authentication required") ||
            lower.includes("session"),
          isPermission: lower.includes("403") || lower.includes("permission") || lower.includes("forbidden"),
        });
      } finally {
        setInitialLoading(false);
        setTabLoading(false);
      }
    },
    [fetchReferrals, fetchCommissions]
  );

  const hasMountedRef = useRef(false);

  useEffect(() => {
    const isInitial = !hasMountedRef.current;
    hasMountedRef.current = true;
    loadAll(isInitial);
  }, [loadAll]);

  const openReferralDetail = async (id: string) => {
    setRefDrawerOpen(true);
    setRefDetailLoading(true);
    setRefDetailError(null);
    setRefDetail(null);
    try {
      const res = await referralFetch(`/api/referrals/my-referrals/${encodeURIComponent(id)}`);
      setRefDetail(res);
    } catch (e: any) {
      setRefDetailError(e?.message || "Unable to load referral details.");
    } finally {
      setRefDetailLoading(false);
    }
  };

  const openCommissionDetail = async (id: string) => {
    setCommDrawerOpen(true);
    setCommDetailLoading(true);
    setCommDetailError(null);
    setCommDetail(null);
    try {
      const res = await referralFetch(`/api/referrals/commissions/${encodeURIComponent(id)}`);
      setCommDetail(res);
    } catch (e: any) {
      setCommDetailError(e?.message || "Unable to load commission transaction details.");
    } finally {
      setCommDetailLoading(false);
    }
  };

  const resetRefFilters = () => {
    setRefSearch("");
    setRefDebouncedSearch("");
    setRefPlan("all");
    setRefSubStatus("all");
    setRefQualStatus("all");
    setRefCommStatus("all");
    setRefDateFrom("");
    setRefDateTo("");
    setRefSortBy("registration_desc");
    setRefPage(1);
  };

  const resetCommFilters = () => {
    setCommSearch("");
    setCommDebouncedSearch("");
    setCommStatus("all");
    setCommLevel("all");
    setCommPlan("all");
    setCommDateRange("all");
    setCommDateFrom("");
    setCommDateTo("");
    setCommSortBy("created_desc");
    setCommPage(1);
  };

  const hasActiveRefFilters =
    Boolean(refSearch) ||
    refPlan !== "all" ||
    refSubStatus !== "all" ||
    refQualStatus !== "all" ||
    refCommStatus !== "all" ||
    Boolean(refDateFrom) ||
    Boolean(refDateTo) ||
    refSortBy !== "registration_desc";

  const hasActiveCommFilters =
    Boolean(commSearch) ||
    commStatus !== "all" ||
    commLevel !== "all" ||
    commPlan !== "all" ||
    commDateRange !== "all" ||
    Boolean(commDateFrom) ||
    Boolean(commDateTo) ||
    commSortBy !== "created_desc";

  const currency = summary?.currency || commSummary?.currency || "USD";
  const isSuspended = statusState === "suspended";
  const isApprovedActive = statusState === "active";
  const canViewHistory = isApprovedActive || isSuspended;
  const hasHistoricalRecords =
    (summary?.totalDirectReferrals || 0) > 0 || (commSummary?.totalRecords || 0) > 0;

  return (
    <UserPanelGate pageTitle="Referrals & Commissions" module="referrals">
      <div className="space-y-6">
        {/* Page Header */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-border animate-enter">
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
              Referrals &amp; Commissions
            </h1>
            <p className="text-xs sm:text-sm text-muted-foreground mt-1 max-w-3xl">
              Track your direct referrals, monitor their subscription activity, and review the
              commissions generated through your referral network.
            </p>
            {!initialLoading && !error && accountMeta ? (
              <div className="flex flex-wrap items-center gap-2 mt-2.5 text-xs text-muted-foreground">
                <StatusTag status={accountMeta.status || statusState} />
                {accountMeta.subscriptionPlan ? (
                  <span>
                    <strong className="text-foreground capitalize">
                      {PLAN_LABELS[accountMeta.subscriptionPlan] || accountMeta.subscriptionPlan}
                    </strong>{" "}
                    Plan
                  </span>
                ) : null}
                {accountMeta.currentLevel ? (
                  <>
                    <span>·</span>
                    <span>
                      <strong className="text-foreground">Level {accountMeta.currentLevel}</strong>
                    </span>
                  </>
                ) : null}
                {accountMeta.activeCode ? (
                  <>
                    <span>·</span>
                    <span>
                      Code <code className="font-mono font-semibold text-foreground">{accountMeta.activeCode}</code>
                    </span>
                  </>
                ) : null}
                <span>·</span>
                <span className="font-mono">{currency}</span>
              </div>
            ) : null}
          </div>

          <div className="mobile-cta-row sm:flex-wrap shrink-0">
            {canViewHistory && activeTab === "commissions" ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  exportRowsToCsv(
                    "my-referral-commissions",
                    commissions.map((c) => ({
                      transactionId: c.id,
                      referralId: c.attributionId,
                      referredUserRef: c.referredCustomerRef,
                      purchasedPlan: c.referredPlanAtEvent,
                      referrerPlanAtEvent: c.referrerPlanAtEvent,
                      commissionLevel: `Level ${c.commissionLevel}`,
                      ratePercent: (c.rateBps / 100).toFixed(2),
                      eligiblePaymentAmount: (c.eligibleBaseCents / 100).toFixed(2),
                      commissionAmount: (c.commissionAmountCents / 100).toFixed(2),
                      currency: c.currency,
                      status: c.status,
                      createdAt: c.createdAt,
                      holdUntil: c.holdUntil,
                      availableAt: c.availableAt || "",
                    }))
                  )
                }
                disabled={commissions.length === 0}
                className="cta-btn-outline h-8 sm:h-9 px-2.5 sm:px-3 text-[11px] sm:text-xs gap-1.5 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" /> Export CSV
              </Button>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              onClick={() => loadAll(false)}
              disabled={initialLoading || tabLoading}
              className="cta-btn-outline h-8 sm:h-9 px-2.5 sm:px-3 text-[11px] sm:text-xs gap-1.5 whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${initialLoading || tabLoading ? "animate-spin" : ""}`}
              />
              Refresh
            </Button>
          </div>
        </div>

        {/* Initial Loading / Error States */}
        {initialLoading ? (
          <PanelLoadingState label="Loading your referral records and commission ledger..." />
        ) : error ? (
          error.isAuth ? (
            <div className="glass-card card-glow-amber animate-enter rounded-2xl border-amber-500/30 bg-amber-500/5 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="h-10 w-10 rounded-xl bg-amber-500/10 text-amber-500 border border-amber-500/20 flex items-center justify-center shrink-0">
                  <Lock className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-foreground">Session Expired or Sign-In Required</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Please sign in to inspect your direct referrals and commission ledger.
                  </p>
                </div>
              </div>
              <Button
                asChild
                size="sm"
                className="cta-btn bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 shrink-0"
              >
                <Link to="/auth">Sign In</Link>
              </Button>
            </div>
          ) : error.isPermission ? (
            <div className="glass-card card-glow-rose animate-enter rounded-2xl border-destructive/40 bg-destructive/5 p-6 flex items-start gap-3">
              <div className="h-10 w-10 rounded-xl bg-destructive/10 text-destructive border border-destructive/20 flex items-center justify-center shrink-0">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-foreground">Permission Denied</p>
                <p className="text-xs text-muted-foreground mt-1">{error.message}</p>
              </div>
            </div>
          ) : (
            <PanelErrorState message={error.message} onRetry={() => loadAll(true)} />
          )
        ) : !canViewHistory ? (
          /* Non-Approved Restricted-Access States */
          <div
            className={`group premium-card animate-enter rounded-2xl p-6 sm:p-8 ${
              statusState === "pending"
                ? "card-glow-amber"
                : statusState === "rejected"
                ? "card-glow-rose"
                : "card-glow-sky"
            }`}
          >
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-5">
              <div className="flex items-start gap-4">
                <div
                  className={`h-11 w-11 rounded-2xl border flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3 ${
                    statusState === "pending"
                      ? "bg-amber-500/10 text-amber-500 border-amber-500/20"
                      : statusState === "rejected"
                      ? "bg-rose-500/10 text-rose-500 border-rose-500/20"
                      : "bg-sky-500/10 text-sky-500 border-sky-500/20"
                  }`}
                >
                  {statusState === "pending" ? (
                    <Clock className="h-5 w-5" />
                  ) : statusState === "rejected" ? (
                    <XCircle className="h-5 w-5" />
                  ) : (
                    <Lock className="h-5 w-5" />
                  )}
                </div>
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-bold text-foreground">
                      {statusState === "pending"
                        ? "Referral Application Under Review"
                        : statusState === "rejected"
                        ? "Referral Application Rejected"
                        : statusState === "ineligible"
                        ? "Paid Subscription Required for Referral Access"
                        : "Referral Account Required"}
                    </h2>
                    <StatusTag status={statusState} />
                  </div>
                  <p className="text-xs sm:text-sm text-muted-foreground max-w-2xl">
                    {statusState === "pending"
                      ? "Your referral program application is awaiting admin approval. Direct referrals and commission history become available once your partner account is activated."
                      : statusState === "rejected"
                      ? latestApp?.rejectionReason
                        ? `Your application was not approved (${latestApp.rejectionReason}). Review eligibility or reapplication rules on the Referral Program page.`
                        : "Your referral application was not approved. Visit the Referral Program page to inspect your status and reapplication options."
                      : statusState === "ineligible"
                      ? "An active Monthly, Yearly, or Lifetime GeFlow AI subscription is required before applying for the referral program."
                      : "Submit and receive approval for your referral application to track direct referrals and earn commissions."}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  asChild
                  size="sm"
                  className="cta-btn bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 gap-1.5"
                >
                  <Link to="/dashboard/referrals/program">
                    Open Referral Program <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
                {statusState === "ineligible" ? (
                  <Button asChild variant="outline" size="sm" className="cta-btn-outline">
                    <Link to="/dashboard/subscription">View Plans</Link>
                  </Button>
                ) : null}
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Suspended Account Restricted Banner */}
            {isSuspended ? (
              <div className="group glass-card card-glow-rose animate-enter rounded-2xl border-rose-500/40 bg-rose-500/[0.05] p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="h-10 w-10 rounded-xl bg-rose-500/10 text-rose-500 border border-rose-500/20 flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3">
                    <ShieldAlert className="h-5 w-5" />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-bold text-foreground">
                        Referral Account Suspended — Read-Only Historical View
                      </p>
                      <StatusTag status="suspended" />
                    </div>
                    <p className="text-xs text-muted-foreground max-w-2xl">
                      Referral link attribution and new commission earnings are currently paused.
                      {accountMeta?.suspensionReason ? (
                        <span className="text-foreground font-medium">
                          {" "}
                          Reason: {accountMeta.suspensionReason}.
                        </span>
                      ) : null}{" "}
                      Existing historical direct referrals, commission records, and wallet balances
                      remain preserved below.
                    </p>
                  </div>
                </div>
                <Button asChild variant="outline" size="sm" className="cta-btn-outline shrink-0">
                  <Link to="/dashboard/referrals/program">View Account Status</Link>
                </Button>
              </div>
            ) : null}

            {/* Top Summary KPI Cards (Exact 6 Required Real-Time Backend Metrics) */}
            <div className="space-y-2">
              <div className="stories-slider-lg-2col lg:grid-cols-3 xl:grid-cols-6 gap-2.5 sm:gap-3.5 min-w-0">
                {[
                  {
                    label: "Total Direct Referrals",
                    value: String(summary?.totalDirectReferrals ?? 0),
                    sub: "Direct attributions only",
                    icon: Users,
                    tone: "sky",
                    iconCls: "bg-sky-500/10 text-sky-500 border-sky-500/20",
                    valCls: "text-foreground",
                  },
                  {
                    label: "Qualified Referrals",
                    value: String(summary?.qualifiedReferrals ?? 0),
                    sub: "Verified paid conversions",
                    icon: TrendingUp,
                    tone: "emerald",
                    iconCls: "bg-emerald-500/10 text-emerald-500 border-emerald-500/20",
                    valCls: "text-emerald-600 dark:text-emerald-400",
                  },
                  {
                    label: "Pending Referrals",
                    value: String(summary?.pendingReferrals ?? 0),
                    sub: "Awaiting first eligible payment",
                    icon: Clock,
                    tone: "amber",
                    iconCls: "bg-amber-500/10 text-amber-500 border-amber-500/20",
                    valCls: "text-amber-600 dark:text-amber-400",
                  },
                  {
                    label: "Total Commission Generated",
                    value: formatCents(summary?.totalCommissionGeneratedCents ?? 0, currency),
                    sub: `Ledger total (${currency})`,
                    icon: TrendingUp,
                    tone: "indigo",
                    iconCls: "bg-indigo-500/10 text-indigo-500 border-indigo-500/20",
                    valCls: "text-foreground",
                  },
                  {
                    label: "Pending Commission",
                    value: formatCents(summary?.pendingCommissionCents ?? 0, currency),
                    sub: `${holdingDays}-day hold window`,
                    icon: Clock,
                    tone: "violet",
                    iconCls: "bg-violet-500/10 text-violet-500 border-violet-500/20",
                    valCls: "text-amber-600 dark:text-amber-400",
                  },
                  {
                    label: "Available Commission",
                    value: formatCents(summary?.availableCommissionCents ?? 0, currency),
                    sub:
                      (summary?.reservedCommissionCents ?? 0) > 0
                        ? `${formatCents(summary.reservedCommissionCents, currency)} reserved`
                        : "Cleared referral balance",
                    icon: Wallet,
                    tone: "emerald",
                    iconCls: "bg-emerald-500/10 text-emerald-500 border-emerald-500/20",
                    valCls: "text-emerald-600 dark:text-emerald-400",
                  },
                ].map((kpi, idx) => {
                  const Icon = kpi.icon;
                  return (
                    <div
                      key={kpi.label}
                      className={`group glass-card card-glow-${kpi.tone} animate-enter stagger-${idx + 1} rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 min-w-0`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-muted-foreground line-clamp-2">
                          {kpi.label}
                        </span>
                        <span
                          className={`h-7 w-7 sm:h-8 sm:w-8 rounded-xl border flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3 ${kpi.iconCls}`}
                        >
                          <Icon className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                        </span>
                      </div>
                      <p className={`text-lg sm:text-xl font-bold font-mono tabular-nums tracking-tight ${kpi.valCls}`}>
                        {kpi.value}
                      </p>
                      <p className="text-[10px] sm:text-[11px] text-muted-foreground truncate">{kpi.sub}</p>
                    </div>
                  );
                })}
              </div>
              <p className="text-[11px] text-muted-foreground">
                Amounts reflect verified referral commission ledger balances in {currency}, kept
                strictly separate from promotional tokens or subscription credits.
              </p>
            </div>

            {isSuspended && !hasHistoricalRecords ? (
              <PanelEmptyState
                title="No historical referrals or commissions recorded"
                description="While your referral account is suspended, new referrals and commissions cannot be accrued."
              />
            ) : (
              /* Two Internal Tabs: My Referrals | Commission History */
              <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <TabsList className="w-full sm:w-auto grid grid-cols-2 sm:inline-flex">
                    <TabsTrigger value="referrals" className="text-xs sm:text-sm">
                      My Referrals ({summary?.totalDirectReferrals ?? referrals.length})
                    </TabsTrigger>
                    <TabsTrigger value="commissions" className="text-xs sm:text-sm">
                      Commission History ({commSummary?.totalRecords ?? commissions.length})
                    </TabsTrigger>
                  </TabsList>
                  {tabLoading ? (
                    <span className="text-xs text-muted-foreground inline-flex items-center gap-1.5">
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" /> Updating records...
                    </span>
                  ) : null}
                </div>

                {/* ========================================================= */}
                {/* TAB ONE — MY REFERRALS                                    */}
                {/* ========================================================= */}
                <TabsContent value="referrals" className="space-y-5">
                  {/* Performance Overview & Qualification Rule Explanation */}
                  <div className="premium-card card-glow-sky animate-enter rounded-2xl p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-bold text-foreground">
                          Referral Performance Overview
                        </h2>
                        <p className="text-xs text-muted-foreground">
                          Direct customer conversions and subscription lifecycle status across your
                          referral link.
                        </p>
                      </div>
                      <span className="text-xs font-mono text-muted-foreground">
                        Conversion Rate:{" "}
                        <strong className="text-foreground">
                          {(performance?.conversionRatePercent ?? 0).toFixed(1)}%
                        </strong>
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                      <div className="glass-card card-glow-sky animate-enter stagger-1 rounded-xl p-3">
                        <p className="text-[11px] text-muted-foreground">Total Direct Referrals</p>
                        <p className="text-base font-bold font-mono tabular-nums mt-0.5">
                          {performance?.totalDirectReferrals ?? 0}
                        </p>
                      </div>
                      <div className="glass-card card-glow-emerald animate-enter stagger-2 rounded-xl p-3">
                        <p className="text-[11px] text-muted-foreground">Qualified Direct</p>
                        <p className="text-base font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                          {performance?.qualifiedReferrals ?? 0}
                        </p>
                      </div>
                      <div className="glass-card card-glow-amber animate-enter stagger-3 rounded-xl p-3">
                        <p className="text-[11px] text-muted-foreground">Pending Qualification</p>
                        <p className="text-base font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-0.5">
                          {performance?.pendingQualification ?? 0}
                        </p>
                      </div>
                      <div className="glass-card card-glow-indigo animate-enter stagger-4 rounded-xl p-3">
                        <p className="text-[11px] text-muted-foreground">Active Subscriptions</p>
                        <p className="text-base font-bold font-mono tabular-nums mt-0.5">
                          {performance?.activeReferredSubscriptions ?? 0}
                        </p>
                      </div>
                      <div className="glass-card card-glow-rose animate-enter stagger-5 rounded-xl p-3">
                        <p className="text-[11px] text-muted-foreground">Cancelled / Expired</p>
                        <p className="text-base font-bold font-mono tabular-nums mt-0.5">
                          {performance?.cancelledOrExpiredSubscriptions ?? 0}
                        </p>
                      </div>
                      <div className="glass-card card-glow-violet animate-enter stagger-6 rounded-xl p-3">
                        <p className="text-[11px] text-muted-foreground">Conversion Rate</p>
                        <p className="text-base font-bold font-mono tabular-nums mt-0.5">
                          {(performance?.conversionRatePercent ?? 0).toFixed(1)}%
                        </p>
                      </div>
                    </div>

                    <div className="rounded-xl border border-border/80 bg-muted/30 p-3.5 text-xs space-y-2">
                      <div className="flex items-start gap-2">
                        <Info className="h-4 w-4 text-sky-500 shrink-0 mt-0.5" />
                        <p className="text-muted-foreground">
                          <strong className="text-foreground">Qualification Rule:</strong> A direct
                          referral qualifies only after completing an eligible verified paid
                          subscription without self-referral or refund reversal. Free registrations
                          stay in <em>Pending Qualification</em> until payment verification succeeds.
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground pl-6">
                        <span>
                          <strong className="text-foreground">Registered / Pending Qualification:</strong>{" "}
                          Attributed signup awaiting first verified payment.
                        </span>
                        <span>
                          <strong className="text-foreground">Qualified / Active Subscription:</strong>{" "}
                          Verified paying customer counted toward level targets.
                        </span>
                        <span>
                          <strong className="text-foreground">Inactive:</strong> Subscription
                          expired or cancelled.
                        </span>
                        <span>
                          <strong className="text-foreground">Disqualified:</strong> Refunded or
                          invalidated under program policy.
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Server-Side Search & Filters */}
                  <div className="premium-card card-glow-indigo animate-enter rounded-2xl p-4 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      <div className="relative">
                        <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <Input
                          value={refSearch}
                          onChange={(e) => setRefSearch(e.target.value)}
                          placeholder="Search Referral ID, masked user, or code..."
                          className="pl-9 h-9 text-xs"
                        />
                      </div>

                      <Select
                        value={refPlan}
                        onValueChange={(v) => {
                          setRefPlan(v);
                          setRefPage(1);
                        }}
                      >
                        <SelectTrigger className="h-9 text-xs">
                          <SelectValue placeholder="Subscription Plan" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Plans</SelectItem>
                          <SelectItem value="free">Free</SelectItem>
                          <SelectItem value="monthly">Monthly</SelectItem>
                          <SelectItem value="yearly">Yearly</SelectItem>
                          <SelectItem value="lifetime">Lifetime</SelectItem>
                        </SelectContent>
                      </Select>

                      <Select
                        value={refSubStatus}
                        onValueChange={(v) => {
                          setRefSubStatus(v);
                          setRefPage(1);
                        }}
                      >
                        <SelectTrigger className="h-9 text-xs">
                          <SelectValue placeholder="Subscription Status" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Sub Statuses</SelectItem>
                          <SelectItem value="active">Active</SelectItem>
                          <SelectItem value="free">Free</SelectItem>
                          <SelectItem value="cancelled_expired">Cancelled / Expired</SelectItem>
                        </SelectContent>
                      </Select>

                      <Select
                        value={refQualStatus}
                        onValueChange={(v) => {
                          setRefQualStatus(v);
                          setRefPage(1);
                        }}
                      >
                        <SelectTrigger className="h-9 text-xs">
                          <SelectValue placeholder="Qualification Status" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Qualification States</SelectItem>
                          <SelectItem value="pending_payment">Pending Qualification</SelectItem>
                          <SelectItem value="qualified">Qualified</SelectItem>
                          <SelectItem value="refunded">Refunded / Disqualified</SelectItem>
                          <SelectItem value="ineligible">Ineligible</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-center">
                      <Select
                        value={refCommStatus}
                        onValueChange={(v) => {
                          setRefCommStatus(v);
                          setRefPage(1);
                        }}
                      >
                        <SelectTrigger className="h-9 text-xs">
                          <SelectValue placeholder="Commission Status" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Commission States</SelectItem>
                          <SelectItem value="has_commission">Has Commission</SelectItem>
                          <SelectItem value="none">No Commission Yet</SelectItem>
                          <SelectItem value="pending">Pending Commission</SelectItem>
                          <SelectItem value="available">Available Commission</SelectItem>
                          <SelectItem value="on_hold">On Hold</SelectItem>
                          <SelectItem value="reversed">Reversed</SelectItem>
                        </SelectContent>
                      </Select>

                      <Input
                        type="date"
                        value={refDateFrom}
                        onChange={(e) => {
                          setRefDateFrom(e.target.value);
                          setRefPage(1);
                        }}
                        aria-label="Registration date from"
                        className="h-9 text-xs"
                      />

                      <Input
                        type="date"
                        value={refDateTo}
                        onChange={(e) => {
                          setRefDateTo(e.target.value);
                          setRefPage(1);
                        }}
                        aria-label="Registration date to"
                        className="h-9 text-xs"
                      />

                      <div className="flex items-center gap-2">
                        <Select
                          value={refSortBy}
                          onValueChange={(v) => {
                            setRefSortBy(v);
                            setRefPage(1);
                          }}
                        >
                          <SelectTrigger className="h-9 text-xs flex-1">
                            <SelectValue placeholder="Sort referrals" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="registration_desc">Registration (Newest)</SelectItem>
                            <SelectItem value="registration_asc">Registration (Oldest)</SelectItem>
                            <SelectItem value="activity_desc">Latest Activity</SelectItem>
                          </SelectContent>
                        </Select>
                        {hasActiveRefFilters ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={resetRefFilters}
                            className="h-9 px-2.5 text-xs shrink-0"
                            title="Reset filters"
                          >
                            <FilterX className="h-3.5 w-3.5" />
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {/* Direct Referrals Table or Empty States */}
                  {referrals.length === 0 ? (
                    <PanelEmptyState
                      title={
                        hasActiveRefFilters
                          ? "No referrals match your filters"
                          : "No direct referrals recorded yet"
                      }
                      description={
                        hasActiveRefFilters
                          ? "Try adjusting your search query, date range, or status filters."
                          : "Share your personal referral code or link from the Referral Dashboard. Attributed signups appear here automatically."
                      }
                      action={
                        hasActiveRefFilters ? (
                          <Button variant="outline" size="sm" onClick={resetRefFilters} className="cta-btn-outline">
                            Clear Filters
                          </Button>
                        ) : (
                          <Button
                            asChild
                            size="sm"
                            className="cta-btn bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0"
                          >
                            <Link to="/dashboard/referrals/dashboard">Go to Referral Dashboard</Link>
                          </Button>
                        )
                      }
                    />
                  ) : (
                    <div className="premium-card card-glow-sky animate-enter rounded-2xl overflow-hidden">
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                              <th className="py-3 px-4 font-semibold whitespace-nowrap">Referral ID</th>
                              <th className="py-3 px-4 font-semibold whitespace-nowrap">Referred User</th>
                              <th className="py-3 px-4 font-semibold whitespace-nowrap">Referral Code</th>
                              <th className="py-3 px-4 font-semibold whitespace-nowrap">Registration Date</th>
                              <th className="py-3 px-4 font-semibold whitespace-nowrap">Subscription Plan</th>
                              <th className="py-3 px-4 font-semibold whitespace-nowrap">Subscription Status</th>
                              <th className="py-3 px-4 font-semibold whitespace-nowrap">Referral Status</th>
                              <th className="py-3 px-4 font-semibold whitespace-nowrap">Commission Status</th>
                              <th className="py-3 px-4 font-semibold text-right whitespace-nowrap">Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {referrals.map((r) => (
                              <tr
                                key={r.id}
                                className="border-b border-border/60 last:border-0 hover:bg-muted/30 transition-colors"
                              >
                                <td className="py-3 px-4 font-mono text-muted-foreground whitespace-nowrap">
                                  {r.id}
                                </td>
                                <td className="py-3 px-4 font-mono font-semibold text-foreground whitespace-nowrap">
                                  {r.customerRef}
                                </td>
                                <td className="py-3 px-4 font-mono whitespace-nowrap">
                                  {r.referralCode}
                                </td>
                                <td className="py-3 px-4 font-mono text-muted-foreground whitespace-nowrap">
                                  {formatDateTime(r.registrationDate)}
                                </td>
                                <td className="py-3 px-4 capitalize font-medium whitespace-nowrap">
                                  {PLAN_LABELS[r.referredPlan] || r.referredPlan}
                                </td>
                                <td className="py-3 px-4 whitespace-nowrap">
                                  <StatusTag status={r.subscriptionStatus} />
                                </td>
                                <td className="py-3 px-4 whitespace-nowrap">
                                  <div className="flex flex-col gap-0.5">
                                    <span className="font-semibold text-foreground">
                                      {r.referralStatusLabel}
                                    </span>
                                    <span className="text-[10px] font-mono text-muted-foreground uppercase">
                                      {r.qualificationStatus.replace(/_/g, " ")}
                                    </span>
                                  </div>
                                </td>
                                <td className="py-3 px-4 whitespace-nowrap">
                                  {r.commissionsCount > 0 ? (
                                    <div className="flex items-center gap-1.5">
                                      <StatusTag status={r.commissionStatusSummary} />
                                      <span className="font-mono font-semibold text-foreground">
                                        {formatCents(r.totalCommissionCents, r.currency)}
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="text-muted-foreground">None</span>
                                  )}
                                </td>
                                <td className="py-3 px-4 text-right whitespace-nowrap">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="cta-btn-outline h-7 px-2.5 text-xs gap-1"
                                    onClick={() => openReferralDetail(r.id)}
                                  >
                                    <Eye className="h-3 w-3" /> Details
                                  </Button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {/* Server-side Pagination */}
                      <div className="px-4 py-3 border-t border-border bg-muted/20 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span>
                          Showing page <strong className="text-foreground">{refPagination.page}</strong> of{" "}
                          <strong className="text-foreground">{refPagination.totalPages}</strong> (
                          {refPagination.total} total matching referrals)
                        </span>
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            className="cta-btn-outline h-7 px-2 text-xs"
                            disabled={refPagination.page <= 1 || tabLoading}
                            onClick={() => setRefPage((p) => Math.max(1, p - 1))}
                          >
                            <ChevronLeft className="h-3.5 w-3.5" /> Prev
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="cta-btn-outline h-7 px-2 text-xs"
                            disabled={refPagination.page >= refPagination.totalPages || tabLoading}
                            onClick={() =>
                              setRefPage((p) => Math.min(refPagination.totalPages, p + 1))
                            }
                          >
                            Next <ChevronRight className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}
                </TabsContent>

                {/* ========================================================= */}
                {/* TAB TWO — COMMISSION HISTORY                              */}
                {/* ========================================================= */}
                <TabsContent value="commissions" className="space-y-5">
                  {/* Commission Summary */}
                  <div className="premium-card card-glow-emerald animate-enter rounded-2xl p-5 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <h2 className="text-sm font-bold text-foreground">Commission Summary</h2>
                        <p className="text-xs text-muted-foreground">
                          Snapshot-verified commission totals derived from your immutable ledger
                          without double-counting.
                        </p>
                      </div>
                      <span className="text-xs font-mono text-muted-foreground">
                        {commSummary?.totalRecords ?? 0} total ledger transactions
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                      <div className="glass-card card-glow-indigo animate-enter stagger-1 rounded-xl p-3">
                        <p className="text-[11px] text-muted-foreground">Total Commission Generated</p>
                        <p className="text-base font-bold font-mono tabular-nums mt-0.5">
                          {formatCents(commSummary?.totalGeneratedCents ?? 0, currency)}
                        </p>
                      </div>
                      <div className="glass-card card-glow-amber animate-enter stagger-2 rounded-xl p-3">
                        <p className="text-[11px] text-muted-foreground">Pending Commission</p>
                        <p className="text-base font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-0.5">
                          {formatCents(commSummary?.pendingCents ?? 0, currency)}
                        </p>
                      </div>
                      <div className="glass-card card-glow-emerald animate-enter stagger-3 rounded-xl p-3">
                        <p className="text-[11px] text-muted-foreground">Available Commission</p>
                        <p className="text-base font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
                          {formatCents(commSummary?.availableCents ?? 0, currency)}
                        </p>
                      </div>
                      <div className="glass-card card-glow-rose animate-enter stagger-4 rounded-xl p-3">
                        <p className="text-[11px] text-muted-foreground">Reversed Commission</p>
                        <p className="text-base font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400 mt-0.5">
                          {formatCents(commSummary?.reversedCents ?? 0, currency)}
                        </p>
                      </div>
                      <div className="glass-card card-glow-violet animate-enter stagger-5 rounded-xl p-3">
                        <p className="text-[11px] text-muted-foreground">Paid (Confirmed Withdrawals)</p>
                        <p className="text-base font-bold font-mono tabular-nums mt-0.5">
                          {formatCents(commSummary?.paidWithdrawnCents ?? 0, currency)}
                        </p>
                      </div>
                    </div>

                    <div className="rounded-xl border border-border/80 bg-muted/30 p-3 text-[11px] text-muted-foreground flex flex-wrap gap-x-5 gap-y-1">
                      <span>
                        <strong className="text-foreground">Pending:</strong> Awaiting validation &amp;
                        holding period ({holdingDays} days).
                      </span>
                      <span>
                        <strong className="text-foreground">Available:</strong> Cleared for withdrawal.
                      </span>
                      <span>
                        <strong className="text-foreground">On Hold:</strong> Temporarily restricted for
                        verification ({formatCents(commSummary?.onHoldCents ?? 0, currency)}).
                      </span>
                      <span>
                        <strong className="text-foreground">Reversed:</strong> Compensated due to
                        refund or chargeback.
                      </span>
                    </div>
                  </div>

                  {/* Server-Side Commission Filters */}
                  <div className="premium-card card-glow-violet animate-enter rounded-2xl p-4 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      <div className="relative">
                        <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <Input
                          value={commSearch}
                          onChange={(e) => setCommSearch(e.target.value)}
                          placeholder="Search Transaction ID, Referral ID, or Payment..."
                          className="pl-9 h-9 text-xs"
                        />
                      </div>

                      <Select
                        value={commStatus}
                        onValueChange={(v) => {
                          setCommStatus(v);
                          setCommPage(1);
                        }}
                      >
                        <SelectTrigger className="h-9 text-xs">
                          <SelectValue placeholder="Commission Status" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Statuses</SelectItem>
                          <SelectItem value="pending">Pending</SelectItem>
                          <SelectItem value="available">Available</SelectItem>
                          <SelectItem value="on_hold">On Hold</SelectItem>
                          <SelectItem value="reversed">Reversed</SelectItem>
                          <SelectItem value="cancelled">Cancelled</SelectItem>
                        </SelectContent>
                      </Select>

                      <Select
                        value={commLevel}
                        onValueChange={(v) => {
                          setCommLevel(v);
                          setCommPage(1);
                        }}
                      >
                        <SelectTrigger className="h-9 text-xs">
                          <SelectValue placeholder="Commission Level" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Levels (L1–L5)</SelectItem>
                          <SelectItem value="1">Level 1</SelectItem>
                          <SelectItem value="2">Level 2</SelectItem>
                          <SelectItem value="3">Level 3</SelectItem>
                          <SelectItem value="4">Level 4</SelectItem>
                          <SelectItem value="5">Level 5</SelectItem>
                        </SelectContent>
                      </Select>

                      <Select
                        value={commPlan}
                        onValueChange={(v) => {
                          setCommPlan(v);
                          setCommPage(1);
                        }}
                      >
                        <SelectTrigger className="h-9 text-xs">
                          <SelectValue placeholder="Customer Plan" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Subscription Plans</SelectItem>
                          <SelectItem value="monthly">Monthly</SelectItem>
                          <SelectItem value="yearly">Yearly</SelectItem>
                          <SelectItem value="lifetime">Lifetime</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 items-center">
                      <Select
                        value={commDateRange}
                        onValueChange={(v) => {
                          setCommDateRange(v);
                          setCommPage(1);
                        }}
                      >
                        <SelectTrigger className="h-9 text-xs">
                          <SelectValue placeholder="Date Range" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Dates</SelectItem>
                          <SelectItem value="7d">Last 7 Days</SelectItem>
                          <SelectItem value="30d">Last 30 Days</SelectItem>
                          <SelectItem value="90d">Last 90 Days</SelectItem>
                          <SelectItem value="custom">Custom Date Range</SelectItem>
                        </SelectContent>
                      </Select>

                      <Input
                        type="date"
                        value={commDateFrom}
                        disabled={commDateRange !== "custom"}
                        onChange={(e) => {
                          setCommDateFrom(e.target.value);
                          setCommPage(1);
                        }}
                        aria-label="Commission date from"
                        className="h-9 text-xs"
                      />

                      <Input
                        type="date"
                        value={commDateTo}
                        disabled={commDateRange !== "custom"}
                        onChange={(e) => {
                          setCommDateTo(e.target.value);
                          setCommPage(1);
                        }}
                        aria-label="Commission date to"
                        className="h-9 text-xs"
                      />

                      <div className="flex items-center gap-2">
                        <Select
                          value={commSortBy}
                          onValueChange={(v) => {
                            setCommSortBy(v);
                            setCommPage(1);
                          }}
                        >
                          <SelectTrigger className="h-9 text-xs flex-1">
                            <SelectValue placeholder="Sort transactions" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="created_desc">Newest to Oldest</SelectItem>
                            <SelectItem value="created_asc">Oldest to Newest</SelectItem>
                            <SelectItem value="amount_desc">Commission Amount (High–Low)</SelectItem>
                            <SelectItem value="amount_asc">Commission Amount (Low–High)</SelectItem>
                          </SelectContent>
                        </Select>
                        {hasActiveCommFilters ? (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={resetCommFilters}
                            className="h-9 px-2.5 text-xs shrink-0"
                            title="Reset filters"
                          >
                            <FilterX className="h-3.5 w-3.5" />
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  {/* Commission Transactions Table or Empty State */}
                  {commissions.length === 0 ? (
                    <PanelEmptyState
                      title={
                        hasActiveCommFilters
                          ? "No commission transactions match your filters"
                          : "No commission transactions yet"
                      }
                      description={
                        hasActiveCommFilters
                          ? "Adjust your search, level, status, or date filters to view matching records."
                          : "Verified commissions are created automatically when referred customers complete eligible subscription purchases."
                      }
                      action={
                        hasActiveCommFilters ? (
                          <Button variant="outline" size="sm" onClick={resetCommFilters} className="cta-btn-outline">
                            Clear Filters
                          </Button>
                        ) : undefined
                      }
                    />
                  ) : (
                    <div className="premium-card card-glow-emerald animate-enter rounded-2xl overflow-hidden">
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                              <th className="py-3 px-4 font-semibold whitespace-nowrap">Transaction ID</th>
                              <th className="py-3 px-4 font-semibold whitespace-nowrap">Referral</th>
                              <th className="py-3 px-4 font-semibold whitespace-nowrap">Subscription Plan</th>
                              <th className="py-3 px-4 font-semibold whitespace-nowrap">Commission Level</th>
                              <th className="py-3 px-4 font-semibold text-right whitespace-nowrap">Rate</th>
                              <th className="py-3 px-4 font-semibold text-right whitespace-nowrap">
                                Eligible Payment Amount
                              </th>
                              <th className="py-3 px-4 font-semibold text-right whitespace-nowrap">
                                Commission Amount
                              </th>
                              <th className="py-3 px-4 font-semibold whitespace-nowrap">Date</th>
                              <th className="py-3 px-4 font-semibold whitespace-nowrap">Status</th>
                              <th className="py-3 px-4 font-semibold text-right whitespace-nowrap">Action</th>
                            </tr>
                          </thead>
                          <tbody>
                            {commissions.map((c) => (
                              <tr
                                key={c.id}
                                className="border-b border-border/60 last:border-0 hover:bg-muted/30 transition-colors"
                              >
                                <td className="py-3 px-4 font-mono text-muted-foreground whitespace-nowrap">
                                  {c.id}
                                </td>
                                <td className="py-3 px-4 whitespace-nowrap">
                                  <div className="flex flex-col">
                                    <span className="font-mono font-semibold text-foreground">
                                      {c.referredCustomerRef}
                                    </span>
                                    <span className="font-mono text-[10px] text-muted-foreground">
                                      {c.attributionId}
                                    </span>
                                  </div>
                                </td>
                                <td className="py-3 px-4 capitalize font-medium whitespace-nowrap">
                                  {PLAN_LABELS[c.referredPlanAtEvent] || c.referredPlanAtEvent}
                                </td>
                                <td className="py-3 px-4 font-mono whitespace-nowrap">
                                  Level {c.commissionLevel}{" "}
                                  <span className="text-muted-foreground capitalize">
                                    ({c.referrerPlanAtEvent})
                                  </span>
                                </td>
                                <td className="py-3 px-4 font-mono tabular-nums text-right whitespace-nowrap">
                                  {formatBps(c.rateBps)}
                                </td>
                                <td className="py-3 px-4 font-mono tabular-nums text-right whitespace-nowrap">
                                  {formatCents(c.eligibleBaseCents, c.currency)}
                                </td>
                                <td className="py-3 px-4 font-mono tabular-nums text-right font-bold text-foreground whitespace-nowrap">
                                  {formatCents(c.commissionAmountCents, c.currency)}
                                </td>
                                <td className="py-3 px-4 font-mono text-muted-foreground whitespace-nowrap">
                                  {formatDateTime(c.createdAt)}
                                </td>
                                <td className="py-3 px-4 whitespace-nowrap">
                                  <StatusTag status={c.status} />
                                </td>
                                <td className="py-3 px-4 text-right whitespace-nowrap">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="cta-btn-outline h-7 px-2.5 text-xs gap-1"
                                    onClick={() => openCommissionDetail(c.id)}
                                  >
                                    <Eye className="h-3 w-3" /> Details
                                  </Button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {/* Server-side Pagination */}
                      <div className="px-4 py-3 border-t border-border bg-muted/20 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span>
                          Showing page <strong className="text-foreground">{commPagination.page}</strong> of{" "}
                          <strong className="text-foreground">{commPagination.totalPages}</strong> (
                          {commPagination.total} total matching transactions)
                        </span>
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            className="cta-btn-outline h-7 px-2 text-xs"
                            disabled={commPagination.page <= 1 || tabLoading}
                            onClick={() => setCommPage((p) => Math.max(1, p - 1))}
                          >
                            <ChevronLeft className="h-3.5 w-3.5" /> Prev
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="cta-btn-outline h-7 px-2 text-xs"
                            disabled={commPagination.page >= commPagination.totalPages || tabLoading}
                            onClick={() =>
                              setCommPage((p) => Math.min(commPagination.totalPages, p + 1))
                            }
                          >
                            Next <ChevronRight className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}
                </TabsContent>
              </Tabs>
            )}
          </div>
        )}

        {/* ================================================================= */}
        {/* REFERRAL DETAILS DRAWER (READ-ONLY, USER-SCOPED)                  */}
        {/* ================================================================= */}
        <Sheet open={refDrawerOpen} onOpenChange={setRefDrawerOpen}>
          <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
            <SheetHeader>
              <SheetTitle>Direct Referral Details</SheetTitle>
              <SheetDescription>
                Verified attribution record, subscription qualification state, and related
                commissions.
              </SheetDescription>
            </SheetHeader>

            {refDetailLoading ? (
              <div className="py-10 text-center text-xs text-muted-foreground">
                <RefreshCw className="h-4 w-4 animate-spin mx-auto mb-2" />
                Loading referral details...
              </div>
            ) : refDetailError ? (
              <div className="mt-5">
                <PanelErrorState message={refDetailError} />
              </div>
            ) : !refDetail?.referral ? (
              <p className="mt-6 text-xs text-muted-foreground">
                Referral details are unavailable for this record.
              </p>
            ) : (
              <div className="space-y-4 mt-5 text-xs">
                <div className="glass-card card-glow-sky rounded-xl p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-foreground">
                      {refDetail.referral.id}
                    </span>
                    <StatusTag status={refDetail.referral.qualificationStatus} />
                  </div>
                  <div className="grid grid-cols-2 gap-y-1.5 pt-1">
                    <span className="text-muted-foreground">Referred User</span>
                    <span className="font-mono text-right font-semibold text-foreground">
                      {refDetail.referral.customerRef}
                    </span>
                    <span className="text-muted-foreground">Referral Code</span>
                    <span className="font-mono text-right">{refDetail.referral.referralCode}</span>
                    <span className="text-muted-foreground">Attribution Source</span>
                    <span className="text-right capitalize">
                      {String(refDetail.referral.source || "link").replace(/_/g, " ")}
                    </span>
                    <span className="text-muted-foreground">Registration Date</span>
                    <span className="font-mono text-right">
                      {formatDateTime(refDetail.referral.registrationDate)}
                    </span>
                    <span className="text-muted-foreground">Attribution Date</span>
                    <span className="font-mono text-right">
                      {formatDateTime(refDetail.referral.attributedAt)}
                    </span>
                  </div>
                </div>

                <div className="glass-card card-glow-indigo rounded-xl p-4 space-y-2">
                  <h4 className="font-bold text-foreground">Subscription &amp; Qualification</h4>
                  <div className="grid grid-cols-2 gap-y-1.5">
                    <span className="text-muted-foreground">Subscription Plan</span>
                    <span className="text-right capitalize font-medium">
                      {PLAN_LABELS[refDetail.referral.referredPlan] || refDetail.referral.referredPlan}
                    </span>
                    <span className="text-muted-foreground">Subscription Status</span>
                    <span className="text-right">
                      <StatusTag status={refDetail.referral.subscriptionStatus} />
                    </span>
                    <span className="text-muted-foreground">Referral Status</span>
                    <span className="text-right font-semibold">
                      {refDetail.referral.referralStatusLabel}
                    </span>
                    <span className="text-muted-foreground">Qualification Date</span>
                    <span className="font-mono text-right">
                      {refDetail.referral.qualifiedAt
                        ? formatDateTime(refDetail.referral.qualifiedAt)
                        : "Pending verified payment"}
                    </span>
                  </div>
                </div>

                <div className="glass-card card-glow-emerald rounded-xl p-4 space-y-2.5">
                  <h4 className="font-bold text-foreground">
                    Related Commission Records ({refDetail.commissions?.length ?? 0})
                  </h4>
                  {!refDetail.commissions || refDetail.commissions.length === 0 ? (
                    <p className="text-muted-foreground">
                      No commissions recorded for this referral yet.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {refDetail.commissions.map((c: any) => (
                        <div
                          key={c.id}
                          className="rounded-lg border border-border/70 p-2.5 flex items-center justify-between gap-2 transition-colors hover:bg-muted/30"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-semibold text-foreground truncate">
                                {c.id}
                              </span>
                              <StatusTag status={c.status} />
                            </div>
                            <p className="text-[11px] text-muted-foreground mt-0.5">
                              L{c.commissionLevel} · {formatBps(c.rateBps)} ·{" "}
                              {formatDateOnly(c.createdAt)}
                            </p>
                          </div>
                          <div className="text-right shrink-0 flex items-center gap-2">
                            <span className="font-mono font-bold text-foreground">
                              {formatCents(c.commissionAmountCents, c.currency)}
                            </span>
                            <Button
                              variant="outline"
                              size="sm"
                              className="cta-btn-outline h-6 px-2 text-[11px]"
                              onClick={() => {
                                setRefDrawerOpen(false);
                                openCommissionDetail(c.id);
                              }}
                            >
                              Inspect
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="glass-card card-glow-violet rounded-xl p-4 space-y-2.5">
                  <h4 className="font-bold text-foreground">Status History</h4>
                  {!refDetail.statusHistory || refDetail.statusHistory.length === 0 ? (
                    <p className="text-muted-foreground">No status events recorded.</p>
                  ) : (
                    <div className="space-y-2">
                      {refDetail.statusHistory.map((h: any) => (
                        <div
                          key={h.id}
                          className="border-l-2 border-border pl-3 py-0.5 space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-foreground">{h.title}</span>
                            <span className="font-mono text-[10px] text-muted-foreground">
                              {formatDateTime(h.timestamp)}
                            </span>
                          </div>
                          <p className="text-muted-foreground">{h.detail}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </SheetContent>
        </Sheet>

        {/* ================================================================= */}
        {/* COMMISSION DETAILS DRAWER (5 STRUCTURED SNAPSHOT SECTIONS)        */}
        {/* ================================================================= */}
        <Sheet open={commDrawerOpen} onOpenChange={setCommDrawerOpen}>
          <SheetContent className="w-full sm:max-w-lg overflow-y-auto">
            <SheetHeader>
              <SheetTitle>Commission Transaction Details</SheetTitle>
              <SheetDescription>
                Immutable historical calculation snapshot and ledger lifecycle timeline.
              </SheetDescription>
            </SheetHeader>

            {commDetailLoading ? (
              <div className="py-10 text-center text-xs text-muted-foreground">
                <RefreshCw className="h-4 w-4 animate-spin mx-auto mb-2" />
                Loading commission breakdown...
              </div>
            ) : commDetailError ? (
              <div className="mt-5">
                <PanelErrorState message={commDetailError} />
              </div>
            ) : !commDetail?.transaction ? (
              <p className="mt-6 text-xs text-muted-foreground">
                Commission transaction details are unavailable.
              </p>
            ) : (
              <div className="space-y-4 mt-5 text-xs">
                {/* 1. Transaction Information */}
                <div className="glass-card card-glow-sky rounded-xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-bold text-foreground">Transaction Information</h4>
                    <StatusTag status={commDetail.transaction.status} />
                  </div>
                  <div className="grid grid-cols-2 gap-y-1.5">
                    <span className="text-muted-foreground">Transaction ID</span>
                    <span className="font-mono text-right font-semibold text-foreground">
                      {commDetail.transaction.id}
                    </span>
                    <span className="text-muted-foreground">Creation Date</span>
                    <span className="font-mono text-right">
                      {formatDateTime(commDetail.transaction.createdAt)}
                    </span>
                  </div>
                  {Array.isArray(commDetail.statusHistory) && commDetail.statusHistory.length > 0 ? (
                    <div className="pt-2 border-t border-border/60 space-y-2">
                      <p className="font-semibold text-foreground">Status History</p>
                      {commDetail.statusHistory.map((h: any) => (
                        <div key={h.id} className="border-l-2 border-border pl-3 py-0.5 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-foreground">{h.title}</span>
                            <span className="font-mono text-[10px] text-muted-foreground">
                              {formatDateTime(h.timestamp)}
                            </span>
                          </div>
                          <p className="text-muted-foreground">{h.detail}</p>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>

                {/* 2. Referral Information */}
                <div className="glass-card card-glow-indigo rounded-xl p-4 space-y-2">
                  <h4 className="font-bold text-foreground">Referral Information</h4>
                  <div className="grid grid-cols-2 gap-y-1.5">
                    <span className="text-muted-foreground">Direct Referral ID</span>
                    <span className="font-mono text-right">{commDetail.referral?.id || "—"}</span>
                    <span className="text-muted-foreground">Referred User</span>
                    <span className="font-mono text-right font-semibold text-foreground">
                      {commDetail.referral?.customerRef || "—"}
                    </span>
                    <span className="text-muted-foreground">Referral Code</span>
                    <span className="font-mono text-right">
                      {commDetail.referral?.referralCode || "—"}
                    </span>
                    <span className="text-muted-foreground">Attribution Date</span>
                    <span className="font-mono text-right">
                      {formatDateTime(commDetail.referral?.attributedAt)}
                    </span>
                  </div>
                </div>

                {/* 3. Subscription Information */}
                <div className="glass-card card-glow-violet rounded-xl p-4 space-y-2">
                  <h4 className="font-bold text-foreground">Subscription Information</h4>
                  <div className="grid grid-cols-2 gap-y-1.5">
                    <span className="text-muted-foreground">Purchased Plan</span>
                    <span className="text-right capitalize font-medium">
                      {PLAN_LABELS[commDetail.subscription?.purchasedPlan] ||
                        commDetail.subscription?.purchasedPlan}
                    </span>
                    <span className="text-muted-foreground">Verified Payment Date</span>
                    <span className="font-mono text-right">
                      {formatDateTime(commDetail.subscription?.verifiedPaymentDate)}
                    </span>
                    <span className="text-muted-foreground">Gross Billing Amount</span>
                    <span className="font-mono text-right">
                      {formatCents(
                        commDetail.subscription?.grossAmountCents,
                        commDetail.subscription?.currency
                      )}
                    </span>
                    <span className="text-muted-foreground">Referral Discount Deducted</span>
                    <span className="font-mono text-right">
                      -
                      {formatCents(
                        commDetail.subscription?.discountAmountCents ?? 0,
                        commDetail.subscription?.currency
                      )}
                    </span>
                    {(commDetail.subscription?.excludedTaxCents ?? 0) > 0 ? (
                      <>
                        <span className="text-muted-foreground">Excluded Taxes</span>
                        <span className="font-mono text-right">
                          -
                          {formatCents(
                            commDetail.subscription.excludedTaxCents,
                            commDetail.subscription.currency
                          )}
                        </span>
                      </>
                    ) : null}
                    {(commDetail.subscription?.excludedFeeCents ?? 0) > 0 ? (
                      <>
                        <span className="text-muted-foreground">Excluded Gateway Fees</span>
                        <span className="font-mono text-right">
                          -
                          {formatCents(
                            commDetail.subscription.excludedFeeCents,
                            commDetail.subscription.currency
                          )}
                        </span>
                      </>
                    ) : null}
                    {(commDetail.subscription?.excludedAddOnCents ?? 0) > 0 ? (
                      <>
                        <span className="text-muted-foreground">Excluded Ineligible Add-ons</span>
                        <span className="font-mono text-right">
                          -
                          {formatCents(
                            commDetail.subscription.excludedAddOnCents,
                            commDetail.subscription.currency
                          )}
                        </span>
                      </>
                    ) : null}
                    <span className="text-muted-foreground font-semibold pt-1 border-t border-border/60">
                      Eligible Subscription Base
                    </span>
                    <span className="font-mono text-right font-bold pt-1 border-t border-border/60">
                      {formatCents(
                        commDetail.subscription?.eligibleBaseCents,
                        commDetail.subscription?.currency
                      )}{" "}
                      ({commDetail.subscription?.currency})
                    </span>
                  </div>
                </div>

                {/* 4. Commission Calculation (Frozen Event Snapshot) */}
                <div className="glass-card card-glow-emerald rounded-xl p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-bold text-foreground">Commission Calculation</h4>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      Rule {commDetail.transaction.configVersion}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-y-1.5">
                    <span className="text-muted-foreground">Referrer Plan at Event</span>
                    <span className="text-right capitalize font-medium">
                      {PLAN_LABELS[commDetail.transaction.referrerPlanAtEvent] ||
                        commDetail.transaction.referrerPlanAtEvent}
                    </span>
                    <span className="text-muted-foreground">Applied Commission Level</span>
                    <span className="font-mono text-right">
                      Level {commDetail.transaction.commissionLevel}
                    </span>
                    <span className="text-muted-foreground">Applied Rate</span>
                    <span className="font-mono text-right font-semibold">
                      {formatBps(commDetail.transaction.rateBps)}
                    </span>
                    <span className="text-muted-foreground">Eligible Commission Base</span>
                    <span className="font-mono text-right">
                      {formatCents(
                        commDetail.transaction.eligibleBaseCents,
                        commDetail.transaction.currency
                      )}
                    </span>
                    <span className="font-bold text-foreground pt-1 border-t border-border/60">
                      Final Commission Amount
                    </span>
                    <span className="font-mono text-right font-bold text-foreground pt-1 border-t border-border/60">
                      {formatCents(
                        commDetail.transaction.commissionAmountCents,
                        commDetail.transaction.currency
                      )}
                    </span>
                  </div>
                </div>

                {/* 5. Lifecycle Information */}
                <div className="glass-card card-glow-amber rounded-xl p-4 space-y-2">
                  <h4 className="font-bold text-foreground">Lifecycle Information</h4>
                  <div className="grid grid-cols-2 gap-y-1.5">
                    <span className="text-muted-foreground">Pending Date</span>
                    <span className="font-mono text-right">
                      {formatDateTime(commDetail.transaction.createdAt)}
                    </span>
                    <span className="text-muted-foreground">Validation Hold Target</span>
                    <span className="font-mono text-right">
                      {formatDateTime(commDetail.transaction.holdUntil)}
                    </span>
                    <span className="text-muted-foreground">Available Date</span>
                    <span className="font-mono text-right">
                      {commDetail.transaction.availableAt
                        ? formatDateTime(commDetail.transaction.availableAt)
                        : "Pending release"}
                    </span>
                    {commDetail.transaction.reversedAt ? (
                      <>
                        <span className="text-muted-foreground">Reversal Date</span>
                        <span className="font-mono text-right text-rose-500">
                          {formatDateTime(commDetail.transaction.reversedAt)}
                        </span>
                      </>
                    ) : null}
                    {commDetail.relatedWithdrawal ? (
                      <>
                        <span className="text-muted-foreground">Related Paid Withdrawal</span>
                        <span className="font-mono text-right">
                          {commDetail.relatedWithdrawal.id}
                        </span>
                      </>
                    ) : null}
                  </div>
                  {commDetail.transaction.holdReason ? (
                    <p className="text-amber-600 dark:text-amber-400 font-medium pt-1">
                      Hold Note: {commDetail.transaction.holdReason}
                    </p>
                  ) : null}
                  {commDetail.transaction.reversalReason ? (
                    <p className="text-rose-600 dark:text-rose-400 font-medium pt-1">
                      Reversal Reason: {commDetail.transaction.reversalReason}
                    </p>
                  ) : null}
                </div>
              </div>
            )}
          </SheetContent>
        </Sheet>
      </div>
    </UserPanelGate>
  );
};

export default UserReferralsAndCommissionsPage;

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpDown,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  DollarSign,
  Download,
  Eye,
  Lock,
  MessageSquarePlus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Wallet,
  Wifi,
} from "lucide-react";
import AdminGuard from "@/components/AdminGuard";
import PanelLayout from "@/components/PanelLayout";
import { ADMIN_IDENTITY, ADMIN_NAV } from "@/lib/panelNav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useToast } from "@/hooks/use-toast";
import {
  PanelEmptyState,
  PanelErrorState,
  ReferralPageHeader,
  StatusTag,
} from "@/components/referrals/ReferralUi";
import { exportRowsToCsv, formatCents, formatDateTime, referralFetch } from "@/lib/referralApi";

type ReviewAction =
  | "verify"
  | "approve"
  | "process"
  | "mark_paid"
  | "fail"
  | "mark_uncertain"
  | "reconcile_uncertain"
  | "retry"
  | "reject"
  | "cancel";

function TableSkeleton({ rows = 5, cols = 6 }: { rows?: number; cols?: number }) {
  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden shadow-sm">
      <div className="p-4 space-y-3">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className="grid gap-3" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {Array.from({ length: cols }).map((__, c) => (
              <div key={c} className="h-5 rounded bg-muted animate-pulse" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function PaginationBar({
  page,
  totalPages,
  total,
  pageSize,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  onPageChange: (next: number) => void;
}) {
  if (total === 0) return null;
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 border-t border-border text-xs text-muted-foreground">
      <span className="font-mono">
        Showing {start}–{end} of {total} record(s)
      </span>
      <div className="flex items-center gap-1.5">
        <Button
          size="sm"
          variant="outline"
          className="cta-btn-outline h-7 px-2 text-xs gap-1"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft className="h-3.5 w-3.5" /> Prev
        </Button>
        <span className="font-mono px-2">
          Page {page} / {totalPages}
        </span>
        <Button
          size="sm"
          variant="outline"
          className="cta-btn-outline h-7 px-2 text-xs gap-1"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Next <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

function formatMultiCurrencyField(
  byCur: Record<string, any> | undefined,
  field: string
): string {
  if (!byCur) return formatCents(0, "USD");
  const entries = Object.values(byCur);
  if (entries.length === 0) return formatCents(0, "USD");
  return entries.map((e: any) => formatCents(e[field] || 0, e.currency || "USD")).join(" + ");
}

export const AdminWalletsAndWithdrawalsPage: React.FC = () => {
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get("tab") || "wallets";
  const [activeTab, setActiveTab] = useState<string>(
    ["wallets", "withdrawals", "payout-methods"].includes(initialTab) ? initialTab : "wallets"
  );

  // Header controls & RBAC
  const [dateRange, setDateRange] = useState("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [currencyFilter, setCurrencyFilter] = useState("all");
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const hasPerm = useCallback((p: string) => permissions.includes(p), [permissions]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Tab 1: Wallets State
  const [walSearch, setWalSearch] = useState("");
  const [walPlan, setWalPlan] = useState("all");
  const [walLevel, setWalLevel] = useState("all");
  const [walStatus, setWalStatus] = useState("all");
  const [walMinUsd, setWalMinUsd] = useState("");
  const [walMaxUsd, setWalMaxUsd] = useState("");
  const [walSortBy, setWalSortBy] = useState("availableCents");
  const [walSortDir, setWalSortDir] = useState<"asc" | "desc">("desc");
  const [walPage, setWalPage] = useState(1);
  const [wallets, setWallets] = useState<any[]>([]);
  const [walTotal, setWalTotal] = useState(0);
  const [walTotalPages, setWalTotalPages] = useState(1);
  const [walletSummaryByCurrency, setWalletSummaryByCurrency] = useState<Record<string, any>>({});
  const [availableCurrencies, setAvailableCurrencies] = useState<string[]>([]);
  const [reconciliationSummary, setReconciliationSummary] = useState<{ checked: number; matched: number; mismatched: number }>({
    checked: 0,
    matched: 0,
    mismatched: 0,
  });
  const [ledger, setLedger] = useState<any[]>([]);

  // Wallet Adjustment & Detail Drawer
  const [adjustTarget, setAdjustTarget] = useState<any>(null);
  const [adjBucket, setAdjBucket] = useState<"available" | "pending">("available");
  const [adjDirection, setAdjDirection] = useState<"credit" | "debit">("credit");
  const [adjAmountUsd, setAdjAmountUsd] = useState("");
  const [adjReason, setAdjReason] = useState("");
  const [walletDetail, setWalletDetail] = useState<any>(null);
  const [walletDetailLoading, setWalletDetailLoading] = useState(false);

  // Tab 2: Withdrawals State
  const [wdrSearch, setWdrSearch] = useState("");
  const [wdrStatus, setWdrStatus] = useState("all");
  const [wdrMethodFilter, setWdrMethodFilter] = useState("all");
  const [wdrRiskFilter, setWdrRiskFilter] = useState("all");
  const [wdrMinUsd, setWdrMinUsd] = useState("");
  const [wdrMaxUsd, setWdrMaxUsd] = useState("");
  const [wdrSortBy, setWdrSortBy] = useState("requestDate");
  const [wdrSortDir, setWdrSortDir] = useState<"asc" | "desc">("desc");
  const [wdrPage, setWdrPage] = useState(1);
  const [withdrawals, setWithdrawals] = useState<any[]>([]);
  const [wdrTotal, setWdrTotal] = useState(0);
  const [wdrTotalPages, setWdrTotalPages] = useState(1);
  const [wdrSummary, setWdrSummary] = useState<any>(null);
  const [wdrSummaryByCurrency, setWdrSummaryByCurrency] = useState<Record<string, any>>({});

  // Withdrawal Review Modal & Detail Drawer
  const [wdrDetail, setWdrDetail] = useState<any>(null);
  const [wdrDetailLoading, setWdrDetailLoading] = useState(false);
  const [newInternalNote, setNewInternalNote] = useState("");
  const [reviewModal, setReviewModal] = useState<{ w: any; action: ReviewAction } | null>(null);
  const [reason, setReason] = useState("");
  const [payoutReference, setPayoutReference] = useState("");
  const [proofEvidence, setProofEvidence] = useState("");
  const [reconcileOutcome, setReconcileOutcome] = useState<"succeeded" | "failed">("succeeded");
  const [confirmExecutionAck, setConfirmExecutionAck] = useState(false);

  // Tab 3: Payout Methods & Gateways
  const [pmSearch, setPmSearch] = useState("");
  const [payoutMethods, setPayoutMethods] = useState<any[]>([]);
  const [payoutAttempts, setPayoutAttempts] = useState<any[]>([]);
  const [recentPaymentEvents, setRecentPaymentEvents] = useState<any[]>([]);
  const [capabilities, setCapabilities] = useState<any[]>([]);
  const [connectivityResults, setConnectivityResults] = useState<any[] | null>(null);
  const [testingConn, setTestingConn] = useState(false);

  const handleTabChange = (val: string) => {
    setActiveTab(val);
    setSearchParams({ tab: val }, { replace: true });
  };

  const buildCommonParams = useCallback(
    (q: URLSearchParams) => {
      q.set("dateRange", dateRange);
      if (dateRange === "custom") {
        if (customFrom) q.set("dateFrom", customFrom);
        if (customTo) q.set("dateTo", customTo);
      }
      if (currencyFilter !== "all") q.set("currency", currencyFilter);
    },
    [dateRange, customFrom, customTo, currencyFilter]
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const walParams = new URLSearchParams();
      buildCommonParams(walParams);
      if (walSearch.trim()) walParams.set("search", walSearch.trim());
      if (walPlan !== "all") walParams.set("plan", walPlan);
      if (walLevel !== "all") walParams.set("level", walLevel);
      if (walStatus !== "all") walParams.set("walletStatus", walStatus);
      if (walMinUsd.trim() && !Number.isNaN(Number(walMinUsd))) {
        walParams.set("minBalanceCents", String(Math.round(Number(walMinUsd) * 100)));
      }
      if (walMaxUsd.trim() && !Number.isNaN(Number(walMaxUsd))) {
        walParams.set("maxBalanceCents", String(Math.round(Number(walMaxUsd) * 100)));
      }
      walParams.set("sortBy", walSortBy);
      walParams.set("sortDir", walSortDir);
      walParams.set("page", String(walPage));
      walParams.set("pageSize", "15");

      const wdrParams = new URLSearchParams();
      buildCommonParams(wdrParams);
      if (wdrSearch.trim()) wdrParams.set("search", wdrSearch.trim());
      if (wdrStatus !== "all") wdrParams.set("status", wdrStatus);
      if (wdrMethodFilter !== "all") wdrParams.set("payoutMethod", wdrMethodFilter);
      if (wdrRiskFilter !== "all") wdrParams.set("riskStatus", wdrRiskFilter);
      if (wdrMinUsd.trim() && !Number.isNaN(Number(wdrMinUsd))) {
        wdrParams.set("minAmountCents", String(Math.round(Number(wdrMinUsd) * 100)));
      }
      if (wdrMaxUsd.trim() && !Number.isNaN(Number(wdrMaxUsd))) {
        wdrParams.set("maxAmountCents", String(Math.round(Number(wdrMaxUsd) * 100)));
      }
      wdrParams.set("sortBy", wdrSortBy);
      wdrParams.set("sortDir", wdrSortDir);
      wdrParams.set("page", String(wdrPage));
      wdrParams.set("pageSize", "15");

      const [walRes, wdrRes, pmRes] = await Promise.all([
        referralFetch(`/api/admin/referrals/wallets?${walParams.toString()}`),
        referralFetch(`/api/admin/referrals/withdrawals?${wdrParams.toString()}`),
        referralFetch("/api/admin/referrals/payout-methods"),
      ]);

      setPermissions(walRes.permissions || wdrRes.permissions || pmRes.permissions || []);
      setLastUpdatedAt(walRes.lastUpdatedAt || wdrRes.lastUpdatedAt || new Date().toISOString());

      setWallets(walRes.wallets || []);
      setWalTotal(walRes.total ?? (walRes.wallets || []).length);
      setWalTotalPages(walRes.totalPages || 1);
      setWalletSummaryByCurrency(walRes.summaryByCurrency || {});
      setAvailableCurrencies(walRes.currencies || []);
      setReconciliationSummary(walRes.reconciliationSummary || { checked: 0, matched: 0, mismatched: 0 });
      setLedger(walRes.ledger || []);

      setWithdrawals(wdrRes.withdrawals || []);
      setWdrTotal(wdrRes.total ?? (wdrRes.withdrawals || []).length);
      setWdrTotalPages(wdrRes.totalPages || 1);
      setWdrSummary(wdrRes.summary || null);
      setWdrSummaryByCurrency(wdrRes.summaryByCurrency || {});

      setPayoutMethods(pmRes.payoutMethods || []);
      setPayoutAttempts(pmRes.payoutAttempts || []);
      setRecentPaymentEvents(pmRes.recentPaymentEvents || []);
      const caps = pmRes.gatewayCapabilities;
      setCapabilities(Array.isArray(caps) ? caps : caps ? [caps] : []);
    } catch (e: any) {
      setError(e?.message || "Failed to load wallets, withdrawals, and payout gateways");
    } finally {
      setLoading(false);
    }
  }, [
    buildCommonParams,
    walSearch,
    walPlan,
    walLevel,
    walStatus,
    walMinUsd,
    walMaxUsd,
    walSortBy,
    walSortDir,
    walPage,
    wdrSearch,
    wdrStatus,
    wdrMethodFilter,
    wdrRiskFilter,
    wdrMinUsd,
    wdrMaxUsd,
    wdrSortBy,
    wdrSortDir,
    wdrPage,
  ]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // 4 Required Financial Summary Cards (currency-separated, distinguishing Available, Pending, Reserved, Paid, Reversed)
  const summaryKpis = useMemo(() => {
    return [
      {
        label: "Total Available Balance",
        value: formatMultiCurrencyField(walletSummaryByCurrency, "availableCents"),
        sub: `Reversed: ${formatMultiCurrencyField(walletSummaryByCurrency, "totalReversedCents")} · Unmixed per currency`,
        tone: "positive" as const,
        glow: "card-glow-emerald",
        icon: Wallet,
        badgeCls: "bg-emerald-500/15 text-emerald-500",
      },
      {
        label: "Pending Commission",
        value: formatMultiCurrencyField(walletSummaryByCurrency, "pendingCents"),
        sub: "Awaiting holding period release",
        tone: "warning" as const,
        glow: "card-glow-amber",
        icon: Clock,
        badgeCls: "bg-amber-500/15 text-amber-500",
      },
      {
        label: "Reserved Withdrawal Amount",
        value: formatMultiCurrencyField(walletSummaryByCurrency, "reservedCents"),
        sub: "Locked in active withdrawal requests",
        tone: "default" as const,
        glow: "card-glow-indigo",
        icon: Lock,
        badgeCls: "bg-indigo-500/15 text-indigo-500",
      },
      {
        label: "Paid Withdrawal Amount",
        value: formatMultiCurrencyField(walletSummaryByCurrency, "paidWithdrawalsCents"),
        sub: `Active queue: ${formatMultiCurrencyField(walletSummaryByCurrency, "pendingWithdrawalsCents")}`,
        tone: "positive" as const,
        glow: "card-glow-sky",
        icon: DollarSign,
        badgeCls: "bg-sky-500/15 text-sky-500",
      },
    ];
  }, [walletSummaryByCurrency]);

  const openWalletInspector = async (userId: string) => {
    setWalletDetailLoading(true);
    setWalletDetail(null);
    try {
      const res = await referralFetch(`/api/admin/referrals/wallets/${encodeURIComponent(userId)}/reconcile`);
      setWalletDetail(res);
    } catch (e: any) {
      toast({ title: "Reconciliation inspect failed", description: e?.message, variant: "destructive" });
    } finally {
      setWalletDetailLoading(false);
    }
  };

  const openWithdrawalInspector = async (withdrawalId: string) => {
    setWdrDetailLoading(true);
    setWdrDetail(null);
    setNewInternalNote("");
    try {
      const res = await referralFetch(`/api/admin/referrals/withdrawals/${encodeURIComponent(withdrawalId)}`);
      setWdrDetail(res);
    } catch (e: any) {
      toast({ title: "Unable to load withdrawal details", description: e?.message, variant: "destructive" });
    } finally {
      setWdrDetailLoading(false);
    }
  };

  const handleAddInternalNote = async () => {
    if (!wdrDetail?.withdrawal?.id || !newInternalNote.trim()) return;
    setBusy(true);
    try {
      await referralFetch(`/api/admin/referrals/withdrawals/${encodeURIComponent(wdrDetail.withdrawal.id)}/review`, {
        method: "POST",
        body: JSON.stringify({
          action: "add_note",
          reason: newInternalNote.trim(),
        }),
      });
      toast({ title: "Internal audit note saved" });
      setNewInternalNote("");
      await openWithdrawalInspector(wdrDetail.withdrawal.id);
      await loadAll();
    } catch (e: any) {
      toast({ title: "Failed to save internal note", description: e?.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const handleAdjust = async () => {
    if (!adjustTarget || !adjReason.trim() || Number(adjAmountUsd) <= 0) return;
    setBusy(true);
    try {
      await referralFetch(`/api/admin/referrals/wallets/${adjustTarget.userId}/adjust`, {
        method: "POST",
        body: JSON.stringify({
          bucket: adjBucket,
          direction: adjDirection,
          amount: adjAmountUsd,
          reason: adjReason.trim(),
        }),
      });
      toast({ title: "Immutable ledger adjustment posted" });
      setAdjustTarget(null);
      setAdjAmountUsd("");
      setAdjReason("");
      await loadAll();
    } catch (e: any) {
      toast({ title: "Adjustment failed", description: e?.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const openModal = (w: any, action: ReviewAction) => {
    setReviewModal({ w, action });
    setReason("");
    setPayoutReference(w.providerReference || "");
    setProofEvidence(w.proofEvidence || "");
    setReconcileOutcome("succeeded");
    setConfirmExecutionAck(false);
  };

  const needsProofAndRef =
    reviewModal?.action === "mark_paid" ||
    (reviewModal?.action === "reconcile_uncertain" && reconcileOutcome === "succeeded");

  const needsReason =
    reviewModal?.action === "fail" ||
    reviewModal?.action === "reject" ||
    reviewModal?.action === "cancel" ||
    reviewModal?.action === "mark_uncertain";

  const isFinancialCommit =
    reviewModal?.action === "mark_paid" ||
    reviewModal?.action === "reject" ||
    reviewModal?.action === "reconcile_uncertain";

  const handleSubmitReview = async () => {
    if (!reviewModal) return;
    if (needsReason && !reason.trim()) return;
    if (needsProofAndRef && (!payoutReference.trim() || !proofEvidence.trim())) return;
    if (isFinancialCommit && !confirmExecutionAck) return;

    setBusy(true);
    try {
      await referralFetch(`/api/admin/referrals/withdrawals/${reviewModal.w.id}/review`, {
        method: "POST",
        body: JSON.stringify({
          action: reviewModal.action,
          reason: reason.trim() || undefined,
          payoutReference: payoutReference.trim() || undefined,
          proofEvidence: proofEvidence.trim() || undefined,
          reconcileOutcome: reviewModal.action === "reconcile_uncertain" ? reconcileOutcome : undefined,
        }),
      });
      toast({ title: `Withdrawal updated (${reviewModal.action.replace(/_/g, " ")})` });
      setReviewModal(null);
      await loadAll();
    } catch (e: any) {
      toast({ title: "Withdrawal transition blocked", description: e?.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const handleTestConnectivity = async () => {
    setTestingConn(true);
    try {
      const res = await referralFetch("/api/admin/referrals/payout-methods/test-connectivity", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setConnectivityResults(res.results || []);
      toast({ title: "Payout provider connectivity check completed" });
      await loadAll();
    } catch (e: any) {
      toast({ title: "Connectivity test failed", description: e?.message, variant: "destructive" });
    } finally {
      setTestingConn(false);
    }
  };

  const toggleWalSort = (col: string) => {
    if (walSortBy === col) setWalSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setWalSortBy(col);
      setWalSortDir("desc");
    }
    setWalPage(1);
  };

  const toggleWdrSort = (col: string) => {
    if (wdrSortBy === col) setWdrSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setWdrSortBy(col);
      setWdrSortDir("desc");
    }
    setWdrPage(1);
  };

  const filteredMethods = useMemo(() => {
    const q = pmSearch.trim().toLowerCase();
    return payoutMethods.filter(
      (m) =>
        !q ||
        m.partnerName?.toLowerCase().includes(q) ||
        m.partnerEmail?.toLowerCase().includes(q) ||
        m.methodType?.toLowerCase().includes(q) ||
        m.maskedDetails?.toLowerCase().includes(q)
    );
  }, [payoutMethods, pmSearch]);

  const failedAttempts = useMemo(
    () => payoutAttempts.filter((a) => a.status === "failed" || a.status === "uncertain"),
    [payoutAttempts]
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
            title="Wallets & Withdrawals"
            description="Ledger-backed partner wallets (currency-isolated), immutable transaction journal, staged withdrawal execution ($100–$500, 1/calendar month, 3 working days SLA), and honest payout provider integration monitoring."
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={dateRange}
                  onValueChange={(v) => {
                    setDateRange(v);
                    setWalPage(1);
                    setWdrPage(1);
                  }}
                >
                  <SelectTrigger className="w-[150px] h-9 text-xs">
                    <SelectValue placeholder="Date Range" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Time</SelectItem>
                    <SelectItem value="today">Today</SelectItem>
                    <SelectItem value="7d">Last 7 Days</SelectItem>
                    <SelectItem value="30d">Last 30 Days</SelectItem>
                    <SelectItem value="90d">Last 90 Days</SelectItem>
                    <SelectItem value="this_month">This Month</SelectItem>
                    <SelectItem value="previous_month">Previous Month</SelectItem>
                    <SelectItem value="this_year">This Year</SelectItem>
                    <SelectItem value="custom">Custom Range</SelectItem>
                  </SelectContent>
                </Select>
                {dateRange === "custom" ? (
                  <>
                    <Input
                      type="date"
                      value={customFrom}
                      onChange={(e) => {
                        setCustomFrom(e.target.value);
                        setWalPage(1);
                        setWdrPage(1);
                      }}
                      className="h-9 w-[130px] text-xs font-mono"
                    />
                    <Input
                      type="date"
                      value={customTo}
                      onChange={(e) => {
                        setCustomTo(e.target.value);
                        setWalPage(1);
                        setWdrPage(1);
                      }}
                      className="h-9 w-[130px] text-xs font-mono"
                    />
                  </>
                ) : null}
                <Select
                  value={currencyFilter}
                  onValueChange={(v) => {
                    setCurrencyFilter(v);
                    setWalPage(1);
                    setWdrPage(1);
                  }}
                >
                  <SelectTrigger className="w-[125px] h-9 text-xs">
                    <SelectValue placeholder="Currency" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Currencies</SelectItem>
                    {(availableCurrencies.length > 0 ? availableCurrencies : ["USD"]).map((c) => (
                      <SelectItem key={c} value={c}>
                        {c}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {lastUpdatedAt ? (
                  <span className="text-[11px] font-mono text-muted-foreground hidden xl:inline">
                    Updated {formatDateTime(lastUpdatedAt)}
                  </span>
                ) : null}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={loadAll}
                  disabled={loading}
                  className="cta-btn-outline gap-1.5 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
                </Button>
              </div>
            }
          />

          {/* 4 Required Financial Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {summaryKpis.map((item, idx) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.label}
                  className={`glass-card ${item.glow} animate-enter stagger-${idx + 1} group rounded-2xl border border-border bg-card p-4 flex flex-col justify-between gap-2 shadow-sm`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {item.label}
                    </span>
                    <div
                      className={`w-8 h-8 rounded-xl ${item.badgeCls} flex items-center justify-center shrink-0 group-hover:scale-110 transition-transform`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                  </div>
                  <span
                    className={`text-lg font-bold font-mono tabular-nums tracking-tight ${
                      item.tone === "positive"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : item.tone === "warning"
                        ? "text-amber-600 dark:text-amber-400"
                        : "text-foreground"
                    }`}
                  >
                    {item.value}
                  </span>
                  {item.sub ? <span className="text-[11px] text-muted-foreground truncate">{item.sub}</span> : null}
                </div>
              );
            })}
          </div>

          {error ? (
            <PanelErrorState message={error} onRetry={loadAll} />
          ) : (
            <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-4">
              <TabsList className="flex-wrap h-auto">
                <TabsTrigger value="wallets">Wallet Overview ({walTotal})</TabsTrigger>
                <TabsTrigger value="withdrawals">Withdrawals ({wdrTotal})</TabsTrigger>
                <TabsTrigger value="payout-methods">Payout Methods ({filteredMethods.length})</TabsTrigger>
              </TabsList>

              {/* ============================================================
                  TAB 1: WALLET OVERVIEW
                  ============================================================ */}
              <TabsContent value="wallets" className="space-y-5">
                {/* Per-Currency Liability & Reconciliation Summary */}
                <div className="glass-card card-glow-emerald rounded-xl border border-border bg-card p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs animate-enter">
                  <div className="flex flex-wrap items-center gap-2 font-mono">
                    {Object.values(walletSummaryByCurrency).length === 0 ? (
                      <span className="text-muted-foreground">No currency wallets initialized yet.</span>
                    ) : (
                      Object.values(walletSummaryByCurrency).map((cur: any) => (
                        <div key={cur.currency} className="rounded-lg border border-border px-3 py-1.5 bg-muted/20 flex flex-wrap items-center gap-3">
                          <span className="font-bold text-foreground">{cur.currency} Summary</span>
                          <span>Available: <strong>{formatCents(cur.availableCents, cur.currency)}</strong></span>
                          <span className="text-amber-600 dark:text-amber-400">Pending: {formatCents(cur.pendingCents, cur.currency)}</span>
                          <span>Reserved: {formatCents(cur.reservedCents, cur.currency)}</span>
                          <span className="text-emerald-600 dark:text-emerald-400">Paid: {formatCents(cur.paidWithdrawalsCents, cur.currency)}</span>
                          <span className="text-rose-600 dark:text-rose-400">Reversed: {formatCents(cur.totalReversedCents, cur.currency)}</span>
                        </div>
                      ))
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-[11px] text-muted-foreground">
                      Reconciled:{" "}
                      <strong className={reconciliationSummary.mismatched > 0 ? "text-rose-600" : "text-emerald-600"}>
                        {reconciliationSummary.matched}/{reconciliationSummary.checked} matched
                      </strong>
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        exportRowsToCsv(
                          "referral-ledger",
                          ledger.map((l) => ({
                            id: l.id,
                            userId: l.userId,
                            entryType: l.entryType,
                            bucket: l.bucket,
                            direction: l.direction,
                            amount: (l.amountCents / 100).toFixed(2),
                            currency: l.currency,
                            referenceId: l.referenceId,
                            description: l.description,
                            createdAt: l.createdAt,
                          }))
                        )
                      }
                      className="cta-btn-outline gap-1.5"
                    >
                      <Download className="h-3.5 w-3.5" /> Export Ledger CSV
                    </Button>
                  </div>
                </div>

                {/* Wallet Filters */}
                <div className="glass-card rounded-xl border border-border bg-card p-3.5 flex flex-wrap items-center gap-2 animate-enter">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <Input
                      value={walSearch}
                      onChange={(e) => {
                        setWalSearch(e.target.value);
                        setWalPage(1);
                      }}
                      placeholder="Search partner name, email, wallet ID, or user ID..."
                      className="pl-9 h-9 text-xs"
                    />
                  </div>
                  <Select
                    value={walPlan}
                    onValueChange={(v) => {
                      setWalPlan(v);
                      setWalPage(1);
                    }}
                  >
                    <SelectTrigger className="w-[130px] h-9 text-xs">
                      <SelectValue placeholder="Plan" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Plans</SelectItem>
                      <SelectItem value="monthly">Monthly</SelectItem>
                      <SelectItem value="yearly">Yearly</SelectItem>
                      <SelectItem value="lifetime">Lifetime</SelectItem>
                      <SelectItem value="free">Free</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select
                    value={walLevel}
                    onValueChange={(v) => {
                      setWalLevel(v);
                      setWalPage(1);
                    }}
                  >
                    <SelectTrigger className="w-[115px] h-9 text-xs">
                      <SelectValue placeholder="Level" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Levels</SelectItem>
                      <SelectItem value="1">Level 1</SelectItem>
                      <SelectItem value="2">Level 2</SelectItem>
                      <SelectItem value="3">Level 3</SelectItem>
                      <SelectItem value="4">Level 4</SelectItem>
                      <SelectItem value="5">Level 5</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select
                    value={walStatus}
                    onValueChange={(v) => {
                      setWalStatus(v);
                      setWalPage(1);
                    }}
                  >
                    <SelectTrigger className="w-[145px] h-9 text-xs">
                      <SelectValue placeholder="Wallet Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Statuses</SelectItem>
                      <SelectItem value="reconciled">Reconciled</SelectItem>
                      <SelectItem value="mismatched">Mismatched</SelectItem>
                      <SelectItem value="active">Active</SelectItem>
                      <SelectItem value="restricted">Restricted</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={walMinUsd}
                    onChange={(e) => {
                      setWalMinUsd(e.target.value);
                      setWalPage(1);
                    }}
                    placeholder="Min Avail $"
                    className="h-9 w-[100px] text-xs font-mono"
                  />
                  <Input
                    type="number"
                    step="0.01"
                    min="0"
                    value={walMaxUsd}
                    onChange={(e) => {
                      setWalMaxUsd(e.target.value);
                      setWalPage(1);
                    }}
                    placeholder="Max Avail $"
                    className="h-9 w-[100px] text-xs font-mono"
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-9 px-2.5 text-xs gap-1"
                    onClick={() => {
                      setWalSearch("");
                      setWalPlan("all");
                      setWalLevel("all");
                      setWalStatus("all");
                      setWalMinUsd("");
                      setWalMaxUsd("");
                      setWalPage(1);
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Clear
                  </Button>
                </div>

                {loading ? (
                  <TableSkeleton rows={5} cols={8} />
                ) : wallets.length === 0 ? (
                  <PanelEmptyState
                    title="No referral wallets matched"
                    description="Partner wallets initialize automatically upon application or verified commission credit."
                  />
                ) : (
                  <div className="premium-card card-glow-sky rounded-xl border border-border bg-card overflow-hidden animate-enter">
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                            <th
                              className="py-3 px-3 font-semibold cursor-pointer whitespace-nowrap"
                              onClick={() => toggleWalSort("partnerName")}
                            >
                              <span className="inline-flex items-center gap-1">
                                User <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th className="py-3 px-3 font-semibold whitespace-nowrap">Email</th>
                            <th className="py-3 px-3 font-semibold whitespace-nowrap">Plan</th>
                            <th className="py-3 px-3 font-semibold whitespace-nowrap">Level</th>
                            <th
                              className="py-3 px-3 font-semibold text-right cursor-pointer whitespace-nowrap"
                              onClick={() => toggleWalSort("availableCents")}
                            >
                              <span className="inline-flex items-center justify-end gap-1">
                                Available <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th
                              className="py-3 px-3 font-semibold text-right cursor-pointer whitespace-nowrap"
                              onClick={() => toggleWalSort("pendingCents")}
                            >
                              <span className="inline-flex items-center justify-end gap-1">
                                Pending <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th
                              className="py-3 px-3 font-semibold text-right cursor-pointer whitespace-nowrap"
                              onClick={() => toggleWalSort("reservedCents")}
                            >
                              <span className="inline-flex items-center justify-end gap-1">
                                Reserved <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th
                              className="py-3 px-3 font-semibold text-right cursor-pointer whitespace-nowrap"
                              onClick={() => toggleWalSort("totalEarnedCents")}
                            >
                              <span className="inline-flex items-center justify-end gap-1">
                                Lifetime Earned <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th className="py-3 px-3 font-semibold whitespace-nowrap">Status</th>
                            <th
                              className="py-3 px-3 font-semibold cursor-pointer whitespace-nowrap"
                              onClick={() => toggleWalSort("lastTransactionAt")}
                            >
                              <span className="inline-flex items-center gap-1">
                                Last Transaction <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th className="py-3 px-3 font-semibold text-right whitespace-nowrap">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {wallets.map((w) => (
                            <tr
                              key={w.id}
                              className="border-b border-border/60 last:border-0 hover:bg-sky-500/5 transition-colors"
                            >
                              <td className="py-3 px-3">
                                <p className="font-semibold text-foreground">{w.partnerName}</p>
                                <p className="text-[10px] font-mono text-muted-foreground">{w.userId}</p>
                              </td>
                              <td className="py-3 px-3 font-mono text-[11px] text-muted-foreground">{w.partnerEmail || "—"}</td>
                              <td className="py-3 px-3 font-mono capitalize whitespace-nowrap">{w.partnerPlan || "free"}</td>
                              <td className="py-3 px-3 font-mono whitespace-nowrap">L{w.partnerLevel ?? 1}</td>
                              <td className="py-3 px-3 font-mono tabular-nums text-right font-bold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                                {formatCents(w.availableCents, w.currency)}
                              </td>
                              <td className="py-3 px-3 font-mono tabular-nums text-right whitespace-nowrap">
                                {formatCents(w.pendingCents, w.currency)}
                              </td>
                              <td className="py-3 px-3 font-mono tabular-nums text-right whitespace-nowrap">
                                {formatCents(w.reservedCents, w.currency)}
                              </td>
                              <td className="py-3 px-3 font-mono tabular-nums text-right whitespace-nowrap">
                                {formatCents(w.totalEarnedCents, w.currency)}
                              </td>
                              <td className="py-3 px-3">
                                <div className="flex flex-col gap-1">
                                  <StatusTag status={w.reconciled ? "matched" : "flagged"} />
                                  {w.walletStatus !== "active" && w.walletStatus !== "matched" ? (
                                    <StatusTag status={w.walletStatus} />
                                  ) : null}
                                </div>
                              </td>
                              <td className="py-3 px-3 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                                {formatDateTime(w.lastTransactionAt || w.updatedAt)}
                              </td>
                              <td className="py-3 px-3 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  {hasPerm("referral.wallets.ledger.view") ? (
                                    <>
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="cta-btn-outline h-7 px-2 text-xs gap-1"
                                        onClick={() => openWalletInspector(w.userId)}
                                      >
                                        <Eye className="h-3 w-3" /> Details
                                      </Button>
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="cta-btn-outline h-7 px-2 text-xs"
                                        onClick={() => {
                                          setAdjustTarget(w);
                                          setAdjBucket("available");
                                          setAdjDirection("credit");
                                          setAdjAmountUsd("");
                                          setAdjReason("");
                                        }}
                                      >
                                        Adjust
                                      </Button>
                                    </>
                                  ) : (
                                    <span className="text-[10px] font-mono text-muted-foreground">View only</span>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <PaginationBar
                      page={walPage}
                      totalPages={walTotalPages}
                      total={walTotal}
                      pageSize={15}
                      onPageChange={setWalPage}
                    />
                  </div>
                )}

                <div className="premium-card card-glow-indigo rounded-xl border border-border bg-card overflow-hidden animate-enter">
                  <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                      Immutable Wallet Ledger Journal ({ledger.length})
                    </h3>
                    <span className="text-[11px] font-mono text-muted-foreground">Append-Only Financial Journal</span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                          <th className="py-2.5 px-4 font-semibold">Timestamp</th>
                          <th className="py-2.5 px-4 font-semibold">Event / Bucket</th>
                          <th className="py-2.5 px-4 font-semibold">Reference</th>
                          <th className="py-2.5 px-4 font-semibold">Description</th>
                          <th className="py-2.5 px-4 font-semibold text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ledger.slice(0, 40).map((l) => (
                          <tr key={l.id} className="border-b border-border/60 last:border-0">
                            <td className="py-2.5 px-4 font-mono text-muted-foreground whitespace-nowrap">
                              {formatDateTime(l.createdAt)}
                            </td>
                            <td className="py-2.5 px-4 font-mono">
                              {l.entryType} ({l.bucket})
                            </td>
                            <td className="py-2.5 px-4 font-mono text-muted-foreground">{l.referenceId}</td>
                            <td className="py-2.5 px-4 text-muted-foreground">{l.description}</td>
                            <td
                              className={`py-2.5 px-4 font-mono tabular-nums text-right font-semibold ${
                                l.direction === "credit" ? "text-emerald-600" : "text-rose-600"
                              }`}
                            >
                              {l.direction === "credit" ? "+" : "-"}
                              {formatCents(l.amountCents, l.currency)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </TabsContent>

              {/* ============================================================
                  TAB 2: WITHDRAWALS
                  ============================================================ */}
              <TabsContent value="withdrawals" className="space-y-4">
                {/* Tab 2 Summary Metrics Strip */}
                {wdrSummary ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
                    <div className="glass-card rounded-xl border border-border p-3">
                      <span className="text-[10px] font-semibold uppercase text-muted-foreground block">Pending Queue</span>
                      <span className="text-base font-bold font-mono">{wdrSummary.pendingCount}</span>
                    </div>
                    <div className="glass-card rounded-xl border border-border p-3">
                      <span className="text-[10px] font-semibold uppercase text-muted-foreground block">Processing</span>
                      <span className="text-base font-bold font-mono text-amber-600 dark:text-amber-400">
                        {wdrSummary.processingCount}
                      </span>
                    </div>
                    <div className="glass-card rounded-xl border border-border p-3">
                      <span className="text-[10px] font-semibold uppercase text-muted-foreground block">Paid</span>
                      <span className="text-base font-bold font-mono text-emerald-600 dark:text-emerald-400">
                        {wdrSummary.paidCount}
                      </span>
                    </div>
                    <div className="glass-card rounded-xl border border-border p-3">
                      <span className="text-[10px] font-semibold uppercase text-muted-foreground block">Failed</span>
                      <span className="text-base font-bold font-mono text-rose-600 dark:text-rose-400">
                        {wdrSummary.failedCount}
                      </span>
                    </div>
                    <div className="glass-card rounded-xl border border-border p-3">
                      <span className="text-[10px] font-semibold uppercase text-muted-foreground block">Rejected / Cancelled</span>
                      <span className="text-base font-bold font-mono">{wdrSummary.rejectedCount}</span>
                    </div>
                    <div className="glass-card rounded-xl border border-border p-3">
                      <span className="text-[10px] font-semibold uppercase text-muted-foreground block">Total Requested</span>
                      <span className="text-sm font-bold font-mono truncate block">
                        {formatMultiCurrencyField(wdrSummaryByCurrency, "totalRequestedCents")}
                      </span>
                    </div>
                  </div>
                ) : null}

                {/* Withdrawal Filters */}
                <div className="glass-card rounded-xl border border-border bg-card p-3.5 space-y-2.5 animate-enter">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 min-w-[200px]">
                      <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <Input
                        value={wdrSearch}
                        onChange={(e) => {
                          setWdrSearch(e.target.value);
                          setWdrPage(1);
                        }}
                        placeholder="Search withdrawal ID, user, email, payout ref, or masked account..."
                        className="pl-9 h-9 text-xs"
                      />
                    </div>
                    <Select
                      value={wdrStatus}
                      onValueChange={(v) => {
                        setWdrStatus(v);
                        setWdrPage(1);
                      }}
                    >
                      <SelectTrigger className="w-[165px] h-9 text-xs">
                        <SelectValue placeholder="Status" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Statuses</SelectItem>
                        <SelectItem value="requested">Requested</SelectItem>
                        <SelectItem value="under_verification">Under Verification</SelectItem>
                        <SelectItem value="approved">Approved</SelectItem>
                        <SelectItem value="processing">Processing</SelectItem>
                        <SelectItem value="paid">Paid</SelectItem>
                        <SelectItem value="failed">Failed</SelectItem>
                        <SelectItem value="rejected">Rejected</SelectItem>
                        <SelectItem value="cancelled">Cancelled</SelectItem>
                      </SelectContent>
                    </Select>
                    <Select
                      value={wdrMethodFilter}
                      onValueChange={(v) => {
                        setWdrMethodFilter(v);
                        setWdrPage(1);
                      }}
                    >
                      <SelectTrigger className="w-[155px] h-9 text-xs">
                        <SelectValue placeholder="Payout Method" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Methods</SelectItem>
                        <SelectItem value="bank_transfer">Bank Transfer</SelectItem>
                        <SelectItem value="paypal">PayPal</SelectItem>
                        <SelectItem value="wise">Wise</SelectItem>
                        <SelectItem value="manual_bank">Manual Bank</SelectItem>
                      </SelectContent>
                    </Select>
                    <Select
                      value={wdrRiskFilter}
                      onValueChange={(v) => {
                        setWdrRiskFilter(v);
                        setWdrPage(1);
                      }}
                    >
                      <SelectTrigger className="w-[140px] h-9 text-xs">
                        <SelectValue placeholder="Risk Status" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Risk States</SelectItem>
                        <SelectItem value="normal">Normal</SelectItem>
                        <SelectItem value="flagged">Flagged</SelectItem>
                        <SelectItem value="under_review">Under Review</SelectItem>
                      </SelectContent>
                    </Select>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={wdrMinUsd}
                      onChange={(e) => {
                        setWdrMinUsd(e.target.value);
                        setWdrPage(1);
                      }}
                      placeholder="Min $"
                      className="h-9 w-[85px] text-xs font-mono"
                    />
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={wdrMaxUsd}
                      onChange={(e) => {
                        setWdrMaxUsd(e.target.value);
                        setWdrPage(1);
                      }}
                      placeholder="Max $"
                      className="h-9 w-[85px] text-xs font-mono"
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-9 px-2.5 text-xs gap-1"
                      onClick={() => {
                        setWdrSearch("");
                        setWdrStatus("all");
                        setWdrMethodFilter("all");
                        setWdrRiskFilter("all");
                        setWdrMinUsd("");
                        setWdrMaxUsd("");
                        setWdrPage(1);
                      }}
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Clear
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        exportRowsToCsv(
                          "referral-withdrawals",
                          withdrawals.map((w) => ({
                            id: w.id,
                            partner: w.partnerName,
                            email: w.partnerEmail || "",
                            availableBalance: ((w.availableWalletBalanceCents ?? 0) / 100).toFixed(2),
                            requestedAmount: (w.amountCents / 100).toFixed(2),
                            currency: w.currency,
                            payoutMethod: w.payoutMethodSnapshot,
                            status: w.status,
                            providerReference: w.providerReference || "",
                            requestDate: w.requestDate,
                            processingDate: w.paidAt || w.reviewedAt || w.expectedProcessingDate,
                          }))
                        )
                      }
                      className="cta-btn-outline gap-1.5 ml-auto"
                    >
                      <Download className="h-3.5 w-3.5" /> Export CSV
                    </Button>
                  </div>
                </div>

                {loading ? (
                  <TableSkeleton rows={5} cols={8} />
                ) : withdrawals.length === 0 ? (
                  <PanelEmptyState
                    title="No withdrawal requests matched"
                    description="Partner payout requests ($100–$500, 1/month) queue here for verification and settlement."
                  />
                ) : (
                  <div className="premium-card card-glow-violet rounded-xl border border-border bg-card overflow-hidden animate-enter">
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                            <th className="py-3 px-3 font-semibold whitespace-nowrap">Withdrawal ID</th>
                            <th
                              className="py-3 px-3 font-semibold cursor-pointer whitespace-nowrap"
                              onClick={() => toggleWdrSort("partnerName")}
                            >
                              <span className="inline-flex items-center gap-1">
                                User <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th className="py-3 px-3 font-semibold whitespace-nowrap">User Email</th>
                            <th className="py-3 px-3 font-semibold text-right whitespace-nowrap">Available Balance</th>
                            <th
                              className="py-3 px-3 font-semibold text-right cursor-pointer whitespace-nowrap"
                              onClick={() => toggleWdrSort("amountCents")}
                            >
                              <span className="inline-flex items-center justify-end gap-1">
                                Requested <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th className="py-3 px-3 font-semibold whitespace-nowrap">Currency</th>
                            <th className="py-3 px-3 font-semibold whitespace-nowrap">Payout Method</th>
                            <th
                              className="py-3 px-3 font-semibold cursor-pointer whitespace-nowrap"
                              onClick={() => toggleWdrSort("requestDate")}
                            >
                              <span className="inline-flex items-center gap-1">
                                Request Date <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th
                              className="py-3 px-3 font-semibold cursor-pointer whitespace-nowrap"
                              onClick={() => toggleWdrSort("status")}
                            >
                              <span className="inline-flex items-center gap-1">
                                Status <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th
                              className="py-3 px-3 font-semibold cursor-pointer whitespace-nowrap"
                              onClick={() => toggleWdrSort("expectedProcessingDate")}
                            >
                              <span className="inline-flex items-center gap-1">
                                Processing / SLA Date <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th className="py-3 px-3 font-semibold text-right whitespace-nowrap">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {withdrawals.map((w) => (
                            <tr
                              key={w.id}
                              className="border-b border-border/60 last:border-0 hover:bg-violet-500/5 transition-colors"
                            >
                              <td className="py-3 px-3 font-mono text-[11px] font-semibold whitespace-nowrap">
                                <p>{w.id}</p>
                                {w.providerReference ? (
                                  <p className="text-[10px] text-muted-foreground">Ref: {w.providerReference}</p>
                                ) : null}
                              </td>
                              <td className="py-3 px-3 font-semibold text-foreground">{w.partnerName}</td>
                              <td className="py-3 px-3 font-mono text-[11px] text-muted-foreground">{w.partnerEmail || "—"}</td>
                              <td className="py-3 px-3 font-mono tabular-nums text-right text-muted-foreground whitespace-nowrap">
                                {formatCents(w.availableWalletBalanceCents ?? 0, w.currency)}
                              </td>
                              <td className="py-3 px-3 font-mono tabular-nums text-right font-bold whitespace-nowrap">
                                {formatCents(w.amountCents, w.currency)}
                              </td>
                              <td className="py-3 px-3 font-mono">{w.currency}</td>
                              <td className="py-3 px-3 font-mono text-muted-foreground">{w.payoutMethodSnapshot}</td>
                              <td className="py-3 px-3 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                                {formatDateTime(w.requestDate)}
                              </td>
                              <td className="py-3 px-3">
                                <StatusTag status={w.status} />
                                {w.uncertainState ? (
                                  <div className="mt-1">
                                    <StatusTag status="flagged" />
                                  </div>
                                ) : null}
                              </td>
                              <td className="py-3 px-3 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                                {formatDateTime(w.paidAt || w.reviewedAt || w.expectedProcessingDate)}
                              </td>
                              <td className="py-3 px-3 text-right">
                                <div className="inline-flex flex-wrap justify-end items-center gap-1.5">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="cta-btn-outline h-7 px-2 text-xs gap-1"
                                    onClick={() => openWithdrawalInspector(w.id)}
                                  >
                                    <Eye className="h-3 w-3" /> Details
                                  </Button>
                                  {hasPerm("referral.withdrawals.process") ? (
                                    <>
                                      {w.status === "requested" ? (
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          className="cta-btn-outline h-7 px-2 text-xs"
                                          onClick={() => openModal(w, "verify")}
                                        >
                                          Verify
                                        </Button>
                                      ) : null}
                                      {w.status === "requested" || w.status === "under_verification" ? (
                                        <Button
                                          size="sm"
                                          className="cta-btn h-7 px-2 text-xs bg-emerald-500 hover:bg-emerald-600 text-white border-0"
                                          onClick={() => openModal(w, "approve")}
                                        >
                                          Approve
                                        </Button>
                                      ) : null}
                                      {w.status === "approved" ? (
                                        <Button
                                          size="sm"
                                          className="cta-btn h-7 px-2 text-xs bg-sky-500 hover:bg-sky-600 text-white border-0"
                                          onClick={() => openModal(w, "process")}
                                        >
                                          Process
                                        </Button>
                                      ) : null}
                                      {w.status === "processing" && !w.uncertainState ? (
                                        <>
                                          <Button
                                            size="sm"
                                            className="cta-btn h-7 px-2 text-xs bg-emerald-500 hover:bg-emerald-600 text-white border-0"
                                            onClick={() => openModal(w, "mark_paid")}
                                          >
                                            Mark Paid
                                          </Button>
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            className="h-7 px-2 text-xs border-amber-500/35 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10"
                                            onClick={() => openModal(w, "mark_uncertain")}
                                          >
                                            Uncertain
                                          </Button>
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            className="h-7 px-2 text-xs border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                                            onClick={() => openModal(w, "fail")}
                                          >
                                            Fail
                                          </Button>
                                        </>
                                      ) : null}
                                      {w.uncertainState ? (
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          className="h-7 px-2 text-xs border-amber-500/35 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10"
                                          onClick={() => openModal(w, "reconcile_uncertain")}
                                        >
                                          Reconcile
                                        </Button>
                                      ) : null}
                                      {w.status === "failed" && !w.uncertainState ? (
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          className="cta-btn-outline h-7 px-2 text-xs"
                                          onClick={() => openModal(w, "retry")}
                                        >
                                          Retry
                                        </Button>
                                      ) : null}
                                    </>
                                  ) : null}
                                  {hasPerm("referral.withdrawals.reject") &&
                                  (w.status === "requested" || w.status === "under_verification") ? (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="h-7 px-2 text-xs border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                                      onClick={() => openModal(w, "reject")}
                                    >
                                      Reject
                                    </Button>
                                  ) : null}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <PaginationBar
                      page={wdrPage}
                      totalPages={wdrTotalPages}
                      total={wdrTotal}
                      pageSize={15}
                      onPageChange={setWdrPage}
                    />
                  </div>
                )}
              </TabsContent>

              {/* ============================================================
                  TAB 3: PAYOUT METHODS & GATEWAY STATUS
                  ============================================================ */}
              <TabsContent value="payout-methods" className="space-y-6">
                <div className="premium-card card-glow-emerald rounded-xl border border-border bg-card p-5 space-y-4 animate-enter">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-2">
                        <CreditCard className="h-4 w-4 text-emerald-500" />
                        Payout Providers &amp; Honest Integration Readiness
                      </h3>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Secret credentials remain strictly server-side. Gateways without configured automated outbound Payout APIs operate exclusively via Verified Manual Payout Fallback.
                      </p>
                    </div>
                    {hasPerm("referral.payout_methods.manage") ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={handleTestConnectivity}
                        disabled={testingConn}
                        className="cta-btn-outline gap-1.5 whitespace-nowrap shrink-0"
                      >
                        <Wifi className="h-3.5 w-3.5" /> {testingConn ? "Testing..." : "Test Connectivity"}
                      </Button>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                    {capabilities.map((cap) => (
                      <div key={cap.providerKey} className="glass-card card-glow-sky rounded-lg border border-border p-4 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-foreground flex items-center gap-1.5">
                            <ShieldCheck className="h-3.5 w-3.5 text-sky-500 shrink-0" /> {cap.displayName}
                          </span>
                          <StatusTag
                            status={
                              cap.integrationStatus === "connected"
                                ? "active"
                                : cap.integrationStatus === "manual_fallback"
                                ? "pending"
                                : "disabled"
                            }
                          />
                        </div>
                        <div className="space-y-1 font-mono text-[11px] text-muted-foreground">
                          <p>
                            Auto Payouts: <strong>{cap.automatedPayoutsSupported ? "Operational API" : "Not Connected"}</strong>
                          </p>
                          <p>
                            Manual Fallback: <strong>{cap.manualFallbackAvailable ? "Available (Proof Required)" : "Unavailable"}</strong>
                          </p>
                          <p>
                            Currencies: <strong>{(cap.supportedCurrencies || ["USD"]).join(", ")}</strong>
                          </p>
                          <p>
                            Regions: <strong>{(cap.supportedRegions || ["Global"]).join(", ")}</strong>
                          </p>
                          <p>
                            Limits:{" "}
                            <strong>
                              {formatCents(cap.minAmountCents)} – {formatCents(cap.maxAmountCents)}
                            </strong>
                          </p>
                          <p>
                            Last Check: <strong>{cap.lastCheckedAt ? formatDateTime(cap.lastCheckedAt) : "Not checked yet"}</strong>
                          </p>
                          <p>
                            Last Success Payout:{" "}
                            <strong>{cap.lastSuccessfulPayoutAt ? formatDateTime(cap.lastSuccessfulPayoutAt) : "None recorded"}</strong>
                          </p>
                        </div>
                        <p className="text-muted-foreground">{cap.reason}</p>
                        {(cap.recentErrors || []).length > 0 ? (
                          <div className="rounded border border-rose-500/30 bg-rose-500/5 p-2 space-y-0.5 text-[10px] font-mono text-rose-600 dark:text-rose-400">
                            <p className="font-semibold">Recent Errors ({cap.recentErrors.length}):</p>
                            {cap.recentErrors.slice(0, 2).map((e: any) => (
                              <p key={e.attemptId} className="truncate">
                                • {e.withdrawalId}: {e.errorMessage}
                              </p>
                            ))}
                          </div>
                        ) : null}
                      </div>
                    ))}
                  </div>

                  {connectivityResults ? (
                    <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-xs space-y-1">
                      <p className="font-semibold flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Live Connectivity Diagnostic
                      </p>
                      {connectivityResults.map((r) => (
                        <p key={r.providerKey} className="font-mono text-[11px] text-muted-foreground">
                          {r.providerKey}: {r.status} — {r.message}
                        </p>
                      ))}
                    </div>
                  ) : null}
                </div>

                {/* Partner Payout Destinations Search */}
                <div className="glass-card rounded-xl border border-border bg-card p-3.5 flex items-center gap-2">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <Input
                      value={pmSearch}
                      onChange={(e) => setPmSearch(e.target.value)}
                      placeholder="Search partner payout methods..."
                      className="pl-9 h-9 text-xs"
                    />
                  </div>
                </div>

                {filteredMethods.length === 0 ? (
                  <PanelEmptyState
                    title="No partner payout accounts saved"
                    description="Saved partner Bank Transfer, PayPal, and Wise destinations appear masked here (never exposing raw credentials)."
                  />
                ) : (
                  <div className="premium-card card-glow-sky rounded-xl border border-border bg-card overflow-hidden animate-enter">
                    <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                        Partner Payout Destinations ({filteredMethods.length})
                      </h3>
                      <span className="text-[11px] font-mono text-muted-foreground">Masked Destinations Only</span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                            <th className="py-2.5 px-4 font-semibold">Partner</th>
                            <th className="py-2.5 px-4 font-semibold">Method Type</th>
                            <th className="py-2.5 px-4 font-semibold">Account Holder</th>
                            <th className="py-2.5 px-4 font-semibold">Country / Currency</th>
                            <th className="py-2.5 px-4 font-semibold">Masked Destination</th>
                            <th className="py-2.5 px-4 font-semibold">Verification</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredMethods.map((m) => (
                            <tr key={m.id} className="border-b border-border/60 last:border-0 hover:bg-sky-500/5 transition-colors">
                              <td className="py-2.5 px-4">
                                <p className="font-semibold">{m.partnerName}</p>
                                <p className="text-[11px] font-mono text-muted-foreground">{m.partnerEmail || m.userId}</p>
                              </td>
                              <td className="py-2.5 px-4 font-mono capitalize">{String(m.methodType).replace(/_/g, " ")}</td>
                              <td className="py-2.5 px-4">{m.accountHolderName}</td>
                              <td className="py-2.5 px-4 font-mono">
                                {m.countryCode} · {m.currency}
                              </td>
                              <td className="py-2.5 px-4 font-mono text-muted-foreground">{m.maskedDetails}</td>
                              <td className="py-2.5 px-4">
                                <StatusTag status={m.verificationStatus} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Failed Payouts & Payment Webhook Events Visibility */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="premium-card card-glow-indigo rounded-xl border border-border bg-card overflow-hidden animate-enter">
                    <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                        Payout Execution &amp; Failure Attempts ({payoutAttempts.length})
                      </h3>
                      <span className="text-[11px] font-mono text-rose-600 dark:text-rose-400">
                        {failedAttempts.length} failed/uncertain
                      </span>
                    </div>
                    {payoutAttempts.length === 0 ? (
                      <p className="p-4 text-xs text-muted-foreground">No disbursement attempts executed yet.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                              <th className="py-2.5 px-3 font-semibold">Withdrawal</th>
                              <th className="py-2.5 px-3 font-semibold">Provider</th>
                              <th className="py-2.5 px-3 font-semibold text-right">Amount</th>
                              <th className="py-2.5 px-3 font-semibold">Status</th>
                              <th className="py-2.5 px-3 font-semibold">Reference / Error</th>
                              <th className="py-2.5 px-3 font-semibold">Timestamp</th>
                            </tr>
                          </thead>
                          <tbody>
                            {payoutAttempts.map((a) => (
                              <tr key={a.id} className="border-b border-border/60 last:border-0">
                                <td className="py-2.5 px-3 font-mono">{a.withdrawalId}</td>
                                <td className="py-2.5 px-3 font-mono">
                                  {a.providerKey} ({a.mode})
                                </td>
                                <td className="py-2.5 px-3 font-mono tabular-nums text-right">
                                  {formatCents(a.amountCents, a.currency)}
                                </td>
                                <td className="py-2.5 px-3">
                                  <StatusTag status={a.status} />
                                </td>
                                <td className="py-2.5 px-3 font-mono text-muted-foreground">
                                  {a.providerTransactionId || a.errorMessage || "—"}
                                </td>
                                <td className="py-2.5 px-3 font-mono text-muted-foreground whitespace-nowrap">
                                  {formatDateTime(a.createdAt)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div className="premium-card card-glow-sky rounded-xl border border-border bg-card overflow-hidden animate-enter">
                    <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                        Verified Payment Webhook Events ({recentPaymentEvents.length})
                      </h3>
                      <span className="text-[11px] font-mono text-muted-foreground">Webhook Signature Audit</span>
                    </div>
                    {recentPaymentEvents.length === 0 ? (
                      <p className="p-4 text-xs text-muted-foreground">No subscription payment webhook events logged yet.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                              <th className="py-2.5 px-3 font-semibold">Payment ID</th>
                              <th className="py-2.5 px-3 font-semibold">Type</th>
                              <th className="py-2.5 px-3 font-semibold text-right">Net Eligible</th>
                              <th className="py-2.5 px-3 font-semibold">Verification</th>
                              <th className="py-2.5 px-3 font-semibold">Timestamp</th>
                            </tr>
                          </thead>
                          <tbody>
                            {recentPaymentEvents.map((e) => (
                              <tr key={e.id} className="border-b border-border/60 last:border-0">
                                <td className="py-2.5 px-3 font-mono">{e.paymentId}</td>
                                <td className="py-2.5 px-3 font-mono">{e.eventType}</td>
                                <td className="py-2.5 px-3 font-mono tabular-nums text-right">
                                  {formatCents(e.netEligibleCents, e.currency)}
                                </td>
                                <td className="py-2.5 px-3">
                                  <StatusTag status={e.verificationStatus} />
                                </td>
                                <td className="py-2.5 px-3 font-mono text-muted-foreground whitespace-nowrap">
                                  {formatDateTime(e.createdAt)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              </TabsContent>
            </Tabs>
          )}
        </div>

        {/* ============================================================
            15-POINT WALLET DETAILS & RECONCILIATION DRAWER
            ============================================================ */}
        <Sheet open={walletDetailLoading || Boolean(walletDetail)} onOpenChange={(o) => !o && setWalletDetail(null)}>
          <SheetContent className="sm:max-w-lg overflow-y-auto">
            <SheetHeader>
              <SheetTitle>Wallet Ledger &amp; Integrity Inspector</SheetTitle>
            </SheetHeader>
            {walletDetailLoading ? (
              <div className="py-8 text-xs text-muted-foreground">Replaying immutable ledger entries...</div>
            ) : walletDetail ? (
              <div className="space-y-4 mt-4 text-xs">
                <div className="rounded-lg border border-border p-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-foreground">{walletDetail.userProfile?.fullName}</span>
                    <StatusTag status={walletDetail.reconciliation?.matched ? "matched" : "flagged"} />
                  </div>
                  <p className="font-mono text-muted-foreground">{walletDetail.userProfile?.email}</p>
                  <p className="font-mono capitalize text-muted-foreground">
                    Sub: {walletDetail.userProfile?.subscriptionPlan} ({walletDetail.userProfile?.subscriptionStatus}) · Referral L
                    {walletDetail.account?.currentLevel ?? 1} ({walletDetail.account?.status || "unregistered"})
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2 font-mono">
                  <div className="rounded border border-border p-2.5">
                    <span className="text-[10px] text-muted-foreground block">Available</span>
                    <strong className="text-emerald-600 dark:text-emerald-400">
                      {formatCents(walletDetail.wallet?.availableCents, walletDetail.wallet?.currency)}
                    </strong>
                  </div>
                  <div className="rounded border border-border p-2.5">
                    <span className="text-[10px] text-muted-foreground block">Pending Hold</span>
                    <strong className="text-amber-600 dark:text-amber-400">
                      {formatCents(walletDetail.wallet?.pendingCents, walletDetail.wallet?.currency)}
                    </strong>
                  </div>
                  <div className="rounded border border-border p-2.5">
                    <span className="text-[10px] text-muted-foreground block">Reserved</span>
                    <strong>{formatCents(walletDetail.wallet?.reservedCents, walletDetail.wallet?.currency)}</strong>
                  </div>
                  <div className="rounded border border-border p-2.5">
                    <span className="text-[10px] text-muted-foreground block">Lifetime Earned</span>
                    <strong>{formatCents(walletDetail.wallet?.totalEarnedCents, walletDetail.wallet?.currency)}</strong>
                  </div>
                  <div className="rounded border border-border p-2.5">
                    <span className="text-[10px] text-muted-foreground block">Total Withdrawn</span>
                    <strong>{formatCents(walletDetail.wallet?.totalWithdrawnCents, walletDetail.wallet?.currency)}</strong>
                  </div>
                  <div className="rounded border border-border p-2.5">
                    <span className="text-[10px] text-muted-foreground block">Total Reversed</span>
                    <strong className="text-rose-600 dark:text-rose-400">
                      {formatCents(walletDetail.wallet?.totalReversedCents, walletDetail.wallet?.currency)}
                    </strong>
                  </div>
                </div>

                <div>
                  <h4 className="font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
                    Ledger History ({walletDetail.ledger?.length || 0})
                  </h4>
                  <div className="space-y-1.5">
                    {(walletDetail.ledger || []).map((l: any) => (
                      <div key={l.id} className="rounded border border-border p-2.5 flex justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-mono font-semibold truncate">{l.entryType} ({l.bucket})</p>
                          <p className="text-muted-foreground truncate">{l.description}</p>
                        </div>
                        <span className="font-mono shrink-0 font-semibold">
                          {l.direction === "credit" ? "+" : "-"}
                          {formatCents(l.amountCents, l.currency)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <h4 className="font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
                    Withdrawals ({walletDetail.withdrawals?.length || 0}) · Commissions ({walletDetail.commissions?.length || 0})
                  </h4>
                  {(walletDetail.withdrawals || []).map((wd: any) => (
                    <div key={wd.id} className="rounded border border-border p-2 flex justify-between gap-2 mb-1 font-mono">
                      <span>{wd.id}</span>
                      <div className="flex items-center gap-2">
                        <span>{formatCents(wd.amountCents, wd.currency)}</span>
                        <StatusTag status={wd.status} />
                      </div>
                    </div>
                  ))}
                </div>

                {(walletDetail.riskAlerts || []).length > 0 ? (
                  <div>
                    <h4 className="font-bold uppercase tracking-wider text-rose-600 mb-1.5">
                      Risk Flags ({walletDetail.riskAlerts.length})
                    </h4>
                    {walletDetail.riskAlerts.map((r: any) => (
                      <div key={r.id} className="rounded border border-rose-500/30 bg-rose-500/5 p-2 mb-1">
                        <p className="font-semibold">{r.category}</p>
                        <p className="text-muted-foreground">{r.description}</p>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </SheetContent>
        </Sheet>

        {/* Wallet Adjustment Dialog */}
        <Dialog open={Boolean(adjustTarget)} onOpenChange={(o) => !o && setAdjustTarget(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Authorized Ledger Adjustment</DialogTitle>
              <DialogDescription>
                Appends an immutable entry for {adjustTarget?.partnerName || adjustTarget?.userId}.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold block mb-1">Bucket</label>
                  <Select value={adjBucket} onValueChange={(v) => setAdjBucket(v as "available" | "pending")}>
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="available">Available</SelectItem>
                      <SelectItem value="pending">Pending</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="font-semibold block mb-1">Direction</label>
                  <Select value={adjDirection} onValueChange={(v) => setAdjDirection(v as "credit" | "debit")}>
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="credit">Credit (+)</SelectItem>
                      <SelectItem value="debit">Debit (-)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div>
                <label className="font-semibold block mb-1">Amount ({adjustTarget?.currency || "USD"})</label>
                <Input
                  type="number"
                  step="0.01"
                  min="0.01"
                  placeholder="25.00"
                  value={adjAmountUsd}
                  onChange={(e) => setAdjAmountUsd(e.target.value)}
                  className="h-9 font-mono text-xs"
                />
              </div>
              <div>
                <label className="font-semibold block mb-1">Mandatory Audit Reason *</label>
                <Textarea rows={3} value={adjReason} onChange={(e) => setAdjReason(e.target.value)} className="text-xs" />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" className="cta-btn-outline" onClick={() => setAdjustTarget(null)} disabled={busy}>
                Cancel
              </Button>
              <Button
                className="cta-btn bg-sky-500 hover:bg-sky-600 text-white border-0"
                onClick={handleAdjust}
                disabled={busy || !adjReason.trim() || Number(adjAmountUsd) <= 0}
              >
                {busy ? "Posting..." : "Post Ledger Entry"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Withdrawal Review Modal */}
        <Dialog open={Boolean(reviewModal)} onOpenChange={(o) => !o && setReviewModal(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="capitalize">
                {reviewModal?.action.replace(/_/g, " ")} Withdrawal ·{" "}
                {formatCents(reviewModal?.w?.amountCents, reviewModal?.w?.currency)}
              </DialogTitle>
              <DialogDescription>
                Partner: {reviewModal?.w?.partnerName} ({reviewModal?.w?.payoutMethodSnapshot})
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2 text-xs">
              {reviewModal?.action === "reconcile_uncertain" ? (
                <div>
                  <label className="font-semibold block mb-1">Reconciliation Outcome *</label>
                  <Select value={reconcileOutcome} onValueChange={(v) => setReconcileOutcome(v as "succeeded" | "failed")}>
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="succeeded">Verified Paid (Commit Withdrawal Debit)</SelectItem>
                      <SelectItem value="failed">Confirmed Failed (Unlock Retry)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              ) : null}
              {needsProofAndRef ? (
                <>
                  <div>
                    <label className="font-semibold block mb-1">External Payout Reference *</label>
                    <Input
                      value={payoutReference}
                      onChange={(e) => setPayoutReference(e.target.value)}
                      placeholder="e.g., WIRE-2026-88412"
                      className="h-9 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="font-semibold block mb-1">Settlement Proof / Evidence *</label>
                    <Input
                      value={proofEvidence}
                      onChange={(e) => setProofEvidence(e.target.value)}
                      placeholder="Confirmation batch reference or receipt URL"
                      className="h-9 text-xs"
                    />
                  </div>
                </>
              ) : null}
              <div>
                <label className="font-semibold block mb-1">
                  {needsReason ? "Mandatory Audit Reason *" : "Audit Note (Optional)"}
                </label>
                <Textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className="text-xs" />
              </div>
              {isFinancialCommit ? (
                <label className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmExecutionAck}
                    onChange={(e) => setConfirmExecutionAck(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span className="text-amber-700 dark:text-amber-300">
                    I confirm this financial ledger transition is verified and irreversible once committed.
                  </span>
                </label>
              ) : null}
            </div>
            <DialogFooter>
              <Button variant="outline" className="cta-btn-outline" onClick={() => setReviewModal(null)} disabled={busy}>
                Cancel
              </Button>
              <Button
                className="cta-btn bg-gradient-to-r from-sky-500 to-blue-600 text-white border-0"
                onClick={handleSubmitReview}
                disabled={
                  busy ||
                  (needsReason && !reason.trim()) ||
                  (needsProofAndRef && (!payoutReference.trim() || !proofEvidence.trim())) ||
                  (isFinancialCommit && !confirmExecutionAck)
                }
              >
                {busy ? "Processing..." : "Confirm Transition"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Withdrawal Full Inspector & Internal Notes Drawer */}
        <Sheet open={wdrDetailLoading || Boolean(wdrDetail)} onOpenChange={(o) => !o && setWdrDetail(null)}>
          <SheetContent className="sm:max-w-lg overflow-y-auto">
            <SheetHeader>
              <SheetTitle>Withdrawal Request Details</SheetTitle>
            </SheetHeader>
            {wdrDetailLoading ? (
              <div className="py-8 text-xs text-muted-foreground">Loading withdrawal audit trail &amp; validation checks...</div>
            ) : wdrDetail?.withdrawal ? (
              (() => {
                const w = wdrDetail.withdrawal;
                return (
                  <div className="space-y-4 mt-4 text-xs">
                    <div className="rounded-lg border border-border p-3 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-sm">{formatCents(w.amountCents, w.currency)}</span>
                        <StatusTag status={w.status} />
                      </div>
                      <p className="font-semibold">{w.partnerName} ({w.partnerEmail})</p>
                      <p className="font-mono text-muted-foreground">ID: {w.id} · Month Quota: {w.calendarMonthKey} ({w.platformTimezone})</p>
                      <p className="font-mono text-muted-foreground">Method: {w.payoutMethodSnapshot}</p>
                      <p className="font-mono text-muted-foreground">SLA Target: {formatDateTime(w.expectedProcessingDate)}</p>
                      {w.providerReference ? <p className="font-mono">Payout Ref: {w.providerReference}</p> : null}
                      {w.proofEvidence ? <p className="font-mono">Proof: {w.proofEvidence}</p> : null}
                      {w.rejectionReason ? <p className="text-rose-600">Rejection Reason: {w.rejectionReason}</p> : null}
                      {w.failureReason ? <p className="text-rose-600">Failure Reason: {w.failureReason}</p> : null}
                    </div>

                    <div className="rounded-lg border border-border p-3 space-y-1">
                      <h4 className="font-bold uppercase tracking-wider text-muted-foreground text-[10px]">
                        Policy Validation &amp; Risk Checks
                      </h4>
                      {(w.validationResults || []).map((v: string, idx: number) => (
                        <p key={idx} className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                          ✓ {v}
                        </p>
                      ))}
                      {(w.riskCheckSummary || []).map((r: string, idx: number) => (
                        <p key={idx} className="font-mono text-[11px] text-muted-foreground flex items-center gap-1">
                          <AlertTriangle className="h-3 w-3 text-amber-500 shrink-0" /> {r}
                        </p>
                      ))}
                    </div>

                    {hasPerm("referral.withdrawals.process") ? (
                      <div className="rounded-lg border border-border p-3 space-y-2">
                        <h4 className="font-bold uppercase tracking-wider text-muted-foreground text-[10px] flex items-center gap-1">
                          <MessageSquarePlus className="h-3.5 w-3.5" /> Add Internal Note
                        </h4>
                        <Textarea
                          rows={2}
                          value={newInternalNote}
                          onChange={(e) => setNewInternalNote(e.target.value)}
                          placeholder="Add verification or finance internal note (appended to audit log)..."
                          className="text-xs"
                        />
                        <div className="flex justify-end">
                          <Button
                            size="sm"
                            variant="outline"
                            className="cta-btn-outline h-7 px-2.5 text-xs"
                            disabled={busy || !newInternalNote.trim()}
                            onClick={handleAddInternalNote}
                          >
                            Save Note
                          </Button>
                        </div>
                      </div>
                    ) : null}

                    {(w.internalNotes || []).length > 0 ? (
                      <div className="space-y-1.5">
                        <h4 className="font-bold uppercase tracking-wider text-muted-foreground">Internal Notes</h4>
                        {w.internalNotes.map((n: any) => (
                          <div key={n.id} className="rounded border border-border p-2.5 space-y-0.5">
                            <p>{n.note}</p>
                            <p className="font-mono text-[10px] text-muted-foreground">
                              {n.actorEmail || n.actorId} · {formatDateTime(n.createdAt)}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    <div className="space-y-1.5">
                      <h4 className="font-bold uppercase tracking-wider text-muted-foreground">Status Timeline</h4>
                      {(w.timeline || []).map((t: any, i: number) => (
                        <div key={i} className="rounded border border-border p-2.5 flex justify-between gap-2">
                          <div>
                            <p className="font-mono font-semibold uppercase">{String(t.status).replace(/_/g, " ")}</p>
                            <p className="text-muted-foreground">{t.note}</p>
                          </div>
                          <span className="font-mono text-[10px] text-muted-foreground shrink-0">
                            {formatDateTime(t.timestamp)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()
            ) : null}
          </SheetContent>
        </Sheet>
      </PanelLayout>
    </AdminGuard>
  );
};

export default AdminWalletsAndWithdrawalsPage;

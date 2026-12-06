import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  Download,
  Edit2,
  Eye,
  FilterX,
  Globe,
  Landmark,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  TrendingUp,
  Wallet,
  XCircle,
} from "lucide-react";
import UserPanelGate from "@/components/UserPanelGate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useToast } from "@/hooks/use-toast";
import {
  PanelEmptyState,
  PanelErrorState,
  PanelLoadingState,
  StatusTag,
} from "@/components/referrals/ReferralUi";
import {
  exportRowsToCsv,
  formatCents,
  formatDateOnly,
  formatDateTime,
  referralFetch,
} from "@/lib/referralApi";
import { useActiveBusiness } from "@/hooks/useActiveBusiness";
import {
  SUPPORTED_PAYOUT_COUNTRIES,
  detectCountryCodeFromBusiness,
  getCountryDisplayName,
  getPayoutMethodDisplayLabel,
  getPayoutMethodsForCountry,
  normalizePayoutCountryCode,
} from "@/lib/countryPayoutMethods";

function makeIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `wdr_ui_${crypto.randomUUID()}`;
  }
  return `wdr_ui_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

const PLAN_LABELS: Record<string, string> = {
  free: "Free",
  monthly: "Monthly",
  yearly: "Yearly",
  lifetime: "Lifetime",
};

export const UserWalletAndWithdrawalsPage: React.FC = () => {
  const { toast } = useToast();
  const { active: activeBusiness } = useActiveBusiness();

  const [statusState, setStatusState] = useState<string>("active");
  const [accountMeta, setAccountMeta] = useState<any>(null);
  const [subscription, setSubscription] = useState<any>(null);
  const [latestApp, setLatestApp] = useState<any>(null);
  const [wallet, setWallet] = useState<any>(null);
  const [ledger, setLedger] = useState<any[]>([]);
  const [withdrawals, setWithdrawals] = useState<any[]>([]);
  const [withdrawalSummary, setWithdrawalSummary] = useState<any>(null);
  const [limits, setLimits] = useState<any>(null);
  const [monthlyQuota, setMonthlyQuota] = useState<{
    used: number;
    max: number;
    remaining: number;
    calendarMonthKey: string;
    timezone: string;
  } | null>(null);
  const [methods, setMethods] = useState<any[]>([]);
  const [registeredCountryCode, setRegisteredCountryCode] = useState<string>("US");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; isAuth?: boolean; isPermission?: boolean } | null>(null);

  // Withdrawal form
  const [amountUsd, setAmountUsd] = useState("100.00");
  const [payoutMethodId, setPayoutMethodId] = useState("");
  const [userNotes, setUserNotes] = useState("");
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => makeIdempotencyKey());
  const [submitting, setSubmitting] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  // History filters
  const [wSearch, setWSearch] = useState("");
  const [wStatus, setWStatus] = useState("all");

  // Ledger filters & pagination
  const [lSearch, setLSearch] = useState("");
  const [lBucket, setLBucket] = useState("all");
  const [lPage, setLPage] = useState(1);
  const lPageSize = 15;

  // Withdrawal Detail Drawer
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailData, setDetailData] = useState<any | null>(null);

  // Add / Edit payout method dialog
  const [pmDialogOpen, setPmDialogOpen] = useState(false);
  const [editingMethod, setEditingMethod] = useState<any | null>(null);
  const [methodType, setMethodType] = useState("bank_transfer");
  const [accountHolderName, setAccountHolderName] = useState("");
  const [countryCode, setCountryCode] = useState("US");
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [savingPm, setSavingPm] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [walRes, wRes, pmRes] = await Promise.all([
        referralFetch("/api/referrals/wallet"),
        referralFetch("/api/referrals/withdrawals"),
        referralFetch("/api/referrals/payout-methods"),
      ]);
      setStatusState(walRes.statusState || (walRes.approved ? "active" : "not_applied"));
      setAccountMeta(walRes.account || null);
      setSubscription(walRes.subscription || null);
      setLatestApp(walRes.latestApplication || null);
      setWallet(walRes.wallet || null);
      setLedger(walRes.ledger || []);
      setMonthlyQuota(walRes.monthlyQuota || wRes.monthlyQuota || null);
      setWithdrawals(wRes.withdrawals || []);
      setWithdrawalSummary(wRes.summary || null);
      setLimits(wRes.limits || walRes.limits || null);

      const serverCountry = walRes.registeredCountryCode
        ? normalizePayoutCountryCode(walRes.registeredCountryCode)
        : "";
      const clientBizCountry = activeBusiness
        ? detectCountryCodeFromBusiness({
            address: activeBusiness.business_address,
            currency: activeBusiness.currency || activeBusiness.base_currency,
          })
        : "US";
      const resolvedCountry =
        serverCountry && (serverCountry !== "US" || clientBizCountry === "US")
          ? serverCountry
          : clientBizCountry;
      setRegisteredCountryCode(resolvedCountry);

      const pmList = pmRes.payoutMethods || [];
      setMethods(pmList);
      if (pmList.length > 0) {
        const def = pmList.find((m: any) => m.isDefault) || pmList[0];
        setPayoutMethodId((prev) =>
          prev && pmList.some((m: any) => m.id === prev) ? prev : def.id
        );
      } else {
        setPayoutMethodId("");
      }
    } catch (e: any) {
      const msg = e?.message || "Failed to load wallet and withdrawal data";
      const isAuth =
        msg.toLowerCase().includes("sign in") ||
        msg.toLowerCase().includes("session") ||
        msg.toLowerCase().includes("401") ||
        msg.toLowerCase().includes("authentication");
      const isPermission =
        msg.toLowerCase().includes("permission") || msg.toLowerCase().includes("403");
      setError({ message: msg, isAuth, isPermission });
    } finally {
      setLoading(false);
    }
  }, [activeBusiness]);

  useEffect(() => {
    load();
  }, [load]);

  const currency = (wallet?.currency || limits?.currency || "USD").toUpperCase();
  const minCents = limits?.minAmountCents ?? 10000;
  const maxCents = limits?.maxAmountCents ?? 50000;
  const minUsd = minCents / 100;
  const maxUsd = maxCents / 100;
  const maxPerMonth = monthlyQuota?.max ?? limits?.maxRequestsPerCalendarMonth ?? 1;
  const monthlyUsedCount = monthlyQuota?.used ?? 0;
  const remainingMonthlyRequests = monthlyQuota?.remaining ?? Math.max(0, maxPerMonth - monthlyUsedCount);

  const isSuspended = statusState === "suspended";
  const isApprovedActive = statusState === "active";
  const canViewWallet = isApprovedActive || isSuspended;
  const isRiskRestricted = accountMeta?.riskStatus === "restricted";
  const isPaidSubActive = subscription ? Boolean(subscription.isPaidEligible && subscription.plan !== "free") : true;
  const availableCents = Number(wallet?.availableCents ?? 0);
  const maxEligibleCents = Math.max(0, Math.min(maxCents, availableCents));
  const parsedAmountCents = useMemo(() => {
    const num = Number(amountUsd);
    if (!Number.isFinite(num) || num <= 0) return 0;
    return Math.round(num * 100);
  }, [amountUsd]);

  const amountInRange = parsedAmountCents >= minCents && parsedAmountCents <= maxCents;
  const hasSufficientAvailable = parsedAmountCents > 0 && availableCents >= parsedAmountCents;
  const canSubmitWithdrawal =
    isApprovedActive &&
    !isRiskRestricted &&
    isPaidSubActive &&
    remainingMonthlyRequests > 0 &&
    Boolean(payoutMethodId) &&
    amountInRange &&
    hasSufficientAvailable &&
    !submitting;

  const rotateDraftKey = () => setIdempotencyKey(makeIdempotencyKey());

  const handleSubmitWithdrawal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isApprovedActive) return;
    if (isRiskRestricted) {
      toast({
        title: "Withdrawals temporarily restricted",
        description: "Your referral account has an active risk restriction under review.",
        variant: "destructive",
      });
      return;
    }
    if (!isPaidSubActive) {
      toast({
        title: "Active paid subscription required",
        description: "Maintain an active Monthly, Yearly, or Lifetime subscription to request withdrawals.",
        variant: "destructive",
      });
      return;
    }
    if (!amountInRange) {
      toast({
        title: "Invalid withdrawal amount",
        description: `Amount must be between ${formatCents(minCents, currency)} and ${formatCents(maxCents, currency)}.`,
        variant: "destructive",
      });
      return;
    }
    if (!hasSufficientAvailable) {
      toast({
        title: "Insufficient available balance",
        description: `Available balance is ${formatCents(availableCents, currency)}.`,
        variant: "destructive",
      });
      return;
    }
    if (!payoutMethodId) {
      toast({
        title: "Payout method required",
        description: "Add or select a verified payout method first.",
        variant: "destructive",
      });
      return;
    }

    setSubmitting(true);
    try {
      await referralFetch("/api/referrals/withdrawals", {
        method: "POST",
        body: JSON.stringify({
          amount: amountUsd,
          payoutMethodId,
          userNotes: userNotes.trim() || undefined,
          idempotencyKey,
        }),
      });
      toast({
        title: "Withdrawal requested",
        description: `Funds reserved cleanly. Target processing SLA: ${limits?.processingTargetWorkingDays ?? 3} working days.`,
      });
      setUserNotes("");
      rotateDraftKey();
      await load();
    } catch (err: any) {
      toast({ title: "Withdrawal request rejected", description: err?.message, variant: "destructive" });
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelWithdrawal = async (id: string) => {
    setCancellingId(id);
    try {
      await referralFetch(`/api/referrals/withdrawals/${id}/cancel`, { method: "POST" });
      toast({
        title: "Withdrawal cancelled",
        description: "Reserved balance has been returned to Available funds.",
      });
      await load();
      if (detailOpen && detailData?.withdrawal?.id === id) {
        await openWithdrawalDetail(id);
      }
    } catch (err: any) {
      toast({ title: "Cancellation failed", description: err?.message, variant: "destructive" });
    } finally {
      setCancellingId(null);
    }
  };

  const openWithdrawalDetail = async (id: string) => {
    setDetailOpen(true);
    setDetailLoading(true);
    setDetailError(null);
    try {
      const res = await referralFetch(`/api/referrals/withdrawals/${id}`);
      setDetailData(res);
    } catch (err: any) {
      setDetailError(err?.message || "Failed to load withdrawal details");
    } finally {
      setDetailLoading(false);
    }
  };

  const countryMethodOptions = useMemo(
    () => getPayoutMethodsForCountry(countryCode),
    [countryCode]
  );

  const selectedMethodOption = useMemo(
    () =>
      countryMethodOptions.find((o) => o.methodType === methodType) ||
      countryMethodOptions[0],
    [countryMethodOptions, methodType]
  );

  const handleDialogCountryChange = (nextCountry: string) => {
    const norm = normalizePayoutCountryCode(nextCountry);
    setCountryCode(norm);
    const nextOptions = getPayoutMethodsForCountry(norm);
    if (!nextOptions.some((o) => o.methodType === methodType)) {
      setMethodType(nextOptions[0]?.methodType || "bank_transfer");
      setFieldValues({});
    }
  };

  const openAddPm = () => {
    if (!isApprovedActive) return;
    const defaultCountry = registeredCountryCode || "US";
    const options = getPayoutMethodsForCountry(defaultCountry);
    setEditingMethod(null);
    setCountryCode(defaultCountry);
    setMethodType(options[0]?.methodType || "bank_transfer");
    setAccountHolderName("");
    setFieldValues({});
    setPmDialogOpen(true);
  };

  const openEditPm = (m: any) => {
    if (!isApprovedActive) return;
    const normCountry = normalizePayoutCountryCode(m.countryCode || registeredCountryCode || "US");
    setEditingMethod(m);
    setCountryCode(normCountry);
    setMethodType(m.methodType || "bank_transfer");
    setAccountHolderName(m.accountHolderName || "");
    setFieldValues(
      m.detailsSummary?.bankName ? { bankName: String(m.detailsSummary.bankName) } : {}
    );
    setPmDialogOpen(true);
  };

  const handleSavePm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountHolderName.trim() || !isApprovedActive) return;
    setSavingPm(true);
    try {
      const details: Record<string, string> = {};
      for (const field of selectedMethodOption?.fields || []) {
        const val = String(fieldValues[field.key] || "").trim();
        if (val) details[field.key] = val;
      }

      const methodCurrency =
        selectedMethodOption?.defaultCurrency || currency || "USD";

      if (editingMethod) {
        await referralFetch(`/api/referrals/payout-methods/${editingMethod.id}`, {
          method: "PUT",
          body: JSON.stringify({
            methodType,
            accountHolderName: accountHolderName.trim(),
            countryCode: countryCode.trim().toUpperCase() || "US",
            currency: methodCurrency,
            details,
          }),
        });
        toast({ title: "Payout method updated" });
      } else {
        await referralFetch("/api/referrals/payout-methods", {
          method: "POST",
          body: JSON.stringify({
            methodType,
            accountHolderName: accountHolderName.trim(),
            countryCode: countryCode.trim().toUpperCase() || "US",
            currency: methodCurrency,
            details,
            isDefault: methods.length === 0,
          }),
        });
        toast({ title: "Payout method saved (masked)" });
      }
      setPmDialogOpen(false);
      await load();
    } catch (err: any) {
      toast({ title: "Failed to save payout method", description: err?.message, variant: "destructive" });
    } finally {
      setSavingPm(false);
    }
  };

  const handleSetDefault = async (id: string) => {
    if (!isApprovedActive) return;
    try {
      await referralFetch(`/api/referrals/payout-methods/${id}/default`, { method: "PATCH" });
      toast({ title: "Default payout method updated" });
      await load();
    } catch (err: any) {
      toast({ title: "Action failed", description: err?.message, variant: "destructive" });
    }
  };

  const handleDeletePm = async (id: string) => {
    if (!isApprovedActive) return;
    try {
      await referralFetch(`/api/referrals/payout-methods/${id}`, { method: "DELETE" });
      toast({ title: "Payout method removed" });
      await load();
    } catch (err: any) {
      toast({ title: "Cannot remove payout method", description: err?.message, variant: "destructive" });
    }
  };

  const filteredWithdrawals = useMemo(() => {
    const q = wSearch.trim().toLowerCase();
    return withdrawals.filter((w) => {
      if (wStatus !== "all" && w.status !== wStatus) return false;
      if (!q) return true;
      return (
        String(w.id || "").toLowerCase().includes(q) ||
        String(w.payoutMethodSnapshot || "").toLowerCase().includes(q) ||
        String(w.providerReference || "").toLowerCase().includes(q) ||
        String(w.calendarMonthKey || "").toLowerCase().includes(q) ||
        String(w.userNotes || "").toLowerCase().includes(q)
      );
    });
  }, [withdrawals, wSearch, wStatus]);

  const filteredLedger = useMemo(() => {
    const q = lSearch.trim().toLowerCase();
    return ledger.filter((l) => {
      if (lBucket !== "all" && l.bucket !== lBucket) return false;
      if (!q) return true;
      return (
        String(l.entryType || "").toLowerCase().includes(q) ||
        String(l.referenceId || "").toLowerCase().includes(q) ||
        String(l.description || "").toLowerCase().includes(q) ||
        String(l.bucket || "").toLowerCase().includes(q)
      );
    });
  }, [ledger, lSearch, lBucket]);

  const lTotalPages = Math.max(1, Math.ceil(filteredLedger.length / lPageSize));
  const safeLPage = Math.min(lTotalPages, Math.max(1, lPage));
  const pagedLedger = useMemo(
    () => filteredLedger.slice((safeLPage - 1) * lPageSize, safeLPage * lPageSize),
    [filteredLedger, safeLPage]
  );

  const addPmRequiresDetails = !editingMethod;
  const pmValid =
    Boolean(accountHolderName.trim()) &&
    (!addPmRequiresDetails ||
      (selectedMethodOption?.fields || [])
        .filter((f) => f.required)
        .every((f) => Boolean(String(fieldValues[f.key] || "").trim())));

  return (
    <UserPanelGate pageTitle="Wallet & Withdrawals" module="referrals">
      <div className="space-y-6">
        {/* Page Header */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-border animate-enter">
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
              Wallet &amp; Withdrawals
            </h1>
            <p className="text-xs sm:text-sm text-muted-foreground mt-1 max-w-3xl">
              Monitor Available, Pending, and Reserved wallet balances, submit {formatCents(minCents, currency)}–{formatCents(maxCents, currency)} monthly withdrawal requests, manage masked payout accounts, and audit your immutable ledger.
            </p>
            {!loading && !error && accountMeta ? (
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
                {monthlyQuota ? (
                  <>
                    <span>·</span>
                    <span className="font-mono">
                      Window {monthlyQuota.calendarMonthKey} ({monthlyQuota.timezone})
                    </span>
                  </>
                ) : null}
                <span>·</span>
                <span className="font-mono">{currency}</span>
              </div>
            ) : null}
          </div>

          <div className="mobile-cta-row sm:flex-wrap shrink-0">
            {canViewWallet ? (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    exportRowsToCsv(
                      "my-referral-withdrawals",
                      filteredWithdrawals.map((w) => ({
                        requestId: w.id,
                        amount: (w.amountCents / 100).toFixed(2),
                        currency: w.currency,
                        status: w.status,
                        calendarMonth: w.calendarMonthKey,
                        timezone: w.platformTimezone,
                        payoutMethod: w.payoutMethodSnapshot,
                        requestDate: w.requestDate,
                        expectedProcessingDate: w.expectedProcessingDate,
                        paidAt: w.paidAt || "",
                        providerReference: w.providerReference || "",
                        reason: w.rejectionReason || w.failureReason || "",
                      }))
                    )
                  }
                  disabled={filteredWithdrawals.length === 0}
                  className="cta-btn-outline h-8 sm:h-9 px-2.5 sm:px-3 text-[11px] sm:text-xs gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5" /> Export Withdrawals
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    exportRowsToCsv(
                      "my-referral-ledger",
                      filteredLedger.map((l) => ({
                        timestamp: l.createdAt,
                        entryType: l.entryType,
                        bucket: l.bucket,
                        direction: l.direction,
                        amount: (l.amountCents / 100).toFixed(2),
                        currency: l.currency,
                        referenceId: l.referenceId,
                        description: l.description,
                      }))
                    )
                  }
                  disabled={filteredLedger.length === 0}
                  className="cta-btn-outline h-8 sm:h-9 px-2.5 sm:px-3 text-[11px] sm:text-xs gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5" /> Export Ledger
                </Button>
              </>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              onClick={load}
              disabled={loading}
              className="cta-btn-outline h-8 sm:h-9 px-2.5 sm:px-3 text-[11px] sm:text-xs gap-1.5 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
            </Button>
          </div>
        </div>

        {/* Loading / Auth / Error / Access Gates */}
        {loading ? (
          <PanelLoadingState label="Recomputing wallet balances and payout eligibility..." />
        ) : error ? (
          error.isAuth ? (
            <div className="group glass-card card-glow-amber animate-enter rounded-2xl border-amber-500/30 bg-amber-500/5 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="h-10 w-10 rounded-xl bg-amber-500/10 text-amber-500 border border-amber-500/20 flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3">
                  <Lock className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-foreground">Session Expired or Sign-In Required</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Please sign in to inspect your referral wallet, payout accounts, and withdrawal requests.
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
            <div className="group glass-card card-glow-rose animate-enter rounded-2xl border-destructive/40 bg-destructive/5 p-6 flex items-start gap-3">
              <div className="h-10 w-10 rounded-xl bg-destructive/10 text-destructive border border-destructive/20 flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3">
                <ShieldAlert className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-semibold text-foreground">Permission Denied</p>
                <p className="text-xs text-muted-foreground mt-1">{error.message}</p>
              </div>
            </div>
          ) : (
            <PanelErrorState message={error.message} onRetry={load} />
          )
        ) : !canViewWallet ? (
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
                        ? "Paid Subscription Required for Referral Wallet"
                        : "Referral Account Required"}
                    </h2>
                    <StatusTag status={statusState} />
                  </div>
                  <p className="text-xs sm:text-sm text-muted-foreground max-w-2xl">
                    {statusState === "pending"
                      ? "Your referral program application is awaiting admin approval. Your referral wallet, payout methods, and withdrawal tools unlock automatically once approved."
                      : statusState === "rejected"
                      ? latestApp?.rejectionReason
                        ? `Your application was not approved (${latestApp.rejectionReason}). Visit the Referral Program page to inspect your status and reapplication rules.`
                        : "Your referral application was not approved. Visit the Referral Program page to review status and reapplication rules."
                      : statusState === "ineligible"
                      ? "An active Monthly, Yearly, or Lifetime GeFlow AI subscription is required before applying for the referral program and accessing payout tools."
                      : "Apply and receive approval for your referral partner account to manage payout methods and request monthly withdrawals."}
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
            {/* Suspended Account Read-Only Banner */}
            {isSuspended ? (
              <div className="group glass-card card-glow-rose animate-enter rounded-2xl border-rose-500/40 bg-rose-500/[0.05] p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="h-10 w-10 rounded-xl bg-rose-500/10 text-rose-500 border border-rose-500/20 flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3">
                    <ShieldAlert className="h-5 w-5" />
                  </div>
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-bold text-foreground">
                        Referral Account Suspended — Read-Only Wallet &amp; Ledger View
                      </p>
                      <StatusTag status="suspended" />
                    </div>
                    <p className="text-xs text-muted-foreground max-w-2xl">
                      New withdrawal submissions and payout method modifications are paused while your account is suspended.
                      {accountMeta?.suspensionReason ? (
                        <span className="text-foreground font-medium">
                          {" "}
                          Reason: {accountMeta.suspensionReason}.
                        </span>
                      ) : null}{" "}
                      Your existing wallet balances, historical withdrawal records, and ledger remain auditable below.
                    </p>
                  </div>
                </div>
                <Button asChild variant="outline" size="sm" className="cta-btn-outline shrink-0">
                  <Link to="/dashboard/referrals/program">View Account Status</Link>
                </Button>
              </div>
            ) : null}

            {/* 5 Wallet Summary KPI Cards */}
            <div className="stories-slider-lg-2col lg:grid-cols-5 gap-2.5 sm:gap-3.5 min-w-0">
              <div className="group glass-card card-glow-emerald animate-enter stagger-1 rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-muted-foreground truncate">
                    Available Balance
                  </span>
                  <span className="h-7 w-7 sm:h-8 sm:w-8 rounded-xl border border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3">
                    <Wallet className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  </span>
                </div>
                <span className="text-lg sm:text-xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {formatCents(wallet?.availableCents, currency)}
                </span>
                <span className="text-[11px] sm:text-xs text-muted-foreground truncate">Ready to withdraw</span>
              </div>

              <div className="group glass-card card-glow-amber animate-enter stagger-2 rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-muted-foreground truncate">
                    Pending Balance
                  </span>
                  <span className="h-7 w-7 sm:h-8 sm:w-8 rounded-xl border border-amber-500/20 bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3">
                    <Clock className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  </span>
                </div>
                <span className="text-lg sm:text-xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                  {formatCents(wallet?.pendingCents, currency)}
                </span>
                <span className="text-[11px] sm:text-xs text-muted-foreground truncate">In holding period</span>
              </div>

              <div className="group glass-card card-glow-indigo animate-enter stagger-3 rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-muted-foreground truncate">
                    Reserved Balance
                  </span>
                  <span className="h-7 w-7 sm:h-8 sm:w-8 rounded-xl border border-indigo-500/20 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3">
                    <Lock className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  </span>
                </div>
                <span className="text-lg sm:text-xl font-bold font-mono tabular-nums text-foreground">
                  {formatCents(wallet?.reservedCents, currency)}
                </span>
                <span className="text-[11px] sm:text-xs text-muted-foreground truncate">Locked in open payouts</span>
              </div>

              <div className="group glass-card card-glow-sky animate-enter stagger-4 rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-muted-foreground truncate">
                    Lifetime Earned
                  </span>
                  <span className="h-7 w-7 sm:h-8 sm:w-8 rounded-xl border border-sky-500/20 bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3">
                    <TrendingUp className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  </span>
                </div>
                <span className="text-lg sm:text-xl font-bold font-mono tabular-nums text-foreground">
                  {formatCents(wallet?.totalEarnedCents, currency)}
                </span>
                <span className="text-[11px] sm:text-xs text-muted-foreground truncate">Gross released credits</span>
              </div>

              <div className="group glass-card card-glow-violet animate-enter stagger-5 rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-muted-foreground truncate">
                    Total Withdrawn
                  </span>
                  <span className="h-7 w-7 sm:h-8 sm:w-8 rounded-xl border border-violet-500/20 bg-violet-500/10 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3">
                    <CheckCircle2 className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  </span>
                </div>
                <span className="text-lg sm:text-xl font-bold font-mono tabular-nums text-foreground">
                  {formatCents(wallet?.totalWithdrawnCents, currency)}
                </span>
                <span className="text-[11px] sm:text-xs text-muted-foreground truncate">
                  {withdrawalSummary ? `${withdrawalSummary.paidRequests} settled payouts` : "Completed disbursements"}
                </span>
              </div>
            </div>

            {/* Withdrawal Request Form Card */}
            <form
              onSubmit={handleSubmitWithdrawal}
              className="group premium-card card-glow-emerald animate-enter stagger-2 rounded-2xl p-3.5 sm:p-5 space-y-3.5 sm:space-y-4"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
                <div className="flex items-start gap-2.5 sm:gap-3 min-w-0">
                  <div className="h-8 w-8 sm:h-9 sm:w-9 rounded-xl border border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3">
                    <CalendarClock className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                      Request Monthly Withdrawal
                    </h3>
                    <p className="text-[11px] sm:text-xs text-muted-foreground mt-0.5 leading-relaxed">
                      Window: {formatCents(minCents, currency)} – {formatCents(maxCents, currency)} · Target SLA:{" "}
                      {limits?.processingTargetWorkingDays ?? 3} working days · Available:{" "}
                      <span className="font-mono font-semibold text-foreground">
                        {formatCents(availableCents, currency)}
                      </span>
                    </p>
                  </div>
                </div>
                <span
                  className={`inline-flex items-center self-start sm:self-auto px-2.5 py-1 rounded-md border text-[10px] sm:text-[11px] font-mono font-semibold shrink-0 ${
                    remainingMonthlyRequests > 0
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                  }`}
                >
                  {remainingMonthlyRequests} of {maxPerMonth} monthly request remaining
                  {monthlyQuota?.calendarMonthKey ? ` (${monthlyQuota.calendarMonthKey})` : ""}
                </span>
              </div>

              {!isApprovedActive ? (
                <div className="glass-card card-glow-rose rounded-xl p-4 flex items-center gap-3 text-xs border-rose-500/30 bg-rose-500/[0.04]">
                  <ShieldAlert className="h-4 w-4 text-rose-500 shrink-0" />
                  <p className="text-muted-foreground">
                    Withdrawal requests are disabled while your referral account is suspended.
                  </p>
                </div>
              ) : isRiskRestricted ? (
                <div className="glass-card card-glow-rose rounded-xl p-4 flex items-center gap-3 text-xs border-rose-500/30 bg-rose-500/[0.04]">
                  <AlertTriangle className="h-4 w-4 text-rose-500 shrink-0" />
                  <p className="text-muted-foreground">
                    Withdrawals are temporarily restricted pending an account risk review. You may continue viewing your historical ledger below.
                  </p>
                </div>
              ) : !isPaidSubActive ? (
                <div className="glass-card card-glow-amber rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs border-amber-500/30 bg-amber-500/[0.04]">
                  <div className="flex items-center gap-2.5">
                    <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
                    <p className="text-muted-foreground">
                      An active paid subscription (Monthly, Yearly, or Lifetime) is required to request a withdrawal.
                    </p>
                  </div>
                  <Button asChild size="sm" variant="outline" className="cta-btn-outline shrink-0">
                    <Link to="/dashboard/subscription">Manage Subscription</Link>
                  </Button>
                </div>
              ) : methods.length === 0 ? (
                <div className="glass-card card-glow-amber rounded-xl border border-amber-500/40 bg-amber-500/5 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <p className="text-muted-foreground">
                    Add a verified payout destination below before submitting a withdrawal request.
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    onClick={openAddPm}
                    className="cta-btn bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 gap-1.5 shrink-0"
                  >
                    <Plus className="h-3.5 w-3.5" /> Add Payout Method
                  </Button>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label className="font-semibold">Amount ({currency})</label>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setAmountUsd(minUsd.toFixed(2));
                              rotateDraftKey();
                            }}
                            className="cta-btn-outline rounded border border-border px-1.5 py-0.5 text-[10px] font-mono text-muted-foreground hover:text-foreground"
                          >
                            Min {formatCents(minCents, currency)}
                          </button>
                          {maxEligibleCents >= minCents ? (
                            <button
                              type="button"
                              onClick={() => {
                                setAmountUsd((maxEligibleCents / 100).toFixed(2));
                                rotateDraftKey();
                              }}
                              className="cta-btn-outline rounded border border-border px-1.5 py-0.5 text-[10px] font-mono text-emerald-600 dark:text-emerald-400"
                            >
                              Max {formatCents(maxEligibleCents, currency)}
                            </button>
                          ) : null}
                        </div>
                      </div>
                      <Input
                        type="number"
                        step="0.01"
                        min={minUsd}
                        max={maxUsd}
                        value={amountUsd}
                        onChange={(e) => {
                          setAmountUsd(e.target.value);
                          rotateDraftKey();
                        }}
                        className="h-9 font-mono"
                      />
                    </div>

                    <div>
                      <label className="font-semibold block mb-1.5">Payout Method</label>
                      <Select
                        value={payoutMethodId}
                        onValueChange={(val) => {
                          setPayoutMethodId(val);
                          rotateDraftKey();
                        }}
                      >
                        <SelectTrigger className="h-9 text-xs">
                          <SelectValue placeholder="Choose payout method" />
                        </SelectTrigger>
                        <SelectContent>
                          {methods.map((m) => (
                            <SelectItem key={m.id} value={m.id}>
                              {m.maskedDetails} {m.isDefault ? "(Default)" : ""}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    <div>
                      <label className="font-semibold block mb-1.5">Notes (Optional)</label>
                      <Textarea
                        rows={1}
                        value={userNotes}
                        onChange={(e) => {
                          setUserNotes(e.target.value);
                          rotateDraftKey();
                        }}
                        placeholder="Optional payout note"
                        className="text-xs min-h-[36px]"
                      />
                    </div>
                  </div>

                  {/* Real-time pre-submission validation checks */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-medium ${
                          amountInRange
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                        }`}
                      >
                        <ShieldCheck className="h-3 w-3" /> {formatCents(minCents, currency)}–{formatCents(maxCents, currency)} range
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-medium ${
                          hasSufficientAvailable
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                        }`}
                      >
                        <Wallet className="h-3 w-3" />{" "}
                        {hasSufficientAvailable
                          ? "Balance covers amount"
                          : `Need ${formatCents(Math.max(0, parsedAmountCents - availableCents), currency)} more available`}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-medium ${
                          remainingMonthlyRequests > 0
                            ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                        }`}
                      >
                        <CalendarClock className="h-3 w-3" />{" "}
                        {remainingMonthlyRequests > 0
                          ? `Quota open (${monthlyQuota?.calendarMonthKey || "this month"})`
                          : `Monthly limit reached (${monthlyQuota?.timezone || "UTC"})`}
                      </span>
                    </div>

                    <Button
                      type="submit"
                      disabled={!canSubmitWithdrawal}
                      className="cta-btn w-full sm:w-auto h-9 sm:h-10 px-4 text-xs bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white border-0 whitespace-nowrap shrink-0"
                    >
                      {submitting ? "Submitting Request..." : "Submit Withdrawal Request"}
                    </Button>
                  </div>
                </>
              )}
            </form>

            {/* Saved Payout Methods Section */}
            <div className="group premium-card card-glow-sky animate-enter stagger-3 rounded-2xl p-3.5 sm:p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="flex items-start gap-2.5 sm:gap-3 min-w-0">
                  <div className="h-8 w-8 sm:h-9 sm:w-9 rounded-xl border border-sky-500/20 bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3">
                    <Landmark className="h-4 w-4" />
                  </div>
                <div className="min-w-0">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                    Payout Methods ({methods.length}) · Region: {getCountryDisplayName(registeredCountryCode)} ({registeredCountryCode})
                  </h3>
                  <p className="text-[11px] sm:text-xs text-muted-foreground mt-0.5 leading-relaxed">
                    Showing payout methods supported in your business country ({getCountryDisplayName(registeredCountryCode)}). Sensitive destination credentials are masked and protected at rest.
                  </p>
                </div>
                </div>
                {isApprovedActive ? (
                  <Button size="sm" variant="outline" onClick={openAddPm} className="cta-btn-outline h-8 sm:h-9 px-2.5 sm:px-3 text-[11px] sm:text-xs gap-1.5 self-start sm:self-auto whitespace-nowrap shrink-0">
                    <Plus className="h-3.5 w-3.5" /> Add Payout Method
                  </Button>
                ) : null}
              </div>

              {methods.length === 0 ? (
                <PanelEmptyState
                  title="No payout methods configured"
                  description={`Add a verified ${getCountryDisplayName(registeredCountryCode)} payout destination to receive monthly referral payouts.`}
                  action={
                    isApprovedActive ? (
                      <Button
                        size="sm"
                        onClick={openAddPm}
                        className="cta-btn bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 gap-1.5"
                      >
                        <Plus className="h-3.5 w-3.5" /> Add Payout Method
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {methods.map((m, idx) => {
                    const MethodIcon =
                      m.methodType === "paypal"
                        ? CreditCard
                        : m.methodType === "wise"
                        ? Globe
                        : ["jazzcash", "easypaisa", "sadapay", "nayapay", "upi"].includes(m.methodType)
                        ? Wallet
                        : Landmark;
                    return (
                      <div
                        key={m.id}
                        className={`group glass-card card-glow-indigo animate-enter stagger-${(idx % 6) + 1} rounded-xl p-4 flex flex-col justify-between gap-3 text-xs`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-start gap-2.5 min-w-0">
                            <div className="h-8 w-8 rounded-lg border border-indigo-500/20 bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3">
                              <MethodIcon className="h-4 w-4" />
                            </div>
                            <div className="min-w-0">
                              <p className="font-bold text-foreground truncate">
                                {getPayoutMethodDisplayLabel(m.methodType)}{" "}
                                {m.isDefault ? (
                                  <span className="text-sky-600 dark:text-sky-400 font-semibold">· Default</span>
                                ) : null}
                              </p>
                              <p className="text-muted-foreground mt-0.5 truncate">{m.accountHolderName}</p>
                              <p className="font-mono text-foreground mt-1 break-all">{m.maskedDetails}</p>
                            </div>
                          </div>
                          <StatusTag status={m.verificationStatus} />
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-border">
                          <span className="font-mono text-muted-foreground">
                            {m.countryCode} · {m.currency}
                          </span>
                          {isApprovedActive ? (
                            <div className="flex items-center gap-1.5">
                              {!m.isDefault ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="cta-btn-outline h-7 px-2.5 text-xs"
                                  onClick={() => handleSetDefault(m.id)}
                                >
                                  Make Default
                                </Button>
                              ) : null}
                              <Button
                                size="sm"
                                variant="outline"
                                className="cta-btn-outline h-7 px-2.5 text-xs gap-1"
                                onClick={() => openEditPm(m)}
                              >
                                <Edit2 className="h-3 w-3" /> Edit
                              </Button>
                              <Button
                                size="sm"
                                variant="outline"
                                className="cta-btn-outline h-7 px-2 text-xs text-rose-600 dark:text-rose-400 hover:text-rose-700"
                                onClick={() => handleDeletePm(m.id)}
                                title="Delete payout method"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          ) : (
                            <span className="text-[11px] text-muted-foreground">Read-only</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Withdrawal History Table */}
            <div className="premium-card card-glow-sky animate-enter stagger-4 rounded-2xl overflow-hidden">
              <div className="px-4 py-3.5 border-b border-border flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                    Withdrawal History ({filteredWithdrawals.length}
                    {filteredWithdrawals.length !== withdrawals.length ? ` / ${withdrawals.length}` : ""})
                  </h3>
                  <span className="text-[11px] font-mono text-muted-foreground hidden sm:inline">
                    · {limits?.processingTargetWorkingDays ?? 3} Working Days Settlement SLA
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-full sm:w-52">
                    <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <Input
                      value={wSearch}
                      onChange={(e) => setWSearch(e.target.value)}
                      placeholder="Search request or reference..."
                      className="pl-8 h-8 text-xs"
                    />
                  </div>
                  <Select value={wStatus} onValueChange={setWStatus}>
                    <SelectTrigger className="h-8 w-[160px] text-xs">
                      <SelectValue placeholder="All statuses" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Statuses</SelectItem>
                      <SelectItem value="requested">Requested</SelectItem>
                      <SelectItem value="under_verification">Under Verification</SelectItem>
                      <SelectItem value="approved">Approved</SelectItem>
                      <SelectItem value="processing">Processing</SelectItem>
                      <SelectItem value="paid">Paid</SelectItem>
                      <SelectItem value="uncertain">Uncertain</SelectItem>
                      <SelectItem value="failed">Failed</SelectItem>
                      <SelectItem value="rejected">Rejected</SelectItem>
                      <SelectItem value="cancelled">Cancelled</SelectItem>
                    </SelectContent>
                  </Select>
                  {(wSearch || wStatus !== "all") ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setWSearch("");
                        setWStatus("all");
                      }}
                      className="cta-btn-outline h-8 px-2.5 text-xs gap-1"
                    >
                      <FilterX className="h-3.5 w-3.5" /> Clear
                    </Button>
                  ) : null}
                </div>
              </div>

              {filteredWithdrawals.length === 0 ? (
                <div className="p-6 text-center text-xs text-muted-foreground">
                  {withdrawals.length === 0
                    ? "No withdrawal requests submitted yet."
                    : "No withdrawal requests match your active filter criteria."}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                        <th className="py-3 px-4 font-semibold">Request ID</th>
                        <th className="py-3 px-4 font-semibold text-right">Amount</th>
                        <th className="py-3 px-4 font-semibold">Request Date</th>
                        <th className="py-3 px-4 font-semibold">Payout Method</th>
                        <th className="py-3 px-4 font-semibold">Status</th>
                        <th className="py-3 px-4 font-semibold">Target SLA / Paid</th>
                        <th className="py-3 px-4 font-semibold">Reference / Reason</th>
                        <th className="py-3 px-4 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredWithdrawals.map((w) => (
                        <tr
                          key={w.id}
                          className="border-b border-border/60 last:border-0 transition-colors hover:bg-muted/35"
                        >
                          <td className="py-3 px-4 font-mono text-muted-foreground">{w.id}</td>
                          <td className="py-3 px-4 font-mono tabular-nums text-right font-bold text-foreground">
                            {formatCents(w.amountCents, w.currency)}
                          </td>
                          <td className="py-3 px-4 font-mono text-muted-foreground whitespace-nowrap">
                            {formatDateTime(w.requestDate)}
                          </td>
                          <td className="py-3 px-4 font-mono">{w.payoutMethodSnapshot}</td>
                          <td className="py-3 px-4">
                            <StatusTag status={w.status} />
                          </td>
                          <td className="py-3 px-4 font-mono text-muted-foreground whitespace-nowrap">
                            {w.paidAt
                              ? `Paid: ${formatDateTime(w.paidAt)}`
                              : formatDateOnly(w.expectedProcessingDate)}
                          </td>
                          <td className="py-3 px-4 text-xs max-w-xs">
                            {w.rejectionReason ? (
                              <span className="text-rose-600 dark:text-rose-400 font-medium">
                                Rejected: {w.rejectionReason}
                              </span>
                            ) : w.failureReason ? (
                              <span className="text-rose-600 dark:text-rose-400 font-medium">
                                Failed: {w.failureReason}
                              </span>
                            ) : w.providerReference ? (
                              <span className="font-mono text-foreground">{w.providerReference}</span>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <Button
                                size="sm"
                                variant="outline"
                                className="cta-btn-outline h-7 px-2.5 text-xs gap-1 whitespace-nowrap"
                                onClick={() => openWithdrawalDetail(w.id)}
                              >
                                <Eye className="h-3.5 w-3.5" /> Details
                              </Button>
                              {w.status === "requested" || w.status === "under_verification" ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="cta-btn-outline h-7 px-2.5 text-xs text-rose-600 dark:text-rose-400 whitespace-nowrap"
                                  disabled={cancellingId === w.id}
                                  onClick={() => handleCancelWithdrawal(w.id)}
                                >
                                  {cancellingId === w.id ? "Cancelling..." : "Cancel"}
                                </Button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Immutable Wallet Ledger Journal */}
            <div className="premium-card card-glow-violet animate-enter stagger-5 rounded-2xl overflow-hidden">
              <div className="px-4 py-3.5 border-b border-border flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                    Wallet Ledger Journal ({filteredLedger.length}
                    {filteredLedger.length !== ledger.length ? ` / ${ledger.length}` : ""})
                  </h3>
                  <span className="text-[11px] font-mono text-muted-foreground hidden sm:inline">
                    · Append-Only Accounting
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative w-full sm:w-52">
                    <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <Input
                      value={lSearch}
                      onChange={(e) => {
                        setLSearch(e.target.value);
                        setLPage(1);
                      }}
                      placeholder="Search event, ref, description..."
                      className="pl-8 h-8 text-xs"
                    />
                  </div>
                  <Select
                    value={lBucket}
                    onValueChange={(val) => {
                      setLBucket(val);
                      setLPage(1);
                    }}
                  >
                    <SelectTrigger className="h-8 w-[140px] text-xs">
                      <SelectValue placeholder="All buckets" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Buckets</SelectItem>
                      <SelectItem value="available">Available</SelectItem>
                      <SelectItem value="pending">Pending</SelectItem>
                      <SelectItem value="reserved">Reserved</SelectItem>
                    </SelectContent>
                  </Select>
                  {(lSearch || lBucket !== "all") ? (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setLSearch("");
                        setLBucket("all");
                        setLPage(1);
                      }}
                      className="cta-btn-outline h-8 px-2.5 text-xs gap-1"
                    >
                      <FilterX className="h-3.5 w-3.5" /> Clear
                    </Button>
                  ) : null}
                </div>
              </div>

              {filteredLedger.length === 0 ? (
                <div className="p-6 text-center text-xs text-muted-foreground">
                  {ledger.length === 0
                    ? "No ledger movements recorded yet."
                    : "No ledger entries match your search or bucket filter."}
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                          <th className="py-3 px-4 font-semibold">Timestamp</th>
                          <th className="py-3 px-4 font-semibold">Event / Bucket</th>
                          <th className="py-3 px-4 font-semibold">Reference</th>
                          <th className="py-3 px-4 font-semibold">Description</th>
                          <th className="py-3 px-4 font-semibold text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pagedLedger.map((l) => (
                          <tr
                            key={l.id}
                            className="border-b border-border/60 last:border-0 transition-colors hover:bg-muted/35"
                          >
                            <td className="py-3 px-4 font-mono text-muted-foreground whitespace-nowrap">
                              {formatDateTime(l.createdAt)}
                            </td>
                            <td className="py-3 px-4 font-mono">
                              <span className="font-semibold text-foreground">{l.entryType}</span>
                              <span className="block text-[11px] text-muted-foreground">Bucket: {l.bucket}</span>
                            </td>
                            <td className="py-3 px-4 font-mono text-muted-foreground">{l.referenceId}</td>
                            <td className="py-3 px-4 text-muted-foreground">{l.description}</td>
                            <td
                              className={`py-3 px-4 font-mono tabular-nums text-right font-bold ${
                                l.direction === "credit"
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-rose-600 dark:text-rose-400"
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

                  {lTotalPages > 1 ? (
                    <div className="px-4 py-3 border-t border-border flex items-center justify-between gap-2 text-xs">
                      <span className="text-muted-foreground font-mono">
                        Page {safeLPage} of {lTotalPages} ({filteredLedger.length} entries)
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={safeLPage <= 1}
                          onClick={() => setLPage((p) => Math.max(1, p - 1))}
                          className="cta-btn-outline h-7 px-2.5 text-xs gap-1"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" /> Prev
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={safeLPage >= lTotalPages}
                          onClick={() => setLPage((p) => Math.min(lTotalPages, p + 1))}
                          className="cta-btn-outline h-7 px-2.5 text-xs gap-1"
                        >
                          Next <ChevronRight className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </div>
        )}

        {/* Withdrawal Details Drawer */}
        <Sheet open={detailOpen} onOpenChange={setDetailOpen}>
          <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
            <SheetHeader className="pb-4 border-b border-border">
              <SheetTitle className="flex items-center gap-2 text-base">
                Withdrawal Request Details
                {detailData?.withdrawal?.status ? (
                  <StatusTag status={detailData.withdrawal.status} />
                ) : null}
              </SheetTitle>
              <SheetDescription className="text-xs font-mono">
                {detailData?.withdrawal?.id || "Loading withdrawal details..."}
              </SheetDescription>
            </SheetHeader>

            {detailLoading ? (
              <div className="py-8">
                <PanelLoadingState label="Loading withdrawal timeline & ledger trail..." />
              </div>
            ) : detailError ? (
              <div className="py-6">
                <PanelErrorState message={detailError} />
              </div>
            ) : detailData?.withdrawal ? (
              <div className="space-y-5 py-4 text-xs">
                {/* Summary KPI Grid */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="glass-card card-glow-emerald p-3.5 rounded-xl">
                    <p className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
                      Requested Amount
                    </p>
                    <p className="text-lg font-bold font-mono text-foreground mt-1">
                      {formatCents(detailData.withdrawal.amountCents, detailData.withdrawal.currency)}
                    </p>
                  </div>
                  <div className="glass-card card-glow-indigo p-3.5 rounded-xl">
                    <p className="text-[11px] uppercase tracking-wider text-muted-foreground font-semibold">
                      Monthly Window
                    </p>
                    <p className="text-sm font-bold font-mono text-foreground mt-1">
                      {detailData.withdrawal.calendarMonthKey}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {detailData.withdrawal.platformTimezone}
                    </p>
                  </div>
                </div>

                {/* Settlement & Payout Metadata */}
                <div className="premium-card card-glow-sky rounded-xl p-4 space-y-2.5">
                  <h4 className="text-[11px] font-bold uppercase tracking-wider text-foreground">
                    Settlement &amp; Destination
                  </h4>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-muted-foreground block">Requested</span>
                      <span className="font-mono text-foreground">
                        {formatDateTime(detailData.withdrawal.requestDate)}
                      </span>
                    </div>
                    <div>
                      <span className="text-muted-foreground block">
                        {detailData.withdrawal.paidAt ? "Paid Timestamp" : "Target Processing SLA"}
                      </span>
                      <span className="font-mono text-foreground">
                        {detailData.withdrawal.paidAt
                          ? formatDateTime(detailData.withdrawal.paidAt)
                          : formatDateOnly(detailData.withdrawal.expectedProcessingDate)}
                      </span>
                    </div>
                    <div className="col-span-2">
                      <span className="text-muted-foreground block">Payout Method Snapshot</span>
                      <span className="font-mono text-foreground break-all">
                        {detailData.withdrawal.payoutMethodSnapshot}
                      </span>
                    </div>
                    {detailData.withdrawal.providerReference ? (
                      <div className="col-span-2">
                        <span className="text-muted-foreground block">Payout Reference</span>
                        <span className="font-mono font-semibold text-foreground">
                          {detailData.withdrawal.providerReference}
                        </span>
                      </div>
                    ) : null}
                    {detailData.withdrawal.userNotes ? (
                      <div className="col-span-2">
                        <span className="text-muted-foreground block">Your Note</span>
                        <span className="text-foreground">{detailData.withdrawal.userNotes}</span>
                      </div>
                    ) : null}
                    {detailData.withdrawal.rejectionReason || detailData.withdrawal.failureReason ? (
                      <div className="col-span-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-rose-700 dark:text-rose-300">
                        {detailData.withdrawal.rejectionReason
                          ? `Rejection Reason: ${detailData.withdrawal.rejectionReason}`
                          : `Failure Reason: ${detailData.withdrawal.failureReason}`}
                      </div>
                    ) : null}
                  </div>
                </div>

                {/* Validation Checks */}
                {detailData.withdrawal.validationResults?.length > 0 ? (
                  <div className="glass-card card-glow-emerald rounded-xl p-4 space-y-2">
                    <h4 className="text-[11px] font-bold uppercase tracking-wider text-foreground">
                      Eligibility &amp; Validation Checks
                    </h4>
                    <ul className="space-y-1.5">
                      {detailData.withdrawal.validationResults.map((v: string, idx: number) => (
                        <li key={idx} className="flex items-start gap-2 text-muted-foreground">
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 shrink-0 mt-0.5" />
                          <span>{v}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {/* Status Timeline */}
                {detailData.withdrawal.timeline?.length > 0 ? (
                  <div className="glass-card card-glow-amber rounded-xl p-4 space-y-3">
                    <h4 className="text-[11px] font-bold uppercase tracking-wider text-foreground">
                      Processing Timeline
                    </h4>
                    <div className="space-y-2.5">
                      {detailData.withdrawal.timeline.map((t: any, i: number) => (
                        <div
                          key={i}
                          className="border-l-2 border-border pl-3 py-0.5 space-y-0.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <StatusTag status={t.status} />
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {formatDateTime(t.timestamp)}
                            </span>
                          </div>
                          <p className="text-muted-foreground pt-1">{t.note}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {/* Related Ledger Movements */}
                {detailData.ledgerEntries?.length > 0 ? (
                  <div className="glass-card card-glow-violet rounded-xl p-4 space-y-2.5">
                    <h4 className="text-[11px] font-bold uppercase tracking-wider text-foreground">
                      Related Ledger Entries
                    </h4>
                    <div className="space-y-2">
                      {detailData.ledgerEntries.map((le: any) => (
                        <div
                          key={le.id}
                          className="flex items-center justify-between gap-2 border-b border-border/60 last:border-0 pb-2 last:pb-0"
                        >
                          <div className="min-w-0">
                            <p className="font-mono font-semibold text-foreground">{le.entryType}</p>
                            <p className="text-[11px] text-muted-foreground">{le.description}</p>
                          </div>
                          <span
                            className={`font-mono font-bold shrink-0 ${
                              le.direction === "credit"
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-rose-600 dark:text-rose-400"
                            }`}
                          >
                            {le.direction === "credit" ? "+" : "-"}
                            {formatCents(le.amountCents, le.currency)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                {/* Cancel CTA inside Drawer if still cancellable */}
                {(detailData.withdrawal.status === "requested" ||
                  detailData.withdrawal.status === "under_verification") ? (
                  <div className="flex justify-end pt-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="cta-btn-outline text-rose-600 dark:text-rose-400"
                      disabled={cancellingId === detailData.withdrawal.id}
                      onClick={() => handleCancelWithdrawal(detailData.withdrawal.id)}
                    >
                      {cancellingId === detailData.withdrawal.id
                        ? "Cancelling Request..."
                        : "Cancel Withdrawal & Release Funds"}
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}
          </SheetContent>
        </Sheet>

        {/* Add / Edit Payout Method Dialog */}
        <Dialog open={pmDialogOpen} onOpenChange={setPmDialogOpen}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>{editingMethod ? "Edit Payout Method" : "Add Payout Method"}</DialogTitle>
              <DialogDescription>
                {editingMethod
                  ? "Update account holder, country, or re-enter destination credentials to refresh masked details."
                  : "Enter your settlement destination. Account numbers and emails are masked before persistence."}
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleSavePm} className="space-y-4 text-xs py-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-semibold block mb-1.5">Business Country / Region</label>
                  <Select value={countryCode} onValueChange={handleDialogCountryChange}>
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SUPPORTED_PAYOUT_COUNTRIES.map((c) => (
                        <SelectItem key={c.code} value={c.code}>
                          {c.name} ({c.code})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <label className="font-semibold block mb-1.5">Available Method for {countryCode}</label>
                  <Select
                    value={methodType}
                    onValueChange={(val) => {
                      setMethodType(val);
                      setFieldValues({});
                    }}
                  >
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {countryMethodOptions.map((opt) => (
                        <SelectItem key={opt.methodType} value={opt.methodType}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {selectedMethodOption ? (
                <div className="rounded-lg border border-border/80 bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
                  {selectedMethodOption.subtitle} · Payout currency:{" "}
                  <span className="font-mono font-semibold text-foreground">
                    {selectedMethodOption.defaultCurrency}
                  </span>
                </div>
              ) : null}

              <div>
                <label className="font-semibold block mb-1.5">Beneficiary / Account Holder *</label>
                <Input
                  value={accountHolderName}
                  onChange={(e) => setAccountHolderName(e.target.value)}
                  placeholder="Full legal or business name"
                  className="h-9 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {(selectedMethodOption?.fields || []).map((field) => (
                  <div
                    key={field.key}
                    className={
                      field.fullWidth || (selectedMethodOption?.fields.length || 0) === 1
                        ? "sm:col-span-2"
                        : ""
                    }
                  >
                    <label className="font-semibold block mb-1.5">
                      {field.label}{" "}
                      {editingMethod ? "(Optional if unchanged)" : field.required ? "*" : ""}
                    </label>
                    <Input
                      type={field.type || "text"}
                      value={fieldValues[field.key] || ""}
                      onChange={(e) =>
                        setFieldValues((prev) => ({
                          ...prev,
                          [field.key]: e.target.value,
                        }))
                      }
                      placeholder={field.placeholder}
                      className="h-9 text-xs"
                    />
                  </div>
                ))}
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPmDialogOpen(false)}
                  disabled={savingPm}
                  className="cta-btn-outline"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={savingPm || !pmValid}
                  className="cta-btn bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0"
                >
                  {savingPm ? "Saving..." : editingMethod ? "Save Changes" : "Save Payout Method"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </UserPanelGate>
  );
};

export default UserWalletAndWithdrawalsPage;

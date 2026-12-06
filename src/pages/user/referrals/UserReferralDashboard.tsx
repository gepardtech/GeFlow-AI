import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  Award,
  Bell,
  Check,
  CheckCheck,
  Clock,
  Copy,
  Lock,
  Mail,
  RefreshCw,
  Save,
  Share2,
  ShieldAlert,
  TrendingUp,
  Users,
  Wallet,
  XCircle,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import UserPanelGate from "@/components/UserPanelGate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { useToast } from "@/hooks/use-toast";
import {
  CommissionStructureTable,
  PanelErrorState,
  PanelLoadingState,
  StatusTag,
} from "@/components/referrals/ReferralUi";
import { formatBps, formatCents, formatDateTime, referralFetch } from "@/lib/referralApi";

type ChartWindow = "7d" | "30d" | "90d" | "all";

function filterByWindow<T extends { date: string }>(rows: T[], win: ChartWindow): T[] {
  if (!Array.isArray(rows) || rows.length === 0 || win === "all") return rows || [];
  const days = win === "7d" ? 7 : win === "30d" ? 30 : 90;
  const cutoff = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  return rows.filter((r) => String(r.date || "") >= cutoff);
}

export const UserReferralDashboard: React.FC = () => {
  const { toast } = useToast();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; isAuth: boolean } | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [chartWindow, setChartWindow] = useState<ChartWindow>("30d");

  const [customCode, setCustomCode] = useState("");
  const [codeError, setCodeError] = useState<string | null>(null);
  const [savingCode, setSavingCode] = useState(false);

  // Notifications & Alert Preferences Drawer state
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [settingsData, setSettingsData] = useState<any>(null);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [emailAlerts, setEmailAlerts] = useState(true);
  const [inAppAlerts, setInAppAlerts] = useState(true);
  const [commissionUpdates, setCommissionUpdates] = useState(true);
  const [withdrawalUpdates, setWithdrawalUpdates] = useState(true);
  const [referralSignups, setReferralSignups] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await referralFetch("/api/referrals/dashboard");
      setData(res);
    } catch (e: any) {
      const msg = String(e?.message || "Failed to load referral dashboard.");
      const lower = msg.toLowerCase();
      setError({
        message: msg,
        isAuth:
          lower.includes("401") ||
          lower.includes("authentication required") ||
          lower.includes("session"),
      });
    } finally {
      setLoading(false);
    }
  }, []);

  const loadSettings = useCallback(async () => {
    setSettingsLoading(true);
    try {
      const res = await referralFetch("/api/referrals/settings");
      setSettingsData(res);
      if (res?.preferences) {
        setEmailAlerts(Boolean(res.preferences.emailAlerts));
        setInAppAlerts(Boolean(res.preferences.inAppAlerts));
        setCommissionUpdates(Boolean(res.preferences.commissionUpdates));
        setWithdrawalUpdates(Boolean(res.preferences.withdrawalUpdates));
        setReferralSignups(Boolean(res.preferences.referralSignups));
      }
    } catch {
      /* handled cleanly when drawer opens */
    } finally {
      setSettingsLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleOpenDrawer = () => {
    setDrawerOpen(true);
    loadSettings();
  };

  const handleSavePrefs = async () => {
    setSavingPrefs(true);
    try {
      await referralFetch("/api/referrals/settings", {
        method: "PUT",
        body: JSON.stringify({
          emailAlerts,
          inAppAlerts,
          commissionUpdates,
          withdrawalUpdates,
          referralSignups,
        }),
      });
      toast({ title: "Notification preferences saved" });
      await loadSettings();
    } catch (err: any) {
      toast({
        title: "Failed to save preferences",
        description: err?.message,
        variant: "destructive",
      });
    } finally {
      setSavingPrefs(false);
    }
  };

  const handleMarkRead = async (id: string) => {
    try {
      await referralFetch(`/api/referrals/notifications/${id}/read`, { method: "POST" });
      await Promise.all([loadSettings(), load()]);
    } catch {
      /* ignore */
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await referralFetch("/api/referrals/notifications/read-all", { method: "POST" });
      toast({ title: "All notifications marked as read" });
      await Promise.all([loadSettings(), load()]);
    } catch {
      /* ignore */
    }
  };

  const handleCopyCode = () => {
    const code = data?.account?.activeCode;
    if (!code) return;
    navigator.clipboard.writeText(code).catch(() => {});
    setCopiedCode(true);
    toast({ title: "Referral code copied", description: code });
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const handleCopyLink = () => {
    const code = data?.account?.activeCode;
    if (!code) return;
    const shareUrl = `${window.location.origin}/pricing?ref=${encodeURIComponent(code)}`;
    navigator.clipboard.writeText(shareUrl).catch(() => {});
    setCopiedLink(true);
    toast({ title: "Referral link copied", description: shareUrl });
    setTimeout(() => setCopiedLink(false), 1800);
  };

  const handleShare = async () => {
    const code = data?.account?.activeCode;
    if (!code) return;
    const shareUrl = `${window.location.origin}/pricing?ref=${encodeURIComponent(code)}`;
    if (typeof navigator !== "undefined" && typeof (navigator as any).share === "function") {
      try {
        await (navigator as any).share({
          title: "Join GeFlow AI with my partner link",
          text: `Use referral code ${code} for an instant GeFlow plan discount:`,
          url: shareUrl,
        });
        return;
      } catch {
        /* fallback to clipboard */
      }
    }
    handleCopyLink();
  };

  const handleRequestCustomCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setCodeError(null);
    const clean = customCode.trim().toUpperCase();
    if (!clean) return;

    const minLen = data?.customCodeRules?.minLength ?? 4;
    const maxLen = data?.customCodeRules?.maxLength ?? 20;
    if (clean.length < minLen || clean.length > maxLen) {
      setCodeError(`Referral code must be between ${minLen} and ${maxLen} characters.`);
      return;
    }

    setSavingCode(true);
    try {
      const res = await referralFetch("/api/referrals/custom-code", {
        method: "POST",
        body: JSON.stringify({ requestedCode: clean }),
      });
      toast({
        title: "Custom referral code updated",
        description: `Active code: ${res.account?.activeCode || clean} · Remaining custom edits: ${
          res.remainingChanges ?? Math.max(0, (data?.remainingCustomCodeChanges ?? 1) - 1)
        }`,
      });
      setCustomCode("");
      await load();
    } catch (err: any) {
      const msg = err?.message || "Could not update custom referral code.";
      setCodeError(msg);
      toast({
        title: "Could not update custom code",
        description: msg,
        variant: "destructive",
      });
    } finally {
      setSavingCode(false);
    }
  };

  const approved = Boolean(data?.approved && data?.account?.status === "active");
  const statusState = data?.statusState as
    | "active"
    | "suspended"
    | "pending"
    | "rejected"
    | "not_applied"
    | "ineligible"
    | undefined;
  const account = data?.account;
  const latestApp = data?.latestApplication;
  const wallet = data?.wallet;
  const stats = data?.stats;
  const currentTier = data?.currentTier;
  const nextTier = data?.nextTier;
  const unreadCount = Number(data?.unreadNotificationsCount ?? 0);

  const filteredRegSeries = useMemo(
    () => filterByWindow(data?.charts?.registrationsSeries || [], chartWindow),
    [data?.charts?.registrationsSeries, chartWindow]
  );
  const filteredEarnSeries = useMemo(
    () => filterByWindow(data?.charts?.earningsSeries || [], chartWindow),
    [data?.charts?.earningsSeries, chartWindow]
  );

  const remainingToNextLevel = useMemo(() => {
    if (!nextTier || typeof nextTier.progressionTarget !== "number") return null;
    const prevTarget =
      typeof currentTier?.progressionTarget === "number" ? currentTier.progressionTarget : 0;
    const qualified = Number(account?.qualifiedDirectReferrals ?? 0);
    // Note: progression to nextTier occurs at currentTier.progressionTarget
    const requiredForNext =
      typeof currentTier?.progressionTarget === "number"
        ? currentTier.progressionTarget
        : nextTier.progressionTarget;
    const target = requiredForNext || prevTarget;
    return {
      target,
      remaining: Math.max(0, target - qualified),
      pct: Math.min(100, Math.round((qualified / Math.max(1, target)) * 100)),
    };
  }, [nextTier, currentTier, account?.qualifiedDirectReferrals]);

  return (
    <UserPanelGate pageTitle="Referral Dashboard" module="referrals">
      <div className="space-y-6 pb-8">
        {/* Top Page Header */}
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-border animate-enter">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="h-11 w-11 rounded-2xl border border-sky-500/25 bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
              <TrendingUp className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
                Referral Dashboard
              </h1>
              <div className="text-xs sm:text-sm text-muted-foreground mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>Monitor your partner tier, shareable referral link, and verified commissions.</span>
                {approved && account ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono font-semibold text-foreground tabular-nums">
                      Level {account.currentLevel} ({formatBps(currentTier?.rateBps)})
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize font-medium text-foreground">
                      {account.subscriptionPlan} Structure
                    </span>
                  </>
                ) : null}
              </div>
            </div>
          </div>

          <div className="mobile-cta-row sm:flex-wrap shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleOpenDrawer}
              className="cta-btn-outline h-8 sm:h-9 px-2.5 sm:px-3 text-[11px] sm:text-xs gap-1.5 whitespace-nowrap shrink-0"
            >
              <Bell className="h-3.5 w-3.5" />
              Notifications &amp; Settings
              {unreadCount > 0 ? (
                <span className="ml-0.5 font-mono tabular-nums text-sky-600 dark:text-sky-400 font-bold">
                  ({unreadCount})
                </span>
              ) : null}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={load}
              disabled={loading}
              className="cta-btn-outline h-8 sm:h-9 px-2.5 sm:px-3 text-[11px] sm:text-xs gap-1.5 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
          </div>
        </header>

        {loading ? (
          <PanelLoadingState label="Loading live partner performance, wallet ledger, and commissions..." />
        ) : error ? (
          <div className="space-y-4">
            <PanelErrorState message={error.message} onRetry={load} />
            {error.isAuth ? (
              <div className="glass-card p-4 flex items-center justify-between gap-4">
                <p className="text-xs text-muted-foreground">
                  Your session has expired. Sign in to resume accessing your referral workspace.
                </p>
                <Link to="/login">
                  <Button size="sm" className="cta-btn whitespace-nowrap">
                    Sign In
                  </Button>
                </Link>
              </div>
            ) : null}
          </div>
        ) : !approved ? (
          /* Non-active partner gates (Suspended / Pending / Rejected / Not Applied / Ineligible) */
          <div className="space-y-5">
            {statusState === "suspended" ? (
              <div className="glass-card card-glow-rose animate-enter rounded-2xl border-rose-500/40 bg-rose-500/[0.05] p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="flex items-start gap-3.5">
                    <div className="h-10 w-10 rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/25 flex items-center justify-center shrink-0">
                      <ShieldAlert className="h-5 w-5" />
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <h2 className="text-sm font-bold text-foreground">
                          Referral Partner Account Suspended
                        </h2>
                        <StatusTag status="suspended" />
                      </div>
                      <p className="text-xs text-muted-foreground max-w-2xl">
                        Link sharing and new commission generation are paused. Historical ledger
                        records remain preserved and viewable under Referrals &amp; Commissions or
                        Wallet &amp; Withdrawals.
                      </p>
                      {account?.suspensionReason ? (
                        <p className="text-xs text-foreground">
                          <span className="text-muted-foreground">Reason:</span>{" "}
                          {account.suspensionReason}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 shrink-0">
                    <Link to="/dashboard/referrals/referrals-commissions">
                      <Button variant="outline" size="sm" className="cta-btn-outline whitespace-nowrap">
                        View History
                      </Button>
                    </Link>
                    <Link to="/dashboard/referrals/program">
                      <Button size="sm" className="cta-btn whitespace-nowrap gap-1.5">
                        Program Status <ArrowRight className="h-3.5 w-3.5" />
                      </Button>
                    </Link>
                  </div>
                </div>
              </div>
            ) : (
              <div className="glass-card card-glow-amber animate-enter rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3.5">
                  <div className="h-10 w-10 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/25 flex items-center justify-center shrink-0">
                    {statusState === "pending" ? (
                      <Clock className="h-5 w-5" />
                    ) : statusState === "rejected" ? (
                      <XCircle className="h-5 w-5" />
                    ) : (
                      <Lock className="h-5 w-5" />
                    )}
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm font-bold text-foreground">
                        {statusState === "pending"
                          ? "Referral Application Under Review"
                          : statusState === "rejected"
                          ? "Referral Application Not Approved"
                          : "Partner Access Not Active"}
                      </h2>
                      <StatusTag status={statusState || "locked"} />
                    </div>
                    <p className="text-xs text-muted-foreground max-w-2xl">
                      {statusState === "pending"
                        ? `Submitted ${formatDateTime(
                            latestApp?.createdAt
                          )}. Your referral code and dashboard analytics unlock automatically upon admin approval.`
                        : statusState === "rejected"
                        ? "Review the administrator feedback on your Referral Program page before reapplying."
                        : data?.eligible
                        ? "Submit your application on the Referral Program page and receive admin approval to activate your referral code and commission tracking."
                        : "Your current plan does not qualify for partner referrals. Upgrade to Monthly, Yearly, or Lifetime on the Referral Program page."}
                    </p>
                  </div>
                </div>
                <Link to="/dashboard/referrals/program" className="shrink-0">
                  <Button
                    size="sm"
                    className="cta-btn bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 gap-1.5 whitespace-nowrap"
                  >
                    Open Referral Program <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                </Link>
              </div>
            )}
          </div>
        ) : (
          <>
            {/* 5 Core Partner KPI Cards */}
            <div className="stories-slider-lg-2col lg:grid-cols-5 gap-2.5 sm:gap-3.5 min-w-0">
              <div className="glass-card card-glow-sky animate-enter stagger-1 rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-muted-foreground truncate">
                    Total Direct Referrals
                  </span>
                  <Users className="h-4 w-4 text-sky-500 shrink-0" />
                </div>
                <span className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-foreground">
                  {stats?.totalDirectAttributions ?? 0}
                </span>
                <span className="text-[11px] sm:text-xs text-muted-foreground truncate">Attributed signups</span>
              </div>

              <div className="glass-card card-glow-emerald animate-enter stagger-2 rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-muted-foreground truncate">
                    Qualified Referrals
                  </span>
                  <Award className="h-4 w-4 text-emerald-500 shrink-0" />
                </div>
                <span className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {account?.qualifiedDirectReferrals ?? 0}
                </span>
                <span className="text-[11px] sm:text-xs text-muted-foreground truncate">Verified paying accounts</span>
              </div>

              <div className="glass-card card-glow-amber animate-enter stagger-3 rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-muted-foreground truncate">
                    Pending Commission
                  </span>
                  <Clock className="h-4 w-4 text-amber-500 shrink-0" />
                </div>
                <span className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
                  {formatCents(wallet?.pendingCents, wallet?.currency)}
                </span>
                <span className="text-[11px] sm:text-xs text-muted-foreground font-mono tabular-nums truncate">
                  {stats?.pendingCommissionsCount ?? 0} tx · {data?.holdingPeriodDays ?? 7}d hold
                </span>
              </div>

              <div className="glass-card card-glow-emerald animate-enter stagger-4 rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-muted-foreground truncate">
                    Available Commission
                  </span>
                  <Wallet className="h-4 w-4 text-emerald-500 shrink-0" />
                </div>
                <span className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                  {formatCents(wallet?.availableCents, wallet?.currency)}
                </span>
                <span className="text-[11px] sm:text-xs text-muted-foreground font-mono tabular-nums truncate">
                  {wallet?.reservedCents > 0
                    ? `${formatCents(wallet.reservedCents, wallet.currency)} reserved`
                    : "Ready for payout"}
                </span>
              </div>

              <div className="glass-card card-glow-violet animate-enter stagger-5 rounded-2xl p-3.5 sm:p-4 flex flex-col justify-between gap-1.5 sm:gap-2 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-muted-foreground truncate">
                    Lifetime Earned
                  </span>
                  <TrendingUp className="h-4 w-4 text-violet-500 shrink-0" />
                </div>
                <span className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-foreground">
                  {formatCents(wallet?.totalEarnedCents, wallet?.currency)}
                </span>
                <span className="text-[11px] sm:text-xs text-muted-foreground font-mono tabular-nums truncate">
                  {stats?.totalCommissionsCount ?? 0} verified entries
                </span>
              </div>
            </div>

            {/* Referral Link + Custom Code & Level Progress */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="premium-card card-glow-sky animate-enter rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
                      Your Referral Code &amp; Link
                    </h2>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Invited customers get{" "}
                      {formatBps(data?.discounts?.monthlyReferralDiscountBps)} (Monthly) ·{" "}
                      {formatBps(data?.discounts?.yearlyReferralDiscountBps)} (Yearly) ·{" "}
                      {formatBps(data?.discounts?.lifetimeReferralDiscountBps)} (Lifetime) off.
                    </p>
                  </div>
                  <StatusTag status={account.status} />
                </div>

                {/* Active Code Row */}
                <div className="flex items-center gap-2">
                  <Input
                    readOnly
                    aria-label="Active referral code"
                    value={account.activeCode}
                    className="h-9 font-mono text-xs font-bold bg-muted/40"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleCopyCode}
                    className="cta-btn-outline gap-1.5 whitespace-nowrap shrink-0"
                  >
                    {copiedCode ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedCode ? "Copied" : "Copy Code"}
                  </Button>
                </div>

                {/* Full Link Row + Share + Email */}
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    readOnly
                    aria-label="Shareable referral pricing URL"
                    value={`${window.location.origin}/pricing?ref=${account.activeCode}`}
                    className="h-9 font-mono text-xs bg-muted/40 flex-1 min-w-[200px]"
                  />
                  <Button
                    type="button"
                    size="sm"
                    onClick={handleCopyLink}
                    className="cta-btn bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 gap-1.5 whitespace-nowrap shrink-0"
                  >
                    {copiedLink ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedLink ? "Copied" : "Copy Link"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleShare}
                    className="cta-btn-outline gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Share2 className="h-3.5 w-3.5" /> Share
                  </Button>
                  <a
                    href={`mailto:?subject=${encodeURIComponent(
                      "Join GeFlow AI with my referral code"
                    )}&body=${encodeURIComponent(
                      `Explore GeFlow AI plans using my partner link for an instant plan discount:\n${window.location.origin}/pricing?ref=${account.activeCode}`
                    )}`}
                  >
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="cta-btn-outline gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Mail className="h-3.5 w-3.5" /> Email
                    </Button>
                  </a>
                </div>

                {/* Custom Code Request Form */}
                <form
                  onSubmit={handleRequestCustomCode}
                  className="pt-3 border-t border-border space-y-2"
                >
                  <div className="flex flex-col sm:flex-row gap-2">
                    <Input
                      aria-label="Custom referral slug"
                      value={customCode}
                      onChange={(e) => {
                        setCustomCode(e.target.value.toUpperCase());
                        if (codeError) setCodeError(null);
                      }}
                      disabled={
                        savingCode || (data?.remainingCustomCodeChanges ?? 0) <= 0
                      }
                      placeholder={
                        (data?.remainingCustomCodeChanges ?? 0) <= 0
                          ? "Custom code limit reached"
                          : `Customize slug (${data?.customCodeRules?.minLength ?? 4}–${
                              data?.customCodeRules?.maxLength ?? 20
                            } chars)`
                      }
                      maxLength={data?.customCodeRules?.maxLength ?? 24}
                      className="h-9 font-mono uppercase text-xs"
                    />
                    <Button
                      type="submit"
                      variant="outline"
                      size="sm"
                      disabled={
                        savingCode ||
                        !customCode.trim() ||
                        (data?.remainingCustomCodeChanges ?? 0) <= 0
                      }
                      className="cta-btn-outline whitespace-nowrap shrink-0"
                    >
                      {savingCode ? "Saving..." : "Set Custom Code"}
                    </Button>
                  </div>
                  {codeError ? (
                    <p className="text-xs text-destructive">{codeError}</p>
                  ) : null}
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span>
                      Past attributions stay linked to your account if you update your slug.
                    </span>
                    <span className="font-mono font-semibold tabular-nums">
                      {data?.remainingCustomCodeChanges ?? 0} edits left
                    </span>
                  </div>
                </form>
              </div>

              {/* Level Progression Card */}
              <div className="premium-card card-glow-indigo animate-enter rounded-2xl p-5 flex flex-col justify-between gap-4">
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h2 className="text-xs font-bold uppercase tracking-wider text-foreground">
                        Level Progression ({account.subscriptionPlan})
                      </h2>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Direct referral commission · Level {account.currentLevel} earns{" "}
                        <span className="font-mono font-semibold text-foreground">
                          {formatBps(currentTier?.rateBps)}
                        </span>
                      </p>
                    </div>
                    <span className="text-sm font-mono font-bold tabular-nums text-foreground">
                      Level {account.currentLevel} / 5
                    </span>
                  </div>

                  <div className="space-y-2 text-xs">
                    {nextTier && remainingToNextLevel ? (
                      <>
                        <div className="flex justify-between gap-2 font-mono text-muted-foreground">
                          <span>
                            Next: Level {nextTier.level} ({formatBps(nextTier.rateBps)})
                          </span>
                          <span className="tabular-nums">
                            {account.qualifiedDirectReferrals} / {remainingToNextLevel.target}{" "}
                            qualified
                          </span>
                        </div>
                        <div className="h-2.5 rounded-full bg-muted overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-sky-500 to-indigo-500 transition-all duration-300"
                            style={{ width: `${remainingToNextLevel.pct}%` }}
                          />
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          {remainingToNextLevel.remaining === 0
                            ? "Milestone reached — automatic upgrade checks on next verified billing."
                            : `${remainingToNextLevel.remaining} more qualified direct ${
                                remainingToNextLevel.remaining === 1 ? "referral" : "referrals"
                              } to reach Level ${nextTier.level}.`}
                        </p>
                      </>
                    ) : (
                      <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-3.5 py-2.5 text-emerald-700 dark:text-emerald-300 font-mono font-semibold">
                        Final Tier Reached ({formatBps(currentTier?.rateBps)} Maximum Rate)
                      </div>
                    )}

                    {account.manualOverride ? (
                      <p className="text-[11px] font-mono text-amber-600 dark:text-amber-400">
                        Admin Override Active ({account.manualOverride.policy}): Auto calculation L
                        {account.autoCalculatedLevel}
                      </p>
                    ) : null}
                  </div>
                </div>

                <div className="pt-3 border-t border-border flex flex-wrap gap-2">
                  <Link to="/dashboard/referrals/referrals-commissions?tab=referrals">
                    <Button variant="outline" size="sm" className="cta-btn-outline text-xs h-8">
                      View My Referrals
                    </Button>
                  </Link>
                  <Link to="/dashboard/referrals/referrals-commissions?tab=commissions">
                    <Button variant="outline" size="sm" className="cta-btn-outline text-xs h-8">
                      Commission Ledger
                    </Button>
                  </Link>
                  <Link to="/dashboard/referrals/wallet-withdrawals">
                    <Button
                      size="sm"
                      className="cta-btn bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 text-xs h-8 gap-1.5"
                    >
                      Wallet &amp; Withdrawals <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  </Link>
                </div>
              </div>
            </div>

            {/* Active Plan Commission Table */}
            <CommissionStructureTable
              title={`Your ${String(account.subscriptionPlan).toUpperCase()} Plan Commission Structure`}
              tiers={data?.structure || []}
              highlightLevel={account.currentLevel}
            />

            {/* Real Database Performance Charts with Date Window Control */}
            <section aria-labelledby="performance-charts-heading" className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 id="performance-charts-heading" className="text-sm font-bold text-foreground">
                    Referral &amp; Commission Analytics
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Live backend series across your attributed referrals and ledger commissions
                  </p>
                </div>
                <div className="flex items-center gap-1 p-1 bg-muted/60 rounded-lg border border-border self-start sm:self-auto">
                  {(["7d", "30d", "90d", "all"] as ChartWindow[]).map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setChartWindow(w)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        chartWindow === w
                          ? "bg-background text-foreground shadow-sm"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {w === "all" ? "All Time" : w.toUpperCase()}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="premium-card card-glow-sky animate-enter rounded-2xl p-5 space-y-3">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                      Direct Signups &amp; Qualified Conversions
                    </h3>
                    <p className="text-[11px] text-muted-foreground">
                      Daily attributed signups vs verified paying referrals
                    </p>
                  </div>
                  {filteredRegSeries.length === 0 ? (
                    <p className="py-10 text-center text-xs text-muted-foreground">
                      No attribution events recorded for the selected window.
                    </p>
                  ) : (
                    <div className="h-56 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={filteredRegSeries}
                          margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" className="stroke-border/60" />
                          <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                          <YAxis allowDecimals={false} tick={{ fontSize: 10 }} />
                          <Tooltip />
                          <Bar
                            dataKey="registrations"
                            name="Signups"
                            fill="hsl(var(--primary))"
                            radius={[4, 4, 0, 0]}
                          />
                          <Bar
                            dataKey="qualified"
                            name="Qualified"
                            fill="#10b981"
                            radius={[4, 4, 0, 0]}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>

                <div className="premium-card card-glow-emerald animate-enter rounded-2xl p-5 space-y-3">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                      Commission Earnings Trend ({wallet?.currency || "USD"})
                    </h3>
                    <p className="text-[11px] text-muted-foreground">
                      Non-reversed verified ledger commissions
                    </p>
                  </div>
                  {filteredEarnSeries.length === 0 ? (
                    <p className="py-10 text-center text-xs text-muted-foreground">
                      No commission earnings recorded for the selected window.
                    </p>
                  ) : (
                    <div className="h-56 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart
                          data={filteredEarnSeries}
                          margin={{ top: 8, right: 8, left: -12, bottom: 0 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" className="stroke-border/60" />
                          <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                          <YAxis tick={{ fontSize: 10 }} />
                          <Tooltip
                            formatter={(v: any) => [`$${Number(v).toFixed(2)}`, "Earnings"]}
                          />
                          <Area
                            type="monotone"
                            dataKey="earningsUsd"
                            name="Earned"
                            stroke="#10b981"
                            fill="#10b981"
                            fillOpacity={0.18}
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>
              </div>
            </section>

            {/* Recent Activity Split */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="premium-card card-glow-sky animate-enter rounded-2xl overflow-hidden">
                <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                    Recent Direct Referrals
                  </h3>
                  <Link
                    to="/dashboard/referrals/referrals-commissions?tab=referrals"
                    className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
                  >
                    View all
                  </Link>
                </div>
                {(data?.recentReferrals || []).length === 0 ? (
                  <p className="p-4 text-xs text-muted-foreground">
                    No direct referrals attributed yet. Share your referral link to start tracking
                    signups.
                  </p>
                ) : (
                  <div className="divide-y divide-border/60 text-xs">
                    {data.recentReferrals.map((r: any) => (
                      <div key={r.id} className="px-4 py-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-mono font-semibold truncate text-foreground">
                            {r.customerRef || r.referredUsername || "Customer"} · {r.referralCode}
                          </p>
                          <p className="text-[11px] text-muted-foreground font-mono tabular-nums">
                            Plan: <span className="capitalize">{r.referredPlan || "pending"}</span>{" "}
                            · {formatDateTime(r.attributedAt)}
                          </p>
                        </div>
                        <StatusTag status={r.qualificationStatus} />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="premium-card card-glow-violet animate-enter rounded-2xl overflow-hidden">
                <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                    Recent Commissions
                  </h3>
                  <Link
                    to="/dashboard/referrals/referrals-commissions?tab=commissions"
                    className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
                  >
                    View all
                  </Link>
                </div>
                {(data?.recentCommissions || []).length === 0 ? (
                  <p className="p-4 text-xs text-muted-foreground">
                    No commissions recorded yet. Eligible commissions post automatically once
                    referred subscriptions clear payment verification.
                  </p>
                ) : (
                  <div className="divide-y divide-border/60 text-xs">
                    {data.recentCommissions.map((c: any) => (
                      <div key={c.id} className="px-4 py-3 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-mono font-semibold tabular-nums text-foreground">
                            {formatCents(c.commissionAmountCents, c.currency)} (
                            {formatBps(c.rateBps)})
                          </p>
                          <p className="text-[11px] font-mono text-muted-foreground">
                            Level {c.commissionLevel} · {c.referredCustomerRef}
                          </p>
                        </div>
                        <StatusTag status={c.status} />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        {/* Notifications & Code History Sheet */}
        <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
          <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
            <SheetHeader>
              <SheetTitle>Referral Notifications &amp; Preferences</SheetTitle>
              <SheetDescription>
                Manage referral alert toggles, mark activity as read, and inspect your referral
                code history.
              </SheetDescription>
            </SheetHeader>

            {settingsLoading && !settingsData ? (
              <div className="py-8 text-xs text-muted-foreground">
                Loading preferences and activity feed...
              </div>
            ) : (
              <div className="space-y-6 mt-5 text-xs">
                <div className="glass-card card-glow-sky rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-bold uppercase tracking-wider text-foreground">
                      Alert Preferences
                    </h4>
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleSavePrefs}
                      disabled={savingPrefs}
                      className="cta-btn bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 h-8 gap-1.5"
                    >
                      <Save className="h-3.5 w-3.5" /> {savingPrefs ? "Saving..." : "Save"}
                    </Button>
                  </div>
                  <div className="divide-y divide-border/60">
                    <div className="py-2.5 flex items-center justify-between gap-3">
                      <div>
                        <p className="font-semibold text-foreground">In-App Alerts</p>
                        <p className="text-muted-foreground text-[11px]">
                          Show referral events in your activity feed.
                        </p>
                      </div>
                      <Switch checked={inAppAlerts} onCheckedChange={setInAppAlerts} />
                    </div>
                    <div className="py-2.5 flex items-center justify-between gap-3">
                      <div>
                        <p className="font-semibold text-foreground">Email Alerts</p>
                        <p className="text-muted-foreground text-[11px]">
                          Receive application and payout email updates.
                        </p>
                      </div>
                      <Switch checked={emailAlerts} onCheckedChange={setEmailAlerts} />
                    </div>
                    <div className="py-2.5 flex items-center justify-between gap-3">
                      <div>
                        <p className="font-semibold text-foreground">Direct Referral Signups</p>
                        <p className="text-muted-foreground text-[11px]">
                          Alert when someone signs up with your code.
                        </p>
                      </div>
                      <Switch checked={referralSignups} onCheckedChange={setReferralSignups} />
                    </div>
                    <div className="py-2.5 flex items-center justify-between gap-3">
                      <div>
                        <p className="font-semibold text-foreground">Commission Releases</p>
                        <p className="text-muted-foreground text-[11px]">
                          Alert when pending holds clear to Available.
                        </p>
                      </div>
                      <Switch checked={commissionUpdates} onCheckedChange={setCommissionUpdates} />
                    </div>
                    <div className="py-2.5 flex items-center justify-between gap-3">
                      <div>
                        <p className="font-semibold text-foreground">
                          Withdrawal &amp; Payout Status
                        </p>
                        <p className="text-muted-foreground text-[11px]">
                          Alert at each withdrawal verification &amp; settlement stage.
                        </p>
                      </div>
                      <Switch checked={withdrawalUpdates} onCheckedChange={setWithdrawalUpdates} />
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-border overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-border flex items-center justify-between gap-2 bg-muted/30">
                    <h4 className="font-bold uppercase tracking-wider text-foreground">
                      Activity Notifications
                    </h4>
                    <div className="flex items-center gap-2">
                      <span className="font-mono tabular-nums text-muted-foreground">
                        {(settingsData?.notifications || []).filter((n: any) => !n.isRead).length}{" "}
                        unread
                      </span>
                      {(settingsData?.notifications || []).some((n: any) => !n.isRead) ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handleMarkAllRead}
                          className="h-7 px-2 text-[11px]"
                        >
                          Mark all read
                        </Button>
                      ) : null}
                    </div>
                  </div>
                  {(settingsData?.notifications || []).length === 0 ? (
                    <p className="p-4 text-muted-foreground">No referral notifications yet.</p>
                  ) : (
                    <div className="divide-y divide-border/60 max-h-64 overflow-y-auto">
                      {(settingsData?.notifications || []).map((n: any) => (
                        <div key={n.id} className="px-4 py-3 flex items-start justify-between gap-2">
                          <div>
                            <p
                              className={`font-semibold ${
                                n.isRead ? "text-muted-foreground" : "text-foreground"
                              }`}
                            >
                              {n.title}
                            </p>
                            <p className="text-muted-foreground mt-0.5">{n.message}</p>
                            <span className="text-[10px] font-mono tabular-nums text-muted-foreground block mt-1">
                              {formatDateTime(n.createdAt)}
                            </span>
                          </div>
                          {!n.isRead ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 px-2 text-xs shrink-0 gap-1"
                              onClick={() => handleMarkRead(n.id)}
                            >
                              <CheckCheck className="h-3 w-3" /> Read
                            </Button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-border overflow-hidden">
                  <div className="px-4 py-2.5 border-b border-border flex items-center justify-between bg-muted/30">
                    <h4 className="font-bold uppercase tracking-wider text-foreground">
                      Referral Code History
                    </h4>
                    <span className="font-mono tabular-nums text-muted-foreground">
                      Max Custom Changes: {settingsData?.maxCustomCodeChangesPerUser ?? 5}
                    </span>
                  </div>
                  {(settingsData?.codeHistory || []).length === 0 ? (
                    <p className="p-4 text-muted-foreground">No codes assigned yet.</p>
                  ) : (
                    <div className="divide-y divide-border/60">
                      {(settingsData?.codeHistory || []).map((c: any) => (
                        <div
                          key={c.id}
                          className="px-4 py-2.5 flex items-center justify-between gap-2"
                        >
                          <div>
                            <p className="font-mono font-bold text-foreground">{c.code}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {c.isCustom ? "Custom Slug" : "Auto Generated"} ·{" "}
                              {c.attributedCount} attributed · {c.qualifiedCount} qualified
                            </p>
                          </div>
                          <StatusTag status={c.status} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </SheetContent>
        </Sheet>
      </div>
    </UserPanelGate>
  );
};

export default UserReferralDashboard;

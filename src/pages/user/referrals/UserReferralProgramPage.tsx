import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  ArrowRight,
  Award,
  BadgePercent,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileCheck2,
  Gift,
  Info,
  Lock,
  RefreshCw,
  ScrollText,
  Send,
  Share2,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  UserCheck,
  XCircle,
} from "lucide-react";
import UserPanelGate from "@/components/UserPanelGate";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast";
import {
  PanelErrorState,
  PanelLoadingState,
  StatusTag,
} from "@/components/referrals/ReferralUi";
import {
  formatBps,
  formatCents,
  formatDateTime,
  LevelRuleTier,
  PaidReferralPlanTier,
  referralFetch,
  UserReferralProgramAccessResponse,
} from "@/lib/referralApi";

const AGREEMENT_TEXT =
  "I confirm that I have reviewed the GeFlow AI Referral Program terms and agree to follow the program rules, eligibility requirements, commission policies, and withdrawal conditions.";

function formatTargetDisplay(
  tier: LevelRuleTier,
  allTiers: LevelRuleTier[],
  plan: PaidReferralPlanTier
): string {
  if (typeof tier.progressionTarget === "number" && Number.isFinite(tier.progressionTarget)) {
    return `${tier.progressionTarget}`;
  }
  const prev = allTiers.find((t) => t.level === tier.level - 1);
  if (plan !== "monthly" && prev?.progressionTarget) {
    return `${prev.progressionTarget} (Final level)`;
  }
  return tier.milestoneLabel || "Final level";
}

function CommissionTierComparisonCard({
  title,
  plan,
  tiers,
  isUserPlan,
  isApprovedAccount,
  currentLevel,
}: {
  title: string;
  plan: PaidReferralPlanTier;
  tiers: LevelRuleTier[];
  isUserPlan: boolean;
  isApprovedAccount: boolean;
  currentLevel?: number;
}) {
  const sorted = useMemo(() => [...tiers].sort((a, b) => a.level - b.level), [tiers]);

  return (
    <div
      className={`glass-card animate-enter overflow-hidden flex flex-col ${
        isUserPlan ? "border-sky-500/50 card-glow-sky" : "card-glow-indigo"
      }`}
    >
      <div className="px-3.5 sm:px-4 py-3 sm:py-3.5 border-b border-border flex items-center justify-between gap-2 bg-muted/25">
        <div className="min-w-0">
          <h3 className="text-xs sm:text-sm font-semibold text-foreground truncate">{title}</h3>
          <p className="text-[11px] sm:text-xs text-muted-foreground mt-0.5">
            {isUserPlan
              ? isApprovedAccount
                ? "Your active commission schedule"
                : "Matches your current subscription"
              : "Direct referrer rate schedule"}
          </p>
        </div>
        {isUserPlan ? (
          <span className="text-[11px] font-semibold text-sky-600 dark:text-sky-400 whitespace-nowrap shrink-0">
            Your Plan
          </span>
        ) : null}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-[11px] sm:text-xs">
          <thead>
            <tr className="border-b border-border bg-muted/30 text-left text-muted-foreground">
              <th className="py-2 sm:py-2.5 px-2.5 sm:px-4 font-semibold">Level</th>
              <th className="py-2 sm:py-2.5 px-2.5 sm:px-4 font-semibold text-right">Commission</th>
              <th className="py-2 sm:py-2.5 px-2.5 sm:px-4 font-semibold text-right">
                Direct Target
              </th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((tier) => {
              const highlight =
                isApprovedAccount && isUserPlan && currentLevel === tier.level;
              return (
                <tr
                  key={tier.level}
                  className={`border-b border-border/60 last:border-0 transition-colors hover:bg-muted/35 ${
                    highlight ? "bg-sky-500/10 font-semibold" : ""
                  }`}
                >
                  <td className="py-2 sm:py-2.5 px-2.5 sm:px-4 font-mono tabular-nums text-foreground">
                    <span className="inline-flex items-center gap-1 sm:gap-1.5">
                      {highlight ? (
                        <CheckCircle2 className="h-3.5 w-3.5 text-sky-500 shrink-0" />
                      ) : null}
                      Level {tier.level}
                      {highlight ? " (Active)" : ""}
                    </span>
                  </td>
                  <td className="py-2 sm:py-2.5 px-2.5 sm:px-4 font-mono tabular-nums text-right font-semibold text-foreground">
                    {formatBps(tier.rateBps)}
                  </td>
                  <td className="py-2 sm:py-2.5 px-2.5 sm:px-4 font-mono tabular-nums text-right text-muted-foreground">
                    {formatTargetDisplay(tier, sorted, plan)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export const UserReferralProgramPage: React.FC = () => {
  const { toast } = useToast();
  const formRef = useRef<HTMLFormElement | null>(null);

  const [data, setData] = useState<UserReferralProgramAccessResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{
    message: string;
    kind: "auth" | "permission" | "network" | "config";
  } | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [requestedCode, setRequestedCode] = useState("");
  const [motivation, setMotivation] = useState("");
  const [agreementAccepted, setAgreementAccepted] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [justSubmittedId, setJustSubmittedId] = useState<string | null>(null);

  const [rulesExpanded, setRulesExpanded] = useState(false);
  const [mobileCommissionTab, setMobileCommissionTab] = useState<PaidReferralPlanTier>("monthly");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await referralFetch<UserReferralProgramAccessResponse>("/api/referrals/access");
      if (!res?.configSummary) {
        setError({
          message:
            "Referral program configuration is currently unavailable. Please retry in a moment.",
          kind: "config",
        });
        setData(res);
      } else {
        setData(res);
      }
    } catch (e: any) {
      const msg = String(e?.message || "Failed to load Referral Program details.");
      const lower = msg.toLowerCase();
      if (lower.includes("401") || lower.includes("authentication required") || lower.includes("session")) {
        setError({
          message: "Your session has expired or is unauthenticated. Please sign in again to continue.",
          kind: "auth",
        });
      } else if (lower.includes("403") || lower.includes("permission") || lower.includes("forbidden")) {
        setError({
          message: "You do not have permission to access referral program controls for this workspace.",
          kind: "permission",
        });
      } else {
        setError({
          message: msg,
          kind: "network",
        });
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openApplicationForm = () => {
    setFormOpen(true);
    setFormError(null);
    setTimeout(() => {
      formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!agreementAccepted) {
      setFormError("Please check the Referral Program Agreement box to continue.");
      return;
    }

    const cleanCode = requestedCode.trim().toUpperCase();
    if (cleanCode && !/^[A-Z0-9][A-Z0-9_-]{2,22}[A-Z0-9]$/.test(cleanCode)) {
      setFormError(
        "Custom referral code must be 4–24 characters using only letters, numbers, hyphens, or underscores."
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await referralFetch<{
        success: boolean;
        application?: { id: string };
      }>("/api/referrals/apply", {
        method: "POST",
        body: JSON.stringify({
          requestedCode: cleanCode || undefined,
          motivation: motivation.trim() || undefined,
          agreementAccepted: true,
        }),
      });

      setJustSubmittedId(res?.application?.id || "submitted");
      setRequestedCode("");
      setMotivation("");
      setAgreementAccepted(false);
      setFormOpen(false);
      toast({
        title: "Application submitted",
        description:
          "Your Referral Program application has been recorded and sent to GeFlow Tech administrators for review.",
      });
      await load();
    } catch (err: any) {
      const msg = err?.message || "Unable to submit your application.";
      setFormError(msg);
      toast({
        title: "Submission failed",
        description: msg,
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  };

  const sub = data?.subscription;
  const userProfile = data?.userProfile;
  const account = data?.account;
  const latestApp = data?.latestApplication;
  const eligibility = data?.eligibility;
  const cfg = data?.configSummary;
  const statusState = data?.statusState;
  const currentPlan = (sub?.plan || "free") as "free" | PaidReferralPlanTier;

  const isApprovedActive = statusState === "approved" && account?.status === "active";
  const canApply = Boolean(eligibility?.canApply);

  const planRows: Array<{
    plan: "free" | PaidReferralPlanTier;
    label: string;
    eligible: boolean;
  }> = useMemo(() => {
    const allowed = cfg?.eligiblePlans || ["monthly", "yearly", "lifetime"];
    return [
      { plan: "free", label: "Free", eligible: false },
      { plan: "monthly", label: "Monthly", eligible: allowed.includes("monthly") },
      { plan: "yearly", label: "Yearly", eligible: allowed.includes("yearly") },
      { plan: "lifetime", label: "Lifetime", eligible: allowed.includes("lifetime") },
    ];
  }, [cfg?.eligiblePlans]);

  const dynamicRulesList = useMemo(() => {
    const minW = formatCents(cfg?.withdrawals?.minAmountCents ?? 10000);
    const maxW = formatCents(cfg?.withdrawals?.maxAmountCents ?? 50000);
    const monthlyLimit = cfg?.withdrawals?.maxRequestsPerCalendarMonth ?? 1;
    const workingDays = cfg?.withdrawals?.processingTargetWorkingDays ?? 3;
    const holdDays = cfg?.holdingPeriodDays ?? 7;

    return [
      "Only eligible paid subscribers (Monthly, Yearly, or Lifetime) may apply for the referral program.",
      "Administrator review and approval are mandatory before referral codes or commissions are activated.",
      "Referral commissions are paid only for eligible, verified subscription payments.",
      `${
        cfg?.calculationRules?.baseDescription ||
        "Commission calculations use the verified subscription amount after discounts"
      } and exclude separately collected taxes, payment gateway fees, refunds, chargebacks, and ineligible charges.`,
      `Commissions remain Pending during the configured ${holdDays}-day validation and holding period before release.`,
      "Eligible commissions become Available only after holding-period and verification checks complete.",
      "Refunds, chargebacks, and verified fraud cases result in commission reversals through compensating ledger transactions.",
      "Only direct referrals generate commission — there are no multi-tier upline overrides.",
      "Referral code changes never silently overwrite existing referral attribution.",
      "Suspended accounts cannot generate new referral attributions or earn new commissions while historical financial records remain preserved.",
      `Referral withdrawal minimum is ${minW}.`,
      `Referral withdrawal maximum is ${maxW}.`,
      `A partner may submit at most ${monthlyLimit} withdrawal request per calendar month.`,
      `Payout processing targets within ${workingDays} working days, subject to verification and supported payout availability.`,
      "Referral commissions are maintained in a dedicated financial ledger separate from promotional tokens and subscription credits.",
    ];
  }, [cfg]);

  return (
    <UserPanelGate pageTitle="Referral Program" module="referrals">
      <div className="space-y-6 pb-8">
        {/* A. Page Header */}
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-border animate-enter">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="h-11 w-11 rounded-2xl border border-sky-500/25 bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
              <Gift className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
                Referral Program
              </h1>
              <p className="text-xs sm:text-sm text-muted-foreground mt-1 max-w-3xl leading-relaxed">
                Share GeFlow AI with other businesses and earn commissions when your referrals become
                eligible paying subscribers.
              </p>
            </div>
          </div>

          <div className="mobile-cta-row sm:flex-wrap shrink-0">
            {isApprovedActive ? (
              <Link to="/dashboard/referrals/dashboard" className="shrink-0">
                <Button
                  size="sm"
                  className="cta-btn h-8 sm:h-9 px-2.5 sm:px-3 text-[11px] sm:text-xs bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 gap-1.5 whitespace-nowrap shrink-0"
                >
                  Open Referral Dashboard
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </Link>
            ) : null}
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

        {/* Loading State */}
        {loading ? (
          <PanelLoadingState label="Verifying subscription eligibility, application status, and program rules..." />
        ) : error ? (
          <div className="space-y-4">
            <PanelErrorState message={error.message} onRetry={load} />
            {error.kind === "auth" ? (
              <div className="glass-card p-4 flex items-center justify-between gap-4">
                <p className="text-xs text-muted-foreground">
                  Sign in again to reload your authenticated workspace referral profile.
                </p>
                <Link to="/login">
                  <Button size="sm" className="cta-btn whitespace-nowrap">
                    Sign In
                  </Button>
                </Link>
              </div>
            ) : null}
          </div>
        ) : data && cfg ? (
          <div className="space-y-6">
            {/* Post-Submit Confirmation Banner */}
            {justSubmittedId && statusState === "pending" ? (
              <div
                role="status"
                className="glass-card card-glow-emerald rounded-2xl border-emerald-500/40 bg-emerald-500/5 p-4 flex items-start gap-3 animate-enter"
              >
                <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div className="text-xs space-y-1">
                  <p className="font-semibold text-foreground">
                    Referral Program Application Confirmed ({justSubmittedId})
                  </p>
                  <p className="text-muted-foreground">
                    Your application was verified and recorded. GeFlow Tech administrators have been
                    notified for review.
                  </p>
                </div>
              </div>
            ) : null}

            {/* B. Referral Program Status Card */}
            <section aria-labelledby="referral-status-heading" className="space-y-4">
              {statusState === "eligible_not_applied" ? (
                <div className="glass-card card-glow-sky animate-enter rounded-2xl border-sky-500/35 bg-sky-500/[0.04] p-6">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                    <div className="flex items-start gap-4">
                      <div className="h-11 w-11 rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400 border border-sky-500/25 flex items-center justify-center shrink-0">
                        <UserCheck className="h-5 w-5" />
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <h2 id="referral-status-heading" className="text-base font-bold text-foreground">
                            Eligible to Apply
                          </h2>
                          <StatusTag status="eligible" />
                        </div>
                        <p className="text-xs sm:text-sm text-muted-foreground max-w-2xl leading-relaxed">
                          Your workspace is on an active{" "}
                          <span className="font-semibold text-foreground capitalize">
                            {currentPlan}
                          </span>{" "}
                          subscription. You must submit a Referral Program application and receive
                          admin approval before your referral code and commission tracking are
                          activated.
                        </p>
                      </div>
                    </div>
                    <Button
                      type="button"
                      onClick={openApplicationForm}
                      className="cta-btn bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 gap-2 whitespace-nowrap shrink-0"
                    >
                      Apply for Referral Program
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              ) : statusState === "pending" ? (
                <div className="glass-card card-glow-amber animate-enter rounded-2xl border-amber-500/40 bg-amber-500/[0.05] p-6">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="flex items-start gap-4">
                      <div className="h-11 w-11 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/25 flex items-center justify-center shrink-0">
                        <Clock className="h-5 w-5" />
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <h2 id="referral-status-heading" className="text-base font-bold text-foreground">
                            Application Under Review
                          </h2>
                          <StatusTag status={latestApp?.status || "pending"} />
                        </div>
                        <p className="text-xs sm:text-sm text-muted-foreground max-w-2xl leading-relaxed">
                          Submitted on{" "}
                          <span className="font-mono font-medium text-foreground">
                            {formatDateTime(latestApp?.createdAt)}
                          </span>{" "}
                          on your{" "}
                          <span className="font-semibold capitalize text-foreground">
                            {latestApp?.subscriptionPlan || currentPlan}
                          </span>{" "}
                          subscription. Your application is awaiting GeFlow Tech administrator review;
                          duplicate applications are disabled while review is pending.
                        </p>
                      </div>
                    </div>
                    <div className="text-xs text-amber-700 dark:text-amber-300 font-medium whitespace-nowrap shrink-0">
                      Pending Admin Review
                    </div>
                  </div>
                </div>
              ) : statusState === "approved" ? (
                <div className="glass-card card-glow-emerald animate-enter rounded-2xl border-emerald-500/40 bg-emerald-500/[0.05] p-6">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                    <div className="flex items-start gap-4">
                      <div className="h-11 w-11 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25 flex items-center justify-center shrink-0">
                        <CheckCircle2 className="h-5 w-5" />
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <h2 id="referral-status-heading" className="text-base font-bold text-foreground">
                            Approved
                          </h2>
                          <StatusTag status={account?.status || "active"} />
                        </div>
                        <p className="text-xs sm:text-sm text-muted-foreground max-w-2xl leading-relaxed">
                          Approved{" "}
                          <span className="font-mono font-medium text-foreground">
                            {formatDateTime(account?.approvedAt || latestApp?.reviewedAt)}
                          </span>{" "}
                          · Active Referral Account · Plan{" "}
                          <span className="font-semibold capitalize text-foreground">
                            {account?.subscriptionPlan || currentPlan}
                          </span>{" "}
                          · Level{" "}
                          <span className="font-mono font-semibold text-foreground">
                            {account?.currentLevel ?? 1}
                          </span>
                          {account?.activeCode ? (
                            <>
                              {" "}
                              · Code{" "}
                              <span className="font-mono font-bold text-foreground">
                                {account.activeCode}
                              </span>
                            </>
                          ) : null}
                        </p>
                      </div>
                    </div>
                    <Link to="/dashboard/referrals/dashboard" className="shrink-0">
                      <Button className="cta-btn bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white border-0 gap-2 whitespace-nowrap">
                        Open Referral Dashboard
                        <ArrowRight className="h-4 w-4" />
                      </Button>
                    </Link>
                  </div>
                </div>
              ) : statusState === "rejected" ? (
                <div className="glass-card card-glow-rose animate-enter rounded-2xl border-rose-500/40 bg-rose-500/[0.05] p-6">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                    <div className="flex items-start gap-4">
                      <div className="h-11 w-11 rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/25 flex items-center justify-center shrink-0">
                        <XCircle className="h-5 w-5" />
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <h2 id="referral-status-heading" className="text-base font-bold text-foreground">
                            Application Rejected
                          </h2>
                          <StatusTag status="rejected" />
                        </div>
                        {latestApp?.rejectionReason ? (
                          <p className="text-xs sm:text-sm text-foreground">
                            <span className="text-muted-foreground">Reason:</span>{" "}
                            {latestApp.rejectionReason}
                          </p>
                        ) : null}
                        <p className="text-xs text-muted-foreground">
                          Reviewed {formatDateTime(latestApp?.reviewedAt)} ·{" "}
                          {eligibility?.reapplicationAllowed
                            ? "Reapplication is permitted under current program eligibility rules."
                            : "Reapplication is currently unavailable for your account."}
                        </p>
                      </div>
                    </div>
                    {eligibility?.reapplicationAllowed ? (
                      <Button
                        type="button"
                        onClick={openApplicationForm}
                        className="cta-btn bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 gap-2 whitespace-nowrap shrink-0"
                      >
                        Apply for Referral Program
                        <ArrowRight className="h-4 w-4" />
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : statusState === "suspended" ? (
                <div className="glass-card card-glow-rose animate-enter rounded-2xl border-rose-500/40 bg-rose-500/[0.05] p-6">
                  <div className="flex items-start gap-4">
                    <div className="h-11 w-11 rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/25 flex items-center justify-center shrink-0">
                      <ShieldAlert className="h-5 w-5" />
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <h2 id="referral-status-heading" className="text-base font-bold text-foreground">
                          Account Suspended
                        </h2>
                        <StatusTag status="suspended" />
                      </div>
                      <p className="text-xs sm:text-sm text-muted-foreground max-w-2xl leading-relaxed">
                        Referral activities, link usage, and new commission earnings are currently
                        unavailable for your account. Your historical referral and application records
                        remain preserved.
                      </p>
                      {account?.suspensionReason ? (
                        <p className="text-xs text-foreground">
                          <span className="text-muted-foreground">Admin Note:</span>{" "}
                          {account.suspensionReason}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : (
                /* State 6 — Ineligible */
                <div className="glass-card card-glow-amber animate-enter rounded-2xl border-amber-500/40 bg-amber-500/[0.05] p-6">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                    <div className="flex items-start gap-4">
                      <div className="h-11 w-11 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/25 flex items-center justify-center shrink-0">
                        <Lock className="h-5 w-5" />
                      </div>
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <h2 id="referral-status-heading" className="text-base font-bold text-foreground">
                            Not Eligible
                          </h2>
                          <StatusTag status="ineligible" />
                        </div>
                        <p className="text-xs sm:text-sm text-muted-foreground max-w-2xl leading-relaxed">
                          {eligibility?.ineligibleReason ||
                            "An active Monthly, Yearly, or Lifetime paid subscription is required to apply for the GeFlow AI Referral Program."}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Qualifying plans:{" "}
                          <span className="font-semibold text-foreground capitalize">
                            {(cfg.eligiblePlans || ["monthly", "yearly", "lifetime"]).join(", ")}
                          </span>
                        </p>
                      </div>
                    </div>
                    {eligibility?.upgradeAvailable && eligibility?.upgradeRoute ? (
                      <Link to={eligibility.upgradeRoute} className="shrink-0">
                        <Button className="cta-btn bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white border-0 gap-2 whitespace-nowrap">
                          Upgrade Subscription
                          <ArrowRight className="h-4 w-4" />
                        </Button>
                      </Link>
                    ) : null}
                  </div>
                </div>
              )}

              {/* Authoritative Backend Status Summary Strip */}
              <div className="glass-card rounded-2xl p-3.5 sm:p-4 grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground">Subscription Plan</p>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold capitalize text-foreground">
                      {currentPlan}
                    </span>
                    <span className="text-xs text-muted-foreground">·</span>
                    <StatusTag status={sub?.status || "free"} />
                  </div>
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground">Program Eligibility</p>
                  <div className="flex items-center gap-2">
                    <StatusTag status={eligibility?.eligible ? "eligible" : "ineligible"} />
                  </div>
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground">Application Status</p>
                  <div className="flex items-center gap-2">
                    <StatusTag status={latestApp?.status || "not_applied"} />
                  </div>
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-medium text-muted-foreground">Referral Account</p>
                  <div className="flex items-center gap-2">
                    <StatusTag
                      status={
                        account?.status ||
                        (eligibility?.eligible ? "not_activated" : "ineligible")
                      }
                    />
                  </div>
                </div>
              </div>
            </section>

            {/* G. Application Form (shown when user opens it and backend allows application) */}
            {formOpen && canApply ? (
              <form
                ref={formRef}
                onSubmit={handleApply}
                aria-labelledby="application-form-heading"
                className="premium-card card-glow-sky animate-enter rounded-2xl p-6 space-y-5"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
                  <div>
                    <h2 id="application-form-heading" className="text-base font-bold text-foreground">
                      {latestApp?.status === "rejected"
                        ? "Reapply for the GeFlow AI Referral Program"
                        : "Referral Program Application"}
                    </h2>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Profile and subscription details are linked automatically from your
                      authenticated GeFlow AI account.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setFormOpen(false)}
                    className="cta-btn-outline self-start sm:self-auto"
                  >
                    Close Form
                  </Button>
                </div>

                {/* Prefilled Verified Identity & Account Information */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="ref-app-fullname"
                      className="text-xs font-semibold text-foreground block"
                    >
                      Full Name
                    </label>
                    <Input
                      id="ref-app-fullname"
                      value={userProfile?.fullName || sub?.fullName || ""}
                      readOnly
                      disabled
                      className="h-9 text-xs bg-muted/40"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="ref-app-email"
                      className="text-xs font-semibold text-foreground block"
                    >
                      Email Address
                    </label>
                    <Input
                      id="ref-app-email"
                      value={userProfile?.email || sub?.email || ""}
                      readOnly
                      disabled
                      className="h-9 text-xs bg-muted/40"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="ref-app-account"
                      className="text-xs font-semibold text-foreground block"
                    >
                      GeFlow AI Account &amp; Plan
                    </label>
                    <Input
                      id="ref-app-account"
                      value={`${(userProfile?.username || "Account")} · ${currentPlan.toUpperCase()} (${sub?.status || "active"})`}
                      readOnly
                      disabled
                      className="h-9 text-xs bg-muted/40 font-mono"
                    />
                  </div>
                </div>

                {/* Schema Optional Partner Fields */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="ref-app-code"
                      className="text-xs font-semibold text-foreground block"
                    >
                      Preferred Referral Code (Optional)
                    </label>
                    <Input
                      id="ref-app-code"
                      value={requestedCode}
                      onChange={(e) => setRequestedCode(e.target.value.toUpperCase())}
                      placeholder="Leave blank to auto-generate upon approval"
                      maxLength={24}
                      className="h-9 text-xs font-mono uppercase"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      4–24 uppercase letters, numbers, hyphens, or underscores. Subject to admin
                      approval.
                    </p>
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="ref-app-motivation"
                      className="text-xs font-semibold text-foreground block"
                    >
                      Promotion &amp; Business Channel Notes (Optional)
                    </label>
                    <Textarea
                      id="ref-app-motivation"
                      rows={2}
                      value={motivation}
                      onChange={(e) => setMotivation(e.target.value)}
                      placeholder="Describe how you plan to introduce businesses to GeFlow AI"
                      className="text-xs"
                    />
                  </div>
                </div>

                {/* Required Agreement Checkbox */}
                <div className="rounded-xl border border-border bg-muted/25 p-4">
                  <label className="flex items-start gap-3 cursor-pointer">
                    <Checkbox
                      id="ref-app-agreement"
                      checked={agreementAccepted}
                      onCheckedChange={(checked) => {
                        setAgreementAccepted(checked === true);
                        if (checked === true) setFormError(null);
                      }}
                      className="mt-0.5"
                    />
                    <span className="text-xs text-foreground leading-relaxed">
                      {AGREEMENT_TEXT}
                    </span>
                  </label>
                </div>

                {formError ? (
                  <div
                    role="alert"
                    className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-xs text-destructive flex items-center gap-2"
                  >
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    <span>{formError}</span>
                  </div>
                ) : null}

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                  <p className="text-xs text-muted-foreground">
                    Applications require GeFlow Tech admin verification before referral links unlock.
                  </p>
                  <Button
                    type="submit"
                    disabled={submitting || !agreementAccepted}
                    className="cta-btn bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 gap-2 whitespace-nowrap shrink-0"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {submitting ? "Submitting Application..." : "Submit Application"}
                  </Button>
                </div>
              </form>
            ) : null}

            {/* C. How the Referral Program Works */}
            <section aria-labelledby="how-it-works-heading" className="space-y-3.5">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                <div>
                  <h2 id="how-it-works-heading" className="text-base font-bold text-foreground">
                    How the Referral Program Works
                  </h2>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Admin review and approval are mandatory before any partner can share links or
                    earn referral commissions.
                  </p>
                </div>
              </div>

              <div className="stories-slider-lg-2col lg:grid-cols-4 gap-2.5 sm:gap-3.5 min-w-0">
                {[
                  {
                    step: "01",
                    title: "Apply",
                    body: "Submit your referral program application.",
                    icon: FileCheck2,
                    glow: "card-glow-sky",
                    iconClass: "bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20",
                  },
                  {
                    step: "02",
                    title: "Get Approved",
                    body: "The GeFlow Tech admin team reviews your application.",
                    icon: ShieldCheck,
                    glow: "card-glow-indigo",
                    iconClass:
                      "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/20",
                  },
                  {
                    step: "03",
                    title: "Share",
                    body: "After approval and activation, share your personal referral code or link.",
                    icon: Share2,
                    glow: "card-glow-violet",
                    iconClass:
                      "bg-violet-500/10 text-violet-600 dark:text-violet-400 border-violet-500/20",
                  },
                  {
                    step: "04",
                    title: "Earn",
                    body: "Receive commissions from eligible verified subscription purchases made through your direct referrals.",
                    icon: TrendingUp,
                    glow: "card-glow-emerald",
                    iconClass:
                      "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
                  },
                ].map((item, idx) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.step}
                      className={`glass-card ${item.glow} animate-enter stagger-${idx + 1} p-3.5 sm:p-5 flex flex-col gap-2 sm:gap-3 min-w-0`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`h-8 w-8 sm:h-9 sm:w-9 rounded-xl border flex items-center justify-center shrink-0 ${item.iconClass}`}
                        >
                          <Icon className="h-4 w-4" />
                        </span>
                        <span className="text-[11px] sm:text-xs font-mono font-semibold text-muted-foreground tabular-nums">
                          Step {item.step}
                        </span>
                      </div>
                      <div className="space-y-1 min-w-0">
                        <h3 className="text-xs sm:text-sm font-bold text-foreground truncate">{item.title}</h3>
                        <p className="text-[11px] sm:text-xs text-muted-foreground leading-relaxed">{item.body}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* D. Referral Commission Structure */}
            <section aria-labelledby="commission-structure-heading" className="space-y-3.5">
              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                <div>
                  <h2
                    id="commission-structure-heading"
                    className="text-base font-bold text-foreground"
                  >
                    Referral Commission Structure
                  </h2>
                  <p className="text-xs text-muted-foreground mt-0.5 max-w-3xl">
                    Your commission rate is determined by{" "}
                    <span className="font-semibold text-foreground">
                      your own active subscription plan
                    </span>{" "}
                    and current approved referral level — not the referred customer&apos;s plan. Only
                    direct referrals earn commission (no multi-level upline payouts); Level 5 is the
                    final level.
                  </p>
                </div>
              </div>

              {!isApprovedActive ? (
                <div className="rounded-xl border border-border bg-muted/30 px-4 py-3 flex items-start gap-2.5 text-xs text-muted-foreground">
                  <Info className="h-4 w-4 text-sky-500 shrink-0 mt-0.5" />
                  <span>
                    {statusState === "suspended"
                      ? "Your referral account is currently suspended. Commission structures below are shown for policy reference only and do not authorize new earnings."
                      : "Your account is not yet an approved active referral partner. These commission schedules become active only after admin approval and partner activation."}
                  </span>
                </div>
              ) : null}

              {/* Mobile & Tablet Segmented Commission Structure Switcher */}
              <div className="lg:hidden space-y-3" data-testid="referral-commission-mobile-switcher">
                <div className="inline-flex w-full sm:w-auto p-1 rounded-xl bg-muted border border-border gap-1">
                  {(["monthly", "yearly", "lifetime"] as const).map((tierKey) => (
                    <button
                      key={tierKey}
                      type="button"
                      onClick={() => setMobileCommissionTab(tierKey)}
                      className={`flex-1 sm:flex-initial px-3 py-1.5 rounded-lg text-xs font-semibold capitalize transition-all whitespace-nowrap ${
                        mobileCommissionTab === tierKey
                          ? "bg-background text-foreground shadow-xs border border-border/60"
                          : "text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {tierKey}
                    </button>
                  ))}
                </div>
                <CommissionTierComparisonCard
                  title={`${mobileCommissionTab.charAt(0).toUpperCase() + mobileCommissionTab.slice(1)} Subscription Commission Structure`}
                  plan={mobileCommissionTab}
                  tiers={cfg.allStructures?.[mobileCommissionTab] || []}
                  isUserPlan={currentPlan === mobileCommissionTab}
                  isApprovedAccount={isApprovedActive}
                  currentLevel={account?.currentLevel}
                />
              </div>

              {/* Desktop 3-Column Commission Structure Comparison */}
              <div className="hidden lg:grid lg:grid-cols-3 gap-4">
                <CommissionTierComparisonCard
                  title="Monthly Subscription Commission Structure"
                  plan="monthly"
                  tiers={cfg.allStructures?.monthly || []}
                  isUserPlan={currentPlan === "monthly"}
                  isApprovedAccount={isApprovedActive}
                  currentLevel={account?.currentLevel}
                />
                <CommissionTierComparisonCard
                  title="Yearly Subscription Commission Structure"
                  plan="yearly"
                  tiers={cfg.allStructures?.yearly || []}
                  isUserPlan={currentPlan === "yearly"}
                  isApprovedAccount={isApprovedActive}
                  currentLevel={account?.currentLevel}
                />
                <CommissionTierComparisonCard
                  title="Lifetime Subscription Commission Structure"
                  plan="lifetime"
                  tiers={cfg.allStructures?.lifetime || []}
                  isUserPlan={currentPlan === "lifetime"}
                  isApprovedAccount={isApprovedActive}
                  currentLevel={account?.currentLevel}
                />
              </div>
            </section>

            {/* E. Referral Discount Benefits & F. Referral Eligibility Requirements */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* E. Referral Discount Benefits */}
              <section
                aria-labelledby="discount-benefits-heading"
                className="glass-card card-glow-violet animate-enter overflow-hidden flex flex-col"
              >
                <div className="px-3.5 sm:px-5 py-3.5 sm:py-4 border-b border-border flex items-center gap-3">
                  <div className="h-9 w-9 rounded-xl bg-violet-500/10 text-violet-600 dark:text-violet-400 border border-violet-500/20 flex items-center justify-center shrink-0">
                    <BadgePercent className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 id="discount-benefits-heading" className="text-xs sm:text-sm font-bold text-foreground">
                      Referral Discount Benefits
                    </h2>
                    <p className="text-[11px] sm:text-xs text-muted-foreground">
                      Checkout discounts granted to qualifying referred customers
                    </p>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] sm:text-xs">
                    <thead>
                      <tr className="border-b border-border bg-muted/30 text-left text-muted-foreground">
                        <th className="py-2 sm:py-2.5 px-3 sm:px-5 font-semibold">Referred Plan</th>
                        <th className="py-2 sm:py-2.5 px-3 sm:px-5 font-semibold text-right">Discount</th>
                        <th className="py-2 sm:py-2.5 px-3 sm:px-5 font-semibold text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[
                        {
                          key: "monthly" as const,
                          label: "Monthly",
                          bps: cfg.discounts?.monthlyReferralDiscountBps ?? 1000,
                          enabled: cfg.discounts?.discountActivationStatus?.monthly !== false,
                        },
                        {
                          key: "yearly" as const,
                          label: "Yearly",
                          bps: cfg.discounts?.yearlyReferralDiscountBps ?? 2000,
                          enabled: cfg.discounts?.discountActivationStatus?.yearly !== false,
                        },
                        {
                          key: "lifetime" as const,
                          label: "Lifetime",
                          bps: cfg.discounts?.lifetimeReferralDiscountBps ?? 3000,
                          enabled: cfg.discounts?.discountActivationStatus?.lifetime !== false,
                        },
                      ].map((row) => (
                        <tr
                          key={row.key}
                          className="border-b border-border/60 last:border-0 hover:bg-muted/30 transition-colors"
                        >
                          <td className="py-2.5 sm:py-3 px-3 sm:px-5 font-medium text-foreground">{row.label}</td>
                          <td className="py-2.5 sm:py-3 px-3 sm:px-5 font-mono tabular-nums text-right font-semibold text-foreground">
                            {formatBps(row.bps)}
                          </td>
                          <td className="py-2.5 sm:py-3 px-3 sm:px-5 text-right">
                            <StatusTag status={row.enabled ? "active" : "disabled"} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="px-3.5 sm:px-5 py-3 sm:py-3.5 border-t border-border bg-muted/15 text-[11px] sm:text-xs text-muted-foreground space-y-1">
                  <p>
                    Referral discounts and referrer commissions follow separate backend financial
                    rules.
                  </p>
                  <p>
                    Discounts are configured centrally and apply only when attribution and checkout
                    eligibility pass server-side verification
                    {cfg.discounts?.preventDiscountStacking
                      ? " (cannot be combined with promotional coupon codes)."
                      : "."}
                  </p>
                </div>
              </section>

              {/* F. Referral Eligibility Requirements */}
              <section
                aria-labelledby="eligibility-requirements-heading"
                className="glass-card card-glow-emerald animate-enter overflow-hidden flex flex-col"
              >
                <div className="px-3.5 sm:px-5 py-3.5 sm:py-4 border-b border-border flex items-center gap-3">
                  <div className="h-9 w-9 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 flex items-center justify-center shrink-0">
                    <Award className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <h2
                      id="eligibility-requirements-heading"
                      className="text-xs sm:text-sm font-bold text-foreground"
                    >
                      Referral Eligibility Requirements
                    </h2>
                    <p className="text-[11px] sm:text-xs text-muted-foreground">
                      Your active plan: <span className="font-semibold capitalize">{currentPlan}</span>
                    </p>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] sm:text-xs">
                    <thead>
                      <tr className="border-b border-border bg-muted/30 text-left text-muted-foreground">
                        <th className="py-2 sm:py-2.5 px-3 sm:px-5 font-semibold">Subscription Plan</th>
                        <th className="py-2 sm:py-2.5 px-3 sm:px-5 font-semibold text-right">Eligibility</th>
                      </tr>
                    </thead>
                    <tbody>
                      {planRows.map((row) => {
                        const isMine = currentPlan === row.plan;
                        return (
                          <tr
                            key={row.plan}
                            className={`border-b border-border/60 last:border-0 transition-colors hover:bg-muted/30 ${
                              isMine ? "bg-sky-500/[0.06]" : ""
                            }`}
                          >
                            <td className="py-2.5 sm:py-3 px-3 sm:px-5 font-medium text-foreground">
                              {row.label}
                              {isMine ? (
                                <span className="ml-1.5 sm:ml-2 text-[10px] sm:text-[11px] font-semibold text-sky-600 dark:text-sky-400">
                                  · Your Plan
                                </span>
                              ) : null}
                            </td>
                            <td className="py-2.5 sm:py-3 px-3 sm:px-5 text-right">
                              <StatusTag status={row.eligible ? "eligible" : "ineligible"} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <ul className="px-3.5 sm:px-5 py-3 sm:py-3.5 border-t border-border bg-muted/15 text-[11px] sm:text-xs text-muted-foreground space-y-1.5 list-disc list-inside">
                  <li>A valid, active paid subscription is required before applying.</li>
                  <li>Every eligible user must submit an application and receive admin approval.</li>
                  <li>Free subscribers cannot participate or earn referral commissions.</li>
                  <li>
                    Suspended accounts cannot generate new commissions, while historical financial
                    records remain preserved.
                  </li>
                </ul>
              </section>
            </div>

            {/* H. Referral Program Rules & Conditions (Collapsible) */}
            <section
              aria-labelledby="rules-conditions-heading"
              className="glass-card card-glow-indigo animate-enter overflow-hidden"
            >
              <button
                type="button"
                aria-expanded={rulesExpanded}
                onClick={() => setRulesExpanded((prev) => !prev)}
                className="w-full px-3.5 sm:px-5 py-3.5 sm:py-4 flex items-center justify-between gap-2.5 sm:gap-4 text-left hover:bg-muted/30 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                  <div className="h-8 w-8 sm:h-9 sm:w-9 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20 flex items-center justify-center shrink-0">
                    <ScrollText className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <h2 id="rules-conditions-heading" className="text-xs sm:text-sm font-bold text-foreground truncate">
                      Referral Program Rules &amp; Conditions
                    </h2>
                    <p className="text-[11px] sm:text-xs text-muted-foreground mt-0.5 line-clamp-2 sm:line-clamp-none">
                      Effective policy rules synchronized from active GeFlow AI program settings
                      {cfg.version ? ` (v${cfg.version})` : ""}.
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 sm:gap-1.5 text-[11px] sm:text-xs font-medium text-foreground whitespace-nowrap shrink-0">
                  <span className="sm:hidden">{rulesExpanded ? "Hide" : "15 Rules"}</span>
                  <span className="hidden sm:inline">{rulesExpanded ? "Hide Terms" : "View 15 Program Rules"}</span>
                  {rulesExpanded ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                </span>
              </button>

              {rulesExpanded ? (
                <div className="px-3.5 sm:px-5 pb-4 sm:pb-5 pt-2 border-t border-border">
                  <ol className="space-y-2 sm:space-y-2.5 text-[11px] sm:text-xs text-muted-foreground list-decimal list-inside">
                    {dynamicRulesList.map((rule, i) => (
                      <li key={i} className="leading-relaxed">
                        <span className="text-foreground/90">{rule}</span>
                      </li>
                    ))}
                  </ol>
                </div>
              ) : null}
            </section>

            {/* Application Review History (preserved for user transparency across all states) */}
            {(data.applicationHistory || []).length > 0 ? (
              <section
                aria-labelledby="application-history-heading"
                className="glass-card card-glow-sky animate-enter overflow-hidden"
              >
                <div className="px-5 py-3.5 border-b border-border flex items-center justify-between">
                  <h2
                    id="application-history-heading"
                    className="text-xs font-bold uppercase tracking-wider text-foreground"
                  >
                    Your Application History
                  </h2>
                  <span className="text-xs font-mono tabular-nums text-muted-foreground">
                    {data.applicationHistory.length}{" "}
                    {data.applicationHistory.length === 1 ? "record" : "records"}
                  </span>
                </div>
                <div className="divide-y divide-border/60 text-xs">
                  {data.applicationHistory.map((app) => (
                    <div
                      key={app.id}
                      className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="space-y-0.5">
                        <p className="font-mono font-semibold text-foreground">
                          {app.id} · Plan:{" "}
                          <span className="capitalize">{app.subscriptionPlan}</span>
                          {app.requestedCode ? ` · Requested Code: ${app.requestedCode}` : ""}
                        </p>
                        {app.rejectionReason ? (
                          <p className="text-rose-600 dark:text-rose-400">
                            Rejection Reason: {app.rejectionReason}
                          </p>
                        ) : null}
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <StatusTag status={app.status} />
                        <span className="font-mono tabular-nums text-muted-foreground">
                          {formatDateTime(app.createdAt)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}
          </div>
        ) : null}
      </div>
    </UserPanelGate>
  );
};

export default UserReferralProgramPage;

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  Bot,
  Clock,
  Cpu,
  Download,
  Eye,
  FileText,
  History,
  Lock,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sliders,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useToast } from "@/hooks/use-toast";
import {
  CommissionStructureTable,
  KpiStrip,
  PanelEmptyState,
  PanelErrorState,
  PanelLoadingState,
  ReferralPageHeader,
  SearchFilterBar,
  StatusTag,
} from "@/components/referrals/ReferralUi";
import {
  exportRowsToCsv,
  exportSummaryToPdf,
  formatCents,
  formatDateTime,
  PaidReferralPlanTier,
  referralFetch,
  ReferralRuleConfig,
} from "@/lib/referralApi";

const REPORT_CATEGORIES: {
  key: string;
  label: string;
  reports: { key: string; label: string }[];
}[] = [
  {
    key: "summary",
    label: "Executive Summary",
    reports: [{ key: "summary", label: "Referral Program Summary" }],
  },
  {
    key: "referral",
    label: "Referral Reports",
    reports: [
      { key: "referral_registrations", label: "Referral Registrations" },
      { key: "qualified_referrals", label: "Qualified Referrals" },
      { key: "referral_conversion", label: "Referral Conversion Rate" },
      { key: "code_performance", label: "Referral Code Performance" },
      { key: "referrer_subscription_performance", label: "Referrer Performance by Subscription" },
    ],
  },
  {
    key: "commission",
    label: "Commission Reports",
    reports: [
      { key: "commission_generated", label: "Commissions Generated" },
      { key: "pending_commissions", label: "Pending Commission Liability" },
      { key: "available_commissions", label: "Available Commissions" },
      { key: "reversed_commissions", label: "Reversed / Cancelled Commissions" },
      { key: "commission_by_plan", label: "Commission by Referrer Plan" },
      { key: "commission_by_level", label: "Commission by Level (L1–L5)" },
      { key: "commission_lifecycle", label: "Commission Lifecycle Timing" },
      { key: "discount_impact", label: "Referral Discount Impact" },
    ],
  },
  {
    key: "wallet",
    label: "Wallet & Liability",
    reports: [
      { key: "available_wallet_liability", label: "Available Wallet Liability" },
      { key: "pending_commission_liability", label: "Pending Commission Liability" },
      { key: "reserved_withdrawal_funds", label: "Reserved Withdrawal Funds" },
      { key: "lifetime_earnings", label: "Lifetime Partner Earnings" },
      { key: "ledger_adjustments", label: "Authorized Ledger Adjustments" },
      { key: "wallet_reconciliation", label: "Wallet-to-Ledger Reconciliation" },
    ],
  },
  {
    key: "withdrawal",
    label: "Withdrawal Reports",
    reports: [
      { key: "withdrawal_requests", label: "All Withdrawal Requests" },
      { key: "pending_withdrawals", label: "Pending Withdrawals" },
      { key: "paid_withdrawals", label: "Paid Withdrawals" },
      { key: "failed_withdrawals", label: "Failed Withdrawals" },
      { key: "rejected_withdrawals", label: "Rejected & Cancelled Withdrawals" },
      { key: "processing_time", label: "Processing Time & 3-Day SLA" },
      { key: "provider_performance", label: "Payout Provider Performance" },
      { key: "withdrawal_payout_summary", label: "Withdrawal & Payout Summary" },
    ],
  },
  {
    key: "risk",
    label: "Risk & Fraud",
    reports: [
      { key: "risk_cases", label: "All Risk & Fraud Cases" },
      { key: "referral_anomalies", label: "Referral Anomalies" },
      { key: "commission_anomalies", label: "Commission Anomalies & Clawbacks" },
      { key: "withdrawal_risk", label: "Withdrawal Risk Alerts" },
      { key: "high_risk_accounts", label: "High-Risk & Restricted Accounts" },
      { key: "resolved_false_positive_cases", label: "Resolved & False Positives" },
      { key: "eligibility_churn", label: "Eligibility & Subscription Churn" },
    ],
  },
  {
    key: "ai",
    label: "AI Operations & Audit",
    reports: [
      { key: "ai_agent_executions", label: "AI Agent Executions" },
      { key: "ai_agent_success_failure", label: "AI Agent Success / Failure Breakdown" },
      { key: "ai_automation_activity", label: "AI Automation Rules & Activity" },
      { key: "ai_usage_metrics", label: "AI Agent Latency & Metrics" },
      { key: "ai_provider_model_metrics", label: "AI Provider & Model Status" },
    ],
  },
];

const WEEKDAYS = [
  { day: 1, label: "Mon" },
  { day: 2, label: "Tue" },
  { day: 3, label: "Wed" },
  { day: 4, label: "Thu" },
  { day: 5, label: "Fri" },
  { day: 6, label: "Sat" },
  { day: 0, label: "Sun" },
];

const TIMEZONE_PRESETS = [
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Dubai",
  "Asia/Karachi",
  "Asia/Singapore",
  "Asia/Tokyo",
];

function formatCellValue(key: string, val: unknown): string {
  if (val === null || val === undefined) return "—";
  if (key.endsWith("Cents") && typeof val === "number") return formatCents(val);
  if (typeof val === "boolean") return val ? "Yes" : "No";
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

export const AdminSettingsAndAutomationPage: React.FC = () => {
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get("tab") || "settings";
  const [activeTab, setActiveTab] = useState<string>(
    ["settings", "agents", "risk", "reports"].includes(initialTab) ? initialTab : "settings"
  );

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);

  const hasPerm = useCallback(
    (required: string | string[]) => {
      if (permissions.includes("*")) return true;
      const list = Array.isArray(required) ? required : [required];
      return list.some((p) => permissions.includes(p));
    },
    [permissions]
  );

  // TAB 1: PROGRAM SETTINGS
  const [config, setConfig] = useState<ReferralRuleConfig | null>(null);
  const [configVersions, setConfigVersions] = useState<ReferralRuleConfig[]>([]);
  const [selectedVersion, setSelectedVersion] = useState<ReferralRuleConfig | null>(null);
  const [loadedTimezone, setLoadedTimezone] = useState("UTC");

  const [programEnabled, setProgramEnabled] = useState(true);
  const [newApplicationsEnabled, setNewApplicationsEnabled] = useState(true);
  const [newAttributionEnabled, setNewAttributionEnabled] = useState(true);
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [timezone, setTimezone] = useState("UTC");

  const [approvalRequired, setApprovalRequired] = useState(true);
  const [eligiblePlans, setEligiblePlans] = useState<PaidReferralPlanTier[]>(["monthly", "yearly", "lifetime"]);
  const [eligibilityExpiryPolicy, setEligibilityExpiryPolicy] = useState<
    "suspend_new_commissions_preserve_history" | "keep_active_grace_period"
  >("suspend_new_commissions_preserve_history");

  const [attributionFirstValidWins, setAttributionFirstValidWins] = useState(true);
  const [attributionLockOnSignup, setAttributionLockOnSignup] = useState(true);
  const [allowAdminReassign, setAllowAdminReassign] = useState(true);
  const [maxCodeChanges, setMaxCodeChanges] = useState("3");
  const [codeMinLen, setCodeMinLen] = useState("4");
  const [codeMaxLen, setCodeMaxLen] = useState("24");
  const [reservedWordsCsv, setReservedWordsCsv] = useState("");

  const [monthlyDiscountPct, setMonthlyDiscountPct] = useState("10");
  const [yearlyDiscountPct, setYearlyDiscountPct] = useState("20");
  const [lifetimeDiscountPct, setLifetimeDiscountPct] = useState("30");
  const [discountMonthlyActive, setDiscountMonthlyActive] = useState(true);
  const [discountYearlyActive, setDiscountYearlyActive] = useState(true);
  const [discountLifetimeActive, setDiscountLifetimeActive] = useState(true);
  const [preventDiscountStacking, setPreventDiscountStacking] = useState(true);
  const [applyOnRenewals, setApplyOnRenewals] = useState(false);

  const [minWithdrawUsd, setMinWithdrawUsd] = useState("100.00");
  const [maxWithdrawUsd, setMaxWithdrawUsd] = useState("500.00");
  const [maxRequestsPerMonth, setMaxRequestsPerMonth] = useState("1");
  const [processingWorkingDays, setProcessingWorkingDays] = useState("3");
  const [withdrawalCurrency, setWithdrawalCurrency] = useState("USD");
  const [supportedCurrenciesCsv, setSupportedCurrenciesCsv] = useState("USD");
  const [workingDays, setWorkingDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [publicHolidaysCsv, setPublicHolidaysCsv] = useState("");
  const [manualProcessingEnabled, setManualProcessingEnabled] = useState(true);
  const [payoutVerificationRequired, setPayoutVerificationRequired] = useState(true);
  const [automaticPayoutEnabled, setAutomaticPayoutEnabled] = useState(false);

  const [holdingDays, setHoldingDays] = useState("14");
  const [excludeTaxes, setExcludeTaxes] = useState(true);
  const [excludeGatewayFees, setExcludeGatewayFees] = useState(true);
  const [excludeRefunds, setExcludeRefunds] = useState(true);
  const [excludeNonSubscriptionCharges, setExcludeNonSubscriptionCharges] = useState(true);
  const [excludeAddOns, setExcludeAddOns] = useState(true);
  const [blockSelfReferral, setBlockSelfReferral] = useState(true);
  const [holdOnSuspiciousActivity, setHoldOnSuspiciousActivity] = useState(true);
  const [escalateThresholdScore, setEscalateThresholdScore] = useState("70");
  const [structurePreviewPlan, setStructurePreviewPlan] = useState<PaidReferralPlanTier>("monthly");

  const [publishDialogOpen, setPublishDialogOpen] = useState(false);
  const [publishReason, setPublishReason] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);
  const [pendingTabTarget, setPendingTabTarget] = useState<string | null>(null);

  const hydrateFormFromConfig = useCallback((cfg: ReferralRuleConfig, tz: string) => {
    setProgramEnabled(cfg.programEnabled);
    setNewApplicationsEnabled(cfg.newApplicationsEnabled !== false);
    setNewAttributionEnabled(cfg.newAttributionEnabled !== false);
    setMaintenanceMode(Boolean(cfg.maintenanceMode));
    setTimezone(tz || "UTC");
    setLoadedTimezone(tz || "UTC");

    setApprovalRequired(cfg.approvalRequired);
    setEligiblePlans(cfg.eligiblePlans || ["monthly", "yearly", "lifetime"]);
    setEligibilityExpiryPolicy(cfg.eligibilityExpiryPolicy);

    setAttributionFirstValidWins(cfg.attributionFirstValidWins);
    setAttributionLockOnSignup(cfg.attributionLockOnSignup);
    setAllowAdminReassign(cfg.allowAdminAttributionReassignment);
    setMaxCodeChanges(String(cfg.maxCustomCodeChangesPerUser ?? 3));
    setCodeMinLen(String(cfg.customCodeMinLength ?? 4));
    setCodeMaxLen(String(cfg.customCodeMaxLength ?? 24));
    setReservedWordsCsv((cfg.reservedWords || []).join(", "));

    setMonthlyDiscountPct((cfg.discounts.monthlyReferralDiscountBps / 100).toString());
    setYearlyDiscountPct((cfg.discounts.yearlyReferralDiscountBps / 100).toString());
    setLifetimeDiscountPct((cfg.discounts.lifetimeReferralDiscountBps / 100).toString());
    setDiscountMonthlyActive(cfg.discounts.discountActivationStatus?.monthly !== false);
    setDiscountYearlyActive(cfg.discounts.discountActivationStatus?.yearly !== false);
    setDiscountLifetimeActive(cfg.discounts.discountActivationStatus?.lifetime !== false);
    setPreventDiscountStacking(cfg.discounts.preventDiscountStacking);
    setApplyOnRenewals(Boolean(cfg.discounts.applyOnRenewals));

    setMinWithdrawUsd((cfg.withdrawals.minAmountCents / 100).toFixed(2));
    setMaxWithdrawUsd((cfg.withdrawals.maxAmountCents / 100).toFixed(2));
    setMaxRequestsPerMonth(String(cfg.withdrawals.maxRequestsPerCalendarMonth ?? 1));
    setProcessingWorkingDays(String(cfg.withdrawals.processingTargetWorkingDays ?? 3));
    setWithdrawalCurrency(cfg.withdrawals.currency || "USD");
    setSupportedCurrenciesCsv((cfg.withdrawals.supportedCurrencies || ["USD"]).join(", "));
    setWorkingDays(cfg.withdrawals.workingDays || [1, 2, 3, 4, 5]);
    setPublicHolidaysCsv((cfg.withdrawals.publicHolidays || []).join(", "));
    setManualProcessingEnabled(cfg.withdrawals.manualProcessingEnabled !== false);
    setPayoutVerificationRequired(cfg.withdrawals.payoutVerificationRequired !== false);
    setAutomaticPayoutEnabled(Boolean(cfg.withdrawals.automaticPayoutEnabled));

    setHoldingDays(String(cfg.holdingPeriodDays ?? 14));
    setExcludeTaxes(cfg.calculationRules.excludeTaxes);
    setExcludeGatewayFees(cfg.calculationRules.excludeGatewayFees);
    setExcludeRefunds(cfg.calculationRules.excludeRefunds);
    setExcludeNonSubscriptionCharges(cfg.calculationRules.excludeNonSubscriptionCharges);
    setExcludeAddOns(cfg.calculationRules.excludeAddOns);
    setBlockSelfReferral(cfg.riskRules.blockSelfReferral);
    setHoldOnSuspiciousActivity(cfg.riskRules.holdOnSuspiciousActivity);
    setEscalateThresholdScore(String(cfg.riskRules.escalateThresholdScore ?? 70));
  }, []);

  const resetSettingsGroup = (group: "general" | "eligibility" | "attribution" | "discounts" | "withdrawals" | "commission_risk") => {
    if (!config) return;
    if (group === "general") {
      setProgramEnabled(config.programEnabled);
      setNewApplicationsEnabled(config.newApplicationsEnabled !== false);
      setNewAttributionEnabled(config.newAttributionEnabled !== false);
      setMaintenanceMode(Boolean(config.maintenanceMode));
      setTimezone(loadedTimezone);
    } else if (group === "eligibility") {
      setApprovalRequired(config.approvalRequired);
      setEligiblePlans(config.eligiblePlans || ["monthly", "yearly", "lifetime"]);
      setEligibilityExpiryPolicy(config.eligibilityExpiryPolicy);
    } else if (group === "attribution") {
      setAttributionFirstValidWins(config.attributionFirstValidWins);
      setAttributionLockOnSignup(config.attributionLockOnSignup);
      setAllowAdminReassign(config.allowAdminAttributionReassignment);
      setMaxCodeChanges(String(config.maxCustomCodeChangesPerUser ?? 3));
      setCodeMinLen(String(config.customCodeMinLength ?? 4));
      setCodeMaxLen(String(config.customCodeMaxLength ?? 24));
      setReservedWordsCsv((config.reservedWords || []).join(", "));
    } else if (group === "discounts") {
      setMonthlyDiscountPct((config.discounts.monthlyReferralDiscountBps / 100).toString());
      setYearlyDiscountPct((config.discounts.yearlyReferralDiscountBps / 100).toString());
      setLifetimeDiscountPct((config.discounts.lifetimeReferralDiscountBps / 100).toString());
      setDiscountMonthlyActive(config.discounts.discountActivationStatus?.monthly !== false);
      setDiscountYearlyActive(config.discounts.discountActivationStatus?.yearly !== false);
      setDiscountLifetimeActive(config.discounts.discountActivationStatus?.lifetime !== false);
      setPreventDiscountStacking(config.discounts.preventDiscountStacking);
      setApplyOnRenewals(Boolean(config.discounts.applyOnRenewals));
    } else if (group === "withdrawals") {
      setMinWithdrawUsd((config.withdrawals.minAmountCents / 100).toFixed(2));
      setMaxWithdrawUsd((config.withdrawals.maxAmountCents / 100).toFixed(2));
      setMaxRequestsPerMonth(String(config.withdrawals.maxRequestsPerCalendarMonth ?? 1));
      setProcessingWorkingDays(String(config.withdrawals.processingTargetWorkingDays ?? 3));
      setWithdrawalCurrency(config.withdrawals.currency || "USD");
      setSupportedCurrenciesCsv((config.withdrawals.supportedCurrencies || ["USD"]).join(", "));
      setWorkingDays(config.withdrawals.workingDays || [1, 2, 3, 4, 5]);
      setPublicHolidaysCsv((config.withdrawals.publicHolidays || []).join(", "));
      setManualProcessingEnabled(config.withdrawals.manualProcessingEnabled !== false);
      setPayoutVerificationRequired(config.withdrawals.payoutVerificationRequired !== false);
      setAutomaticPayoutEnabled(Boolean(config.withdrawals.automaticPayoutEnabled));
    } else if (group === "commission_risk") {
      setHoldingDays(String(config.holdingPeriodDays ?? 14));
      setExcludeTaxes(config.calculationRules.excludeTaxes);
      setExcludeGatewayFees(config.calculationRules.excludeGatewayFees);
      setExcludeRefunds(config.calculationRules.excludeRefunds);
      setExcludeNonSubscriptionCharges(config.calculationRules.excludeNonSubscriptionCharges);
      setExcludeAddOns(config.calculationRules.excludeAddOns);
      setBlockSelfReferral(config.riskRules.blockSelfReferral);
      setHoldOnSuspiciousActivity(config.riskRules.holdOnSuspiciousActivity);
      setEscalateThresholdScore(String(config.riskRules.escalateThresholdScore ?? 70));
    }
    toast({ title: "Settings group reset to active published version" });
  };

  const isSettingsDirty = useMemo(() => {
    if (!config) return false;
    const normList = (arr: string[]) => arr.map((s) => s.trim().toLowerCase()).filter(Boolean).join(",");
    return (
      programEnabled !== config.programEnabled ||
      newApplicationsEnabled !== (config.newApplicationsEnabled !== false) ||
      newAttributionEnabled !== (config.newAttributionEnabled !== false) ||
      maintenanceMode !== Boolean(config.maintenanceMode) ||
      timezone !== loadedTimezone ||
      approvalRequired !== config.approvalRequired ||
      [...eligiblePlans].sort().join(",") !== [...(config.eligiblePlans || [])].sort().join(",") ||
      eligibilityExpiryPolicy !== config.eligibilityExpiryPolicy ||
      attributionFirstValidWins !== config.attributionFirstValidWins ||
      attributionLockOnSignup !== config.attributionLockOnSignup ||
      allowAdminReassign !== config.allowAdminAttributionReassignment ||
      Number(maxCodeChanges) !== config.maxCustomCodeChangesPerUser ||
      Number(codeMinLen) !== config.customCodeMinLength ||
      Number(codeMaxLen) !== config.customCodeMaxLength ||
      normList(reservedWordsCsv.split(",")) !== normList(config.reservedWords || []) ||
      Math.round(Number(monthlyDiscountPct || 0) * 100) !== config.discounts.monthlyReferralDiscountBps ||
      Math.round(Number(yearlyDiscountPct || 0) * 100) !== config.discounts.yearlyReferralDiscountBps ||
      Math.round(Number(lifetimeDiscountPct || 0) * 100) !== config.discounts.lifetimeReferralDiscountBps ||
      discountMonthlyActive !== (config.discounts.discountActivationStatus?.monthly !== false) ||
      discountYearlyActive !== (config.discounts.discountActivationStatus?.yearly !== false) ||
      discountLifetimeActive !== (config.discounts.discountActivationStatus?.lifetime !== false) ||
      preventDiscountStacking !== config.discounts.preventDiscountStacking ||
      applyOnRenewals !== Boolean(config.discounts.applyOnRenewals) ||
      Math.round(Number(minWithdrawUsd || 0) * 100) !== config.withdrawals.minAmountCents ||
      Math.round(Number(maxWithdrawUsd || 0) * 100) !== config.withdrawals.maxAmountCents ||
      Number(maxRequestsPerMonth) !== config.withdrawals.maxRequestsPerCalendarMonth ||
      Number(processingWorkingDays) !== config.withdrawals.processingTargetWorkingDays ||
      withdrawalCurrency.trim().toUpperCase() !== (config.withdrawals.currency || "USD").toUpperCase() ||
      [...workingDays].sort().join(",") !== [...(config.withdrawals.workingDays || [1, 2, 3, 4, 5])].sort().join(",") ||
      manualProcessingEnabled !== (config.withdrawals.manualProcessingEnabled !== false) ||
      payoutVerificationRequired !== (config.withdrawals.payoutVerificationRequired !== false) ||
      automaticPayoutEnabled !== Boolean(config.withdrawals.automaticPayoutEnabled) ||
      Number(holdingDays) !== config.holdingPeriodDays ||
      excludeTaxes !== config.calculationRules.excludeTaxes ||
      excludeGatewayFees !== config.calculationRules.excludeGatewayFees ||
      excludeRefunds !== config.calculationRules.excludeRefunds ||
      excludeNonSubscriptionCharges !== config.calculationRules.excludeNonSubscriptionCharges ||
      excludeAddOns !== config.calculationRules.excludeAddOns ||
      blockSelfReferral !== config.riskRules.blockSelfReferral ||
      holdOnSuspiciousActivity !== config.riskRules.holdOnSuspiciousActivity ||
      Number(escalateThresholdScore) !== config.riskRules.escalateThresholdScore
    );
  }, [
    config,
    programEnabled,
    newApplicationsEnabled,
    newAttributionEnabled,
    maintenanceMode,
    timezone,
    loadedTimezone,
    approvalRequired,
    eligiblePlans,
    eligibilityExpiryPolicy,
    attributionFirstValidWins,
    attributionLockOnSignup,
    allowAdminReassign,
    maxCodeChanges,
    codeMinLen,
    codeMaxLen,
    reservedWordsCsv,
    monthlyDiscountPct,
    yearlyDiscountPct,
    lifetimeDiscountPct,
    discountMonthlyActive,
    discountYearlyActive,
    discountLifetimeActive,
    preventDiscountStacking,
    applyOnRenewals,
    minWithdrawUsd,
    maxWithdrawUsd,
    maxRequestsPerMonth,
    processingWorkingDays,
    withdrawalCurrency,
    workingDays,
    manualProcessingEnabled,
    payoutVerificationRequired,
    automaticPayoutEnabled,
    holdingDays,
    excludeTaxes,
    excludeGatewayFees,
    excludeRefunds,
    excludeNonSubscriptionCharges,
    excludeAddOns,
    blockSelfReferral,
    holdOnSuspiciousActivity,
    escalateThresholdScore,
  ]);

  // TAB 2: AI AGENTS
  const [agents, setAgents] = useState<any[]>([]);
  const [executions, setExecutions] = useState<any[]>([]);
  const [agentMetrics, setAgentMetrics] = useState<any>(null);
  const [gatewayAudit, setGatewayAudit] = useState<any[]>([]);
  const [agentErrors, setAgentErrors] = useState<any[]>([]);
  const [providerSummary, setProviderSummary] = useState<any>(null);
  const [busyAgentId, setBusyAgentId] = useState<string | null>(null);

  const [runConfirmAgent, setRunConfirmAgent] = useState<any>(null);
  const [toggleConfirmAgent, setToggleConfirmAgent] = useState<any>(null);
  const [toggleReason, setToggleReason] = useState("");
  const [escalateAgent, setEscalateAgent] = useState<any>(null);
  const [escalateUserId, setEscalateUserId] = useState("");
  const [escalateSummary, setEscalateSummary] = useState("");
  const [escalateSeverity, setEscalateSeverity] = useState<"medium" | "high" | "critical">("high");

  const [agentDrawerDetail, setAgentDrawerDetail] = useState<any>(null);
  const [agentDrawerLoading, setAgentDrawerLoading] = useState(false);
  const [editAutoFreq, setEditAutoFreq] = useState<string>("realtime_event");
  const [editAutoRules, setEditAutoRules] = useState<any[]>([]);
  const [editEscalateHigh, setEditEscalateHigh] = useState(true);
  const [editEscalateFail, setEditEscalateFail] = useState(true);
  const [editSlaHours, setEditSlaHours] = useState("24");
  const [editRecipientsCsv, setEditRecipientsCsv] = useState("");
  const [agentConfigReason, setAgentConfigReason] = useState("");
  const [savingAgentConfig, setSavingAgentConfig] = useState(false);

  // TAB 3: RISK & FRAUD
  const [riskMetrics, setRiskMetrics] = useState<any>(null);
  const [riskRulesConfig, setRiskRulesConfig] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [riskReviewers, setRiskReviewers] = useState<string[]>([]);
  const [riskSearch, setRiskSearch] = useState("");
  const [severityFilter, setSeverityFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [riskStatusFilter, setRiskStatusFilter] = useState("all");
  const [reviewerFilter, setReviewerFilter] = useState("all");
  const [riskDateFrom, setRiskDateFrom] = useState("");
  const [riskDateTo, setRiskDateTo] = useState("");

  const [riskDetail, setRiskDetail] = useState<any>(null);
  const [riskDetailLoading, setRiskDetailLoading] = useState(false);
  const [riskActionModal, setRiskActionModal] = useState<{
    alertId: string;
    action:
      | "investigate"
      | "assign"
      | "note"
      | "escalate"
      | "hold"
      | "release_hold"
      | "suspend_account"
      | "reactivate_account"
      | "resolve"
      | "false_positive";
    title: string;
    description: string;
    reasonRequired: boolean;
  } | null>(null);
  const [riskActionReason, setRiskActionReason] = useState("");
  const [riskActionReviewer, setRiskActionReviewer] = useState("");
  const [riskActionSeverity, setRiskActionSeverity] = useState<"medium" | "high" | "critical">("high");
  const [busyRisk, setBusyRisk] = useState(false);

  // TAB 4: REPORTS & AUDIT
  const [reportCategory, setReportCategory] = useState("summary");
  const [reportType, setReportType] = useState("summary");
  const [repDateFrom, setRepDateFrom] = useState("");
  const [repDateTo, setRepDateTo] = useState("");
  const [repPlan, setRepPlan] = useState("all");
  const [repLevel, setRepLevel] = useState("all");
  const [repCurrency, setRepCurrency] = useState("all");
  const [report, setReport] = useState<any>(null);
  const [reportJobs, setReportJobs] = useState<any[]>([]);
  const [reportLoading, setReportLoading] = useState(false);

  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [auditEntityTypes, setAuditEntityTypes] = useState<string[]>([]);
  const [auditSearch, setAuditSearch] = useState("");
  const [actorFilter, setActorFilter] = useState("all");
  const [resultFilter, setResultFilter] = useState("all");
  const [entityTypeFilter, setEntityTypeFilter] = useState("all");
  const [auditDateFrom, setAuditDateFrom] = useState("");
  const [auditDateTo, setAuditDateTo] = useState("");
  const [auditDetail, setAuditDetail] = useState<any>(null);
  const [auditDetailLoading, setAuditDetailLoading] = useState(false);

  const buildReportQuery = useCallback(
    (type: string, recordJob = false) => {
      const sp = new URLSearchParams();
      if (repDateFrom) sp.set("dateFrom", repDateFrom);
      if (repDateTo) sp.set("dateTo", repDateTo);
      if (repPlan !== "all") sp.set("plan", repPlan);
      if (repLevel !== "all") sp.set("level", repLevel);
      if (repCurrency !== "all") sp.set("currency", repCurrency);
      if (recordJob) sp.set("recordJob", "1");
      const qs = sp.toString();
      return `/api/admin/referrals/reports/${encodeURIComponent(type)}${qs ? `?${qs}` : ""}`;
    },
    [repDateFrom, repDateTo, repPlan, repLevel, repCurrency]
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [settingsRes, agentsRes, riskRes, auditRes, repRes] = await Promise.all([
        referralFetch("/api/admin/referrals/settings"),
        referralFetch("/api/admin/referrals/agents"),
        referralFetch("/api/admin/referrals/risk"),
        referralFetch("/api/admin/referrals/audit-logs?limit=300"),
        referralFetch(buildReportQuery(reportType, false)),
      ]);

      const perms: string[] = settingsRes.permissions || agentsRes.permissions || riskRes.permissions || [];
      setPermissions(perms);

      const cfg: ReferralRuleConfig = settingsRes.activeConfig;
      const tz = settingsRes.timezone || "UTC";
      setConfig(cfg);
      setConfigVersions(settingsRes.versions || []);
      if (cfg) hydrateFormFromConfig(cfg, tz);

      setAgents(agentsRes.agents || []);
      setExecutions(agentsRes.executions || []);
      setAgentMetrics(agentsRes.metrics || null);
      setGatewayAudit(agentsRes.gatewayAudit || []);
      setAgentErrors(agentsRes.errors || []);
      setProviderSummary(agentsRes.providerSummary || null);

      setRiskMetrics(riskRes.metrics || null);
      setRiskRulesConfig(riskRes.rulesConfig || []);
      setAlerts(riskRes.cases || riskRes.riskAlerts || []);
      setRiskReviewers(riskRes.reviewers || []);

      setAuditLogs(auditRes.logs || []);
      setAuditEntityTypes(auditRes.entityTypes || []);
      setReport(repRes.report || null);
      setReportJobs(repRes.reportJobs || []);
    } catch (e: any) {
      setError(e?.message || "Failed to load settings, automation & compliance controls");
    } finally {
      setLoading(false);
    }
  }, [buildReportQuery, hydrateFormFromConfig, reportType]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleTabChange = (val: string) => {
    if (activeTab === "settings" && val !== "settings" && isSettingsDirty) {
      setPendingTabTarget(val);
      return;
    }
    setActiveTab(val);
    setSearchParams({ tab: val }, { replace: true });
  };

  const confirmDiscardAndSwitchTab = () => {
    if (!pendingTabTarget) return;
    if (config) hydrateFormFromConfig(config, loadedTimezone);
    const next = pendingTabTarget;
    setPendingTabTarget(null);
    setActiveTab(next);
    setSearchParams({ tab: next }, { replace: true });
  };

  const handlePublishSettings = async () => {
    if (!config || !publishReason.trim()) return;
    setSavingSettings(true);
    try {
      const reservedWords = reservedWordsCsv
        .split(",")
        .map((w) => w.trim().toLowerCase())
        .filter(Boolean);
      const supportedCurrencies = supportedCurrenciesCsv
        .split(",")
        .map((c) => c.trim().toUpperCase())
        .filter(Boolean);
      const publicHolidays = publicHolidaysCsv
        .split(",")
        .map((d) => d.trim())
        .filter(Boolean);

      await referralFetch("/api/admin/referrals/settings", {
        method: "PUT",
        body: JSON.stringify({
          reason: publishReason.trim(),
          platformTimezone: timezone.trim() || "UTC",
          patch: {
            programEnabled,
            newApplicationsEnabled,
            newAttributionEnabled,
            maintenanceMode,
            approvalRequired,
            eligiblePlans,
            eligibilityExpiryPolicy,
            attributionFirstValidWins,
            attributionLockOnSignup,
            allowAdminAttributionReassignment: allowAdminReassign,
            maxCustomCodeChangesPerUser: Math.max(0, Math.trunc(Number(maxCodeChanges || 3))),
            customCodeMinLength: Math.max(3, Math.trunc(Number(codeMinLen || 4))),
            customCodeMaxLength: Math.min(48, Math.trunc(Number(codeMaxLen || 24))),
            reservedWords,
            holdingPeriodDays: Math.max(0, Math.trunc(Number(holdingDays || 14))),
            discounts: {
              ...config.discounts,
              monthlyReferralDiscountBps: Math.max(0, Math.min(9000, Math.round(Number(monthlyDiscountPct || 0) * 100))),
              yearlyReferralDiscountBps: Math.max(0, Math.min(9000, Math.round(Number(yearlyDiscountPct || 0) * 100))),
              lifetimeReferralDiscountBps: Math.max(0, Math.min(9000, Math.round(Number(lifetimeDiscountPct || 0) * 100))),
              discountActivationStatus: {
                monthly: discountMonthlyActive,
                yearly: discountYearlyActive,
                lifetime: discountLifetimeActive,
              },
              preventDiscountStacking,
              applyOnRenewals,
            },
            calculationRules: {
              ...config.calculationRules,
              excludeTaxes,
              excludeGatewayFees,
              excludeRefunds,
              excludeNonSubscriptionCharges,
              excludeAddOns,
            },
            withdrawals: {
              ...config.withdrawals,
              minAmountCents: Math.max(100, Math.round(Number(minWithdrawUsd || 100) * 100)),
              maxAmountCents: Math.max(100, Math.round(Number(maxWithdrawUsd || 500) * 100)),
              maxRequestsPerCalendarMonth: Math.max(1, Math.trunc(Number(maxRequestsPerMonth || 1))),
              processingTargetWorkingDays: Math.max(1, Math.trunc(Number(processingWorkingDays || 3))),
              currency: withdrawalCurrency.trim().toUpperCase() || "USD",
              supportedCurrencies: supportedCurrencies.length > 0 ? supportedCurrencies : ["USD"],
              workingDays: workingDays.length > 0 ? workingDays : [1, 2, 3, 4, 5],
              publicHolidays,
              manualProcessingEnabled,
              payoutVerificationRequired,
              automaticPayoutEnabled,
            },
            riskRules: {
              ...config.riskRules,
              blockSelfReferral,
              holdOnSuspiciousActivity,
              escalateThresholdScore: Math.max(1, Math.min(100, Math.trunc(Number(escalateThresholdScore || 70)))),
            },
          },
        }),
      });
      toast({ title: "Program settings versioned & published" });
      setPublishReason("");
      setPublishDialogOpen(false);
      await load();
    } catch (e: any) {
      toast({ title: "Failed to publish settings", description: e?.message, variant: "destructive" });
    } finally {
      setSavingSettings(false);
    }
  };

  const openAgentDrawer = async (agentId: string) => {
    setAgentDrawerLoading(true);
    try {
      const res = await referralFetch(`/api/admin/referrals/agents/${encodeURIComponent(agentId)}`);
      setAgentDrawerDetail(res);
      const auto = res.automationConfig;
      if (auto) {
        setEditAutoFreq(auto.monitoringFrequency || "realtime_event");
        setEditAutoRules(auto.automations || []);
        setEditEscalateHigh(auto.escalationRules?.autoEscalateHighSeverity !== false);
        setEditEscalateFail(auto.escalationRules?.escalateOnToolFailure !== false);
        setEditSlaHours(String(auto.escalationRules?.slaWarningHours ?? 24));
        setEditRecipientsCsv((auto.notificationRecipients || []).join(", "));
      }
      setAgentConfigReason("");
    } catch (e: any) {
      toast({ title: "Failed to load agent details", description: e?.message, variant: "destructive" });
    } finally {
      setAgentDrawerLoading(false);
    }
  };

  const handleSaveAgentConfig = async () => {
    if (!agentDrawerDetail?.agent?.agent_id || !agentConfigReason.trim()) return;
    setSavingAgentConfig(true);
    const agentId = agentDrawerDetail.agent.agent_id;
    try {
      await referralFetch(`/api/admin/referrals/agents/${encodeURIComponent(agentId)}/config`, {
        method: "PUT",
        body: JSON.stringify({
          reason: agentConfigReason.trim(),
          patch: {
            monitoringFrequency: editAutoFreq,
            automations: editAutoRules,
            escalationRules: {
              autoEscalateHighSeverity: editEscalateHigh,
              escalateOnToolFailure: editEscalateFail,
              slaWarningHours: Math.max(1, Math.trunc(Number(editSlaHours || 24))),
            },
            notificationRecipients: editRecipientsCsv
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
          },
        }),
      });
      toast({ title: `${agentId} automation configuration saved` });
      setAgentConfigReason("");
      await Promise.all([load(), openAgentDrawer(agentId)]);
    } catch (e: any) {
      toast({ title: "Failed to update agent config", description: e?.message, variant: "destructive" });
    } finally {
      setSavingAgentConfig(false);
    }
  };

  const handleConfirmRunAgent = async () => {
    if (!runConfirmAgent) return;
    setBusyAgentId(runConfirmAgent.agent_id);
    try {
      await referralFetch(`/api/admin/referrals/agents/${encodeURIComponent(runConfirmAgent.agent_id)}/run`, {
        method: "POST",
        body: JSON.stringify({ taskInput: {} }),
      });
      toast({ title: `${runConfirmAgent.agent_name} diagnostic completed` });
      setRunConfirmAgent(null);
      await load();
    } catch (e: any) {
      toast({ title: "Agent execution failed", description: e?.message, variant: "destructive" });
    } finally {
      setBusyAgentId(null);
    }
  };

  const handleConfirmTogglePause = async () => {
    if (!toggleConfirmAgent || !toggleReason.trim()) return;
    setBusyAgentId(toggleConfirmAgent.agent_id);
    const endpoint = toggleConfirmAgent.status === "active" ? "pause" : "resume";
    try {
      await referralFetch(`/api/admin/referrals/agents/${encodeURIComponent(toggleConfirmAgent.agent_id)}/${endpoint}`, {
        method: "POST",
        body: JSON.stringify({ reason: toggleReason.trim() }),
      });
      toast({ title: `Agent ${endpoint === "pause" ? "disabled" : "enabled"}` });
      setToggleConfirmAgent(null);
      setToggleReason("");
      await load();
    } catch (e: any) {
      toast({ title: "Agent update failed", description: e?.message, variant: "destructive" });
    } finally {
      setBusyAgentId(null);
    }
  };

  const handleEscalate = async () => {
    if (!escalateAgent || !escalateUserId.trim() || !escalateSummary.trim()) return;
    setBusyAgentId(escalateAgent.agent_id);
    try {
      await referralFetch(`/api/admin/referrals/agents/${encodeURIComponent(escalateAgent.agent_id)}/escalate`, {
        method: "POST",
        body: JSON.stringify({
          userId: escalateUserId.trim(),
          summary: escalateSummary.trim(),
          severity: escalateSeverity,
        }),
      });
      toast({ title: "Case escalated to Risk & Fraud queue" });
      setEscalateAgent(null);
      setEscalateUserId("");
      setEscalateSummary("");
      await load();
    } catch (e: any) {
      toast({ title: "Escalation failed", description: e?.message, variant: "destructive" });
    } finally {
      setBusyAgentId(null);
    }
  };

  const openRiskDetailDrawer = async (caseId: string) => {
    setRiskDetailLoading(true);
    try {
      const res = await referralFetch(`/api/admin/referrals/risk/${encodeURIComponent(caseId)}`);
      setRiskDetail(res);
    } catch (e: any) {
      toast({ title: "Failed to load risk case", description: e?.message, variant: "destructive" });
    } finally {
      setRiskDetailLoading(false);
    }
  };

  const handleSubmitRiskAction = async () => {
    if (!riskActionModal) return;
    if (riskActionModal.reasonRequired && !riskActionReason.trim()) return;
    if (riskActionModal.action === "assign" && !riskActionReviewer.trim()) return;

    setBusyRisk(true);
    try {
      await referralFetch(`/api/admin/referrals/risk/${encodeURIComponent(riskActionModal.alertId)}/action`, {
        method: "POST",
        body: JSON.stringify({
          action: riskActionModal.action,
          assignedReviewer: riskActionReviewer.trim() || undefined,
          severity: riskActionModal.action === "escalate" ? riskActionSeverity : undefined,
          reason: riskActionReason.trim() || undefined,
          note: riskActionReason.trim() || undefined,
        }),
      });
      toast({ title: "Risk case action recorded" });
      const currentCaseId = riskActionModal.alertId;
      setRiskActionModal(null);
      setRiskActionReason("");
      setRiskActionReviewer("");
      await Promise.all([load(), openRiskDetailDrawer(currentCaseId)]);
    } catch (e: any) {
      toast({ title: "Risk action failed", description: e?.message, variant: "destructive" });
    } finally {
      setBusyRisk(false);
    }
  };

  const filteredRisk = useMemo(() => {
    const q = riskSearch.trim().toLowerCase();
    const fromMs = riskDateFrom ? Date.parse(`${riskDateFrom}T00:00:00.000Z`) : NaN;
    const toMs = riskDateTo ? Date.parse(`${riskDateTo}T23:59:59.999Z`) : NaN;
    return alerts.filter((a) => {
      if (severityFilter !== "all" && a.severity !== severityFilter) return false;
      if (categoryFilter !== "all" && a.category !== categoryFilter) return false;
      if (riskStatusFilter !== "all" && a.status !== riskStatusFilter) return false;
      if (reviewerFilter !== "all" && (a.assignedReviewer || "unassigned") !== reviewerFilter) return false;
      if (!Number.isNaN(fromMs) && Date.parse(a.createdAt) < fromMs) return false;
      if (!Number.isNaN(toMs) && Date.parse(a.createdAt) > toMs) return false;
      if (!q) return true;
      return (
        a.id?.toLowerCase().includes(q) ||
        a.userId?.toLowerCase().includes(q) ||
        a.userName?.toLowerCase().includes(q) ||
        a.userEmail?.toLowerCase().includes(q) ||
        a.category?.toLowerCase().includes(q) ||
        a.description?.toLowerCase().includes(q) ||
        a.triggeredRule?.toLowerCase().includes(q)
      );
    });
  }, [alerts, riskSearch, severityFilter, categoryFilter, riskStatusFilter, reviewerFilter, riskDateFrom, riskDateTo]);

  const runSelectedReport = async (nextType?: string, recordJob = true) => {
    const targetType = nextType || reportType;
    setReportType(targetType);
    setReportLoading(true);
    try {
      const repRes = await referralFetch(buildReportQuery(targetType, recordJob));
      setReport(repRes.report || null);
      if (repRes.reportJobs) setReportJobs(repRes.reportJobs);
    } catch (e: any) {
      toast({ title: "Report generation failed", description: e?.message, variant: "destructive" });
    } finally {
      setReportLoading(false);
    }
  };

  const recordExportAndDownload = async (format: "csv" | "pdf") => {
    const currentRows = report?.rows || [];
    const cols = currentRows.length > 0 ? Object.keys(currentRows[0]) : [];
    if (format === "csv") {
      exportRowsToCsv(`referral-${reportType}`, currentRows);
    } else if (report) {
      const currencyLines = (report.currencies || []).map((cur: string) => {
        const b = report.currencyTotals?.[cur];
        return b
          ? `${cur}: Generated ${formatCents(b.generatedCents, cur)} | Pending ${formatCents(b.pendingCents, cur)} | Available ${formatCents(b.availableCents, cur)} | Paid ${formatCents(b.paidCents, cur)}`
          : cur;
      });
      exportSummaryToPdf(
        `referral-${report.reportType}`,
        report.title,
        `GeFlow Referral Report · ${currentRows.length} row(s)`,
        [
          ...(currencyLines.length > 0 ? [{ heading: "Currency Totals (Separated)", lines: currencyLines }] : []),
          {
            heading: "Report Data",
            lines:
              currentRows.length === 0
                ? ["No records found."]
                : currentRows.slice(0, 120).map((r: any) => cols.map((c) => `${c}: ${formatCellValue(c, r[c])}`).join(" | ")),
          },
        ]
      );
    }

    try {
      const res = await referralFetch("/api/admin/referrals/reports/export-audit", {
        method: "POST",
        body: JSON.stringify({
          reportType,
          title: report?.title || reportType,
          format,
          rowCount: currentRows.length,
          filters: { dateFrom: repDateFrom, dateTo: repDateTo, plan: repPlan, level: repLevel, currency: repCurrency },
        }),
      });
      if (res.reportJobs) setReportJobs(res.reportJobs);
      toast({ title: `${format.toUpperCase()} exported & logged` });
    } catch {
      toast({ title: `${format.toUpperCase()} downloaded` });
    }
  };

  const openAuditDetail = async (id: string) => {
    setAuditDetailLoading(true);
    try {
      const res = await referralFetch(`/api/admin/referrals/audit-logs/${encodeURIComponent(id)}`);
      setAuditDetail(res);
    } catch (e: any) {
      toast({ title: "Failed to load audit entry", description: e?.message, variant: "destructive" });
    } finally {
      setAuditDetailLoading(false);
    }
  };

  const filteredLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    const fromMs = auditDateFrom ? Date.parse(`${auditDateFrom}T00:00:00.000Z`) : NaN;
    const toMs = auditDateTo ? Date.parse(`${auditDateTo}T23:59:59.999Z`) : NaN;
    return auditLogs.filter((l) => {
      if (actorFilter !== "all" && l.actorType !== actorFilter) return false;
      if (resultFilter !== "all" && l.result !== resultFilter) return false;
      if (entityTypeFilter !== "all" && l.entityType !== entityTypeFilter) return false;
      if (!Number.isNaN(fromMs) && Date.parse(l.timestamp) < fromMs) return false;
      if (!Number.isNaN(toMs) && Date.parse(l.timestamp) > toMs) return false;
      if (!q) return true;
      return (
        l.id?.toLowerCase().includes(q) ||
        l.action?.toLowerCase().includes(q) ||
        l.entityType?.toLowerCase().includes(q) ||
        l.entityId?.toLowerCase().includes(q) ||
        l.actorEmail?.toLowerCase().includes(q) ||
        l.actorId?.toLowerCase().includes(q) ||
        l.reason?.toLowerCase().includes(q) ||
        l.requestId?.toLowerCase().includes(q)
      );
    });
  }, [auditLogs, auditSearch, actorFilter, resultFilter, entityTypeFilter, auditDateFrom, auditDateTo]);

  const activeCategoryObj = REPORT_CATEGORIES.find((c) => c.key === reportCategory) || REPORT_CATEGORIES[0];
  const rows = report?.rows || [];
  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
  const canEditSettings = hasPerm([
    "referral.settings.manage",
    "referral.commission_rules.manage",
    "referral.settings.eligibility.manage",
    "referral.settings.commission.manage",
    "referral.settings.withdrawal.manage",
  ]);
  const canExecuteAgents = hasPerm("referral.agents.execute");
  const canManageAgents = hasPerm("referral.agents.manage");
  const canConfigureAgents = hasPerm(["referral.agents.configure", "referral.agents.manage"]);
  const canExportReports = hasPerm(["referral.reports.export", "referral.audit.export"]);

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
            title="Settings & AI Automation"
            description="Centralized governance for versioned program rules, operational AI agents (AGT-REF-001/002/003), risk & fraud screening, currency-separated reports, and immutable redacted audit history."
            actions={
              <div className="flex flex-wrap items-center gap-2">
                {config ? (
                  <>
                    <StatusTag status={maintenanceMode ? "on_hold" : config.programEnabled ? "active" : "disabled"} />
                    <span className="text-[11px] font-mono text-muted-foreground hidden md:inline">
                      v{config.version} · Updated {formatDateTime(config.createdAt)}
                    </span>
                  </>
                ) : null}
                {isSettingsDirty ? (
                  <span className="inline-flex items-center px-2 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300 text-[11px] font-semibold">
                    Unsaved Changes
                  </span>
                ) : null}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={load}
                  disabled={loading}
                  className="cta-btn-outline gap-1.5 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
                </Button>
              </div>
            }
          />

          {loading ? (
            <PanelLoadingState label="Loading governance configuration, AI agents, risk queue & audit records..." />
          ) : error ? (
            <PanelErrorState message={error} onRetry={load} />
          ) : (
            <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-4">
              <TabsList className="flex-wrap h-auto">
                <TabsTrigger value="settings" className="gap-1.5">
                  <Sliders className="h-3.5 w-3.5" /> Program Settings
                </TabsTrigger>
                <TabsTrigger value="agents" className="gap-1.5">
                  <Bot className="h-3.5 w-3.5" /> AI Agents ({agents.length})
                </TabsTrigger>
                <TabsTrigger value="risk" className="gap-1.5">
                  <ShieldAlert className="h-3.5 w-3.5" /> Risk &amp; Fraud ({alerts.length})
                </TabsTrigger>
                <TabsTrigger value="reports" className="gap-1.5">
                  <FileText className="h-3.5 w-3.5" /> Reports &amp; Audit
                </TabsTrigger>
              </TabsList>

              {/* TAB 1: PROGRAM SETTINGS */}
              <TabsContent value="settings" className="space-y-5">
                {!canEditSettings ? (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300 flex items-center gap-2">
                    <Lock className="h-4 w-4 shrink-0" />
                    Read-only view: your administrator role does not include settings modification permissions.
                  </div>
                ) : null}

                {config ? (
                  <>
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                      <div className="premium-card card-glow-sky rounded-xl border border-border bg-card p-5 space-y-3 animate-enter">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-bold uppercase tracking-wider text-foreground">1. General Program &amp; Timezone</h3>
                          <div className="flex items-center gap-1.5">
                            <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px] gap-1" onClick={() => resetSettingsGroup("general")}>
                              <RotateCcw className="h-3 w-3" /> Reset
                            </Button>
                            {canEditSettings ? (
                              <Button size="sm" className="cta-btn h-7 px-2.5 text-[11px] bg-gradient-to-r from-sky-500 to-blue-600 text-white border-0" onClick={() => setPublishDialogOpen(true)}>
                                Publish Version
                              </Button>
                            ) : null}
                          </div>
                        </div>

                        <div className="divide-y divide-border/60">
                          <div className="py-2 flex items-center justify-between gap-4">
                            <div>
                              <p className="font-semibold text-foreground">Program Enabled</p>
                              <p className="text-muted-foreground">Master switch for referral applications, attribution, and commissions.</p>
                            </div>
                            <Switch checked={programEnabled} onCheckedChange={setProgramEnabled} disabled={!canEditSettings} />
                          </div>
                          <div className="py-2 flex items-center justify-between gap-4">
                            <div>
                              <p className="font-semibold text-foreground">Accept New Applications</p>
                              <p className="text-muted-foreground">Allow eligible paid subscribers to apply to become referral partners.</p>
                            </div>
                            <Switch checked={newApplicationsEnabled} onCheckedChange={setNewApplicationsEnabled} disabled={!canEditSettings} />
                          </div>
                          <div className="py-2 flex items-center justify-between gap-4">
                            <div>
                              <p className="font-semibold text-foreground">Accept New Attributions</p>
                              <p className="text-muted-foreground">Allow new signups and checkouts to validate and lock referral codes.</p>
                            </div>
                            <Switch checked={newAttributionEnabled} onCheckedChange={setNewAttributionEnabled} disabled={!canEditSettings} />
                          </div>
                          <div className="py-2 flex items-center justify-between gap-4">
                            <div>
                              <p className="font-semibold text-foreground">Maintenance Mode</p>
                              <p className="text-muted-foreground">Temporarily pause new submissions while preserving existing ledger balances.</p>
                            </div>
                            <Switch checked={maintenanceMode} onCheckedChange={setMaintenanceMode} disabled={!canEditSettings} />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3 pt-1">
                          <div>
                            <label className="text-muted-foreground block mb-1">Platform Timezone (Monthly Cadence)</label>
                            <Select value={TIMEZONE_PRESETS.includes(timezone) ? timezone : "UTC"} onValueChange={setTimezone} disabled={!canEditSettings}>
                              <SelectTrigger className="h-8 text-xs font-mono"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                {TIMEZONE_PRESETS.map((tz) => (
                                  <SelectItem key={tz} value={tz}>{tz}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          <div>
                            <label className="text-muted-foreground block mb-1">Active Effective Timestamp</label>
                            <div className="h-8 px-2.5 rounded-md border border-border bg-muted/40 flex items-center font-mono text-[11px] text-foreground">
                              {formatDateTime(config.effectiveAt || config.createdAt)}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="premium-card card-glow-indigo rounded-xl border border-border bg-card p-5 space-y-3 animate-enter stagger-1">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-bold uppercase tracking-wider text-foreground">2. Eligibility &amp; Approval Gates</h3>
                          <div className="flex items-center gap-1.5">
                            <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px] gap-1" onClick={() => resetSettingsGroup("eligibility")}>
                              <RotateCcw className="h-3 w-3" /> Reset
                            </Button>
                            {canEditSettings ? (
                              <Button size="sm" className="cta-btn h-7 px-2.5 text-[11px] bg-gradient-to-r from-indigo-500 to-violet-600 text-white border-0" onClick={() => setPublishDialogOpen(true)}>
                                Publish Version
                              </Button>
                            ) : null}
                          </div>
                        </div>

                        <div className="py-2 flex items-center justify-between gap-4 border-b border-border/60">
                          <div>
                            <p className="font-semibold text-foreground">Mandatory Admin Approval Required</p>
                            <p className="text-muted-foreground">Verify subscriber payment tier before issuing partner codes.</p>
                          </div>
                          <Switch checked={approvalRequired} onCheckedChange={setApprovalRequired} disabled={!canEditSettings} />
                        </div>

                        <div className="space-y-2">
                          <p className="font-semibold text-foreground">Eligible Paid Subscription Plans</p>
                          <div className="grid grid-cols-3 gap-2">
                            {(["monthly", "yearly", "lifetime"] as PaidReferralPlanTier[]).map((plan) => {
                              const checked = eligiblePlans.includes(plan);
                              return (
                                <label
                                  key={plan}
                                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 cursor-pointer transition-colors ${
                                    checked ? "border-sky-500/50 bg-sky-500/10 text-foreground" : "border-border bg-muted/20 text-muted-foreground"
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={!canEditSettings}
                                    onChange={(e) => {
                                      if (e.target.checked) {
                                        setEligiblePlans((prev) => Array.from(new Set([...prev, plan])));
                                      } else {
                                        setEligiblePlans((prev) => prev.filter((p) => p !== plan));
                                      }
                                    }}
                                  />
                                  <span className="capitalize font-semibold">{plan}</span>
                                </label>
                              );
                            })}
                          </div>
                          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 flex items-center justify-between text-[11px] text-rose-700 dark:text-rose-300">
                            <span className="font-semibold flex items-center gap-1.5">
                              <Lock className="h-3.5 w-3.5" /> Free Plan: Permanently Blocked
                            </span>
                            <span className="font-mono">No Apply / No Commission</span>
                          </div>
                        </div>

                        <div>
                          <label className="text-muted-foreground block mb-1">Subscription Expiry Policy</label>
                          <Select
                            value={eligibilityExpiryPolicy}
                            onValueChange={(v) => setEligibilityExpiryPolicy(v as any)}
                            disabled={!canEditSettings}
                          >
                            <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="suspend_new_commissions_preserve_history">
                                Suspend New Commissions &amp; Preserve Historical Earnings
                              </SelectItem>
                              <SelectItem value="keep_active_grace_period">
                                Keep Active During Billing Grace Period
                              </SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                      <div className="premium-card card-glow-violet rounded-xl border border-border bg-card p-5 space-y-3 animate-enter stagger-2">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-bold uppercase tracking-wider text-foreground">3. Attribution &amp; Referral Codes</h3>
                          <div className="flex items-center gap-1.5">
                            <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px] gap-1" onClick={() => resetSettingsGroup("attribution")}>
                              <RotateCcw className="h-3 w-3" /> Reset
                            </Button>
                            {canEditSettings ? (
                              <Button size="sm" className="cta-btn h-7 px-2.5 text-[11px] bg-gradient-to-r from-violet-500 to-fuchsia-600 text-white border-0" onClick={() => setPublishDialogOpen(true)}>
                                Publish Version
                              </Button>
                            ) : null}
                          </div>
                        </div>

                        <div className="divide-y divide-border/60">
                          <div className="py-2 flex items-center justify-between gap-4">
                            <div>
                              <p className="font-semibold text-foreground">First Valid Code Wins</p>
                              <p className="text-muted-foreground">Prevent later referral links from overwriting first valid attribution.</p>
                            </div>
                            <Switch checked={attributionFirstValidWins} onCheckedChange={setAttributionFirstValidWins} disabled={!canEditSettings} />
                          </div>
                          <div className="py-2 flex items-center justify-between gap-4">
                            <div>
                              <p className="font-semibold text-foreground">Lock Attribution on Signup</p>
                              <p className="text-muted-foreground">Permanently lock referrer-to-customer pair after registration.</p>
                            </div>
                            <Switch checked={attributionLockOnSignup} onCheckedChange={setAttributionLockOnSignup} disabled={!canEditSettings} />
                          </div>
                          <div className="py-2 flex items-center justify-between gap-4">
                            <div>
                              <p className="font-semibold text-foreground">Allow Authorized Admin Reassignment</p>
                              <p className="text-muted-foreground">Require explicit audit reason to move attribution post-signup.</p>
                            </div>
                            <Switch checked={allowAdminReassign} onCheckedChange={setAllowAdminReassign} disabled={!canEditSettings} />
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <label className="text-muted-foreground block mb-1">Max Changes / User</label>
                            <Input type="number" min={0} value={maxCodeChanges} onChange={(e) => setMaxCodeChanges(e.target.value)} disabled={!canEditSettings} className="h-8 font-mono" />
                          </div>
                          <div>
                            <label className="text-muted-foreground block mb-1">Min Code Length</label>
                            <Input type="number" min={3} value={codeMinLen} onChange={(e) => setCodeMinLen(e.target.value)} disabled={!canEditSettings} className="h-8 font-mono" />
                          </div>
                          <div>
                            <label className="text-muted-foreground block mb-1">Max Code Length</label>
                            <Input type="number" max={48} value={codeMaxLen} onChange={(e) => setCodeMaxLen(e.target.value)} disabled={!canEditSettings} className="h-8 font-mono" />
                          </div>
                        </div>
                        <div>
                          <label className="text-muted-foreground block mb-1">Reserved &amp; Blocked Code Words (CSV)</label>
                          <Input value={reservedWordsCsv} onChange={(e) => setReservedWordsCsv(e.target.value)} disabled={!canEditSettings} className="h-8 font-mono text-xs" />
                        </div>
                      </div>

                      <div className="premium-card card-glow-emerald rounded-xl border border-border bg-card p-5 space-y-3 animate-enter stagger-3">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-bold uppercase tracking-wider text-foreground">4. Checkout Discounts</h3>
                          <div className="flex items-center gap-1.5">
                            <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px] gap-1" onClick={() => resetSettingsGroup("discounts")}>
                              <RotateCcw className="h-3 w-3" /> Reset
                            </Button>
                            {canEditSettings ? (
                              <Button size="sm" className="cta-btn h-7 px-2.5 text-[11px] bg-gradient-to-r from-emerald-500 to-teal-600 text-white border-0" onClick={() => setPublishDialogOpen(true)}>
                                Publish Version
                              </Button>
                            ) : null}
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-3">
                          <div className="rounded-lg border border-border p-2.5 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold">Monthly (%)</span>
                              <Switch checked={discountMonthlyActive} onCheckedChange={setDiscountMonthlyActive} disabled={!canEditSettings} />
                            </div>
                            <Input type="number" step="0.5" value={monthlyDiscountPct} onChange={(e) => setMonthlyDiscountPct(e.target.value)} disabled={!canEditSettings || !discountMonthlyActive} className="h-8 font-mono" />
                          </div>
                          <div className="rounded-lg border border-border p-2.5 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold">Yearly (%)</span>
                              <Switch checked={discountYearlyActive} onCheckedChange={setDiscountYearlyActive} disabled={!canEditSettings} />
                            </div>
                            <Input type="number" step="0.5" value={yearlyDiscountPct} onChange={(e) => setYearlyDiscountPct(e.target.value)} disabled={!canEditSettings || !discountYearlyActive} className="h-8 font-mono" />
                          </div>
                          <div className="rounded-lg border border-border p-2.5 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold">Lifetime (%)</span>
                              <Switch checked={discountLifetimeActive} onCheckedChange={setDiscountLifetimeActive} disabled={!canEditSettings} />
                            </div>
                            <Input type="number" step="0.5" value={lifetimeDiscountPct} onChange={(e) => setLifetimeDiscountPct(e.target.value)} disabled={!canEditSettings || !discountLifetimeActive} className="h-8 font-mono" />
                          </div>
                        </div>

                        <div className="divide-y divide-border/60">
                          <div className="py-2 flex items-center justify-between gap-4">
                            <div>
                              <p className="font-semibold text-foreground">Prevent Promo Coupon Stacking</p>
                              <p className="text-muted-foreground">Disable referral percentage discount when a promo coupon is already applied.</p>
                            </div>
                            <Switch checked={preventDiscountStacking} onCheckedChange={setPreventDiscountStacking} disabled={!canEditSettings} />
                          </div>
                          <div className="py-2 flex items-center justify-between gap-4">
                            <div>
                              <p className="font-semibold text-foreground">Apply Referral Discount on Renewals</p>
                              <p className="text-muted-foreground">When disabled, referral discount applies to initial qualified checkout only.</p>
                            </div>
                            <Switch checked={applyOnRenewals} onCheckedChange={setApplyOnRenewals} disabled={!canEditSettings} />
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                      <div className="premium-card card-glow-amber rounded-xl border border-border bg-card p-5 space-y-3 animate-enter stagger-4">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-bold uppercase tracking-wider text-foreground">5. Withdrawal &amp; Working-Day Rules</h3>
                          <div className="flex items-center gap-1.5">
                            <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px] gap-1" onClick={() => resetSettingsGroup("withdrawals")}>
                              <RotateCcw className="h-3 w-3" /> Reset
                            </Button>
                            {canEditSettings ? (
                              <Button size="sm" className="cta-btn h-7 px-2.5 text-[11px] bg-gradient-to-r from-amber-500 to-orange-600 text-white border-0" onClick={() => setPublishDialogOpen(true)}>
                                Publish Version
                              </Button>
                            ) : null}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          <div>
                            <label className="text-muted-foreground block mb-1">Min ($)</label>
                            <Input type="number" step="0.01" value={minWithdrawUsd} onChange={(e) => setMinWithdrawUsd(e.target.value)} disabled={!canEditSettings} className="h-8 font-mono" />
                          </div>
                          <div>
                            <label className="text-muted-foreground block mb-1">Max ($)</label>
                            <Input type="number" step="0.01" value={maxWithdrawUsd} onChange={(e) => setMaxWithdrawUsd(e.target.value)} disabled={!canEditSettings} className="h-8 font-mono" />
                          </div>
                          <div>
                            <label className="text-muted-foreground block mb-1">Max / Month</label>
                            <Input type="number" min={1} value={maxRequestsPerMonth} onChange={(e) => setMaxRequestsPerMonth(e.target.value)} disabled={!canEditSettings} className="h-8 font-mono" />
                          </div>
                          <div>
                            <label className="text-muted-foreground block mb-1">SLA (Work Days)</label>
                            <Input type="number" min={1} value={processingWorkingDays} onChange={(e) => setProcessingWorkingDays(e.target.value)} disabled={!canEditSettings} className="h-8 font-mono" />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="text-muted-foreground block mb-1">Primary Currency</label>
                            <Input value={withdrawalCurrency} onChange={(e) => setWithdrawalCurrency(e.target.value.toUpperCase())} disabled={!canEditSettings} className="h-8 font-mono uppercase" />
                          </div>
                          <div>
                            <label className="text-muted-foreground block mb-1">Supported Currencies (CSV)</label>
                            <Input value={supportedCurrenciesCsv} onChange={(e) => setSupportedCurrenciesCsv(e.target.value.toUpperCase())} disabled={!canEditSettings} className="h-8 font-mono uppercase" />
                          </div>
                        </div>

                        <div>
                          <label className="text-muted-foreground block mb-1.5">Payout Processing Working Days</label>
                          <div className="flex flex-wrap gap-1.5">
                            {WEEKDAYS.map((wd) => {
                              const active = workingDays.includes(wd.day);
                              return (
                                <button
                                  key={wd.day}
                                  type="button"
                                  disabled={!canEditSettings}
                                  onClick={() =>
                                    setWorkingDays((prev) =>
                                      prev.includes(wd.day) ? prev.filter((d) => d !== wd.day) : [...prev, wd.day]
                                    )
                                  }
                                  className={`px-2.5 py-1 rounded-md border font-mono text-[11px] transition-colors ${
                                    active
                                      ? "border-amber-500/50 bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold"
                                      : "border-border bg-muted/20 text-muted-foreground"
                                  }`}
                                >
                                  {wd.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div>
                          <label className="text-muted-foreground block mb-1">Public Holidays Excluded from SLA (YYYY-MM-DD, CSV)</label>
                          <Input value={publicHolidaysCsv} onChange={(e) => setPublicHolidaysCsv(e.target.value)} placeholder="2026-12-25, 2027-01-01" disabled={!canEditSettings} className="h-8 font-mono" />
                        </div>

                        <div className="divide-y divide-border/60">
                          <div className="py-2 flex items-center justify-between gap-4">
                            <div>
                              <p className="font-semibold text-foreground">Manual Admin Payout Processing</p>
                              <p className="text-muted-foreground">Allow administrators to verify and mark paid with reference proof.</p>
                            </div>
                            <Switch checked={manualProcessingEnabled} onCheckedChange={setManualProcessingEnabled} disabled={!canEditSettings} />
                          </div>
                          <div className="py-2 flex items-center justify-between gap-4">
                            <div>
                              <p className="font-semibold text-foreground">Mandatory Payout Verification</p>
                              <p className="text-muted-foreground">Require verified payout method &amp; clear risk check before approval.</p>
                            </div>
                            <Switch checked={payoutVerificationRequired} onCheckedChange={setPayoutVerificationRequired} disabled={!canEditSettings} />
                          </div>
                          <div className="py-2 flex items-center justify-between gap-4">
                            <div>
                              <p className="font-semibold text-foreground">Automatic Payout Adapter Mode</p>
                              <p className="text-muted-foreground">Requires configured external payout provider credentials; falls back to manual proof when unset.</p>
                            </div>
                            <Switch checked={automaticPayoutEnabled} onCheckedChange={setAutomaticPayoutEnabled} disabled={!canEditSettings} />
                          </div>
                        </div>
                      </div>

                      <div className="premium-card card-glow-rose rounded-xl border border-border bg-card p-5 space-y-3 animate-enter stagger-5">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="font-bold uppercase tracking-wider text-foreground">6. Commission Lifecycle &amp; Risk Rules</h3>
                          <div className="flex items-center gap-1.5">
                            <Button size="sm" variant="ghost" className="h-7 px-2 text-[11px] gap-1" onClick={() => resetSettingsGroup("commission_risk")}>
                              <RotateCcw className="h-3 w-3" /> Reset
                            </Button>
                            {canEditSettings ? (
                              <Button size="sm" className="cta-btn h-7 px-2.5 text-[11px] bg-gradient-to-r from-rose-500 to-pink-600 text-white border-0" onClick={() => setPublishDialogOpen(true)}>
                                Publish Version
                              </Button>
                            ) : null}
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="text-muted-foreground block mb-1">Commission Holding Period (Days)</label>
                            <Input type="number" min={0} value={holdingDays} onChange={(e) => setHoldingDays(e.target.value)} disabled={!canEditSettings} className="h-8 font-mono" />
                          </div>
                          <div>
                            <label className="text-muted-foreground block mb-1">Risk Escalation Score Threshold (1–100)</label>
                            <Input type="number" min={1} max={100} value={escalateThresholdScore} onChange={(e) => setEscalateThresholdScore(e.target.value)} disabled={!canEditSettings} className="h-8 font-mono" />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 pt-1">
                          {[
                            { label: "Exclude Taxes", val: excludeTaxes, set: setExcludeTaxes },
                            { label: "Exclude Gateway Fees", val: excludeGatewayFees, set: setExcludeGatewayFees },
                            { label: "Exclude Refunds", val: excludeRefunds, set: setExcludeRefunds },
                            { label: "Exclude Non-Sub Charges", val: excludeNonSubscriptionCharges, set: setExcludeNonSubscriptionCharges },
                            { label: "Exclude Add-Ons", val: excludeAddOns, set: setExcludeAddOns },
                            { label: "Block Self-Referral", val: blockSelfReferral, set: setBlockSelfReferral },
                            { label: "Hold on Risk Alert", val: holdOnSuspiciousActivity, set: setHoldOnSuspiciousActivity },
                          ].map((item) => (
                            <div key={item.label} className="flex items-center justify-between gap-2 rounded-lg border border-border px-2.5 py-2">
                              <span className="font-medium text-foreground">{item.label}</span>
                              <Switch checked={item.val} onCheckedChange={item.set} disabled={!canEditSettings} />
                            </div>
                          ))}
                        </div>

                        <div className="pt-2 space-y-2 border-t border-border">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-foreground">Published Commission Structure Preview</span>
                            <Select value={structurePreviewPlan} onValueChange={(v) => setStructurePreviewPlan(v as PaidReferralPlanTier)}>
                              <SelectTrigger className="w-[130px] h-7 text-[11px]"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="monthly">Monthly Plan</SelectItem>
                                <SelectItem value="yearly">Yearly Plan</SelectItem>
                                <SelectItem value="lifetime">Lifetime Plan</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                          <CommissionStructureTable
                            title={`${structurePreviewPlan.toUpperCase()} L1–L5 Rates`}
                            tiers={
                              structurePreviewPlan === "yearly"
                                ? config.yearlyCommissionStructure
                                : structurePreviewPlan === "lifetime"
                                ? config.lifetimeCommissionStructure
                                : config.monthlyCommissionStructure
                            }
                          />
                        </div>
                      </div>
                    </div>

                    {canEditSettings ? (
                      <div className="premium-card card-glow-sky rounded-xl border border-border bg-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-enter">
                        <div className="text-xs">
                          <p className="font-bold text-foreground">Publish Versioned Program Settings</p>
                          <p className="text-muted-foreground">
                            Creates an immutable snapshot (current v{config.version}) and records previous/new diffs to the Referral Audit Log.
                          </p>
                        </div>
                        <Button
                          onClick={() => setPublishDialogOpen(true)}
                          className="cta-btn gap-1.5 bg-gradient-to-r from-sky-500 to-blue-600 text-white border-0 whitespace-nowrap shrink-0"
                        >
                          <Save className="h-4 w-4" /> Publish New Settings Version
                        </Button>
                      </div>
                    ) : null}

                    <div className="premium-card card-glow-indigo rounded-xl border border-border bg-card overflow-hidden animate-enter">
                      <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-2">
                          <History className="h-4 w-4 text-indigo-500" /> Configuration Version History ({configVersions.length})
                        </h3>
                        <span className="text-[11px] font-mono text-muted-foreground">Immutable Snapshots</span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                              <th className="py-2.5 px-4 font-semibold">Version</th>
                              <th className="py-2.5 px-4 font-semibold">Status</th>
                              <th className="py-2.5 px-4 font-semibold">Updated By</th>
                              <th className="py-2.5 px-4 font-semibold">Change Reason</th>
                              <th className="py-2.5 px-4 font-semibold">Published At</th>
                              <th className="py-2.5 px-4 font-semibold text-right">Inspect</th>
                            </tr>
                          </thead>
                          <tbody>
                            {configVersions.slice(0, 20).map((ver) => (
                              <tr key={ver.id} className="border-b border-border/60 last:border-0 hover:bg-muted/30">
                                <td className="py-2.5 px-4 font-mono font-bold">v{ver.version}</td>
                                <td className="py-2.5 px-4"><StatusTag status={ver.status} /></td>
                                <td className="py-2.5 px-4 font-mono text-muted-foreground">{ver.updatedByEmail || ver.createdBy}</td>
                                <td className="py-2.5 px-4 text-foreground max-w-md truncate">{ver.changeReason}</td>
                                <td className="py-2.5 px-4 font-mono text-muted-foreground whitespace-nowrap">{formatDateTime(ver.createdAt)}</td>
                                <td className="py-2.5 px-4 text-right">
                                  <Button size="sm" variant="outline" className="cta-btn-outline h-7 px-2.5 text-xs gap-1" onClick={() => setSelectedVersion(ver)}>
                                    <Eye className="h-3 w-3" /> Snapshot
                                  </Button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </>
                ) : null}
              </TabsContent>

              {/* TAB 2: AI AGENTS — Static per standing rule (data-ai-demo="true", no float or hover animations) */}
              <TabsContent value="agents" className="space-y-6" data-ai-demo="true">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  <div className="rounded-xl border border-border bg-card p-4 space-y-1">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Active Agents</span>
                    <p className="text-2xl font-bold font-mono tabular-nums text-foreground">
                      {agents.filter((a) => a.status === "active").length} / {agents.length}
                    </p>
                    <span className="text-xs text-muted-foreground">Registered PLATFORM-REFERRALS agents</span>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-4 space-y-1">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Total Executions</span>
                    <p className="text-2xl font-bold font-mono tabular-nums text-foreground">
                      {agentMetrics?.totalExecutions ?? executions.length}
                    </p>
                    <span className="text-xs text-muted-foreground">Gateway-verified runs</span>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-4 space-y-1">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Tool Audit Events</span>
                    <p className="text-2xl font-bold font-mono tabular-nums text-foreground">{gatewayAudit.length}</p>
                    <span className="text-xs text-muted-foreground">Deterministic tool invocations</span>
                  </div>
                  <div className="rounded-xl border border-border bg-card p-4 space-y-1">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Agent Errors</span>
                    <p className={`text-2xl font-bold font-mono tabular-nums ${agentErrors.length > 0 ? "text-destructive" : "text-foreground"}`}>
                      {agentErrors.length}
                    </p>
                    <span className="text-xs text-muted-foreground">
                      {providerSummary?.defaultProvider?.displayName || "Deterministic Tool Runtime"}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  {agents.map((agent) => (
                    <div key={agent.agent_id} className="rounded-xl border border-border bg-card p-5 flex flex-col justify-between gap-4">
                      <div className="space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-mono text-[11px] font-semibold text-muted-foreground">{agent.agent_id}</p>
                            <h3 className="text-sm font-bold text-foreground mt-0.5">{agent.agent_name}</h3>
                          </div>
                          <StatusTag status={agent.status} />
                        </div>

                        <p className="text-xs text-muted-foreground">{agent.description}</p>

                        <div className="rounded-lg border border-border bg-muted/20 p-2.5 text-[11px] space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-muted-foreground flex items-center gap-1">
                              <Cpu className="h-3 w-3" /> Execution Mode
                            </span>
                            <span className="font-mono font-semibold text-foreground">Deterministic Tools</span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-muted-foreground">Model Routing</span>
                            <span className="font-mono text-foreground truncate max-w-[170px]">
                              {agent.modelRouting?.configuredProvider || "Tool Runtime"} · {agent.modelRouting?.configuredModel || "n/a"}
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-muted-foreground">Runs / Errors</span>
                            <span className="font-mono text-foreground">
                              {agent.telemetry?.succeededRuns ?? 0} ok / {agent.telemetry?.failedRuns ?? 0} err
                            </span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="text-muted-foreground">Last Run</span>
                            <span className="font-mono text-muted-foreground">
                              {agent.telemetry?.lastExecutionAt ? formatDateTime(agent.telemetry.lastExecutionAt) : "Never"}
                            </span>
                          </div>
                        </div>

                        <div className="text-[11px] space-y-1">
                          <p className="font-semibold text-foreground">Assigned Gateway Tools:</p>
                          <p className="font-mono text-muted-foreground break-all">{(agent.allowed_tools || []).join(", ")}</p>
                        </div>

                        <div className="rounded-lg bg-muted/40 border border-border p-2.5 text-[11px] text-muted-foreground">
                          <span className="font-semibold text-foreground block mb-0.5">Hard Safety Boundary</span>
                          Advisory diagnostics, deterministic checks &amp; human escalation only. Zero direct wallet/ledger edits or unilateral payouts.
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border">
                        <Button size="sm" variant="outline" onClick={() => openAgentDrawer(agent.agent_id)} className="h-8 text-xs gap-1">
                          <Eye className="h-3 w-3" /> Inspect Drawer
                        </Button>
                        <Button
                          size="sm"
                          disabled={!canExecuteAgents || busyAgentId === agent.agent_id || agent.status !== "active"}
                          onClick={() => setRunConfirmAgent(agent)}
                          className="h-8 text-xs gap-1 bg-sky-500 hover:bg-sky-600 text-white border-0"
                        >
                          <Play className="h-3 w-3" /> {busyAgentId === agent.agent_id ? "Running..." : "Run Diagnostic"}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!canManageAgents || busyAgentId === agent.agent_id}
                          onClick={() => {
                            setToggleConfirmAgent(agent);
                            setToggleReason("");
                          }}
                          className="h-8 text-xs gap-1"
                        >
                          <Pause className="h-3 w-3" /> {agent.status === "active" ? "Disable" : "Enable"}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!canExecuteAgents || busyAgentId === agent.agent_id}
                          onClick={() => {
                            setEscalateAgent(agent);
                            setEscalateUserId("");
                            setEscalateSummary("");
                          }}
                          className="h-8 text-xs gap-1 border-amber-500/40 text-amber-600 dark:text-amber-400"
                        >
                          <AlertTriangle className="h-3 w-3" /> Escalate
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="rounded-xl border border-border bg-card overflow-hidden">
                  <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                      Operational Agent Execution History ({executions.length})
                    </h3>
                    <span className="text-[11px] font-mono text-muted-foreground">PLATFORM-REFERRALS Registry</span>
                  </div>
                  {executions.length === 0 ? (
                    <p className="p-4 text-xs text-muted-foreground">No execution logs yet. Run a safe diagnostic above.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                            <th className="py-2.5 px-4 font-semibold">Agent</th>
                            <th className="py-2.5 px-4 font-semibold">Status</th>
                            <th className="py-2.5 px-4 font-semibold">Tools Invoked</th>
                            <th className="py-2.5 px-4 font-semibold">Result Summary</th>
                            <th className="py-2.5 px-4 font-semibold">Started</th>
                          </tr>
                        </thead>
                        <tbody>
                          {executions.slice(0, 25).map((ex) => (
                            <tr key={ex.execution_id} className="border-b border-border/60 last:border-0">
                              <td className="py-2.5 px-4 font-mono font-semibold">{ex.agent_id}</td>
                              <td className="py-2.5 px-4"><StatusTag status={ex.status} /></td>
                              <td className="py-2.5 px-4 font-mono text-[11px] text-muted-foreground">
                                {(ex.tool_calls || []).map((t: any) => t.tool_id || t).join(", ") || "—"}
                              </td>
                              <td className="py-2.5 px-4 text-muted-foreground max-w-md truncate">{ex.output?.summary || ex.error || "Completed"}</td>
                              <td className="py-2.5 px-4 font-mono text-muted-foreground whitespace-nowrap">
                                {formatDateTime(ex.started_at || ex.created_at)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </TabsContent>

              {/* TAB 3: RISK & FRAUD */}
              <TabsContent value="risk" className="space-y-5">
                <KpiStrip
                  items={[
                    { label: "Open Cases", value: String(riskMetrics?.openCases ?? 0), tone: (riskMetrics?.openCases ?? 0) > 0 ? "warning" : "default" },
                    { label: "High / Critical Cases", value: String(riskMetrics?.highSeverityCases ?? 0), tone: (riskMetrics?.highSeverityCases ?? 0) > 0 ? "danger" : "default" },
                    { label: "Accounts Under Review", value: String(riskMetrics?.accountsUnderReview ?? 0), tone: (riskMetrics?.accountsUnderReview ?? 0) > 0 ? "warning" : "default" },
                    { label: "Suspicious Referral Patterns", value: String(riskMetrics?.suspiciousReferralPatterns ?? 0) },
                  ]}
                />
                <KpiStrip
                  items={[
                    { label: "Commission Anomalies", value: String(riskMetrics?.commissionAnomalies ?? 0) },
                    { label: "Withdrawal Risk Alerts", value: String(riskMetrics?.withdrawalRiskAlerts ?? 0) },
                    { label: "Pending Investigations", value: String(riskMetrics?.pendingInvestigations ?? 0), tone: "warning" },
                    { label: "Resolved Cases", value: String(riskMetrics?.resolvedCases ?? 0), tone: "positive" },
                  ]}
                />

                {riskRulesConfig.length > 0 ? (
                  <div className="premium-card card-glow-amber rounded-xl border border-border bg-card p-4 space-y-3 animate-enter">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-2">
                        <ShieldCheck className="h-4 w-4 text-amber-500" /> Active Deterministic Risk Rules
                      </h3>
                      <span className="text-[11px] font-mono text-muted-foreground">Configured in Tab 1 · Live Enforcement</span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      {riskRulesConfig.map((rule) => (
                        <div key={rule.key} className="rounded-lg border border-border bg-muted/20 p-3 text-xs space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-foreground">{rule.name}</span>
                            <StatusTag status={rule.enabled ? "active" : "disabled"} />
                          </div>
                          <p className="text-muted-foreground text-[11px]">{rule.description}</p>
                          <div className="flex items-center justify-between text-[11px] font-mono pt-1 border-t border-border/60">
                            <span className="text-foreground">{rule.threshold}</span>
                            <span className="text-muted-foreground">
                              {rule.lastTriggeredAt ? `Hit ${formatDateTime(rule.lastTriggeredAt)}` : "No hits yet"}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                <SearchFilterBar search={riskSearch} onSearchChange={setRiskSearch} placeholder="Search Case ID, partner, rule, or risk alert...">
                  <Select value={severityFilter} onValueChange={setSeverityFilter}>
                    <SelectTrigger className="w-[130px] h-9 text-xs"><SelectValue placeholder="Severity" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Severities</SelectItem>
                      <SelectItem value="critical">Critical</SelectItem>
                      <SelectItem value="high">High</SelectItem>
                      <SelectItem value="medium">Medium</SelectItem>
                      <SelectItem value="low">Low</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                    <SelectTrigger className="w-[165px] h-9 text-xs"><SelectValue placeholder="Category" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Categories</SelectItem>
                      <SelectItem value="self_referral">Self Referral</SelectItem>
                      <SelectItem value="duplicate_account">Duplicate Account</SelectItem>
                      <SelectItem value="suspicious_attribution">Suspicious Attribution</SelectItem>
                      <SelectItem value="unusual_referral_activity">Unusual Activity</SelectItem>
                      <SelectItem value="suspicious_application">Suspicious Application</SelectItem>
                      <SelectItem value="payment_reversal">Payment Reversal</SelectItem>
                      <SelectItem value="chargeback">Chargeback</SelectItem>
                      <SelectItem value="repeated_failed_withdrawal">Failed Withdrawals</SelectItem>
                      <SelectItem value="unusual_withdrawal_activity">Unusual Withdrawal</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={riskStatusFilter} onValueChange={setRiskStatusFilter}>
                    <SelectTrigger className="w-[140px] h-9 text-xs"><SelectValue placeholder="Status" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Statuses</SelectItem>
                      <SelectItem value="open">Open</SelectItem>
                      <SelectItem value="investigating">Investigating</SelectItem>
                      <SelectItem value="escalated">Escalated</SelectItem>
                      <SelectItem value="resolved">Resolved</SelectItem>
                      <SelectItem value="dismissed">False Positive</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select value={reviewerFilter} onValueChange={setReviewerFilter}>
                    <SelectTrigger className="w-[140px] h-9 text-xs"><SelectValue placeholder="Reviewer" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Reviewers</SelectItem>
                      <SelectItem value="unassigned">Unassigned</SelectItem>
                      {riskReviewers.map((r) => (
                        <SelectItem key={r} value={r}>{r}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input type="date" value={riskDateFrom} onChange={(e) => setRiskDateFrom(e.target.value)} className="w-[135px] h-9 text-xs" />
                  <Input type="date" value={riskDateTo} onChange={(e) => setRiskDateTo(e.target.value)} className="w-[135px] h-9 text-xs" />
                </SearchFilterBar>

                {filteredRisk.length === 0 ? (
                  <PanelEmptyState title="No risk cases matched" description="Self-referral guards, chargeback deficits, and AI agent escalations appear here." />
                ) : (
                  <div className="premium-card card-glow-rose rounded-xl border border-border bg-card overflow-hidden animate-enter">
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                            <th className="py-3 px-3 font-semibold">Case ID</th>
                            <th className="py-3 px-3 font-semibold">Partner / User</th>
                            <th className="py-3 px-3 font-semibold">Category &amp; Rule</th>
                            <th className="py-3 px-3 font-semibold">Source</th>
                            <th className="py-3 px-3 font-semibold">Severity / Score</th>
                            <th className="py-3 px-3 font-semibold">Plan / Account</th>
                            <th className="py-3 px-3 font-semibold">Risk Status</th>
                            <th className="py-3 px-3 font-semibold">Reviewer</th>
                            <th className="py-3 px-3 font-semibold">Status</th>
                            <th className="py-3 px-3 font-semibold">Created</th>
                            <th className="py-3 px-3 font-semibold text-right">Inspect</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredRisk.map((a) => (
                            <tr key={a.id} className="border-b border-border/60 last:border-0 hover:bg-muted/30">
                              <td className="py-2.5 px-3 font-mono text-[11px]">{a.id}</td>
                              <td className="py-2.5 px-3">
                                <span className="font-semibold text-foreground block">{a.userName || a.userId}</span>
                                <span className="font-mono text-[11px] text-muted-foreground">{a.userEmail || a.userId}</span>
                              </td>
                              <td className="py-2.5 px-3 font-mono">
                                <span className="block font-semibold text-foreground">{String(a.category).replace(/_/g, " ")}</span>
                                <span className="text-[11px] text-muted-foreground">{a.triggeredRule}</span>
                              </td>
                              <td className="py-2.5 px-3 font-mono text-[11px] uppercase">{a.detectionSource || "rule_engine"}</td>
                              <td className="py-2.5 px-3">
                                <div className="flex items-center gap-1.5">
                                  <StatusTag status={a.severity} />
                                  <span className="font-mono font-bold tabular-nums">{a.riskScore}</span>
                                </div>
                              </td>
                              <td className="py-2.5 px-3">
                                <span className="capitalize font-semibold block">{a.userPlan || "—"}</span>
                                <StatusTag status={a.userAccountStatus || "unknown"} />
                              </td>
                              <td className="py-2.5 px-3"><StatusTag status={a.userRiskStatus || "normal"} /></td>
                              <td className="py-2.5 px-3 font-mono text-[11px] text-muted-foreground">{a.assignedReviewer || "Unassigned"}</td>
                              <td className="py-2.5 px-3"><StatusTag status={a.status} /></td>
                              <td className="py-2.5 px-3 font-mono text-muted-foreground whitespace-nowrap">{formatDateTime(a.createdAt)}</td>
                              <td className="py-2.5 px-3 text-right">
                                <Button size="sm" variant="outline" className="cta-btn-outline h-7 px-2.5 text-xs gap-1" onClick={() => openRiskDetailDrawer(a.id)}>
                                  <Eye className="h-3 w-3" /> Case
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </TabsContent>

              {/* TAB 4: REPORTS & AUDIT */}
              <TabsContent value="reports" className="space-y-6">
                <div className="premium-card card-glow-sky rounded-xl border border-border bg-card p-5 space-y-4 animate-enter">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">Categorized Referral &amp; Financial Reports</h3>
                      <p className="text-xs text-muted-foreground">Live snapshots from ledger &amp; audit tables with currency-separated totals.</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        onClick={() => runSelectedReport(reportType, true)}
                        disabled={reportLoading}
                        className="cta-btn gap-1.5 bg-gradient-to-r from-sky-500 to-blue-600 text-white border-0"
                      >
                        <Activity className="h-3.5 w-3.5" /> {reportLoading ? "Generating..." : "Run Report"}
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => recordExportAndDownload("csv")}
                        disabled={!canExportReports || rows.length === 0}
                        className="cta-btn-outline gap-1.5"
                      >
                        <Download className="h-3.5 w-3.5" /> CSV
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!canExportReports || !report}
                        onClick={() => recordExportAndDownload("pdf")}
                        className="cta-btn-outline gap-1.5"
                      >
                        <FileText className="h-3.5 w-3.5" /> PDF
                      </Button>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {REPORT_CATEGORIES.map((cat) => (
                      <button
                        key={cat.key}
                        type="button"
                        onClick={() => {
                          setReportCategory(cat.key);
                          const first = cat.reports[0]?.key || "summary";
                          runSelectedReport(first, false);
                        }}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                          reportCategory === cat.key
                            ? "border-sky-500/60 bg-sky-500/15 text-sky-700 dark:text-sky-300"
                            : "border-border bg-muted/20 text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {cat.label}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-xs">
                    <div className="col-span-2">
                      <label className="text-muted-foreground block mb-1">Report Definition</label>
                      <Select value={reportType} onValueChange={(v) => runSelectedReport(v, false)}>
                        <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {activeCategoryObj.reports.map((rt) => (
                            <SelectItem key={rt.key} value={rt.key}>{rt.label}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <label className="text-muted-foreground block mb-1">From</label>
                      <Input type="date" value={repDateFrom} onChange={(e) => setRepDateFrom(e.target.value)} className="h-9 text-xs" />
                    </div>
                    <div>
                      <label className="text-muted-foreground block mb-1">To</label>
                      <Input type="date" value={repDateTo} onChange={(e) => setRepDateTo(e.target.value)} className="h-9 text-xs" />
                    </div>
                    <div>
                      <label className="text-muted-foreground block mb-1">Plan</label>
                      <Select value={repPlan} onValueChange={setRepPlan}>
                        <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Plans</SelectItem>
                          <SelectItem value="monthly">Monthly</SelectItem>
                          <SelectItem value="yearly">Yearly</SelectItem>
                          <SelectItem value="lifetime">Lifetime</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <label className="text-muted-foreground block mb-1">Level</label>
                      <Select value={repLevel} onValueChange={setRepLevel}>
                        <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Levels</SelectItem>
                          <SelectItem value="1">Level 1</SelectItem>
                          <SelectItem value="2">Level 2</SelectItem>
                          <SelectItem value="3">Level 3</SelectItem>
                          <SelectItem value="4">Level 4</SelectItem>
                          <SelectItem value="5">Level 5</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <label className="text-muted-foreground block mb-1">Currency</label>
                      <Input value={repCurrency === "all" ? "" : repCurrency} placeholder="All (USD)" onChange={(e) => setRepCurrency(e.target.value.trim().toUpperCase() || "all")} className="h-9 text-xs font-mono uppercase" />
                    </div>
                  </div>
                </div>

                {report?.currencies?.length > 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {report.currencies.map((cur: string) => {
                      const b = report.currencyTotals?.[cur];
                      if (!b) return null;
                      return (
                        <div key={cur} className="premium-card card-glow-emerald rounded-xl border border-border bg-card p-4 text-xs space-y-2 animate-enter">
                          <div className="flex items-center justify-between">
                            <span className="font-bold uppercase tracking-wider text-foreground">{cur} Ledger Summary</span>
                            <span className="font-mono text-[11px] text-muted-foreground">Single-Currency Rollup</span>
                          </div>
                          <div className="grid grid-cols-3 gap-2 font-mono">
                            <div>
                              <span className="text-[10px] text-muted-foreground block">Generated</span>
                              <span className="font-bold text-foreground">{formatCents(b.generatedCents, cur)}</span>
                            </div>
                            <div>
                              <span className="text-[10px] text-muted-foreground block">Pending</span>
                              <span className="font-bold text-amber-600 dark:text-amber-400">{formatCents(b.pendingCents, cur)}</span>
                            </div>
                            <div>
                              <span className="text-[10px] text-muted-foreground block">Available</span>
                              <span className="font-bold text-emerald-600 dark:text-emerald-400">{formatCents(b.availableCents, cur)}</span>
                            </div>
                            <div>
                              <span className="text-[10px] text-muted-foreground block">Reserved</span>
                              <span className="font-bold text-foreground">{formatCents(b.reservedCents, cur)}</span>
                            </div>
                            <div>
                              <span className="text-[10px] text-muted-foreground block">Paid Out</span>
                              <span className="font-bold text-sky-600 dark:text-sky-400">{formatCents(b.paidCents, cur)}</span>
                            </div>
                            <div>
                              <span className="text-[10px] text-muted-foreground block">Reversed</span>
                              <span className="font-bold text-rose-600 dark:text-rose-400">{formatCents(b.reversedCents, cur)}</span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}

                {report?.chartSeries?.length > 0 ? (
                  <div className="premium-card card-glow-violet rounded-xl border border-border bg-card p-4 space-y-3 animate-enter">
                    <div className="flex items-center justify-between">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-foreground">{report.title} — Distribution</h4>
                      <span className="text-[11px] font-mono text-muted-foreground">Breakdown Chart</span>
                    </div>
                    <div className="h-[220px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={report.chartSeries}>
                          <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} />
                          <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                          <YAxis tick={{ fontSize: 11 }} />
                          <Tooltip />
                          <Bar dataKey="valueUsd" fill="#0ea5e9" radius={[6, 6, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                ) : null}

                {reportLoading ? (
                  <PanelLoadingState label="Generating categorized report..." />
                ) : rows.length === 0 ? (
                  <PanelEmptyState
                    title={`${report?.title || "Report"} has no matching rows`}
                    description={(report?.notes || [])[0] || "Adjust filters or date range to inspect records."}
                  />
                ) : (
                  <div className="premium-card card-glow-indigo rounded-xl border border-border bg-card overflow-hidden animate-enter">
                    <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">{report?.title}</h3>
                      <span className="text-[11px] font-mono text-muted-foreground">{rows.length} row(s)</span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                            {columns.map((col) => (
                              <th key={col} className="py-2.5 px-4 font-semibold whitespace-nowrap">
                                {col.replace(/([A-Z])/g, " $1").replace(/_/g, " ")}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {rows.map((row: any, idx: number) => (
                            <tr key={idx} className="border-b border-border/60 last:border-0 hover:bg-muted/30">
                              {columns.map((col) => (
                                <td key={col} className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap">
                                  {formatCellValue(col, row[col])}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {reportJobs.length > 0 ? (
                  <div className="premium-card card-glow-amber rounded-xl border border-border bg-card overflow-hidden animate-enter">
                    <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-foreground flex items-center gap-2">
                        <Clock className="h-3.5 w-3.5 text-amber-500" /> Recent Report Runs &amp; Exports ({reportJobs.length})
                      </h3>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                            <th className="py-2 px-4 font-semibold">Report</th>
                            <th className="py-2 px-4 font-semibold">Format</th>
                            <th className="py-2 px-4 font-semibold">Rows</th>
                            <th className="py-2 px-4 font-semibold">Requested By</th>
                            <th className="py-2 px-4 font-semibold">Generated At</th>
                          </tr>
                        </thead>
                        <tbody>
                          {reportJobs.slice(0, 12).map((job) => (
                            <tr key={job.id} className="border-b border-border/60 last:border-0">
                              <td className="py-2 px-4 font-semibold text-foreground">{job.title}</td>
                              <td className="py-2 px-4 font-mono uppercase">{job.exportFormat}</td>
                              <td className="py-2 px-4 font-mono tabular-nums">{job.rowCount}</td>
                              <td className="py-2 px-4 font-mono text-muted-foreground">{job.requestedByEmail || job.requestedBy}</td>
                              <td className="py-2 px-4 font-mono text-muted-foreground">{formatDateTime(job.createdAt)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : null}

                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                      Immutable Redacted Referral Audit History ({filteredLogs.length})
                    </h3>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!canExportReports}
                      onClick={async () => {
                        const exportRows = filteredLogs.map((l) => ({
                          id: l.id,
                          timestamp: l.timestamp,
                          actorType: l.actorType,
                          actorId: l.actorId,
                          actorEmail: l.actorEmail || "",
                          action: l.action,
                          entityType: l.entityType,
                          entityId: l.entityId,
                          result: l.result,
                          reason: l.reason || "",
                          requestId: l.requestId || "",
                        }));
                        exportRowsToCsv("referral-audit-logs", exportRows);
                        try {
                          const res = await referralFetch("/api/admin/referrals/reports/export-audit", {
                            method: "POST",
                            body: JSON.stringify({
                              reportType: "immutable_audit_logs",
                              title: "Immutable Referral Audit Logs",
                              format: "csv",
                              rowCount: exportRows.length,
                            }),
                          });
                          if (res.reportJobs) setReportJobs(res.reportJobs);
                        } catch {
                          // ignore logging error after download
                        }
                      }}
                      className="cta-btn-outline gap-1.5"
                    >
                      <Download className="h-3.5 w-3.5" /> Export Audit CSV
                    </Button>
                  </div>

                  <SearchFilterBar search={auditSearch} onSearchChange={setAuditSearch} placeholder="Search audit ID, action, entity, admin email, or request ID...">
                    <Select value={actorFilter} onValueChange={setActorFilter}>
                      <SelectTrigger className="w-[125px] h-9 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Actors</SelectItem>
                        <SelectItem value="admin">Admin</SelectItem>
                        <SelectItem value="user">User</SelectItem>
                        <SelectItem value="system">System</SelectItem>
                        <SelectItem value="agent">AI Agent</SelectItem>
                        <SelectItem value="webhook">Webhook</SelectItem>
                      </SelectContent>
                    </Select>
                    <Select value={entityTypeFilter} onValueChange={setEntityTypeFilter}>
                      <SelectTrigger className="w-[155px] h-9 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Entities</SelectItem>
                        {auditEntityTypes.map((et) => (
                          <SelectItem key={et} value={et}>{et}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Select value={resultFilter} onValueChange={setResultFilter}>
                      <SelectTrigger className="w-[120px] h-9 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Results</SelectItem>
                        <SelectItem value="success">Success</SelectItem>
                        <SelectItem value="blocked">Blocked</SelectItem>
                        <SelectItem value="failed">Failed</SelectItem>
                      </SelectContent>
                    </Select>
                    <Input type="date" value={auditDateFrom} onChange={(e) => setAuditDateFrom(e.target.value)} className="w-[130px] h-9 text-xs" />
                    <Input type="date" value={auditDateTo} onChange={(e) => setAuditDateTo(e.target.value)} className="w-[130px] h-9 text-xs" />
                  </SearchFilterBar>

                  <div className="premium-card card-glow-violet rounded-xl border border-border bg-card overflow-hidden animate-enter">
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                            <th className="py-2.5 px-3 font-semibold">Timestamp</th>
                            <th className="py-2.5 px-3 font-semibold">Actor</th>
                            <th className="py-2.5 px-3 font-semibold">Action</th>
                            <th className="py-2.5 px-3 font-semibold">Entity</th>
                            <th className="py-2.5 px-3 font-semibold">Result</th>
                            <th className="py-2.5 px-3 font-semibold">Reason</th>
                            <th className="py-2.5 px-3 font-semibold">Request ID</th>
                            <th className="py-2.5 px-3 font-semibold text-right">Inspect</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredLogs.slice(0, 120).map((log) => (
                            <tr key={log.id} className="border-b border-border/60 last:border-0 hover:bg-muted/30">
                              <td className="py-2 px-3 font-mono text-muted-foreground whitespace-nowrap">{formatDateTime(log.timestamp)}</td>
                              <td className="py-2 px-3">
                                <span className="font-mono text-[11px] uppercase block">{log.actorType}</span>
                                <span className="text-[11px] text-muted-foreground">{log.actorEmail || log.actorId}</span>
                              </td>
                              <td className="py-2 px-3 font-mono font-semibold text-foreground">{log.action}</td>
                              <td className="py-2 px-3 font-mono text-muted-foreground">
                                {log.entityType}: {log.entityId}
                              </td>
                              <td className="py-2 px-3"><StatusTag status={log.result} /></td>
                              <td className="py-2 px-3 text-muted-foreground max-w-xs truncate">{log.reason || "—"}</td>
                              <td className="py-2 px-3 font-mono text-[11px] text-muted-foreground">{log.requestId || "—"}</td>
                              <td className="py-2 px-3 text-right">
                                <Button size="sm" variant="outline" className="cta-btn-outline h-7 px-2 text-xs" onClick={() => openAuditDetail(log.id)}>
                                  Details
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </TabsContent>
            </Tabs>
          )}
        </div>

        {/* Publish Settings Confirmation Modal */}
        <Dialog open={publishDialogOpen} onOpenChange={setPublishDialogOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Publish New Settings Version</DialogTitle>
              <DialogDescription>
                Publishing creates an immutable version snapshot (current v{config?.version}) and writes old/new diffs to the referral audit log.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2 text-xs">
              <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1 font-mono text-[11px]">
                <p>Program Enabled: {String(programEnabled)} · Maintenance: {String(maintenanceMode)}</p>
                <p>Timezone: {timezone} · Hold Days: {holdingDays}</p>
                <p>Discounts: M {monthlyDiscountPct}% / Y {yearlyDiscountPct}% / L {lifetimeDiscountPct}%</p>
                <p>Withdrawals: ${minWithdrawUsd}–${maxWithdrawUsd} ({withdrawalCurrency})</p>
              </div>
              <div>
                <label className="font-semibold text-foreground block mb-1">Mandatory Audit Change Reason *</label>
                <Textarea
                  rows={3}
                  value={publishReason}
                  onChange={(e) => setPublishReason(e.target.value)}
                  placeholder="Describe why this settings version is being published..."
                  className="text-xs"
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPublishDialogOpen(false)} disabled={savingSettings}>Cancel</Button>
              <Button
                onClick={handlePublishSettings}
                disabled={savingSettings || !publishReason.trim()}
                className="cta-btn bg-gradient-to-r from-sky-500 to-blue-600 text-white border-0"
              >
                {savingSettings ? "Publishing..." : "Confirm & Publish"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Unsaved Changes Tab Switch Guard */}
        <Dialog open={Boolean(pendingTabTarget)} onOpenChange={(o) => !o && setPendingTabTarget(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Unsaved Settings Changes</DialogTitle>
              <DialogDescription>
                You have unpublished edits on Program Settings. Discard your draft edits and switch tabs, or stay to publish a new version?
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setPendingTabTarget(null)}>Stay on Settings</Button>
              <Button variant="destructive" onClick={confirmDiscardAndSwitchTab}>Discard &amp; Switch Tab</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Config Version Detail Drawer */}
        <Sheet open={Boolean(selectedVersion)} onOpenChange={(o) => !o && setSelectedVersion(null)}>
          <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
            <SheetHeader>
              <SheetTitle>Settings Snapshot v{selectedVersion?.version}</SheetTitle>
            </SheetHeader>
            {selectedVersion ? (
              <div className="mt-4 space-y-3 text-xs">
                <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1">
                  <p><span className="text-muted-foreground">Status:</span> <StatusTag status={selectedVersion.status} /></p>
                  <p><span className="text-muted-foreground">Published:</span> {formatDateTime(selectedVersion.createdAt)}</p>
                  <p><span className="text-muted-foreground">Updated By:</span> {selectedVersion.updatedByEmail || selectedVersion.createdBy}</p>
                  <p><span className="text-muted-foreground">Reason:</span> {selectedVersion.changeReason}</p>
                </div>
                <pre className="rounded-lg border border-border bg-muted/30 p-3 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                  {JSON.stringify(selectedVersion, null, 2)}
                </pre>
              </div>
            ) : null}
          </SheetContent>
        </Sheet>

        {/* Run Diagnostic Confirmation */}
        <Dialog open={Boolean(runConfirmAgent)} onOpenChange={(o) => !o && setRunConfirmAgent(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Run Safe Diagnostic — {runConfirmAgent?.agent_name}</DialogTitle>
              <DialogDescription>
                Runs deterministic read/audit tools only ({(runConfirmAgent?.allowed_tools || []).join(", ")}). Cannot modify wallet balances, ledger entries, or approve payouts.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button variant="outline" onClick={() => setRunConfirmAgent(null)} disabled={Boolean(busyAgentId)}>Cancel</Button>
              <Button onClick={handleConfirmRunAgent} disabled={Boolean(busyAgentId)} className="bg-sky-500 hover:bg-sky-600 text-white border-0">
                {busyAgentId ? "Running..." : "Confirm Run"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Disable/Enable Agent Confirmation */}
        <Dialog open={Boolean(toggleConfirmAgent)} onOpenChange={(o) => !o && setToggleConfirmAgent(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>
                {toggleConfirmAgent?.status === "active" ? "Disable" : "Enable"} {toggleConfirmAgent?.agent_name}
              </DialogTitle>
              <DialogDescription>
                Updates agent lifecycle status in the central Agent Registry and logs an immutable audit event.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2 py-2">
              <label className="text-xs font-semibold block">Mandatory Reason *</label>
              <Textarea rows={2} value={toggleReason} onChange={(e) => setToggleReason(e.target.value)} placeholder="Enter administrative reason..." className="text-xs" />
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setToggleConfirmAgent(null)} disabled={Boolean(busyAgentId)}>Cancel</Button>
              <Button onClick={handleConfirmTogglePause} disabled={Boolean(busyAgentId) || !toggleReason.trim()}>
                {busyAgentId ? "Updating..." : toggleConfirmAgent?.status === "active" ? "Confirm Disable" : "Confirm Enable"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Escalate Dialog */}
        <Dialog open={Boolean(escalateAgent)} onOpenChange={(o) => !o && setEscalateAgent(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Escalate Case via {escalateAgent?.agent_name}</DialogTitle>
              <DialogDescription>
                Creates a flagged Risk &amp; Fraud alert requiring administrator review.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2 text-xs">
              <div>
                <label className="font-semibold block mb-1">Partner User ID *</label>
                <Input value={escalateUserId} onChange={(e) => setEscalateUserId(e.target.value)} placeholder="User UUID or ID..." className="h-9 font-mono" />
              </div>
              <div>
                <label className="font-semibold block mb-1">Severity</label>
                <Select value={escalateSeverity} onValueChange={(v) => setEscalateSeverity(v as any)}>
                  <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="medium">Medium</SelectItem>
                    <SelectItem value="high">High</SelectItem>
                    <SelectItem value="critical">Critical</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="font-semibold block mb-1">Risk Summary *</label>
                <Textarea rows={3} value={escalateSummary} onChange={(e) => setEscalateSummary(e.target.value)} placeholder="Describe suspected anomaly..." className="text-xs" />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setEscalateAgent(null)} disabled={Boolean(busyAgentId)}>Cancel</Button>
              <Button onClick={handleEscalate} disabled={Boolean(busyAgentId) || !escalateUserId.trim() || !escalateSummary.trim()}>
                {busyAgentId ? "Escalating..." : "Escalate to Risk Queue"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* 7-Section Agent Detail Drawer */}
        <Sheet open={agentDrawerLoading || Boolean(agentDrawerDetail)} onOpenChange={(o) => !o && setAgentDrawerDetail(null)}>
          <SheetContent className="w-full sm:max-w-2xl overflow-y-auto" data-ai-demo="true">
            <SheetHeader>
              <SheetTitle>
                {agentDrawerDetail?.agent?.agent_id} — {agentDrawerDetail?.agent?.agent_name}
              </SheetTitle>
            </SheetHeader>
            {agentDrawerLoading ? (
              <PanelLoadingState label="Loading 7-section agent telemetry & configuration..." />
            ) : agentDrawerDetail ? (
              <div className="mt-4 space-y-5 text-xs">
                <div className="rounded-lg border border-border p-3.5 space-y-1.5">
                  <p className="font-bold uppercase tracking-wider text-foreground">1. Overview &amp; Identity</p>
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground">Status</span>
                    <StatusTag status={agentDrawerDetail.agent?.status} />
                  </div>
                  <p className="text-muted-foreground">{agentDrawerDetail.agent?.description}</p>
                  <p className="font-mono text-[11px]">
                    Provider: {agentDrawerDetail.providerSummary?.defaultProvider?.displayName || "Deterministic Tool Runtime"} · Model: {agentDrawerDetail.providerSummary?.defaultProvider?.defaultModel || "n/a"}
                  </p>
                </div>

                <div className="rounded-lg border border-border p-3.5 space-y-2">
                  <p className="font-bold uppercase tracking-wider text-foreground">2. Responsibilities &amp; Prohibited Boundaries</p>
                  <ul className="list-disc pl-4 space-y-1 text-muted-foreground">
                    {(agentDrawerDetail.seedInfo?.responsibilities || []).map((r: string) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                  <div className="rounded bg-rose-500/10 border border-rose-500/30 p-2.5 text-rose-700 dark:text-rose-300 space-y-1">
                    <p className="font-semibold">Hard Prohibited Operations:</p>
                    <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                      {(agentDrawerDetail.permissionsAndTools?.forbiddenCapabilities || []).map((f: string) => (
                        <li key={f}>{f}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="rounded-lg border border-border p-3.5 space-y-1.5">
                  <p className="font-bold uppercase tracking-wider text-foreground">3. Permissions &amp; Gateway Tools</p>
                  <p><span className="font-semibold">Allowed Tools:</span> <span className="font-mono text-muted-foreground">{(agentDrawerDetail.permissionsAndTools?.allowedTools || []).join(", ")}</span></p>
                  <p><span className="font-semibold">Permissions:</span> <span className="font-mono text-muted-foreground">{(agentDrawerDetail.permissionsAndTools?.permissions || []).join(", ")}</span></p>
                </div>

                <div className="rounded-lg border border-border p-3.5 space-y-3">
                  <p className="font-bold uppercase tracking-wider text-foreground">4. Configurable Automation Rules</p>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="text-muted-foreground block mb-1">Monitoring Frequency</label>
                      <Select value={editAutoFreq} onValueChange={setEditAutoFreq} disabled={!canConfigureAgents}>
                        <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="realtime_event">Real-time Event</SelectItem>
                          <SelectItem value="every_15m">Every 15 Minutes (Scheduler)</SelectItem>
                          <SelectItem value="hourly">Hourly</SelectItem>
                          <SelectItem value="manual_only">Manual Only</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <label className="text-muted-foreground block mb-1">SLA Escalation Warning (Hours)</label>
                      <Input type="number" min={1} value={editSlaHours} onChange={(e) => setEditSlaHours(e.target.value)} disabled={!canConfigureAgents} className="h-8 font-mono" />
                    </div>
                  </div>
                  <div className="space-y-2">
                    {editAutoRules.map((rule) => (
                      <div key={rule.id} className="flex items-center justify-between gap-3 rounded border border-border p-2.5">
                        <div>
                          <p className="font-semibold text-foreground">{rule.name} <span className="font-mono text-[10px] text-muted-foreground">({rule.triggerType})</span></p>
                          <p className="text-[11px] text-muted-foreground">{rule.description}</p>
                        </div>
                        <Switch
                          checked={Boolean(rule.enabled)}
                          disabled={!canConfigureAgents}
                          onCheckedChange={(checked) =>
                            setEditAutoRules((prev) =>
                              prev.map((item) => (item.id === rule.id ? { ...item, enabled: checked } : item))
                            )
                          }
                        />
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="flex items-center justify-between rounded border border-border px-2.5 py-2">
                      <span>Auto-Escalate High Severity</span>
                      <Switch checked={editEscalateHigh} onCheckedChange={setEditEscalateHigh} disabled={!canConfigureAgents} />
                    </div>
                    <div className="flex items-center justify-between rounded border border-border px-2.5 py-2">
                      <span>Escalate on Tool Failure</span>
                      <Switch checked={editEscalateFail} onCheckedChange={setEditEscalateFail} disabled={!canConfigureAgents} />
                    </div>
                  </div>
                  <div>
                    <label className="text-muted-foreground block mb-1">Escalation Notification Recipients (CSV Emails)</label>
                    <Input value={editRecipientsCsv} onChange={(e) => setEditRecipientsCsv(e.target.value)} disabled={!canConfigureAgents} placeholder="compliance@geflow.ai" className="h-8 text-xs" />
                  </div>
                  {canConfigureAgents ? (
                    <div className="space-y-2 pt-2 border-t border-border">
                      <Input value={agentConfigReason} onChange={(e) => setAgentConfigReason(e.target.value)} placeholder="Mandatory audit reason to save agent config..." className="h-8 text-xs" />
                      <Button size="sm" onClick={handleSaveAgentConfig} disabled={savingAgentConfig || !agentConfigReason.trim()} className="gap-1.5 bg-sky-500 hover:bg-sky-600 text-white border-0">
                        <Save className="h-3.5 w-3.5" /> {savingAgentConfig ? "Saving..." : "Save Agent Configuration"}
                      </Button>
                    </div>
                  ) : null}
                </div>

                <div className="rounded-lg border border-border p-3.5 space-y-2">
                  <p className="font-bold uppercase tracking-wider text-foreground">5. Recent Executions ({(agentDrawerDetail.executions || []).length})</p>
                  {(agentDrawerDetail.executions || []).slice(0, 8).map((ex: any) => (
                    <div key={ex.execution_id} className="rounded border border-border/60 p-2 flex items-center justify-between gap-2">
                      <div>
                        <p className="font-mono font-semibold">{ex.execution_id}</p>
                        <p className="text-[11px] text-muted-foreground">{ex.output?.summary || ex.error || "Completed"}</p>
                      </div>
                      <StatusTag status={ex.status} />
                    </div>
                  ))}
                  {(agentDrawerDetail.executions || []).length === 0 ? <p className="text-muted-foreground">No executions recorded yet.</p> : null}
                </div>

                <div className="rounded-lg border border-border p-3.5 space-y-1">
                  <p className="font-bold uppercase tracking-wider text-foreground">6. Usage &amp; Latency Metrics</p>
                  <p className="font-mono text-[11px]">
                    Runs: {agentDrawerDetail.metrics?.totalExecutions} · Succeeded: {agentDrawerDetail.metrics?.succeededExecutions} · Failed: {agentDrawerDetail.metrics?.failedExecutions} · Avg Latency: {agentDrawerDetail.metrics?.avgLatencyMs}ms
                  </p>
                  <p className="text-muted-foreground text-[11px]">{agentDrawerDetail.metrics?.tokenUsageNote}</p>
                </div>

                <div className="rounded-lg border border-border p-3.5 space-y-1.5">
                  <p className="font-bold uppercase tracking-wider text-foreground">7. Registry Versions &amp; Audit History</p>
                  <p className="font-mono text-[11px] text-muted-foreground">
                    Versions: {(agentDrawerDetail.versionRecords || []).length} · Audit Events: {(agentDrawerDetail.auditHistory || []).length} · Gateway Logs: {(agentDrawerDetail.gatewayAudit || []).length}
                  </p>
                </div>
              </div>
            ) : null}
          </SheetContent>
        </Sheet>

        {/* 14-Point Risk Case Detail Drawer */}
        <Sheet open={riskDetailLoading || Boolean(riskDetail)} onOpenChange={(o) => !o && setRiskDetail(null)}>
          <SheetContent className="w-full sm:max-w-2xl overflow-y-auto">
            <SheetHeader>
              <SheetTitle>Risk Case {riskDetail?.caseInfo?.id}</SheetTitle>
            </SheetHeader>
            {riskDetailLoading ? (
              <PanelLoadingState label="Loading 14-point risk investigation dossier..." />
            ) : riskDetail ? (
              <div className="mt-4 space-y-4 text-xs">
                <div className="rounded-lg border border-border bg-muted/20 p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <StatusTag status={riskDetail.caseInfo?.severity} />
                      <span className="font-mono font-bold">Score: {riskDetail.caseInfo?.riskScore}/100</span>
                      <StatusTag status={riskDetail.caseInfo?.status} />
                    </div>
                    <span className="font-mono text-[11px] text-muted-foreground">{riskDetail.caseInfo?.triggeredRule}</span>
                  </div>
                  <p className="text-foreground font-medium">{riskDetail.caseInfo?.description}</p>
                  <p className="text-muted-foreground">{riskDetail.riskScoreExplanation}</p>
                  {riskDetail.aiAssessment ? (
                    <div className="rounded border border-sky-500/30 bg-sky-500/10 p-2 text-[11px] text-sky-700 dark:text-sky-300">
                      <span className="font-semibold">AI Advisory Summary (Non-Authoritative):</span> {riskDetail.aiAssessment.summary}
                    </div>
                  ) : null}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-lg border border-border p-3 space-y-1">
                    <p className="font-bold uppercase tracking-wider text-muted-foreground text-[10px]">Partner Account</p>
                    <p className="font-semibold text-foreground">{riskDetail.account?.fullName || riskDetail.caseInfo?.userId}</p>
                    <p className="font-mono text-[11px] text-muted-foreground">{riskDetail.account?.email || "—"}</p>
                    <div className="flex items-center gap-1.5 pt-1">
                      <StatusTag status={riskDetail.account?.status || "unknown"} />
                      <StatusTag status={riskDetail.account?.riskStatus || "normal"} />
                    </div>
                  </div>
                  <div className="rounded-lg border border-border p-3 space-y-1 font-mono text-[11px]">
                    <p className="font-bold uppercase tracking-wider text-muted-foreground text-[10px] font-sans">Wallet Snapshot</p>
                    <p>Pending: {formatCents(riskDetail.wallet?.pendingCents, riskDetail.wallet?.currency)}</p>
                    <p>Available: {formatCents(riskDetail.wallet?.availableCents, riskDetail.wallet?.currency)}</p>
                    <p>Reserved: {formatCents(riskDetail.wallet?.reservedCents, riskDetail.wallet?.currency)}</p>
                    <p>Attributions: {riskDetail.referralRelationships?.asReferrerCount ?? 0} · Comms: {(riskDetail.relatedCommissions || []).length} · Withdrawals: {(riskDetail.relatedWithdrawals || []).length}</p>
                  </div>
                </div>

                <div className="rounded-lg border border-border p-3 space-y-2">
                  <p className="font-bold uppercase tracking-wider text-foreground">Case Governance Actions</p>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { action: "investigate", label: "Mark Investigating", req: false, perm: "referral.risk.investigate" },
                      { action: "assign", label: "Assign Reviewer", req: false, perm: "referral.risk.assign" },
                      { action: "note", label: "Add Note", req: true, perm: "referral.risk.investigate" },
                      { action: "escalate", label: "Escalate", req: true, perm: "referral.risk.investigate" },
                      { action: "hold", label: "Apply Risk Hold", req: true, perm: "referral.risk.hold" },
                      { action: "release_hold", label: "Release Hold", req: false, perm: "referral.risk.release" },
                      { action: "suspend_account", label: "Suspend Account", req: true, perm: "referral.users.suspend" },
                      { action: "reactivate_account", label: "Clear Restriction", req: false, perm: "referral.users.reactivate" },
                      { action: "resolve", label: "Resolve Case", req: true, perm: "referral.risk.resolve" },
                      { action: "false_positive", label: "Dismiss (False Positive)", req: true, perm: "referral.risk.resolve" },
                    ].map((btn) => (
                      <Button
                        key={btn.action}
                        size="sm"
                        variant={btn.action === "suspend_account" || btn.action === "hold" ? "destructive" : "outline"}
                        disabled={!hasPerm(btn.perm)}
                        className="h-7 px-2.5 text-[11px]"
                        onClick={() => {
                          setRiskActionReason("");
                          setRiskActionReviewer(riskDetail.caseInfo?.assignedReviewer || "");
                          setRiskActionModal({
                            alertId: riskDetail.caseInfo.id,
                            action: btn.action as any,
                            title: btn.label,
                            description: `Apply '${btn.label}' to case ${riskDetail.caseInfo.id}.`,
                            reasonRequired: btn.req,
                          });
                        }}
                      >
                        {btn.label}
                      </Button>
                    ))}
                  </div>
                </div>

                <div className="rounded-lg border border-border p-3 space-y-2">
                  <p className="font-bold uppercase tracking-wider text-foreground">
                    Investigation &amp; Notes History ({(riskDetail.investigationHistory || []).length})
                  </p>
                  {(riskDetail.investigationHistory || []).map((ev: any) => (
                    <div key={ev.id} className="rounded border border-border/60 p-2 text-[11px]">
                      <div className="flex items-center justify-between font-mono">
                        <span className="font-semibold text-foreground">{ev.action}</span>
                        <span className="text-muted-foreground">{formatDateTime(ev.createdAt)}</span>
                      </div>
                      <p className="text-muted-foreground">By {ev.actorEmail || ev.actorId}{ev.summary ? ` — ${ev.summary}` : ""}</p>
                    </div>
                  ))}
                  {(riskDetail.investigationHistory || []).length === 0 ? (
                    <p className="text-muted-foreground">No investigation steps logged yet.</p>
                  ) : null}
                </div>
              </div>
            ) : null}
          </SheetContent>
        </Sheet>

        {/* Risk Action Confirmation Dialog */}
        <Dialog open={Boolean(riskActionModal)} onOpenChange={(o) => !o && setRiskActionModal(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{riskActionModal?.title}</DialogTitle>
              <DialogDescription>{riskActionModal?.description}</DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2 text-xs">
              {riskActionModal?.action === "assign" ? (
                <div>
                  <label className="font-semibold block mb-1">Assigned Reviewer Email or Admin ID *</label>
                  <Input value={riskActionReviewer} onChange={(e) => setRiskActionReviewer(e.target.value)} placeholder="compliance@geflow.ai" className="h-9" />
                </div>
              ) : null}
              {riskActionModal?.action === "escalate" ? (
                <div>
                  <label className="font-semibold block mb-1">Escalated Severity</label>
                  <Select value={riskActionSeverity} onValueChange={(v) => setRiskActionSeverity(v as any)}>
                    <SelectTrigger className="h-9 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="medium">Medium</SelectItem>
                      <SelectItem value="high">High</SelectItem>
                      <SelectItem value="critical">Critical</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              ) : null}
              <div>
                <label className="font-semibold block mb-1">
                  {riskActionModal?.reasonRequired ? "Mandatory Investigation Reason / Note *" : "Audit Note (Optional)"}
                </label>
                <Textarea rows={3} value={riskActionReason} onChange={(e) => setRiskActionReason(e.target.value)} placeholder="Enter verification details..." className="text-xs" />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setRiskActionModal(null)} disabled={busyRisk}>Cancel</Button>
              <Button
                onClick={handleSubmitRiskAction}
                disabled={
                  busyRisk ||
                  (Boolean(riskActionModal?.reasonRequired) && !riskActionReason.trim()) ||
                  (riskActionModal?.action === "assign" && !riskActionReviewer.trim())
                }
              >
                {busyRisk ? "Recording..." : "Confirm Action"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Audit Log Detail Drawer */}
        <Sheet open={auditDetailLoading || Boolean(auditDetail)} onOpenChange={(o) => !o && setAuditDetail(null)}>
          <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
            <SheetHeader>
              <SheetTitle>Audit Record {auditDetail?.log?.id}</SheetTitle>
            </SheetHeader>
            {auditDetailLoading ? (
              <PanelLoadingState label="Loading redacted audit details..." />
            ) : auditDetail?.log ? (
              <div className="mt-4 space-y-3 text-xs">
                <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1 font-mono text-[11px]">
                  <p>Timestamp: {formatDateTime(auditDetail.log.timestamp)}</p>
                  <p>Actor: {auditDetail.log.actorType} · {auditDetail.log.actorEmail || auditDetail.log.actorId}</p>
                  <p>Action: {auditDetail.log.action}</p>
                  <p>Entity: {auditDetail.log.entityType} ({auditDetail.log.entityId})</p>
                  <p>Result: {auditDetail.log.result}</p>
                  <p>Request ID: {auditDetail.log.requestId || "—"}</p>
                  <p>Reason: {auditDetail.log.reason || "—"}</p>
                </div>
                {auditDetail.log.previousValues ? (
                  <div>
                    <p className="font-semibold mb-1">Previous Values (Redacted)</p>
                    <pre className="rounded-lg border border-border bg-muted/20 p-3 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                      {JSON.stringify(auditDetail.log.previousValues, null, 2)}
                    </pre>
                  </div>
                ) : null}
                {auditDetail.log.newValues ? (
                  <div>
                    <p className="font-semibold mb-1">New Values (Redacted)</p>
                    <pre className="rounded-lg border border-border bg-muted/20 p-3 font-mono text-[11px] overflow-x-auto whitespace-pre-wrap">
                      {JSON.stringify(auditDetail.log.newValues, null, 2)}
                    </pre>
                  </div>
                ) : null}
                {(auditDetail.relatedEvents || []).length > 0 ? (
                  <div className="space-y-1.5">
                    <p className="font-semibold">Related Timeline Events ({auditDetail.relatedEvents.length})</p>
                    {auditDetail.relatedEvents.map((ev: any) => (
                      <div key={ev.id} className="rounded border border-border/60 p-2 font-mono text-[11px]">
                        <span className="font-semibold">{ev.action}</span> · {formatDateTime(ev.timestamp)}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </SheetContent>
        </Sheet>
      </PanelLayout>
    </AdminGuard>
  );
};

export default AdminSettingsAndAutomationPage;

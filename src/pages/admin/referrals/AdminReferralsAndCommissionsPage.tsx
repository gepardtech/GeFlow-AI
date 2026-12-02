import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowUpDown,
  Award,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  DollarSign,
  Download,
  Eye,
  GitBranch,
  History,
  Link2,
  Lock,
  Percent,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  SearchCheck,
  ShieldAlert,
  Users,
} from "lucide-react";
import AdminGuard from "@/components/AdminGuard";
import PanelLayout from "@/components/PanelLayout";
import { ADMIN_IDENTITY, ADMIN_NAV } from "@/lib/panelNav";
import { getAppUrl } from "@/lib/appUrl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useToast } from "@/hooks/use-toast";
import {
  ConfirmReasonDialog,
  PanelEmptyState,
  PanelErrorState,
  ReferralPageHeader,
  StatusTag,
} from "@/components/referrals/ReferralUi";
import {
  exportRowsToCsv,
  formatBps,
  formatCents,
  formatDateTime,
  LevelRuleTier,
  referralFetch,
  ReferralRuleConfig,
} from "@/lib/referralApi";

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

function formatCurrencyBreakdown(
  byCur: Record<string, { generatedCents?: number; pendingCents?: number }> | undefined,
  field: "generatedCents" | "pendingCents"
): string {
  if (!byCur) return formatCents(0, "USD");
  const entries = Object.values(byCur);
  if (entries.length === 0) return formatCents(0, "USD");
  return entries.map((e) => formatCents(e[field] || 0, e.currency || "USD")).join(" + ");
}

function TierEditor({
  title,
  planName,
  tiers,
  config,
  readOnly,
  onChange,
}: {
  title: string;
  planName: string;
  tiers: LevelRuleTier[];
  config: ReferralRuleConfig | null;
  readOnly: boolean;
  onChange: (next: LevelRuleTier[]) => void;
}) {
  const updateTier = (idx: number, field: "rateBps" | "progressionTarget", raw: string) => {
    const next = tiers.map((t, i) => {
      if (i !== idx) return t;
      if (field === "rateBps") {
        const bps = Math.max(0, Math.min(10000, Math.round(Number(raw || 0) * 100)));
        return { ...t, rateBps: bps };
      }
      const target = raw.trim() === "" ? null : Math.max(1, Math.trunc(Number(raw)));
      return {
        ...t,
        progressionTarget: target,
        milestoneLabel: target === null ? "Final level" : `${target} qualified direct referrals`,
      };
    });
    onChange(next);
  };

  return (
    <div className="premium-card card-glow-sky rounded-xl border border-border bg-card overflow-hidden animate-enter">
      <div className="px-4 py-3 border-b border-border bg-muted/20 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-sky-500/15 text-sky-500 flex items-center justify-center shrink-0">
              <Percent className="h-3.5 w-3.5" />
            </div>
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">{title}</h3>
              <p className="text-[11px] font-mono text-muted-foreground">Plan: {planName} · Levels 1–5 Max</p>
            </div>
          </div>
          <StatusTag status={config?.status || "active"} />
        </div>
        {config ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-muted-foreground pt-1 border-t border-border/50">
            <span>Version: {config.version}</span>
            <span>Effective: {formatDateTime(config.createdAt)}</span>
          </div>
        ) : null}
      </div>
      <div className="divide-y divide-border/60">
        {tiers.map((t, idx) => (
          <div key={t.level} className="grid grid-cols-12 items-center gap-3 px-4 py-2.5 text-xs">
            <div className="col-span-3">
              <span className="font-mono font-semibold text-foreground block">Level {t.level}</span>
              <span className="text-[10px] text-muted-foreground">{t.milestoneLabel}</span>
            </div>
            <div className="col-span-4">
              <label className="text-[10px] text-muted-foreground block mb-1">Rate (%)</label>
              <Input
                type="number"
                step="0.25"
                min="0"
                max="100"
                disabled={readOnly}
                value={(t.rateBps / 100).toString()}
                onChange={(e) => updateTier(idx, "rateBps", e.target.value)}
                className="h-8 text-xs font-mono"
              />
            </div>
            <div className="col-span-5">
              <label className="text-[10px] text-muted-foreground block mb-1">Target (blank = Final)</label>
              <Input
                type="number"
                min="1"
                disabled={readOnly}
                placeholder="Final"
                value={t.progressionTarget === null ? "" : String(t.progressionTarget)}
                onChange={(e) => updateTier(idx, "progressionTarget", e.target.value)}
                className="h-8 text-xs font-mono"
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function validateTierGroup(label: string, tiers: LevelRuleTier[]): string[] {
  const errs: string[] = [];
  if (tiers.length !== 5) {
    errs.push(`${label}: Must define exactly 5 commission levels (L1–L5).`);
    return errs;
  }
  for (let i = 0; i < tiers.length; i++) {
    const cur = tiers[i];
    if (cur.level !== i + 1) errs.push(`${label} L${i + 1}: Invalid level index.`);
    if (cur.rateBps <= 0 || cur.rateBps > 10000) {
      errs.push(`${label} L${cur.level}: Commission percentage must be between 0.01% and 100%.`);
    }
    if (i > 0 && cur.rateBps < tiers[i - 1].rateBps) {
      errs.push(`${label} L${cur.level}: Commission rate (${formatBps(cur.rateBps)}) cannot be lower than L${i} (${formatBps(tiers[i - 1].rateBps)}).`);
    }
    if (cur.progressionTarget !== null) {
      if (!Number.isInteger(cur.progressionTarget) || cur.progressionTarget < 1) {
        errs.push(`${label} L${cur.level}: Qualification target must be a positive whole number.`);
      }
      const prev = i > 0 ? tiers[i - 1].progressionTarget : null;
      if (prev !== null && cur.progressionTarget <= prev) {
        errs.push(`${label} L${cur.level}: Target (${cur.progressionTarget}) must be greater than L${i} target (${prev}).`);
      }
    }
  }
  return errs;
}

export const AdminReferralsAndCommissionsPage: React.FC = () => {
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get("tab") || "tracking";
  const [activeTab, setActiveTab] = useState<string>(
    ["tracking", "codes", "rules", "transactions"].includes(initialTab) ? initialTab : "tracking"
  );

  // Header Controls & Shared Meta
  const [dateRange, setDateRange] = useState("all");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const hasPerm = useCallback((p: string) => permissions.includes(p), [permissions]);

  // Global KPI State (currency-safe, distinguishes all-time vs period)
  const [trackingKpis, setTrackingKpis] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // ── Tab 1: Referral Tracking State ──
  const [trackSearch, setTrackSearch] = useState(searchParams.get("q") || "");
  const [trackAttrStatus, setTrackAttrStatus] = useState("all");
  const [trackQualStatus, setTrackQualStatus] = useState("all");
  const [trackReferrerPlan, setTrackReferrerPlan] = useState("all");
  const [trackCustomerPlan, setTrackCustomerPlan] = useState("all");
  const [trackLevel, setTrackLevel] = useState("all");
  const [trackRiskStatus, setTrackRiskStatus] = useState("all");
  const [trackSortBy, setTrackSortBy] = useState("attributedAt");
  const [trackSortDir, setTrackSortDir] = useState<"asc" | "desc">("desc");
  const [trackPage, setTrackPage] = useState(1);
  const [attributions, setAttributions] = useState<any[]>([]);
  const [trackTotal, setTrackTotal] = useState(0);
  const [trackTotalPages, setTrackTotalPages] = useState(1);
  const [referrers, setReferrers] = useState<any[]>([]);

  // Tab 1 Drawers & Modals
  const [attrDetail, setAttrDetail] = useState<any>(null);
  const [attrDetailLoading, setAttrDetailLoading] = useState(false);
  const [reassignTarget, setReassignTarget] = useState<any>(null);
  const [newReferrerId, setNewReferrerId] = useState("");
  const [reassignReason, setReassignReason] = useState("");
  const [confirmReassignStep, setConfirmReassignStep] = useState(false);

  // ── Tab 2: Codes & Links State ──
  const [codeSearch, setCodeSearch] = useState("");
  const [codeStatusFilter, setCodeStatusFilter] = useState("all");
  const [codeTypeFilter, setCodeTypeFilter] = useState("all");
  const [codeSortBy, setCodeSortBy] = useState("createdAt");
  const [codeSortDir, setCodeSortDir] = useState<"asc" | "desc">("desc");
  const [codePage, setCodePage] = useState(1);
  const [codes, setCodes] = useState<any[]>([]);
  const [codeTotal, setCodeTotal] = useState(0);
  const [codeTotalPages, setCodeTotalPages] = useState(1);
  const [codeDetail, setCodeDetail] = useState<any>(null);
  const [codeDetailLoading, setCodeDetailLoading] = useState(false);
  const [codeActionTarget, setCodeActionTarget] = useState<{
    codeRec: any;
    action: "disable" | "enable" | "regenerate";
  } | null>(null);
  const [checkCodeInput, setCheckCodeInput] = useState("");
  const [checkCodeResult, setCheckCodeResult] = useState<any>(null);

  // ── Tab 3: Commission Rules State ──
  const [levelAccounts, setLevelAccounts] = useState<any[]>([]);
  const [levelSearch, setLevelSearch] = useState("");
  const [levelPlanFilter, setLevelPlanFilter] = useState("all");
  const [config, setConfig] = useState<ReferralRuleConfig | null>(null);
  const [versions, setVersions] = useState<ReferralRuleConfig[]>([]);
  const [monthlyTiers, setMonthlyTiers] = useState<LevelRuleTier[]>([]);
  const [yearlyTiers, setYearlyTiers] = useState<LevelRuleTier[]>([]);
  const [lifetimeTiers, setLifetimeTiers] = useState<LevelRuleTier[]>([]);
  const [ruleChangeReason, setRuleChangeReason] = useState("");
  const [previewRulesOpen, setPreviewRulesOpen] = useState(false);
  const [confirmRulesOpen, setConfirmRulesOpen] = useState(false);
  const [overrideTarget, setOverrideTarget] = useState<any>(null);
  const [overrideLevel, setOverrideLevel] = useState("3");
  const [overridePolicy, setOverridePolicy] = useState<"locked" | "minimum_floor">("minimum_floor");
  const [overrideReason, setOverrideReason] = useState("");
  const [restoreTarget, setRestoreTarget] = useState<any>(null);
  const [levelHistoryTarget, setLevelHistoryTarget] = useState<any>(null);

  // ── Tab 4: Transactions State ──
  const [txSearch, setTxSearch] = useState("");
  const [txReferrerFilter, setTxReferrerFilter] = useState("");
  const [txCustomerFilter, setTxCustomerFilter] = useState("");
  const [txStatusFilter, setTxStatusFilter] = useState("all");
  const [txPlanFilter, setTxPlanFilter] = useState("all");
  const [txLevelFilter, setTxLevelFilter] = useState("all");
  const [txCurrencyFilter, setTxCurrencyFilter] = useState("all");
  const [txMinUsd, setTxMinUsd] = useState("");
  const [txMaxUsd, setTxMaxUsd] = useState("");
  const [txSortBy, setTxSortBy] = useState("createdAt");
  const [txSortDir, setTxSortDir] = useState<"asc" | "desc">("desc");
  const [txPage, setTxPage] = useState(1);
  const [transactions, setTransactions] = useState<any[]>([]);
  const [txTotal, setTxTotal] = useState(0);
  const [txTotalPages, setTxTotalPages] = useState(1);
  const [txCurrencies, setTxCurrencies] = useState<string[]>([]);
  const [txSummaryByCurrency, setTxSummaryByCurrency] = useState<Record<string, any>>({});
  const [txDetail, setTxDetail] = useState<any>(null);
  const [txDetailLoading, setTxDetailLoading] = useState(false);
  const [txActionTarget, setTxActionTarget] = useState<{
    tx: any;
    kind: "hold" | "unhold" | "reverse_refund" | "reverse_chargeback";
  } | null>(null);
  const [reverseDialogTx, setReverseDialogTx] = useState<any>(null);
  const [reverseKind, setReverseKind] = useState<"refund" | "chargeback">("refund");
  const [reverseReason, setReverseReason] = useState("");

  const handleTabChange = (val: string) => {
    setActiveTab(val);
    setSearchParams({ tab: val }, { replace: true });
  };

  const buildDateParams = useCallback(
    (q: URLSearchParams) => {
      q.set("dateRange", dateRange);
      if (dateRange === "custom") {
        if (customFrom) q.set("dateFrom", customFrom);
        if (customTo) q.set("dateTo", customTo);
      }
    },
    [dateRange, customFrom, customTo]
  );

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const netParams = new URLSearchParams();
      buildDateParams(netParams);
      if (trackSearch.trim()) netParams.set("search", trackSearch.trim());
      if (trackAttrStatus !== "all") netParams.set("attributionStatus", trackAttrStatus);
      if (trackQualStatus !== "all") netParams.set("qualificationStatus", trackQualStatus);
      if (trackReferrerPlan !== "all") netParams.set("referrerPlan", trackReferrerPlan);
      if (trackCustomerPlan !== "all") netParams.set("customerPlan", trackCustomerPlan);
      if (trackLevel !== "all") netParams.set("level", trackLevel);
      if (trackRiskStatus !== "all") netParams.set("riskStatus", trackRiskStatus);
      netParams.set("sortBy", trackSortBy);
      netParams.set("sortDir", trackSortDir);
      netParams.set("page", String(trackPage));
      netParams.set("pageSize", "15");

      const codeParams = new URLSearchParams();
      buildDateParams(codeParams);
      if (codeSearch.trim()) codeParams.set("search", codeSearch.trim());
      if (codeStatusFilter !== "all") codeParams.set("status", codeStatusFilter);
      if (codeTypeFilter !== "all") codeParams.set("codeType", codeTypeFilter);
      codeParams.set("sortBy", codeSortBy);
      codeParams.set("sortDir", codeSortDir);
      codeParams.set("page", String(codePage));
      codeParams.set("pageSize", "15");

      const txParams = new URLSearchParams();
      buildDateParams(txParams);
      if (txSearch.trim()) txParams.set("search", txSearch.trim());
      if (txReferrerFilter.trim()) txParams.set("referrer", txReferrerFilter.trim());
      if (txCustomerFilter.trim()) txParams.set("referredCustomer", txCustomerFilter.trim());
      if (txStatusFilter !== "all") txParams.set("status", txStatusFilter);
      if (txPlanFilter !== "all") txParams.set("plan", txPlanFilter);
      if (txLevelFilter !== "all") txParams.set("level", txLevelFilter);
      if (txCurrencyFilter !== "all") txParams.set("currency", txCurrencyFilter);
      if (txMinUsd.trim() && !Number.isNaN(Number(txMinUsd))) {
        txParams.set("minAmountCents", String(Math.round(Number(txMinUsd) * 100)));
      }
      if (txMaxUsd.trim() && !Number.isNaN(Number(txMaxUsd))) {
        txParams.set("maxAmountCents", String(Math.round(Number(txMaxUsd) * 100)));
      }
      txParams.set("sortBy", txSortBy);
      txParams.set("sortDir", txSortDir);
      txParams.set("page", String(txPage));
      txParams.set("pageSize", "15");

      const [netRes, codeRes, lvlRes, ruleRes, txRes] = await Promise.all([
        referralFetch(`/api/admin/referrals/network?${netParams.toString()}`),
        referralFetch(`/api/admin/referrals/codes?${codeParams.toString()}`),
        referralFetch("/api/admin/referrals/levels"),
        referralFetch("/api/admin/referrals/rules"),
        referralFetch(`/api/admin/referrals/transactions?${txParams.toString()}`),
      ]);

      setPermissions(netRes.permissions || codeRes.permissions || ruleRes.permissions || []);
      setLastUpdatedAt(netRes.lastUpdatedAt || new Date().toISOString());

      setAttributions(netRes.attributions || []);
      setTrackTotal(netRes.total ?? (netRes.attributions || []).length);
      setTrackTotalPages(netRes.totalPages || 1);
      setReferrers(netRes.referrers || []);
      setTrackingKpis(netRes.kpis || null);

      setCodes(codeRes.codes || []);
      setCodeTotal(codeRes.total ?? (codeRes.codes || []).length);
      setCodeTotalPages(codeRes.totalPages || 1);

      setLevelAccounts(lvlRes.accounts || []);
      const cfg: ReferralRuleConfig | null = ruleRes.activeConfig || null;
      setConfig(cfg);
      setVersions(ruleRes.versions || []);
      if (cfg) {
        setMonthlyTiers(cfg.monthlyCommissionStructure);
        setYearlyTiers(cfg.yearlyCommissionStructure);
        setLifetimeTiers(cfg.lifetimeCommissionStructure);
      }

      setTransactions(txRes.transactions || []);
      setTxTotal(txRes.total ?? (txRes.transactions || []).length);
      setTxTotalPages(txRes.totalPages || 1);
      setTxCurrencies(txRes.currencies || []);
      setTxSummaryByCurrency(txRes.summaryByCurrency || {});
    } catch (e: any) {
      setError(e?.message || "Failed to load referrals & commissions workspace");
    } finally {
      setLoading(false);
    }
  }, [
    buildDateParams,
    trackSearch,
    trackAttrStatus,
    trackQualStatus,
    trackReferrerPlan,
    trackCustomerPlan,
    trackLevel,
    trackRiskStatus,
    trackSortBy,
    trackSortDir,
    trackPage,
    codeSearch,
    codeStatusFilter,
    codeTypeFilter,
    codeSortBy,
    codeSortDir,
    codePage,
    txSearch,
    txReferrerFilter,
    txCustomerFilter,
    txStatusFilter,
    txPlanFilter,
    txLevelFilter,
    txCurrencyFilter,
    txMinUsd,
    txMaxUsd,
    txSortBy,
    txSortDir,
    txPage,
  ]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const openAttributionInspector = async (attrId: string) => {
    setAttrDetailLoading(true);
    setAttrDetail(null);
    try {
      const res = await referralFetch(`/api/admin/referrals/attributions/${encodeURIComponent(attrId)}`);
      setAttrDetail(res);
    } catch (e: any) {
      toast({ title: "Unable to load referral details", description: e?.message, variant: "destructive" });
    } finally {
      setAttrDetailLoading(false);
    }
  };

  const openCodeInspector = async (code: string) => {
    setCodeDetailLoading(true);
    setCodeDetail(null);
    try {
      const res = await referralFetch(`/api/admin/referrals/codes/${encodeURIComponent(code)}`);
      setCodeDetail(res);
    } catch (e: any) {
      toast({ title: "Unable to load code history", description: e?.message, variant: "destructive" });
    } finally {
      setCodeDetailLoading(false);
    }
  };

  const openTxInspector = async (txId: string) => {
    setTxDetailLoading(true);
    setTxDetail(null);
    try {
      const res = await referralFetch(`/api/admin/referrals/transactions/${encodeURIComponent(txId)}`);
      setTxDetail(res);
    } catch (e: any) {
      toast({ title: "Unable to load transaction details", description: e?.message, variant: "destructive" });
    } finally {
      setTxDetailLoading(false);
    }
  };

  const handleReassign = async () => {
    if (!reassignTarget || !newReferrerId.trim() || !reassignReason.trim()) return;
    setBusy(true);
    try {
      await referralFetch(`/api/admin/referrals/attributions/${reassignTarget.id}/reassign`, {
        method: "POST",
        body: JSON.stringify({ newReferrerUserId: newReferrerId.trim(), reason: reassignReason.trim() }),
      });
      toast({ title: "Attribution Reassigned", description: "Audit log and reassignment history appended." });
      setReassignTarget(null);
      setConfirmReassignStep(false);
      setNewReferrerId("");
      setReassignReason("");
      await loadAll();
    } catch (e: any) {
      toast({ title: "Reassignment Failed", description: e?.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const handleManageCode = async (reason: string) => {
    if (!codeActionTarget) return;
    setBusy(true);
    try {
      await referralFetch(`/api/admin/referrals/codes/${encodeURIComponent(codeActionTarget.codeRec.code)}/manage`, {
        method: "POST",
        body: JSON.stringify({ action: codeActionTarget.action, reason }),
      });
      toast({
        title:
          codeActionTarget.action === "regenerate"
            ? "Referral code regenerated"
            : `Referral code ${codeActionTarget.action}d`,
      });
      setCodeActionTarget(null);
      await loadAll();
    } catch (e: any) {
      toast({ title: "Code action failed", description: e?.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const handleCheckCodeIntegrity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkCodeInput.trim()) return;
    try {
      const res = await referralFetch("/api/referrals/validate", {
        method: "POST",
        body: JSON.stringify({ code: checkCodeInput.trim().toUpperCase() }),
      });
      setCheckCodeResult(res);
    } catch (err: any) {
      setCheckCodeResult({ valid: false, reason: err?.message || "Invalid code" });
    }
  };

  const ruleValidationErrors = useMemo(() => {
    if (!config) return [];
    return [
      ...validateTierGroup("Monthly Plan", monthlyTiers),
      ...validateTierGroup("Yearly Plan", yearlyTiers),
      ...validateTierGroup("Lifetime Plan", lifetimeTiers),
    ];
  }, [config, monthlyTiers, yearlyTiers, lifetimeTiers]);

  const ruleDiffs = useMemo(() => {
    if (!config) return [];
    const diffs: { plan: string; level: number; field: string; before: string; after: string }[] = [];
    const compare = (label: string, oldArr: LevelRuleTier[], newArr: LevelRuleTier[]) => {
      for (let i = 0; i < oldArr.length; i++) {
        const o = oldArr[i];
        const n = newArr[i];
        if (!o || !n) continue;
        if (o.rateBps !== n.rateBps) {
          diffs.push({
            plan: label,
            level: o.level,
            field: "Commission Rate",
            before: formatBps(o.rateBps),
            after: formatBps(n.rateBps),
          });
        }
        if (o.progressionTarget !== n.progressionTarget) {
          diffs.push({
            plan: label,
            level: o.level,
            field: "Qualification Target",
            before: o.progressionTarget === null ? "Final" : `${o.progressionTarget}`,
            after: n.progressionTarget === null ? "Final" : `${n.progressionTarget}`,
          });
        }
      }
    };
    compare("Monthly", config.monthlyCommissionStructure, monthlyTiers);
    compare("Yearly", config.yearlyCommissionStructure, yearlyTiers);
    compare("Lifetime", config.lifetimeCommissionStructure, lifetimeTiers);
    return diffs;
  }, [config, monthlyTiers, yearlyTiers, lifetimeTiers]);

  const handlePublishStructureRules = async () => {
    if (!config || !ruleChangeReason.trim() || ruleValidationErrors.length > 0) return;
    setBusy(true);
    try {
      const res = await referralFetch("/api/admin/referrals/rules", {
        method: "PUT",
        body: JSON.stringify({
          reason: ruleChangeReason.trim(),
          patch: {
            monthlyCommissionStructure: monthlyTiers,
            yearlyCommissionStructure: yearlyTiers,
            lifetimeCommissionStructure: lifetimeTiers,
          },
        }),
      });
      toast({
        title: "Commission structures published",
        description: `Version ${res.activeConfig?.version} is now active for future events. Historical transactions preserved.`,
      });
      setRuleChangeReason("");
      setConfirmRulesOpen(false);
      setPreviewRulesOpen(false);
      await loadAll();
    } catch (e: any) {
      toast({ title: "Failed to publish rules", description: e?.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const handleApplyOverride = async () => {
    if (!overrideTarget || !overrideReason.trim()) return;
    setBusy(true);
    try {
      await referralFetch(`/api/admin/referrals/levels/${overrideTarget.userId}/override`, {
        method: "POST",
        body: JSON.stringify({
          level: Number(overrideLevel),
          policy: overridePolicy,
          reason: overrideReason.trim(),
        }),
      });
      toast({ title: "Manual level override applied" });
      setOverrideTarget(null);
      setOverrideReason("");
      await loadAll();
    } catch (e: any) {
      toast({ title: "Override failed", description: e?.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreAutomatic = async (reason: string) => {
    if (!restoreTarget) return;
    setBusy(true);
    try {
      await referralFetch(`/api/admin/referrals/levels/${restoreTarget.userId}/restore`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      toast({ title: "Automatic level calculation restored" });
      setRestoreTarget(null);
      await loadAll();
    } catch (e: any) {
      toast({ title: "Restore failed", description: e?.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const handleReleaseDue = async () => {
    setBusy(true);
    try {
      const res = await referralFetch("/api/admin/referrals/transactions/release-due", { method: "POST" });
      toast({
        title: "Holding period sweep complete",
        description: `Released ${res.releasedCount ?? 0} eligible commission(s) to available wallet balance.`,
      });
      await loadAll();
    } catch (e: any) {
      toast({ title: "Release sweep failed", description: e?.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const handleTxAction = async (reason: string) => {
    if (!txActionTarget) return;
    setBusy(true);
    try {
      const { tx, kind } = txActionTarget;
      if (kind === "hold") {
        await referralFetch(`/api/admin/referrals/transactions/${tx.id}/hold`, {
          method: "POST",
          body: JSON.stringify({ reason }),
        });
        toast({ title: "Commission placed on hold" });
      } else if (kind === "unhold") {
        await referralFetch(`/api/admin/referrals/transactions/${tx.id}/unhold`, {
          method: "POST",
          body: JSON.stringify({ reason, releaseImmediately: false }),
        });
        toast({ title: "Hold removed from commission" });
      }
      setTxActionTarget(null);
      await loadAll();
    } catch (e: any) {
      toast({ title: "Action failed", description: e?.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReverse = async () => {
    if (!reverseDialogTx || !reverseReason.trim()) return;
    setBusy(true);
    try {
      await referralFetch(`/api/admin/referrals/transactions/${encodeURIComponent(reverseDialogTx.paymentId)}/reverse`, {
        method: "POST",
        body: JSON.stringify({
          eventType: reverseKind,
          reason: reverseReason.trim(),
        }),
      });
      toast({
        title: `Commission reversed (${reverseKind})`,
        description: "Compensating debit entry appended to the immutable wallet ledger.",
      });
      setReverseDialogTx(null);
      setReverseReason("");
      await loadAll();
    } catch (e: any) {
      toast({ title: "Reversal failed", description: e?.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const filteredLevelAccounts = useMemo(() => {
    const q = levelSearch.trim().toLowerCase();
    return levelAccounts.filter((a) => {
      if (levelPlanFilter !== "all" && a.subscriptionPlan !== levelPlanFilter) return false;
      if (!q) return true;
      return (
        a.fullName?.toLowerCase().includes(q) ||
        a.email?.toLowerCase().includes(q) ||
        a.activeCode?.toLowerCase().includes(q) ||
        a.userId?.toLowerCase().includes(q)
      );
    });
  }, [levelAccounts, levelSearch, levelPlanFilter]);

  const toggleTrackSort = (col: string) => {
    if (trackSortBy === col) {
      setTrackSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setTrackSortBy(col);
      setTrackSortDir("desc");
    }
    setTrackPage(1);
  };

  const toggleCodeSort = (col: string) => {
    if (codeSortBy === col) {
      setCodeSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setCodeSortBy(col);
      setCodeSortDir("desc");
    }
    setCodePage(1);
  };

  const toggleTxSort = (col: string) => {
    if (txSortBy === col) {
      setTxSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setTxSortBy(col);
      setTxSortDir("desc");
    }
    setTxPage(1);
  };

  const kpiCards = useMemo(() => {
    const k = trackingKpis;
    return [
      {
        label: "Total Referrals",
        value: String(dateRange === "all" ? k?.allTimeTotalReferrals ?? 0 : k?.periodTotalReferrals ?? 0),
        sub:
          dateRange === "all"
            ? "All-time direct attributions"
            : `All-Time Total: ${k?.allTimeTotalReferrals ?? 0} attribution(s)`,
        icon: Users,
        glow: "card-glow-sky",
        badgeCls: "bg-sky-500/15 text-sky-500",
        valCls: "text-foreground",
      },
      {
        label: "Qualified Referrals",
        value: String(dateRange === "all" ? k?.allTimeQualifiedReferrals ?? 0 : k?.periodQualifiedReferrals ?? 0),
        sub:
          dateRange === "all"
            ? "All-time paid qualified customers"
            : `All-Time Qualified: ${k?.allTimeQualifiedReferrals ?? 0}`,
        icon: CheckCircle2,
        glow: "card-glow-emerald",
        badgeCls: "bg-emerald-500/15 text-emerald-500",
        valCls: "text-emerald-600 dark:text-emerald-400",
      },
      {
        label: "Commission Generated",
        value: formatCurrencyBreakdown(
          dateRange === "all" ? k?.allTimeByCurrency : k?.periodByCurrency,
          "generatedCents"
        ),
        sub:
          dateRange === "all"
            ? "Net non-reversed (all-time)"
            : `All-Time: ${formatCurrencyBreakdown(k?.allTimeByCurrency, "generatedCents")}`,
        icon: DollarSign,
        glow: "card-glow-indigo",
        badgeCls: "bg-indigo-500/15 text-indigo-500",
        valCls: "text-foreground",
      },
      {
        label: "Pending Commission",
        value: formatCurrencyBreakdown(k?.allTimeByCurrency, "pendingCents"),
        sub: `${k?.pendingCommissionCount ?? 0} pending / on-hold tx(s)`,
        icon: Clock,
        glow: "card-glow-amber",
        badgeCls: "bg-amber-500/15 text-amber-500",
        valCls: "text-amber-600 dark:text-amber-400",
      },
    ];
  }, [trackingKpis, dateRange]);

  const appOriginUrl = getAppUrl();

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
            title="Referrals & Commissions"
            description="Direct referral attribution tracking, codes and canonical tracking links, Monthly/Yearly/Lifetime L1–L5 commission structures, manual level overrides, and immutable commission ledger transactions."
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={dateRange}
                  onValueChange={(v) => {
                    setDateRange(v);
                    setTrackPage(1);
                    setCodePage(1);
                    setTxPage(1);
                  }}
                >
                  <SelectTrigger className="w-[155px] h-9 text-xs">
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
                        setTrackPage(1);
                        setCodePage(1);
                        setTxPage(1);
                      }}
                      className="h-9 w-[135px] text-xs font-mono"
                    />
                    <Input
                      type="date"
                      value={customTo}
                      onChange={(e) => {
                        setCustomTo(e.target.value);
                        setTrackPage(1);
                        setCodePage(1);
                        setTxPage(1);
                      }}
                      className="h-9 w-[135px] text-xs font-mono"
                    />
                  </>
                ) : null}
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

          {/* 4 Required KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {kpiCards.map((item, idx) => {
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
                  <span className={`text-xl font-bold font-mono tabular-nums tracking-tight ${item.valCls}`}>
                    {item.value}
                  </span>
                  <span className="text-[11px] text-muted-foreground truncate">{item.sub}</span>
                </div>
              );
            })}
          </div>

          {error ? (
            <PanelErrorState message={error} onRetry={loadAll} />
          ) : (
            <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-4">
              <TabsList className="flex-wrap h-auto">
                <TabsTrigger value="tracking">Referral Tracking ({trackTotal})</TabsTrigger>
                <TabsTrigger value="codes">Codes &amp; Links ({codeTotal})</TabsTrigger>
                <TabsTrigger value="rules">Commission Rules</TabsTrigger>
                <TabsTrigger value="transactions">Transactions ({txTotal})</TabsTrigger>
              </TabsList>

              {/* ============================================================
                  TAB 1: REFERRAL TRACKING
                  ============================================================ */}
              <TabsContent value="tracking" className="space-y-4">
                <div className="glass-card rounded-xl border border-border bg-card p-3.5 space-y-3 animate-enter">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 min-w-[220px]">
                      <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <Input
                        value={trackSearch}
                        onChange={(e) => {
                          setTrackSearch(e.target.value);
                          setTrackPage(1);
                        }}
                        placeholder="Search referral ID, referrer, referred user, email, or code..."
                        className="pl-9 h-9 text-xs"
                      />
                    </div>
                    <Select
                      value={trackAttrStatus}
                      onValueChange={(v) => {
                        setTrackAttrStatus(v);
                        setTrackPage(1);
                      }}
                    >
                      <SelectTrigger className="w-[145px] h-9 text-xs">
                        <SelectValue placeholder="Lock Status" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Lock States</SelectItem>
                        <SelectItem value="locked">Locked</SelectItem>
                        <SelectItem value="active">Unlocked</SelectItem>
                      </SelectContent>
                    </Select>
                    <Select
                      value={trackQualStatus}
                      onValueChange={(v) => {
                        setTrackQualStatus(v);
                        setTrackPage(1);
                      }}
                    >
                      <SelectTrigger className="w-[165px] h-9 text-xs">
                        <SelectValue placeholder="Qualification" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Qualifications</SelectItem>
                        <SelectItem value="qualified">Qualified</SelectItem>
                        <SelectItem value="pending_payment">Pending Payment</SelectItem>
                        <SelectItem value="refunded">Refunded</SelectItem>
                        <SelectItem value="ineligible">Ineligible</SelectItem>
                      </SelectContent>
                    </Select>
                    <Select
                      value={trackReferrerPlan}
                      onValueChange={(v) => {
                        setTrackReferrerPlan(v);
                        setTrackPage(1);
                      }}
                    >
                      <SelectTrigger className="w-[145px] h-9 text-xs">
                        <SelectValue placeholder="Referrer Plan" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Referrer: All Plans</SelectItem>
                        <SelectItem value="monthly">Monthly</SelectItem>
                        <SelectItem value="yearly">Yearly</SelectItem>
                        <SelectItem value="lifetime">Lifetime</SelectItem>
                      </SelectContent>
                    </Select>
                    <Select
                      value={trackCustomerPlan}
                      onValueChange={(v) => {
                        setTrackCustomerPlan(v);
                        setTrackPage(1);
                      }}
                    >
                      <SelectTrigger className="w-[155px] h-9 text-xs">
                        <SelectValue placeholder="Customer Plan" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">Customer: All Plans</SelectItem>
                        <SelectItem value="free">Free</SelectItem>
                        <SelectItem value="monthly">Monthly</SelectItem>
                        <SelectItem value="yearly">Yearly</SelectItem>
                        <SelectItem value="lifetime">Lifetime</SelectItem>
                      </SelectContent>
                    </Select>
                    <Select
                      value={trackLevel}
                      onValueChange={(v) => {
                        setTrackLevel(v);
                        setTrackPage(1);
                      }}
                    >
                      <SelectTrigger className="w-[125px] h-9 text-xs">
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
                      value={trackRiskStatus}
                      onValueChange={(v) => {
                        setTrackRiskStatus(v);
                        setTrackPage(1);
                      }}
                    >
                      <SelectTrigger className="w-[135px] h-9 text-xs">
                        <SelectValue placeholder="Risk" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Risk States</SelectItem>
                        <SelectItem value="normal">Normal</SelectItem>
                        <SelectItem value="flagged">Flagged</SelectItem>
                      </SelectContent>
                    </Select>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-9 px-2.5 text-xs gap-1"
                      onClick={() => {
                        setTrackSearch("");
                        setTrackAttrStatus("all");
                        setTrackQualStatus("all");
                        setTrackReferrerPlan("all");
                        setTrackCustomerPlan("all");
                        setTrackLevel("all");
                        setTrackRiskStatus("all");
                        setTrackPage(1);
                      }}
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Clear
                    </Button>
                  </div>
                </div>

                {loading ? (
                  <TableSkeleton rows={5} cols={7} />
                ) : attributions.length === 0 ? (
                  <PanelEmptyState
                    title="No direct referral attributions found"
                    description="Verified customer registrations via ?ref=CODE or checkout attribution appear here."
                  />
                ) : (
                  <div className="premium-card card-glow-sky rounded-xl border border-border bg-card overflow-hidden animate-enter">
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                            <th className="py-3 px-3 font-semibold whitespace-nowrap">Referral ID</th>
                            <th
                              className="py-3 px-3 font-semibold cursor-pointer whitespace-nowrap"
                              onClick={() => toggleTrackSort("referrerName")}
                            >
                              <span className="inline-flex items-center gap-1">
                                Referrer <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th className="py-3 px-3 font-semibold whitespace-nowrap">Referrer Plan / Lvl</th>
                            <th className="py-3 px-3 font-semibold whitespace-nowrap">Referred User</th>
                            <th
                              className="py-3 px-3 font-semibold cursor-pointer whitespace-nowrap"
                              onClick={() => toggleTrackSort("referralCode")}
                            >
                              <span className="inline-flex items-center gap-1">
                                Code Used <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th className="py-3 px-3 font-semibold whitespace-nowrap">Source</th>
                            <th
                              className="py-3 px-3 font-semibold cursor-pointer whitespace-nowrap"
                              onClick={() => toggleTrackSort("attributedAt")}
                            >
                              <span className="inline-flex items-center gap-1">
                                Signup Date <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th className="py-3 px-3 font-semibold whitespace-nowrap">Customer Sub</th>
                            <th
                              className="py-3 px-3 font-semibold cursor-pointer whitespace-nowrap"
                              onClick={() => toggleTrackSort("qualificationStatus")}
                            >
                              <span className="inline-flex items-center gap-1">
                                Qualification <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th className="py-3 px-3 font-semibold whitespace-nowrap">Lock</th>
                            <th
                              className="py-3 px-3 font-semibold text-right cursor-pointer whitespace-nowrap"
                              onClick={() => toggleTrackSort("totalCommissionCents")}
                            >
                              <span className="inline-flex items-center justify-end gap-1">
                                Commission <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th className="py-3 px-3 font-semibold whitespace-nowrap">Risk</th>
                            <th className="py-3 px-3 font-semibold text-right whitespace-nowrap">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {attributions.map((attr) => (
                            <tr
                              key={attr.id}
                              className="border-b border-border/60 last:border-0 hover:bg-sky-500/5 transition-colors"
                            >
                              <td className="py-3 px-3 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                                {attr.id}
                              </td>
                              <td className="py-3 px-3">
                                <p className="font-semibold text-foreground">{attr.referrerName}</p>
                                <p className="text-[11px] font-mono text-muted-foreground">{attr.referrerEmail || attr.referrerUserId}</p>
                              </td>
                              <td className="py-3 px-3 font-mono whitespace-nowrap capitalize">
                                {attr.referrerPlan} · L{attr.referrerLevel}
                              </td>
                              <td className="py-3 px-3">
                                <p className="font-mono font-semibold text-foreground">
                                  {attr.referredEmail || attr.referredUsername || attr.referredUserId}
                                </p>
                                <p className="text-[10px] font-mono text-muted-foreground">{attr.referredUserId}</p>
                              </td>
                              <td className="py-3 px-3 font-mono font-semibold text-foreground whitespace-nowrap">
                                {attr.referralCode}
                              </td>
                              <td className="py-3 px-3 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                                {String(attr.source).replace(/_/g, " ")}
                              </td>
                              <td className="py-3 px-3 font-mono text-muted-foreground whitespace-nowrap">
                                {formatDateTime(attr.attributedAt)}
                              </td>
                              <td className="py-3 px-3 font-mono capitalize whitespace-nowrap">
                                {attr.referredPlan || "free"} ({attr.referredSubscriptionStatus || "free"})
                              </td>
                              <td className="py-3 px-3">
                                <StatusTag status={attr.qualificationStatus} />
                              </td>
                              <td className="py-3 px-3">
                                <StatusTag status={attr.locked ? "locked" : "active"} />
                              </td>
                              <td className="py-3 px-3 font-mono tabular-nums text-right font-semibold whitespace-nowrap">
                                {formatCents(attr.totalCommissionCents, attr.currency)}
                              </td>
                              <td className="py-3 px-3">
                                <StatusTag status={attr.riskStatus === "normal" ? "verified" : "flagged"} />
                              </td>
                              <td className="py-3 px-3 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="cta-btn-outline h-7 px-2 text-xs gap-1"
                                    onClick={() => openAttributionInspector(attr.id)}
                                  >
                                    <Eye className="h-3 w-3" /> Inspect
                                  </Button>
                                  {hasPerm("referral.attribution.reassign") ? (
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="cta-btn-outline h-7 px-2 text-xs gap-1"
                                      onClick={() => {
                                        setReassignTarget(attr);
                                        setNewReferrerId("");
                                        setReassignReason("");
                                        setConfirmReassignStep(false);
                                      }}
                                    >
                                      <GitBranch className="h-3 w-3" /> Reassign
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
                      page={trackPage}
                      totalPages={trackTotalPages}
                      total={trackTotal}
                      pageSize={15}
                      onPageChange={setTrackPage}
                    />
                  </div>
                )}
              </TabsContent>

              {/* ============================================================
                  TAB 2: CODES & LINKS
                  ============================================================ */}
              <TabsContent value="codes" className="space-y-4">
                <div className="premium-card card-glow-indigo rounded-xl border border-border bg-card p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs animate-enter">
                  <div className="flex items-start gap-2.5">
                    <div className="w-8 h-8 rounded-lg bg-indigo-500/15 text-indigo-500 flex items-center justify-center shrink-0">
                      <Link2 className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="font-bold text-foreground">Code Validity &amp; Uniqueness Lookup</p>
                      <p className="text-muted-foreground">
                        Verify whether a code is active, disabled, reserved, or eligible for signup attribution under canonical domain{" "}
                        <span className="font-mono">{appOriginUrl}</span>.
                      </p>
                    </div>
                  </div>
                  <form onSubmit={handleCheckCodeIntegrity} className="flex items-center gap-2">
                    <Input
                      value={checkCodeInput}
                      onChange={(e) => setCheckCodeInput(e.target.value.toUpperCase())}
                      placeholder="Enter code (e.g. GEF-AB12)"
                      className="h-8 w-48 font-mono text-xs uppercase"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      className="cta-btn h-8 text-xs gap-1 whitespace-nowrap bg-gradient-to-r from-sky-500 to-indigo-600 text-white border-0"
                    >
                      <SearchCheck className="h-3.5 w-3.5" /> Validate
                    </Button>
                  </form>
                </div>

                {checkCodeResult ? (
                  <div className="glass-card card-glow-sky rounded-xl border border-border bg-muted/30 p-3 flex items-center justify-between text-xs animate-enter">
                    <div className="font-mono">
                      Status:{" "}
                      <span className="font-bold">{checkCodeResult.valid ? "VALID ACTIVE CODE" : "INVALID / INACTIVE"}</span>{" "}
                      —{" "}
                      {checkCodeResult.valid
                        ? `Owner: ${checkCodeResult.referrer?.displayName} (${checkCodeResult.referrer?.plan})`
                        : checkCodeResult.reason}
                    </div>
                    <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => setCheckCodeResult(null)}>
                      Dismiss
                    </Button>
                  </div>
                ) : null}

                <div className="glass-card rounded-xl border border-border bg-card p-3.5 flex flex-wrap items-center gap-2 animate-enter">
                  <div className="relative flex-1 min-w-[220px]">
                    <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <Input
                      value={codeSearch}
                      onChange={(e) => {
                        setCodeSearch(e.target.value);
                        setCodePage(1);
                      }}
                      placeholder="Search code, owner name, email, or user ID..."
                      className="pl-9 h-9 text-xs"
                    />
                  </div>
                  <Select
                    value={codeStatusFilter}
                    onValueChange={(v) => {
                      setCodeStatusFilter(v);
                      setCodePage(1);
                    }}
                  >
                    <SelectTrigger className="w-[140px] h-9 text-xs">
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Statuses</SelectItem>
                      <SelectItem value="active">Active</SelectItem>
                      <SelectItem value="disabled">Disabled</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select
                    value={codeTypeFilter}
                    onValueChange={(v) => {
                      setCodeTypeFilter(v);
                      setCodePage(1);
                    }}
                  >
                    <SelectTrigger className="w-[140px] h-9 text-xs">
                      <SelectValue placeholder="Code Type" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Types</SelectItem>
                      <SelectItem value="auto">Auto-Generated</SelectItem>
                      <SelectItem value="custom">Custom Code</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-9 px-2.5 text-xs gap-1"
                    onClick={() => {
                      setCodeSearch("");
                      setCodeStatusFilter("all");
                      setCodeTypeFilter("all");
                      setCodePage(1);
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Clear
                  </Button>
                </div>

                {loading ? (
                  <TableSkeleton rows={5} cols={7} />
                ) : codes.length === 0 ? (
                  <PanelEmptyState
                    title="No referral codes issued"
                    description="Approved paid partners automatically receive unique GEF-XXXX codes."
                  />
                ) : (
                  <div className="premium-card card-glow-sky rounded-xl border border-border bg-card overflow-hidden animate-enter">
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                            <th className="py-3 px-4 font-semibold">Referral User</th>
                            <th
                              className="py-3 px-4 font-semibold cursor-pointer"
                              onClick={() => toggleCodeSort("code")}
                            >
                              <span className="inline-flex items-center gap-1">
                                Active Code <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th className="py-3 px-4 font-semibold">Tracking Link</th>
                            <th
                              className="py-3 px-4 font-semibold text-right cursor-pointer"
                              onClick={() => toggleCodeSort("attributedCount")}
                            >
                              <span className="inline-flex items-center justify-end gap-1">
                                Signups <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th
                              className="py-3 px-4 font-semibold text-right cursor-pointer"
                              onClick={() => toggleCodeSort("qualifiedCount")}
                            >
                              <span className="inline-flex items-center justify-end gap-1">
                                Conversions <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th
                              className="py-3 px-4 font-semibold cursor-pointer"
                              onClick={() => toggleCodeSort("status")}
                            >
                              <span className="inline-flex items-center gap-1">
                                Code Status <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th
                              className="py-3 px-4 font-semibold cursor-pointer"
                              onClick={() => toggleCodeSort("createdAt")}
                            >
                              <span className="inline-flex items-center gap-1">
                                Last Updated <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th className="py-3 px-4 font-semibold text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {codes.map((c) => {
                            const link = `${appOriginUrl}/pricing?ref=${encodeURIComponent(c.code)}`;
                            return (
                              <tr
                                key={c.id}
                                className="border-b border-border/60 last:border-0 hover:bg-sky-500/5 transition-colors"
                              >
                                <td className="py-3 px-4">
                                  <p className="font-semibold text-foreground">{c.ownerName}</p>
                                  <p className="text-[11px] font-mono text-muted-foreground">{c.ownerEmail || c.userId}</p>
                                </td>
                                <td className="py-3 px-4 font-mono font-bold text-foreground whitespace-nowrap">
                                  {c.code}{" "}
                                  <span className="text-[10px] font-normal text-muted-foreground">
                                    ({c.isCustom ? "Custom" : "Auto"})
                                  </span>
                                </td>
                                <td className="py-3 px-4">
                                  <div className="flex items-center gap-1.5 max-w-[230px]">
                                    <span className="font-mono text-[11px] text-muted-foreground truncate">{link}</span>
                                    <button
                                      type="button"
                                      title="Copy tracking link"
                                      onClick={() => {
                                        navigator.clipboard.writeText(link).catch(() => {});
                                        toast({ title: "Copied tracking link", description: link });
                                      }}
                                      className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground shrink-0"
                                    >
                                      <Copy className="h-3 w-3" />
                                    </button>
                                  </div>
                                </td>
                                <td className="py-3 px-4 font-mono tabular-nums text-right font-semibold">
                                  {c.attributedCount ?? 0}
                                </td>
                                <td className="py-3 px-4 font-mono tabular-nums text-right font-semibold text-emerald-600 dark:text-emerald-400">
                                  {c.qualifiedCount ?? 0}
                                </td>
                                <td className="py-3 px-4">
                                  <StatusTag status={c.status} />
                                </td>
                                <td className="py-3 px-4 font-mono text-muted-foreground whitespace-nowrap">
                                  {formatDateTime(c.updatedAt || c.createdAt)}
                                </td>
                                <td className="py-3 px-4 text-right">
                                  <div className="inline-flex items-center gap-1.5">
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="cta-btn-outline h-7 px-2 text-xs gap-1"
                                      onClick={() => openCodeInspector(c.code)}
                                    >
                                      <History className="h-3 w-3" /> Inspect
                                    </Button>
                                    {hasPerm("referral.codes.manage") ? (
                                      <>
                                        {c.status === "active" ? (
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            className="h-7 px-2 text-xs border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 hover:border-rose-500/60"
                                            onClick={() => setCodeActionTarget({ codeRec: c, action: "disable" })}
                                          >
                                            Disable
                                          </Button>
                                        ) : (
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            className="h-7 px-2 text-xs border-emerald-500/35 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 hover:border-emerald-500/60"
                                            onClick={() => setCodeActionTarget({ codeRec: c, action: "enable" })}
                                          >
                                            Reactivate
                                          </Button>
                                        )}
                                        <Button
                                          size="sm"
                                          variant="outline"
                                          className="cta-btn-outline h-7 px-2 text-xs"
                                          onClick={() => setCodeActionTarget({ codeRec: c, action: "regenerate" })}
                                        >
                                          Regenerate
                                        </Button>
                                      </>
                                    ) : null}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <PaginationBar
                      page={codePage}
                      totalPages={codeTotalPages}
                      total={codeTotal}
                      pageSize={15}
                      onPageChange={setCodePage}
                    />
                  </div>
                )}
              </TabsContent>

              {/* ============================================================
                  TAB 3: COMMISSION RULES & LEVEL PROGRESSION
                  ============================================================ */}
              <TabsContent value="rules" className="space-y-6">
                <div className="glass-card card-glow-indigo rounded-xl border border-border bg-card p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs animate-enter">
                  <div className="space-y-1">
                    <p className="font-bold text-foreground flex items-center gap-2">
                      <Award className="h-4 w-4 text-indigo-500" />
                      Plan-Specific Direct Referral Commission Rules (Levels 1–5 Maximum)
                    </p>
                    <p className="text-muted-foreground">
                      Commission structure is determined strictly by the <strong>referrer&apos;s own active paid subscription plan</strong> (Monthly: 2/3/5/7/10%, Yearly &amp; Lifetime: 3/5/7/10/15%). Publishing creates a new immutable version without altering historical transactions.
                    </p>
                  </div>
                  {config ? (
                    <div className="font-mono text-[11px] text-muted-foreground shrink-0 text-right">
                      <p>Active Version: <strong className="text-foreground">{config.version}</strong></p>
                      <p>Modified: {formatDateTime(config.createdAt)}</p>
                    </div>
                  ) : null}
                </div>

                {loading ? (
                  <TableSkeleton rows={5} cols={3} />
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    <TierEditor
                      title="Monthly Plan Referrer"
                      planName="Monthly"
                      tiers={monthlyTiers}
                      config={config}
                      readOnly={!hasPerm("referral.commission_rules.manage")}
                      onChange={setMonthlyTiers}
                    />
                    <TierEditor
                      title="Yearly Plan Referrer"
                      planName="Yearly"
                      tiers={yearlyTiers}
                      config={config}
                      readOnly={!hasPerm("referral.commission_rules.manage")}
                      onChange={setYearlyTiers}
                    />
                    <TierEditor
                      title="Lifetime Plan Referrer"
                      planName="Lifetime"
                      tiers={lifetimeTiers}
                      config={config}
                      readOnly={!hasPerm("referral.commission_rules.manage")}
                      onChange={setLifetimeTiers}
                    />
                  </div>
                )}

                {config && hasPerm("referral.commission_rules.manage") ? (
                  <div className="premium-card card-glow-violet rounded-xl border border-border bg-card p-5 space-y-3 text-xs animate-enter">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold uppercase tracking-wider text-foreground">
                        Publish Versioned Rate / Target Update
                      </span>
                      <span className="font-mono text-muted-foreground">
                        {ruleDiffs.length} pending field change(s) · Active: {config.version}
                      </span>
                    </div>
                    {ruleValidationErrors.length > 0 ? (
                      <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 space-y-1 text-rose-700 dark:text-rose-300">
                        <p className="font-semibold flex items-center gap-1.5">
                          <AlertTriangle className="h-3.5 w-3.5" /> Validation Errors (Publish Blocked)
                        </p>
                        {ruleValidationErrors.map((err, i) => (
                          <p key={i} className="font-mono text-[11px]">• {err}</p>
                        ))}
                      </div>
                    ) : null}
                    <Textarea
                      rows={2}
                      value={ruleChangeReason}
                      onChange={(e) => setRuleChangeReason(e.target.value)}
                      placeholder="Mandatory audit reason for publishing a new commission structure version..."
                      className="text-xs"
                    />
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button
                        variant="outline"
                        onClick={() => setPreviewRulesOpen(true)}
                        disabled={busy || ruleDiffs.length === 0}
                        className="cta-btn-outline gap-1.5"
                      >
                        <Eye className="h-3.5 w-3.5" /> Preview Changes ({ruleDiffs.length})
                      </Button>
                      <Button
                        onClick={() => setConfirmRulesOpen(true)}
                        disabled={busy || !ruleChangeReason.trim() || ruleValidationErrors.length > 0 || ruleDiffs.length === 0}
                        className="cta-btn gap-1.5 bg-gradient-to-r from-sky-500 to-blue-600 text-white border-0"
                      >
                        <Save className="h-3.5 w-3.5" /> Publish New Version
                      </Button>
                    </div>
                  </div>
                ) : null}

                {/* Calculation Rules & Discount Reference Card */}
                {config ? (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                    <div className="glass-card card-glow-emerald rounded-xl border border-border bg-card p-4 space-y-2 animate-enter">
                      <h3 className="font-bold uppercase tracking-wider text-foreground">
                        Deterministic Calculation Rules
                      </h3>
                      <p className="text-muted-foreground">{config.calculationRules.baseDescription}</p>
                      <div className="grid grid-cols-2 gap-2 pt-1 font-mono text-[11px]">
                        <div className="rounded border border-border p-2">
                          Taxes Excluded: <strong>{config.calculationRules.excludeTaxes ? "Yes" : "No"}</strong>
                        </div>
                        <div className="rounded border border-border p-2">
                          Gateway Fees Excluded: <strong>{config.calculationRules.excludeGatewayFees ? "Yes" : "No"}</strong>
                        </div>
                        <div className="rounded border border-border p-2">
                          Add-ons Excluded: <strong>{config.calculationRules.excludeAddOns ? "Yes" : "No"}</strong>
                        </div>
                        <div className="rounded border border-border p-2">
                          Rounding: <strong>{config.calculationRules.roundingMode}</strong>
                        </div>
                      </div>
                    </div>
                    <div className="glass-card card-glow-amber rounded-xl border border-border bg-card p-4 space-y-2 animate-enter">
                      <h3 className="font-bold uppercase tracking-wider text-foreground">
                        First-Purchase Referral Discount Policy
                      </h3>
                      <p className="text-muted-foreground">
                        Referred customer discounts apply cleanly before net eligible commission base calculation. Discount stacking:{" "}
                        <strong>{config.discounts.preventDiscountStacking ? "Disabled (No Stacking)" : "Allowed"}</strong>.
                      </p>
                      <div className="grid grid-cols-3 gap-2 pt-1 font-mono text-[11px]">
                        <div className="rounded border border-border p-2.5 text-center">
                          <span className="text-muted-foreground block">Monthly</span>
                          <strong className="text-sm text-foreground">{formatBps(config.discounts.monthlyReferralDiscountBps)}</strong>
                        </div>
                        <div className="rounded border border-border p-2.5 text-center">
                          <span className="text-muted-foreground block">Yearly</span>
                          <strong className="text-sm text-foreground">{formatBps(config.discounts.yearlyReferralDiscountBps)}</strong>
                        </div>
                        <div className="rounded border border-border p-2.5 text-center">
                          <span className="text-muted-foreground block">Lifetime</span>
                          <strong className="text-sm text-foreground">{formatBps(config.discounts.lifetimeReferralDiscountBps)}</strong>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : null}

                {/* Level Progression & Manual Override Table */}
                <div className="premium-card card-glow-emerald rounded-xl border border-border bg-card overflow-hidden animate-enter">
                  <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                        Partner Level Progression &amp; Manual Overrides ({filteredLevelAccounts.length})
                      </h3>
                      <span className="text-[11px] font-mono text-muted-foreground">
                        Cumulative Direct Qualified Milestones
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Input
                        value={levelSearch}
                        onChange={(e) => setLevelSearch(e.target.value)}
                        placeholder="Filter partner..."
                        className="h-8 w-44 text-xs"
                      />
                      <Select value={levelPlanFilter} onValueChange={setLevelPlanFilter}>
                        <SelectTrigger className="w-[130px] h-8 text-xs">
                          <SelectValue placeholder="Plan" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="all">All Plans</SelectItem>
                          <SelectItem value="monthly">Monthly</SelectItem>
                          <SelectItem value="yearly">Yearly</SelectItem>
                          <SelectItem value="lifetime">Lifetime</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  {filteredLevelAccounts.length === 0 ? (
                    <p className="p-4 text-xs text-muted-foreground">No partner accounts found.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                            <th className="py-2.5 px-4 font-semibold">Partner</th>
                            <th className="py-2.5 px-4 font-semibold">Active Structure</th>
                            <th className="py-2.5 px-4 font-semibold text-right">Qualified Refs</th>
                            <th className="py-2.5 px-4 font-semibold">Auto Level</th>
                            <th className="py-2.5 px-4 font-semibold">Effective Level</th>
                            <th className="py-2.5 px-4 font-semibold">Override Mode</th>
                            <th className="py-2.5 px-4 font-semibold text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filteredLevelAccounts.map((a) => (
                            <tr key={a.userId} className="border-b border-border/60 last:border-0 hover:bg-emerald-500/5 transition-colors">
                              <td className="py-2.5 px-4">
                                <p className="font-semibold">{a.fullName || a.username}</p>
                                <p className="text-[11px] font-mono text-muted-foreground">{a.email}</p>
                              </td>
                              <td className="py-2.5 px-4 capitalize font-mono">{a.subscriptionPlan}</td>
                              <td className="py-2.5 px-4 font-mono tabular-nums text-right">{a.qualifiedDirectReferrals}</td>
                              <td className="py-2.5 px-4 font-mono">Level {a.autoCalculatedLevel}</td>
                              <td className="py-2.5 px-4 font-mono font-bold">Level {a.currentLevel}</td>
                              <td className="py-2.5 px-4 font-mono">
                                {a.manualOverride ? (
                                  <StatusTag status={a.manualOverride.policy === "locked" ? "flagged" : "pending"} />
                                ) : (
                                  <span className="text-muted-foreground">Automatic</span>
                                )}
                              </td>
                              <td className="py-2.5 px-4 text-right">
                                <div className="inline-flex items-center gap-1.5">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="cta-btn-outline h-7 px-2 text-xs"
                                    onClick={() => setLevelHistoryTarget(a)}
                                  >
                                    History
                                  </Button>
                                  {hasPerm("referral.users.level_override") ? (
                                    <>
                                      <Button
                                        size="sm"
                                        variant="outline"
                                        className="cta-btn-outline h-7 px-2 text-xs"
                                        onClick={() => {
                                          setOverrideTarget(a);
                                          setOverrideLevel(String(a.currentLevel));
                                          setOverridePolicy(a.manualOverride?.policy || "minimum_floor");
                                          setOverrideReason("");
                                        }}
                                      >
                                        Override
                                      </Button>
                                      {a.manualOverride ? (
                                        <Button
                                          size="sm"
                                          className="cta-btn h-7 px-2 text-xs bg-sky-500 hover:bg-sky-600 text-white border-0"
                                          onClick={() => setRestoreTarget(a)}
                                        >
                                          Restore
                                        </Button>
                                      ) : null}
                                    </>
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

                {/* Rule Version History */}
                <div className="premium-card card-glow-indigo rounded-xl border border-border bg-card overflow-hidden animate-enter">
                  <div className="px-4 py-3 border-b border-border">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">
                      Configuration Version History ({versions.length})
                    </h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                          <th className="py-2.5 px-4 font-semibold">Version</th>
                          <th className="py-2.5 px-4 font-semibold">Status</th>
                          <th className="py-2.5 px-4 font-semibold">Change Reason</th>
                          <th className="py-2.5 px-4 font-semibold">Modified By</th>
                          <th className="py-2.5 px-4 font-semibold">Effective Date</th>
                        </tr>
                      </thead>
                      <tbody>
                        {versions.map((v) => (
                          <tr key={v.id} className="border-b border-border/60 last:border-0">
                            <td className="py-2.5 px-4 font-mono font-bold">{v.version}</td>
                            <td className="py-2.5 px-4">
                              <StatusTag status={v.status} />
                            </td>
                            <td className="py-2.5 px-4 text-muted-foreground">{v.changeReason}</td>
                            <td className="py-2.5 px-4 font-mono text-muted-foreground">{v.createdBy}</td>
                            <td className="py-2.5 px-4 font-mono text-muted-foreground whitespace-nowrap">
                              {formatDateTime(v.createdAt)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </TabsContent>

              {/* ============================================================
                  TAB 4: COMMISSION TRANSACTIONS
                  ============================================================ */}
              <TabsContent value="transactions" className="space-y-4">
                <div className="glass-card rounded-xl border border-border bg-card p-3.5 space-y-3 animate-enter">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 min-w-[200px]">
                      <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <Input
                        value={txSearch}
                        onChange={(e) => {
                          setTxSearch(e.target.value);
                          setTxPage(1);
                        }}
                        placeholder="Search Transaction ID, Payment ID, or Code..."
                        className="pl-9 h-9 text-xs"
                      />
                    </div>
                    <Input
                      value={txReferrerFilter}
                      onChange={(e) => {
                        setTxReferrerFilter(e.target.value);
                        setTxPage(1);
                      }}
                      placeholder="Referrer..."
                      className="h-9 w-[145px] text-xs"
                    />
                    <Input
                      value={txCustomerFilter}
                      onChange={(e) => {
                        setTxCustomerFilter(e.target.value);
                        setTxPage(1);
                      }}
                      placeholder="Customer ref..."
                      className="h-9 w-[145px] text-xs"
                    />
                    <Select
                      value={txStatusFilter}
                      onValueChange={(v) => {
                        setTxStatusFilter(v);
                        setTxPage(1);
                      }}
                    >
                      <SelectTrigger className="w-[140px] h-9 text-xs">
                        <SelectValue placeholder="Status" />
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
                      value={txPlanFilter}
                      onValueChange={(v) => {
                        setTxPlanFilter(v);
                        setTxPage(1);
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
                      </SelectContent>
                    </Select>
                    <Select
                      value={txLevelFilter}
                      onValueChange={(v) => {
                        setTxLevelFilter(v);
                        setTxPage(1);
                      }}
                    >
                      <SelectTrigger className="w-[115px] h-9 text-xs">
                        <SelectValue placeholder="Level" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Lvls</SelectItem>
                        <SelectItem value="1">Level 1</SelectItem>
                        <SelectItem value="2">Level 2</SelectItem>
                        <SelectItem value="3">Level 3</SelectItem>
                        <SelectItem value="4">Level 4</SelectItem>
                        <SelectItem value="5">Level 5</SelectItem>
                      </SelectContent>
                    </Select>
                    <Select
                      value={txCurrencyFilter}
                      onValueChange={(v) => {
                        setTxCurrencyFilter(v);
                        setTxPage(1);
                      }}
                    >
                      <SelectTrigger className="w-[120px] h-9 text-xs">
                        <SelectValue placeholder="Currency" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Cur.</SelectItem>
                        {(txCurrencies.length > 0 ? txCurrencies : ["USD"]).map((cur) => (
                          <SelectItem key={cur} value={cur}>
                            {cur}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={txMinUsd}
                      onChange={(e) => {
                        setTxMinUsd(e.target.value);
                        setTxPage(1);
                      }}
                      placeholder="Min $"
                      className="h-9 w-[85px] text-xs font-mono"
                    />
                    <Input
                      type="number"
                      step="0.01"
                      min="0"
                      value={txMaxUsd}
                      onChange={(e) => {
                        setTxMaxUsd(e.target.value);
                        setTxPage(1);
                      }}
                      placeholder="Max $"
                      className="h-9 w-[85px] text-xs font-mono"
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-9 px-2.5 text-xs gap-1"
                      onClick={() => {
                        setTxSearch("");
                        setTxReferrerFilter("");
                        setTxCustomerFilter("");
                        setTxStatusFilter("all");
                        setTxPlanFilter("all");
                        setTxLevelFilter("all");
                        setTxCurrencyFilter("all");
                        setTxMinUsd("");
                        setTxMaxUsd("");
                        setTxPage(1);
                      }}
                    >
                      <RotateCcw className="h-3.5 w-3.5" /> Clear
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-border/50">
                    <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
                      {Object.values(txSummaryByCurrency).length === 0 ? (
                        <span className="text-muted-foreground">No currency totals in current filter.</span>
                      ) : (
                        Object.values(txSummaryByCurrency).map((s: any) => (
                          <span key={s.currency} className="inline-flex items-center gap-2 rounded-lg border border-border px-2.5 py-1 bg-muted/20">
                            <strong>{s.currency}</strong>
                            <span className="text-amber-600 dark:text-amber-400">Pending: {formatCents(s.pendingCents, s.currency)}</span>
                            <span className="text-emerald-600 dark:text-emerald-400">Available: {formatCents(s.availableCents, s.currency)}</span>
                            <span className="text-amber-600 dark:text-amber-400">Hold: {formatCents(s.onHoldCents, s.currency)}</span>
                            <span className="text-rose-600 dark:text-rose-400">Reversed: {formatCents(s.reversedCents, s.currency)}</span>
                          </span>
                        ))
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {hasPerm("referral.commissions.review") ? (
                        <Button
                          size="sm"
                          onClick={handleReleaseDue}
                          disabled={busy}
                          className="cta-btn bg-gradient-to-r from-emerald-500 to-teal-600 text-white border-0"
                        >
                          Release Due Commissions
                        </Button>
                      ) : null}
                      <Button
                        variant="outline"
                        size="sm"
                        className="cta-btn-outline gap-1.5"
                        onClick={() =>
                          exportRowsToCsv(
                            "referral-commission-transactions",
                            transactions.map((t) => ({
                              transactionId: t.id,
                              paymentId: t.paymentId,
                              referrerName: t.referrerName,
                              referrerEmail: t.referrerEmail,
                              referredCustomerRef: t.referredCustomerRef,
                              purchasedPlan: t.referredPlanAtEvent,
                              referrerStructure: t.referrerPlanAtEvent,
                              level: t.commissionLevel,
                              grossAmount: (t.grossAmountCents / 100).toFixed(2),
                              discountApplied: (t.discountAmountCents / 100).toFixed(2),
                              excludedTaxFeeAddOn: (
                                ((t.excludedTaxCents || 0) + (t.excludedFeeCents || 0) + (t.excludedAddOnCents || 0)) /
                                100
                              ).toFixed(2),
                              commissionableNet: (t.eligibleBaseCents / 100).toFixed(2),
                              ratePercent: (t.rateBps / 100).toFixed(2),
                              commissionAmount: (t.commissionAmountCents / 100).toFixed(2),
                              currency: t.currency,
                              status: t.status,
                              holdUntil: t.holdUntil,
                              createdAt: t.createdAt,
                            }))
                          )
                        }
                      >
                        <Download className="h-3.5 w-3.5" /> Export CSV
                      </Button>
                    </div>
                  </div>
                </div>

                {loading ? (
                  <TableSkeleton rows={5} cols={8} />
                ) : transactions.length === 0 ? (
                  <PanelEmptyState
                    title="No commission transactions matched"
                    description="Verified referred subscription payments generate immutable commission ledger entries here."
                  />
                ) : (
                  <div className="premium-card card-glow-sky rounded-xl border border-border bg-card overflow-hidden animate-enter">
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead>
                          <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                            <th className="py-3 px-3 font-semibold whitespace-nowrap">Transaction ID</th>
                            <th className="py-3 px-3 font-semibold whitespace-nowrap">Referrer</th>
                            <th className="py-3 px-3 font-semibold whitespace-nowrap">Referred Customer</th>
                            <th className="py-3 px-3 font-semibold whitespace-nowrap">Purchased Plan</th>
                            <th
                              className="py-3 px-3 font-semibold cursor-pointer whitespace-nowrap"
                              onClick={() => toggleTxSort("commissionLevel")}
                            >
                              <span className="inline-flex items-center gap-1">
                                Level <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th className="py-3 px-3 font-semibold text-right whitespace-nowrap">Gross</th>
                            <th className="py-3 px-3 font-semibold text-right whitespace-nowrap">Discount</th>
                            <th className="py-3 px-3 font-semibold text-right whitespace-nowrap">Tax/Fee Excl.</th>
                            <th
                              className="py-3 px-3 font-semibold text-right cursor-pointer whitespace-nowrap"
                              onClick={() => toggleTxSort("eligibleBaseCents")}
                            >
                              <span className="inline-flex items-center justify-end gap-1">
                                Net Base <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th
                              className="py-3 px-3 font-semibold text-right cursor-pointer whitespace-nowrap"
                              onClick={() => toggleTxSort("commissionAmountCents")}
                            >
                              <span className="inline-flex items-center justify-end gap-1">
                                Rate &amp; Commission <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th
                              className="py-3 px-3 font-semibold cursor-pointer whitespace-nowrap"
                              onClick={() => toggleTxSort("status")}
                            >
                              <span className="inline-flex items-center gap-1">
                                Status <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th
                              className="py-3 px-3 font-semibold cursor-pointer whitespace-nowrap"
                              onClick={() => toggleTxSort("createdAt")}
                            >
                              <span className="inline-flex items-center gap-1">
                                Hold Release Date <ArrowUpDown className="h-3 w-3" />
                              </span>
                            </th>
                            <th className="py-3 px-3 font-semibold text-right whitespace-nowrap">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {transactions.map((t) => {
                            const excludedTotalCents =
                              (t.excludedTaxCents || 0) + (t.excludedFeeCents || 0) + (t.excludedAddOnCents || 0);
                            return (
                              <tr
                                key={t.id}
                                className="border-b border-border/60 last:border-0 hover:bg-sky-500/5 transition-colors"
                              >
                                <td className="py-3 px-3 font-mono whitespace-nowrap">
                                  <p className="font-semibold text-foreground">{t.id}</p>
                                  <p className="text-[10px] text-muted-foreground">{t.paymentId}</p>
                                </td>
                                <td className="py-3 px-3">
                                  <p className="font-semibold text-foreground">{t.referrerName || t.referrerUserId}</p>
                                  <p className="text-[10px] font-mono text-muted-foreground">{t.referrerEmail}</p>
                                </td>
                                <td className="py-3 px-3 font-mono text-muted-foreground whitespace-nowrap">
                                  {t.referredCustomerRef}
                                </td>
                                <td className="py-3 px-3 capitalize font-mono whitespace-nowrap">
                                  {t.referredPlanAtEvent}
                                </td>
                                <td className="py-3 px-3 capitalize font-mono whitespace-nowrap">
                                  {t.referrerPlanAtEvent} L{t.commissionLevel}
                                </td>
                                <td className="py-3 px-3 font-mono tabular-nums text-right whitespace-nowrap">
                                  {formatCents(t.grossAmountCents, t.currency)}
                                </td>
                                <td className="py-3 px-3 font-mono tabular-nums text-right text-muted-foreground whitespace-nowrap">
                                  −{formatCents(t.discountAmountCents, t.currency)}
                                </td>
                                <td className="py-3 px-3 font-mono tabular-nums text-right text-muted-foreground whitespace-nowrap">
                                  −{formatCents(excludedTotalCents, t.currency)}
                                </td>
                                <td className="py-3 px-3 font-mono tabular-nums text-right font-semibold whitespace-nowrap">
                                  {formatCents(t.eligibleBaseCents, t.currency)}
                                </td>
                                <td className="py-3 px-3 font-mono tabular-nums text-right whitespace-nowrap">
                                  <span className="font-bold text-foreground block">
                                    {formatCents(t.commissionAmountCents, t.currency)}
                                  </span>
                                  <span className="text-[10px] text-muted-foreground">({formatBps(t.rateBps)})</span>
                                </td>
                                <td className="py-3 px-3">
                                  <StatusTag status={t.status} />
                                </td>
                                <td className="py-3 px-3 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                                  {formatDateTime(t.availableAt || t.holdUntil)}
                                </td>
                                <td className="py-3 px-3 text-right">
                                  <div className="inline-flex items-center gap-1.5">
                                    <Button
                                      size="sm"
                                      variant="outline"
                                      className="cta-btn-outline h-7 px-2 text-xs gap-1"
                                      onClick={() => openTxInspector(t.id)}
                                    >
                                      <Eye className="h-3 w-3" /> Inspect
                                    </Button>
                                    {hasPerm("referral.commissions.review") ? (
                                      <>
                                        {t.status === "pending" || t.status === "available" ? (
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            className="cta-btn-outline h-7 px-2 text-xs"
                                            onClick={() => setTxActionTarget({ tx: t, kind: "hold" })}
                                          >
                                            Hold
                                          </Button>
                                        ) : null}
                                        {t.status === "on_hold" ? (
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            className="cta-btn-outline h-7 px-2 text-xs"
                                            onClick={() => setTxActionTarget({ tx: t, kind: "unhold" })}
                                          >
                                            Unhold
                                          </Button>
                                        ) : null}
                                        {t.status !== "reversed" && t.status !== "cancelled" ? (
                                          <Button
                                            size="sm"
                                            variant="outline"
                                            className="h-7 px-2 text-xs border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 hover:border-rose-500/60"
                                            onClick={() => {
                                              setReverseDialogTx(t);
                                              setReverseKind("refund");
                                              setReverseReason("");
                                            }}
                                          >
                                            Reverse
                                          </Button>
                                        ) : null}
                                      </>
                                    ) : null}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    <PaginationBar
                      page={txPage}
                      totalPages={txTotalPages}
                      total={txTotal}
                      pageSize={15}
                      onPageChange={setTxPage}
                    />
                  </div>
                )}
              </TabsContent>
            </Tabs>
          )}
        </div>

        {/* ============================================================
            DRAWER 1: 13-POINT ATTRIBUTION INSPECTOR
            ============================================================ */}
        <Sheet open={attrDetailLoading || Boolean(attrDetail)} onOpenChange={(o) => !o && setAttrDetail(null)}>
          <SheetContent className="sm:max-w-lg overflow-y-auto">
            <SheetHeader>
              <SheetTitle>Referral Attribution Inspector</SheetTitle>
            </SheetHeader>
            {attrDetailLoading ? (
              <div className="py-8 text-xs text-muted-foreground">Loading full attribution profile &amp; audit trail...</div>
            ) : attrDetail ? (
              <div className="space-y-4 mt-4 text-xs">
                <div className="rounded-lg border border-border p-3 space-y-1 font-mono">
                  <div className="flex items-center justify-between">
                    <span className="font-bold">Referral ID: {attrDetail.attribution.id}</span>
                    <StatusTag status={attrDetail.attribution.qualificationStatus} />
                  </div>
                  <p>Code Used: {attrDetail.attribution.referralCode} ({attrDetail.attribution.source})</p>
                  <p>Lock Status: {attrDetail.attribution.locked ? "Locked on attribution" : "Unlocked"}</p>
                  <p>Attributed At: {formatDateTime(attrDetail.attribution.attributedAt)}</p>
                  {attrDetail.attribution.qualifiedAt ? (
                    <p>Qualified At: {formatDateTime(attrDetail.attribution.qualifiedAt)} (Payment: {attrDetail.attribution.qualifiedPaymentId})</p>
                  ) : null}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-lg border border-border p-3 space-y-1">
                    <h4 className="font-bold uppercase tracking-wider text-muted-foreground text-[10px]">Referrer Profile</h4>
                    <p className="font-semibold">{attrDetail.referrerAccount?.fullName || attrDetail.attribution.referrerUserId}</p>
                    <p className="font-mono text-muted-foreground">{attrDetail.referrerAccount?.email}</p>
                    <p className="font-mono capitalize">
                      Plan: {attrDetail.referrerSubscription?.plan} · L{attrDetail.referrerAccount?.currentLevel ?? 1} · {attrDetail.referrerAccount?.status}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border p-3 space-y-1">
                    <h4 className="font-bold uppercase tracking-wider text-muted-foreground text-[10px]">Referred Customer</h4>
                    <p className="font-semibold">{attrDetail.referredSubscription?.fullName || attrDetail.attribution.referredEmail || attrDetail.attribution.referredUserId}</p>
                    <p className="font-mono text-muted-foreground">{attrDetail.attribution.referredEmail || attrDetail.attribution.referredUserId}</p>
                    <p className="font-mono capitalize">
                      Plan: {attrDetail.referredSubscription?.plan} ({attrDetail.referredSubscription?.status})
                    </p>
                  </div>
                </div>

                <div>
                  <h4 className="font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
                    Verified Payment Events ({attrDetail.paymentEvents?.length || 0})
                  </h4>
                  {(attrDetail.paymentEvents || []).length === 0 ? (
                    <p className="text-muted-foreground">No verified payment events recorded yet.</p>
                  ) : (
                    attrDetail.paymentEvents.map((p: any) => (
                      <div key={p.id} className="rounded border border-border p-2.5 flex justify-between gap-2 mb-1.5 font-mono">
                        <div>
                          <p className="font-semibold">{p.paymentId} ({p.eventType})</p>
                          <p className="text-[11px] text-muted-foreground">Plan: {p.referredPlanTier} · Verified: {p.webhookSignatureVerified ? "Yes" : "No"}</p>
                        </div>
                        <span className="font-bold shrink-0">{formatCents(p.netEligibleCents, p.currency)}</span>
                      </div>
                    ))
                  )}
                </div>

                <div>
                  <h4 className="font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
                    Related Commission Records ({attrDetail.commissions?.length || 0})
                  </h4>
                  {(attrDetail.commissions || []).length === 0 ? (
                    <p className="text-muted-foreground">No commission transactions generated yet.</p>
                  ) : (
                    attrDetail.commissions.map((c: any) => (
                      <div key={c.id} className="rounded border border-border p-2.5 flex justify-between gap-2 mb-1.5 font-mono">
                        <div>
                          <p className="font-semibold">{c.id} (L{c.commissionLevel} @ {formatBps(c.rateBps)})</p>
                          <p className="text-[11px] text-muted-foreground">Payment: {c.paymentId}</p>
                        </div>
                        <div className="text-right">
                          <span className="font-bold block">{formatCents(c.commissionAmountCents, c.currency)}</span>
                          <StatusTag status={c.status} />
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {(attrDetail.riskAlerts || []).length > 0 ? (
                  <div>
                    <h4 className="font-bold uppercase tracking-wider text-rose-600 mb-1.5 flex items-center gap-1">
                      <ShieldAlert className="h-3.5 w-3.5" /> Risk Flags ({attrDetail.riskAlerts.length})
                    </h4>
                    {attrDetail.riskAlerts.map((r: any) => (
                      <div key={r.id} className="rounded border border-rose-500/30 bg-rose-500/5 p-2.5 mb-1.5">
                        <p className="font-semibold">{r.category} ({r.severity})</p>
                        <p className="text-muted-foreground">{r.description}</p>
                      </div>
                    ))}
                  </div>
                ) : null}

                <div>
                  <h4 className="font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
                    Reassignment &amp; Audit History ({attrDetail.attribution.reassignmentHistory?.length || 0})
                  </h4>
                  {(attrDetail.attribution.reassignmentHistory || []).length === 0 ? (
                    <p className="text-muted-foreground">Locked on initial attribution with no manual reassignments.</p>
                  ) : (
                    attrDetail.attribution.reassignmentHistory.map((h: any, idx: number) => (
                      <div key={idx} className="rounded border border-border p-2.5 space-y-1 mb-1.5">
                        <p className="font-mono font-semibold">{h.previousReferrerUserId} → {h.newReferrerUserId}</p>
                        <p className="text-muted-foreground">Reason: {h.reason}</p>
                        <p className="font-mono text-[10px] text-muted-foreground">{formatDateTime(h.timestamp)} · {h.actorEmail || h.actorId}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : null}
          </SheetContent>
        </Sheet>

        {/* Reassign Attribution Dialog with Confirmation */}
        <Dialog open={Boolean(reassignTarget)} onOpenChange={(o) => !o && setReassignTarget(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Reassign Referral Attribution</DialogTitle>
            </DialogHeader>
            <div className="space-y-3 text-xs py-2">
              <p className="text-muted-foreground">
                Reassign customer <strong className="text-foreground">{reassignTarget?.referredEmail || reassignTarget?.referredUserId}</strong> from{" "}
                <strong className="text-foreground">{reassignTarget?.referrerName}</strong> to another active approved partner.
              </p>
              <div>
                <label className="font-semibold block mb-1">Target Referrer User ID *</label>
                <Input
                  value={newReferrerId}
                  onChange={(e) => {
                    setNewReferrerId(e.target.value);
                    setConfirmReassignStep(false);
                  }}
                  placeholder="Enter target partner userId"
                  list="referral-partner-options"
                  className="text-xs font-mono"
                />
                <datalist id="referral-partner-options">
                  {referrers
                    .filter((r) => r.status === "active")
                    .map((r) => (
                      <option key={r.userId} value={r.userId}>
                        {r.email} ({r.activeCode})
                      </option>
                    ))}
                </datalist>
              </div>
              <div>
                <label className="font-semibold block mb-1">Mandatory Reassignment Reason *</label>
                <Textarea
                  value={reassignReason}
                  onChange={(e) => {
                    setReassignReason(e.target.value);
                    setConfirmReassignStep(false);
                  }}
                  rows={3}
                  className="text-xs"
                  placeholder="Audit justification..."
                />
              </div>
              {confirmReassignStep ? (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-amber-700 dark:text-amber-300">
                  <p className="font-semibold">Confirm Attribution Transfer</p>
                  <p className="mt-1">
                    Attribution will transfer permanently to <strong className="font-mono">{newReferrerId}</strong> and append an immutable audit log entry.
                  </p>
                </div>
              ) : null}
            </div>
            <DialogFooter>
              <Button variant="outline" className="cta-btn-outline" onClick={() => setReassignTarget(null)}>
                Cancel
              </Button>
              {!confirmReassignStep ? (
                <Button
                  className="cta-btn bg-sky-500 hover:bg-sky-600 text-white border-0"
                  onClick={() => setConfirmReassignStep(true)}
                  disabled={!newReferrerId.trim() || !reassignReason.trim()}
                >
                  Review &amp; Confirm
                </Button>
              ) : (
                <Button
                  className="cta-btn bg-gradient-to-r from-amber-500 to-orange-600 text-white border-0"
                  onClick={handleReassign}
                  disabled={busy}
                >
                  {busy ? "Saving..." : "Execute Reassignment"}
                </Button>
              )}
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Code Detail Inspector */}
        <Sheet open={codeDetailLoading || Boolean(codeDetail)} onOpenChange={(o) => !o && setCodeDetail(null)}>
          <SheetContent className="sm:max-w-lg overflow-y-auto">
            <SheetHeader>
              <SheetTitle>Code Details &amp; History · {codeDetail?.codeRecord?.code}</SheetTitle>
            </SheetHeader>
            {codeDetailLoading ? (
              <div className="py-8 text-xs text-muted-foreground">Loading code ownership &amp; attribution records...</div>
            ) : codeDetail ? (
              <div className="space-y-4 mt-4 text-xs">
                <div className="rounded-lg border border-border p-3 space-y-1 font-mono">
                  <div className="flex items-center justify-between">
                    <span className="font-bold">{codeDetail.codeRecord.code}</span>
                    <StatusTag status={codeDetail.codeRecord.status} />
                  </div>
                  <p>Owner: {codeDetail.ownerAccount?.fullName || codeDetail.codeRecord.userId} ({codeDetail.ownerAccount?.email})</p>
                  <p>Plan &amp; Level: {codeDetail.ownerAccount?.subscriptionPlan} · L{codeDetail.ownerAccount?.currentLevel}</p>
                  <p>Signups: {codeDetail.codeRecord.attributedCount} · Qualified: {codeDetail.codeRecord.qualifiedCount}</p>
                </div>

                <div>
                  <h4 className="font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
                    Associated Attributions ({codeDetail.attributions?.length || 0})
                  </h4>
                  {(codeDetail.attributions || []).length === 0 ? (
                    <p className="text-muted-foreground">No attributions recorded with this code yet.</p>
                  ) : (
                    codeDetail.attributions.map((a: any) => (
                      <div key={a.id} className="rounded border border-border p-2.5 flex justify-between gap-2 mb-1.5">
                        <span className="font-mono">{a.referredEmail || a.referredUserId}</span>
                        <StatusTag status={a.qualificationStatus} />
                      </div>
                    ))
                  )}
                </div>

                <div>
                  <h4 className="font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
                    Code Change History ({codeDetail.codeRecord.history?.length || 0})
                  </h4>
                  {(codeDetail.codeRecord.history || []).map((h: any) => (
                    <div key={h.id} className="rounded border border-border p-2.5 space-y-1 mb-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold uppercase">{String(h.action).replace(/_/g, " ")}</span>
                        <span className="font-mono text-[11px] text-muted-foreground">{formatDateTime(h.timestamp)}</span>
                      </div>
                      <p className="font-mono">
                        {h.previousCode ? `${h.previousCode} -> ` : ""}
                        {h.newCode}
                      </p>
                      {h.reason ? <p className="text-muted-foreground">Reason: {h.reason}</p> : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </SheetContent>
        </Sheet>

        <ConfirmReasonDialog
          open={Boolean(codeActionTarget)}
          onOpenChange={(o) => !o && setCodeActionTarget(null)}
          title={
            codeActionTarget?.action === "disable"
              ? `Disable Code ${codeActionTarget.codeRec.code}`
              : codeActionTarget?.action === "enable"
              ? `Reactivate Code ${codeActionTarget.codeRec.code}`
              : `Regenerate Code for ${codeActionTarget?.codeRec.ownerName}`
          }
          description="Updates code eligibility immediately while preserving existing historical attributions."
          destructive={codeActionTarget?.action === "disable"}
          reasonRequired
          busy={busy}
          onConfirm={handleManageCode}
        />

        {/* Preview Changes & Confirmation Modals for Commission Rules */}
        <Dialog open={previewRulesOpen} onOpenChange={setPreviewRulesOpen}>
          <DialogContent className="sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>Preview Commission Rule Changes</DialogTitle>
              <DialogDescription>
                Review exact rate and target deltas against active version {config?.version}. Historical commissions remain unchanged.
              </DialogDescription>
            </DialogHeader>
            <div className="max-h-72 overflow-y-auto space-y-2 py-2 text-xs">
              {ruleDiffs.length === 0 ? (
                <p className="text-muted-foreground">No changes detected relative to active configuration.</p>
              ) : (
                ruleDiffs.map((d, idx) => (
                  <div key={idx} className="rounded border border-border p-2.5 flex items-center justify-between gap-2 font-mono">
                    <span>
                      {d.plan} L{d.level} · {d.field}
                    </span>
                    <span>
                      <span className="text-muted-foreground">{d.before}</span> → <strong className="text-sky-600 dark:text-sky-400">{d.after}</strong>
                    </span>
                  </div>
                ))
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" className="cta-btn-outline" onClick={() => setPreviewRulesOpen(false)}>
                Close Preview
              </Button>
              <Button
                className="cta-btn bg-sky-500 hover:bg-sky-600 text-white border-0"
                disabled={ruleValidationErrors.length > 0 || !ruleChangeReason.trim() || ruleDiffs.length === 0}
                onClick={() => {
                  setPreviewRulesOpen(false);
                  setConfirmRulesOpen(true);
                }}
              >
                Proceed to Publish
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={confirmRulesOpen} onOpenChange={setConfirmRulesOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Confirm Commission Rules Version Publish</DialogTitle>
              <DialogDescription>
                {ruleDiffs.length} change(s) will be published as a new active configuration version. Existing historical transactions are preserved.
              </DialogDescription>
            </DialogHeader>
            <div className="rounded-lg border border-border p-3 text-xs space-y-1 font-mono">
              <p>Audit Reason: {ruleChangeReason}</p>
              <p>Supersedes Version: {config?.version}</p>
            </div>
            <DialogFooter>
              <Button variant="outline" className="cta-btn-outline" onClick={() => setConfirmRulesOpen(false)} disabled={busy}>
                Cancel
              </Button>
              <Button
                className="cta-btn bg-gradient-to-r from-sky-500 to-blue-600 text-white border-0"
                onClick={handlePublishStructureRules}
                disabled={busy}
              >
                {busy ? "Publishing..." : "Confirm & Publish Version"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Level Override Dialogs */}
        <Dialog open={Boolean(overrideTarget)} onOpenChange={(o) => !o && setOverrideTarget(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Manual Level Override</DialogTitle>
              <DialogDescription>
                Partner: {overrideTarget?.fullName || overrideTarget?.email} (Auto L{overrideTarget?.autoCalculatedLevel}).
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2 text-xs">
              <div>
                <label className="font-semibold block mb-1">Target Commission Level</label>
                <Select value={overrideLevel} onValueChange={setOverrideLevel}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1">Level 1</SelectItem>
                    <SelectItem value="2">Level 2</SelectItem>
                    <SelectItem value="3">Level 3</SelectItem>
                    <SelectItem value="4">Level 4</SelectItem>
                    <SelectItem value="5">Level 5</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="font-semibold block mb-1">Policy</label>
                <Select value={overridePolicy} onValueChange={(v) => setOverridePolicy(v as "locked" | "minimum_floor")}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="minimum_floor">Minimum Floor (allows higher auto-progression)</SelectItem>
                    <SelectItem value="locked">Locked (fixed until restored)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="font-semibold block mb-1">Mandatory Reason *</label>
                <Textarea rows={3} value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} className="text-xs" />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" className="cta-btn-outline" onClick={() => setOverrideTarget(null)} disabled={busy}>
                Cancel
              </Button>
              <Button
                className="cta-btn bg-sky-500 hover:bg-sky-600 text-white border-0"
                onClick={handleApplyOverride}
                disabled={busy || !overrideReason.trim()}
              >
                Apply Override
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <ConfirmReasonDialog
          open={Boolean(restoreTarget)}
          onOpenChange={(o) => !o && setRestoreTarget(null)}
          title="Restore Automatic Level Calculation"
          description={`Remove manual override for ${restoreTarget?.fullName || restoreTarget?.email}.`}
          reasonRequired
          busy={busy}
          onConfirm={handleRestoreAutomatic}
        />

        <Sheet open={Boolean(levelHistoryTarget)} onOpenChange={(o) => !o && setLevelHistoryTarget(null)}>
          <SheetContent className="sm:max-w-md overflow-y-auto">
            <SheetHeader>
              <SheetTitle>Level Audit Trail · {levelHistoryTarget?.fullName || levelHistoryTarget?.email}</SheetTitle>
            </SheetHeader>
            {levelHistoryTarget ? (
              <div className="space-y-3 mt-4 text-xs">
                {(levelHistoryTarget.levelHistory || []).length === 0 ? (
                  <p className="text-muted-foreground">No level changes recorded yet.</p>
                ) : (
                  (levelHistoryTarget.levelHistory || []).map((h: any) => (
                    <div key={h.id} className="rounded-lg border border-border p-3 space-y-1">
                      <div className="flex justify-between">
                        <span className="font-mono font-bold">
                          L{h.previousLevel} → L{h.newLevel} ({h.source})
                        </span>
                        <span className="font-mono text-[11px] text-muted-foreground">{formatDateTime(h.timestamp)}</span>
                      </div>
                      <p className="text-muted-foreground">{h.reason}</p>
                    </div>
                  ))
                )}
              </div>
            ) : null}
          </SheetContent>
        </Sheet>

        {/* Transaction Breakdown & Audit Inspector Drawer */}
        <Sheet open={txDetailLoading || Boolean(txDetail)} onOpenChange={(o) => !o && setTxDetail(null)}>
          <SheetContent className="sm:max-w-lg overflow-y-auto">
            <SheetHeader>
              <SheetTitle>Commission Transaction Inspector</SheetTitle>
            </SheetHeader>
            {txDetailLoading ? (
              <div className="py-8 text-xs text-muted-foreground">Loading deterministic calculation &amp; ledger records...</div>
            ) : txDetail?.transaction ? (
              (() => {
                const tx = txDetail.transaction;
                return (
                  <div className="space-y-4 mt-4 text-xs">
                    <div className="rounded-lg border border-border p-3 space-y-1.5 font-mono">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Transaction ID:</span>
                        <span className="font-bold">{tx.id}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Verified Payment:</span>
                        <span>{tx.paymentId}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Referrer:</span>
                        <span>{txDetail.referrerAccount?.fullName || tx.referrerUserId}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Referred Customer:</span>
                        <span>{tx.referredCustomerRef}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Purchased Plan:</span>
                        <span className="capitalize">{tx.referredPlanAtEvent}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Referrer Structure:</span>
                        <span className="capitalize">
                          {tx.referrerPlanAtEvent} · Level {tx.commissionLevel}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Historical Rate:</span>
                        <span>
                          {formatBps(tx.rateBps)} (Config {tx.configVersion})
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Webhook Verified:</span>
                        <span>{tx.webhookVerified ? "Verified" : "Unverified"}</span>
                      </div>
                    </div>

                    <div className="rounded-lg border border-border p-3 space-y-1.5 font-mono">
                      <h4 className="font-sans font-bold uppercase tracking-wider text-muted-foreground mb-1">
                        Deterministic Ledger Math
                      </h4>
                      <div className="flex justify-between">
                        <span>Gross Payment:</span>
                        <span>{formatCents(tx.grossAmountCents, tx.currency)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Referral Discount Applied:</span>
                        <span>−{formatCents(tx.discountAmountCents, tx.currency)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Excluded Taxes:</span>
                        <span>−{formatCents(tx.excludedTaxCents || 0, tx.currency)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Excluded Gateway Fees:</span>
                        <span>−{formatCents(tx.excludedFeeCents || 0, tx.currency)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span>Excluded Add-Ons:</span>
                        <span>−{formatCents(tx.excludedAddOnCents || 0, tx.currency)}</span>
                      </div>
                      <div className="flex justify-between pt-1.5 border-t border-border font-semibold">
                        <span>Commissionable Net Base:</span>
                        <span>{formatCents(tx.eligibleBaseCents, tx.currency)}</span>
                      </div>
                      <div className="flex justify-between font-bold text-sm text-emerald-600 dark:text-emerald-400">
                        <span>Commission ({formatBps(tx.rateBps)}):</span>
                        <span>{formatCents(tx.commissionAmountCents, tx.currency)}</span>
                      </div>
                    </div>

                    <div className="rounded-lg border border-border p-3 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold">Status</span>
                        <StatusTag status={tx.status} />
                      </div>
                      <p className="font-mono text-muted-foreground">Hold Until: {formatDateTime(tx.holdUntil)}</p>
                      {tx.availableAt ? (
                        <p className="font-mono text-emerald-600">Released At: {formatDateTime(tx.availableAt)}</p>
                      ) : null}
                      {tx.holdReason ? <p className="text-amber-600">Hold Note: {tx.holdReason}</p> : null}
                      {tx.reversalReason ? (
                        <p className="text-rose-600">
                          Reversal ({formatDateTime(tx.reversedAt)}): {tx.reversalReason}
                        </p>
                      ) : null}
                    </div>

                    <div>
                      <h4 className="font-bold uppercase tracking-wider text-muted-foreground mb-1.5">
                        Referenced Ledger Entries ({txDetail.ledgerEntries?.length || 0})
                      </h4>
                      {(txDetail.ledgerEntries || []).map((l: any) => (
                        <div key={l.id} className="rounded border border-border p-2.5 flex justify-between gap-2 mb-1.5 font-mono">
                          <div className="min-w-0">
                            <p className="font-semibold truncate">{l.entryType} ({l.bucket})</p>
                            <p className="text-[11px] text-muted-foreground truncate">{l.description}</p>
                          </div>
                          <span className="font-bold shrink-0">
                            {l.direction === "credit" ? "+" : "-"}
                            {formatCents(l.amountCents, l.currency)}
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

        {/* Hold / Unhold Confirm */}
        <ConfirmReasonDialog
          open={Boolean(txActionTarget)}
          onOpenChange={(o) => !o && setTxActionTarget(null)}
          title={
            txActionTarget?.kind === "hold" ? "Place Commission on Hold" : "Release Manual Risk Hold"
          }
          description="Appends an audit trail without mutating verified ledger history."
          destructive={txActionTarget?.kind === "hold"}
          reasonRequired
          busy={busy}
          onConfirm={handleTxAction}
        />

        {/* Reverse Dialog (Refund vs Chargeback) */}
        <Dialog open={Boolean(reverseDialogTx)} onOpenChange={(o) => !o && setReverseDialogTx(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Reverse Commission (Compensating Reversal)</DialogTitle>
              <DialogDescription>
                Original transaction {reverseDialogTx?.id} is never deleted. A compensating reversal entry is posted against the wallet ledger.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2 text-xs">
              <div>
                <label className="font-semibold block mb-1">Reversal Event Type *</label>
                <Select value={reverseKind} onValueChange={(v) => setReverseKind(v as "refund" | "chargeback")}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="refund">Customer Refund</SelectItem>
                    <SelectItem value="chargeback">Payment Chargeback / Dispute</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="font-semibold block mb-1">Mandatory Reversal Reason *</label>
                <Textarea
                  rows={3}
                  value={reverseReason}
                  onChange={(e) => setReverseReason(e.target.value)}
                  placeholder="Enter verified refund/chargeback reference and reason..."
                  className="text-xs"
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" className="cta-btn-outline" onClick={() => setReverseDialogTx(null)} disabled={busy}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={handleConfirmReverse}
                disabled={busy || !reverseReason.trim()}
              >
                {busy ? "Reversing..." : "Post Reversal Entry"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </PanelLayout>
    </AdminGuard>
  );
};

export default AdminReferralsAndCommissionsPage;

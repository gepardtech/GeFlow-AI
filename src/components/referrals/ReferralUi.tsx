import React, { useState } from "react";
import { AlertCircle, Award, BarChart3, CheckCircle2, Inbox, RefreshCw, Search, ShieldAlert, TrendingUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatBps, LevelRuleTier } from "@/lib/referralApi";

export function ReferralPageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-border animate-enter">
      <div className="min-w-0">
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">{title}</h1>
        <p className="text-xs sm:text-sm text-muted-foreground mt-1 max-w-3xl">{description}</p>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div> : null}
    </div>
  );
}

export function KpiStrip({
  items,
}: {
  items: { label: string; value: string; sub?: string; tone?: "default" | "positive" | "warning" | "danger" }[];
}) {
  const glowMap = {
    positive: "card-glow-emerald",
    warning: "card-glow-amber",
    danger: "card-glow-rose",
    default: "card-glow-sky",
  };
  const iconWrapMap = {
    positive: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20",
    warning: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20",
    danger: "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20",
    default: "bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/20",
  };
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
      {items.map((item, idx) => {
        const tone = item.tone || "default";
        const Icon =
          tone === "positive"
            ? TrendingUp
            : tone === "warning"
            ? AlertCircle
            : tone === "danger"
            ? ShieldAlert
            : BarChart3;
        return (
          <div
            key={item.label}
            className={`group rounded-2xl border border-border bg-card p-4 flex flex-col justify-between gap-2.5 shadow-sm animate-enter stagger-${(idx % 6) + 1} ${glowMap[tone]}`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                {item.label}
              </span>
              <span className={`h-8 w-8 rounded-xl border flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-3 ${iconWrapMap[tone]}`}>
                <Icon className="h-4 w-4" />
              </span>
            </div>
            <span
              className={`text-xl sm:text-2xl font-bold font-mono tabular-nums tracking-tight ${
                tone === "positive"
                  ? "text-emerald-600 dark:text-emerald-400"
                  : tone === "warning"
                  ? "text-amber-600 dark:text-amber-400"
                  : tone === "danger"
                  ? "text-destructive"
                  : "text-foreground"
              }`}
            >
              {item.value}
            </span>
            {item.sub ? <span className="text-xs text-muted-foreground truncate">{item.sub}</span> : null}
          </div>
        );
      })}
    </div>
  );
}

export function StatusTag({ status }: { status?: string | null }) {
  const clean = String(status || "unknown").toLowerCase();
  const style = (() => {
    if (["active", "approved", "available", "paid", "verified", "resolved", "qualified", "completed", "matched", "succeeded"].includes(clean)) {
      return "text-emerald-700 dark:text-emerald-300 border-emerald-500/30 bg-emerald-500/10";
    }
    if (["pending", "pending_payment", "under_verification", "requested", "processing", "on_hold", "investigating", "escalated"].includes(clean)) {
      return "text-amber-700 dark:text-amber-300 border-amber-500/30 bg-amber-500/10";
    }
    if (["rejected", "suspended", "reversed", "failed", "ineligible", "closed", "cancelled", "disabled", "restricted", "critical", "high", "flagged"].includes(clean)) {
      return "text-rose-700 dark:text-rose-300 border-rose-500/30 bg-rose-500/10";
    }
    return "text-muted-foreground border-border bg-muted/40";
  })();

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap ${style}`}
    >
      {clean.replace(/_/g, " ")}
    </span>
  );
}

export function PanelErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="rounded-2xl border border-destructive/40 bg-destructive/5 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 card-glow-rose animate-enter">
      <div className="flex items-start gap-3">
        <div className="h-9 w-9 rounded-xl bg-destructive/10 text-destructive flex items-center justify-center shrink-0">
          <AlertCircle className="h-5 w-5" />
        </div>
        <div>
          <p className="text-sm font-semibold text-foreground">Unable to load referral data</p>
          <p className="text-xs text-muted-foreground mt-0.5">{message}</p>
        </div>
      </div>
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry} className="whitespace-nowrap shrink-0 gap-1.5 cta-btn-outline">
          <RefreshCw className="h-3.5 w-3.5" /> Retry
        </Button>
      ) : null}
    </div>
  );
}

export function PanelLoadingState({ label = "Loading referral data..." }: { label?: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-6 space-y-4">
      <div className="h-4 w-48 rounded bg-muted animate-pulse" />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="h-20 rounded-lg bg-muted/70 animate-pulse" />
        <div className="h-20 rounded-lg bg-muted/70 animate-pulse" />
        <div className="h-20 rounded-lg bg-muted/70 animate-pulse" />
      </div>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

export function PanelEmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-border bg-card/50 p-8 text-center flex flex-col items-center justify-center gap-2.5 card-glow-sky animate-enter">
      <div className="h-11 w-11 rounded-2xl bg-sky-500/10 text-sky-500 border border-sky-500/20 flex items-center justify-center mb-1">
        <Inbox className="h-5 w-5" />
      </div>
      <p className="text-sm font-semibold text-foreground">{title}</p>
      <p className="text-xs text-muted-foreground max-w-md">{description}</p>
      {action ? <div className="pt-2">{action}</div> : null}
    </div>
  );
}

export function SearchFilterBar({
  search,
  onSearchChange,
  placeholder = "Search...",
  children,
}: {
  search: string;
  onSearchChange: (v: string) => void;
  placeholder?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <div className="relative w-full sm:max-w-xs">
        <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <Input
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={placeholder}
          className="pl-9 h-9 text-xs"
        />
      </div>
      {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
    </div>
  );
}

export function CommissionStructureTable({
  title,
  tiers,
  highlightLevel,
}: {
  title: string;
  tiers: LevelRuleTier[];
  highlightLevel?: number;
}) {
  return (
    <div className="premium-card card-glow-indigo animate-enter">
      <div className="px-4 py-3.5 border-b border-border flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="h-7 w-7 rounded-lg bg-indigo-500/10 text-indigo-500 border border-indigo-500/20 flex items-center justify-center">
            <Award className="h-4 w-4" />
          </div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-foreground">{title}</h3>
        </div>
        <span className="text-[11px] font-mono text-muted-foreground">Direct Referrals · L1–L5</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
              <th className="py-2.5 px-4 font-semibold">Level</th>
              <th className="py-2.5 px-4 font-semibold">Direct Rate</th>
              <th className="py-2.5 px-4 font-semibold">Target / Milestone</th>
            </tr>
          </thead>
          <tbody>
            {tiers.map((t) => {
              const isCurrent = highlightLevel === t.level;
              return (
                <tr
                  key={t.level}
                  className={`border-b border-border/60 last:border-0 transition-colors hover:bg-muted/40 ${
                    isCurrent ? "bg-sky-500/10 font-semibold" : ""
                  }`}
                >
                  <td className="py-2.5 px-4 font-mono">
                    <span className="inline-flex items-center gap-1.5">
                      {isCurrent ? <CheckCircle2 className="h-3.5 w-3.5 text-sky-500" /> : null}
                      Level {t.level} {isCurrent ? "· Current" : ""}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-foreground font-semibold">
                    {formatBps(t.rateBps)}
                  </td>
                  <td className="py-2.5 px-4 text-muted-foreground">{t.milestoneLabel}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ConfirmReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel = "Confirm Action",
  destructive = false,
  reasonRequired = true,
  initialReason = "",
  busy = false,
  confirmClassName = "",
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  reasonRequired?: boolean;
  initialReason?: string;
  busy?: boolean;
  confirmClassName?: string;
  onConfirm: (reason: string) => void | Promise<void>;
}) {
  const [reason, setReason] = useState(initialReason);

  const handleConfirm = async () => {
    const clean = reason.trim();
    if (reasonRequired && !clean) return;
    await onConfirm(clean);
    setReason("");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 py-2">
          <label className="text-xs font-semibold text-foreground block">
            {reasonRequired ? "Mandatory Reason / Audit Note *" : "Audit Note (Optional)"}
          </label>
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Enter clear administrative justification..."
            rows={3}
            className="text-xs"
          />
        </div>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={busy}
            className="cta-btn-outline transition-all duration-200 hover:-translate-y-0.5 active:scale-[0.98]"
          >
            Cancel
          </Button>
          <Button
            variant={destructive ? "destructive" : "default"}
            onClick={handleConfirm}
            disabled={busy || (reasonRequired && !reason.trim())}
            className={confirmClassName}
          >
            {busy ? "Processing..." : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

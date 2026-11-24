import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  EyeOff,
  Lock,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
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
  AdminAgentPermission,
  AdminAgentRole,
  LifecycleImpact,
  adminAgentApi,
} from "@/lib/adminAgentService";

export function useAdminAgentPermissions() {
  const [role, setRole] = useState<AdminAgentRole>("none");
  const [permissions, setPermissions] = useState<AdminAgentPermission[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    adminAgentApi
      .getMyPermissions()
      .then((res) => {
        if (!active) return;
        setRole(res.adminRole);
        setPermissions(res.permissions);
        setError(null);
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || "Failed to load admin permissions.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const hasPerm = (perm: AdminAgentPermission) => permissions.includes(perm);

  return { role, permissions, loading, error, hasPerm };
}

export function AgentPageHeader({
  title,
  description,
  role,
  actions,
}: {
  title: string;
  description: string;
  role?: AdminAgentRole;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-border">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">{title}</h1>
          {role && role !== "none" ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300 text-[11px] font-semibold uppercase tracking-wide">
              <Shield className="h-3 w-3" />
              {role.replace(/_/g, " ")}
            </span>
          ) : null}
        </div>
        <p className="text-xs sm:text-sm text-muted-foreground mt-1 max-w-3xl">{description}</p>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div> : null}
    </div>
  );
}

export function ReadOnlyPermissionNotice({ role }: { role: AdminAgentRole }) {
  if (role === "super_admin" || role === "agent_admin" || role === "none") return null;
  return (
    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 flex items-center gap-3 text-xs text-amber-800 dark:text-amber-200">
      <Lock className="h-4 w-4 shrink-0" />
      <span>
        Your role (<strong>{role.replace(/_/g, " ")}</strong>) grants inspection access only. Lifecycle, configuration,
        mapping, and organization override mutations are disabled and enforced by the backend.
      </span>
    </div>
  );
}

export function AgentStatusBadge({
  status,
  kind = "operational",
}: {
  status: string;
  kind?: "operational" | "implementation" | "active" | "audit";
}) {
  const clean = String(status || "unknown").toLowerCase();

  let style = "text-muted-foreground border-border bg-muted/40";
  let label = clean.replace(/_/g, " ");

  if (kind === "operational") {
    if (clean === "operational") {
      style = "text-emerald-700 dark:text-emerald-300 border-emerald-500/30 bg-emerald-500/10";
      label = "Operational";
    } else if (clean === "attention_required") {
      style = "text-amber-700 dark:text-amber-300 border-amber-500/30 bg-amber-500/10";
      label = "Attention Required";
    } else if (clean === "inactive") {
      style = "text-rose-700 dark:text-rose-300 border-rose-500/30 bg-rose-500/10";
      label = "Inactive";
    }
  } else if (kind === "implementation") {
    if (clean === "implemented") {
      style = "text-emerald-700 dark:text-emerald-300 border-emerald-500/30 bg-emerald-500/10";
      label = "Runtime Implemented";
    } else {
      style = "text-amber-700 dark:text-amber-300 border-amber-500/30 bg-amber-500/10";
      label = "Incomplete Runtime";
    }
  } else {
    if (["active", "completed", "approved", "available", "success", "allowed"].includes(clean)) {
      style = "text-emerald-700 dark:text-emerald-300 border-emerald-500/30 bg-emerald-500/10";
    } else if (["inactive", "failed", "rejected", "denied", "unavailable", "timed_out"].includes(clean)) {
      style = "text-rose-700 dark:text-rose-300 border-rose-500/30 bg-rose-500/10";
    } else if (["awaiting_approval", "draft", "deprecated", "pending"].includes(clean)) {
      style = "text-amber-700 dark:text-amber-300 border-amber-500/30 bg-amber-500/10";
    }
  }

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap ${style}`}
    >
      {label}
    </span>
  );
}

export function AgentPanelError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="rounded-xl border border-destructive/40 bg-destructive/5 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="flex items-start gap-3">
        <AlertCircle className="h-5 w-5 text-destructive shrink-0 mt-0.5" />
        <div>
          <p className="text-sm font-semibold text-foreground">Unable to load Agent Management data</p>
          <p className="text-xs text-muted-foreground mt-0.5">{message}</p>
        </div>
      </div>
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry} className="gap-1.5 shrink-0">
          <RefreshCw className="h-3.5 w-3.5" /> Retry
        </Button>
      ) : null}
    </div>
  );
}

export function AgentPanelLoading({ label = "Loading AI Agent Management workspace..." }: { label?: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-6 space-y-4">
      <div className="h-4 w-56 rounded bg-muted animate-pulse" />
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
        <div className="h-24 rounded-lg bg-muted/60 animate-pulse" />
        <div className="h-24 rounded-lg bg-muted/60 animate-pulse" />
        <div className="h-24 rounded-lg bg-muted/60 animate-pulse" />
        <div className="h-24 rounded-lg bg-muted/60 animate-pulse" />
      </div>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

export function RedactedPayloadNotice() {
  return (
    <div className="rounded-xl border border-border bg-muted/40 px-4 py-2.5 flex items-center gap-2.5 text-xs text-muted-foreground">
      <EyeOff className="h-4 w-4 shrink-0 text-amber-500" />
      <span>
        Execution input/output payloads are redacted because your admin role does not include{" "}
        <code className="font-mono text-foreground">agents:view_sensitive_payloads</code>.
      </span>
    </div>
  );
}

export function LifecycleConfirmationDialog({
  open,
  onOpenChange,
  impact,
  busy,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  impact: LifecycleImpact | null;
  busy: boolean;
  onConfirm: (reason: string) => Promise<void> | void;
}) {
  const [reason, setReason] = useState("");
  if (!impact) return null;

  const isActivating = impact.target_status === "active";
  const blocked = isActivating && !impact.pre_activation_validation.eligible;

  const handleConfirm = async () => {
    if (blocked || !reason.trim()) return;
    await onConfirm(reason.trim());
    setReason("");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {blocked ? (
              <ShieldAlert className="h-5 w-5 text-destructive" />
            ) : isActivating ? (
              <ShieldCheck className="h-5 w-5 text-emerald-500" />
            ) : (
              <AlertTriangle className="h-5 w-5 text-amber-500" />
            )}
            {isActivating ? `Activate ${impact.agent_id}` : `Deactivate ${impact.agent_id}`}
          </DialogTitle>
          <DialogDescription>
            {impact.agent_name} · Category {impact.affected_category_name} ({impact.affected_category_id})
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-1 text-xs">
          <div className="rounded-lg border border-border bg-muted/40 p-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Affected Category</span>
              <span className="font-semibold text-foreground">
                {impact.affected_category_name} ({impact.affected_category_id})
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Affected Registered Organizations</span>
              <span className="font-mono font-semibold text-foreground">
                {impact.affected_organizations_count}
              </span>
            </div>
            <p className="text-muted-foreground pt-1 border-t border-border/60">{impact.behavior_notice}</p>
          </div>

          {isActivating ? (
            <div className="space-y-1.5">
              <p className="font-semibold text-foreground">Pre-Activation Verification Checklist</p>
              <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
                {impact.pre_activation_validation.checks.map((c) => (
                  <div
                    key={c.key}
                    className={`flex items-start gap-2 rounded-md border px-2.5 py-1.5 ${
                      c.passed
                        ? "border-emerald-500/20 bg-emerald-500/5"
                        : "border-destructive/30 bg-destructive/10"
                    }`}
                  >
                    {c.passed ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <AlertCircle className="h-3.5 w-3.5 text-destructive shrink-0 mt-0.5" />
                    )}
                    <div>
                      <p className="font-medium text-foreground">{c.label}</p>
                      <p className="text-muted-foreground">{c.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {!blocked ? (
            <div className="space-y-1.5">
              <label className="font-semibold text-foreground block">Mandatory Audit Reason *</label>
              <Textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="State administrative reason for this lifecycle change..."
                rows={3}
                className="text-xs"
              />
            </div>
          ) : (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-destructive font-medium">
              Activation is blocked until all pre-activation checks pass. Incomplete agents cannot be falsely
              marked operational.
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Close
          </Button>
          {!blocked ? (
            <Button
              variant={isActivating ? "default" : "destructive"}
              disabled={busy || !reason.trim()}
              onClick={handleConfirm}
            >
              {busy
                ? "Updating..."
                : isActivating
                ? "Confirm Activation"
                : "Confirm Deactivation"}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

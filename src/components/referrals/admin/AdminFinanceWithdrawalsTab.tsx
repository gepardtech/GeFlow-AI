import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Wallet, RefreshCw, AlertTriangle, CheckCircle2, Send } from "lucide-react";
import { formatDateTime, formatMoney, statusToneClass } from "./AdminReferralTypes";

interface Props {
  section: "wallets" | "withdrawals" | "providers";
  wallets: any[];
  ledger: any[];
  withdrawals: any[];
  payoutRecords: any[];
  providers: any[];
  onReconcileAll: () => Promise<any>;
  onManualAdjust: (payload: { userId: string; amount: number; direction: "credit" | "debit"; reason: string }) => Promise<void>;
  onReviewWithdrawal: (
    withdrawalId: string,
    action: string,
    extra?: { rejectionReason?: string; payoutReference?: string; provider?: string }
  ) => Promise<any>;
}

export const AdminFinanceWithdrawalsTab: React.FC<Props> = ({
  section,
  wallets,
  ledger,
  withdrawals,
  payoutRecords,
  providers,
  onReconcileAll,
  onManualAdjust,
  onReviewWithdrawal,
}) => {
  const [reconSummary, setReconSummary] = useState<any>(null);
  const [adjUserId, setAdjUserId] = useState("");
  const [adjAmount, setAdjAmount] = useState("");
  const [adjDirection, setAdjDirection] = useState<"credit" | "debit">("credit");
  const [adjReason, setAdjReason] = useState("");

  const [wdFilter, setWdFilter] = useState("all");
  const [selectedWdId, setSelectedWdId] = useState<string | null>(null);
  const [payoutRefInput, setPayoutRefInput] = useState("");
  const [rejectReasonInput, setRejectReasonInput] = useState("");

  if (section === "wallets") {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-5 rounded-2xl border border-border bg-card space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-foreground">
                <Wallet className="w-4 h-4 text-primary" /> Double-Entry Ledger Audit
              </div>
              <Button
                size="sm"
                onClick={async () => {
                  const res = await onReconcileAll();
                  setReconSummary(res);
                }}
                className="h-8 text-xs gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Reconcile All Wallets
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Verifies exact integer-cent parity between all 5 wallet buckets (Pending, Available, Reserved, Withdrawn, Reversed) and immutable ledger entries. Isolated from Customer Udhar credits.
            </p>
            {reconSummary && (
              <div className="p-3 rounded-xl bg-muted/50 border border-border text-xs font-mono">
                Checked {reconSummary.totalWallets} wallets · {reconSummary.healthyWallets} healthy ·{" "}
                {reconSummary.unhealthyWallets} discrepancies
              </div>
            )}
          </div>

          <div className="p-5 rounded-2xl border border-border bg-card space-y-3">
            <div className="text-sm font-bold text-foreground">Manual Wallet Adjustment (Audited Ledger)</div>
            <div className="grid grid-cols-3 gap-2">
              <Input
                value={adjUserId}
                onChange={(e) => setAdjUserId(e.target.value)}
                placeholder="User ID"
                className="h-9 text-xs font-mono"
              />
              <Input
                type="number"
                step="0.01"
                value={adjAmount}
                onChange={(e) => setAdjAmount(e.target.value)}
                placeholder="Amount USD"
                className="h-9 text-xs font-mono"
              />
              <select
                value={adjDirection}
                onChange={(e) => setAdjDirection(e.target.value as "credit" | "debit")}
                className="h-9 px-2 rounded-lg border border-border bg-background text-xs font-semibold"
              >
                <option value="credit">Credit (+)</option>
                <option value="debit">Debit (−)</option>
              </select>
            </div>
            <div className="flex gap-2">
              <Input
                value={adjReason}
                onChange={(e) => setAdjReason(e.target.value)}
                placeholder="Mandatory audit reason (min 5 chars)..."
                className="h-9 text-xs flex-1"
              />
              <Button
                size="sm"
                disabled={!adjUserId.trim() || !adjAmount || adjReason.trim().length < 5}
                onClick={async () => {
                  await onManualAdjust({
                    userId: adjUserId.trim(),
                    amount: Number(adjAmount),
                    direction: adjDirection,
                    reason: adjReason.trim(),
                  });
                  setAdjAmount("");
                  setAdjReason("");
                }}
                className="h-9 px-4 text-xs whitespace-nowrap shrink-0"
              >
                Post Entry
              </Button>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-card overflow-hidden">
          <div className="px-4 py-3 border-b border-border text-xs font-bold text-foreground">
            Referral Commission Wallets ({wallets.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/50 border-b border-border text-[11px] font-semibold uppercase text-muted-foreground">
                <tr>
                  <th className="py-2.5 px-4">User</th>
                  <th className="py-2.5 px-4">Available</th>
                  <th className="py-2.5 px-4">Pending Hold</th>
                  <th className="py-2.5 px-4">Reserved</th>
                  <th className="py-2.5 px-4">Withdrawn</th>
                  <th className="py-2.5 px-4">Reversed</th>
                  <th className="py-2.5 px-4">Integrity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border font-mono tabular-nums">
                {wallets.map((w) => (
                  <tr key={w.id}>
                    <td className="py-2.5 px-4">
                      <div className="font-sans font-semibold text-foreground">{w.profile?.fullName || w.profile?.email || w.userId}</div>
                      <div className="text-[11px] text-muted-foreground">{w.userId}</div>
                    </td>
                    <td className="py-2.5 px-4 font-bold text-emerald-600 dark:text-emerald-400">{formatMoney(w.availableBalance)}</td>
                    <td className="py-2.5 px-4">{formatMoney(w.pendingBalance)}</td>
                    <td className="py-2.5 px-4">{formatMoney(w.reservedBalance)}</td>
                    <td className="py-2.5 px-4">{formatMoney(w.withdrawnBalance)}</td>
                    <td className="py-2.5 px-4 text-rose-600 dark:text-rose-400">{formatMoney(w.reversedBalance)}</td>
                    <td className="py-2.5 px-4 font-sans">
                      {w.reconciliationHealthy === false ? (
                        <span className="text-rose-600 font-semibold">Variance</span>
                      ) : (
                        <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Balanced ({w.ledgerCount ?? 0} tx)</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-card overflow-hidden">
          <div className="px-4 py-3 border-b border-border text-xs font-bold text-foreground">
            Recent Double-Entry Wallet Ledger ({ledger.length})
          </div>
          <div className="overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/50 border-b border-border text-[11px] font-semibold uppercase text-muted-foreground">
                <tr>
                  <th className="py-2.5 px-4">Timestamp</th>
                  <th className="py-2.5 px-4">User</th>
                  <th className="py-2.5 px-4">Bucket</th>
                  <th className="py-2.5 px-4">Entry</th>
                  <th className="py-2.5 px-4">Description</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {ledger.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2 px-4 font-mono text-[11px] text-muted-foreground whitespace-nowrap">{formatDateTime(l.createdAt)}</td>
                    <td className="py-2 px-4 font-mono text-[11px]">{l.userId}</td>
                    <td className="py-2 px-4 uppercase font-semibold">{l.bucket}</td>
                    <td className={`py-2 px-4 font-mono font-bold tabular-nums ${l.direction === "credit" ? "text-emerald-600" : "text-rose-600"}`}>
                      {l.direction === "credit" ? "+" : "−"}{formatMoney(l.amount)}
                    </td>
                    <td className="py-2 px-4 text-muted-foreground">{l.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  if (section === "withdrawals") {
    const filtered = withdrawals.filter((w) => wdFilter === "all" || w.status === wdFilter);
    return (
      <div className="space-y-4">
        <div className="flex items-center gap-2 flex-wrap">
          {["all", "pending", "under_review", "approved", "processing", "paid", "failed", "rejected", "cancelled"].map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setWdFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                wdFilter === st
                  ? "bg-foreground text-background border-foreground"
                  : "bg-card text-muted-foreground border-border hover:text-foreground"
              }`}
            >
              {st === "all" ? `All (${withdrawals.length})` : st.replace("_", " ").toUpperCase()}
            </button>
          ))}
        </div>

        <div className="rounded-2xl border border-border bg-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/50 border-b border-border text-[11px] font-semibold uppercase text-muted-foreground">
                <tr>
                  <th className="py-3 px-4">Request</th>
                  <th className="py-3 px-4">Amount</th>
                  <th className="py-3 px-4">Destination</th>
                  <th className="py-3 px-4">SLA Target (3 Working Days)</th>
                  <th className="py-3 px-4">AI Screening</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Manage Payout</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-muted-foreground">
                      No withdrawal requests match this status.
                    </td>
                  </tr>
                ) : (
                  filtered.map((w) => (
                    <tr key={w.id}>
                      <td className="py-3 px-4 font-mono">
                        <div className="font-semibold text-foreground">{w.userId}</div>
                        <div className="text-[11px] text-muted-foreground">{w.calendarMonthKey} · {formatDateTime(w.requestDate)}</div>
                      </td>
                      <td className="py-3 px-4 font-mono font-bold text-foreground tabular-nums">{formatMoney(w.amount)}</td>
                      <td className="py-3 px-4 text-[11px] text-muted-foreground max-w-xs truncate">{w.payoutMethodDetails}</td>
                      <td className="py-3 px-4 font-mono text-[11px]">
                        <div>{formatDateTime(w.expectedProcessingDate)}</div>
                        {w.slaBreached && <div className="text-rose-600 font-bold">SLA BREACHED</div>}
                      </td>
                      <td className="py-3 px-4 text-[11px]">
                        <div>Risk {w.aiRiskScore ?? 0}/100</div>
                        <div className="text-muted-foreground max-w-[180px] truncate">{w.aiScreeningSummary}</div>
                      </td>
                      <td className="py-3 px-4">
                        <span className={`inline-flex px-2 py-0.5 rounded text-[11px] font-semibold border ${statusToneClass(w.status)}`}>
                          {w.status}
                        </span>
                        {w.payoutReference && <div className="text-[10px] font-mono text-muted-foreground mt-0.5">Ref: {w.payoutReference}</div>}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5 flex-wrap justify-end">
                          {w.status === "pending" && (
                            <Button size="sm" onClick={() => onReviewWithdrawal(w.id, "approve")} className="h-7 px-2.5 text-[11px]">
                              Approve
                            </Button>
                          )}
                          {["pending", "under_review", "approved", "processing"].includes(w.status) && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setSelectedWdId(selectedWdId === w.id ? null : w.id)}
                              className="h-7 px-2.5 text-[11px]"
                            >
                              Settle / Reject
                            </Button>
                          )}
                          {w.status === "approved" && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => onReviewWithdrawal(w.id, "execute_provider_payout")}
                              className="h-7 px-2.5 text-[11px] gap-1"
                            >
                              <Send className="w-3 h-3" /> Auto-Payout
                            </Button>
                          )}
                          {w.status === "failed" && (
                            <Button size="sm" variant="outline" onClick={() => onReviewWithdrawal(w.id, "retry")} className="h-7 px-2.5 text-[11px]">
                              Retry
                            </Button>
                          )}
                        </div>
                        {selectedWdId === w.id && (
                          <div className="mt-2 p-2.5 rounded-xl bg-muted/60 border border-border text-left space-y-2">
                            <div className="flex gap-1.5">
                              <Input
                                value={payoutRefInput}
                                onChange={(e) => setPayoutRefInput(e.target.value)}
                                placeholder="Bank/PayPal transaction ref..."
                                className="h-8 text-xs font-mono"
                              />
                              <Button
                                size="sm"
                                disabled={!payoutRefInput.trim()}
                                onClick={async () => {
                                  await onReviewWithdrawal(w.id, "mark_paid", { payoutReference: payoutRefInput.trim(), provider: "manual" });
                                  setPayoutRefInput("");
                                  setSelectedWdId(null);
                                }}
                                className="h-8 text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap shrink-0"
                              >
                                Mark Paid
                              </Button>
                            </div>
                            <div className="flex gap-1.5">
                              <Input
                                value={rejectReasonInput}
                                onChange={(e) => setRejectReasonInput(e.target.value)}
                                placeholder="Rejection or failure reason..."
                                className="h-8 text-xs"
                              />
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={!rejectReasonInput.trim()}
                                onClick={async () => {
                                  await onReviewWithdrawal(w.id, "reject", { rejectionReason: rejectReasonInput.trim() });
                                  setRejectReasonInput("");
                                  setSelectedWdId(null);
                                }}
                                className="h-8 text-[11px] text-rose-600 border-rose-500/30 whitespace-nowrap shrink-0"
                              >
                                Reject
                              </Button>
                            </div>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // section === "providers"
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {providers.map((p) => (
          <div key={p.provider} className="p-4 rounded-2xl border border-border bg-card space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-foreground">{p.label}</span>
              {p.configured ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-500" />
              )}
            </div>
            <div className="text-xs font-semibold">
              {p.configured ? "Credentials Ready" : "Not Configured (Honest Safe-Stop)"}
            </div>
            <p className="text-[11px] text-muted-foreground leading-relaxed">{p.reason}</p>
            {p.requiredEnvVars.length > 0 && (
              <div className="text-[10px] font-mono text-muted-foreground pt-1 border-t border-border">
                Env: {p.requiredEnvVars.join(", ")}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="rounded-2xl border border-border bg-card overflow-hidden">
        <div className="px-4 py-3 border-b border-border text-xs font-bold text-foreground">
          Disbursed Payout Settlement Log ({payoutRecords.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-muted/50 border-b border-border text-[11px] font-semibold uppercase text-muted-foreground">
              <tr>
                <th className="py-2.5 px-4">Record ID</th>
                <th className="py-2.5 px-4">User</th>
                <th className="py-2.5 px-4">Provider</th>
                <th className="py-2.5 px-4">Amount</th>
                <th className="py-2.5 px-4">Reference</th>
                <th className="py-2.5 px-4">Settled At</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border font-mono">
              {payoutRecords.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center font-sans text-muted-foreground">
                    No payouts disbursed yet.
                  </td>
                </tr>
              ) : (
                payoutRecords.map((pr) => (
                  <tr key={pr.id}>
                    <td className="py-2.5 px-4">{pr.id}</td>
                    <td className="py-2.5 px-4">{pr.userId}</td>
                    <td className="py-2.5 px-4 uppercase">{pr.provider}</td>
                    <td className="py-2.5 px-4 font-bold">{formatMoney(pr.amount)}</td>
                    <td className="py-2.5 px-4">{pr.payoutReference}</td>
                    <td className="py-2.5 px-4 text-[11px] text-muted-foreground">{formatDateTime(pr.processedAt)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

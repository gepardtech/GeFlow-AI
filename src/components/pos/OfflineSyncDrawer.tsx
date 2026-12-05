import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CloudOff,
  History,
  Lock,
  Printer,
  RefreshCw,
  ShieldAlert,
  Wifi,
  WifiOff,
} from "lucide-react";
import type {
  OfflineStockConflictRecord,
  OfflineSyncAuditEntry,
  OfflineTransactionRecord,
} from "@/lib/offlinePosDb";
import type { OfflineQueueSummary } from "@/lib/offlineSyncEngine";

interface OfflineSyncDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  summary: OfflineQueueSummary;
  transactions: OfflineTransactionRecord[];
  auditLogs: OfflineSyncAuditEntry[];
  conflicts: OfflineStockConflictRecord[];
  canResolveConflicts: boolean;
  formatMoney: (n: number) => string;
  onSyncNow: () => Promise<void>;
  onRetryTransaction: (idempotencyKey: string) => Promise<void>;
  onReprintTransaction: (tx: OfflineTransactionRecord) => void;
  onResolveConflict: (
    conflictId: string,
    resolution: "resolved_accepted" | "resolved_restocked" | "resolved_noted",
    note?: string,
    restockQuantity?: number
  ) => Promise<{ success: boolean; error?: string }>;
}

const TX_STATUS_BADGE: Record<
  OfflineTransactionRecord["status"],
  { label: string; cls: string }
> = {
  pending: {
    label: "Pending Sync",
    cls: "bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30",
  },
  syncing: {
    label: "Syncing",
    cls: "bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/30",
  },
  synced: {
    label: "Synced",
    cls: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30",
  },
  failed: {
    label: "Sync Failed",
    cls: "bg-rose-500/15 text-rose-600 dark:text-rose-300 border-rose-500/30",
  },
  conflict: {
    label: "Rejected / Conflict",
    cls: "bg-rose-600/15 text-rose-700 dark:text-rose-300 border-rose-500/40",
  },
  needs_reauth: {
    label: "Sign In Required",
    cls: "bg-amber-600/15 text-amber-700 dark:text-amber-300 border-amber-500/40",
  },
};

export default function OfflineSyncDrawer({
  open,
  onOpenChange,
  summary,
  transactions,
  auditLogs,
  conflicts,
  canResolveConflicts,
  formatMoney,
  onSyncNow,
  onRetryTransaction,
  onReprintTransaction,
  onResolveConflict,
}: OfflineSyncDrawerProps) {
  const [tab, setTab] = useState<"queue" | "conflicts" | "audit">("queue");
  const [syncingNow, setSyncingNow] = useState(false);
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [restockById, setRestockById] = useState<Record<string, string>>({});
  const [noteById, setNoteById] = useState<Record<string, string>>({});

  const handleSyncAll = async () => {
    setSyncingNow(true);
    try {
      await onSyncNow();
    } finally {
      setSyncingNow(false);
    }
  };

  const unresolvedConflicts = conflicts.filter((c) => c.status === "unresolved");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100vw-1rem)] sm:w-full max-w-3xl max-h-[92dvh] p-0 gap-0 overflow-hidden rounded-2xl border-border bg-card flex flex-col min-w-0">
        <div className="p-4 sm:p-6 flex-1 min-h-0 flex flex-col gap-3 sm:gap-4 overflow-hidden">
          <DialogHeader className="flex-shrink-0">
            <div className="flex items-center justify-between gap-3 flex-wrap pr-8">
              <div className="flex items-center gap-3">
                <div
                  className={`h-10 w-10 rounded-xl flex items-center justify-center border ${
                    summary.indicator === "online"
                      ? "bg-emerald-500/15 text-emerald-500 border-emerald-500/25"
                      : summary.indicator === "syncing"
                        ? "bg-sky-500/15 text-sky-500 border-sky-500/25"
                        : summary.indicator === "offline"
                          ? "bg-amber-500/15 text-amber-500 border-amber-500/25"
                          : "bg-rose-500/15 text-rose-500 border-rose-500/25"
                  }`}
                >
                  {summary.indicator === "online" ? (
                    <Wifi className="h-5 w-5" />
                  ) : summary.indicator === "syncing" ? (
                    <RefreshCw className="h-5 w-5 animate-spin" />
                  ) : summary.indicator === "needs_reauth" ? (
                    <Lock className="h-5 w-5" />
                  ) : summary.indicator === "sync_failed" ? (
                    <CloudOff className="h-5 w-5" />
                  ) : (
                    <WifiOff className="h-5 w-5" />
                  )}
                </div>
                <div>
                  <DialogTitle className="text-base sm:text-lg font-extrabold text-foreground">
                    Offline POS Queue & Synchronization
                  </DialogTitle>
                  <p className="text-xs text-muted-foreground">
                    {summary.indicator === "online"
                      ? "Connected to server — completed offline sales sync automatically in order."
                      : summary.indicator === "syncing"
                        ? "Synchronizing persisted transactions to server..."
                        : summary.indicator === "needs_reauth"
                          ? "Session expired while offline. Sign in again to resume sync without data loss."
                          : summary.indicator === "sync_failed"
                            ? summary.lastError || "Some queued transactions need attention or retry."
                            : "Offline Mode Active — Cash sales & receipts are safely stored in local IndexedDB."}
                  </p>
                </div>
              </div>

              <Button
                type="button"
                size="sm"
                onClick={handleSyncAll}
                disabled={syncingNow || !summary.isOnline || summary.pendingCount + summary.failedCount + summary.needsReauthCount === 0}
                className="rounded-xl gap-1.5 font-bold cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingNow || summary.isSyncing ? "animate-spin" : ""}`} />
                Sync Now
              </Button>
            </div>
          </DialogHeader>

          {/* Supported vs Online-Only Clear Guide */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px] flex-shrink-0">
            <div className="p-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-800 dark:text-emerald-200">
              <div className="font-bold flex items-center gap-1.5 mb-1">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                Works 100% Offline
              </div>
              <p className="opacity-90 leading-relaxed">
                Cached product search, barcode scanning, cart edits, discounts, cached tax calculations, Cash sales, receipt printing, and local history.
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-800 dark:text-amber-200">
              <div className="font-bold flex items-center gap-1.5 mb-1">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                Requires Online Connection
              </div>
              <p className="opacity-90 leading-relaxed">
                Live Card terminals, Digital Wallets, Bank Transfers, Store Credit Deposit deductions, Udhar credit limit verification, and Split Pay.
              </p>
            </div>
          </div>

          {/* Summary Pills */}
          <div className="flex flex-wrap items-center gap-2 text-xs flex-shrink-0">
            <button
              type="button"
              onClick={() => setTab("queue")}
              className={`px-3 py-1.5 rounded-xl font-bold border transition cursor-pointer ${
                tab === "queue"
                  ? "bg-foreground text-background border-foreground"
                  : "bg-muted/50 text-muted-foreground border-border hover:text-foreground"
              }`}
            >
              Transactions ({transactions.length})
            </button>
            <button
              type="button"
              onClick={() => setTab("conflicts")}
              className={`px-3 py-1.5 rounded-xl font-bold border transition cursor-pointer inline-flex items-center gap-1.5 ${
                tab === "conflicts"
                  ? "bg-foreground text-background border-foreground"
                  : "bg-muted/50 text-muted-foreground border-border hover:text-foreground"
              }`}
            >
              <AlertTriangle className="h-3.5 w-3.5 text-amber-500" />
              Stock Conflicts ({unresolvedConflicts.length}/{conflicts.length})
            </button>
            <button
              type="button"
              onClick={() => setTab("audit")}
              className={`px-3 py-1.5 rounded-xl font-bold border transition cursor-pointer inline-flex items-center gap-1.5 ${
                tab === "audit"
                  ? "bg-foreground text-background border-foreground"
                  : "bg-muted/50 text-muted-foreground border-border hover:text-foreground"
              }`}
            >
              <History className="h-3.5 w-3.5" />
              Audit Log ({auditLogs.length})
            </button>
          </div>

          {/* Tab Body */}
          <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-1">
            {tab === "queue" && (
              <>
                {transactions.length === 0 ? (
                  <div className="py-10 text-center text-xs text-muted-foreground border border-dashed border-border rounded-2xl">
                    No offline transactions stored on this terminal yet.
                  </div>
                ) : (
                  [...transactions].reverse().map((tx) => {
                    const badge = TX_STATUS_BADGE[tx.status] || TX_STATUS_BADGE.pending;
                    return (
                      <div
                        key={tx.idempotencyKey}
                        className="p-3 rounded-xl border border-border bg-muted/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-extrabold text-foreground">
                              {tx.receiptNo}
                            </span>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${badge.cls}`}>
                              {badge.label}
                            </span>
                            {tx.hasStockConflict && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30">
                                Stock Shortage Flagged
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground flex flex-wrap gap-x-3 gap-y-0.5">
                            <span>{new Date(tx.createdAt).toLocaleString()}</span>
                            <span>{tx.items.length} item(s)</span>
                            <span className="font-bold text-foreground">{formatMoney(tx.sale.total)}</span>
                            <span>via {tx.payment.methodName}</span>
                            <span>Cashier: {tx.cashierName}</span>
                          </div>
                          {tx.lastError && (
                            <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                              {tx.lastError}
                            </p>
                          )}
                          {tx.stockConflictSummary && (
                            <p className="text-[11px] text-amber-600 dark:text-amber-300 font-medium">
                              {tx.stockConflictSummary}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => onReprintTransaction(tx)}
                            className="h-8 px-2.5 rounded-lg text-[11px] font-bold gap-1 cursor-pointer"
                          >
                            <Printer className="h-3 w-3" />
                            Receipt
                          </Button>
                          {tx.status !== "synced" && (
                            <Button
                              type="button"
                              size="sm"
                              disabled={!summary.isOnline}
                              onClick={() => onRetryTransaction(tx.idempotencyKey)}
                              className="h-8 px-2.5 rounded-lg text-[11px] font-bold gap-1 cursor-pointer"
                            >
                              <RefreshCw className="h-3 w-3" />
                              Retry
                            </Button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </>
            )}

            {tab === "conflicts" && (
              <>
                {conflicts.length === 0 ? (
                  <div className="py-10 text-center text-xs text-muted-foreground border border-dashed border-border rounded-2xl">
                    No multi-device inventory conflicts recorded.
                  </div>
                ) : (
                  conflicts.map((c) => (
                    <div
                      key={c.id}
                      className="p-3.5 rounded-xl border border-border bg-muted/25 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div>
                          <div className="font-bold text-xs text-foreground">
                            {c.productName} &bull; Receipt {c.receiptNo}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            Sold {c.requestedUnits} unit(s) offline · Server had {c.availableBefore} · Shortage:{" "}
                            <span className="font-bold text-rose-500">{c.shortageUnits}</span> · Cashier: {c.cashierName}
                          </div>
                        </div>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                            c.status === "unresolved"
                              ? "bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30"
                              : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300 border-emerald-500/30"
                          }`}
                        >
                          {c.status === "unresolved" ? "Needs Review" : c.status.replace("resolved_", "Resolved: ")}
                        </span>
                      </div>

                      {c.status === "unresolved" ? (
                        canResolveConflicts ? (
                          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
                            <input
                              type="number"
                              min="0"
                              placeholder={`Restock qty (e.g. ${c.shortageUnits})`}
                              value={restockById[c.id] ?? ""}
                              onChange={(e) =>
                                setRestockById((prev) => ({ ...prev, [c.id]: e.target.value }))
                              }
                              className="h-8 px-2.5 rounded-lg bg-background border border-border text-xs w-full sm:w-40"
                            />
                            <input
                              type="text"
                              placeholder="Resolution note..."
                              value={noteById[c.id] ?? ""}
                              onChange={(e) =>
                                setNoteById((prev) => ({ ...prev, [c.id]: e.target.value }))
                              }
                              className="h-8 px-2.5 rounded-lg bg-background border border-border text-xs flex-1"
                            />
                            <Button
                              type="button"
                              size="sm"
                              disabled={resolvingId === c.id || !summary.isOnline}
                              onClick={async () => {
                                setResolvingId(c.id);
                                const qty = Number(restockById[c.id] || 0);
                                try {
                                  await onResolveConflict(
                                    c.id,
                                    qty > 0 ? "resolved_restocked" : "resolved_accepted",
                                    noteById[c.id] || "",
                                    qty
                                  );
                                } finally {
                                  setResolvingId(null);
                                }
                              }}
                              className="h-8 px-3 rounded-lg text-[11px] font-bold cursor-pointer"
                            >
                              {Number(restockById[c.id] || 0) > 0 ? "Restock & Resolve" : "Accept & Resolve"}
                            </Button>
                          </div>
                        ) : (
                          <p className="text-[11px] text-muted-foreground">
                            Original sale was preserved. An owner or manager must reconcile this stock shortage.
                          </p>
                        )
                      ) : (
                        c.resolutionNote && (
                          <p className="text-[11px] text-muted-foreground">
                            Note: {c.resolutionNote}
                          </p>
                        )
                      )}
                    </div>
                  ))
                )}
              </>
            )}

            {tab === "audit" && (
              <>
                {auditLogs.length === 0 ? (
                  <div className="py-10 text-center text-xs text-muted-foreground border border-dashed border-border rounded-2xl">
                    No sync events recorded yet.
                  </div>
                ) : (
                  auditLogs.map((log) => (
                    <div
                      key={log.id}
                      className="p-2.5 rounded-xl border border-border/70 bg-muted/20 flex items-start gap-2.5 text-xs"
                    >
                      <Clock className="h-3.5 w-3.5 mt-0.5 text-muted-foreground shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-foreground">{log.message}</div>
                        <div className="text-[10px] text-muted-foreground mt-0.5">
                          {new Date(log.timestamp).toLocaleString()} &bull; {log.eventType}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

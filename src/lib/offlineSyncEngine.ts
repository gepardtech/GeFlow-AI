/**
 * GeFlow AI — Offline-First POS Connectivity Monitor & FIFO Background Sync Engine
 *
 * Responsibilities:
 * - Automatic offline/online detection combining browser events + lightweight reachability probes
 * - Sequential chronological FIFO synchronization of persisted IndexedDB transactions
 * - Exact-once idempotency key transmission & session-expiration pause/resume (`needs_reauth`)
 * - Exponential backoff retry scheduling with crash/refresh mid-sync recovery
 * - Clear classification of offline-supported vs online-only POS operations
 */

import { supabase } from "@/integrations/supabase/client";
import {
  OfflineBusinessConfigSnapshot,
  OfflineCatalogSnapshot,
  OfflineStockConflictRecord,
  OfflineSyncAuditEntry,
  OfflineTransactionRecord,
  appendOfflineSyncAuditLog,
  applyLocalStockDeductionsToSnapshot,
  enqueueOfflineTransaction,
  generateUuidV4,
  getOfflineBusinessConfig,
  getOfflineCatalogSnapshot,
  getOfflineTransactionByKey,
  listOfflineStockConflicts,
  listOfflineSyncAuditLogs,
  listOfflineTransactions,
  pruneOldConfirmedSyncedTransactions,
  recoverInterruptedSyncingTransactions,
  saveOfflineBusinessConfig,
  saveOfflineCatalogSnapshot,
  saveOfflineStockConflict,
  updateOfflineTransaction,
} from "./offlinePosDb";

export type SyncIndicatorState =
  | "online"
  | "offline"
  | "syncing"
  | "sync_failed"
  | "needs_reauth";

export interface OfflineQueueSummary {
  indicator: SyncIndicatorState;
  isOnline: boolean;
  isOffline: boolean;
  isSyncing: boolean;
  isSyncFailed: boolean;
  needsReauth: boolean;
  pendingCount: number;
  syncingCount: number;
  failedCount: number;
  conflictCount: number;
  needsReauthCount: number;
  syncedCount: number;
  unresolvedStockConflictsCount: number;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface OfflineSyncEngineOptions {
  fetchFn?: typeof fetch;
  getAccessToken?: () => Promise<string | null>;
  healthCheckUrl?: string;
  syncEndpointUrl?: string;
  conflictEndpointUrl?: string;
  requestTimeoutMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  probeIntervalMs?: number;
}

export interface PaymentOfflineSupportResult {
  supportedOffline: boolean;
  reason?: string;
  methodLabel?: string;
}

export function isNetworkUnreachableError(err: any): boolean {
  if (!err) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  const name = String(err?.name || "").toLowerCase();
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    name === "aborterror" ||
    name === "typeerror" ||
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("network request failed") ||
    msg.includes("load failed") ||
    msg.includes("err_internet_disconnected") ||
    msg.includes("timeout") ||
    msg.includes("aborted") ||
    msg.includes("econnrefused") ||
    msg.includes("fetch")
  );
}

/**
 * Explicitly classify which POS payment workflows operate offline vs require live online verification.
 */
export function evaluatePaymentOfflineSupport(params: {
  payMethod: string;
  methodType?: string;
  isSplitPayment: boolean;
  splitMethod1?: string;
  splitMethod2?: string;
  paymentMethods?: Array<{ id: string; type: string; name?: string }>;
}): PaymentOfflineSupportResult {
  if (params.isSplitPayment) {
    return {
      supportedOffline: false,
      methodLabel: "Split / Multi-Tender",
      reason:
        "Split payments or Store Credit / Card combinations require live online verification. Use Cash payment while offline.",
    };
  }

  const methodId = String(params.payMethod || "").toLowerCase().trim();
  const found = params.paymentMethods?.find((m) => String(m.id).toLowerCase() === methodId);
  const methodType = String(params.methodType || found?.type || "").toLowerCase().trim();
  const label = found?.name || params.payMethod || "Selected payment method";

  if (methodId === "cash" || methodType === "cash") {
    return { supportedOffline: true, methodLabel: label };
  }

  if (methodId === "credit_deposit" || methodId === "credit_udhar" || methodId === "credit" || methodType === "credit") {
    return {
      supportedOffline: false,
      methodLabel: label,
      reason:
        "Store Credit Deposits and Udhar balances require live server account verification and cannot be processed offline. Switch to Cash.",
    };
  }

  if (methodType === "card" || methodType === "wallet" || methodType === "digital" || methodType === "bank") {
    return {
      supportedOffline: false,
      methodLabel: label,
      reason: `${label} requires online payment gateway/transfer verification. Switch to Cash to complete this sale offline.`,
    };
  }

  return {
    supportedOffline: false,
    methodLabel: label,
    reason: `${label} requires online verification. Switch to Cash while offline.`,
  };
}

export function computeExponentialBackoffMs(
  retryCount: number,
  baseMs = 2000,
  maxMs = 60000
): number {
  const exp = Math.max(0, retryCount - 1);
  const raw = Math.min(maxMs, baseMs * Math.pow(2, exp));
  const jitter = Math.round(raw * 0.1 * Math.random());
  return Math.min(maxMs, raw + jitter);
}

const SYNC_LOCK_TTL_MS = 25000;

export class OfflinePosSyncEngine {
  private fetchFn: typeof fetch;
  private getAccessToken: () => Promise<string | null>;
  private healthCheckUrl: string;
  private syncEndpointUrl: string;
  private conflictEndpointUrl: string;
  private requestTimeoutMs: number;
  private baseBackoffMs: number;
  private maxBackoffMs: number;
  private probeIntervalMs: number;

  private listeners = new Set<() => void>();
  private inFlightSyncs = new Map<string, Promise<{ synced: number; failed: number; pausedForReauth: boolean }>>();
  private retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private browserListenersAttached = false;
  private probeTimer: ReturnType<typeof setInterval> | null = null;
  private activeScope: { businessId: string; userId: string } | null = null;
  private serverReachable: boolean = typeof navigator !== "undefined" ? navigator.onLine : true;
  private lastSyncedAt: string | null = null;
  private lastSyncError: string | null = null;
  private lastConnectivityState: boolean = typeof navigator !== "undefined" ? navigator.onLine : true;
  private tabId = `tab_${Math.random().toString(36).slice(2, 10)}`;

  constructor(options: OfflineSyncEngineOptions = {}) {
    this.fetchFn =
      options.fetchFn ||
      (typeof window !== "undefined" && typeof window.fetch === "function"
        ? window.fetch.bind(window)
        : fetch);
    this.getAccessToken =
      options.getAccessToken ||
      (async () => {
        try {
          if (typeof supabase?.auth?.getSession === "function") {
            const { data } = await supabase.auth.getSession();
            const session = data?.session;
            const expiresAtMs = session?.expires_at ? Number(session.expires_at) * 1000 : 0;
            const isExpiringSoon = Boolean(expiresAtMs && expiresAtMs - Date.now() < 60_000);
            if (session?.access_token && !isExpiringSoon) {
              return session.access_token;
            }
          }
          if (this.isNavigatorOnline() && typeof supabase?.auth?.refreshSession === "function") {
            const { data: refreshed } = await supabase.auth.refreshSession();
            if (refreshed?.session?.access_token) {
              return refreshed.session.access_token;
            }
          }
          if (typeof supabase?.auth?.getSession === "function") {
            const { data } = await supabase.auth.getSession();
            return data?.session?.access_token || null;
          }
          return null;
        } catch {
          return null;
        }
      });
    this.healthCheckUrl = options.healthCheckUrl || "/api/health";
    this.syncEndpointUrl = options.syncEndpointUrl || "/api/pos/offline-sync";
    this.conflictEndpointUrl = options.conflictEndpointUrl || "/api/pos/offline-conflicts";
    this.requestTimeoutMs = options.requestTimeoutMs ?? 12000;
    this.baseBackoffMs = options.baseBackoffMs ?? 2000;
    this.maxBackoffMs = options.maxBackoffMs ?? 60000;
    this.probeIntervalMs = options.probeIntervalMs ?? 20000;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitChange(): void {
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch (e) {
        console.warn("OfflinePosSyncEngine listener error:", e);
      }
    });
  }

  public isNavigatorOnline(): boolean {
    if (typeof navigator === "undefined") return true;
    return navigator.onLine !== false;
  }

  public isOnlineNow(): boolean {
    return this.isNavigatorOnline() && this.serverReachable;
  }

  public async setActiveScope(businessId: string, userId: string): Promise<void> {
    if (!businessId || !userId) {
      this.activeScope = null;
      return;
    }
    this.activeScope = { businessId, userId };
    this.attachMonitors();
    const recovered = await recoverInterruptedSyncingTransactions(businessId, userId);
    if (recovered > 0) {
      await appendOfflineSyncAuditLog({
        businessId,
        userId,
        eventType: "sync_started",
        message: `Recovered ${recovered} interrupted offline transaction(s) for queued synchronization.`,
      });
    }
    this.emitChange();
    if (this.isOnlineNow()) {
      void this.syncPendingQueue(businessId, userId);
    }
  }

  private onOnlineHandler = () => {
    void this.handleConnectivityTransition(true);
  };

  private onOfflineHandler = () => {
    void this.handleConnectivityTransition(false);
  };

  private onVisibilityHandler = () => {
    if (typeof document !== "undefined" && document.visibilityState === "visible") {
      void this.checkReachabilityAndSync();
    }
  };

  public attachMonitors(): void {
    if (this.browserListenersAttached || typeof window === "undefined") return;
    this.browserListenersAttached = true;
    window.addEventListener("online", this.onOnlineHandler);
    window.addEventListener("offline", this.onOfflineHandler);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.onVisibilityHandler);
    }
    if (!this.probeTimer && this.probeIntervalMs > 0) {
      this.probeTimer = setInterval(() => {
        void this.checkReachabilityAndSync();
      }, this.probeIntervalMs);
      if (typeof (this.probeTimer as any).unref === "function") {
        (this.probeTimer as any).unref();
      }
    }
  }

  public dispose(): void {
    if (this.browserListenersAttached && typeof window !== "undefined") {
      window.removeEventListener("online", this.onOnlineHandler);
      window.removeEventListener("offline", this.onOfflineHandler);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", this.onVisibilityHandler);
      }
      this.browserListenersAttached = false;
    }
    if (this.probeTimer) {
      clearInterval(this.probeTimer);
      this.probeTimer = null;
    }
    this.retryTimers.forEach((t) => clearTimeout(t));
    this.retryTimers.clear();
  }

  public async handleConnectivityTransition(isNavigatorUp: boolean): Promise<void> {
    if (!isNavigatorUp) {
      this.serverReachable = false;
      if (this.lastConnectivityState !== false) {
        this.lastConnectivityState = false;
        if (this.activeScope) {
          await appendOfflineSyncAuditLog({
            businessId: this.activeScope.businessId,
            userId: this.activeScope.userId,
            eventType: "connectivity_changed",
            message: "Network disconnected — POS automatically switched to Offline Mode.",
          });
        }
      }
      this.emitChange();
      return;
    }

    await this.checkReachabilityAndSync();
  }

  public async checkReachabilityAndSync(): Promise<boolean> {
    if (!this.isNavigatorOnline()) {
      if (this.serverReachable) {
        this.serverReachable = false;
        this.emitChange();
      }
      return false;
    }

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeout = setTimeout(() => controller?.abort(), Math.min(4500, this.requestTimeoutMs));
    try {
      const res = await this.fetchFn(this.healthCheckUrl, {
        method: "GET",
        cache: "no-store",
        signal: controller?.signal,
      });
      const ok = res.ok;
      const wasDown = !this.lastConnectivityState;
      this.serverReachable = ok;
      this.lastConnectivityState = ok;

      if (ok && wasDown && this.activeScope) {
        await appendOfflineSyncAuditLog({
          businessId: this.activeScope.businessId,
          userId: this.activeScope.userId,
          eventType: "connectivity_changed",
          message: "Connectivity restored — starting automatic background synchronization.",
        });
      }
      this.emitChange();
      if (ok && this.activeScope) {
        await this.syncPendingQueue(this.activeScope.businessId, this.activeScope.userId);
      }
      return ok;
    } catch {
      const wasUp = this.lastConnectivityState;
      this.serverReachable = false;
      this.lastConnectivityState = false;
      if (wasUp && this.activeScope) {
        await appendOfflineSyncAuditLog({
          businessId: this.activeScope.businessId,
          userId: this.activeScope.userId,
          eventType: "connectivity_changed",
          message: "Server unreachable — POS switched to Offline Mode cleanly.",
        });
      }
      this.emitChange();
      return false;
    } finally {
      clearTimeout(timeout);
    }
  }

  public async queueSaleOffline(params: {
    businessId: string;
    branchId?: string;
    ownerUserId: string;
    cashierUserId: string;
    cashierName: string;
    staffRole?: string;
    receiptNo: string;
    transactionId?: string;
    idempotencyKey?: string;
    sale: OfflineTransactionRecord["sale"];
    items: OfflineTransactionRecord["items"];
    variantDeductions?: OfflineTransactionRecord["variantDeductions"];
    heldOrderId?: string | null;
    payment: OfflineTransactionRecord["payment"];
    reasonNote?: string;
  }): Promise<OfflineTransactionRecord> {
    const txId = params.transactionId || generateUuidV4();
    const idempotencyKey = params.idempotencyKey || `pos_off_${txId}`;
    const createdAt = new Date().toISOString();

    const record = await enqueueOfflineTransaction({
      idempotencyKey,
      transactionId: txId,
      receiptNo: params.receiptNo,
      businessId: params.businessId,
      branchId: params.branchId || params.businessId,
      ownerUserId: params.ownerUserId,
      cashierUserId: params.cashierUserId,
      cashierName: params.cashierName || "Cashier",
      staffRole: params.staffRole || "cashier",
      createdAt,
      sale: {
        ...params.sale,
        id: txId,
      },
      items: params.items,
      variantDeductions: params.variantDeductions || [],
      heldOrderId: params.heldOrderId || null,
      payment: params.payment,
    });

    await applyLocalStockDeductionsToSnapshot({
      userId: params.cashierUserId,
      businessId: params.businessId,
      deductions: params.items.map((item) => ({
        productId: item.product_id || "",
        baseUnitsDeducted: Number(item.deductionUnits ?? item.quantity) || 0,
        variantId: item.variant_id || null,
        variantQty: item.variant_id ? Number(item.quantity) || 0 : 0,
      })),
    });

    await appendOfflineSyncAuditLog({
      businessId: params.businessId,
      userId: params.cashierUserId,
      eventType: "queued_offline",
      transactionId: txId,
      idempotencyKey,
      message:
        params.reasonNote ||
        `Offline sale ${params.receiptNo} (${params.items.length} item(s), ${params.sale.total}) stored locally in IndexedDB.`,
    });

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("geflow:sales-updated", { detail: { businessId: params.businessId, offline: true } }));
      window.dispatchEvent(new CustomEvent("geflow:products-updated", { detail: { businessId: params.businessId, offline: true } }));
      window.dispatchEvent(new CustomEvent("geflow:stock-updated", { detail: { businessId: params.businessId, offline: true } }));
    }

    this.emitChange();
    return record;
  }

  private tryAcquireCrossTabLock(businessId: string): boolean {
    if (typeof localStorage === "undefined") return true;
    const key = `geflow_offline_sync_lock_${businessId}`;
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.owner !== this.tabId && Date.now() - Number(parsed?.ts || 0) < SYNC_LOCK_TTL_MS) {
          return false;
        }
      }
      localStorage.setItem(key, JSON.stringify({ owner: this.tabId, ts: Date.now() }));
      return true;
    } catch {
      return true;
    }
  }

  private releaseCrossTabLock(businessId: string): void {
    if (typeof localStorage === "undefined") return;
    const key = `geflow_offline_sync_lock_${businessId}`;
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.owner === this.tabId) {
          localStorage.removeItem(key);
        }
      }
    } catch {
      /* ignore */
    }
  }

  private scheduleRetry(businessId: string, userId: string, delayMs: number): void {
    const scopeKey = `${businessId}::${userId}`;
    const existing = this.retryTimers.get(scopeKey);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.retryTimers.delete(scopeKey);
      if (this.isNavigatorOnline()) {
        void this.checkReachabilityAndSync();
      }
    }, delayMs);
    if (typeof (timer as any).unref === "function") {
      (timer as any).unref();
    }
    this.retryTimers.set(scopeKey, timer);
  }

  public async syncPendingQueue(
    businessId: string,
    userId: string,
    options: { forceRetryFailed?: boolean; targetIdempotencyKey?: string } = {}
  ): Promise<{ synced: number; failed: number; pausedForReauth: boolean }> {
    if (!businessId || !userId) {
      return { synced: 0, failed: 0, pausedForReauth: false };
    }

    const scopeKey = `${businessId}::${userId}`;
    const existingRun = this.inFlightSyncs.get(scopeKey);
    if (existingRun) {
      return existingRun;
    }

    const runner = (async () => {
      if (!this.isNavigatorOnline()) {
        return { synced: 0, failed: 0, pausedForReauth: false };
      }

      if (!this.tryAcquireCrossTabLock(businessId)) {
        return { synced: 0, failed: 0, pausedForReauth: false };
      }

      let synced = 0;
      let failed = 0;
      let pausedForReauth = false;

      try {
        await recoverInterruptedSyncingTransactions(businessId, userId);

        const allTx = await listOfflineTransactions(businessId, userId);
        const nowMs = Date.now();
        const eligible = allTx.filter((t) => {
          if (options.targetIdempotencyKey && t.idempotencyKey !== options.targetIdempotencyKey) {
            return false;
          }
          if (t.serverConfirmed || t.status === "synced" || t.status === "conflict") {
            return false;
          }
          if (t.status === "failed" && !options.forceRetryFailed && t.nextRetryAt && t.nextRetryAt > nowMs) {
            return false;
          }
          return true;
        });

        if (eligible.length === 0) {
          return { synced: 0, failed: 0, pausedForReauth: false };
        }

        const accessToken = await this.getAccessToken();
        if (!accessToken) {
          pausedForReauth = true;
          for (const tx of eligible) {
            await updateOfflineTransaction(tx.idempotencyKey, {
              status: "needs_reauth",
              lastError: "Session expired while offline. Sign in again to resume sync automatically.",
            });
          }
          await appendOfflineSyncAuditLog({
            businessId,
            userId,
            eventType: "sync_paused_reauth",
            message: `Paused sync for ${eligible.length} pending transaction(s) until user re-authenticates.`,
          });
          this.lastSyncError = "Authentication required to sync pending offline transactions.";
          this.emitChange();
          return { synced: 0, failed: 0, pausedForReauth: true };
        }

        this.lastSyncError = null;
        this.emitChange();

        for (const tx of eligible) {
          if (!this.isNavigatorOnline()) break;

          await updateOfflineTransaction(tx.idempotencyKey, {
            status: "syncing",
            lastAttemptAt: new Date().toISOString(),
          });
          this.emitChange();

          const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
          const timeoutId = setTimeout(() => controller?.abort(), this.requestTimeoutMs);

          try {
            const response = await this.fetchFn(this.syncEndpointUrl, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${accessToken}`,
              },
              body: JSON.stringify({
                idempotencyKey: tx.idempotencyKey,
                transactionId: tx.transactionId,
                businessId: tx.businessId,
                branchId: tx.branchId,
                createdAt: tx.createdAt,
                cashierName: tx.cashierName,
                sale: tx.sale,
                items: tx.items,
                variantDeductions: tx.variantDeductions || [],
                heldOrderId: tx.heldOrderId || null,
                payment: tx.payment,
              }),
              signal: controller?.signal,
            });
            clearTimeout(timeoutId);

            let data: any = null;
            try {
              data = await response.json();
            } catch {
              data = null;
            }

            if (response.status === 401) {
              pausedForReauth = true;
              await updateOfflineTransaction(tx.idempotencyKey, {
                status: "needs_reauth",
                serverConfirmed: false,
                lastError: data?.error || "Session expired. Please sign in to resume synchronization.",
              });
              await appendOfflineSyncAuditLog({
                businessId,
                userId,
                eventType: "sync_paused_reauth",
                transactionId: tx.transactionId,
                idempotencyKey: tx.idempotencyKey,
                message: `Paused sync at ${tx.receiptNo}: session expired (401). Pending queue safely preserved.`,
              });
              this.lastSyncError = "Sign in required to resume offline queue sync.";
              this.emitChange();
              break;
            }

            if (response.ok && data?.success) {
              const conflicts = Array.isArray(data.conflicts) ? data.conflicts : [];
              for (const conflict of conflicts) {
                await saveOfflineStockConflict(conflict);
                await appendOfflineSyncAuditLog({
                  businessId,
                  userId,
                  eventType: "stock_conflict_detected",
                  transactionId: tx.transactionId,
                  idempotencyKey: tx.idempotencyKey,
                  message: `Stock conflict on ${conflict.productName}: sold ${conflict.requestedUnits}, server had ${conflict.availableBefore} (shortage ${conflict.shortageUnits}). Original sale preserved.`,
                  details: conflict,
                });
              }

              const nowIso = new Date().toISOString();
              this.lastSyncedAt = nowIso;
              this.serverReachable = true;
              this.lastConnectivityState = true;

              await updateOfflineTransaction(tx.idempotencyKey, {
                status: "synced",
                serverConfirmed: true,
                serverSaleId: data.sale?.id || tx.transactionId,
                syncedAt: nowIso,
                lastError: null,
                nextRetryAt: null,
                hasStockConflict: conflicts.length > 0,
                stockConflictSummary:
                  conflicts.length > 0
                    ? conflicts.map((c: any) => `${c.productName}: short ${c.shortageUnits}`).join("; ")
                    : null,
              });

              await appendOfflineSyncAuditLog({
                businessId,
                userId,
                eventType: data.duplicate ? "sync_duplicate_replay" : "sync_succeeded",
                transactionId: tx.transactionId,
                idempotencyKey: tx.idempotencyKey,
                message: data.duplicate
                  ? `Idempotent confirmation received for ${tx.receiptNo} (duplicate replay prevented).`
                  : `Synchronized offline sale ${tx.receiptNo} to server.`,
              });

              if (typeof window !== "undefined") {
                window.dispatchEvent(new CustomEvent("geflow:sales-updated", { detail: { businessId } }));
                window.dispatchEvent(new CustomEvent("geflow:products-updated", { detail: { businessId } }));
                window.dispatchEvent(new CustomEvent("geflow:stock-updated", { detail: { businessId } }));
              }

              synced++;
              this.emitChange();
              continue;
            }

            if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
              const errMsg = data?.error || `Server rejected transaction (${response.status}).`;
              const code = data?.code || `HTTP_${response.status}`;
              await updateOfflineTransaction(tx.idempotencyKey, {
                status: "conflict",
                serverConfirmed: false,
                lastAttemptAt: new Date().toISOString(),
                lastError: errMsg,
                rejectionCode: code,
              });
              await appendOfflineSyncAuditLog({
                businessId,
                userId,
                eventType: "sync_rejected",
                transactionId: tx.transactionId,
                idempotencyKey: tx.idempotencyKey,
                message: `Transaction ${tx.receiptNo} flagged as conflict (${code}): ${errMsg}`,
                details: { status: response.status, code },
              });
              this.lastSyncError = errMsg;
              failed++;
              this.emitChange();
              continue;
            }

            throw new Error(data?.error || `Server error (${response.status})`);
          } catch (reqErr: any) {
            clearTimeout(timeoutId);
            const nextRetryCount = (tx.retryCount || 0) + 1;
            const backoffMs = computeExponentialBackoffMs(
              nextRetryCount,
              this.baseBackoffMs,
              this.maxBackoffMs
            );
            const errMsg = reqErr?.name === "AbortError"
              ? "Server request timed out. Retry scheduled."
              : reqErr?.message || "Network unreachable during sync.";

            if (isNetworkUnreachableError(reqErr)) {
              this.serverReachable = false;
              this.lastConnectivityState = false;
            }

            await updateOfflineTransaction(tx.idempotencyKey, {
              status: "failed",
              serverConfirmed: false,
              retryCount: nextRetryCount,
              nextRetryAt: Date.now() + backoffMs,
              lastAttemptAt: new Date().toISOString(),
              lastError: errMsg,
            });
            await appendOfflineSyncAuditLog({
              businessId,
              userId,
              eventType: "sync_failed_retry",
              transactionId: tx.transactionId,
              idempotencyKey: tx.idempotencyKey,
              message: `Sync failed for ${tx.receiptNo} (attempt ${nextRetryCount}): ${errMsg} Next retry in ${Math.round(
                backoffMs / 1000
              )}s.`,
            });
            this.lastSyncError = errMsg;
            failed++;
            this.scheduleRetry(businessId, userId, backoffMs);
            this.emitChange();
            break;
          }
        }

        if (synced > 0) {
          await pruneOldConfirmedSyncedTransactions(businessId, userId, 100);
        }

        return { synced, failed, pausedForReauth };
      } finally {
        this.releaseCrossTabLock(businessId);
      }
    })();

    this.inFlightSyncs.set(scopeKey, runner);
    try {
      return await runner;
    } finally {
      this.inFlightSyncs.delete(scopeKey);
    }
  }

  public async getSummaryAndDetails(
    businessId: string,
    userId: string
  ): Promise<{
    summary: OfflineQueueSummary;
    transactions: OfflineTransactionRecord[];
    auditLogs: OfflineSyncAuditEntry[];
    conflicts: OfflineStockConflictRecord[];
  }> {
    const [transactions, auditLogs, localConflicts] =
      businessId && userId
        ? await Promise.all([
            listOfflineTransactions(businessId, userId),
            listOfflineSyncAuditLogs(businessId, userId, 80),
            listOfflineStockConflicts(businessId, userId),
          ])
        : [[], [], []];

    const pendingCount = transactions.filter((t) => t.status === "pending").length;
    const syncingCount = transactions.filter((t) => t.status === "syncing").length;
    const failedCount = transactions.filter((t) => t.status === "failed").length;
    const conflictCount = transactions.filter((t) => t.status === "conflict").length;
    const needsReauthCount = transactions.filter((t) => t.status === "needs_reauth").length;
    const syncedCount = transactions.filter((t) => t.status === "synced").length;
    const unresolvedStockConflictsCount = localConflicts.filter((c) => c.status === "unresolved").length;

    const isOnline = this.isOnlineNow();
    let indicator: SyncIndicatorState = isOnline ? "online" : "offline";
    if (syncingCount > 0) {
      indicator = "syncing";
    } else if (needsReauthCount > 0) {
      indicator = "needs_reauth";
    } else if (failedCount > 0 || conflictCount > 0) {
      indicator = "sync_failed";
    } else if (!isOnline) {
      indicator = "offline";
    }

    const latestSynced = transactions
      .filter((t) => t.syncedAt)
      .sort((a, b) => new Date(b.syncedAt!).getTime() - new Date(a.syncedAt!).getTime())[0]?.syncedAt;

    return {
      summary: {
        indicator,
        isOnline,
        isOffline: !isOnline,
        isSyncing: syncingCount > 0,
        isSyncFailed: failedCount > 0 || conflictCount > 0,
        needsReauth: needsReauthCount > 0,
        pendingCount,
        syncingCount,
        failedCount,
        conflictCount,
        needsReauthCount,
        syncedCount,
        unresolvedStockConflictsCount,
        lastSyncedAt: this.lastSyncedAt || latestSynced || null,
        lastError: this.lastSyncError,
      },
      transactions,
      auditLogs,
      conflicts: localConflicts,
    };
  }

  public async resolveStockConflict(params: {
    businessId: string;
    userId: string;
    conflictId: string;
    resolution: "resolved_accepted" | "resolved_restocked" | "resolved_noted";
    note?: string;
    restockQuantity?: number;
  }): Promise<{ success: boolean; error?: string }> {
    const token = await this.getAccessToken();
    if (!token) {
      return { success: false, error: "Sign in required to resolve stock conflicts." };
    }
    try {
      const res = await this.fetchFn(
        `${this.conflictEndpointUrl}/${encodeURIComponent(params.conflictId)}/resolve`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            businessId: params.businessId,
            resolution: params.resolution,
            note: params.note || "",
            restockQuantity: params.restockQuantity || 0,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok || !data?.success) {
        return { success: false, error: data?.error || "Failed to resolve conflict." };
      }

      const existingConflicts = await listOfflineStockConflicts(params.businessId, params.userId);
      const match = existingConflicts.find((c) => c.id === params.conflictId);
      if (match) {
        await saveOfflineStockConflict({
          ...match,
          status: params.resolution,
          resolutionNote: params.note || "",
          resolvedAt: new Date().toISOString(),
        });
      }

      await appendOfflineSyncAuditLog({
        businessId: params.businessId,
        userId: params.userId,
        eventType: "conflict_resolved",
        message: `Resolved stock conflict ${params.conflictId} (${params.resolution}).`,
      });
      this.emitChange();
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err?.message || "Network error resolving conflict." };
    }
  }

  public async saveCatalogSnapshot(params: {
    userId: string;
    businessId: string;
    products: any[];
    variationsMap?: Record<string, any>;
    categories?: any[];
  }): Promise<OfflineCatalogSnapshot> {
    return saveOfflineCatalogSnapshot(params);
  }

  public async loadCatalogSnapshot(
    userId: string,
    businessId: string
  ): Promise<OfflineCatalogSnapshot | null> {
    return getOfflineCatalogSnapshot(userId, businessId);
  }

  public async saveBusinessConfigSnapshot(params: {
    userId: string;
    businessId: string;
    businessMeta: OfflineBusinessConfigSnapshot["businessMeta"];
    posConfig: Record<string, any>;
    paymentMethods: any[];
  }): Promise<OfflineBusinessConfigSnapshot> {
    return saveOfflineBusinessConfig(params);
  }

  public async loadBusinessConfigSnapshot(
    userId: string,
    businessId: string
  ): Promise<OfflineBusinessConfigSnapshot | null> {
    return getOfflineBusinessConfig(userId, businessId);
  }

  public async getTransaction(idempotencyKey: string) {
    return getOfflineTransactionByKey(idempotencyKey);
  }
}

export const offlineSyncEngine = new OfflinePosSyncEngine();
export { generateUuidV4 };

/**
 * GeFlow AI — React Hook for Offline-First POS State & Background Sync
 */

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import {
  OfflineQueueSummary,
  offlineSyncEngine,
} from "@/lib/offlineSyncEngine";
import type {
  OfflineStockConflictRecord,
  OfflineSyncAuditEntry,
  OfflineTransactionRecord,
} from "@/lib/offlinePosDb";

const DEFAULT_SUMMARY: OfflineQueueSummary = {
  indicator: typeof navigator !== "undefined" && navigator.onLine === false ? "offline" : "online",
  isOnline: typeof navigator === "undefined" || navigator.onLine !== false,
  isOffline: typeof navigator !== "undefined" && navigator.onLine === false,
  isSyncing: false,
  isSyncFailed: false,
  needsReauth: false,
  pendingCount: 0,
  syncingCount: 0,
  failedCount: 0,
  conflictCount: 0,
  needsReauthCount: 0,
  syncedCount: 0,
  unresolvedStockConflictsCount: 0,
  lastSyncedAt: null,
  lastError: null,
};

let swRegistered = false;
function ensurePosServiceWorkerRegistered() {
  if (swRegistered || typeof window === "undefined" || typeof navigator === "undefined") return;
  if (!("serviceWorker" in navigator)) return;
  if (typeof import.meta !== "undefined" && (import.meta as any).env?.MODE === "test") return;
  swRegistered = true;
  navigator.serviceWorker
    .register("/pos-sw.js", { scope: "/" })
    .catch((err) => {
      console.debug("POS offline app-shell SW registration notice:", err);
    });
}

export function useOfflinePos(businessId: string, userId: string) {
  const [summary, setSummary] = useState<OfflineQueueSummary>(DEFAULT_SUMMARY);
  const [transactions, setTransactions] = useState<OfflineTransactionRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<OfflineSyncAuditEntry[]>([]);
  const [conflicts, setConflicts] = useState<OfflineStockConflictRecord[]>([]);

  const refreshState = useCallback(async () => {
    const details = await offlineSyncEngine.getSummaryAndDetails(businessId, userId);
    setSummary(details.summary);
    setTransactions(details.transactions);
    setAuditLogs(details.auditLogs);
    setConflicts(details.conflicts);
  }, [businessId, userId]);

  useEffect(() => {
    ensurePosServiceWorkerRegistered();
  }, []);

  useEffect(() => {
    let active = true;
    const init = async () => {
      await offlineSyncEngine.setActiveScope(businessId, userId);
      if (active) {
        await refreshState();
      }
    };
    void init();

    const unsub = offlineSyncEngine.subscribe(() => {
      if (active) {
        void refreshState();
      }
    });

    const authSubResult =
      typeof supabase?.auth?.onAuthStateChange === "function"
        ? supabase.auth.onAuthStateChange((event) => {
            if (
              (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") &&
              businessId &&
              userId
            ) {
              void offlineSyncEngine.syncPendingQueue(businessId, userId);
            }
          })
        : null;

    return () => {
      active = false;
      unsub();
      authSubResult?.data?.subscription?.unsubscribe?.();
    };
  }, [businessId, userId, refreshState]);

  const syncNow = useCallback(async () => {
    if (!businessId || !userId) return { synced: 0, failed: 0, pausedForReauth: false };
    await offlineSyncEngine.checkReachabilityAndSync();
    return offlineSyncEngine.syncPendingQueue(businessId, userId, { forceRetryFailed: true });
  }, [businessId, userId]);

  const retryTransaction = useCallback(
    async (idempotencyKey: string) => {
      if (!businessId || !userId) return { synced: 0, failed: 0, pausedForReauth: false };
      return offlineSyncEngine.syncPendingQueue(businessId, userId, {
        forceRetryFailed: true,
        targetIdempotencyKey: idempotencyKey,
      });
    },
    [businessId, userId]
  );

  const resolveConflict = useCallback(
    async (
      conflictId: string,
      resolution: "resolved_accepted" | "resolved_restocked" | "resolved_noted",
      note?: string,
      restockQuantity?: number
    ) => {
      if (!businessId || !userId) return { success: false, error: "No active session." };
      return offlineSyncEngine.resolveStockConflict({
        businessId,
        userId,
        conflictId,
        resolution,
        note,
        restockQuantity,
      });
    },
    [businessId, userId]
  );

  return {
    summary,
    transactions,
    auditLogs,
    conflicts,
    refreshState,
    syncNow,
    retryTransaction,
    resolveConflict,
  };
}

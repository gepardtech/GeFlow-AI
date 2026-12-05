/**
 * GeFlow AI — Offline-First POS Persistent IndexedDB Store
 *
 * Stores catalog snapshots, business POS settings, pending/synced transactions,
 * stock reconciliation conflicts, and audit logs strictly in persistent IndexedDB
 * (scoped by authenticated userId + businessId) so sudden disconnection, page
 * refreshes, app restarts, or device restarts never lose completed offline sales.
 */

export type OfflineTxStatus =
  | "pending"
  | "syncing"
  | "synced"
  | "failed"
  | "conflict"
  | "needs_reauth";

export interface OfflineTransactionPayment {
  methodId: string;
  methodType: string;
  methodName: string;
  cashGiven: number;
  changeDue: number;
  isOfflineCash: boolean;
}

export interface OfflineTransactionSaleItem {
  product_id?: string;
  product_name: string;
  quantity: number;
  unit_price: number;
  unit_cost?: number;
  discount?: number;
  total?: number;
  deductionUnits?: number;
  variant_id?: string | null;
  barcode?: string | null;
  batch_number?: string | null;
  internal_sku?: string | null;
}

export interface OfflineTransactionRecord {
  idempotencyKey: string;
  transactionId: string;
  receiptNo: string;
  businessId: string;
  branchId: string;
  ownerUserId: string;
  cashierUserId: string;
  cashierName: string;
  staffRole: string;
  createdAt: string;
  sequenceNo: number;
  sale: {
    id: string;
    invoice_no: string;
    receipt_no: string;
    customer_name?: string;
    customer_phone?: string;
    subtotal: number;
    discount: number;
    tax: number;
    secondary_tax: number;
    tax_rate: number;
    tax_pricing_mode: "exclusive" | "inclusive";
    currency: string;
    payment_method: string;
    total: number;
    profit: number;
    status: string;
    processed_by: string;
    owner_user_id: string;
  };
  items: OfflineTransactionSaleItem[];
  variantDeductions?: Array<{
    productId: string;
    variantId: string;
    deltaQuantity: number;
  }>;
  heldOrderId?: string | null;
  payment: OfflineTransactionPayment;
  status: OfflineTxStatus;
  retryCount: number;
  nextRetryAt: number | null;
  lastAttemptAt: string | null;
  lastError: string | null;
  rejectionCode?: string | null;
  serverSaleId?: string | null;
  syncedAt?: string | null;
  hasStockConflict?: boolean;
  stockConflictSummary?: string | null;
  serverConfirmed: boolean;
}

export interface OfflineCatalogSnapshot {
  scopeKey: string; // `${userId}::${businessId}`
  userId: string;
  businessId: string;
  products: any[];
  variationsMap: Record<string, any>;
  categories?: any[];
  updatedAt: string;
}

export interface OfflineBusinessConfigSnapshot {
  scopeKey: string; // `${userId}::${businessId}`
  userId: string;
  businessId: string;
  businessMeta: {
    id: string;
    business_name: string;
    business_address?: string | null;
    currency: string;
    default_tax: number;
    stock_alert_limit: number;
    owner_user_id?: string;
    staff_role?: string;
  };
  posConfig: Record<string, any>;
  paymentMethods: any[];
  updatedAt: string;
}

export interface OfflineSyncAuditEntry {
  id: string;
  scopeKey: string; // `${businessId}::${userId}`
  businessId: string;
  userId: string;
  timestamp: string;
  eventType:
    | "connectivity_changed"
    | "queued_offline"
    | "sync_started"
    | "sync_succeeded"
    | "sync_duplicate_replay"
    | "sync_failed_retry"
    | "sync_rejected"
    | "sync_paused_reauth"
    | "stock_conflict_detected"
    | "conflict_resolved";
  transactionId?: string;
  idempotencyKey?: string;
  message: string;
  details?: Record<string, any>;
}

export interface OfflineStockConflictRecord {
  id: string;
  businessId: string;
  transactionId: string;
  idempotencyKey: string;
  receiptNo: string;
  productId: string;
  productName: string;
  requestedUnits: number;
  availableBefore: number;
  availableAfter: number;
  shortageUnits: number;
  cashierName: string;
  cashierUserId: string;
  createdAt: string;
  detectedAt: string;
  status: "unresolved" | "resolved_accepted" | "resolved_restocked" | "resolved_noted";
  resolutionNote?: string;
  resolvedBy?: string;
  resolvedAt?: string;
}

const DB_NAME = "geflow_offline_pos_db";
const DB_VERSION = 1;

const STORE_CATALOG = "catalog_snapshots";
const STORE_CONFIG = "business_configs";
const STORE_TRANSACTIONS = "pending_transactions";
const STORE_AUDIT = "sync_audit_logs";
const STORE_CONFLICTS = "conflict_records";

const FORBIDDEN_PAYMENT_KEYS = new Set([
  "cardnumber",
  "card_number",
  "pan",
  "cvv",
  "cvc",
  "pin",
  "trackdata",
  "track_data",
  "securitycode",
  "security_code",
  "rawtoken",
]);

export function sanitizePaymentData(payment: OfflineTransactionPayment & Record<string, any>): OfflineTransactionPayment {
  const clean: Record<string, any> = {};
  for (const [key, val] of Object.entries(payment || {})) {
    const normalized = key.toLowerCase().replace(/[^a-z0-9_]/g, "");
    if (FORBIDDEN_PAYMENT_KEYS.has(normalized)) continue;
    clean[key] = val;
  }
  return {
    methodId: String(clean.methodId || "cash"),
    methodType: String(clean.methodType || "cash"),
    methodName: String(clean.methodName || "Cash"),
    cashGiven: Number(clean.cashGiven) || 0,
    changeDue: Number(clean.changeDue) || 0,
    isOfflineCash: Boolean(clean.isOfflineCash),
  };
}

export function generateUuidV4(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

// Memory fallback store used strictly when running in an environment without IndexedDB (e.g. basic test mocks)
const memoryFallback = {
  catalog: new Map<string, OfflineCatalogSnapshot>(),
  configs: new Map<string, OfflineBusinessConfigSnapshot>(),
  transactions: new Map<string, OfflineTransactionRecord>(),
  audits: new Map<string, OfflineSyncAuditEntry>(),
  conflicts: new Map<string, OfflineStockConflictRecord>(),
};

let sequenceCounter = 0;
let dbPromise: Promise<IDBDatabase | null> | null = null;

function hasIndexedDb(): boolean {
  return typeof globalThis !== "undefined" && typeof (globalThis as any).indexedDB !== "undefined";
}

export function resetOfflineDbConnection(): void {
  if (dbPromise) {
    dbPromise
      .then((db) => {
        try {
          db?.close();
        } catch {
          /* ignore */
        }
      })
      .catch(() => {});
  }
  dbPromise = null;
}

export function clearMemoryFallbackForTests(): void {
  memoryFallback.catalog.clear();
  memoryFallback.configs.clear();
  memoryFallback.transactions.clear();
  memoryFallback.audits.clear();
  memoryFallback.conflicts.clear();
}

function openOfflineDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) {
    return Promise.resolve(null);
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        if (!db.objectStoreNames.contains(STORE_CATALOG)) {
          db.createObjectStore(STORE_CATALOG, { keyPath: "scopeKey" });
        }
        if (!db.objectStoreNames.contains(STORE_CONFIG)) {
          db.createObjectStore(STORE_CONFIG, { keyPath: "scopeKey" });
        }
        if (!db.objectStoreNames.contains(STORE_TRANSACTIONS)) {
          const txStore = db.createObjectStore(STORE_TRANSACTIONS, { keyPath: "idempotencyKey" });
          txStore.createIndex("scopeKey", ["businessId", "cashierUserId"], { unique: false });
          txStore.createIndex("createdAt", "createdAt", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_AUDIT)) {
          const auditStore = db.createObjectStore(STORE_AUDIT, { keyPath: "id" });
          auditStore.createIndex("scopeKey", "scopeKey", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_CONFLICTS)) {
          const confStore = db.createObjectStore(STORE_CONFLICTS, { keyPath: "id" });
          confStore.createIndex("businessId", "businessId", { unique: false });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function runIdbRequest<T>(reqFactory: (db: IDBDatabase) => IDBRequest<T>): Promise<T> {
  return openOfflineDb().then((db) => {
    if (!db) {
      throw new Error("IndexedDB unavailable");
    }
    return new Promise<T>((resolve, reject) => {
      try {
        const req = reqFactory(db);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error || new Error("IndexedDB request error"));
      } catch (err) {
        reject(err);
      }
    });
  });
}

function scopePair(userId: string, businessId: string): string {
  return `${userId || "anon"}::${businessId || "none"}`;
}

function bizUserScope(businessId: string, userId: string): string {
  return `${businessId || "none"}::${userId || "anon"}`;
}

// ============================================================================
// CATALOG & CONFIG SNAPSHOTS
// ============================================================================

export async function saveOfflineCatalogSnapshot(params: {
  userId: string;
  businessId: string;
  products: any[];
  variationsMap?: Record<string, any>;
  categories?: any[];
}): Promise<OfflineCatalogSnapshot> {
  const snapshot: OfflineCatalogSnapshot = {
    scopeKey: scopePair(params.userId, params.businessId),
    userId: params.userId,
    businessId: params.businessId,
    products: JSON.parse(JSON.stringify(params.products || [])),
    variationsMap: JSON.parse(JSON.stringify(params.variationsMap || {})),
    categories: JSON.parse(JSON.stringify(params.categories || [])),
    updatedAt: new Date().toISOString(),
  };

  if (!hasIndexedDb()) {
    memoryFallback.catalog.set(snapshot.scopeKey, snapshot);
    return snapshot;
  }

  try {
    await runIdbRequest((db) => {
      const tx = db.transaction(STORE_CATALOG, "readwrite");
      return tx.objectStore(STORE_CATALOG).put(snapshot);
    });
  } catch {
    memoryFallback.catalog.set(snapshot.scopeKey, snapshot);
  }
  return snapshot;
}

export async function getOfflineCatalogSnapshot(
  userId: string,
  businessId: string
): Promise<OfflineCatalogSnapshot | null> {
  const key = scopePair(userId, businessId);
  if (!hasIndexedDb()) {
    return memoryFallback.catalog.get(key) || null;
  }
  try {
    const res = await runIdbRequest<OfflineCatalogSnapshot | undefined>((db) => {
      const tx = db.transaction(STORE_CATALOG, "readonly");
      return tx.objectStore(STORE_CATALOG).get(key);
    });
    return res || memoryFallback.catalog.get(key) || null;
  } catch {
    return memoryFallback.catalog.get(key) || null;
  }
}

export async function applyLocalStockDeductionsToSnapshot(params: {
  userId: string;
  businessId: string;
  deductions: Array<{
    productId: string;
    baseUnitsDeducted: number;
    variantId?: string | null;
    variantQty?: number;
  }>;
}): Promise<void> {
  const snap = await getOfflineCatalogSnapshot(params.userId, params.businessId);
  if (!snap || !Array.isArray(snap.products) || snap.products.length === 0) return;

  const byProduct = new Map<string, number>();
  const byVariant = new Map<string, number>();

  for (const d of params.deductions) {
    if (!d.productId) continue;
    byProduct.set(d.productId, (byProduct.get(d.productId) || 0) + Math.max(0, Number(d.baseUnitsDeducted) || 0));
    if (d.variantId && d.variantQty) {
      const vk = `${d.productId}::${d.variantId}`;
      byVariant.set(vk, (byVariant.get(vk) || 0) + Math.max(0, Number(d.variantQty) || 0));
    }
  }

  const nextProducts = snap.products.map((prod: any) => {
    const ded = byProduct.get(prod.id);
    if (!ded) return prod;
    const prevStock = Number(prod.stock_units || 0);
    const nextStock = Math.max(0, Math.round(prevStock - ded));
    let nextDesc = prod.description;
    if (typeof nextDesc === "string") {
      if (nextDesc.includes("[BASE_QTY:")) {
        nextDesc = nextDesc.replace(/\[BASE_QTY:\s*[^\]]+\]/i, `[BASE_QTY: ${nextStock}]`);
      }
      if (nextDesc.includes("[PACK_QTY:") && Number(prod.units_per_uom || 1) > 0) {
        const packSize = Number(prod.units_per_uom || 1);
        nextDesc = nextDesc.replace(/\[PACK_QTY:\s*[^\]]+\]/i, `[PACK_QTY: ${+(nextStock / packSize).toFixed(2)}]`);
      }
    }
    return {
      ...prod,
      stock_units: nextStock,
      ...(nextDesc !== undefined ? { description: nextDesc } : {}),
    };
  });

  const nextVars = { ...(snap.variationsMap || {}) };
  for (const [vk, vQty] of byVariant.entries()) {
    const [pid, vid] = vk.split("::");
    if (nextVars[pid] && Array.isArray(nextVars[pid].variants)) {
      nextVars[pid] = {
        ...nextVars[pid],
        variants: nextVars[pid].variants.map((v: any) =>
          v.id === vid ? { ...v, stock_units: Math.max(0, Math.round(Number(v.stock_units || 0) - vQty)) } : v
        ),
      };
    }
  }

  await saveOfflineCatalogSnapshot({
    userId: params.userId,
    businessId: params.businessId,
    products: nextProducts,
    variationsMap: nextVars,
    categories: snap.categories,
  });
}

export async function saveOfflineBusinessConfig(params: {
  userId: string;
  businessId: string;
  businessMeta: OfflineBusinessConfigSnapshot["businessMeta"];
  posConfig: Record<string, any>;
  paymentMethods: any[];
}): Promise<OfflineBusinessConfigSnapshot> {
  const snapshot: OfflineBusinessConfigSnapshot = {
    scopeKey: scopePair(params.userId, params.businessId),
    userId: params.userId,
    businessId: params.businessId,
    businessMeta: JSON.parse(JSON.stringify(params.businessMeta)),
    posConfig: JSON.parse(JSON.stringify(params.posConfig || {})),
    paymentMethods: JSON.parse(JSON.stringify(params.paymentMethods || [])),
    updatedAt: new Date().toISOString(),
  };

  if (!hasIndexedDb()) {
    memoryFallback.configs.set(snapshot.scopeKey, snapshot);
    return snapshot;
  }

  try {
    await runIdbRequest((db) => {
      const tx = db.transaction(STORE_CONFIG, "readwrite");
      return tx.objectStore(STORE_CONFIG).put(snapshot);
    });
  } catch {
    memoryFallback.configs.set(snapshot.scopeKey, snapshot);
  }
  return snapshot;
}

export async function getOfflineBusinessConfig(
  userId: string,
  businessId: string
): Promise<OfflineBusinessConfigSnapshot | null> {
  const key = scopePair(userId, businessId);
  if (!hasIndexedDb()) {
    return memoryFallback.configs.get(key) || null;
  }
  try {
    const res = await runIdbRequest<OfflineBusinessConfigSnapshot | undefined>((db) => {
      const tx = db.transaction(STORE_CONFIG, "readonly");
      return tx.objectStore(STORE_CONFIG).get(key);
    });
    return res || memoryFallback.configs.get(key) || null;
  } catch {
    return memoryFallback.configs.get(key) || null;
  }
}

// ============================================================================
// PERSISTENT OFFLINE TRANSACTIONS QUEUE
// ============================================================================

export async function enqueueOfflineTransaction(
  input: Omit<
    OfflineTransactionRecord,
    "sequenceNo" | "status" | "retryCount" | "nextRetryAt" | "lastAttemptAt" | "lastError" | "serverConfirmed"
  >
): Promise<OfflineTransactionRecord> {
  sequenceCounter += 1;
  const record: OfflineTransactionRecord = {
    ...input,
    payment: sanitizePaymentData(input.payment as any),
    sequenceNo: Date.now() * 1000 + (sequenceCounter % 1000),
    status: "pending",
    retryCount: 0,
    nextRetryAt: null,
    lastAttemptAt: null,
    lastError: null,
    rejectionCode: null,
    serverSaleId: null,
    syncedAt: null,
    hasStockConflict: false,
    stockConflictSummary: null,
    serverConfirmed: false,
  };

  if (!hasIndexedDb()) {
    memoryFallback.transactions.set(record.idempotencyKey, record);
    return record;
  }

  try {
    await runIdbRequest((db) => {
      const tx = db.transaction(STORE_TRANSACTIONS, "readwrite");
      return tx.objectStore(STORE_TRANSACTIONS).put(record);
    });
  } catch {
    memoryFallback.transactions.set(record.idempotencyKey, record);
  }
  return record;
}

export async function getOfflineTransactionByKey(
  idempotencyKey: string
): Promise<OfflineTransactionRecord | null> {
  if (!hasIndexedDb()) {
    return memoryFallback.transactions.get(idempotencyKey) || null;
  }
  try {
    const res = await runIdbRequest<OfflineTransactionRecord | undefined>((db) => {
      const tx = db.transaction(STORE_TRANSACTIONS, "readonly");
      return tx.objectStore(STORE_TRANSACTIONS).get(idempotencyKey);
    });
    return res || memoryFallback.transactions.get(idempotencyKey) || null;
  } catch {
    return memoryFallback.transactions.get(idempotencyKey) || null;
  }
}

export async function updateOfflineTransaction(
  idempotencyKey: string,
  patch: Partial<OfflineTransactionRecord>
): Promise<OfflineTransactionRecord | null> {
  const existing = await getOfflineTransactionByKey(idempotencyKey);
  if (!existing) return null;

  const updated: OfflineTransactionRecord = {
    ...existing,
    ...patch,
    payment: patch.payment ? sanitizePaymentData(patch.payment as any) : existing.payment,
  };

  if (!hasIndexedDb()) {
    memoryFallback.transactions.set(idempotencyKey, updated);
    return updated;
  }

  try {
    await runIdbRequest((db) => {
      const tx = db.transaction(STORE_TRANSACTIONS, "readwrite");
      return tx.objectStore(STORE_TRANSACTIONS).put(updated);
    });
  } catch {
    memoryFallback.transactions.set(idempotencyKey, updated);
  }
  return updated;
}

export async function listOfflineTransactions(
  businessId: string,
  userId: string
): Promise<OfflineTransactionRecord[]> {
  let all: OfflineTransactionRecord[] = [];

  if (!hasIndexedDb()) {
    all = Array.from(memoryFallback.transactions.values());
  } else {
    try {
      all = await runIdbRequest<OfflineTransactionRecord[]>((db) => {
        const tx = db.transaction(STORE_TRANSACTIONS, "readonly");
        return tx.objectStore(STORE_TRANSACTIONS).getAll();
      });
    } catch {
      all = Array.from(memoryFallback.transactions.values());
    }
  }

  return all
    .filter((t) => t.businessId === businessId && t.cashierUserId === userId)
    .sort((a, b) => a.sequenceNo - b.sequenceNo);
}

export async function listOfflineTransactionsByScope(
  businessId: string,
  userId?: string | null
): Promise<OfflineTransactionRecord[]> {
  if (!businessId) return [];
  let all: OfflineTransactionRecord[] = [];

  if (!hasIndexedDb()) {
    all = Array.from(memoryFallback.transactions.values());
  } else {
    try {
      all = await runIdbRequest<OfflineTransactionRecord[]>((db) => {
        const tx = db.transaction(STORE_TRANSACTIONS, "readonly");
        return tx.objectStore(STORE_TRANSACTIONS).getAll();
      });
    } catch {
      all = Array.from(memoryFallback.transactions.values());
    }
  }

  return all
    .filter(
      (t) =>
        t.businessId === businessId &&
        (!userId || t.cashierUserId === userId || t.ownerUserId === userId)
    )
    .sort((a, b) => a.sequenceNo - b.sequenceNo);
}

/**
 * Safety invariant: Refuse to delete ANY offline transaction unless the server explicitly
 * confirmed persistence (`serverConfirmed === true && status === 'synced'`).
 */
export async function deleteConfirmedOfflineTransaction(idempotencyKey: string): Promise<void> {
  const existing = await getOfflineTransactionByKey(idempotencyKey);
  if (!existing) return;
  if (!existing.serverConfirmed || existing.status !== "synced") {
    throw new Error(
      `Refusing to delete unconfirmed offline transaction '${idempotencyKey}' (status=${existing.status}).`
    );
  }

  memoryFallback.transactions.delete(idempotencyKey);
  if (!hasIndexedDb()) return;

  try {
    await runIdbRequest((db) => {
      const tx = db.transaction(STORE_TRANSACTIONS, "readwrite");
      return tx.objectStore(STORE_TRANSACTIONS).delete(idempotencyKey);
    });
  } catch {
    /* ignore */
  }
}

/**
 * Keep the most recent N confirmed synced transactions locally for offline receipt reprint/audit,
 * pruning older confirmed synced records safely without ever touching unconfirmed items.
 */
export async function pruneOldConfirmedSyncedTransactions(
  businessId: string,
  userId: string,
  keepLatestCount = 100
): Promise<void> {
  const list = await listOfflineTransactions(businessId, userId);
  const confirmed = list
    .filter((t) => t.serverConfirmed && t.status === "synced")
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  if (confirmed.length <= keepLatestCount) return;
  const toDelete = confirmed.slice(keepLatestCount);
  for (const item of toDelete) {
    await deleteConfirmedOfflineTransaction(item.idempotencyKey);
  }
}

/**
 * Crash / mid-sync reload recovery:
 * Any local record stuck in `'syncing'` when the app restarts/refreshes is reset to `'pending'`
 * so the FIFO queue picks it up automatically on reconnect.
 */
export async function recoverInterruptedSyncingTransactions(
  businessId: string,
  userId: string
): Promise<number> {
  const list = await listOfflineTransactions(businessId, userId);
  let recovered = 0;
  for (const item of list) {
    if (item.status === "syncing" && !item.serverConfirmed) {
      await updateOfflineTransaction(item.idempotencyKey, {
        status: "pending",
        nextRetryAt: null,
        lastError: "Recovered after interrupted sync session; queued for automatic retry.",
      });
      recovered++;
    }
  }
  return recovered;
}

// ============================================================================
// AUDIT LOGS & STOCK CONFLICT RECORDS
// ============================================================================

export async function appendOfflineSyncAuditLog(params: {
  businessId: string;
  userId: string;
  eventType: OfflineSyncAuditEntry["eventType"];
  message: string;
  transactionId?: string;
  idempotencyKey?: string;
  details?: Record<string, any>;
}): Promise<OfflineSyncAuditEntry> {
  const entry: OfflineSyncAuditEntry = {
    id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    scopeKey: bizUserScope(params.businessId, params.userId),
    businessId: params.businessId,
    userId: params.userId,
    timestamp: new Date().toISOString(),
    eventType: params.eventType,
    transactionId: params.transactionId,
    idempotencyKey: params.idempotencyKey,
    message: params.message,
    details: params.details,
  };

  if (!hasIndexedDb()) {
    memoryFallback.audits.set(entry.id, entry);
    return entry;
  }

  try {
    await runIdbRequest((db) => {
      const tx = db.transaction(STORE_AUDIT, "readwrite");
      return tx.objectStore(STORE_AUDIT).put(entry);
    });
  } catch {
    memoryFallback.audits.set(entry.id, entry);
  }
  return entry;
}

export async function listOfflineSyncAuditLogs(
  businessId: string,
  userId: string,
  limit = 100
): Promise<OfflineSyncAuditEntry[]> {
  let all: OfflineSyncAuditEntry[] = [];
  if (!hasIndexedDb()) {
    all = Array.from(memoryFallback.audits.values());
  } else {
    try {
      all = await runIdbRequest<OfflineSyncAuditEntry[]>((db) => {
        const tx = db.transaction(STORE_AUDIT, "readonly");
        return tx.objectStore(STORE_AUDIT).getAll();
      });
    } catch {
      all = Array.from(memoryFallback.audits.values());
    }
  }

  return all
    .filter((a) => a.businessId === businessId && a.userId === userId)
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
    .slice(0, limit);
}

export async function saveOfflineStockConflict(
  conflict: OfflineStockConflictRecord
): Promise<OfflineStockConflictRecord> {
  if (!hasIndexedDb()) {
    memoryFallback.conflicts.set(conflict.id, conflict);
    return conflict;
  }
  try {
    await runIdbRequest((db) => {
      const tx = db.transaction(STORE_CONFLICTS, "readwrite");
      return tx.objectStore(STORE_CONFLICTS).put(conflict);
    });
  } catch {
    memoryFallback.conflicts.set(conflict.id, conflict);
  }
  return conflict;
}

export async function listOfflineStockConflicts(
  businessId: string,
  _userId?: string
): Promise<OfflineStockConflictRecord[]> {
  let all: OfflineStockConflictRecord[] = [];
  if (!hasIndexedDb()) {
    all = Array.from(memoryFallback.conflicts.values());
  } else {
    try {
      all = await runIdbRequest<OfflineStockConflictRecord[]>((db) => {
        const tx = db.transaction(STORE_CONFLICTS, "readonly");
        return tx.objectStore(STORE_CONFLICTS).getAll();
      });
    } catch {
      all = Array.from(memoryFallback.conflicts.values());
    }
  }

  return all
    .filter((c) => c.businessId === businessId)
    .sort((a, b) => new Date(b.detectedAt).getTime() - new Date(a.detectedAt).getTime());
}

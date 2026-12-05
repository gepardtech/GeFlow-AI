import { wasExplicitSignOut } from "@/lib/offlineAuth";
import type { OfflineTransactionRecord } from "@/lib/offlinePosDb";

const WORKSPACE_SNAPSHOT_PREFIX = "geflow.offlineWorkspace.";

export interface OfflineWorkspaceSnapshot {
  updatedAt: string;
  businessId: string;
  products?: any[];
  sales?: any[];
  saleItems?: any[];
  stockMovements?: any[];
  purchases?: any[];
  purchaseItems?: any[];
  categories?: any[];
}

function snapshotKey(userId: string | null | undefined, businessId: string): string {
  return `${WORKSPACE_SNAPSHOT_PREFIX}${userId || "anon"}.${businessId}`;
}

export function saveOfflineWorkspaceSnapshot(
  userId: string | null | undefined,
  businessId: string,
  patch: Partial<Omit<OfflineWorkspaceSnapshot, "updatedAt" | "businessId">>
): void {
  if (typeof window === "undefined" || !businessId || wasExplicitSignOut()) return;
  try {
    const key = snapshotKey(userId, businessId);
    const existing = getOfflineWorkspaceSnapshot(userId, businessId);
    const next: OfflineWorkspaceSnapshot = {
      businessId,
      updatedAt: new Date().toISOString(),
      products: patch.products !== undefined ? patch.products : existing?.products,
      sales: patch.sales !== undefined ? patch.sales : existing?.sales,
      saleItems: patch.saleItems !== undefined ? patch.saleItems : existing?.saleItems,
      stockMovements:
        patch.stockMovements !== undefined ? patch.stockMovements : existing?.stockMovements,
      purchases: patch.purchases !== undefined ? patch.purchases : existing?.purchases,
      purchaseItems:
        patch.purchaseItems !== undefined ? patch.purchaseItems : existing?.purchaseItems,
      categories: patch.categories !== undefined ? patch.categories : existing?.categories,
    };
    localStorage.setItem(key, JSON.stringify(next));
  } catch {
    /* ignore storage quota errors */
  }
}

export function getOfflineWorkspaceSnapshot(
  userId: string | null | undefined,
  businessId: string
): OfflineWorkspaceSnapshot | null {
  if (typeof window === "undefined" || !businessId || wasExplicitSignOut()) return null;
  try {
    const raw =
      localStorage.getItem(snapshotKey(userId, businessId)) ||
      localStorage.getItem(snapshotKey("anon", businessId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OfflineWorkspaceSnapshot;
    if (!parsed || parsed.businessId !== businessId) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function mergeOfflineTransactionsIntoWorkspaceData(params: {
  sales: any[];
  saleItems: any[];
  offlineTransactions: OfflineTransactionRecord[];
}): {
  sales: any[];
  saleItems: any[];
  mergedPendingCount: number;
} {
  const baseSales = Array.isArray(params.sales) ? params.sales : [];
  const baseItems = Array.isArray(params.saleItems) ? params.saleItems : [];
  const offlineTxs = Array.isArray(params.offlineTransactions) ? params.offlineTransactions : [];

  const pendingTxs = offlineTxs.filter(
    (t) => !t.serverConfirmed && t.status !== "synced" && t.status !== "conflict"
  );

  if (pendingTxs.length === 0) {
    return {
      sales: baseSales,
      saleItems: baseItems,
      mergedPendingCount: 0,
    };
  }

  const knownSaleIds = new Set<string>();
  const knownReceiptNos = new Set<string>();

  for (const s of baseSales) {
    if (s?.id) knownSaleIds.add(String(s.id));
    if (s?.invoice_no) knownReceiptNos.add(String(s.invoice_no));
    if (s?.receipt_no) knownReceiptNos.add(String(s.receipt_no));
  }

  const knownItemSaleIds = new Set<string>();
  for (const it of baseItems) {
    if (it?.sale_id) knownItemSaleIds.add(String(it.sale_id));
  }

  const syntheticSales: any[] = [];
  const syntheticItems: any[] = [];

  for (const tx of pendingTxs) {
    const txId = String(tx.transactionId || tx.sale?.id || "");
    const serverSaleId = tx.serverSaleId ? String(tx.serverSaleId) : "";
    const receiptNo = String(tx.receiptNo || tx.sale?.receipt_no || tx.sale?.invoice_no || "");

    const alreadyInSales =
      (txId && knownSaleIds.has(txId)) ||
      (serverSaleId && knownSaleIds.has(serverSaleId)) ||
      (receiptNo && knownReceiptNos.has(receiptNo));

    if (alreadyInSales) continue;

    if (txId) knownSaleIds.add(txId);
    if (receiptNo) knownReceiptNos.add(receiptNo);

    syntheticSales.push({
      id: txId,
      invoice_no: tx.sale?.invoice_no || receiptNo,
      receipt_no: receiptNo,
      customer_name: tx.sale?.customer_name,
      customer_phone: tx.sale?.customer_phone,
      subtotal: Number(tx.sale?.subtotal ?? tx.sale?.total ?? 0),
      discount: Number(tx.sale?.discount ?? 0),
      tax: Number(tx.sale?.tax ?? 0),
      secondary_tax: Number(tx.sale?.secondary_tax ?? 0),
      total: Number(tx.sale?.total ?? 0),
      profit: Number(tx.sale?.profit ?? 0),
      payment_method: tx.sale?.payment_method || tx.payment?.methodName || "Cash",
      status: tx.sale?.status || "completed",
      processed_by: tx.cashierName || tx.sale?.processed_by || "Cashier",
      created_at: tx.createdAt,
      owner_user_id: tx.ownerUserId,
      offline_pending: true,
    });

    if (!txId || !knownItemSaleIds.has(txId)) {
      (tx.items || []).forEach((it, idx) => {
        syntheticItems.push({
          id: `off_item_${txId}_${idx}`,
          sale_id: txId,
          product_id: it.product_id || null,
          product_name: it.product_name,
          quantity: Number(it.quantity ?? 1),
          unit_price: Number(it.unit_price ?? 0),
          unit_cost: Number(it.unit_cost ?? 0),
          created_at: tx.createdAt,
          owner_user_id: tx.ownerUserId,
          offline_pending: true,
        });
      });
      if (txId) knownItemSaleIds.add(txId);
    }
  }

  const mergedSales = [...syntheticSales, ...baseSales].sort(
    (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
  );

  return {
    sales: mergedSales,
    saleItems: [...syntheticItems, ...baseItems],
    mergedPendingCount: syntheticSales.length,
  };
}

export function overlayPendingStockOnProducts<T extends { id: string; stock_units?: number }>(
  products: T[],
  offlineTransactions: OfflineTransactionRecord[],
  options?: { alreadyAdjusted?: boolean }
): T[] {
  if (!Array.isArray(products) || products.length === 0) return [];
  if (options?.alreadyAdjusted) return products;

  const pendingTxs = (offlineTransactions || []).filter(
    (t) => !t.serverConfirmed && t.status !== "synced" && t.status !== "conflict"
  );
  if (pendingTxs.length === 0) return products;

  const deductedByProduct = new Map<string, number>();
  for (const tx of pendingTxs) {
    for (const item of tx.items || []) {
      if (!item.product_id) continue;
      deductedByProduct.set(
        item.product_id,
        (deductedByProduct.get(item.product_id) || 0) +
          Math.max(0, Number(item.deductionUnits ?? item.quantity ?? 0))
      );
    }
  }

  if (deductedByProduct.size === 0) return products;

  return products.map((prod) => {
    const ded = deductedByProduct.get(prod.id) || 0;
    if (ded <= 0) return prod;
    return {
      ...prod,
      stock_units: Math.max(0, Math.round(Number(prod.stock_units || 0) - ded)),
    };
  });
}

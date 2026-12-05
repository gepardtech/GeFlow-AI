// @vitest-environment jsdom
/**
 * GeFlow AI — Client IndexedDB Persistence & FIFO Offline Sync Engine Tests
 * Covers Test Cases 3, 4, 5, 6, 7, 9, 11, 12 and safety invariants.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  clearMemoryFallbackForTests,
  deleteConfirmedOfflineTransaction,
  getOfflineTransactionByKey,
  listOfflineTransactions,
  resetOfflineDbConnection,
  sanitizePaymentData,
  updateOfflineTransaction,
} from "./offlinePosDb";
import {
  OfflinePosSyncEngine,
  computeExponentialBackoffMs,
  evaluatePaymentOfflineSupport,
} from "./offlineSyncEngine";

/**
 * Spec-faithful in-memory IndexedDB simulator backed by a persistent Map store
 * that survives `resetOfflineDbConnection()` across simulated page refreshes & restarts.
 */
function installPersistentIndexedDbMock() {
  const storesData = new Map<string, Map<string, any>>();
  let objectStoreNamesList: string[] = [];

  const ensureStore = (name: string) => {
    if (!storesData.has(name)) {
      storesData.set(name, new Map());
    }
    if (!objectStoreNamesList.includes(name)) {
      objectStoreNamesList.push(name);
    }
    return storesData.get(name)!;
  };

  const makeReq = <T>(execFn: () => T) => {
    const req: any = {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
    };
    Promise.resolve().then(() => {
      try {
        req.result = execFn();
        if (typeof req.onsuccess === "function") req.onsuccess({ target: req });
      } catch (err) {
        req.error = err;
        if (typeof req.onerror === "function") req.onerror({ target: req });
      }
    });
    return req;
  };

  const makeDb = () => ({
    objectStoreNames: {
      contains: (name: string) => storesData.has(name),
    },
    createObjectStore: (name: string, opts?: any) => {
      ensureStore(name);
      return {
        keyPath: opts?.keyPath || "id",
        createIndex: () => ({}),
      };
    },
    transaction: (storeName: string, _mode: string) => {
      const storeMap = ensureStore(storeName);
      return {
        objectStore: () => ({
          put: (value: any) =>
            makeReq(() => {
              const key = value.idempotencyKey || value.scopeKey || value.id;
              storeMap.set(String(key), JSON.parse(JSON.stringify(value)));
              return key;
            }),
          get: (key: string) =>
            makeReq(() => {
              const v = storeMap.get(String(key));
              return v ? JSON.parse(JSON.stringify(v)) : undefined;
            }),
          getAll: () =>
            makeReq(() => Array.from(storeMap.values()).map((v) => JSON.parse(JSON.stringify(v)))),
          delete: (key: string) =>
            makeReq(() => {
              storeMap.delete(String(key));
              return undefined;
            }),
        }),
      };
    },
    close: () => {},
    onversionchange: null,
  });

  const dbInstance = makeDb();

  (globalThis as any).indexedDB = {
    open: () => {
      const openReq: any = {
        result: dbInstance,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
      };
      Promise.resolve().then(() => {
        if (storesData.size === 0 && typeof openReq.onupgradeneeded === "function") {
          openReq.onupgradeneeded({ target: openReq });
        }
        if (typeof openReq.onsuccess === "function") {
          openReq.onsuccess({ target: openReq });
        }
      });
      return openReq;
    },
  };

  return {
    resetBackingData: () => {
      storesData.clear();
      objectStoreNamesList = [];
    },
    getStoreSize: (name: string) => storesData.get(name)?.size || 0,
  };
}

describe("Offline-First POS Client Storage & FIFO Sync Engine", () => {
  const BIZ_ID = "biz-client-off-1";
  const OWNER_ID = "owner-off-1";
  const CASHIER_1 = "cashier-off-1";
  const CASHIER_2 = "cashier-off-2";
  let idbHelper: ReturnType<typeof installPersistentIndexedDbMock>;

  function sampleSaleInput(idx = 1, cashierId = CASHIER_1) {
    return {
      businessId: BIZ_ID,
      branchId: BIZ_ID,
      ownerUserId: OWNER_ID,
      cashierUserId: cashierId,
      cashierName: `Cashier ${cashierId}`,
      staffRole: "cashier",
      receiptNo: `INV-OFF-${idx}`,
      transactionId: `00000000-0000-4000-8000-0000000000${String(idx).padStart(2, "0")}`,
      idempotencyKey: `pos_off_tx_${idx}`,
      sale: {
        id: `00000000-0000-4000-8000-0000000000${String(idx).padStart(2, "0")}`,
        invoice_no: `INV-OFF-${idx}`,
        receipt_no: `INV-OFF-${idx}`,
        subtotal: 150,
        discount: 0,
        tax: 0,
        secondary_tax: 0,
        tax_rate: 0,
        tax_pricing_mode: "exclusive" as const,
        currency: "PKR",
        payment_method: "Cash",
        total: 150,
        profit: 50,
        status: "completed",
        processed_by: `Cashier ${cashierId}`,
        owner_user_id: OWNER_ID,
      },
      items: [
        {
          product_id: "prod-espresso",
          product_name: "Espresso Double",
          quantity: 1,
          unit_price: 150,
          unit_cost: 100,
          deductionUnits: 1,
        },
      ],
      payment: {
        methodId: "cash",
        methodType: "cash",
        methodName: "Cash",
        cashGiven: 200,
        changeDue: 50,
        isOfflineCash: true,
      },
    };
  }

  beforeEach(() => {
    resetOfflineDbConnection();
    clearMemoryFallbackForTests();
    localStorage.clear();
    idbHelper = installPersistentIndexedDbMock();
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
  });

  afterEach(() => {
    resetOfflineDbConnection();
  });

  it("classifies offline-supported Cash vs online-only payment methods cleanly", () => {
    expect(
      evaluatePaymentOfflineSupport({
        payMethod: "cash",
        methodType: "cash",
        isSplitPayment: false,
      }).supportedOffline
    ).toBe(true);

    expect(
      evaluatePaymentOfflineSupport({
        payMethod: "card_1",
        methodType: "card",
        isSplitPayment: false,
        paymentMethods: [{ id: "card_1", type: "card", name: "Visa Card" }],
      }).supportedOffline
    ).toBe(false);

    expect(
      evaluatePaymentOfflineSupport({
        payMethod: "wallet_1",
        methodType: "wallet",
        isSplitPayment: false,
        paymentMethods: [{ id: "wallet_1", type: "wallet", name: "JazzCash" }],
      }).supportedOffline
    ).toBe(false);

    expect(
      evaluatePaymentOfflineSupport({
        payMethod: "credit_udhar",
        methodType: "credit",
        isSplitPayment: false,
      }).supportedOffline
    ).toBe(false);

    expect(
      evaluatePaymentOfflineSupport({
        payMethod: "cash",
        methodType: "cash",
        isSplitPayment: true,
      }).supportedOffline
    ).toBe(false);
  });

  it("Test Cases 3, 4, 5 & 6: stores offline catalog & sales in IndexedDB, deducts local stock, survives connection reset/restart, recovers interrupted 'syncing', and forbids unconfirmed deletion", async () => {
    let serverOnline = false;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/api/health")) {
        if (!serverOnline) throw new TypeError("Failed to fetch");
        return { ok: true, status: 200, json: async () => ({ ok: true }) } as any;
      }
      if (!serverOnline) throw new TypeError("Failed to fetch");
      const body = JSON.parse(String(init?.body || "{}"));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          duplicate: false,
          sale: { id: body.transactionId },
          conflicts: [],
        }),
      } as any;
    });

    const engine1 = new OfflinePosSyncEngine({
      fetchFn: fetchMock,
      getAccessToken: async () => "valid-jwt-token",
      probeIntervalMs: 0,
    });

    await engine1.saveCatalogSnapshot({
      userId: CASHIER_1,
      businessId: BIZ_ID,
      products: [
        {
          id: "prod-espresso",
          name: "Espresso Double",
          stock_units: 10,
          retail_price: 150,
          uom: "Cup",
          units_per_uom: 1,
          base_unit: "Cup",
        },
      ],
    });
    await engine1.saveBusinessConfigSnapshot({
      userId: CASHIER_1,
      businessId: BIZ_ID,
      businessMeta: { id: BIZ_ID, business_name: "Test Cafe", currency: "PKR", default_tax: 0, stock_alert_limit: 2 },
      posConfig: { taxRate: 0 },
      paymentMethods: [{ id: "cash", name: "Cash", type: "cash", enabled: true }],
    });

    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    await engine1.handleConnectivityTransition(false);

    // Enqueue 3 offline transactions while disconnected
    await engine1.queueSaleOffline(sampleSaleInput(1));
    await engine1.queueSaleOffline(sampleSaleInput(2));
    const tx3 = await engine1.queueSaleOffline(sampleSaleInput(3));

    // Verify local catalog stock deducted accurately in IndexedDB (10 - 3 = 7)
    const snapAfterSales = await engine1.loadCatalogSnapshot(CASHIER_1, BIZ_ID);
    expect(snapAfterSales?.products[0].stock_units).toBe(7);

    // Safety invariant: refuse to delete an unconfirmed transaction
    await expect(deleteConfirmedOfflineTransaction(tx3.idempotencyKey)).rejects.toThrow(/Refusing to delete unconfirmed/);

    // Simulate crash mid-sync where tx #1 was left stuck in 'syncing'
    await updateOfflineTransaction("pos_off_tx_1", { status: "syncing" });
    engine1.dispose();

    // Simulate page reload / app restart / device reboot by closing and wiping connection cache
    resetOfflineDbConnection();

    // Fresh engine booted offline first -> recovers tx #1 back to 'pending', all 3 survive!
    const engine2 = new OfflinePosSyncEngine({
      fetchFn: fetchMock,
      getAccessToken: async () => "valid-jwt-token",
      probeIntervalMs: 0,
    });
    await engine2.setActiveScope(BIZ_ID, CASHIER_1);

    const beforeReconnect = await engine2.getSummaryAndDetails(BIZ_ID, CASHIER_1);
    expect(beforeReconnect.transactions).toHaveLength(3);
    expect(beforeReconnect.transactions.every((t) => t.status === "pending" && !t.serverConfirmed)).toBe(true);

    // Connectivity returns -> automatic background sync uploads all 3 in FIFO order
    serverOnline = true;
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
    const up = await engine2.checkReachabilityAndSync();
    expect(up).toBe(true);

    const afterReconnect = await engine2.getSummaryAndDetails(BIZ_ID, CASHIER_1);
    expect(afterReconnect.summary.indicator).toBe("online");
    expect(afterReconnect.summary.pendingCount).toBe(0);
    expect(afterReconnect.summary.syncedCount).toBe(3);
    expect(afterReconnect.transactions.every((t) => t.status === "synced" && t.serverConfirmed)).toBe(true);
    engine2.dispose();
  });

  it("Test Case 7: resumes FIFO queue cleanly after mid-sync disconnection without duplicating already-confirmed items", async () => {
    const serverSyncedKeys: string[] = [];
    let callCount = 0;

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/api/health")) {
        return { ok: true, status: 200, json: async () => ({ ok: true }) } as any;
      }
      callCount += 1;
      const body = JSON.parse(String(init?.body || "{}"));
      // Fail mid-queue on the 2nd HTTP sync call (simulate sudden disconnect after #1 confirmed)
      if (callCount === 2) {
        throw new TypeError("Failed to fetch");
      }
      serverSyncedKeys.push(body.idempotencyKey);
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true, sale: { id: body.transactionId }, conflicts: [] }),
      } as any;
    });

    const engine = new OfflinePosSyncEngine({
      fetchFn: fetchMock,
      getAccessToken: async () => "valid-jwt",
      probeIntervalMs: 0,
      baseBackoffMs: 5,
    });

    await engine.queueSaleOffline(sampleSaleInput(10));
    await engine.queueSaleOffline(sampleSaleInput(11));
    await engine.queueSaleOffline(sampleSaleInput(12));

    const firstPass = await engine.syncPendingQueue(BIZ_ID, CASHIER_1);
    expect(firstPass.synced).toBe(1);
    expect(firstPass.failed).toBe(1);

    const midState = await listOfflineTransactions(BIZ_ID, CASHIER_1);
    expect(midState[0].status).toBe("synced");
    expect(midState[0].serverConfirmed).toBe(true);
    expect(midState[1].status).toBe("failed");
    expect(midState[2].status).toBe("pending");

    // Reconnect and resume
    const secondPass = await engine.syncPendingQueue(BIZ_ID, CASHIER_1, { forceRetryFailed: true });
    expect(secondPass.synced).toBe(2);
    expect(secondPass.failed).toBe(0);
    // Exact chronological FIFO without re-submitting #10
    expect(serverSyncedKeys).toEqual(["pos_off_tx_10", "pos_off_tx_11", "pos_off_tx_12"]);
    engine.dispose();
  });

  it("Test Case 9: schedules exponential backoff retry on server timeout/503 and succeeds once server recovers", async () => {
    expect(computeExponentialBackoffMs(1, 2000, 60000)).toBeGreaterThanOrEqual(2000);
    expect(computeExponentialBackoffMs(3, 2000, 60000)).toBeGreaterThanOrEqual(8000);

    let serverOk = false;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/api/health")) {
        return { ok: true, status: 200, json: async () => ({ ok: true }) } as any;
      }
      if (!serverOk) {
        return { ok: false, status: 503, json: async () => ({ error: "DB temporarily busy" }) } as any;
      }
      const body = JSON.parse(String(init?.body || "{}"));
      return { ok: true, status: 200, json: async () => ({ success: true, sale: { id: body.transactionId }, conflicts: [] }) } as any;
    });

    const engine = new OfflinePosSyncEngine({
      fetchFn: fetchMock,
      getAccessToken: async () => "valid-jwt",
      probeIntervalMs: 0,
      baseBackoffMs: 1000,
    });

    await engine.queueSaleOffline(sampleSaleInput(21));
    const failRun = await engine.syncPendingQueue(BIZ_ID, CASHIER_1);
    expect(failRun.failed).toBe(1);

    const failedRecord = await getOfflineTransactionByKey("pos_off_tx_21");
    expect(failedRecord?.status).toBe("failed");
    expect(failedRecord?.retryCount).toBe(1);
    expect((failedRecord?.nextRetryAt || 0) > Date.now()).toBe(true);

    serverOk = true;
    const okRun = await engine.syncPendingQueue(BIZ_ID, CASHIER_1, { forceRetryFailed: true });
    expect(okRun.synced).toBe(1);
    const syncedRecord = await getOfflineTransactionByKey("pos_off_tx_21");
    expect(syncedRecord?.status).toBe("synced");
    expect(syncedRecord?.serverConfirmed).toBe(true);
    engine.dispose();
  });

  it("Test Case 11: pauses as 'needs_reauth' when auth token expires, scrubs sensitive fields, isolates users, and flags 4xx rejections cleanly", async () => {
    // 1. Sensitive payment fields scrubbed cleanly
    const cleanPay = sanitizePaymentData({
      methodId: "cash",
      methodType: "cash",
      methodName: "Cash",
      cashGiven: 500,
      changeDue: 0,
      isOfflineCash: true,
      cardNumber: "4111111111111111",
      cvv: "123",
      pin: "0000",
    });
    expect((cleanPay as any).cardNumber).toBeUndefined();
    expect((cleanPay as any).cvv).toBeUndefined();
    expect((cleanPay as any).pin).toBeUndefined();

    // 2. User isolation: Cashier 2 cannot access Cashier 1 records
    let token: string | null = null;
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/api/health")) {
        return { ok: true, status: 200, json: async () => ({ ok: true }) } as any;
      }
      const body = JSON.parse(String(init?.body || "{}"));
      if (body.idempotencyKey === "pos_off_tx_32") {
        return { ok: false, status: 400, json: async () => ({ code: "ORG_PRODUCT_MISMATCH", error: "Invalid product" }) } as any;
      }
      return { ok: true, status: 200, json: async () => ({ success: true, sale: { id: body.transactionId }, conflicts: [] }) } as any;
    });

    const engine = new OfflinePosSyncEngine({
      fetchFn: fetchMock,
      getAccessToken: async () => token,
      probeIntervalMs: 0,
    });

    await engine.queueSaleOffline(sampleSaleInput(31, CASHIER_1));
    await engine.queueSaleOffline(sampleSaleInput(32, CASHIER_1));

    const user2List = await listOfflineTransactions(BIZ_ID, CASHIER_2);
    expect(user2List).toHaveLength(0);

    // Missing token -> needs_reauth without deleting records
    const paused = await engine.syncPendingQueue(BIZ_ID, CASHIER_1);
    expect(paused.pausedForReauth).toBe(true);
    const afterPause = await engine.getSummaryAndDetails(BIZ_ID, CASHIER_1);
    expect(afterPause.summary.indicator).toBe("needs_reauth");
    expect(afterPause.transactions.every((t) => t.status === "needs_reauth")).toBe(true);

    // Re-authenticate -> #31 succeeds, #32 4xx flags 'conflict' without wiping local queue
    token = "fresh-jwt-token";
    const resumed = await engine.syncPendingQueue(BIZ_ID, CASHIER_1);
    expect(resumed.synced).toBe(1);
    expect(resumed.failed).toBe(1);

    const tx31 = await getOfflineTransactionByKey("pos_off_tx_31");
    const tx32 = await getOfflineTransactionByKey("pos_off_tx_32");
    expect(tx31?.status).toBe("synced");
    expect(tx32?.status).toBe("conflict");
    expect(tx32?.rejectionCode).toBe("ORG_PRODUCT_MISMATCH");
    engine.dispose();
  });

  it("Test Case 12: handles 60 queued offline transactions in strict FIFO chronological order", async () => {
    const uploadedOrder: string[] = [];
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).includes("/api/health")) {
        return { ok: true, status: 200, json: async () => ({ ok: true }) } as any;
      }
      const body = JSON.parse(String(init?.body || "{}"));
      uploadedOrder.push(body.idempotencyKey);
      return { ok: true, status: 200, json: async () => ({ success: true, sale: { id: body.transactionId }, conflicts: [] }) } as any;
    });

    const engine = new OfflinePosSyncEngine({
      fetchFn: fetchMock,
      getAccessToken: async () => "valid-jwt",
      probeIntervalMs: 0,
    });

    for (let i = 1; i <= 60; i++) {
      await engine.queueSaleOffline(sampleSaleInput(100 + i, CASHIER_1));
    }

    const res = await engine.syncPendingQueue(BIZ_ID, CASHIER_1);
    expect(res.synced).toBe(60);
    expect(res.failed).toBe(0);
    expect(uploadedOrder).toHaveLength(60);
    expect(uploadedOrder[0]).toBe("pos_off_tx_101");
    expect(uploadedOrder[59]).toBe("pos_off_tx_160");
    engine.dispose();
  });
});

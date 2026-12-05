// @vitest-environment node
/**
 * GeFlow AI — Backend Offline-First POS Sync API, Security, Idempotency & Conflict Reconciliation Tests
 * Covers Test Cases 8, 9, 10, 12 (server batch) + Auth/Tenant/Role/Sensitive-Data Security Invariants.
 */

import fs from "fs";
import http from "http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as supabaseModule from "../supabase";
import { businessDataSyncService } from "../team/businessDataSyncService";
import { teamService } from "../team/teamService";
import { offlineTransactionSyncService } from "./offlineTransactionSyncService";
import { app as mainExpressApp } from "../../../server.impl";

function makeUnsignedJwt(payload: Record<string, any>): string {
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.`;
}

async function startTestHttpServer() {
  const server = http.createServer(mainExpressApp);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as any).port;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("Offline-First POS Backend Sync API — Idempotency, Security, Transient Outage & Multi-Device Conflicts", () => {
  const BIZ_A = "00000000-0000-4000-a000-000000000f01";
  const BIZ_B = "00000000-0000-4000-b000-000000000f02";
  const OWNER_A = "usr-offpos-owner-a";
  const CASHIER_A = "usr-offpos-cashier-a";
  const INVENTORY_A = "usr-offpos-inventory-a";
  const OWNER_B = "usr-offpos-owner-b";

  const PROD_WATER_ID = "11111111-1111-4111-8111-111111111f01";
  const PROD_LIMITED_ID = "22222222-2222-4222-8222-222222222f02";
  const PROD_BIZ_B_ID = "33333333-3333-4333-8333-333333333f03";

  let httpServer: { baseUrl: string; close: () => Promise<void> };
  let memProducts: Record<string, any> = {};
  let memSales: Record<string, any> = {};
  let memSaleItems: any[] = [];
  let memStockMovements: any[] = [];
  let simulateSalesInsertFailure = false;

  const TOKEN_OWNER_A = makeUnsignedJwt({ sub: OWNER_A, email: "owner-a@geflow.test" });
  const TOKEN_CASHIER_A = makeUnsignedJwt({ sub: CASHIER_A, email: "cashier-a@geflow.test" });
  const TOKEN_INVENTORY_A = makeUnsignedJwt({ sub: INVENTORY_A, email: "inv-a@geflow.test" });
  const TOKEN_OWNER_B = makeUnsignedJwt({ sub: OWNER_B, email: "owner-b@geflow.test" });

  beforeAll(async () => {
    vi.spyOn(fs, "writeFileSync").mockImplementation(() => undefined as any);
    vi.spyOn(fs, "mkdirSync").mockImplementation(() => undefined as any);
    vi.spyOn(teamService, "persist").mockImplementation(() => {});
    vi.spyOn(teamService, "refresh").mockImplementation(() => {});
    vi.spyOn(businessDataSyncService, "persist").mockImplementation(() => {});

    vi.spyOn(supabaseModule.serverSupabase.auth, "getUser").mockImplementation(async (jwt?: string) => {
      if (!jwt) return { data: { user: null }, error: { message: "No JWT" } as any } as any;
      try {
        const payloadB64 = jwt.split(".")[1];
        const decoded = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf-8"));
        return {
          data: { user: { id: decoded.sub, email: decoded.email || `${decoded.sub}@geflow.test` } as any },
          error: null,
        };
      } catch {
        return { data: { user: null }, error: { message: "Invalid JWT" } as any } as any;
      }
    });

    vi.spyOn(supabaseModule.serverSupabase, "from").mockImplementation((table: string): any => {
      const filters: Array<{ col: string; val: any; op: string }> = [];
      let pendingInsert: any = null;
      let pendingUpdate: any = null;

      const exec = async () => {
        if (table === "sales") {
          if (pendingInsert) {
            if (simulateSalesInsertFailure) {
              return { data: null, error: { code: "08006", message: "PostgreSQL connection timeout" } };
            }
            const rows = Array.isArray(pendingInsert) ? pendingInsert : [pendingInsert];
            for (const r of rows) {
              if (memSales[r.id]) {
                return { data: null, error: { code: "23505", message: "duplicate key value violates unique constraint" } };
              }
              memSales[r.id] = { ...r };
            }
            return { data: rows[0], error: null };
          }
          let list = Object.values(memSales);
          for (const f of filters) {
            if (f.op === "eq") list = list.filter((x) => x[f.col] === f.val);
          }
          return { data: list, error: null };
        }

        if (table === "sale_items") {
          if (pendingInsert) {
            const rows = Array.isArray(pendingInsert) ? pendingInsert : [pendingInsert];
            memSaleItems.push(...rows);
            return { data: rows, error: null };
          }
          return { data: memSaleItems, error: null };
        }

        if (table === "stock_movements") {
          if (pendingInsert) {
            const rows = Array.isArray(pendingInsert) ? pendingInsert : [pendingInsert];
            memStockMovements.push(...rows);
            return { data: rows, error: null };
          }
          return { data: memStockMovements, error: null };
        }

        if (table === "products") {
          let list = Object.values(memProducts);
          for (const f of filters) {
            if (f.op === "eq") list = list.filter((x) => x[f.col] === f.val);
            if (f.op === "in") list = list.filter((x) => Array.isArray(f.val) && f.val.includes(x[f.col]));
          }
          if (pendingUpdate) {
            list.forEach((x) => {
              memProducts[x.id] = { ...x, ...pendingUpdate };
            });
            return { data: list, error: null };
          }
          return { data: list, error: null };
        }

        if (table === "businesses") {
          const allBiz = [
            { id: BIZ_A, business_name: "Offline Alpha Store", owner_user_id: OWNER_A, category_id: "CAT-001", status: "active" },
            { id: BIZ_B, business_name: "Offline Beta Store", owner_user_id: OWNER_B, category_id: "CAT-001", status: "active" },
          ];
          let list = [...allBiz];
          for (const f of filters) {
            if (f.op === "eq") list = list.filter((x: any) => x[f.col] === f.val);
          }
          return { data: list, count: list.length, error: null };
        }

        return { data: [], error: null };
      };

      const chain: any = {
        select: () => chain,
        eq: (col: string, val: any) => {
          filters.push({ col, val, op: "eq" });
          return chain;
        },
        in: (col: string, val: any[]) => {
          filters.push({ col, val, op: "in" });
          return chain;
        },
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => {
          const r = await exec();
          return { data: Array.isArray(r.data) ? r.data[0] || null : r.data, error: r.error };
        },
        single: async () => {
          const r = await exec();
          return { data: Array.isArray(r.data) ? r.data[0] || null : r.data, error: r.error };
        },
        insert: (row: any) => {
          pendingInsert = row;
          return chain;
        },
        update: (patch: any) => {
          pendingUpdate = patch;
          return chain;
        },
        then: (resolve: any, reject: any) => exec().then(resolve, reject),
      };
      return chain;
    });

    const memberships = (teamService as any).store.memberships;
    memberships.push(
      {
        id: "mem-offpos-cashier-a",
        businessId: BIZ_A,
        businessName: "Offline Alpha Store",
        ownerId: OWNER_A,
        userId: CASHIER_A,
        userEmail: "cashier-a@geflow.test",
        userName: "Cashier A",
        role: "cashier",
        permissions: ["pos", "inventory"],
        isActive: true,
        status: "active",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      {
        id: "mem-offpos-inv-a",
        businessId: BIZ_A,
        businessName: "Offline Alpha Store",
        ownerId: OWNER_A,
        userId: INVENTORY_A,
        userEmail: "inv-a@geflow.test",
        userName: "Inventory Staff",
        role: "inventory",
        permissions: ["inventory", "purchases"],
        isActive: true,
        status: "active",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
    );

    httpServer = await startTestHttpServer();
  });

  beforeEach(() => {
    offlineTransactionSyncService.resetForTests();
    simulateSalesInsertFailure = false;
    memSales = {};
    memSaleItems = [];
    memStockMovements = [];
    memProducts = {
      [PROD_WATER_ID]: {
        id: PROD_WATER_ID,
        business_id: BIZ_A,
        owner_user_id: OWNER_A,
        name: "Sparkling Water 500ml",
        retail_price: 100,
        purchase_cost: 60,
        stock_units: 100,
        status: "active",
      },
      [PROD_LIMITED_ID]: {
        id: PROD_LIMITED_ID,
        business_id: BIZ_A,
        owner_user_id: OWNER_A,
        name: "Limited Espresso Pack",
        retail_price: 500,
        purchase_cost: 300,
        stock_units: 2,
        status: "active",
      },
      [PROD_BIZ_B_ID]: {
        id: PROD_BIZ_B_ID,
        business_id: BIZ_B,
        owner_user_id: OWNER_B,
        name: "Foreign Tenant Item",
        retail_price: 200,
        purchase_cost: 100,
        stock_units: 25,
        status: "active",
      },
    };

    const unitA = businessDataSyncService.getOrCreateBusinessUnit(BIZ_A, OWNER_A, "Offline Alpha Store");
    unitA.products = [
      { ...memProducts[PROD_WATER_ID] },
      { ...memProducts[PROD_LIMITED_ID] },
    ];
    unitA.sales = [];
    unitA.sale_items = [];
    unitA.stock_movements = [];

    const unitB = businessDataSyncService.getOrCreateBusinessUnit(BIZ_B, OWNER_B, "Offline Beta Store");
    unitB.products = [{ ...memProducts[PROD_BIZ_B_ID] }];
    unitB.sales = [];
    unitB.sale_items = [];
  });

  afterAll(async () => {
    if (httpServer) await httpServer.close();
    vi.restoreAllMocks();
  });

  function buildPayload(overrides: Partial<any> = {}) {
    const key = overrides.idempotencyKey || `idem-${Math.random().toString(36).slice(2, 10)}`;
    return {
      idempotencyKey: key,
      transactionId: key,
      businessId: BIZ_A,
      branchId: BIZ_A,
      createdAt: new Date().toISOString(),
      cashierName: "Cashier A",
      sale: {
        invoice_no: `INV-${key.slice(-6)}`,
        receipt_no: `INV-${key.slice(-6)}`,
        subtotal: 200,
        discount: 0,
        tax: 0,
        total: 200,
        profit: 80,
        payment_method: "Cash",
        currency: "PKR",
      },
      items: [
        {
          product_id: PROD_WATER_ID,
          product_name: "Sparkling Water 500ml",
          quantity: 2,
          unit_price: 100,
          unit_cost: 60,
          deductionUnits: 2,
        },
      ],
      payment: {
        methodId: "cash",
        methodType: "cash",
        methodName: "Cash",
        cashGiven: 200,
        changeDue: 0,
        isOfflineCash: true,
      },
      ...overrides,
    };
  }

  it("enforces authentication, tenant isolation, role checks, sensitive payment field scrubbing, and cross-tenant product ownership", async () => {
    // 1. Unauthenticated caller -> 401
    const unauth = await fetch(`${httpServer.baseUrl}/api/pos/offline-sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildPayload()),
    });
    expect(unauth.status).toBe(401);

    const unauthConf = await fetch(`${httpServer.baseUrl}/api/pos/offline-conflicts?businessId=${BIZ_A}`);
    expect(unauthConf.status).toBe(401);

    // 2. Cross-tenant authenticated user (OWNER_B -> BIZ_A) -> 403
    const crossTenant = await fetch(`${httpServer.baseUrl}/api/pos/offline-sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN_OWNER_B}` },
      body: JSON.stringify(buildPayload()),
    });
    expect(crossTenant.status).toBe(403);

    // 3. Unauthorized role ('inventory' staff submitting POS sale) -> 403
    const roleDenied = await fetch(`${httpServer.baseUrl}/api/pos/offline-sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN_INVENTORY_A}` },
      body: JSON.stringify(buildPayload()),
    });
    expect(roleDenied.status).toBe(403);

    // 4. Sensitive card fields (cardNumber, cvv, pin) -> 400 rejection
    const sensitivePayload = buildPayload();
    (sensitivePayload.payment as any).cvv = "999";
    (sensitivePayload.payment as any).cardNumber = "4111222233334444";
    const sensRes = await fetch(`${httpServer.baseUrl}/api/pos/offline-sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN_CASHIER_A}` },
      body: JSON.stringify(sensitivePayload),
    });
    expect(sensRes.status).toBe(400);
    const sensJson = await sensRes.json();
    expect(sensJson.code).toBe("SENSITIVE_PAYMENT_DATA_REJECTED");

    // 5. Foreign product belonging to BIZ_B submitted under BIZ_A -> 400 ORG_PRODUCT_MISMATCH
    const foreignProductPayload = buildPayload({
      items: [
        {
          product_id: PROD_BIZ_B_ID,
          product_name: "Foreign Tenant Item",
          quantity: 1,
          unit_price: 200,
          deductionUnits: 1,
        },
      ],
    });
    const prodMismatchRes = await fetch(`${httpServer.baseUrl}/api/pos/offline-sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN_OWNER_A}` },
      body: JSON.stringify(foreignProductPayload),
    });
    expect(prodMismatchRes.status).toBe(400);
    const prodMismatchJson = await prodMismatchRes.json();
    expect(prodMismatchJson.code).toBe("ORG_PRODUCT_MISMATCH");

    // Stock remained completely untouched
    expect(memProducts[PROD_WATER_ID].stock_units).toBe(100);
    expect(Object.keys(memSales)).toHaveLength(0);
  });

  it("Test Case 8: prevents duplicate sale creation & double stock deduction on sequential and concurrent idempotency replays", async () => {
    const sharedKey = "pos_off_idem_replay_001";
    const payload = buildPayload({ idempotencyKey: sharedKey });

    // Fire 2 concurrent requests with identical idempotencyKey
    const [r1, r2] = await Promise.all([
      fetch(`${httpServer.baseUrl}/api/pos/offline-sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN_CASHIER_A}` },
        body: JSON.stringify(payload),
      }),
      fetch(`${httpServer.baseUrl}/api/pos/offline-sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN_CASHIER_A}` },
        body: JSON.stringify(payload),
      }),
    ]);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    const j1 = await r1.json();
    const j2 = await r2.json();
    expect(j1.success).toBe(true);
    expect(j2.success).toBe(true);
    expect(j1.sale.id).toBe(j2.sale.id);
    expect(j1.duplicate || j2.duplicate).toBe(true);

    // Fire 3rd sequential replay after cache populated
    const r3 = await fetch(`${httpServer.baseUrl}/api/pos/offline-sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN_CASHIER_A}` },
      body: JSON.stringify(payload),
    });
    expect(r3.status).toBe(200);
    const j3 = await r3.json();
    expect(j3.duplicate).toBe(true);

    // Strictly ONE sale persisted and strictly ONE 2-unit deduction (100 -> 98)
    expect(Object.keys(memSales)).toHaveLength(1);
    expect(memProducts[PROD_WATER_ID].stock_units).toBe(98);
    expect(memStockMovements).toHaveLength(1);
  });

  it("Test Case 9: returns 503 on transient DB failure without poisoning idempotency registry, then succeeds cleanly on retry", async () => {
    simulateSalesInsertFailure = true;
    const key = "pos_off_db_outage_retry_01";
    const payload = buildPayload({ idempotencyKey: key });

    const failRes = await fetch(`${httpServer.baseUrl}/api/pos/offline-sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN_CASHIER_A}` },
      body: JSON.stringify(payload),
    });
    expect(failRes.status).toBe(503);
    const failJson = await failRes.json();
    expect(failJson.success).toBe(false);
    expect(failJson.code).toBe("DB_TRANSIENT_FAILURE");
    expect(Object.keys(memSales)).toHaveLength(0);
    expect(memProducts[PROD_WATER_ID].stock_units).toBe(100);

    // DB recovers -> retry succeeds once cleanly
    simulateSalesInsertFailure = false;
    const retryRes = await fetch(`${httpServer.baseUrl}/api/pos/offline-sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN_CASHIER_A}` },
      body: JSON.stringify(payload),
    });
    expect(retryRes.status).toBe(200);
    const retryJson = await retryRes.json();
    expect(retryJson.success).toBe(true);
    expect(retryJson.duplicate).toBe(false);
    expect(Object.keys(memSales)).toHaveLength(1);
    expect(memProducts[PROD_WATER_ID].stock_units).toBe(98);
  });

  it("Test Case 10: preserves offline sale on multi-device stock shortage, logs conflict, restricts cashier resolution (403), and lets owner restock & resolve (200)", async () => {
    // Limited product has 2 units on server; offline terminal sold 5 units
    const oversellPayload = buildPayload({
      idempotencyKey: "pos_off_conflict_shortage_01",
      sale: {
        invoice_no: "INV-CONF-01",
        receipt_no: "INV-CONF-01",
        subtotal: 2500,
        discount: 0,
        tax: 0,
        total: 2500,
        profit: 1000,
        payment_method: "Cash",
        currency: "PKR",
      },
      items: [
        {
          product_id: PROD_LIMITED_ID,
          product_name: "Limited Espresso Pack",
          quantity: 5,
          unit_price: 500,
          unit_cost: 300,
          deductionUnits: 5,
        },
      ],
      payment: { methodId: "cash", methodType: "cash", methodName: "Cash", cashGiven: 2500, changeDue: 0, isOfflineCash: true },
    });

    const syncRes = await fetch(`${httpServer.baseUrl}/api/pos/offline-sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN_CASHIER_A}` },
      body: JSON.stringify(oversellPayload),
    });
    expect(syncRes.status).toBe(200);
    const syncJson = await syncRes.json();
    expect(syncJson.success).toBe(true);
    expect(syncJson.hasStockConflict).toBe(true);
    expect(syncJson.conflicts).toHaveLength(1);
    expect(syncJson.conflicts[0]).toMatchObject({
      productId: PROD_LIMITED_ID,
      requestedUnits: 5,
      availableBefore: 2,
      availableAfter: 0,
      shortageUnits: 3,
      status: "unresolved",
    });

    // Original sale preserved & stock clamped cleanly to 0
    expect(Object.keys(memSales)).toHaveLength(1);
    expect(memProducts[PROD_LIMITED_ID].stock_units).toBe(0);

    // Fetch conflicts endpoint
    const listRes = await fetch(`${httpServer.baseUrl}/api/pos/offline-conflicts?businessId=${BIZ_A}`, {
      headers: { Authorization: `Bearer ${TOKEN_CASHIER_A}` },
    });
    expect(listRes.status).toBe(200);
    const listJson = await listRes.json();
    expect(listJson.conflicts).toHaveLength(1);
    const conflictId = listJson.conflicts[0].id;

    // Cashier is forbidden (403) from resolving stock conflicts
    const cashierResolveRes = await fetch(`${httpServer.baseUrl}/api/pos/offline-conflicts/${conflictId}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN_CASHIER_A}` },
      body: JSON.stringify({ businessId: BIZ_A, resolution: "resolved_restocked", restockQuantity: 5 }),
    });
    expect(cashierResolveRes.status).toBe(403);

    // Owner resolves & restocks 5 units -> 200 OK
    const ownerResolveRes = await fetch(`${httpServer.baseUrl}/api/pos/offline-conflicts/${conflictId}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN_OWNER_A}` },
      body: JSON.stringify({
        businessId: BIZ_A,
        resolution: "resolved_restocked",
        restockQuantity: 5,
        note: "Emergency restock received",
      }),
    });
    expect(ownerResolveRes.status).toBe(200);
    const ownerResolveJson = await ownerResolveRes.json();
    expect(ownerResolveJson.success).toBe(true);
    expect(ownerResolveJson.conflict.status).toBe("resolved_restocked");
    expect(memProducts[PROD_LIMITED_ID].stock_units).toBe(5);
  });

  it("Test Case 12 (Server Batch): processes 60 sequential offline transactions cleanly with exact cumulative inventory deductions", async () => {
    memProducts[PROD_WATER_ID].stock_units = 200;
    businessDataSyncService.getOrCreateBusinessUnit(BIZ_A, OWNER_A).products[0].stock_units = 200;

    for (let i = 1; i <= 60; i++) {
      const payload = buildPayload({
        idempotencyKey: `pos_off_batch60_${i}`,
        items: [
          {
            product_id: PROD_WATER_ID,
            product_name: "Sparkling Water 500ml",
            quantity: 1,
            unit_price: 100,
            unit_cost: 60,
            deductionUnits: 1,
          },
        ],
        sale: {
          invoice_no: `INV-B60-${i}`,
          receipt_no: `INV-B60-${i}`,
          subtotal: 100,
          discount: 0,
          tax: 0,
          total: 100,
          profit: 40,
          payment_method: "Cash",
          currency: "PKR",
        },
        payment: { methodId: "cash", methodType: "cash", methodName: "Cash", cashGiven: 100, changeDue: 0, isOfflineCash: true },
      });

      const res = await fetch(`${httpServer.baseUrl}/api/pos/offline-sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN_CASHIER_A}` },
        body: JSON.stringify(payload),
      });
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.duplicate).toBe(false);
    }

    expect(Object.keys(memSales)).toHaveLength(60);
    expect(memProducts[PROD_WATER_ID].stock_units).toBe(140);
  });
});

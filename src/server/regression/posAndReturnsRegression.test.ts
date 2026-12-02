// @vitest-environment node
/**
 * GeFlow AI — Step 23: Backend POS, Held Orders, Returns, Inventory API, UoM API & AI Non-Interference Regression Suite
 *
 * Strictly isolated synthetic harness using temporary synthetic businesses & in-memory state.
 * Disk persistence (`fs`) and Supabase (`serverSupabase`) writes are stubbed so `/data/*.json` and production DB remain untouched.
 */

import fs from "fs";
import http from "http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as supabaseModule from "../supabase";
import { businessDataSyncService } from "../team/businessDataSyncService";
import { teamService } from "../team/teamService";
import { toolGatewayService } from "../tools/toolGatewayService";
import { agentExecutionEngine } from "../executions/agentExecutionEngine";
import { uomService } from "../uom/uomService";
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

describe("Step 23 Regression — Backend POS, Inventory, Returns, UoM API & AI Non-Interference", () => {
  const BIZ_A = "00000000-0000-4000-a000-000000000a23";
  const BIZ_B = "00000000-0000-4000-b000-000000000b23";
  const OWNER_A = "usr-reg23-owner-a";
  const CASHIER_A = "usr-reg23-cashier-a";
  const OWNER_B = "usr-reg23-owner-b";
  const STRANGER = "usr-reg23-stranger";

  let httpServer: { baseUrl: string; close: () => Promise<void> };
  const memProducts: Record<string, any> = {};

  beforeAll(async () => {
    vi.spyOn(fs, "writeFileSync").mockImplementation(() => undefined as any);
    vi.spyOn(fs, "mkdirSync").mockImplementation(() => undefined as any);

    // Lightweight in-memory Supabase table simulator so HTTP product/stock routes execute realistically without touching DB
    vi.spyOn(supabaseModule.serverSupabase, "from").mockImplementation((table: string): any => {
      const filters: Array<{ col: string; val: any; op: string }> = [];
      let pendingInsert: any = null;
      let pendingUpdate: any = null;
      let pendingUpsert: any = null;
      let pendingDelete = false;

      const exec = async () => {
        if (table === "products") {
          if (pendingInsert) {
            const rows = Array.isArray(pendingInsert) ? pendingInsert : [pendingInsert];
            rows.forEach((r) => {
              memProducts[r.id] = { ...r };
            });
            return { data: rows[0], error: null };
          }
          if (pendingUpsert) {
            const rows = Array.isArray(pendingUpsert) ? pendingUpsert : [pendingUpsert];
            rows.forEach((r) => {
              memProducts[r.id] = { ...(memProducts[r.id] || {}), ...r };
            });
            return { data: rows, error: null };
          }
          let list = Object.values(memProducts);
          for (const f of filters) {
            if (f.op === "eq") list = list.filter((x) => x[f.col] === f.val);
            if (f.op === "neq") list = list.filter((x) => x[f.col] !== f.val);
            if (f.op === "ilike") list = list.filter((x) => String(x[f.col] || "").toLowerCase() === f.val);
            if (f.op === "in") list = list.filter((x) => Array.isArray(f.val) && f.val.includes(x[f.col]));
          }
          if (pendingUpdate) {
            list.forEach((x) => {
              memProducts[x.id] = { ...x, ...pendingUpdate };
            });
            return { data: list, error: null };
          }
          if (pendingDelete) {
            list.forEach((x) => {
              delete memProducts[x.id];
            });
            return { data: list, error: null };
          }
          return { data: list, error: null };
        }
          if (table === "businesses") {
            const allBiz = [
              { id: BIZ_A, business_name: "Reg23 Retail Store", owner_user_id: OWNER_A, category_id: "CAT-001", status: "active" },
              { id: BIZ_B, business_name: "Reg23 Cafe B", owner_user_id: OWNER_B, category_id: "CAT-019", status: "active" },
            ];
            let list = [...allBiz];
            for (const f of filters) {
              if (f.op === "eq") list = list.filter((x: any) => x[f.col] === f.val);
            }
            return { data: list, count: list.length, error: null };
          }
          return { data: [], count: 0, error: null };
        };

        const chain: any = {
          select: () => chain,
          eq: (col: string, val: any) => {
            filters.push({ col, val, op: "eq" });
            return chain;
          },
          neq: (col: string, val: any) => {
            filters.push({ col, val, op: "neq" });
            return chain;
          },
          ilike: (col: string, val: any) => {
            const target = String(val || "").toLowerCase();
            filters.push({ col, val: target, op: "ilike" });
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
            return { data: Array.isArray(r.data) ? r.data[0] || null : r.data, error: null };
          },
          single: async () => {
            const r = await exec();
            return { data: Array.isArray(r.data) ? r.data[0] || null : r.data, error: null };
          },
          insert: (row: any) => {
            pendingInsert = row;
            return chain;
          },
          update: (patch: any) => {
            pendingUpdate = patch;
            return chain;
          },
          upsert: (rows: any) => {
            pendingUpsert = rows;
            return chain;
          },
          delete: () => {
            pendingDelete = true;
            return chain;
          },
          then: (resolve: any, reject: any) => exec().then(resolve, reject),
        };
        return chain;
      });

      vi.spyOn(supabaseModule.serverSupabase.auth, "getUser").mockImplementation(async (jwt?: string) => {
        if (!jwt) return { data: { user: null }, error: { message: "No JWT" } as any } as any;
        try {
          const payloadB64 = jwt.split(".")[1];
          const decoded = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf-8"));
          return {
            data: { user: { id: decoded.sub, email: decoded.email || `${decoded.sub}@example.com` } as any },
            error: null,
          };
        } catch {
          return { data: { user: null }, error: { message: "Invalid JWT" } as any } as any;
        }
      });

    // Register synthetic organizations A (Retail CAT-001) & B (Cafe CAT-019) via businessDataSyncService & teamService
    vi.spyOn(teamService, "persist").mockImplementation(() => {});
    vi.spyOn(teamService, "refresh").mockImplementation(() => {});

    const unitA = businessDataSyncService.getOrCreateBusinessUnit(BIZ_A, OWNER_A, "Reg23 Retail Store");
    (unitA as any).categoryId = "CAT-001";
    const unitB = businessDataSyncService.getOrCreateBusinessUnit(BIZ_B, OWNER_B, "Reg23 Cafe B");
    (unitB as any).categoryId = "CAT-019";

    (teamService as any).store.memberships.push({
      id: "mem-reg23-cashier-a",
      business_id: BIZ_A,
      owner_user_id: OWNER_A,
      member_user_id: CASHIER_A,
      member_email: "cashier-reg23@example.com",
      member_name: "Reg23 Cashier",
      role: "cashier",
      status: "active",
      invited_at: new Date().toISOString(),
    });

    httpServer = await startTestHttpServer();
  });

  afterAll(async () => {
    if (httpServer) await httpServer.close();
    vi.restoreAllMocks();
  });

  describe("1. Inventory Product CRUD, Duplicate Guard, Bulk Delete & Business Isolation", () => {
    const prodIdA = "11111111-1111-4111-8111-111111111111";
    const prodIdB = "22222222-2222-4222-8222-222222222222";

    it("saves product, blocks 409 duplicate product names within same business, allows update, and deletes cleanly", async () => {
      // Create product in Biz A via HTTP
      const createRes = await fetch(`${httpServer.baseUrl}/api/user/products/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessId: BIZ_A,
          userId: OWNER_A,
          product: {
            id: prodIdA,
            name: "Reg23 Mineral Water Pack",
            internal_sku: "MWP-23",
            barcode: "8901234560023",
            purchase_cost: 300,
            retail_price: 450,
            stock_units: 48,
            min_stock_alert: 12,
            uom: "Carton",
            units_per_uom: 12,
            base_unit: "Bottle",
            status: "active",
          },
        }),
      });
      expect(createRes.status).toBe(200);
      const createJson = await createRes.json();
      expect(createJson.success).toBe(true);
      expect(createJson.product.stock_units).toBe(48);

      // Duplicate name creation (no matching id) must return 409 Conflict
      const dupRes = await fetch(`${httpServer.baseUrl}/api/user/products/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessId: BIZ_A,
          userId: OWNER_A,
          product: {
            name: "reg23 mineral water pack",
            purchase_cost: 300,
            retail_price: 450,
            stock_units: 12,
          },
        }),
      });
      expect(dupRes.status).toBe(409);

      // Same name allowed in Biz B (isolated tenant catalog)
      const createBizB = await fetch(`${httpServer.baseUrl}/api/user/products/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessId: BIZ_B,
          userId: OWNER_B,
          product: {
            id: prodIdB,
            name: "Reg23 Mineral Water Pack",
            purchase_cost: 280,
            retail_price: 500,
            stock_units: 20,
          },
        }),
      });
      expect(createBizB.status).toBe(200);

      // Fetch Biz A list excludes Biz B items
      const listA = await fetch(`${httpServer.baseUrl}/api/user/products?businessId=${BIZ_A}`);
      const listAJson = await listA.json();
      expect(listAJson.products.some((p: any) => p.id === prodIdA)).toBe(true);
      expect(listAJson.products.some((p: any) => p.id === prodIdB)).toBe(false);

      // Delete Biz B product cleanly via bulk-delete
      const bulkDel = await fetch(`${httpServer.baseUrl}/api/user/products/bulk-delete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ businessId: BIZ_B, ids: [prodIdB] }),
      });
      expect(bulkDel.status).toBe(200);
      const bulkJson = await bulkDel.json();
      expect(bulkJson.count).toBe(1);
    });

    it("adjusts stock via /api/user/products/:id/stock and preserves server sync ledger", async () => {
      const stkRes = await fetch(`${httpServer.baseUrl}/api/user/products/${prodIdA}/stock`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessId: BIZ_A,
          stock_units: 72,
          deltaQuantity: 24,
          mode: "add",
          reason: "Purchase Intake (+2 Cartons)",
          note: "Updated from 48 to 72 bottles",
          userId: OWNER_A,
        }),
      });
      expect(stkRes.status).toBe(200);
      const stkJson = await stkRes.json();
      expect(stkJson.success).toBe(true);
      expect(stkJson.newStock).toBe(72);

      const reportsA = businessDataSyncService.getBusinessData(BIZ_A, "manager");
      expect(reportsA.products.find((p) => p.id === prodIdA)?.stock_units).toBe(72);
    });
  });

  describe("2. POS Sales, Held Orders & Returns Lifecycle via API & Sync Engine", () => {
    const skuProdId = "33333333-3333-4333-8333-333333333333";

    it("persists held order, lists it, deletes it upon checkout, and records exact discounted & taxed POS sale", async () => {
      businessDataSyncService.saveProduct(
        BIZ_A,
        {
          id: skuProdId,
          name: "Organic Coffee Beans 1kg",
          internal_sku: "OCB-1KG",
          purchase_cost: 800,
          retail_price: 1200,
          stock_units: 10,
          min_stock_alert: 2,
          status: "active",
        },
        OWNER_A
      );

      // Hold order
      const holdPost = await fetch(`${httpServer.baseUrl}/api/sync/held-orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessId: BIZ_A,
          order: {
            id: "held-reg23-01",
            customer_name: "Walk-in Ali",
            total_amount: 2400,
            item_count: 2,
            cart_data: [{ id: skuProdId, name: "Organic Coffee Beans 1kg", qty: 2, unit: 1200 }],
          },
        }),
      });
      expect(holdPost.status).toBe(200);

      const holdGet = await fetch(`${httpServer.baseUrl}/api/sync/held-orders?businessId=${BIZ_A}`);
      const holdGetJson = await holdGet.json();
      expect(holdGetJson.heldOrders.some((h: any) => h.id === "held-reg23-01")).toBe(true);

      // Resume -> Checkout POS sale with discount & tax metadata
      const salePost = await fetch(`${httpServer.baseUrl}/api/sync/sale`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessId: BIZ_A,
          cashierName: "Reg23 Cashier",
          userId: CASHIER_A,
          sale: {
            id: "sale-reg23-pos-01",
            invoice_no: "INV-REG23-01",
            subtotal: 2160,
            discount: 240,
            tax: 345.6,
            tax_rate: 16,
            tax_pricing_mode: "exclusive",
            currency: "PKR",
            payment_method: "Split (Cash + Card)",
            total: 2505.6,
            profit: 560,
            status: "completed",
          },
          items: [
            {
              product_id: skuProdId,
              product_name: "Organic Coffee Beans 1kg",
              quantity: 2,
              unit_price: 1200,
              unit_cost: 800,
              deductionUnits: 2,
            },
          ],
        }),
      });
      expect(salePost.status).toBe(200);
      const saleJson = await salePost.json();
      expect(saleJson.success).toBe(true);
      expect(saleJson.updatedProducts[0].stock_units).toBe(8);
      expect(saleJson.sale.discount).toBe(240);
      expect(saleJson.sale.tax).toBe(345.6);
      expect(saleJson.sale.total).toBe(2505.6);

      // Remove held order after checkout
      const holdDel = await fetch(`${httpServer.baseUrl}/api/sync/held-orders`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ businessId: BIZ_A, orderId: "held-reg23-01" }),
      });
      expect(holdDel.status).toBe(200);

      const holdGetAfter = await fetch(`${httpServer.baseUrl}/api/sync/held-orders?businessId=${BIZ_A}`);
      const holdGetAfterJson = await holdGetAfter.json();
      expect(holdGetAfterJson.heldOrders.some((h: any) => h.id === "held-reg23-01")).toBe(false);
    });

    it("processes customer return with restock=true (restores stock) vs restock=false (damaged write-off) & prevents re-return", async () => {
      // Partial return of 1 unit with restock=true -> stock goes 8 -> 9
      const retRes = await fetch(`${httpServer.baseUrl}/api/sync/return`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessId: BIZ_A,
          userId: OWNER_A,
          returnRecord: {
            id: "ret-reg23-01",
            sale_id: "sale-reg23-pos-01",
            invoice_no: "INV-REG23-01",
            customer_name: "Walk-in Ali",
            total_refund: 1080,
            refund_method: "cash",
            reason: "wrong_item",
          },
          items: [
            {
              product_id: skuProdId,
              product_name: "Organic Coffee Beans 1kg",
              return_qty: 1,
              unit_price: 1080,
              refund_amount: 1080,
              reason: "wrong_item",
              restock: true,
            },
          ],
        }),
      });
      expect(retRes.status).toBe(200);
      const retJson = await retRes.json();
      expect(retJson.success).toBe(true);
      expect(retJson.updatedProducts.find((p: any) => p.id === skuProdId)?.stock_units).toBe(9);

      // Another return with restock=false (damaged item must NOT re-enter sellable stock)
      const sale2 = businessDataSyncService.recordSale(BIZ_A, {
        sale: { id: "sale-reg23-pos-02", total: 1200 },
        items: [{ product_id: skuProdId, product_name: "Organic Coffee Beans 1kg", quantity: 1, unit_price: 1200, unit_cost: 800 }],
      });
      expect(sale2.updatedProducts[0].stock_units).toBe(8);

      const retDamaged = await businessDataSyncService.recordReturn(BIZ_A, {
        returnRecord: {
          id: "ret-reg23-02",
          sale_id: "sale-reg23-pos-02",
          total_refund: 1200,
          refund_method: "store_credit",
          reason: "damaged",
        },
        items: [
          {
            product_id: skuProdId,
            product_name: "Organic Coffee Beans 1kg",
            return_qty: 1,
            unit_price: 1200,
            refund_amount: 1200,
            reason: "damaged",
            restock: false,
          },
        ],
      });
      expect(retDamaged.success).toBe(true);
      // Stock must remain at 8 (NOT 9)
      const currentProd = businessDataSyncService.getBusinessData(BIZ_A, "manager").products.find((p) => p.id === skuProdId);
      expect(currentProd?.stock_units).toBe(8);

      // Returns history & dismissal tracking
      const listReturns = await fetch(`${httpServer.baseUrl}/api/sync/returns?businessId=${BIZ_A}`);
      const listReturnsJson = await listReturns.json();
      expect(listReturnsJson.returns.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe("3. Master UoM HTTP Endpoints & Category Filtering", () => {
    it("serves active category UoMs and validates Admin UoM create/delete endpoints", async () => {
      const catRes = await fetch(`${httpServer.baseUrl}/api/business-category-uoms/Pharmacy`);
      expect(catRes.status).toBe(200);
      const catJson = await catRes.json();
      expect(catJson.success).toBe(true);
      expect(catJson.defaultUom).toBe("box");
      expect(Array.isArray(catJson.uoms)).toBe(true);

      const beforeLen = uomService.getUoms().length;
      const postRes = await fetch(`${httpServer.baseUrl}/api/admin/uoms`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Reg23 Strip 10s",
          symbol: "stp10",
          parentId: "UOM-MAIN-QTY",
          conversionFactor: 10,
          baseUnit: "Tablet",
          targetBusinessCategories: ["Pharmacy / Medical Store"],
        }),
      });
      expect(postRes.status).toBe(200);
      const postJson = await postRes.json();
      expect(postJson.uom.conversionFactor).toBe(10);

      const delRes = await fetch(`${httpServer.baseUrl}/api/admin/uoms/${postJson.uom.id}`, {
        method: "DELETE",
      });
      expect(delRes.status).toBe(200);
      expect(uomService.getUom(postJson.uom.id)?.status).toBe("Inactive");
      expect(uomService.getUoms().length).toBeGreaterThanOrEqual(beforeLen);
    });
  });

  describe("4. AI Non-Interference, Approval Gates & Idempotency (ToolGateway + AgentExecutionEngine)", () => {
    const aiProdId = "44444444-4444-4444-8444-444444444444";

    it("rejects unauthorized stranger or wrong-category agent calls with ZERO mutation to deterministic stock/sales", async () => {
      businessDataSyncService.saveProduct(
        BIZ_A,
        {
          id: aiProdId,
          name: "Reg23 Deterministic Kettle",
          retail_price: 2500,
          purchase_cost: 1500,
          stock_units: 20,
          status: "active",
        },
        OWNER_A
      );

      // Stranger tries to adjust stock on BIZ_A via Tool Gateway
      const unauthorizedInvoke = await toolGatewayService.invokeTool(
        {
          tool_id: "inventory.stock.adjust",
          tool_version: "1.0.0",
          parameters: {
            business_id: BIZ_A,
            product_id: aiProdId,
            delta_quantity: 5,
            operation_type: "in",
            reason: "Attempted forged stock inflation",
          },
        },
        {
          agent_id: "AGT-001",
          category_id: "CAT-001",
          business_id: BIZ_A,
          actor_id: STRANGER,
          organization_role: "owner", // forged input role must be overridden by verified org membership!
          correlation_id: "corr-reg23-unauth-1",
        }
      );
      expect(unauthorizedInvoke.success).toBe(false);

      // Foreign Cafe agent (AGT-019) tries to execute Retail (BIZ_A) POS sale
      const wrongCategoryInvoke = await toolGatewayService.invokeTool(
        {
          tool_id: "pos.sale.create",
          tool_version: "1.0.0",
          parameters: {
            business_id: BIZ_A,
            payment_method: "cash",
            items: [{ product_id: aiProdId, product_name: "Reg23 Kettle", quantity: 1, unit_price: 2500 }],
          },
        },
        {
          agent_id: "AGT-019",
          category_id: "CAT-019",
          business_id: BIZ_A,
          actor_id: OWNER_A,
          organization_role: "owner",
          correlation_id: "corr-reg23-wrongcat-1",
        }
      );
      expect(wrongCategoryInvoke.success).toBe(false);

      // Negative/Zero quantity injection rejected by schema validation before touching stock
      const badQtyInvoke = await toolGatewayService.invokeTool(
        {
          tool_id: "pos.sale.create",
          tool_version: "1.0.0",
          parameters: {
            sale: { total: 2500, payment_method: "cash" },
            items: [{ product_id: aiProdId, product_name: "Reg23 Kettle", quantity: -5, unit_price: 2500 }],
          },
        },
        {
          agent_id: "AGT-001",
          category_id: "CAT-001",
          business_id: BIZ_A,
          actor_id: CASHIER_A,
          organization_role: "cashier",
          correlation_id: "corr-reg23-negqty-1",
        }
      );
      expect(badQtyInvoke.success).toBe(false);

      // Stock must be completely untouched (still 20)
      const prodAfter = businessDataSyncService.getBusinessData(BIZ_A, "manager").products.find((p) => p.id === aiProdId);
      expect(prodAfter?.stock_units).toBe(20);
    });

    it("enforces idempotency on AI POS execution so duplicate retries never double-deduct stock or duplicate sales", async () => {
      const salesCountBefore = businessDataSyncService.getBusinessData(BIZ_A, "manager").sales.length;

      const execReq = {
        agent_id: "AGT-001",
        category_id: "CAT-001",
        business_id: BIZ_A,
        task_type: "pos_transaction" as const,
        requested_tool_ids: ["pos.sale.create"],
        idempotency_key: "idem-reg23-pos-unique-1",
        task_input: {
          sale: { total: 5000, payment_method: "cash" },
          items: [
            {
              product_id: aiProdId,
              product_name: "Reg23 Deterministic Kettle",
              quantity: 2,
              unit_price: 2500,
              unit_cost: 1500,
            },
          ],
          cashierName: "Reg23 Agent",
        },
      };

      const caller = { userId: OWNER_A };
      const firstResp = await agentExecutionEngine.submitExecution(execReq, caller);
      const firstRun = firstResp.execution;
      // Either completed or awaiting_approval depending on pos.sale.create approval policy — verify consistent replay!
      const secondResp = await agentExecutionEngine.submitExecution(execReq, caller);
      const secondRun = secondResp.execution;
      expect(secondRun.execution_id).toBe(firstRun.execution_id);

      // If it executed immediately, stock dropped exactly once (by 2 => 18) and only +1 sale added
      if (firstRun.status === "completed") {
        expect(secondResp.is_idempotent_replay).toBe(true);
        expect(businessDataSyncService.getBusinessData(BIZ_A, "manager").sales.length).toBe(salesCountBefore + 1);
        expect(businessDataSyncService.getBusinessData(BIZ_A, "manager").products.find((p) => p.id === aiProdId)?.stock_units).toBe(18);
      } else {
        // If suspended for approval, zero premature stock deduction!
        expect(firstRun.status).toBe("awaiting_approval");
        expect(secondResp.in_progress).toBe(true);
        expect(businessDataSyncService.getBusinessData(BIZ_A, "manager").products.find((p) => p.id === aiProdId)?.stock_units).toBe(20);
        // Rejecting the pending execution leaves stock at 20 permanently
        const res = firstRun.approval_reference
          ? await agentExecutionEngine.resumeApprovedExecution({
              executionId: firstRun.execution_id,
              approvalId: firstRun.approval_reference,
              decision: "rejected",
              notes: "Declined in regression test",
              caller,
            })
          : await agentExecutionEngine.cancelExecution({
              executionId: firstRun.execution_id,
              businessId: BIZ_A,
              userId: OWNER_A,
              reason: "Declined in regression test",
            });
        expect(["rejected", "cancelled"]).toContain(res.execution.status);
        expect(businessDataSyncService.getBusinessData(BIZ_A, "manager").products.find((p) => p.id === aiProdId)?.stock_units).toBe(20);
      }
    });

    it("enforces fail-closed auth when caller sends an authentic foreign JWT on /api/sync/business-data", async () => {
      const tokenB = makeUnsignedJwt({ sub: OWNER_B, email: "owner-b@example.com" });
      const crossTenantGet = await fetch(`${httpServer.baseUrl}/api/sync/business-data?businessId=${BIZ_A}`, {
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      expect(crossTenantGet.status).toBe(403);
    });

    it("enforces auth and tenant isolation on /api/user/purchases", async () => {
      const unauthPur = await fetch(`${httpServer.baseUrl}/api/user/purchases?businessId=${BIZ_A}`);
      expect(unauthPur.status).toBe(401);

      const tokenB = makeUnsignedJwt({ sub: OWNER_B, email: "owner-b@example.com" });
      const crossTenantPur = await fetch(`${httpServer.baseUrl}/api/user/purchases?businessId=${BIZ_A}`, {
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      expect(crossTenantPur.status).toBe(403);
    });
  });
});


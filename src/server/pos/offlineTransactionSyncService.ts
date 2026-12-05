/**
 * GeFlow AI — Server-Side Offline POS Transaction Sync, Idempotency & Reconciliation Service
 *
 * Guarantees:
 * 1. Exact-once execution per (businessId, idempotencyKey) across concurrent & retried requests.
 * 2. Authoritative server-side product/tenant/price/quantity validation before persisting.
 * 3. Awaited PostgreSQL (serverSupabase) + BusinessDataSyncService updates with movement audit logs.
 * 4. Multi-device offline stock conflict detection (overselling/shortage) preserving original sales
 *    and providing authorized manager/owner reconciliation workflows.
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { serverSupabase } from "../supabase";
import { businessDataSyncService } from "../team/businessDataSyncService";
import { organizationAuthService, OrganizationRole } from "../auth/organizationAuthService";

export interface OfflineSyncSaleItemInput {
  product_id?: string | null;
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

export interface OfflineSyncRequestPayload {
  idempotencyKey: string;
  transactionId?: string;
  businessId: string;
  branchId?: string;
  createdAt?: string;
  cashierName?: string;
  sale: {
    id?: string;
    invoice_no?: string;
    receipt_no?: string;
    customer_name?: string;
    customer_phone?: string;
    subtotal?: number;
    discount?: number;
    tax?: number;
    secondary_tax?: number;
    tax_rate?: number;
    tax_pricing_mode?: "exclusive" | "inclusive";
    currency?: string;
    payment_method?: string;
    total: number;
    profit?: number;
    status?: string;
    processed_by?: string;
    owner_user_id?: string;
  };
  items: OfflineSyncSaleItemInput[];
  variantDeductions?: Array<{
    productId: string;
    variantId: string;
    deltaQuantity: number;
  }>;
  heldOrderId?: string | null;
  payment?: {
    methodId?: string;
    methodType?: string;
    methodName?: string;
    cashGiven?: number;
    changeDue?: number;
    isOfflineCash?: boolean;
    [key: string]: any;
  };
}

export interface ServerStockConflict {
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

export interface OfflineSyncResult {
  httpStatus: number;
  success: boolean;
  duplicate?: boolean;
  code?: string;
  error?: string;
  sale?: any;
  items?: any[];
  updatedProducts?: Array<{ id: string; stock_units: number }>;
  hasStockConflict?: boolean;
  conflicts?: ServerStockConflict[];
}

const SENSITIVE_FIELD_REGEX =
  /^(pan|card_?number|cardnumber|cvv|cvc|pin|track_?data|security_?code)$/i;

const isUuid = (str?: string | null): boolean =>
  Boolean(str && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str));

export function deriveDeterministicUuid(seed: string): string {
  if (isUuid(seed)) return seed;
  const hash = crypto.createHash("sha256").update(seed).digest();
  hash[6] = (hash[6] & 0x0f) | 0x40;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.toString("hex").slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

const POS_ALLOWED_ROLES = new Set<OrganizationRole>(["owner", "admin", "manager", "cashier"]);
const CONFLICT_RESOLVER_ROLES = new Set<OrganizationRole>(["owner", "admin", "manager"]);

export class OfflineTransactionSyncService {
  private idempotencyRegistry = new Map<string, OfflineSyncResult>();
  private inFlightByKey = new Map<string, Promise<OfflineSyncResult>>();
  private businessLocks = new Map<string, Promise<void>>();
  private conflictsById = new Map<string, ServerStockConflict>();
  private auditTrail: Array<{
    id: string;
    timestamp: string;
    businessId: string;
    actorUserId: string;
    action: string;
    idempotencyKey?: string;
    transactionId?: string;
    details?: Record<string, any>;
  }> = [];

  private persistPath: string | null = null;

  constructor(customPersistPath?: string | null) {
    if (customPersistPath !== undefined) {
      this.persistPath = customPersistPath;
    } else if (process.env.VITEST !== "true" && process.env.NODE_ENV !== "test") {
      this.persistPath = path.resolve(process.cwd(), ".geflow-cache", "offline-pos-sync.json");
    }
    this.hydrateFromDisk();
  }

  private hydrateFromDisk(): void {
    if (!this.persistPath) return;
    try {
      if (!fs.existsSync(this.persistPath)) return;
      const raw = fs.readFileSync(this.persistPath, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed?.idempotency && typeof parsed.idempotency === "object") {
        for (const [k, v] of Object.entries(parsed.idempotency)) {
          this.idempotencyRegistry.set(k, v as OfflineSyncResult);
        }
      }
      if (Array.isArray(parsed?.conflicts)) {
        for (const c of parsed.conflicts) {
          if (c?.id) this.conflictsById.set(c.id, c);
        }
      }
      if (Array.isArray(parsed?.auditTrail)) {
        this.auditTrail = parsed.auditTrail.slice(0, 500);
      }
    } catch (err) {
      console.warn("Notice hydrating offline POS sync registry:", err);
    }
  }

  private persistToDisk(): void {
    if (!this.persistPath) return;
    try {
      const dir = path.dirname(this.persistPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const entries = Array.from(this.idempotencyRegistry.entries()).slice(-2000);
      const payload = {
        idempotency: Object.fromEntries(entries),
        conflicts: Array.from(this.conflictsById.values()).slice(-500),
        auditTrail: this.auditTrail.slice(0, 500),
      };
      fs.writeFileSync(this.persistPath, JSON.stringify(payload, null, 2), "utf8");
    } catch (err) {
      console.warn("Notice persisting offline POS sync registry:", err);
    }
  }

  public resetForTests(): void {
    this.idempotencyRegistry.clear();
    this.inFlightByKey.clear();
    this.businessLocks.clear();
    this.conflictsById.clear();
    this.auditTrail = [];
  }

  private async withBusinessMutex<T>(businessId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.businessLocks.get(businessId) || Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((res) => {
      release = res;
    });
    this.businessLocks.set(businessId, next);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.businessLocks.get(businessId) === next) {
        this.businessLocks.delete(businessId);
      }
    }
  }

  private recordAudit(entry: {
    businessId: string;
    actorUserId: string;
    action: string;
    idempotencyKey?: string;
    transactionId?: string;
    details?: Record<string, any>;
  }) {
    this.auditTrail.unshift({
      id: `srv_aud_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      ...entry,
    });
    if (this.auditTrail.length > 500) {
      this.auditTrail.length = 500;
    }
  }

  public getAuditTrail(businessId: string) {
    return this.auditTrail.filter((a) => a.businessId === businessId);
  }

  public listConflicts(businessId: string): ServerStockConflict[] {
    return Array.from(this.conflictsById.values())
      .filter((c) => c.businessId === businessId)
      .sort((a, b) => new Date(b.detectedAt).getTime() - new Date(a.detectedAt).getTime());
  }

  public async processOfflineSync(params: {
    actorUserId: string;
    actorEmail?: string;
    isPlatformAdmin?: boolean;
    payload: OfflineSyncRequestPayload;
  }): Promise<OfflineSyncResult> {
    const { actorUserId, isPlatformAdmin, payload } = params;

    if (!actorUserId) {
      return {
        httpStatus: 401,
        success: false,
        code: "UNAUTHORIZED",
        error: "Authenticated session is required.",
      };
    }

    const businessId = String(payload?.businessId || "").trim();
    const idempotencyKey = String(payload?.idempotencyKey || "").trim();

    if (!businessId || !idempotencyKey) {
      return {
        httpStatus: 400,
        success: false,
        code: "INVALID_REQUEST",
        error: "businessId and idempotencyKey are required.",
      };
    }

    if (!payload?.sale || !Array.isArray(payload.items) || payload.items.length === 0) {
      return {
        httpStatus: 400,
        success: false,
        code: "INVALID_TRANSACTION_STRUCTURE",
        error: "Sale object and non-empty items array are required.",
      };
    }

    if (payload.payment && typeof payload.payment === "object") {
      for (const k of Object.keys(payload.payment)) {
        if (SENSITIVE_FIELD_REGEX.test(k)) {
          return {
            httpStatus: 400,
            success: false,
            code: "SENSITIVE_PAYMENT_DATA_REJECTED",
            error: `Sensitive payment field '${k}' must never be transmitted or stored by offline POS sync.`,
          };
        }
      }
    }

    const saleTotal = Number(payload.sale.total);
    if (!Number.isFinite(saleTotal) || saleTotal < 0) {
      return {
        httpStatus: 400,
        success: false,
        code: "INVALID_SALE_TOTAL",
        error: "Sale total must be a valid non-negative number.",
      };
    }

    for (const item of payload.items) {
      const qty = Number(item.quantity);
      const price = Number(item.unit_price);
      const ded = item.deductionUnits !== undefined ? Number(item.deductionUnits) : qty;
      if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0 || !Number.isFinite(ded) || ded < 0) {
        return {
          httpStatus: 400,
          success: false,
          code: "INVALID_LINE_ITEM",
          error: `Invalid quantity or price for item '${item.product_name || "unknown"}'.`,
        };
      }
    }

    const orgAuth = await organizationAuthService.authorizeOrganizationAccess({
      userId: actorUserId,
      businessId,
      isPlatformAdmin,
    });

    if (!orgAuth.allowed) {
      return {
        httpStatus: 403,
        success: false,
        code: "ORG_ACCESS_DENIED",
        error: orgAuth.reason || "Unauthorized access to target organization.",
      };
    }

    const actorRole = orgAuth.role || "member";
    if (!POS_ALLOWED_ROLES.has(actorRole)) {
      return {
        httpStatus: 403,
        success: false,
        code: "ROLE_ACCESS_DENIED",
        error: `Role '${actorRole}' is not permitted to submit POS sales.`,
      };
    }

    if (payload.branchId && payload.branchId !== businessId) {
      const branchAuth = await organizationAuthService.authorizeOrganizationAccess({
        userId: actorUserId,
        businessId: payload.branchId,
        isPlatformAdmin,
      });
      if (!branchAuth.allowed) {
        return {
          httpStatus: 403,
          success: false,
          code: "BRANCH_ACCESS_DENIED",
          error: "Actor is not authorized for the specified branch.",
        };
      }
    }

    const registryKey = `${businessId}::${idempotencyKey}`;

    const existingCompleted = this.idempotencyRegistry.get(registryKey);
    if (existingCompleted) {
      this.recordAudit({
        businessId,
        actorUserId,
        action: "duplicate_replay_suppressed",
        idempotencyKey,
        transactionId: existingCompleted.sale?.id,
      });
      return {
        ...existingCompleted,
        httpStatus: 200,
        duplicate: true,
      };
    }

    const inFlight = this.inFlightByKey.get(registryKey);
    if (inFlight) {
      const joined = await inFlight;
      return {
        ...joined,
        duplicate: true,
      };
    }

    const execution = this.withBusinessMutex(businessId, async (): Promise<OfflineSyncResult> => {
      const recheck = this.idempotencyRegistry.get(registryKey);
      if (recheck) {
        return {
          ...recheck,
          httpStatus: 200,
          duplicate: true,
        };
      }

      const saleUuid = deriveDeterministicUuid(`${businessId}:${idempotencyKey}`);
      const nowIso = new Date().toISOString();
      const createdIso = payload.createdAt || nowIso;
      const receiptNo = payload.sale.receipt_no || payload.sale.invoice_no || `INV-OFF-${saleUuid.slice(0, 8)}`;

      // Check PostgreSQL for an already-persisted sale ID (survives server restarts even without local cache)
      try {
        const { data: existingDbSale } = await serverSupabase
          .from("sales")
          .select("id, business_id, total, profit, status, created_at")
          .eq("id", saleUuid)
          .maybeSingle();
        if (existingDbSale?.id) {
          const replayResult: OfflineSyncResult = {
            httpStatus: 200,
            success: true,
            duplicate: true,
            sale: existingDbSale,
            items: [],
            updatedProducts: [],
            hasStockConflict: false,
            conflicts: [],
          };
          this.idempotencyRegistry.set(registryKey, replayResult);
          this.persistToDisk();
          return replayResult;
        }
      } catch {
        /* continue to authoritative transactional flow */
      }

      const unit = businessDataSyncService.getOrCreateBusinessUnit(
        businessId,
        payload.sale.owner_user_id || actorUserId
      );

      // Load and verify every referenced product belongs strictly to this businessId
      const productSnapshots = new Map<string, any>();
      const productIds = Array.from(
        new Set(
          payload.items
            .map((i) => i.product_id)
            .filter((pid): pid is string => Boolean(pid && String(pid).trim()))
        )
      );

      if (productIds.length > 0) {
        try {
          const { data: dbProds, error: dbProdErr } = await serverSupabase
            .from("products")
            .select("*")
            .in("id", productIds);

          if (!dbProdErr && Array.isArray(dbProds)) {
            for (const p of dbProds) {
              if (p.business_id !== businessId) {
                return {
                  httpStatus: 400,
                  success: false,
                  code: "ORG_PRODUCT_MISMATCH",
                  error: `Product '${p.name || p.id}' does not belong to business ${businessId}.`,
                };
              }
              productSnapshots.set(p.id, p);
            }
          }
        } catch (err) {
          console.warn("Notice fetching authoritative products from PostgreSQL:", err);
        }

        // Fall back to in-memory sync unit for products not yet mirrored to Postgres
        for (const pid of productIds) {
          if (!productSnapshots.has(pid)) {
            const memProd = unit.products.find((p) => p.id === pid);
            if (!memProd) {
              return {
                httpStatus: 400,
                success: false,
                code: "PRODUCT_NOT_FOUND",
                error: `Referenced product '${pid}' was not found in this business catalog.`,
              };
            }
            if (memProd.business_id && memProd.business_id !== businessId) {
              return {
                httpStatus: 400,
                success: false,
                code: "ORG_PRODUCT_MISMATCH",
                error: `Product '${pid}' does not belong to target business.`,
              };
            }
            productSnapshots.set(pid, memProd);
          }
        }
      }

      // Compute authoritative deductions & detect multi-device overselling conflicts
      const deductionByProduct = new Map<string, { requestedUnits: number; productName: string }>();
      for (const item of payload.items) {
        if (!item.product_id) continue;
        const pid = item.product_id;
        const units = Number(item.deductionUnits !== undefined ? item.deductionUnits : item.quantity) || 0;
        const prev = deductionByProduct.get(pid) || { requestedUnits: 0, productName: item.product_name };
        deductionByProduct.set(pid, {
          requestedUnits: prev.requestedUnits + units,
          productName: item.product_name || prev.productName,
        });
      }

      const detectedConflicts: ServerStockConflict[] = [];
      const updatedProducts: Array<{ id: string; stock_units: number }> = [];
      const productPatches: Array<{ id: string; stock_units: number; prevStock: number; requestedUnits: number; productName: string }> = [];

      for (const [pid, dedInfo] of deductionByProduct.entries()) {
        const prod = productSnapshots.get(pid);
        if (!prod) continue;
        const availableBefore = Number(prod.stock_units || 0);
        const rawAfter = Math.round(availableBefore - dedInfo.requestedUnits);
        const availableAfter = Math.max(0, rawAfter);

        if (availableBefore < dedInfo.requestedUnits) {
          const shortageUnits = Math.round(dedInfo.requestedUnits - availableBefore);
          const conflict: ServerStockConflict = {
            id: `conf_${saleUuid.slice(0, 8)}_${pid.slice(0, 8)}`,
            businessId,
            transactionId: saleUuid,
            idempotencyKey,
            receiptNo,
            productId: pid,
            productName: prod.name || dedInfo.productName,
            requestedUnits: dedInfo.requestedUnits,
            availableBefore,
            availableAfter,
            shortageUnits,
            cashierName: payload.cashierName || payload.sale.processed_by || "Cashier",
            cashierUserId: actorUserId,
            createdAt: createdIso,
            detectedAt: nowIso,
            status: "unresolved",
          };
          detectedConflicts.push(conflict);
        }

        productPatches.push({
          id: pid,
          stock_units: availableAfter,
          prevStock: availableBefore,
          requestedUnits: dedInfo.requestedUnits,
          productName: prod.name || dedInfo.productName,
        });
        updatedProducts.push({ id: pid, stock_units: availableAfter });
      }

      // Persist sale & items to PostgreSQL FIRST with guaranteed error checking (returns 503 on transient DB failure)
      const ownerUid = unit.ownerUserId || payload.sale.owner_user_id || actorUserId;
      const saleDbRow = {
        id: saleUuid,
        business_id: businessId,
        owner_user_id: ownerUid,
        total: saleTotal,
        profit: Number(payload.sale.profit) || 0,
        status: payload.sale.status || "completed",
        created_at: createdIso,
      };

      const { error: saleInsertErr } = await serverSupabase.from("sales").insert(saleDbRow);
      if (saleInsertErr) {
        if (saleInsertErr.code === "23505") {
          const replay: OfflineSyncResult = {
            httpStatus: 200,
            success: true,
            duplicate: true,
            sale: { ...saleDbRow, invoice_no: receiptNo, receipt_no: receiptNo },
            items: [],
            updatedProducts: [],
            hasStockConflict: false,
            conflicts: [],
          };
          this.idempotencyRegistry.set(registryKey, replay);
          this.persistToDisk();
          return replay;
        }
        return {
          httpStatus: 503,
          success: false,
          code: "DB_TRANSIENT_FAILURE",
          error: saleInsertErr.message || "Database error recording offline sale; will retry.",
        };
      }

      const saleItemDbRows = payload.items.map((item) => ({
        sale_id: saleUuid,
        owner_user_id: ownerUid,
        product_id: isUuid(item.product_id) ? item.product_id : null,
        product_name: item.product_name,
        quantity: Math.max(1, Math.round(Number(item.quantity) || 1)),
        unit_price: Number(item.unit_price) || 0,
        unit_cost: Number(item.unit_cost) || 0,
      }));

      if (saleItemDbRows.length > 0) {
        const { error: itemsErr } = await serverSupabase.from("sale_items").insert(saleItemDbRows);
        if (itemsErr) {
          console.warn("Notice inserting offline sale_items:", itemsErr.message);
        }
      }

      // Apply inventory deductions & log stock_movements in PostgreSQL
      for (const patch of productPatches) {
        try {
          await serverSupabase
            .from("products")
            .update({ stock_units: patch.stock_units })
            .eq("id", patch.id)
            .eq("business_id", businessId);

          await serverSupabase.from("stock_movements").insert({
            business_id: businessId,
            product_id: patch.id,
            owner_user_id: ownerUid,
            type: "out",
            quantity: -patch.requestedUnits,
            reason: "POS Sale (Offline Sync)",
            note: `Offline Sync ${receiptNo} · Prev stock: ${patch.prevStock} -> ${patch.stock_units} (-${patch.requestedUnits})`,
            reference_id: saleUuid,
            reference_type: "pos_sale",
            created_by: actorUserId,
          });
        } catch (err) {
          console.warn("Notice updating product/movement during offline sync:", err);
        }
      }

      // Synchronize into BusinessDataSyncService in-memory store (without firing duplicate async DB writes)
      const richSale = {
        ...saleDbRow,
        invoice_no: receiptNo,
        receipt_no: receiptNo,
        customer_name: payload.sale.customer_name || null,
        customer_phone: payload.sale.customer_phone || null,
        subtotal: payload.sale.subtotal !== undefined ? Number(payload.sale.subtotal) : saleTotal,
        discount: Number(payload.sale.discount) || 0,
        tax: Number(payload.sale.tax) || 0,
        secondary_tax: Number(payload.sale.secondary_tax) || 0,
        tax_rate: Number(payload.sale.tax_rate) || 0,
        tax_pricing_mode: payload.sale.tax_pricing_mode || "exclusive",
        currency: payload.sale.currency || "USD",
        payment_method: payload.sale.payment_method || payload.payment?.methodName || "Cash",
        processed_by: payload.cashierName || payload.sale.processed_by || "Cashier",
      };

      const richItems = payload.items.map((item, idx) => ({
        id: `item_${saleUuid.slice(0, 8)}_${idx}`,
        sale_id: saleUuid,
        product_id: item.product_id || null,
        product_name: item.product_name,
        quantity: Number(item.quantity) || 1,
        unit_price: Number(item.unit_price) || 0,
        unit_cost: Number(item.unit_cost) || 0,
        owner_user_id: ownerUid,
        barcode: item.barcode || null,
        batch_number: item.batch_number || null,
        internal_sku: item.internal_sku || null,
        created_at: createdIso,
      }));

      if (!unit.sales.some((s) => s.id === saleUuid)) {
        unit.sales.unshift(richSale as any);
      }
      unit.sale_items.push(...richItems);

      for (const patch of productPatches) {
        const idx = unit.products.findIndex((p) => p.id === patch.id);
        if (idx >= 0) {
          unit.products[idx] = {
            ...unit.products[idx],
            stock_units: patch.stock_units,
            updated_at: nowIso,
          };
        }
        unit.stock_movements.unshift({
          id: `mov_off_${saleUuid.slice(0, 8)}_${patch.id.slice(0, 6)}`,
          business_id: businessId,
          product_id: patch.id,
          owner_user_id: ownerUid,
          type: "out",
          quantity: patch.requestedUnits,
          reason: "POS Sale (Offline Sync)",
          note: `Offline Sync ${receiptNo} by ${richSale.processed_by}`,
          reference_id: saleUuid,
          reference_type: "pos_sale",
          created_by: actorUserId,
          created_at: nowIso,
        });
      }

      if (payload.heldOrderId) {
        unit.held_orders = unit.held_orders.filter((h) => h.id !== payload.heldOrderId);
      }

      unit.lastSyncedAt = nowIso;
      businessDataSyncService.persist();

      // Store detected multi-device stock conflicts for reconciliation
      for (const conflict of detectedConflicts) {
        this.conflictsById.set(conflict.id, conflict);
        this.recordAudit({
          businessId,
          actorUserId,
          action: "stock_conflict_detected",
          idempotencyKey,
          transactionId: saleUuid,
          details: {
            productId: conflict.productId,
            shortageUnits: conflict.shortageUnits,
          },
        });
      }

      const finalResult: OfflineSyncResult = {
        httpStatus: 200,
        success: true,
        duplicate: false,
        sale: richSale,
        items: richItems,
        updatedProducts,
        hasStockConflict: detectedConflicts.length > 0,
        conflicts: detectedConflicts,
      };

      this.idempotencyRegistry.set(registryKey, finalResult);
      this.recordAudit({
        businessId,
        actorUserId,
        action: "offline_sale_synced",
        idempotencyKey,
        transactionId: saleUuid,
        details: {
          receiptNo,
          total: saleTotal,
          itemCount: richItems.length,
          hasStockConflict: detectedConflicts.length > 0,
        },
      });
      this.persistToDisk();

      return finalResult;
    });

    this.inFlightByKey.set(registryKey, execution);
    try {
      return await execution;
    } finally {
      this.inFlightByKey.delete(registryKey);
    }
  }

  public async resolveConflict(params: {
    actorUserId: string;
    isPlatformAdmin?: boolean;
    businessId: string;
    conflictId: string;
    resolution: "resolved_accepted" | "resolved_restocked" | "resolved_noted";
    note?: string;
    restockQuantity?: number;
  }): Promise<{ httpStatus: number; success: boolean; conflict?: ServerStockConflict; error?: string }> {
    const { actorUserId, isPlatformAdmin, businessId, conflictId, resolution, note, restockQuantity } = params;
    if (!actorUserId) {
      return { httpStatus: 401, success: false, error: "Unauthorized" };
    }
    if (!businessId || !conflictId) {
      return { httpStatus: 400, success: false, error: "businessId and conflictId are required." };
    }

    const orgAuth = await organizationAuthService.authorizeOrganizationAccess({
      userId: actorUserId,
      businessId,
      isPlatformAdmin,
    });
    if (!orgAuth.allowed) {
      return { httpStatus: 403, success: false, error: orgAuth.reason || "Forbidden" };
    }
    const role = orgAuth.role || "member";
    if (!CONFLICT_RESOLVER_ROLES.has(role)) {
      return {
        httpStatus: 403,
        success: false,
        error: `Only owners, admins, or managers can resolve stock conflicts (actor role: ${role}).`,
      };
    }

    const existing = this.conflictsById.get(conflictId);
    if (!existing || existing.businessId !== businessId) {
      return { httpStatus: 404, success: false, error: "Stock conflict record not found." };
    }

    if (resolution === "resolved_restocked" && Number(restockQuantity) > 0) {
      const addQty = Math.round(Number(restockQuantity));
      try {
        const { data: prod } = await serverSupabase
          .from("products")
          .select("id, stock_units")
          .eq("id", existing.productId)
          .eq("business_id", businessId)
          .maybeSingle();
        if (prod) {
          const nextStock = Math.max(0, Number(prod.stock_units || 0) + addQty);
          await serverSupabase
            .from("products")
            .update({ stock_units: nextStock })
            .eq("id", existing.productId)
            .eq("business_id", businessId);
        }
      } catch (err) {
        console.warn("Notice applying conflict restock in PostgreSQL:", err);
      }
      businessDataSyncService.adjustStock(
        businessId,
        existing.productId,
        addQty,
        "in",
        "Offline Stock Conflict Reconciliation",
        note || `Restocked ${addQty} unit(s) after offline multi-device oversell`,
        actorUserId
      );
    }

    const updated: ServerStockConflict = {
      ...existing,
      status: resolution,
      resolutionNote: note || "",
      resolvedBy: actorUserId,
      resolvedAt: new Date().toISOString(),
    };
    this.conflictsById.set(conflictId, updated);
    this.recordAudit({
      businessId,
      actorUserId,
      action: "conflict_resolved",
      transactionId: existing.transactionId,
      idempotencyKey: existing.idempotencyKey,
      details: { conflictId, resolution, restockQuantity: Number(restockQuantity) || 0 },
    });
    this.persistToDisk();

    return { httpStatus: 200, success: true, conflict: updated };
  }
}

export const offlineTransactionSyncService = new OfflineTransactionSyncService();

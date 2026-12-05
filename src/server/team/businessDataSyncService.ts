import crypto from "crypto";
import { serverSupabase } from "../supabase";

export function isFakeOrDemoProduct(p: any): boolean {
  if (!p) return false;
  const name = String(p.name || "").toLowerCase().trim();
  const sku = String(p.internal_sku || p.sku || "").toUpperCase().trim();
  const id = String(p.id || "");

  if (
    name.includes("barcode scanner handheld") ||
    name.includes("thermal receipt paper 80mm") ||
    name.includes("heavy duty cash drawer") ||
    name.includes("thermal pos receipt printer") ||
    name.includes("tablet countertop stand") ||
    name.includes("barcode price label stickers") ||
    name === "organic espresso roast" ||
    name === "caramel macchiato syrup" ||
    name === "butter croissant (pack of 4)" ||
    name === "earl grey reserve loose leaf" ||
    name === "ceramic artisan mug 12oz"
  ) {
    return true;
  }

  if (
    ["SCAN-WL-01", "PPR-THM-80", "CSH-DRW-HD", "PRN-POS-80", "STN-TAB-360", "LBL-STK-5030"].includes(sku)
  ) {
    return true;
  }

  if (
    (id.includes("_01") || id.includes("_02") || id.includes("_03") || id.includes("_04") || id.includes("_05") || id.includes("_06")) &&
    (id.startsWith("prod_2fa7e2a5") || id.startsWith("prod_bcf76970") || id.startsWith("prod_espresso") || id.startsWith("prod_latte") || id.startsWith("prod_croissant") || id.startsWith("prod_tea") || id.startsWith("prod_cup"))
  ) {
    return true;
  }

  return false;
}

export interface SyncedProduct {
  id: string;
  business_id: string;
  owner_user_id?: string;
  name: string;
  description?: string | null;
  internal_sku?: string | null;
  barcode?: string | null;
  category_id?: string | null;
  subcategory_id?: string | null;
  purchase_cost: number;
  retail_price: number;
  discount_price?: number | null;
  stock_units: number;
  min_stock_alert: number;
  batch_number?: string | null;
  expiry_date?: string | null;
  status: string;
  images?: string[];
  uom?: string | null;
  units_per_uom?: number | null;
  base_unit?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SyncedSale {
  id: string;
  business_id: string;
  owner_user_id?: string;
  idempotency_key?: string | null;
  total: number;
  profit: number;
  subtotal?: number;
  discount?: number;
  tax?: number;
  secondary_tax?: number;
  tax_rate?: number;
  tax_pricing_mode?: "exclusive" | "inclusive";
  currency?: string;
  status: string;
  processed_by?: string;
  created_at: string;
  voided_at?: string | null;
  void_reason?: string | null;
  voided_by?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  invoice_no?: string | null;
  receipt_no?: string | null;
  payment_method?: string | null;
}

export interface SyncedSaleItem {
  id: string;
  sale_id: string;
  product_id?: string | null;
  product_name: string;
  quantity: number;
  deductionUnits?: number;
  unit_price: number;
  unit_cost: number;
  owner_user_id?: string;
  created_at: string;
  barcode?: string | null;
  batch_number?: string | null;
  internal_sku?: string | null;
}

export interface SyncedStockMovement {
  id: string;
  business_id: string;
  product_id: string;
  owner_user_id?: string;
  type: string;
  quantity: number;
  reason?: string | null;
  note?: string | null;
  reference_id?: string | null;
  reference_type?: string | null;
  created_by?: string | null;
  created_at: string;
}

export interface SyncedHeldOrder {
  id: string;
  business_id: string;
  owner_user_id?: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  customer_note?: string | null;
  cart_data: any[];
  total_amount: number;
  item_count: number;
  created_at: string;
  updated_at: string;
}

export interface SyncedReturn {
  id: string;
  business_id: string;
  sale_id: string;
  invoice_no?: string | null;
  customer_name?: string | null;
  cashier_name?: string | null;
  total_refund: number;
  refund_method: string;
  reason: string;
  notes?: string | null;
  original_sale_total?: number | null;
  original_sale_date?: string | null;
  items: {
    product_id?: string | null;
    product_name: string;
    return_qty: number;
    unit_price: number;
    unit_cost?: number;
    refund_amount: number;
    reason: string;
    restock: boolean;
  }[];
  created_at: string;
}

export interface BusinessDataUnit {
  businessId: string;
  businessName?: string;
  ownerUserId?: string;
  settings?: any;
  products: SyncedProduct[];
  sales: SyncedSale[];
  sale_items: SyncedSaleItem[];
  stock_movements: SyncedStockMovement[];
  held_orders: SyncedHeldOrder[];
  returns?: SyncedReturn[];
  purchases: any[];
  purchase_items: any[];
  categories: any[];
  stock_alerts?: Array<{
    id: string;
    businessId: string;
    productId: string;
    productName: string;
    prevStock: number;
    nextStock: number;
    threshold: number;
    alertType: "zero_stock" | "low_stock" | "test_alert";
    ringtone: string;
    title: string;
    description: string;
    source: string;
    unread: boolean;
    createdAt: string;
    link: string;
  }>;
  processedIdempotencyKeys?: Record<string, string>;
  lastSyncedAt: string;
}

interface DataStoreSchema {
  businesses: Record<string, BusinessDataUnit>;
}

export class BusinessDataSyncService {
  private store: DataStoreSchema = { businesses: {} };
  private recentlyDeletedProductIds = new Map<string, number>();

  constructor() {
    // Memory store initialized; all master operational records are stored in Supabase
  }

  private persist() {
    // Operational changes are stored in memory and synchronized with Supabase
  }

  public markProductsDeleted(productIds: string[]) {
    const expiresAt = Date.now() + 45_000;
    for (const rawId of productIds) {
      const cleanId = String(rawId || "").trim();
      if (cleanId) {
        this.recentlyDeletedProductIds.set(cleanId, expiresAt);
      }
    }
  }

  public isRecentlyDeleted(productId?: string | null): boolean {
    if (!productId) return false;
    const cleanId = String(productId).trim();
    const exp = this.recentlyDeletedProductIds.get(cleanId);
    if (!exp) return false;
    if (Date.now() > exp) {
      this.recentlyDeletedProductIds.delete(cleanId);
      return false;
    }
    return true;
  }

  public getOrCreateBusinessUnit(businessId: string, ownerUserId?: string, businessName?: string): BusinessDataUnit {
    if (!this.store.businesses[businessId]) {
      this.store.businesses[businessId] = {
        businessId,
        businessName: businessName || "Store",
        ownerUserId: ownerUserId || "",
        settings: {},
        products: [],
        sales: [],
        sale_items: [],
        stock_movements: [],
        held_orders: [],
        purchases: [],
        purchase_items: [],
        categories: [],
        stock_alerts: [],
        lastSyncedAt: new Date().toISOString(),
      };
      this.persist();
    } else {
      if (ownerUserId && !this.store.businesses[businessId].ownerUserId) {
        this.store.businesses[businessId].ownerUserId = ownerUserId;
      }
      if (businessName) {
        this.store.businesses[businessId].businessName = businessName;
      }
      // Ensure no mock demo items exist
      if (Array.isArray(this.store.businesses[businessId].products)) {
        this.store.businesses[businessId].products = this.store.businesses[businessId].products.filter(
          (p: any) => !isFakeOrDemoProduct(p)
        );
      }
    }

    const unit = this.store.businesses[businessId];

    // Maintain products array strictly reflecting real business catalog (never seed mock/demo items)
    if (!unit.products) {
      unit.products = [];
    } else {
      unit.products = unit.products.filter((p: any) => !isFakeOrDemoProduct(p));
    }

    return unit;
  }

  public getSettings(businessId: string): any {
    const unit = this.getOrCreateBusinessUnit(businessId);
    return unit.settings || {};
  }

  public saveSettings(businessId: string, settings: any): { success: boolean; settings: any } {
    const unit = this.getOrCreateBusinessUnit(businessId);
    unit.settings = { ...(unit.settings || {}), ...settings };
    unit.lastSyncedAt = new Date().toISOString();
    this.persist();
    return { success: true, settings: unit.settings };
  }

  public addStockAlert(
    businessId: string,
    alert: {
      id?: string;
      productId: string;
      productName: string;
      prevStock: number;
      nextStock: number;
      threshold: number;
      alertType: "zero_stock" | "low_stock" | "test_alert";
      ringtone: string;
      title: string;
      description: string;
      source: string;
      createdAt?: string;
      link?: string;
    }
  ) {
    const unit = this.getOrCreateBusinessUnit(businessId);
    if (!Array.isArray(unit.stock_alerts)) unit.stock_alerts = [];
    const now = alert.createdAt || new Date().toISOString();
    // Deduplicate identical alert (same productId + alertType + nextStock) within 5 seconds
    const dupe = unit.stock_alerts.find(
      (a) =>
        a.productId === alert.productId &&
        a.alertType === alert.alertType &&
        a.nextStock === alert.nextStock &&
        Math.abs(new Date(now).getTime() - new Date(a.createdAt).getTime()) < 5000
    );
    if (dupe) return dupe;

    const record = {
      id: alert.id || `stk_srv_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      businessId,
      productId: alert.productId,
      productName: alert.productName,
      prevStock: Number(alert.prevStock) || 0,
      nextStock: Number(alert.nextStock) || 0,
      threshold: Number(alert.threshold) || 5,
      alertType: alert.alertType,
      ringtone: alert.ringtone || "single_bell",
      title: alert.title,
      description: alert.description,
      source: alert.source || "server",
      unread: true,
      createdAt: now,
      link: alert.link || (alert.alertType === "zero_stock" ? "/dashboard/out-of-stock" : "/dashboard/low-stock"),
    };
    unit.stock_alerts.unshift(record);
    if (unit.stock_alerts.length > 50) {
      unit.stock_alerts.length = 50;
    }
    this.persist();
    return record;
  }

  public getStockAlerts(businessId: string) {
    const unit = this.getOrCreateBusinessUnit(businessId);
    return Array.isArray(unit.stock_alerts) ? unit.stock_alerts : [];
  }

  public markStockAlertsRead(businessId: string) {
    const unit = this.getOrCreateBusinessUnit(businessId);
    if (Array.isArray(unit.stock_alerts)) {
      unit.stock_alerts = unit.stock_alerts.map((a) => ({ ...a, unread: false }));
    }
  }

  /**
   * Return synced operational data filtered by role
   */
  public getBusinessData(businessId: string, role?: string): {
    success: boolean;
    businessId: string;
    role: string;
    products: SyncedProduct[];
    sales: SyncedSale[];
    sale_items: SyncedSaleItem[];
    stock_movements: SyncedStockMovement[];
    held_orders: SyncedHeldOrder[];
    purchases: any[];
    purchase_items: any[];
    categories: any[];
  } {
    const unit = this.getOrCreateBusinessUnit(businessId);
    const cleanRole = (role || "manager").toLowerCase();

    // Role-based tailoring:
    // 1. Cashier: needs products (active catalog), sales (for receipts/daily reconciliation), held_orders
    if (cleanRole === "cashier") {
      return {
        success: true,
        businessId,
        role: cleanRole,
        products: unit.products.filter((p) => p.status === "active" || p.status === "low_stock"),
        sales: unit.sales,
        sale_items: unit.sale_items,
        stock_movements: unit.stock_movements.slice(0, 50),
        held_orders: unit.held_orders,
        purchases: [],
        purchase_items: [],
        categories: unit.categories,
      };
    }

    // 2. Inventory Clerk: needs all products, stock ledger (movements), purchases, purchase items
    if (cleanRole === "inventory") {
      return {
        success: true,
        businessId,
        role: cleanRole,
        products: unit.products,
        sales: [],
        sale_items: [],
        stock_movements: unit.stock_movements,
        held_orders: [],
        purchases: unit.purchases,
        purchase_items: unit.purchase_items,
        categories: unit.categories,
      };
    }

    // 3. Manager / Owner / Admin: Full access
    return {
      success: true,
      businessId,
      role: cleanRole,
      products: unit.products,
      sales: unit.sales,
      sale_items: unit.sale_items,
      stock_movements: unit.stock_movements,
      held_orders: unit.held_orders,
      purchases: unit.purchases,
      purchase_items: unit.purchase_items,
      categories: unit.categories,
    };
  }

  /**
   * Ingest a batch sync from owner/client (e.g. Supabase data or local master catalog)
   */
  public syncBatch(
    businessId: string,
    payload: {
      products?: SyncedProduct[];
      sales?: SyncedSale[];
      sale_items?: SyncedSaleItem[];
      stock_movements?: SyncedStockMovement[];
      held_orders?: SyncedHeldOrder[];
      purchases?: any[];
      purchase_items?: any[];
      categories?: any[];
      ownerUserId?: string;
      businessName?: string;
      replace?: boolean;
      skipSupabasePush?: boolean;
    }
  ): { success: boolean; syncedCounts: Record<string, number> } {
    const unit = this.getOrCreateBusinessUnit(businessId, payload.ownerUserId, payload.businessName);
    const now = new Date().toISOString();

    let pCount = 0;
    if (Array.isArray(payload.products)) {
      const cleanList = payload.products.filter(
        (p) => !isFakeOrDemoProduct(p) && !this.isRecentlyDeleted(p.id)
      );
      if (payload.replace) {
        unit.products = [];
      }
      cleanList.forEach((p) => {
        const idx = unit.products.findIndex((existing) => existing.id === p.id);
        const normalized: SyncedProduct = {
          ...p,
          id: p.id || `prod_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          business_id: businessId,
          owner_user_id: p.owner_user_id || unit.ownerUserId || payload.ownerUserId,
          purchase_cost: Number(p.purchase_cost) || 0,
          retail_price: Number(p.retail_price) || 0,
          stock_units: Number(p.stock_units) || 0,
          min_stock_alert: Number(p.min_stock_alert) || 5,
          status: p.status || "active",
          created_at: p.created_at || now,
          updated_at: p.updated_at || now,
        };
        if (idx >= 0) {
          unit.products[idx] = normalized;
        } else {
          unit.products.push(normalized);
        }
        pCount++;
      });
      // Always guarantee no demo products
      unit.products = unit.products.filter((p) => !isFakeOrDemoProduct(p));
    }

    let sCount = 0;
    if (Array.isArray(payload.sales) && payload.sales.length > 0) {
      payload.sales.forEach((s) => {
        const idx = unit.sales.findIndex((existing) => existing.id === s.id);
        const normalized: SyncedSale = {
          ...s,
          business_id: businessId,
          owner_user_id: s.owner_user_id || unit.ownerUserId,
          total: Number(s.total) || 0,
          profit: Number(s.profit) || 0,
          status: s.status || "completed",
          created_at: s.created_at || now,
        };
        if (idx >= 0) {
          unit.sales[idx] = normalized;
        } else {
          unit.sales.push(normalized);
        }
        sCount++;
      });
    }

    let iCount = 0;
    if (Array.isArray(payload.sale_items) && payload.sale_items.length > 0) {
      payload.sale_items.forEach((item) => {
        const idx = unit.sale_items.findIndex((existing) => existing.id === item.id);
        if (idx >= 0) {
          unit.sale_items[idx] = { ...unit.sale_items[idx], ...item };
        } else {
          unit.sale_items.push({
            id: item.id || `item_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            sale_id: item.sale_id,
            product_id: item.product_id,
            product_name: item.product_name,
            quantity: Number(item.quantity) || 1,
            unit_price: Number(item.unit_price) || 0,
            unit_cost: Number(item.unit_cost) || 0,
            created_at: item.created_at || now,
          });
        }
        iCount++;
      });
    }

    let mCount = 0;
    if (Array.isArray(payload.stock_movements) && payload.stock_movements.length > 0) {
      payload.stock_movements.forEach((sm) => {
        const idx = unit.stock_movements.findIndex((existing) => existing.id === sm.id);
        if (idx >= 0) {
          unit.stock_movements[idx] = { ...unit.stock_movements[idx], ...sm };
        } else {
          unit.stock_movements.push(sm);
        }
        mCount++;
      });
    }

    let purCount = 0;
    if (Array.isArray(payload.purchases) && payload.purchases.length > 0) {
      if (!Array.isArray(unit.purchases)) unit.purchases = [];
      payload.purchases.forEach((pur: any) => {
        const idx = unit.purchases.findIndex((existing: any) => existing.id === pur.id);
        const normalized = {
          ...pur,
          id: pur.id || `pur_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          business_id: businessId,
          created_at: pur.created_at || pur.purchase_date || now,
        };
        if (idx >= 0) {
          unit.purchases[idx] = { ...unit.purchases[idx], ...normalized };
        } else {
          unit.purchases.push(normalized);
        }
        purCount++;
      });
    }

    let purItemCount = 0;
    if (Array.isArray(payload.purchase_items) && payload.purchase_items.length > 0) {
      if (!Array.isArray(unit.purchase_items)) unit.purchase_items = [];
      payload.purchase_items.forEach((pi: any) => {
        const idx = unit.purchase_items.findIndex((existing: any) => existing.id === pi.id);
        const normalized = {
          ...pi,
          id: pi.id || `pi_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          created_at: pi.created_at || now,
        };
        if (idx >= 0) {
          unit.purchase_items[idx] = { ...unit.purchase_items[idx], ...normalized };
        } else {
          unit.purchase_items.push(normalized);
        }
        purItemCount++;
      });
    }

    if (Array.isArray(payload.categories) && payload.categories.length > 0) {
      unit.categories = payload.categories;
    }

    unit.lastSyncedAt = now;
    this.persist();

    // Asynchronously push products to Supabase collection unless skipped (e.g. read hydration)
    if (!payload.skipSupabasePush && Array.isArray(payload.products) && payload.products.length > 0) {
      this.syncProductsToSupabase(businessId, unit.products, unit.ownerUserId || payload.ownerUserId);
    }

    return {
      success: true,
      syncedCounts: {
        products: pCount,
        sales: sCount,
        sale_items: iCount,
        stock_movements: mCount,
        purchases: purCount,
        purchase_items: purItemCount,
      },
    };
  }

  /**
   * Save (insert or update) a product
   */
  public saveProduct(businessId: string, product: Partial<SyncedProduct>, userId?: string): SyncedProduct {
    const unit = this.getOrCreateBusinessUnit(businessId, userId);
    if (!unit.ownerUserId && userId) {
      unit.ownerUserId = userId;
    }
    const now = new Date().toISOString();

    const productId = product.id || `prod_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const existingIndex = unit.products.findIndex((p) => p.id === productId);

    let finalProduct: SyncedProduct;

    if (existingIndex >= 0) {
      const prev = unit.products[existingIndex];
      finalProduct = {
        ...prev,
        ...product,
        id: productId,
        business_id: businessId,
        purchase_cost: product.purchase_cost !== undefined ? Number(product.purchase_cost) : prev.purchase_cost,
        retail_price: product.retail_price !== undefined ? Number(product.retail_price) : prev.retail_price,
        stock_units: product.stock_units !== undefined ? Number(product.stock_units) : prev.stock_units,
        updated_at: now,
      };
      unit.products[existingIndex] = finalProduct;

      // Check for stock adjustment
      const delta = finalProduct.stock_units - prev.stock_units;
      if (delta !== 0) {
        unit.stock_movements.unshift({
          id: `mov_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          business_id: businessId,
          product_id: productId,
          owner_user_id: unit.ownerUserId,
          type: delta > 0 ? "in" : "out",
          quantity: Math.abs(delta),
          reason: "Manual Stock Adjustment",
          note: `Stock changed from ${prev.stock_units} to ${finalProduct.stock_units}`,
          created_by: userId,
          created_at: now,
        });
      }
    } else {
      finalProduct = {
        id: productId,
        business_id: businessId,
        owner_user_id: unit.ownerUserId || userId,
        name: product.name || "Untitled Product",
        description: product.description || null,
        internal_sku: product.internal_sku || null,
        barcode: product.barcode || null,
        category_id: product.category_id || null,
        subcategory_id: product.subcategory_id || null,
        purchase_cost: Number(product.purchase_cost) || 0,
        retail_price: Number(product.retail_price) || 0,
        discount_price: product.discount_price ? Number(product.discount_price) : null,
        stock_units: Number(product.stock_units) || 0,
        min_stock_alert: Number(product.min_stock_alert) || 5,
        batch_number: product.batch_number || null,
        expiry_date: product.expiry_date || null,
        status: product.status || "active",
        images: product.images || [],
        uom: product.uom || null,
        units_per_uom: product.units_per_uom || null,
        base_unit: product.base_unit || null,
        created_at: now,
        updated_at: now,
      };
      unit.products.unshift(finalProduct);

      if (finalProduct.stock_units > 0) {
        unit.stock_movements.unshift({
          id: `mov_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          business_id: businessId,
          product_id: productId,
          owner_user_id: unit.ownerUserId,
          type: "in",
          quantity: finalProduct.stock_units,
          reason: "Initial Stock",
          note: `New product intake of ${finalProduct.stock_units} units`,
          created_by: userId,
          created_at: now,
        });
      }
    }

    unit.lastSyncedAt = now;
    this.persist();
    this.syncProductsToSupabase(businessId, [finalProduct], unit.ownerUserId);
    return finalProduct;
  }

  /**
   * Delete product
   */
  public deleteProduct(businessId: string, productId: string): boolean {
    const cleanId = String(productId || "").trim();
    if (!cleanId) return false;
    this.markProductsDeleted([cleanId]);
    if (businessId) {
      const unit = this.getOrCreateBusinessUnit(businessId);
      unit.products = (unit.products || []).filter((p) => String(p.id).trim() !== cleanId);
    }
    for (const bId of Object.keys(this.units)) {
      const u = this.units[bId];
      if (u && Array.isArray(u.products)) {
        u.products = u.products.filter((p) => String(p.id).trim() !== cleanId);
      }
    }
    this.persist();

    const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanId);
    if (isUUID) {
      // Async database cleanup with proper error catching and nullifying foreign keys
      (async () => {
        try {
          await serverSupabase.from("sale_items").update({ product_id: null }).eq("product_id", cleanId);
        } catch { /* ignore */ }
        try {
          await serverSupabase.from("purchase_items").update({ product_id: null }).eq("product_id", cleanId);
        } catch { /* ignore */ }
        try {
          await serverSupabase.from("stock_movements").delete().eq("product_id", cleanId);
        } catch { /* ignore */ }
        try {
          await serverSupabase.from("products").delete().eq("id", cleanId);
        } catch { /* ignore */ }
      })().catch(() => {});
    }
    return true;
  }

  /**
   * Synchronously purge multiple products from operational sync cache without spawning
   * competing per-item async DB calls (DB deletion is handled authoritatively by bulk-delete route).
   */
  public deleteProductsBulk(businessId: string, productIds: string[]): number {
    const cleanIds = productIds.map((id) => String(id || "").trim()).filter(Boolean);
    if (cleanIds.length === 0) return 0;

    this.markProductsDeleted(cleanIds);
    const idSet = new Set(cleanIds);

    if (businessId) {
      const unit = this.getOrCreateBusinessUnit(businessId);
      unit.products = (unit.products || []).filter((p) => !idSet.has(String(p.id).trim()));
    }
    for (const bId of Object.keys(this.store.businesses)) {
      const u = this.store.businesses[bId];
      if (u && Array.isArray(u.products)) {
        u.products = u.products.filter((p) => !idSet.has(String(p.id).trim()));
      }
    }
    this.persist();
    return cleanIds.length;
  }

  /**
   * Record a sale checkout from POS (Cashier, Manager, or Owner)
   * Enforces idempotency, positive quantities/prices, and stock availability before mutating state.
   */
  public recordSale(
    businessId: string,
    payload: {
      idempotencyKey?: string;
      allowNegativeStock?: boolean;
      sale: {
        id?: string;
        idempotency_key?: string;
        total: number;
        profit?: number;
        status?: string;
        processed_by?: string;
        owner_user_id?: string;
      };
      items: {
        product_id?: string;
        product_name: string;
        quantity: number;
        unit_price: number;
        unit_cost?: number;
        deductionUnits?: number;
      }[];
      cashierName?: string;
      userId?: string;
    }
  ): {
    success: boolean;
    duplicate?: boolean;
    code?: string;
    error?: string;
    sale: SyncedSale;
    items: SyncedSaleItem[];
    updatedProducts: { id: string; stock_units: number }[];
  } {
    const unit = this.getOrCreateBusinessUnit(businessId);
    if (!unit.processedIdempotencyKeys) {
      unit.processedIdempotencyKeys = {};
    }
    const now = new Date().toISOString();

    const requestedKey = String(
      payload.idempotencyKey || payload.sale?.idempotency_key || payload.sale?.id || ""
    ).trim();

    if (requestedKey) {
      const mappedSaleId = unit.processedIdempotencyKeys[requestedKey];
      const existingSale = unit.sales.find(
        (s) =>
          (mappedSaleId && s.id === mappedSaleId) ||
          s.id === requestedKey ||
          (s.idempotency_key && s.idempotency_key === requestedKey) ||
          (payload.sale?.id && s.id === payload.sale.id)
      );
      if (existingSale) {
        const existingItems = unit.sale_items.filter((it) => it.sale_id === existingSale.id);
        return {
          success: true,
          duplicate: true,
          sale: existingSale,
          items: existingItems,
          updatedProducts: [],
        };
      }
    }

    if (!Array.isArray(payload.items) || payload.items.length === 0) {
      return {
        success: false,
        code: "VALIDATION_ERROR",
        error: "Sale must include at least one item.",
        sale: null as any,
        items: [],
        updatedProducts: [],
      };
    }

    const rawSale = (payload.sale || {}) as any;
    const totalNum = Number(rawSale.total);
    if (!Number.isFinite(totalNum) || totalNum < 0) {
      return {
        success: false,
        code: "VALIDATION_ERROR",
        error: "Sale total must be a non-negative number.",
        sale: null as any,
        items: [],
        updatedProducts: [],
      };
    }

    if (rawSale.discount !== undefined && (!Number.isFinite(Number(rawSale.discount)) || Number(rawSale.discount) < 0)) {
      return {
        success: false,
        code: "VALIDATION_ERROR",
        error: "Discount must be a non-negative number.",
        sale: null as any,
        items: [],
        updatedProducts: [],
      };
    }
    if (rawSale.tax !== undefined && (!Number.isFinite(Number(rawSale.tax)) || Number(rawSale.tax) < 0)) {
      return {
        success: false,
        code: "VALIDATION_ERROR",
        error: "Tax must be a non-negative number.",
        sale: null as any,
        items: [],
        updatedProducts: [],
      };
    }

    // Aggregate requested deductions and validate item quantities/prices before mutating any state
    const requestedDeductions: Record<string, number> = {};
    for (const item of payload.items) {
      const qty = Number(item.quantity);
      const unitPrice = Number(item.unit_price);
      const unitCost = item.unit_cost !== undefined ? Number(item.unit_cost) : 0;
      const deduction = item.deductionUnits !== undefined ? Number(item.deductionUnits) : qty;

      if (!Number.isFinite(qty) || qty <= 0) {
        return {
          success: false,
          code: "VALIDATION_ERROR",
          error: `Invalid quantity for "${item.product_name || "item"}". Quantity must be greater than zero.`,
          sale: null as any,
          items: [],
          updatedProducts: [],
        };
      }
      if (!Number.isFinite(unitPrice) || unitPrice < 0 || !Number.isFinite(unitCost) || unitCost < 0) {
        return {
          success: false,
          code: "VALIDATION_ERROR",
          error: `Invalid price or cost for "${item.product_name || "item"}".`,
          sale: null as any,
          items: [],
          updatedProducts: [],
        };
      }
      if (!Number.isFinite(deduction) || deduction <= 0) {
        return {
          success: false,
          code: "VALIDATION_ERROR",
          error: `Invalid stock deduction amount for "${item.product_name || "item"}".`,
          sale: null as any,
          items: [],
          updatedProducts: [],
        };
      }
      if (item.product_id) {
        requestedDeductions[item.product_id] = (requestedDeductions[item.product_id] || 0) + deduction;
      }
    }

    if (!payload.allowNegativeStock) {
      for (const [prodId, neededQty] of Object.entries(requestedDeductions)) {
        const prod = unit.products.find((p) => p.id === prodId);
        if (!prod) continue;
        const desc = String(prod.description || "");
        const isMadeOnOrder = desc.includes("[MADE_ON_ORDER]") || desc.includes("[SERVICE]") || Number(prod.stock_units) === -1;
        if (isMadeOnOrder) continue;
        const available = Number(prod.stock_units) || 0;
        if (available + 1e-9 < neededQty) {
          return {
            success: false,
            code: "INSUFFICIENT_STOCK",
            error: `Insufficient stock for "${prod.name}": requested ${neededQty}, available ${available}.`,
            sale: null as any,
            items: [],
            updatedProducts: [],
          };
        }
      }
    }

    const saleId = payload.sale.id || `sale_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const processedBy = payload.cashierName || payload.sale.processed_by || "POS Cashier";

    let totalProfit = 0;
    const saleItemsList: SyncedSaleItem[] = [];
    const updatedProducts: { id: string; stock_units: number }[] = [];

    // Process each line item and deduct stock atomically after validation passed
    for (const item of payload.items) {
      const unitCost = Number(item.unit_cost) || 0;
      const unitPrice = Number(item.unit_price) || 0;
      const qty = Number(item.quantity);
      const profit = (unitPrice - unitCost) * qty;
      totalProfit += profit;

      const saleItemId = `item_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const deductionUnits = item.deductionUnits !== undefined ? Number(item.deductionUnits) : qty;
      const savedItem: SyncedSaleItem = {
        id: saleItemId,
        sale_id: saleId,
        product_id: item.product_id || null,
        product_name: item.product_name,
        quantity: qty,
        ...(Number.isFinite(deductionUnits) && deductionUnits !== qty ? { deductionUnits } : {}),
        unit_price: unitPrice,
        unit_cost: unitCost,
        owner_user_id: unit.ownerUserId,
        barcode: (item as any).barcode || null,
        batch_number: (item as any).batch_number || null,
        internal_sku: (item as any).internal_sku || null,
        created_at: now,
      };
      saleItemsList.push(savedItem);
      unit.sale_items.push(savedItem);

      if (item.product_id) {
        const prodIndex = unit.products.findIndex((p) => p.id === item.product_id);
        if (prodIndex >= 0) {
          const prod = unit.products[prodIndex];
          const desc = String(prod.description || "");
          const isMadeOnOrder = desc.includes("[MADE_ON_ORDER]") || desc.includes("[SERVICE]") || Number(prod.stock_units) === -1;
          const deductionUnits = item.deductionUnits !== undefined ? Number(item.deductionUnits) : qty;
          const newStock = isMadeOnOrder ? prod.stock_units : Math.max(0, Number((prod.stock_units - deductionUnits).toFixed(4)));
          unit.products[prodIndex] = {
            ...prod,
            stock_units: newStock,
            updated_at: now,
          };
          updatedProducts.push({ id: prod.id, stock_units: newStock });

          unit.stock_movements.unshift({
            id: `mov_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            business_id: businessId,
            product_id: prod.id,
            owner_user_id: unit.ownerUserId,
            type: "out",
            quantity: deductionUnits,
            reason: "POS Sale",
            note: `Sold via POS by ${processedBy} (Sale ${saleId.slice(0, 8)})`,
            reference_id: saleId,
            reference_type: "pos_sale",
            created_by: payload.userId,
            created_at: now,
          });
        }
      }
    }

    const savedSale: SyncedSale = {
      id: saleId,
      business_id: businessId,
      owner_user_id: unit.ownerUserId || payload.userId,
      ...(requestedKey ? { idempotency_key: requestedKey } : {}),
      total: totalNum,
      profit: payload.sale.profit !== undefined ? Number(payload.sale.profit) : totalProfit,
      ...(rawSale.subtotal !== undefined ? { subtotal: Number(rawSale.subtotal) } : {}),
      ...(rawSale.discount !== undefined ? { discount: Number(rawSale.discount) } : {}),
      ...(rawSale.tax !== undefined ? { tax: Number(rawSale.tax) } : {}),
      ...(rawSale.secondary_tax !== undefined ? { secondary_tax: Number(rawSale.secondary_tax) } : {}),
      ...(rawSale.tax_rate !== undefined ? { tax_rate: Number(rawSale.tax_rate) } : {}),
      ...(rawSale.tax_pricing_mode ? { tax_pricing_mode: rawSale.tax_pricing_mode } : {}),
      ...(rawSale.currency ? { currency: String(rawSale.currency).toUpperCase() } : {}),
      status: payload.sale.status || "completed",
      processed_by: processedBy,
      customer_name: rawSale.customer_name || null,
      customer_phone: rawSale.customer_phone || null,
      invoice_no: rawSale.invoice_no || rawSale.receipt_no || null,
      receipt_no: rawSale.receipt_no || rawSale.invoice_no || null,
      payment_method: rawSale.payment_method || null,
      created_at: now,
    };

    unit.sales.unshift(savedSale);
    if (requestedKey) {
      unit.processedIdempotencyKeys[requestedKey] = saleId;
    }
    unit.processedIdempotencyKeys[saleId] = saleId;
    unit.lastSyncedAt = now;
    this.persist();

    this.syncSaleToSupabase(businessId, savedSale, saleItemsList, unit.ownerUserId || payload.userId);

    return {
      success: true,
      duplicate: false,
      sale: savedSale,
      items: saleItemsList,
      updatedProducts,
    };
  }

  /**
   * Idempotently void a sale and restore deducted product stock exactly once.
   */
  public voidSale(
    businessId: string,
    saleIdOrInvoice: string,
    opts?: { actorUserId?: string; actorName?: string; reason?: string }
  ): {
    success: boolean;
    alreadyVoided?: boolean;
    code?: string;
    error?: string;
    sale?: SyncedSale;
    restoredProducts: { id: string; stock_units: number }[];
  } {
    const unit = this.getOrCreateBusinessUnit(businessId);
    const needle = String(saleIdOrInvoice || "").trim();
    const sIdx = unit.sales.findIndex(
      (s) =>
        s.id === needle ||
        (s.invoice_no && s.invoice_no.toLowerCase() === needle.toLowerCase()) ||
        (s.receipt_no && s.receipt_no.toLowerCase() === needle.toLowerCase())
    );
    if (sIdx < 0) {
      return { success: false, code: "NOT_FOUND", error: "Sale not found.", restoredProducts: [] };
    }

    const sale = unit.sales[sIdx];
    if (sale.status === "voided") {
      return { success: true, alreadyVoided: true, sale, restoredProducts: [] };
    }

    const now = new Date().toISOString();
    unit.sales[sIdx] = {
      ...sale,
      status: "voided",
      voided_at: now,
      void_reason: opts?.reason || "Sale Voided",
      voided_by: opts?.actorName || "Staff",
    };

    // Determine exact deducted quantities from original pos_sale stock movements (or fallback to sale_items)
    const restoreMap: Record<string, number> = {};
    const saleMovements = unit.stock_movements.filter(
      (m) => m.reference_id === sale.id && m.reference_type === "pos_sale" && m.type === "out"
    );
    if (saleMovements.length > 0) {
      for (const m of saleMovements) {
        if (m.product_id) {
          restoreMap[m.product_id] = (restoreMap[m.product_id] || 0) + Math.abs(Number(m.quantity) || 0);
        }
      }
    } else {
      const items = unit.sale_items.filter((it) => it.sale_id === sale.id);
      for (const it of items) {
        if (it.product_id) {
          restoreMap[it.product_id] = (restoreMap[it.product_id] || 0) + Math.abs(Number(it.quantity) || 0);
        }
      }
    }

    const restoredProducts: { id: string; stock_units: number }[] = [];
    const isUUID = (str?: string | null) =>
      Boolean(str && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str));

    for (const [pid, qtyToRestore] of Object.entries(restoreMap)) {
      if (qtyToRestore <= 0) continue;
      const pIdx = unit.products.findIndex((p) => p.id === pid);
      if (pIdx >= 0) {
        const prod = unit.products[pIdx];
        const desc = String(prod.description || "");
        const isMadeOnOrder = desc.includes("[MADE_ON_ORDER]") || desc.includes("[SERVICE]") || Number(prod.stock_units) === -1;
        const nextStock = isMadeOnOrder ? prod.stock_units : Number(((Number(prod.stock_units) || 0) + qtyToRestore).toFixed(4));
        unit.products[pIdx] = {
          ...prod,
          stock_units: nextStock,
          updated_at: now,
        };
        restoredProducts.push({ id: pid, stock_units: nextStock });

        if (isUUID(pid)) {
          try {
            serverSupabase.from("products").update({ stock_units: nextStock, updated_at: now }).eq("id", pid).then(() => {});
          } catch {
            /* ignore */
          }
        }
      }

      unit.stock_movements.unshift({
        id: `mov_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        business_id: businessId,
        product_id: pid,
        owner_user_id: unit.ownerUserId,
        type: "void",
        quantity: qtyToRestore,
        reason: opts?.reason || "Sale Voided",
        note: `Restored ${qtyToRestore} units from voided sale ${sale.invoice_no || sale.id.slice(0, 8)}`,
        reference_id: sale.id,
        reference_type: "sale_void",
        created_by: opts?.actorUserId || "system",
        created_at: now,
      });
    }

    if (isUUID(sale.id)) {
      try {
        serverSupabase.from("sales").update({ status: "voided" }).eq("id", sale.id).then(() => {});
      } catch {
        /* ignore */
      }
    }

    unit.lastSyncedAt = now;
    this.persist();
    return {
      success: true,
      sale: unit.sales[sIdx],
      restoredProducts,
    };
  }

  /**
   * Adjust stock for a single product
   */
  public adjustStock(
    businessId: string,
    productId: string,
    deltaQuantity: number,
    type: "in" | "out" | "set",
    reason: string,
    note?: string,
    userId?: string
  ): { success: boolean; newStock: number } {
    const unit = this.getOrCreateBusinessUnit(businessId);
    const prodIndex = unit.products.findIndex((p) => p.id === productId);
    const now = new Date().toISOString();
    const qty = Math.abs(deltaQuantity);

    let newStock = 0;
    if (prodIndex >= 0) {
      const prod = unit.products[prodIndex];
      if (type === "set") {
        newStock = Math.max(0, qty);
      } else if (type === "in") {
        newStock = prod.stock_units + qty;
      } else {
        newStock = Math.max(0, prod.stock_units - qty);
      }
      unit.products[prodIndex] = {
        ...prod,
        stock_units: newStock,
        updated_at: now,
      };
    } else {
      // Product not yet in in-memory cache
      newStock = type === "set" ? Math.max(0, qty) : (type === "in" ? qty : 0);
      unit.products.push({
        id: productId,
        business_id: businessId,
        name: note?.split("·")?.[0]?.trim() || "Item",
        purchase_cost: 0,
        retail_price: 0,
        stock_units: newStock,
        min_stock_alert: 5,
        status: "active",
        created_at: now,
        updated_at: now,
      });
    }

    unit.stock_movements.unshift({
      id: `mov_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      business_id: businessId,
      product_id: productId,
      owner_user_id: unit.ownerUserId,
      type: type === "out" ? "adjustment" : (type === "set" ? "adjustment" : "restock"),
      quantity: type === "out" ? -qty : qty,
      reason: reason || (type === "in" ? "Restock Intake" : "Stock Adjustment"),
      note: note || `Adjusted stock by ${type === "in" ? "+" : (type === "set" ? "=" : "-")}${qty}`,
      created_by: userId,
      created_at: now,
    });

    unit.lastSyncedAt = now;
    this.persist();

    const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(productId);
    try {
      if (isUUID) {
        serverSupabase.from("products").update({ stock_units: newStock, updated_at: now }).eq("id", productId).then(() => {});
      } else {
        serverSupabase.from("products").update({ stock_units: newStock, updated_at: now }).eq("business_id", businessId).ilike("id", productId).then(() => {});
      }
    } catch {
      /* ignore stock update error */
    }

    return { success: true, newStock };
  }

  /**
   * Held Orders (POS Cart Hold / Resume)
   */
  public saveHeldOrder(businessId: string, order: Partial<SyncedHeldOrder>): SyncedHeldOrder {
    const unit = this.getOrCreateBusinessUnit(businessId);
    const now = new Date().toISOString();
    const orderId = order.id || `held_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const saved: SyncedHeldOrder = {
      id: orderId,
      business_id: businessId,
      owner_user_id: unit.ownerUserId,
      customer_name: order.customer_name || null,
      customer_phone: order.customer_phone || null,
      customer_note: order.customer_note || null,
      cart_data: order.cart_data || [],
      total_amount: Number(order.total_amount) || 0,
      item_count: Number(order.item_count) || 0,
      created_at: order.created_at || now,
      updated_at: now,
    };

    const idx = unit.held_orders.findIndex((h) => h.id === orderId);
    if (idx >= 0) {
      unit.held_orders[idx] = saved;
    } else {
      unit.held_orders.unshift(saved);
    }

    this.persist();
    return saved;
  }

  public deleteHeldOrder(businessId: string, orderId: string): boolean {
    if (businessId) {
      const unit = this.getOrCreateBusinessUnit(businessId);
      const prev = unit.held_orders.length;
      unit.held_orders = unit.held_orders.filter((h) => h.id !== orderId);
      if (unit.held_orders.length !== prev) {
        this.persist();
        return true;
      }
      return false;
    }
    // Search across all businesses
    let changed = false;
    for (const unit of Object.values(this.store.businesses)) {
      const prev = unit.held_orders.length;
      unit.held_orders = unit.held_orders.filter((h) => h.id !== orderId);
      if (unit.held_orders.length !== prev) {
        changed = true;
      }
    }
    if (changed) {
      this.persist();
      return true;
    }
    return false;
  }

  /**
   * Record a customer return & refund.
   * Restocks eligible products, validates cumulative return quantities, and logs refund record.
   */
  public async recordReturn(
    businessId: string,
    payload: {
      returnRecord: {
        id?: string;
        sale_id: string;
        customer_name?: string;
        cashier_name?: string;
        total_refund: number;
        refund_method: string;
        reason: string;
        notes?: string;
      };
      items: {
        product_id?: string;
        product_name: string;
        return_qty: number;
        unit_price: number;
        unit_cost?: number;
        refund_amount: number;
        reason: string;
        restock: boolean;
      }[];
      userId?: string;
    }
  ): Promise<{
    success: boolean;
    duplicate?: boolean;
    code?: string;
    error?: string;
    returnRecord?: SyncedReturn;
    updatedProducts: { id: string; stock_units: number }[];
  }> {
    const unit = this.getOrCreateBusinessUnit(businessId);
    if (!unit.returns) unit.returns = [];
    const now = new Date().toISOString();
    const returnId = payload.returnRecord.id || `ret_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    if (payload.returnRecord.id) {
      const existingReturn = unit.returns.find((r) => r.id === payload.returnRecord.id);
      if (existingReturn) {
        return {
          success: true,
          duplicate: true,
          returnRecord: existingReturn,
          updatedProducts: [],
        };
      }
    }

    if (!Array.isArray(payload.items) || payload.items.length === 0) {
      return {
        success: false,
        code: "VALIDATION_ERROR",
        error: "Return must include at least one item.",
        updatedProducts: [],
      };
    }

    const originalSale = unit.sales.find(
      (s) =>
        s.id === payload.returnRecord.sale_id ||
        (s.invoice_no && s.invoice_no.toLowerCase() === payload.returnRecord.sale_id.toLowerCase()) ||
        (s.receipt_no && s.receipt_no.toLowerCase() === payload.returnRecord.sale_id.toLowerCase())
    );

    if (originalSale && originalSale.status === "voided") {
      return {
        success: false,
        code: "SALE_VOIDED_REJECTED",
        error: "Cannot process a return against a voided sale.",
        updatedProducts: [],
      };
    }

    // Validate return quantities and enforce over-return cap when original sale items are present
    const saleItemsForOrder = originalSale
      ? unit.sale_items.filter((si) => si.sale_id === originalSale.id)
      : [];

    const batchReturnCounts: Record<string, number> = {};
    for (const item of payload.items) {
      const qty = Number(item.return_qty);
      if (!Number.isFinite(qty) || qty <= 0) {
        return {
          success: false,
          code: "VALIDATION_ERROR",
          error: `Return quantity for "${item.product_name || "item"}" must be greater than zero.`,
          updatedProducts: [],
        };
      }

      if (originalSale && saleItemsForOrder.length > 0) {
        const key = item.product_id ? `id:${item.product_id}` : `name:${String(item.product_name || "").trim().toLowerCase()}`;
        batchReturnCounts[key] = (batchReturnCounts[key] || 0) + qty;

        const soldQtyFromItems = saleItemsForOrder
          .filter((si) =>
            item.product_id
              ? si.product_id === item.product_id
              : String(si.product_name || "").trim().toLowerCase() === String(item.product_name || "").trim().toLowerCase()
          )
          .reduce(
            (sum, si) => sum + Math.max(Number(si.quantity) || 0, Number((si as any).deductionUnits) || 0),
            0
          );

        const soldBaseUnitsFromMovements = item.product_id
          ? unit.stock_movements
              .filter(
                (m) =>
                  m.reference_id === originalSale.id &&
                  m.reference_type === "pos_sale" &&
                  m.type === "out" &&
                  m.product_id === item.product_id
              )
              .reduce((sum, m) => sum + Math.abs(Number(m.quantity) || 0), 0)
          : 0;

        const soldQty = Math.max(soldQtyFromItems, soldBaseUnitsFromMovements);

        const priorReturnedQty = unit.returns
          .filter((r) => r.sale_id === originalSale.id)
          .flatMap((r) => r.items || [])
          .filter((ri) =>
            item.product_id
              ? ri.product_id === item.product_id
              : String(ri.product_name || "").trim().toLowerCase() === String(item.product_name || "").trim().toLowerCase()
          )
          .reduce((sum, ri) => sum + (Number(ri.return_qty) || 0), 0);

        if (priorReturnedQty + batchReturnCounts[key] > soldQty + 1e-9) {
          return {
            success: false,
            code: "OVER_RETURN_REJECTED",
            error: `Cannot return ${batchReturnCounts[key]} of "${item.product_name}": sold ${soldQty}, already returned ${priorReturnedQty}.`,
            updatedProducts: [],
          };
        }
      }
    }

    const savedReturn: SyncedReturn = {
      id: returnId,
      business_id: businessId,
      sale_id: originalSale?.id || payload.returnRecord.sale_id,
      invoice_no: (payload.returnRecord as any).invoice_no || originalSale?.invoice_no || originalSale?.receipt_no || null,
      customer_name: payload.returnRecord.customer_name || originalSale?.customer_name || null,
      cashier_name: payload.returnRecord.cashier_name || originalSale?.processed_by || "Cashier",
      total_refund: Number(payload.returnRecord.total_refund) || 0,
      refund_method: payload.returnRecord.refund_method || "cash",
      reason: payload.returnRecord.reason || "Customer Return",
      notes: payload.returnRecord.notes || null,
      original_sale_total: originalSale ? originalSale.total : null,
      original_sale_date: originalSale ? originalSale.created_at : null,
      items: payload.items,
      created_at: now,
    };

    unit.returns.unshift(savedReturn);

    const updatedProducts: { id: string; stock_units: number }[] = [];
    const isUUID = (str?: string | null) => Boolean(str && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str));

    // Restock products and log stock movement
    for (const item of payload.items) {
      if (item.restock !== false) {
        let pIdx = -1;
        if (item.product_id) {
          pIdx = unit.products.findIndex((p) => p.id === item.product_id);
        }
        if (pIdx < 0 && item.product_name) {
          const cleanName = item.product_name.replace(/\[.*?\]/g, "").trim().toLowerCase();
          pIdx = unit.products.findIndex(
            (p) =>
              p.name.toLowerCase() === cleanName ||
              p.name.toLowerCase() === item.product_name.toLowerCase() ||
              cleanName.includes(p.name.toLowerCase()) ||
              p.name.toLowerCase().includes(cleanName)
          );
        }

        let targetProdId = pIdx >= 0 ? unit.products[pIdx].id : item.product_id;
        let targetStock = pIdx >= 0 ? (unit.products[pIdx].stock_units || 0) : 0;
        let targetName = pIdx >= 0 ? unit.products[pIdx].name : item.product_name;

        // If not in unit.products memory, query Supabase directly
        if (pIdx < 0) {
          try {
            let q = serverSupabase.from("products").select("id, stock_units, name").eq("business_id", businessId);
            if (targetProdId && isUUID(targetProdId)) {
              q = q.eq("id", targetProdId);
            } else if (item.product_name) {
              const cleanName = item.product_name.replace(/\[.*?\]/g, "").trim();
              q = q.ilike("name", cleanName);
            }
            const { data: found } = await (q.maybeSingle() as any);
            if (found) {
              targetProdId = found.id;
              targetStock = Number(found.stock_units) || 0;
              targetName = found.name;
            }
          } catch (e) {
            console.warn("Supabase lookup error during restock:", e);
          }
        }

        const qtyToAdd = Number(item.return_qty) || 0;
        const newStock = targetStock + qtyToAdd;

        if (pIdx >= 0) {
          unit.products[pIdx].stock_units = newStock;
          unit.products[pIdx].updated_at = now;
        }

        if (targetProdId) {
          updatedProducts.push({ id: targetProdId, stock_units: newStock });
          try {
            if (isUUID(targetProdId)) {
              await serverSupabase.from("products").update({ stock_units: newStock, updated_at: now }).eq("id", targetProdId);
            } else {
              const cleanName = (targetName || item.product_name).replace(/\[.*?\]/g, "").trim();
              await serverSupabase.from("products").update({ stock_units: newStock, updated_at: now }).eq("business_id", businessId).ilike("name", cleanName);
            }
          } catch (upErr) {
            console.warn("Notice updating stock in Supabase:", upErr);
          }
        }

        // Register atomic stock movement
        unit.stock_movements.unshift({
          id: `mov_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          business_id: businessId,
          product_id: targetProdId || "unknown",
          owner_user_id: unit.ownerUserId,
          type: "return",
          quantity: qtyToAdd,
          reason: `Return/Refund: ${item.reason || "Customer Return"}`,
          note: `Restocked ${item.return_qty}x for Sale #${originalSale?.invoice_no || payload.returnRecord.sale_id}`,
          reference_id: returnId,
          reference_type: "return",
          created_by: payload.userId,
          created_at: now,
        });
      }
    }

    // Adjust corresponding sale status in memory and Supabase
    const sIdx = unit.sales.findIndex(
      (s) =>
        s.id === payload.returnRecord.sale_id ||
        (s.invoice_no && s.invoice_no.toLowerCase() === payload.returnRecord.sale_id.toLowerCase()) ||
        (s.receipt_no && s.receipt_no.toLowerCase() === payload.returnRecord.sale_id.toLowerCase())
    );
    if (sIdx >= 0) {
      unit.sales[sIdx].status = "refunded";
    }

    const targetSaleId = originalSale?.id || payload.returnRecord.sale_id;
    if (targetSaleId) {
      try {
        if (isUUID(targetSaleId)) {
          await serverSupabase.from("sales").update({ status: "refunded" }).eq("id", targetSaleId);
        }
        if (originalSale?.id && isUUID(originalSale.id)) {
          await serverSupabase.from("sales").update({ status: "refunded" }).eq("id", originalSale.id);
        }
      } catch (err) {
        console.warn("Notice updating refunded status in Supabase:", err);
      }
    }

    unit.lastSyncedAt = now;
    this.persist();
    return { success: true, returnRecord: savedReturn, updatedProducts };
  }

  public dismissSaleFromReturn(businessId: string, saleId: string): boolean {
    const unit = this.getOrCreateBusinessUnit(businessId);
    const sIdx = unit.sales.findIndex((s) => s.id === saleId || s.invoice_no === saleId || (s as any).receipt_no === saleId);
    if (sIdx >= 0) {
      unit.sales[sIdx].status = "refunded";
      this.persist();
    }
    const isUUID = (str?: string | null) => Boolean(str && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str));
    try {
      if (isUUID(saleId)) {
        serverSupabase.from("sales").update({ status: "refunded" }).eq("id", saleId).then(() => {});
      } else {
        serverSupabase.from("sales").update({ status: "refunded" }).eq("business_id", businessId).or(`id.eq.${saleId},invoice_no.eq.${saleId}`).then(() => {});
      }
    } catch {
      /* ignore sale update error */
    }
    return true;
  }

  public getReturns(businessId: string): SyncedReturn[] {
    const unit = this.getOrCreateBusinessUnit(businessId);
    return unit.returns || [];
  }

  private async syncProductsToSupabase(businessId: string, products: SyncedProduct[], ownerUserId?: string) {
    try {
      const isUUID = (str?: string | null) => Boolean(str && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str));
      if (!isUUID(businessId)) return;

      let resolvedOwnerId = isUUID(ownerUserId) ? ownerUserId : undefined;
      if (!resolvedOwnerId) {
        const { data: bRow } = await serverSupabase.from("businesses").select("owner_user_id").eq("id", businessId).maybeSingle();
        if (bRow?.owner_user_id && isUUID(bRow.owner_user_id)) {
          resolvedOwnerId = bRow.owner_user_id;
        }
      }

      if (!resolvedOwnerId) return;

      const validRows = products
        .filter((p) => !isFakeOrDemoProduct(p) && !this.isRecentlyDeleted(p.id))
        .map((p) => {
          const validId = isUUID(p.id) ? p.id : undefined;
          return {
            ...(validId ? { id: validId } : {}),
            business_id: businessId,
            owner_user_id: resolvedOwnerId,
            name: p.name || "Product",
            internal_sku: p.internal_sku || null,
            barcode: p.barcode || null,
            description: p.description || null,
            category_id: isUUID(p.category_id) ? p.category_id : null,
            purchase_cost: Number(p.purchase_cost) || 0,
            retail_price: Number(p.retail_price) || 0,
            discount_price: p.discount_price ? Number(p.discount_price) : null,
            stock_units: Number(p.stock_units) || 0,
            min_stock_alert: Number(p.min_stock_alert) || 5,
            batch_number: p.batch_number || null,
            expiry_date: p.expiry_date || null,
            status: p.status || "active",
            images: Array.isArray(p.images) ? p.images : [],
            updated_at: new Date().toISOString(),
          };
        });

      if (validRows.length > 0) {
        for (let i = 0; i < validRows.length; i += 50) {
          const batch = validRows.slice(i, i + 50);
          await serverSupabase.from("products").upsert(batch, { onConflict: "id" });
        }
        await serverSupabase.from("businesses").update({ listed_products: validRows.length, updated_at: new Date().toISOString() }).eq("id", businessId);
      }
    } catch (err) {
      console.warn("Notice syncing products to Supabase:", err);
    }
  }

  private async syncSaleToSupabase(businessId: string, sale: SyncedSale, items: SyncedSaleItem[], ownerUserId?: string) {
    try {
      const isUUID = (str?: string | null) => Boolean(str && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str));
      if (!isUUID(businessId)) return;

      let resolvedOwnerId = isUUID(ownerUserId) ? ownerUserId : undefined;
      if (!resolvedOwnerId) {
        const { data: bRow } = await serverSupabase.from("businesses").select("owner_user_id").eq("id", businessId).maybeSingle();
        if (bRow?.owner_user_id && isUUID(bRow.owner_user_id)) {
          resolvedOwnerId = bRow.owner_user_id;
        }
      }
      if (!resolvedOwnerId) return;

      const saleId = isUUID(sale.id) ? sale.id : crypto.randomUUID();
      const saleRow = {
        id: saleId,
        business_id: businessId,
        owner_user_id: resolvedOwnerId,
        total: Number(sale.total) || 0,
        profit: Number(sale.profit) || 0,
        status: sale.status || "completed",
        created_at: sale.created_at || new Date().toISOString(),
      };

      await serverSupabase.from("sales").insert(saleRow);

      if (items && items.length > 0) {
        const itemRows = items.map((item) => ({
          sale_id: saleId,
          owner_user_id: resolvedOwnerId,
          product_id: isUUID(item.product_id) ? item.product_id : null,
          product_name: item.product_name,
          quantity: Number(item.quantity) || 1,
          unit_price: Number(item.unit_price) || 0,
          unit_cost: Number(item.unit_cost) || 0,
        }));
        await serverSupabase.from("sale_items").insert(itemRows);
      }
    } catch (err) {
      console.warn("Notice syncing sale to Supabase:", err);
    }
  }
}

export const businessDataSyncService = new BusinessDataSyncService();

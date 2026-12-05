import { supabase } from "@/integrations/supabase/client";

export function isDemoProduct(p: any): boolean {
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

export interface SyncedProductItem {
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
  created_at?: string;
  updated_at?: string;
}

export interface SyncedReportsPayload {
  products: any[];
  sales: any[];
  sale_items: any[];
  stock_movements: any[];
  purchases: any[];
  purchase_items: any[];
  categories: any[];
}

async function getAuthHeaders(extra: Record<string, string> = {}): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (token) {
      return { ...extra, Authorization: `Bearer ${token}` };
    }
  } catch {
    /* ignore */
  }
  return { ...extra };
}

/**
 * Syncs the current business owner's catalog to the central sync server.
 * Ensures any invited employee can immediately see, scan, and sell these items.
 */
export async function syncOwnerDataToServer(businessId: string, ownerUserId?: string, businessName?: string) {
  if (!businessId) return;

  try {
    const [
      { data: products },
      { data: sales },
      { data: items },
      { data: movements },
      { data: categories },
    ] = await Promise.all([
      supabase.from("products").select("*").eq("business_id", businessId),
      supabase.from("sales").select("*").eq("business_id", businessId).limit(100),
      supabase.from("sale_items").select("*").limit(200),
      supabase.from("stock_movements").select("*").eq("business_id", businessId).limit(100),
      supabase.from("product_categories").select("*"),
    ]);

    if (products !== null && Array.isArray(products)) {
      const cleanProducts = products.filter((p: any) => !isDemoProduct(p));
      const headers = await getAuthHeaders({ "Content-Type": "application/json" });
      await fetch("/api/sync/batch", {
        method: "POST",
        headers,
        body: JSON.stringify({
          businessId,
          ownerUserId,
          businessName,
          products: cleanProducts,
          replace: true,
          sales: sales || [],
          sale_items: items || [],
          stock_movements: movements || [],
          categories: categories || [],
        }),
      });
    }
  } catch (err) {
    console.warn("Notice in syncOwnerDataToServer:", err);
  }
}

/**
 * Fetch products for POS / Inventory / Low Stock.
 * Supports both Owner (Supabase direct) and Employees (Synchronized server engine).
 */
export async function fetchSyncedProducts(
  businessId: string,
  options: {
    role?: string;
    isStaff?: boolean;
    ownerUserId?: string;
    statusOnly?: string;
  } = {}
): Promise<SyncedProductItem[]> {
  if (!businessId) return [];

  // 1. ALWAYS query Supabase directly first for the business (real realtime database)
  try {
    let query = supabase.from("products").select("*").eq("business_id", businessId);
    if (options.statusOnly) {
      query = query.eq("status", options.statusOnly);
    }
    const { data, error } = await query.order("name");

    if (!error && data && data.length > 0) {
      const cleanData = (data as SyncedProductItem[]).filter((p) => !isDemoProduct(p));
      return cleanData;
    }
  } catch (err) {
    console.warn("Supabase direct query:", err);
  }

  const headers = await getAuthHeaders();

  // 2. Fetch from authoritative PostgreSQL products endpoint
  try {
    const res = await fetch(`/api/user/products?businessId=${encodeURIComponent(businessId)}`, {
      headers,
    });
    if (res.ok) {
      const data = await res.json();
      if (data.success && Array.isArray(data.products) && data.products.length > 0) {
        let cleanProducts = (data.products as SyncedProductItem[]).filter((p) => !isDemoProduct(p));
        if (options.statusOnly) {
          cleanProducts = cleanProducts.filter((p) => p.status === options.statusOnly);
        }
        if (cleanProducts.length > 0) {
          return cleanProducts;
        }
      }
    }
  } catch (apiErr) {
    console.warn("Notice querying /api/user/products:", apiErr);
  }

  // 3. Fetch from the dedicated Operational Sync Engine
  try {
    const res = await fetch(
      `/api/sync/business-data?businessId=${encodeURIComponent(businessId)}&role=${encodeURIComponent(options.role || "manager")}&refresh=true`,
      { headers }
    );
    if (res.ok) {
      const data = await res.json();
      if (data.success && Array.isArray(data.products)) {
        let cleanProducts = (data.products as SyncedProductItem[]).filter((p) => !isDemoProduct(p));
        if (options.statusOnly) {
          cleanProducts = cleanProducts.filter((p) => p.status === options.statusOnly);
        }
        return cleanProducts;
      }
    }
  } catch (err) {
    console.warn("Notice querying sync engine:", err);
  }

  return [];
}


/**
 * Fetch synchronized operational dataset for Reports & Analytics
 */
export async function fetchSyncedReportsData(
  businessId: string,
  role = "manager",
  isStaff = false
): Promise<SyncedReportsPayload> {
  const fallback: SyncedReportsPayload = {
    products: [],
    sales: [],
    sale_items: [],
    stock_movements: [],
    purchases: [],
    purchase_items: [],
    categories: [],
  };

  if (!businessId) return fallback;

  // 1. ALWAYS query Supabase directly first (real operational database)
  try {
    const [
      { data: salesData, error: salesErr },
      { data: itemsData },
      { data: productsData, error: productsErr },
      { data: catData },
      { data: movementsData },
      { data: purchasesData, error: purchasesErr },
      { data: purchaseItemsData },
    ] = await Promise.all([
      supabase.from("sales").select("*").eq("business_id", businessId).order("created_at", { ascending: false }),
      supabase.from("sale_items").select("*"),
      supabase.from("products").select("*").eq("business_id", businessId),
      supabase.from("product_categories").select("*"),
      supabase.from("stock_movements").select("*").eq("business_id", businessId).order("created_at", { ascending: false }),
      supabase.from("purchases").select("*").eq("business_id", businessId).order("created_at", { ascending: false }),
      supabase.from("purchase_items").select("*"),
    ]);

    const hasDirectData =
      !salesErr &&
      !productsErr &&
      !purchasesErr &&
      ((salesData?.length || 0) > 0 ||
        (productsData?.length || 0) > 0 ||
        (purchasesData?.length || 0) > 0 ||
        (movementsData?.length || 0) > 0);

    if (hasDirectData) {
      return {
        products: (productsData || []).filter((p: any) => !isDemoProduct(p)),
        sales: salesData || [],
        sale_items: itemsData || [],
        stock_movements: movementsData || [],
        purchases: purchasesData || [],
        purchase_items: purchaseItemsData || [],
        categories: catData || [],
      };
    }
  } catch (err) {
    console.warn("Direct Supabase reports query notice:", err);
  }

  // 2. Fetch from sync server (hydrates from service-role PostgreSQL when direct RLS returns empty/errors)
  try {
    const headers = await getAuthHeaders();
    const res = await fetch(
      `/api/sync/business-data?businessId=${encodeURIComponent(businessId)}&role=${encodeURIComponent(role)}&refresh=true`,
      { headers }
    );
    if (res.ok) {
      const data = await res.json();
      if (data.success) {
        return {
          products: (data.products || []).filter((p: any) => !isDemoProduct(p)),
          sales: data.sales || [],
          sale_items: data.sale_items || [],
          stock_movements: data.stock_movements || [],
          purchases: data.purchases || [],
          purchase_items: data.purchase_items || [],
          categories: data.categories || [],
        };
      }
    }
  } catch (err) {
    console.warn("Notice in fetchSyncedReportsData:", err);
  }

  return fallback;
}

/**
 * Record a finalized POS Sale with automatic inventory deduction and stock movement logging.
 */
export async function recordSyncedSale(
  businessId: string,
  payload: {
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
    items: {
      product_id?: string;
      product_name: string;
      quantity: number;
      unit_price: number;
      unit_cost?: number;
      deductionUnits?: number;
      barcode?: string | null;
      batch_number?: string | null;
      internal_sku?: string | null;
    }[];
    cashierName?: string;
    userId?: string;
    isStaff?: boolean;
    idempotencyKey?: string;
  }
) {
  // 1. Post to Central Sync Engine
  let syncResult: any = null;
  try {
    const headers = await getAuthHeaders({ "Content-Type": "application/json" });
    const res = await fetch("/api/sync/sale", {
      method: "POST",
      headers,
      body: JSON.stringify({
        businessId,
        sale: payload.sale,
        items: payload.items,
        cashierName: payload.cashierName,
        userId: payload.userId,
        idempotencyKey: payload.idempotencyKey,
      }),
    });
    const parsedJson = await res.json().catch(() => null);
    if (res.ok && parsedJson) {
      syncResult = parsedJson;
    } else if (!res.ok) {
      const isAuthoritativeRejection =
        res.status === 400 || res.status === 401 || res.status === 403 || res.status === 409 || res.status === 422;
      if (isAuthoritativeRejection) {
        return {
          success: false,
          rejected: true,
          status: res.status,
          code: parsedJson?.code || (res.status === 409 ? "INSUFFICIENT_STOCK" : "CHECKOUT_REJECTED"),
          error: parsedJson?.error || "Transaction rejected by server validation.",
        };
      }
      return {
        success: false,
        status: res.status,
        error: parsedJson?.error || "Temporary server error while saving sale.",
      };
    }
  } catch (err) {
    console.warn("Error posting sale to sync server:", err);
  }

  // 2. Always record in Supabase database (unless duplicate idempotent replay already recorded it)
  if (!syncResult?.duplicate) {
    try {
      const isUuid = (str?: string | null): boolean =>
        Boolean(str && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str));

      const saleRow: any = {
        business_id: businessId,
        owner_user_id: payload.userId,
        total: Number(payload.sale.total) || 0,
        profit: Number(payload.sale.profit) || 0,
        status: payload.sale.status || "completed",
        processed_by: payload.cashierName || "Cashier",
      };

      if (isUuid(payload.sale.id)) {
        saleRow.id = payload.sale.id;
      } else if (isUuid(syncResult?.sale?.id)) {
        saleRow.id = syncResult.sale.id;
      }

      const { data: insertedSale, error: saleInsertError } = await supabase
        .from("sales")
        .insert(saleRow)
        .select("id")
        .maybeSingle();

      if (saleInsertError) {
        console.warn("Notice recording sale in Supabase:", saleInsertError.message);
      }

      const finalSaleId = insertedSale?.id || (isUuid(saleRow.id) ? saleRow.id : null);

      if (finalSaleId && Array.isArray(payload.items) && payload.items.length > 0) {
        const itemsRows = payload.items.map((i) => ({
          sale_id: finalSaleId,
          owner_user_id: payload.userId,
          product_id: isUuid(i.product_id) ? i.product_id : null,
          product_name: i.product_name,
          quantity: Math.max(1, Math.round(Number(i.quantity) || 1)),
          unit_price: Number(i.unit_price) || 0,
          unit_cost: Number(i.unit_cost) || 0,
        }));
        await supabase.from("sale_items").insert(itemsRows);
      }
    } catch (supErr) {
      console.warn("Notice recording sale in Supabase:", supErr);
    }
  }

  // 3. Dispatch window events for instant UI reactivity
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("geflow:sales-updated", { detail: { businessId } }));
    window.dispatchEvent(new CustomEvent("geflow:products-updated", { detail: { businessId } }));
    window.dispatchEvent(new CustomEvent("geflow:stock-updated", { detail: { businessId } }));
  }

  return syncResult;
}

/**
 * Save / Update a product across sync engine and Supabase
 */
export async function saveSyncedProduct(
  businessId: string,
  product: Partial<SyncedProductItem>,
  userId?: string,
  isStaff = false
) {
  let savedProduct: SyncedProductItem | null = null;
  const authHeaders = await getAuthHeaders({ "Content-Type": "application/json" });

  // 1. Primary: Save directly to Supabase PostgreSQL database collection via server API
  try {
    const res = await fetch("/api/user/products/save", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ businessId, product, ownerUserId: userId }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data?.success && data?.product) {
        savedProduct = data.product;
      }
    }
  } catch (err) {
    console.warn("Notice saving product via user products API:", err);
  }

  // 2. Also Post to Sync Engine
  try {
    const res = await fetch("/api/sync/product", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ businessId, product, userId }),
    });
    if (res.ok && !savedProduct) {
      const data = await res.json();
      savedProduct = data.product;
    }
  } catch (err) {
    console.warn("Notice saving product to sync server:", err);
  }

  // 3. Fallback direct client write
  try {
    const isUuid = (str?: string | null): boolean =>
      Boolean(str && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str));

    const payload: any = {
      ...product,
      business_id: businessId,
      owner_user_id: userId,
    };
    // Strip non-column/client-only helper fields if any
    delete payload.displayText;
    delete payload.stockStatus;

    if (product.id && isUuid(product.id)) {
      await supabase.from("products").update(payload).eq("id", product.id);
    } else {
      if (!isUuid(payload.id)) {
        delete payload.id;
      }
      await supabase.from("products").insert(payload);
    }
  } catch (supErr) {
    console.warn("Notice saving product in Supabase:", supErr);
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("geflow:products-updated", { detail: { businessId } }));
  }

  return savedProduct;
}

/**
 * Adjust stock units
 */
export async function adjustSyncedStock(
  businessId: string,
  productId: string,
  deltaQuantity: number,
  type: "in" | "out",
  reason: string,
  note?: string,
  userId?: string,
  isStaff = false
) {
  let result: any = null;
  try {
    const headers = await getAuthHeaders({ "Content-Type": "application/json" });
    const res = await fetch("/api/sync/adjust-stock", {
      method: "POST",
      headers,
      body: JSON.stringify({
        businessId,
        productId,
        deltaQuantity,
        type,
        reason,
        note,
        userId,
      }),
    });
    if (res.ok) {
      result = await res.json();
    }
  } catch (err) {
    console.warn("Notice adjusting stock:", err);
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("geflow:products-updated", { detail: { businessId } }));
    window.dispatchEvent(new CustomEvent("geflow:stock-updated", { detail: { businessId } }));
  }

  return result;
}

/**
 * Held Orders sync methods
 */
export async function getSyncedHeldOrders(businessId: string) {
  try {
    const res = await fetch(`/api/sync/held-orders?businessId=${encodeURIComponent(businessId)}`);
    if (res.ok) {
      const data = await res.json();
      return data.heldOrders || [];
    }
  } catch {
    /* ignore */
  }
  return [];
}

export async function saveSyncedHeldOrder(businessId: string, order: any) {
  try {
    const res = await fetch("/api/sync/held-orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ businessId, order }),
    });
    if (res.ok) {
      const data = await res.json();
      return data.heldOrder;
    }
  } catch {
    /* ignore */
  }
  return null;
}

export async function deleteSyncedHeldOrder(businessId: string, orderId: string) {
  try {
    await fetch("/api/sync/held-orders", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ businessId, orderId }),
    });
  } catch {
    /* ignore */
  }
}
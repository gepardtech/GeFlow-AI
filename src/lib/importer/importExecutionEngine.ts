import { supabase } from "@/integrations/supabase/client";
import { ImportResultSummary, NormalizedProduct } from "./types";
import { recordStockMovement } from "@/lib/stockMovementService";
import { parseProductUOM } from "@/lib/uomRegistry";
import { saveSyncedProduct } from "@/lib/businessSync";
import {
  embedVariationsConfigInDescription,
  ExistingParentProductRef,
  extractVariationsConfigFromDescription,
  groupImportProductsForVariations,
} from "./variationGroupingEngine";
import type { ProductVariationsConfig } from "@/server/productVariationsStorage";

export interface ImportExecutionParams {
  products: NormalizedProduct[];
  businessId: string;
  ownerUserId: string;
  industryType?: string | null;
  onProgress?: (progress: {
    stage?: string;
    processed: number;
    total: number;
    currentName: string;
    percentage: number;
  }) => void;
}

export const generateImportBatchId = (): string => {
  const year = new Date().getFullYear();
  const randomSuffix = Math.random().toString(36).substring(2, 9).toUpperCase();
  return `IMP-${year}-${randomSuffix}`;
};

const parseCleanNumber = (val: any, fallback = 0): number => {
  if (val === null || val === undefined) return fallback;
  if (typeof val === "number") return isNaN(val) ? fallback : val;
  const cleaned = String(val).replace(/[^0-9.-]/g, "").trim();
  const num = parseFloat(cleaned);
  return isNaN(num) ? fallback : num;
};

const generateImportAutoSku = (name: string): string => {
  const clean = name.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 6) || "SKU";
  const rnd = Math.floor(1000 + Math.random() * 9000);
  return `${clean}-${rnd}`;
};

const hasHttpOrigin = (): boolean =>
  typeof window !== "undefined" &&
  typeof fetch !== "undefined" &&
  Boolean(window.location?.origin && window.location.origin.startsWith("http"));

const syncVariationsConfigToServer = async (config: ProductVariationsConfig): Promise<void> => {
  if (!hasHttpOrigin()) return;
  try {
    await fetch("/api/sync/product-variations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(config),
    });
  } catch (err) {
    console.warn("Notice syncing imported product variations:", err);
  }
};

export const executeProductImport = async ({
  products,
  businessId,
  ownerUserId,
  industryType: _industryType,
  onProgress,
}: ImportExecutionParams): Promise<ImportResultSummary> => {
  const startTime = Date.now();
  const batchId = generateImportBatchId();

  // Resolve current user if ownerUserId is missing
  let resolvedUserId = ownerUserId;
  if (!resolvedUserId) {
    const { data: authData } = await supabase.auth.getUser();
    resolvedUserId = authData?.user?.id || "";
  }

  const summary: ImportResultSummary = {
    batchId,
    totalRows: products.length,
    imported: 0,
    updated: 0,
    skipped: 0,
    failed: 0,
    errors: [],
    durationMs: 0,
    importedProductIds: [],
  };

  const selectedProducts = products.filter((p) => p.selected && p.status !== "skipped");
  const unselectedCount = products.length - selectedProducts.length;
  summary.skipped += unselectedCount;

  // 1. Pre-validation Phase: Verify Business, Categories & Existing Products
  onProgress?.({
    stage: "Validating",
    processed: 0,
    total: selectedProducts.length,
    currentName: "Running catalog validation and variation grouping...",
    percentage: 5,
  });

  // Fetch valid categories for this business
  const { data: dbCategories } = await supabase
    .from("product_categories")
    .select("id, name, parent_id")
    .or(`business_id.eq.${businessId},business_id.is.null`);

  const validCategoryIds = new Set((dbCategories || []).map((c) => c.id));
  const defaultCategoryId = dbCategories && dbCategories.length > 0 ? dbCategories[0].id : null;

  // Fetch existing products (and embedded variation configs) so grouping handles parent refs & re-imports accurately
  const existingDbParents: ExistingParentProductRef[] = [];
  try {
    const { data: existingRows } = await supabase
      .from("products")
      .select("id, name, internal_sku, barcode, description, stock_units, purchase_cost, retail_price, category_id")
      .eq("business_id", businessId);

    if (existingRows && Array.isArray(existingRows)) {
      for (const row of existingRows) {
        existingDbParents.push({
          ...row,
          variationsConfig: extractVariationsConfigFromDescription(row.description),
        });
      }
    }
  } catch {
    // Non-blocking fallback
  }

  // Also fetch live server variations storage if available in browser
  if (hasHttpOrigin() && businessId) {
    try {
      const vRes = await fetch(`/api/sync/product-variations?businessId=${encodeURIComponent(businessId)}`);
      if (vRes.ok) {
        const vData = await vRes.json();
        if (vData?.configs && Array.isArray(vData.configs)) {
          for (const cfg of vData.configs as ProductVariationsConfig[]) {
            const match = existingDbParents.find((p) => p.id === cfg.product_id);
            if (match && cfg.variants?.length > 0) {
              match.variationsConfig = cfg;
            }
          }
        }
      }
    } catch {
      // Non-blocking
    }
  }

  // 2. Group simple vs variable parent-child products BEFORE inserting anything
  const { simpleProducts, variableGroups, errors: groupingErrors } = groupImportProductsForVariations(
    selectedProducts,
    businessId,
    existingDbParents
  );

  for (const gErr of groupingErrors) {
    summary.failed++;
    summary.errors.push(gErr);
  }

  const totalOperations = variableGroups.length + simpleProducts.length;
  let processedOps = 0;

  const resolveCategoryIds = (item: NormalizedProduct) => {
    let finalCategoryId = item.canonical.category_id;
    if (!finalCategoryId || !validCategoryIds.has(finalCategoryId)) {
      finalCategoryId = defaultCategoryId;
    }
    let finalSubcategoryId = item.canonical.subcategory_id;
    if (finalSubcategoryId && !validCategoryIds.has(finalSubcategoryId)) {
      finalSubcategoryId = null;
    }
    return { finalCategoryId, finalSubcategoryId };
  };

  // 3. Execute Variable Product Groups (ONE parent row + embedded variationsConfig + server sync)
  for (const group of variableGroups) {
    processedOps++;
    const parent = group.parentItem;
    const progressPct = 10 + Math.round((processedOps / (totalOperations || 1)) * 85);

    onProgress?.({
      stage: "Importing Variable Product",
      processed: processedOps,
      total: totalOperations,
      currentName: `${parent.canonical.name} (${group.variationsConfig.variants.length} variations)`,
      percentage: progressPct,
    });

    const cleanName = (parent.canonical.name || parent.canonical.original_name || "").trim();
    if (!cleanName) {
      summary.failed++;
      summary.errors.push({
        rowIndex: parent.rowIndex,
        name: "Untitled Variable Product",
        error: "Parent Product Name is required and cannot be empty",
        raw: parent.raw,
      });
      continue;
    }

    summary.skipped += group.skippedChildren;

    const existingParentId = group.existingDbParent?.id || parent.existingProductId;
    const isSynthesizedFromDb = group.existingDbParent && parent.id === group.existingDbParent.id;
    const effectiveAction = isSynthesizedFromDb ? "update" : parent.duplicateAction;

    // Resolve category, expiry, UOM from parent (or fallback to first child's category if parent left blank)
    const fallbackChild = group.childRows[0];
    const catSource = parent.canonical.category_id ? parent : fallbackChild || parent;
    const { finalCategoryId, finalSubcategoryId } = resolveCategoryIds(catSource);

    const uomTag = (parent.canonical.stock_unit || parent.canonical.package_type || "piece").trim().toLowerCase();
    const minStockAlert = Math.max(1, parseCleanNumber(parent.canonical.min_stock_alert, 10));
    const rawDiscount =
      parent.canonical.discount_price !== null && parent.canonical.discount_price !== undefined
        ? parseCleanNumber(parent.canonical.discount_price, -1)
        : -1;
    const discountPrice = rawDiscount >= 0 ? rawDiscount : null;

    let cleanExpiry: string | null = null;
    if (parent.canonical.expiry_date && parent.canonical.expiry_date.trim() !== "") {
      const d = new Date(parent.canonical.expiry_date);
      if (!isNaN(d.getTime())) cleanExpiry = parent.canonical.expiry_date;
    }

    const baseDescription = (parent.canonical.description || "").trim();
    const resolvedSku = parent.canonical.internal_sku?.trim() || generateImportAutoSku(cleanName);

    if (existingParentId) {
      if (effectiveAction === "skip") {
        // Re-importing the exact same variable product in safe skip mode touches nothing
        summary.skipped += 1 + group.childRows.length;
        continue;
      }

      const finalConfig: ProductVariationsConfig = {
        ...group.variationsConfig,
        product_id: existingParentId,
        business_id: businessId,
        variants: group.variationsConfig.variants.map((v) => ({
          ...v,
          parent_id: existingParentId,
        })),
      };

      const prevStock = Number(group.existingDbParent?.stock_units ?? parent.existingProductData?.stock_units ?? 0);
      const baseDescClean = (group.existingDbParent?.description || baseDescription)
        .replace(/\[PACK_QTY:\s*[^\]]+\]/gi, "")
        .replace(/\[BASE_QTY:\s*[^\]]+\]/gi, "")
        .trim();
      const descWithUom = baseDescClean.includes("[UOM:")
        ? baseDescClean
        : `${baseDescClean ? `${baseDescClean}\n` : ""}[UOM: ${uomTag}] [PACK_SIZE: 1] [PACK_QTY: ${group.totalVariantStock}] [BASE_QTY: ${group.totalVariantStock}]`;
      const finalDescription = embedVariationsConfigInDescription(descWithUom, finalConfig);

      try {
        if (effectiveAction === "add_stock") {
          const { error: updateErr } = await supabase
            .from("products")
            .update({
              stock_units: group.totalVariantStock,
              description: finalDescription,
              updated_at: new Date().toISOString(),
            })
            .eq("id", existingParentId)
            .eq("business_id", businessId);

          if (updateErr) throw updateErr;

          const addedDelta = Math.max(0, group.totalVariantStock - prevStock);
          if (addedDelta > 0 && resolvedUserId) {
            try {
              await recordStockMovement({
                business_id: businessId,
                owner_user_id: resolvedUserId,
                product_id: existingParentId,
                quantity: addedDelta,
                type: "in",
                reason: `Bulk import variable stock addition (${batchId})`,
                note: `Updated ${finalConfig.variants.length} variations [Batch: ${batchId}]`,
                reference_id: batchId,
                reference_type: "bulk_import",
                created_by: resolvedUserId,
              });
            } catch {
              // Non-blocking
            }
          }
        } else {
          // effectiveAction === "update"
          const updateFields: Record<string, any> = {
            description: finalDescription,
            stock_units: group.totalVariantStock,
            updated_at: new Date().toISOString(),
          };
          if (!isSynthesizedFromDb) {
            updateFields.name = cleanName;
            updateFields.internal_sku = parent.canonical.internal_sku?.trim() || resolvedSku;
            updateFields.category_id = finalCategoryId;
            updateFields.subcategory_id = finalSubcategoryId;
            updateFields.purchase_cost = group.resolvedPurchaseCost;
            updateFields.retail_price = group.resolvedRetailPrice;
            updateFields.discount_price = discountPrice;
            updateFields.min_stock_alert = minStockAlert;
            updateFields.batch_number = parent.canonical.batch_number?.trim() || null;
            updateFields.expiry_date = cleanExpiry;
            updateFields.barcode = parent.canonical.barcode?.trim() || null;
            updateFields.status = parent.canonical.status || "active";
            updateFields.images = parent.canonical.images || [];
          } else {
            if (group.resolvedRetailPrice > 0) updateFields.retail_price = group.resolvedRetailPrice;
            if (group.resolvedPurchaseCost > 0) updateFields.purchase_cost = group.resolvedPurchaseCost;
          }

          const { error: updateErr } = await supabase
            .from("products")
            .update(updateFields)
            .eq("id", existingParentId)
            .eq("business_id", businessId);

          if (updateErr) throw updateErr;
        }

        await syncVariationsConfigToServer(finalConfig);
        summary.updated++;
        summary.importedProductIds.push(existingParentId);
      } catch (err: any) {
        summary.failed++;
        summary.errors.push({
          rowIndex: parent.rowIndex,
          name: cleanName,
          error: err.message || "Failed to update existing variable product",
          raw: parent.raw,
        });
      }
      continue;
    }

    // Create NEW parent product for this variable group
    const targetParentId = crypto.randomUUID();
    const finalConfig: ProductVariationsConfig = {
      ...group.variationsConfig,
      product_id: targetParentId,
      business_id: businessId,
      variants: group.variationsConfig.variants.map((v) => ({
        ...v,
        parent_id: targetParentId,
      })),
    };

    const uomMeta = `[UOM: ${uomTag}] [PACK_SIZE: 1] [PACK_QTY: ${group.totalVariantStock}] [BASE_QTY: ${group.totalVariantStock}]`;
    const descWithUom = baseDescription
      ? `${baseDescription}\n${uomMeta}`
      : uomMeta;
    const finalDescription = embedVariationsConfigInDescription(descWithUom, finalConfig);

    try {
      const insertPayload: Record<string, any> = {
        id: targetParentId,
        business_id: businessId,
        owner_user_id: resolvedUserId,
        name: cleanName,
        internal_sku: resolvedSku,
        description: finalDescription,
        category_id: finalCategoryId,
        subcategory_id: finalSubcategoryId,
        purchase_cost: group.resolvedPurchaseCost,
        retail_price: group.resolvedRetailPrice,
        discount_price: discountPrice,
        stock_units: group.totalVariantStock,
        min_stock_alert: minStockAlert,
        batch_number: parent.canonical.batch_number?.trim() || null,
        expiry_date: cleanExpiry,
        barcode: parent.canonical.barcode?.trim() || null,
        status: parent.canonical.status || "active",
        images: parent.canonical.images || [],
        uom: uomTag,
        units_per_uom: 1,
        base_unit: "piece",
      };

      let insertedId: string | null = null;
      let insertErr: any = null;

      const res1 = await supabase
        .from("products")
        .insert(insertPayload)
        .select("id")
        .single();

      if (!res1.error && res1.data?.id) {
        insertedId = res1.data.id;
      } else {
        insertErr = res1.error;
        const errStr = String(insertErr?.message || insertErr?.details || "").toLowerCase();
        if (insertErr?.code === "42703" || errStr.includes("column") || errStr.includes("uom")) {
          const fallbackPayload = { ...insertPayload };
          delete fallbackPayload.uom;
          delete fallbackPayload.units_per_uom;
          delete fallbackPayload.base_unit;

          const res2 = await supabase
            .from("products")
            .insert(fallbackPayload)
            .select("id")
            .single();

          if (!res2.error && res2.data?.id) {
            insertedId = res2.data.id;
            insertErr = null;
          } else {
            insertErr = res2.error;
          }
        }

        if (!insertedId) {
          try {
            const syncedItem = await saveSyncedProduct(businessId, {
              name: cleanName,
              internal_sku: resolvedSku,
              description: finalDescription,
              category_id: finalCategoryId,
              purchase_cost: group.resolvedPurchaseCost,
              retail_price: group.resolvedRetailPrice,
              stock_units: group.totalVariantStock,
              min_stock_alert: minStockAlert,
              batch_number: parent.canonical.batch_number?.trim() || undefined,
              expiry_date: cleanExpiry || undefined,
              barcode: parent.canonical.barcode?.trim() || undefined,
              uom: uomTag,
              units_per_uom: 1,
              base_unit: "piece",
            });
            if (syncedItem?.id) {
              insertedId = syncedItem.id;
              insertErr = null;
            }
          } catch (syncErr: any) {
            insertErr = syncErr || insertErr;
          }
        }
      }

      if (insertErr && !insertedId) throw insertErr;

      // Ensure finalConfig uses actual DB product id if DB overrode our pre-assigned UUID
      const actualId = insertedId || targetParentId;
      if (actualId !== targetParentId) {
        finalConfig.product_id = actualId;
        finalConfig.variants = finalConfig.variants.map((v) => ({
          ...v,
          parent_id: actualId,
        }));
        await supabase
          .from("products")
          .update({ description: embedVariationsConfigInDescription(descWithUom, finalConfig) })
          .eq("id", actualId);
      }

      await syncVariationsConfigToServer(finalConfig);

      if (group.totalVariantStock > 0 && resolvedUserId) {
        try {
          await recordStockMovement({
            business_id: businessId,
            owner_user_id: resolvedUserId,
            product_id: actualId,
            quantity: group.totalVariantStock,
            type: "in",
            reason: `Initial variable product bulk import (${batchId})`,
            note: `Parent row ${parent.rowIndex} with ${finalConfig.variants.length} variations (${group.totalVariantStock} total units) [Batch: ${batchId}]`,
            reference_id: batchId,
            reference_type: "bulk_import",
            created_by: resolvedUserId,
          });
        } catch {
          // Non-blocking
        }
      }

      summary.imported++;
      summary.importedProductIds.push(actualId);
    } catch (err: any) {
      summary.failed++;
      summary.errors.push({
        rowIndex: parent.rowIndex,
        name: cleanName,
        error: err.message || "Failed to insert variable product into database",
        raw: parent.raw,
      });
    }
  }

  // 4. Execute Simple Standalone Products in controlled batches of 15
  const BATCH_SIZE = 15;

  for (let i = 0; i < simpleProducts.length; i += BATCH_SIZE) {
    const batch = simpleProducts.slice(i, i + BATCH_SIZE);

    for (const item of batch) {
      processedOps++;
      const progressPct = 10 + Math.round((processedOps / (totalOperations || 1)) * 85);

      onProgress?.({
        stage: "Importing",
        processed: processedOps,
        total: totalOperations,
        currentName: item.canonical.name,
        percentage: progressPct,
      });

      // Strict Validation: Product Name
      const cleanName = (item.canonical.name || item.canonical.original_name || "").trim();
      if (!cleanName) {
        summary.failed++;
        summary.errors.push({
          rowIndex: item.rowIndex,
          name: "Untitled Product",
          error: "Product Name is required and cannot be empty",
          raw: item.raw,
        });
        continue;
      }

      // Safe numeric conversions
      const purchaseCost = Math.max(0, parseCleanNumber(item.canonical.purchase_cost, 0));
      const retailPrice = Math.max(0, parseCleanNumber(item.canonical.retail_price, 0));
      const rawInputStock = Math.max(0, parseCleanNumber(item.canonical.stock_units, 0));
      const minStockAlert = Math.max(1, parseCleanNumber(item.canonical.min_stock_alert, 10));
      const rawDiscount =
        item.canonical.discount_price !== null && item.canonical.discount_price !== undefined
          ? parseCleanNumber(item.canonical.discount_price, -1)
          : -1;
      const discountPrice = rawDiscount >= 0 ? rawDiscount : null;

      // Intelligent UoM & Base Units calculation
      let packSize = Math.max(1, parseCleanNumber(item.canonical.pack_size, 1));
      let detectedBaseUnit = "piece";
      let uomName = (item.canonical.stock_unit || item.canonical.package_type || "").trim().toLowerCase();

      if (packSize === 1) {
        const parsed = parseProductUOM(cleanName, uomName);
        if (parsed.packSize > 1) {
          packSize = parsed.packSize;
          detectedBaseUnit = parsed.subUnitName.toLowerCase();
          if (!uomName) uomName = parsed.uomLabel.toLowerCase();
        }
      }

      const resolvedSku = item.canonical.internal_sku?.trim() || generateImportAutoSku(cleanName);
      const baseStockUnits = rawInputStock * packSize;

      let cleanExpiry: string | null = null;
      if (item.canonical.expiry_date && item.canonical.expiry_date.trim() !== "") {
        const d = new Date(item.canonical.expiry_date);
        if (!isNaN(d.getTime())) {
          cleanExpiry = item.canonical.expiry_date;
        }
      }

      const { finalCategoryId, finalSubcategoryId } = resolveCategoryIds(item);

      let finalDescription = (item.canonical.description || "").trim();
      const uomTag = uomName || "piece";
      if (!finalDescription.includes("[UOM:")) {
        finalDescription = finalDescription
          ? `${finalDescription}\n[UOM: ${uomTag}] [PACK_SIZE: ${packSize}] [PACK_QTY: ${rawInputStock}] [BASE_QTY: ${baseStockUnits}]`
          : `[UOM: ${uomTag}] [PACK_SIZE: ${packSize}] [PACK_QTY: ${rawInputStock}] [BASE_QTY: ${baseStockUnits}]`;
      }

      // Auto-match existing DB product if caller didn't pre-correlate
      let resolvedExistingId = item.existingProductId;
      let resolvedExistingData = item.existingProductData;
      if (!resolvedExistingId && existingDbParents.length > 0) {
        const skuLower = item.canonical.internal_sku?.trim().toLowerCase();
        const barLower = item.canonical.barcode?.trim().toLowerCase();
        const dbMatch =
          (barLower && existingDbParents.find((d) => d.barcode?.toLowerCase().trim() === barLower)) ||
          (skuLower && existingDbParents.find((d) => d.internal_sku?.toLowerCase().trim() === skuLower)) ||
          null;
        if (dbMatch) {
          resolvedExistingId = dbMatch.id;
          resolvedExistingData = {
            id: dbMatch.id,
            name: dbMatch.name,
            internal_sku: dbMatch.internal_sku,
            barcode: dbMatch.barcode || null,
            stock_units: dbMatch.stock_units ?? 0,
            purchase_cost: dbMatch.purchase_cost ?? 0,
            retail_price: dbMatch.retail_price ?? 0,
            category_id: dbMatch.category_id || null,
          };
        }
      }

      // Handle duplicate actions
      if (resolvedExistingId) {
        if (item.duplicateAction === "skip") {
          summary.skipped++;
          continue;
        }

        if (item.duplicateAction === "add_stock") {
          try {
            const addedBaseStock = baseStockUnits;
            const currentStock = resolvedExistingData?.stock_units ?? 0;
            const newStock = Math.max(0, currentStock + addedBaseStock);

            const { error: updateErr } = await supabase
              .from("products")
              .update({
                stock_units: newStock,
                updated_at: new Date().toISOString(),
              })
              .eq("id", resolvedExistingId)
              .eq("business_id", businessId);

            if (updateErr) throw updateErr;

            if (addedBaseStock > 0 && resolvedUserId) {
              await recordStockMovement({
                business_id: businessId,
                owner_user_id: resolvedUserId,
                product_id: resolvedExistingId,
                quantity: addedBaseStock,
                type: "in",
                reason: `Bulk import stock addition (${batchId})`,
                note:
                  packSize > 1
                    ? `Spreadsheet row ${item.rowIndex}: Added ${rawInputStock} ${uomTag}(s) × ${packSize} = ${addedBaseStock} base units [Batch: ${batchId}]`
                    : `Spreadsheet row ${item.rowIndex} [Batch: ${batchId}]`,
                reference_id: batchId,
                reference_type: "bulk_import",
                created_by: resolvedUserId,
              });
            }

            summary.updated++;
            summary.importedProductIds.push(resolvedExistingId);
          } catch (err: any) {
            summary.failed++;
            summary.errors.push({
              rowIndex: item.rowIndex,
              name: cleanName,
              error: err.message || "Failed to update existing product stock",
              raw: item.raw,
            });
          }
          continue;
        }

        if (item.duplicateAction === "update") {
          try {
            const { error: updateErr } = await supabase
              .from("products")
              .update({
                name: cleanName,
                internal_sku: item.canonical.internal_sku?.trim() || null,
                description: finalDescription || null,
                category_id: finalCategoryId,
                subcategory_id: finalSubcategoryId,
                purchase_cost: purchaseCost,
                retail_price: retailPrice,
                discount_price: discountPrice,
                stock_units: baseStockUnits,
                min_stock_alert: minStockAlert,
                batch_number: item.canonical.batch_number?.trim() || null,
                expiry_date: cleanExpiry,
                barcode: item.canonical.barcode?.trim() || null,
                status: item.canonical.status || "active",
                images: item.canonical.images || [],
                updated_at: new Date().toISOString(),
              })
              .eq("id", resolvedExistingId)
              .eq("business_id", businessId);

            if (updateErr) throw updateErr;

            summary.updated++;
            summary.importedProductIds.push(resolvedExistingId);
          } catch (err: any) {
            summary.failed++;
            summary.errors.push({
              rowIndex: item.rowIndex,
              name: cleanName,
              error: err.message || "Failed to update existing product",
              raw: item.raw,
            });
          }
          continue;
        }
      }

      // Handle insertion of new simple product
      try {
        const insertPayload: Record<string, any> = {
          business_id: businessId,
          owner_user_id: resolvedUserId,
          name: cleanName,
          internal_sku: resolvedSku,
          description: finalDescription || null,
          category_id: finalCategoryId,
          subcategory_id: finalSubcategoryId,
          purchase_cost: purchaseCost,
          retail_price: retailPrice,
          discount_price: discountPrice,
          stock_units: baseStockUnits,
          min_stock_alert: minStockAlert,
          batch_number: item.canonical.batch_number?.trim() || null,
          expiry_date: cleanExpiry,
          barcode: item.canonical.barcode?.trim() || null,
          status: item.canonical.status || "active",
          images: item.canonical.images || [],
          uom: uomTag,
          units_per_uom: packSize,
          base_unit: detectedBaseUnit,
        };

        let insertedId: string | null = null;
        let insertErr: any = null;

        const res1 = await supabase
          .from("products")
          .insert(insertPayload)
          .select("id")
          .single();

        if (!res1.error && res1.data?.id) {
          insertedId = res1.data.id;
        } else {
          insertErr = res1.error;
          const errStr = String(insertErr?.message || insertErr?.details || "").toLowerCase();
          if (insertErr?.code === "42703" || errStr.includes("column") || errStr.includes("uom")) {
            const fallbackPayload = { ...insertPayload };
            delete fallbackPayload.uom;
            delete fallbackPayload.units_per_uom;
            delete fallbackPayload.base_unit;

            const res2 = await supabase
              .from("products")
              .insert(fallbackPayload)
              .select("id")
              .single();

            if (!res2.error && res2.data?.id) {
              insertedId = res2.data.id;
              insertErr = null;
            } else {
              insertErr = res2.error;
            }
          }

          if (!insertedId) {
            try {
              const syncedItem = await saveSyncedProduct(businessId, {
                name: cleanName,
                internal_sku: resolvedSku,
                description: finalDescription,
                category_id: finalCategoryId,
                purchase_cost: purchaseCost,
                retail_price: retailPrice,
                stock_units: baseStockUnits,
                min_stock_alert: minStockAlert,
                batch_number: item.canonical.batch_number?.trim() || undefined,
                expiry_date: cleanExpiry || undefined,
                barcode: item.canonical.barcode?.trim() || undefined,
                uom: uomTag,
                units_per_uom: packSize,
                base_unit: detectedBaseUnit,
              });
              if (syncedItem?.id) {
                insertedId = syncedItem.id;
                insertErr = null;
              }
            } catch (syncErr: any) {
              insertErr = syncErr || insertErr;
            }
          }
        }

        if (insertErr && !insertedId) throw insertErr;

        if (insertedId && baseStockUnits > 0 && resolvedUserId) {
          try {
            await recordStockMovement({
              business_id: businessId,
              owner_user_id: resolvedUserId,
              product_id: insertedId,
              quantity: baseStockUnits,
              type: "in",
              reason: `Initial bulk import (${batchId})`,
              note:
                packSize > 1
                  ? `Spreadsheet row ${item.rowIndex}: Received ${rawInputStock} ${uomTag}(s) × ${packSize} = ${baseStockUnits} base units [Batch: ${batchId}]`
                  : `Spreadsheet row ${item.rowIndex} [Batch: ${batchId}]`,
              reference_id: batchId,
              reference_type: "bulk_import",
              created_by: resolvedUserId,
            });
          } catch {
            // Non-blocking stock movement error
          }
        }

        summary.imported++;
        if (insertedId) {
          summary.importedProductIds.push(insertedId);
        }
      } catch (err: any) {
        summary.failed++;
        summary.errors.push({
          rowIndex: item.rowIndex,
          name: cleanName,
          error: err.message || "Failed to insert product into database",
          raw: item.raw,
        });
      }
    }
  }

  // Finalizing Phase
  onProgress?.({
    stage: "Finalizing",
    processed: totalOperations,
    total: totalOperations,
    currentName: "Writing import telemetry and synchronizing catalog...",
    percentage: 100,
  });

  summary.durationMs = Date.now() - startTime;

  // Sync catalog counts and dispatch refresh event
  try {
    const { count: bCount } = await supabase
      .from("products")
      .select("*", { count: "exact", head: true })
      .eq("business_id", businessId);
    if (bCount !== null && bCount !== undefined) {
      await supabase.from("businesses").update({ listed_products: bCount }).eq("id", businessId);
    }
  } catch {
    // Non-blocking
  }

  try {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("geflow:products-updated", { detail: { businessId } }));
    }
  } catch {
    // Non-blocking
  }

  // Log batch to telemetry / import history if table exists
  try {
    if (resolvedUserId) {
      await supabase.from("import_batches").insert({
        id: batchId,
        business_id: businessId,
        owner_user_id: resolvedUserId,
        total_rows: summary.totalRows,
        imported_count: summary.imported,
        updated_count: summary.updated,
        failed_count: summary.failed,
        skipped_count: summary.skipped,
        error_log: summary.errors,
      });
    }
  } catch (err) {
    console.warn("Failed to write to import_batches telemetry:", err);
  }

  return summary;
};

export const downloadImportErrorReport = (
  errors: Array<{ rowIndex: number; name: string; error: string; raw?: Record<string, string> }>
) => {
  if (!errors || errors.length === 0) return;

  const headers = ["Row Index", "Product Name", "Error Message"];
  const csvRows = [
    headers.join(","),
    ...errors.map((e) =>
      [
        e.rowIndex,
        `"${(e.name || "").replace(/"/g, '""')}"`,
        `"${(e.error || "").replace(/"/g, '""')}"`,
      ].join(",")
    ),
  ];

  const blob = new Blob([csvRows.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.setAttribute("href", url);
  link.setAttribute("download", `import_error_report_${Date.now()}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

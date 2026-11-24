import { supabase } from "@/integrations/supabase/client";
import { NormalizedProduct } from "./types";
import {
  extractVariationsConfigFromDescription,
  isExplicitChildType,
} from "./variationGroupingEngine";

export interface ExistingProductSummary {
  id: string;
  name: string;
  internal_sku: string | null;
  barcode: string | null;
  description?: string | null;
  stock_units: number;
  purchase_cost: number;
  retail_price: number;
  category_id: string | null;
}

const isVariationRow = (p: NormalizedProduct): boolean => {
  const pSku = (p.canonical.parent_sku || "").trim();
  const pName = (p.canonical.parent_name || "").trim();
  const ownSku = (p.canonical.internal_sku || "").trim();
  if (isExplicitChildType(p.canonical.product_type)) return true;
  if (pSku && (!ownSku || pSku.toLowerCase() !== ownSku.toLowerCase())) return true;
  if (pName) return true;
  return false;
};

/**
 * Checks for duplicate rows within the uploaded file itself (SKUs, barcodes, and duplicate variations under the same parent).
 */
export const detectInFileDuplicates = (products: NormalizedProduct[]): NormalizedProduct[] => {
  const seenBarcodes = new Map<string, number>(); // barcode -> first seen index
  const seenSkus = new Map<string, number>(); // sku -> first seen index
  const seenVariationsByParent = new Map<string, number>(); // parentRef|varSig -> first seen index

  return products.map((p, idx) => {
    let isDupe = false;
    const dupeWarnings: string[] = [...p.warnings];

    if (p.canonical.barcode) {
      const code = p.canonical.barcode.toLowerCase().trim();
      if (seenBarcodes.has(code)) {
        isDupe = true;
        dupeWarnings.push(
          `Duplicate barcode "${p.canonical.barcode}" found in row ${products[seenBarcodes.get(code)!].rowIndex}`
        );
      } else {
        seenBarcodes.set(code, idx);
      }
    }

    if (p.canonical.internal_sku && !isDupe) {
      const sku = p.canonical.internal_sku.toLowerCase().trim();
      if (seenSkus.has(sku)) {
        isDupe = true;
        dupeWarnings.push(
          `Duplicate SKU "${p.canonical.internal_sku}" found in row ${products[seenSkus.get(sku)!].rowIndex}`
        );
      } else {
        seenSkus.set(sku, idx);
      }
    }

    if (!isDupe && isVariationRow(p)) {
      const parentRef = (
        p.canonical.parent_sku ||
        p.canonical.parent_name ||
        ""
      )
        .toLowerCase()
        .trim();
      const attrEntries = Object.entries(p.canonical.attributes || {})
        .map(([k, v]) => `${k.toLowerCase().trim()}=${String(v).toLowerCase().trim()}`)
        .sort()
        .join("|");
      const varKey =
        attrEntries ||
        (p.canonical.variation_name || p.canonical.name || "").toLowerCase().trim();

      if (parentRef && varKey) {
        const compositeKey = `${parentRef}::${varKey}`;
        if (seenVariationsByParent.has(compositeKey)) {
          isDupe = true;
          dupeWarnings.push(
            `Duplicate variation "${p.canonical.variation_name || varKey}" for parent "${
              p.canonical.parent_sku || p.canonical.parent_name
            }" found in row ${products[seenVariationsByParent.get(compositeKey)!].rowIndex}`
          );
        } else {
          seenVariationsByParent.set(compositeKey, idx);
        }
      }
    }

    if (isDupe && p.status !== "error") {
      return {
        ...p,
        isDuplicateInFile: true,
        status: "duplicate",
        warnings: dupeWarnings,
        duplicateAction: "skip",
      };
    }

    return {
      ...p,
      warnings: dupeWarnings,
    };
  });
};

/**
 * Queries database for existing products in the active business, validates variation parent references,
 * and correlates imported rows with existing products and their variations.
 */
export const correlateWithExistingDatabaseProducts = async (
  products: NormalizedProduct[],
  businessId: string
): Promise<NormalizedProduct[]> => {
  if (!businessId || products.length === 0) return products;

  // Query existing products for this business
  const { data: dbProducts, error } = await supabase
    .from("products")
    .select("id, name, internal_sku, barcode, description, stock_units, purchase_cost, retail_price, category_id")
    .eq("business_id", businessId);

  if (error || !dbProducts) {
    console.error("Error checking existing products:", error);
    return products;
  }

  const byBarcode = new Map<string, ExistingProductSummary>();
  const bySku = new Map<string, ExistingProductSummary>();
  const byName = new Map<string, ExistingProductSummary>();
  const variantSkuToParent = new Map<string, ExistingProductSummary>();
  const variantBarcodeToParent = new Map<string, ExistingProductSummary>();

  for (const item of dbProducts as ExistingProductSummary[]) {
    if (item.barcode) byBarcode.set(item.barcode.toLowerCase().trim(), item);
    if (item.internal_sku) bySku.set(item.internal_sku.toLowerCase().trim(), item);
    if (item.name) byName.set(item.name.toLowerCase().trim(), item);

    const embeddedConfig = extractVariationsConfigFromDescription(item.description);
    if (embeddedConfig?.variants) {
      for (const v of embeddedConfig.variants) {
        if (v.sku) variantSkuToParent.set(v.sku.toLowerCase().trim(), item);
        if (v.barcode) variantBarcodeToParent.set(v.barcode.toLowerCase().trim(), item);
      }
    }
  }

  // Also collect in-file parent SKUs and Names so we can validate child parent references
  const inFileParentSkus = new Set<string>();
  const inFileParentNames = new Set<string>();
  for (const p of products) {
    if (!isVariationRow(p)) {
      if (p.canonical.internal_sku?.trim()) {
        inFileParentSkus.add(p.canonical.internal_sku.trim().toLowerCase());
      }
      if (p.canonical.name?.trim()) {
        inFileParentNames.add(p.canonical.name.trim().toLowerCase());
      }
    }
  }

  return products.map((p) => {
    // Handle variation rows specifically: validate parent reference and correlate with existing parent/variant
    if (isVariationRow(p)) {
      const rawPSku = (p.canonical.parent_sku || "").trim();
      const rawPName = (p.canonical.parent_name || "").trim();
      const pSkuKey = rawPSku.toLowerCase();
      const pNameKey = rawPName.toLowerCase();

      const hasInFileParent =
        (pSkuKey && inFileParentSkus.has(pSkuKey)) ||
        (!pSkuKey && pNameKey && inFileParentNames.has(pNameKey));
      const dbParentMatch =
        (pSkuKey ? bySku.get(pSkuKey) : undefined) ||
        (!pSkuKey && pNameKey ? byName.get(pNameKey) : undefined);

      if (!hasInFileParent && !dbParentMatch) {
        const refLabel = rawPSku || rawPName || "(empty)";
        const nextErrors = [...p.errors];
        const msg = `Invalid or missing parent reference "${refLabel}" — parent product not found in file or inventory`;
        if (!nextErrors.includes(msg)) {
          nextErrors.push(msg);
        }
        return {
          ...p,
          status: "error",
          errors: nextErrors,
          selected: false,
        };
      }

      // Check if this variation SKU/barcode already exists inside an existing DB parent
      const vSkuMatch = p.canonical.internal_sku
        ? variantSkuToParent.get(p.canonical.internal_sku.toLowerCase().trim())
        : undefined;
      const vBarcodeMatch = p.canonical.barcode
        ? variantBarcodeToParent.get(p.canonical.barcode.toLowerCase().trim())
        : undefined;
      const matchedParent = vBarcodeMatch || vSkuMatch || dbParentMatch;

      if (matchedParent && (vSkuMatch || vBarcodeMatch || !hasInFileParent)) {
        const warnings = [...p.warnings];
        if (vSkuMatch || vBarcodeMatch) {
          warnings.push(`Matches existing variation on parent "${matchedParent.name}"`);
        } else if (dbParentMatch && !hasInFileParent) {
          warnings.push(`Attaches to existing parent "${dbParentMatch.name}"`);
        }
        return {
          ...p,
          existingProductId: matchedParent.id,
          existingProductData: matchedParent,
          status: p.status === "error" ? "error" : vSkuMatch || vBarcodeMatch ? "duplicate" : p.status,
          duplicateAction: vSkuMatch || vBarcodeMatch ? "skip" : "update",
          warnings,
        };
      }

      return p;
    }

    // Standard parent / simple product matching
    let match: ExistingProductSummary | null = null;
    let matchReason = "";

    // 1. Match by Global Barcode (Highest priority)
    if (p.canonical.barcode && byBarcode.has(p.canonical.barcode.toLowerCase().trim())) {
      match = byBarcode.get(p.canonical.barcode.toLowerCase().trim())!;
      matchReason = `Existing product found with barcode "${p.canonical.barcode}"`;
    }
    // 2. Match by SKU
    else if (p.canonical.internal_sku && bySku.has(p.canonical.internal_sku.toLowerCase().trim())) {
      match = bySku.get(p.canonical.internal_sku.toLowerCase().trim())!;
      matchReason = `Existing product found with SKU "${p.canonical.internal_sku}"`;
    }
    // 3. Match by exact Name (Lower priority signal, or synthetic AI-grouped Variable Parent)
    else if (p.canonical.name && byName.has(p.canonical.name.toLowerCase().trim())) {
      const candidate = byName.get(p.canonical.name.toLowerCase().trim())!;
      const isSyntheticAiParent = Boolean(p.canonical.metadata_json?.__aiGroupedParent);
      // Treat exact name as duplicate if no barcodes/skus were provided, OR if this parent row was synthesized by AI variant grouping
      if ((!p.canonical.barcode && !p.canonical.internal_sku) || isSyntheticAiParent) {
        match = candidate;
        matchReason = `Existing product found with exact name "${candidate.name}"`;
      }
    }

    if (match) {
      const warnings = [...p.warnings];
      warnings.push(matchReason);

      return {
        ...p,
        existingProductId: match.id,
        existingProductData: match,
        status: p.status === "error" ? "error" : "duplicate",
        duplicateAction: "skip", // Default safe option
        warnings,
      };
    }

    return p;
  });
};

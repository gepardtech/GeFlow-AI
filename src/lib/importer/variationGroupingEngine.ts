import type {
  ProductAttributeOption,
  ProductVariationsConfig,
  ProductVariantItem,
} from "@/server/productVariationsStorage";
import { NormalizedProduct } from "./types";

export interface ExistingParentProductRef {
  id: string;
  name: string;
  internal_sku: string | null;
  barcode?: string | null;
  description?: string | null;
  stock_units?: number;
  purchase_cost?: number;
  retail_price?: number;
  category_id?: string | null;
  variationsConfig?: ProductVariationsConfig | null;
}

export interface GroupedVariableProduct {
  /** Representative parent row from the import batch (or synthesized wrapper for an existing DB parent) */
  parentItem: NormalizedProduct;
  /** Non-null if attaching to an existing product already in the database */
  existingDbParent: ExistingParentProductRef | null;
  /** Child variation rows from the spreadsheet mapped to this parent */
  childRows: NormalizedProduct[];
  /** Built / merged variation configuration ready for DB & variations sync */
  variationsConfig: ProductVariationsConfig;
  /** Aggregate stock across active variations */
  totalVariantStock: number;
  /** Resolved base retail price for parent listing */
  resolvedRetailPrice: number;
  /** Resolved base purchase cost for parent listing */
  resolvedPurchaseCost: number;
  /** Duplicate/skipped child row count within this group */
  skippedChildren: number;
}

export interface GroupingError {
  rowIndex: number;
  name: string;
  error: string;
  raw?: Record<string, string>;
}

export interface GroupingResult {
  simpleProducts: NormalizedProduct[];
  variableGroups: GroupedVariableProduct[];
  errors: GroupingError[];
}

const PARENT_TYPE_TOKENS = new Set([
  "variable",
  "variety",
  "parent",
  "variable product",
  "variety product",
  "configurable",
  "master",
]);

const CHILD_TYPE_TOKENS = new Set([
  "variation",
  "variant",
  "variety_item",
  "variety item",
  "child",
  "sub_item",
  "sub item",
  "option",
]);

export const isExplicitParentType = (productType?: string | null): boolean => {
  if (!productType) return false;
  return PARENT_TYPE_TOKENS.has(productType.toLowerCase().trim());
};

export const isExplicitChildType = (productType?: string | null): boolean => {
  if (!productType) return false;
  return CHILD_TYPE_TOKENS.has(productType.toLowerCase().trim());
};

/**
 * Parses attribute strings like:
 * - "Size: Small, Color: Black"
 * - "Size=M; Color=Blue"
 * - '{"Size":"Small","Color":"Black"}'
 */
export const parseAttributesString = (raw?: string | null): Record<string, string> => {
  if (!raw || !raw.trim()) return {};
  const trimmed = raw.trim();

  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const result: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (k.trim() && v !== null && v !== undefined && String(v).trim() !== "") {
            result[k.trim()] = String(v).trim();
          }
        }
        return result;
      }
    } catch {
      // Fall through to delimiter parsing
    }
  }

  const attrs: Record<string, string> = {};
  const parts = trimmed.split(/[;,|]/);
  for (const part of parts) {
    const cleanPart = part.trim();
    if (!cleanPart) continue;
    const sepMatch = cleanPart.match(/^([^:=]+)[:=](.+)$/);
    if (sepMatch) {
      const key = sepMatch[1].trim();
      const val = sepMatch[2].trim();
      if (key && val) {
        attrs[key] = val;
      }
    }
  }
  return attrs;
};

/**
 * Extracts normalized variation attributes map from a NormalizedProduct row.
 */
export const extractRowAttributes = (item: NormalizedProduct): Record<string, string> => {
  const attrs: Record<string, string> = {};

  if (item.canonical.attributes) {
    for (const [k, v] of Object.entries(item.canonical.attributes)) {
      if (k.trim() && v && String(v).trim() !== "") {
        attrs[k.trim()] = String(v).trim();
      }
    }
  }

  // Fallback check on variation_name if no structured attributes exist
  if (Object.keys(attrs).length === 0 && item.canonical.variation_name?.trim()) {
    attrs["Variety"] = item.canonical.variation_name.trim();
  }

  return attrs;
};

/**
 * Derives a human-readable variation name (e.g. "Small / Black").
 */
export const resolveVariationDisplayName = (
  item: NormalizedProduct,
  parentName: string,
  attrs: Record<string, string>,
  fallbackIndex: number
): string => {
  if (item.canonical.variation_name && item.canonical.variation_name.trim()) {
    return item.canonical.variation_name.trim();
  }

  const attrVals = Object.values(attrs).filter((v) => v && v.trim() !== "");
  if (attrVals.length > 0) {
    return attrVals.join(" / ");
  }

  const rowName = (item.canonical.name || "").trim();
  if (rowName && parentName) {
    const lowerRow = rowName.toLowerCase();
    const lowerParent = parentName.toLowerCase().trim();
    if (lowerRow !== lowerParent) {
      if (lowerRow.startsWith(lowerParent)) {
        const stripped = rowName.slice(parentName.trim().length).replace(/^[\s\-–—:/|]+/, "").trim();
        if (stripped) return stripped;
      }
      return rowName;
    }
  }

  return `Variation ${fallbackIndex}`;
};

/**
 * Extracts embedded `[VARIATIONS_DATA: ...]` JSON from a product description string.
 */
export const extractVariationsConfigFromDescription = (
  description?: string | null
): ProductVariationsConfig | null => {
  if (!description || !description.includes("[VARIATIONS_DATA:")) return null;
  try {
    const match = description.match(/\[VARIATIONS_DATA:\s*([^\]]+)\]/i);
    if (!match || !match[1]) return null;
    const raw = match[1].trim();
    try {
      return JSON.parse(decodeURIComponent(raw));
    } catch {
      return JSON.parse(raw);
    }
  } catch {
    return null;
  }
};

/**
 * Strips `[VARIATIONS_DATA: ...]` from description and embeds the updated config.
 */
export const embedVariationsConfigInDescription = (
  description: string | null | undefined,
  config: ProductVariationsConfig
): string => {
  const cleanDesc = (description || "")
    .replace(/\[VARIATIONS_DATA:\s*[^\]]+\]/gi, "")
    .trim();
  const encodedTag = `[VARIATIONS_DATA: ${encodeURIComponent(JSON.stringify(config))}]`;
  return cleanDesc ? `${cleanDesc}\n${encodedTag}` : encodedTag;
};

const makeSlug = (val: string): string =>
  val
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24) || "var";

const buildVariantSignature = (
  name: string,
  attrs: Record<string, string>
): string => {
  const entries = Object.entries(attrs)
    .map(([k, v]) => `${k.toLowerCase().trim()}=${v.toLowerCase().trim()}`)
    .sort();
  if (entries.length > 0) return entries.join("|");
  return `name=${name.toLowerCase().trim()}`;
};

const isChildVariationRow = (item: NormalizedProduct): boolean => {
  const pSku = (item.canonical.parent_sku || "").trim();
  const pName = (item.canonical.parent_name || "").trim();
  const ownSku = (item.canonical.internal_sku || "").trim();

  if (isExplicitChildType(item.canonical.product_type)) {
    return true;
  }

  if (isExplicitParentType(item.canonical.product_type)) {
    return false;
  }

  // If parent_sku is filled and doesn't equal its own SKU, it's a child variation
  if (pSku && (!ownSku || pSku.toLowerCase() !== ownSku.toLowerCase())) {
    return true;
  }

  // If parent_name is filled, it's a child variation
  if (pName) {
    return true;
  }

  return false;
};

/**
 * Groups selected NormalizedProduct rows into standalone simple products and
 * parent-child variable product groups BEFORE database insertion.
 *
 * Ensures:
 * - Child variation rows NEVER become independent products in `products`.
 * - Missing or invalid parent references produce explicit row errors.
 * - Duplicate variation rows within the same batch are deduplicated safely.
 * - Re-imports with existing DB parents preserve/update or skip cleanly without duplication.
 */
export const groupImportProductsForVariations = (
  selectedProducts: NormalizedProduct[],
  businessId: string,
  existingDbProducts: ExistingParentProductRef[] = []
): GroupingResult => {
  const simpleProducts: NormalizedProduct[] = [];
  const variableGroups: GroupedVariableProduct[] = [];
  const errors: GroupingError[] = [];

  // 1. Identify which rows are child variations vs candidate parents
  const childRows: NormalizedProduct[] = [];
  const nonChildRows: NormalizedProduct[] = [];

  // Collect all referenced parent SKUs / names from child rows so we can promote
  // a parent row even if its Type column wasn't explicitly set to "variable".
  const referencedParentSkus = new Set<string>();
  const referencedParentNames = new Set<string>();

  for (const item of selectedProducts) {
    if (isChildVariationRow(item)) {
      childRows.push(item);
      const pSku = (item.canonical.parent_sku || "").trim().toLowerCase();
      const pName = (item.canonical.parent_name || "").trim().toLowerCase();
      if (pSku) referencedParentSkus.add(pSku);
      if (pName) referencedParentNames.add(pName);
    } else {
      nonChildRows.push(item);
    }
  }

  // Build in-file parent lookup maps
  const inFileParentBySku = new Map<string, NormalizedProduct>();
  const duplicateInFileParentSkus = new Set<string>();
  const inFileParentByName = new Map<string, NormalizedProduct[]>();
  const isVariableParentIds = new Set<string>();

  for (const item of nonChildRows) {
    const skuKey = (item.canonical.internal_sku || "").trim().toLowerCase();
    const nameKey = (item.canonical.name || "").trim().toLowerCase();

    const explicitlyVariable = isExplicitParentType(item.canonical.product_type);
    const referencedByChild =
      (skuKey && referencedParentSkus.has(skuKey)) ||
      (nameKey && referencedParentNames.has(nameKey));

    if (explicitlyVariable || referencedByChild) {
      isVariableParentIds.add(item.id);
    }

    if (skuKey) {
      if (inFileParentBySku.has(skuKey)) {
        duplicateInFileParentSkus.add(skuKey);
      } else {
        inFileParentBySku.set(skuKey, item);
      }
    }

    if (nameKey) {
      const list = inFileParentByName.get(nameKey) || [];
      list.push(item);
      inFileParentByName.set(nameKey, list);
    }
  }

  // Build DB parent lookup maps
  const dbParentBySku = new Map<string, ExistingParentProductRef>();
  const dbParentByName = new Map<string, ExistingParentProductRef[]>();

  for (const dbProd of existingDbProducts) {
    if (dbProd.internal_sku && dbProd.internal_sku.trim()) {
      dbParentBySku.set(dbProd.internal_sku.trim().toLowerCase(), dbProd);
    }
    if (dbProd.name && dbProd.name.trim()) {
      const key = dbProd.name.trim().toLowerCase();
      const arr = dbParentByName.get(key) || [];
      arr.push(dbProd);
      dbParentByName.set(key, arr);
    }
  }

  // Map from groupKey -> { parentItem, existingDbParent, children }
  interface PendingGroup {
    groupKey: string;
    parentItem: NormalizedProduct;
    existingDbParent: ExistingParentProductRef | null;
    children: NormalizedProduct[];
  }

  const groupMap = new Map<string, PendingGroup>();

  // Register all variable parents from the file first (to preserve order and handle variable parents with 0 children)
  for (const item of nonChildRows) {
    if (isVariableParentIds.has(item.id)) {
      const skuKey = (item.canonical.internal_sku || "").trim().toLowerCase();
      const matchedDb =
        (skuKey ? dbParentBySku.get(skuKey) : undefined) ||
        (item.existingProductId
          ? existingDbProducts.find((d) => d.id === item.existingProductId)
          : undefined) ||
        null;

      groupMap.set(`file:${item.id}`, {
        groupKey: `file:${item.id}`,
        parentItem: item,
        existingDbParent: matchedDb,
        children: [],
      });
    } else {
      simpleProducts.push(item);
    }
  }

  // 2. Attach child variation rows to their parent
  for (const child of childRows) {
    const rawPSku = (child.canonical.parent_sku || "").trim();
    const rawPName = (child.canonical.parent_name || "").trim();
    const pSkuKey = rawPSku.toLowerCase();
    const pNameKey = rawPName.toLowerCase();

    if (!rawPSku && !rawPName) {
      errors.push({
        rowIndex: child.rowIndex,
        name: child.canonical.name || child.canonical.variation_name || "Unnamed Variation",
        error: "Missing parent reference: variation rows must specify a Parent SKU or Parent Name.",
        raw: child.raw,
      });
      continue;
    }

    // Check if child row itself has numeric/validation errors
    if (child.errors && child.errors.length > 0) {
      errors.push({
        rowIndex: child.rowIndex,
        name: child.canonical.name || child.canonical.variation_name || "Invalid Variation",
        error: child.errors.join("; "),
        raw: child.raw,
      });
      continue;
    }

    let resolvedGroupKey: string | null = null;

    if (pSkuKey) {
      if (duplicateInFileParentSkus.has(pSkuKey)) {
        errors.push({
          rowIndex: child.rowIndex,
          name: child.canonical.name || child.canonical.variation_name || rawPSku,
          error: `Ambiguous Parent SKU "${rawPSku}": multiple parent rows in the file share this SKU.`,
          raw: child.raw,
        });
        continue;
      }

      const inFileParent = inFileParentBySku.get(pSkuKey);
      if (inFileParent) {
        isVariableParentIds.add(inFileParent.id);
        resolvedGroupKey = `file:${inFileParent.id}`;
        if (!groupMap.has(resolvedGroupKey)) {
          const matchedDb = dbParentBySku.get(pSkuKey) || null;
          groupMap.set(resolvedGroupKey, {
            groupKey: resolvedGroupKey,
            parentItem: inFileParent,
            existingDbParent: matchedDb,
            children: [],
          });
        }
      } else {
        const dbParent = dbParentBySku.get(pSkuKey);
        if (dbParent) {
          resolvedGroupKey = `db:${dbParent.id}`;
          if (!groupMap.has(resolvedGroupKey)) {
            groupMap.set(resolvedGroupKey, {
              groupKey: resolvedGroupKey,
              parentItem: synthesizeParentRowFromDb(dbParent, child),
              existingDbParent: dbParent,
              children: [],
            });
          }
        } else {
          // Explicit Parent SKU was provided, not found in file OR DB -> fail cleanly
          errors.push({
            rowIndex: child.rowIndex,
            name: child.canonical.name || child.canonical.variation_name || rawPSku,
            error: `Parent product reference with SKU "${rawPSku}" was not found in the import file or existing inventory.`,
            raw: child.raw,
          });
          continue;
        }
      }
    } else if (pNameKey) {
      const inFileMatches = inFileParentByName.get(pNameKey) || [];
      if (inFileMatches.length === 1) {
        const inFileParent = inFileMatches[0];
        isVariableParentIds.add(inFileParent.id);
        resolvedGroupKey = `file:${inFileParent.id}`;
        if (!groupMap.has(resolvedGroupKey)) {
          const matchedDb =
            (inFileParent.canonical.internal_sku
              ? dbParentBySku.get(inFileParent.canonical.internal_sku.trim().toLowerCase())
              : undefined) || null;
          groupMap.set(resolvedGroupKey, {
            groupKey: resolvedGroupKey,
            parentItem: inFileParent,
            existingDbParent: matchedDb,
            children: [],
          });
        }
      } else if (inFileMatches.length > 1) {
        errors.push({
          rowIndex: child.rowIndex,
          name: child.canonical.name || child.canonical.variation_name || rawPName,
          error: `Ambiguous Parent Name "${rawPName}": multiple products share this name. Use Parent SKU to link variations uniquely.`,
          raw: child.raw,
        });
        continue;
      } else {
        const dbMatches = dbParentByName.get(pNameKey) || [];
        if (dbMatches.length === 1) {
          const dbParent = dbMatches[0];
          resolvedGroupKey = `db:${dbParent.id}`;
          if (!groupMap.has(resolvedGroupKey)) {
            groupMap.set(resolvedGroupKey, {
              groupKey: resolvedGroupKey,
              parentItem: synthesizeParentRowFromDb(dbParent, child),
              existingDbParent: dbParent,
              children: [],
            });
          }
        } else if (dbMatches.length > 1) {
          errors.push({
            rowIndex: child.rowIndex,
            name: child.canonical.name || child.canonical.variation_name || rawPName,
            error: `Ambiguous Parent Name "${rawPName}": multiple existing products share this name in inventory. Use Parent SKU.`,
            raw: child.raw,
          });
          continue;
        } else {
          errors.push({
            rowIndex: child.rowIndex,
            name: child.canonical.name || child.canonical.variation_name || rawPName,
            error: `Parent product reference "${rawPName}" was not found in the import file or existing inventory.`,
            raw: child.raw,
          });
          continue;
        }
      }
    }

    if (resolvedGroupKey && groupMap.has(resolvedGroupKey)) {
      groupMap.get(resolvedGroupKey)!.children.push(child);
    }
  }

  // 3. Build ProductVariationsConfig and deduplicate variations for each group
  const globalVariantSkusSeen = new Set<string>();
  const globalVariantBarcodesSeen = new Set<string>();

  for (const group of groupMap.values()) {
    const parentName = (group.parentItem.canonical.name || "").trim();
    const parentSku = (group.parentItem.canonical.internal_sku || "").trim();
    const targetParentId =
      group.existingDbParent?.id ||
      group.parentItem.existingProductId ||
      group.parentItem.id;

    // Seed existing variations config if merging/updating an existing DB parent
    const existingConfig: ProductVariationsConfig | null =
      group.existingDbParent?.variationsConfig ||
      extractVariationsConfigFromDescription(group.existingDbParent?.description);

    const existingVariants: ProductVariantItem[] = existingConfig?.variants
      ? existingConfig.variants.map((v) => ({ ...v }))
      : [];

    const variantItems: ProductVariantItem[] =
      group.parentItem.duplicateAction === "update" ||
      group.parentItem.duplicateAction === "add_stock" ||
      group.groupKey.startsWith("db:")
        ? [...existingVariants]
        : [];

    const inGroupVariantSignatures = new Set<string>();
    const inGroupVariantSkus = new Set<string>();
    const inGroupVariantBarcodes = new Set<string>();

    const attributeValuesMap = new Map<string, Set<string>>();
    // Pre-populate attributes from any preserved existing variants
    for (const ev of variantItems) {
      for (const [k, val] of Object.entries(ev.attributes || {})) {
        if (!attributeValuesMap.has(k)) attributeValuesMap.set(k, new Set());
        attributeValuesMap.get(k)!.add(val);
      }
    }

    let skippedChildren = 0;

    group.children.forEach((child, idx) => {
      // If child was explicitly marked duplicateAction === "skip" AND marked isDuplicateInFile, skip it cleanly
      if (child.isDuplicateInFile && child.duplicateAction === "skip") {
        skippedChildren++;
        return;
      }

      const attrs = extractRowAttributes(child);
      const varName = resolveVariationDisplayName(child, parentName, attrs, idx + 1);
      const sig = buildVariantSignature(varName, attrs);

      const rawVarSku = (child.canonical.internal_sku || "").trim();
      const resolvedVarSku =
        rawVarSku ||
        (parentSku
          ? `${parentSku}-${makeSlug(varName).toUpperCase()}`
          : `${makeSlug(parentName).toUpperCase()}-${idx + 1}`);
      const varSkuKey = resolvedVarSku.toLowerCase();
      const rawVarBarcode = (child.canonical.barcode || "").trim();
      const varBarcodeKey = rawVarBarcode.toLowerCase();

      // Detect duplicate variation rows in-file (within same parent or conflicting SKU/barcode)
      if (inGroupVariantSignatures.has(sig)) {
        skippedChildren++;
        errors.push({
          rowIndex: child.rowIndex,
          name: `${parentName} - ${varName}`,
          error: `Duplicate variation "${varName}" for parent "${parentName}" in import file.`,
          raw: child.raw,
        });
        return;
      }

      if (rawVarSku && (inGroupVariantSkus.has(varSkuKey) || globalVariantSkusSeen.has(varSkuKey))) {
        skippedChildren++;
        errors.push({
          rowIndex: child.rowIndex,
          name: `${parentName} - ${varName}`,
          error: `Duplicate variation SKU "${rawVarSku}" in import file.`,
          raw: child.raw,
        });
        return;
      }

      if (rawVarBarcode && (inGroupVariantBarcodes.has(varBarcodeKey) || globalVariantBarcodesSeen.has(varBarcodeKey))) {
        skippedChildren++;
        errors.push({
          rowIndex: child.rowIndex,
          name: `${parentName} - ${varName}`,
          error: `Duplicate variation barcode "${rawVarBarcode}" in import file.`,
          raw: child.raw,
        });
        return;
      }

      inGroupVariantSignatures.add(sig);
      inGroupVariantSkus.add(varSkuKey);
      globalVariantSkusSeen.add(varSkuKey);
      if (rawVarBarcode) {
        inGroupVariantBarcodes.add(varBarcodeKey);
        globalVariantBarcodesSeen.add(varBarcodeKey);
      }

      // Collect attribute options
      for (const [k, val] of Object.entries(attrs)) {
        if (!attributeValuesMap.has(k)) attributeValuesMap.set(k, new Set());
        attributeValuesMap.get(k)!.add(val);
      }

      const retailPrice = Math.max(0, Number(child.canonical.retail_price) || 0);
      const purchaseCost = Math.max(0, Number(child.canonical.purchase_cost) || 0);
      const stockUnits = Math.max(0, Math.round(Number(child.canonical.stock_units) || 0));
      const isActive = child.canonical.status !== "archived" && child.canonical.status !== "draft";

      // Check if this variation matches an existing variant on an existing DB parent
      const existingMatchIdx = variantItems.findIndex((ev) => {
        if (rawVarSku && ev.sku && ev.sku.toLowerCase().trim() === varSkuKey) return true;
        if (rawVarBarcode && ev.barcode && ev.barcode.toLowerCase().trim() === varBarcodeKey) return true;
        if (ev.name.toLowerCase().trim() === varName.toLowerCase().trim()) return true;
        return false;
      });

      if (existingMatchIdx >= 0) {
        const existingVar = variantItems[existingMatchIdx];
        const effectiveAction =
          child.existingProductId ? child.duplicateAction : group.parentItem.duplicateAction;

        if (effectiveAction === "add_stock") {
          variantItems[existingMatchIdx] = {
            ...existingVar,
            stock_units: Math.max(0, (existingVar.stock_units || 0) + stockUnits),
            barcode: rawVarBarcode || existingVar.barcode,
            active: isActive,
          };
        } else if (effectiveAction === "update" || group.groupKey.startsWith("db:")) {
          variantItems[existingMatchIdx] = {
            ...existingVar,
            name: varName,
            sku: resolvedVarSku,
            barcode: rawVarBarcode || existingVar.barcode,
            retail_price: retailPrice,
            purchase_cost: purchaseCost,
            stock_units: stockUnits,
            attributes: attrs,
            image_url: child.canonical.images?.[0] || existingVar.image_url,
            active: isActive,
          };
        }
        // if "skip", leave existingVar untouched
      } else {
        const newVariant: ProductVariantItem = {
          id: `var_${makeSlug(parentSku || parentName)}_${makeSlug(varName)}_${idx + 1}`,
          parent_id: targetParentId,
          name: varName,
          sku: resolvedVarSku,
          barcode: rawVarBarcode || undefined,
          retail_price: retailPrice,
          purchase_cost: purchaseCost,
          stock_units: stockUnits,
          attributes: attrs,
          image_url: child.canonical.images?.[0] || undefined,
          active: isActive,
        };
        variantItems.push(newVariant);
      }
    });

    const attributes: ProductAttributeOption[] = Array.from(attributeValuesMap.entries()).map(
      ([name, valSet], aIdx) => ({
        id: `attr_${makeSlug(name)}_${aIdx + 1}`,
        name,
        values: Array.from(valSet),
        inputType: name.toLowerCase().includes("color") || name.toLowerCase().includes("colour")
          ? "color"
          : "pills",
        generatesVariants: true,
        affectsPrice: true,
      })
    );

    const variationsConfig: ProductVariationsConfig = {
      product_id: targetParentId,
      business_id: businessId,
      product_type: "variable",
      attributes,
      variants: variantItems,
      modifiers: existingConfig?.modifiers || [],
      updated_at: new Date().toISOString(),
    };

    const totalVariantStock =
      variantItems.length > 0
        ? variantItems
            .filter((v) => v.active)
            .reduce((sum, v) => sum + Math.max(0, Number(v.stock_units) || 0), 0)
        : Math.max(0, Math.round(Number(group.parentItem.canonical.stock_units) || 0));

    const activePrices = variantItems
      .filter((v) => v.active && Number(v.retail_price) > 0)
      .map((v) => Number(v.retail_price));
    const parentRawPrice = Number(group.parentItem.canonical.retail_price) || 0;
    const resolvedRetailPrice =
      parentRawPrice > 0
        ? parentRawPrice
        : activePrices.length > 0
        ? Math.min(...activePrices)
        : 0;

    const activeCosts = variantItems
      .filter((v) => v.active && Number(v.purchase_cost) > 0)
      .map((v) => Number(v.purchase_cost));
    const parentRawCost = Number(group.parentItem.canonical.purchase_cost) || 0;
    const resolvedPurchaseCost =
      parentRawCost > 0
        ? parentRawCost
        : activeCosts.length > 0
        ? Math.min(...activeCosts)
        : 0;

    variableGroups.push({
      parentItem: group.parentItem,
      existingDbParent: group.existingDbParent,
      childRows: group.children,
      variationsConfig,
      totalVariantStock,
      resolvedRetailPrice,
      resolvedPurchaseCost,
      skippedChildren,
    });
  }

  return {
    simpleProducts,
    variableGroups,
    errors,
  };
};

function synthesizeParentRowFromDb(
  dbParent: ExistingParentProductRef,
  sampleChild: NormalizedProduct
): NormalizedProduct {
  return {
    id: dbParent.id,
    rowIndex: sampleChild.rowIndex,
    raw: {},
    canonical: {
      name: dbParent.name,
      internal_sku: dbParent.internal_sku,
      description: dbParent.description || null,
      category_id: dbParent.category_id || sampleChild.canonical.category_id,
      category_name: sampleChild.canonical.category_name,
      subcategory_id: sampleChild.canonical.subcategory_id,
      subcategory_name: sampleChild.canonical.subcategory_name,
      stock_unit: sampleChild.canonical.stock_unit || "piece",
      package_type: sampleChild.canonical.package_type || null,
      pack_size: 1,
      strength: null,
      brand: sampleChild.canonical.brand || null,
      purchase_cost: dbParent.purchase_cost ?? 0,
      retail_price: dbParent.retail_price ?? 0,
      discount_price: null,
      stock_units: dbParent.stock_units ?? 0,
      min_stock_alert: sampleChild.canonical.min_stock_alert || 10,
      batch_number: null,
      expiry_date: null,
      barcode: dbParent.barcode || null,
      status: "active",
      images: [],
      metadata_json: {},
      product_type: "variable",
    },
    status: "duplicate",
    errors: [],
    warnings: [],
    isDuplicateInFile: false,
    existingProductId: dbParent.id,
    existingProductData: {
      id: dbParent.id,
      name: dbParent.name,
      internal_sku: dbParent.internal_sku,
      barcode: dbParent.barcode || null,
      stock_units: dbParent.stock_units ?? 0,
      purchase_cost: dbParent.purchase_cost ?? 0,
      retail_price: dbParent.retail_price ?? 0,
      category_id: dbParent.category_id || null,
    },
    duplicateAction: "update",
    selected: true,
  };
}

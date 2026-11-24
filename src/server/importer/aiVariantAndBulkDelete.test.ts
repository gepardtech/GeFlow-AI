import { describe, it, expect, beforeEach, vi } from "vitest";
import { analyzeColumnMappings } from "@/lib/importer/mappingEngine";
import { processAndValidateRows } from "@/lib/importer/validationEngine";
import {
  clusterSimilarProductsDeterministic,
  arrangeSimilarProductsIntoVariants,
  ungroupVariableParent,
} from "@/lib/importer/aiVariantClusteringEngine";
import {
  detectInFileDuplicates,
  correlateWithExistingDatabaseProducts,
} from "@/lib/importer/duplicateEngine";
import { extractVariationsConfigFromDescription } from "@/lib/importer/variationGroupingEngine";

// Shared in-memory DB state
const mockDbState = {
  products: [] as any[],
  categories: [
    { id: "cat-cloth", name: "Clothing", parent_id: null },
    { id: "cat-shoes", name: "Footwear", parent_id: null },
    { id: "cat-food", name: "Food", parent_id: null },
    { id: "cat-med", name: "Medicines", parent_id: null },
    { id: "cat-bev", name: "Beverages", parent_id: null },
  ],
  stockMovements: [] as any[],
  importBatches: [] as any[],
};

vi.mock("@/integrations/supabase/client", () => {
  const makeQuery = (table: string) => {
    const filters: Array<(row: any) => boolean> = [];
    let pendingInsert: any = null;
    let pendingUpdate: any = null;
    let isSelectHeadCount = false;

    const getRows = () => {
      if (table === "products") return mockDbState.products;
      if (table === "product_categories") return mockDbState.categories;
      if (table === "stock_movements") return mockDbState.stockMovements;
      if (table === "import_batches") return mockDbState.importBatches;
      return [];
    };

    const builder: any = {
      select: (_cols?: string, opts?: { count?: string; head?: boolean }) => {
        if (opts?.head) isSelectHeadCount = true;
        return builder;
      },
      eq: (col: string, val: any) => {
        filters.push((r) => r[col] === val);
        return builder;
      },
      or: (_expr: string) => builder,
      limit: (_n: number) => builder,
      insert: (payload: any) => {
        pendingInsert = Array.isArray(payload) ? payload : [payload];
        return builder;
      },
      update: (patch: any) => {
        pendingUpdate = patch;
        return builder;
      },
      single: async () => {
        if (pendingInsert) {
          const target = getRows();
          const row = { ...pendingInsert[0] };
          if (!row.id) row.id = `prod-${target.length + 1}`;
          target.push(row);
          return { data: row, error: null };
        }
        const matched = getRows().filter((r) => filters.every((f) => f(r)));
        return { data: matched[0] || null, error: null };
      },
      then: (resolve: (res: any) => void) => {
        const target = getRows();
        if (pendingInsert) {
          const inserted = pendingInsert.map((p: any, idx: number) => ({
            ...p,
            id: p.id || `${table}-${target.length + idx + 1}`,
          }));
          target.push(...inserted);
          return resolve({ data: inserted, error: null });
        }
        if (pendingUpdate) {
          for (const row of target) {
            if (filters.every((f) => f(row))) {
              Object.assign(row, pendingUpdate);
            }
          }
          return resolve({ data: null, error: null });
        }
        const matched = target.filter((r) => filters.every((f) => f(r)));
        if (isSelectHeadCount) {
          return resolve({ count: matched.length, data: null, error: null });
        }
        return resolve({ data: matched, error: null });
      },
    };
    return builder;
  };

  return {
    supabase: {
      from: (table: string) => makeQuery(table),
      auth: {
        getUser: async () => ({ data: { user: { id: "user-owner-1" } } }),
      },
    },
  };
});

import { executeProductImport } from "@/lib/importer/importExecutionEngine";
import { productVariationsStorage } from "@/server/productVariationsStorage";
import { businessDataSyncService } from "@/server/team/businessDataSyncService";

const BUSINESS_ID = "biz-ai-group-test";
const OWNER_ID = "user-owner-1";

async function parseAndArrangeSheet(headers: string[], rows: string[][]) {
  const { mappings } = analyzeColumnMappings(headers, rows.slice(0, 5));
  const validated = processAndValidateRows({
    mappings,
    dataRows: rows,
    headerRowIndex: 0,
    existingCategories: mockDbState.categories,
  });
  const arranged = await arrangeSimilarProductsIntoVariants(validated, {
    useServerAI: false,
  });
  const withInFile = detectInFileDuplicates(arranged.products);
  const correlated = await correlateWithExistingDatabaseProducts(withInFile, BUSINESS_ID);
  return { arranged, products: correlated };
}

describe("AI Variant Auto-Arrangement & Bulk Delete Protection", () => {
  beforeEach(() => {
    mockDbState.products = [];
    mockDbState.stockMovements = [];
    mockDbState.importBatches = [];
  });

  it("arranges apparel, footwear numeric sizes, restaurant base+size, beverage volumes, and pharmacy strengths into ONE parent per family", async () => {
    const headers = ["Product Name", "SKU", "Barcode", "Category", "Cost", "Retail Price", "Stock"];
    const rows = [
      // Family 1: Classic T-Shirt (parenthesized & delimited forms)
      ["Classic Cotton T-Shirt (Small / Black)", "TS-S-BLK", "1001", "Clothing", "10", "25", "10"],
      ["Classic Cotton T-Shirt - Medium / Black", "TS-M-BLK", "1002", "Clothing", "10", "25", "15"],
      ["Classic Cotton T-Shirt Large White", "TS-L-WHT", "1003", "Clothing", "11", "27", "8"],

      // Family 2: Footwear numeric sizes (Nike Air Max 40/41/42)
      ["Nike Air Max 40", "NAM-40", "2001", "Footwear", "50", "95", "4"],
      ["Nike Air Max 41", "NAM-41", "2002", "Footwear", "50", "95", "6"],
      ["Nike Air Max 42", "NAM-42", "2003", "Footwear", "50", "98", "5"],

      // Family 3: Restaurant base + qualified siblings (Zinger Burger, Medium, Large)
      ["Zinger Burger", "ZNG-REG", "3001", "Food", "2", "5", "20"],
      ["Zinger Burger Medium", "ZNG-MED", "3002", "Food", "3", "7", "20"],
      ["Zinger Burger Large", "ZNG-LRG", "3003", "Food", "4", "9", "15"],

      // Family 4: Beverage volumes
      ["Coca-Cola 500ml", "COK-500", "4001", "Beverages", "0.5", "1", "40"],
      ["Coca-Cola 1.5L", "COK-1500", "4002", "Beverages", "1", "2", "30"],

      // Family 5: Pharmacy strengths
      ["Panadol 250mg", "PAN-250", "5001", "Medicines", "1", "3", "50"],
      ["Panadol 500mg", "PAN-500", "5002", "Medicines", "2", "5", "60"],

      // Standalone simple item (must remain standalone simple!)
      ["Artisan Chocolate Bar", "CHOC-01", "9001", "Food", "1.5", "3.5", "12"],
    ];

    const { arranged, products } = await parseAndArrangeSheet(headers, rows);

    expect(arranged.groupsCreated).toBe(5);
    expect(arranged.groupedVariantRows).toBe(13);

    const summary = await executeProductImport({
      products,
      businessId: BUSINESS_ID,
      ownerUserId: OWNER_ID,
    });

    expect(summary.failed).toBe(0);
    // 5 Variable Parents + 1 Simple product = 6 DB records (NOT 14 separate items!)
    expect(mockDbState.products).toHaveLength(6);

    const tshirt = mockDbState.products.find((p) => p.name === "Classic Cotton T-Shirt");
    const nike = mockDbState.products.find((p) => p.name === "Nike Air Max");
    const zinger = mockDbState.products.find((p) => p.name === "Zinger Burger");
    const coke = mockDbState.products.find((p) => p.name === "Coca-Cola");
    const panadol = mockDbState.products.find((p) => p.name === "Panadol");
    const choco = mockDbState.products.find((p) => p.name === "Artisan Chocolate Bar");

    expect(tshirt).toBeDefined();
    expect(nike).toBeDefined();
    expect(zinger).toBeDefined();
    expect(coke).toBeDefined();
    expect(panadol).toBeDefined();
    expect(choco).toBeDefined();

    expect(tshirt.stock_units).toBe(33); // 10 + 15 + 8
    const tshirtCfg = extractVariationsConfigFromDescription(tshirt.description)!;
    expect(tshirtCfg.variants).toHaveLength(3);
    expect(tshirtCfg.variants.map((v) => v.sku)).toEqual(["TS-S-BLK", "TS-M-BLK", "TS-L-WHT"]);

    expect(nike.stock_units).toBe(15); // 4 + 6 + 5
    const nikeCfg = extractVariationsConfigFromDescription(nike.description)!;
    expect(nikeCfg.variants).toHaveLength(3);
    expect(nikeCfg.variants.find((v) => v.sku === "NAM-42")?.retail_price).toBe(98);

    expect(zinger.stock_units).toBe(55); // 20 + 20 + 15
    const zingerCfg = extractVariationsConfigFromDescription(zinger.description)!;
    expect(zingerCfg.variants).toHaveLength(3);
    expect(zingerCfg.variants.map((v) => v.name)).toEqual(["Regular", "Medium", "Large"]);

    expect(coke.stock_units).toBe(70);
    expect(panadol.stock_units).toBe(110);
  });

  it("arranges rows sharing Product Name with explicit Size and Color columns into a single Variable Parent", async () => {
    const headers = ["Product Name", "SKU", "Barcode", "Size", "Color", "Category", "Cost", "Retail Price", "Stock"];
    const rows = [
      ["Polo Shirt", "POLO-S-BLK", "7001", "Small", "Black", "Clothing", "8", "20", "10"],
      ["Polo Shirt", "POLO-M-NVY", "7002", "Medium", "Navy", "Clothing", "8", "22", "14"],
      ["Polo Shirt", "POLO-L-RED", "7003", "Large", "Red", "Clothing", "9", "24", "6"],
    ];

    const { arranged, products } = await parseAndArrangeSheet(headers, rows);
    expect(arranged.groupsCreated).toBe(1);

    await executeProductImport({
      products,
      businessId: BUSINESS_ID,
      ownerUserId: OWNER_ID,
    });

    expect(mockDbState.products).toHaveLength(1);
    expect(mockDbState.products[0].name).toBe("Polo Shirt");
    expect(mockDbState.products[0].stock_units).toBe(30);
    const cfg = extractVariationsConfigFromDescription(mockDbState.products[0].description)!;
    expect(cfg.variants).toHaveLength(3);
    expect(cfg.variants.find((v) => v.sku === "POLO-M-NVY")?.attributes).toEqual({
      Size: "Medium",
      Color: "Navy",
    });
  });

  it("does NOT falsely merge identical duplicate rows or unrelated color-prefixed names or conflicting categories", async () => {
    const headers = ["Product Name", "SKU", "Category", "Retail Price", "Stock"];
    const rows = [
      // Identical duplicate variant signature -> should remain separate duplicate rows, not 1-variant parent
      ["Coffee Mug", "MUG-1", "Food", "10", "5"],
      ["Coffee Mug", "MUG-1", "Food", "10", "5"],
      // Conflicting categories for same base name -> do NOT merge across categories
      ["Apple Watch 42mm", "AW-42", "Footwear", "299", "2"],
      ["Apple Watch 44mm", "AW-44", "Clothing", "329", "3"],
      // Prefix color words like "Black Coffee" / "Green Tea" -> unrelated products stay independent
      ["Black Coffee", "COF-1", "Beverages", "4", "10"],
      ["Green Tea", "TEA-1", "Beverages", "3", "10"],
    ];

    const { arranged } = await parseAndArrangeSheet(headers, rows);
    expect(arranged.groupsCreated).toBe(0);
  });

  it("supports ungrouping an AI-created Variable Parent cleanly and keeps re-import idempotent", async () => {
    const headers = ["Product Name", "SKU", "Category", "Retail Price", "Stock"];
    const rows = [
      ["Hoodie Classic - Small", "HD-S", "Clothing", "35", "10"],
      ["Hoodie Classic - Large", "HD-L", "Clothing", "38", "12"],
    ];

    const { products } = await parseAndArrangeSheet(headers, rows);
    const parent = products.find((p) => p.canonical.product_type === "variable")!;
    expect(parent).toBeDefined();

    // Verify ungroup restores the original 2 standalone rows
    const ungrouped = ungroupVariableParent(products, parent.id);
    expect(ungrouped).toHaveLength(2);
    expect(ungrouped.every((r) => r.canonical.product_type === "simple")).toBe(true);
    expect(ungrouped.every((r) => !r.canonical.parent_sku && !r.canonical.parent_name)).toBe(true);

    // First import of grouped rows
    await executeProductImport({
      products,
      businessId: BUSINESS_ID,
      ownerUserId: OWNER_ID,
    });
    expect(mockDbState.products).toHaveLength(1);
    expect(mockDbState.products[0].stock_units).toBe(22);

    // Re-importing the exact same sheet correlates cleanly and prevents duplicates/stock inflation
    const { products: secondPass } = await parseAndArrangeSheet(headers, rows);
    const parentPass2 = secondPass.find((p) => p.canonical.product_type === "variable")!;
    expect(parentPass2.status).toBe("duplicate");

    const reimportSummary = await executeProductImport({
      products: secondPass,
      businessId: BUSINESS_ID,
      ownerUserId: OWNER_ID,
    });
    expect(mockDbState.products).toHaveLength(1);
    expect(mockDbState.products[0].stock_units).toBe(22);
    expect(reimportSummary.imported).toBe(0);
  });

  it("purges all selected products in bulk from sync cache & variations storage and blocks stale realtime sync revival", () => {
    const bizId = "biz-bulk-del-test";
    const sampleProducts = [
      { id: "id-1", business_id: bizId, name: "Item 1", retail_price: 10, stock_units: 5 },
      { id: "id-2", business_id: bizId, name: "Item 2", retail_price: 20, stock_units: 6 },
      { id: "id-3", business_id: bizId, name: "Item 3", retail_price: 30, stock_units: 7 },
      { id: "id-4", business_id: bizId, name: "Item 4", retail_price: 40, stock_units: 8 },
    ];

    businessDataSyncService.syncBatch(bizId, {
      products: sampleProducts as any,
      replace: true,
    });

    productVariationsStorage.saveConfig({
      product_id: "id-1",
      business_id: bizId,
      product_type: "variable",
      attributes: [],
      variants: [],
      modifiers: [],
      updated_at: new Date().toISOString(),
    });
    productVariationsStorage.saveConfig({
      product_id: "id-2",
      business_id: bizId,
      product_type: "variable",
      attributes: [],
      variants: [],
      modifiers: [],
      updated_at: new Date().toISOString(),
    });

    // Bulk delete id-1, id-2, id-3 while keeping id-4
    const removedCount = businessDataSyncService.deleteProductsBulk(bizId, ["id-1", "id-2", "id-3"]);
    const removedConfigs = productVariationsStorage.deleteConfigsBulk(["id-1", "id-2", "id-3"]);

    expect(removedCount).toBe(3);
    expect(removedConfigs).toBe(2);

    const afterDelete = businessDataSyncService.getBusinessData(bizId, "owner");
    expect(afterDelete.products.map((p) => p.id)).toEqual(["id-4"]);
    expect(productVariationsStorage.getByProduct("id-1")).toBeNull();
    expect(productVariationsStorage.getByProduct("id-2")).toBeNull();

    // Simulate a lagging realtime syncBatch trying to re-push id-1, id-2, id-3 right after deletion
    businessDataSyncService.syncBatch(bizId, {
      products: sampleProducts as any,
      replace: true,
    });

    const afterStaleSync = businessDataSyncService.getBusinessData(bizId, "owner");
    // Deleted IDs must stay purged and NOT be revived!
    expect(afterStaleSync.products.map((p) => p.id)).toEqual(["id-4"]);
  });
});

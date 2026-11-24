import { describe, it, expect, beforeEach, vi } from "vitest";
import { analyzeColumnMappings } from "@/lib/importer/mappingEngine";
import { processAndValidateRows } from "@/lib/importer/validationEngine";
import {
  detectInFileDuplicates,
  correlateWithExistingDatabaseProducts,
} from "@/lib/importer/duplicateEngine";
import {
  extractVariationsConfigFromDescription,
  groupImportProductsForVariations,
} from "@/lib/importer/variationGroupingEngine";

// Shared in-memory DB state to test executeProductImport end-to-end
const mockDbState = {
  products: [] as any[],
  categories: [
    { id: "cat-cloth", name: "Clothing", parent_id: null },
    { id: "cat-med", name: "Medicines", parent_id: null },
    { id: "cat-groc", name: "Grocery", parent_id: null },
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

const BUSINESS_ID = "biz-test-001";
const OWNER_ID = "user-owner-1";

function parseSheetThroughPipeline(headers: string[], rows: string[][]) {
  const { mappings } = analyzeColumnMappings(headers, rows.slice(0, 5));
  const validated = processAndValidateRows({
    mappings,
    dataRows: rows,
    headerRowIndex: 0,
    existingCategories: mockDbState.categories,
  });
  return detectInFileDuplicates(validated);
}

describe("GeFlow Bulk Import — Variable Products & Variation Grouping", () => {
  beforeEach(() => {
    mockDbState.products = [];
    mockDbState.stockMovements = [];
    mockDbState.importBatches = [];
  });

  const BASE_HEADERS = [
    "Product Name",
    "Product Type",
    "Parent SKU",
    "Variation Name",
    "Size",
    "Color",
    "SKU",
    "Global BarCode",
    "Primary Category",
    "Brand",
    "UOM",
    "Purchase Price",
    "Retail Price",
    "Stock Units",
  ];

  it("Scenario 1: imports one simple product cleanly without affecting simple workflow", async () => {
    const rows = [
      [
        "Classic Leather Wallet",
        "simple",
        "",
        "",
        "",
        "",
        "ACC-001",
        "8901234567001",
        "Clothing",
        "Valleys",
        "piece",
        "15",
        "35",
        "42",
      ],
    ];

    const products = parseSheetThroughPipeline(BASE_HEADERS, rows);
    const correlated = await correlateWithExistingDatabaseProducts(products, BUSINESS_ID);

    const summary = await executeProductImport({
      products: correlated,
      businessId: BUSINESS_ID,
      ownerUserId: OWNER_ID,
    });

    expect(summary.imported).toBe(1);
    expect(summary.failed).toBe(0);
    expect(mockDbState.products).toHaveLength(1);
    expect(mockDbState.products[0].name).toBe("Classic Leather Wallet");
    expect(mockDbState.products[0].internal_sku).toBe("ACC-001");
    expect(mockDbState.products[0].stock_units).toBe(42);
    expect(extractVariationsConfigFromDescription(mockDbState.products[0].description)).toBeNull();
  });

  it("Scenarios 2, 4, 5, 6, 10: imports one variable product (T-Shirt) with 4 distinct variations as ONE parent product", async () => {
    const rows = [
      ["Classic T-Shirt", "variable", "", "", "", "", "TSHIRT-001", "", "Clothing", "GeFlow Wear", "piece", "10", "25", "0"],
      ["Classic T-Shirt", "variation", "TSHIRT-001", "Small / Black", "Small", "Black", "TSHIRT-001-S-BLK", "111001", "Clothing", "GeFlow Wear", "piece", "10", "25", "15"],
      ["Classic T-Shirt", "variation", "TSHIRT-001", "Medium / Black", "Medium", "Black", "TSHIRT-001-M-BLK", "111002", "Clothing", "GeFlow Wear", "piece", "10.5", "25", "20"],
      ["Classic T-Shirt", "variation", "TSHIRT-001", "Large / Black", "Large", "Black", "TSHIRT-001-L-BLK", "111003", "Clothing", "GeFlow Wear", "piece", "12", "29", "10"],
      ["Classic T-Shirt", "variation", "TSHIRT-001", "Medium / White", "Medium", "White", "TSHIRT-001-M-WHT", "111004", "Clothing", "GeFlow Wear", "piece", "9.5", "24", "5"],
    ];

    const products = parseSheetThroughPipeline(BASE_HEADERS, rows);
    const correlated = await correlateWithExistingDatabaseProducts(products, BUSINESS_ID);

    const summary = await executeProductImport({
      products: correlated,
      businessId: BUSINESS_ID,
      ownerUserId: OWNER_ID,
    });

    expect(summary.failed).toBe(0);
    // CRITICAL: Only ONE parent product inserted into products table, NOT 5 or 4!
    expect(summary.imported).toBe(1);
    expect(mockDbState.products).toHaveLength(1);

    const parentRecord = mockDbState.products[0];
    expect(parentRecord.name).toBe("Classic T-Shirt");
    expect(parentRecord.internal_sku).toBe("TSHIRT-001");
    // Aggregate stock = 15 + 20 + 10 + 5 = 50
    expect(parentRecord.stock_units).toBe(50);

    // Verify all 4 child variations are attached with exact individual data
    const vConfig = extractVariationsConfigFromDescription(parentRecord.description);
    expect(vConfig).not.toBeNull();
    expect(vConfig?.product_type).toBe("variable");
    expect(vConfig?.product_id).toBe(parentRecord.id);
    expect(vConfig?.variants).toHaveLength(4);

    const smallBlack = vConfig!.variants.find((v) => v.sku === "TSHIRT-001-S-BLK")!;
    expect(smallBlack.parent_id).toBe(parentRecord.id);
    expect(smallBlack.name).toBe("Small / Black");
    expect(smallBlack.barcode).toBe("111001");
    expect(smallBlack.purchase_cost).toBe(10);
    expect(smallBlack.retail_price).toBe(25);
    expect(smallBlack.stock_units).toBe(15);
    expect(smallBlack.attributes).toEqual({ Size: "Small", Color: "Black" });

    const largeBlack = vConfig!.variants.find((v) => v.sku === "TSHIRT-001-L-BLK")!;
    expect(largeBlack.barcode).toBe("111003");
    expect(largeBlack.purchase_cost).toBe(12);
    expect(largeBlack.retail_price).toBe(29);
    expect(largeBlack.stock_units).toBe(10);

    const mediumWhite = vConfig!.variants.find((v) => v.sku === "TSHIRT-001-M-WHT")!;
    expect(mediumWhite.barcode).toBe("111004");
    expect(mediumWhite.purchase_cost).toBe(9.5);
    expect(mediumWhite.retail_price).toBe(24);
    expect(mediumWhite.stock_units).toBe(5);

    // Verify deduced attributes Size & Color
    const sizeAttr = vConfig!.attributes.find((a) => a.name === "Size");
    const colorAttr = vConfig!.attributes.find((a) => a.name === "Color");
    expect(sizeAttr?.values).toEqual(["Small", "Medium", "Large"]);
    expect(colorAttr?.values).toEqual(["Black", "White"]);
  });

  it("Scenario 3: imports multiple parent products with multiple variations each plus a simple product", async () => {
    const rows = [
      ["Polo Shirt", "variable", "", "", "", "", "POLO-01", "", "Clothing", "BrandA", "piece", "0", "0", "0"],
      ["", "variation", "POLO-01", "", "M", "Navy", "POLO-01-M-NVY", "222001", "Clothing", "BrandA", "piece", "15", "35", "8"],
      ["", "variation", "POLO-01", "", "L", "Navy", "POLO-01-L-NVY", "222002", "Clothing", "BrandA", "piece", "15", "35", "12"],
      ["Denim Jeans", "variable", "", "", "", "", "JEANS-01", "", "Clothing", "BrandB", "piece", "0", "0", "0"],
      ["", "variation", "JEANS-01", "", "32", "Indigo", "JEANS-32-IND", "333001", "Clothing", "BrandB", "piece", "20", "55", "10"],
      ["", "variation", "JEANS-01", "", "34", "Black", "JEANS-34-BLK", "333002", "Clothing", "BrandB", "piece", "22", "60", "6"],
      ["Leather Belt", "simple", "", "", "", "", "BELT-01", "444001", "Clothing", "BrandC", "piece", "8", "18", "30"],
    ];

    const products = parseSheetThroughPipeline(BASE_HEADERS, rows);
    const correlated = await correlateWithExistingDatabaseProducts(products, BUSINESS_ID);
    const summary = await executeProductImport({
      products: correlated,
      businessId: BUSINESS_ID,
      ownerUserId: OWNER_ID,
    });

    expect(summary.failed).toBe(0);
    // 2 variable parents + 1 simple product = 3 total rows in products
    expect(summary.imported).toBe(3);
    expect(mockDbState.products).toHaveLength(3);

    const polo = mockDbState.products.find((p) => p.internal_sku === "POLO-01");
    const jeans = mockDbState.products.find((p) => p.internal_sku === "JEANS-01");
    const belt = mockDbState.products.find((p) => p.internal_sku === "BELT-01");

    expect(polo.stock_units).toBe(20);
    expect(extractVariationsConfigFromDescription(polo.description)?.variants).toHaveLength(2);

    expect(jeans.stock_units).toBe(16);
    expect(jeans.retail_price).toBe(55); // Auto-derived min retail price from variants
    expect(extractVariationsConfigFromDescription(jeans.description)?.variants).toHaveLength(2);

    expect(belt.stock_units).toBe(30);
    expect(extractVariationsConfigFromDescription(belt.description)).toBeNull();
  });

  it("Scenario 7: rejects variation rows with a missing or nonexistent parent reference and does NOT create standalone products", async () => {
    const rows = [
      ["Orphan Variant", "variation", "MISSING-PARENT-SKU", "Small / Red", "Small", "Red", "ORPHAN-01", "555001", "Clothing", "BrandX", "piece", "10", "20", "5"],
      ["Missing Ref Variant", "variation", "", "Medium / Blue", "Medium", "Blue", "ORPHAN-02", "555002", "Clothing", "BrandX", "piece", "10", "20", "5"],
    ];

    const products = parseSheetThroughPipeline(BASE_HEADERS, rows);
    const correlated = await correlateWithExistingDatabaseProducts(products, BUSINESS_ID);

    // Correlated review step should already mark both as error and unselected
    expect(correlated[0].status).toBe("error");
    expect(correlated[0].selected).toBe(false);
    expect(correlated[1].status).toBe("error");
    expect(correlated[1].selected).toBe(false);

    // Even if forced directly into grouping/import, must report failure and NOT create standalone products
    const forcedProducts = products.map((p) => ({ ...p, selected: true, status: "ready" as const }));
    const summary = await executeProductImport({
      products: forcedProducts,
      businessId: BUSINESS_ID,
      ownerUserId: OWNER_ID,
    });

    expect(summary.imported).toBe(0);
    expect(summary.failed).toBe(2);
    expect(summary.errors).toHaveLength(2);
    expect(mockDbState.products).toHaveLength(0);
  });

  it("Scenario 8: handles duplicate variation rows in-file without duplicating variants or doubling stock", async () => {
    const rows = [
      ["Hoodie", "variable", "", "", "", "", "HOOD-01", "", "Clothing", "GeFlow", "piece", "15", "40", "0"],
      ["Hoodie", "variation", "HOOD-01", "Large / Grey", "Large", "Grey", "HOOD-01-L-GRY", "666001", "Clothing", "GeFlow", "piece", "15", "40", "10"],
      // Duplicate SKU / Duplicate variation in same import file
      ["Hoodie", "variation", "HOOD-01", "Large / Grey", "Large", "Grey", "HOOD-01-L-GRY", "666001", "Clothing", "GeFlow", "piece", "15", "40", "10"],
    ];

    const products = parseSheetThroughPipeline(BASE_HEADERS, rows);
    expect(products[2].isDuplicateInFile).toBe(true);
    expect(products[2].status).toBe("duplicate");
    expect(products[2].duplicateAction).toBe("skip");

    const correlated = await correlateWithExistingDatabaseProducts(products, BUSINESS_ID);
    const summary = await executeProductImport({
      products: correlated,
      businessId: BUSINESS_ID,
      ownerUserId: OWNER_ID,
    });

    expect(summary.imported).toBe(1);
    expect(summary.skipped).toBe(1);
    expect(mockDbState.products).toHaveLength(1);
    expect(mockDbState.products[0].stock_units).toBe(10); // NOT 20!

    const vConfig = extractVariationsConfigFromDescription(mockDbState.products[0].description);
    expect(vConfig?.variants).toHaveLength(1);
  });

  it("Scenario 9 & 15: re-importing the same file preserves existing inventory, creates no duplicates, and does not multiply stock", async () => {
    // Seed an existing simple product first (Scenario 15)
    mockDbState.products.push({
      id: "existing-simple-1",
      business_id: BUSINESS_ID,
      name: "Existing Simple Mug",
      internal_sku: "MUG-001",
      barcode: "777001",
      description: "[UOM: piece]",
      stock_units: 25,
      purchase_cost: 3,
      retail_price: 8,
      category_id: "cat-groc",
    });

    const rows = [
      ["Classic T-Shirt", "variable", "", "", "", "", "TSHIRT-001", "", "Clothing", "GeFlow", "piece", "10", "25", "0"],
      ["Classic T-Shirt", "variation", "TSHIRT-001", "Small / Black", "Small", "Black", "TSHIRT-001-S-BLK", "111001", "Clothing", "GeFlow", "piece", "10", "25", "15"],
      ["Classic T-Shirt", "variation", "TSHIRT-001", "Medium / Black", "Medium", "Black", "TSHIRT-001-M-BLK", "111002", "Clothing", "GeFlow", "piece", "10", "25", "20"],
    ];

    // First import
    const pass1 = await correlateWithExistingDatabaseProducts(
      parseSheetThroughPipeline(BASE_HEADERS, rows),
      BUSINESS_ID
    );
    const summary1 = await executeProductImport({
      products: pass1,
      businessId: BUSINESS_ID,
      ownerUserId: OWNER_ID,
    });
    expect(summary1.imported).toBe(1);
    expect(mockDbState.products).toHaveLength(2); // 1 existing simple + 1 new variable parent

    // Second import (re-import exact same file)
    const pass2 = await correlateWithExistingDatabaseProducts(
      parseSheetThroughPipeline(BASE_HEADERS, rows),
      BUSINESS_ID
    );
    expect(pass2[0].existingProductId).toBeTruthy();
    expect(pass2[0].duplicateAction).toBe("skip");

    const summary2 = await executeProductImport({
      products: pass2,
      businessId: BUSINESS_ID,
      ownerUserId: OWNER_ID,
    });

    expect(summary2.imported).toBe(0);
    expect(summary2.failed).toBe(0);
    expect(mockDbState.products).toHaveLength(2); // Still 2!

    const tshirt = mockDbState.products.find((p) => p.internal_sku === "TSHIRT-001");
    expect(tshirt.stock_units).toBe(35); // Still 15 + 20 = 35, NOT doubled!
    expect(extractVariationsConfigFromDescription(tshirt.description)?.variants).toHaveLength(2);

    // Test "update" mode on re-import replaces values without creating duplicate variants
    const pass3Update = pass2.map((p) => ({ ...p, duplicateAction: "update" as const }));
    const summary3 = await executeProductImport({
      products: pass3Update,
      businessId: BUSINESS_ID,
      ownerUserId: OWNER_ID,
    });
    expect(summary3.updated).toBe(1);
    expect(mockDbState.products).toHaveLength(2);
    const tshirtAfterUpdate = mockDbState.products.find((p) => p.internal_sku === "TSHIRT-001");
    expect(tshirtAfterUpdate.stock_units).toBe(35);
    expect(extractVariationsConfigFromDescription(tshirtAfterUpdate.description)?.variants).toHaveLength(2);

    // Existing simple product remains completely untouched
    const existingSimple = mockDbState.products.find((p) => p.id === "existing-simple-1");
    expect(existingSimple.stock_units).toBe(25);
  });

  it("Rule 7: never merges two unrelated simple products solely because their names happen to match", () => {
    const headers = ["Product Name", "SKU", "Retail Price", "Stock Units"];
    const rows = [
      ["Cotton T-Shirt", "SKU-A", "20", "10"],
      ["Cotton T-Shirt", "SKU-B", "25", "12"],
    ];
    const products = parseSheetThroughPipeline(headers, rows);
    const grouped = groupImportProductsForVariations(products, BUSINESS_ID, []);

    expect(grouped.variableGroups).toHaveLength(0);
    expect(grouped.simpleProducts).toHaveLength(2);
  });

  it("Scenario 14: POS variant stock deduction decrements only the selected variation", () => {
    const parentId = "prod-tshirt-pos-test";
    productVariationsStorage.saveConfig({
      product_id: parentId,
      business_id: BUSINESS_ID,
      product_type: "variable",
      attributes: [
        { id: "a1", name: "Size", values: ["Small", "Medium"] },
        { id: "a2", name: "Color", values: ["Black"] },
      ],
      variants: [
        {
          id: "var-s-blk",
          parent_id: parentId,
          name: "Small / Black",
          sku: "TSHIRT-S-BLK",
          barcode: "111001",
          retail_price: 25,
          purchase_cost: 10,
          stock_units: 15,
          attributes: { Size: "Small", Color: "Black" },
          active: true,
        },
        {
          id: "var-m-blk",
          parent_id: parentId,
          name: "Medium / Black",
          sku: "TSHIRT-M-BLK",
          barcode: "111002",
          retail_price: 28,
          purchase_cost: 11,
          stock_units: 20,
          attributes: { Size: "Medium", Color: "Black" },
          active: true,
        },
      ],
      modifiers: [],
      updated_at: new Date().toISOString(),
    });

    // Sell 3 units of Small / Black
    const updatedVariant = productVariationsStorage.adjustVariantStock(parentId, "var-s-blk", -3);
    expect(updatedVariant?.stock_units).toBe(12);

    const cfg = productVariationsStorage.getByProduct(parentId)!;
    const otherVariant = cfg.variants.find((v) => v.id === "var-m-blk")!;
    expect(otherVariant.stock_units).toBe(20); // Unchanged!

    // Clean up test file state entry
    productVariationsStorage.deleteConfig(parentId);
  });
});

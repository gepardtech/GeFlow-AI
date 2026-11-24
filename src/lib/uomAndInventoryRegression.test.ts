// @vitest-environment node
/**
 * GeFlow AI — Step 23: UoM Hierarchy, Conversion Math & Inventory Integrity Regression Suite
 *
 * Strictly isolated synthetic harness covering:
 * 1. Master UoM CRUD, Main/Sub hierarchy, soft-deactivation cascades, & category filtering (`uomService`)
 * 2. Smart sub-unit parsing, fractional pricing, pack-to-base conversion invariants (`uomRegistry`)
 * 3. Multi-unit lifecycle: Purchase pack intake -> Base-unit storage -> POS pack & loose deduction -> Return restock
 * 4. Decimal/fractional edge cases & historical transaction immutability when product UoM/price changes later
 * 5. Opening + In - Out inventory math & pack-aware Low-Stock / Out-of-Stock classification (`isProductLowStock`)
 *
 * Disk writes (`fs`) are stubbed so `/data/master_uoms.json` is never mutated.
 */

import fs from "fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ALL_STANDARD_UOMS,
  calculateFractionalPrice,
  computeProductStock,
  formatStockWithUOM,
  getDefaultBaseUnit,
  getSmartSubUnitOptions,
  getUOMsForBusiness,
  isProductLowStock,
  parseProductUOM,
  resolveProductUnits,
} from "./uomRegistry";
import { SEED_HIERARCHICAL_UOMS, uomService } from "../server/uom/uomService";
import { businessDataSyncService } from "../server/team/businessDataSyncService";
import * as supabaseModule from "../server/supabase";

describe("Step 23 Regression — UoM Engine & Inventory Conversion Invariants", () => {
  const testPrefix = "reg23_uom_";
  let originalUomsSnapshot: any[];

  beforeAll(() => {
    vi.spyOn(fs, "writeFileSync").mockImplementation(() => undefined as any);
    vi.spyOn(fs, "mkdirSync").mockImplementation(() => undefined as any);

    const fakeQuery = (): any => ({
      select: () => fakeQuery(),
      eq: () => fakeQuery(),
      neq: () => fakeQuery(),
      ilike: () => fakeQuery(),
      in: () => fakeQuery(),
      order: () => fakeQuery(),
      limit: () => fakeQuery(),
      maybeSingle: async () => ({ data: null, error: null }),
      single: async () => ({ data: null, error: null }),
      upsert: () => ({ select: async () => ({ data: [], error: null }) }),
      insert: () => ({ select: async () => ({ data: [], error: null }) }),
      update: () => fakeQuery(),
      delete: () => fakeQuery(),
      then: (resolve: any) => Promise.resolve({ data: [], error: null }).then(resolve),
    });
    vi.spyOn(supabaseModule.serverSupabase, "from").mockImplementation(() => fakeQuery());

    // Capture original in-memory UoMs so we restore cleanly after tests
    originalUomsSnapshot = JSON.parse(JSON.stringify(uomService.getUoms()));
  });

  afterAll(() => {
    (uomService as any).uoms = originalUomsSnapshot;
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    (uomService as any).uoms = JSON.parse(JSON.stringify(SEED_HIERARCHICAL_UOMS));
  });

  describe("1. Master UoM CRUD, Hierarchy & Category Filtering (uomService)", () => {
    it("loads complete hierarchical seed catalog (Main UoMs + Sub UoMs with parent linkage)", () => {
      const stats = uomService.getStats();
      expect(stats.totalUoms).toBeGreaterThanOrEqual(40);
      expect(stats.mainUoms).toBeGreaterThanOrEqual(6);
      expect(stats.subUoms).toBeGreaterThanOrEqual(30);

      const mains = uomService.getUoms({ isMain: true });
      const subs = uomService.getUoms({ isMain: false });
      expect(mains.every((u) => u.isMainUom && !u.parentId)).toBe(true);
      expect(subs.every((u) => !u.isMainUom && Boolean(u.parentId))).toBe(true);
    });

    it("creates a custom Main UoM and linked Sub UoM, updates conversion factor, and cascades soft-deactivation", () => {
      const main = uomService.saveUom(
        {
          name: `${testPrefix}Bulk Liquid`,
          symbol: "blq",
          isMainUom: true,
          targetBusinessCategories: ["Pharmacy / Medical Store", "Grocery / Supermarket"],
          baseUnit: "Milliliter",
          conversionFactor: 1,
        },
        "admin-reg23"
      );

      expect(main.isMainUom).toBe(true);
      expect(main.status).toBe("Active");

      const sub = uomService.saveUom(
        {
          name: `${testPrefix}Jerrycan 5L`,
          symbol: "jc5l",
          parentId: main.id,
          isMainUom: false,
          conversionFactor: 5000,
          baseUnit: "Milliliter",
          subUnit: "Milliliter",
          decimalAllowed: true,
          fractionAllowed: true,
          targetBusinessCategories: ["Grocery / Supermarket"],
        },
        "admin-reg23"
      );

      expect(sub.isMainUom).toBe(false);
      expect(sub.parentId).toBe(main.id);
      expect(sub.parentName).toBe(main.name);
      expect(sub.conversionFactor).toBe(5000);

      // Update child conversion factor & symbol cleanly
      const updatedSub = uomService.saveUom({ id: sub.id, conversionFactor: 4500, symbol: "jc4.5" }, "admin-reg23");
      expect(updatedSub.conversionFactor).toBe(4500);
      expect(updatedSub.symbol).toBe("jc4.5");

      // Deactivating Main UoM must cascade Inactive to child Sub UoM (protecting historical refs via soft-delete)
      const deleted = uomService.deleteUom(main.id);
      expect(deleted).toBe(true);
      expect(uomService.getUom(main.id)?.status).toBe("Inactive");
      expect(uomService.getUom(sub.id)?.status).toBe("Inactive");

      // Active-only filter excludes deactivated UoMs
      const activeOnly = uomService.getUoms({ status: "Active", search: testPrefix });
      expect(activeOnly).toHaveLength(0);
    });

    it("supports bulk status & category assignment across selected UoMs", () => {
      const box = uomService.getUoms({ search: "Box" })[0];
      expect(box).toBeDefined();

      const resStatus = uomService.bulkUpdateUoms([box.id], { action: "status", status: "Inactive" }, "admin-1");
      expect(resStatus.updatedCount).toBe(1);
      expect(uomService.getUom(box.id)?.status).toBe("Inactive");

      const resRestore = uomService.bulkUpdateUoms(
        [box.id],
        { action: "categories", addCategories: ["Hardware Store"] },
        "admin-1"
      );
      expect(resRestore.updatedCount).toBe(1);
      expect(uomService.getUom(box.id)?.targetBusinessCategories).toContain("Hardware Store");
    });

    it("filters category-appropriate UoMs and smart defaults per business category", () => {
      const pharmacy = uomService.getUomsForBusinessCategory("Pharmacy / Medical Store");
      expect(pharmacy.defaultUom).toBe("box");
      expect(pharmacy.uoms.length).toBeGreaterThan(0);

      const restaurant = uomService.getUomsForBusinessCategory("Restaurant / Fine Dining");
      expect(restaurant.defaultUom).toBe("pizza");

      const grocery = uomService.getUomsForBusinessCategory("Grocery & Mart");
      expect(grocery.defaultUom).toBe("piece");

      // Inactive UoM must not appear in category-specific active UoMs
      const packUom = pharmacy.uoms.find((u) => u.name.toLowerCase() === "box");
      if (packUom) {
        uomService.deleteUom(packUom.id);
        const afterDeactivate = uomService.getUomsForBusinessCategory("Pharmacy / Medical Store");
        expect(afterDeactivate.uoms.some((u) => u.id === packUom.id)).toBe(false);
      }
    });
  });

  describe("2. Standard UoM Registry, Parsing & Fractional Calculations (uomRegistry)", () => {
    it("prioritizes industry-relevant UoMs and provides sensible default base units", () => {
      const pharmacyUoms = getUOMsForBusiness("pharmacy", "Medical Store");
      expect(pharmacyUoms[0].id).toBe("tablet");
      expect(pharmacyUoms.some((u) => u.id === "box")).toBe(true);
      expect(ALL_STANDARD_UOMS.length).toBeGreaterThanOrEqual(20);
      expect(getDefaultBaseUnit("box", "pharmacy")).toBe("tablet");
      expect(getDefaultBaseUnit("kg", "grocery")).toBe("g");
      expect(getDefaultBaseUnit("bottle", "dairy")).toBe("ml");
    });

    it("parses UOM & packSize accurately from explicit columns, bracket tags, or name strings", () => {
      // Explicit structured DB columns
      const structured = parseProductUOM("Amoxicillin 500mg", "", "Box", 12, "Tablet");
      expect(structured.isPharmaPack).toBe(true);
      expect(structured.packSize).toBe(12);
      expect(structured.subUnitName).toBe("Tablet");

      // Legacy embedded tags in description
      const tagged = parseProductUOM(
        "Coca Cola Crate",
        "Beverage [UOM: crate] [PACK_SIZE: 24] [BASE_UNIT: Bottle]",
        null,
        null,
        null
      );
      expect(tagged.packSize).toBe(24);
      expect(tagged.subUnitName).toBe("Bottle");

      // Kilogram weight conversion to 1000 Grams
      const weight = parseProductUOM("Basmati Rice", "", "Kilogram", 1000, "Gram");
      expect(weight.packSize).toBe(1000);
      expect(weight.subUnitName).toBe("Gram");
    });

    it("computes exact fractional prices & proportional costs for packs and weights without floating-point drift", () => {
      // Pharmacy Box of 12 tablets at $120 retail / $72 cost -> selling 5 tablets
      const looseMed = calculateFractionalPrice(120, 72, 5 / 12, "5 Tablets");
      expect(looseMed.fractionOfPack).toBeCloseTo(5 / 12, 5);
      expect(looseMed.unitPrice).toBeCloseTo(50, 2);
      expect(looseMed.purchaseCost).toBeCloseTo(30, 2);
      expect(looseMed.displayName).toBe("5 Tablets");

      // Weight custom sub-qty (0.5 kg = 500g out of 1000g @ 400/kg, cost 250/kg)
      const halfKg = calculateFractionalPrice(400, 250, 0.5, "500 Grams");
      expect(halfKg.fractionOfPack).toBe(0.5);
      expect(halfKg.unitPrice).toBe(200);
      expect(halfKg.purchaseCost).toBe(125);

      // Edge-case guards: zero or negative fraction clamps safely to 0.0001
      const zeroGuard = calculateFractionalPrice(100, 60, 0, "Zero Guard");
      expect(zeroGuard.unitPrice).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(zeroGuard.unitPrice)).toBe(true);

      // Repeating decimal 1/3 box -> rounds cleanly to 2 decimal currency precision
      const thirdBox = calculateFractionalPrice(100, 60, 4 / 12, "4 Tablets");
      expect(thirdBox.unitPrice).toBe(33.33);
      expect(thirdBox.purchaseCost).toBe(20);
    });

    it("generates industry-appropriate sub-unit presets", () => {
      const medOptions = getSmartSubUnitOptions(
        "Panadol 500mg",
        "",
        120,
        72,
        "Box",
        10,
        "Tablet"
      );
      expect(medOptions.presets.some((p) => p.label.includes("1 Single Tablet"))).toBe(true);
      expect(medOptions.presets.some((p) => p.label.includes("Full Box"))).toBe(true);

      const kgOptions = getSmartSubUnitOptions(
        "Olive Flour",
        "",
        400,
        250,
        "kg",
        1000,
        "g"
      );
      expect(kgOptions.presets.some((p) => p.label.includes("250 g"))).toBe(true);
      expect(kgOptions.presets.some((p) => p.label.includes("500 g"))).toBe(true);
    });
  });

  describe("3. Multi-Unit Stock Invariant, Conversion Chain & Historical Immutability", () => {
    it("computes pack & base breakdown and enforces pack-aware low-stock thresholds accurately", () => {
      // 60 tablets = 5 full Boxes of 12
      const stock60 = computeProductStock(60, "Amoxil", null, "Box", 12, "Tablet");
      expect(stock60.packSize).toBe(12);
      expect(stock60.totalSubUnits).toBe(60);
      expect(stock60.fullPacks).toBe(5);
      expect(stock60.looseSubUnits).toBe(0);
      expect(stock60.listingStock).toBe(5);

      // Sell 3 tablets -> 57 tablets = 4 Boxes + 9 Tablets (4.75 Boxes)
      const stock57 = computeProductStock(57, "Amoxil", null, "Box", 12, "Tablet");
      expect(stock57.fullPacks).toBe(4);
      expect(stock57.looseSubUnits).toBe(9);
      expect(stock57.listingStock).toBe(4.75);
      expect(stock57.displayText).toContain("4 Boxes + 9 tablets");

      // Threshold 5 Boxes => 60 tablets. At 57 tablets (4.75 Boxes), MUST trigger low stock!
      const isLowAt57 = isProductLowStock({
        name: "Amoxil",
        stock_units: 57,
        min_stock_alert: 5,
        uom: "Box",
        units_per_uom: 12,
        base_unit: "Tablet",
      });
      expect(isLowAt57).toBe(true);

      // Zero stock is Out of Stock (isProductLowStock checks `> 0 && <= threshold`)
      expect(
        isProductLowStock({
          name: "Amoxil",
          stock_units: 0,
          min_stock_alert: 5,
          uom: "Box",
          units_per_uom: 12,
          base_unit: "Tablet",
        })
      ).toBe(false);

      // Decimal KG formatting: 1250g -> 1.25 Kilogram -> formatted cleanly
      expect(formatStockWithUOM(1.5, "kg")).toBe("1.50 kg");
      expect(resolveProductUnits({ stock_units: 24, name: "Water", uom: "Carton", units_per_uom: 12, base_unit: "Bottle" }).fullPacks).toBe(2);
    });

    it("executes Purchase (packs) -> Inventory (base units) -> POS (packs + loose) -> Return (restock) and preserves historical transactions after UoM edit", async () => {
      const bizId = "reg23-uom-chain-biz";
      const userId = "owner-reg23";

      // Opening inventory: 2 Boxes * 12 Tablets = 24 Tablets
      const created = businessDataSyncService.saveProduct(
        bizId,
        {
          id: "prod-uom-chain-1",
          name: "Augmentin 625mg",
          uom: "Box",
          units_per_uom: 12,
          base_unit: "Tablet",
          purchase_cost: 600,
          retail_price: 900,
          stock_units: 24,
          min_stock_alert: 2,
          status: "active",
        },
        userId
      );
      expect(created.stock_units).toBe(24);

      // Simulate Purchase Intake: +3 Boxes (@ 12 tablets/box = +36 base tablets -> total 60)
      const afterPurchase = businessDataSyncService.adjustStock(
        bizId,
        created.id,
        3 * 12,
        "in",
        "Purchase Intake (3 Boxes @ 12 Tablets)",
        "PO-REG23-01",
        userId
      );
      expect(afterPurchase.newStock).toBe(60);

      // POS Sale #1: 1 Full Box (12 tablets) + 5 Loose Tablets = 17 base tablets deducted
      const sale1 = businessDataSyncService.recordSale(
        bizId,
        {
          sale: {
            id: "sale-uom-01",
            total: 900 + 375, // 1275
            profit: 300 + 125, // 425
            payment_method: "Cash",
            status: "completed",
          },
          items: [
            {
              product_id: created.id,
              product_name: "Augmentin 625mg [Full Box]",
              quantity: 1,
              unit_price: 900,
              unit_cost: 600,
              deductionUnits: 12,
            },
            {
              product_id: created.id,
              product_name: "Augmentin 625mg [5 Tablets]",
              quantity: 1,
              unit_price: 375,
              unit_cost: 250,
              deductionUnits: 5,
            },
          ],
          userId,
        }
      );
      // Item 0 deducts 12 (60 -> 48), Item 1 deducts 5 (48 -> 43)
      expect(sale1.updatedProducts[sale1.updatedProducts.length - 1].stock_units).toBe(43); // 60 - 17 = 43

      // Return: Customer returns 5 loose tablets (restock: true -> +5 base tablets => 48)
      const retRes = await businessDataSyncService.recordReturn(bizId, {
        returnRecord: {
          sale_id: sale1.sale.id,
          total_refund: 375,
          refund_method: "cash",
          reason: "customer_change_mind",
        },
        items: [
          {
            product_id: created.id,
            product_name: "Augmentin 625mg [5 Tablets]",
            return_qty: 5,
            unit_price: 75,
            refund_amount: 375,
            reason: "customer_change_mind",
            restock: true,
          },
        ],
      });
      expect(retRes.success).toBe(true);
      expect(retRes.updatedProducts.find((p) => p.id === created.id)?.stock_units).toBe(48);

      // Now edit product UoM pack size from 12 -> 24 and price from 900 -> 1500
      businessDataSyncService.saveProduct(
        bizId,
        {
          id: created.id,
          name: "Augmentin 625mg",
          uom: "Carton",
          units_per_uom: 24,
          base_unit: "Tablet",
          purchase_cost: 1100,
          retail_price: 1500,
          stock_units: 48,
        },
        userId
      );

      // Verify historical sale & return records remain immutable!
      const reports = businessDataSyncService.getBusinessData(bizId, "manager");
      const historicalSale = reports.sales.find((s) => s.id === "sale-uom-01");
      expect(historicalSale?.total).toBe(1275);
      expect(historicalSale?.profit).toBe(425);
      const historicalItems = reports.sale_items.filter((si) => si.sale_id === "sale-uom-01");
      expect(historicalItems[0].unit_price).toBe(900);
      expect(historicalItems[1].unit_price).toBe(375);

      const returns = businessDataSyncService.getReturns(bizId);
      expect(returns[0].total_refund).toBe(375);

      // Opening(24) + In/Restock(36) + Return(5) - Out(17) = 48 base units
      const movs = reports.stock_movements.filter((m) => m.product_id === created.id);
      const openingAndIn = movs
        .filter((m) => m.type === "in" || m.type === "restock" || m.type === "return")
        .reduce((s, m) => s + Number(m.quantity || 0), 0);
      const totalOut = movs.filter((m) => m.type === "out").reduce((s, m) => s + Math.abs(Number(m.quantity || 0)), 0);
      expect(openingAndIn - totalOut).toBe(48);
    });
  });
});

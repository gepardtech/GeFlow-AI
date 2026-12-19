import { describe, it, expect } from "vitest";
import {
  computeStockoutPredictions,
  getUrgentStockoutPredictions,
} from "./stockPrediction";

describe("computeStockoutPredictions", () => {
  const fixedNow = new Date("2026-12-19T12:00:00Z").getTime();

  it("predicts exact run-out days from POS sales velocity and sorts urgent items", () => {
    const products = [
      { id: "p1", name: "Paracetamol 500mg", stock_units: 9, min_stock_alert: 10 },
      { id: "p2", name: "Vitamin C Pack", stock_units: 20, min_stock_alert: 10 },
      { id: "p3", name: "Slow Item", stock_units: 100, min_stock_alert: 5 },
      { id: "p4", name: "Empty Item", stock_units: 0, min_stock_alert: 10 },
    ];

    const saleItems = [
      {
        product_id: "p1",
        product_name: "Paracetamol 500mg",
        quantity: 30,
        created_at: new Date(fixedNow - 10 * 86_400_000).toISOString(),
      },
      {
        product_id: "p2",
        product_name: "Vitamin C Pack",
        quantity: 30,
        created_at: new Date(fixedNow - 10 * 86_400_000).toISOString(),
      },
    ];

    const map = computeStockoutPredictions(products, saleItems, {
      now: fixedNow,
      lookbackDays: 30,
      targetCoverDays: 14,
    });

    // windowDays = 10 (clamped >= 7 and <= 30), velocity = 3/day
    expect(map.p1.dailyVelocity).toBe(3);
    expect(map.p1.daysUntilStockout).toBe(3);
    expect(map.p1.urgency).toBe("critical");
    expect(map.p1.label).toBe("Runs out in ~3d");
    expect(map.p1.recommendedReorderQty).toBe(33);

    // 20 / 3 = 6 days
    expect(map.p2.daysUntilStockout).toBe(6);
    expect(map.p2.urgency).toBe("warning");
    expect(map.p2.label).toBe("Runs out in ~6d");

    // No recent sales
    expect(map.p3.daysUntilStockout).toBeNull();
    expect(map.p3.urgency).toBe("healthy");

    // Out of stock
    expect(map.p4.urgency).toBe("out");

    const urgent = getUrgentStockoutPredictions(map, 7);
    expect(urgent.map((u) => u.productId)).toEqual(["p1", "p2"]);
  });
});

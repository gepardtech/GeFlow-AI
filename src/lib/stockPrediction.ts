export type StockoutUrgency = "out" | "critical" | "warning" | "watch" | "healthy";

export interface StockPredictionProduct {
  id: string;
  name: string;
  stock_units: number;
  min_stock_alert?: number | null;
  category_id?: string | null;
}

export interface StockPredictionSaleItem {
  product_id?: string | null;
  product_name?: string | null;
  quantity: number | string;
  created_at?: string | null;
}

export interface StockoutPrediction {
  productId: string;
  productName: string;
  currentStock: number;
  unitsSoldInWindow: number;
  windowDays: number;
  dailyVelocity: number;
  daysUntilStockout: number | null;
  urgency: StockoutUrgency;
  recommendedReorderQty: number;
  label: string;
  detail: string;
}

export interface ComputePredictionsOptions {
  lookbackDays?: number;
  targetCoverDays?: number;
  now?: number;
}

const MS_PER_DAY = 86_400_000;

export function computeStockoutPredictions(
  products: StockPredictionProduct[],
  saleItems: StockPredictionSaleItem[],
  options: ComputePredictionsOptions = {}
): Record<string, StockoutPrediction> {
  const lookbackDays = Math.max(7, options.lookbackDays ?? 30);
  const targetCoverDays = Math.max(7, options.targetCoverDays ?? 14);
  const now = options.now ?? Date.now();
  const cutoffMs = now - lookbackDays * MS_PER_DAY;

  const byId: Record<string, number> = {};
  const byName: Record<string, number> = {};
  let earliestSaleMs = now;
  let validSaleCount = 0;

  for (const item of saleItems) {
    const qty = Number(item?.quantity);
    if (!Number.isFinite(qty) || qty <= 0) continue;

    if (item.created_at) {
      const ts = new Date(item.created_at).getTime();
      if (Number.isFinite(ts)) {
        if (ts < cutoffMs) continue;
        if (ts < earliestSaleMs) earliestSaleMs = ts;
      }
    }

    validSaleCount += 1;
    if (item.product_id) {
      byId[item.product_id] = (byId[item.product_id] || 0) + qty;
    }
    const cleanName = typeof item.product_name === "string" ? item.product_name.trim().toLowerCase() : "";
    if (cleanName) {
      byName[cleanName] = (byName[cleanName] || 0) + qty;
    }
  }

  const rawObservedDays =
    validSaleCount > 0 ? Math.ceil((now - earliestSaleMs) / MS_PER_DAY) : lookbackDays;
  const windowDays = Math.min(lookbackDays, Math.max(7, rawObservedDays));

  const result: Record<string, StockoutPrediction> = {};

  for (const p of products) {
    const currentStock = Math.max(0, Number(p.stock_units) || 0);
    const cleanName = (p.name || "").trim().toLowerCase();
    const unitsSold =
      byId[p.id] !== undefined ? byId[p.id] : cleanName ? byName[cleanName] || 0 : 0;

    if (currentStock <= 0) {
      const dailyVelocity = unitsSold > 0 ? Number((unitsSold / windowDays).toFixed(2)) : 0;
      const recommendedReorderQty =
        dailyVelocity > 0
          ? Math.max(1, Math.ceil(dailyVelocity * targetCoverDays))
          : Math.max(1, Number(p.min_stock_alert) || 10);

      result[p.id] = {
        productId: p.id,
        productName: p.name,
        currentStock: 0,
        unitsSoldInWindow: unitsSold,
        windowDays,
        dailyVelocity,
        daysUntilStockout: 0,
        urgency: "out",
        recommendedReorderQty,
        label: "Out of stock",
        detail:
          dailyVelocity > 0
            ? `Sells ~${formatRate(dailyVelocity)}/day. Suggested reorder: ${recommendedReorderQty}.`
            : "Zero units on hand.",
      };
      continue;
    }

    if (unitsSold <= 0) {
      result[p.id] = {
        productId: p.id,
        productName: p.name,
        currentStock,
        unitsSoldInWindow: 0,
        windowDays,
        dailyVelocity: 0,
        daysUntilStockout: null,
        urgency: "healthy",
        recommendedReorderQty: 0,
        label: "No recent sales",
        detail: `No sales recorded in the last ${windowDays} days.`,
      };
      continue;
    }

    const rawDaily = unitsSold / windowDays;
    const dailyVelocity = Number(rawDaily.toFixed(2));
    const daysUntilStockout = Math.max(0, Math.floor(currentStock / rawDaily));
    const recommendedReorderQty = Math.max(
      0,
      Math.ceil(rawDaily * targetCoverDays - currentStock)
    );

    let urgency: StockoutUrgency = "healthy";
    if (daysUntilStockout <= 3) urgency = "critical";
    else if (daysUntilStockout <= 7) urgency = "warning";
    else if (daysUntilStockout <= 14) urgency = "watch";

    const label =
      daysUntilStockout === 0
        ? "Runs out today"
        : daysUntilStockout === 1
        ? "Runs out tomorrow"
        : `Runs out in ~${daysUntilStockout}d`;

    result[p.id] = {
      productId: p.id,
      productName: p.name,
      currentStock,
      unitsSoldInWindow: unitsSold,
      windowDays,
      dailyVelocity,
      daysUntilStockout,
      urgency,
      recommendedReorderQty,
      label,
      detail: `~${formatRate(rawDaily)}/day over ${windowDays}d${
        recommendedReorderQty > 0 ? ` • Reorder ~${recommendedReorderQty}` : ""
      }`,
    };
  }

  return result;
}

export function getUrgentStockoutPredictions(
  predictions: Record<string, StockoutPrediction>,
  maxDays = 7
): StockoutPrediction[] {
  return Object.values(predictions)
    .filter(
      (pr) =>
        pr.daysUntilStockout !== null &&
        pr.daysUntilStockout >= 0 &&
        pr.daysUntilStockout <= maxDays &&
        pr.unitsSoldInWindow > 0 &&
        pr.urgency !== "out"
    )
    .sort((a, b) => (a.daysUntilStockout ?? 999) - (b.daysUntilStockout ?? 999) || b.dailyVelocity - a.dailyVelocity);
}

function formatRate(rate: number): string {
  if (rate >= 10) return Math.round(rate).toString();
  if (rate >= 1) return rate.toFixed(1).replace(/\.0$/, "");
  return rate.toFixed(2).replace(/0$/, "");
}

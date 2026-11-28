/**
 * GeFlow AI — Conversational & Analytical Intelligence Service
 *
 * Solves two core defects:
 * 1. Responds strictly in the user's requested or detected language
 *    (Punjabi Gurmukhi/Shahmukhi/Roman Punjabi, Urdulish, Hindilish, Farsi, Arabic, Urdu, Hindi, French, Spanish, German, English).
 * 2. Answers the user's exact question dynamically using live businessId-scoped store data,
 *    timeframe filtering, and Analyst vs Knowledge mode reasoning—eliminating repetitive canned replies.
 */

import { GoogleGenAI } from "@google/genai";
import { businessDataSyncService } from "../team/businessDataSyncService";
import {
  classifyConversationalIntent,
  ConversationMessage,
  ConversationalIntent,
  detectConversationalLanguage,
  extractRequestedTimeframe,
  LanguageResolutionResult,
  TimeframeWindow,
} from "./languageDetector";

export interface LiveStoreSnapshot {
  businessId: string;
  businessName: string;
  currency: string;
  taxRate: number;
  stockAlertLimit: number;
  timeframe: TimeframeWindow;
  timeframeLabel: string;
  sales: {
    revenue: number;
    profit: number;
    marginPercent: number;
    transactions: number;
    averageOrderValue: number;
    discountsGiven: number;
    taxCollected: number;
    previousPeriodRevenue: number;
    revenueChangePercent: number | null;
    paymentBreakdown: Record<string, { count: number; total: number }>;
    udharSalesCount: number;
    udharTotalAmount: number;
  };
  inventory: {
    activeProducts: number;
    totalUnitsInStock: number;
    costValuation: number;
    retailValuation: number;
    lowStockCount: number;
    outOfStockCount: number;
    lowStockItems: Array<{ name: string; stock: number; minAlert: number; uom: string }>;
    outOfStockItems: Array<{ name: string; uom: string }>;
  };
  topSellingItems: Array<{ name: string; qty: number; revenue: number; profit: number }>;
  slowMovingItems: Array<{ name: string; stock: number; soldQty: number; retailPrice: number }>;
  purchases: {
    count: number;
    totalCost: number;
    topSuppliers: string[];
  };
  returns: {
    count: number;
    totalRefund: number;
    topReasons: string[];
  };
  catalogItems: Array<{
    name: string;
    retailPrice: number;
    purchaseCost: number;
    stock: number;
    minAlert: number;
    uom: string;
    marginPercent: number;
    status: string;
  }>;
}

export interface ContextualReplyParams {
  businessId: string;
  businessName?: string;
  agentId: string;
  agentName: string;
  categoryName?: string;
  query: string;
  mode?: "analyst" | "knowledge";
  language?: string;
  timeframe?: TimeframeWindow;
  dateRange?: { from?: string; to?: string };
  conversationHistory?: ConversationMessage[];
  structuredData?: Record<string, any>;
}

export interface ContextualReplyResult {
  reply: string;
  targetLanguage: string;
  intent: ConversationalIntent;
  timeframe: TimeframeWindow;
  usedLlm: boolean;
  snapshot: LiveStoreSnapshot;
}

let lazyGemini: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI | null {
  if (process.env.VITEST || process.env.NODE_ENV === "test") {
    return null;
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || !apiKey.startsWith("AIza")) {
    return null;
  }
  if (!lazyGemini) {
    lazyGemini = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "GeFlow-Server/1.0 (Gepard Techs)" } },
    });
  }
  return lazyGemini;
}

function currencySymbolFor(code: string): string {
  const c = (code || "USD").toUpperCase();
  const map: Record<string, string> = {
    USD: "$",
    PKR: "Rs ",
    INR: "₹",
    EUR: "€",
    GBP: "£",
    AED: "AED ",
    SAR: "SAR ",
    IRR: "IRR ",
    CAD: "CA$",
    AUD: "A$",
  };
  return map[c] || `${c} `;
}

function fmtMoney(amount: number, currency: string): string {
  const sym = currencySymbolFor(currency);
  const val = Number.isFinite(amount) ? amount : 0;
  return `${sym}${val.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function resolveTimeBounds(
  timeframe: TimeframeWindow,
  dateRange?: { from?: string; to?: string }
): {
  startMs: number;
  endMs: number;
  prevStartMs: number;
  prevEndMs: number;
  label: string;
} {
  if (dateRange?.from || dateRange?.to) {
    const startMs = dateRange.from ? new Date(dateRange.from).getTime() : 0;
    const endMs = dateRange.to ? new Date(dateRange.to).getTime() : Date.now();
    const span = Math.max(86_400_000, endMs - startMs);
    return {
      startMs,
      endMs,
      prevStartMs: Math.max(0, startMs - span),
      prevEndMs: startMs,
      label: `${dateRange.from || "start"} to ${dateRange.to || "now"}`,
    };
  }

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 86_400_000;

  switch (timeframe) {
    case "today":
      return {
        startMs: startOfToday,
        endMs: Date.now() + 60_000,
        prevStartMs: startOfToday - dayMs,
        prevEndMs: startOfToday,
        label: "Today",
      };
    case "yesterday":
      return {
        startMs: startOfToday - dayMs,
        endMs: startOfToday,
        prevStartMs: startOfToday - 2 * dayMs,
        prevEndMs: startOfToday - dayMs,
        label: "Yesterday",
      };
    case "this_week": {
      const start = startOfToday - 6 * dayMs;
      return {
        startMs: start,
        endMs: Date.now() + 60_000,
        prevStartMs: start - 7 * dayMs,
        prevEndMs: start,
        label: "Last 7 Days",
      };
    }
    case "last_month": {
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime();
      const end = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
      const prevStart = new Date(now.getFullYear(), now.getMonth() - 2, 1).getTime();
      return {
        startMs: start,
        endMs: end,
        prevStartMs: prevStart,
        prevEndMs: start,
        label: "Last Month",
      };
    }
    case "all_time":
      return {
        startMs: 0,
        endMs: Date.now() + 60_000,
        prevStartMs: 0,
        prevEndMs: 0,
        label: "All Time",
      };
    case "this_month":
    default: {
      const start = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
      const prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime();
      return {
        startMs: start,
        endMs: Date.now() + 60_000,
        prevStartMs: prevStart,
        prevEndMs: start,
        label: "This Month",
      };
    }
  }
}

export function buildLiveStoreSnapshot(
  businessId: string,
  timeframe: TimeframeWindow = "this_month",
  dateRange?: { from?: string; to?: string },
  fallbackBusinessName?: string
): LiveStoreSnapshot {
  const unit = businessDataSyncService.getOrCreateBusinessUnit(businessId);
  const data = businessDataSyncService.getBusinessData(businessId, "manager");
  const settings = businessDataSyncService.getSettings(businessId) || {};

  const currency = String(settings.currency || "USD").toUpperCase();
  const taxRate = Number(settings.tax_rate ?? settings.taxRate ?? 0);
  const stockAlertLimit = Number(settings.stock_alert_limit ?? settings.stockAlertLimit ?? 5);
  const businessName = fallbackBusinessName || unit.businessName || "Workspace Store";

  const bounds = resolveTimeBounds(timeframe, dateRange);

  const products = (data.products || []).filter((p) => !p.business_id || p.business_id === businessId);
  const allSales = (data.sales || []).filter(
    (s) =>
      (!s.business_id || s.business_id === businessId) &&
      String(s.status || "completed").toLowerCase() !== "void" &&
      String(s.status || "completed").toLowerCase() !== "cancelled"
  );
  const periodSales = allSales.filter((s) => {
    const t = new Date(s.created_at).getTime();
    return Number.isFinite(t) && t >= bounds.startMs && t <= bounds.endMs;
  });
  const prevSales =
    bounds.prevEndMs > bounds.prevStartMs
      ? allSales.filter((s) => {
          const t = new Date(s.created_at).getTime();
          return Number.isFinite(t) && t >= bounds.prevStartMs && t < bounds.prevEndMs;
        })
      : [];

  let revenue = 0;
  let profit = 0;
  let discountsGiven = 0;
  let taxCollected = 0;
  let udharSalesCount = 0;
  let udharTotalAmount = 0;
  const paymentBreakdown: Record<string, { count: number; total: number }> = {};

  const periodSaleIds = new Set<string>();
  for (const s of periodSales) {
    periodSaleIds.add(s.id);
    const total = Number(s.total) || 0;
    const prof = Number(s.profit) || 0;
    revenue += total;
    profit += prof;
    discountsGiven += Number(s.discount) || 0;
    taxCollected += (Number(s.tax) || 0) + (Number(s.secondary_tax) || 0);

    const pm = String(s.payment_method || "cash").toLowerCase();
    if (!paymentBreakdown[pm]) {
      paymentBreakdown[pm] = { count: 0, total: 0 };
    }
    paymentBreakdown[pm].count += 1;
    paymentBreakdown[pm].total += total;

    if (pm.includes("udhar") || pm.includes("credit")) {
      udharSalesCount += 1;
      udharTotalAmount += total;
    }
  }

  const prevRevenue = prevSales.reduce((sum, s) => sum + (Number(s.total) || 0), 0);
  const revenueChangePercent =
    prevRevenue > 0 ? Number((((revenue - prevRevenue) / prevRevenue) * 100).toFixed(1)) : null;

  // Sale items aggregation for period
  const saleItems = (data.sale_items || []).filter((si) => periodSaleIds.has(si.sale_id));
  const itemStats = new Map<string, { name: string; qty: number; revenue: number; profit: number }>();
  for (const si of saleItems) {
    const key = si.product_id || si.product_name;
    const existing = itemStats.get(key) || {
      name: si.product_name || "Unnamed Item",
      qty: 0,
      revenue: 0,
      profit: 0,
    };
    const qty = Number(si.quantity) || 0;
    const lineRev = qty * (Number(si.unit_price) || 0);
    const lineCost = qty * (Number(si.unit_cost) || 0);
    existing.qty += qty;
    existing.revenue += lineRev;
    existing.profit += lineRev - lineCost;
    itemStats.set(key, existing);
  }
  const topSellingItems = Array.from(itemStats.values())
    .sort((a, b) => b.revenue - a.revenue || b.qty - a.qty)
    .slice(0, 6);

  // Inventory metrics
  const activeProds = products.filter((p) => String(p.status || "active").toLowerCase() !== "archived");
  let totalUnitsInStock = 0;
  let costValuation = 0;
  let retailValuation = 0;
  const lowStockItems: Array<{ name: string; stock: number; minAlert: number; uom: string }> = [];
  const outOfStockItems: Array<{ name: string; uom: string }> = [];

  for (const p of activeProds) {
    const stock = Number(p.stock_units) || 0;
    const minAlert = Number(p.min_stock_alert ?? stockAlertLimit) || 5;
    const uom = p.uom || p.base_unit || "unit";
    totalUnitsInStock += stock;
    costValuation += Math.max(0, stock) * (Number(p.purchase_cost) || 0);
    retailValuation += Math.max(0, stock) * (Number(p.retail_price) || 0);

    if (stock <= 0) {
      outOfStockItems.push({ name: p.name, uom });
    } else if (stock <= minAlert) {
      lowStockItems.push({ name: p.name, stock, minAlert, uom });
    }
  }

  const soldByName = new Map<string, number>();
  for (const st of itemStats.values()) {
    soldByName.set(st.name.toLowerCase(), st.qty);
  }
  const slowMovingItems = activeProds
    .filter((p) => (Number(p.stock_units) || 0) > 0)
    .map((p) => ({
      name: p.name,
      stock: Number(p.stock_units) || 0,
      soldQty: soldByName.get(p.name.toLowerCase()) || 0,
      retailPrice: Number(p.retail_price) || 0,
    }))
    .sort((a, b) => a.soldQty - b.soldQty || b.stock - a.stock)
    .slice(0, 5);

  // Purchases
  const purchasesList = (data.purchases || []).filter((p: any) => !p.business_id || p.business_id === businessId);
  const periodPurchases = purchasesList.filter((p: any) => {
    const ts = p.created_at || p.purchase_date;
    if (!ts) return true;
    const t = new Date(ts).getTime();
    return Number.isFinite(t) ? t >= bounds.startMs && t <= bounds.endMs : true;
  });
  const totalPurchasesCost = periodPurchases.reduce(
    (sum: number, p: any) => sum + (Number(p.total_cost ?? p.total ?? 0) || 0),
    0
  );
  const suppliers = Array.from(
    new Set(
      periodPurchases
        .map((p: any) => String(p.supplier_name || p.supplier || "").trim())
        .filter(Boolean)
    )
  ).slice(0, 5);

  // Returns
  const returnsList = ((unit as any).returns || []).filter((r: any) => !r.business_id || r.business_id === businessId);
  const periodReturns = returnsList.filter((r: any) => {
    if (!r.created_at) return true;
    const t = new Date(r.created_at).getTime();
    return Number.isFinite(t) ? t >= bounds.startMs && t <= bounds.endMs : true;
  });
  const totalRefund = periodReturns.reduce((sum: number, r: any) => sum + (Number(r.total_refund) || 0), 0);
  const topReasons = Array.from(
    new Set(periodReturns.map((r: any) => String(r.reason || "").trim()).filter(Boolean))
  ).slice(0, 4);

  const aov = periodSales.length > 0 ? revenue / periodSales.length : 0;
  const marginPercent = revenue > 0 ? Number(((profit / revenue) * 100).toFixed(1)) : 0;

  return {
    businessId,
    businessName,
    currency,
    taxRate,
    stockAlertLimit,
    timeframe,
    timeframeLabel: bounds.label,
    sales: {
      revenue,
      profit,
      marginPercent,
      transactions: periodSales.length,
      averageOrderValue: aov,
      discountsGiven,
      taxCollected,
      previousPeriodRevenue: prevRevenue,
      revenueChangePercent,
      paymentBreakdown,
      udharSalesCount,
      udharTotalAmount,
    },
    inventory: {
      activeProducts: activeProds.length,
      totalUnitsInStock,
      costValuation,
      retailValuation,
      lowStockCount: lowStockItems.length,
      outOfStockCount: outOfStockItems.length,
      lowStockItems: lowStockItems.slice(0, 8),
      outOfStockItems: outOfStockItems.slice(0, 8),
    },
    topSellingItems,
    slowMovingItems,
    purchases: {
      count: periodPurchases.length,
      totalCost: totalPurchasesCost,
      topSuppliers: suppliers,
    },
    returns: {
      count: periodReturns.length,
      totalRefund,
      topReasons,
    },
    catalogItems: activeProds.slice(0, 40).map((p) => {
      const price = Number(p.retail_price) || 0;
      const cost = Number(p.purchase_cost) || 0;
      const stock = Number(p.stock_units) || 0;
      const minAlert = Number(p.min_stock_alert ?? stockAlertLimit) || 5;
      const marginPercent = price > 0 ? Number((((price - cost) / price) * 100).toFixed(1)) : 0;
      return {
        name: p.name,
        retailPrice: price,
        purchaseCost: cost,
        stock,
        minAlert,
        uom: p.uom || p.base_unit || "unit",
        marginPercent,
        status: stock <= 0 ? "out_of_stock" : stock <= minAlert ? "low_stock" : "in_stock",
      };
    }),
  };
}

function buildRecipeSnippet(lang: string, recipe: any, currency: string): string | null {
  if (!recipe || !recipe.product_name) return null;
  const m = (n: number) => fmtMoney(n, currency);
  const name = `${recipe.product_name}${recipe.variant_name ? ` (${recipe.variant_name})` : ""}`;
  const price = m(Number(recipe.selling_price || 0));
  const cost = m(Number(recipe.total_product_cost ?? recipe.total_recipe_cost ?? 0));
  const gp = m(Number(recipe.gross_profit || 0));
  const gm = Number(recipe.gross_margin_percent || 0);

  switch (lang) {
    case "punjabi":
      return `☕ **${name} — ਰੈਸਿਪੀ ਤੇ ਮੁਨਾਫ਼ਾ (Recipe Costing):**\n• **ਵੇਚਣ ਦੀ ਕੀਮਤ:** ${price}\n• **ਕੁੱਲ ਲਾਗਤ:** ${cost}\n• **ਕੱਚਾ ਮੁਨਾਫ਼ਾ (Gross Profit):** ${gp} (**${gm}%** ਮਾਰਜਿਨ)`;
    case "roman_punjabi":
      return `☕ **${name} da Recipe te Munafa Hisab:**\n• **Vechan di Qimat (Selling Price):** ${price}\n• **Kul Laagat (Recipe Cost):** ${cost}\n• **Kham Munafa (Gross Profit):** ${gp} (**${gm}%** Margin)\n*Note: Es ch kiraya, bijli te staff tankhwah shamil nahi hain.*`;
    case "persian":
      return `☕ **تحلیل هزینه و سود ${name}:**\n• **قیمت فروش:** ${price}\n• **هزینه مواد اولیه:** ${cost}\n• **سود ناخالص:** ${gp} (**${gm}%** حاشیه سود)`;
    case "arabic":
      return `☕ **تحليل تكلفة وربحية ${name}:**\n• **سعر البيع:** ${price}\n• **تكلفة المكونات:** ${cost}\n• **إجمالي الربح:** ${gp} (**${gm}%** هامش الربح)`;
    case "hinglish":
      return `☕ **${name} ka Recipe Cost aur Fayda:**\n• **Bechne ki Keemat:** ${price}\n• **Kul Kharch (Cost):** ${cost}\n• **Gross Munafa / Fayda:** ${gp} (**${gm}%** margin)`;
    case "hindi":
      return `☕ **${name} की रेसिपी लागत और मुनाफा:**\n• **बिक्री मूल्य:** ${price}\n• **कुल लागत:** ${cost}\n• **सकल मुनाफा (Gross Profit):** ${gp} (**${gm}%** मार्जिन)`;
    default:
      return null;
  }
}

export function findMatchedCatalogItems(
  query: string,
  catalogItems: LiveStoreSnapshot["catalogItems"]
): LiveStoreSnapshot["catalogItems"] {
  const qLower = String(query || "").toLowerCase();
  if (!qLower || !Array.isArray(catalogItems) || catalogItems.length === 0) return [];
  const matches: LiveStoreSnapshot["catalogItems"] = [];
  for (const item of catalogItems) {
    const nameLower = String(item.name || "").toLowerCase().trim();
    if (!nameLower || nameLower.length < 3) continue;
    if (qLower.includes(nameLower)) {
      matches.push(item);
      continue;
    }
    // Check significant individual tokens (>= 4 chars) from multi-word product names
    const tokens = nameLower.split(/\s+/).filter((t) => t.length >= 4 && !["cafe", "pack", "item", "unit"].includes(t));
    if (tokens.length > 0 && tokens.every((tok) => qLower.includes(tok))) {
      matches.push(item);
    }
  }
  return matches.slice(0, 4);
}

export function isFollowUpDrillDownQuery(query: string): boolean {
  const q = String(query || "").trim().toLowerCase();
  return /^(more|more details|tell me more|details|detail|explain|explain more|next|what else|aur|aur batao|aur details|aur dikhao|hor dasso|hor batao|tafseel|tafsil|بیشتر|تفصیل|مزید)(\?|!|\.)*$/i.test(
    q
  );
}

function formatPaymentBreakdownLine(
  breakdown: Record<string, { count: number; total: number }>,
  currency: string
): string {
  const entries = Object.entries(breakdown || {});
  if (entries.length === 0) return "None recorded";
  return entries
    .map(([method, stats]) => `${method.toUpperCase()}: ${fmtMoney(stats.total, currency)} (${stats.count})`)
    .join(" | ");
}

export function buildDeterministicMultilingualReply(params: {
  snapshot: LiveStoreSnapshot;
  intent: ConversationalIntent;
  langRes: LanguageResolutionResult;
  mode: "analyst" | "knowledge";
  agentName: string;
  query: string;
  structuredData?: Record<string, any>;
  conversationHistory?: ConversationMessage[];
}): string {
  const { snapshot: s, intent, langRes, mode, agentName, structuredData } = params;
  const lang = langRes.targetLanguage;
  const c = s.currency;
  const m = (n: number) => fmtMoney(n, c);

  // 1. Specific catalog item lookup if the user asked about named store product(s)
  const matchedProducts = findMatchedCatalogItems(params.query, s.catalogItems);
  if (
    matchedProducts.length > 0 &&
    intent !== "recipe_costing" &&
    mode !== "knowledge"
  ) {
    const rowsText = matchedProducts
      .map(
        (p) =>
          `• **${p.name}:** Price ${m(p.retailPrice)} | Cost ${m(p.purchaseCost)} | Margin **${p.marginPercent}%** | Stock: **${p.stock} ${p.uom}** (${p.status.replace(/_/g, " ")})`
      )
      .join("\n");
    if (lang === "punjabi" && langRes.scriptStyle === "gurmukhi") {
      return `🔎 **${s.businessName} — ਖ਼ਾਸ ਪ੍ਰੋਡਕਟ ਵੇਰਵਾ:**\n${rowsText}`;
    }
    if (lang === "punjabi") {
      return `🔎 **${s.businessName} — خاص چیز دی تفصیل:**\n${rowsText}`;
    }
    if (lang === "roman_punjabi") {
      return `🔎 **${s.businessName} — Khaas Product di Tafseel:**\n${rowsText}`;
    }
    if (lang === "persian") {
      return `🔎 **${s.businessName} — جزئیات محصول درخواستی:**\n${rowsText}`;
    }
    if (lang === "arabic") {
      return `🔎 **${s.businessName} — تفاصيل المنتج المطلوب:**\n${rowsText}`;
    }
    if (lang === "hinglish") {
      return `🔎 **${s.businessName} — Product Details:**\n${rowsText}`;
    }
    if (lang === "roman_urdu") {
      return `🔎 **${s.businessName} — Product ki Tafseel:**\n${rowsText}`;
    }
    if (lang === "urdu") {
      return `🔎 **${s.businessName} — پروڈکٹ کی تفصیل:**\n${rowsText}`;
    }
    if (lang === "hindi") {
      return `🔎 **${s.businessName} — उत्पाद विवरण:**\n${rowsText}`;
    }
    return `🔎 **${s.businessName} — Specific Product Analysis:**\n${rowsText}`;
  }

  // 2. Payment tender breakdown if user specifically asked about payment methods / cash vs card
  const paymentLine = formatPaymentBreakdownLine(s.sales.paymentBreakdown, c);
  if (intent === "payment_breakdown") {
    if (lang === "roman_punjabi") {
      return `💳 **${s.businessName} — Payment Tareeqay (${s.timeframeLabel}):**\n• **Kul Sale:** ${m(s.sales.revenue)} (${s.sales.transactions} bills)\n• **Hissa Barabar:** ${paymentLine}\n• **Udhar / Credit:** ${s.sales.udharSalesCount} bills (${m(s.sales.udharTotalAmount)})`;
    }
    if (lang === "punjabi") {
      return `💳 **${s.businessName} — ਭੁਗਤਾਨ / ادائیگی ਵੇਰਵਾ (${s.timeframeLabel}):**\n• **ਕੁੱਲ / کل:** ${m(s.sales.revenue)} (${s.sales.transactions})\n• **ਤਰੀਕੇ / تفصیل:** ${paymentLine}`;
    }
    if (lang === "persian") {
      return `💳 **${s.businessName} — تفکیک روش‌های پرداخت (${s.timeframeLabel}):**\n• **فروش کل:** ${m(s.sales.revenue)} (${s.sales.transactions} سفارش)\n• **روش‌ها:** ${paymentLine}`;
    }
    if (lang === "roman_urdu" || lang === "hinglish") {
      return `💳 **${s.businessName} — Payment Breakdown (${s.timeframeLabel}):**\n• **Kul Bikri:** ${m(s.sales.revenue)} (${s.sales.transactions} bills)\n• **Tarika-e-Adaigi:** ${paymentLine}\n• **Udhar/Credit:** ${s.sales.udharSalesCount} bills (${m(s.sales.udharTotalAmount)})`;
    }
    if (lang === "urdu" || lang === "arabic") {
      return `💳 **${s.businessName} — ادائیگی / الدفع (${s.timeframeLabel}):**\n• **کل رقم:** ${m(s.sales.revenue)} (${s.sales.transactions})\n• **تفصیل:** ${paymentLine}`;
    }
    if (lang === "hindi") {
      return `💳 **${s.businessName} — भुगतान विवरण (${s.timeframeLabel}):**\n• **कुल बिक्री:** ${m(s.sales.revenue)} (${s.sales.transactions} बिल)\n• **भुगतान के तरीके:** ${paymentLine}`;
    }
    return [
      `💳 **Payment Method Breakdown — ${s.businessName} (${s.timeframeLabel}):**`,
      `• **Total Collected:** ${m(s.sales.revenue)} across ${s.sales.transactions} orders`,
      `• **By Tender:** ${paymentLine}`,
      `• **Credit / Udhar Exposure:** ${s.sales.udharSalesCount} orders (${m(s.sales.udharTotalAmount)})`,
    ].join("\n");
  }

  // 3. Follow-up drill-down: surface deeper metrics instead of repeating overview
  if (isFollowUpDrillDownQuery(params.query)) {
    const slowSummary =
      s.slowMovingItems.length > 0
        ? s.slowMovingItems.slice(0, 3).map((x) => `${x.name} (${x.stock} units)`).join(", ")
        : "None";
    const suppSummary =
      s.purchases.topSuppliers.length > 0 ? s.purchases.topSuppliers.join(", ") : "None logged";
    if (lang === "roman_punjabi") {
      return `🔍 **Hor Tafseel (${s.businessName} — ${s.timeframeLabel}):**\n• **Payment Hisab:** ${paymentLine}\n• **Purchases (${s.purchases.count}):** ${m(s.purchases.totalCost)} (${suppSummary})\n• **Wapsi / Refunds:** ${s.returns.count} (${m(s.returns.totalRefund)})\n• **Holi Vikan Wale Items:** ${slowSummary}`;
    }
    if (lang === "persian") {
      return `🔍 **جزئیات بیشتر (${s.businessName} — ${s.timeframeLabel}):**\n• **روش‌های پرداخت:** ${paymentLine}\n• **خریدها (${s.purchases.count}):** ${m(s.purchases.totalCost)} (${suppSummary})\n• **مرجوعی:** ${s.returns.count} (${m(s.returns.totalRefund)})\n• **اقلام کم‌گردش:** ${slowSummary}`;
    }
    if (lang === "roman_urdu" || lang === "hinglish") {
      return `🔍 **Mazeed Tafseel (${s.businessName} — ${s.timeframeLabel}):**\n• **Payment Breakdown:** ${paymentLine}\n• **Kharidari (${s.purchases.count}):** ${m(s.purchases.totalCost)} (${suppSummary})\n• **Returns (${s.returns.count}):** ${m(s.returns.totalRefund)}\n• **Slow Items:** ${slowSummary}`;
    }
    return [
      `🔍 **Extended Store Drill-Down — ${s.businessName} (${s.timeframeLabel}):**`,
      `• **Payment Tenders:** ${paymentLine}`,
      `• **Purchases & Suppliers:** ${s.purchases.count} entries totaling ${m(s.purchases.totalCost)} (Suppliers: ${suppSummary})`,
      `• **Returns & Tax:** ${s.returns.count} returns (${m(s.returns.totalRefund)}) | Tax collected: ${m(s.sales.taxCollected)}`,
      `• **Slow-Moving Inventory:** ${slowSummary}`,
    ].join("\n");
  }

  // If caller asked recipe question in a newly supported language, surface verified recipe calculations
  if (intent === "recipe_costing" && structuredData?.recipe_analysis) {
    const rec = buildRecipeSnippet(lang, structuredData.recipe_analysis, c);
    if (rec) return rec;
  }

  const lowList =
    s.inventory.lowStockItems.length > 0
      ? s.inventory.lowStockItems.map((i) => `${i.name} (${i.stock} ${i.uom})`).join(", ")
      : "";
  const oosList =
    s.inventory.outOfStockItems.length > 0
      ? s.inventory.outOfStockItems.map((i) => i.name).join(", ")
      : "";
  const topSeller = s.topSellingItems[0]
    ? `${s.topSellingItems[0].name} (${s.topSellingItems[0].qty} / ${m(s.topSellingItems[0].revenue)})`
    : null;
  const topList = s.topSellingItems
    .slice(0, 4)
    .map((t, idx) => `${idx + 1}. ${t.name}: ${t.qty} units (${m(t.revenue)})`)
    .join(" | ");

  const tf = s.timeframeLabel;
  const hasSales = s.sales.transactions > 0;
  const trendNote =
    s.sales.revenueChangePercent !== null
      ? `${s.sales.revenueChangePercent >= 0 ? "+" : ""}${s.sales.revenueChangePercent}% vs previous period (${m(s.sales.previousPeriodRevenue)})`
      : null;

  // =========================================================================
  // 1. PUNJABI (Gurmukhi if user used Gurmukhi, otherwise Shahmukhi Punjabi)
  // =========================================================================
  if (lang === "punjabi") {
    const isGurmukhi = langRes.scriptStyle === "gurmukhi";
    if (isGurmukhi) {
      switch (intent) {
        case "sales_overview":
          return [
            `📊 **${s.businessName} — ਵਿਕਰੀ ਰਿਪੋਰਟ (${tf}):**`,
            `• **ਕੁੱਲ ਵਿਕਰੀ (Sales):** ${m(s.sales.revenue)} (**${s.sales.transactions}** ਆਰਡਰ)`,
            `• **ਮੁਨਾਫ਼ਾ (Profit):** ${m(s.sales.profit)} (**${s.sales.marginPercent}%** ਮਾਰਜਿਨ)`,
            `• **ਔਸਤ ਬਿੱਲ (AOV):** ${m(s.sales.averageOrderValue)}`,
            topSeller ? `• **ਸਭ ਤੋਂ ਵੱਧ ਵਿਕਣ ਵਾਲੀ ਆਈਟਮ:** ${topSeller}` : `• *ਇਸ ਸਮੇਂ ਕੋਈ ਵਿਕਰੀ ਦਰਜ ਨਹੀਂ ਹੋਈ।*`,
          ].join("\n");
        case "profit_margin":
          return [
            `💰 **${s.businessName} — ਮੁਨਾਫ਼ਾ ਤੇ ਮਾਰਜਿਨ (${tf}):**`,
            `• **ਸ਼ੁੱਧ/ਦਰਜ ਮੁਨਾਫ਼ਾ:** ${m(s.sales.profit)} (ਕੁੱਲ ਵਿਕਰੀ ${m(s.sales.revenue)} 'ਤੇ)`,
            `• **ਮੁਨਾਫ਼ਾ ਮਾਰਜਿਨ:** **${s.sales.marginPercent}%**`,
            `• **ਦਿੱਤੀ ਗਈ ਛੋਟ (Discount):** ${m(s.sales.discountsGiven)} | **ਵਾਪਸੀ (Returns):** ${m(s.returns.totalRefund)}`,
            trendNote ? `• **ਤੁਲਨਾ:** ${trendNote}` : `• ਹੋਰ ਵੇਰਵਿਆਂ ਲਈ ਕਿਸੇ ਖ਼ਾਸ ਪ੍ਰੋਡਕਟ ਦਾ ਨਾਮ ਪੁੱਛੋ।`,
          ].join("\n");
        case "inventory_stock":
          return [
            `📦 **${s.businessName} — ਸਟਾਕ ਤੇ ਇਨਵੈਂਟਰੀ ਸਥਿਤੀ:**`,
            `• **ਕੁੱਲ ਪ੍ਰੋਡਕਟ:** ${s.inventory.activeProducts} (${s.inventory.totalUnitsInStock} ਯੂਨਿਟ ਮੌਜੂਦ)`,
            `• **ਘੱਟ ਸਟਾਕ (Low Stock):** ${s.inventory.lowStockCount} ${lowList ? `— ${lowList}` : ""}`,
            `• **ਖ਼ਤਮ ਸਟਾਕ (Out of Stock):** ${s.inventory.outOfStockCount} ${oosList ? `— ${oosList}` : ""}`,
            `• **ਸਟਾਕ ਦੀ ਕੀਮਤ:** ਲਾਗਤ ${m(s.inventory.costValuation)} | ਵਿਕਰੀ ਮੁੱਲ ${m(s.inventory.retailValuation)}`,
          ].join("\n");
        case "growth_strategy":
          return [
            `🚀 **${s.businessName} — ਵਿਕਰੀ ਵਧਾਉਣ ਦੇ ਖ਼ਾਸ ਤਰੀਕੇ:**`,
            topSeller
              ? `• **ਸਭ ਤੋਂ ਵੱਧ ਵਿਕਣ ਵਾਲੀ ਆਈਟਮ (${topSeller})** ਦੇ ਨਾਲ ਕੌਂਬੋ ਜਾਂ ਐਡ-ਆਨ ਪੇਸ਼ ਕਰੋ।`
              : `• POS ਵਿੱਚ ਤੇਜ਼ ਚੱਲਣ ਵਾਲੇ ਪ੍ਰੋਡਕਟਸ ਦੇ ਕੌਂਬੋ ਪੈਕ ਬਣਾਓ।`,
            s.inventory.outOfStockCount > 0
              ? `• **ਖ਼ਤਮ ਸਟਾਕ ਪੂਰਾ ਕਰੋ:** ${oosList} ਜਲਦੀ ਰੀ-ਸਟਾਕ ਕਰੋ ਤਾਂ ਜੋ ਗਾਹਕ ਖਾਲੀ ਨਾ ਜਾਣ।`
              : `• **ਔਸਤ ਬਿੱਲ (AOV: ${m(s.sales.averageOrderValue)})** ਵਧਾਉਣ ਲਈ ਚੈੱਕਆਉਟ ਅਪ-ਸੈੱਲ ਵਰਤੋ।`,
            s.slowMovingItems.length > 0
              ? `• **ਹੌਲੀ ਵਿਕਣ ਵਾਲਾ ਸਟਾਕ:** ${s.slowMovingItems.slice(0, 2).map((x) => x.name).join(", ")} 'ਤੇ ਛੋਟੀ ਛੋਟ ਦਿਓ।`
              : `• ਗਾਹਕਾਂ ਨੂੰ ਦੁਬਾਰਾ ਬੁਲਾਉਣ ਲਈ ਵਫ਼ਾਦਾਰੀ ਡਿਸਕਾਊਂਟ ਚਲਾਓ।`,
          ].join("\n");
        case "pos_workflow":
        case "receipt_tax":
          return [
            `🧾 **GeFlow POS ਤੇ ਸਟੋਰ ਨਿਯਮ (${s.businessName}):**`,
            `• **ਮੌਜੂਦਾ ਕਰੰਸੀ ਤੇ ਟੈਕਸ:** ${c} | **${s.taxRate}%** ਟੈਕਸ | ਸਟਾਕ ਅਲਰਟ ਸੀਮਾ: **${s.stockAlertLimit}**`,
            `• POS ਬਿੱਲ 'ਤੇ ਤੁਸੀਂ ਮਾਤਰਾ (Quantity) ਸਿੱਧੇ ਨੰਬਰ ਟਾਈਪ ਕਰਕੇ ਜਾਂ +/- ਨਾਲ ਬਦਲ ਸਕਦੇ ਹੋ।`,
            `• Settings > Stock Alerts ਵਿੱਚ ਜ਼ੀਰੋ ਸਟਾਕ ਤੁਰੰਤ ਅਲਾਰਮ ਅਤੇ ਬੈੱਲ ਰਿੰਗਟੋਨ ਚਾਲੂ ਕੀਤੀ ਜਾ ਸਕਦੀ ਹੈ।`,
          ].join("\n");
        default:
          return [
            `⚡ **${s.businessName} (${agentName}) — ਤੁਹਾਡੇ ਸਵਾਲ ਦਾ ਜਵਾਬ (${tf}):**`,
            `• **ਵਿਕਰੀ:** ${m(s.sales.revenue)} (${s.sales.transactions} ਆਰਡਰ) | **ਮੁਨਾਫ਼ਾ:** ${m(s.sales.profit)} (${s.sales.marginPercent}%)`,
            `• **ਸਟਾਕ:** ${s.inventory.activeProducts} ਆਈਟਮਾਂ | ਘੱਟ ਸਟਾਕ: ${s.inventory.lowStockCount} | ਖ਼ਤਮ: ${s.inventory.outOfStockCount}`,
            topSeller ? `• **ਟਾਪ ਸੇਲਰ:** ${topSeller}` : `• ਖ਼ਾਸ ਪ੍ਰੋਡਕਟ, ਖ਼ਰੀਦਦਾਰੀ, ਵਾਪਸੀ ਜਾਂ ਮੁਨਾਫ਼ੇ ਬਾਰੇ ਪੁੱਛੋ।`,
          ].join("\n");
      }
    } else {
      // Shahmukhi Punjabi
      switch (intent) {
        case "sales_overview":
          return [
            `📊 **${s.businessName} — فروخت (Sale) دا حال (${tf}):**`,
            `• **کل سیل:** ${m(s.sales.revenue)} (**${s.sales.transactions}** آرڈرز)`,
            `• **منافع:** ${m(s.sales.profit)} (**${s.sales.marginPercent}%** مارجن)`,
            `• **اوسط بل:** ${m(s.sales.averageOrderValue)}`,
            topSeller ? `• **سب توں ودھ وکّن والی چیز:** ${topSeller}` : `• *ایس ویلے کوئی سیل ریکارڈ نئیں ہوئی۔*`,
          ].join("\n");
        case "profit_margin":
          return [
            `💰 **${s.businessName} — منافع تے مارجن دا حساب (${tf}):**`,
            `• **کل منافع:** ${m(s.sales.profit)} (سیل ${m(s.sales.revenue)} تے)`,
            `• **منافع مارجن:** **${s.sales.marginPercent}%**`,
            `• **ڈسکاؤنٹ:** ${m(s.sales.discountsGiven)} | **واپسی:** ${m(s.returns.totalRefund)}`,
            trendNote ? `• **موازنہ:** ${trendNote}` : `• کسے خاص چیز دی لاگت یا منافع پچھن لئی اس دا ناں دسو۔`,
          ].join("\n");
        case "inventory_stock":
          return [
            `📦 **${s.businessName} — سٹاک دا حال:**`,
            `• **کل چیزاں:** ${s.inventory.activeProducts} (${s.inventory.totalUnitsInStock} یونٹ)`,
            `• **تھوڑا سٹاک (Low Stock):** ${s.inventory.lowStockCount}${lowList ? ` — ${lowList}` : ""}`,
            `• **مُک گیا سٹاک (Out of Stock):** ${s.inventory.outOfStockCount}${oosList ? ` — ${oosList}` : ""}`,
            `• **مال دی قیمت:** لاگت ${m(s.inventory.costValuation)} | ویچن قیمت ${m(s.inventory.retailValuation)}`,
          ].join("\n");
        case "top_products":
          return [
            `🏆 **${s.businessName} — ودھ تے گھٹ وکّن والیاں چیزاں (${tf}):**`,
            topList ? `• **ٹاپ آئٹمز:** ${topList}` : `• *ایس muddat لئی آئٹم سیل ریکارڈ نئیں لبھیا۔*`,
            s.slowMovingItems.length > 0
              ? `• **ہولی وکّن والے:** ${s.slowMovingItems.slice(0, 3).map((x) => `${x.name} (${x.stock})`).join("، ")}`
              : "",
          ]
            .filter(Boolean)
            .join("\n");
        case "growth_strategy":
          return [
            `🚀 **${s.businessName} دی سیل تے منافع ودھاون دے طریقے:**`,
            topSeller
              ? `• **کومبو آفر بناؤ:** ${topSeller} نال ہور چیزاں جوڑ کے بل دی قیمت (${m(s.sales.averageOrderValue)}) ودھاؤ۔`
              : `• **کومبو پیکج:** ودھ وکّن والیاں چیزاں تے رعایت دیو۔`,
            s.inventory.outOfStockCount > 0
              ? `• **مُکیا مال منگواؤ:** ${oosList} فوری ری اسٹاک کرو۔`
              : `• **سٹاک الرٹ:** گھٹ سٹاک دی حد (${s.stockAlertLimit}) تے گھنٹی آن رکھو۔`,
          ].join("\n");
        case "purchases_suppliers":
          return [
            `🚚 **${s.businessName} — خریداری تے سپلائرز (${tf}):**`,
            `• **کل خریداری:** ${s.purchases.count} | **کل لاگت:** ${m(s.purchases.totalCost)}`,
            s.purchases.topSuppliers.length > 0 ? `• **سپلائرز:** ${s.purchases.topSuppliers.join("، ")}` : "",
          ]
            .filter(Boolean)
            .join("\n");
        case "returns_refunds":
          return [
            `↩️ **${s.businessName} — واپسی تے ریفنڈ (${tf}):**`,
            `• **کل واپسی:** ${s.returns.count} | **واپس کیتی رقم:** ${m(s.returns.totalRefund)}`,
            s.returns.topReasons.length > 0 ? `• **وجوہات:** ${s.returns.topReasons.join("، ")}` : "",
          ]
            .filter(Boolean)
            .join("\n");
        case "pos_workflow":
        case "receipt_tax":
          return [
            `🧾 **GeFlow POS تے سٹور اصول (${s.businessName}):**`,
            `• **سیٹنگز:** کرنسی **${c}** | ٹیکس **${s.taxRate}%** | سٹاک الرٹ **${s.stockAlertLimit}**`,
            `• POS کارٹ وچ تسی مقدار سدھا نمبر لکھ کے وی بدل سکدے او۔`,
          ].join("\n");
        default:
          return [
            `⚡ **${s.businessName} (${agentName}) — تہاڈے سوال دا جواب (${tf}):**`,
            `• **فروخت:** ${m(s.sales.revenue)} (${s.sales.transactions} آرڈر) | **منافع:** ${m(s.sales.profit)} (${s.sales.marginPercent}%)`,
            `• **سٹاک:** ${s.inventory.activeProducts} چیزاں | گھٹ سٹاک: ${s.inventory.lowStockCount} | مُک گیا: ${s.inventory.outOfStockCount}`,
            topSeller ? `• **ودھ وکّن والی چیز:** ${topSeller}` : `• تسی سیل، منافع، سٹاک یا خریداری بارے کجھ وی پچھ سکدے او۔`,
          ].join("\n");
      }
    }
  }

  // =========================================================================
  // 2. ROMAN PUNJABI (Punjabi in Latin Script)
  // =========================================================================
  if (lang === "roman_punjabi") {
    switch (intent) {
      case "sales_overview":
        return [
          `📊 **${s.businessName} di Sale Report (${tf}):**`,
          `• **Kul Sale (Revenue):** ${m(s.sales.revenue)} (**${s.sales.transactions}** orders)`,
          `• **Munafa (Profit):** ${m(s.sales.profit)} (**${s.sales.marginPercent}%** margin)`,
          `• **Ausat Bill (AOV):** ${m(s.sales.averageOrderValue)}`,
          topSeller
            ? `• **Sab ton wadh vikan wali cheez:** ${topSeller}`
            : `• *Es muddat vich koi mukammal sale record nahi hoi.*`,
          trendNote ? `• **Pichle muddat naal fark:** ${trendNote}` : "",
        ]
          .filter(Boolean)
          .join("\n");
      case "profit_margin":
        return [
          `💰 **${s.businessName} da Munafa te Margin (${tf}):**`,
          `• **Kul Munafa:** ${m(s.sales.profit)} (Kul sale ${m(s.sales.revenue)} te)`,
          `• **Margin:** **${s.sales.marginPercent}%** | **Discount ditta:** ${m(s.sales.discountsGiven)}`,
          `• **Wapsi (Returns):** ${s.returns.count} (${m(s.returns.totalRefund)})`,
          `• **Purchase Kharch:** ${m(s.purchases.totalCost)} (${s.purchases.count} khareedariyan)`,
        ].join("\n");
      case "inventory_stock":
        return [
          `📦 **${s.businessName} da Stock Jaiza:**`,
          `• **Active Items:** ${s.inventory.activeProducts} (${s.inventory.totalUnitsInStock} units maujood)`,
          `• **Ghat Stock (Low Stock):** ${s.inventory.lowStockCount}${lowList ? ` — ${lowList}` : ""}`,
          `• **Khatam Stock (Out of Stock):** ${s.inventory.outOfStockCount}${oosList ? ` — ${oosList}` : ""}`,
          `• **Stock di Qimat:** Khareed ${m(s.inventory.costValuation)} | Vechan ${m(s.inventory.retailValuation)}`,
        ].join("\n");
      case "top_products":
        return [
          `🏆 **${s.businessName} — Sab ton Wadh & Ghat Vikan Wale Items (${tf}):**`,
          topList ? `• **Top Sellers:** ${topList}` : `• *Es muddat vich koi item sale data nahi milya.*`,
          s.slowMovingItems.length > 0
            ? `• **Holi Vikan Wale Items:** ${s.slowMovingItems.slice(0, 3).map((x) => `${x.name} (${x.stock} bache)`).join(", ")}`
            : "",
        ]
          .filter(Boolean)
          .join("\n");
      case "growth_strategy":
        return [
          `🚀 **${s.businessName} di Sale Vadhawan de Asaan Tareeqe:**`,
          topSeller
            ? `• **Combo Deals Banao:** Tuhadi sab ton wadh vikan wali cheez **${topSeller}** de naal drink ya side add karke AOV (${m(s.sales.averageOrderValue)}) vadhao.`
            : `• **Combo Offers Chalu Karo:** Zyada chalne walay items nu ikatha package karo.`,
          s.inventory.outOfStockCount > 0
            ? `• **Khatam Maal Mangwao:** ${oosList} da stock zero hai—fawran order bhejo taan ke grahak khali na mudan.`
            : `• **Stock Alert Tight Rakho:** Limit (${s.stockAlertLimit} units) te auto-bell chalu rakho.`,
          s.slowMovingItems.length > 0
            ? `• **Slow Stock Clear Karo:** ${s.slowMovingItems.slice(0, 2).map((x) => x.name).join(", ")} te chota discount de ke cash free karo.`
            : `• **Customer Udhar/Loyalty:** Regular grahakan nu small discount de ke repeat visits vadhao.`,
        ].join("\n");
      case "pos_workflow":
      case "receipt_tax":
        return [
          `🧾 **GeFlow POS & Settings Guide (${s.businessName}):**`,
          `• **Store Setup:** Currency **${c}** | Tax **${s.taxRate}%** | Stock Alert **${s.stockAlertLimit} units**.`,
          `• **POS Quantity:** Cart vich +/- dabao ya quantity box ch sidha number likh ke Enter dabao.`,
          `• **Zero Stock Alarm:** Settings > Stock Alerts vich ja ke "Zero Stock Immediate Alarm" te Bell Ringtone select karo.`,
        ].join("\n");
      case "purchases_suppliers":
        return [
          `🚚 **${s.businessName} Khareedari te Suppliers (${tf}):**`,
          `• **Kul Purchases:** ${s.purchases.count} | **Kul Kharch:** ${m(s.purchases.totalCost)}`,
          s.purchases.topSuppliers.length > 0
            ? `• **Suppliers:** ${s.purchases.topSuppliers.join(", ")}`
            : `• *Es muddat vich supplier record khali hai.*`,
        ].join("\n");
      case "returns_refunds":
        return [
          `↩️ **${s.businessName} Wapsi te Refunds (${tf}):**`,
          `• **Kul Returns:** ${s.returns.count} | **Kul Refund:** ${m(s.returns.totalRefund)}`,
          s.returns.topReasons.length > 0
            ? `• **Mukhya Wajohaat:** ${s.returns.topReasons.join(", ")}`
            : `• *Koi wapsi reason darj nahi hai.*`,
        ].join("\n");
      default:
        return [
          `⚡ **${s.businessName} (${agentName}) — Tuhade Sawaal da Jawaab (${tf}):**`,
          `• **Sale (${tf}):** ${m(s.sales.revenue)} (${s.sales.transactions} bills) | **Munafa:** ${m(s.sales.profit)} (${s.sales.marginPercent}%)`,
          `• **Stock:** ${s.inventory.activeProducts} items | Ghat: ${s.inventory.lowStockCount} | Khatam: ${s.inventory.outOfStockCount}`,
          topSeller ? `• **Best Item:** ${topSeller}` : `• Tusi kisi khaas item, profit, stock ya POS rule bare vi puch sakde ho.`,
        ].join("\n");
    }
  }

  // =========================================================================
  // 3. PERSIAN / FARSI (فارسی)
  // =========================================================================
  if (lang === "persian") {
    switch (intent) {
      case "sales_overview":
        return [
          `📊 **گزارش فروش ${s.businessName} (${tf}):**`,
          `• **کل فروش:** ${m(s.sales.revenue)} (**${s.sales.transactions}** تراکنش)`,
          `• **سود ثبت‌شده:** ${m(s.sales.profit)} (حاشیه سود: **${s.sales.marginPercent}%**)`,
          `• **میانگین هر فاکتور (AOV):** ${m(s.sales.averageOrderValue)}`,
          topSeller
            ? `• **پرفروش‌ترین محصول:** ${topSeller}`
            : `• *در این بازه زمانی فروشی ثبت نشده است.*`,
          trendNote ? `• **مقایسه با دوره قبل:** ${trendNote}` : "",
        ]
          .filter(Boolean)
          .join("\n");
      case "profit_margin":
        return [
          `💰 **تحلیل سود و زیان ${s.businessName} (${tf}):**`,
          `• **سود کل:** ${m(s.sales.profit)} از مجموع فروش ${m(s.sales.revenue)}`,
          `• **درصد حاشیه سود:** **${s.sales.marginPercent}%**`,
          `• **تخفیف‌های داده‌شده:** ${m(s.sales.discountsGiven)} | **مرجوعی‌ها:** ${m(s.returns.totalRefund)}`,
          `• **هزینه خرید کالا:** ${m(s.purchases.totalCost)} (${s.purchases.count} فاکتور خرید)`,
        ].join("\n");
      case "inventory_stock":
        return [
          `📦 **وضعیت موجودی و انبار ${s.businessName}:**`,
          `• **محصولات فعال:** ${s.inventory.activeProducts} کالا (${s.inventory.totalUnitsInStock} عدد در انبار)`,
          `• **موجودی کم (Low Stock):** ${s.inventory.lowStockCount}${lowList ? ` — ${lowList}` : ""}`,
          `• **ناموجود (Out of Stock):** ${s.inventory.outOfStockCount}${oosList ? ` — ${oosList}` : ""}`,
          `• **ارزش انبار:** قیمت خرید ${m(s.inventory.costValuation)} | قیمت فروش ${m(s.inventory.retailValuation)}`,
        ].join("\n");
      case "top_products":
        return [
          `🏆 **محصولات پرفروش و کم‌فروش ${s.businessName} (${tf}):**`,
          topList ? `• **پرفروش‌ها:** ${topList}` : `• *داده‌ای از فروش اقلام در این بازه موجود نیست.*`,
          s.slowMovingItems.length > 0
            ? `• **کالاهای کم‌گردش:** ${s.slowMovingItems.slice(0, 3).map((x) => `${x.name} (${x.stock} عدد)`).join("، ")}`
            : "",
        ]
          .filter(Boolean)
          .join("\n");
      case "growth_strategy":
        return [
          `🚀 **راهکارهای افزایش فروش در ${s.businessName}:**`,
          topSeller
            ? `• **پکیج‌های پیشنهادی:** محصول پرفروش **${topSeller}** را با اقلام مکمل ترکیب کنید تا میانگین فاکتور (${m(s.sales.averageOrderValue)}) بالاتر برود.`
            : `• **تعریف پکیج و تخفیف هدفمند** روی محصولات پرطرفدار برای جذب سفارش‌های بیشتر.`,
          s.inventory.outOfStockCount > 0
            ? `• **تأمین فوری اقلام ناموجود:** ${oosList} تمام شده است؛ شارژ سریع از از دست رفتن مشتری جلوگیری می‌کند.`
            : `• **کنترل هشدار موجودی:** حد هشدار (${s.stockAlertLimit} عدد) و زنگ اتمام موجودی را فعال نگه دارید.`,
          s.slowMovingItems.length > 0
            ? `• **تحریک فروش کالاهای کم‌گردش:** برای ${s.slowMovingItems.slice(0, 2).map((x) => x.name).join(" و ")} تخفیف محدود قرار دهید.`
            : "",
        ]
          .filter(Boolean)
          .join("\n");
      case "purchases_suppliers":
        return [
          `🚚 **گزارش خرید و تأمین‌کنندگان ${s.businessName} (${tf}):**`,
          `• **تعداد خریدها:** ${s.purchases.count} | **هزینه کل خرید:** ${m(s.purchases.totalCost)}`,
          s.purchases.topSuppliers.length > 0
            ? `• **تأمین‌کنندگان:** ${s.purchases.topSuppliers.join("، ")}`
            : `• *خریدی در این بازه ثبت نشده است.*`,
        ].join("\n");
      case "returns_refunds":
        return [
          `↩️ **گزارش مرجوعی و استرداد ${s.businessName} (${tf}):**`,
          `• **تعداد مرجوعی:** ${s.returns.count} | **مبلغ کل بازگشتی:** ${m(s.returns.totalRefund)}`,
          s.returns.topReasons.length > 0 ? `• **دلایل اصلی:** ${s.returns.topReasons.join("، ")}` : "",
        ]
          .filter(Boolean)
          .join("\n");
      case "pos_workflow":
      case "receipt_tax":
        return [
          `🧾 **راهنمای سیستم فروش (POS) و تنظیمات ${s.businessName}:**`,
          `• **تنظیمات فعلی:** ارز **${c}** | مالیات **${s.taxRate}%** | حد هشدار موجودی **${s.stockAlertLimit}**`,
          `• **تغییر تعداد در سبد:** می‌توانید عدد تعداد را مستقیماً تایپ کنید یا از دکمه‌های +/- استفاده نمایید.`,
          `• **هشدار اتمام موجودی:** از بخش Settings > Stock Alerts هشدار فوری و صدای زنگ را فعال کنید.`,
        ].join("\n");
      default:
        return [
          `⚡ **${s.businessName} (${agentName}) — پاسخ تخصصی (${tf}):**`,
          `• **فروش:** ${m(s.sales.revenue)} (${s.sales.transactions} سفارش) | **سود:** ${m(s.sales.profit)} (${s.sales.marginPercent}%)`,
          `• **انبار:** ${s.inventory.activeProducts} کالا | کم‌موجود: ${s.inventory.lowStockCount} | ناموجود: ${s.inventory.outOfStockCount}`,
          topSeller ? `• **محصول برتر:** ${topSeller}` : `• می‌توانید درباره سود، موجودی، مرجوعی یا قوانین POS سؤال دقیق‌تری بپرسید.`,
        ].join("\n");
    }
  }

  // =========================================================================
  // 4. HINGLISH / HINDILISH
  // =========================================================================
  if (lang === "hinglish") {
    switch (intent) {
      case "sales_overview":
        return [
          `📊 **${s.businessName} ki Sales Report (${tf}):**`,
          `• **Kul Bikri (Revenue):** ${m(s.sales.revenue)} (**${s.sales.transactions}** orders)`,
          `• **Fayda / Munafa (Profit):** ${m(s.sales.profit)} (**${s.sales.marginPercent}%** margin)`,
          `• **Average Bill Value:** ${m(s.sales.averageOrderValue)}`,
          topSeller ? `• **Sabse Zyada Bikne Wala Item:** ${topSeller}` : `• *Is samay me koi sale darj nahi hui hai.*`,
          trendNote ? `• **Pichle samay se tulna:** ${trendNote}` : "",
        ]
          .filter(Boolean)
          .join("\n");
      case "profit_margin":
        return [
          `💰 **${s.businessName} ka Fayda aur Margin Analysis (${tf}):**`,
          `• **Kul Fayda (Profit):** ${m(s.sales.profit)} (${m(s.sales.revenue)} bikri par)`,
          `• **Profit Margin:** **${s.sales.marginPercent}%** | **Discount:** ${m(s.sales.discountsGiven)}`,
          `• **Wapsi (Returns):** ${s.returns.count} (${m(s.returns.totalRefund)}) | **Tax:** ${m(s.sales.taxCollected)}`,
          `• **Kharidari Kharch:** ${m(s.purchases.totalCost)} (${s.purchases.count} bills)`,
        ].join("\n");
      case "inventory_stock":
        return [
          `📦 **${s.businessName} ka Stock aur Inventory Status:**`,
          `• **Kul Active Products:** ${s.inventory.activeProducts} (${s.inventory.totalUnitsInStock} units)`,
          `• **Kam Stock (Low Stock):** ${s.inventory.lowStockCount}${lowList ? ` — ${lowList}` : ""}`,
          `• **Khatam Stock (Out of Stock):** ${s.inventory.outOfStockCount}${oosList ? ` — ${oosList}` : ""}`,
          `• **Stock Value:** Kharid ${m(s.inventory.costValuation)} | Bikri Value ${m(s.inventory.retailValuation)}`,
        ].join("\n");
      case "top_products":
        return [
          `🏆 **${s.businessName} — Top Selling aur Slow Items (${tf}):**`,
          topList ? `• **Best Sellers:** ${topList}` : `• *Is duration ke liye item-wise bikri data nahi hai.*`,
          s.slowMovingItems.length > 0
            ? `• **Dheere Bikne Wale Items:** ${s.slowMovingItems.slice(0, 3).map((x) => `${x.name} (${x.stock} units)`).join(", ")}`
            : "",
        ]
          .filter(Boolean)
          .join("\n");
      case "growth_strategy":
        return [
          `🚀 **${s.businessName} ki Bikri aur Fayda Badhane ke Upay:**`,
          topSeller
            ? `• **Combo Deals Banaiye:** Apne best item **${topSeller}** ke saath add-on jodein taaki average bill (${m(s.sales.averageOrderValue)}) badhe.`
            : `• **Combo Offers Lagayein:** Fast-moving products ka combo pack banakar customers ko offer dein.`,
          s.inventory.outOfStockCount > 0
            ? `• **Out-of-Stock Turant Mangwayein:** ${oosList} khatam ho chuka hai—reorder karne se lost sales rukegi.`
            : `• **Stock Alert Active Rakhein:** ${s.stockAlertLimit} unit limit aur alarm bell se shortage pehle hi pata chalegi.`,
          s.slowMovingItems.length > 0
            ? `• **Slow Stock par Offer:** ${s.slowMovingItems.slice(0, 2).map((x) => x.name).join(", ")} par chota discount chalayein.`
            : "",
        ]
          .filter(Boolean)
          .join("\n");
      case "pos_workflow":
      case "receipt_tax":
        return [
          `🧾 **GeFlow POS aur Store Rules (${s.businessName}):**`,
          `• **Settings:** Currency **${c}** | Tax **${s.taxRate}%** | Stock Alert **${s.stockAlertLimit} units**.`,
          `• **Manual Quantity:** POS cart me +/- button ya quantity box me direct number type karke Enter dabaiye.`,
          `• **Zero Stock Alarm:** Settings > Stock Alerts me "Zero Stock Immediate Alarm" aur alarm bell sound on karein.`,
        ].join("\n");
      case "purchases_suppliers":
        return [
          `🚚 **${s.businessName} Kharidari aur Suppliers (${tf}):**`,
          `• **Total Purchases:** ${s.purchases.count} | **Total Kharch:** ${m(s.purchases.totalCost)}`,
          s.purchases.topSuppliers.length > 0 ? `• **Suppliers:** ${s.purchases.topSuppliers.join(", ")}` : "",
        ]
          .filter(Boolean)
          .join("\n");
      case "returns_refunds":
        return [
          `↩️ **${s.businessName} Returns aur Refunds (${tf}):**`,
          `• **Kul Wapsi:** ${s.returns.count} | **Kul Refund:** ${m(s.returns.totalRefund)}`,
          s.returns.topReasons.length > 0 ? `• **Wajah:** ${s.returns.topReasons.join(", ")}` : "",
        ]
          .filter(Boolean)
          .join("\n");
      default:
        return [
          `⚡ **${s.businessName} (${agentName}) — Aapke Sawal ka Jawab (${tf}):**`,
          `• **Bikri (${tf}):** ${m(s.sales.revenue)} (${s.sales.transactions} orders) | **Fayda:** ${m(s.sales.profit)} (${s.sales.marginPercent}%)`,
          `• **Inventory:** ${s.inventory.activeProducts} items | Kam stock: ${s.inventory.lowStockCount} | Khatam: ${s.inventory.outOfStockCount}`,
          topSeller ? `• **Top Item:** ${topSeller}` : `• Kisi bhi specific item, munafe, stock ya POS rule ke bare me poochiye.`,
        ].join("\n");
    }
  }

  // =========================================================================
  // 5. ROMAN URDU / URDULISH
  // =========================================================================
  if (lang === "roman_urdu") {
    switch (intent) {
      case "sales_overview":
        return [
          `📊 **${s.businessName} ki Sales Report (${tf}):**`,
          `• **Kul Farokht (Sales):** ${m(s.sales.revenue)} (**${s.sales.transactions}** bills)`,
          `• **Kham/Darj Munafa:** ${m(s.sales.profit)} (**${s.sales.marginPercent}%** margin)`,
          `• **Ausat Bill (AOV):** ${m(s.sales.averageOrderValue)}`,
          topSeller ? `• **Sab Se Zyada Bikne Wala Item:** ${topSeller}` : `• *Is muddat me abhi tak koi mukammal sale darj nahi hui.*`,
          trendNote ? `• **Pichle daur se muqabla:** ${trendNote}` : "",
        ]
          .filter(Boolean)
          .join("\n");
      case "profit_margin":
        return [
          `💰 **${s.businessName} ka Munafa aur Margin Jaiza (${tf}):**`,
          `• **Kul Munafa:** ${m(s.sales.profit)} (Kul bikri ${m(s.sales.revenue)} par)`,
          `• **Margin:** **${s.sales.marginPercent}%** | **Discounts:** ${m(s.sales.discountsGiven)}`,
          `• **Wapsi (Returns):** ${s.returns.count} (${m(s.returns.totalRefund)}) | **Tax:** ${m(s.sales.taxCollected)}`,
          `• **Kharidari Kharch:** ${m(s.purchases.totalCost)} (${s.purchases.count} orders)`,
        ].join("\n");
      case "inventory_stock":
        return [
          `📦 **${s.businessName} ka Stock aur Inventory Jaiza:**`,
          `• **Kul Active Items:** ${s.inventory.activeProducts} (${s.inventory.totalUnitsInStock} units maujood)`,
          `• **Kam Stock (Low Stock):** ${s.inventory.lowStockCount}${lowList ? ` — ${lowList}` : ""}`,
          `• **Khatam Stock (Out of Stock):** ${s.inventory.outOfStockCount}${oosList ? ` — ${oosList}` : ""}`,
          `• **Stock Maliyat:** Kharid ${m(s.inventory.costValuation)} | Farokht ${m(s.inventory.retailValuation)}`,
        ].join("\n");
      case "top_products":
        return [
          `🏆 **${s.businessName} — Sab Se Zyada aur Kam Bikne Wale Items (${tf}):**`,
          topList ? `• **Top Sellers:** ${topList}` : `• *Is muddat ke liye item-wise bikri data maujood nahi hai.*`,
          s.slowMovingItems.length > 0
            ? `• **Aahista Bikne Wale Items:** ${s.slowMovingItems.slice(0, 3).map((x) => `${x.name} (${x.stock} bache)`).join(", ")}`
            : "",
        ]
          .filter(Boolean)
          .join("\n");
      case "growth_strategy":
        return [
          `🚀 **${s.businessName} ki Bikri aur Munafa Barhanay ke Tareeqe:**`,
          topSeller
            ? `• **Combo Deals Banayein:** Apne top item **${topSeller}** ke sath add-on jorein taake average bill (${m(s.sales.averageOrderValue)}) barhay.`
            : `• **Combo Offers Shuru Karein:** Zyada chalne wale items ka bundle banakar farokht barhayein.`,
          s.inventory.outOfStockCount > 0
            ? `• **Khatam Stock Turant Mangwayein:** ${oosList} khatam ho chuka hai—foran reorder karein taake grahak wapas na jayein.`
            : `• **Stock Alert Active Rakhein:** ${s.stockAlertLimit} units alert aur alarm bell se shortage waqt par pakri jati hai.`,
          s.slowMovingItems.length > 0
            ? `• **Slow Items Clear Karein:** ${s.slowMovingItems.slice(0, 2).map((x) => x.name).join(", ")} par promotional discount dein.`
            : "",
        ]
          .filter(Boolean)
          .join("\n");
      case "purchases_suppliers":
        return [
          `🚚 **${s.businessName} Kharidari aur Suppliers (${tf}):**`,
          `• **Kul Purchases:** ${s.purchases.count} | **Kul Laagat:** ${m(s.purchases.totalCost)}`,
          s.purchases.topSuppliers.length > 0 ? `• **Suppliers:** ${s.purchases.topSuppliers.join(", ")}` : "",
        ]
          .filter(Boolean)
          .join("\n");
      case "returns_refunds":
        return [
          `↩️ **${s.businessName} Wapsi aur Refunds (${tf}):**`,
          `• **Kul Returns:** ${s.returns.count} | **Kul Refund:** ${m(s.returns.totalRefund)}`,
          s.returns.topReasons.length > 0 ? `• **Wajohaat:** ${s.returns.topReasons.join(", ")}` : "",
        ]
          .filter(Boolean)
          .join("\n");
      case "pos_workflow":
      case "receipt_tax":
        return [
          `🧾 **GeFlow POS & Store Rules (${s.businessName}):**`,
          `• **Active Settings:** Currency **${c}** | Tax **${s.taxRate}%** | Stock Alert **${s.stockAlertLimit} units**.`,
          `• **POS Quantity Bar:** Cart me +/- ya direct numeric box me quantity type karke Enter dabaein.`,
          `• **Zero Stock Alarm:** Settings > Stock Alerts me immediate zero-stock alarm aur bell ringtone on kar saktay hain.`,
        ].join("\n");
      default:
        return [
          `⚡ **${s.businessName} (${agentName}) — Aapke Sawaal ka Jawaab (${tf}):**`,
          `• **Farokht (${tf}):** ${m(s.sales.revenue)} (${s.sales.transactions} bills) | **Munafa:** ${m(s.sales.profit)} (${s.sales.marginPercent}%)`,
          `• **Stock:** ${s.inventory.activeProducts} items | Kam: ${s.inventory.lowStockCount} | Khatam: ${s.inventory.outOfStockCount}`,
          topSeller ? `• **Top Item:** ${topSeller}` : `• Kisi khaas product, munafa, udhar, wapsi ya POS setting ke baray me poochiye.`,
        ].join("\n");
    }
  }

  // =========================================================================
  // 6. URDU SCRIPT (اردو)
  // =========================================================================
  if (lang === "urdu") {
    switch (intent) {
      case "sales_overview":
        return [
          `📊 **${s.businessName} — فروخت کی رپورٹ (${tf}):**`,
          `• **کل فروخت:** ${m(s.sales.revenue)} (**${s.sales.transactions}** بل)`,
          `• **کل منافع:** ${m(s.sales.profit)} (**${s.sales.marginPercent}%** مارجن)`,
          `• **اوسط بل:** ${m(s.sales.averageOrderValue)}`,
          topSeller ? `• **سب سے زیادہ بکنے والی آئٹم:** ${topSeller}` : `• *اس مدت میں کوئی فروخت درج نہیں ہوئی۔*`,
        ].join("\n");
      case "profit_margin":
        return [
          `💰 **${s.businessName} — منافع اور مارجن کا تجزیہ (${tf}):**`,
          `• **خالص/درج منافع:** ${m(s.sales.profit)} (کل فروخت ${m(s.sales.revenue)} پر)`,
          `• **مارجن:** **${s.sales.marginPercent}%** | **ڈسکاؤنٹ:** ${m(s.sales.discountsGiven)}`,
          `• **واپسی (Returns):** ${s.returns.count} (${m(s.returns.totalRefund)})`,
        ].join("\n");
      case "inventory_stock":
        return [
          `📦 **${s.businessName} — اسٹاک اور انوینٹری کی صورتحال:**`,
          `• **موجود مصنوعات:** ${s.inventory.activeProducts} (${s.inventory.totalUnitsInStock} یونٹس)`,
          `• **کم اسٹاک:** ${s.inventory.lowStockCount}${lowList ? ` — ${lowList}` : ""}`,
          `• **ختم اسٹاک (Out of Stock):** ${s.inventory.outOfStockCount}${oosList ? ` — ${oosList}` : ""}`,
          `• **اسٹاک کی مالیت:** لاگت ${m(s.inventory.costValuation)} | فروخت ${m(s.inventory.retailValuation)}`,
        ].join("\n");
      case "top_products":
        return [
          `🏆 **${s.businessName} — سب سے زیادہ اور کم بکنے والی اشیاء (${tf}):**`,
          topList ? `• **بہترین آئٹمز:** ${topList}` : `• *اس مدت میں آئٹم وار فروخت موجود نہیں ہے۔*`,
          s.slowMovingItems.length > 0
            ? `• **سست رفتار اسٹاک:** ${s.slowMovingItems.slice(0, 3).map((x) => `${x.name} (${x.stock})`).join("، ")}`
            : "",
        ]
          .filter(Boolean)
          .join("\n");
      case "purchases_suppliers":
        return [
          `🚚 **${s.businessName} — خریداری اور سپلائرز (${tf}):**`,
          `• **کل خریداری:** ${s.purchases.count} | **کل لاگت:** ${m(s.purchases.totalCost)}`,
          s.purchases.topSuppliers.length > 0 ? `• **سپلائرز:** ${s.purchases.topSuppliers.join("، ")}` : "",
        ]
          .filter(Boolean)
          .join("\n");
      case "returns_refunds":
        return [
          `↩️ **${s.businessName} — واپسی اور ریفنڈز (${tf}):**`,
          `• **کل واپسی:** ${s.returns.count} | **واپس رقم:** ${m(s.returns.totalRefund)}`,
          s.returns.topReasons.length > 0 ? `• **وجوہات:** ${s.returns.topReasons.join("، ")}` : "",
        ]
          .filter(Boolean)
          .join("\n");
      case "pos_workflow":
      case "receipt_tax":
        return [
          `🧾 **GeFlow POS اور اسٹور سیٹنگز (${s.businessName}):**`,
          `• **کرنسی اور ٹیکس:** ${c} | ٹیکس **${s.taxRate}%** | اسٹاک الرٹ حد **${s.stockAlertLimit}**`,
          `• POS کارٹ میں آپ مقدار براہِ راست نمبر ٹائپ کر کے یا +/- بٹن سے تبدیل کر سکتے ہیں۔`,
        ].join("\n");
      case "growth_strategy":
        return [
          `🚀 **${s.businessName} کی فروخت اور منافع بڑھانے کے مشورے:**`,
          topSeller
            ? `• **کومبو آفرز بنائیں:** سب سے زیادہ بکنے والی چیز (${topSeller}) کے ساتھ اضافی آئٹم جوڑیں تاکہ اوسط بل (${m(s.sales.averageOrderValue)}) بڑھے۔`
            : `• مقبول مصنوعات پر کومبو پیکج متعارف کروائیں۔`,
          s.inventory.outOfStockCount > 0
            ? `• **ختم اسٹاک فوراً پورا کریں:** ${oosList} کا اسٹاک صفر ہے۔`
            : `• کم اسٹاک کی حد (${s.stockAlertLimit}) اور الارم گھنٹی فعال رکھیں۔`,
        ].join("\n");
      default:
        return [
          `⚡ **${s.businessName} (${agentName}) — آپ کے سوال کا جواب (${tf}):**`,
          `• **فروخت:** ${m(s.sales.revenue)} (${s.sales.transactions} بل) | **منافع:** ${m(s.sales.profit)} (${s.sales.marginPercent}%)`,
          `• **اسٹاک:** ${s.inventory.activeProducts} آئٹمز | کم اسٹاک: ${s.inventory.lowStockCount} | ختم: ${s.inventory.outOfStockCount}`,
          topSeller ? `• **بہترین آئٹم:** ${topSeller}` : `• آپ منافع، اسٹاک، خریداری یا پی او ایس قوانین کے بارے میں پوچھ سکتے ہیں۔`,
        ].join("\n");
    }
  }

  // =========================================================================
  // 7. ARABIC (العربية)
  // =========================================================================
  if (lang === "arabic") {
    switch (intent) {
      case "sales_overview":
        return [
          `📊 **تقرير مبيعات ${s.businessName} (${tf}):**`,
          `• **إجمالي المبيعات:** ${m(s.sales.revenue)} (**${s.sales.transactions}** طلب)`,
          `• **الأرباح:** ${m(s.sales.profit)} (هامش الربح: **${s.sales.marginPercent}%**)`,
          `• **متوسط قيمة الفاتورة:** ${m(s.sales.averageOrderValue)}`,
          topSeller ? `• **الأكثر مبيعاً:** ${topSeller}` : `• *لا توجد مبيعات مسجلة في هذه الفترة.*`,
        ].join("\n");
      case "profit_margin":
        return [
          `💰 **تحليل الأرباح والهامش — ${s.businessName} (${tf}):**`,
          `• **صافي/إجمالي الربح:** ${m(s.sales.profit)} من مبيعات ${m(s.sales.revenue)}`,
          `• **الهامش:** **${s.sales.marginPercent}%** | **الخصومات:** ${m(s.sales.discountsGiven)}`,
          `• **المرتجعات:** ${s.returns.count} (${m(s.returns.totalRefund)})`,
        ].join("\n");
      case "inventory_stock":
        return [
          `📦 **حالة المخزون — ${s.businessName}:**`,
          `• **المنتجات النشطة:** ${s.inventory.activeProducts} (${s.inventory.totalUnitsInStock} وحدة)`,
          `• **مخزون منخفض:** ${s.inventory.lowStockCount}${lowList ? ` — ${lowList}` : ""}`,
          `• **نفاد المخزون:** ${s.inventory.outOfStockCount}${oosList ? ` — ${oosList}` : ""}`,
        ].join("\n");
      default:
        return [
          `⚡ **${s.businessName} (${agentName}) — الملخص التشغيلي (${tf}):**`,
          `• **المبيعات:** ${m(s.sales.revenue)} (${s.sales.transactions} طلب) | **الربح:** ${m(s.sales.profit)} (${s.sales.marginPercent}%)`,
          `• **المخزون:** ${s.inventory.activeProducts} منتج | منخفض: ${s.inventory.lowStockCount} | نافد: ${s.inventory.outOfStockCount}`,
          topSeller ? `• **الأكثر مبيعاً:** ${topSeller}` : ``,
        ]
          .filter(Boolean)
          .join("\n");
    }
  }

  // =========================================================================
  // 8. HINDI (Devanagari)
  // =========================================================================
  if (lang === "hindi") {
    switch (intent) {
      case "sales_overview":
        return [
          `📊 **${s.businessName} बिक्री रिपोर्ट (${tf}):**`,
          `• **कुल बिक्री:** ${m(s.sales.revenue)} (**${s.sales.transactions}** ऑर्डर)`,
          `• **मुनाफा:** ${m(s.sales.profit)} (**${s.sales.marginPercent}%** मार्जिन)`,
          `• **औसत बिल:** ${m(s.sales.averageOrderValue)}`,
          topSeller ? `• **सबसे ज्यादा बिकने वाला आइटम:** ${topSeller}` : `• *इस अवधि में कोई बिक्री दर्ज नहीं हुई है।*`,
        ].join("\n");
      case "profit_margin":
        return [
          `💰 **${s.businessName} मुनाफा और मार्जिन (${tf}):**`,
          `• **कुल मुनाफा:** ${m(s.sales.profit)} (${m(s.sales.revenue)} बिक्री पर)`,
          `• **मार्जिन:** **${s.sales.marginPercent}%** | **छूट:** ${m(s.sales.discountsGiven)} | **वापसी:** ${m(s.returns.totalRefund)}`,
        ].join("\n");
      case "inventory_stock":
        return [
          `📦 **${s.businessName} स्टॉक स्थिति:**`,
          `• **कुल सक्रिय उत्पाद:** ${s.inventory.activeProducts} (${s.inventory.totalUnitsInStock} यूनिट)`,
          `• **कम स्टॉक:** ${s.inventory.lowStockCount}${lowList ? ` — ${lowList}` : ""}`,
          `• **खत्म स्टॉक:** ${s.inventory.outOfStockCount}${oosList ? ` — ${oosList}` : ""}`,
        ].join("\n");
      case "growth_strategy":
        return [
          `🚀 **${s.businessName} की बिक्री बढ़ाने के उपाय:**`,
          topSeller
            ? `• **कॉम्बो ऑफ़र:** ${topSeller} के साथ संबंधित उत्पाद जोड़कर औसत बिल (${m(s.sales.averageOrderValue)}) बढ़ाएँ।`
            : `• तेज़ी से बिकने वाले आइटम्स के कॉम्बो पैक बनाएँ।`,
          s.inventory.outOfStockCount > 0
            ? `• **री-स्टॉक करें:** ${oosList} समाप्त है, इसे तुरंत मंगवाएँ।`
            : `• **स्टॉक अलर्ट:** सीमा ${s.stockAlertLimit} यूनिट पर अलार्म बेल चालू रखें।`,
        ].join("\n");
      default:
        return [
          `⚡ **${s.businessName} (${agentName}) — आपके प्रश्न का उत्तर (${tf}):**`,
          `• **बिक्री:** ${m(s.sales.revenue)} (${s.sales.transactions} ऑर्डर) | **मुनाफा:** ${m(s.sales.profit)} (${s.sales.marginPercent}%)`,
          `• **स्टॉक:** ${s.inventory.activeProducts} उत्पाद | कम स्टॉक: ${s.inventory.lowStockCount} | खत्म: ${s.inventory.outOfStockCount}`,
        ].join("\n");
    }
  }

  // =========================================================================
  // 9. FRENCH / SPANISH / GERMAN
  // =========================================================================
  if (lang === "french") {
    if (intent === "inventory_stock") {
      return `📦 **État des stocks — ${s.businessName}:**\n• **Produits actifs:** ${s.inventory.activeProducts} (${s.inventory.totalUnitsInStock} unités)\n• **Stock faible:** ${s.inventory.lowStockCount}${lowList ? ` (${lowList})` : ""}\n• **Rupture de stock:** ${s.inventory.outOfStockCount}${oosList ? ` (${oosList})` : ""}`;
    }
    if (intent === "profit_margin") {
      return `💰 **Rentabilité — ${s.businessName} (${tf}):**\n• **Bénéfice:** ${m(s.sales.profit)} (${s.sales.marginPercent}% de marge sur ${m(s.sales.revenue)})\n• **Remises:** ${m(s.sales.discountsGiven)} | **Retours:** ${m(s.returns.totalRefund)}`;
    }
    return `📊 **${s.businessName} — Synthèse (${tf}):**\n• **Chiffre d'affaires:** ${m(s.sales.revenue)} (${s.sales.transactions} ventes)\n• **Bénéfice:** ${m(s.sales.profit)} (${s.sales.marginPercent}% de marge)\n• **Panier moyen:** ${m(s.sales.averageOrderValue)}\n• **Stock faible / rupture:** ${s.inventory.lowStockCount} / ${s.inventory.outOfStockCount}`;
  }

  if (lang === "spanish") {
    if (intent === "inventory_stock") {
      return `📦 **Estado de inventario — ${s.businessName}:**\n• **Productos activos:** ${s.inventory.activeProducts} (${s.inventory.totalUnitsInStock} unidades)\n• **Bajo stock:** ${s.inventory.lowStockCount}${lowList ? ` (${lowList})` : ""}\n• **Sin stock:** ${s.inventory.outOfStockCount}${oosList ? ` (${oosList})` : ""}`;
    }
    return `📊 **${s.businessName} — Resumen (${tf}):**\n• **Ventas totales:** ${m(s.sales.revenue)} (${s.sales.transactions} pedidos)\n• **Ganancia:** ${m(s.sales.profit)} (${s.sales.marginPercent}% margen)\n• **Stock bajo / agotado:** ${s.inventory.lowStockCount} / ${s.inventory.outOfStockCount}`;
  }

  if (lang === "german") {
    return `📊 **${s.businessName} — Übersicht (${tf}):**\n• **Umsatz:** ${m(s.sales.revenue)} (${s.sales.transactions} Bestellungen)\n• **Gewinn:** ${m(s.sales.profit)} (${s.sales.marginPercent}% Marge)\n• **Niedriger Bestand / Ausverkauft:** ${s.inventory.lowStockCount} / ${s.inventory.outOfStockCount}`;
  }

  // =========================================================================
  // 10. ENGLISH (Analyst vs Knowledge intent-specific responses)
  // =========================================================================
  if (mode === "knowledge" || intent === "pos_workflow" || intent === "receipt_tax") {
    if (intent === "receipt_tax") {
      return [
        `🧾 **Tax, Discounts & Receipt Rules for ${s.businessName}:**`,
        `• **Active Store Tax Configuration:** **${s.taxRate}%** tax in **${c}** (${m(s.sales.taxCollected)} collected in ${tf}).`,
        `• **Discount & Tax Flow:** POS applies item-level or cart-level discounts first, then computes primary/secondary tax according to your Settings tax pricing mode (exclusive vs inclusive).`,
        `• **Receipts:** Completed bills record subtotal, discount, tax breakdown, payment tender, and cashier attribution cleanly on the invoice.`,
      ].join("\n");
    }
    return [
      `📘 **GeFlow Operations & POS Guide for ${s.businessName} (${agentName}):**`,
      `• **Active Store Settings:** Currency **${c}** | Tax Rate **${s.taxRate}%** | Low Stock Threshold **${s.stockAlertLimit} units**.`,
      `• **POS Quantity & Stock Rules:** You can type quantities directly in the cart quantity box or use +/- controls; made-on-order/kitchen items run without blocking checkout while physical tracked inventory deducts automatically.`,
      `• **Zero-Stock Alarms:** Enable **Zero Stock Immediate Alarm**, select an **Alarm Bell Ringtone**, and turn on **In-App Alerts** under *Settings → Stock Alerts* to hear immediate bell alerts whenever any product hits 0 stock.`,
    ].join("\n");
  }

  switch (intent) {
    case "profit_margin":
      return [
        `💰 **Net Profit & Margin Breakdown — ${s.businessName} (${tf}):**`,
        `• **Recorded Profit:** ${m(s.sales.profit)} on **${m(s.sales.revenue)}** revenue (**${s.sales.marginPercent}%** margin)`,
        `• **Transactions & Ticket:** ${s.sales.transactions} orders (AOV: ${m(s.sales.averageOrderValue)})`,
        `• **Discounts & Refunds:** ${m(s.sales.discountsGiven)} discounts | ${s.returns.count} returns (${m(s.returns.totalRefund)})`,
        `• **Purchases Logged (${tf}):** ${m(s.purchases.totalCost)} across ${s.purchases.count} purchase entries`,
        trendNote ? `• **Period Comparison:** ${trendNote}` : "",
      ]
        .filter(Boolean)
        .join("\n");

    case "period_comparison":
      return [
        `📈 **Period-over-Period Comparison — ${s.businessName} (${tf}):**`,
        `• **Current Period (${tf}):** ${m(s.sales.revenue)} revenue | ${m(s.sales.profit)} profit (${s.sales.transactions} orders)`,
        `• **Previous Period:** ${m(s.sales.previousPeriodRevenue)} revenue${
          s.sales.revenueChangePercent !== null
            ? ` (**${s.sales.revenueChangePercent >= 0 ? "+" : ""}${s.sales.revenueChangePercent}%** change)`
            : ""
        }`,
        `• **Top Contributor:** ${topSeller || "No sales logged in current window"}`,
      ].join("\n");

    case "sales_overview":
      return [
        `📊 **Sales Performance — ${s.businessName} (${tf}):**`,
        `• **Total Revenue:** ${m(s.sales.revenue)} across **${s.sales.transactions}** completed orders`,
        `• **Profit & Margin:** ${m(s.sales.profit)} (**${s.sales.marginPercent}%**) | **AOV:** ${m(s.sales.averageOrderValue)}`,
        hasSales && topList ? `• **Top Sellers:** ${topList}` : `• *No completed sales found for ${tf}.*`,
        trendNote ? `• **Trend vs Previous Period:** ${trendNote}` : "",
      ]
        .filter(Boolean)
        .join("\n");

    case "top_products":
      return [
        `🏆 **Top & Slow-Moving Products — ${s.businessName} (${tf}):**`,
        topList ? `• **Best Sellers:** ${topList}` : `• *No itemized sales found in ${tf}.*`,
        s.slowMovingItems.length > 0
          ? `• **Slowest Stock:** ${s.slowMovingItems.slice(0, 4).map((x) => `${x.name} (${x.stock} on hand, ${x.soldQty} sold)`).join(" | ")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n");

    case "inventory_stock":
      return [
        `📦 **Inventory & Stock Health — ${s.businessName}:**`,
        `• **Catalog Coverage:** ${s.inventory.activeProducts} active items (${s.inventory.totalUnitsInStock} total units)`,
        `• **Out of Stock (${s.inventory.outOfStockCount}):** ${oosList || "None"}`,
        `• **Low Stock (${s.inventory.lowStockCount}):** ${lowList || "None"}`,
        `• **Stock Valuation:** Cost ${m(s.inventory.costValuation)} | Retail ${m(s.inventory.retailValuation)}`,
      ].join("\n");

    case "purchases_suppliers":
      return [
        `🚚 **Purchasing & Supplier Summary — ${s.businessName} (${tf}):**`,
        `• **Purchase Orders / Entries:** ${s.purchases.count} | **Total Spend:** ${m(s.purchases.totalCost)}`,
        s.purchases.topSuppliers.length > 0
          ? `• **Active Suppliers:** ${s.purchases.topSuppliers.join(", ")}`
          : `• *No supplier purchases recorded for ${tf}.*`,
      ].join("\n");

    case "returns_refunds":
      return [
        `↩️ **Returns & Refunds Summary — ${s.businessName} (${tf}):**`,
        `• **Returns Count:** ${s.returns.count} | **Total Refunded:** ${m(s.returns.totalRefund)}`,
        s.returns.topReasons.length > 0
          ? `• **Recorded Reasons:** ${s.returns.topReasons.join(", ")}`
          : `• *No return reasons logged in ${tf}.*`,
      ].join("\n");

    case "customer_udhar":
      return [
        `📒 **Customer Credit / Udhar Summary — ${s.businessName} (${tf}):**`,
        `• **Credit/Udhar Sales Logged (${tf}):** ${s.sales.udharSalesCount} bills totaling **${m(s.sales.udharTotalAmount)}**`,
        `• **Tip:** Track settled vs pending balances inside *Customers & Udhar* and set credit limits to protect cash flow.`,
      ].join("\n");

    case "growth_strategy":
      return [
        `🚀 **Data-Backed Growth Plan for ${s.businessName} (${agentName}):**`,
        topSeller
          ? `• **Expand High-Velocity Combos:** Pair **${topSeller}** with complementary add-ons to raise your **${m(s.sales.averageOrderValue)}** average order value.`
          : `• **Launch Starter Bundles:** Bundle your core items into high-margin combos to lift ticket size.`,
        s.inventory.outOfStockCount > 0
          ? `• **Eliminate Stockout Losses:** Restock **${oosList}** immediately so active demand is captured.`
          : `• **Protect Fast Movers:** Keep stock alerts active at **${s.stockAlertLimit} units** to prevent peak-hour shortages.`,
        s.slowMovingItems.length > 0
          ? `• **Convert Slow Inventory:** Run a 10–15% targeted promo on **${s.slowMovingItems.slice(0, 2).map((x) => x.name).join(", ")}** to free tied-up cash (${m(s.inventory.costValuation)} total stock cost).`
          : `• **Margin Check:** Review your lowest-margin items weekly to keep gross margin above target.`,
      ].join("\n");

    default:
      return [
        `⚡ **${s.businessName} (${agentName}) — Live Analyst Answer (${tf}):**`,
        `• **Sales & Profit:** ${m(s.sales.revenue)} revenue (${s.sales.transactions} orders) | ${m(s.sales.profit)} profit (${s.sales.marginPercent}% margin)`,
        `• **Stock Status:** ${s.inventory.activeProducts} items | ${s.inventory.lowStockCount} low stock | ${s.inventory.outOfStockCount} out of stock`,
        topSeller
          ? `• **Top Performing Item:** ${topSeller}`
          : `• Ask specifically about profit margins, top sellers, purchases, returns, or store workflows for deeper drill-down.`,
      ].join("\n");
  }
}

export class ConversationalIntelligenceService {
  public async generateContextualReply(params: ContextualReplyParams): Promise<ContextualReplyResult> {
    const mode: "analyst" | "knowledge" = params.mode || "analyst";
    const timeframe = params.timeframe || extractRequestedTimeframe(params.query);
    const langRes = detectConversationalLanguage({
      text: params.query,
      selectedLanguage: params.language,
      history: params.conversationHistory,
    });
    const intent = classifyConversationalIntent(params.query, mode);
    const snapshot = buildLiveStoreSnapshot(
      params.businessId,
      timeframe,
      params.dateRange,
      params.businessName
    );

    const lastAssistantReply = [...(params.conversationHistory || [])]
      .reverse()
      .find((m) => m.role === "assistant" && typeof m.content === "string")?.content
      ?.trim();

    let reply = "";
    let usedLlm = false;

    const client = getGeminiClient();
    if (client) {
      try {
        const systemInstruction = [
          `You are GeFlow AI's ${params.agentName} (${params.agentId}) serving "${snapshot.businessName}" (${params.categoryName || "Business"}).`,
          `MODE: ${mode.toUpperCase()} (${
            mode === "analyst"
              ? "Deliver concise, data-backed financial, sales, profit, inventory, return, and operational analysis using ONLY the verified JSON store metrics below."
              : "Explain GeFlow POS, inventory, UoM, tax, roles, stock alerts, and store workflows clearly using the business settings below as examples."
          }).`,
          `CRITICAL LANGUAGE RULE: ${langRes.replyStyleInstruction} Do NOT switch back to English unless the user wrote in English. Target language code: ${langRes.targetLanguage}.`,
          `CRITICAL NON-REPETITION RULE: Answer ONLY the user's specific question directly. NEVER repeat a canned greeting or repeat the previous assistant response. If metrics are 0, state that honestly in ${langRes.targetLanguage}.`,
          `Format cleanly with short bullet points and bold numbers.`,
        ].join("\n");

        const historyContext = (params.conversationHistory || [])
          .slice(-6)
          .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.content}`)
          .join("\n");

        const promptPayload = [
          `VERIFIED STORE SNAPSHOT (${snapshot.businessId}):`,
          JSON.stringify(snapshot),
          params.structuredData ? `SPECIALIZED AGENT COMPUTATION:\n${JSON.stringify(params.structuredData)}` : "",
          historyContext ? `RECENT CONVERSATION:\n${historyContext}` : "",
          `CURRENT USER QUESTION (${langRes.targetLanguage}, ${mode} mode): "${params.query}"`,
        ]
          .filter(Boolean)
          .join("\n\n");

        const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 10_000));
        const llmPromise = client.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: [{ role: "user", parts: [{ text: `${systemInstruction}\n\n${promptPayload}` }] }],
        });

        const response: any = await Promise.race([llmPromise, timeoutPromise]);
        const candidate = typeof response?.text === "string" ? response.text.trim() : "";
        if (candidate && candidate !== lastAssistantReply) {
          reply = candidate;
          usedLlm = true;
        }
      } catch {
        // Fall through to verified deterministic multilingual engine
      }
    }

    if (!reply) {
      reply = buildDeterministicMultilingualReply({
        snapshot,
        intent,
        langRes,
        mode,
        agentName: params.agentName,
        query: params.query,
        structuredData: params.structuredData,
        conversationHistory: params.conversationHistory,
      });
    }

    // Anti-repetition guard: ensure consecutive identical answers never get sent
    if (lastAssistantReply && reply.trim() === lastAssistantReply) {
      const sym = currencySymbolFor(snapshot.currency);
      const extraNote =
        snapshot.slowMovingItems.length > 0
          ? `\n• **Additional Drill-Down (${snapshot.timeframeLabel}):** Watch ${snapshot.slowMovingItems[0].name} (${snapshot.slowMovingItems[0].stock} units in stock, ${snapshot.slowMovingItems[0].soldQty} sold) | Total Discounts: ${sym}${snapshot.sales.discountsGiven.toFixed(2)}.`
          : `\n• **Drill-Down (${snapshot.timeframeLabel}):** Tax Collected: ${sym}${snapshot.sales.taxCollected.toFixed(2)} | Purchases: ${snapshot.purchases.count} (${sym}${snapshot.purchases.totalCost.toFixed(2)}).`;
      reply = `${reply}${extraNote}`;
    }

    return {
      reply,
      targetLanguage: langRes.targetLanguage,
      intent,
      timeframe,
      usedLlm,
      snapshot,
    };
  }
}

export const conversationalIntelligenceService = new ConversationalIntelligenceService();

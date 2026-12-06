import { useState, useEffect, useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import {
  DollarSign,
  ShoppingCart,
  Zap,
  Download,
  FileText,
  Filter,
  History,
  TrendingUp,
  ArrowUpRight,
  ShieldCheck,
  CheckCircle2,
  Clock,
  Sparkles,
  Layers,
  Search,
  ChevronRight,
  ExternalLink,
  Eye,
  Truck,
  Settings,
  PackageX,
  Package,
  AlertTriangle,
  Send,
  Loader2,
  Crown,
} from "lucide-react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import UserPanelGate from "@/components/UserPanelGate";
import { useActiveBusiness } from "@/hooks/useActiveBusiness";
import { fetchSyncedReportsData } from "@/lib/businessSync";
import { supabase } from "@/integrations/supabase/client";
import { isBrowserOnline, resolveEffectiveUserId } from "@/lib/offlineAuth";
import { getOfflineCatalogSnapshot, listOfflineTransactionsByScope } from "@/lib/offlinePosDb";
import {
  getOfflineWorkspaceSnapshot,
  mergeOfflineTransactionsIntoWorkspaceData,
  overlayPendingStockOnProducts,
  saveOfflineWorkspaceSnapshot,
} from "@/lib/offlineDataOverlay";
import { useMoney } from "@/lib/currency";
import { useToast } from "@/hooks/use-toast";
import { ReportsPageSkeleton } from "@/components/ui/PageSkeletons";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ActionRecommendationModal } from "@/components/reports/ActionRecommendationModal";
import { ReportsPdfDialog } from "@/components/reports/ReportsPdfDialog";
import { RecordDetailModal, LedgerItemDetail } from "@/components/reports/RecordDetailModal";
import { AIRestockDetailModal } from "@/components/reports/AIRestockDetailModal";
import { AIReportScheduleModal } from "@/components/reports/AIReportScheduleModal";
import { AIReportDetailModal } from "@/components/reports/AIReportDetailModal";
import {
  getStoredRestockReports,
  SupplierRecommendationReport,
  generateAutoRestockRecommendation,
  GeneratedAIReport,
} from "@/lib/aiReportSchedulerService";

interface DailyTrend {
  date: string;
  revenue: number;
  orders: number;
}

interface CategoryMixItem {
  name: string;
  value: number;
  color: string;
  percentage: number;
}

const CATEGORY_COLORS = [
  "#38bdf8", // Sky blue
  "#c084fc", // Purple
  "#34d399", // Emerald
  "#f59e0b", // Amber
  "#f43f5e", // Rose
  "#60a5fa", // Blue
  "#a78bfa", // Violet
];

export const getReportLogicLabel = (key: string) => {
  switch (key) {
    case "sales_revenue":
      return "Sales & Revenue";
    case "inventory_audit":
      return "Inventory Audit";
    case "profit_margins":
      return "Profit & Margins";
    case "purchases_expenses":
      return "Purchases & Procurement";
    case "tax_ledger":
      return "Tax & Ledger";
    default:
      return "Sales & Revenue";
  }
};

export const getDateRangeLabel = (key: string) => {
  switch (key) {
    case "today":
      return "Today";
    case "yesterday":
      return "Yesterday";
    case "7d":
      return "Last 7 Days";
    case "30d":
      return "Last 30 Days";
    case "month":
      return "This Month";
    case "90d":
      return "Last 3 Months";
    case "year":
      return "This Year";
    case "all":
      return "All Time";
    default:
      return "Last 7 Days";
  }
};

export const computeReportSaleProfit = (sale: any): number => {
  if (sale?.profit !== undefined && sale?.profit !== null && Number.isFinite(Number(sale.profit))) {
    return Number(sale.profit);
  }
  return Number(sale?.total || 0) * 0.28;
};

export const computeReportSaleTax = (sale: any, activeTaxRate: number): number => {
  if (sale?.tax !== undefined && sale?.tax !== null && Number.isFinite(Number(sale.tax))) {
    return Number(sale.tax);
  }
  if (sale?.tax_amount !== undefined && sale?.tax_amount !== null && Number.isFinite(Number(sale.tax_amount))) {
    return Number(sale.tax_amount);
  }
  const rate = Number(activeTaxRate) || 0;
  if (rate <= 0) return 0;
  return Number(sale?.total || 0) * (rate / (100 + rate));
};

export const UserReports = () => {
  const { active, loading: bizLoading } = useActiveBusiness();
  const { format: fmt, taxRate: moneyTaxRate } = useMoney();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [reportLogic, setReportLogic] = useState<string>("sales_revenue");
  const [dateRange, setDateRange] = useState<string>("7d");
  const [loading, setLoading] = useState(true);

  // Filter & Search states for Audit Ledger
  const [ledgerSearch, setLedgerSearch] = useState("");
  const [ledgerStatusFilter, setLedgerStatusFilter] = useState<"all" | "verified" | "pending">("all");
  const [showFilterBar, setShowFilterBar] = useState(false);

  // Audit Tab: "ledger" (live entries), "ai_restock" (procurement sheets)
  const [auditTab, setAuditTab] = useState<"ledger" | "ai_restock">(() => {
    const v = searchParams.get("view");
    if (v === "ai_restock") return "ai_restock";
    return "ledger";
  });

  // AI Restock & Procurement Modals
  const [selectedRestockReport, setSelectedRestockReport] = useState<SupplierRecommendationReport | null>(null);
  const [aiRestockDetailOpen, setAiRestockDetailOpen] = useState(false);
  const [generatingRestock, setGeneratingRestock] = useState(false);

  // AI Report Scheduler & Report Detail Modals
  const [aiScheduleOpen, setAiScheduleOpen] = useState(false);
  const [aiReportDetailOpen, setAiReportDetailOpen] = useState(false);
  const [selectedAIReport, setSelectedAIReport] = useState<GeneratedAIReport | null>(null);

  // AI Persistent Collections
  const [storedRestockReports, setStoredRestockReports] = useState<SupplierRecommendationReport[]>([]);

  // Dialogs & Modals
  const [recommendationOpen, setRecommendationOpen] = useState(false);
  const [pdfDialogOpen, setPdfDialogOpen] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<LedgerItemDetail | null>(null);
  const [recordDetailOpen, setRecordDetailOpen] = useState(false);

  // Database State Collections
  const [dbSales, setDbSales] = useState<any[]>([]);
  const [dbSaleItems, setDbSaleItems] = useState<any[]>([]);
  const [dbProducts, setDbProducts] = useState<any[]>([]);
  const [dbCategories, setDbCategories] = useState<any[]>([]);
  const [dbStockMovements, setDbStockMovements] = useState<any[]>([]);
  const [dbPurchases, setDbPurchases] = useState<any[]>([]);
  const [dbPurchaseItems, setDbPurchaseItems] = useState<any[]>([]);

  const loadAICollections = useCallback(() => {
    if (!active?.id) return;
    setStoredRestockReports(getStoredRestockReports(active.id));
  }, [active?.id]);

  useEffect(() => {
    loadAICollections();
    const handleUpdate = () => loadAICollections();
    window.addEventListener("geflow:ai-restock-created", handleUpdate);
    return () => {
      window.removeEventListener("geflow:ai-restock-created", handleUpdate);
    };
  }, [loadAICollections]);

  // Sync URL view param with auditTab
  useEffect(() => {
    const v = searchParams.get("view");
    if (v === "ai_restock") setAuditTab("ai_restock");
    else if (v === "ai_reports") setAuditTab("ai_reports");
  }, [searchParams]);

  // Load live, fully real-time synchronized data from Supabase (with offline continuity)
  const loadData = useCallback(async () => {
    if (!active) {
      setLoading(false);
      return;
    }
    setLoading(true);

    try {
      const uid = await resolveEffectiveUserId();
      let sData: any[] = [];
      let iData: any[] = [];
      let pData: any[] = [];
      let cData: any[] = [];
      let mData: any[] = [];
      let purData: any[] = [];
      let purItems: any[] = [];
      let usedPreAdjustedCatalogSnapshot = false;

      if (isBrowserOnline()) {
        try {
          const [
            { data: salesData },
            { data: itemsData },
            { data: productsData },
            { data: catData },
            { data: movementsData },
            { data: purchasesData },
            { data: purchaseItemsData },
          ] = await Promise.all([
            supabase
              .from("sales")
              .select("id, total, profit, status, processed_by, created_at, owner_user_id")
              .eq("business_id", active.id)
              .order("created_at", { ascending: false }),
            supabase
              .from("sale_items")
              .select("id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, created_at, owner_user_id"),
            supabase
              .from("products")
              .select("id, name, internal_sku, category_id, retail_price, purchase_cost, stock_units, status")
              .eq("business_id", active.id),
            supabase
              .from("product_categories")
              .select("id, name, parent_id"),
            supabase
              .from("stock_movements")
              .select("id, product_id, quantity, type, reason, note, created_at")
              .eq("business_id", active.id)
              .order("created_at", { ascending: false }),
            supabase
              .from("purchases")
              .select("id, total, status, supplier_name, invoice_ref, entry_date, created_at")
              .eq("business_id", active.id)
              .order("created_at", { ascending: false }),
            supabase
              .from("purchase_items")
              .select("id, purchase_id, product_id, product_name, quantity, purchase_price, sale_price"),
          ]);

          sData = salesData || [];
          iData = itemsData || [];
          pData = productsData || [];
          cData = catData || [];
          mData = movementsData || [];
          purData = purchasesData || [];
          purItems = purchaseItemsData || [];

          // Fallback when direct Supabase queries failed or returned empty datasets
          if (
            (salesData === null && productsData === null) ||
            (sData.length === 0 && pData.length === 0 && purData.length === 0 && mData.length === 0)
          ) {
            const synced = await fetchSyncedReportsData(active.id, active.staff_role || "manager", Boolean(active.is_staff));
            if (
              synced.sales.length > 0 ||
              synced.products.length > 0 ||
              synced.purchases.length > 0 ||
              synced.stock_movements.length > 0
            ) {
              sData = synced.sales;
              iData = synced.sale_items;
              pData = synced.products;
              mData = synced.stock_movements;
              purData = synced.purchases;
              purItems = synced.purchase_items;
              if (synced.categories && synced.categories.length > 0) {
                cData = synced.categories;
              }
            }
          }

          if (
            sData.length > 0 ||
            pData.length > 0 ||
            purData.length > 0 ||
            mData.length > 0
          ) {
            saveOfflineWorkspaceSnapshot(uid, active.id, {
              sales: sData,
              saleItems: iData,
              products: pData,
              categories: cData,
              stockMovements: mData,
              purchases: purData,
              purchaseItems: purItems,
            });
          }
        } catch {
          /* fallback below */
        }
      }

      if (sData.length === 0 && pData.length === 0 && purData.length === 0 && mData.length === 0) {
        const wsSnap = getOfflineWorkspaceSnapshot(uid, active.id);
        if (wsSnap) {
          sData = Array.isArray(wsSnap.sales) ? wsSnap.sales : [];
          iData = Array.isArray(wsSnap.saleItems) ? wsSnap.saleItems : [];
          pData = Array.isArray(wsSnap.products) ? wsSnap.products : [];
          cData = Array.isArray(wsSnap.categories) ? wsSnap.categories : [];
          mData = Array.isArray(wsSnap.stockMovements) ? wsSnap.stockMovements : [];
          purData = Array.isArray(wsSnap.purchases) ? wsSnap.purchases : [];
          purItems = Array.isArray(wsSnap.purchaseItems) ? wsSnap.purchaseItems : [];
        }
        if (pData.length === 0 && uid) {
          const catSnap = await getOfflineCatalogSnapshot(uid, active.id);
          if (catSnap && Array.isArray(catSnap.products) && catSnap.products.length > 0) {
            pData = catSnap.products;
            if (cData.length === 0 && Array.isArray(catSnap.categories)) {
              cData = catSnap.categories;
            }
            usedPreAdjustedCatalogSnapshot = true;
          }
        }
      }

      try {
        const offlineTxs = await listOfflineTransactionsByScope(active.id, uid);
        if (offlineTxs.length > 0) {
          const merged = mergeOfflineTransactionsIntoWorkspaceData({
            sales: sData,
            saleItems: iData,
            offlineTransactions: offlineTxs,
          });
          sData = merged.sales;
          iData = merged.saleItems;
          pData = overlayPendingStockOnProducts(pData, offlineTxs, {
            alreadyAdjusted: usedPreAdjustedCatalogSnapshot,
          });
        }
      } catch {
        /* ignore offline overlay read error */
      }

      setDbSales(sData);
      setDbSaleItems(iData);
      setDbProducts(pData);
      setDbCategories(cData);
      setDbStockMovements(mData);
      setDbPurchases(purData);
      setDbPurchaseItems(purItems);
    } catch (err: any) {
      console.error("Error loading reports realtime data:", err);
    } finally {
      setLoading(false);
    }
  }, [active]);

  useEffect(() => {
    if (!bizLoading) loadData();
  }, [bizLoading, loadData]);

  useEffect(() => {
    const onUpdate = () => loadData();
    window.addEventListener("online", onUpdate);
    window.addEventListener("geflow:sales-updated", onUpdate);
    window.addEventListener("geflow:products-updated", onUpdate);
    window.addEventListener("geflow:stock-updated", onUpdate);
    window.addEventListener("panel:refresh", onUpdate);
    return () => {
      window.removeEventListener("online", onUpdate);
      window.removeEventListener("geflow:sales-updated", onUpdate);
      window.removeEventListener("geflow:products-updated", onUpdate);
      window.removeEventListener("geflow:stock-updated", onUpdate);
      window.removeEventListener("panel:refresh", onUpdate);
    };
  }, [loadData]);

  // Real-time subscriptions across all relevant tables
  useEffect(() => {
    if (!active) return;
    const channelId = `reports_realtime_${active.id}_${Math.random().toString(36).slice(2, 7)}`;
    const ch = supabase
      .channel(channelId)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "sales",
          filter: `business_id=eq.${active.id}`,
        },
        () => loadData()
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "sale_items",
        },
        () => loadData()
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "stock_movements",
          filter: `business_id=eq.${active.id}`,
        },
        () => loadData()
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "purchases",
          filter: `business_id=eq.${active.id}`,
        },
        () => loadData()
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "products",
          filter: `business_id=eq.${active.id}`,
        },
        () => loadData()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(ch);
    };
  }, [active, loadData]);

  // Maps & Indexes for fast joins
  const { productMap, categoryMap, saleItemsMap, purchaseItemsMap } = useMemo(() => {
    const pMap = new Map<string, any>();
    dbProducts.forEach((p) => pMap.set(p.id, p));

    const cMap = new Map<string, string>();
    dbCategories.forEach((c) => cMap.set(c.id, c.name));

    const sItemsMap = new Map<string, any[]>();
    dbSaleItems.forEach((si) => {
      const list = sItemsMap.get(si.sale_id) || [];
      list.push(si);
      sItemsMap.set(si.sale_id, list);
    });

    const pItemsMap = new Map<string, any[]>();
    dbPurchaseItems.forEach((pi) => {
      const list = pItemsMap.get(pi.purchase_id) || [];
      list.push(pi);
      pItemsMap.set(pi.purchase_id, list);
    });

    return { productMap: pMap, categoryMap: cMap, saleItemsMap: sItemsMap, purchaseItemsMap: pItemsMap };
  }, [dbProducts, dbCategories, dbSaleItems, dbPurchaseItems]);

  // Compute KPI metrics, charts & Audit Ledger rows based on real database entries and selected date window
  const { kpis, trendData, categoryMix, auditLedger } = useMemo(() => {
    const now = new Date();
    let startDate: Date;
    let endDate: Date;
    let daysWindow = 7;

    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

    if (dateRange === "today") {
      startDate = startOfToday;
      endDate = endOfToday;
      daysWindow = 1;
    } else if (dateRange === "yesterday") {
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 0, 0, 0, 0);
      endDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 23, 59, 59, 999);
      daysWindow = 1;
    } else if (dateRange === "7d") {
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0, 0);
      endDate = endOfToday;
      daysWindow = 7;
    } else if (dateRange === "30d") {
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29, 0, 0, 0, 0);
      endDate = endOfToday;
      daysWindow = 30;
    } else if (dateRange === "month") {
      startDate = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      endDate = endOfToday;
      daysWindow = Math.max(1, now.getDate());
    } else if (dateRange === "90d") {
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 89, 0, 0, 0, 0);
      endDate = endOfToday;
      daysWindow = 90;
    } else if (dateRange === "year") {
      startDate = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
      endDate = endOfToday;
      daysWindow = 365;
    } else {
      // all
      startDate = new Date(2000, 0, 1, 0, 0, 0, 0);
      endDate = new Date(2099, 11, 31, 23, 59, 59, 999);
      daysWindow = 30;
    }

    // Filter sales strictly within window
    const filteredSales = dbSales.filter((s) => {
      const d = new Date(s.created_at);
      return d >= startDate && d <= endDate && s.status !== "cancelled";
    });

    // Filter purchases strictly within window
    const filteredPurchases = dbPurchases.filter((p) => {
      const d = new Date(p.created_at || p.entry_date || "");
      return d >= startDate && d <= endDate && p.status !== "cancelled";
    });

    // Filter stock movements strictly within window
    const filteredMovements = dbStockMovements.filter((m) => {
      const d = new Date(m.created_at);
      return d >= startDate && d <= endDate;
    });

    // 1. Core Data Aggregations
    const validSales = filteredSales.filter((s) => s.status === "completed" || s.status === "verified");
    const salesForKpi = validSales.length > 0 ? validSales : filteredSales;
    
    const totalRevenue = salesForKpi.reduce((acc, s) => acc + Number(s.total || 0), 0);
    const totalOrders = salesForKpi.length;
    const avgOrderValue = totalOrders > 0 ? totalRevenue / totalOrders : 0;

    // Inventory numbers
    const totalStockUnits = dbProducts.reduce((sum, p) => sum + (Number(p.stock_units) || 0), 0);
    const totalStockValuation = dbProducts.reduce(
      (sum, p) => sum + ((Number(p.stock_units) || 0) * (Number(p.retail_price) || Number(p.purchase_cost) || 0)),
      0
    );
    const totalMovedUnits = filteredMovements.reduce((sum, m) => sum + Math.abs(Number(m.quantity || 1)), 0);

    // Profit numbers (preserve explicit 0 profit values without falsy fallback)
    const totalProfit = salesForKpi.reduce((acc, s) => acc + computeReportSaleProfit(s), 0);
    const overallProfitMargin = totalRevenue > 0 ? (totalProfit / totalRevenue) * 100 : 0;
    const totalCogs = Math.max(0, totalRevenue - totalProfit);

    // Purchases numbers
    const totalPurchasesSpend = filteredPurchases.reduce((acc, p) => acc + Number(p.total || p.total_amount || 0), 0);
    const totalPurchaseInvoices = filteredPurchases.length;
    const avgPurchaseTicket = totalPurchaseInvoices > 0 ? totalPurchasesSpend / totalPurchaseInvoices : 0;

    // Tax numbers: respect business settings / default_tax (fallback strictly 0, never fabricated 8.5%)
    const activeTaxRate = Number(moneyTaxRate ?? active?.default_tax ?? 0);
    const totalTaxCollected = salesForKpi.reduce(
      (acc, s) => acc + computeReportSaleTax(s, activeTaxRate),
      0
    );
    const taxableSalesVolume = totalRevenue;

    // 2. Trend Days Map based on Selected Report Logic
    const daysMap = new Map<string, { revenue: number; orders: number }>();
    for (let i = daysWindow - 1; i >= 0; i--) {
      const d = new Date();
      d.setDate(now.getDate() - i);
      const label = d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
      daysMap.set(label, { revenue: 0, orders: 0 });
    }

    if (reportLogic === "inventory_audit") {
      filteredMovements.forEach((m) => {
        const d = new Date(m.created_at);
        const label = d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
        const existing = daysMap.get(label) || { revenue: 0, orders: 0 };
        existing.revenue += Math.abs(Number(m.quantity || 1));
        existing.orders += 1;
        daysMap.set(label, existing);
      });
    } else if (reportLogic === "profit_margins") {
      salesForKpi.forEach((s) => {
        const d = new Date(s.created_at);
        const label = d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
        const existing = daysMap.get(label) || { revenue: 0, orders: 0 };
        existing.revenue += computeReportSaleProfit(s);
        existing.orders += 1;
        daysMap.set(label, existing);
      });
    } else if (reportLogic === "purchases_expenses") {
      filteredPurchases.forEach((p) => {
        const d = new Date(p.created_at || p.entry_date || "");
        const label = d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
        const existing = daysMap.get(label) || { revenue: 0, orders: 0 };
        existing.revenue += Number(p.total || p.total_amount || 0);
        existing.orders += 1;
        daysMap.set(label, existing);
      });
    } else if (reportLogic === "tax_ledger") {
      salesForKpi.forEach((s) => {
        const d = new Date(s.created_at);
        const label = d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
        const existing = daysMap.get(label) || { revenue: 0, orders: 0 };
        existing.revenue += computeReportSaleTax(s, activeTaxRate);
        existing.orders += 1;
        daysMap.set(label, existing);
      });
    } else {
      // Sales & Revenue (default)
      salesForKpi.forEach((s) => {
        const d = new Date(s.created_at);
        const label = d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
        const existing = daysMap.get(label) || { revenue: 0, orders: 0 };
        existing.revenue += Number(s.total || 0);
        existing.orders += 1;
        daysMap.set(label, existing);
      });
    }

    const trendData: DailyTrend[] = Array.from(daysMap.entries()).map(([date, val]) => ({
      date,
      revenue: Math.round(val.revenue * 100) / 100,
      orders: val.orders,
    }));

    // 3. Category Mix adapted to Report Logic
    const categoryTotals = new Map<string, number>();

    if (reportLogic === "purchases_expenses") {
      // Breakdown by supplier
      filteredPurchases.forEach((p) => {
        const sup = (p.supplier_name || "Direct Supplier").toUpperCase();
        categoryTotals.set(sup, (categoryTotals.get(sup) || 0) + Number(p.total || p.total_amount || 0));
      });
    } else if (reportLogic === "inventory_audit") {
      // Breakdown by inventory categories
      dbProducts.forEach((p) => {
        const catName = ((p.category_id && categoryMap.get(p.category_id)) || "General Inventory").toUpperCase();
        const val = Number(p.stock_units || 0) * Number(p.retail_price || p.purchase_cost || 0);
        categoryTotals.set(catName, (categoryTotals.get(catName) || 0) + val);
      });
    } else if (reportLogic === "profit_margins") {
      // Breakdown by profit per category
      salesForKpi.forEach((s) => {
        const items = saleItemsMap.get(s.id) || [];
        if (items.length > 0) {
          items.forEach((item) => {
            const product = item.product_id ? productMap.get(item.product_id) : null;
            const catName = ((product?.category_id && categoryMap.get(product.category_id)) || "General Retail").toUpperCase();
            const prof = (Number(item.quantity || 1) * Number(item.unit_price || 0)) - (Number(item.quantity || 1) * Number(item.unit_cost || 0));
            categoryTotals.set(catName, (categoryTotals.get(catName) || 0) + Math.max(0, prof));
          });
        }
      });
    } else {
      // Sales & Revenue or Tax
      if (salesForKpi.length > 0) {
        salesForKpi.forEach((s) => {
          const items = saleItemsMap.get(s.id) || [];
          if (items.length > 0) {
            items.forEach((item) => {
              const product = item.product_id ? productMap.get(item.product_id) : null;
              const catName = ((product?.category_id && categoryMap.get(product.category_id)) || "General Retail").toUpperCase();
              const subtotal = Number(item.quantity || 1) * Number(item.unit_price || 0);
              categoryTotals.set(catName, (categoryTotals.get(catName) || 0) + (subtotal || Number(s.total || 0)));
            });
          } else {
            categoryTotals.set("DIRECT SALES", (categoryTotals.get("DIRECT SALES") || 0) + Number(s.total || 0));
          }
        });
      } else if (dbProducts.length > 0) {
        dbProducts.forEach((p) => {
          const catName = ((p.category_id && categoryMap.get(p.category_id)) || "General Inventory").toUpperCase();
          const val = Number(p.stock_units || 0) * Number(p.retail_price || 0);
          categoryTotals.set(catName, (categoryTotals.get(catName) || 0) + val);
        });
      }
    }

    const totalMixValue = Array.from(categoryTotals.values()).reduce((a, b) => a + b, 0) || 1;
    const categoryMix: CategoryMixItem[] = categoryTotals.size === 0
      ? []
      : Array.from(categoryTotals.entries())
          .slice(0, 5)
          .map(([name, val], idx) => ({
            name,
            value: val,
            color: CATEGORY_COLORS[idx % CATEGORY_COLORS.length],
            percentage: Math.max(1, Math.round((val / totalMixValue) * 100)),
          }));

    // 4. Report KPIs Metadata Block
    let kpisData = {
      totalRevenue,
      totalOrders,
      avgOrderValue,
      kpi1Title: `TOTAL REVENUE (${getDateRangeLabel(dateRange)})`,
      kpi1Value: fmt(totalRevenue),
      kpi1Badge: "Live Sales",
      kpi1BadgeClass: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
      kpi1Icon: DollarSign,
      kpi1IconClass: "bg-emerald-500/10 text-emerald-500",

      kpi2Title: "TOTAL ORDERS",
      kpi2Value: `${totalOrders}`,
      kpi2Badge: `${totalOrders} Transactions`,
      kpi2BadgeClass: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
      kpi2Icon: ShoppingCart,
      kpi2IconClass: "bg-sky-500/10 text-sky-500",

      kpi3Title: "AVG ORDER VALUE",
      kpi3Value: fmt(avgOrderValue),
      kpi3Badge: "Avg Yield",
      kpi3BadgeClass: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
      kpi3Icon: Zap,
      kpi3IconClass: "bg-amber-500/10 text-amber-500",

      chartTitle: "Revenue Stream Trend",
      chartSubtitle: "Realtime daily sales performance from verified database transactions.",
      chartBadge: fmt(totalRevenue),
      chartColor: "#38bdf8",
      chartTooltipPrefix: "Revenue: ",
    };

    if (reportLogic === "inventory_audit") {
      kpisData = {
        totalRevenue,
        totalOrders,
        avgOrderValue,
        kpi1Title: "TOTAL STOCK VALUATION",
        kpi1Value: fmt(totalStockValuation),
        kpi1Badge: `${dbProducts.length} SKUs Catalog`,
        kpi1BadgeClass: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
        kpi1Icon: Package,
        kpi1IconClass: "bg-emerald-500/10 text-emerald-500",

        kpi2Title: "TOTAL UNITS ON HAND",
        kpi2Value: `${totalStockUnits.toLocaleString()} units`,
        kpi2Badge: "Current Inventory",
        kpi2BadgeClass: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
        kpi2Icon: Layers,
        kpi2IconClass: "bg-sky-500/10 text-sky-500",

        kpi3Title: "STOCK MOVEMENTS IN WINDOW",
        kpi3Value: `${filteredMovements.length} events`,
        kpi3Badge: `${totalMovedUnits} units flow`,
        kpi3BadgeClass: "bg-purple-500/15 text-purple-600 dark:text-purple-400",
        kpi3Icon: History,
        kpi3IconClass: "bg-purple-500/10 text-purple-500",

        chartTitle: "Inventory Stock Turnover & Movement",
        chartSubtitle: "Daily unit turnover, restock arrivals, and counter dispatch logs.",
        chartBadge: `${totalMovedUnits} units moved`,
        chartColor: "#10b981",
        chartTooltipPrefix: "Units Moved: ",
      };
    } else if (reportLogic === "profit_margins") {
      kpisData = {
        totalRevenue,
        totalOrders,
        avgOrderValue,
        kpi1Title: `NET GROSS PROFIT (${getDateRangeLabel(dateRange)})`,
        kpi1Value: fmt(totalProfit),
        kpi1Badge: `${overallProfitMargin.toFixed(1)}% Margin`,
        kpi1BadgeClass: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
        kpi1Icon: TrendingUp,
        kpi1IconClass: "bg-emerald-500/10 text-emerald-500",

        kpi2Title: "PROFIT MARGIN RATE",
        kpi2Value: `${overallProfitMargin.toFixed(1)}%`,
        kpi2Badge: "Gross Margin",
        kpi2BadgeClass: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
        kpi2Icon: Zap,
        kpi2IconClass: "bg-amber-500/10 text-amber-500",

        kpi3Title: "TOTAL COST OF GOODS (COGS)",
        kpi3Value: fmt(totalCogs),
        kpi3Badge: "Inventory Cost",
        kpi3BadgeClass: "bg-rose-500/15 text-rose-600 dark:text-rose-400",
        kpi3Icon: DollarSign,
        kpi3IconClass: "bg-rose-500/10 text-rose-500",

        chartTitle: "Daily Net Profit Generation",
        chartSubtitle: "Real store profit generated after deducting inventory purchase costs.",
        chartBadge: fmt(totalProfit),
        chartColor: "#f59e0b",
        chartTooltipPrefix: "Profit: ",
      };
    } else if (reportLogic === "purchases_expenses") {
      kpisData = {
        totalRevenue,
        totalOrders,
        avgOrderValue,
        kpi1Title: "TOTAL PROCUREMENT EXPENSE",
        kpi1Value: fmt(totalPurchasesSpend),
        kpi1Badge: `${totalPurchaseInvoices} Invoices`,
        kpi1BadgeClass: "bg-purple-500/15 text-purple-600 dark:text-purple-400",
        kpi1Icon: ShoppingCart,
        kpi1IconClass: "bg-purple-500/10 text-purple-500",

        kpi2Title: "PURCHASE INVOICES",
        kpi2Value: `${totalPurchaseInvoices}`,
        kpi2Badge: "Supplier Invoices",
        kpi2BadgeClass: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
        kpi2Icon: FileText,
        kpi2IconClass: "bg-sky-500/10 text-sky-500",

        kpi3Title: "AVG PROCUREMENT TICKET",
        kpi3Value: fmt(avgPurchaseTicket),
        kpi3Badge: "Avg Spend",
        kpi3BadgeClass: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400",
        kpi3Icon: DollarSign,
        kpi3IconClass: "bg-indigo-500/10 text-indigo-500",

        chartTitle: "Procurement & Purchase Invoicing Flow",
        chartSubtitle: "Timeline of supplier restocking expenditures and procurement orders.",
        chartBadge: fmt(totalPurchasesSpend),
        chartColor: "#8b5cf6",
        chartTooltipPrefix: "Procurement: ",
      };
    } else if (reportLogic === "tax_ledger") {
      kpisData = {
        totalRevenue,
        totalOrders,
        avgOrderValue,
        kpi1Title: "TOTAL TAX ACCRUED",
        kpi1Value: fmt(totalTaxCollected),
        kpi1Badge: `${activeTaxRate}% Default Rate`,
        kpi1BadgeClass: "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400",
        kpi1Icon: ShieldCheck,
        kpi1IconClass: "bg-indigo-500/10 text-indigo-500",

        kpi2Title: "TAXABLE SALES REVENUE",
        kpi2Value: fmt(taxableSalesVolume),
        kpi2Badge: `${totalOrders} Orders`,
        kpi2BadgeClass: "bg-sky-500/15 text-sky-600 dark:text-sky-400",
        kpi2Icon: DollarSign,
        kpi2IconClass: "bg-sky-500/10 text-sky-500",

        kpi3Title: "EFFECTIVE TAX COMPLIANCE",
        kpi3Value: `${activeTaxRate}%`,
        kpi3Badge: "Configured Standard",
        kpi3BadgeClass: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400",
        kpi3Icon: Zap,
        kpi3IconClass: "bg-emerald-500/10 text-emerald-500",

        chartTitle: "Sales Tax / VAT Collection Timeline",
        chartSubtitle: "Daily sales tax accrual ready for compliance filing.",
        chartBadge: fmt(totalTaxCollected),
        chartColor: "#6366f1",
        chartTooltipPrefix: "Tax Collected: ",
      };
    }

    // 4. Build Audit Ledger Rows based on selected Report Logic
    let auditLedger: LedgerItemDetail[] = [];

    if (reportLogic === "inventory_audit") {
      // Stock Movements strictly within date window
      auditLedger = filteredMovements.map((sm, idx) => {
        const product = productMap.get(sm.product_id);
        const catName = (product?.category_id && categoryMap.get(product.category_id)) || "Inventory Movement";
        const qty = Math.abs(Number(sm.quantity || 1));
        const unitVal = Number(product?.retail_price || product?.purchase_cost || 0);
        const total = qty * unitVal;

        return {
          id: sm.id,
          rawId: sm.id,
          recordId: `REC-STK-${sm.id.slice(0, 6).toUpperCase()}`,
          sourceType: "movement",
          category: catName.toUpperCase(),
          volume: qty,
          unitVal: unitVal > 0 ? unitVal : 1,
          totalNet: total > 0 ? total : qty * 10,
          status: "verified",
          date: sm.created_at,
          notes: sm.reason || sm.note || `Movement type: ${sm.type}`,
          lineItems: [
            {
              id: sm.id,
              productName: product?.name || "Inventory Adjustment Item",
              quantity: qty,
              unitPrice: unitVal,
              unitCost: Number(product?.purchase_cost || 0),
              subtotal: total,
              sku: product?.sku || null,
            },
          ],
        };
      });
    } else if (reportLogic === "purchases_expenses") {
      // Purchases Ledger strictly within date window
      auditLedger = filteredPurchases.map((p) => {
        const items = purchaseItemsMap.get(p.id) || [];
        const totalQty = items.reduce((sum, it) => sum + Number(it.quantity || 1), 0) || 1;
        const totalNet = Number(p.total || 0);
        const unitVal = totalQty > 0 ? totalNet / totalQty : totalNet;

        return {
          id: p.id,
          rawId: p.id,
          recordId: `REC-PUR-${p.id.slice(0, 6).toUpperCase()}`,
          sourceType: "purchase",
          category: (p.supplier_name || "Procurement").toUpperCase(),
          volume: totalQty,
          unitVal: Math.round(unitVal * 100) / 100,
          totalNet,
          status: p.status === "completed" || p.status === "received" ? "verified" : "pending",
          date: p.created_at,
          processedBy: p.supplier_name || "Supplier Direct",
          notes: p.invoice_ref ? `Invoice Ref: ${p.invoice_ref}` : null,
          lineItems: items.map((it) => ({
            id: it.id,
            productName: it.product_name || "Purchase Item",
            quantity: Number(it.quantity || 1),
            unitPrice: Number(it.purchase_price ?? it.unit_cost ?? 0),
            unitCost: Number(it.purchase_price ?? it.unit_cost ?? 0),
            subtotal: Number(it.subtotal ?? (Number(it.quantity || 1) * Number(it.purchase_price ?? it.unit_cost ?? 0))),
          })),
        };
      });
    } else {
      // Sales & Revenue, Profit Margins, Tax Ledger
      auditLedger = filteredSales.map((s) => {
        const items = saleItemsMap.get(s.id) || [];
        const totalQty = items.reduce((sum, it) => sum + Number(it.quantity || 1), 0) || 1;
        const totalNet = Number(s.total || 0);
        const unitVal = totalQty > 0 ? totalNet / totalQty : totalNet;

        // Determine dominant category from line items
        let dominantCat = "GENERAL RETAIL";
        if (items.length > 0 && items[0].product_id) {
          const prod = productMap.get(items[0].product_id);
          if (prod?.category_id && categoryMap.get(prod.category_id)) {
            dominantCat = categoryMap.get(prod.category_id)!.toUpperCase();
          } else if (items[0].product_name) {
            dominantCat = items[0].product_name.toUpperCase();
          }
        }

        const isVerified = s.status === "completed" || s.status === "verified";

        return {
          id: s.id,
          rawId: s.id,
          recordId: `REC-SLS-${s.id.slice(0, 6).toUpperCase()}`,
          sourceType: "sale",
          category: dominantCat,
          volume: totalQty,
          unitVal: Math.round(unitVal * 100) / 100,
          totalNet,
          profit: Number(s.profit || 0),
          status: isVerified ? "verified" : "pending",
          date: s.created_at,
          processedBy: s.processed_by || "Main Register Terminal",
          businessName: active?.business_name,
          lineItems: items.map((it) => {
            const prod = it.product_id ? productMap.get(it.product_id) : null;
            const sub = Number(it.quantity || 1) * Number(it.unit_price || 0);
            return {
              id: it.id,
              productName: it.product_name || prod?.name || "Sold Product",
              quantity: Number(it.quantity || 1),
              unitPrice: Number(it.unit_price || 0),
              unitCost: Number(it.unit_cost || prod?.purchase_cost || 0),
              subtotal: sub,
              sku: prod?.sku || null,
            };
          }),
        };
      });
    }

    return {
      kpis: kpisData,
      trendData,
      categoryMix,
      auditLedger,
    };
  }, [
    dbSales,
    dbProducts,
    dbStockMovements,
    dbPurchases,
    saleItemsMap,
    purchaseItemsMap,
    productMap,
    categoryMap,
    dateRange,
    reportLogic,
    active?.business_name,
    active?.default_tax,
    moneyTaxRate,
  ]);

  // Filtered Audit Ledger rows (search & status)
  const filteredLedger = useMemo(() => {
    return auditLedger.filter((row) => {
      if (ledgerStatusFilter !== "all" && row.status !== ledgerStatusFilter) return false;
      if (ledgerSearch.trim()) {
        const q = ledgerSearch.toLowerCase();
        return (
          row.recordId.toLowerCase().includes(q) ||
          row.category.toLowerCase().includes(q) ||
          String(row.totalNet).includes(q) ||
          (row.processedBy && row.processedBy.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [auditLedger, ledgerStatusFilter, ledgerSearch]);

  // Open Detailed Popup Record
  const handleOpenRecordDetail = (record: LedgerItemDetail) => {
    setSelectedRecord(record);
    setRecordDetailOpen(true);
  };

  // Export CSV
  const handleExportCSV = () => {
    if (auditLedger.length === 0) {
      toast({
        title: "No Data to Export",
        description: "There are currently no ledger records in this date window.",
        variant: "destructive",
      });
      return;
    }

    let csv = "Record Identity,Category,Volume,Unit Value,Total Net,Profit,Status,Date\n";
    auditLedger.forEach((r) => {
      csv += `"${r.recordId}","${r.category}",${r.volume},${r.unitVal},${r.totalNet},${r.profit || 0},"${r.status}","${r.date}"\n`;
    });

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `geflow_audit_ledger_${reportLogic}_${dateRange}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);

    toast({
      title: "Ledger Exported",
      description: "Realtime compliance ledger downloaded successfully as CSV.",
    });
  };


  const handleAnalyzeRestock = async () => {
    if (!active?.id) return;
    setGeneratingRestock(true);
    try {
      const restock = await generateAutoRestockRecommendation(active.id, active.business_name || "Business");
      if (restock) {
        setSelectedRestockReport(restock);
        setAiRestockDetailOpen(true);
        setAuditTab("ai_restock");
        loadAICollections();
        toast({
          title: "AI Restock Analysis Completed",
          description: `${restock.itemsCount} low/out-of-stock products identified with nearby supplier contacts.`,
        });
      } else {
        toast({
          title: "Stock Levels Optimal",
          description: "All products are currently above their warning thresholds.",
        });
      }
    } catch (e) {
      console.error("Failed to run restock recommendation", e);
      toast({
        title: "Analysis Failed",
        description: "Could not compile restock recommendations at this time.",
        variant: "destructive",
      });
    } finally {
      setGeneratingRestock(false);
    }
  };

  const handleApproveRestockReport = (reportId: string) => {
    if (!active?.id) return;
    const existing = getStoredRestockReports(active.id);
    const updated = existing.map((r) => (r.id === reportId ? { ...r, status: "approved" as const } : r));
    localStorage.setItem(`geflow_ai_restock_reports_${active.id}`, JSON.stringify(updated));
    setStoredRestockReports(updated);
    if (selectedRestockReport && selectedRestockReport.id === reportId) {
      setSelectedRestockReport({ ...selectedRestockReport, status: "approved" });
    }
  };

  if ((bizLoading && !active) || (loading && dbProducts.length === 0 && dbSaleItems.length === 0)) {
    return (
      <UserPanelGate pageTitle="Reports" module="reports">
        <ReportsPageSkeleton />
      </UserPanelGate>
    );
  }

  return (
    <UserPanelGate pageTitle="Reports" module="reports">
      <div className="space-y-6 w-full min-w-0 pb-12">
        {/* Top Controls Bar */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          {/* Left: Logic & Date Selectors */}
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-wrap w-full sm:w-auto min-w-0">
            <div className="w-full sm:w-auto min-w-0">
              <label className="text-[10px] font-bold tracking-widest text-muted-foreground uppercase block mb-1.5">
                REPORT LOGIC
              </label>
              <Select value={reportLogic} onValueChange={setReportLogic}>
                <SelectTrigger className="w-full sm:w-48 h-10 rounded-xl bg-card border-border text-xs font-semibold">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="text-xs">
                  <SelectItem value="sales_revenue">Sales & Revenue</SelectItem>
                  <SelectItem value="inventory_audit">Inventory Audit</SelectItem>
                  <SelectItem value="profit_margins">Profit & Margins</SelectItem>
                  <SelectItem value="purchases_expenses">Purchases & Expenses</SelectItem>
                  <SelectItem value="tax_ledger">Tax & Compliance</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="w-full sm:w-auto min-w-0">
              <label className="text-[10px] font-bold tracking-widest text-muted-foreground uppercase block mb-1.5">
                DATE RANGE
              </label>
              <Select value={dateRange} onValueChange={setDateRange}>
                <SelectTrigger className="w-full sm:w-40 h-10 rounded-xl bg-card border-border text-xs font-semibold">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="text-xs">
                  <SelectItem value="today">Today</SelectItem>
                  <SelectItem value="yesterday">Yesterday</SelectItem>
                  <SelectItem value="7d">Last 7 Days</SelectItem>
                  <SelectItem value="30d">Last 30 Days</SelectItem>
                  <SelectItem value="month">This Month</SelectItem>
                  <SelectItem value="90d">Last 3 Months</SelectItem>
                  <SelectItem value="year">This Year</SelectItem>
                  <SelectItem value="all">All Time</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Live Database Sync Badge */}
            <div className="hidden md:flex items-center gap-1.5 self-end pb-2 px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-500 text-[11px] font-bold border border-emerald-500/20">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              <span>Realtime Ledger Synced</span>
            </div>
          </div>

          {/* Right: Export & AI CTAs */}
          <div className="mobile-cta-row sm:flex-wrap shrink-0">
            <Button
              variant="outline"
              onClick={handleExportCSV}
              className="cta-btn-outline h-8 sm:h-10 px-2.5 sm:px-4 rounded-xl text-[11px] sm:text-xs font-bold border-border bg-card hover:bg-muted text-foreground whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1 sm:mr-2 shrink-0" /> Export CSV
            </Button>
            <Button
              onClick={() => setPdfDialogOpen(true)}
              className="cta-btn h-8 sm:h-10 px-2.5 sm:px-4 rounded-xl text-[11px] sm:text-xs font-bold bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 whitespace-nowrap shrink-0"
            >
              <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1 sm:mr-2 shrink-0" /> Generate PDF
            </Button>
          </div>
        </div>

        {/* 3 Top KPI Cards */}
        <div className="stories-slider md:grid-cols-3 gap-3 sm:gap-5 min-w-0">
          {/* Card 1 */}
          <div className="glass-card card-glow-emerald animate-enter stagger-1 group p-3.5 sm:p-5 rounded-2xl space-y-2.5 sm:space-y-3 relative overflow-hidden">
            <div className="flex items-center justify-between gap-2">
              <div className={`w-8 h-8 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center font-bold text-base sm:text-lg shrink-0 transition-transform duration-300 group-hover:scale-110 ${kpis.kpi1IconClass || "bg-emerald-500/10 text-emerald-500"}`}>
                {kpis.kpi1Icon ? <kpis.kpi1Icon className="w-4 h-4 sm:w-5 sm:h-5" /> : <DollarSign className="w-4 h-4 sm:w-5 sm:h-5" />}
              </div>
              <span className={`text-[10px] sm:text-xs font-semibold px-2 sm:px-2.5 py-0.5 rounded-full truncate ${kpis.kpi1BadgeClass || "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"}`}>
                {kpis.kpi1Badge || "Live Data"}
              </span>
            </div>
            <div>
              <p className="text-[10px] sm:text-[11px] font-bold tracking-wider text-muted-foreground uppercase truncate">
                {kpis.kpi1Title || `TOTAL REVENUE (${getDateRangeLabel(dateRange)})`}
              </p>
              <p className="text-xl sm:text-3xl font-extrabold text-foreground tracking-tight mt-0.5 font-mono truncate">
                {kpis.kpi1Value || fmt(kpis.totalRevenue)}
              </p>
            </div>
          </div>

          {/* Card 2 */}
          <div className="glass-card card-glow-sky animate-enter stagger-2 group p-3.5 sm:p-5 rounded-2xl space-y-2.5 sm:space-y-3 relative overflow-hidden">
            <div className="flex items-center justify-between gap-2">
              <div className={`w-8 h-8 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 ${kpis.kpi2IconClass || "bg-sky-500/10 text-sky-500"}`}>
                {kpis.kpi2Icon ? <kpis.kpi2Icon className="w-4 h-4 sm:w-5 sm:h-5" /> : <ShoppingCart className="w-4 h-4 sm:w-5 sm:h-5" />}
              </div>
              <span className={`text-[10px] sm:text-xs font-semibold px-2 sm:px-2.5 py-0.5 rounded-full truncate ${kpis.kpi2BadgeClass || "bg-sky-500/15 text-sky-600 dark:text-sky-400"}`}>
                {kpis.kpi2Badge || `${kpis.totalOrders} Transactions`}
              </span>
            </div>
            <div>
              <p className="text-[10px] sm:text-[11px] font-bold tracking-wider text-muted-foreground uppercase truncate">
                {kpis.kpi2Title || "TOTAL ORDERS"}
              </p>
              <p className="text-xl sm:text-3xl font-extrabold text-foreground tracking-tight mt-0.5 font-mono truncate">
                {kpis.kpi2Value || `${kpis.totalOrders}`}
              </p>
            </div>
          </div>

          {/* Card 3 */}
          <div className="glass-card card-glow-amber animate-enter stagger-3 group p-3.5 sm:p-5 rounded-2xl space-y-2.5 sm:space-y-3 relative overflow-hidden">
            <div className="flex items-center justify-between gap-2">
              <div className={`w-8 h-8 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 ${kpis.kpi3IconClass || "bg-amber-500/10 text-amber-500"}`}>
                {kpis.kpi3Icon ? <kpis.kpi3Icon className="w-4 h-4 sm:w-5 sm:h-5" /> : <Zap className="w-4 h-4 sm:w-5 sm:h-5" />}
              </div>
              <span className={`text-[10px] sm:text-xs font-semibold px-2 sm:px-2.5 py-0.5 rounded-full truncate ${kpis.kpi3BadgeClass || "bg-amber-500/15 text-amber-600 dark:text-amber-400"}`}>
                {kpis.kpi3Badge || "Avg Yield"}
              </span>
            </div>
            <div>
              <p className="text-[10px] sm:text-[11px] font-bold tracking-wider text-muted-foreground uppercase truncate">
                {kpis.kpi3Title || "AVG ORDER VALUE"}
              </p>
              <p className="text-xl sm:text-3xl font-extrabold text-foreground tracking-tight mt-0.5 font-mono truncate">
                {kpis.kpi3Value || fmt(kpis.avgOrderValue)}
              </p>
            </div>
          </div>
        </div>

        {/* Middle Section: Left (Chart) & Right (Category Mix & AI Prediction) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Chart Card (8 cols) */}
          <div className="premium-card card-glow-sky animate-enter lg:col-span-8 p-5 sm:p-6 rounded-2xl flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-lg sm:text-xl font-bold tracking-tight text-foreground">
                    {kpis.chartTitle || "Revenue Stream"}
                  </h3>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {kpis.chartSubtitle || "Realtime daily performance trends from verified database ledger entries."}
                  </p>
                </div>
                <span className="text-xs font-bold font-mono px-2.5 py-1 rounded-lg bg-sky-500/10 text-sky-500 border border-sky-500/20">
                  {kpis.chartBadge || fmt(kpis.totalRevenue)}
                </span>
              </div>
            </div>

            {/* Recharts Area Chart */}
            <div className="h-[280px] sm:h-[320px] w-full mt-4">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={trendData}
                  margin={{ top: 15, right: 10, left: -15, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="trendGradient" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={kpis.chartColor || "#38bdf8"} stopOpacity={0.35} />
                      <stop offset="95%" stopColor={kpis.chartColor || "#38bdf8"} stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="currentColor"
                    className="text-border/40"
                  />
                  <XAxis
                    dataKey="date"
                    tickLine={false}
                    axisLine={false}
                    tick={{ fontSize: 10, fill: "currentColor" }}
                    className="text-muted-foreground"
                    dy={8}
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    tick={{ fontSize: 10, fill: "currentColor" }}
                    className="text-muted-foreground"
                    tickFormatter={(v) => (v >= 1000 ? `${v / 1000}k` : `${v}`)}
                  />
                  <Tooltip
                    content={({ active, payload, label }) => {
                      if (active && payload && payload.length) {
                        return (
                          <div className="bg-popover border border-border p-2.5 rounded-xl shadow-md text-xs">
                            <p className="font-bold text-foreground">{label}</p>
                            <p className="font-semibold mt-0.5" style={{ color: kpis.chartColor || "#38bdf8" }}>
                              {kpis.chartTooltipPrefix || "Volume: "}
                              {reportLogic === "inventory_audit" ? `${payload[0].value} units` : fmt(Number(payload[0].value))}
                            </p>
                            {payload[0].payload.orders !== undefined && (
                              <p className="text-[10px] text-muted-foreground">
                                Events: {payload[0].payload.orders}
                              </p>
                            )}
                          </div>
                        );
                      }
                      return null;
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    stroke={kpis.chartColor || "#38bdf8"}
                    strokeWidth={3}
                    fillOpacity={1}
                    fill="url(#trendGradient)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Right Column: Category Mix (Top) + AI Prediction (Bottom) (4 cols) */}
          <div className="lg:col-span-4 flex flex-col gap-5">
            {/* Category Mix Card */}
            <div className="premium-card card-glow-violet animate-enter p-5 sm:p-6 rounded-2xl space-y-4">
              <div>
                <h3 className="text-lg font-bold tracking-tight text-foreground">
                  Category Mix
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Actual revenue and volume contribution by category.
                </p>
              </div>

              {/* Segmented Horizontal Bars */}
              <div className="space-y-2 pt-1">
                <div className="space-y-2">
                  {categoryMix.map((cat, idx) => (
                    <div key={idx} className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-muted-foreground font-medium capitalize text-[10px]">
                          {cat.name.toLowerCase()}
                        </span>
                        <span className="font-bold text-foreground font-mono text-[10px]">
                          {cat.percentage}%
                        </span>
                      </div>
                      <div className="h-4 w-full bg-muted/30 rounded-md overflow-hidden flex">
                        <div
                          className="h-full rounded-md transition-all duration-500"
                          style={{
                            width: `${cat.percentage}%`,
                            backgroundColor: cat.color,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {/* Legend List */}
                <div className="pt-3 border-t border-border space-y-2">
                  {categoryMix.map((cat, idx) => (
                    <div key={idx} className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: cat.color }}
                        />
                        <span className="font-bold text-muted-foreground text-[10px] tracking-wider uppercase">
                          {cat.name}
                        </span>
                      </div>
                      <span className="font-bold text-foreground text-xs font-mono">
                        {fmt(cat.value)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* AI Prediction Card - Strictly excluded from floating/animation */}
            <div data-ai-demo="true" className="p-5 rounded-2xl bg-sky-500/5 dark:bg-sky-950/25 border border-sky-500/20 shadow-xs relative overflow-hidden space-y-3">
              <Zap className="w-14 h-14 text-sky-500/15 absolute -top-2 -right-2 pointer-events-none" />

              <div className="space-y-1">
                <span className="text-[10px] font-bold tracking-widest text-sky-500 uppercase">
                  AI PREDICTION & OPTIMIZATION
                </span>
                <h4 className="text-base font-bold text-foreground">
                  Inventory Shift Projected
                </h4>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Based on recent transaction patterns, demand across primary inventory groups is projected to increase by +18% over the next cycle.
                </p>
              </div>

              <Button
                variant="outline"
                onClick={() => setRecommendationOpen(true)}
                className="w-full h-9 rounded-xl bg-card dark:bg-card/80 hover:bg-muted text-foreground font-bold text-xs border border-border shadow-xs"
              >
                Action Recommendation
              </Button>
            </div>
          </div>
        </div>

        {/* Bottom Section: Audit Ledger & AI Reports */}
        <div className="premium-card card-glow-sky animate-enter p-5 sm:p-6 rounded-2xl space-y-4">
          {/* Top Header & Tab Navigation */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-border">
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-lg sm:text-xl font-bold tracking-tight text-foreground">
                  Audit Ledger & Intelligence Hub
                </h3>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                Granular transaction audit entries, scheduled AI business reports, and automated supplier procurement sheets.
              </p>
            </div>

            {/* Audit Tab Switcher */}
            <div className="flex items-center gap-1.5 p-1 rounded-xl bg-muted/60 border border-border self-start sm:self-auto flex-wrap">
              <button
                type="button"
                onClick={() => setAuditTab("ledger")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                  auditTab === "ledger"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Live Ledger</span>
                <span className="px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-sky-500/10 text-sky-500">
                  {filteredLedger.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setAuditTab("ai_restock")}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                  auditTab === "ai_restock"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                <Truck className="w-3.5 h-3.5 text-amber-500" />
                <span>AI Restock & Suppliers</span>
                <span className="px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-amber-500/10 text-amber-600">
                  {storedRestockReports.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setAiScheduleOpen(true)}
                className="px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 text-muted-foreground hover:text-foreground hover:bg-background/60"
                title="Configure automated scheduled AI reports"
              >
                <Clock className="w-3.5 h-3.5 text-violet-500" />
                <span>AI Schedule</span>
              </button>
            </div>
          </div>

          {/* TAB 1: LIVE LEDGER */}
          {auditTab === "ledger" && (
            <div className="space-y-4 animate-in fade-in-50">
              <div className="flex items-center justify-between gap-3">
                <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase bg-sky-500/10 text-sky-500 border border-sky-500/20">
                  {filteredLedger.length} LIVE AUDIT ENTRIES
                </span>

                {/* Filter & Refresh Controls */}
                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setShowFilterBar(!showFilterBar)}
                    className={`h-8 w-8 rounded-lg ${
                      showFilterBar || ledgerStatusFilter !== "all" || ledgerSearch
                        ? "bg-sky-500/15 text-sky-500"
                        : "text-muted-foreground"
                    }`}
                    title="Filter Audit Ledger"
                  >
                    <Filter className="w-4 h-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={loadData}
                    className="h-8 w-8 rounded-lg text-muted-foreground hover:text-foreground"
                    title="Refresh Ledger"
                  >
                    <History className="w-4 h-4" />
                  </Button>
                </div>
              </div>

              {/* Optional Filter Toolbar */}
              {showFilterBar && (
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-3 rounded-xl bg-muted/40 border border-border animate-in fade-in-50">
                  <div className="relative flex-1 max-w-sm">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                    <input
                      type="text"
                      value={ledgerSearch}
                      onChange={(e) => setLedgerSearch(e.target.value)}
                      placeholder="Search ledger by ID, category, cashier, or total..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs bg-background border border-border focus:outline-none focus:ring-1 focus:ring-sky-500"
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold text-muted-foreground">Status:</span>
                    <div className="flex gap-1">
                      {(["all", "verified", "pending"] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setLedgerStatusFilter(st)}
                          className={`px-2.5 py-1 rounded-md text-[10px] font-bold uppercase tracking-wider transition-all ${
                            ledgerStatusFilter === st
                              ? "bg-sky-500 text-white"
                              : "bg-background border border-border text-muted-foreground hover:bg-muted"
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Audit Ledger Table (Clickable Rows) */}
              <div className="overflow-x-auto rounded-xl border border-border/80">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-muted/40 border-b border-border text-[10px] font-bold uppercase text-muted-foreground tracking-widest">
                      <th className="py-3 px-3 w-[22%]">RECORD IDENTITY</th>
                      <th className="py-3 px-3 w-[22%] text-center">CATEGORY / CLASSIFICATION</th>
                      <th className="py-3 px-3 w-[16%] text-center">VOLUME</th>
                      <th className="py-3 px-3 w-[16%] text-center">UNIT VAL</th>
                      <th className="py-3 px-3 w-[18%] text-right">TOTAL NET</th>
                      <th className="py-3 px-3 w-[6%] text-center"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredLedger.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-muted-foreground">
                          <div className="flex flex-col items-center justify-center gap-1.5">
                            <FileText className="w-7 h-7 text-muted-foreground/50 mb-1" />
                            <p className="font-bold text-sm text-foreground">No ledger entries match this criteria</p>
                            <p className="text-xs text-muted-foreground max-w-sm">
                              New sales transactions from the POS terminal and inventory adjustments will automatically stream here in real-time.
                            </p>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      filteredLedger.map((row) => (
                        <tr
                          key={row.id}
                          onClick={() => handleOpenRecordDetail(row)}
                          className="hover:bg-sky-500/5 dark:hover:bg-sky-950/20 cursor-pointer transition-all group"
                          title="Click to view full record details"
                        >
                          <td className="py-3.5 px-3">
                            <div className="flex items-center gap-2.5">
                              <div className="w-7 h-7 rounded-lg bg-sky-500/10 text-sky-500 flex items-center justify-center font-bold text-xs shrink-0 group-hover:bg-sky-500 group-hover:text-white transition-colors">
                                R
                              </div>
                              <div>
                                <span className="font-bold text-foreground text-xs font-mono block">
                                  {row.recordId}
                                </span>
                                <span className="text-[10px] text-muted-foreground block">
                                  {new Date(row.date).toLocaleDateString(undefined, {
                                    month: "short",
                                    day: "numeric",
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  })}
                                </span>
                              </div>
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-center">
                            <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wider uppercase bg-muted text-muted-foreground border border-border/70 group-hover:border-sky-500/30">
                              {row.category}
                            </span>
                          </td>
                          <td className="py-3.5 px-3 text-center font-extrabold text-foreground text-xs">
                            {row.volume} {row.volume === 1 ? "unit" : "units"}
                          </td>
                          <td className="py-3.5 px-3 text-center font-semibold text-muted-foreground font-mono text-xs">
                            {fmt(row.unitVal)}
                          </td>
                          <td className="py-3.5 px-3 text-right">
                            <p className="font-extrabold text-foreground text-xs font-mono">
                              {fmt(row.totalNet)}
                            </p>
                            <span
                              className={`text-[9px] font-extrabold tracking-widest uppercase inline-block mt-0.5 ${
                                row.status === "verified"
                                  ? "text-emerald-500"
                                  : "text-amber-500"
                              }`}
                            >
                              {row.status}
                            </span>
                          </td>
                          <td className="py-3.5 px-3 text-center text-muted-foreground group-hover:text-sky-500 transition-colors">
                            <ChevronRight className="w-4 h-4 inline-block group-hover:translate-x-0.5 transition-transform" />
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 2: AI RESTOCK & SUPPLIER ORDERS - Strictly excluded from floating/animation */}
          {auditTab === "ai_restock" && (
            <div data-ai-demo="true" className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-amber-500/5 border border-amber-500/20">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-amber-500/10 text-amber-500 flex items-center justify-center font-bold">
                    <Truck className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-foreground">
                      AI Low & Out of Stock Restock Intelligence
                    </h4>
                    <p className="text-[11px] text-muted-foreground">
                      Autonomous supplier research matching with replenishment purchase orders for quick fulfillment.
                    </p>
                  </div>
                </div>

                <Button
                  size="sm"
                  disabled={generatingRestock}
                  onClick={handleAnalyzeRestock}
                  className="rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white h-8 self-start sm:self-auto shadow-xs"
                >
                  {generatingRestock ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                      Scanning Suppliers…
                    </>
                  ) : (
                    <>
                      <Truck className="w-3.5 h-3.5 mr-1.5" /> Auto-Analyze Stock
                    </>
                  )}
                </Button>
              </div>

              {/* Restock Sheets Table */}
              <div className="overflow-x-auto rounded-xl border border-border">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-muted/40 border-b border-border text-[10px] font-bold uppercase text-muted-foreground tracking-widest">
                      <th className="py-3 px-3">PROCUREMENT SHEET & DATE</th>
                      <th className="py-3 px-3 text-center">SKUS REQUIRING STOCK</th>
                      <th className="py-3 px-3 text-right">ESTIMATED CAPITAL</th>
                      <th className="py-3 px-3 text-center">STATUS</th>
                      <th className="py-3 px-3 text-center">ACTIONS</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {storedRestockReports.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-12 text-center text-muted-foreground">
                          <div className="flex flex-col items-center justify-center gap-2">
                            <Truck className="w-8 h-8 text-amber-500/40" />
                            <p className="font-bold text-sm text-foreground">No supplier restock sheets compiled yet</p>
                            <p className="text-xs text-muted-foreground max-w-md">
                              Run the AI stock analysis to automatically detect low and out-of-stock items, calculate reorder quantities, and research nearby supplier contacts.
                            </p>
                            <Button
                              size="sm"
                              disabled={generatingRestock}
                              onClick={handleAnalyzeRestock}
                              className="mt-2 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white"
                            >
                              <Truck className="w-3.5 h-3.5 mr-1.5" /> Analyze Stock Now
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ) : (
                      storedRestockReports.map((rec) => (
                        <tr
                          key={rec.id}
                          onClick={() => {
                            setSelectedRestockReport(rec);
                            setAiRestockDetailOpen(true);
                          }}
                          className="hover:bg-amber-500/5 cursor-pointer transition-colors group"
                        >
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-2.5">
                              <div className="w-7 h-7 rounded-lg bg-amber-500/10 text-amber-500 flex items-center justify-center font-bold text-xs shrink-0">
                                PO
                              </div>
                              <div>
                                <span className="font-bold text-foreground block">{rec.title}</span>
                                <span className="text-[10px] text-muted-foreground">
                                  {new Date(rec.createdAt).toLocaleString()}
                                </span>
                              </div>
                            </div>
                          </td>

                          <td className="py-3 px-3 text-center font-mono font-bold text-foreground">
                            {rec.itemsCount} Products
                          </td>

                          <td className="py-3 px-3 text-right font-mono font-bold text-emerald-500">
                            {fmt(rec.totalEstimatedCost)}
                          </td>

                          <td className="py-3 px-3 text-center">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                rec.status === "approved"
                                  ? "bg-emerald-500/10 text-emerald-500 border border-emerald-500/20"
                                  : "bg-amber-500/10 text-amber-600 border border-amber-500/20"
                              }`}
                            >
                              {rec.status.replace("_", " ")}
                            </span>
                          </td>

                          <td className="py-3 px-3 text-center">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2.5 rounded-lg text-xs font-semibold text-sky-500 hover:bg-sky-500/10"
                            >
                              <Eye className="w-3.5 h-3.5 mr-1" /> View Suppliers
                            </Button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* AI Report Schedule Modal (Settings) */}
      <AIReportScheduleModal
        open={aiScheduleOpen}
        onOpenChange={setAiScheduleOpen}
        businessId={active?.id}
        businessName={active?.business_name || "Business"}
        onReportGenerated={loadAICollections}
      />

      {/* AI Scheduled Report Detail Modal */}
      <AIReportDetailModal
        open={aiReportDetailOpen}
        onOpenChange={setAiReportDetailOpen}
        report={selectedAIReport}
      />

      {/* AI Restock & Supplier Procurement Modal */}
      <AIRestockDetailModal
        open={aiRestockDetailOpen}
        onOpenChange={setAiRestockDetailOpen}
        report={selectedRestockReport}
        onApprove={handleApproveRestockReport}
      />

      {/* Action Recommendation Modal */}
      <ActionRecommendationModal
        open={recommendationOpen}
        onOpenChange={setRecommendationOpen}
      />

      {/* PDF Generator / Print Preview Dialog */}
      <ReportsPdfDialog
        open={pdfDialogOpen}
        onOpenChange={setPdfDialogOpen}
        businessName={active?.business_name || "Enterprise Workspace"}
        reportLogic={getReportLogicLabel(reportLogic)}
        dateRange={getDateRangeLabel(dateRange)}
        kpis={kpis}
        categoryMix={categoryMix}
        auditLedger={auditLedger}
      />

      {/* Clickable Ledger Record Detail Modal */}
      <RecordDetailModal
        open={recordDetailOpen}
        onOpenChange={setRecordDetailOpen}
        record={selectedRecord}
        businessName={active?.business_name || "Enterprise Workspace"}
      />
    </UserPanelGate>
  );
};

export default UserReports;

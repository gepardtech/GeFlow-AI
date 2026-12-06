import { useState, useEffect, useCallback, useMemo } from "react";
import {
  DollarSign,
  TrendingUp,
  TrendingDown,
  Target,
  ShoppingCart,
  Calendar,
  Download,
  Zap,
  ArrowUpRight,
  Clock,
  Sparkles,
  Package,
  AlertTriangle,
  FileSpreadsheet,
  ArrowRight,
  ChevronRight,
  ShieldCheck,
  Building2,
  Box,
  Layers,
} from "lucide-react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import { useNavigate } from "react-router-dom";
import UserPanelGate from "@/components/UserPanelGate";
import { useActiveBusiness } from "@/hooks/useActiveBusiness";
import { useProductCategories } from "@/hooks/useProductCategories";
import { supabase } from "@/integrations/supabase/client";
import { fetchSyncedReportsData } from "@/lib/businessSync";
import { useMoney } from "@/lib/currency";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

interface RevenueVelocityPoint {
  day: string;
  revenue: number;
  costs: number;
}

interface TopProductPulse {
  id: string;
  rank: number;
  name: string;
  unitsProcessed: number;
  marginPercent: number;
  totalRevenue: number;
}

interface StagnantBottleneck {
  id: string;
  name: string;
  unitsStagnant: number;
  ageDays: number;
  action: string;
}

const PALETTE = [
  "#38bdf8", // Sky Blue
  "#818cf8", // Indigo
  "#34d399", // Emerald
  "#fbbf24", // Amber
  "#f87171", // Rose
  "#c084fc", // Purple
  "#2dd4bf", // Teal
  "#fb923c", // Orange
];

export const UserAnalytics = () => {
  const { active, industryType, categoryName, loading: bizLoading } = useActiveBusiness();
  const { all: allCategories } = useProductCategories(industryType, categoryName);
  const { format: fmt } = useMoney();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [dateRange, setDateRange] = useState<string>("7d");
  const [loading, setLoading] = useState(true);
  const [recommendationModalOpen, setRecommendationModalOpen] = useState(false);
  const [procurementModalOpen, setProcurementModalOpen] = useState(false);

  // Supabase data caches strictly for active store
  const [sales, setSales] = useState<any[]>([]);
  const [saleItems, setSaleItems] = useState<any[]>([]);
  const [purchases, setPurchases] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);

  // Load live store data from Supabase strictly filtered by active.id
  const loadData = useCallback(async () => {
    if (!active?.id) {
      setLoading(false);
      return;
    }
    setLoading(true);

    try {
      const [
        { data: salesData },
        { data: purchasesData },
        { data: productsData },
      ] = await Promise.all([
        supabase
          .from("sales")
          .select("id, total, profit, status, created_at")
          .eq("business_id", active.id)
          .order("created_at", { ascending: false }),
        supabase
          .from("purchases")
          .select("id, total, status, created_at")
          .eq("business_id", active.id)
          .order("created_at", { ascending: false }),
        supabase
          .from("products")
          .select("id, name, internal_sku, category_id, subcategory_id, purchase_cost, retail_price, stock_units, min_stock_alert, created_at, updated_at")
          .eq("business_id", active.id)
          .order("created_at", { ascending: false }),
      ]);

      let currentSales = salesData || [];
      let currentPurchases = purchasesData || [];
      let currentProducts = productsData || [];
      let currentItems: any[] = [];

      // Query local synced reports cache to ensure offline/recent sales aren't lost
      const synced = await fetchSyncedReportsData(active.id, active?.staff_role || "manager", Boolean(active?.is_staff));
      if (synced) {
        if (synced.sales && synced.sales.length > 0) {
          const existingIds = new Set(currentSales.map((s) => s.id));
          const missing = synced.sales.filter((s) => !existingIds.has(s.id));
          currentSales = [...currentSales, ...missing];
        }
        if (synced.products && synced.products.length > 0) {
          const existingPIds = new Set(currentProducts.map((p) => p.id));
          const missingP = synced.products.filter((p) => !existingPIds.has(p.id));
          currentProducts = [...currentProducts, ...missingP];
        }
        if (synced.sale_items && synced.sale_items.length > 0) {
          currentItems = synced.sale_items;
        }
        if (synced.purchases && synced.purchases.length > 0 && currentPurchases.length === 0) {
          currentPurchases = synced.purchases;
        }
      }

      setSales(currentSales);
      setPurchases(currentPurchases);
      setProducts(currentProducts);

      if (currentItems.length > 0) {
        setSaleItems(currentItems);
      } else if (currentSales.length > 0) {
        const saleIds = currentSales.map((s) => s.id).slice(0, 200);
        const { data: itemsData } = await supabase
          .from("sale_items")
          .select("id, sale_id, product_id, product_name, quantity, unit_price, unit_cost, created_at")
          .in("sale_id", saleIds);
        setSaleItems(itemsData || []);
      } else {
        setSaleItems([]);
      }
    } catch (err: any) {
      console.error("Error fetching store analytics:", err);
    } finally {
      setLoading(false);
    }
  }, [active?.id, active?.is_staff, active?.staff_role]);

  useEffect(() => {
    if (!bizLoading) loadData();
  }, [bizLoading, loadData]);

  useEffect(() => {
    const onUpdate = () => loadData();
    window.addEventListener("geflow:sales-updated", onUpdate);
    window.addEventListener("geflow:products-updated", onUpdate);
    window.addEventListener("geflow:stock-updated", onUpdate);
    return () => {
      window.removeEventListener("geflow:sales-updated", onUpdate);
      window.removeEventListener("geflow:products-updated", onUpdate);
      window.removeEventListener("geflow:stock-updated", onUpdate);
    };
  }, [loadData]);

  // Compute Metrics and Visual Data strictly from this store's data
  const {
    kpis,
    velocityData,
    categoryMixData,
    operationalPulse,
    bottlenecks,
    topCategoryName,
  } = useMemo(() => {
    const now = new Date();
    let startDate: Date;
    let endDate: Date;

    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

    if (dateRange === "today") {
      startDate = startOfToday;
      endDate = endOfToday;
    } else if (dateRange === "yesterday") {
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 0, 0, 0, 0);
      endDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 23, 59, 59, 999);
    } else if (dateRange === "7d") {
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6, 0, 0, 0, 0);
      endDate = endOfToday;
    } else if (dateRange === "30d") {
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29, 0, 0, 0, 0);
      endDate = endOfToday;
    } else if (dateRange === "month") {
      startDate = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      endDate = endOfToday;
    } else if (dateRange === "90d") {
      startDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 89, 0, 0, 0, 0);
      endDate = endOfToday;
    } else if (dateRange === "year") {
      startDate = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
      endDate = endOfToday;
    } else {
      // all
      startDate = new Date(2000, 0, 1, 0, 0, 0, 0);
      endDate = new Date(2099, 11, 31, 23, 59, 59, 999);
    }

    const filteredSales = sales.filter((s) => {
      const d = new Date(s.created_at);
      return d >= startDate && d <= endDate && s.status !== "cancelled";
    });
    const filteredPurchases = purchases.filter((p) => {
      const d = new Date(p.created_at);
      return d >= startDate && d <= endDate && p.status !== "cancelled";
    });

    const filteredSaleIds = new Set(filteredSales.map((s) => s.id));
    const periodSaleItems = saleItems.filter((it) => filteredSaleIds.has(it.sale_id));

    // 1. KPI Calculations (strictly real store numbers for the chosen period)
    const totalRevenue = filteredSales.reduce((acc, s) => acc + Number(s.total || 0), 0);
    const totalProfit = filteredSales.reduce((acc, s) => acc + Number(s.profit || 0), 0);
    const totalOrders = filteredSales.length;
    const avgMargin = totalRevenue > 0 ? (totalProfit / totalRevenue) * 100 : 0;

    // 2. Revenue & Cost Velocity Chronological Timeline
    let velocityData: RevenueVelocityPoint[] = [];

    if (dateRange === "today" || dateRange === "yesterday") {
      const hours = [8, 10, 12, 14, 16, 18, 20, 22];
      const hourSlots = hours.map((h) => {
        const label = h === 0 ? "12am" : h <= 12 ? `${h}am` : `${h - 12}pm`;
        return { hour: h, label, revenue: 0, costs: 0 };
      });

      filteredSales.forEach((s) => {
        const d = new Date(s.created_at);
        const h = d.getHours();
        let bestIdx = 0;
        let bestDiff = 999;
        hours.forEach((slotH, idx) => {
          const diff = Math.abs(h - slotH);
          if (diff < bestDiff) {
            bestDiff = diff;
            bestIdx = idx;
          }
        });
        hourSlots[bestIdx].revenue += Number(s.total || 0);
      });

      filteredPurchases.forEach((p) => {
        const d = new Date(p.created_at);
        const h = d.getHours();
        let bestIdx = 0;
        let bestDiff = 999;
        hours.forEach((slotH, idx) => {
          const diff = Math.abs(h - slotH);
          if (diff < bestDiff) {
            bestDiff = diff;
            bestIdx = idx;
          }
        });
        hourSlots[bestIdx].costs += Number(p.total ?? p.total_amount ?? 0);
      });

      velocityData = hourSlots.map((slot) => ({
        day: slot.label,
        revenue: Math.round(slot.revenue * 100) / 100,
        costs: Math.round(slot.costs * 100) / 100,
      }));
    } else if (dateRange === "7d") {
      // Past 7 calendar days sequentially: Day -6 to Day 0 (today)
      const daysList: { dateKey: string; label: string; revenue: number; costs: number }[] = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        const label = i === 0 ? "Today" : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric" });
        daysList.push({ dateKey, label, revenue: 0, costs: 0 });
      }

      filteredSales.forEach((s) => {
        const d = new Date(s.created_at);
        const sKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        const slot = daysList.find((x) => x.dateKey === sKey);
        if (slot) slot.revenue += Number(s.total || 0);
      });

      filteredPurchases.forEach((p) => {
        const d = new Date(p.created_at);
        const pKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        const slot = daysList.find((x) => x.dateKey === pKey);
        if (slot) slot.costs += Number(p.total ?? p.total_amount ?? 0);
      });

      velocityData = daysList.map((d) => ({
        day: d.label,
        revenue: Math.round(d.revenue * 100) / 100,
        costs: Math.round(d.costs * 100) / 100,
      }));
    } else if (dateRange === "30d" || dateRange === "month") {
      // 4 chronological weekly periods
      const weekSlots: { label: string; start: Date; end: Date; revenue: number; costs: number }[] = [];
      for (let w = 3; w >= 0; w--) {
        const end = new Date(now);
        end.setDate(end.getDate() - w * 7);
        const start = new Date(end);
        start.setDate(start.getDate() - 6);
        const label = w === 0 ? "This Week" : `${start.toLocaleDateString(undefined, { month: "short", day: "numeric" })} - ${end.toLocaleDateString(undefined, { day: "numeric" })}`;
        weekSlots.push({ label, start, end, revenue: 0, costs: 0 });
      }

      filteredSales.forEach((s) => {
        const t = new Date(s.created_at).getTime();
        const slot = weekSlots.find((w) => t >= w.start.getTime() && t <= w.end.getTime() + 86400000);
        if (slot) slot.revenue += Number(s.total || 0);
      });

      filteredPurchases.forEach((p) => {
        const t = new Date(p.created_at).getTime();
        const slot = weekSlots.find((w) => t >= w.start.getTime() && t <= w.end.getTime() + 86400000);
        if (slot) slot.costs += Number(p.total ?? p.total_amount ?? 0);
      });

      velocityData = weekSlots.map((w) => ({
        day: w.label,
        revenue: Math.round(w.revenue * 100) / 100,
        costs: Math.round(w.costs * 100) / 100,
      }));
    } else {
      // 90d, year, all: Monthly chronological intervals
      const monthCount = dateRange === "90d" ? 3 : 12;
      const monthSlots: { key: string; label: string; revenue: number; costs: number }[] = [];
      for (let m = monthCount - 1; m >= 0; m--) {
        const d = new Date(now.getFullYear(), now.getMonth() - m, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        const label = d.toLocaleDateString(undefined, { month: "short" });
        monthSlots.push({ key, label, revenue: 0, costs: 0 });
      }

      filteredSales.forEach((s) => {
        const d = new Date(s.created_at);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        const slot = monthSlots.find((m) => m.key === key);
        if (slot) slot.revenue += Number(s.total || 0);
      });

      filteredPurchases.forEach((p) => {
        const d = new Date(p.created_at);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        const slot = monthSlots.find((m) => m.key === key);
        if (slot) slot.costs += Number(p.total ?? p.total_amount ?? 0);
      });

      velocityData = monthSlots.map((m) => ({
        day: m.label,
        revenue: Math.round(m.revenue * 100) / 100,
        costs: Math.round(m.costs * 100) / 100,
      }));
    }

    // 3. Dynamic Category Mix strictly based on sales in the selected period
    const catMap = new Map<string, number>();
    const getCatName = (catId?: string | null) => {
      if (!catId) return "General";
      const found = allCategories.find((c) => c.id === catId);
      return found?.name || "General";
    };

    if (filteredSales.length > 0 && periodSaleItems.length > 0) {
      periodSaleItems.forEach((it) => {
        const prod = products.find((p) => p.id === it.product_id);
        const cat = getCatName(prod?.category_id);
        catMap.set(cat, (catMap.get(cat) || 0) + Number(it.quantity || 1) * Number(it.unit_price || 0));
      });
    }

    let categoryMixData: { name: string; value: number; color: string }[] = [];
    let topCategoryName = "General";
    if (catMap.size > 0) {
      const totalCatVal = Array.from(catMap.values()).reduce((a, b) => a + b, 0) || 1;
      const sortedCats = Array.from(catMap.entries()).sort((a, b) => b[1] - a[1]);
      topCategoryName = sortedCats[0]?.[0] || "General";
      categoryMixData = sortedCats.slice(0, 4).map(([name, val], idx) => ({
        name: name.toUpperCase(),
        value: Math.max(1, Math.round((val / totalCatVal) * 100)),
        color: PALETTE[idx % PALETTE.length],
      }));
    } else {
      categoryMixData = [
        { name: "NO SALES IN PERIOD", value: 100, color: "#94a3b8" }
      ];
    }

    // 4. Operational Pulse: Top High-Yield SKUs from this store's real sales in the selected period
    const pulseList: TopProductPulse[] = [];
    if (periodSaleItems.length > 0) {
      const prodAgg = new Map<string, { name: string; units: number; rev: number; cost: number }>();
      periodSaleItems.forEach((it) => {
        const pId = it.product_id || it.product_name || "item";
        const ex = prodAgg.get(pId) || {
          name: it.product_name || "Store Item",
          units: 0,
          rev: 0,
          cost: 0,
        };
        const qty = Number(it.quantity || 1);
        const price = Number(it.unit_price || 0);
        const prod = products.find((p) => p.id === it.product_id);
        const cost = Number(it.unit_cost || prod?.purchase_cost || price * 0.65);
        ex.units += qty;
        ex.rev += qty * price;
        ex.cost += qty * cost;
        prodAgg.set(pId, ex);
      });

      const sortedProds = Array.from(prodAgg.entries()).sort((a, b) => b[1].rev - a[1].rev);
      sortedProds.slice(0, 6).forEach(([id, data], idx) => {
        const margin = data.rev > 0 ? Math.round(((data.rev - data.cost) / data.rev) * 100) : 30;
        pulseList.push({
          id,
          rank: idx + 1,
          name: data.name,
          unitsProcessed: data.units,
          marginPercent: Math.max(5, margin),
          totalRevenue: Math.round(data.rev * 100) / 100,
        });
      });
    }

    // 5. System Bottlenecks: Real low stock, out of stock, and stagnant inventory
    const bottleneckList: StagnantBottleneck[] = [];
    if (products.length > 0) {
      const lowOrZero = products.filter((p) => {
        const units = Number(p.stock_units || 0);
        const minAlert = Number(p.min_stock_alert || 5);
        return units <= minAlert;
      });

      lowOrZero.slice(0, 3).forEach((p) => {
        const units = Number(p.stock_units || 0);
        bottleneckList.push({
          id: p.id,
          name: p.name,
          unitsStagnant: units,
          ageDays: 1,
          action: units === 0 ? "URGENT: OUT OF STOCK" : "REPLENISHMENT REQUIRED",
        });
      });

      if (bottleneckList.length < 3) {
        const excess = products.filter((p) => Number(p.stock_units || 0) > 30);
        excess.slice(0, 3 - bottleneckList.length).forEach((p) => {
          const daysOld = p.created_at
            ? Math.max(1, Math.floor((now.getTime() - new Date(p.created_at).getTime()) / (1000 * 60 * 60 * 24)))
            : 14;
          bottleneckList.push({
            id: p.id,
            name: p.name,
            unitsStagnant: Number(p.stock_units || 0),
            ageDays: daysOld,
            action: "PROMO BUNDLE SUGGESTED",
          });
        });
      }
    }

    return {
      kpis: {
        totalRevenue,
        totalProfit,
        avgMargin,
        totalOrders,
      },
      velocityData,
      categoryMixData,
      operationalPulse: pulseList,
      bottlenecks: bottleneckList,
      topCategoryName,
    };
  }, [sales, purchases, products, saleItems, dateRange, allCategories, active?.business_name]);

  // Export Intelligence Action
  const handleExportIntelligence = () => {
    let csv = "Section,Metric,Value,Date Range\n";
    csv += `Store,${active?.business_name || "My Store"},${dateRange}\n`;
    csv += `KPIs,Total Revenue,${kpis.totalRevenue},${dateRange}\n`;
    csv += `KPIs,Net Profit,${kpis.totalProfit},${dateRange}\n`;
    csv += `KPIs,Average Margin,${kpis.avgMargin.toFixed(1)}%,${dateRange}\n`;
    csv += `KPIs,Order Volume,${kpis.totalOrders},${dateRange}\n\n`;

    csv += "Operational Pulse - High Yield SKUs\nRank,Product Name,Units Processed,Margin %,Total Revenue\n";
    operationalPulse.forEach((p) => {
      csv += `${p.rank},"${p.name}",${p.unitsProcessed},${p.marginPercent}%,${p.totalRevenue}\n`;
    });

    csv += "\nSystem Bottlenecks - Stock Aging Risk\nProduct Name,Units Stagnant,Age (Days),Suggested Action\n";
    bottlenecks.forEach((b) => {
      csv += `"${b.name}",${b.unitsStagnant},${b.ageDays},"${b.action}"\n`;
    });

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${active?.business_name || "store"}_intelligence_${dateRange}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);

    toast({
      title: "Intelligence Exported",
      description: `Store telemetry downloaded for ${active?.business_name || "active business"}.`,
    });
  };

  // Download Audit handler
  const handleDownloadAudit = () => {
    let csv = "Rank,SKU Name,Units Processed,Margin %,Total Revenue\n";
    operationalPulse.forEach((p) => {
      csv += `${p.rank},"${p.name}",${p.unitsProcessed},${p.marginPercent}%,${p.totalRevenue}\n`;
    });

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${active?.business_name || "store"}_sku_audit_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);

    toast({
      title: "Audit Ledger Downloaded",
      description: "Store SKU performance audit exported as CSV.",
    });
  };

  return (
    <UserPanelGate pageTitle="Analytics" module="analytics">
      <div className="w-full space-y-6 min-w-0 pb-10">
        {/* ========================================================================= */}
        {/* HEADER SECTION (Business Intelligence + Date Range + Export Intelligence) */}
        {/* ========================================================================= */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
                Store Intelligence
              </h1>
              {active?.business_name && (
                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20">
                  {active.business_name}
                </span>
              )}
            </div>
            <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
              Live telemetry, sales velocity, and profit margins for {active?.business_name || "your active store"}.
            </p>
          </div>

          <div className="mobile-cta-row sm:flex-wrap shrink-0">
            {/* Date Range Selector */}
            <Select value={dateRange} onValueChange={setDateRange}>
              <SelectTrigger className="w-32 sm:w-40 h-8 sm:h-10 rounded-xl bg-card border-border text-[11px] sm:text-xs font-semibold shadow-xs shrink-0">
                <div className="flex items-center gap-1.5 sm:gap-2 truncate">
                  <Calendar className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  <SelectValue />
                </div>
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

            {/* Export Intelligence CTA */}
            <Button
              onClick={handleExportIntelligence}
              className="cta-btn-outline h-8 sm:h-10 px-2.5 sm:px-4 rounded-xl text-[11px] sm:text-xs font-bold bg-card text-foreground border border-border shadow-xs whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 sm:w-4 sm:h-4 mr-1 sm:mr-2 shrink-0" /> Export Store Report
            </Button>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* TOP 4 KPI CARDS STRIP                                                     */}
        {/* ========================================================================= */}
        <div className="stories-slider-lg lg:grid-cols-4 gap-3 sm:gap-5 min-w-0">
          {/* Card 1: TOTAL REVENUE */}
          <div className="p-3.5 sm:p-5 glass-card card-glow-sky animate-enter stagger-1 group space-y-2.5 sm:space-y-3 relative overflow-hidden">
            <div className="flex items-center justify-between gap-2">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-sky-500/15 text-sky-500 flex items-center justify-center font-bold text-sm shrink-0 transition-transform duration-300 group-hover:scale-110">
                <DollarSign className="w-4 h-4" />
              </div>
              <span className="flex items-center gap-1 text-[10px] sm:text-[11px] font-bold px-2 py-0.5 rounded-full bg-sky-500/10 text-sky-600 dark:text-sky-400 truncate">
                {dateRange}
              </span>
            </div>
            <div>
              <p className="text-[10px] font-bold tracking-wider text-muted-foreground uppercase truncate">
                TOTAL REVENUE
              </p>
              <p className="text-xl sm:text-3xl font-extrabold text-foreground tracking-tight mt-0.5 truncate">
                {fmt(kpis.totalRevenue)}
              </p>
            </div>
          </div>

          {/* Card 2: NET PROFIT */}
          <div className="p-3.5 sm:p-5 glass-card card-glow-emerald animate-enter stagger-2 group space-y-2.5 sm:space-y-3 relative overflow-hidden">
            <div className="flex items-center justify-between gap-2">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110">
                <TrendingUp className="w-4 h-4" />
              </div>
              <span className="flex items-center gap-1 text-[10px] sm:text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 truncate">
                Net Profit
              </span>
            </div>
            <div>
              <p className="text-[10px] font-bold tracking-wider text-muted-foreground uppercase truncate">
                NET PROFIT
              </p>
              <p className="text-xl sm:text-3xl font-extrabold text-foreground tracking-tight mt-0.5 truncate">
                {fmt(kpis.totalProfit)}
              </p>
            </div>
          </div>

          {/* Card 3: AVG MARGIN */}
          <div className="p-3.5 sm:p-5 glass-card card-glow-violet animate-enter stagger-3 group space-y-2.5 sm:space-y-3 relative overflow-hidden">
            <div className="flex items-center justify-between gap-2">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-purple-500/15 text-purple-500 flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110">
                <Target className="w-4 h-4" />
              </div>
              <span className="flex items-center gap-1 text-[10px] sm:text-[11px] font-bold px-2 py-0.5 rounded-full bg-purple-500/10 text-purple-600 dark:text-purple-400 truncate">
                Store Margin
              </span>
            </div>
            <div>
              <p className="text-[10px] font-bold tracking-wider text-muted-foreground uppercase truncate">
                AVG MARGIN
              </p>
              <p className="text-xl sm:text-3xl font-extrabold text-foreground tracking-tight mt-0.5 truncate">
                {kpis.avgMargin.toFixed(1)}%
              </p>
            </div>
          </div>

          {/* Card 4: ORDER VOL */}
          <div className="p-3.5 sm:p-5 glass-card card-glow-amber animate-enter stagger-4 group space-y-2.5 sm:space-y-3 relative overflow-hidden">
            <div className="flex items-center justify-between gap-2">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110">
                <ShoppingCart className="w-4 h-4" />
              </div>
              <span className="flex items-center gap-1 text-[10px] sm:text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 truncate">
                Orders
              </span>
            </div>
            <div>
              <p className="text-[10px] font-bold tracking-wider text-muted-foreground uppercase truncate">
                ORDER VOLUME
              </p>
              <p className="text-xl sm:text-3xl font-extrabold text-foreground tracking-tight mt-0.5 truncate">
                {kpis.totalOrders.toLocaleString()}
              </p>
            </div>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* MIDDLE SECTION: Left (Revenue Velocity ~65%) & Right (Discovery + Mix)    */}
        {/* ========================================================================= */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Chart: Revenue Velocity (8 cols) */}
          <div className="lg:col-span-8 p-5 sm:p-6 premium-card card-glow-indigo animate-enter flex flex-col justify-between">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-lg sm:text-xl font-bold tracking-tight text-foreground">
                  Revenue &amp; Cost Velocity
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Visual correlation between daily sales and procurement expenses.
                </p>
              </div>

              {/* Chart Legend */}
              <div className="flex items-center gap-4 text-[10px] font-extrabold tracking-wider uppercase">
                <div className="flex items-center gap-1.5 text-sky-500">
                  <span className="w-2 h-2 rounded-full bg-sky-400" />
                  <span>REVENUE</span>
                </div>
                <div className="flex items-center gap-1.5 text-purple-400">
                  <span className="w-2 h-2 rounded-full bg-purple-400" />
                  <span>PROCUREMENT</span>
                </div>
              </div>
            </div>

            {/* Recharts Curved Multi-Area Chart */}
            <div className="h-[300px] sm:h-[340px] w-full mt-4">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={velocityData}
                  margin={{ top: 20, right: 10, left: -15, bottom: 0 }}
                >
                  <defs>
                    {/* Sky Blue Revenue Gradient */}
                    <linearGradient id="velocityRevGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#38bdf8" stopOpacity={0.0} />
                    </linearGradient>
                    {/* Purple Costs Gradient */}
                    <linearGradient id="velocityCostGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#c084fc" stopOpacity={0.22} />
                      <stop offset="95%" stopColor="#c084fc" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="currentColor"
                    className="text-border/30"
                  />
                  <XAxis
                    dataKey="day"
                    tickLine={false}
                    axisLine={false}
                    tick={{ fontSize: 11, fill: "currentColor" }}
                    className="text-muted-foreground font-medium"
                    dy={8}
                  />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    tick={{ fontSize: 10, fill: "currentColor" }}
                    className="text-muted-foreground font-medium"
                  />
                  <Tooltip
                    content={({ active, payload, label }) => {
                      if (active && payload && payload.length) {
                        const rev = Number(payload.find((p) => p.dataKey === "revenue")?.value || 0);
                        const cost = Number(payload.find((p) => p.dataKey === "costs")?.value || 0);
                        return (
                          <div className="bg-popover border border-border p-3 rounded-xl shadow-lg text-xs space-y-1">
                            <p className="font-bold text-foreground">{label}</p>
                            <p className="text-sky-500 font-semibold">Revenue: {fmt(rev)}</p>
                            <p className="text-purple-400 font-semibold">Purchases: {fmt(cost)}</p>
                            <p className="text-[10px] text-emerald-500 font-semibold border-t border-border pt-1">
                              Net: {fmt(rev - cost)}
                            </p>
                          </div>
                        );
                      }
                      return null;
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    stroke="#38bdf8"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#velocityRevGrad)"
                  />
                  <Area
                    type="monotone"
                    dataKey="costs"
                    stroke="#c084fc"
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#velocityCostGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Right Column: Intelligent Discovery + Category Mix (4 cols) */}
          <div className="lg:col-span-4 flex flex-col gap-5">
            {/* Intelligent Discovery Card (Strict AI Demo freeze) */}
            <div data-ai-demo="true" className="p-5 sm:p-6 rounded-2xl bg-sky-500/5 dark:bg-sky-950/20 border border-sky-500/20 shadow-xs relative overflow-hidden space-y-4">
              <Sparkles className="w-16 h-16 text-sky-500/10 absolute top-2 right-2 pointer-events-none" />

              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-lg bg-sky-500/20 text-sky-500 flex items-center justify-center">
                  <Zap className="w-3.5 h-3.5" />
                </div>
                <span className="text-[10px] font-extrabold tracking-widest text-sky-600 dark:text-sky-400 uppercase">
                  STORE INTELLIGENCE
                </span>
              </div>

              <div className="space-y-1">
                <h4 className="text-base sm:text-lg font-bold text-foreground">
                  {topCategoryName} Optimization
                </h4>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {kpis.totalRevenue > 0
                    ? `Your ${topCategoryName} items are driving steady sales volume. Maintain healthy stock to capture demand.`
                    : `Registered ${products.length} catalog products in ${active?.business_name || "store"}. Process transactions at POS to record live velocity.`}
                </p>
              </div>

              {/* Discovery Metric Strips */}
              <div className="space-y-2 pt-1 text-xs">
                <div className="flex items-center justify-between p-2.5 rounded-xl bg-card/80 dark:bg-card/50 border border-border/80">
                  <div className="flex items-center gap-2 text-muted-foreground font-semibold">
                    <ArrowUpRight className="w-4 h-4 text-emerald-500" />
                    <span>Est. Margin Health</span>
                  </div>
                  <span className="font-bold text-emerald-500 font-mono">
                    {kpis.avgMargin > 0 ? `+${kpis.avgMargin.toFixed(1)}%` : "Ready"}
                  </span>
                </div>

                <div className="flex items-center justify-between p-2.5 rounded-xl bg-card/80 dark:bg-card/50 border border-border/80">
                  <div className="flex items-center gap-2 text-muted-foreground font-semibold">
                    <Clock className="w-4 h-4 text-amber-500" />
                    <span>Catalog SKUs</span>
                  </div>
                  <span className="font-bold text-amber-500 font-mono">
                    {products.length} Products
                  </span>
                </div>
              </div>

              {/* CTA Button */}
              <Button
                onClick={() => setRecommendationModalOpen(true)}
                className="w-full h-10 rounded-xl bg-sky-500 hover:bg-sky-600 text-white font-bold text-xs border-0 shadow-sm"
              >
                Review Recommendations
              </Button>
            </div>

            {/* Category Mix Card (Donut Chart) */}
            <div className="p-5 sm:p-6 premium-card card-glow-violet animate-enter space-y-3">
              <div>
                <h3 className="text-lg font-bold tracking-tight text-foreground">
                  Category Mix
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Store distribution across your categories.
                </p>
              </div>

              {/* Donut Chart */}
              <div className="h-[150px] w-full relative flex items-center justify-center">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={categoryMixData}
                      cx="50%"
                      cy="50%"
                      innerRadius={45}
                      outerRadius={65}
                      paddingAngle={4}
                      dataKey="value"
                      stroke="none"
                    >
                      {categoryMixData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val: any, name: any) => [`${val}%`, name]}
                      contentStyle={{
                        borderRadius: "12px",
                        fontSize: "12px",
                        fontWeight: "600",
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>

              {/* 4-Item Grid Legend */}
              <div className="grid grid-cols-2 gap-2 pt-1">
                {categoryMixData.map((cat, idx) => (
                  <div key={idx} className="flex items-center gap-2 text-[10px] font-bold tracking-wider text-muted-foreground uppercase">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: cat.color }}
                    />
                    <span className="truncate">{cat.name}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* BOTTOM SECTION: Left (Operational Pulse) & Right (System Bottlenecks)     */}
        {/* ========================================================================= */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left: Operational Pulse (8 cols) */}
          <div className="lg:col-span-8 p-5 sm:p-6 premium-card card-glow-emerald animate-enter space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-lg sm:text-xl font-bold tracking-tight text-foreground">
                  Operational Pulse
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Top performing and high-yield store SKUs.
                </p>
              </div>

              {operationalPulse.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleDownloadAudit}
                  className="cta-btn-outline h-8 px-3 rounded-lg text-[10px] font-extrabold uppercase tracking-wider border-border bg-card text-foreground"
                >
                  DOWNLOAD AUDIT
                </Button>
              )}
            </div>

            {/* List of Ranked High-Yield Items */}
            <div className="space-y-2.5 pt-1">
              {operationalPulse.length === 0 ? (
                <div className="py-10 text-center text-muted-foreground">
                  <Package className="w-8 h-8 mx-auto text-muted-foreground/40 mb-2" />
                  <p className="font-semibold text-sm text-foreground">No product sales recorded yet</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Start processing transactions at POS to view live SKU yields.
                  </p>
                </div>
              ) : (
                operationalPulse.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between p-3.5 rounded-xl bg-muted/20 hover:bg-muted/30 border border-border/70 transition-colors gap-3"
                  >
                    {/* Left: Rank Badge + Name + Units */}
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-sky-500/10 text-sky-500 flex items-center justify-center font-bold text-xs shrink-0">
                        {item.rank}
                      </div>
                      <div className="min-w-0">
                        <p className="font-bold text-xs sm:text-sm text-foreground truncate">
                          {item.name}
                        </p>
                        <p className="text-[10px] font-bold tracking-wider text-muted-foreground uppercase mt-0.5">
                          {item.unitsProcessed.toLocaleString()} UNITS IN STOCK / SOLD
                        </p>
                      </div>
                    </div>

                    {/* Right: Margin % + Total Revenue */}
                    <div className="flex items-center gap-6 sm:gap-8 shrink-0 text-right">
                      <div>
                        <p className="text-[9px] font-bold text-muted-foreground uppercase tracking-widest">
                          MARGIN
                        </p>
                        <p className="text-xs sm:text-sm font-extrabold text-emerald-500 mt-0.5">
                          {item.marginPercent}%
                        </p>
                      </div>

                      <div className="min-w-[70px]">
                        <p className="text-[9px] font-bold text-muted-foreground uppercase tracking-widest">
                          TOTAL VAL
                        </p>
                        <p className="text-xs sm:text-sm font-extrabold text-foreground font-mono mt-0.5">
                          {fmt(item.totalRevenue)}
                        </p>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Right: System Bottlenecks (4 cols) */}
          <div className="lg:col-span-4 p-5 sm:p-6 premium-card card-glow-amber animate-enter flex flex-col justify-between space-y-4">
            <div>
              <h3 className="text-lg font-bold tracking-tight text-foreground">
                Inventory Aging &amp; Alerts
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Stagnant or low-turnover store stock.
              </p>
            </div>

            {/* Dead Stock Items */}
            <div className="space-y-3">
              {bottlenecks.length === 0 ? (
                <div className="py-8 text-center text-muted-foreground">
                  <ShieldCheck className="w-8 h-8 mx-auto text-emerald-500/40 mb-1" />
                  <p className="text-xs font-semibold text-foreground">Inventory Turnover Healthy</p>
                  <p className="text-[11px] text-muted-foreground">No dead stock alerts detected.</p>
                </div>
              ) : (
                bottlenecks.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between p-3 rounded-xl bg-muted/20 border border-border/70 text-xs gap-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-rose-500/10 text-rose-500 flex items-center justify-center shrink-0">
                        <Box className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <p className="font-bold text-xs text-foreground truncate">
                          {item.name}
                        </p>
                        <p className="text-[9px] font-bold tracking-wider text-muted-foreground uppercase">
                          {item.unitsStagnant} UNITS HELD
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="text-[10px] font-extrabold text-rose-500">
                        Age: {item.ageDays}d
                      </p>
                      <p className="text-[8px] font-bold tracking-widest text-muted-foreground uppercase mt-0.5">
                        {item.action}
                      </p>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Bottom Link CTA */}
            <div className="pt-2">
              <button
                type="button"
                onClick={() => setProcurementModalOpen(true)}
                className="w-full flex items-center justify-center gap-1.5 text-[11px] font-extrabold tracking-wider text-sky-500 hover:text-sky-600 transition-colors uppercase py-1"
              >
                FULL PROCUREMENT ANALYSIS <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* RECOMMENDATION REVIEW MODAL                                              */}
      {/* ========================================================================= */}
      <Dialog open={recommendationModalOpen} onOpenChange={setRecommendationModalOpen}>
        <DialogContent data-ai-demo="true" className="max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-sky-500/15 text-sky-500 flex items-center justify-center">
                <Zap className="w-5 h-5" />
              </div>
              <div>
                <span className="text-[10px] font-bold tracking-widest text-sky-600 dark:text-sky-400 uppercase">
                  STORE INTELLIGENCE
                </span>
                <DialogTitle className="text-lg font-bold">
                  {topCategoryName} Performance Optimization
                </DialogTitle>
              </div>
            </div>
            <DialogDescription className="text-xs text-muted-foreground pt-1">
              Automated margin analysis and replenishment suggestions for {active?.business_name || "your store"}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div className="p-3.5 rounded-xl bg-muted/40 border border-border">
                <p className="text-[10px] font-bold uppercase text-muted-foreground">Store Margin Average</p>
                <p className="text-xl font-bold text-emerald-500 mt-1">
                  {kpis.avgMargin > 0 ? `${kpis.avgMargin.toFixed(1)}%` : "Healthy"}
                </p>
                <p className="text-[10px] text-muted-foreground mt-0.5">Based on recorded transaction margins</p>
              </div>
              <div className="p-3.5 rounded-xl bg-muted/40 border border-border">
                <p className="text-[10px] font-bold uppercase text-muted-foreground">Active Catalog</p>
                <p className="text-xl font-bold text-sky-500 mt-1">{products.length} SKUs</p>
                <p className="text-[10px] text-muted-foreground mt-0.5">Registered in current store workspace</p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-sky-500/10 border border-sky-500/20 space-y-2">
              <h4 className="font-bold text-sm text-foreground flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-sky-500" /> Store Action Items
              </h4>
              <ul className="space-y-1.5 text-xs text-foreground/90 pl-1">
                <li className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-sky-500 mt-1.5 shrink-0" />
                  <span>Maintain stock safety buffers for high turnover items to prevent POS stockouts.</span>
                </li>
                <li className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-sky-500 mt-1.5 shrink-0" />
                  <span>Review supplier invoices in Purchases module to ensure accurate unit costs.</span>
                </li>
              </ul>
            </div>
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-border gap-2">
            <Button
              variant="outline"
              onClick={() => setRecommendationModalOpen(false)}
              className="rounded-xl text-xs"
            >
              Dismiss
            </Button>
            <Button
              onClick={() => {
                setRecommendationModalOpen(false);
                navigate("/dashboard/purchases");
              }}
              className="rounded-xl bg-sky-500 hover:bg-sky-600 text-white border-0 text-xs font-bold px-4"
            >
              Open Purchases &amp; POs <ArrowRight className="w-3.5 h-3.5 ml-1.5" />
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ========================================================================= */}
      {/* FULL PROCUREMENT ANALYSIS MODAL                                           */}
      {/* ========================================================================= */}
      <Dialog open={procurementModalOpen} onOpenChange={setProcurementModalOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-rose-500/15 text-rose-500 flex items-center justify-center">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <span className="text-[10px] font-bold tracking-widest text-rose-500 uppercase">
                  PROCUREMENT INTELLIGENCE
                </span>
                <DialogTitle className="text-lg font-bold">
                  Inventory Aging &amp; Stock Turnover
                </DialogTitle>
              </div>
            </div>
            <DialogDescription className="text-xs text-muted-foreground pt-1">
              Breakdown of inventory holding periods for {active?.business_name || "this store"}.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2 text-xs">
            <div className="rounded-xl border border-border overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-muted/50 text-[10px] font-bold uppercase text-muted-foreground">
                    <th className="py-2.5 px-3">Item Name</th>
                    <th className="py-2.5 px-3 text-center">Stock Held</th>
                    <th className="py-2.5 px-3 text-center">Age (Days)</th>
                    <th className="py-2.5 px-3 text-right">Turnover Strategy</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {bottlenecks.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-muted-foreground">
                        No aging inventory bottlenecks found.
                      </td>
                    </tr>
                  ) : (
                    bottlenecks.map((b) => (
                      <tr key={b.id}>
                        <td className="py-2.5 px-3 font-bold text-foreground">{b.name}</td>
                        <td className="py-2.5 px-3 text-center font-mono font-bold">{b.unitsStagnant} units</td>
                        <td className="py-2.5 px-3 text-center text-rose-500 font-bold">{b.ageDays}d</td>
                        <td className="py-2.5 px-3 text-right">
                          <span className="px-2 py-0.5 rounded-full text-[9px] font-bold uppercase bg-amber-500/15 text-amber-600">
                            {b.action}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="p-3.5 rounded-xl bg-muted/30 border border-border text-muted-foreground">
              <p className="font-semibold text-foreground mb-1">Recommended Actions for {active?.business_name}:</p>
              <p>1. Track real-time inventory counts and configure low-stock alerts.</p>
              <p>2. Create purchase orders directly from the Purchases module when stock reaches reorder levels.</p>
            </div>
          </div>

          <div className="flex items-center justify-between pt-3 border-t border-border gap-2">
            <Button
              variant="outline"
              onClick={() => setProcurementModalOpen(false)}
              className="cta-btn-outline rounded-xl text-xs"
            >
              Close
            </Button>
            <Button
              onClick={() => {
                setProcurementModalOpen(false);
                navigate("/dashboard/inventory");
              }}
              className="cta-btn rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 text-xs font-bold px-4"
            >
              Manage Inventory Stock
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </UserPanelGate>
  );
};

export default UserAnalytics;

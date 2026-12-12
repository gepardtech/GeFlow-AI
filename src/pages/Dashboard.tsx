import { useEffect, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import UserPanelGate from "@/components/UserPanelGate";
import { usePlan } from "@/hooks/usePlan";
import { usePlatformFeatures } from "@/hooks/usePlatformFeatures";
import { useActiveBusiness } from "@/hooks/useActiveBusiness";
import { useMoney } from "@/lib/currency";
import { useStaffRole } from "@/hooks/useStaffRole";
import { fetchSyncedReportsData } from "@/lib/businessSync";
import { hasPendingBusinessOnboarding, isAdminEmail } from "@/lib/onboardingRedirect";
import { isBrowserOnline, resolveEffectiveUserId } from "@/lib/offlineAuth";
import { getOfflineCatalogSnapshot, listOfflineTransactionsByScope } from "@/lib/offlinePosDb";
import {
  getOfflineWorkspaceSnapshot,
  mergeOfflineTransactionsIntoWorkspaceData,
  overlayPendingStockOnProducts,
  saveOfflineWorkspaceSnapshot,
} from "@/lib/offlineDataOverlay";
import {
  Package,
  ShoppingCart,
  BarChart3,
  Plus,
  Sparkles,
  AlertTriangle,
  Clock,
  TrendingUp,
  Info,
  ArrowRight,
  CheckCircle2,
} from "lucide-react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import DashboardCardModal, { DashboardModalType } from "@/components/dashboard/DashboardCardModal";
import { DashboardPageSkeleton } from "@/components/ui/PageSkeletons";

interface DayPoint {
  day: string;
  sales: number;
  profit: number;
}
interface Operation {
  id: string;
  type: string;
  amount: number;
  meta: string;
  status: string;
}
interface TopItem {
  name: string;
  units: number;
  profit: number;
}

const Stat = ({
  label,
  value,
  delta,
  deltaClass = "text-emerald-500",
  icon: Icon,
  iconClass,
  glow = "card-glow-sky",
  delay = "",
  onClick,
}: any) => (
  <button
    onClick={onClick}
    className={`text-left glass-card ${glow} animate-enter ${delay} p-3.5 sm:p-5 group min-w-0 w-full overflow-hidden flex flex-col justify-between cursor-pointer`}
  >
    <div className="flex items-start justify-between gap-2 mb-2.5 sm:mb-4 w-full">
      <div
        className={`h-8 w-8 sm:h-9 sm:w-9 rounded-lg flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 ${iconClass}`}
      >
        <Icon className="h-4 w-4" />
      </div>
      {delta && (
        <span
          className={`text-[10px] sm:text-[11px] font-bold px-2 py-0.5 rounded-full shrink-0 whitespace-nowrap ${deltaClass}`}
        >
          {delta}
        </span>
      )}
    </div>
    <div className="w-full min-w-0">
      <p className="text-[10px] sm:text-[11px] font-bold tracking-wider text-muted-foreground mb-1 truncate uppercase">
        {label}
      </p>
      <p
        className="text-lg sm:text-xl md:text-2xl font-bold tracking-tight text-foreground truncate"
        title={String(value)}
      >
        {value}
      </p>
    </div>
  </button>
);

const Dashboard = () => {
  const navigate = useNavigate();
  const { plan, planId, fullName, email, userId, isPaid, isExpired, loading: planLoading } = usePlan();
  const { isEnabled: isFeatureEnabled, expansionModules } = usePlatformFeatures(planId);
  const { active, businesses, staffBusinesses, hasLoaded, loading: bizLoading, mode, reload: reloadBiz } = useActiveBusiness();
  const { isCashier, isInventoryClerk, isManager, isOwner } = useStaffRole();

  const [loading, setLoading] = useState(true);
  const [kpis, setKpis] = useState({
    todaySales: 0,
    todayProfit: 0,
    totalRevenue: 0,
    totalProducts: 0,
    lowStock: 0,
  });
  const [chart, setChart] = useState<DayPoint[]>([]);
  const [operations, setOperations] = useState<Operation[]>([]);
  const [topItems, setTopItems] = useState<TopItem[]>([]);
  const [alerts, setAlerts] = useState<
    { title: string; sub: string; tone: "amber" | "rose" }[]
  >([]);
  const [activeModalType, setActiveModalType] = useState<DashboardModalType>(null);
  const [lowStockItemsList, setLowStockItemsList] = useState<any[]>([]);
  const [outOfStockItemsList, setOutOfStockItemsList] = useState<any[]>([]);
  const [todaySalesCount, setTodaySalesCount] = useState<number>(0);
  const [monthSalesCount, setMonthSalesCount] = useState<number>(0);

  const { format: money, currency: moneyCurrency } = useMoney();

  const activeId = active?.id;
  const isStaff = Boolean(active?.is_staff);
  const staffRole = active?.staff_role || "manager";
  const stockAlertLimit = active?.stock_alert_limit;

  const load = useCallback(async () => {
    const uid = await resolveEffectiveUserId();
    if (!uid) {
      return;
    }
    if (!activeId) {
      setLoading(false);
      return;
    }

    const bizId = activeId;
    const since = new Date();
    since.setDate(since.getDate() - 29);
    since.setHours(0, 0, 0, 0);
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);

    let prods: any[] = [];
    let allSales: any[] = [];
    let allSaleItems: any[] = [];
    let allMovements: any[] = [];
    let usedPreAdjustedCatalogSnapshot = false;

    if (isBrowserOnline()) {
      try {
        const [
          { data: products },
          { data: sales },
          { data: saleItems },
          { data: movements },
        ] = await Promise.all([
          supabase
            .from("products")
            .select("id, name, stock_units, min_stock_alert, expiry_date, status")
            .eq("business_id", bizId),
          supabase
            .from("sales")
            .select("id, total, profit, status, processed_by, created_at")
            .eq("business_id", bizId)
            .gte("created_at", since.toISOString())
            .order("created_at", { ascending: false }),
          supabase
            .from("sale_items")
            .select("product_name, quantity, unit_price, unit_cost, created_at")
            .eq("owner_user_id", uid)
            .gte("created_at", since.toISOString()),
          supabase
            .from("stock_movements")
            .select("id, type, quantity, created_at, product_id")
            .eq("business_id", bizId)
            .eq("type", "in")
            .order("created_at", { ascending: false })
            .limit(5),
        ]);

        prods = products ?? [];
        allSales = sales ?? [];
        allSaleItems = saleItems ?? [];
        allMovements = movements ?? [];

        // Fallback when direct Supabase queries fail or return empty under RLS/staff scope
        if (
          (products === null && sales === null) ||
          (prods.length === 0 && allSales.length === 0 && allMovements.length === 0)
        ) {
          const synced = await fetchSyncedReportsData(bizId, staffRole, isStaff);
          if (synced.products.length > 0 || synced.sales.length > 0 || synced.stock_movements.length > 0) {
            if (prods.length === 0) prods = synced.products;
            if (allSales.length === 0) allSales = synced.sales;
            if (allSaleItems.length === 0) allSaleItems = synced.sale_items;
            if (allMovements.length === 0) allMovements = synced.stock_movements;
          }
        }

        if (prods.length > 0 || allSales.length > 0 || allMovements.length > 0) {
          saveOfflineWorkspaceSnapshot(uid, bizId, {
            products: prods,
            sales: allSales,
            saleItems: allSaleItems,
            stockMovements: allMovements,
          });
        }
      } catch {
        /* fallback to cached offline snapshot below */
      }
    }

    if (prods.length === 0 && allSales.length === 0 && allMovements.length === 0) {
      const wsSnap = getOfflineWorkspaceSnapshot(uid, bizId);
      if (wsSnap) {
        prods = Array.isArray(wsSnap.products) ? wsSnap.products : [];
        allSales = Array.isArray(wsSnap.sales) ? wsSnap.sales : [];
        allSaleItems = Array.isArray(wsSnap.saleItems) ? wsSnap.saleItems : [];
        allMovements = Array.isArray(wsSnap.stockMovements) ? wsSnap.stockMovements : [];
      }
      if (prods.length === 0) {
        const catSnap = await getOfflineCatalogSnapshot(uid, bizId);
        if (catSnap && Array.isArray(catSnap.products) && catSnap.products.length > 0) {
          prods = catSnap.products;
          usedPreAdjustedCatalogSnapshot = true;
        }
      }
    }

    try {
      const offlineTxs = await listOfflineTransactionsByScope(bizId, uid);
      if (offlineTxs.length > 0) {
        const merged = mergeOfflineTransactionsIntoWorkspaceData({
          sales: allSales,
          saleItems: allSaleItems,
          offlineTransactions: offlineTxs,
        });
        allSales = merged.sales;
        allSaleItems = merged.saleItems;
        prods = overlayPendingStockOnProducts(prods, offlineTxs, {
          alreadyAdjusted: usedPreAdjustedCatalogSnapshot,
        });
      }
    } catch {
      /* ignore local offline overlay read error */
    }

    // KPIs
    const completed = allSales.filter((s) => s.status === "completed");
    const todaySalesRows = completed.filter(
      (s) => new Date(s.created_at) >= todayStart
    );
    const todaySales = todaySalesRows.reduce((a, s) => a + Number(s.total), 0);
    const todayProfit = todaySalesRows.reduce(
      (a, s) => a + Number(s.profit),
      0
    );
    const totalRevenue = completed.reduce((a, s) => a + Number(s.total), 0);
    const defaultStockThreshold = Number(stockAlertLimit) || 10;
    const lowStockProds = prods.filter((p) => {
      const threshold = Number(p.min_stock_alert) > 0 ? Number(p.min_stock_alert) : defaultStockThreshold;
      return p.stock_units > 0 && p.stock_units <= threshold;
    });
    const outOfStockProds = prods.filter((p) => p.stock_units <= 0);

    setLowStockItemsList(
      lowStockProds.map((p) => ({
        id: p.id,
        name: p.name,
        stock_units: p.stock_units,
        threshold: Number(p.min_stock_alert) > 0 ? Number(p.min_stock_alert) : defaultStockThreshold,
        category: p.category,
      }))
    );
    setOutOfStockItemsList(
      outOfStockProds.map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
      }))
    );
    setTodaySalesCount(todaySalesRows.length);
    setMonthSalesCount(completed.length);

    setKpis({
      todaySales,
      todayProfit,
      totalRevenue,
      totalProducts: prods.length,
      lowStock: lowStockProds.length,
    });

    // Chart — last 30 days
    const byDay: Record<string, { sales: number; profit: number }> = {};
    for (let i = 0; i < 30; i++) {
      const d = new Date(since);
      d.setDate(since.getDate() + i);
      byDay[d.toISOString().slice(0, 10)] = { sales: 0, profit: 0 };
    }
    completed.forEach((s) => {
      const key = new Date(s.created_at).toISOString().slice(0, 10);
      if (byDay[key]) {
        byDay[key].sales += Number(s.total);
        byDay[key].profit += Number(s.profit);
      }
    });
    setChart(
      Object.entries(byDay).map(([k, v]) => ({
        day: new Date(k).toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
        }),
        sales: v.sales,
        profit: v.profit,
      }))
    );

    // Recent operations — sales + stock-in
    const ops: Operation[] = [];
    allSales.slice(0, 4).forEach((s) =>
      ops.push({
        id: s.id,
        type: "Sale",
        amount: Number(s.total),
        meta: `${new Date(s.created_at).toLocaleDateString()} ${new Date(s.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} • ${s.processed_by || "You"}`,
        status: s.status === "completed" ? "COMPLETED" : "PENDING",
      })
    );
    allMovements.slice(0, 2).forEach((m) =>
      ops.push({
        id: m.id,
        type: "Purchase",
        amount: m.quantity,
        meta: `${new Date(m.created_at).toLocaleDateString()} • Stock-in`,
        status: "COMPLETED",
      })
    );
    ops.sort((a, b) => 0);
    setOperations(ops.slice(0, 5));

    // Top growth items
    const agg: Record<string, TopItem> = {};
    allSaleItems.forEach((it) => {
      const k = it.product_name;
      if (!agg[k]) agg[k] = { name: k, units: 0, profit: 0 };
      agg[k].units += it.quantity;
      agg[k].profit +=
        (Number(it.unit_price) - Number(it.unit_cost)) * it.quantity;
    });
    setTopItems(
      Object.values(agg)
        .sort((a, b) => b.profit - a.profit)
        .slice(0, 3)
    );

    // Critical alerts
    const al: { title: string; sub: string; tone: "amber" | "rose" }[] = [];
    prods
      .filter((p) => {
        const threshold = Number(p.min_stock_alert) > 0 ? Number(p.min_stock_alert) : defaultStockThreshold;
        return p.stock_units > 0 && p.stock_units <= threshold;
      })
      .slice(0, 1)
      .forEach((p) =>
        al.push({
          title: `Low Stock: ${p.name}`,
          sub: `${p.stock_units} units remaining.`,
          tone: "amber",
        })
      );
    const soon = new Date();
    soon.setDate(soon.getDate() + 30);
    prods
      .filter((p) => p.expiry_date && new Date(p.expiry_date) <= soon)
      .slice(0, 1)
      .forEach((p) =>
        al.push({
          title: `Expiring: ${p.name}`,
          sub: `Expires ${new Date(p.expiry_date!).toLocaleDateString()}.`,
          tone: "rose",
        })
      );
    setAlerts(al);

    setLoading(false);
  }, [activeId, isStaff, staffRole, stockAlertLimit, navigate]);

  // Load business data and listen to realtime changes cleanly
  useEffect(() => {
    if (!activeId) {
      if (hasLoaded) setLoading(false);
      return;
    }

    load();

    const ch = supabase
      .channel(`dashboard-${activeId}-${Math.random().toString(36).slice(2)}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "products",
          filter: `business_id=eq.${activeId}`,
        },
        () => load()
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "sales",
          filter: `business_id=eq.${activeId}`,
        },
        () => load()
      )
      .subscribe();

    const onRefresh = () => {
      void load();
    };
    window.addEventListener("online", onRefresh);
    window.addEventListener("geflow:sales-updated", onRefresh);
    window.addEventListener("geflow:products-updated", onRefresh);
    window.addEventListener("geflow:stock-updated", onRefresh);
    window.addEventListener("panel:refresh", onRefresh);

    return () => {
      supabase.removeChannel(ch);
      window.removeEventListener("online", onRefresh);
      window.removeEventListener("geflow:sales-updated", onRefresh);
      window.removeEventListener("geflow:products-updated", onRefresh);
      window.removeEventListener("geflow:stock-updated", onRefresh);
      window.removeEventListener("panel:refresh", onRefresh);
    };
  }, [activeId, load, hasLoaded]);

  // BUG 2 recovery guard: if a paid user (or user with pending post-checkout onboarding)
  // reaches /dashboard without any registered owned business, route cleanly to /setup/business.
  useEffect(() => {
    if (planLoading || bizLoading || !hasLoaded) return;
    if (!userId || isAdminEmail(email)) return;
    if (mode === "employee" && staffBusinesses.length > 0) return;
    const paidActive = Boolean(isPaid && !isExpired && planId !== "free");
    const pendingOnboarding = hasPendingBusinessOnboarding(userId);
    if (businesses.length === 0 && (paidActive || pendingOnboarding)) {
      navigate("/setup/business", { replace: true });
    }
  }, [planLoading, bizLoading, hasLoaded, userId, email, mode, staffBusinesses.length, isPaid, isExpired, planId, businesses.length, navigate]);

  const firstName = fullName?.split(" ")[0] || "there";
  const initial = firstName.charAt(0).toUpperCase();
  const hasData = chart.some((c) => c.sales > 0);

  // Show realistic skeleton only on initial unresolved bootstrap, never flash on updates
  if ((loading && !hasLoaded) || (bizLoading && !activeId && !hasLoaded)) {
    return (
      <UserPanelGate pageTitle="Dashboard" module="dashboard">
        <DashboardPageSkeleton />
      </UserPanelGate>
    );
  }

  return (
    <UserPanelGate pageTitle="Dashboard" module="dashboard">
      <div className="w-full space-y-6 min-w-0 pb-10">
        {!active && mode === "employee" ? (
          <div className="p-8 sm:p-12 rounded-3xl premium-card card-glow-sky animate-enter text-center space-y-4 max-w-xl mx-auto my-8">
            <div className="w-16 h-16 rounded-2xl bg-sky-500/15 text-sky-500 flex items-center justify-center mx-auto text-2xl font-bold">
              👨‍💼
            </div>
            <div className="space-y-2">
              <h2 className="text-xl font-bold text-foreground">Employee Workspace · Standby</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                You are logged into your staff account. No store assignment was found for your account yet. When your Store Owner invites or assigns you via Staff Management, your assigned business, terminal, and inventory catalog will appear here automatically.
              </p>
            </div>
            <div className="pt-2 flex items-center justify-center gap-3">
              <button
                onClick={() => {
                  reloadBiz();
                  window.dispatchEvent(new CustomEvent("panel:refresh"));
                }}
                className="cta-btn h-10 px-5 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 text-xs font-bold shadow-sm cursor-pointer"
              >
                Refresh Invitations
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* ========================================================================= */}
            {/* HEADER SECTION (Welcome Title + Action CTAs)                             */}
            {/* ========================================================================= */}
            {!active && mode !== "employee" && (
              <div className="p-5 sm:p-6 rounded-2xl premium-card card-glow-sky animate-enter flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                <div className="space-y-1 max-w-xl">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-500/10 text-sky-600 dark:text-sky-400 text-xs font-bold">
                    <span>Store Setup</span>
                  </div>
                  <h3 className="text-base sm:text-lg font-bold text-foreground">Welcome to your Store Workspace!</h3>
                  <p className="text-xs sm:text-sm text-muted-foreground">
                    You haven't set up a store yet. Launch your business setup to configure your store name, currency, and begin managing inventory and POS orders.
                  </p>
                </div>
                <button
                  onClick={() => navigate("/setup/business")}
                  className="cta-btn h-10 px-5 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 text-xs sm:text-sm font-bold inline-flex items-center gap-2 shadow-sm whitespace-nowrap cursor-pointer"
                >
                  <Plus className="h-4 w-4" /> Set Up Business
                </button>
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 min-w-0">
              <div className="min-w-0 flex-1">
                <h1 className="text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight mb-1 truncate text-foreground">
                  Welcome back, {firstName} 👋
                </h1>
                <p className="text-xs sm:text-sm text-muted-foreground truncate">
                  {isCashier
                    ? "POS terminal and sales overview dashboard."
                    : "Here's your business pulse for the last 30 days."}
                </p>
              </div>
              <div className="mobile-cta-row sm:flex-wrap shrink-0">
                {isFeatureEnabled("pos") && (
                  <button
                    onClick={() => navigate("/dashboard/pos")}
                    className="cta-btn h-8 sm:h-10 px-2.5 sm:px-4 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 text-[11px] sm:text-sm font-bold inline-flex items-center gap-1 sm:gap-2 shadow-md shadow-sky-500/25 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" /> New Sale (POS)
                  </button>
                )}
                {!isCashier && isFeatureEnabled("inventory") && (
                  <button
                    onClick={() => navigate("/dashboard/inventory")}
                    className="cta-btn-outline h-8 sm:h-10 px-2.5 sm:px-4 rounded-xl bg-card border border-border/80 text-foreground text-[11px] sm:text-sm font-bold inline-flex items-center gap-1 sm:gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Plus className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" /> Add Product
                  </button>
                )}
                {isFeatureEnabled("reports") && (
                  <button
                    onClick={() => navigate("/dashboard/reports")}
                    className="cta-btn-outline h-8 sm:h-10 px-2.5 sm:px-4 rounded-xl bg-card border border-border/80 text-foreground text-[11px] sm:text-sm font-bold inline-flex items-center gap-1 sm:gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Clock className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" /> Reports
                  </button>
                )}
              </div>
            </div>

            {expansionModules.length > 0 && (
              <div
                data-testid="dashboard-expansion-capabilities"
                className="rounded-2xl border border-violet-500/25 bg-gradient-to-r from-violet-500/10 via-sky-500/10 to-emerald-500/10 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start sm:items-center gap-3 min-w-0">
                  <div className="h-9 w-9 rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
                    <Sparkles className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm font-bold text-foreground truncate">
                      {expansionModules.length} Unlocked Capabilities Active
                    </p>
                    <div className="flex items-center gap-1.5 flex-wrap mt-1">
                      {expansionModules.slice(0, 4).map((m) => (
                        <span
                          key={m.module_code}
                          className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-card border border-border text-foreground"
                        >
                          <CheckCircle2 className="h-2.5 w-2.5 text-emerald-500 shrink-0" />
                          <span className="truncate max-w-[160px]">{m.name}</span>
                        </span>
                      ))}
                      {expansionModules.length > 4 && (
                        <span className="text-[10px] font-bold text-muted-foreground">
                          +{expansionModules.length - 4} more
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => navigate("/dashboard/features")}
                  className="cta-btn-outline h-8 sm:h-9 px-3 rounded-xl bg-card border border-border text-xs font-bold text-foreground inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap cursor-pointer"
                >
                  View Capabilities <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

        {/* ========================================================================= */}
        {/* 5 KPI METRICS CARDS (FB-Stories Horizontal Slider on Mobile, Grid on Desktop) */}
        {/* ========================================================================= */}
        <div className="stories-slider-lg lg:grid-cols-5 gap-3 sm:gap-4 min-w-0">
          <Stat
            label="TODAY SALES"
            value={money(kpis.todaySales)}
            iconClass="bg-blue-500/15 text-blue-500"
            glow="card-glow-sky"
            delay="stagger-1"
            icon={ShoppingCart}
            onClick={() => setActiveModalType("today_sales")}
          />
          <Stat
            label="TODAY PROFIT"
            value={money(kpis.todayProfit)}
            iconClass="bg-emerald-500/15 text-emerald-500"
            glow="card-glow-emerald"
            delay="stagger-2"
            icon={TrendingUp}
            onClick={() => setActiveModalType("today_profit")}
          />
          <Stat
            label="TOTAL REVENUE"
            value={money(kpis.totalRevenue)}
            iconClass="bg-purple-500/15 text-purple-500"
            glow="card-glow-violet"
            delay="stagger-3"
            icon={BarChart3}
            onClick={() => setActiveModalType("total_revenue")}
          />
          <Stat
            label="TOTAL PRODUCTS"
            value={kpis.totalProducts.toLocaleString()}
            iconClass="bg-amber-500/15 text-amber-500"
            glow="card-glow-amber"
            delay="stagger-4"
            icon={Package}
            onClick={() => setActiveModalType("total_products")}
          />
          <Stat
            label="LOW STOCK"
            value={kpis.lowStock}
            delta={kpis.lowStock > 0 ? "ALERT" : "OK"}
            deltaClass={
              kpis.lowStock > 0
                ? "bg-rose-500/15 text-rose-500 font-bold"
                : "bg-emerald-500/15 text-emerald-500 font-bold"
            }
            iconClass="bg-rose-500/15 text-rose-500"
            glow="card-glow-rose"
            delay="stagger-5"
            icon={AlertTriangle}
            onClick={() => setActiveModalType("low_stock")}
          />
        </div>

        {/* ========================================================================= */}
        {/* REVENUE VELOCITY CHART & GEFLOW INTELLIGENCE SIDEBAR                      */}
        {/* ========================================================================= */}
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-4 sm:gap-6 min-w-0">
          {/* Revenue Velocity Chart Card */}
          <div
            onClick={() => setActiveModalType("revenue_velocity")}
            className="premium-card card-glow-indigo animate-enter p-4 sm:p-6 min-w-0 overflow-hidden flex flex-col justify-between cursor-pointer group"
            title="Click to view Revenue Velocity Breakdown"
          >
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-4 min-w-0">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-base sm:text-lg truncate text-foreground group-hover:text-sky-600 dark:group-hover:text-sky-400 transition-colors">
                    Revenue Velocity
                  </h3>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-muted text-muted-foreground flex items-center gap-1">
                    <Info className="h-3 w-3" /> Insights
                  </span>
                </div>
                <p className="text-xs text-muted-foreground truncate">
                  Visual correlation between total sales and net profit margins.
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs shrink-0">
                <span className="inline-flex items-center gap-1.5 font-bold text-muted-foreground whitespace-nowrap">
                  <span className="h-2 w-2 rounded-full bg-sky-400 shrink-0" />{" "}
                  SALES
                </span>
                <span className="inline-flex items-center gap-1.5 font-bold text-muted-foreground whitespace-nowrap">
                  <span className="h-2 w-2 rounded-full bg-violet-400 shrink-0" />{" "}
                  PROFIT
                </span>
              </div>
            </div>

            <div className="h-64 sm:h-72 w-full min-w-0">
              {hasData ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={chart}
                    margin={{ top: 10, right: 10, bottom: 0, left: 0 }}
                  >
                    <defs>
                      <linearGradient id="g1" x1="0" y1="0" x2="0" y2="1">
                        <stop
                          offset="0%"
                          stopColor="#38bdf8"
                          stopOpacity={0.4}
                        />
                        <stop
                          offset="100%"
                          stopColor="#38bdf8"
                          stopOpacity={0}
                        />
                      </linearGradient>
                      <linearGradient id="g2" x1="0" y1="0" x2="0" y2="1">
                        <stop
                          offset="0%"
                          stopColor="#c084fc"
                          stopOpacity={0.35}
                        />
                        <stop
                          offset="100%"
                          stopColor="#c084fc"
                          stopOpacity={0}
                        />
                      </linearGradient>
                    </defs>
                    <XAxis
                      dataKey="day"
                      tick={{
                        fontSize: 10,
                        fill: "hsl(var(--muted-foreground))",
                      }}
                      interval={3}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={{
                        background: "hsl(var(--card))",
                        border: "1px solid hsl(var(--border))",
                        borderRadius: 12,
                        fontSize: 12,
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="sales"
                      stroke="#38bdf8"
                      strokeWidth={2.5}
                      fill="url(#g1)"
                    />
                    <Area
                      type="monotone"
                      dataKey="profit"
                      stroke="#c084fc"
                      strokeWidth={2.5}
                      fill="url(#g2)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <div className="h-full flex flex-col items-center justify-center text-center text-muted-foreground">
                  <BarChart3 className="h-8 w-8 mb-2 opacity-50" />
                  <p className="font-bold text-sm text-foreground">
                    No sales recorded yet
                  </p>
                  <p className="text-xs mt-1">
                    Process sales in the POS terminal to see revenue trends here.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Geflow Intelligence + Alerts */}
          <div className="space-y-4 min-w-0">
            {/* Geflow Intelligence Banner (Strict AI Demo freeze: no float or hover shift) */}
            <div
              data-ai-demo="true"
              onClick={() => setActiveModalType("geflow_intelligence")}
              className="rounded-2xl p-4 sm:p-5 bg-gradient-to-br from-sky-500 via-cyan-500 to-indigo-600 text-white shadow-xl min-w-0 overflow-hidden flex flex-col justify-between cursor-pointer"
            >
              <div>
                <div className="inline-flex items-center gap-1.5 text-[10px] font-bold tracking-widest bg-white/20 px-2.5 py-1 rounded-full whitespace-nowrap">
                  <Sparkles className="h-3 w-3 shrink-0" /> GEFLOW INTELLIGENCE
                </div>
                <h3 className="font-bold text-lg sm:text-xl mt-3 break-words">
                  {kpis.lowStock > 0
                    ? `${kpis.lowStock} SKU${
                        kpis.lowStock > 1 ? "s" : ""
                      } need restocking`
                    : kpis.totalProducts === 0
                    ? "Add your first product"
                    : "Inventory looks healthy"}
                </h3>
                <p className="text-xs text-white/90 mt-1.5 leading-relaxed break-words">
                  {kpis.lowStock > 0
                    ? "Some products are approaching their safety threshold. Review and restock to avoid stockouts."
                    : kpis.totalProducts === 0
                    ? "Start by registering products in the Inventory Hub to unlock live analytics."
                    : "No low-stock alerts right now. Keep processing sales to grow your insights."}
                </p>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveModalType("geflow_intelligence");
                }}
                className="w-full mt-4 h-10 rounded-xl bg-white text-sky-700 hover:bg-sky-50 text-xs font-extrabold tracking-wider transition shadow-sm shrink-0 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {kpis.totalProducts === 0
                  ? "REVIEW INVENTORY RECOMMENDATIONS"
                  : "REVIEW RECOMMENDATION & AI SUGGESTIONS"}
              </button>
            </div>

            {/* Critical Alerts Box */}
            <div
              onClick={() => setActiveModalType("critical_alerts")}
              className="premium-card card-glow-amber animate-enter p-4 sm:p-5 min-w-0 overflow-hidden cursor-pointer"
            >
              <h3 className="font-bold text-sm sm:text-base mb-3 inline-flex items-center gap-2 truncate text-foreground">
                <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />{" "}
                Critical Alerts
              </h3>
              <div className="space-y-2.5">
                {alerts.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-2">
                    No critical alerts. Everything is in order.
                  </p>
                ) : (
                  alerts.map((a, i) => (
                    <div
                      key={i}
                      className={`${
                        a.tone === "amber"
                          ? "bg-amber-500/10 border-amber-500/20"
                          : "bg-rose-500/10 border-rose-500/20"
                      } border rounded-xl p-3 min-w-0`}
                    >
                      <p className="text-xs font-bold truncate text-foreground">
                        {a.title}
                      </p>
                      <p className="text-[11px] text-muted-foreground mt-0.5 truncate">
                        {a.sub}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* RECENT OPERATIONS & TOP GROWTH ITEMS                                      */}
        {/* ========================================================================= */}
        <div className="grid grid-cols-1 lg:grid-cols-[1fr_360px] gap-4 sm:gap-6 min-w-0">
          {/* Recent Operations */}
          <div className="premium-card card-glow-sky animate-enter p-4 sm:p-6 min-w-0 overflow-hidden">
            <div className="flex items-center justify-between gap-3 mb-4 min-w-0">
              <div className="min-w-0 flex-1">
                <h3 className="font-bold text-base sm:text-lg truncate text-foreground">
                  Recent Operations
                </h3>
                <p className="text-xs text-muted-foreground truncate">
                  Live stream of billing and stock-in events.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveModalType("recent_operations")}
                className="cta-btn-outline h-8 sm:h-9 px-3 sm:px-4 rounded-xl border border-border/80 bg-card text-foreground text-xs font-bold shrink-0 whitespace-nowrap cursor-pointer"
              >
                VIEW LEDGER
              </button>
            </div>
            {operations.length === 0 ? (
              <div className="py-10 text-center text-muted-foreground">
                <ShoppingCart className="h-7 w-7 mx-auto mb-2 opacity-50" />
                <p className="text-sm font-bold text-foreground">
                  No operations yet
                </p>
                <p className="text-xs mt-1">
                  Sales and stock movements will appear here in real time.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-border/60 min-w-0">
                {operations.map((op) => (
                  <div
                    key={op.id}
                    className="flex items-center justify-between gap-3 py-3 sm:py-4 min-w-0"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div
                        className={`h-9 w-9 sm:h-10 sm:w-10 rounded-xl ${
                          op.type === "Sale"
                            ? "bg-emerald-500/15 text-emerald-500"
                            : "bg-sky-500/15 text-sky-500"
                        } flex items-center justify-center shrink-0`}
                      >
                        {op.type === "Sale" ? (
                          <ShoppingCart className="h-4 w-4" />
                        ) : (
                          <Package className="h-4 w-4" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-xs sm:text-sm truncate text-foreground">
                          {op.type} •{" "}
                          {op.type === "Sale"
                            ? money(op.amount)
                            : `${op.amount} units`}
                        </p>
                        <p className="text-[10px] sm:text-[11px] text-muted-foreground tracking-wider truncate">
                          {op.meta}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`text-[10px] font-bold tracking-wider px-2.5 py-1 rounded-full shrink-0 whitespace-nowrap ${
                        op.status === "COMPLETED"
                          ? "bg-emerald-500/15 text-emerald-500"
                          : "bg-amber-500/15 text-amber-500"
                      }`}
                    >
                      {op.status}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Top Growth Items */}
          <div className="premium-card card-glow-emerald animate-enter p-4 sm:p-6 min-w-0 overflow-hidden flex flex-col justify-between">
            <div>
              <h3 className="font-bold text-base sm:text-lg truncate text-foreground">
                Top Growth Items
              </h3>
              <p className="text-xs text-muted-foreground mb-4 truncate">
                Your most profitable SKUs this month.
              </p>
              {topItems.length === 0 ? (
                <div className="py-8 text-center text-muted-foreground">
                  <TrendingUp className="h-7 w-7 mx-auto mb-2 opacity-50" />
                  <p className="text-sm font-bold text-foreground">
                    No sales data yet
                  </p>
                </div>
              ) : (
                <div className="space-y-3 min-w-0">
                  {topItems.map((item, i) => (
                    <div
                      key={item.name}
                      className="flex items-center gap-2.5 sm:gap-3 py-2 min-w-0"
                    >
                      <div className="h-7 w-7 sm:h-8 sm:w-8 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold text-xs shrink-0">
                        {i + 1}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p
                          className="font-bold text-xs sm:text-sm truncate text-foreground"
                          title={item.name}
                        >
                          {item.name}
                        </p>
                        <p className="text-[10px] text-muted-foreground tracking-wider truncate">
                          {item.units} UNITS SOLD
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-xs font-bold text-emerald-500">
                          {money(item.profit)}
                        </p>
                        <p className="text-[9px] sm:text-[10px] text-muted-foreground tracking-wider">
                          PROFIT
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {!isCashier && (
              <button
                type="button"
                onClick={() => setActiveModalType("top_growth")}
                className="cta-btn-outline w-full mt-4 h-9 sm:h-10 rounded-xl border border-sky-500/25 text-xs font-bold tracking-wider text-sky-600 dark:text-sky-400 truncate cursor-pointer"
              >
                FULL INVENTORY ANALYTICS →
              </button>
            )}
          </div>
        </div>
        </>
        )}

        <DashboardCardModal
          data={
            activeModalType
              ? {
                  type: activeModalType,
                  businessName: active?.business_name || "Your Store",
                  currency: active?.currency || moneyCurrency || "USD",
                  money,
                  kpis,
                  chart,
                  operations,
                  topItems,
                  alerts,
                  lowStockItems: lowStockItemsList,
                  outOfStockItems: outOfStockItemsList,
                  todayTransactionsCount: todaySalesCount,
                  monthTransactionsCount: monthSalesCount,
                }
              : null
          }
          onClose={() => setActiveModalType(null)}
        />
      </div>
    </UserPanelGate>
  );
};

export default Dashboard;

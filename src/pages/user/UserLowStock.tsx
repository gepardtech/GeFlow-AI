import { useEffect, useState, useCallback } from "react";
import {
  TriangleAlert, RefreshCw, Search, Filter, Package, MoreVertical, Boxes, Layers, PackagePlus, Sparkles,
} from "lucide-react";
import UserPanelGate from "@/components/UserPanelGate";
import { useActiveBusiness } from "@/hooks/useActiveBusiness";
import { useProductCategories } from "@/hooks/useProductCategories";
import { usePlan } from "@/hooks/usePlan";
import { usePlanLimits } from "@/hooks/usePlanLimits";
import { supabase } from "@/integrations/supabase/client";
import { useMoney } from "@/lib/currency";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import BulkReplenishmentDialog, { DeficitProduct } from "@/components/inventory/BulkReplenishmentDialog";
import StockUpdateDialog from "@/components/inventory/StockUpdateDialog";
import type { ProductRecord } from "@/components/inventory/ProductDialog";
import { fetchSyncedProducts, fetchSyncedReportsData, isDemoProduct } from "@/lib/businessSync";
import { computeProductStock, isProductLowStock, formatUomPlural } from "@/lib/uomRegistry";
import {
  computeStockoutPredictions,
  getUrgentStockoutPredictions,
  type StockoutPrediction,
} from "@/lib/stockPrediction";

interface LowProduct extends DeficitProduct {
  purchase_cost: number;
  retail_price: number;
  min_stock_alert: number;
  uom?: string | null;
  units_per_uom?: number | null;
  base_unit?: string | null;
  description?: string | null;
}

const UserLowStock = () => {
  const { active, industryType, categoryName, loading: bizLoading } = useActiveBusiness();
  const { all: categories } = useProductCategories(industryType, categoryName);
  const { plan, email } = usePlan();
  const { getLimit } = usePlanLimits();
  const { format: fmt } = useMoney();

  const [rows, setRows] = useState<LowProduct[]>([]);
  const [predictions, setPredictions] = useState<Record<string, StockoutPrediction>>({});
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState("");
  const [search, setSearch] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [stockTarget, setStockTarget] = useState<ProductRecord | null>(null);

  // Supabase plan_limits — null = unlimited
  const limitRaw = getLimit("low_stock");
  const maxItems = limitRaw === null ? 999999 : limitRaw;
  const catName = (id: string | null) => categories.find((c) => c.id === id)?.name ?? "General";

  const activeId = active?.id;
  const isStaff = Boolean(active?.is_staff);
  const staffRole = active?.staff_role;
  const ownerUserId = active?.owner_user_id;
  const stockAlertLimit = active?.stock_alert_limit ?? 10;

  const load = useCallback(async (isSilent = false) => {
    if (!activeId) { setLoading(false); return; }
    if (!isSilent) setLoading(true);
    let data: any[] | null = null;

    try {
      const res = await supabase
        .from("products")
        .select("id, name, internal_sku, barcode, category_id, purchase_cost, retail_price, stock_units, min_stock_alert, batch_number, expiry_date, uom, units_per_uom, base_unit, description")
        .eq("business_id", activeId)
        .order("stock_units", { ascending: true });
      data = res.data;

      if (!data || data.length === 0 || isStaff) {
        const synced = await fetchSyncedProducts(activeId, {
          role: staffRole || "manager",
          isStaff,
          ownerUserId,
        });
        if (synced && synced.length > 0) {
          data = synced as any;
        }
      }
      
      const defaultThreshold = stockAlertLimit;
      const cleanProds = (data ?? []).filter((p: any) => !isDemoProduct(p));
      const low = cleanProds.filter((p: any) => isProductLowStock(p, defaultThreshold));
      setRows(low as LowProduct[]);

      // Compute rule-based stockout forecast from last 30 days of POS sales
      const since = new Date();
      since.setDate(since.getDate() - 30);
      let saleItems: any[] = [];
      try {
        const effectiveUid = ownerUserId || userId;
        if (effectiveUid) {
          const siRes = await supabase
            .from("sale_items")
            .select("product_id, product_name, quantity, created_at")
            .eq("owner_user_id", effectiveUid)
            .gte("created_at", since.toISOString());
          if (Array.isArray(siRes.data)) saleItems = siRes.data;
        }
        if (saleItems.length === 0) {
          const syncedRep = await fetchSyncedReportsData(activeId, staffRole || "manager", isStaff);
          if (Array.isArray(syncedRep?.sale_items)) saleItems = syncedRep.sale_items;
        }
      } catch {
        /* non-blocking forecast */
      }
      setPredictions(computeStockoutPredictions(low, saleItems, { lookbackDays: 30, targetCoverDays: 14 }));
    } catch (err) {
      console.warn("Failed to load low stock:", err);
    } finally {
      setLoading(false);
    }
  }, [activeId, isStaff, staffRole, ownerUserId, stockAlertLimit, userId]);

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      setUserId(user?.id ?? "");
    })();
  }, []);

  useEffect(() => { if (!bizLoading && activeId) load(false); }, [bizLoading, activeId, load]);

  useEffect(() => {
    if (!activeId) return;
    const ch = supabase.channel(`lowstock-${activeId}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "products", filter: `business_id=eq.${activeId}` }, () => load(true))
      .subscribe();

    const onUpdate = () => load(true);
    window.addEventListener("geflow:products-updated", onUpdate);
    window.addEventListener("geflow:stock-updated", onUpdate);
    window.addEventListener("panel:refresh", onUpdate);

    return () => {
      supabase.removeChannel(ch);
      window.removeEventListener("geflow:products-updated", onUpdate);
      window.removeEventListener("geflow:stock-updated", onUpdate);
      window.removeEventListener("panel:refresh", onUpdate);
    };
  }, [activeId, load]);

  const filtered = rows.filter((r) =>
    r.name.toLowerCase().includes(search.toLowerCase()) ||
    (r.internal_sku ?? "").toLowerCase().includes(search.toLowerCase()) ||
    (r.barcode ?? "").toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <UserPanelGate pageTitle="Low Stock" module="inventory">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 min-w-0">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2.5 sm:gap-3 flex-wrap">
            <h1 className="text-2xl sm:text-3xl md:text-4xl font-extrabold tracking-tight truncate text-foreground">Threshold Ledger</h1>
            <span className="text-[10px] font-bold tracking-widest px-2.5 py-1 rounded-full bg-amber-500 text-white shrink-0">{rows.length} WARNINGS ACTIVE</span>
          </div>
          <p className="text-xs sm:text-sm italic text-muted-foreground mt-1 truncate">"Replenish before the shelf runs dry — protect every sale."</p>
        </div>
        <div className="mobile-cta-row sm:flex-wrap shrink-0">
          <Button variant="outline" onClick={() => load(false)} className="cta-btn-outline h-8 sm:h-11 px-2.5 sm:px-4 rounded-xl text-[11px] sm:text-sm font-bold whitespace-nowrap shrink-0"><RefreshCw className="h-3.5 w-3.5 sm:h-4 sm:w-4 mr-1 sm:mr-1.5 shrink-0" /> Sync Levels</Button>
          <Button onClick={() => setBulkOpen(true)} disabled={rows.length === 0} className="cta-btn h-8 sm:h-11 px-2.5 sm:px-4 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white text-[11px] sm:text-sm font-bold border-0 whitespace-nowrap shrink-0"><Layers className="h-3.5 w-3.5 sm:h-4 sm:w-4 mr-1 sm:mr-1.5 shrink-0" /> Bulk Replenish</Button>
        </div>
      </div>

      {/* Search + filter */}
      <div className="flex items-center gap-2 sm:gap-3 mb-4 min-w-0">
        <div className="relative flex-1 min-w-0">
          <Search className="absolute left-3.5 sm:left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter low stock by name, barcode or SKU..." className="w-full h-10 sm:h-12 pl-9 sm:pl-11 pr-3 sm:pr-4 bg-card border border-border/80 rounded-2xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-amber-500/30" />
        </div>
        <button className="cta-btn-outline h-10 sm:h-12 px-3 sm:px-5 rounded-2xl bg-card border border-border/80 text-[11px] sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 sm:gap-2 hover:bg-muted whitespace-nowrap shrink-0"><Filter className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" /> <span className="hidden xs:inline sm:inline">Refine Registry</span><span className="xs:hidden sm:hidden">Filter</span></button>
      </div>

      {/* POS Sales-Velocity Run-Out Forecast Banner */}
      {(() => {
        const urgent = getUrgentStockoutPredictions(predictions, 7);
        if (urgent.length === 0) return null;
        return (
          <div className="mb-5 rounded-2xl border border-sky-500/25 bg-sky-500/10 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex items-start sm:items-center gap-2.5 min-w-0">
              <div className="h-8 w-8 rounded-xl bg-sky-500/20 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                <Sparkles className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold text-foreground">
                  {urgent.length} top {urgent.length === 1 ? "seller is" : "sellers are"} predicted to run out within 7 days
                </p>
                <p className="text-[11px] sm:text-xs text-muted-foreground truncate">
                  Fastest mover: <span className="font-semibold text-foreground">{urgent[0].productName}</span> ({urgent[0].label} • {urgent[0].detail})
                </p>
              </div>
            </div>
            <Button
              size="sm"
              onClick={() => setBulkOpen(true)}
              className="cta-btn h-8 px-3 rounded-xl text-[11px] font-bold whitespace-nowrap shrink-0"
            >
              Reorder Soon
            </Button>
          </div>
        );
      })()}

      {/* Table / Non-Scrollable Responsive Ledger */}
      <div className="premium-card card-glow-amber animate-enter rounded-2xl overflow-hidden">
        {bizLoading || loading ? (
          <div className="p-12 text-center text-muted-foreground">Loading threshold ledger...</div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center">
            <Package className="h-8 w-8 mx-auto text-muted-foreground mb-3" />
            <p className="font-bold">{search ? "No matching items" : "No low stock items"}</p>
            <p className="text-sm text-muted-foreground mt-1">{search ? "Try a different search." : "All products are above their safety thresholds."}</p>
          </div>
        ) : (
          <>
            {/* Mobile & Small Screen Non-Scrollable Cards (< lg) */}
            <div className="lg:hidden divide-y divide-border" data-testid="low-stock-mobile-list">
              {filtered.map((p) => {
                const stock = computeProductStock(p.stock_units, p.name, p.description, p.uom, p.units_per_uom, p.base_unit);
                const rawThresh = p.min_stock_alert && p.min_stock_alert > 0 ? p.min_stock_alert : (active?.stock_alert_limit ?? 10);
                const critical = stock.listingStock <= rawThresh / 2 || stock.totalSubUnits <= (rawThresh * (stock.packSize || 1)) / 2;

                return (
                  <div key={p.id} className="p-3.5 sm:p-4 space-y-2.5 hover:bg-muted/20 transition-colors min-w-0">
                    <div className="flex items-start justify-between gap-2.5 min-w-0">
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <div className={`h-9 w-9 sm:h-10 sm:w-10 rounded-xl ${critical ? "bg-rose-500/15 text-rose-500" : "bg-amber-500/15 text-amber-500"} flex items-center justify-center shrink-0`}>
                          <Package className="h-4 w-4 sm:h-5 sm:w-5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <p className="font-bold text-xs sm:text-sm text-foreground break-words leading-snug">{p.name}</p>
                            <span className="text-[9px] font-bold tracking-wider px-1.5 py-0.5 rounded bg-muted text-muted-foreground uppercase shrink-0">
                              {catName(p.category_id)}
                            </span>
                          </div>
                          <p className="text-[10px] text-muted-foreground tracking-wider truncate mt-0.5">
                            SKU: {p.internal_sku || "—"} • {p.barcode || "—"}
                          </p>
                        </div>
                      </div>

                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label={`Actions for ${p.name}`}>
                            <MoreVertical className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-48">
                          <DropdownMenuItem onClick={() => setStockTarget(p as unknown as ProductRecord)}><Boxes className="h-4 w-4 mr-2" /> Update Stock</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setBulkOpen(true)}><PackagePlus className="h-4 w-4 mr-2" /> Bulk Replenish</DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-border/50 text-left">
                      <div className="min-w-0">
                        <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">On Hand</p>
                        <p className={`text-xs sm:text-sm font-bold truncate mt-0.5 ${critical ? "text-rose-500" : "text-amber-500"}`}>
                          {stock.displayText}
                        </p>
                        {stock.packSize > 1 && (
                          <p className="text-[9px] text-muted-foreground truncate">{stock.subText}</p>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Threshold</p>
                        <p className="text-xs sm:text-sm font-bold text-foreground truncate mt-0.5">
                          {rawThresh} {formatUomPlural(stock.uomLabel, rawThresh)}
                        </p>
                        {stock.packSize > 1 && rawThresh < stock.packSize && (
                          <p className="text-[9px] text-muted-foreground truncate">
                            ≈ {rawThresh * stock.packSize} {formatUomPlural(stock.subUnitName, rawThresh * stock.packSize).toLowerCase()}
                          </p>
                        )}
                      </div>
                      <div className="min-w-0 flex flex-col items-end justify-between">
                        <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Threat</p>
                        <span className={`inline-block text-[9px] font-bold tracking-wider px-2 py-0.5 rounded-full mt-0.5 whitespace-nowrap ${critical ? "bg-rose-500/15 text-rose-500" : "bg-amber-500/15 text-amber-500"}`}>
                          {critical ? "CRITICAL" : "LOW STOCK"}
                        </span>
                      </div>
                    </div>
                    {predictions[p.id] && predictions[p.id].daysUntilStockout !== null && (
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-border/40 text-[10px]">
                        <span className={`inline-flex items-center gap-1 font-bold ${predictions[p.id].urgency === "critical" ? "text-rose-500" : predictions[p.id].urgency === "warning" ? "text-amber-600 dark:text-amber-400" : "text-sky-600 dark:text-sky-400"}`}>
                          <Sparkles className="h-3 w-3 shrink-0" />
                          {predictions[p.id].label}
                        </span>
                        <span className="text-muted-foreground truncate">{predictions[p.id].detail}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Desktop Full-Width Table (>= lg) — Fits cleanly without horizontal scrolling */}
            <div className="hidden lg:block w-full">
              <table className="w-full table-fixed">
                <thead>
                  <tr className="text-[10px] font-bold tracking-widest text-muted-foreground border-b border-border">
                    <th className="text-left px-4 xl:px-6 py-4 w-[26%]">PRODUCT / SKU</th>
                    <th className="text-left px-3 xl:px-4 py-4 w-[12%]">CATEGORY</th>
                    <th className="text-center px-3 xl:px-4 py-4 w-[13%]">ON HAND</th>
                    <th className="text-center px-3 xl:px-4 py-4 w-[14%]">THRESHOLD</th>
                    <th className="text-center px-3 xl:px-4 py-4 w-[16%]">RUN-OUT FORECAST</th>
                    <th className="text-center px-3 xl:px-4 py-4 w-[11%]">THREAT</th>
                    <th className="text-right px-4 xl:px-6 py-4 w-[8%]">ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((p) => {
                    const stock = computeProductStock(p.stock_units, p.name, p.description, p.uom, p.units_per_uom, p.base_unit);
                    const rawThresh = p.min_stock_alert && p.min_stock_alert > 0 ? p.min_stock_alert : (active?.stock_alert_limit ?? 10);
                    const critical = stock.listingStock <= rawThresh / 2 || stock.totalSubUnits <= (rawThresh * (stock.packSize || 1)) / 2;

                    return (
                      <tr key={p.id} className="border-b border-border last:border-0 hover:bg-muted/30">
                        <td className="px-4 xl:px-6 py-4 min-w-0">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className={`h-10 w-10 rounded-xl ${critical ? "bg-rose-500/15 text-rose-500" : "bg-amber-500/15 text-amber-500"} flex items-center justify-center flex-shrink-0`}><Package className="h-5 w-5" /></div>
                            <div className="min-w-0">
                              <p className="font-bold text-sm truncate">{p.name}</p>
                              <p className="text-[10px] text-muted-foreground tracking-wider truncate">SKU: {p.internal_sku || "—"} <span className="mx-1">•</span> {p.barcode || "—"}</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-3 xl:px-4 py-4 min-w-0"><span className="inline-block max-w-full truncate text-[10px] font-bold tracking-wider px-2.5 py-1 rounded-md bg-muted text-muted-foreground uppercase">{catName(p.category_id)}</span></td>
                        <td className="px-3 xl:px-4 py-4 text-center">
                          <span className={`text-sm font-bold block ${critical ? "text-rose-500" : "text-amber-500"}`}>
                            {stock.displayText}
                          </span>
                          {stock.packSize > 1 && (
                            <p className="text-[10px] text-muted-foreground font-medium mt-0.5 truncate">
                              {stock.subText}
                            </p>
                          )}
                        </td>
                        <td className="px-3 xl:px-4 py-4 text-center">
                          <span className="font-bold text-sm block">
                            {rawThresh} {formatUomPlural(stock.uomLabel, rawThresh)}
                          </span>
                          {stock.packSize > 1 && rawThresh < stock.packSize && (
                            <span className="text-[10px] text-muted-foreground font-medium block mt-0.5">
                              ≈ {rawThresh * stock.packSize} {formatUomPlural(stock.subUnitName, rawThresh * stock.packSize).toLowerCase()}
                            </span>
                          )}
                        </td>
                        <td className="px-3 xl:px-4 py-4 text-center min-w-0">
                          {predictions[p.id] && predictions[p.id].daysUntilStockout !== null ? (
                            <div className="min-w-0">
                              <span
                                className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${
                                  predictions[p.id].urgency === "critical"
                                    ? "bg-rose-500/15 text-rose-500"
                                    : predictions[p.id].urgency === "warning"
                                    ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                                    : "bg-sky-500/15 text-sky-600 dark:text-sky-400"
                                }`}
                              >
                                <Sparkles className="h-2.5 w-2.5 shrink-0" />
                                {predictions[p.id].label}
                              </span>
                              <p className="text-[10px] text-muted-foreground mt-0.5 truncate" title={predictions[p.id].detail}>
                                {predictions[p.id].recommendedReorderQty > 0
                                  ? `Reorder ~${predictions[p.id].recommendedReorderQty}`
                                  : `~${predictions[p.id].dailyVelocity}/day`}
                              </p>
                            </div>
                          ) : (
                            <span className="text-[11px] text-muted-foreground">No recent sales</span>
                          )}
                        </td>
                        <td className="px-3 xl:px-4 py-4 text-center">
                          <span className={`text-[10px] font-bold tracking-wider px-2.5 py-1 rounded-full whitespace-nowrap ${critical ? "bg-rose-500/15 text-rose-500" : "bg-amber-500/15 text-amber-500"}`}>{critical ? "CRITICAL" : "LOW STOCK"}</span>
                        </td>
                        <td className="px-4 xl:px-6 py-4 text-right">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="h-8 w-8"><MoreVertical className="h-4 w-4" /></Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-48">
                              <DropdownMenuItem onClick={() => setStockTarget(p as unknown as ProductRecord)}><Boxes className="h-4 w-4 mr-2" /> Update Stock</DropdownMenuItem>
                              <DropdownMenuItem onClick={() => setBulkOpen(true)}><PackagePlus className="h-4 w-4 mr-2" /> Bulk Replenish</DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {active && userId && (
        <BulkReplenishmentDialog
          open={bulkOpen}
          onOpenChange={setBulkOpen}
          products={rows}
          businessId={active.id}
          ownerUserId={userId}
          userEmail={email ?? ""}
          planLabel={plan.label}
          maxItems={maxItems}
          categoryName={catName}
          onDone={load}
        />
      )}
      <StockUpdateDialog open={!!stockTarget} onOpenChange={(v) => { if (!v) setStockTarget(null); }} product={stockTarget} onSaved={load} />
    </UserPanelGate>
  );
};

export default UserLowStock;
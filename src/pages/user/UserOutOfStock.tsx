import { useEffect, useState, useCallback } from "react";
import {
  AlertCircle, RefreshCw, Layers, Search, Filter, Package, MoreVertical, PackagePlus, Boxes,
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
import { fetchSyncedProducts, isDemoProduct } from "@/lib/businessSync";

interface OOSProduct extends DeficitProduct {
  purchase_cost: number; retail_price: number; min_stock_alert: number;
  discount_price: number | null; subcategory_id: string | null; description: string | null;
  batch_number: string | null; expiry_date: string | null; status: string; images: string[] | null;
}

const UserOutOfStock = () => {
  const { active, industryType, categoryName, loading: bizLoading } = useActiveBusiness();
  const { all: categories } = useProductCategories(industryType, categoryName);
  const { plan, email } = usePlan();
  const { getLimit } = usePlanLimits();
  const { format: fmt } = useMoney();

  const [rows, setRows] = useState<OOSProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState("");
  const [search, setSearch] = useState("");
  const [bulkOpen, setBulkOpen] = useState(false);
  const [stockTarget, setStockTarget] = useState<ProductRecord | null>(null);

  // Supabase plan_limits — null = unlimited
  const limitRaw = getLimit("out_of_stock");
  const maxItems = limitRaw === null ? 999999 : limitRaw;
  const catName = (id: string | null) => categories.find((c) => c.id === id)?.name ?? "General";

  const activeId = active?.id;
  const isStaff = Boolean(active?.is_staff);
  const staffRole = active?.staff_role;
  const ownerUserId = active?.owner_user_id;

  const load = useCallback(async (isSilent = false) => {
    if (!activeId) { setLoading(false); return; }
    if (!isSilent) setLoading(true);
    let data: any[] | null = null;

    try {
      const res = await supabase
        .from("products")
        .select("id, name, internal_sku, barcode, category_id, subcategory_id, description, purchase_cost, retail_price, discount_price, stock_units, min_stock_alert, batch_number, expiry_date, status, images")
        .eq("business_id", activeId)
        .lte("stock_units", 0)
        .order("name");
      data = res.data;

      if (!data || data.length === 0 || isStaff) {
        const synced = await fetchSyncedProducts(activeId, {
          role: staffRole || "manager",
          isStaff,
          ownerUserId,
        });
        if (synced && synced.length > 0) {
          data = (synced as any[]).filter((p) => Number(p.stock_units) <= 0);
        }
      }

      const cleanRows = ((data as OOSProduct[]) ?? []).filter((p) => !isDemoProduct(p));
      setRows(cleanRows);
    } catch (err) {
      console.warn("Failed to load out of stock products:", err);
    } finally {
      setLoading(false);
    }
  }, [activeId, isStaff, staffRole, ownerUserId]);

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      setUserId(user?.id ?? "");
    })();
  }, []);

  useEffect(() => { if (!bizLoading && activeId) load(false); }, [bizLoading, activeId, load]);

  useEffect(() => {
    if (!activeId) return;
    const ch = supabase.channel(`oos-${activeId}-${Math.random().toString(36).slice(2)}`)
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
    <UserPanelGate pageTitle="Out of Stock" module="inventory">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 min-w-0">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2.5 sm:gap-3 flex-wrap">
            <h1 className="text-2xl sm:text-3xl md:text-4xl font-extrabold tracking-tight truncate text-foreground">Deficit Ledger</h1>
            <span className="text-[10px] font-bold tracking-widest px-2.5 py-1 rounded-full bg-rose-500 text-white shrink-0">{rows.length} CRITICAL STOCKOUTS</span>
          </div>
          <p className="text-xs sm:text-sm italic text-muted-foreground mt-1 truncate">"Every second an item is out of stock is a revenue leak."</p>
        </div>
        <div className="mobile-cta-row sm:flex-wrap shrink-0">
          <Button variant="outline" onClick={() => load(false)} className="cta-btn-outline h-8 sm:h-11 px-2.5 sm:px-4 rounded-xl text-[11px] sm:text-sm font-bold whitespace-nowrap shrink-0"><RefreshCw className="h-3.5 w-3.5 sm:h-4 sm:w-4 mr-1 sm:mr-2 shrink-0" /> Refresh</Button>
          <Button onClick={() => setBulkOpen(true)} disabled={rows.length === 0} className="cta-btn h-8 sm:h-11 px-2.5 sm:px-4 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white text-[11px] sm:text-sm font-bold border-0 whitespace-nowrap shrink-0"><Layers className="h-3.5 w-3.5 sm:h-4 sm:w-4 mr-1 sm:mr-2 shrink-0" /> Bulk Update Stock</Button>
        </div>
      </div>

      {/* Search + filter */}
      <div className="flex items-center gap-2 sm:gap-3 mb-6 min-w-0">
        <div className="relative flex-1 min-w-0">
          <Search className="absolute left-3.5 sm:left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter deficit by name, barcode or SKU..." className="w-full h-10 sm:h-12 pl-9 sm:pl-11 pr-3 sm:pr-4 bg-card border border-border rounded-2xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/30" />
        </div>
        <button className="cta-btn-outline h-10 sm:h-12 px-3 sm:px-5 rounded-2xl bg-card border border-border text-[11px] sm:text-sm font-bold inline-flex items-center justify-center gap-1.5 sm:gap-2 hover:bg-muted whitespace-nowrap shrink-0"><Filter className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" /> <span className="hidden xs:inline sm:inline">Refine Registry</span><span className="xs:hidden sm:hidden">Filter</span></button>
      </div>

      {/* Table / Non-Scrollable Responsive Ledger */}
      <div className="premium-card card-glow-rose animate-enter rounded-2xl overflow-hidden">
        {bizLoading || loading ? (
          <div className="p-12 text-center text-muted-foreground">Loading deficit ledger...</div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center">
            <Package className="h-8 w-8 mx-auto text-muted-foreground mb-3" />
            <p className="font-bold">{search ? "No matching stockouts" : "No stockouts detected"}</p>
            <p className="text-sm text-muted-foreground mt-1">{search ? "Try a different search." : "Every SKU currently has stock on hand."}</p>
          </div>
        ) : (
          <>
            {/* Mobile & Small Screen Non-Scrollable Cards (< lg) */}
            <div className="lg:hidden divide-y divide-border" data-testid="out-of-stock-mobile-list">
              {filtered.map((p) => (
                <div key={p.id} className="p-3.5 sm:p-4 space-y-2.5 hover:bg-muted/20 transition-colors min-w-0">
                  <div className="flex items-start justify-between gap-2.5 min-w-0">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <div className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl bg-rose-500/10 text-rose-500 flex items-center justify-center shrink-0">
                        <Package className="h-4 w-4 sm:h-5 sm:w-5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <p className="font-bold text-xs sm:text-sm text-foreground break-words leading-snug">{p.name}</p>
                          <span className="inline-flex items-center gap-1 text-[9px] font-bold tracking-wider px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-500 shrink-0 whitespace-nowrap">
                            <AlertCircle className="h-2.5 w-2.5" /> ZERO STOCK
                          </span>
                        </div>
                        <p className="text-[10px] text-muted-foreground tracking-wider truncate mt-0.5">
                          SKU: {p.internal_sku || "—"} • {p.subcategory_id ? catName(p.subcategory_id) : catName(p.category_id)}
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
                      <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Group</p>
                      <span className="inline-block max-w-full truncate text-[10px] font-bold tracking-wider px-1.5 py-0.5 rounded bg-muted text-muted-foreground uppercase mt-0.5">
                        {catName(p.category_id)}
                      </span>
                    </div>
                    <div className="min-w-0">
                      <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Barcode</p>
                      <p className="text-xs font-mono font-semibold text-foreground truncate mt-0.5">
                        {p.barcode || "—"}
                      </p>
                    </div>
                    <div className="min-w-0 text-right">
                      <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground">Cost / Retail</p>
                      <p className="text-xs font-bold text-foreground truncate mt-0.5">{fmt(Number(p.purchase_cost))}</p>
                      <p className="text-[9px] text-muted-foreground truncate">Retail: {fmt(Number(p.retail_price))}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Full-Width Table (>= lg) — Fits cleanly without horizontal scrolling */}
            <div className="hidden lg:block w-full">
              <table className="w-full table-fixed">
                <thead>
                  <tr className="text-[10px] font-bold tracking-widest text-muted-foreground border-b border-border">
                    <th className="text-left px-4 xl:px-6 py-4 w-[28%]">PRODUCT BLUEPRINT</th>
                    <th className="text-left px-4 xl:px-6 py-4 w-[16%]">INDUSTRY / GROUP</th>
                    <th className="text-left px-4 xl:px-6 py-4 w-[18%]">IDENTITY (BARCODE)</th>
                    <th className="text-right px-4 xl:px-6 py-4 w-[15%]">COST BASE</th>
                    <th className="text-center px-4 xl:px-6 py-4 w-[14%]">STATUS</th>
                    <th className="text-right px-4 xl:px-6 py-4 w-[9%]">ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((p) => (
                    <tr key={p.id} className="border-b border-border last:border-0 hover:bg-muted/30">
                      <td className="px-4 xl:px-6 py-4 min-w-0">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="h-10 w-10 rounded-xl bg-rose-500/10 text-rose-500 flex items-center justify-center flex-shrink-0"><Package className="h-5 w-5" /></div>
                          <div className="min-w-0">
                            <p className="font-bold text-sm truncate">{p.name}</p>
                            <p className="text-[10px] text-muted-foreground tracking-wider truncate">SKU: {p.internal_sku || "—"} <span className="mx-1">•</span> {p.subcategory_id ? catName(p.subcategory_id) : catName(p.category_id)}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 xl:px-6 py-4 min-w-0">
                        <span className="inline-block max-w-full truncate text-[10px] font-bold tracking-wider px-2.5 py-1 rounded-md bg-muted text-muted-foreground uppercase">{catName(p.category_id)}</span>
                      </td>
                      <td className="px-4 xl:px-6 py-4 min-w-0">
                        <p className="text-sm font-mono font-semibold truncate">{p.barcode || "—"}</p>
                        <div className="h-1 w-20 rounded-full bg-sky-400/40 mt-1" />
                      </td>
                      <td className="px-4 xl:px-6 py-4 text-right">
                        <p className="font-bold text-sm">{fmt(Number(p.purchase_cost))}</p>
                        <p className="text-[10px] text-muted-foreground tracking-wider truncate">RETAIL: {fmt(Number(p.retail_price))}</p>
                      </td>
                      <td className="px-4 xl:px-6 py-4 text-center">
                        <span className="inline-flex items-center gap-1.5 text-[10px] font-bold tracking-wider px-2.5 py-1 rounded-full bg-rose-500/15 text-rose-500 whitespace-nowrap">
                          <AlertCircle className="h-3 w-3" /> ZERO STOCK
                        </span>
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
                  ))}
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

export default UserOutOfStock;
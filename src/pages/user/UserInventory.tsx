import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import {
  Package, Plus, Lock, Search, MoreVertical, Eye, ArrowRightLeft, Boxes as BoxesIcon,
  Pencil, Trash2, DollarSign, AlertTriangle, XCircle, ChevronDown, Download, Upload,
  ScanLine, Barcode, PackagePlus, TriangleAlert, CheckCircle2, FileText, Clock, History,
  Sparkles, LayoutGrid, List, SlidersHorizontal, Layers, RefreshCw,
} from "lucide-react";
import { useNavigate, useSearchParams } from "react-router-dom";
import UserPanelGate from "@/components/UserPanelGate";
import { usePlan } from "@/hooks/usePlan";
import { usePlanLimits } from "@/hooks/usePlanLimits";
import { useActiveBusiness } from "@/hooks/useActiveBusiness";
import { useProductCategories } from "@/hooks/useProductCategories";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import ProductDialog, { ProductRecord } from "@/components/inventory/ProductDialog";
import ProductViewDialog from "@/components/inventory/ProductViewDialog";
import StockUpdateDialog from "@/components/inventory/StockUpdateDialog";
import BulkTransferDialog from "@/components/inventory/BulkTransferDialog";
import ExportLedgerDialog from "@/components/inventory/ExportLedgerDialog";
import { isDemoProduct } from "@/lib/businessSync";
import BulkImportDialog from "@/components/inventory/BulkImportDialog";
import BarcodeLookupDialog from "@/components/inventory/BarcodeLookupDialog";
import RestockWorkflowDialog from "@/components/inventory/RestockWorkflowDialog";
import { StockLedgerModal } from "@/components/inventory/StockLedgerModal";
import { BusinessCategorySetupWizard } from "@/components/inventory/BusinessCategorySetupWizard";
import { useMoney } from "@/lib/currency";
import { parseProductUOM, computeProductStock } from "@/lib/uomRegistry";
import { TableRowSkeletons } from "@/components/ui/PageSkeletons";
import { getAnyStoredSupabaseUser, getOfflineAuthSnapshot, isBrowserOnline, resolveEffectiveUserId } from "@/lib/offlineAuth";
import { getOfflineCatalogSnapshot, listOfflineTransactionsByScope } from "@/lib/offlinePosDb";
import { isNetworkUnreachableError } from "@/lib/offlineSyncEngine";
import {
  getOfflineWorkspaceSnapshot,
  overlayPendingStockOnProducts,
  saveOfflineWorkspaceSnapshot,
} from "@/lib/offlineDataOverlay";

export type InventoryViewState =
  | "loading"
  | "no_business"
  | "error"
  | "empty"
  | "no_matches"
  | "ready";

export function resolveInventoryViewState(params: {
  bizLoading: boolean;
  loading: boolean;
  hasActiveBusiness: boolean;
  error: string | null;
  totalProducts: number;
  filteredProducts: number;
}): InventoryViewState {
  if (params.bizLoading || params.loading) return "loading";
  if (!params.hasActiveBusiness) return "no_business";
  if (params.error && params.totalProducts === 0) return "error";
  if (params.totalProducts === 0) return "empty";
  if (params.filteredProducts === 0) return "no_matches";
  return "ready";
}

function withRequestTimeout<T>(promise: PromiseLike<T>, ms = 12000, label = "Request"): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out. Please try again.`));
    }, ms);
    Promise.resolve(promise).then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

const UserInventory = () => {
  const { plan } = usePlan();
  const { getLimit, isExceeded, remaining } = usePlanLimits();
  const { active, businesses, industryType, categoryName, categorySettings, loading: bizLoading } = useActiveBusiness();
  const { all: allCategories } = useProductCategories(industryType, categoryName);
  const { toast } = useToast();
  const { format: fmt } = useMoney();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [products, setProducts] = useState<ProductRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"auto" | "cards" | "table">("auto");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [invPage, setInvPage] = useState(1);
  const [invPageSize, setInvPageSize] = useState(40);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkDeleteModalOpen, setBulkDeleteModalOpen] = useState(false);
  const [bulkStatusModalOpen, setBulkStatusModalOpen] = useState(false);
  const [targetBulkStatus, setTargetBulkStatus] = useState<string>("active");
  const [bulkUpdatingStatus, setBulkUpdatingStatus] = useState(false);
  const [userId, setUserId] = useState<string>(active?.owner_user_id || "default_user");
  const [variationsMap, setVariationsMap] = useState<Record<string, any>>({});

  const productsCountRef = useRef(0);
  productsCountRef.current = products.length;
  const deletingIdsRef = useRef<Set<string>>(new Set());
  const loadRequestIdRef = useRef(0);
  const activeIdRef = useRef<string | undefined>(active?.id);
  activeIdRef.current = active?.id;
  const prevBusinessIdRef = useRef<string | undefined>(undefined);
  const defaultMinAlert = active?.stock_alert_limit ?? categorySettings?.stock_alert_limit ?? 10;

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ProductRecord | null>(null);
  const [prefill, setPrefill] = useState<Record<string, string> | null>(null);
  const [viewTarget, setViewTarget] = useState<ProductRecord | null>(null);
  const [stockTarget, setStockTarget] = useState<ProductRecord | null>(null);
  const [transferTarget, setTransferTarget] = useState<ProductRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ProductRecord | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [barcode, setBarcode] = useState<"manual" | "scanner" | null>(null);
  const [restockOpen, setRestockOpen] = useState(false);
  const [stockLedgerOpen, setStockLedgerOpen] = useState(false);
  const [categoryWizardOpen, setCategoryWizardOpen] = useState(false);

  const activeId = active?.id;
  const ownerUserId = active?.owner_user_id;
  const effectiveUserId = userId || ownerUserId || "default_user";
  const userIdRef = useRef<string>(effectiveUserId);
  userIdRef.current = effectiveUserId;

  useEffect(() => {
    resolveEffectiveUserId()
      .then((uid) => {
        if (uid) {
          setUserId(uid);
        } else if (ownerUserId) {
          setUserId(ownerUserId);
        }
      })
      .catch(() => {
        if (ownerUserId) setUserId(ownerUserId);
      });
  }, [ownerUserId]);

  const load = useCallback(async (isSilent = false) => {
    const reqId = ++loadRequestIdRef.current;
    const targetBusinessId = activeId;

    if (!targetBusinessId) {
      setProducts([]);
      productsCountRef.current = 0;
      setFetchError(null);
      setLoading(false);
      return;
    }

    if (!isSilent) {
      setFetchError(null);
      if (productsCountRef.current === 0) {
        setLoading(true);
      }
    }

    try {
      const uid =
        userIdRef.current ||
        getOfflineAuthSnapshot()?.userId ||
        getAnyStoredSupabaseUser()?.id ||
        "";

      const restoreOfflineInventory = async (): Promise<boolean> => {
        const catSnap = uid ? await getOfflineCatalogSnapshot(uid, targetBusinessId) : null;
        if (catSnap && Array.isArray(catSnap.products) && catSnap.products.length > 0) {
          const cachedClean = (catSnap.products as ProductRecord[]).filter(
            (p) => !isDemoProduct(p) && !deletingIdsRef.current.has(p.id)
          );
          if (reqId !== loadRequestIdRef.current || activeIdRef.current !== targetBusinessId) {
            return true;
          }
          setFetchError(null);
          setProducts(cachedClean);
          productsCountRef.current = cachedClean.length;
          if (catSnap.variationsMap) {
            setVariationsMap(catSnap.variationsMap);
          }
          return true;
        }

        const wsSnap = getOfflineWorkspaceSnapshot(uid || null, targetBusinessId);
        if (wsSnap && Array.isArray(wsSnap.products) && wsSnap.products.length > 0) {
          const offlineTxs = await listOfflineTransactionsByScope(targetBusinessId, uid || null).catch(() => []);
          const cachedClean = overlayPendingStockOnProducts(
            (wsSnap.products as ProductRecord[]).filter(
              (p) => !isDemoProduct(p) && !deletingIdsRef.current.has(p.id)
            ),
            offlineTxs
          );
          if (reqId !== loadRequestIdRef.current || activeIdRef.current !== targetBusinessId) {
            return true;
          }
          setFetchError(null);
          setProducts(cachedClean);
          productsCountRef.current = cachedClean.length;
          return true;
        }
        return false;
      };

      if (!isBrowserOnline()) {
        const restored = await restoreOfflineInventory();
        if (!restored && reqId === loadRequestIdRef.current && activeIdRef.current === targetBusinessId) {
          setFetchError(null);
          setProducts([]);
          productsCountRef.current = 0;
        }
        return;
      }

      let data: any[] | null = null;
      let supabaseSucceeded = false;
      let apiSucceeded = false;
      let lastErrorMessage: string | null = null;

      if (!active?.is_staff) {
        try {
          const { data: initialData, error } = await withRequestTimeout(
            supabase
              .from("products")
              .select("id, name, internal_sku, description, category_id, subcategory_id, purchase_cost, retail_price, discount_price, stock_units, min_stock_alert, batch_number, expiry_date, barcode, status, images, uom, units_per_uom, base_unit")
              .eq("business_id", targetBusinessId)
              .order("created_at", { ascending: false }),
            12000,
            "Loading inventory"
          );

          if (error) {
            lastErrorMessage = error.message;
            const fallback = await withRequestTimeout(
              supabase
                .from("products")
                .select("id, name, internal_sku, description, category_id, subcategory_id, purchase_cost, retail_price, discount_price, stock_units, min_stock_alert, batch_number, expiry_date, barcode, status, images")
                .eq("business_id", targetBusinessId)
                .order("created_at", { ascending: false }),
              12000,
              "Loading inventory"
            );
            if (!fallback.error) {
              data = (fallback.data as any[]) ?? [];
              supabaseSucceeded = true;
              lastErrorMessage = null;
            } else {
              lastErrorMessage = fallback.error.message || lastErrorMessage;
            }
          } else {
            data = (initialData as any[]) ?? [];
            supabaseSucceeded = true;
          }
        } catch (supaErr: any) {
          lastErrorMessage = supaErr?.message || "Failed to query inventory database.";
        }
      }

      if (reqId !== loadRequestIdRef.current || activeIdRef.current !== targetBusinessId) {
        return;
      }

      // If Supabase returned no rows, errored, or user is employee (RLS), check authoritative API & sync engine
      if (!data || data.length === 0 || active?.is_staff) {
        let authHeaders: Record<string, string> = {};
        try {
          if (typeof supabase?.auth?.getSession === "function") {
            const { data: sessionData } = await supabase.auth.getSession();
            if (sessionData?.session?.access_token) {
              authHeaders = { Authorization: `Bearer ${sessionData.session.access_token}` };
            }
          }
        } catch {
          /* ignore */
        }

        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 12000);
          try {
            const res = await fetch(`/api/user/products?businessId=${encodeURIComponent(targetBusinessId)}`, {
              signal: controller.signal,
              headers: authHeaders,
            });
            if (res.ok) {
              const json = await res.json();
              if (json?.success && Array.isArray(json.products)) {
                apiSucceeded = true;
                if (json.products.length > 0) {
                  data = json.products;
                }
              } else if (json?.error) {
                lastErrorMessage = json.error;
              }
            } else {
              lastErrorMessage = `Inventory API returned status ${res.status}.`;
            }
          } finally {
            clearTimeout(timer);
          }
        } catch (apiErr: any) {
          lastErrorMessage = apiErr?.message || "Unable to reach inventory server.";
        }

        if ((!data || data.length === 0) && (reqId === loadRequestIdRef.current && activeIdRef.current === targetBusinessId)) {
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 12000);
            try {
              const syncRes = await fetch(
                `/api/sync/business-data?businessId=${encodeURIComponent(targetBusinessId)}&role=${encodeURIComponent(active?.staff_role || "manager")}&refresh=true`,
                { signal: controller.signal, headers: authHeaders }
              );
              if (syncRes.ok) {
                const syncJson = await syncRes.json();
                if (syncJson?.success && Array.isArray(syncJson.products)) {
                  apiSucceeded = true;
                  if (syncJson.products.length > 0) {
                    data = syncJson.products;
                  }
                } else if (syncJson?.error) {
                  lastErrorMessage = syncJson.error;
                }
              } else {
                lastErrorMessage = `Inventory sync returned status ${syncRes.status}.`;
              }
            } finally {
              clearTimeout(timer);
            }
          } catch (syncErr: any) {
            lastErrorMessage = syncErr?.message || lastErrorMessage || "Unable to sync inventory.";
          }
        }
      }

      if (reqId !== loadRequestIdRef.current || activeIdRef.current !== targetBusinessId) {
        return;
      }

      // Clean products to strictly guarantee no fake/demo items and exclude in-flight deletions
      const cleanProducts = ((data as ProductRecord[]) ?? []).filter(
        (p) => !isDemoProduct(p) && !deletingIdsRef.current.has(p.id)
      );

      if (cleanProducts.length === 0 && !supabaseSucceeded && !apiSucceeded) {
        if ((!isBrowserOnline() || isNetworkUnreachableError(lastErrorMessage)) && (await restoreOfflineInventory())) {
          return;
        }
        setFetchError(lastErrorMessage || "We couldn't load your inventory right now. Please try again.");
        return;
      }

      if (cleanProducts.length > 0 && uid) {
        saveOfflineWorkspaceSnapshot(uid, targetBusinessId, { products: cleanProducts });
      }

      const offlineTxs = await listOfflineTransactionsByScope(targetBusinessId, uid || null).catch(() => []);
      const displayProducts =
        offlineTxs.length > 0 ? overlayPendingStockOnProducts(cleanProducts, offlineTxs) : cleanProducts;

      setFetchError(null);
      setProducts(displayProducts);
      productsCountRef.current = displayProducts.length;

      if (displayProducts.length === 0) {
        setVariationsMap({});
        return;
      }

      // Extract variations configuration directly from product descriptions for immediate display
      const initialVMap: Record<string, any> = {};
      displayProducts.forEach((p) => {
        if (p.description && p.description.includes("[VARIATIONS_DATA:")) {
          try {
            const m = p.description.match(/\[VARIATIONS_DATA:\s*([^\]]+)\]/);
            if (m && m[1]) {
              const parsed = JSON.parse(decodeURIComponent(m[1].trim()));
              if (parsed) initialVMap[p.id] = parsed;
            }
          } catch (_err) {
            void _err;
          }
        }
      });
      if (Object.keys(initialVMap).length > 0) {
        setVariationsMap((prev) => ({ ...prev, ...initialVMap }));
      }

      // Fetch variations configuration for loaded products when online
      if (isBrowserOnline()) {
        try {
          const vRes = await fetch(`/api/sync/product-variations?businessId=${encodeURIComponent(targetBusinessId)}`);
          if (reqId !== loadRequestIdRef.current || activeIdRef.current !== targetBusinessId) {
            return;
          }
          if (vRes.ok) {
            const vData = await vRes.json();
            if (vData?.configs && Array.isArray(vData.configs)) {
              const vMap: Record<string, any> = { ...initialVMap };
              vData.configs.forEach((c: any) => {
                if (c.product_id) vMap[c.product_id] = c;
              });
              setVariationsMap(vMap);
            }
          }
        } catch (vErr) {
          console.debug("Could not load variations in inventory:", vErr);
        }
      }
    } catch (err: any) {
      if (reqId !== loadRequestIdRef.current || activeIdRef.current !== targetBusinessId) {
        return;
      }
      console.warn("Failed to fetch inventory products:", err);
      setFetchError(err?.message || "Failed to load inventory products. Please try again.");
    } finally {
      if (reqId === loadRequestIdRef.current) {
        setLoading(false);
      }
    }
  }, [activeId, active?.is_staff, active?.staff_role]);

  useEffect(() => {
    if (bizLoading) return;

    if (!activeId) {
      prevBusinessIdRef.current = undefined;
      loadRequestIdRef.current += 1;
      setProducts([]);
      productsCountRef.current = 0;
      setVariationsMap({});
      setSelectedIds([]);
      setFetchError(null);
      setLoading(false);
      return;
    }

    const switchedBusiness = prevBusinessIdRef.current !== activeId;
    prevBusinessIdRef.current = activeId;

    if (switchedBusiness) {
      setProducts([]);
      productsCountRef.current = 0;
      setVariationsMap({});
      setSelectedIds([]);
      setFetchError(null);
      setLoading(true);
      load(false);
    } else {
      load(productsCountRef.current > 0);
    }
  }, [bizLoading, activeId, load]);

  useEffect(() => {
    if (!activeId) return;
    const ch = supabase.channel(`inventory-${activeId}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "products", filter: `business_id=eq.${activeId}` }, () => {
        load(true);
      })
      .subscribe();

    const onUpdate = () => load(true);
    window.addEventListener("online", onUpdate);
    window.addEventListener("geflow:products-updated", onUpdate);
    window.addEventListener("geflow:stock-updated", onUpdate);
    window.addEventListener("geflow:sales-updated", onUpdate);
    window.addEventListener("panel:refresh", onUpdate);

    return () => {
      supabase.removeChannel(ch);
      window.removeEventListener("online", onUpdate);
      window.removeEventListener("geflow:products-updated", onUpdate);
      window.removeEventListener("geflow:stock-updated", onUpdate);
      window.removeEventListener("geflow:sales-updated", onUpdate);
      window.removeEventListener("panel:refresh", onUpdate);
    };
  }, [activeId, load]);

  const catName = (id: string | null) => allCategories.find((c) => c.id === id)?.name ?? "—";

  const getProductVariations = useCallback(
    (p: ProductRecord | { id: string; description?: string | null }): any => {
      if (variationsMap[p.id]) return variationsMap[p.id];
      if (p.description && p.description.includes("[VARIATIONS_DATA:")) {
        try {
          const match = p.description.match(/\[VARIATIONS_DATA:\s*([^\]]+)\]/);
          if (match && match[1]) {
            return JSON.parse(decodeURIComponent(match[1].trim()));
          }
        } catch (_err) {
          void _err;
        }
      }
      return null;
    },
    [variationsMap]
  );

  const productLimit = getLimit("products");
  const used = products.length;
  const exceeded = isExceeded("products", used);

  const totalStockValue = products.reduce((s, p) => s + p.stock_units * Number(p.purchase_cost), 0);
  const lowStock = products.filter((p) => {
    const s = computeProductStock(p.stock_units, p.name, p.description, p.uom, p.units_per_uom, p.base_unit);
    if (s.isMadeOnOrder) return false;
    const threshold = (p.min_stock_alert !== null && p.min_stock_alert !== undefined && p.min_stock_alert > 0)
      ? p.min_stock_alert
      : defaultMinAlert;
    return p.stock_units > 0 && p.stock_units <= threshold;
  }).length;
  const outOfStock = products.filter((p) => {
    const s = computeProductStock(p.stock_units, p.name, p.description, p.uom, p.units_per_uom, p.base_unit);
    if (s.isMadeOnOrder) return false;
    return p.stock_units <= 0;
  }).length;
  const draftCount = products.filter((p) => p.status !== "active").length;
  const issueCount = lowStock + outOfStock + draftCount;

  const openAdd = (pre?: Record<string, string> | null) => {
    if (exceeded) {
      toast({ title: "Product limit reached", description: `Your ${plan.label} plan allows ${productLimit} products. Upgrade to add more.`, variant: "destructive" });
      return;
    }
    setEditing(null);
    setPrefill(pre ?? null);
    setDialogOpen(true);
  };

  const openEdit = (p: ProductRecord) => { setEditing(p); setPrefill(null); setDialogOpen(true); };

  // Handle Quick Add / Scanner deep-link query actions cleanly using existing modals
  useEffect(() => {
    const qa = searchParams.get("quickAction");
    const searchParam = searchParams.get("search");
    const barcodeParam = searchParams.get("barcode");

    if (searchParam && !search) {
      setSearch(searchParam);
    }

    if (!qa || bizLoading || !active?.id) return;

    if (qa === "add-product") {
      openAdd(barcodeParam ? { barcode: barcodeParam, internal_sku: `SKU-${barcodeParam.slice(-6)}` } : null);
    } else if (qa === "stock-adjust") {
      setRestockOpen(true);
    }

    const next = new URLSearchParams(searchParams);
    next.delete("quickAction");
    next.delete("barcode");
    setSearchParams(next, { replace: true });
  }, [searchParams, bizLoading, active?.id]);

  const handleDelete = async () => {
    if (!deleteTarget) return;
    const targetId = deleteTarget.id;
    const targetName = deleteTarget.name;
    setDeleteTarget(null);
    deletingIdsRef.current.add(targetId);

    // 1. Optimistic removal from UI state immediately - no page refresh required
    setProducts((prev) => {
      const next = prev.filter((p) => p.id !== targetId);
      productsCountRef.current = next.length;
      return next;
    });
    setSelectedIds((prev) => prev.filter((id) => id !== targetId));
    setVariationsMap((prev) => {
      if (!(targetId in prev)) return prev;
      const next = { ...prev };
      delete next[targetId];
      return next;
    });

    // 2. Remove from local storage cache
    if (activeId) {
      try {
        const cacheKey = `geflow_products_${activeId}`;
        const raw = localStorage.getItem(cacheKey);
        if (raw) {
          const list = JSON.parse(raw);
          if (Array.isArray(list)) {
            localStorage.setItem(cacheKey, JSON.stringify(list.filter((x: any) => x.id !== targetId)));
          }
        }
      } catch {
        /* ignore local storage error */
      }
    }

    try {
      // 3. Delete via backend service-role API (cascades products, inventory, variations, and updates counters)
      const res = await fetch(`/api/user/products/${targetId}?businessId=${encodeURIComponent(activeId || "")}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        let errMessage = "Failed to remove product from server.";
        try {
          const errData = await res.json();
          if (errData?.error) errMessage = errData.error;
        } catch {
          /* ignore parse error */
        }
        throw new Error(errMessage);
      }

      const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetId);
      if (isUUID) {
        try { await supabase.from("products").delete().eq("id", targetId); } catch { /* ignore */ }
        try { await supabase.from("inventory").delete().eq("id", targetId); } catch { /* ignore */ }
      }

      setTimeout(() => deletingIdsRef.current.delete(targetId), 1500);
      toast({ title: "Product deleted", description: `${targetName} has been permanently deleted.` });
      window.dispatchEvent(new CustomEvent("geflow:products-updated", { detail: { businessId: activeId } }));
      window.dispatchEvent(new CustomEvent("geflow:stock-updated", { detail: { businessId: activeId } }));
    } catch (err: any) {
      deletingIdsRef.current.delete(targetId);
      toast({ title: "Could not delete", description: err?.message || "Failed to delete product.", variant: "destructive" });
      load(true);
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;
    const toDeleteIds = Array.from(new Set(selectedIds.filter(Boolean)));
    const toDeleteSet = new Set(toDeleteIds);
    toDeleteIds.forEach((id) => deletingIdsRef.current.add(id));
    setBulkDeleting(true);

    // 1. Optimistic removal from UI state immediately
    setProducts((prev) => {
      const next = prev.filter((p) => !toDeleteSet.has(p.id));
      productsCountRef.current = next.length;
      return next;
    });
    setSelectedIds([]);
    setBulkDeleteModalOpen(false);
    setVariationsMap((prev) => {
      const next = { ...prev };
      toDeleteIds.forEach((id) => { delete next[id]; });
      return next;
    });

    // 2. Remove from local storage cache
    if (activeId) {
      try {
        const cacheKey = `geflow_products_${activeId}`;
        const raw = localStorage.getItem(cacheKey);
        if (raw) {
          const list = JSON.parse(raw);
          if (Array.isArray(list)) {
            localStorage.setItem(cacheKey, JSON.stringify(list.filter((x: any) => !toDeleteSet.has(x.id))));
          }
        }
      } catch {
        /* ignore local storage error */
      }
    }

    try {
      // 3. Bulk delete via server service-role API
      const res = await fetch("/api/user/products/bulk-delete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: toDeleteIds, businessId: activeId }),
      });

      const resData = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(resData?.error || "Failed to delete selected products.");
      }

      const confirmedDeleted = new Set<string>(
        Array.isArray(resData?.deletedIds) ? resData.deletedIds : toDeleteIds
      );
      const serverFailedIds: string[] = Array.isArray(resData?.failedItems)
        ? resData.failedItems.map((f: any) => String(f?.id || "")).filter(Boolean)
        : [];

      // 4. Client fallback ONLY for any valid UUIDs that server flagged as failed
      const remainingFailedIds: string[] = [];
      for (const fid of serverFailedIds) {
        const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(fid);
        if (!isUUID) {
          confirmedDeleted.add(fid);
          continue;
        }
        try {
          const { error: singleErr } = await supabase.from("products").delete().eq("id", fid);
          if (!singleErr) {
            confirmedDeleted.add(fid);
            try { await supabase.from("inventory").delete().eq("id", fid); } catch { /* ignore */ }
          } else {
            remainingFailedIds.push(fid);
          }
        } catch {
          remainingFailedIds.push(fid);
        }
      }

      // 5. Also ensure direct UUID cleanup via client session if server returned success without deletedIds array
      if (!Array.isArray(resData?.deletedIds)) {
        const uuidList = toDeleteIds.filter((id) =>
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
        );
        for (let i = 0; i < uuidList.length; i += 35) {
          const chunk = uuidList.slice(i, i + 35);
          try { await supabase.from("products").delete().in("id", chunk); } catch { /* ignore */ }
          try { await supabase.from("inventory").delete().in("id", chunk); } catch { /* ignore */ }
        }
      }

      setTimeout(() => {
        toDeleteIds.forEach((id) => deletingIdsRef.current.delete(id));
      }, 1500);

      if (remainingFailedIds.length > 0) {
        remainingFailedIds.forEach((id) => deletingIdsRef.current.delete(id));
        toast({
          title: "Partial bulk delete",
          description: `Deleted ${confirmedDeleted.size} product(s). ${remainingFailedIds.length} product(s) could not be deleted.`,
          variant: "destructive",
        });
        load(true);
      } else {
        toast({
          title: "Products deleted",
          description: `Successfully deleted all ${confirmedDeleted.size || toDeleteIds.length} selected product(s).`,
        });
      }

      window.dispatchEvent(new CustomEvent("geflow:products-updated", { detail: { businessId: activeId } }));
      window.dispatchEvent(new CustomEvent("geflow:stock-updated", { detail: { businessId: activeId } }));
    } catch (err: any) {
      toDeleteIds.forEach((id) => deletingIdsRef.current.delete(id));
      toast({ title: "Bulk delete failed", description: err?.message || "Could not delete products.", variant: "destructive" });
      load(true);
    } finally {
      setBulkDeleting(false);
    }
  };

  const handleBulkStatusChange = async (newStatus: string) => {
    if (selectedIds.length === 0) return;
    setBulkUpdatingStatus(true);
    try {
      const { error } = await supabase.from("products").update({ status: newStatus }).in("id", selectedIds);
      if (error) {
        toast({ title: "Bulk update failed", description: error.message, variant: "destructive" });
      } else {
        toast({ title: "Status updated", description: `Updated ${selectedIds.length} product(s) to ${newStatus}.` });
        setSelectedIds([]);
        load();
      }
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setBulkUpdatingStatus(false);
      setBulkStatusModalOpen(false);
    }
  };

  const toggleSelectProduct = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const filtered = products.filter((p) => {
    const matchesSearch =
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      (p.internal_sku ?? "").toLowerCase().includes(search.toLowerCase()) ||
      (p.barcode ?? "").toLowerCase().includes(search.toLowerCase());

    if (!matchesSearch) return false;

    if (categoryFilter !== "all" && p.category_id !== categoryFilter) {
      return false;
    }

    const threshold =
      p.min_stock_alert !== null && p.min_stock_alert !== undefined && p.min_stock_alert > 0
        ? p.min_stock_alert
        : defaultMinAlert;

    const stockInfo = computeProductStock(p.stock_units, p.name, p.description, p.uom, p.units_per_uom, p.base_unit);
    if (statusFilter === "in_stock") return stockInfo.isMadeOnOrder || p.stock_units > threshold;
    if (statusFilter === "low_stock") return !stockInfo.isMadeOnOrder && p.stock_units > 0 && p.stock_units <= threshold;
    if (statusFilter === "out_of_stock") return !stockInfo.isMadeOnOrder && p.stock_units <= 0;
    if (statusFilter === "active") return p.status === "active";
    if (statusFilter === "draft") return p.status !== "active";
    if (statusFilter === "expiring_30") {
      if (!p.expiry_date) return false;
      const exp = new Date(p.expiry_date).getTime();
      const now = Date.now();
      return exp >= now && exp <= now + 30 * 86400000;
    }
    if (statusFilter === "expiring_60") {
      if (!p.expiry_date) return false;
      const exp = new Date(p.expiry_date).getTime();
      const now = Date.now();
      return exp > now + 30 * 86400000 && exp <= now + 60 * 86400000;
    }
    if (statusFilter === "expiring") {
      if (!p.expiry_date) return false;
      const exp = new Date(p.expiry_date).getTime();
      const sixtyDays = Date.now() + 60 * 86400000;
      return exp <= sixtyDays;
    }

    return true;
  });

  const expiring30Items = useMemo(() => {
    const now = Date.now();
    return products.filter((p) => {
      if (!p.expiry_date) return false;
      const t = new Date(p.expiry_date).getTime();
      return t >= now && t <= now + 30 * 86400000;
    });
  }, [products]);

  const expiring60Items = useMemo(() => {
    const now = Date.now();
    return products.filter((p) => {
      if (!p.expiry_date) return false;
      const t = new Date(p.expiry_date).getTime();
      return t > now + 30 * 86400000 && t <= now + 60 * 86400000;
    });
  }, [products]);

  const allFilteredSelected = filtered.length > 0 && filtered.every((p) => selectedIds.includes(p.id));
  const someFilteredSelected = filtered.some((p) => selectedIds.includes(p.id)) && !allFilteredSelected;

  useEffect(() => {
    setInvPage(1);
  }, [search, statusFilter, categoryFilter, activeId]);

  const totalInvPages = Math.max(1, Math.ceil(filtered.length / invPageSize));
  const safeInvPage = Math.min(invPage, totalInvPages);
  const paginatedFiltered = useMemo(
    () => filtered.slice((safeInvPage - 1) * invPageSize, safeInvPage * invPageSize),
    [filtered, safeInvPage, invPageSize]
  );

  const toggleSelectAll = () => {
    if (allFilteredSelected) {
      setSelectedIds((prev) => prev.filter((id) => !filtered.some((p) => p.id === id)));
    } else {
      const filteredIds = filtered.map((p) => p.id);
      setSelectedIds((prev) => Array.from(new Set([...prev, ...filteredIds])));
    }
  };

  const kpis = [
    { label: "Total Products", value: used, icon: BoxesIcon, color: "text-sky-500 bg-sky-500/15", glow: "card-glow-sky" },
    { label: "Stock Value", value: fmt(totalStockValue), icon: DollarSign, color: "text-emerald-500 bg-emerald-500/15", glow: "card-glow-emerald" },
    { label: "Low Stock", value: lowStock, icon: AlertTriangle, color: "text-amber-500 bg-amber-500/15", glow: "card-glow-amber" },
    { label: "Out of Stock", value: outOfStock, icon: XCircle, color: "text-rose-500 bg-rose-500/15", glow: "card-glow-rose" },
  ];

  return (
    <UserPanelGate pageTitle="Inventory" module="inventory">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-6 min-w-0">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl sm:text-3xl md:text-4xl font-bold tracking-tight mb-1 truncate text-foreground">Inventory</h1>
            {productLimit !== null && (
              <span className={`text-xs px-2.5 py-0.5 rounded-full font-bold border inline-flex items-center gap-1 ${
                exceeded
                  ? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30"
                  : (remaining("products", used) ?? 10) <= 5
                  ? "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30"
                  : "bg-sky-500/10 text-sky-600 dark:text-sky-400 border-sky-500/30"
              }`}>
                {exceeded ? "Quota Reached" : `${remaining("products", used)} remaining`} ({used}/{productLimit})
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-muted-foreground truncate">
            All products, batches and stock levels for {active?.business_name ?? "your workspace"}.
          </p>
        </div>

        {/* Responsive Toolbar */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-2.5 w-full lg:w-auto">
          {/* Secondary tools (2x2 on mobile, flex row on tablet & desktop) */}
          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto">
            <Button
              variant="outline"
              onClick={() => setStockLedgerOpen(true)}
              className="cta-btn-outline h-9 sm:h-10 px-2.5 sm:px-3.5 rounded-xl text-xs sm:text-sm font-semibold border-sky-500/30 text-sky-600 dark:text-sky-400 bg-sky-500/5 justify-center"
            >
              <History className="h-4 w-4 mr-1.5 shrink-0" />
              <span className="truncate">Stock Ledger</span>
            </Button>
            <Button
              variant="outline"
              onClick={() => setExportOpen(true)}
              className="cta-btn-outline h-9 sm:h-10 px-2.5 sm:px-3.5 rounded-xl text-xs sm:text-sm font-semibold justify-center"
            >
              <Download className="h-4 w-4 mr-1.5 shrink-0" />
              <span className="truncate">Export</span>
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                if (exceeded) {
                  toast({
                    title: "Product limit reached",
                    description: `Your ${plan.label} plan allows ${productLimit} products. Upgrade to import more products.`,
                    variant: "destructive",
                  });
                  return;
                }
                setImportOpen(true);
              }}
              className="cta-btn-outline h-9 sm:h-10 px-2.5 sm:px-3.5 rounded-xl text-xs sm:text-sm font-semibold justify-center"
            >
              <Upload className="h-4 w-4 mr-1.5 shrink-0" />
              <span className="truncate">Bulk Import</span>
            </Button>
            <Button
              variant="outline"
              onClick={() => setCategoryWizardOpen(true)}
              className="cta-btn-outline h-9 sm:h-10 px-2.5 sm:px-3.5 rounded-xl text-xs sm:text-sm font-semibold justify-center border-sky-500/30 text-sky-600 dark:text-sky-400"
            >
              <Sparkles className="h-4 w-4 mr-1.5 shrink-0 text-sky-500" />
              <span className="truncate">Category AI</span>
            </Button>
          </div>

          {/* New Product CTA: Full-width on mobile, auto on tablet & desktop */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                disabled={exceeded}
                className="cta-btn h-9 sm:h-10 px-4 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 text-xs sm:text-sm font-bold disabled:opacity-60 justify-center shadow-sm w-full sm:w-auto shrink-0"
              >
                {exceeded ? <Lock className="h-4 w-4 mr-1.5 shrink-0" /> : <Plus className="h-4 w-4 mr-1.5 shrink-0" />}
                <span className="truncate">New Product</span>
                <ChevronDown className="h-4 w-4 ml-1.5 shrink-0 opacity-80" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56 z-50 shadow-lg border border-border/80">
              <DropdownMenuItem onClick={() => openAdd({ _triggerAI: "true" })} className="text-sky-600 dark:text-sky-400 font-semibold cursor-pointer py-2.5">
                <Sparkles className="h-4 w-4 mr-2 text-sky-500 shrink-0" /> ✨ Add with AI
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => openAdd()} className="cursor-pointer py-2.5">
                <PackagePlus className="h-4 w-4 mr-2 shrink-0" /> Add Manual
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setBarcode("scanner")} className="cursor-pointer py-2.5">
                <ScanLine className="h-4 w-4 mr-2 shrink-0" /> Scan Barcode
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => setBarcode("manual")} className="cursor-pointer py-2.5">
                <Barcode className="h-4 w-4 mr-2 shrink-0" /> Direct Barcode Entry
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Plan limit exceeded banner */}
      {exceeded && (
        <div className="flex items-center justify-between gap-4 flex-wrap rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 mb-6 min-w-0">
          <div className="flex items-center gap-3 min-w-0">
            <Lock className="h-5 w-5 text-rose-500 shrink-0" />
            <div>
              <p className="text-xs sm:text-sm font-bold text-rose-700 dark:text-rose-300">
                Product Limit Reached ({used}/{productLimit})
              </p>
              <p className="text-xs text-rose-600/80 dark:text-rose-400/80">
                You have reached the maximum number of products allowed on your {plan.label} plan. Upgrade to unlock more capacity.
              </p>
            </div>
          </div>
          <Button
            size="sm"
            onClick={() => navigate("/dashboard/subscription")}
            className="cta-btn bg-rose-600 hover:bg-rose-700 text-white border-0 text-xs font-bold rounded-xl shrink-0"
          >
            Upgrade Plan →
          </Button>
        </div>
      )}

      {/* Alert notification bar */}
      {issueCount > 0 && (
        <div className="flex items-center gap-3 flex-wrap rounded-2xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 mb-6 min-w-0">
          <TriangleAlert className="h-5 w-5 text-amber-500 shrink-0" />
          <p className="text-xs sm:text-sm font-medium text-amber-700 dark:text-amber-300 flex-1 min-w-[200px]">
            Inventory Deficit Detected — {issueCount} item{issueCount !== 1 ? "s have" : " has"} breached safety thresholds.
          </p>
          <Button size="sm" onClick={() => setRestockOpen(true)} className="cta-btn-outline bg-card text-foreground border border-border text-xs font-semibold shrink-0">
            Initiate Restock Workflow →
          </Button>
        </div>
      )}

      {/* Near Expiry Alert Bar (30 & 60 Days) */}
      {(expiring30Items.length > 0 || expiring60Items.length > 0) && (
        <div className="flex items-center justify-between gap-3 flex-wrap rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 mb-6 min-w-0">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <Clock className="h-5 w-5 text-rose-500 shrink-0" />
            <div className="text-xs sm:text-sm text-rose-700 dark:text-rose-300">
              <span className="font-bold">Near Expiry Alert: </span>
              {expiring30Items.length > 0 && (
                <span className="font-semibold text-rose-600 dark:text-rose-400 mr-2">
                  🔴 {expiring30Items.length} product(s) expiring within 30 days
                </span>
              )}
              {expiring60Items.length > 0 && (
                <span className="font-semibold text-amber-600 dark:text-amber-400">
                  🟡 {expiring60Items.length} product(s) expiring in 31–60 days
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {expiring30Items.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setStatusFilter("expiring_30")}
                className="bg-background/80 hover:bg-background text-rose-600 dark:text-rose-400 border-rose-500/30 text-xs font-semibold rounded-xl"
              >
                Show 30d Urgent ({expiring30Items.length})
              </Button>
            )}
            {expiring60Items.length > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setStatusFilter("expiring_60")}
                className="bg-background/80 hover:bg-background text-amber-600 dark:text-amber-400 border-amber-500/30 text-xs font-semibold rounded-xl"
              >
                Show 60d Watchlist ({expiring60Items.length})
              </Button>
            )}
          </div>
        </div>
      )}

      {/* KPI cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-6 min-w-0">
        {kpis.map((k, idx) => (
          <div key={k.label} className={`glass-card ${k.glow} animate-enter stagger-${idx + 1} group p-4 sm:p-5 min-w-0 overflow-hidden`}>
            <div className={`h-8 w-8 sm:h-10 sm:w-10 rounded-xl ${k.color} flex items-center justify-center mb-3 shrink-0 transition-transform duration-300 group-hover:scale-110`}>
              <k.icon className="h-4 w-4 sm:h-5 sm:w-5" />
            </div>
            <p className="text-xl sm:text-2xl font-bold tracking-tight truncate text-foreground" title={String(k.value)}>{k.value}</p>
            <p className="text-[10px] sm:text-xs text-muted-foreground tracking-wider uppercase mt-0.5 truncate">{k.label}</p>
          </div>
        ))}
      </div>

      {/* Search & Filter Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3 mb-5">
        <div className="relative flex-1 min-w-0">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search products by name, SKU or barcode..."
            className="w-full h-10 sm:h-11 pl-10 pr-4 bg-card border border-border rounded-xl text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
          />
        </div>

        <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 sm:gap-3 shrink-0">
          {/* Category Filter */}
          <div className="w-full sm:w-44 md:w-48 shrink-0">
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="w-full h-10 sm:h-11 px-3 bg-card border border-border rounded-xl text-xs font-medium focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              <option value="all">All Categories</option>
              {allCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          {/* Status Filter */}
          <div className="w-full sm:w-40 md:w-44 shrink-0">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full h-10 sm:h-11 px-3 bg-card border border-border rounded-xl text-xs font-medium focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              <option value="all">All Statuses</option>
              <option value="in_stock">In Stock</option>
              <option value="low_stock">Low Stock (Alert)</option>
              <option value="out_of_stock">Out of Stock</option>
              <option value="expiring_30">🔴 Expiring ≤30d</option>
              <option value="expiring_60">🟡 Expiring 31–60d</option>
              <option value="expiring">All Expiring ≤60d</option>
              <option value="active">Active Only</option>
              <option value="draft">Draft Only</option>
            </select>
          </div>
        </div>

        {(search || categoryFilter !== "all" || statusFilter !== "all") && (
          <Button
            variant="ghost"
            onClick={() => {
              setSearch("");
              setCategoryFilter("all");
              setStatusFilter("all");
            }}
            className="h-10 sm:h-11 px-3 text-xs text-muted-foreground hover:text-foreground shrink-0 rounded-xl"
          >
            Reset
          </Button>
        )}
      </div>

      {/* Bulk Selection Action Bar */}
      {selectedIds.length > 0 && (
        <div className="bg-sky-500/10 border border-sky-500/30 rounded-2xl p-3.5 mb-4 flex items-center justify-between gap-3 flex-wrap animate-in fade-in slide-in-from-top-2">
          <div className="flex items-center gap-2.5">
            <div className="h-7 w-7 rounded-lg bg-sky-500 text-white flex items-center justify-center font-bold text-xs">
              {selectedIds.length}
            </div>
            <span className="text-xs font-bold text-foreground">
              {selectedIds.length} product(s) selected
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setTargetBulkStatus("active");
                setBulkStatusModalOpen(true);
              }}
              className="h-8 text-xs font-bold rounded-lg border-border hover:bg-background"
            >
              <CheckCircle2 className="h-3.5 w-3.5 mr-1.5 text-emerald-500" />
              Set Active
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setTargetBulkStatus("draft");
                setBulkStatusModalOpen(true);
              }}
              className="h-8 text-xs font-bold rounded-lg border-border hover:bg-background"
            >
              <FileText className="h-3.5 w-3.5 mr-1.5 text-amber-500" />
              Set Draft
            </Button>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => setBulkDeleteModalOpen(true)}
              className="h-8 text-xs font-bold rounded-lg"
            >
              <Trash2 className="h-3.5 w-3.5 mr-1.5" />
              Delete Selected
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setSelectedIds([])}
              className="h-8 text-xs text-muted-foreground hover:text-foreground"
            >
              Clear
            </Button>
          </div>
        </div>
      )}

      {/* Table / Inventory States */}
      <div className="premium-card card-glow-sky animate-enter overflow-hidden">
        {(() => {
          const hasActiveFilters = Boolean(
            search.trim() || categoryFilter !== "all" || statusFilter !== "all"
          );
          const viewState = resolveInventoryViewState({
            bizLoading,
            loading,
            hasActiveBusiness: Boolean(active),
            error: fetchError,
            totalProducts: products.length,
            filteredProducts: filtered.length,
          });

          if (viewState === "loading") {
            return (
              <div className="overflow-x-auto" role="status" aria-label="Loading inventory">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-border bg-muted/20 text-[10px] font-bold text-muted-foreground">
                      <th className="px-4 py-3.5 text-left">PRODUCT</th>
                      <th className="px-4 py-3.5 text-left">CATEGORY</th>
                      <th className="px-4 py-3.5 text-left">BARCODE</th>
                      <th className="px-4 py-3.5 text-left">STOCK</th>
                      <th className="px-4 py-3.5 text-left">COST</th>
                      <th className="px-4 py-3.5 text-left">PRICE</th>
                      <th className="px-4 py-3.5 text-center">STATUS</th>
                      <th className="px-4 py-3.5 text-right">ACTIONS</th>
                    </tr>
                  </thead>
                  <tbody>
                    <TableRowSkeletons rows={6} columns={8} />
                  </tbody>
                </table>
              </div>
            );
          }

          if (viewState === "no_business") {
            return (
              <div className="p-12 text-center">
                <div className="h-14 w-14 mx-auto rounded-2xl bg-sky-500/10 text-sky-500 flex items-center justify-center mb-4">
                  <Package className="h-7 w-7" />
                </div>
                <p className="font-bold text-base text-foreground">No business selected</p>
                <p className="text-sm text-muted-foreground mt-1 max-w-md mx-auto">
                  Create or select a business to manage inventory.
                </p>
                <Button
                  onClick={() => navigate("/dashboard/businesses")}
                  className="cta-btn mt-5 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 font-bold rounded-xl"
                >
                  Go to Businesses
                </Button>
              </div>
            );
          }

          if (viewState === "error") {
            return (
              <div className="p-12 text-center" role="alert">
                <div className="h-14 w-14 mx-auto rounded-2xl bg-rose-500/15 text-rose-500 flex items-center justify-center mb-4">
                  <AlertTriangle className="h-7 w-7" />
                </div>
                <p className="font-bold text-base text-foreground">Unable to Load Inventory</p>
                <p className="text-sm text-muted-foreground mt-1 max-w-md mx-auto">
                  {fetchError || "We couldn't fetch your inventory right now. Please try again."}
                </p>
                <Button
                  onClick={() => load(false)}
                  className="cta-btn mt-5 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 font-bold rounded-xl"
                >
                  <RefreshCw className="h-4 w-4 mr-1.5" />
                  Retry
                </Button>
              </div>
            );
          }

          if (viewState === "empty") {
            return (
              <div className="p-12 text-center">
                <div className="h-14 w-14 mx-auto rounded-2xl bg-sky-500/10 text-sky-500 flex items-center justify-center mb-4">
                  <Package className="h-7 w-7" />
                </div>
                <p className="font-bold text-base text-foreground">No Products Yet</p>
                <p className="text-sm text-muted-foreground mt-1 max-w-md mx-auto">
                  Your inventory is currently empty. Add your first product to get started.
                </p>
                <div className="flex items-center justify-center gap-2.5 mt-5 flex-wrap">
                  <Button
                    onClick={() => openAdd()}
                    disabled={exceeded}
                    className="cta-btn bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 font-bold rounded-xl disabled:opacity-60"
                  >
                    <Plus className="h-4 w-4 mr-1.5" />
                    Add Product
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => {
                      if (exceeded) {
                        toast({
                          title: "Product limit reached",
                          description: `Your ${plan.label} plan allows ${productLimit} products. Upgrade to import more products.`,
                          variant: "destructive",
                        });
                        return;
                      }
                      setImportOpen(true);
                    }}
                    className="cta-btn-outline rounded-xl font-semibold"
                  >
                    <Upload className="h-4 w-4 mr-1.5" />
                    Import Products
                  </Button>
                </div>
              </div>
            );
          }

          if (viewState === "no_matches") {
            return (
              <div className="p-12 text-center">
                <div className="h-14 w-14 mx-auto rounded-2xl bg-muted text-muted-foreground flex items-center justify-center mb-4">
                  <Search className="h-7 w-7" />
                </div>
                <p className="font-bold text-base text-foreground">No Matching Products</p>
                <p className="text-sm text-muted-foreground mt-1 max-w-md mx-auto">
                  Try adjusting your search or filters to find the products you're looking for.
                </p>
                {hasActiveFilters && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setSearch("");
                      setCategoryFilter("all");
                      setStatusFilter("all");
                    }}
                    className="cta-btn-outline mt-5 rounded-xl font-semibold"
                  >
                    Clear Filters
                  </Button>
                )}
              </div>
            );
          }

          return null;
        })()}

        {fetchError && products.length > 0 && !bizLoading && !loading && (
          <div className="flex items-center justify-between gap-3 px-4 py-2.5 bg-rose-500/10 border-b border-rose-500/30 text-xs text-rose-600 dark:text-rose-400" role="alert">
            <span>Unable to refresh latest inventory: {fetchError}</span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => load(false)}
              className="h-7 px-2.5 text-xs font-semibold border-rose-500/30"
            >
              <RefreshCw className="h-3 w-3 mr-1" />
              Retry
            </Button>
          </div>
        )}

        {!bizLoading && !loading && active && products.length > 0 && filtered.length > 0 && (
          <>
            {/* Desktop Table View (lg and above) */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="text-[10px] font-bold tracking-widest text-muted-foreground border-b border-border bg-muted/20">
                    <th className="w-10 px-4 py-4 text-center">
                      <input
                        type="checkbox"
                        checked={allFilteredSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = someFilteredSelected;
                        }}
                        onChange={toggleSelectAll}
                        className="rounded border-border text-sky-500 accent-sky-500 focus:ring-sky-500 cursor-pointer h-4 w-4 bg-background"
                      />
                    </th>
                    <th className="text-left px-4 py-4">PRODUCT / SKU</th>
                    <th className="text-left px-4 py-4">CATEGORY</th>
                    <th className="text-left px-4 py-4">PRICING</th>
                    <th className="text-left px-4 py-4">STOCK</th>
                    <th className="text-left px-4 py-4">STATUS</th>
                    <th className="text-right px-6 py-4">ACTIONS</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedFiltered.map((p) => {
                    const threshold = (p.min_stock_alert !== null && p.min_stock_alert !== undefined && p.min_stock_alert > 0)
                      ? p.min_stock_alert
                      : defaultMinAlert;
                    const stockInfo = computeProductStock(p.stock_units, p.name, p.description, p.uom, p.units_per_uom, p.base_unit);
                    const out = stockInfo.totalSubUnits <= 0;
                    const low = !out && stockInfo.listingStock <= threshold;
                    const margin = Number(p.retail_price) > 0 ? Math.round(((Number(p.retail_price) - Number(p.purchase_cost)) / Number(p.retail_price)) * 100) : 0;
                    const isSelected = selectedIds.includes(p.id);
                    
                    // Batch and expiry checks
                    const nowTime = Date.now();
                    const expTime = p.expiry_date ? new Date(p.expiry_date).getTime() : null;
                    const isExpired = expTime !== null ? expTime < nowTime : false;
                    const daysLeft = expTime !== null && !isExpired ? Math.ceil((expTime - nowTime) / (1000 * 3600 * 24)) : null;
                    const isExpiring30 = daysLeft !== null && daysLeft <= 30;
                    const isExpiring60 = daysLeft !== null && daysLeft > 30 && daysLeft <= 60;

                    return (
                      <tr
                        key={p.id}
                        className={`border-b border-border last:border-0 transition-colors ${
                          isSelected ? "bg-sky-500/5 hover:bg-sky-500/10" : "hover:bg-muted/30"
                        }`}
                      >
                        <td className="w-10 px-4 py-4 text-center">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectProduct(p.id)}
                            className="rounded border-border text-sky-500 accent-sky-500 focus:ring-sky-500 cursor-pointer h-4 w-4 bg-background"
                          />
                        </td>
                        <td className="px-4 py-4">
                          <div className="flex items-center gap-3">
                            {p.images && p.images[0]
                              ? <img src={p.images[0]} alt={p.name} className="h-10 w-10 rounded-xl object-cover border border-sky-500/25 shadow-sm shadow-sky-500/15 animate-float-soft shrink-0" />
                              : <div className="h-10 w-10 rounded-xl bg-sky-500/10 text-sky-500 flex items-center justify-center shrink-0"><Package className="h-4 w-4" /></div>}
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <p className="font-bold text-sm truncate text-foreground">{p.name}</p>
                                {isExpired && (
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-destructive/15 text-destructive shrink-0">EXPIRED</span>
                                )}
                                {isExpiring30 && (
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-rose-500/15 text-rose-600 dark:text-rose-400 shrink-0">
                                    EXPIRING ({daysLeft}d)
                                  </span>
                                )}
                                {isExpiring60 && (
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-black uppercase bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0">
                                    EXPIRING ({daysLeft}d)
                                  </span>
                                )}
                              </div>
                              <p className="text-[10px] text-muted-foreground tracking-wider truncate mt-0.5">
                                {p.internal_sku || p.barcode || "—"}
                                {p.batch_number ? ` · Batch: ${p.batch_number}` : ""}
                              </p>
                              {/* Variety Label & Variants List */}
                              {(() => {
                                const vConfig = getProductVariations(p);
                                if (!vConfig?.variants || vConfig.variants.length === 0) return null;
                                return (
                                  <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-purple-500/15 text-purple-600 dark:text-purple-400 border border-purple-500/25 inline-flex items-center gap-1">
                                      <Layers className="w-3 h-3" />
                                      {vConfig.variants.length} Varieties
                                    </span>
                                    <span className="text-[10px] text-muted-foreground truncate max-w-[260px]" title={vConfig.variants.map((v: any) => `${v.name} (${fmt(Number(v.retail_price) || 0)})`).join(", ")}>
                                      ({vConfig.variants.map((v: any) => `${v.name}: ${fmt(Number(v.retail_price) || 0)}`).join(", ")})
                                    </span>
                                  </div>
                                );
                              })()}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-4"><span className="text-xs text-muted-foreground">{catName(p.category_id)}</span></td>
                        <td className="px-4 py-4">
                          {(() => {
                            const parsed = parseProductUOM(p.name, p.description || "", p.uom, p.units_per_uom, p.base_unit);
                            const isScaled = parsed.packSize > 1;
                            const retail = Number(p.discount_price ?? p.retail_price);
                            const vConfig = getProductVariations(p);
                            const variantPrices = vConfig?.variants?.map((v: any) => Number(v.retail_price) || 0).filter((pr: number) => pr > 0) || [];
                            const minPrice = variantPrices.length > 0 ? Math.min(...variantPrices) : retail;
                            const maxPrice = variantPrices.length > 0 ? Math.max(...variantPrices) : retail;
                            const hasPriceRange = minPrice !== maxPrice && variantPrices.length > 1;

                            return (
                              <div>
                                <p className="font-bold text-sm">
                                  {hasPriceRange ? `${fmt(minPrice)} – ${fmt(maxPrice)}` : fmt(retail)}
                                  <span className="text-xs font-normal text-muted-foreground ml-1">/{parsed.uomLabel}</span>
                                </p>
                                {isScaled && !hasPriceRange && (
                                  <p className="text-[10px] text-muted-foreground">
                                    ~{fmt(retail / parsed.packSize)}/{parsed.subUnitName}
                                  </p>
                                )}
                                <p className="text-[10px] text-muted-foreground mt-0.5">
                                  cost {fmt(Number(p.purchase_cost))} · <span className={margin >= 0 ? "text-emerald-500 font-semibold" : "text-rose-500 font-semibold"}>{margin}% margin</span>
                                </p>
                              </div>
                            );
                          })()}
                        </td>
                        <td className="px-4 py-4">
                          {(() => {
                            const isScaled = stockInfo.packSize > 1;
                            if (stockInfo.isMadeOnOrder) {
                              return (
                                <div className="flex flex-col">
                                  <span className="text-sm font-extrabold text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                                    🍳 Made on Order
                                  </span>
                                  <span className="text-[10px] font-semibold text-muted-foreground">
                                    Live Kitchen Preparation
                                  </span>
                                </div>
                              );
                            }

                            return (
                              <div className="flex flex-col">
                                <span className={`text-base font-extrabold ${out ? "text-rose-500" : low ? "text-amber-500" : "text-foreground"}`}>
                                  {stockInfo.displayText}
                                </span>
                                {isScaled && (
                                  <span className="text-[11px] font-semibold text-muted-foreground">
                                    {stockInfo.subText}
                                  </span>
                                )}
                                <p className="text-[10px] text-muted-foreground tracking-wider mt-0.5">alert ≤ {threshold}</p>
                              </div>
                            );
                          })()}
                        </td>
                        <td className="px-4 py-4">
                          {stockInfo.isMadeOnOrder ? (
                            <span className="text-[10px] font-bold tracking-wider px-2.5 py-1 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">
                              PREPARED FRESH
                            </span>
                          ) : (
                            <span className={`text-[10px] font-bold tracking-wider px-2.5 py-1 rounded-full ${out ? "bg-rose-500/15 text-rose-500" : low ? "bg-amber-500/15 text-amber-500" : p.status !== "active" ? "bg-muted text-muted-foreground" : "bg-emerald-500/15 text-emerald-500"}`}>
                              {p.status !== "active" ? p.status.toUpperCase() : out ? "OUT OF STOCK" : low ? "LOW STOCK" : "IN STOCK"}
                            </span>
                          )}
                        </td>
                        <td className="px-6 py-4 text-right">
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="h-8 w-8"><MoreVertical className="h-4 w-4" /></Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-52">
                              <DropdownMenuItem onClick={() => openEdit(p)}><Layers className="h-4 w-4 mr-2 text-purple-500" /> Variations &amp; Options</DropdownMenuItem>
                              <DropdownMenuItem onClick={() => setViewTarget(p)}><Eye className="h-4 w-4 mr-2" /> View Identity</DropdownMenuItem>
                              <DropdownMenuItem onClick={() => setTransferTarget(p)}><ArrowRightLeft className="h-4 w-4 mr-2" /> Bulk Transfer</DropdownMenuItem>
                              <DropdownMenuItem onClick={() => setStockTarget(p)}><BoxesIcon className="h-4 w-4 mr-2" /> Update Stock</DropdownMenuItem>
                              <DropdownMenuItem onClick={() => openEdit(p)}><Pencil className="h-4 w-4 mr-2" /> Edit Metadata</DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem onClick={() => setDeleteTarget(p)} className="text-rose-500 focus:text-rose-500"><Trash2 className="h-4 w-4 mr-2" /> Delete</DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile & Tablet Responsive Cards View (below lg) */}
            <div className="lg:hidden p-3 sm:p-4">
              {/* Select All on mobile / tablet */}
              <div className="flex items-center justify-between pb-3 mb-3 border-b border-border text-xs text-muted-foreground font-semibold">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = someFilteredSelected;
                    }}
                    onChange={toggleSelectAll}
                    className="rounded border-border text-sky-500 accent-sky-500 focus:ring-sky-500 h-4 w-4"
                  />
                  <span>Select All ({filtered.length})</span>
                </label>
                <span>{selectedIds.length} selected</span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                {paginatedFiltered.map((p) => {
                  const threshold = (p.min_stock_alert !== null && p.min_stock_alert !== undefined && p.min_stock_alert > 0)
                    ? p.min_stock_alert
                    : defaultMinAlert;
                  const stockInfo = computeProductStock(p.stock_units, p.name, p.description, p.uom, p.units_per_uom, p.base_unit);
                  const out = stockInfo.totalSubUnits <= 0;
                  const low = !out && stockInfo.listingStock <= threshold;
                  const margin = Number(p.retail_price) > 0 ? Math.round(((Number(p.retail_price) - Number(p.purchase_cost)) / Number(p.retail_price)) * 100) : 0;
                  const isSelected = selectedIds.includes(p.id);
                  const parsed = parseProductUOM(p.name, p.description || "", p.uom, p.units_per_uom, p.base_unit);
                  const retail = Number(p.discount_price ?? p.retail_price);
                  
                  const nowTime = Date.now();
                  const expTime = p.expiry_date ? new Date(p.expiry_date).getTime() : null;
                  const isExpired = expTime !== null ? expTime < nowTime : false;
                  const daysLeft = expTime !== null && !isExpired ? Math.ceil((expTime - nowTime) / (1000 * 3600 * 24)) : null;

                  return (
                    <div
                      key={`card-${p.id}`}
                      className={`premium-card card-glow-sky p-3.5 sm:p-4 ${
                        isSelected
                          ? "bg-sky-500/10 border-sky-500/40"
                          : ""
                      }`}
                    >
                      {/* Top Header Row */}
                      <div className="flex items-start justify-between gap-2.5 mb-3">
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectProduct(p.id)}
                            className="rounded border-border text-sky-500 accent-sky-500 focus:ring-sky-500 cursor-pointer h-4 w-4 bg-background shrink-0"
                          />
                          {p.images && p.images[0] ? (
                            <img src={p.images[0]} alt={p.name} className="h-11 w-11 rounded-xl object-cover border border-sky-500/25 shadow-sm shadow-sky-500/15 animate-float-soft shrink-0" />
                          ) : (
                            <div className="h-11 w-11 rounded-xl bg-sky-500/10 text-sky-500 flex items-center justify-center shrink-0">
                              <Package className="h-5 w-5" />
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="font-bold text-sm text-foreground truncate">{p.name}</p>
                            <p className="text-[11px] text-muted-foreground truncate">
                              {catName(p.category_id)} · SKU: {p.internal_sku || p.barcode || "—"}
                            </p>
                            {/* Variety Badge in Mobile Card */}
                            {(() => {
                              const vConfig = getProductVariations(p);
                              if (!vConfig?.variants || vConfig.variants.length === 0) return null;
                              return (
                                <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                  <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-purple-500/15 text-purple-600 dark:text-purple-400 border border-purple-500/25 inline-flex items-center gap-1">
                                    <Layers className="w-3 h-3" />
                                    {vConfig.variants.length} Varieties
                                  </span>
                                  <span className="text-[9px] text-muted-foreground truncate max-w-[150px]" title={vConfig.variants.map((v: any) => `${v.name} (${fmt(Number(v.retail_price) || 0)})`).join(", ")}>
                                    ({vConfig.variants.map((v: any) => `${v.name}: ${fmt(Number(v.retail_price) || 0)}`).join(", ")})
                                  </span>
                                </div>
                              );
                            })()}
                          </div>
                        </div>

                        {/* Status badge & Menu */}
                        <div className="flex items-center gap-1 shrink-0">
                          {stockInfo.isMadeOnOrder ? (
                            <span className="text-[9px] font-bold tracking-wider px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">
                              PREPARED FRESH
                            </span>
                          ) : (
                            <span className={`text-[9px] font-bold tracking-wider px-2 py-0.5 rounded-full ${out ? "bg-rose-500/15 text-rose-600 dark:text-rose-400" : low ? "bg-amber-500/15 text-amber-600 dark:text-amber-400" : p.status !== "active" ? "bg-muted text-muted-foreground" : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"}`}>
                              {out ? "OUT" : low ? "LOW" : p.status !== "active" ? "DRAFT" : "IN STOCK"}
                            </span>
                          )}
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-foreground">
                                <MoreVertical className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-48">
                              <DropdownMenuItem onClick={() => openEdit(p)}><Layers className="h-4 w-4 mr-2 text-purple-500" /> Variations &amp; Options</DropdownMenuItem>
                              <DropdownMenuItem onClick={() => setViewTarget(p)}><Eye className="h-4 w-4 mr-2" /> View Details</DropdownMenuItem>
                              <DropdownMenuItem onClick={() => setTransferTarget(p)}><ArrowRightLeft className="h-4 w-4 mr-2" /> Bulk Transfer</DropdownMenuItem>
                              <DropdownMenuItem onClick={() => setStockTarget(p)}><BoxesIcon className="h-4 w-4 mr-2" /> Update Stock</DropdownMenuItem>
                              <DropdownMenuItem onClick={() => openEdit(p)}><Pencil className="h-4 w-4 mr-2" /> Edit Metadata</DropdownMenuItem>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem onClick={() => setDeleteTarget(p)} className="text-rose-500 focus:text-rose-500"><Trash2 className="h-4 w-4 mr-2" /> Delete</DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </div>

                      {/* Expiry alerts if any */}
                      {(isExpired || (daysLeft !== null && daysLeft <= 60)) && (
                        <div className="mb-2.5">
                          {isExpired ? (
                            <span className="px-2 py-0.5 rounded text-[10px] font-extrabold uppercase bg-destructive/15 text-destructive inline-block">
                              EXPIRED
                            </span>
                          ) : (
                            <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase inline-block ${daysLeft! <= 30 ? "bg-rose-500/15 text-rose-600 dark:text-rose-400" : "bg-amber-500/15 text-amber-600 dark:text-amber-400"}`}>
                              Expiring in {daysLeft} days
                            </span>
                          )}
                        </div>
                      )}

                      {/* Stats 2-column info */}
                      {(() => {
                        const vConfig = getProductVariations(p);
                        const variantPrices = vConfig?.variants?.map((v: any) => Number(v.retail_price) || 0).filter((pr: number) => pr > 0) || [];
                        const minPrice = variantPrices.length > 0 ? Math.min(...variantPrices) : retail;
                        const maxPrice = variantPrices.length > 0 ? Math.max(...variantPrices) : retail;
                        const hasPriceRange = minPrice !== maxPrice && variantPrices.length > 1;

                        return (
                          <div className="grid grid-cols-2 gap-2 bg-muted/30 border border-border/50 rounded-xl p-2.5 mb-3 text-xs">
                            <div>
                              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Price & Margin</p>
                              <p className="font-bold text-sm mt-0.5 text-foreground">
                                {hasPriceRange ? `${fmt(minPrice)} – ${fmt(maxPrice)}` : fmt(retail)}
                                <span className="text-[11px] font-normal text-muted-foreground">/{parsed.uomLabel}</span>
                              </p>
                              <p className="text-[10px] text-muted-foreground mt-0.5">
                                Cost {fmt(Number(p.purchase_cost))} · <span className={margin >= 0 ? "text-emerald-500 font-bold" : "text-rose-500 font-bold"}>{margin}%</span>
                              </p>
                            </div>

                            <div>
                              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Stock Level</p>
                              {stockInfo.isMadeOnOrder ? (
                                <div>
                                  <p className="font-extrabold text-sm mt-0.5 text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
                                    🍳 Made on Order
                                  </p>
                                  <p className="text-[10px] text-muted-foreground mt-0.5">
                                    Live Kitchen Dish
                                  </p>
                                </div>
                              ) : (
                                <div>
                                  <p className={`font-extrabold text-sm mt-0.5 ${out ? "text-rose-500" : low ? "text-amber-500" : "text-foreground"}`}>
                                    {stockInfo.displayText}
                                  </p>
                                  <p className="text-[10px] text-muted-foreground mt-0.5">
                                    Alert at ≤ {threshold} {parsed.uomLabel}
                                  </p>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })()}

                      {/* Quick Action Touch Buttons */}
                      <div className="flex items-center gap-1.5 pt-1">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setStockTarget(p)}
                          className="flex-1 h-8 text-[11px] font-bold rounded-lg border-border hover:bg-muted"
                        >
                          <BoxesIcon className="h-3.5 w-3.5 mr-1 text-sky-500" />
                          Stock
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => openEdit(p)}
                          className="flex-1 h-8 text-[11px] font-bold rounded-lg border-border hover:bg-muted"
                        >
                          <Pencil className="h-3.5 w-3.5 mr-1 text-amber-500" />
                          Edit
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setDeleteTarget(p)}
                          className="h-8 px-2.5 text-[11px] font-bold rounded-lg border-rose-500/20 text-rose-500 hover:bg-rose-500/10 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Pagination Footer (keeps 10,000+ SKU catalogs fast on tablets & phones) */}
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-border bg-muted/20 text-xs">
              <span className="text-muted-foreground font-medium">
                Showing {(safeInvPage - 1) * invPageSize + 1}–{Math.min(safeInvPage * invPageSize, filtered.length)} of {filtered.length} product{filtered.length === 1 ? "" : "s"}
              </span>
              <div className="flex items-center gap-2 flex-wrap">
                <select
                  aria-label="Products per page"
                  value={invPageSize}
                  onChange={(e) => {
                    setInvPageSize(Number(e.target.value) || 40);
                    setInvPage(1);
                  }}
                  className="h-8 px-2 rounded-lg bg-background border border-border text-xs font-semibold"
                >
                  <option value={25}>25 / page</option>
                  <option value={40}>40 / page</option>
                  <option value={75}>75 / page</option>
                </select>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={safeInvPage <= 1}
                    onClick={() => setInvPage((p) => Math.max(1, p - 1))}
                    className="h-8 px-2.5 text-xs font-semibold rounded-lg"
                  >
                    Prev
                  </Button>
                  <span className="px-2 font-bold text-foreground">
                    Page {safeInvPage} of {totalInvPages}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={safeInvPage >= totalInvPages}
                    onClick={() => setInvPage((p) => Math.min(totalInvPages, p + 1))}
                    className="h-8 px-2.5 text-xs font-semibold rounded-lg"
                  >
                    Next
                  </Button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Bulk Delete Modal */}
      <Dialog open={bulkDeleteModalOpen} onOpenChange={setBulkDeleteModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="h-5 w-5" /> Delete {selectedIds.length} Products
            </DialogTitle>
            <DialogDescription>
              Are you sure you want to permanently delete {selectedIds.length} selected product(s)? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-0 mt-4">
            <Button variant="outline" onClick={() => setBulkDeleteModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={bulkDeleting}
              onClick={handleBulkDelete}
            >
              {bulkDeleting ? "Deleting..." : `Delete ${selectedIds.length} Products`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Bulk Status Modal */}
      <Dialog open={bulkStatusModalOpen} onOpenChange={setBulkStatusModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Update Status for {selectedIds.length} Products</DialogTitle>
            <DialogDescription>
              Change the status of all {selectedIds.length} selected products to {targetBulkStatus.toUpperCase()}.
            </DialogDescription>
          </DialogHeader>
          <div className="py-2">
            <label className="text-xs font-bold text-muted-foreground uppercase block mb-1.5">
              Select Target Status
            </label>
            <select
              value={targetBulkStatus}
              onChange={(e) => setTargetBulkStatus(e.target.value)}
              className="w-full h-10 px-3 bg-card border border-border rounded-xl text-xs font-medium focus:outline-none focus:ring-2 focus:ring-primary/30"
            >
              <option value="active">Active (Available in POS &amp; Catalog)</option>
              <option value="draft">Draft (Hidden / Inactive)</option>
            </select>
          </div>
          <DialogFooter className="gap-2 sm:gap-0 mt-4">
            <Button variant="outline" onClick={() => setBulkStatusModalOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={bulkUpdatingStatus}
              onClick={() => handleBulkStatusChange(targetBulkStatus)}
              className="cta-btn bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 font-bold"
            >
              {bulkUpdatingStatus ? "Updating..." : "Apply Status"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {active && (
        <ProductDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          businessId={active.id}
          ownerUserId={effectiveUserId}
          product={editing}
          prefill={prefill}
          onSaved={load}
        />
      )}

      <ProductViewDialog open={!!viewTarget} onOpenChange={(v) => { if (!v) setViewTarget(null); }} product={viewTarget} categoryName={catName(viewTarget?.category_id ?? null)} />
      <StockUpdateDialog open={!!stockTarget} onOpenChange={(v) => { if (!v) setStockTarget(null); }} product={stockTarget} onSaved={load} />
      {active && (
        <BulkTransferDialog
          open={!!transferTarget}
          onOpenChange={(v) => { if (!v) setTransferTarget(null); }}
          product={transferTarget}
          sourceBusinessId={active.id}
          ownerUserId={effectiveUserId}
          businesses={businesses}
          onSaved={load}
        />
      )}
      {active && (
        <ExportLedgerDialog open={exportOpen} onOpenChange={setExportOpen} products={products} categoryName={catName} businessName={active.business_name} />
      )}
      {active && (
        <StockLedgerModal
          open={stockLedgerOpen}
          onOpenChange={setStockLedgerOpen}
          businessId={active.id}
          productsList={products.map((p) => ({
            id: p.id,
            name: p.name,
            internal_sku: p.internal_sku,
          }))}
        />
      )}
      {active && (
        <BulkImportDialog
          open={importOpen}
          onOpenChange={setImportOpen}
          businessId={active.id}
          ownerUserId={effectiveUserId}
          categories={allCategories}
          onSaved={load}
        />
      )}
      <RestockWorkflowDialog open={restockOpen} onOpenChange={setRestockOpen} products={products} onFix={(p) => { setRestockOpen(false); openEdit(p); }} />

      <BarcodeLookupDialog
        open={!!barcode}
        onOpenChange={(open) => { if (!open) setBarcode(null); }}
        mode={barcode || "manual"}
        onResolved={(prefillData) => {
          setBarcode(null);
          openAdd(prefillData);
        }}
      />

      {active && (
        <BusinessCategorySetupWizard
          open={categoryWizardOpen}
          onOpenChange={setCategoryWizardOpen}
          businessId={active.id}
          currentIndustry={industryType || categoryName}
          onApplyTemplate={(tpl) => {
            openAdd();
          }}
        />
      )}

      <AlertDialog open={!!deleteTarget} onOpenChange={(v) => { if (!v) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete product?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently remove <span className="font-semibold">{deleteTarget?.name}</span> and its stock records. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-rose-500 hover:bg-rose-600 text-white">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </UserPanelGate>
  );
};

export default UserInventory;

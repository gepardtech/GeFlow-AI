import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  ShoppingCart, Search, ScanLine, Trash2, Package, Plus, Minus,
  Banknote, CreditCard, Zap, Loader2, X, Sparkles, Scale, Pill, Droplets,
  Layers, ChevronRight, User, Phone, FileText, Barcode, Check, RotateCcw,
  FlaskConical, UserPlus, Globe, Clock, PauseCircle,
  Smartphone, Building2, ArrowRightLeft, Tag, Percent, ShieldCheck, Wallet, AlertTriangle,
  Wifi, WifiOff, RefreshCw, CloudOff, Lock,
} from "lucide-react";
import {
  POSBuyerSelectionModal,
  POSBuyerAccount,
} from "@/components/pos/POSBuyerSelectionModal";
import {
  POSVariantSelectionModal,
  VariantSelectionResult,
} from "@/components/pos/POSVariantSelectionModal";
import type { ProductVariationsConfig } from "@/server/productVariationsStorage";
import { getBusinessPaymentMethods, BusinessPaymentMethod } from "@/lib/paymentMethods";
import UserPanelGate from "@/components/UserPanelGate";
import { useActiveBusiness } from "@/hooks/useActiveBusiness";
import { useProductCategories } from "@/hooks/useProductCategories";
import { supabase } from "@/integrations/supabase/client";
import { useMoney } from "@/lib/currency";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import SaleReceiptDialog, { ReceiptData } from "@/components/pos/SaleReceiptDialog";
import OfflineSyncDrawer from "@/components/pos/OfflineSyncDrawer";
import { useOfflinePos } from "@/hooks/useOfflinePos";
import {
  evaluatePaymentOfflineSupport,
  generateUuidV4,
  isNetworkUnreachableError,
  offlineSyncEngine,
} from "@/lib/offlineSyncEngine";
import type { OfflineTransactionRecord } from "@/lib/offlinePosDb";
import {
  getAnyStoredSupabaseUser,
  getOfflineAuthSnapshot,
  isBrowserOnline,
  resolveEffectiveUserId,
  wasExplicitSignOut,
} from "@/lib/offlineAuth";
import { getOfflineWorkspaceSnapshot } from "@/lib/offlineDataOverlay";
import {
  SmartUOMCalculatorModal,
  SmartUOMProductInfo,
  AppliedFractionalSelection,
} from "@/components/pos/SmartUOMCalculatorModal";
import {
  HeldOrdersModal,
  HeldOrderRecord,
} from "@/components/pos/HeldOrdersModal";
import {
  fetchHeldOrders,
  saveHeldOrder,
  deleteHeldOrder,
} from "@/lib/heldOrdersService";
import {
  fetchSyncedProducts,
  recordSyncedSale,
  getSyncedHeldOrders,
  saveSyncedHeldOrder,
  deleteSyncedHeldOrder,
  isDemoProduct,
} from "@/lib/businessSync";
import { recordStockMovement } from "@/lib/stockMovementService";
import { parseProductUOM, computeProductStock } from "@/lib/uomRegistry";
import { triggerStockAlertIfNeeded } from "@/lib/stockAlertService";
import { COUNTRIES, detectDefaultCountry } from "@/lib/countries";
import { generateProfessionalReceiptNo } from "@/lib/receiptUtils";

export interface POSProduct {
  id: string;
  name: string;
  description: string | null;
  internal_sku: string | null;
  barcode: string | null;
  category_id: string | null;
  retail_price: number;
  discount_price: number | null;
  purchase_cost: number;
  stock_units: number;
  min_stock_alert: number;
  uom?: string | null;
  units_per_uom?: number | null;
  base_unit?: string | null;
}

export interface CartLine extends POSProduct {
  lineId: string;
  qty: number;
  unit: number;
  fractionOfPack: number;
  stockUnitsDeducted: number; // Base units deducted per 1 unit of this line (e.g. 12 for 1 box, 1 for 1 tablet)
  displayUnitLabel: string;
  proportionalCost: number;
  discountPct?: number; // per-item percent discount
  discountAmount?: number; // per-item fixed discount
  discountType?: "pct" | "fixed";
  isEditingDiscount?: boolean;
  variantId?: string;
  variantSku?: string;
  variantName?: string;
  variantAttributes?: Record<string, string>;
  selectedModifiers?: any[];
  measuredQuantity?: number;
  measuredUnit?: string;
}

const UserPOS = () => {
  const { active, industryType, categoryName, loading: bizLoading } = useActiveBusiness();
  const { all: categories } = useProductCategories(industryType, categoryName);
  const { symbol, format: fmt, invoiceNo: makeInvoiceNo } = useMoney();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [products, setProducts] = useState<POSProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState("");
  const [search, setSearch] = useState("");
  const [scanMode, setScanMode] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [qtyDrafts, setQtyDrafts] = useState<Record<string, string>>({});
  const [discountPct, setDiscountPct] = useState("0");
  const [payMethod, setPayMethod] = useState<string>("cash");
  const [cashGiven, setCashGiven] = useState("");
  const [processing, setProcessing] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [cashierName, setCashierName] = useState(() => {
    try {
      return localStorage.getItem("geflow_pos_last_cashier_name") || "Cashier";
    } catch {
      return "Cashier";
    }
  });
  const [offlineSyncModalOpen, setOfflineSyncModalOpen] = useState(false);
  const [posVisibleCount, setPosVisibleCount] = useState(48);
  const checkoutLockRef = useRef(false);
  const checkoutAttemptRef = useRef<{ signature: string; idempotencyKey: string; txUuid: string; receiptNo: string } | null>(null);

  const {
    summary: offlineSummary,
    transactions: offlineTransactions,
    auditLogs: offlineAuditLogs,
    conflicts: offlineConflicts,
    syncNow: triggerOfflineSyncNow,
    retryTransaction: retryOfflineTransaction,
    resolveConflict: resolveOfflineStockConflict,
  } = useOfflinePos(active?.id || "", userId || "");

  const canResolveStockConflicts = useMemo(() => {
    const role = String(active?.staff_role || (active?.is_staff ? "cashier" : "owner")).toLowerCase();
    return role === "owner" || role === "admin" || role === "manager";
  }, [active?.staff_role, active?.is_staff]);

  // Product Variations & Options (WooCommerce / Shopify style)
  const [variationsMap, setVariationsMap] = useState<Record<string, ProductVariationsConfig>>({});
  const [selectedProductForVariant, setSelectedProductForVariant] = useState<POSProduct | null>(null);
  const [selectedVariantConfig, setSelectedVariantConfig] = useState<ProductVariationsConfig | null>(null);
  const [variantModalOpen, setVariantModalOpen] = useState(false);

  // Dynamic Country / Business Payment Methods & Split Pay
  const [paymentMethods, setPaymentMethods] = useState<BusinessPaymentMethod[]>([]);
  const [isSplitPayment, setIsSplitPayment] = useState(false);
  const [splitMethod1, setSplitMethod1] = useState("cash");
  const [splitAmount1, setSplitAmount1] = useState("");
  const [splitMethod2, setSplitMethod2] = useState("card");
  const [splitAmount2, setSplitAmount2] = useState("");

  const refreshPaymentMethods = useCallback(() => {
    if (active) {
      const all = getBusinessPaymentMethods(active).filter((m) => m.enabled);
      setPaymentMethods(all);
      if (all.length > 0) {
        setPayMethod((prev) => {
          if (all.some((m) => m.id === prev)) return prev;
          const def = all.find((m) => m.isDefault) || all[0];
          return def.id;
        });
        if (all.length >= 2) {
          setSplitMethod1(all[0].id);
          setSplitMethod2(all[1].id);
        }
      }
    }
  }, [active]);

  useEffect(() => {
    refreshPaymentMethods();
    const handleUpdate = () => refreshPaymentMethods();
    window.addEventListener("geflow:payment-methods-updated", handleUpdate);
    return () => window.removeEventListener("geflow:payment-methods-updated", handleUpdate);
  }, [refreshPaymentMethods]);

  // Customer / Patient Info on POS Receipt
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerPhoneCode, setCustomerPhoneCode] = useState<string>("");
  const [customerNote, setCustomerNote] = useState("");
  const [showCustomerForm, setShowCustomerForm] = useState(false);

  // Auto-detect business country and dial code
  const detectedCountry = useMemo(() => {
    return detectDefaultCountry({
      country: (active as any)?.extended?.location?.country,
      address: active?.business_address,
      currency: active?.currency,
    });
  }, [active]);

  // Set default dial code when active business is loaded
  useEffect(() => {
    if (detectedCountry && !customerPhoneCode) {
      setCustomerPhoneCode(detectedCountry.phoneCode);
    }
  }, [detectedCountry, customerPhoneCode]);

  const fullCustomerPhone = useMemo(() => {
    const p = customerPhone.trim();
    if (!p) return undefined;
    if (p.startsWith("+")) return p;
    const code = customerPhoneCode || detectedCountry.phoneCode || "+1";
    return `${code} ${p}`;
  }, [customerPhone, customerPhoneCode, detectedCountry]);

  // Verified Buyer Account (Store Credit / Udhar balance management)
  const [selectedBuyer, setSelectedBuyer] = useState<POSBuyerAccount | null>(null);
  const [buyerModalOpen, setBuyerModalOpen] = useState(false);
  const [buyerModalRequiredFor, setBuyerModalRequiredFor] = useState<"deposit" | "udhar" | null>(null);
  const [partialCashOption, setPartialCashOption] = useState<"udhar" | "deposit">("udhar");
  const [depositChangeToCredit, setDepositChangeToCredit] = useState(false);

  const handleSelectBuyerAccount = (buyer: POSBuyerAccount) => {
    setSelectedBuyer(buyer);
    setCustomerName(buyer.customerName);
    if (buyer.customerPhone) {
      setCustomerPhone(buyer.customerPhone);
    }
  };

  const handleClearBuyerAccount = () => {
    setSelectedBuyer(null);
  };

  // Barcode Test Simulator State
  const [showBarcodeSimulator, setShowBarcodeSimulator] = useState(false);

  // UOM Smart Calculator Modal state
  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const [selectedProductForCalc, setSelectedProductForCalc] = useState<SmartUOMProductInfo | null>(null);
  const [calcInitialFraction, setCalcInitialFraction] = useState<number>(1);
  const [editingCartLineId, setEditingCartLineId] = useState<string | null>(null);

  // Held Orders State
  const [heldOrdersModalOpen, setHeldOrdersModalOpen] = useState(false);
  const [heldOrders, setHeldOrders] = useState<HeldOrderRecord[]>([]);
  const [activeHeldOrderId, setActiveHeldOrderId] = useState<string | null>(null);

  const refreshHeldOrders = useCallback(async () => {
    if (!active?.id) {
      setHeldOrders([]);
      return;
    }
    let list = await fetchHeldOrders(active.id);
    if (!list || list.length === 0) {
      list = await getSyncedHeldOrders(active.id);
    }
    setHeldOrders(list || []);
  }, [active?.id]);

  useEffect(() => {
    refreshHeldOrders();
  }, [refreshHeldOrders]);

  const categoriesRef = useRef(categories);
  categoriesRef.current = categories;
  const activeBizRef = useRef(active);
  activeBizRef.current = active;
  const paymentMethodsLenRef = useRef(paymentMethods.length);
  paymentMethodsLenRef.current = paymentMethods.length;
  const userIdRef = useRef(userId);
  userIdRef.current = userId;

  const catName = useCallback(
    (id: string | null) => categories.find((c) => c.id === id)?.name ?? "General",
    [categories]
  );

  // Load POS settings reactively per business (never fall back to global when active.id is known)
  const [posConfig, setPosConfig] = useState<any>(() => {
    try {
      const key = active?.id ? `geflow_settings_${active.id}` : "geflow_settings_global";
      const saved = active?.id ? localStorage.getItem(key) : localStorage.getItem("geflow_settings_global");
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const reloadSettings = useCallback(async () => {
    const currBiz = activeBizRef.current;
    const currBizId = currBiz?.id;
    try {
      const key = currBizId ? `geflow_settings_${currBizId}` : "geflow_settings_global";
      const saved = currBizId ? localStorage.getItem(key) : localStorage.getItem("geflow_settings_global");
      let resolvedSettings: Record<string, any> = saved ? JSON.parse(saved) : {};
      if (saved) {
        setPosConfig(resolvedSettings);
      } else {
        setPosConfig({});
      }

      const effectiveUid =
        userIdRef.current ||
        getOfflineAuthSnapshot()?.userId ||
        getAnyStoredSupabaseUser()?.id ||
        (() => {
          try {
            return localStorage.getItem("geflow_pos_last_user_id") || "";
          } catch {
            return "";
          }
        })();

      if (currBizId && effectiveUid && (!saved || !isBrowserOnline())) {
        const snapCfg = await offlineSyncEngine.loadBusinessConfigSnapshot(effectiveUid, currBizId);
        if (snapCfg) {
          if (snapCfg.posConfig && Object.keys(snapCfg.posConfig).length > 0 && !saved) {
            resolvedSettings = snapCfg.posConfig;
            setPosConfig(snapCfg.posConfig);
            localStorage.setItem(key, JSON.stringify(snapCfg.posConfig));
          }
          if (Array.isArray(snapCfg.paymentMethods) && snapCfg.paymentMethods.length > 0 && paymentMethodsLenRef.current === 0) {
            setPaymentMethods(snapCfg.paymentMethods);
          }
        }
      }

      // Sync settings from server if active business is set and online
      if (currBizId && isBrowserOnline()) {
        try {
          const res = await fetch(`/api/sync/settings?businessId=${encodeURIComponent(currBizId)}`);
          if (res.ok) {
            const data = await res.json();
            if (data.success && data.settings && Object.keys(data.settings).length > 0) {
              resolvedSettings = { ...resolvedSettings, ...data.settings };
              setPosConfig((prev: any) => ({ ...prev, ...data.settings }));
              localStorage.setItem(key, JSON.stringify(data.settings));
            }
          }
        } catch {
          // ignore network glitches when offline
        }
      }

      if (currBiz && currBizId && effectiveUid) {
        await offlineSyncEngine.saveBusinessConfigSnapshot({
          userId: effectiveUid,
          businessId: currBizId,
          businessMeta: {
            id: currBiz.id,
            business_name: currBiz.business_name,
            business_address: currBiz.business_address,
            currency: currBiz.currency,
            default_tax: Number(currBiz.default_tax ?? 0),
            stock_alert_limit: Number(currBiz.stock_alert_limit ?? 5),
            owner_user_id: currBiz.owner_user_id,
            staff_role: currBiz.staff_role,
          },
          posConfig: resolvedSettings,
          paymentMethods: getBusinessPaymentMethods(currBiz).filter((m) => m.enabled),
        });
      }
    } catch (e) {
      console.warn("Failed to reload POS config", e);
    }
  }, [active?.id]);

  useEffect(() => {
    reloadSettings();
  }, [reloadSettings]);

  useEffect(() => {
    const onSettingsChanged = (e: any) => {
      if (e?.detail) {
        setPosConfig(e.detail);
      } else {
        reloadSettings();
      }
    };
    const onBizUpdated = () => reloadSettings();
    const onStorage = (e: StorageEvent) => {
      if (e.key && e.key.startsWith("geflow_settings")) reloadSettings();
    };

    window.addEventListener("geflow:settings-changed", onSettingsChanged);
    window.addEventListener("geflow:business-updated", onBizUpdated);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("geflow:settings-changed", onSettingsChanged);
      window.removeEventListener("geflow:business-updated", onBizUpdated);
      window.removeEventListener("storage", onStorage);
    };
  }, [reloadSettings]);

  // Tax and pricing configuration
  // User Requirement:
  // 1. Tax Breakdown: turning off turns off tax calculating from pos cart & invoice
  // 2. Automated tax engine: turning off disables tax calculating from pos cart & invoice
  // 3. Price Tax Inclusivity: functional support for inclusive vs exclusive pricing
  const [posTaxOverridden, setPosTaxOverridden] = useState<boolean | null>(() => {
    try {
      const saved = localStorage.getItem(active?.id ? `geflow_pos_tax_active_${active.id}` : "geflow_pos_tax_active_global");
      return saved !== null ? saved === "true" : null;
    } catch {
      return null;
    }
  });

  const prevPosBizIdRef = useRef<string | null>(active?.id || null);

  useEffect(() => {
    if (!active?.id) {
      setPosTaxOverridden(null);
      return;
    }
    if (prevPosBizIdRef.current && prevPosBizIdRef.current !== active.id) {
      // Clear previous store's cart/buyer/tender state when switching businesses
      setCart([]);
      setSelectedBuyer(null);
      setCustomerName("");
      setCustomerPhone("");
      setCustomerNote("");
      setDiscountPct("0");
      setCashGiven("");
    }
    prevPosBizIdRef.current = active.id;
    try {
      const saved = localStorage.getItem(`geflow_pos_tax_active_${active.id}`);
      setPosTaxOverridden(saved !== null ? saved === "true" : null);
    } catch {
      setPosTaxOverridden(null);
    }
  }, [active?.id]);

  const isSettingsTaxExplicitlyDisabled =
    posConfig.enableTaxCalculation === false ||
    posConfig.enableTaxCalculation === "false" ||
    posConfig.taxEnabled === false ||
    posConfig.taxDisabled === true ||
    posConfig.showTaxBreakdown === false ||
    posConfig.showTaxBreakdown === "false" ||
    (posConfig.defaultTaxRate !== undefined && Number(posConfig.defaultTaxRate) === 0) ||
    (!posConfig.defaultTaxRate && (active?.default_tax === 0 || active?.default_tax === null || active?.default_tax === undefined));

  const rawTaxRate = Number(
    posConfig.defaultTaxRate !== undefined
      ? posConfig.defaultTaxRate
      : (active?.default_tax ?? 0)
  );

  // Bulletproof tax guarantee:
  // If tax is disabled in settings, or 0% rate, or terminal disabled: tax MUST NEVER apply
  const isTaxEnabled = !isSettingsTaxExplicitlyDisabled && rawTaxRate > 0 && posTaxOverridden !== false && (posTaxOverridden === true || posConfig.enableTaxCalculation === true);
  const effectiveTaxRate = isTaxEnabled ? rawTaxRate : 0;
  const taxRate = effectiveTaxRate;

  const enableSecondaryTax = isTaxEnabled && Boolean(posConfig.enableSecondaryTax);
  const secondaryTaxRate = enableSecondaryTax ? (Number(posConfig.secondaryTaxRate) || 0) : 0;
  const taxPricingMode: "exclusive" | "inclusive" = posConfig.taxPricingMode === "inclusive" ? "inclusive" : "exclusive";
  const isTaxInclusive = taxPricingMode === "inclusive";
  const showTaxBreakdown = isTaxEnabled && effectiveTaxRate > 0;

  const handleToggleTax = () => {
    const nextState = !isTaxEnabled;
    setPosTaxOverridden(nextState);
    try {
      if (active?.id) {
        localStorage.setItem(`geflow_pos_tax_active_${active.id}`, String(nextState));
      }
      localStorage.setItem("geflow_pos_tax_active_global", String(nextState));
    } catch {
      /* ignore */
    }
    toast({
      title: nextState ? "Tax Engine Enabled" : "Tax Engine Disabled (0%)",
      description: nextState
        ? `Applied ${rawTaxRate}% sales tax to current and upcoming sales.`
        : "Tax will not be applied to any products in this sale or future sales.",
    });
  };

  const quickCashOptions = useMemo(() => {
    const raw = posConfig.quickAmounts || "10, 20, 50, 100";
    return raw.split(",").map((s: string) => parseFloat(s.trim())).filter((n: number) => !isNaN(n) && n > 0);
  }, [posConfig.quickAmounts]);

  const activeId = active?.id;
  const isStaff = Boolean(active?.is_staff);
  const staffRole = active?.staff_role;
  const ownerUserId = active?.owner_user_id;

  const load = useCallback(async (isSilent = false) => {
    if (!activeId) { setLoading(false); return; }
    if (!isSilent && productsRef.current.length === 0) setLoading(true);
    let data: any[] | null = null;
    const effectiveUid =
      userIdRef.current ||
      getOfflineAuthSnapshot()?.userId ||
      getAnyStoredSupabaseUser()?.id ||
      (() => {
        try {
          return localStorage.getItem("geflow_pos_last_user_id") || "";
        } catch {
          return "";
        }
      })();
    const offlineNow = !isBrowserOnline();

    const applyPendingLocalStockOverlay = async (items: POSProduct[]) => {
      if (!effectiveUid || !activeId) return items;
      try {
        const pendingDetails = await offlineSyncEngine.getSummaryAndDetails(activeId, effectiveUid);
        const unconfirmed = pendingDetails.transactions.filter(
          (t) => !t.serverConfirmed && t.status !== "synced" && t.status !== "conflict"
        );
        if (unconfirmed.length === 0) return items;
        const deductedByProduct = new Map<string, number>();
        for (const tx of unconfirmed) {
          for (const it of tx.items) {
            if (!it.product_id) continue;
            deductedByProduct.set(
              it.product_id,
              (deductedByProduct.get(it.product_id) || 0) + Number(it.deductionUnits ?? it.quantity ?? 0)
            );
          }
        }
        return items.map((p) => {
          const ded = deductedByProduct.get(p.id) || 0;
          if (ded <= 0) return p;
          return {
            ...p,
            stock_units: Math.max(0, Math.round(Number(p.stock_units || 0) - ded)),
          };
        });
      } catch {
        return items;
      }
    };

    try {
      if (offlineNow) {
        if (effectiveUid) {
          const snapshot = await offlineSyncEngine.loadCatalogSnapshot(effectiveUid, activeId);
          if (snapshot && Array.isArray(snapshot.products) && snapshot.products.length > 0) {
            setProducts(snapshot.products as POSProduct[]);
            if (snapshot.variationsMap) {
              setVariationsMap(snapshot.variationsMap);
            }
            return;
          }
        }
        const wsSnap = getOfflineWorkspaceSnapshot(effectiveUid || null, activeId);
        if (wsSnap && Array.isArray(wsSnap.products) && wsSnap.products.length > 0) {
          const overlayed = await applyPendingLocalStockOverlay(wsSnap.products as POSProduct[]);
          setProducts(overlayed);
          return;
        }
      }

      // 1. Direct Supabase fetch for all users (real database)
      const { data: initialData, error } = await supabase
        .from("products")
        .select("id, name, description, internal_sku, barcode, category_id, retail_price, discount_price, purchase_cost, stock_units, min_stock_alert, uom, units_per_uom, base_unit")
        .eq("business_id", activeId)
        .eq("status", "active")
        .order("name");

      data = initialData;
      if (error || !data || data.length === 0) {
        const fallback = await supabase
          .from("products")
          .select("id, name, description, internal_sku, barcode, category_id, retail_price, discount_price, purchase_cost, stock_units, min_stock_alert")
          .eq("business_id", activeId)
          .eq("status", "active")
          .order("name");
        if (fallback.data && fallback.data.length > 0) {
          data = fallback.data as any;
        }
      }

      // 2. Fetch from Business Sync engine (ensures employee POS receives 100% of business listed inventory)
      if (!data || data.length === 0 || isStaff) {
        const synced = await fetchSyncedProducts(activeId, {
          role: staffRole || "cashier",
          isStaff,
          ownerUserId,
          statusOnly: "active",
        });
        if (synced && synced.length > 0) {
          data = synced as any;
        }
      }

      const rawProducts = ((data as POSProduct[]) ?? []).filter((p) => !isDemoProduct(p));

      if (rawProducts.length === 0 && effectiveUid) {
        const snapshot = await offlineSyncEngine.loadCatalogSnapshot(effectiveUid, activeId);
        if (snapshot && Array.isArray(snapshot.products) && snapshot.products.length > 0) {
          setProducts(snapshot.products as POSProduct[]);
          if (snapshot.variationsMap) {
            setVariationsMap(snapshot.variationsMap);
          }
          return;
        }
      }

      const cleanProducts = await applyPendingLocalStockOverlay(rawProducts);
      setProducts(cleanProducts);

      // Extract variations configuration from descriptions immediately
      const initialVMap: Record<string, ProductVariationsConfig> = {};
      cleanProducts.forEach((p) => {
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
      let mergedVMap: Record<string, ProductVariationsConfig> = { ...initialVMap };
      if (Object.keys(initialVMap).length > 0) {
        setVariationsMap((prev) => ({ ...prev, ...initialVMap }));
      }

      // Fetch product variations configs
      if (!offlineNow) {
        try {
          const vRes = await fetch(`/api/sync/product-variations?business_id=${activeId}`);
          if (vRes.ok) {
            const vData = await vRes.json();
            if (vData.configs && Array.isArray(vData.configs)) {
              const vMap: Record<string, ProductVariationsConfig> = { ...initialVMap };
              vData.configs.forEach((c: ProductVariationsConfig) => {
                vMap[c.product_id] = c;
              });
              mergedVMap = vMap;
              setVariationsMap(vMap);
            }
          }
        } catch (vErr) {
          console.warn("Could not load product variations:", vErr);
        }
      }

      if (effectiveUid && cleanProducts.length > 0) {
        await offlineSyncEngine.saveCatalogSnapshot({
          userId: effectiveUid,
          businessId: activeId,
          products: cleanProducts,
          variationsMap: mergedVMap,
          categories: categoriesRef.current,
        });
      }
    } catch (err) {
      console.warn("POS failed to fetch products, loading cached offline snapshot:", err);
      if (effectiveUid) {
        const snapshot = await offlineSyncEngine.loadCatalogSnapshot(effectiveUid, activeId);
        if (snapshot && Array.isArray(snapshot.products)) {
          setProducts(snapshot.products as POSProduct[]);
          if (snapshot.variationsMap) {
            setVariationsMap(snapshot.variationsMap);
          }
        }
      }
    } finally {
      setLoading(false);
    }
  }, [activeId, isStaff, staffRole, ownerUserId]);

  useEffect(() => {
    let activeFlag = true;
    (async () => {
      let resolvedUid = "";
      let resolvedName = "Cashier";
      try {
        if (typeof supabase?.auth?.getSession === "function") {
          const { data: sessionData } = await supabase.auth.getSession();
          const sessUser = sessionData?.session?.user;
          if (sessUser?.id) {
            resolvedUid = sessUser.id;
            resolvedName = sessUser.user_metadata?.full_name || sessUser.email?.split("@")[0] || "Cashier";
          }
        }
        if (!resolvedUid && isBrowserOnline() && typeof supabase?.auth?.getUser === "function") {
          const { data: { user } } = await supabase.auth.getUser();
          if (user?.id) {
            resolvedUid = user.id;
            resolvedName = user.user_metadata?.full_name || user.email?.split("@")[0] || "Cashier";
          }
        }
      } catch {
        // Offline fallback to cached cashier identity
      }

      if (!resolvedUid) {
        const offlineUid = await resolveEffectiveUserId();
        const snap = getOfflineAuthSnapshot() || undefined;
        const storedUser = getAnyStoredSupabaseUser();
        if (offlineUid) {
          resolvedUid = offlineUid;
          resolvedName =
            snap?.fullName ||
            storedUser?.fullName ||
            snap?.email?.split("@")[0] ||
            storedUser?.email?.split("@")[0] ||
            (() => {
              try {
                return localStorage.getItem("geflow_pos_last_cashier_name") || "Cashier";
              } catch {
                return "Cashier";
              }
            })();
        } else {
          try {
            resolvedUid = localStorage.getItem("geflow_pos_last_user_id") || "";
            resolvedName = localStorage.getItem("geflow_pos_last_cashier_name") || "Cashier";
          } catch {
            /* ignore */
          }
        }
      }

      if (resolvedUid) {
        try {
          localStorage.setItem("geflow_pos_last_user_id", resolvedUid);
          localStorage.setItem("geflow_pos_last_cashier_name", resolvedName);
        } catch {
          /* ignore */
        }
      }

      if (activeFlag) {
        setUserId(resolvedUid);
        setCashierName(resolvedName);
      }
    })();

    const authSub =
      typeof supabase?.auth?.onAuthStateChange === "function"
        ? supabase.auth.onAuthStateChange((event, session) => {
            if (!activeFlag) return;
            if (event === "SIGNED_OUT") {
              if (!isBrowserOnline() && !wasExplicitSignOut()) {
                return;
              }
              try {
                localStorage.removeItem("geflow_pos_last_user_id");
                localStorage.removeItem("geflow_pos_last_cashier_name");
              } catch {
                /* ignore */
              }
              setUserId("");
            } else if (session?.user?.id) {
              const name = session.user.user_metadata?.full_name || session.user.email?.split("@")[0] || "Cashier";
              try {
                localStorage.setItem("geflow_pos_last_user_id", session.user.id);
                localStorage.setItem("geflow_pos_last_cashier_name", name);
              } catch {
                /* ignore */
              }
              setUserId(session.user.id);
              setCashierName(name);
            }
          })
        : null;

    return () => {
      activeFlag = false;
      authSub?.data?.subscription?.unsubscribe?.();
    };
  }, []);

  useEffect(() => { if (!bizLoading && activeId) load(false); }, [bizLoading, activeId, load]);

  useEffect(() => {
    if (!activeId) return;
    const ch = supabase.channel(`pos-${activeId}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "products", filter: `business_id=eq.${activeId}` }, () => load(true))
      .subscribe();

    const onUpdate = () => {
      load(true);
      refreshHeldOrders();
    };
    window.addEventListener("geflow:products-updated", onUpdate);
    window.addEventListener("geflow:stock-updated", onUpdate);
    window.addEventListener("geflow:sales-updated", onUpdate);
    window.addEventListener("panel:refresh", onUpdate);

    return () => {
      supabase.removeChannel(ch);
      window.removeEventListener("geflow:products-updated", onUpdate);
      window.removeEventListener("geflow:stock-updated", onUpdate);
      window.removeEventListener("geflow:sales-updated", onUpdate);
      window.removeEventListener("panel:refresh", onUpdate);
    };
  }, [activeId, load, refreshHeldOrders]);

  const unitPrice = (p: POSProduct) => Number(p.discount_price ?? p.retail_price) || 0;

  const getProductVariations = useCallback((p?: POSProduct | null): ProductVariationsConfig | undefined => {
    if (!p) return undefined;
    if (variationsMap[p.id]) return variationsMap[p.id];
    if (p.description && p.description.includes("[VARIATIONS_DATA:")) {
      try {
        const match = p.description.match(/\[VARIATIONS_DATA:\s*([^\]]+)\]/);
        if (match && match[1]) {
          const raw = match[1].trim();
          try {
            return JSON.parse(decodeURIComponent(raw));
          } catch {
            return JSON.parse(raw);
          }
        }
      } catch (_err) {
        void _err;
      }
    }
    return undefined;
  }, [variationsMap]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter((p) => {
      if (
        p.name.toLowerCase().includes(q) ||
        (p.internal_sku ?? "").toLowerCase().includes(q) ||
        (p.barcode ?? "").toLowerCase().includes(q) ||
        (p.description ?? "").toLowerCase().includes(q) ||
        catName(p.category_id).toLowerCase().includes(q)
      ) {
        return true;
      }
      const vConfig = variationsMap[p.id] || getProductVariations(p);
      if (vConfig?.variants?.some((v) =>
        v.name.toLowerCase().includes(q) ||
        (v.sku ?? "").toLowerCase().includes(q) ||
        (v.barcode ?? "").toLowerCase().includes(q)
      )) {
        return true;
      }
      return false;
    });
  }, [products, search, catName, variationsMap, getProductVariations]);

  useEffect(() => {
    setPosVisibleCount(48);
  }, [search, active?.id]);

  const visiblePosProducts = useMemo(
    () => filtered.slice(0, posVisibleCount),
    [filtered, posVisibleCount]
  );

  const checkoutSignature = useMemo(() => {
    const cartSig = cart
      .map((l) => `${l.lineId}:${l.qty}:${l.unit}:${l.discountAmount || 0}:${l.discountPct || 0}`)
      .join("|");
    return `${active?.id || ""}:${cartSig}:${discountPct}:${payMethod}:${isSplitPayment}:${splitMethod1}:${splitAmount1}:${splitMethod2}:${splitAmount2}`;
  }, [active?.id, cart, discountPct, payMethod, isSplitPayment, splitMethod1, splitAmount1, splitMethod2, splitAmount2]);

  useEffect(() => {
    if (checkoutAttemptRef.current && checkoutAttemptRef.current.signature !== checkoutSignature) {
      checkoutAttemptRef.current = null;
    }
  }, [checkoutSignature]);

  const addToCart = async (p: POSProduct) => {
    // If product is variable, measured, or has custom modifiers or created variants, open POSVariantSelectionModal
    let vConfig = variationsMap[p.id] || getProductVariations(p);
    if (!vConfig && activeId && isBrowserOnline()) {
      try {
        const vRes = await fetch(`/api/sync/product-variations?productId=${p.id}&businessId=${activeId}`);
        if (vRes.ok) {
          const vData = await vRes.json();
          if (vData.config) {
            vConfig = vData.config;
            setVariationsMap((prev) => ({ ...prev, [p.id]: vData.config }));
          }
        }
      } catch (_err) {
        void _err;
      }
    }

    if (
      vConfig &&
      (vConfig.product_type === "variable" ||
        vConfig.product_type === "measured" ||
        vConfig.product_type === "addons" ||
        (vConfig.variants && vConfig.variants.length > 0) ||
        (vConfig.attributes && vConfig.attributes.length > 0) ||
        (vConfig.modifiers && vConfig.modifiers.length > 0))
    ) {
      setSelectedProductForVariant(p);
      setSelectedVariantConfig(vConfig);
      setVariantModalOpen(true);
      return;
    }

    const stockInfo = computeProductStock(p.stock_units, p.name, p.description, p.uom, p.units_per_uom, p.base_unit);
    // Made-on-Order cooking products are prepared live and never blocked by stock
    if (!stockInfo.isMadeOnOrder && stockInfo.totalSubUnits <= 0) {
      toast({ title: "Out of stock", description: p.name, variant: "destructive" });
      return;
    }

    // If stock remaining is less than 1 full pack, open the Smart UoM calculator to sell loose units!
    if (stockInfo.totalSubUnits < stockInfo.packSize && stockInfo.packSize > 1) {
      toast({
        title: "Loose stock only",
        description: `Only ${stockInfo.displayText} left. Opening Dose & UOM Calculator to sell loose ${stockInfo.subUnitName.toLowerCase()}s.`,
      });
      openUOMCalculatorForProduct(p);
      return;
    }

    const price = unitPrice(p);
    const parsed = parseProductUOM(p.name, p.description || "", p.uom, p.units_per_uom, p.base_unit);

    setCart((prev) => {
      // Find full-pack line if exists
      const existing = prev.find((l) => l.id === p.id && l.fractionOfPack === 1 && !l.variantId);
      if (existing) {
        const totalBaseRequired = (existing.qty + 1) * stockInfo.packSize;
        const otherLinesBaseUnits = prev
          .filter((l) => l.id === p.id && l.lineId !== existing.lineId)
          .reduce((s, l) => s + (l.qty * l.stockUnitsDeducted), 0);

        if (totalBaseRequired + otherLinesBaseUnits > stockInfo.totalSubUnits) {
          toast({ title: "Stock limit reached", description: `Only ${stockInfo.displayText} in stock.`, variant: "destructive" });
          return prev;
        }
        return prev.map((l) => (l.lineId === existing.lineId ? { ...l, qty: l.qty + 1 } : l));
      }

      // Check if other lines of same product already exceed stock
      const otherLinesBaseUnits = prev
        .filter((l) => l.id === p.id)
        .reduce((s, l) => s + (l.qty * l.stockUnitsDeducted), 0);

      if (stockInfo.packSize + otherLinesBaseUnits > stockInfo.totalSubUnits) {
        toast({ title: "Stock limit reached", description: `Only ${stockInfo.displayText} in stock.`, variant: "destructive" });
        return prev;
      }

      return [
        ...prev,
        {
          ...p,
          lineId: `${p.id}_full_${Date.now()}`,
          qty: 1,
          unit: price,
          fractionOfPack: 1,
          stockUnitsDeducted: stockInfo.packSize, // Base units deducted per 1 full box (e.g. 12 tablets)
          displayUnitLabel: `Full ${parsed.uomLabel}`,
          proportionalCost: Number(p.purchase_cost) || 0,
        },
      ];
    });
  };

  const handleConfirmVariantSelection = (result: VariantSelectionResult) => {
    const p = result.product;
    const price = result.effectivePrice;
    const qtyToAdd = Math.max(1, result.quantity || 1);

    setCart((prev) => {
      // Check if exact same variant line already exists in cart
      const existingIdx = prev.findIndex(
        (l) =>
          l.id === p.id &&
          l.name === result.displayName &&
          l.variantId === result.variant?.id &&
          Math.abs(l.unit - price) < 0.001
      );

      if (existingIdx >= 0) {
        return prev.map((l, idx) =>
          idx === existingIdx ? { ...l, qty: l.qty + qtyToAdd } : l
        );
      }

      return [
        ...prev,
        {
          ...p,
          lineId: `${p.id}_var_${result.variant?.id || Date.now()}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: result.displayName,
          internal_sku: result.sku,
          unit: price,
          retail_price: price,
          discount_price: null,
          qty: qtyToAdd,
          fractionOfPack: 1,
          stockUnitsDeducted: 1,
          displayUnitLabel: result.measuredQuantity
            ? `${result.measuredQuantity}${result.measuredUnit || "g"}`
            : (result.variant?.name || "Variant"),
          proportionalCost: Number(result.variant?.purchase_cost ?? p.purchase_cost) || 0,
          variantId: result.variant?.id,
          variantSku: result.sku,
          variantName: result.displayName,
          variantAttributes: result.selectedAttributes,
          selectedModifiers: result.selectedModifiers,
          measuredQuantity: result.measuredQuantity,
          measuredUnit: result.measuredUnit,
        },
      ];
    });

    toast({
      title: "Added to Cart",
      description: `${result.displayName} × ${qtyToAdd} (${fmt(price * qtyToAdd)})`,
    });
  };

  const openUOMCalculatorForProduct = (p: POSProduct, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setSelectedProductForCalc({
      id: p.id,
      name: p.name,
      description: p.description,
      internal_sku: p.internal_sku,
      barcode: p.barcode,
      retail_price: p.retail_price,
      discount_price: p.discount_price,
      purchase_cost: p.purchase_cost,
      stock_units: p.stock_units,
      uom: p.uom,
      units_per_uom: p.units_per_uom,
      base_unit: p.base_unit,
    });
    setCalcInitialFraction(1);
    setEditingCartLineId(null);
    setCalculatorOpen(true);
  };

  const openUOMCalculatorForCartLine = (line: CartLine) => {
    setSelectedProductForCalc({
      id: line.id,
      name: line.name,
      description: line.description,
      internal_sku: line.internal_sku,
      barcode: line.barcode,
      retail_price: line.retail_price,
      discount_price: line.discount_price,
      purchase_cost: line.purchase_cost,
      stock_units: line.stock_units,
      uom: line.uom,
      units_per_uom: line.units_per_uom,
      base_unit: line.base_unit,
    });
    setCalcInitialFraction(line.fractionOfPack);
    setEditingCartLineId(line.lineId);
    setCalculatorOpen(true);
  };

  const handleApplyFractional = (selection: AppliedFractionalSelection) => {
    const p = products.find((x) => x.id === selection.productId);
    if (!p) return;
    const stockInfo = computeProductStock(p.stock_units, p.name, p.description, p.uom, p.units_per_uom, p.base_unit);
    // Base units per single item: e.g. 1 for 1 tablet, 2 for 2 tablets, 12 for 1 box
    const baseUnitsPerQty = selection.subQuantity > 0
      ? selection.subQuantity
      : Math.max(1, Math.round(selection.fractionOfPack * stockInfo.packSize));

    if (editingCartLineId) {
      // Update existing cart line
      setCart((prev) =>
        prev.map((l) =>
          l.lineId === editingCartLineId
            ? {
                ...l,
                unit: selection.unitPrice,
                proportionalCost: selection.purchaseCost,
                fractionOfPack: selection.fractionOfPack,
                stockUnitsDeducted: baseUnitsPerQty,
                displayUnitLabel: selection.displayUnitLabel,
              }
            : l
        )
      );
      toast({
        title: "Cart Line Updated",
        description: `${p.name} updated to ${selection.displayUnitLabel} @ ${fmt(selection.unitPrice)}`,
      });
    } else {
      // Add new fractional line
      setCart((prev) => [
        ...prev,
        {
          ...p,
          lineId: `${p.id}_frac_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          qty: 1,
          unit: selection.unitPrice,
          proportionalCost: selection.purchaseCost,
          fractionOfPack: selection.fractionOfPack,
          stockUnitsDeducted: baseUnitsPerQty,
          displayUnitLabel: selection.displayUnitLabel,
        },
      ]);
      toast({
        title: "Sub-Unit Added to Cart",
        description: `${p.name} (${selection.displayUnitLabel}) added @ ${fmt(selection.unitPrice)}`,
      });
    }
  };

  const isMeasuredLine = useCallback((l: CartLine) => {
    if (l.measuredQuantity && l.measuredQuantity > 0) return true;
    const uomCombined = [l.uom, l.base_unit, l.displayUnitLabel].filter(Boolean).join(" ");
    return /\b(kg|g|gram|grams|l|liter|litre|liters|litres|ml|lb|oz|meter|meters|m|cm|ft|yard)\b/i.test(uomCombined);
  }, []);

  const clearQtyDraft = useCallback((lineId: string) => {
    setQtyDrafts((prev) => {
      if (!(lineId in prev)) return prev;
      const next = { ...prev };
      delete next[lineId];
      return next;
    });
  }, []);

  const changeQty = (lineId: string, delta: number) => {
    clearQtyDraft(lineId);
    setCart((prev) =>
      prev.flatMap((l) => {
        if (l.lineId !== lineId) return [l];
        const next = l.qty + delta;
        if (next <= 0) return [];
        const stockInfo = computeProductStock(l.stock_units, l.name, l.description, l.uom, l.units_per_uom, l.base_unit);
        const otherLinesBaseUnits = prev
          .filter((other) => other.id === l.id && other.lineId !== lineId)
          .reduce((sum, other) => sum + (other.qty * other.stockUnitsDeducted), 0);
        const thisLineBaseUnits = next * l.stockUnitsDeducted;

        if (otherLinesBaseUnits + thisLineBaseUnits > stockInfo.totalSubUnits) {
          toast({ title: "Stock limit reached", description: `Only ${stockInfo.displayText} in stock.`, variant: "destructive" });
          return [l];
        }
        return [{ ...l, qty: next }];
      })
    );
  };

  const setLineQty = useCallback((lineId: string, rawVal: string) => {
    clearQtyDraft(lineId);
    const trimmed = String(rawVal ?? "").trim();
    if (!trimmed) {
      return;
    }

    const parsed = Number(trimmed);
    const targetLine = cart.find((l) => l.lineId === lineId);
    if (!targetLine) return;

    if (!Number.isFinite(parsed) || parsed <= 0) {
      toast({
        title: "Invalid quantity",
        description: "Please enter a quantity greater than 0.",
        variant: "destructive",
      });
      return;
    }

    const measured = isMeasuredLine(targetLine);
    const normalizedQty = measured ? Math.round(parsed * 1000) / 1000 : Math.round(parsed);
    if (normalizedQty <= 0) {
      toast({
        title: "Invalid quantity",
        description: "Please enter a valid positive quantity.",
        variant: "destructive",
      });
      return;
    }

    const stockInfo = computeProductStock(
      targetLine.stock_units,
      targetLine.name,
      targetLine.description,
      targetLine.uom,
      targetLine.units_per_uom,
      targetLine.base_unit
    );
    const otherLinesBaseUnits = cart
      .filter((other) => other.id === targetLine.id && other.lineId !== lineId)
      .reduce((sum, other) => sum + other.qty * other.stockUnitsDeducted, 0);
    const requestedBaseUnits = normalizedQty * targetLine.stockUnitsDeducted;

    if (otherLinesBaseUnits + requestedBaseUnits > stockInfo.totalSubUnits) {
      toast({
        title: "Stock limit reached",
        description: `Only ${stockInfo.displayText} in stock.`,
        variant: "destructive",
      });
      return;
    }

    setCart((prev) =>
      prev.map((l) => (l.lineId === lineId ? { ...l, qty: normalizedQty } : l))
    );
  }, [cart, clearQtyDraft, isMeasuredLine, toast]);

  const removeLine = (lineId: string) => {
    clearQtyDraft(lineId);
    setCart((prev) => prev.filter((l) => l.lineId !== lineId));
  };
  const clearCart = () => {
    setCart([]);
    setQtyDrafts({});
    setDiscountPct("0");
    setCashGiven("");
    setCustomerName("");
    setCustomerPhone("");
    setCustomerPhoneCode(detectedCountry.phoneCode);
    setCustomerNote("");
    setSelectedBuyer(null);
  };

  const findByCodeOrVariant = (code: string) => {
    const directHit = products.find(
      (p) => (p.barcode ?? "").toLowerCase() === code || (p.internal_sku ?? "").toLowerCase() === code
    );
    if (directHit) return { product: directHit, variant: null };

    for (const p of products) {
      const vCfg = variationsMap[p.id] || getProductVariations(p);
      const matchedVariant = vCfg?.variants?.find(
        (v) =>
          (v.barcode ?? "").toLowerCase() === code ||
          (v.sku ?? "").toLowerCase() === code
      );
      if (matchedVariant) {
        return { product: p, variant: matchedVariant };
      }
    }
    return null;
  };

  const handleSimulateScan = (codeToScan: string) => {
    const code = codeToScan.trim().toLowerCase();
    if (!code) return;
    const hit = findByCodeOrVariant(code);
    if (hit) {
      if (hit.variant) {
        handleConfirmVariantSelection({
          product: hit.product,
          variant: hit.variant,
          selectedAttributes: hit.variant.attributes || {},
          selectedModifiers: [],
          effectivePrice: Number(hit.variant.retail_price) || unitPrice(hit.product),
          displayName: `${hit.product.name} (${hit.variant.name})`,
          sku: hit.variant.sku || hit.product.internal_sku || "",
          quantity: 1,
        });
      } else {
        addToCart(hit.product);
      }
      toast({
        title: "Barcode Scanned ⚡",
        description: `${hit.product.name}${hit.variant ? ` — ${hit.variant.name}` : ""} (Code: ${hit.variant?.barcode || hit.variant?.sku || hit.product.barcode || hit.product.internal_sku}) added to cart`,
      });
    } else {
      toast({
        title: "Barcode Not Found",
        description: `No active product matched code "${codeToScan}"`,
        variant: "destructive",
      });
    }
  };

  // Handle scanned barcode passed via URL query (?barcode=...) from mobile scanner
  useEffect(() => {
    const barcodeParam = searchParams.get("barcode")?.trim();
    if (!barcodeParam || loading) return;
    const hit = findByCodeOrVariant(barcodeParam.toLowerCase());
    if (hit) {
      handleSimulateScan(barcodeParam);
    } else {
      setSearch(barcodeParam);
    }
    const next = new URLSearchParams(searchParams);
    next.delete("barcode");
    setSearchParams(next, { replace: true });
  }, [searchParams, loading, products.length]);

  // Scan-mode: on Enter, match a barcode/SKU exactly and add it.
  const handleScanEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || !scanMode) return;
    const code = search.trim().toLowerCase();
    if (!code) return;
    const hit = findByCodeOrVariant(code);
    if (hit) {
      if (hit.variant) {
        handleConfirmVariantSelection({
          product: hit.product,
          variant: hit.variant,
          selectedAttributes: hit.variant.attributes || {},
          selectedModifiers: [],
          effectivePrice: Number(hit.variant.retail_price) || unitPrice(hit.product),
          displayName: `${hit.product.name} (${hit.variant.name})`,
          sku: hit.variant.sku || hit.product.internal_sku || "",
          quantity: 1,
        });
      } else {
        addToCart(hit.product);
      }
      setSearch("");
    } else {
      toast({ title: "No match", description: `No product for "${search}"`, variant: "destructive" });
    }
  };

  // Hardware barcode scanner support
  const productsRef = useRef<POSProduct[]>([]);
  const addRef = useRef<(p: POSProduct) => void>(() => {});
  const findVariantRef = useRef<typeof findByCodeOrVariant>(findByCodeOrVariant);
  const confirmVariantRef = useRef<typeof handleConfirmVariantSelection>(handleConfirmVariantSelection);
  productsRef.current = products;
  addRef.current = addToCart;
  findVariantRef.current = findByCodeOrVariant;
  confirmVariantRef.current = handleConfirmVariantSelection;

  useEffect(() => {
    let buffer = "";
    let last = 0;
    const onKey = (e: KeyboardEvent) => {
      const now = Date.now();
      if (now - last > 80) buffer = "";
      last = now;
      if (e.key === "Enter") {
        const code = buffer.trim().toLowerCase();
        buffer = "";
        if (code.length < 3) return;
        const hit = findVariantRef.current(code);
        if (hit) {
          e.preventDefault();
          if (hit.variant) {
            confirmVariantRef.current({
              product: hit.product,
              variant: hit.variant,
              selectedAttributes: hit.variant.attributes || {},
              selectedModifiers: [],
              effectivePrice: Number(hit.variant.retail_price) || Number(hit.product.discount_price ?? hit.product.retail_price),
              displayName: `${hit.product.name} (${hit.variant.name})`,
              sku: hit.variant.sku || hit.product.internal_sku || "",
              quantity: 1,
            });
          } else {
            addRef.current(hit.product);
          }
          setSearch("");
        }
        return;
      }
      if (e.key.length === 1) buffer += e.key;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const getLineGross = useCallback((l: CartLine) => l.unit * l.qty, []);

  const getLineDiscount = useCallback((l: CartLine) => {
    const gross = l.unit * l.qty;
    if (l.discountType === "fixed") {
      return Math.min(gross, Math.max(0, Number(l.discountAmount || 0)));
    }
    const pct = Math.min(100, Math.max(0, Number(l.discountPct || 0)));
    return Math.round(((gross * pct) / 100) * 100) / 100;
  }, []);

  const getLineTotal = useCallback((l: CartLine) => {
    return Math.max(0, (l.unit * l.qty) - (l.discountType === "fixed" ? Math.min(l.unit * l.qty, Math.max(0, Number(l.discountAmount || 0))) : ((l.unit * l.qty * Math.min(100, Math.max(0, Number(l.discountPct || 0)))) / 100)));
  }, []);

  const setLineDiscount = useCallback((lineId: string, val: number, type: "pct" | "fixed" = "pct") => {
    setCart((prev) =>
      prev.map((l) =>
        l.lineId === lineId
          ? {
              ...l,
              discountType: type,
              discountPct: type === "pct" ? val : undefined,
              discountAmount: type === "fixed" ? val : undefined,
              isEditingDiscount: false,
            }
          : l
      )
    );
  }, []);

  const toggleLineDiscountEdit = useCallback((lineId: string) => {
    setCart((prev) =>
      prev.map((l) => (l.lineId === lineId ? { ...l, isEditingDiscount: !l.isEditingDiscount } : l))
    );
  }, []);

  const grossSubtotal = cart.reduce((s, l) => s + getLineGross(l), 0);
  const itemDiscountsTotal = cart.reduce((s, l) => s + getLineDiscount(l), 0);
  const afterItemDiscountSubtotal = Math.max(0, grossSubtotal - itemDiscountsTotal);

  // Overall cart discount applies on top
  const cartDiscountValue = Math.min(afterItemDiscountSubtotal * (Number(discountPct) || 0) / 100, afterItemDiscountSubtotal);
  const subtotal = afterItemDiscountSubtotal;
  const totalDiscount = Math.round((itemDiscountsTotal + cartDiscountValue) * 100) / 100;
  const taxed = Math.max(0, afterItemDiscountSubtotal - cartDiscountValue);

  let gst = 0;
  let secondaryGst = 0;
  let grandTotal = taxed;

  // Strict tax guarantee: if tax disabled, tax is strictly 0 regardless of how many products/items are in cart
  if (isTaxEnabled && effectiveTaxRate > 0) {
    if (isTaxInclusive) {
      // Prices ALREADY include tax - total does NOT increase
      const combinedRate = effectiveTaxRate + secondaryTaxRate;
      const base = taxed / (1 + combinedRate / 100);
      gst = Math.round((base * (effectiveTaxRate / 100)) * 100) / 100;
      secondaryGst = Math.round((base * (secondaryTaxRate / 100)) * 100) / 100;
      grandTotal = taxed;
    } else {
      // Tax Exclusive - added on top of taxed subtotal
      gst = Math.round((taxed * (effectiveTaxRate / 100)) * 100) / 100;
      secondaryGst = secondaryTaxRate > 0 ? Math.round((taxed * (secondaryTaxRate / 100)) * 100) / 100 : 0;
      grandTotal = taxed + gst + secondaryGst;
    }
  } else {
    gst = 0;
    secondaryGst = 0;
    grandTotal = taxed;
  }

  const cashNum = Number(cashGiven) || 0;
  const activeMethodObj = paymentMethods.find((m) => m.id === payMethod);
  const isCashLike = !isSplitPayment && (payMethod === "cash" || activeMethodObj?.type === "cash");
  const changeDue = isCashLike ? Math.max(cashNum - grandTotal, 0) : 0;

  const completeTransaction = async () => {
    if (checkoutLockRef.current) return;
    const effectiveUid =
      userId ||
      getOfflineAuthSnapshot()?.userId ||
      getAnyStoredSupabaseUser()?.id ||
      (() => {
        try {
          return localStorage.getItem("geflow_pos_last_user_id") || "";
        } catch {
          return "";
        }
      })();
    if (!active || !effectiveUid || cart.length === 0) return;
    checkoutLockRef.current = true;
    try {

    const paymentSupport = evaluatePaymentOfflineSupport({
      payMethod,
      methodType: activeMethodObj?.type,
      isSplitPayment,
      splitMethod1,
      splitMethod2,
      paymentMethods,
    });
    const isCurrentlyOffline =
      offlineSummary.isOffline || (typeof navigator !== "undefined" && navigator.onLine === false);

    if (isCurrentlyOffline && !paymentSupport.supportedOffline) {
      toast({
        title: "Online Verification Required",
        description:
          paymentSupport.reason ||
          "This payment method requires live server verification. Switch to Cash to complete the sale offline.",
        variant: "destructive",
      });
      return;
    }

    // Financial rules: identify Store Credit Deposit and Udhar usage
    const isPayingDeposit = !isSplitPayment && payMethod === "credit_deposit";
    const isPayingUdhar = !isSplitPayment && (payMethod === "credit_udhar" || payMethod === "credit" || activeMethodObj?.type === "credit");
    const isSplitDeposit = isSplitPayment && (splitMethod1 === "credit_deposit" || splitMethod2 === "credit_deposit");
    const isSplitUdhar = isSplitPayment && (splitMethod1 === "credit_udhar" || splitMethod1 === "credit" || splitMethod2 === "credit_udhar" || splitMethod2 === "credit");

    const requiresBuyer = isPayingDeposit || isPayingUdhar || isSplitDeposit || isSplitUdhar;

    if (requiresBuyer && !selectedBuyer) {
      toast({
        title: "Verified Buyer Required",
        description: "Financial rules require selecting or registering a verified Buyer Account before using Store Credit or adding to Udhar.",
        variant: "destructive",
      });
      setBuyerModalRequiredFor(isPayingDeposit || isSplitDeposit ? "deposit" : "udhar");
      setBuyerModalOpen(true);
      return;
    }

    let depositToSpend = 0;
    let udharToCharge = 0;
    let finalPayMethodName = "";
    let tenderAmount = 0;

    if (isSplitPayment) {
      const s1 = Number(splitAmount1) || 0;
      const s2 = Number(splitAmount2) || 0;
      if (s1 + s2 < grandTotal - 0.01) {
        toast({
          title: "Incomplete split payment",
          description: `Total split amount (${fmt(s1 + s2)}) is less than Grand Total (${fmt(grandTotal)}).`,
          variant: "destructive",
        });
        return;
      }

      if (splitMethod1 === "credit_deposit") depositToSpend += s1;
      else if (splitMethod1 === "credit_udhar" || splitMethod1 === "credit") udharToCharge += s1;

      if (splitMethod2 === "credit_deposit") depositToSpend += s2;
      else if (splitMethod2 === "credit_udhar" || splitMethod2 === "credit") udharToCharge += s2;

      const getMethodLabel = (id: string) => {
        if (id === "credit_deposit") return "Store Credit Deposit";
        if (id === "credit_udhar" || id === "credit") return "Udhar Debt";
        return paymentMethods.find((m) => m.id === id)?.name || id;
      };

      finalPayMethodName = `Split: ${getMethodLabel(splitMethod1)} (${fmt(s1)}) + ${getMethodLabel(splitMethod2)} (${fmt(s2)})`;
      tenderAmount = s1 + s2;
    } else {
      if (isPayingDeposit) {
        depositToSpend = grandTotal;
        finalPayMethodName = "Store Credit Deposit";
        tenderAmount = grandTotal;
      } else if (isPayingUdhar) {
        udharToCharge = grandTotal;
        finalPayMethodName = "Udhar Credit (Khata)";
        tenderAmount = grandTotal;
      } else {
        if (isCashLike && cashNum < grandTotal) {
          const remainingUnpaid = Math.round((grandTotal - cashNum) * 100) / 100;
          if (remainingUnpaid > 0) {
            if (isCurrentlyOffline) {
              toast({
                title: "Full Cash Tender Required Offline",
                description: `While offline, Udhar or Store Credit allocation requires live server verification. Enter at least ${fmt(grandTotal)} cash received.`,
                variant: "destructive",
              });
              return;
            }
            if (!selectedBuyer) {
              toast({
                title: "Buyer Account Required for Remaining Balance",
                description: cashNum > 0
                  ? `Cash received (${fmt(cashNum)}) is less than total (${fmt(grandTotal)}). Please select a Buyer Account to record the remaining ${fmt(remainingUnpaid)} in store credit / udhar.`
                  : "Amount paid is less than the grand total. Please enter cash received or select a Buyer Account to record to Udhar.",
                variant: "destructive",
              });
              setBuyerModalRequiredFor(partialCashOption === "deposit" ? "deposit" : "udhar");
              setBuyerModalOpen(true);
              return;
            }

            if (partialCashOption === "deposit") {
              depositToSpend = remainingUnpaid;
              finalPayMethodName = cashNum > 0 ? `Cash (${fmt(cashNum)}) + Deposit (${fmt(remainingUnpaid)})` : `Store Credit Deposit`;
              tenderAmount = cashNum;
            } else {
              udharToCharge = remainingUnpaid;
              finalPayMethodName = cashNum > 0 ? `Cash (${fmt(cashNum)}) + Udhar (${fmt(remainingUnpaid)})` : `Udhar Credit (Khata)`;
              tenderAmount = cashNum;
            }
          }
        } else {
          finalPayMethodName = activeMethodObj?.name || (payMethod === "card" ? "Card / POS" : "Cash");
          tenderAmount = isCashLike ? cashNum : grandTotal;
        }
      }
    }

    if (depositToSpend > 0) {
      if (!selectedBuyer || (selectedBuyer.availableDeposit < depositToSpend)) {
        toast({
          title: "Insufficient Store Credit Deposit",
          description: `Buyer ${selectedBuyer?.customerName || "Customer"} only has ${fmt(selectedBuyer?.availableDeposit || 0)} available in advance deposits. Cannot deduct ${fmt(depositToSpend)}.`,
          variant: "destructive",
        });
        return;
      }
    }

    if (udharToCharge > 0) {
      if (!selectedBuyer) {
        toast({ title: "Buyer Account Missing", description: "Cannot add to Udhar without a verified buyer profile.", variant: "destructive" });
        return;
      }
      const newTotalUdhar = selectedBuyer.outstandingUdhar + udharToCharge;
      if (newTotalUdhar > selectedBuyer.creditLimit) {
        toast({
          title: "Credit Limit Exceeded",
          description: `Buyer credit limit is ${fmt(selectedBuyer.creditLimit)}. Current debt is ${fmt(selectedBuyer.outstandingUdhar)}. Adding ${fmt(udharToCharge)} exceeds limit.`,
          variant: "destructive",
        });
        return;
      }
    }

    setProcessing(true);
    const profit = cart.reduce((s, l) => s + (getLineTotal(l) - Number(l.proportionalCost) * l.qty), 0) - cartDiscountValue;
    if (!checkoutAttemptRef.current || checkoutAttemptRef.current.signature !== checkoutSignature) {
      const freshUuid = generateUuidV4();
      checkoutAttemptRef.current = {
        signature: checkoutSignature,
        txUuid: freshUuid,
        idempotencyKey: `pos_off_${freshUuid}`,
        receiptNo: generateProfessionalReceiptNo(active.business_name),
      };
    }
    const {
      txUuid,
      idempotencyKey,
      receiptNo: professionalReceiptNo,
    } = checkoutAttemptRef.current;

    const saleItems = cart.map((l) => ({
      product_id: l.id,
      product_name: l.fractionOfPack !== 1 ? `${l.name} [${l.displayUnitLabel}]` : l.name,
      quantity: l.qty,
      unit_price: l.unit,
      unit_cost: Number(l.proportionalCost),
      discount: getLineDiscount(l),
      total: getLineTotal(l),
      deductionUnits: (l.stockUnitsDeducted || 1) * l.qty,
      variant_id: l.variantId || null,
      barcode: l.barcode || null,
      batch_number: (l as any).batch_number || null,
      internal_sku: l.internal_sku || null,
    }));

    const productDeductions: Record<string, { product: POSProduct; totalBaseUnitsDeducted: number; summaryLabels: string[] }> = {};
    for (const l of cart) {
      const deduction = (l.stockUnitsDeducted || 1) * l.qty;
      if (!productDeductions[l.id]) {
        productDeductions[l.id] = { product: l, totalBaseUnitsDeducted: 0, summaryLabels: [] };
      }
      productDeductions[l.id].totalBaseUnitsDeducted += deduction;
      productDeductions[l.id].summaryLabels.push(`${l.qty}x ${l.displayUnitLabel}`);
    }

    const variantDeductions = cart
      .filter((l) => Boolean(l.variantId && l.id))
      .map((l) => ({
        productId: l.id,
        variantId: l.variantId as string,
        deltaQuantity: -l.qty,
      }));

    const salePayload = {
      id: txUuid,
      invoice_no: professionalReceiptNo,
      receipt_no: professionalReceiptNo,
      customer_name: selectedBuyer ? `${selectedBuyer.customerName} [${selectedBuyer.buyerId}]` : (customerName.trim() || undefined),
      customer_phone: selectedBuyer?.customerPhone || fullCustomerPhone || undefined,
      subtotal: taxed,
      discount: totalDiscount,
      tax: gst,
      secondary_tax: secondaryGst,
      tax_rate: effectiveTaxRate,
      tax_pricing_mode: taxPricingMode,
      currency: active.currency,
      payment_method: finalPayMethodName,
      total: grandTotal,
      profit,
      status: "completed",
      processed_by: cashierName || "Cashier",
      owner_user_id: active.owner_user_id || effectiveUid,
    };

    const finishOfflineCheckout = async (reasonNote: string) => {
      try {
        await offlineSyncEngine.queueSaleOffline({
          businessId: active.id,
          branchId: active.id,
          ownerUserId: active.owner_user_id || effectiveUid,
          cashierUserId: effectiveUid,
          cashierName: cashierName || "Cashier",
          staffRole: active.staff_role || (active.is_staff ? "cashier" : "owner"),
          receiptNo: professionalReceiptNo,
          transactionId: txUuid,
          idempotencyKey,
          sale: salePayload,
          items: saleItems,
          variantDeductions,
          heldOrderId: activeHeldOrderId,
          payment: {
            methodId: payMethod,
            methodType: activeMethodObj?.type || "cash",
            methodName: finalPayMethodName,
            cashGiven: tenderAmount,
            changeDue,
            isOfflineCash: true,
          },
          reasonNote,
        });

        setProducts((prev) =>
          prev.map((prod) => {
            const ded = productDeductions[prod.id];
            if (!ded) return prod;
            const stockInfo = computeProductStock(
              prod.stock_units,
              prod.name,
              prod.description,
              prod.uom,
              prod.units_per_uom,
              prod.base_unit
            );
            const nextStock = Math.max(Math.round(stockInfo.totalSubUnits - ded.totalBaseUnitsDeducted), 0);
            return { ...prod, stock_units: nextStock };
          })
        );

        for (const pid of Object.keys(productDeductions)) {
          const { product: p, totalBaseUnitsDeducted } = productDeductions[pid];
          const stockInfo = computeProductStock(p.stock_units, p.name, p.description, p.uom, p.units_per_uom, p.base_unit);
          const nextStock = Math.max(Math.round(stockInfo.totalSubUnits - totalBaseUnitsDeducted), 0);
          try {
            const alertRes = await triggerStockAlertIfNeeded({
              businessId: active.id,
              productId: pid,
              productName: p.name,
              prevStock: stockInfo.totalSubUnits,
              nextStock,
              minStockAlert: p.min_stock_alert,
              uomLabel: stockInfo.subUnitName?.toLowerCase() || "unit",
              source: "pos_sale",
              userId: effectiveUid,
            });
            if (alertRes.triggered && alertRes.evaluation.alertType === "zero_stock") {
              toast({
                title: alertRes.evaluation.title || `🚨 Zero Stock Alarm: ${p.name}`,
                description: alertRes.evaluation.description,
                variant: "destructive",
              });
            }
          } catch {
            /* non-blocking offline alert notice */
          }
        }

        if (activeHeldOrderId) {
          try {
            await deleteHeldOrder(activeHeldOrderId, active.id);
          } catch {
            /* ignore when offline */
          }
          setActiveHeldOrderId(null);
          refreshHeldOrders();
        }

        setReceipt({
          invoiceNo: professionalReceiptNo,
          date: new Date(),
          businessName: active.business_name,
          businessAddress: posConfig.businessAddress || active.business_address || "",
          businessPhone: posConfig.businessPhone || "",
          logoUrl: posConfig.logoUrl || null,
          receiptHeader: posConfig.receiptHeader?.trim() || active.business_name,
          receiptSubheader: "Offline Mode Receipt · Saved Locally (Pending Sync)",
          receiptFooter: posConfig.receiptFooter || "Thank you for choosing us! Returns accepted within 14 days.",
          cashierName: cashierName || "Cashier",
          customerName: customerName.trim() || undefined,
          customerPhone: fullCustomerPhone,
          patientNote: customerNote.trim() || undefined,
          showLogoOnReceipt: posConfig.showLogoOnReceipt !== false,
          showTaxBreakdown: posConfig.showTaxBreakdown !== false && isTaxEnabled && effectiveTaxRate > 0,
          showCashierName: posConfig.showCashierName !== false,
          showBarcodeOnReceipt: posConfig.showBarcodeOnReceipt !== false,
          autoPrintReceipt: Boolean(posConfig.autoPrintReceipt),
          receiptFont: posConfig.receiptFont || "poppins",
          lines: cart.map((l) => ({
            name: l.fractionOfPack !== 1 ? `${l.name} (${l.displayUnitLabel})` : l.name,
            qty: l.qty,
            unit: l.unit,
            total: getLineTotal(l),
          })),
          subtotal,
          discount: totalDiscount,
          taxRate: effectiveTaxRate,
          tax: gst,
          secondaryTax: secondaryGst,
          secondaryTaxRate,
          secondaryTaxLabel: posConfig.secondaryTaxLabel || "Secondary Tax",
          taxLabel: posConfig.taxLabel || "Tax",
          taxPricingMode,
          taxRegistrationNumber: posConfig.taxRegistrationNumber || "",
          total: grandTotal,
          payMethod: finalPayMethodName,
          cashGiven: tenderAmount,
          changeDue,
          symbol,
        });
        setReceiptOpen(true);

        toast({
          title: "Saved Offline (Pending Sync) 🧾",
          description: `${cart.length} item(s) · ${fmt(grandTotal)} persisted locally in IndexedDB. Will auto-sync when online.`,
        });
        clearCart();
      } finally {
        setProcessing(false);
      }
    };

    if (isCurrentlyOffline) {
      await finishOfflineCheckout("Completed while offline — saved locally to IndexedDB.");
      checkoutAttemptRef.current = null;
      return;
    }

    let syncRes: any = null;
    let checkoutConnectionError: any = null;
    try {
      syncRes = await recordSyncedSale(active.id, {
        sale: salePayload,
        items: saleItems,
        cashierName: cashierName || "Cashier",
        userId: effectiveUid,
        isStaff: Boolean(active.is_staff),
        idempotencyKey,
      });
    } catch (netErr) {
      checkoutConnectionError = netErr;
    }

    if (syncRes?.rejected) {
      setProcessing(false);
      toast({
        title: syncRes.code === "INSUFFICIENT_STOCK" ? "Insufficient Stock" : "Checkout Rejected",
        description: syncRes.error || "Unable to complete sale due to stock or validation error.",
        variant: "destructive",
      });
      load(true);
      return;
    }

    const lostNetworkMidCheckout =
      Boolean(checkoutConnectionError && isNetworkUnreachableError(checkoutConnectionError)) ||
      (typeof navigator !== "undefined" && navigator.onLine === false) ||
      (!syncRes?.success && !syncRes?.sale?.id && !(await offlineSyncEngine.checkReachabilityAndSync()));

    if (lostNetworkMidCheckout) {
      if (paymentSupport.supportedOffline) {
        await finishOfflineCheckout("Internet disconnected during checkout — persisted locally to IndexedDB.");
        checkoutAttemptRef.current = null;
        return;
      }
      setProcessing(false);
      toast({
        title: "Connection Lost During Online Payment",
        description:
          paymentSupport.reason ||
          "Server could not be reached to verify non-cash payment. Cart was preserved — retry when online or switch to Cash.",
        variant: "destructive",
      });
      return;
    }

    const saleId = syncRes?.sale?.id || `sale_${Date.now()}`;

    const depositToAdd = (changeDue > 0 && depositChangeToCredit && selectedBuyer) ? changeDue : 0;

    // Atomically execute ledger adjustments for Store Credit Deposit or Udhar
    if (selectedBuyer && (depositToSpend > 0 || udharToCharge > 0 || depositToAdd > 0)) {
      try {
        const updatedBuyerState = { ...selectedBuyer };

        // 1. Deduct from advance deposit
        if (depositToSpend > 0) {
          const adjRes = await fetch("/api/sync/store-credits/adjust", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              businessId: active.id,
              creditId: selectedBuyer.id,
              amount: depositToSpend,
              type: "deposit_spend",
              paymentMethod: "Store Credit Deposit",
              note: `POS purchase covered by advance deposit (${cart.length} items)`,
              invoiceNo: professionalReceiptNo,
              processedBy: cashierName || "Cashier",
            }),
          });
          if (adjRes.ok) {
            const data = await adjRes.json();
            if (data.credit) {
              updatedBuyerState.availableDeposit = Number(data.credit.availableDeposit ?? data.credit.available_deposit ?? 0);
              updatedBuyerState.outstandingUdhar = Number(data.credit.outstandingUdhar ?? data.credit.outstanding_udhar ?? 0);
            }
          }
        }

        // 2. Add unpaid balance to Udhar
        if (udharToCharge > 0) {
          const adjRes = await fetch("/api/sync/store-credits/adjust", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              businessId: active.id,
              creditId: selectedBuyer.id,
              amount: udharToCharge,
              type: "udhar_charge",
              paymentMethod: "Udhar Credit",
              note: `POS Store Credit Purchase (${cart.length} items)`,
              invoiceNo: professionalReceiptNo,
              processedBy: cashierName || "Cashier",
            }),
          });
          if (adjRes.ok) {
            const data = await adjRes.json();
            if (data.credit) {
              updatedBuyerState.availableDeposit = Number(data.credit.availableDeposit ?? data.credit.available_deposit ?? 0);
              updatedBuyerState.outstandingUdhar = Number(data.credit.outstandingUdhar ?? data.credit.outstanding_udhar ?? 0);
            }
          }
        }

        // 3. Save change as Store Credit advance deposit if requested
        if (depositToAdd > 0) {
          const adjRes = await fetch("/api/sync/store-credits/adjust", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              businessId: active.id,
              creditId: selectedBuyer.id,
              amount: depositToAdd,
              type: "deposit_add",
              paymentMethod: "Cash Change Saved",
              note: `Change from POS purchase ${professionalReceiptNo} added to deposit`,
              invoiceNo: professionalReceiptNo,
              processedBy: cashierName || "Cashier",
            }),
          });
          if (adjRes.ok) {
            const data = await adjRes.json();
            if (data.credit) {
              updatedBuyerState.availableDeposit = Number(data.credit.availableDeposit ?? data.credit.available_deposit ?? 0);
              updatedBuyerState.outstandingUdhar = Number(data.credit.outstandingUdhar ?? data.credit.outstanding_udhar ?? 0);
            }
          }
        }

        setSelectedBuyer(updatedBuyerState);
        window.dispatchEvent(new CustomEvent("geflow:store-credits-updated"));
      } catch (e) {
        console.warn("Notice updating verified buyer ledger:", e);
      }
    }

    // Group stock deductions in BASE UNITS per product (skip when idempotent replay already deducted stock)
    if (!syncRes?.duplicate) {
      for (const pid of Object.keys(productDeductions)) {
        const { product: p, totalBaseUnitsDeducted, summaryLabels } = productDeductions[pid];
        const stockInfo = computeProductStock(p.stock_units, p.name, p.description, p.uom, p.units_per_uom, p.base_unit);
        const newBaseStock = Math.max(Math.round(stockInfo.totalSubUnits - totalBaseUnitsDeducted), 0);

        const updatePayload: { stock_units: number; description?: string } = {
          stock_units: newBaseStock,
        };

        if (p.description) {
          let updatedDesc = p.description;
          const newPackQty = stockInfo.packSize > 0 ? +(newBaseStock / stockInfo.packSize).toFixed(2) : newBaseStock;
          if (updatedDesc.includes("[PACK_QTY:")) {
            updatedDesc = updatedDesc.replace(/\[PACK_QTY:\s*[^\]]+\]/i, `[PACK_QTY: ${newPackQty}]`);
          }
          if (updatedDesc.includes("[BASE_QTY:")) {
            updatedDesc = updatedDesc.replace(/\[BASE_QTY:\s*[^\]]+\]/i, `[BASE_QTY: ${newBaseStock}]`);
          }
          // Keep embedded [VARIATIONS_DATA] variant stock synchronized with sold quantities
          const vConfig = variationsMap[pid] || getProductVariations(p);
          if (vConfig && Array.isArray(vConfig.variants) && updatedDesc.includes("[VARIATIONS_DATA:")) {
            const soldVariantQtyById: Record<string, number> = {};
            for (const cl of cart) {
              if (cl.id === pid && cl.variantId) {
                soldVariantQtyById[cl.variantId] = (soldVariantQtyById[cl.variantId] || 0) + cl.qty;
              }
            }
            if (Object.keys(soldVariantQtyById).length > 0) {
              const updatedVConfig = {
                ...vConfig,
                variants: vConfig.variants.map((v) =>
                  soldVariantQtyById[v.id]
                    ? { ...v, stock_units: Math.max(0, Math.round((v.stock_units || 0) - soldVariantQtyById[v.id])) }
                    : v
                ),
                updated_at: new Date().toISOString(),
              };
              const cleanNoVar = updatedDesc.replace(/\[VARIATIONS_DATA:\s*[^\]]+\]/gi, "").trim();
              updatedDesc = `${cleanNoVar}\n[VARIATIONS_DATA: ${encodeURIComponent(JSON.stringify(updatedVConfig))}]`;
            }
          }
          updatePayload.description = updatedDesc;
        }

        try {
          await supabase.from("products").update(updatePayload).eq("id", pid);
          await recordStockMovement({
            business_id: active.id,
            owner_user_id: effectiveUid,
            product_id: pid,
            quantity: -totalBaseUnitsDeducted,
            type: "out",
            reason: "POS sale (UOM accurate)",
            note: `Sale ${saleId.slice(0, 8)} · Sold: ${summaryLabels.join(", ")} (-${totalBaseUnitsDeducted} ${stockInfo.subUnitName.toLowerCase()}s)`,
            reference_id: saleId,
            reference_type: "pos_sale",
            created_by: effectiveUid,
          });
        } catch {
          /* ignore supabase errors */
        }

        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("geflow:stock-updated", {
              detail: { businessId: active.id, productId: pid, newStock: newBaseStock },
            })
          );
        }

        const alertRes = await triggerStockAlertIfNeeded({
          businessId: active.id,
          productId: pid,
          productName: p.name,
          prevStock: stockInfo.totalSubUnits,
          nextStock: newBaseStock,
          minStockAlert: p.min_stock_alert,
          uomLabel: stockInfo.subUnitName?.toLowerCase() || "unit",
          source: "pos_sale",
          userId: effectiveUid,
        });
        if (alertRes.triggered && alertRes.evaluation.alertType === "zero_stock") {
          toast({
            title: alertRes.evaluation.title || `🚨 Zero Stock Alarm: ${p.name}`,
            description: alertRes.evaluation.description,
            variant: "destructive",
          });
        }
      }

      // Deduct stock for specific product variants if purchased
      for (const l of cart) {
        if (l.variantId && l.id) {
          try {
            await fetch("/api/sync/product-variations/adjust-stock", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                productId: l.id,
                variantId: l.variantId,
                deltaQuantity: -l.qty,
              }),
            });
          } catch (err) {
            console.warn("Notice adjusting variant stock in POS:", err);
          }
        }
      }
    }

    if (activeHeldOrderId) {
      await deleteHeldOrder(activeHeldOrderId, active.id);
      await deleteSyncedHeldOrder(active.id, activeHeldOrderId);
      setActiveHeldOrderId(null);
      refreshHeldOrders();
    }

    setProcessing(false);

    // Build the printable receipt from finalized cart with registered business name
    const invoiceNo = professionalReceiptNo;
    setReceipt({
      invoiceNo,
      date: new Date(),
      businessName: active.business_name,
      businessAddress: posConfig.businessAddress || active.business_address || "",
      businessPhone: posConfig.businessPhone || "",
      logoUrl: posConfig.logoUrl || null,
      receiptHeader: posConfig.receiptHeader?.trim() || active.business_name,
      receiptSubheader: posConfig.receiptSubheader || "Official Store Receipt & Fiscal Log",
      receiptFooter: posConfig.receiptFooter || "Thank you for choosing us! Returns accepted within 14 days.",
      cashierName: cashierName || "Cashier",
      customerName: customerName.trim() || undefined,
      customerPhone: fullCustomerPhone,
      patientNote: customerNote.trim() || undefined,
      showLogoOnReceipt: posConfig.showLogoOnReceipt !== false,
      showTaxBreakdown: posConfig.showTaxBreakdown !== false && isTaxEnabled && effectiveTaxRate > 0,
      showCashierName: posConfig.showCashierName !== false,
      showBarcodeOnReceipt: posConfig.showBarcodeOnReceipt !== false,
      autoPrintReceipt: Boolean(posConfig.autoPrintReceipt),
      receiptFont: posConfig.receiptFont || "poppins",
      lines: cart.map((l) => ({
        name: l.fractionOfPack !== 1 ? `${l.name} (${l.displayUnitLabel})` : l.name,
        qty: l.qty,
        unit: l.unit,
        total: getLineTotal(l),
      })),
      subtotal,
      discount: totalDiscount,
      taxRate: effectiveTaxRate,
      tax: gst,
      secondaryTax: secondaryGst,
      secondaryTaxRate,
      secondaryTaxLabel: posConfig.secondaryTaxLabel || "Secondary Tax",
      taxLabel: posConfig.taxLabel || "Tax",
      taxPricingMode,
      taxRegistrationNumber: posConfig.taxRegistrationNumber || "",
      total: grandTotal,
      payMethod: finalPayMethodName,
      cashGiven: tenderAmount,
      changeDue,
      symbol,
    });
    setReceiptOpen(true);

    toast({
      title: "Transaction complete 🧾",
      description: `${cart.length} item(s) · ${fmt(grandTotal)} via ${finalPayMethodName}${isCashLike ? ` · change ${fmt(changeDue)}` : ""}`,
    });
    checkoutAttemptRef.current = null;
    clearCart();
    load();
    } finally {
      checkoutLockRef.current = false;
      setProcessing(false);
    }
  };

  const handleHoldCart = async () => {
    if (!active?.id || cart.length === 0) return;
    try {
      const heldData = {
        business_id: active.id,
        owner_user_id: active.owner_user_id,
        customer_name: customerName.trim() || null,
        customer_phone: fullCustomerPhone || null,
        customer_note: customerNote.trim() || null,
        cart_data: cart,
        total_amount: grandTotal,
        item_count: cart.reduce((sum, item) => sum + item.qty, 0),
      };
      await saveHeldOrder(heldData);
      await saveSyncedHeldOrder(active.id, heldData);

      toast({
        title: "Order placed on hold",
        description: `Saved ${cart.length} item(s) to Held Orders. You can resume anytime.`,
      });

      clearCart();
      setActiveHeldOrderId(null);
      refreshHeldOrders();
    } catch {
      toast({
        title: "Failed to hold order",
        description: "Please try again.",
        variant: "destructive",
      });
    }
  };

  const handleResumeHeldOrder = (order: HeldOrderRecord) => {
    if (cart.length > 0) {
      if (!window.confirm("Resuming this order will replace your current cart. Continue?")) {
        return;
      }
    }

    setCart(order.cart_data || []);
    if (order.customer_name) setCustomerName(order.customer_name);
    if (order.customer_phone) setCustomerPhone(order.customer_phone);
    if (order.customer_note) setCustomerNote(order.customer_note);
    setActiveHeldOrderId(order.id);
    setHeldOrdersModalOpen(false);

    toast({
      title: "Held order resumed",
      description: `Loaded ${order.item_count || order.cart_data?.length || 0} item(s) back into cart.`,
    });
  };

  const handleDeleteHeldOrder = async (orderId: string) => {
    if (!active?.id) return;
    await deleteHeldOrder(orderId, active.id);
    if (activeHeldOrderId === orderId) {
      setActiveHeldOrderId(null);
    }
    refreshHeldOrders();
    toast({
      title: "Held order removed",
      description: "Order has been removed from the queue.",
    });
  };

  return (
    <UserPanelGate pageTitle="POS Terminal" module="pos">
      <div className="flex flex-col xl:flex-row items-start gap-4 sm:gap-6 min-w-0 pb-16">
        {/* Product selection */}
        <div className="flex-1 min-w-0 w-full flex flex-col">
          {/* Offline-First POS Connectivity & Sync Status Banner */}
          <div
            data-testid="pos-connectivity-banner"
            className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-2xl border mb-2.5 text-xs ${
              offlineSummary.indicator === "online"
                ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300"
                : offlineSummary.indicator === "syncing"
                  ? "bg-sky-500/10 border-sky-500/30 text-sky-700 dark:text-sky-300"
                  : offlineSummary.indicator === "offline"
                    ? "bg-amber-500/12 border-amber-500/30 text-amber-800 dark:text-amber-200"
                    : "bg-rose-500/12 border-rose-500/30 text-rose-700 dark:text-rose-300"
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {offlineSummary.indicator === "online" ? (
                <Wifi className="h-3.5 w-3.5 shrink-0" />
              ) : offlineSummary.indicator === "syncing" ? (
                <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" />
              ) : offlineSummary.indicator === "needs_reauth" ? (
                <Lock className="h-3.5 w-3.5 shrink-0" />
              ) : offlineSummary.indicator === "sync_failed" ? (
                <CloudOff className="h-3.5 w-3.5 shrink-0" />
              ) : (
                <WifiOff className="h-3.5 w-3.5 shrink-0" />
              )}
              <span className="font-bold">
                {offlineSummary.indicator === "online"
                  ? "Online"
                  : offlineSummary.indicator === "syncing"
                    ? "Syncing"
                    : offlineSummary.indicator === "needs_reauth"
                      ? "Sign In Required to Resume Sync"
                      : offlineSummary.indicator === "sync_failed"
                        ? "Sync Failed"
                        : "Offline Mode · Cash Sales Active"}
              </span>
              {(offlineSummary.pendingCount > 0 || offlineSummary.failedCount > 0 || offlineSummary.conflictCount > 0) && (
                <span className="px-2 py-0.5 rounded-full bg-background/80 border border-current/20 text-[10px] font-bold">
                  {offlineSummary.pendingCount + offlineSummary.failedCount + offlineSummary.needsReauthCount} pending
                  {offlineSummary.conflictCount > 0 ? ` · ${offlineSummary.conflictCount} rejected` : ""}
                </span>
              )}
              {offlineSummary.unresolvedStockConflictsCount > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-800 dark:text-amber-200 border border-amber-500/30 text-[10px] font-bold">
                  {offlineSummary.unresolvedStockConflictsCount} stock conflict
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {(offlineSummary.pendingCount > 0 || offlineSummary.failedCount > 0) && offlineSummary.isOnline && (
                <button
                  type="button"
                  onClick={() => void triggerOfflineSyncNow()}
                  className="px-2.5 py-1 rounded-xl bg-background/85 hover:bg-background border border-current/25 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition"
                >
                  <RefreshCw className="h-3 w-3" /> Sync Now
                </button>
              )}
              <button
                type="button"
                data-testid="pos-open-sync-queue"
                onClick={() => setOfflineSyncModalOpen(true)}
                className="px-2.5 py-1 rounded-xl bg-background/85 hover:bg-background border border-current/25 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition"
              >
                Queue{offlineTransactions.length > 0 ? ` (${offlineTransactions.length})` : ""}
              </button>
            </div>
          </div>

          {/* Search / Scan / Image bar */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 glass-card card-glow-sky p-2 mb-3 sm:mb-4 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={handleScanEnter}
                placeholder={scanMode ? "Scan or type barcode / SKU, then Enter..." : "Search product name, SKU, UOM or category..."}
                className="w-full h-10 pl-10 pr-3 bg-transparent text-xs sm:text-sm focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setScanMode((v) => !v)}
                className={`h-9 sm:h-10 px-3 sm:px-3.5 rounded-xl text-xs font-bold tracking-wider inline-flex items-center justify-center gap-1.5 transition-all shrink-0 cursor-pointer ${
                  scanMode ? "cta-btn bg-sky-500 text-white border-0 shadow-xs" : "cta-btn-outline bg-muted/60 text-foreground border border-border/60"
                }`}
              >
                <ScanLine className="h-3.5 w-3.5" /> SCAN
              </button>
              <button
                type="button"
                onClick={() => navigate("/dashboard/returns")}
                className="cta-btn-outline h-9 sm:h-10 px-3 sm:px-3.5 rounded-xl text-xs font-bold tracking-wider inline-flex items-center justify-center gap-1.5 bg-muted/60 text-foreground border border-border/60 transition-all shrink-0 cursor-pointer"
                title="Process Customer Returns & Refunds"
              >
                <RotateCcw className="h-3.5 w-3.5" /> RETURNS
              </button>
            </div>
          </div>

          {/* Barcode Testing / Hardware Scanner Assist */}
          {scanMode && (
            <div className="premium-card card-glow-sky bg-sky-500/10 border-sky-500/25 p-3 mb-4 text-xs">
              <div className="flex items-center justify-between gap-2 flex-wrap mb-2">
                <div className="flex items-center gap-2">
                  <Barcode className="h-4 w-4 text-sky-500 shrink-0" />
                  <span className="font-bold text-sky-700 dark:text-sky-300">
                    Live Barcode Scanner Mode Active
                  </span>
                </div>
                <span className="text-[10px] text-muted-foreground font-mono">
                  Type barcode + Enter &bull; Or click any code below to simulate instant scan
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[10px] font-bold text-muted-foreground uppercase shrink-0">Click to test scan:</span>
                {products.filter((p) => (p.barcode || p.internal_sku) && p.stock_units > 0).slice(0, 5).map((p) => {
                  const code = p.barcode || p.internal_sku || "";
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => handleSimulateScan(code)}
                      className="px-2 py-0.5 rounded-lg bg-card border border-border text-[11px] font-mono hover:border-sky-400 hover:text-sky-500 transition shadow-2xs flex items-center gap-1"
                      title={`Click to simulate scanning ${p.name}`}
                    >
                      <Zap className="h-2.5 w-2.5 text-sky-500" />
                      <span>{code}</span>
                      <span className="text-muted-foreground text-[10px]">({p.name.slice(0, 10)})</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Grid */}
          <div className="flex-1 xl:overflow-y-auto pr-1 min-w-0">
            {bizLoading || loading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 2xl:grid-cols-4 gap-3 sm:gap-4 min-w-0">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="p-4 rounded-2xl bg-card border border-border space-y-3">
                    <Skeleton className="h-28 w-full rounded-xl" />
                    <Skeleton className="h-4 w-3/4" />
                    <Skeleton className="h-3 w-1/2" />
                    <div className="flex justify-between items-center pt-2">
                      <Skeleton className="h-5 w-16" />
                      <Skeleton className="h-8 w-14 rounded-lg" />
                    </div>
                  </div>
                ))}
              </div>
            ) : !active ? (
              <div className="premium-card card-glow-sky p-8 sm:p-12 text-center">
                <Package className="h-8 w-8 mx-auto text-sky-500 mb-3" />
                <p className="font-bold">No business selected</p>
                <p className="text-sm text-muted-foreground mt-1">Create or select a business to start selling.</p>
                <Button onClick={() => navigate("/dashboard/businesses")} className="cta-btn mt-4 bg-gradient-to-r from-sky-500 to-blue-600 text-white border-0">Go to Businesses</Button>
              </div>
            ) : filtered.length === 0 ? (
              <div className="bg-card border border-border rounded-2xl p-8 sm:p-12 text-center">
                <Package className="h-8 w-8 mx-auto text-muted-foreground mb-3" />
                <p className="font-bold">{search ? "No matching products" : "No products yet"}</p>
                <p className="text-sm text-muted-foreground mt-1">{search ? "Try a different search." : "Add products in Inventory to sell them here."}</p>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 2xl:grid-cols-4 gap-3 sm:gap-4 min-w-0">
                  {visiblePosProducts.map((p) => {
                  const stockInfo = computeProductStock(p.stock_units, p.name, p.description, p.uom, p.units_per_uom, p.base_unit);
                  const isMadeOnOrder = Boolean(stockInfo.isMadeOnOrder);
                  const vConfig = variationsMap[p.id] || getProductVariations(p);
                  const hasVariants = Boolean(vConfig?.variants && vConfig.variants.length > 0);
                  const isVariable = Boolean(
                    hasVariants ||
                    vConfig?.product_type === "variable" ||
                    vConfig?.product_type === "measured" ||
                    vConfig?.product_type === "addons" ||
                    (p.description && (p.description.includes("[VARIATION") || p.description.includes("[VARIABLE]")))
                  );
                  const out = !isMadeOnOrder && !isVariable && stockInfo.totalSubUnits <= 0;
                  const low = !out && !isMadeOnOrder && !isVariable && stockInfo.listingStock <= p.min_stock_alert;
                  const parsed = parseProductUOM(p.name, p.description || "", p.uom, p.units_per_uom, p.base_unit);
                  const hasSubUnits = parsed.packSize > 1 || parsed.isBulkWeight || parsed.isLiquidVolume || parsed.isPharmaPack;
                  const subUnitPrice = parsed.packSize > 1 ? unitPrice(p) / parsed.packSize : null;

                  const variantPrices = hasVariants
                    ? (vConfig.variants.map((v: any) => Number(v.retail_price) || 0).filter((pr: number) => pr > 0) || [])
                    : [];
                  const minVariantPrice = variantPrices.length > 0 ? Math.min(...variantPrices) : unitPrice(p);
                  const maxVariantPrice = variantPrices.length > 0 ? Math.max(...variantPrices) : unitPrice(p);
                  const hasPriceRange = hasVariants && minVariantPrice !== maxVariantPrice;

                  return (
                    <div
                      key={p.id}
                      onClick={() => addToCart(p)}
                      className={`text-left premium-card card-glow-sky p-4 cursor-pointer flex flex-col justify-between min-w-0 overflow-hidden relative group ${
                        out ? "opacity-60 pointer-events-none" : ""
                      }`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2 mb-3">
                          <div className="h-9 w-9 rounded-xl bg-sky-400/15 text-sky-500 flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110">
                            {parsed.isLiquidVolume ? (
                              <Droplets className="h-4 w-4 sm:h-5 sm:w-5" />
                            ) : parsed.isPharmaPack ? (
                              <Pill className="h-4 w-4 sm:h-5 sm:w-5" />
                            ) : parsed.isBulkWeight ? (
                              <Scale className="h-4 w-4 sm:h-5 sm:w-5" />
                            ) : (
                              <Package className="h-4 w-4 sm:h-5 sm:w-5" />
                            )}
                          </div>

                          {/* UOM & Stock Badges */}
                          <div className="flex items-center gap-1.5 flex-wrap justify-end">
                            {hasVariants ? (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-purple-500/15 text-purple-600 dark:text-purple-400 border border-purple-500/30 uppercase flex items-center gap-1">
                                <Layers className="w-3 h-3" />
                                {vConfig.variants.length} Varieties
                              </span>
                            ) : vConfig && (vConfig.product_type === "measured" || vConfig.product_type === "addons") ? (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-purple-500/15 text-purple-600 dark:text-purple-400 border border-purple-500/30 uppercase">
                                {vConfig.product_type === "measured" ? "Scale / Wt" : "Options"}
                              </span>
                            ) : null}
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-muted text-foreground border border-border uppercase">
                              {parsed.packSize > 1 ? `${parsed.packSize} ${parsed.subUnitName}s/${parsed.uomLabel}` : parsed.uomLabel}
                            </span>
                            {isMadeOnOrder ? (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25 shrink-0">
                                🍳 MADE ON ORDER
                              </span>
                            ) : (
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md shrink-0 ${
                                out ? "bg-rose-500/15 text-rose-500" : low ? "bg-amber-500/15 text-amber-500" : "bg-emerald-500/15 text-emerald-500"
                              }`}>
                                {out
                                  ? "OUT OF STOCK"
                                  : stockInfo.displayText}
                              </span>
                            )}
                          </div>
                        </div>

                        <p className="font-bold text-sm leading-tight text-foreground line-clamp-2">{p.name}</p>
                        <p className="text-[10px] font-bold tracking-wider text-muted-foreground mt-1 uppercase truncate">
                          {catName(p.category_id)} · {p.internal_sku || p.barcode || "—"}
                        </p>
                      </div>

                      <div className="mt-4 pt-2.5 border-t border-border/60">
                        <div className="flex items-end justify-between gap-2">
                          <div>
                            <p className="text-lg sm:text-xl font-extrabold text-sky-500 leading-none">
                              {hasPriceRange ? `${fmt(minVariantPrice)} – ${fmt(maxVariantPrice)}` : fmt(unitPrice(p))}
                            </p>
                            {subUnitPrice !== null && !hasPriceRange && (
                              <p className="text-[10px] font-semibold text-muted-foreground mt-1">
                                ~{fmt(subUnitPrice)} / {parsed.subUnitName}
                              </p>
                            )}
                          </div>

                          {/* Quick Action Button */}
                          {hasVariants || isVariable ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                addToCart(p);
                              }}
                              className="cta-btn-outline h-8 px-2.5 rounded-xl bg-purple-500/10 hover:bg-purple-500 hover:text-white text-purple-600 dark:text-purple-400 text-[10px] font-bold tracking-wide border border-purple-500/25 flex items-center gap-1.5 shrink-0 z-10 shadow-2xs group/btn cursor-pointer"
                              title="Choose variety (Size, Flavor, etc.)"
                            >
                              <Layers className="w-3 h-3 text-purple-500 group-hover/btn:text-white transition-colors" />
                              <span>Select Variety</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => openUOMCalculatorForProduct(p, e)}
                              className="cta-btn-outline h-8 px-2.5 rounded-xl bg-sky-500/10 hover:bg-sky-500 hover:text-white text-sky-600 dark:text-sky-400 text-[10px] font-bold tracking-wide border border-sky-500/25 flex items-center gap-1.5 shrink-0 z-10 shadow-2xs group/btn cursor-pointer"
                              title="Calculate fractional dose or sub-unit (e.g. 1 Tablet, Strip, 0.5kg, 250ml)"
                            >
                              <Sparkles className="w-3 h-3 text-sky-500 group-hover/btn:text-white transition-colors" />
                              <span>Smart UOM</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
                </div>
                {filtered.length > posVisibleCount && (
                  <div className="flex flex-wrap items-center justify-between gap-2 mt-4 p-3 rounded-2xl bg-card border border-border text-xs">
                    <span className="text-muted-foreground font-medium">
                      Showing {visiblePosProducts.length} of {filtered.length} products
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setPosVisibleCount((prev) => prev + 48)}
                        className="h-8 text-xs font-bold rounded-xl"
                      >
                        Load More (+{Math.min(48, filtered.length - posVisibleCount)})
                      </Button>
                      {filtered.length <= 240 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => setPosVisibleCount(filtered.length)}
                          className="h-8 text-xs font-semibold rounded-xl"
                        >
                          Show All ({filtered.length})
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Cart panel */}
        <div className="w-full xl:w-[400px] 2xl:w-[440px] flex-shrink-0 bg-card border border-border rounded-2xl card-glow-indigo flex flex-col overflow-hidden shadow-xl min-w-0 xl:sticky xl:top-4 h-auto xl:h-[calc(100vh-5.5rem)] xl:max-h-[calc(100dvh-5rem)] mb-16 xl:mb-0">
          {/* Header */}
          <div className="flex items-center justify-between p-3.5 border-b border-border flex-shrink-0 bg-card">
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-xl bg-sky-500 text-white flex items-center justify-center shadow-xs">
                <ShoppingCart className="h-5 w-5" />
              </div>
              <div>
                <p className="font-extrabold text-sm leading-tight text-foreground">Order Cart</p>
                <p className="text-[10px] font-bold tracking-widest text-muted-foreground">REGISTER TERMINAL #01</p>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {/* Held Orders Queue Button */}
              <button
                type="button"
                id="pos-held-orders-queue-btn"
                onClick={() => setHeldOrdersModalOpen(true)}
                className="relative h-8 px-2.5 rounded-xl border border-border/80 bg-muted/30 hover:bg-muted/70 text-xs font-bold flex items-center gap-1.5 text-foreground transition cursor-pointer"
                title="View Held Orders Queue"
              >
                <Clock className="h-3.5 w-3.5 text-amber-500" />
                <span className="hidden sm:inline">Held</span>
                {heldOrders.length > 0 && (
                  <span className="h-4 min-w-4 px-1 rounded-full bg-amber-500 text-white text-[9px] font-extrabold flex items-center justify-center">
                    {heldOrders.length}
                  </span>
                )}
              </button>

              {/* Hold Current Cart Button */}
              <button
                type="button"
                id="pos-hold-cart-btn"
                disabled={cart.length === 0}
                onClick={handleHoldCart}
                className="h-8 px-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 text-amber-700 dark:text-amber-300 text-xs font-bold flex items-center gap-1.5 disabled:opacity-40 transition cursor-pointer"
                title="Hold current cart & customer"
              >
                <PauseCircle className="h-3.5 w-3.5" />
                <span>Hold</span>
              </button>

              {/* Clear Cart */}
              <button
                onClick={clearCart}
                disabled={cart.length === 0}
                className="h-8 w-8 rounded-xl hover:bg-muted flex items-center justify-center text-muted-foreground hover:text-rose-500 disabled:opacity-40 transition cursor-pointer"
                title="Clear Cart & Reset Customer"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Resumed Order Banner */}
          {activeHeldOrderId && (
            <div className="px-3 py-1.5 bg-amber-500/15 border-b border-amber-500/25 flex items-center justify-between text-xs">
              <div className="flex items-center gap-1.5 text-amber-800 dark:text-amber-200 font-bold">
                <Clock className="h-3.5 w-3.5 text-amber-500 animate-pulse" />
                <span>Resumed Held Order (Auto-clears on sale)</span>
              </div>
              <button
                type="button"
                onClick={() => setActiveHeldOrderId(null)}
                className="text-[10px] text-muted-foreground hover:text-foreground underline cursor-pointer"
              >
                Detach
              </button>
            </div>
          )}

          {/* Customer / Buyer Account Quick Details Header */}
          <div className={`p-3 border-b border-border flex-shrink-0 ${selectedBuyer ? "bg-emerald-500/5" : "bg-muted/20"}`}>
            {selectedBuyer ? (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="h-7 w-7 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                      <ShieldCheck className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="text-xs font-bold truncate text-foreground">{selectedBuyer.customerName}</p>
                        <span className="px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 font-mono text-[9px] font-extrabold">
                          {selectedBuyer.buyerId}
                        </span>
                      </div>
                      <p className="text-[10px] text-muted-foreground font-mono truncate">
                        {selectedBuyer.customerPhone ? `Tel: ${selectedBuyer.customerPhone}` : "No phone registered"}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setBuyerModalRequiredFor(null);
                        setBuyerModalOpen(true);
                      }}
                      className="text-[11px] font-bold text-sky-600 dark:text-sky-400 hover:underline px-1.5 py-0.5 rounded hover:bg-sky-500/10 transition cursor-pointer"
                    >
                      Change
                    </button>
                    <span className="text-muted-foreground text-[10px]">&bull;</span>
                    <button
                      type="button"
                      onClick={handleClearBuyerAccount}
                      className="text-[11px] font-bold text-rose-500 hover:underline px-1.5 py-0.5 rounded hover:bg-rose-500/10 transition cursor-pointer"
                    >
                      Detach
                    </button>
                  </div>
                </div>

                {/* Separate Balances Badges: Available Deposit vs Outstanding Udhar */}
                <div className="grid grid-cols-2 gap-2 pt-1 border-t border-border/60">
                  <div className="p-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-between">
                    <span className="text-[9px] font-bold text-emerald-800 dark:text-emerald-200 uppercase">Available Deposit</span>
                    <span className="text-xs font-extrabold text-emerald-600 dark:text-emerald-400 font-mono">
                      {fmt(selectedBuyer.availableDeposit)}
                    </span>
                  </div>
                  <div className="p-1.5 rounded-lg bg-amber-500/10 border border-amber-500/20 flex items-center justify-between">
                    <span className="text-[9px] font-bold text-amber-800 dark:text-amber-200 uppercase">Current Udhar</span>
                    <span className="text-xs font-extrabold text-amber-600 dark:text-amber-400 font-mono">
                      {fmt(selectedBuyer.outstandingUdhar)}
                    </span>
                  </div>
                </div>
              </div>
            ) : (
              <div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="h-7 w-7 rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                      <User className="h-3.5 w-3.5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate text-foreground">
                        {customerName ? customerName : "Walk-in Customer"}
                      </p>
                      <p className="text-[10px] text-muted-foreground font-mono truncate">
                        {fullCustomerPhone ? `Tel: ${fullCustomerPhone}` : "No phone number added"}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setBuyerModalRequiredFor(null);
                        setBuyerModalOpen(true);
                      }}
                      className="text-[10px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20 px-2 py-1 rounded-md transition cursor-pointer flex items-center gap-1 border border-emerald-500/25"
                      title="Link confirmed Buyer ID or registered phone for Store Credit / Udhar"
                    >
                      <ShieldCheck className="w-3 h-3" />
                      <span>Link Buyer</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCustomerForm((v) => !v)}
                      className="text-[11px] font-bold text-sky-600 dark:text-sky-400 hover:underline px-2 py-1 rounded-md hover:bg-sky-500/10 transition cursor-pointer"
                    >
                      {showCustomerForm ? "Done" : customerName || customerPhone ? "Edit" : "+ Rx"}
                    </button>
                  </div>
                </div>

                {showCustomerForm && (
                  <div className="mt-2.5 pt-2.5 border-t border-border/60 space-y-2 text-xs">
                    <div>
                      <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                        Buyer / Patient Name
                      </label>
                      <input
                        type="text"
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder="e.g. Alex Morgan / Sarah Jenkins"
                        className="w-full h-8 px-2.5 rounded-lg bg-background border border-border text-xs focus:outline-none focus:ring-1 focus:ring-sky-500"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[10px] font-bold text-muted-foreground uppercase">
                            Phone / WhatsApp
                          </label>
                          <span className="text-[9px] text-sky-600 dark:text-sky-400 font-semibold">
                            {detectedCountry.flag} {detectedCountry.name}
                          </span>
                        </div>
                        <div className="flex gap-1.5">
                          <select
                            value={customerPhoneCode || detectedCountry.phoneCode}
                            onChange={(e) => setCustomerPhoneCode(e.target.value)}
                            className="h-8 px-1.5 rounded-lg bg-background border border-border text-[11px] font-mono focus:outline-none focus:ring-1 focus:ring-sky-500 shrink-0 w-[94px] cursor-pointer"
                          >
                            {COUNTRIES.map((c) => (
                              <option key={c.code} value={c.phoneCode}>
                                {c.flag} {c.phoneCode}
                              </option>
                            ))}
                          </select>
                          <input
                            type="tel"
                            value={customerPhone}
                            onChange={(e) => setCustomerPhone(e.target.value)}
                            placeholder="Phone number"
                            className="w-full h-8 px-2.5 rounded-lg bg-background border border-border text-xs font-mono focus:outline-none focus:ring-1 focus:ring-sky-500"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-muted-foreground uppercase block mb-1">
                          Rx / Doctor Note
                        </label>
                        <input
                          type="text"
                          value={customerNote}
                          onChange={(e) => setCustomerNote(e.target.value)}
                          placeholder="e.g. Dr. Roberts / Rx #8402"
                          className="w-full h-8 px-2.5 rounded-lg bg-background border border-border text-xs focus:outline-none focus:ring-1 focus:ring-sky-500"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Items scrollable list */}
          <div className="flex-1 overflow-y-auto min-h-[140px] max-h-[300px] xl:max-h-none">
            {cart.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center py-10 text-muted-foreground/60">
                <ShoppingCart className="h-12 w-12 mb-2" strokeWidth={1.2} />
                <p className="text-xs font-bold tracking-widest uppercase">Cart is Empty</p>
                <p className="text-[11px] text-muted-foreground mt-1">Select items from catalog to start sale</p>
              </div>
            ) : (
              <ul className="p-3 space-y-2">
                {cart.map((l) => {
                  const gross = getLineGross(l);
                  const lineDisc = getLineDiscount(l);
                  const lineTotal = getLineTotal(l);
                  const hasLineDisc = lineDisc > 0;

                  return (
                    <li key={l.lineId} className="flex flex-col gap-2 rounded-xl border border-border p-2.5 bg-card hover:border-sky-500/30 transition">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold truncate leading-tight text-foreground">{l.name}</p>
                          <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                            <button
                              type="button"
                              onClick={() => openUOMCalculatorForCartLine(l)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-sky-500/10 hover:bg-sky-500/20 text-sky-600 dark:text-sky-400 text-[10px] font-bold border border-sky-500/20 transition cursor-pointer"
                              title="Edit sub-unit or dose"
                            >
                              <Sparkles className="w-2.5 h-2.5" />
                              <span>{l.displayUnitLabel}</span>
                            </button>
                            <span className="text-[11px] text-muted-foreground">
                              {fmt(l.unit)} each
                            </span>
                          </div>
                        </div>
                        <button
                          onClick={() => removeLine(l.lineId)}
                          className="h-6 w-6 rounded-md hover:bg-muted flex items-center justify-center text-muted-foreground hover:text-rose-500 shrink-0 cursor-pointer"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {/* Quantity & Item Discount Controls */}
                      <div className="flex items-center justify-between pt-1.5 border-t border-border/50 gap-2">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => changeQty(l.lineId, -1)}
                            aria-label={`Decrease quantity for ${l.name}`}
                            className="h-6 w-6 rounded-md bg-muted hover:bg-muted/70 flex items-center justify-center cursor-pointer"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <input
                            type="number"
                            min={isMeasuredLine(l) ? "0.01" : "1"}
                            step={isMeasuredLine(l) ? "any" : "1"}
                            inputMode={isMeasuredLine(l) ? "decimal" : "numeric"}
                            aria-label={`Quantity for ${l.name}`}
                            data-testid={`pos-qty-input-${l.lineId}`}
                            value={qtyDrafts[l.lineId] ?? String(l.qty)}
                            onChange={(e) => {
                              const val = e.target.value;
                              setQtyDrafts((prev) => ({ ...prev, [l.lineId]: val }));
                            }}
                            onFocus={(e) => e.currentTarget.select()}
                            onBlur={() => {
                              if (qtyDrafts[l.lineId] !== undefined) {
                                setLineQty(l.lineId, qtyDrafts[l.lineId]);
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                setLineQty(l.lineId, qtyDrafts[l.lineId] ?? String(l.qty));
                                e.currentTarget.blur();
                              } else if (e.key === "Escape") {
                                e.preventDefault();
                                clearQtyDraft(l.lineId);
                                e.currentTarget.blur();
                              }
                            }}
                            className="w-12 h-6 text-center text-sm font-bold bg-muted/40 border border-border rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500/40 px-1 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          />
                          <button
                            type="button"
                            onClick={() => changeQty(l.lineId, 1)}
                            aria-label={`Increase quantity for ${l.name}`}
                            className="h-6 w-6 rounded-md bg-muted hover:bg-muted/70 flex items-center justify-center cursor-pointer"
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>

                        {/* Item-level discount button / input */}
                        <div className="flex items-center gap-1.5 ml-auto">
                          {l.isEditingDiscount ? (
                            <div className="flex items-center gap-1 bg-muted/60 p-1 rounded-lg border border-border">
                              <input
                                type="number"
                                min="0"
                                max={l.discountType === "fixed" ? gross : 100}
                                autoFocus
                                defaultValue={l.discountType === "fixed" ? l.discountAmount || 0 : l.discountPct || 0}
                                onBlur={(e) => {
                                  const val = parseFloat(e.target.value) || 0;
                                  setLineDiscount(l.lineId, val, l.discountType || "pct");
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    const val = parseFloat((e.target as HTMLInputElement).value) || 0;
                                    setLineDiscount(l.lineId, val, l.discountType || "pct");
                                  }
                                }}
                                className="w-14 h-6 px-1 text-center bg-background border border-border rounded text-xs font-bold"
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  const nextType = l.discountType === "fixed" ? "pct" : "fixed";
                                  setLineDiscount(l.lineId, l.discountType === "fixed" ? (l.discountPct || 0) : (l.discountAmount || 0), nextType);
                                }}
                                className="px-1.5 h-6 text-[10px] font-bold rounded bg-muted hover:bg-muted/80"
                                title={`Toggle % or ${symbol}`}
                              >
                                {l.discountType === "fixed" ? symbol : "%"}
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleLineDiscountEdit(l.lineId)}
                                className="px-1.5 h-6 text-[10px] font-bold text-sky-500 hover:text-sky-600 cursor-pointer"
                              >
                                Done
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => toggleLineDiscountEdit(l.lineId)}
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold transition cursor-pointer ${
                                hasLineDisc
                                  ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30"
                                  : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                              }`}
                              title="Add item discount"
                            >
                              <Tag className="w-2.5 h-2.5" />
                              <span>{hasLineDisc ? `-${fmt(lineDisc)}` : "Item Disc"}</span>
                            </button>
                          )}

                          <div className="text-right pl-1 min-w-[60px]">
                            {hasLineDisc && (
                              <span className="line-through text-[10px] text-muted-foreground block -mb-0.5">
                                {fmt(gross)}
                              </span>
                            )}
                            <p className="text-sm font-bold text-sky-500">{fmt(lineTotal)}</p>
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Financial summary + payment (Scrollable container so CTA button is never overlapped or pushed off) */}
          <div className="border-t border-border p-3.5 space-y-2.5 xl:overflow-y-auto xl:max-h-[46vh] shrink min-h-0 bg-card z-20 mt-auto">
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Subtotal ({cart.length} items)</span>
              <span className="font-bold">{fmt(grossSubtotal)}</span>
            </div>
            {totalDiscount > 0 && (
              <div className="flex items-center justify-between text-xs text-emerald-600 dark:text-emerald-400">
                <span className="font-medium">Total Discount {itemDiscountsTotal > 0 && cartDiscountValue > 0 ? "(Items + Order)" : itemDiscountsTotal > 0 ? "(Items)" : `(${discountPct}%)`}</span>
                <span className="font-bold">−{fmt(totalDiscount)}</span>
              </div>
            )}
            {isTaxEnabled && effectiveTaxRate > 0 && (
              <div className="flex items-center justify-between text-xs py-0.5">
                <span className="text-muted-foreground font-medium">{posConfig.taxLabel || "Tax"} ({effectiveTaxRate}%)</span>
                <span className="font-bold">
                  {isTaxInclusive ? "(incl. " : "+"}{fmt(gst)}{isTaxInclusive ? ")" : ""}
                </span>
              </div>
            )}
            {showTaxBreakdown && isTaxEnabled && enableSecondaryTax && secondaryTaxRate > 0 && (
              <div className="flex items-center justify-between text-xs">
                <span className="text-muted-foreground">
                  {isTaxInclusive ? "Includes " : ""}{posConfig.secondaryTaxLabel || "Surcharge"} ({secondaryTaxRate}%)
                </span>
                <span className="font-bold">{isTaxInclusive ? "" : "+"}{fmt(secondaryGst)}</span>
              </div>
            )}
            <div className="flex items-center justify-between text-xs">
              <span className="text-muted-foreground">Discount %</span>
              <input
                type="number"
                min="0"
                max="100"
                value={discountPct}
                onChange={(e) => setDiscountPct(e.target.value)}
                className="w-16 h-7 px-2 text-right bg-muted/50 border border-border rounded-lg text-xs font-bold focus:outline-none focus:ring-1 focus:ring-sky-500"
              />
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-border">
              <span className="text-sm font-extrabold text-foreground">Grand Total</span>
              <span className="text-xl font-black text-sky-500">{fmt(grandTotal)}</span>
            </div>

            {/* Payment Methods & Split Pay */}
            <div className="space-y-2 pt-0.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold tracking-wider text-muted-foreground uppercase">
                  Payment Method
                </span>
                <button
                  type="button"
                  onClick={() => setIsSplitPayment(!isSplitPayment)}
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full transition cursor-pointer flex items-center gap-1 ${
                    isSplitPayment
                      ? "bg-sky-500 text-white shadow-xs"
                      : "bg-muted text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <ArrowRightLeft className="w-3 h-3" />
                  Split Pay
                </button>
              </div>

              {!isSplitPayment ? (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {paymentMethods
                      .filter((pm) => pm.id !== "credit" && pm.type !== "credit")
                      .map((pm) => {
                        const isOnlineOnlyMethod = offlineSummary.isOffline && pm.type !== "cash";
                        return (
                          <button
                            key={pm.id}
                            type="button"
                            onClick={() => setPayMethod(pm.id)}
                            title={isOnlineOnlyMethod ? `${pm.name} requires online verification` : pm.name}
                            className={`h-9 px-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition cursor-pointer truncate ${
                              payMethod === pm.id
                                ? "bg-foreground text-background shadow-xs"
                                : "bg-muted/60 text-muted-foreground hover:text-foreground"
                            } ${isOnlineOnlyMethod ? "opacity-60" : ""}`}
                          >
                            {pm.type === "cash" ? (
                              <Banknote className="h-3.5 w-3.5 shrink-0" />
                            ) : pm.type === "card" ? (
                              <CreditCard className="h-3.5 w-3.5 shrink-0" />
                            ) : pm.type === "wallet" || pm.type === "digital" ? (
                              <Smartphone className="h-3.5 w-3.5 shrink-0" />
                            ) : (
                              <Building2 className="h-3.5 w-3.5 shrink-0" />
                            )}
                            <span className="truncate">{pm.name}</span>
                            {isOnlineOnlyMethod && (
                              <span className="text-[8px] uppercase px-1 py-0.2 rounded bg-amber-500/20 text-amber-600 dark:text-amber-300 shrink-0">
                                Net
                              </span>
                            )}
                          </button>
                        );
                      })}
                  </div>

                  {/* Dedicated Store Credit / Udhar Balance Payment Options */}
                  <div className="grid grid-cols-2 gap-1.5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setPayMethod("credit_deposit");
                        if (!selectedBuyer) {
                          setBuyerModalRequiredFor("deposit");
                          setBuyerModalOpen(true);
                        }
                      }}
                      className={`h-9 px-2 rounded-xl text-xs font-bold inline-flex items-center justify-between gap-1 transition cursor-pointer border ${
                        payMethod === "credit_deposit"
                          ? "bg-emerald-600 text-white border-emerald-600 shadow-xs"
                          : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25 hover:bg-emerald-500/20"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 truncate">
                        <Wallet className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">Use Store Credit</span>
                      </div>
                      {selectedBuyer ? (
                        <span className="text-[10px] font-mono px-1 rounded bg-black/20 shrink-0">
                          {fmt(selectedBuyer.availableDeposit)}
                        </span>
                      ) : (
                        <span className="text-[9px] px-1 rounded bg-emerald-500/20 text-emerald-600 dark:text-emerald-300">
                          Link
                        </span>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setPayMethod("credit_udhar");
                        if (!selectedBuyer) {
                          setBuyerModalRequiredFor("udhar");
                          setBuyerModalOpen(true);
                        }
                      }}
                      className={`h-9 px-2 rounded-xl text-xs font-bold inline-flex items-center justify-between gap-1 transition cursor-pointer border ${
                        payMethod === "credit_udhar"
                          ? "bg-amber-600 text-white border-amber-600 shadow-xs"
                          : "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25 hover:bg-amber-500/20"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 truncate">
                        <FileText className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">Add to Udhar</span>
                      </div>
                      {selectedBuyer ? (
                        <span className="text-[10px] font-mono px-1 rounded bg-black/20 shrink-0">
                          {fmt(selectedBuyer.outstandingUdhar)}
                        </span>
                      ) : (
                        <span className="text-[9px] px-1 rounded bg-amber-500/20 text-amber-600 dark:text-amber-300">
                          Link
                        </span>
                      )}
                    </button>
                  </div>

                  {/* Feedback Banner for Store Credit Deposit */}
                  {payMethod === "credit_deposit" && (
                    <div className="pt-0.5">
                      {!selectedBuyer ? (
                        <div className="p-2 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-800 dark:text-amber-200 text-xs flex items-center justify-between">
                          <span className="text-[11px] font-medium">Link buyer to spend advance deposit</span>
                          <button
                            type="button"
                            onClick={() => {
                              setBuyerModalRequiredFor("deposit");
                              setBuyerModalOpen(true);
                            }}
                            className="font-bold underline text-amber-700 dark:text-amber-300 cursor-pointer"
                          >
                            Link Now
                          </button>
                        </div>
                      ) : selectedBuyer.availableDeposit < grandTotal ? (
                        <div className="p-2 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-700 dark:text-rose-300 text-xs space-y-1">
                          <div className="flex items-center justify-between font-bold text-[11px]">
                            <span>Insufficient Store Credit Deposit</span>
                            <span>{fmt(selectedBuyer.availableDeposit)} avail</span>
                          </div>
                          <p className="text-[10px] leading-tight">
                            Total is {fmt(grandTotal)}. Switch to Split Pay to spend {fmt(selectedBuyer.availableDeposit)} deposit + remainder via Cash, Card, or Udhar.
                          </p>
                        </div>
                      ) : (
                        <div className="p-2 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-800 dark:text-emerald-200 text-xs">
                          <div className="flex items-center justify-between font-bold text-[11px]">
                            <span>Deposit Coverage Verified</span>
                            <span className="font-mono">Balance After: {fmt(selectedBuyer.availableDeposit - grandTotal)}</span>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Feedback Banner for Add to Udhar */}
                  {payMethod === "credit_udhar" && (
                    <div className="pt-0.5">
                      {!selectedBuyer ? (
                        <div className="p-2 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-800 dark:text-amber-200 text-xs flex items-center justify-between">
                          <span className="text-[11px] font-medium">Link buyer to record Udhar debt</span>
                          <button
                            type="button"
                            onClick={() => {
                              setBuyerModalRequiredFor("udhar");
                              setBuyerModalOpen(true);
                            }}
                            className="font-bold underline text-amber-700 dark:text-amber-300 cursor-pointer"
                          >
                            Link Now
                          </button>
                        </div>
                      ) : selectedBuyer.outstandingUdhar + grandTotal > selectedBuyer.creditLimit ? (
                        <div className="p-2 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-700 dark:text-rose-300 text-xs space-y-1">
                          <div className="flex items-center justify-between font-bold text-[11px]">
                            <span>Credit Limit Exceeded</span>
                            <span>Limit: {fmt(selectedBuyer.creditLimit)}</span>
                          </div>
                          <p className="text-[10px] leading-tight">
                            Current Udhar is {fmt(selectedBuyer.outstandingUdhar)}. Adding {fmt(grandTotal)} would reach {fmt(selectedBuyer.outstandingUdhar + grandTotal)}.
                          </p>
                        </div>
                      ) : (
                        <div className="p-2 rounded-xl bg-amber-500/10 border border-amber-500/25 text-amber-800 dark:text-amber-200 text-xs">
                          <div className="flex items-center justify-between font-bold text-[11px]">
                            <span>Udhar Credit Approved</span>
                            <span className="font-mono">New Debt: {fmt(selectedBuyer.outstandingUdhar + grandTotal)}</span>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {isCashLike && (
                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center justify-between text-[10px] font-bold tracking-wider text-muted-foreground">
                        <span>CASH RECEIVED</span>
                        <span className={changeDue > 0 ? "text-emerald-500 font-extrabold" : ""}>
                          CHANGE: {fmt(changeDue)}
                        </span>
                      </div>
                      <input
                        type="number"
                        min="0"
                        value={cashGiven}
                        onChange={(e) => setCashGiven(e.target.value)}
                        placeholder="Enter cash received..."
                        className="w-full h-8 px-2.5 bg-muted/50 border border-border rounded-xl text-xs font-semibold focus:outline-none focus:ring-1 focus:ring-sky-500"
                      />

                      {/* 1-Click Partial Cash Allocation (e.g. Paid $75 on $100 -> Put remaining $25 on Udhar or Deposit) */}
                      {cashNum > 0 && cashNum < grandTotal && (
                        <div className="p-2.5 rounded-xl bg-sky-500/10 border border-sky-500/30 space-y-2 mt-1.5 animate-in fade-in">
                          <div className="flex items-center justify-between text-[11px] font-bold text-foreground">
                            <span>Partial Cash Tendered:</span>
                            <span className="text-amber-600 dark:text-amber-400 font-mono font-extrabold">
                              Remaining Balance: {fmt(grandTotal - cashNum)}
                            </span>
                          </div>
                          <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                            <span>Allocate remaining balance on checkout:</span>
                            {selectedBuyer && (
                              <span className="font-semibold text-foreground font-mono">{selectedBuyer.buyerId}</span>
                            )}
                          </div>
                          <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                setPartialCashOption("udhar");
                                if (!selectedBuyer) {
                                  setBuyerModalRequiredFor("udhar");
                                  setBuyerModalOpen(true);
                                }
                              }}
                              className={`h-9 px-2 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5 transition cursor-pointer border ${
                                partialCashOption === "udhar"
                                  ? "bg-amber-600 text-white border-amber-600 shadow-xs"
                                  : "bg-card text-foreground border-border hover:bg-muted"
                              }`}
                            >
                              <FileText className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">Add {fmt(grandTotal - cashNum)} to Udhar</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setPartialCashOption("deposit");
                                if (!selectedBuyer) {
                                  setBuyerModalRequiredFor("deposit");
                                  setBuyerModalOpen(true);
                                }
                              }}
                              className={`h-9 px-2 rounded-xl text-[11px] font-bold flex items-center justify-center gap-1.5 transition cursor-pointer border ${
                                partialCashOption === "deposit"
                                  ? "bg-emerald-600 text-white border-emerald-600 shadow-xs"
                                  : "bg-card text-foreground border-border hover:bg-muted"
                              }`}
                            >
                              <Wallet className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">Use {fmt(grandTotal - cashNum)} Deposit</span>
                            </button>
                          </div>
                          {!selectedBuyer && (
                            <div className="p-1.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[10px] text-amber-700 dark:text-amber-300 font-medium flex items-center justify-between">
                              <span>No buyer linked yet</span>
                              <button
                                type="button"
                                onClick={() => {
                                  setBuyerModalRequiredFor("udhar");
                                  setBuyerModalOpen(true);
                                }}
                                className="font-bold underline cursor-pointer"
                              >
                                Select Buyer Account →
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Option to Save Change to Store Credit Deposit */}
                      {changeDue > 0 && selectedBuyer && (
                        <div className="p-2 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs mt-1.5 flex items-center justify-between">
                          <label className="flex items-center gap-2 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={depositChangeToCredit}
                              onChange={(e) => setDepositChangeToCredit(e.target.checked)}
                              className="w-4 h-4 rounded border-border text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                            />
                            <span className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                              Save change of {fmt(changeDue)} to {selectedBuyer.customerName}'s Store Credit Deposit
                            </span>
                          </label>
                        </div>
                      )}

                      {quickCashOptions.length > 0 && (
                        <div className="flex items-center gap-1 flex-wrap pt-0.5">
                          <button
                            type="button"
                            onClick={() => setCashGiven(grandTotal.toFixed(2))}
                            className="px-2 py-0.5 rounded-lg bg-muted text-[10px] font-bold hover:bg-muted/80 text-foreground transition cursor-pointer"
                          >
                            Exact
                          </button>
                          {quickCashOptions.map((amt) => (
                            <button
                              key={amt}
                              type="button"
                              onClick={() => setCashGiven(amt.toString())}
                              className="px-2 py-0.5 rounded-lg bg-muted text-[10px] font-bold hover:bg-muted/80 text-foreground transition cursor-pointer"
                            >
                              {fmt(amt)}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="p-2.5 rounded-xl bg-muted/40 border border-border space-y-2">
                  <div className="text-[11px] font-bold text-foreground flex items-center justify-between">
                    <span>Split Tender</span>
                    <span className="text-[10px] text-muted-foreground font-mono">Total: {fmt(grandTotal)}</span>
                  </div>

                  {/* Quick Preset Buttons for Split Tender */}
                  <div className="flex items-center gap-1.5 flex-wrap pb-1 border-b border-border/60">
                    <span className="text-[9px] text-muted-foreground font-bold uppercase tracking-wider">Presets:</span>
                    <button
                      type="button"
                      onClick={() => {
                        setSplitMethod1("cash");
                        setSplitMethod2("credit_udhar");
                        if (!selectedBuyer) {
                          setBuyerModalRequiredFor("udhar");
                          setBuyerModalOpen(true);
                        }
                      }}
                      className="px-2 py-0.5 rounded-md bg-card border border-border text-[10px] font-bold hover:bg-muted text-foreground transition cursor-pointer"
                    >
                      Cash + Udhar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSplitMethod1("cash");
                        setSplitMethod2("credit_deposit");
                        if (!selectedBuyer) {
                          setBuyerModalRequiredFor("deposit");
                          setBuyerModalOpen(true);
                        }
                      }}
                      className="px-2 py-0.5 rounded-md bg-card border border-border text-[10px] font-bold hover:bg-muted text-foreground transition cursor-pointer"
                    >
                      Cash + Deposit
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSplitMethod1("card");
                        setSplitMethod2("credit_udhar");
                        if (!selectedBuyer) {
                          setBuyerModalRequiredFor("udhar");
                          setBuyerModalOpen(true);
                        }
                      }}
                      className="px-2 py-0.5 rounded-md bg-card border border-border text-[10px] font-bold hover:bg-muted text-foreground transition cursor-pointer"
                    >
                      Card + Udhar
                    </button>
                  </div>

                  {/* Split Line 1 */}
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={splitMethod1}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSplitMethod1(val);
                        if ((val === "credit_deposit" || val === "credit_udhar") && !selectedBuyer) {
                          setBuyerModalRequiredFor(val === "credit_deposit" ? "deposit" : "udhar");
                          setBuyerModalOpen(true);
                        }
                      }}
                      className="h-8 px-2 rounded-lg bg-card border border-border text-xs font-bold text-foreground focus:outline-none"
                    >
                      {paymentMethods
                        .filter((m) => m.id !== "credit" && m.type !== "credit")
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      <option value="credit_deposit">
                        Store Credit Deposit {selectedBuyer ? `(${fmt(selectedBuyer.availableDeposit)})` : "(Link Buyer)"}
                      </option>
                      <option value="credit_udhar">
                        Add to Udhar {selectedBuyer ? `(${fmt(selectedBuyer.outstandingUdhar)})` : "(Link Buyer)"}
                      </option>
                    </select>
                    <input
                      type="number"
                      min="0"
                      value={splitAmount1}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSplitAmount1(val);
                        const num = Number(val) || 0;
                        const remainder = Math.max(0, grandTotal - num);
                        setSplitAmount2(remainder > 0 ? remainder.toFixed(2) : "0");
                      }}
                      placeholder="Amount 1"
                      className="h-8 px-2 rounded-lg bg-card border border-border text-xs font-bold text-foreground focus:outline-none focus:ring-1 focus:ring-sky-500"
                    />
                  </div>

                  {/* Split Line 2 */}
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={splitMethod2}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSplitMethod2(val);
                        if ((val === "credit_deposit" || val === "credit_udhar") && !selectedBuyer) {
                          setBuyerModalRequiredFor(val === "credit_deposit" ? "deposit" : "udhar");
                          setBuyerModalOpen(true);
                        }
                      }}
                      className="h-8 px-2 rounded-lg bg-card border border-border text-xs font-bold text-foreground focus:outline-none"
                    >
                      {paymentMethods
                        .filter((m) => m.id !== "credit" && m.type !== "credit")
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      <option value="credit_deposit">
                        Store Credit Deposit {selectedBuyer ? `(${fmt(selectedBuyer.availableDeposit)})` : "(Link Buyer)"}
                      </option>
                      <option value="credit_udhar">
                        Add to Udhar {selectedBuyer ? `(${fmt(selectedBuyer.outstandingUdhar)})` : "(Link Buyer)"}
                      </option>
                    </select>
                    <input
                      type="number"
                      min="0"
                      value={splitAmount2}
                      onChange={(e) => setSplitAmount2(e.target.value)}
                      placeholder="Amount 2"
                      className="h-8 px-2 rounded-lg bg-card border border-border text-xs font-bold text-foreground focus:outline-none focus:ring-1 focus:ring-sky-500"
                    />
                  </div>

                  <div className="flex items-center justify-between pt-1 text-[10px] font-bold">
                    <span className="text-muted-foreground">
                      Allocated: {fmt((Number(splitAmount1) || 0) + (Number(splitAmount2) || 0))}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const half = (grandTotal / 2).toFixed(2);
                        setSplitAmount1(half);
                        setSplitAmount2((grandTotal - Number(half)).toFixed(2));
                      }}
                      className="text-sky-500 hover:underline cursor-pointer"
                    >
                      50 / 50 Split
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Complete Transaction CTA Button - ALWAYS PINNED, PROMINENT & FULLY VISIBLE */}
          <div className="p-3.5 pt-2.5 border-t border-border bg-card shrink-0 z-30 shadow-2xl">
            <Button
              id="pos-complete-sale-cta"
              onClick={completeTransaction}
              disabled={cart.length === 0 || processing}
              className="cta-btn w-full h-12 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 font-extrabold text-sm disabled:opacity-40 shadow-lg shadow-sky-500/25 flex items-center justify-center gap-2 cursor-pointer"
            >
              {processing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Zap className="h-4 w-4" />}
              {offlineSummary.isOffline ? `Complete Sale (Offline) • ${fmt(grandTotal)}` : `Complete Sale • ${fmt(grandTotal)}`}
            </Button>
          </div>
        </div>
      </div>

      {/* Smart UOM & Dose Calculator Modal */}
      <SmartUOMCalculatorModal
        open={calculatorOpen}
        onOpenChange={setCalculatorOpen}
        product={selectedProductForCalc}
        initialFraction={calcInitialFraction}
        onApply={handleApplyFractional}
      />

      {/* Held Orders Modal */}
      <HeldOrdersModal
        open={heldOrdersModalOpen}
        onOpenChange={setHeldOrdersModalOpen}
        orders={heldOrders}
        onResume={handleResumeHeldOrder}
        onDelete={handleDeleteHeldOrder}
        formatMoney={fmt}
      />

      <SaleReceiptDialog
        open={receiptOpen}
        onOpenChange={setReceiptOpen}
        data={receipt}
        onNewCustomer={() => setReceiptOpen(false)}
      />

      {/* Verified Buyer Selection Modal for Store Credit / Udhar */}
      <POSBuyerSelectionModal
        open={buyerModalOpen}
        onOpenChange={setBuyerModalOpen}
        businessId={active?.id || ""}
        selectedBuyer={selectedBuyer}
        onSelectBuyer={handleSelectBuyerAccount}
        requiredForPayment={buyerModalRequiredFor}
      />

      {/* Product Variations, Attribute Combos & Modifiers Selection Modal */}
      <POSVariantSelectionModal
        open={variantModalOpen}
        onOpenChange={(isOpen) => {
          setVariantModalOpen(isOpen);
          if (!isOpen) {
            setSelectedProductForVariant(null);
            setSelectedVariantConfig(null);
          }
        }}
        product={selectedProductForVariant}
        config={selectedVariantConfig || (selectedProductForVariant ? variationsMap[selectedProductForVariant.id] : null) || getProductVariations(selectedProductForVariant)}
        variationConfig={selectedVariantConfig || (selectedProductForVariant ? variationsMap[selectedProductForVariant.id] : null) || getProductVariations(selectedProductForVariant)}
        onConfirm={handleConfirmVariantSelection}
        formatMoney={fmt}
      />

      {/* Offline POS Sync Queue, History, Conflicts & Audit Log Modal */}
      <OfflineSyncDrawer
        open={offlineSyncModalOpen}
        onOpenChange={setOfflineSyncModalOpen}
        summary={offlineSummary}
        transactions={offlineTransactions}
        auditLogs={offlineAuditLogs}
        conflicts={offlineConflicts}
        canResolveConflicts={canResolveStockConflicts}
        formatMoney={fmt}
        onSyncNow={async () => {
          await triggerOfflineSyncNow();
        }}
        onRetryTransaction={async (key) => {
          await retryOfflineTransaction(key);
        }}
        onReprintTransaction={(tx: OfflineTransactionRecord) => {
          if (!active) return;
          setReceipt({
            invoiceNo: tx.receiptNo,
            date: new Date(tx.createdAt),
            businessName: active.business_name,
            businessAddress: posConfig.businessAddress || active.business_address || "",
            businessPhone: posConfig.businessPhone || "",
            logoUrl: posConfig.logoUrl || null,
            receiptHeader: posConfig.receiptHeader?.trim() || active.business_name,
            receiptSubheader: tx.serverConfirmed
              ? posConfig.receiptSubheader || "Official Store Receipt & Fiscal Log"
              : "Offline Mode Receipt · Saved Locally (Pending Sync)",
            receiptFooter: posConfig.receiptFooter || "Thank you for choosing us! Returns accepted within 14 days.",
            cashierName: tx.cashierName || cashierName || "Cashier",
            customerName: tx.sale.customer_name || undefined,
            customerPhone: tx.sale.customer_phone || undefined,
            showLogoOnReceipt: posConfig.showLogoOnReceipt !== false,
            showTaxBreakdown: posConfig.showTaxBreakdown !== false && Number(tx.sale.tax_rate || 0) > 0,
            showCashierName: posConfig.showCashierName !== false,
            showBarcodeOnReceipt: posConfig.showBarcodeOnReceipt !== false,
            autoPrintReceipt: false,
            receiptFont: posConfig.receiptFont || "poppins",
            lines: tx.items.map((it) => ({
              name: it.product_name,
              qty: it.quantity,
              unit: it.unit_price,
              total: Number(it.total ?? it.quantity * it.unit_price),
            })),
            subtotal: tx.sale.subtotal,
            discount: tx.sale.discount,
            taxRate: tx.sale.tax_rate,
            tax: tx.sale.tax,
            secondaryTax: tx.sale.secondary_tax,
            secondaryTaxRate,
            secondaryTaxLabel: posConfig.secondaryTaxLabel || "Secondary Tax",
            taxLabel: posConfig.taxLabel || "Tax",
            taxPricingMode: tx.sale.tax_pricing_mode,
            taxRegistrationNumber: posConfig.taxRegistrationNumber || "",
            total: tx.sale.total,
            payMethod: tx.sale.payment_method,
            cashGiven: tx.payment.cashGiven,
            changeDue: tx.payment.changeDue,
            symbol,
          });
          setReceiptOpen(true);
        }}
        onResolveConflict={resolveOfflineStockConflict}
      />
    </UserPanelGate>
  );
};

export default UserPOS;

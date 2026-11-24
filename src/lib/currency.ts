import { useEffect, useState } from "react";
import { usePlatformSettings } from "@/components/PlatformSettingsProvider";
import { supabase } from "@/integrations/supabase/client";
import { CURRENCY_SYMBOLS } from "@/lib/currencies";

export { CURRENCY_SYMBOLS };

export const currencySymbol = (code?: string | null) =>
  CURRENCY_SYMBOLS[(code ?? "USD").toUpperCase()] ?? `${(code ?? "USD").toUpperCase()} `;

const LS_KEY = "geflow.activeBusinessId";
const RATES_KEY = "geflow.fxRates";
const RATES_TTL = 30 * 60 * 1000; // 30 minutes

/* ------------------------------------------------------------------ *
 * Live FX rates (USD base) fetched from the currency-rates function.
 * Money is stored in each record's original currency; the display layer
 * converts live so switching a currency updates every price instantly.
 * ------------------------------------------------------------------ */
type Rates = Record<string, number>;
const DEFAULT_RATES: Rates = {
  USD: 1,
  PKR: 277.20,
  EUR: 0.92,
  GBP: 0.78,
  INR: 83.50,
  AED: 3.67,
  SAR: 3.75,
  CAD: 1.36,
  AUD: 1.52,
  JPY: 155.0,
  TRY: 34.0,
};

let rates: Rates = (() => {
  try {
    const raw = localStorage.getItem(RATES_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed?.rates && Date.now() - parsed.at < RATES_TTL) return parsed.rates as Rates;
  } catch { /* ignore */ }
  return { ...DEFAULT_RATES };
})();
let ratesStarted = false;
const rateSubs = new Set<() => void>();
const emitRates = () => rateSubs.forEach((fn) => fn());

const loadRates = async () => {
  try {
    const res = await fetch("/api/currency/rates");
    if (res.ok) {
      const data = await res.json();
      if (data?.rates && Object.keys(data.rates).length > 1) {
        rates = { ...DEFAULT_RATES, ...data.rates } as Rates;
        localStorage.setItem(RATES_KEY, JSON.stringify({ at: Date.now(), rates }));
        emitRates();
        return;
      }
    }
  } catch {
    /* fallback to edge function */
  }

  try {
    const { data, error } = await supabase.functions.invoke("currency-rates");
    if (!error && data?.rates && Object.keys(data.rates).length > 1) {
      rates = { ...DEFAULT_RATES, ...data.rates } as Rates;
      localStorage.setItem(RATES_KEY, JSON.stringify({ at: Date.now(), rates }));
      emitRates();
    }
  } catch { /* offline — keep cached rates */ }
};

export const convertCurrencyLive = async (amount: number, from: string, to: string) => {
  try {
    const res = await fetch(`/api/currency/convert?amount=${encodeURIComponent(amount)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
    if (res.ok) {
      const json = await res.json();
      if (json.success && json.convertedPrice !== undefined) {
        return json;
      }
    }
  } catch (e) {
    console.warn("Live currency convert fetch error:", e);
  }
  const f = fxRate(from);
  const t = fxRate(to);
  const rate = f ? t / f : 1;
  return {
    success: true,
    originalPrice: amount,
    from,
    to,
    rate,
    convertedPrice: +(amount * rate).toFixed(2),
  };
};

const startRates = () => {
  if (ratesStarted) return;
  ratesStarted = true;
  loadRates();
  setInterval(loadRates, RATES_TTL);
};

/** Live USD -> code rate (1 when unknown). */
export const fxRate = (code: string) => {
  const r = rates[(code ?? "USD").toUpperCase()];
  return Number.isFinite(r) && r > 0 ? r : 1;
};

/** Convert an amount between any two supported currencies at live rates. */
export const fxConvert = (amount: number, from: string, to: string) => {
  const f = fxRate(from);
  const t = fxRate(to);
  if (!f) return Number(amount || 0);
  return (Number(amount || 0) / f) * t;
};

const useRates = () => {
  const [, force] = useState(0);
  useEffect(() => {
    startRates();
    const fn = () => force((n) => n + 1);
    rateSubs.add(fn);
    return () => { rateSubs.delete(fn); };
  }, []);
};

/* ------------------------------------------------------------------ *
 * Shared active-business currency store.
 * `baseCurrency` is the currency the business data was recorded in;
 * `currency` is what the owner/admin wants to see it in today.
 * ------------------------------------------------------------------ */
export type BizMoney = { currency: string | null; baseCurrency: string | null; taxRate: number | null };

const LS_MODE_KEYS = ["geflow.workspaceMode", "geflow_workspace_mode"];
const LS_ACTIVE_KEYS = [LS_KEY, "geflow_active_business_id"];
const LS_OWNED_KEY = "geflow_cached_owned_businesses";
const LS_STAFF_KEY = "geflow_cached_staff_businesses";

function readFirstLS(keys: string[]): string | null {
  if (typeof window === "undefined") return null;
  for (const k of keys) {
    try {
      const v = localStorage.getItem(k);
      if (v) return v;
    } catch {
      /* ignore */
    }
  }
  return null;
}

function readCachedBizList(key: string): any[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    /* ignore */
  }
  return [];
}

function readPerBusinessTaxOverride(businessId?: string | null): { enabled?: boolean; rate?: number } | null {
  if (typeof window === "undefined" || !businessId) return null;
  try {
    const raw = localStorage.getItem(`geflow_settings_${businessId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const enabled = parsed.enableTaxCalculation !== undefined ? Boolean(parsed.enableTaxCalculation) : undefined;
    const rate = parsed.defaultTaxRate !== undefined && parsed.defaultTaxRate !== null ? Number(parsed.defaultTaxRate) : undefined;
    return { enabled, rate };
  } catch {
    return null;
  }
}

export function resolveActiveBusinessMoneyFromLists(params: {
  owned?: any[];
  staff?: any[];
  activeId?: string | null;
  mode?: string | null;
  userMeta?: Record<string, any> | null;
  catCurrency?: string | null;
  catTax?: number | null;
  settingsOverride?: { enabled?: boolean; rate?: number } | null;
}): { money: BizMoney; matchedRow: any | null } {
  const {
    owned = [],
    staff = [],
    activeId = null,
    mode = "business",
    userMeta = {},
    catCurrency = null,
    catTax = null,
    settingsOverride = null,
  } = params;

  const userCurrency = userMeta?.user_currency ? String(userMeta.user_currency).toUpperCase() : null;
  const userTax =
    userMeta?.user_default_tax !== undefined && userMeta?.user_default_tax !== null
      ? Number(userMeta.user_default_tax)
      : null;

  const primaryList = mode === "employee" ? staff : owned;
  const secondaryList = mode === "employee" ? owned : staff;

  let row = activeId ? primaryList.find((r) => r && r.id === activeId) : undefined;
  if (!row && activeId) {
    row = secondaryList.find((r) => r && r.id === activeId);
  }
  if (!row) {
    row = primaryList[0] ?? (mode === "employee" ? undefined : secondaryList[0]) ?? null;
  }

  if (!row) {
    return {
      matchedRow: null,
      money: {
        currency: userCurrency || "USD",
        baseCurrency: userCurrency || "USD",
        taxRate: userTax ?? 0,
      },
    };
  }

  // Strictly prioritize explicit business currency over global user metadata so multi-business & employee stores never bleed
  const effectiveCurrency = String(
    row.currency || row.base_currency || catCurrency || userCurrency || "USD"
  ).toUpperCase();

  let effectiveTax =
    row.default_tax !== undefined && row.default_tax !== null
      ? Number(row.default_tax)
      : catTax !== null
      ? catTax
      : userTax !== null
      ? userTax
      : 0;

  const override = settingsOverride ?? readPerBusinessTaxOverride(row.id);
  if (override) {
    if (override.enabled === false) {
      effectiveTax = 0;
    } else if (override.enabled === true && override.rate !== undefined && Number.isFinite(override.rate)) {
      effectiveTax = override.rate;
    }
  }

  return {
    matchedRow: row,
    money: {
      currency: effectiveCurrency,
      baseCurrency: effectiveCurrency,
      taxRate: Number.isFinite(effectiveTax) ? effectiveTax : 0,
    },
  };
}

export function readCachedBusinessMoney(): BizMoney {
  if (typeof window === "undefined") {
    return { currency: null, baseCurrency: null, taxRate: null };
  }
  const owned = readCachedBizList(LS_OWNED_KEY);
  const staff = readCachedBizList(LS_STAFF_KEY);
  if (owned.length === 0 && staff.length === 0) {
    return { currency: null, baseCurrency: null, taxRate: null };
  }
  const activeId = readFirstLS(LS_ACTIVE_KEYS);
  const mode = readFirstLS(LS_MODE_KEYS) || "business";
  const { matchedRow, money } = resolveActiveBusinessMoneyFromLists({
    owned,
    staff,
    activeId,
    mode,
  });
  return matchedRow ? money : { currency: null, baseCurrency: null, taxRate: null };
}

let cache: BizMoney = readCachedBusinessMoney();
let started = false;
const subs = new Set<() => void>();
const emit = () => subs.forEach((fn) => fn());

const loadBusinessMoney = async () => {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) {
      if (cache.currency !== null || cache.baseCurrency !== null || cache.taxRate !== null) {
        cache = { currency: null, baseCurrency: null, taxRate: null };
        emit();
      }
      return;
    }

    const userMeta = user.user_metadata || {};
    const savedActiveId = readFirstLS(LS_ACTIVE_KEYS);
    const mode = readFirstLS(LS_MODE_KEYS) || "business";

    let ownedRows: any[] = [];
    let staffRows: any[] = [];

    try {
      const { data } = await supabase
        .from("businesses")
        .select("id, currency, base_currency, default_tax, category_id, created_at")
        .eq("owner_user_id", user.id)
        .order("created_at", { ascending: true });
      if (Array.isArray(data)) ownedRows = data;
    } catch {
      /* ignore */
    }

    const needsStaffOrFallback =
      mode === "employee" ||
      ownedRows.length === 0 ||
      (savedActiveId && !ownedRows.some((r) => r.id === savedActiveId));

    if (needsStaffOrFallback) {
      try {
        const token = session?.access_token;
        const apiRes = await fetch("/api/user/businesses", {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (apiRes.ok) {
          const apiJson = await apiRes.json();
          if (apiJson?.success) {
            if (ownedRows.length === 0 && Array.isArray(apiJson.owned)) {
              ownedRows = apiJson.owned;
            }
            if (Array.isArray(apiJson.staff)) {
              staffRows = apiJson.staff;
            }
          }
        }
      } catch {
        /* ignore network error */
      }

      // Direct Supabase fallback for staff memberships
      if (staffRows.length === 0) {
        try {
          const [{ data: s1 }, { data: s2 }] = await Promise.all([
            supabase.from("business_staff").select("business_id").eq("user_id", user.id).eq("status", "active"),
            supabase.from("business_members").select("business_id").eq("user_id", user.id).eq("status", "active"),
          ]);
          const bizIds = Array.from(
            new Set([...(s1 || []).map((x: any) => x.business_id), ...(s2 || []).map((x: any) => x.business_id)].filter(Boolean))
          );
          if (bizIds.length > 0) {
            const { data: staffBiz } = await supabase
              .from("businesses")
              .select("id, currency, base_currency, default_tax, category_id, created_at")
              .in("id", bizIds);
            if (Array.isArray(staffBiz)) staffRows = staffBiz;
          }
        } catch {
          /* ignore */
        }
      }
    }

    // Final localStorage cache fallback if RLS/offline returned empty
    if (ownedRows.length === 0) {
      ownedRows = readCachedBizList(LS_OWNED_KEY).filter((b: any) => !b.owner_user_id || b.owner_user_id === user.id);
    }
    if (staffRows.length === 0) {
      staffRows = readCachedBizList(LS_STAFF_KEY);
    }

    const preliminary = resolveActiveBusinessMoneyFromLists({
      owned: ownedRows,
      staff: staffRows,
      activeId: savedActiveId,
      mode,
      userMeta,
    });

    let catCurrency: string | null = null;
    let catTax: number | null = null;
    if (preliminary.matchedRow?.category_id) {
      try {
        const { data: cat } = await supabase
          .from("business_categories")
          .select("currency, default_tax")
          .eq("id", preliminary.matchedRow.category_id)
          .maybeSingle();
        if (cat) {
          catCurrency = cat.currency ?? null;
          catTax = cat.default_tax !== undefined && cat.default_tax !== null ? Number(cat.default_tax) : null;
        }
      } catch {
        /* ignore */
      }
    }

    const finalResolution = resolveActiveBusinessMoneyFromLists({
      owned: ownedRows,
      staff: staffRows,
      activeId: savedActiveId,
      mode,
      userMeta,
      catCurrency,
      catTax,
    });
    const nextCache = finalResolution.money;

    if (
      cache.currency !== nextCache.currency ||
      cache.baseCurrency !== nextCache.baseCurrency ||
      cache.taxRate !== nextCache.taxRate
    ) {
      cache = nextCache;
      emit();
    }
  } catch (err) {
    console.warn("Failed to load business currency:", err);
  }
};

const startBusinessMoney = () => {
  if (started) return;
  started = true;
  loadBusinessMoney();
  if (typeof window !== "undefined") {
    window.addEventListener("geflow:business-changed", loadBusinessMoney);
    window.addEventListener("geflow:business-updated", loadBusinessMoney);
    window.addEventListener("geflow:currency-changed", loadBusinessMoney);
    window.addEventListener("geflow:mode-changed", loadBusinessMoney);
    window.addEventListener("geflow:settings-changed", loadBusinessMoney);
    window.addEventListener("panel:refresh", loadBusinessMoney);
    window.addEventListener("focus", loadBusinessMoney);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        loadBusinessMoney();
      }
    });
    window.addEventListener("storage", (e: StorageEvent) => {
      if (!e.key || e.key.startsWith("geflow.") || e.key.startsWith("geflow_")) {
        loadBusinessMoney();
      }
    });
  }
  supabase.auth.onAuthStateChange(() => loadBusinessMoney());
  supabase
    .channel(`business_currency_rt_${Math.random().toString(36).slice(2)}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "businesses" }, () => loadBusinessMoney())
    .on("postgres_changes", { event: "*", schema: "public", table: "business_categories" }, () => loadBusinessMoney())
    .subscribe();
};

export const refreshBusinessMoney = async () => {
  await loadBusinessMoney();
};

/** Currency + tax of the active business (null when signed out / no business). */
export const useBusinessMoney = (): BizMoney => {
  const [state, setState] = useState<BizMoney>(cache);
  useEffect(() => {
    startBusinessMoney();
    setState(cache);
    const fn = () => setState(cache);
    subs.add(fn);
    return () => { subs.delete(fn); };
  }, []);
  return state;
};

export interface MoneyOptions {
  /**
   * "auto"     – use the active business currency for business records without USD conversion (default)
   * "platform" – always converts from platform base USD currency (landing pricing, checkout, subscriptions)
   */
  scope?: "auto" | "platform";
}

/**
 * Reactive money + tax helpers.
 * Platform scope converts platform plan USD pricing to chosen currency.
 * Auto / business scope formats native store data (products, POS, inventory) directly in the business currency.
 */
export const useMoney = (options: MoneyOptions = {}) => {
  const { scope = "auto" } = options;
  const { settings } = usePlatformSettings();
  const biz = useBusinessMoney();
  useRates();

  const platformCode = ((settings?.base_currency as string) ?? "USD").toUpperCase();
  const code = scope === "platform" ? platformCode : (biz.currency ?? platformCode).toUpperCase();
  const sym = currencySymbol(code);

  const platformTax = Number(settings?.universal_tax ?? 0);
  const taxRate = scope === "platform" ? platformTax : (biz.taxRate ?? platformTax);

  const invoicePrefix = ((settings?.invoice_prefix as string) ?? "INV").trim().replace(/-+$/, "") || "INV";

  /**
   * For platform scope (e.g. subscription pricing tiers authored in USD):
   * We convert from USD to the selected currency.
   * For business/store operations (products, inventory, POS sales, carts, purchases):
   * Numbers are authored directly in the store's currency (e.g. 20 PKR is 20 PKR, not converted).
   */
  const isPlatform = scope === "platform";
  const rate = isPlatform ? (fxRate(code) / (fxRate("USD") || 1)) : 1;
  const convert = (n: number) => (isPlatform ? Number(n || 0) * rate : Number(n || 0));

  const decimals = 2;

  const format = (n: number) =>
    `${sym}${convert(n).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

  /** Price formatting with fixed decimals (pricing tables, checkout). */
  const price = (n: number) =>
    `${sym}${convert(n).toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;

  /** Build an invoice number using the platform prefix, e.g. GF-8FA3C1. */
  const invoiceNo = (seed?: string) => {
    const tail = (seed ?? Date.now().toString()).replace(/[^a-zA-Z0-9]/g, "").slice(-6).toUpperCase();
    return `${invoicePrefix}-${tail}`;
  };

  return { currency: code, symbol: sym, taxRate, rate, convert, invoicePrefix, invoiceNo, format, fmt: format, price };
};

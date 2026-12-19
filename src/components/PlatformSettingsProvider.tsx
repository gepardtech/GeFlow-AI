import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";

export type PlatformSettings = Record<string, any>;

const RTL_LANGS = ["ar-SA", "ur-PK"];

/** Convert a hex color (#rrggbb) to an "h s% l%" string usable in CSS HSL vars. */
const hexToHslTriplet = (hex: string): string | null => {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec((hex ?? "").trim());
  if (!m) return null;
  const r = parseInt(m[1], 16) / 255;
  const g = parseInt(m[2], 16) / 255;
  const b = parseInt(m[3], 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      default: h = (r - g) / d + 4; break;
    }
    h /= 6;
  }
  return `${Math.round(h * 360)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`;
};

const applyFavicon = (url: string | null) => {
  if (!url) return;
  document.querySelectorAll("link[rel*='icon']").forEach((el) => el.parentElement?.removeChild(el));
  const link = document.createElement("link");
  link.rel = "icon";
  link.href = url;
  document.head.appendChild(link);
};

const PUBLIC_SEO_PATHS = new Set([
  "/",
  "/features",
  "/pharmacies",
  "/pricing",
  "/how-it-works",
  "/about",
  "/contact",
  "/login",
  "/signup",
  "/privacy",
  "/terms",
  "/refund",
  "/disclaimer",
]);

const isWorkspacePath = () => {
  if (typeof window === "undefined") return false;
  const p = window.location.pathname || "/";
  return p.startsWith("/dashboard") || p.startsWith("/admin") || p.startsWith("/setup") || p.startsWith("/checkout");
};

/** Apply branding + language side-effects to the document. */
export const applyPlatformSettings = (s: PlatformSettings | null) => {
  if (!s) return;
  const appName = (s.app_name || "GeFlow").trim();
  const tagline = (s.tagline || "").trim();
  const curPath = typeof window !== "undefined" ? window.location.pathname : "/";
  if (!PUBLIC_SEO_PATHS.has(curPath)) {
    document.title = tagline ? `${appName} — ${tagline}` : appName;
    const descMeta = document.querySelector("meta[name='description']");
    if (descMeta && tagline) {
      descMeta.setAttribute("content", `${appName} — ${tagline}`);
    }
  }

  applyFavicon(s.favicon_url ?? null);
  const root = document.documentElement;
  const primary = s.primary_accent ? hexToHslTriplet(s.primary_accent) : null;
  const secondary = s.secondary_accent ? hexToHslTriplet(s.secondary_accent) : null;
  if (primary) {
    root.style.setProperty("--primary", primary);
    root.style.setProperty("--ring", primary);
    root.style.setProperty("--sidebar-primary", primary);
  }
  if (secondary) root.style.setProperty("--secondary", secondary);
  // Language + direction
  const lang = s.interface_language ?? "en-US";
  root.setAttribute("lang", lang.split("-")[0]);
  root.setAttribute("dir", RTL_LANGS.includes(lang) ? "rtl" : "ltr");
};

interface Ctx { settings: PlatformSettings | null; loading: boolean; }
const PlatformSettingsContext = createContext<Ctx>({ settings: null, loading: true });

export const usePlatformSettings = () => useContext(PlatformSettingsContext);

const CACHE_KEY = "geflow_cached_platform_settings";

const getCachedSettings = (): PlatformSettings | null => {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

export const PlatformSettingsProvider = ({ children }: { children: ReactNode }) => {
  const [settings, setSettings] = useState<PlatformSettings | null>(() => {
    const cached = getCachedSettings();
    if (cached) {
      applyPlatformSettings(cached);
    }
    return cached;
  });
  const [loading, setLoading] = useState(!settings);

  useEffect(() => {
    let active = true;
    let lastCurrency = String(getCachedSettings()?.base_currency || "USD").toUpperCase();
    let lastSnapshot = "";
    try {
      const initial = getCachedSettings();
      if (initial) lastSnapshot = JSON.stringify(initial);
    } catch {
      /* ignore */
    }

    const load = async () => {
      try {
        const inWorkspace = isWorkspacePath();
        const bust = Date.now();
        const [admRes, platRes, pubRes, genRes] = await Promise.allSettled([
          inWorkspace
            ? fetch(`/api/admin/settings?_t=${bust}`, { cache: "no-store" }).then((r) => r.json()).catch(() => null)
            : Promise.resolve(null),
          inWorkspace
            ? supabase.from("platform_settings").select("*").limit(1).maybeSingle().catch(() => null)
            : Promise.resolve(null),
          supabase.from("public_settings").select("*").limit(1).maybeSingle().catch(() => null),
          fetch(`/api/settings/general?_t=${bust}`, { cache: "no-store" }).then((r) => r.json()).catch(() => null),
        ]);

        let combined: PlatformSettings = getCachedSettings() || {};
        if (admRes.status === "fulfilled" && admRes.value?.success && admRes.value.settings) {
          combined = { ...combined, ...admRes.value.settings };
        } else if (platRes.status === "fulfilled" && (platRes.value as any)?.data) {
          combined = { ...combined, ...((platRes.value as any).data) };
        } else if (pubRes.status === "fulfilled" && (pubRes.value as any)?.data) {
          combined = { ...combined, ...((pubRes.value as any).data) };
        }

        if (genRes.status === "fulfilled" && genRes.value?.settings) {
          const gen = genRes.value.settings;
          combined.parent_company = gen.parent_company || combined.parent_company || "Gepard Techs";
          if (gen.footer_copyright) combined.footer_copyright = gen.footer_copyright;
          if (Array.isArray(gen.social_links)) combined.social_links = gen.social_links;
        }

        const platAlerts = (platRes.status === "fulfilled" ? (platRes.value as any)?.data?.alerts : null) || {};
        if (platAlerts.general_settings?.footer_copyright) {
          combined.footer_copyright = platAlerts.general_settings.footer_copyright;
        } else if (platAlerts.footer_copyright && !combined.footer_copyright) {
          combined.footer_copyright = platAlerts.footer_copyright;
        }
        if (Array.isArray(platAlerts.social_links) && (!combined.social_links || combined.social_links.length === 0)) {
          combined.social_links = platAlerts.social_links;
        }

        if (!combined.parent_company) {
          combined.parent_company = "Gepard Techs";
        }
        if (combined.base_currency) {
          combined.base_currency = String(combined.base_currency).trim().toUpperCase();
        }

        if (active && Object.keys(combined).length > 0) {
          let nextSnapshot = "";
          try {
            nextSnapshot = JSON.stringify(combined);
          } catch {
            /* ignore */
          }

          if (!nextSnapshot || nextSnapshot !== lastSnapshot) {
            lastSnapshot = nextSnapshot;
            try {
              localStorage.setItem(CACHE_KEY, nextSnapshot);
            } catch {
              /* ignore cache write error */
            }
            setSettings(combined);
            applyPlatformSettings(combined);

            const nextCurrency = String(combined.base_currency || "USD").toUpperCase();
            if (nextCurrency !== lastCurrency) {
              lastCurrency = nextCurrency;
              window.dispatchEvent(new CustomEvent("geflow:currency-changed", { detail: { currency: nextCurrency } }));
            }
          }
        }
      } catch (err) {
        console.warn("Public settings load note:", err);
      } finally {
        if (active) setLoading(false);
      }
    };

    const inWorkspace = isWorkspacePath();
    let initialTimer: number | undefined;
    if (inWorkspace || !getCachedSettings()) {
      load();
    } else if ("requestIdleCallback" in window) {
      (window as any).requestIdleCallback(() => { if (active) load(); }, { timeout: 3000 });
    } else {
      initialTimer = window.setTimeout(() => { if (active) load(); }, 1500);
    }

    const onSettingsUpdated = (e: any) => {
      if (e.detail && typeof e.detail === "object") {
        setSettings((prev) => {
          const next = { ...(prev || {}), ...e.detail };
          if (next.base_currency) {
            next.base_currency = String(next.base_currency).trim().toUpperCase();
          }
          try {
            const raw = JSON.stringify(next);
            lastSnapshot = raw;
            localStorage.setItem(CACHE_KEY, raw);
          } catch {
            /* ignore cache write error */
          }
          applyPlatformSettings(next);
          const nextCurrency = String(next.base_currency || "USD").toUpperCase();
          if (nextCurrency !== lastCurrency) {
            lastCurrency = nextCurrency;
          }
          return next;
        });
      }
    };
    window.addEventListener("geflow:settings-updated", onSettingsUpdated);

    const onStorage = (e: StorageEvent) => {
      if (e.key === CACHE_KEY && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          lastSnapshot = e.newValue;
          setSettings(parsed);
          applyPlatformSettings(parsed);
          const nextCurrency = String(parsed?.base_currency || "USD").toUpperCase();
          if (nextCurrency !== lastCurrency) {
            lastCurrency = nextCurrency;
            window.dispatchEvent(new CustomEvent("geflow:currency-changed", { detail: { currency: nextCurrency } }));
          }
        } catch {
          /* ignore parse error */
        }
      }
    };
    window.addEventListener("storage", onStorage);

    const onFocus = () => {
      load();
    };
    const onVisibility = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        load();
      }
    };
    if (inWorkspace) {
      window.addEventListener("focus", onFocus);
      document.addEventListener("visibilitychange", onVisibility);
    }

    const pollTimer = inWorkspace
      ? window.setInterval(() => {
          if (typeof document === "undefined" || document.visibilityState === "visible") {
            load();
          }
        }, 15000)
      : undefined;

    const ch1 = inWorkspace
      ? supabase
          .channel(`platform_settings_global_${Math.random().toString(36).slice(2)}`)
          .on("postgres_changes", { event: "*", schema: "public", table: "platform_settings" }, () => load())
          .subscribe()
      : null;

    const ch2 = inWorkspace
      ? supabase
          .channel(`public_settings_global_${Math.random().toString(36).slice(2)}`)
          .on("postgres_changes", { event: "*", schema: "public", table: "public_settings" }, () => load())
          .subscribe()
      : null;

    return () => {
      active = false;
      if (initialTimer) window.clearTimeout(initialTimer);
      if (pollTimer) window.clearInterval(pollTimer);
      if (inWorkspace) {
        window.removeEventListener("focus", onFocus);
        document.removeEventListener("visibilitychange", onVisibility);
      }
      window.removeEventListener("geflow:settings-updated", onSettingsUpdated);
      window.removeEventListener("storage", onStorage);
      if (ch1) supabase.removeChannel(ch1);
      if (ch2) supabase.removeChannel(ch2);
    };
  }, []);

  return (
    <PlatformSettingsContext.Provider value={{ settings, loading }}>
      {children}
    </PlatformSettingsContext.Provider>
  );
};

export default PlatformSettingsProvider;

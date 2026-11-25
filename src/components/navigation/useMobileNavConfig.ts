import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import {
  buildDefaultMobileNavConfig,
  MobileNavigationScopeConfig,
  MobileNavScope,
  validateMobileNavigationConfigPayload,
} from "@/shared/mobileNavigationRegistry";

const CACHE_KEY_PREFIX = "geflow_mobile_nav_cache_";

function readCachedConfig(scope: MobileNavScope): MobileNavigationScopeConfig {
  try {
    const raw = localStorage.getItem(`${CACHE_KEY_PREFIX}${scope}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      const check = validateMobileNavigationConfigPayload(scope, parsed);
      if (check.valid && check.sanitized) {
        return {
          ...buildDefaultMobileNavConfig(scope),
          ...parsed,
          ...check.sanitized,
          scope,
        };
      }
    }
  } catch {
    /* ignore cache read failure */
  }
  return buildDefaultMobileNavConfig(scope);
}

function writeCachedConfig(scope: MobileNavScope, cfg: MobileNavigationScopeConfig): void {
  try {
    localStorage.setItem(`${CACHE_KEY_PREFIX}${scope}`, JSON.stringify(cfg));
  } catch {
    /* ignore storage quota errors */
  }
}

export function useMobileNavConfig(scope: MobileNavScope) {
  const [config, setConfig] = useState<MobileNavigationScopeConfig>(() => readCachedConfig(scope));
  const [loading, setLoading] = useState<boolean>(false);

  const fetchConfig = useCallback(async () => {
    setLoading(true);
    try {
      const headers: Record<string, string> = {};
      if (scope === "admin") {
        const { data } = await supabase.auth.getSession();
        if (data?.session?.access_token) {
          headers.Authorization = `Bearer ${data.session.access_token}`;
        }
      }
      const res = await fetch(`/api/mobile-navigation/config?scope=${encodeURIComponent(scope)}&_t=${Date.now()}`, {
        headers,
        cache: "no-store",
      });
      if (!res.ok) {
        return;
      }
      const json = await res.json();
      if (json?.success && json?.config) {
        const check = validateMobileNavigationConfigPayload(scope, json.config);
        if (check.valid && check.sanitized) {
          const validated: MobileNavigationScopeConfig = {
            ...buildDefaultMobileNavConfig(scope),
            ...json.config,
            ...check.sanitized,
            scope,
          };
          setConfig(validated);
          writeCachedConfig(scope, validated);
        }
      }
    } catch {
      // Safe fallback: retain last validated cache or built-in defaults
    } finally {
      setLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    setConfig(readCachedConfig(scope));
    fetchConfig();

    const onUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail?.scope || detail.scope === scope) {
        if (detail?.config) {
          const check = validateMobileNavigationConfigPayload(scope, detail.config);
          if (check.valid && check.sanitized) {
            const next: MobileNavigationScopeConfig = {
              ...buildDefaultMobileNavConfig(scope),
              ...detail.config,
              ...check.sanitized,
              scope,
            };
            setConfig(next);
            writeCachedConfig(scope, next);
            return;
          }
        }
        fetchConfig();
      }
    };

    window.addEventListener("geflow:mobile-nav-updated", onUpdated);
    return () => {
      window.removeEventListener("geflow:mobile-nav-updated", onUpdated);
    };
  }, [scope, fetchConfig]);

  return { config, loading, refresh: fetchConfig };
}

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export interface AiAssistantMobileSettings {
  id: string;
  avatar_url: string | null;
  display_name: string;
  enabled_on_mobile: boolean;
  updated_at?: string;
  updated_by?: string | null;
  updated_by_email?: string | null;
}

export const DEFAULT_AI_ASSISTANT_MOBILE_SETTINGS: AiAssistantMobileSettings = {
  id: "default",
  avatar_url: null,
  display_name: "Maryam AI",
  enabled_on_mobile: true,
};

const STORAGE_KEY = "geflow_ai_assistant_mobile_settings";
export const AI_ASSISTANT_MOBILE_UPDATED_EVENT = "geflow:ai-assistant-mobile-settings-updated";

function readCachedSettings(): AiAssistantMobileSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_AI_ASSISTANT_MOBILE_SETTINGS;
    const parsed = JSON.parse(raw);
    return {
      id: "default",
      avatar_url: typeof parsed?.avatar_url === "string" && parsed.avatar_url.trim() ? parsed.avatar_url.trim() : null,
      display_name: typeof parsed?.display_name === "string" && parsed.display_name.trim() ? parsed.display_name.trim() : "Maryam AI",
      enabled_on_mobile: parsed?.enabled_on_mobile !== false,
      updated_at: parsed?.updated_at,
      updated_by: parsed?.updated_by ?? null,
      updated_by_email: parsed?.updated_by_email ?? null,
    };
  } catch {
    return DEFAULT_AI_ASSISTANT_MOBILE_SETTINGS;
  }
}

export function cacheAiAssistantMobileSettings(settings: AiAssistantMobileSettings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* ignore storage quota */
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(AI_ASSISTANT_MOBILE_UPDATED_EVENT, { detail: settings })
    );
  }
}

export function useAiAssistantMobileSettings() {
  const [settings, setSettings] = useState<AiAssistantMobileSettings>(() => readCachedSettings());
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      // 1. Fetch from server API (authoritative for hybrid/DB)
      const res = await fetch(`/api/ai-assistant/mobile-settings?_t=${Date.now()}`, {
        cache: "no-store",
      }).catch(() => null);

      if (res && res.ok) {
        const json = await res.json().catch(() => null);
        if (json?.success && json?.settings) {
          const next: AiAssistantMobileSettings = {
            id: "default",
            avatar_url: json.settings.avatar_url || null,
            display_name: json.settings.display_name || "Maryam AI",
            enabled_on_mobile: json.settings.enabled_on_mobile !== false,
            updated_at: json.settings.updated_at,
            updated_by: json.settings.updated_by ?? null,
            updated_by_email: json.settings.updated_by_email ?? null,
          };
          setSettings(next);
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
          } catch {
            /* ignore */
          }
          setLoading(false);
          return;
        }
      }

      // 2. Fallback direct read from Supabase table if available
      const dbRes = await (supabase.from("ai_assistant_mobile_settings" as any) as any)
        ?.select("*")
        ?.eq("id", "default")
        ?.maybeSingle?.();
      if (dbRes?.data) {
        const next: AiAssistantMobileSettings = {
          id: "default",
          avatar_url: dbRes.data.avatar_url || null,
          display_name: dbRes.data.display_name || "Maryam AI",
          enabled_on_mobile: dbRes.data.enabled_on_mobile !== false,
          updated_at: dbRes.data.updated_at,
          updated_by: dbRes.data.updated_by ?? null,
          updated_by_email: dbRes.data.updated_by_email ?? null,
        };
        setSettings(next);
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* keep cached/default */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();

    const onUpdated = (e: Event) => {
      const detail = (e as CustomEvent<AiAssistantMobileSettings>)?.detail;
      if (detail) {
        setSettings(detail);
      } else {
        refresh();
      }
    };
    window.addEventListener(AI_ASSISTANT_MOBILE_UPDATED_EVENT, onUpdated);

    const ch = supabase
      .channel?.(`ai_assistant_mobile_rt_${Math.random().toString(36).slice(2)}`)
      ?.on(
        "postgres_changes",
        { event: "*", schema: "public", table: "ai_assistant_mobile_settings" },
        () => refresh()
      )
      ?.subscribe?.();

    return () => {
      window.removeEventListener(AI_ASSISTANT_MOBILE_UPDATED_EVENT, onUpdated);
      if (ch) supabase.removeChannel?.(ch);
    };
  }, [refresh]);

  return { settings, loading, refresh };
}

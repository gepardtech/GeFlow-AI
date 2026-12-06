import fs from "fs";
import path from "path";
import { serverSupabase } from "../supabase";
import type { MobileNavActor } from "../navigation/mobileNavigationService";

export interface AiAssistantMobileSettings {
  id: string;
  avatar_url: string | null;
  display_name: string;
  enabled_on_mobile: boolean;
  updated_at: string;
  updated_by: string | null;
  updated_by_email: string | null;
}

const STORE_PATH = path.join(process.cwd(), "data", "ai_assistant_mobile_settings.json");

export function buildDefaultAiAssistantMobileSettings(): AiAssistantMobileSettings {
  return {
    id: "default",
    avatar_url: null,
    display_name: "Maryam AI",
    enabled_on_mobile: true,
    updated_at: new Date().toISOString(),
    updated_by: null,
    updated_by_email: null,
  };
}

const ALLOWED_DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

export function validateAiAssistantMobileSettingsPayload(payload: any): {
  valid: boolean;
  errors: string[];
  sanitized?: {
    avatar_url: string | null;
    display_name: string;
    enabled_on_mobile: boolean;
  };
} {
  const errors: string[] = [];
  if (!payload || typeof payload !== "object") {
    return { valid: false, errors: ["Payload must be a JSON object."] };
  }

  let displayName =
    typeof payload.display_name === "string" ? payload.display_name.trim() : "Maryam AI";
  if (!displayName) displayName = "Maryam AI";
  if (displayName.length > 40) {
    errors.push("Display name must be 40 characters or fewer.");
  }
  if (/[<>]/.test(displayName)) {
    errors.push("Display name contains disallowed characters.");
  }

  const enabledOnMobile =
    payload.enabled_on_mobile === undefined ? true : Boolean(payload.enabled_on_mobile);

  let avatarUrl: string | null = null;
  if (payload.avatar_url !== null && payload.avatar_url !== undefined) {
    const raw = String(payload.avatar_url).trim();
    if (raw.length > 0) {
      if (raw.length > 1_600_000) {
        errors.push("Avatar image is too large. Please upload an image smaller than 1 MB.");
      } else if (ALLOWED_DATA_IMAGE_RE.test(raw)) {
        avatarUrl = raw;
      } else if (
        /^https?:\/\/[^\s<>"]+$/i.test(raw) ||
        (/^\/[^\s<>"]*$/.test(raw) && !raw.startsWith("//"))
      ) {
        avatarUrl = raw;
      } else {
        errors.push(
          "Avatar URL must be a valid HTTPS/HTTP URL, site-relative path, or PNG/JPEG/WebP/GIF image upload."
        );
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    sanitized: {
      avatar_url: avatarUrl,
      display_name: displayName,
      enabled_on_mobile: enabledOnMobile,
    },
  };
}

class AiAssistantMobileSettingsService {
  private cache: AiAssistantMobileSettings | null = null;
  private initializedFromDb = false;

  private sanitizeStored(raw: any): AiAssistantMobileSettings {
    const fallback = buildDefaultAiAssistantMobileSettings();
    const check = validateAiAssistantMobileSettingsPayload(raw);
    if (!check.valid || !check.sanitized) {
      return fallback;
    }
    return {
      id: "default",
      avatar_url: check.sanitized.avatar_url,
      display_name: check.sanitized.display_name,
      enabled_on_mobile: check.sanitized.enabled_on_mobile,
      updated_at: typeof raw?.updated_at === "string" ? raw.updated_at : fallback.updated_at,
      updated_by: typeof raw?.updated_by === "string" ? raw.updated_by : null,
      updated_by_email: typeof raw?.updated_by_email === "string" ? raw.updated_by_email : null,
    };
  }

  private readLocalStore(): AiAssistantMobileSettings {
    if (this.cache) return this.cache;
    try {
      if (fs.existsSync(STORE_PATH)) {
        const raw = JSON.parse(fs.readFileSync(STORE_PATH, "utf8"));
        this.cache = this.sanitizeStored(raw);
        return this.cache;
      }
    } catch (err) {
      console.warn("[AiAvatarSettings] Failed reading local cache, using defaults:", err);
    }
    this.cache = buildDefaultAiAssistantMobileSettings();
    return this.cache;
  }

  private writeLocalStore(settings: AiAssistantMobileSettings): void {
    this.cache = settings;
    try {
      const dir = path.dirname(STORE_PATH);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(STORE_PATH, JSON.stringify(settings, null, 2), "utf8");
    } catch (err) {
      console.warn("[AiAvatarSettings] Failed writing local cache:", err);
    }
  }

  private async hydrateFromSupabaseIfNeeded(): Promise<AiAssistantMobileSettings> {
    const store = this.readLocalStore();
    if (this.initializedFromDb || process.env.NODE_ENV === "test" || process.env.VITEST === "true") {
      return store;
    }

    try {
      const { data, error } = await serverSupabase
        .from("ai_assistant_mobile_settings")
        .select("*")
        .eq("id", "default")
        .maybeSingle();

      if (!error && data) {
        const sanitized = this.sanitizeStored(data);
        this.writeLocalStore(sanitized);
      }
      this.initializedFromDb = true;
    } catch {
      this.initializedFromDb = true;
    }

    return this.readLocalStore();
  }

  private async persistToSupabase(settings: AiAssistantMobileSettings): Promise<void> {
    if (process.env.NODE_ENV === "test" || process.env.VITEST === "true") {
      return;
    }
    try {
      await serverSupabase.from("ai_assistant_mobile_settings").upsert(
        {
          id: settings.id,
          avatar_url: settings.avatar_url,
          display_name: settings.display_name,
          enabled_on_mobile: settings.enabled_on_mobile,
          updated_at: settings.updated_at,
          updated_by: settings.updated_by,
          updated_by_email: settings.updated_by_email,
        },
        { onConflict: "id" }
      );
    } catch {
      // Non-fatal in offline/local preview; local JSON store preserves state cleanly.
    }
  }

  public async getSettings(): Promise<AiAssistantMobileSettings> {
    return this.hydrateFromSupabaseIfNeeded();
  }

  public async saveSettings(params: {
    payload: any;
    actor: MobileNavActor;
  }): Promise<{
    success: boolean;
    status: number;
    error?: string;
    errors?: string[];
    settings?: AiAssistantMobileSettings;
  }> {
    const validation = validateAiAssistantMobileSettingsPayload(params.payload);
    if (!validation.valid || !validation.sanitized) {
      return {
        success: false,
        status: 400,
        error: validation.errors[0] || "Invalid AI Assistant mobile settings.",
        errors: validation.errors,
      };
    }

    await this.hydrateFromSupabaseIfNeeded();
    const now = new Date().toISOString();
    const nextSettings: AiAssistantMobileSettings = {
      id: "default",
      avatar_url: validation.sanitized.avatar_url,
      display_name: validation.sanitized.display_name,
      enabled_on_mobile: validation.sanitized.enabled_on_mobile,
      updated_at: now,
      updated_by: params.actor.userId,
      updated_by_email: params.actor.email || null,
    };

    this.writeLocalStore(nextSettings);
    await this.persistToSupabase(nextSettings);

    return {
      success: true,
      status: 200,
      settings: nextSettings,
    };
  }

  public async resetSettings(actor: MobileNavActor): Promise<{
    success: boolean;
    status: number;
    settings: AiAssistantMobileSettings;
  }> {
    await this.hydrateFromSupabaseIfNeeded();
    const now = new Date().toISOString();
    const resetSettings: AiAssistantMobileSettings = {
      id: "default",
      avatar_url: null,
      display_name: "Maryam AI",
      enabled_on_mobile: true,
      updated_at: now,
      updated_by: actor.userId,
      updated_by_email: actor.email || null,
    };

    this.writeLocalStore(resetSettings);
    await this.persistToSupabase(resetSettings);

    return {
      success: true,
      status: 200,
      settings: resetSettings,
    };
  }

  public resetCacheForTests(): void {
    this.cache = null;
    this.initializedFromDb = false;
    try {
      if (fs.existsSync(STORE_PATH)) fs.unlinkSync(STORE_PATH);
    } catch {
      /* ignore */
    }
  }
}

export const aiAssistantMobileSettingsService = new AiAssistantMobileSettingsService();

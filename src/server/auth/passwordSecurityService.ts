import fs from "fs";
import path from "path";
import { serverSupabase } from "../supabase";

export interface PasswordRevocationRecord {
  userId: string;
  email?: string;
  minValidIatSec: number;
  passwordChangedAt: string;
}

const SENSITIVE_META_KEYS = [
  "password",
  "old_password",
  "oldPassword",
  "current_password",
  "currentPassword",
  "new_password",
  "newPassword",
  "temp_password",
  "tempPassword",
  "initial_password",
  "initialPassword",
  "raw_password",
  "plain_password",
  "password_hash",
  "credentials",
];

function decodeJwtPayload(token: string): Record<string, any> | null {
  try {
    const clean = token.replace(/^Bearer\s+/i, "").trim();
    const parts = clean.split(".");
    if (parts.length < 2) return null;
    const raw = Buffer.from(parts[1], "base64url").toString("utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export class PasswordSecurityService {
  private revocations = new Map<string, PasswordRevocationRecord>();
  private hydrated = false;
  private persistPath: string | null = null;

  constructor(customPersistPath?: string | null) {
    if (customPersistPath !== undefined) {
      this.persistPath = customPersistPath;
    } else if (process.env.VITEST !== "true" && process.env.NODE_ENV !== "test") {
      this.persistPath = path.resolve(process.cwd(), ".geflow-cache", "password-revocations.json");
    }
    this.hydrateFromDisk();
  }

  private hydrateFromDisk(): void {
    if (!this.persistPath) return;
    try {
      if (!fs.existsSync(this.persistPath)) return;
      const raw = fs.readFileSync(this.persistPath, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        for (const [uid, rec] of Object.entries(parsed)) {
          if (rec && typeof rec === "object" && typeof (rec as any).minValidIatSec === "number") {
            this.revocations.set(uid, rec as PasswordRevocationRecord);
          }
        }
      }
    } catch {
      /* non-fatal */
    }
  }

  private persistToDisk(): void {
    if (!this.persistPath) return;
    try {
      const dir = path.dirname(this.persistPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const data = Object.fromEntries(this.revocations.entries());
      fs.writeFileSync(this.persistPath, JSON.stringify(data, null, 2), "utf8");
    } catch {
      /* non-fatal */
    }
  }

  public async ensureHydrated(): Promise<void> {
    if (this.hydrated) return;
    this.hydrated = true;
    try {
      const { data: row } = await serverSupabase
        .from("platform_settings")
        .select("alerts")
        .eq("singleton", true)
        .limit(1)
        .maybeSingle();

      const stored = (row?.alerts as any)?.password_revocations;
      if (stored && typeof stored === "object") {
        for (const [uid, rec] of Object.entries(stored)) {
          if (rec && typeof rec === "object" && typeof (rec as any).minValidIatSec === "number") {
            const existing = this.revocations.get(uid);
            if (!existing || (rec as any).minValidIatSec > existing.minValidIatSec) {
              this.revocations.set(uid, rec as PasswordRevocationRecord);
            }
          }
        }
        this.persistToDisk();
      }
    } catch {
      /* fallback safely to disk/in-memory cache */
    }
  }

  public validatePasswordStrength(password: unknown): { valid: boolean; error?: string } {
    if (typeof password !== "string") {
      return { valid: false, error: "Password must be a non-empty string." };
    }
    if (password.length < 8) {
      return { valid: false, error: "Password must be at least 8 characters long." };
    }
    if (password.length > 128) {
      return { valid: false, error: "Password cannot exceed 128 characters." };
    }
    if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password)) {
      return {
        valid: false,
        error: "Password must include uppercase letters, lowercase letters, and at least one number.",
      };
    }
    return { valid: true };
  }

  public extractTokenIatSec(token: string): number | null {
    const payload = decodeJwtPayload(token);
    if (payload && typeof payload.iat === "number" && Number.isFinite(payload.iat)) {
      return payload.iat;
    }
    return null;
  }

  /**
   * Records a password change for `userId` and returns the revocation record.
   * Any JWT issued prior to `minValidIatSec` is rejected immediately on verification.
   */
  public async recordPasswordChange(params: {
    userId: string;
    email?: string;
    newTokenIatSec?: number | null;
  }): Promise<PasswordRevocationRecord> {
    const nowSec = Math.floor(Date.now() / 1000);
    const minValidIatSec =
      typeof params.newTokenIatSec === "number" && params.newTokenIatSec > 0
        ? params.newTokenIatSec
        : nowSec;

    const existing = this.revocations.get(params.userId);
    const finalMinIat = existing
      ? Math.max(existing.minValidIatSec, minValidIatSec)
      : minValidIatSec;

    const record: PasswordRevocationRecord = {
      userId: params.userId,
      email: params.email,
      minValidIatSec: finalMinIat,
      passwordChangedAt: new Date().toISOString(),
    };

    this.revocations.set(params.userId, record);
    this.persistToDisk();

    if (process.env.VITEST !== "true" && process.env.NODE_ENV !== "test") {
      try {
        const { data: row } = await serverSupabase
          .from("platform_settings")
          .select("id, alerts")
          .eq("singleton", true)
          .limit(1)
          .maybeSingle();

        const alerts = row?.alerts && typeof row.alerts === "object" ? { ...(row.alerts as any) } : {};
        const prevMap =
          alerts.password_revocations && typeof alerts.password_revocations === "object"
            ? { ...alerts.password_revocations }
            : {};
        prevMap[params.userId] = record;
        alerts.password_revocations = prevMap;

        if (row?.id) {
          await serverSupabase
            .from("platform_settings")
            .update({ alerts, updated_at: new Date().toISOString() })
            .eq("id", row.id);
        }
      } catch {
        /* local + memory revocation still active */
      }
    }

    return record;
  }

  /**
   * Returns true if the user's password was changed AFTER the token's `iat` (or if the token has no `iat`
   * after a password change has been recorded).
   */
  public isTokenRevoked(userId: string, token: string): boolean {
    if (!userId) return true;
    const rec = this.revocations.get(userId);
    if (!rec || rec.minValidIatSec <= 0) return false;
    const iat = this.extractTokenIatSec(token);
    if (iat === null) {
      // Once a user has changed their password, tokens without an issued-at timestamp are rejected
      return true;
    }
    return iat < rec.minValidIatSec;
  }

  public getRevocationRecord(userId: string): PasswordRevocationRecord | undefined {
    return this.revocations.get(userId);
  }

  /**
   * Scrubs any legacy/temporary password fields from auth user_metadata and profile/team caches.
   */
  public sanitizeUserMetadataObject(meta?: Record<string, any> | null): {
    cleaned: Record<string, any>;
    changed: boolean;
  } {
    const cleaned = { ...(meta || {}) };
    let changed = false;
    for (const key of SENSITIVE_META_KEYS) {
      if (key in cleaned) {
        delete cleaned[key];
        changed = true;
      }
    }
    if (typeof cleaned.avatar_url === "string" && (cleaned.avatar_url.startsWith("data:") || cleaned.avatar_url.length > 2048)) {
      delete cleaned.avatar_url;
      changed = true;
    }
    return { cleaned, changed };
  }

  public async scrubLegacyPasswordData(userId: string, existingMeta?: Record<string, any> | null): Promise<void> {
    try {
      const { cleaned, changed } = this.sanitizeUserMetadataObject(existingMeta);
      const nextMeta = {
        ...cleaned,
        password_changed_at: new Date().toISOString(),
      };
      if (changed || !existingMeta?.password_changed_at) {
        await serverSupabase.auth.admin.updateUserById(userId, {
          user_metadata: nextMeta,
        });
      }
    } catch {
      /* non-fatal */
    }

    // Best-effort clear any cached plaintext credentials in local team notification/invitation records
    try {
      const teamFile = path.resolve(process.cwd(), "data", "team.json");
      if (process.env.VITEST !== "true" && process.env.NODE_ENV !== "test" && fs.existsSync(teamFile)) {
        const raw = fs.readFileSync(teamFile, "utf8");
        const parsed = JSON.parse(raw);
        let modified = false;
        const scrubObj = (obj: any) => {
          if (!obj || typeof obj !== "object") return;
          for (const k of SENSITIVE_META_KEYS) {
            if (k in obj) {
              delete obj[k];
              modified = true;
            }
          }
          if (obj.credentials) {
            delete obj.credentials;
            modified = true;
          }
        };
        if (Array.isArray(parsed?.memberships)) parsed.memberships.forEach(scrubObj);
        if (Array.isArray(parsed?.invitations)) parsed.invitations.forEach(scrubObj);
        if (Array.isArray(parsed?.notifications)) parsed.notifications.forEach(scrubObj);
        if (modified) {
          fs.writeFileSync(teamFile, JSON.stringify(parsed, null, 2), "utf8");
        }
      }
    } catch {
      /* non-fatal */
    }
  }

  public resetForTests(): void {
    this.revocations.clear();
    this.hydrated = false;
  }
}

export const passwordSecurityService = new PasswordSecurityService();

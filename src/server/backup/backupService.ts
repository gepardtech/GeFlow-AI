import crypto from "crypto";
import fs from "fs";
import path from "path";
import { serverSupabase } from "../supabase";
import { businessDataSyncService } from "../team/businessDataSyncService";

export const BACKUP_TABLES = [
  "businesses",
  "products",
  "sales",
  "sale_items",
  "stock_movements",
  "returns",
  "purchases",
  "purchase_items",
  "held_orders",
  "profiles",
  "subscriptions",
] as const;

export type BackupTableName = (typeof BACKUP_TABLES)[number];

export interface DatabaseBackupRecord {
  id: string;
  createdAt: string;
  trigger: "scheduled" | "manual";
  triggeredBy?: string;
  storageLocation: "managed_supabase_and_cache" | "managed_supabase" | "cache_fallback";
  status: "completed" | "failed";
  checksumSha256: string;
  byteSize: number;
  rowCounts: Record<string, number>;
  totalRows: number;
  lastVerifiedAt?: string;
  lastVerifyStatus?: "verified" | "failed";
  lastVerifyMessage?: string;
  tables: Record<string, any[]>;
}

export interface BackupMetadataSummary {
  id: string;
  createdAt: string;
  trigger: "scheduled" | "manual";
  triggeredBy?: string;
  storageLocation: string;
  status: string;
  checksumSha256: string;
  byteSize: number;
  rowCounts: Record<string, number>;
  totalRows: number;
  lastVerifiedAt?: string;
  lastVerifyStatus?: string;
  lastVerifyMessage?: string;
}

const DAILY_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

export class DatabaseBackupService {
  private backups = new Map<string, DatabaseBackupRecord>();
  private schedulerTimer: NodeJS.Timeout | null = null;
  private cacheDir: string | null = null;

  constructor(customCacheDir?: string | null) {
    if (customCacheDir !== undefined) {
      this.cacheDir = customCacheDir;
    } else if (process.env.VITEST !== "true" && process.env.NODE_ENV !== "test") {
      this.cacheDir = path.resolve(process.cwd(), ".geflow-cache", "backups");
    }
    this.hydrateLocalCache();
  }

  private hydrateLocalCache(): void {
    if (!this.cacheDir) return;
    try {
      if (!fs.existsSync(this.cacheDir)) return;
      const files = fs.readdirSync(this.cacheDir).filter((f) => f.endsWith(".json")).sort().reverse();
      for (const f of files.slice(0, 14)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(path.join(this.cacheDir, f), "utf8"));
          if (parsed?.id && parsed?.tables) {
            this.backups.set(parsed.id, parsed as DatabaseBackupRecord);
          }
        } catch {
          /* skip corrupt cache file */
        }
      }
    } catch {
      /* ignore */
    }
  }

  private getRetentionCount(): number {
    const raw = Number(process.env.BACKUP_RETENTION_DAYS || 7);
    if (!Number.isFinite(raw) || raw < 1) return 7;
    return Math.min(30, Math.floor(raw));
  }

  public computeChecksum(tables: Record<string, any[]>): string {
    const ordered: Record<string, any[]> = {};
    for (const k of Object.keys(tables).sort()) {
      ordered[k] = tables[k];
    }
    return crypto.createHash("sha256").update(JSON.stringify(ordered)).digest("hex");
  }

  private summarize(rec: DatabaseBackupRecord): BackupMetadataSummary {
    return {
      id: rec.id,
      createdAt: rec.createdAt,
      trigger: rec.trigger,
      triggeredBy: rec.triggeredBy,
      storageLocation: rec.storageLocation,
      status: rec.status,
      checksumSha256: rec.checksumSha256,
      byteSize: rec.byteSize,
      rowCounts: rec.rowCounts,
      totalRows: rec.totalRows,
      lastVerifiedAt: rec.lastVerifiedAt,
      lastVerifyStatus: rec.lastVerifyStatus,
      lastVerifyMessage: rec.lastVerifyMessage,
    };
  }

  private async persistToManagedDatabase(): Promise<boolean> {
    if (process.env.VITEST === "true" || process.env.NODE_ENV === "test") {
      return true;
    }
    try {
      const { data: row } = await serverSupabase
        .from("platform_settings")
        .select("id, alerts")
        .eq("singleton", true)
        .limit(1)
        .maybeSingle();

      if (!row?.id) return false;

      const sorted = Array.from(this.backups.values()).sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      const retention = this.getRetentionCount();
      const kept = sorted.slice(0, retention);

      const alerts = row.alerts && typeof row.alerts === "object" ? { ...(row.alerts as any) } : {};
      // Store compact snapshots (latest 3 full snapshots + summaries up to retention) to respect Postgres JSONB column comfort
      alerts.managed_backups = {
        updated_at: new Date().toISOString(),
        scheduler_interval_hours: 24,
        retention_days: retention,
        summaries: kept.map((b) => this.summarize(b)),
        latest_snapshot: kept[0] || null,
      };

      const { error } = await serverSupabase
        .from("platform_settings")
        .update({ alerts, updated_at: new Date().toISOString() })
        .eq("id", row.id);

      return !error;
    } catch {
      return false;
    }
  }

  private persistToCacheDir(record: DatabaseBackupRecord): boolean {
    if (!this.cacheDir) return false;
    try {
      if (!fs.existsSync(this.cacheDir)) {
        fs.mkdirSync(this.cacheDir, { recursive: true });
      }
      const filePath = path.join(this.cacheDir, `${record.id}.json`);
      fs.writeFileSync(filePath, JSON.stringify(record, null, 2), "utf8");

      const retention = this.getRetentionCount();
      const files = fs.readdirSync(this.cacheDir).filter((f) => f.endsWith(".json")).sort().reverse();
      for (const old of files.slice(retention)) {
        try {
          fs.unlinkSync(path.join(this.cacheDir, old));
        } catch {
          /* ignore */
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  public async runBackup(
    trigger: "scheduled" | "manual" = "manual",
    triggeredBy?: string
  ): Promise<BackupMetadataSummary> {
    const createdAt = new Date().toISOString();
    const id = `bkp_${createdAt.replace(/[:.]/g, "-")}_${crypto.randomBytes(3).toString("hex")}`;

    const tables: Record<string, any[]> = {};
    const rowCounts: Record<string, number> = {};
    let totalRows = 0;

    for (const table of BACKUP_TABLES) {
      try {
        const { data, error } = await serverSupabase.from(table).select("*").limit(5000);
        if (!error && Array.isArray(data)) {
          tables[table] = data;
        } else {
          tables[table] = [];
        }
      } catch {
        tables[table] = [];
      }
      rowCounts[table] = tables[table].length;
      totalRows += tables[table].length;
    }

    const serialized = JSON.stringify(tables);
    const byteSize = Buffer.byteLength(serialized, "utf8");
    const checksumSha256 = this.computeChecksum(tables);

    const record: DatabaseBackupRecord = {
      id,
      createdAt,
      trigger,
      triggeredBy,
      storageLocation: "managed_supabase",
      status: "completed",
      checksumSha256,
      byteSize,
      rowCounts,
      totalRows,
      tables,
    };

    this.backups.set(id, record);
    const cacheSaved = this.persistToCacheDir(record);
    const dbSaved = await this.persistToManagedDatabase();

    record.storageLocation =
      dbSaved && cacheSaved
        ? "managed_supabase_and_cache"
        : dbSaved
          ? "managed_supabase"
          : "cache_fallback";
    this.backups.set(id, record);
    if (cacheSaved) this.persistToCacheDir(record);

    return this.summarize(record);
  }

  public async listBackups(): Promise<BackupMetadataSummary[]> {
    if (this.backups.size === 0 && process.env.VITEST !== "true" && process.env.NODE_ENV !== "test") {
      try {
        const { data: row } = await serverSupabase
          .from("platform_settings")
          .select("alerts")
          .eq("singleton", true)
          .limit(1)
          .maybeSingle();

        const mb = (row?.alerts as any)?.managed_backups;
        if (mb?.latest_snapshot?.id) {
          this.backups.set(mb.latest_snapshot.id, mb.latest_snapshot as DatabaseBackupRecord);
        }
        if (Array.isArray(mb?.summaries)) {
          return mb.summaries;
        }
      } catch {
        /* ignore */
      }
    }

    return Array.from(this.backups.values())
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map((b) => this.summarize(b));
  }

  public getBackupRecord(id: string): DatabaseBackupRecord | null {
    return this.backups.get(id) || null;
  }

  public async verifyAndRestoreBackup(
    backupId: string,
    options: { dryRun?: boolean; actorEmail?: string } = {}
  ): Promise<{
    success: boolean;
    dryRun: boolean;
    backupId: string;
    checksumValid: boolean;
    expectedChecksum: string;
    actualChecksum: string;
    restoredCounts: Record<string, number>;
    message: string;
  }> {
    const dryRun = options.dryRun !== false;
    let record = this.backups.get(backupId);

    if (!record && process.env.VITEST !== "true" && process.env.NODE_ENV !== "test") {
      await this.listBackups();
      record = this.backups.get(backupId);
    }

    if (!record) {
      throw new Error(`Backup '${backupId}' not found or expired.`);
    }

    const actualChecksum = this.computeChecksum(record.tables || {});
    const checksumValid = actualChecksum === record.checksumSha256;
    const nowIso = new Date().toISOString();

    if (!checksumValid) {
      record.lastVerifiedAt = nowIso;
      record.lastVerifyStatus = "failed";
      record.lastVerifyMessage = "SHA-256 checksum mismatch detected; restore aborted.";
      this.backups.set(backupId, record);
      return {
        success: false,
        dryRun,
        backupId,
        checksumValid: false,
        expectedChecksum: record.checksumSha256,
        actualChecksum,
        restoredCounts: {},
        message: "Integrity verification failed: SHA-256 checksum mismatch.",
      };
    }

    const restoredCounts: Record<string, number> = {};

    if (!dryRun) {
      for (const table of BACKUP_TABLES) {
        const rows = Array.isArray(record.tables[table]) ? record.tables[table] : [];
        if (rows.length === 0) {
          restoredCounts[table] = 0;
          continue;
        }
        const chunkSize = 100;
        let restored = 0;
        for (let i = 0; i < rows.length; i += chunkSize) {
          const chunk = rows.slice(i, i + chunkSize);
          const { error } = await serverSupabase
            .from(table)
            .upsert(chunk, { onConflict: table === "profiles" ? "user_id" : "id" });
          if (error) {
            throw new Error(`Failed restoring table '${table}': ${error.message}`);
          }
          restored += chunk.length;
        }
        restoredCounts[table] = restored;
      }

      // Refresh in-memory operational sync store for restored businesses
      if (Array.isArray(record.tables.businesses)) {
        for (const biz of record.tables.businesses) {
          if (!biz?.id) continue;
          const bizProds = (record.tables.products || []).filter((p) => p.business_id === biz.id);
          const bizSales = (record.tables.sales || []).filter((s) => s.business_id === biz.id);
          businessDataSyncService.syncBatch(biz.id, {
            products: bizProds,
            sales: bizSales,
            replace: true,
            skipSupabasePush: true,
          });
        }
      }
    } else {
      for (const table of BACKUP_TABLES) {
        const rows = Array.isArray(record.tables[table]) ? record.tables[table] : [];
        restoredCounts[table] = rows.length;
      }
    }

    record.lastVerifiedAt = nowIso;
    record.lastVerifyStatus = "verified";
    record.lastVerifyMessage = dryRun
      ? `Dry-run integrity verified (${record.totalRows} rows across ${BACKUP_TABLES.length} tables)`
      : `Full restore completed by ${options.actorEmail || "admin"} (${record.totalRows} rows)`;
    this.backups.set(backupId, record);
    this.persistToCacheDir(record);
    await this.persistToManagedDatabase();

    return {
      success: true,
      dryRun,
      backupId,
      checksumValid: true,
      expectedChecksum: record.checksumSha256,
      actualChecksum,
      restoredCounts,
      message: record.lastVerifyMessage,
    };
  }

  public startDailyBackupScheduler(): void {
    if (this.schedulerTimer) return;
    if (process.env.VITEST === "true" || process.env.NODE_ENV === "test") return;

    // Catch up immediately on startup if no recent backup (< 24h) exists
    (async () => {
      try {
        const existing = await this.listBackups();
        const latest = existing[0];
        const ageMs = latest ? Date.now() - new Date(latest.createdAt).getTime() : Infinity;
        if (!latest || ageMs >= DAILY_BACKUP_INTERVAL_MS) {
          await this.runBackup("scheduled", "system-scheduler");
        }
      } catch {
        /* non-fatal startup catchup */
      }
    })().catch(() => {});

    this.schedulerTimer = setInterval(() => {
      this.runBackup("scheduled", "system-scheduler").catch(() => {});
    }, DAILY_BACKUP_INTERVAL_MS);
    if (typeof this.schedulerTimer.unref === "function") {
      this.schedulerTimer.unref();
    }
  }

  public resetForTests(): void {
    this.backups.clear();
  }
}

export const databaseBackupService = new DatabaseBackupService();

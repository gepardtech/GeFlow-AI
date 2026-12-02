/**
 * GeFlow AI — Referral & Commission System Persistent Storage (v2)
 *
 * Manages all 16 authoritative referral entities with atomic write-rename
 * persistence, deterministic ledger helpers, and live Supabase synchronization hooks.
 */

import fs from "fs";
import path from "path";
import { serverSupabase } from "../supabase";
import { createCanonicalDefaultConfig } from "./referralConfigService";
import {
  ReferralAccount,
  ReferralAgentAutomationConfig,
  ReferralApplication,
  ReferralAttribution,
  ReferralAuditLog,
  ReferralCodeRecord,
  ReferralCommissionTransaction,
  ReferralNotification,
  ReferralPaymentEvent,
  ReferralPayoutAttempt,
  ReferralPayoutMethod,
  ReferralPlanTier,
  ReferralReportJobRecord,
  ReferralRiskAlert,
  ReferralRuleConfig,
  ReferralUserNotificationPrefs,
  ReferralWallet,
  ReferralWalletLedgerEntry,
  ReferralWithdrawalRequest,
} from "./referralTypes";

const DATA_DIR = path.join(process.cwd(), "data");
const DEFAULT_STORE_PATH = path.join(DATA_DIR, "referral_system_v2_data.json");

export interface SubscriptionSnapshot {
  userId: string;
  email?: string;
  username?: string;
  fullName?: string;
  plan: ReferralPlanTier;
  rawPlan?: string;
  status: string;
  updatedAt: string;
}

export interface ReferralStoreData {
  schemaVersion: string;
  applications: Record<string, ReferralApplication>;
  accounts: Record<string, ReferralAccount>; // key: userId
  codes: Record<string, ReferralCodeRecord>; // key: UPPERCASE code
  attributions: Record<string, ReferralAttribution>; // key: referredUserId
  configVersions: Record<string, ReferralRuleConfig>; // key: config id
  activeConfigId: string;
  commissionTransactions: Record<string, ReferralCommissionTransaction>; // key: id
  wallets: Record<string, ReferralWallet>; // key: userId
  walletLedger: ReferralWalletLedgerEntry[]; // immutable append-only ledger
  payoutMethods: Record<string, ReferralPayoutMethod>; // key: id
  withdrawals: Record<string, ReferralWithdrawalRequest>; // key: id
  payoutAttempts: Record<string, ReferralPayoutAttempt>; // key: id
  riskAlerts: Record<string, ReferralRiskAlert>; // key: id
  paymentEvents: Record<string, ReferralPaymentEvent>; // key: idempotencyKey
  auditLogs: ReferralAuditLog[];
  notifications: ReferralNotification[];
  userNotificationPrefs: Record<string, ReferralUserNotificationPrefs>;
  subscriptionSnapshots: Record<string, SubscriptionSnapshot>;
  agentConfigs: Record<string, ReferralAgentAutomationConfig>;
  reportJobs: ReferralReportJobRecord[];
  platformTimezone: string;
  lastUpdated: string;
}

function buildEmptyStore(): ReferralStoreData {
  const canonicalConfig = createCanonicalDefaultConfig();
  return {
    schemaVersion: "2.0.0",
    applications: {},
    accounts: {},
    codes: {},
    attributions: {},
    configVersions: {
      [canonicalConfig.id]: canonicalConfig,
    },
    activeConfigId: canonicalConfig.id,
    commissionTransactions: {},
    wallets: {},
    walletLedger: [],
    payoutMethods: {},
    withdrawals: {},
    payoutAttempts: {},
    riskAlerts: {},
    paymentEvents: {},
    auditLogs: [],
    notifications: [],
    userNotificationPrefs: {},
    subscriptionSnapshots: {},
    agentConfigs: {},
    reportJobs: [],
    platformTimezone: "UTC",
    lastUpdated: new Date().toISOString(),
  };
}

export class ReferralStorage {
  private data: ReferralStoreData = buildEmptyStore();
  private storePath: string = DEFAULT_STORE_PATH;
  private writeTimer: NodeJS.Timeout | null = null;
  private supabaseSyncTimer: NodeJS.Timeout | null = null;
  private hydrationPromise: Promise<void> | null = null;
  private hydrated = false;
  private isTestMode: boolean =
    process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);

  constructor(customPath?: string) {
    if (customPath) {
      this.storePath = customPath;
    } else if (this.isTestMode) {
      this.storePath = path.join(DATA_DIR, "referral_system_v2_test_data.json");
    }
    if (!this.isTestMode) {
      this.loadFromDisk();
      this.reconcileApprovedApplicationsAndAccounts();
    }
    this.ensureActiveConfig();
  }

  public resetInMemoryForTests(): void {
    if (this.writeTimer) {
      clearTimeout(this.writeTimer);
      this.writeTimer = null;
    }
    if (this.supabaseSyncTimer) {
      clearTimeout(this.supabaseSyncTimer);
      this.supabaseSyncTimer = null;
    }
    this.data = buildEmptyStore();
    this.ensureActiveConfig();
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      if (fs.existsSync(this.storePath)) {
        const raw = fs.readFileSync(this.storePath, "utf8");
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          const base = buildEmptyStore();
          this.data = {
            ...base,
            ...parsed,
            applications: parsed.applications || {},
            accounts: parsed.accounts || {},
            codes: parsed.codes || {},
            attributions: parsed.attributions || {},
            configVersions:
              parsed.configVersions && Object.keys(parsed.configVersions).length > 0
                ? parsed.configVersions
                : base.configVersions,
            activeConfigId: parsed.activeConfigId || base.activeConfigId,
            commissionTransactions: parsed.commissionTransactions || {},
            wallets: parsed.wallets || {},
            walletLedger: Array.isArray(parsed.walletLedger) ? parsed.walletLedger : [],
            payoutMethods: parsed.payoutMethods || {},
            withdrawals: parsed.withdrawals || {},
            payoutAttempts: parsed.payoutAttempts || {},
            riskAlerts: parsed.riskAlerts || {},
            paymentEvents: parsed.paymentEvents || {},
            auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
            notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
            userNotificationPrefs: parsed.userNotificationPrefs || {},
            subscriptionSnapshots: parsed.subscriptionSnapshots || {},
            agentConfigs: parsed.agentConfigs || {},
            reportJobs: Array.isArray(parsed.reportJobs) ? parsed.reportJobs : [],
            platformTimezone: parsed.platformTimezone || "UTC",
          };
        }
      }
      if (Object.keys(this.data.accounts).length === 0 && Object.keys(this.data.codes).length === 0) {
        const legacyPath = path.join(DATA_DIR, "referral_system_data.json");
        if (fs.existsSync(legacyPath)) {
          try {
            const legacyRaw = JSON.parse(fs.readFileSync(legacyPath, "utf8"));
            const now = new Date().toISOString();
            const legacyProfiles = (legacyRaw?.profiles || {}) as Record<string, any>;
            const legacyApps = (legacyRaw?.applications || {}) as Record<string, any>;

            for (const [uid, lp] of Object.entries(legacyProfiles)) {
              if (!lp || lp.status !== "active" || !lp.referralCode) continue;
              const codeKey = String(lp.referralCode).trim().toUpperCase();
              const plan = lp.subscriptionPlan === "yearly" || lp.subscriptionPlan === "lifetime" ? lp.subscriptionPlan : "monthly";
              this.data.accounts[uid] = {
                id: lp.id || `rac_${uid}`,
                userId: uid,
                email: lp.email || `${uid}@geflow.local`,
                username: String(lp.email || uid).split("@")[0],
                fullName: lp.fullName || String(lp.email || uid).split("@")[0],
                subscriptionPlan: plan,
                subscriptionStatus: "active",
                status: "active",
                activeCode: codeKey,
                referralLink: lp.referralLink
                  ? String(lp.referralLink).replace("/signup?ref=", "/pricing?ref=")
                  : `https://geflowai.com/pricing?ref=${codeKey}`,
                currentLevel: Number(lp.currentLevel || 1) as any,
                autoCalculatedLevel: Number(lp.currentLevel || 1) as any,
                manualOverride: null,
                levelHistory: [],
                qualifiedDirectReferrals: Number(lp.qualifiedDirectReferrals || 0),
                totalDirectAttributions: Number(lp.totalDirectReferrals || 0),
                riskStatus: "normal",
                approvedAt: lp.createdAt || now,
                approvedBy: "legacy_migration",
                createdAt: lp.createdAt || now,
                updatedAt: lp.updatedAt || now,
              };
              this.data.codes[codeKey] = {
                id: `rcd_leg_${uid}`,
                userId: uid,
                code: codeKey,
                isCustom: true,
                status: "active",
                attributedCount: Number(lp.totalDirectReferrals || 0),
                qualifiedCount: Number(lp.qualifiedDirectReferrals || 0),
                history: [],
                createdAt: lp.createdAt || now,
                updatedAt: lp.updatedAt || now,
              };
            }

            for (const [appKey, la] of Object.entries(legacyApps)) {
              if (!la || !la.id || !la.userId) continue;
              if (!this.data.applications[la.id]) {
                const plan = la.subscriptionPlan === "yearly" || la.subscriptionPlan === "lifetime" ? la.subscriptionPlan : "monthly";
                this.data.applications[la.id] = {
                  id: la.id,
                  userId: la.userId || appKey,
                  email: la.email || `${la.userId}@geflow.local`,
                  username: String(la.email || la.userId).split("@")[0],
                  fullName: la.fullName || String(la.email || la.userId).split("@")[0],
                  subscriptionPlan: plan,
                  subscriptionStatus: "active",
                  requestedCode: la.desiredCustomCode || undefined,
                  status: la.status || "pending",
                  reviewedBy: la.reviewedBy,
                  reviewedAt: la.reviewedAt,
                  reviewHistory: [],
                  createdAt: la.createdAt || now,
                  updatedAt: la.updatedAt || now,
                };
              }
            }
          } catch {
            /* ignore legacy parse fallback */
          }
        }
      }
    } catch (err) {
      console.warn("Notice loading referral v2 store from disk:", err);
    }
  }

  public async ensureHydrated(): Promise<void> {
    if (this.isTestMode || this.hydrated) return;
    if (!this.hydrationPromise) {
      this.hydrationPromise = this.hydrateFromDatabase()
        .catch((err) => {
          console.warn("Notice hydrating referral v2 store from Supabase:", err);
        })
        .finally(() => {
          this.hydrated = true;
        });
    }
    return this.hydrationPromise;
  }

  private async hydrateFromDatabase(): Promise<void> {
    if (this.isTestMode) return;
    const { data: row } = await serverSupabase
      .from("platform_settings")
      .select("id, system_timezone, alerts")
      .limit(1)
      .maybeSingle();

    if (row?.system_timezone) {
      this.data.platformTimezone = String(row.system_timezone);
    }

    const remote = (row?.alerts as any)?.referral_v2_state as Partial<ReferralStoreData> | undefined;
    if (remote && typeof remote === "object") {
      const base = buildEmptyStore();
      const mergeMap = <T>(remoteMap?: Record<string, T>, localMap?: Record<string, T>) => ({
        ...(remoteMap || {}),
        ...(localMap || {}),
      });

      this.data = {
        ...base,
        ...remote,
        ...this.data,
        applications: mergeMap(remote.applications, this.data.applications),
        accounts: mergeMap(remote.accounts, this.data.accounts),
        codes: mergeMap(remote.codes, this.data.codes),
        attributions: mergeMap(remote.attributions, this.data.attributions),
        configVersions:
          Object.keys(remote.configVersions || {}).length > 0 || Object.keys(this.data.configVersions || {}).length > 0
            ? { ...(remote.configVersions || {}), ...(this.data.configVersions || {}) }
            : base.configVersions,
        activeConfigId:
          this.data.activeConfigId && this.data.activeConfigId !== base.activeConfigId
            ? this.data.activeConfigId
            : remote.activeConfigId || this.data.activeConfigId || base.activeConfigId,
        commissionTransactions: mergeMap(remote.commissionTransactions, this.data.commissionTransactions),
        wallets: mergeMap(remote.wallets, this.data.wallets),
        walletLedger:
          this.data.walletLedger.length >= (remote.walletLedger?.length || 0)
            ? this.data.walletLedger
            : remote.walletLedger || [],
        payoutMethods: mergeMap(remote.payoutMethods, this.data.payoutMethods),
        withdrawals: mergeMap(remote.withdrawals, this.data.withdrawals),
        payoutAttempts: mergeMap(remote.payoutAttempts, this.data.payoutAttempts),
        riskAlerts: mergeMap(remote.riskAlerts, this.data.riskAlerts),
        paymentEvents: mergeMap(remote.paymentEvents, this.data.paymentEvents),
        auditLogs: this.dedupeById([
          ...(this.data.auditLogs || []),
          ...(Array.isArray(remote.auditLogs) ? remote.auditLogs : []),
        ]).slice(0, 5000),
        notifications: this.dedupeById([
          ...(this.data.notifications || []),
          ...(Array.isArray(remote.notifications) ? remote.notifications : []),
        ]).slice(0, 2000),
        userNotificationPrefs: mergeMap(remote.userNotificationPrefs, this.data.userNotificationPrefs),
        subscriptionSnapshots: mergeMap(remote.subscriptionSnapshots, this.data.subscriptionSnapshots),
        agentConfigs: mergeMap(remote.agentConfigs, this.data.agentConfigs),
        reportJobs: this.dedupeById([
          ...(this.data.reportJobs || []),
          ...(Array.isArray(remote.reportJobs) ? remote.reportJobs : []),
        ]).slice(0, 150),
        platformTimezone: row?.system_timezone ? String(row.system_timezone) : this.data.platformTimezone || remote.platformTimezone || "UTC",
      };
    }

    this.ensureActiveConfig();
    const repaired = this.reconcileApprovedApplicationsAndAccounts();
    if (repaired) {
      this.saveImmediate();
      await this.flushSupabaseSync();
    }
  }

  private dedupeById<T extends { id: string }>(items: T[]): T[] {
    const seen = new Set<string>();
    const out: T[] = [];
    for (const item of items) {
      if (!item?.id || seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
    return out;
  }

  /**
   * Self-healing guarantee: any approved ReferralApplication MUST have an active ReferralAccount
   * (unless explicitly suspended/closed), an active ReferralCodeRecord, and a ReferralWallet.
   */
  public reconcileApprovedApplicationsAndAccounts(): boolean {
    let changed = false;
    const now = new Date().toISOString();
    for (const app of Object.values(this.data.applications)) {
      if (app.status !== "approved") continue;
      const acct = this.data.accounts[app.userId];
      if (!acct) {
        const cleanSeed = String(app.username || app.fullName || app.email || "GEF")
          .replace(/[^a-zA-Z0-9]/g, "")
          .slice(0, 4)
          .toUpperCase() || "GEF";
        const codeCandidate =
          app.requestedCode && !this.data.codes[app.requestedCode.toUpperCase()]
            ? app.requestedCode.toUpperCase()
            : `${cleanSeed}-${app.userId.replace(/[^a-zA-Z0-9]/g, "").slice(-4).toUpperCase() || "0001"}`;
        const codeKey = codeCandidate.toUpperCase();
        if (!this.data.codes[codeKey]) {
          this.data.codes[codeKey] = {
            id: `rcd_reconcile_${app.userId}`,
            userId: app.userId,
            code: codeKey,
            isCustom: Boolean(app.requestedCode),
            status: "active",
            attributedCount: 0,
            qualifiedCount: 0,
            history: [
              {
                id: `ch_reconcile_${Date.now()}`,
                action: "created",
                newCode: codeKey,
                actorId: app.reviewedBy || "system",
                reason: "Recovered code record for approved application",
                timestamp: app.reviewedAt || now,
              },
            ],
            createdAt: app.reviewedAt || app.createdAt || now,
            updatedAt: now,
          };
        }
        this.data.accounts[app.userId] = {
          id: `rac_${app.userId}`,
          userId: app.userId,
          email: app.email,
          username: app.username,
          fullName: app.fullName,
          subscriptionPlan: app.subscriptionPlan === "free" ? "monthly" : app.subscriptionPlan,
          subscriptionStatus: app.subscriptionStatus || "active",
          status: "active",
          activeCode: codeKey,
          referralLink: `${(process.env.APP_URL || process.env.VITE_APP_URL || "https://geflowai.com").replace(/\/+$/, "")}/pricing?ref=${codeKey}`,
          currentLevel: 1,
          autoCalculatedLevel: 1,
          manualOverride: null,
          levelHistory: [],
          qualifiedDirectReferrals: 0,
          totalDirectAttributions: 0,
          riskStatus: "normal",
          approvedAt: app.reviewedAt || app.updatedAt || now,
          approvedBy: app.reviewedBy || "admin",
          createdAt: app.createdAt || now,
          updatedAt: now,
        };
        this.getOrCreateWallet(app.userId);
        changed = true;
      } else if (acct.status === "pending") {
        acct.status = "active";
        acct.approvedAt = acct.approvedAt || app.reviewedAt || now;
        acct.approvedBy = acct.approvedBy || app.reviewedBy || "admin";
        if (!acct.activeCode) {
          const userCodes = this.getCodesByUserId(app.userId);
          const requestedKey = app.requestedCode ? app.requestedCode.trim().toUpperCase() : "";
          const fallbackCode =
            userCodes[0]?.code ||
            (requestedKey && !this.data.codes[requestedKey] ? requestedKey : "") ||
            `${(app.username || "GEF").replace(/[^a-zA-Z0-9]/g, "").slice(0, 4).toUpperCase() || "GEF"}-${app.userId.slice(-4).toUpperCase()}`;
          acct.activeCode = fallbackCode;
          acct.referralLink = `${(process.env.APP_URL || process.env.VITE_APP_URL || "https://geflowai.com").replace(/\/+$/, "")}/pricing?ref=${fallbackCode}`;
          if (!this.data.codes[fallbackCode]) {
            this.data.codes[fallbackCode] = {
              id: `rcd_reconcile_${app.userId}`,
              userId: app.userId,
              code: fallbackCode,
              isCustom: Boolean(requestedKey && fallbackCode === requestedKey),
              status: "active",
              attributedCount: 0,
              qualifiedCount: 0,
              history: [],
              createdAt: now,
              updatedAt: now,
            };
          }
        }
        acct.updatedAt = now;
        this.getOrCreateWallet(app.userId);
        changed = true;
      }
    }
    return changed;
  }

  public saveImmediate(): void {
    if (this.isTestMode) return;
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      this.data.lastUpdated = new Date().toISOString();
      const tmpPath = `${this.storePath}.tmp.${process.pid}.${Date.now()}`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.data, null, 2), "utf8");
      fs.renameSync(tmpPath, this.storePath);
    } catch (err) {
      console.error("Failed persisting referral v2 store to disk:", err);
    }
    this.scheduleSupabaseStateSync();
  }

  public saveDebounced(): void {
    if (this.isTestMode) return;
    if (this.writeTimer) clearTimeout(this.writeTimer);
    this.writeTimer = setTimeout(() => {
      this.saveImmediate();
      this.writeTimer = null;
    }, 50);
  }

  private scheduleSupabaseStateSync(): void {
    if (this.isTestMode) return;
    if (this.supabaseSyncTimer) clearTimeout(this.supabaseSyncTimer);
    this.supabaseSyncTimer = setTimeout(() => {
      this.supabaseSyncTimer = null;
      void this.flushSupabaseSync();
    }, 120);
  }

  public async flushSupabaseSync(): Promise<void> {
    if (this.isTestMode) return;
    try {
      const { data: row } = await serverSupabase
        .from("platform_settings")
        .select("id, alerts")
        .limit(1)
        .maybeSingle();

      const existingAlerts =
        row?.alerts && typeof row.alerts === "object" ? { ...(row.alerts as Record<string, any>) } : {};

      existingAlerts.referral_v2_state = {
        ...this.data,
        auditLogs: this.data.auditLogs.slice(0, 600),
        notifications: this.data.notifications.slice(0, 400),
        reportJobs: this.data.reportJobs.slice(0, 80),
      };
      existingAlerts.referral_v2_summary = {
        version: this.data.schemaVersion,
        lastUpdated: new Date().toISOString(),
        profilesCount: Object.keys(this.data.accounts).length,
        approvedAccountsCount: Object.values(this.data.accounts).filter((a) => a.status === "active").length,
        activePolicyId: this.data.activeConfigId,
        commissionsCount: Object.keys(this.data.commissionTransactions).length,
        withdrawalsCount: Object.keys(this.data.withdrawals).length,
        applicationsCount: Object.keys(this.data.applications).length,
      };

      if (row?.id) {
        await serverSupabase
          .from("platform_settings")
          .update({ alerts: existingAlerts, updated_at: new Date().toISOString() })
          .eq("id", row.id);
      } else {
        await serverSupabase
          .from("platform_settings")
          .upsert(
            { singleton: true, alerts: existingAlerts, updated_at: new Date().toISOString() },
            { onConflict: "singleton" }
          );
      }
    } catch (err) {
      console.warn("Notice flushing referral v2 state to Supabase:", err);
    }
  }

  private ensureActiveConfig(): void {
    if (!this.data.activeConfigId || !this.data.configVersions[this.data.activeConfigId]) {
      const canonical = createCanonicalDefaultConfig();
      this.data.configVersions[canonical.id] = canonical;
      this.data.activeConfigId = canonical.id;
    }
  }

  // ==========================================
  // PLATFORM TIMEZONE & SUBSCRIPTION SNAPSHOTS
  // ==========================================
  public getPlatformTimezone(): string {
    return this.data.platformTimezone || "UTC";
  }

  public setPlatformTimezone(tz: string): void {
    this.data.platformTimezone = tz && tz.trim() ? tz.trim() : "UTC";
    this.saveDebounced();
  }

  public async refreshPlatformTimezoneFromDb(): Promise<string> {
    if (this.isTestMode) return this.data.platformTimezone || "UTC";
    try {
      const { data } = await serverSupabase
        .from("platform_settings")
        .select("system_timezone")
        .limit(1)
        .maybeSingle();
      if (data?.system_timezone) {
        this.data.platformTimezone = String(data.system_timezone);
        this.saveDebounced();
      }
    } catch {
      /* fallback to cached timezone */
    }
    return this.data.platformTimezone || "UTC";
  }

  public setSubscriptionSnapshot(snapshot: SubscriptionSnapshot): void {
    this.data.subscriptionSnapshots[snapshot.userId] = snapshot;
    this.saveDebounced();
  }

  public getSubscriptionSnapshot(userId: string): SubscriptionSnapshot | null {
    return this.data.subscriptionSnapshots[userId] || null;
  }

  // ==========================================
  // APPLICATIONS
  // ==========================================
  public saveApplication(app: ReferralApplication): ReferralApplication {
    this.data.applications[app.id] = app;
    this.saveImmediate();
    this.syncRowToSupabase("referral_applications", {
      id: app.id,
      user_id: app.userId,
      email: app.email,
      username: app.username,
      full_name: app.fullName,
      subscription_plan: app.subscriptionPlan,
      subscription_status: app.subscriptionStatus,
      requested_code: app.requestedCode || null,
      motivation: app.motivation || null,
      status: app.status,
      rejection_reason: app.rejectionReason || null,
      reviewed_by: app.reviewedBy || null,
      reviewed_at: app.reviewedAt || null,
      review_history: app.reviewHistory,
      created_at: app.createdAt,
      updated_at: app.updatedAt,
    });
    return app;
  }

  public getApplicationById(id: string): ReferralApplication | null {
    return this.data.applications[id] || null;
  }

  public getApplicationsByUser(userId: string): ReferralApplication[] {
    return Object.values(this.data.applications)
      .filter((a) => a.userId === userId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  public getLatestApplicationByUser(userId: string): ReferralApplication | null {
    return this.getApplicationsByUser(userId)[0] || null;
  }

  public getAllApplications(): ReferralApplication[] {
    return Object.values(this.data.applications).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  // ==========================================
  // ACCOUNTS
  // ==========================================
  public saveAccount(account: ReferralAccount): ReferralAccount {
    this.data.accounts[account.userId] = account;
    this.saveImmediate();
    this.syncRowToSupabase("referral_accounts", {
      id: account.id,
      user_id: account.userId,
      email: account.email,
      username: account.username,
      full_name: account.fullName,
      subscription_plan: account.subscriptionPlan,
      subscription_status: account.subscriptionStatus,
      status: account.status,
      active_code: account.activeCode,
      referral_link: account.referralLink,
      current_level: account.currentLevel,
      auto_calculated_level: account.autoCalculatedLevel,
      manual_override: account.manualOverride,
      level_history: account.levelHistory,
      qualified_direct_referrals: account.qualifiedDirectReferrals,
      total_direct_attributions: account.totalDirectAttributions,
      risk_status: account.riskStatus,
      approved_at: account.approvedAt || null,
      approved_by: account.approvedBy || null,
      suspended_at: account.suspendedAt || null,
      suspension_reason: account.suspensionReason || null,
      ineligibility_reason: account.ineligibilityReason || null,
      created_at: account.createdAt,
      updated_at: account.updatedAt,
    });
    return account;
  }

  public getAccountByUserId(userId: string): ReferralAccount | null {
    return this.data.accounts[userId] || null;
  }

  public getAllAccounts(): ReferralAccount[] {
    return Object.values(this.data.accounts).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  // ==========================================
  // CODES
  // ==========================================
  public saveCode(record: ReferralCodeRecord): ReferralCodeRecord {
    const key = record.code.trim().toUpperCase();
    this.data.codes[key] = { ...record, code: key };
    this.saveImmediate();
    this.syncRowToSupabase("referral_codes", {
      id: record.id,
      user_id: record.userId,
      code: key,
      is_custom: record.isCustom,
      status: record.status,
      attributed_count: record.attributedCount,
      qualified_count: record.qualifiedCount,
      history: record.history,
      created_at: record.createdAt,
      updated_at: record.updatedAt,
    });
    return this.data.codes[key];
  }

  public getCodeRecord(code: string): ReferralCodeRecord | null {
    if (!code) return null;
    return this.data.codes[code.trim().toUpperCase()] || null;
  }

  public getCodesByUserId(userId: string): ReferralCodeRecord[] {
    return Object.values(this.data.codes)
      .filter((c) => c.userId === userId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  public getAllCodes(): ReferralCodeRecord[] {
    return Object.values(this.data.codes).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  // ==========================================
  // ATTRIBUTIONS
  // ==========================================
  public saveAttribution(attr: ReferralAttribution): ReferralAttribution {
    this.data.attributions[attr.referredUserId] = attr;
    this.saveImmediate();
    this.syncRowToSupabase("referral_attributions", {
      id: attr.id,
      referred_user_id: attr.referredUserId,
      referred_email: attr.referredEmail || null,
      referred_username: attr.referredUsername || null,
      referrer_user_id: attr.referrerUserId,
      referral_code: attr.referralCode,
      source: attr.source,
      locked: attr.locked,
      referred_plan: attr.referredPlan || null,
      referred_subscription_status: attr.referredSubscriptionStatus || null,
      qualification_status: attr.qualificationStatus,
      qualified_at: attr.qualifiedAt || null,
      qualified_payment_id: attr.qualifiedPaymentId || null,
      reassignment_history: attr.reassignmentHistory,
      attributed_at: attr.attributedAt,
      created_at: attr.createdAt,
      updated_at: attr.updatedAt,
    });
    return attr;
  }

  public getAttributionByReferredUser(referredUserId: string): ReferralAttribution | null {
    return this.data.attributions[referredUserId] || null;
  }

  public getAttributionById(id: string): ReferralAttribution | null {
    return Object.values(this.data.attributions).find((a) => a.id === id) || null;
  }

  public getAttributionsByReferrer(referrerUserId: string): ReferralAttribution[] {
    return Object.values(this.data.attributions)
      .filter((a) => a.referrerUserId === referrerUserId)
      .sort((a, b) => new Date(b.attributedAt).getTime() - new Date(a.attributedAt).getTime());
  }

  public getAllAttributions(): ReferralAttribution[] {
    return Object.values(this.data.attributions).sort(
      (a, b) => new Date(b.attributedAt).getTime() - new Date(a.attributedAt).getTime()
    );
  }

  // ==========================================
  // CONFIGURATION & RULES
  // ==========================================
  public getActiveConfig(): ReferralRuleConfig {
    this.ensureActiveConfig();
    return this.data.configVersions[this.data.activeConfigId];
  }

  public getAllConfigVersions(): ReferralRuleConfig[] {
    return Object.values(this.data.configVersions).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  public saveNewActiveConfig(config: ReferralRuleConfig): ReferralRuleConfig {
    Object.values(this.data.configVersions).forEach((cfg) => {
      if (cfg.status === "active") {
        cfg.status = "superseded";
      }
    });
    this.data.configVersions[config.id] = { ...config, status: "active" };
    this.data.activeConfigId = config.id;
    this.saveImmediate();
    this.syncRowToSupabase("referral_rule_configs", {
      id: config.id,
      version: config.version,
      status: "active",
      config_payload: config,
      change_reason: config.changeReason,
      created_by: config.createdBy,
      created_at: config.createdAt,
    });
    return this.data.configVersions[config.id];
  }

  // ==========================================
  // COMMISSION TRANSACTIONS
  // ==========================================
  public saveCommissionTransaction(tx: ReferralCommissionTransaction): ReferralCommissionTransaction {
    this.data.commissionTransactions[tx.id] = tx;
    this.saveImmediate();
    this.syncRowToSupabase("referral_commission_transactions", {
      id: tx.id,
      payment_id: tx.paymentId,
      provider_event_id: tx.providerEventId || null,
      subscription_id: tx.subscriptionId || null,
      referrer_user_id: tx.referrerUserId,
      referred_user_id: tx.referredUserId,
      referred_customer_ref: tx.referredCustomerRef,
      referrer_plan_at_event: tx.referrerPlanAtEvent,
      referred_plan_at_event: tx.referredPlanAtEvent,
      commission_level: tx.commissionLevel,
      rate_bps: tx.rateBps,
      gross_amount_cents: tx.grossAmountCents,
      discount_amount_cents: tx.discountAmountCents,
      excluded_tax_cents: tx.excludedTaxCents,
      excluded_fee_cents: tx.excludedFeeCents,
      excluded_addon_cents: tx.excludedAddOnCents,
      eligible_base_cents: tx.eligibleBaseCents,
      commission_amount_cents: tx.commissionAmountCents,
      currency: tx.currency,
      config_version: tx.configVersion,
      status: tx.status,
      hold_until: tx.holdUntil,
      hold_reason: tx.holdReason || null,
      reversal_reason: tx.reversalReason || null,
      idempotency_key: tx.idempotencyKey,
      webhook_verified: tx.webhookVerified,
      attribution_id: tx.attributionId,
      created_at: tx.createdAt,
      available_at: tx.availableAt || null,
      reversed_at: tx.reversedAt || null,
      cancelled_at: tx.cancelledAt || null,
    });
    return tx;
  }

  public getCommissionTransaction(id: string): ReferralCommissionTransaction | null {
    return this.data.commissionTransactions[id] || null;
  }

  public getCommissionByIdempotencyKey(key: string): ReferralCommissionTransaction | null {
    return (
      Object.values(this.data.commissionTransactions).find((c) => c.idempotencyKey === key) || null
    );
  }

  public getCommissionsByPaymentId(paymentId: string): ReferralCommissionTransaction[] {
    return Object.values(this.data.commissionTransactions).filter((c) => c.paymentId === paymentId);
  }

  public getCommissionsByReferrer(userId: string): ReferralCommissionTransaction[] {
    return Object.values(this.data.commissionTransactions)
      .filter((c) => c.referrerUserId === userId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  public getAllCommissionTransactions(): ReferralCommissionTransaction[] {
    return Object.values(this.data.commissionTransactions).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  // ==========================================
  // WALLETS & IMMUTABLE LEDGER
  // ==========================================
  public getOrCreateWallet(userId: string): ReferralWallet {
    let wallet = this.data.wallets[userId];
    if (!wallet) {
      wallet = {
        id: `wal_${userId}`,
        userId,
        currency: "USD",
        pendingCents: 0,
        availableCents: 0,
        reservedCents: 0,
        totalEarnedCents: 0,
        totalWithdrawnCents: 0,
        totalReversedCents: 0,
        updatedAt: new Date().toISOString(),
      };
      this.data.wallets[userId] = wallet;
      this.saveDebounced();
    }
    return wallet;
  }

  public saveWallet(wallet: ReferralWallet): ReferralWallet {
    wallet.updatedAt = new Date().toISOString();
    this.data.wallets[wallet.userId] = wallet;
    this.saveImmediate();
    this.syncRowToSupabase("referral_wallets", {
      id: wallet.id,
      user_id: wallet.userId,
      currency: wallet.currency,
      pending_cents: wallet.pendingCents,
      available_cents: wallet.availableCents,
      reserved_cents: wallet.reservedCents,
      total_earned_cents: wallet.totalEarnedCents,
      total_withdrawn_cents: wallet.totalWithdrawnCents,
      total_reversed_cents: wallet.totalReversedCents,
      last_transaction_at: wallet.lastTransactionAt || null,
      updated_at: wallet.updatedAt,
    });
    return wallet;
  }

  public getAllWallets(): ReferralWallet[] {
    return Object.values(this.data.wallets);
  }

  public appendLedgerEntry(entry: ReferralWalletLedgerEntry): { inserted: boolean; entry: ReferralWalletLedgerEntry } {
    const existing = this.data.walletLedger.find((e) => e.idempotencyKey === entry.idempotencyKey);
    if (existing) {
      return { inserted: false, entry: existing };
    }
    this.data.walletLedger.push(entry);
    this.saveImmediate();
    this.syncRowToSupabase("referral_wallet_ledger", {
      id: entry.id,
      wallet_id: entry.walletId,
      user_id: entry.userId,
      entry_type: entry.entryType,
      amount_cents: entry.amountCents,
      currency: entry.currency,
      direction: entry.direction,
      bucket: entry.bucket,
      reference_type: entry.referenceType,
      reference_id: entry.referenceId,
      related_payment_id: entry.relatedPaymentId || null,
      description: entry.description,
      actor_id: entry.actorId,
      reason: entry.reason || null,
      idempotency_key: entry.idempotencyKey,
      created_at: entry.createdAt,
    });
    return { inserted: true, entry };
  }

  public getLedgerByUser(userId: string): ReferralWalletLedgerEntry[] {
    return this.data.walletLedger
      .filter((e) => e.userId === userId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  public getAllLedgerEntries(): ReferralWalletLedgerEntry[] {
    return [...this.data.walletLedger].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  // ==========================================
  // PAYOUT METHODS
  // ==========================================
  public savePayoutMethod(method: ReferralPayoutMethod): ReferralPayoutMethod {
    if (method.isDefault) {
      Object.values(this.data.payoutMethods).forEach((m) => {
        if (m.userId === method.userId && m.id !== method.id) {
          m.isDefault = false;
        }
      });
    }
    this.data.payoutMethods[method.id] = method;
    this.saveDebounced();
    this.syncRowToSupabase("referral_payout_methods", {
      id: method.id,
      user_id: method.userId,
      method_type: method.methodType,
      provider_key: method.providerKey,
      account_holder_name: method.accountHolderName,
      country_code: method.countryCode,
      currency: method.currency,
      masked_details: method.maskedDetails,
      details_summary: method.detailsSummary,
      protected_token_hash: method.protectedTokenHash,
      is_default: method.isDefault,
      verification_status: method.verificationStatus,
      verified_at: method.verifiedAt || null,
      created_at: method.createdAt,
      updated_at: method.updatedAt,
    });
    return method;
  }

  public getPayoutMethod(id: string): ReferralPayoutMethod | null {
    return this.data.payoutMethods[id] || null;
  }

  public getPayoutMethodsByUser(userId: string): ReferralPayoutMethod[] {
    return Object.values(this.data.payoutMethods)
      .filter((m) => m.userId === userId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  public getAllPayoutMethods(): ReferralPayoutMethod[] {
    return Object.values(this.data.payoutMethods).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  public deletePayoutMethod(id: string): boolean {
    const existing = this.data.payoutMethods[id];
    if (!existing) return false;
    const wasDefault = existing.isDefault;
    const ownerId = existing.userId;
    delete this.data.payoutMethods[id];

    if (wasDefault) {
      const remaining = this.getPayoutMethodsByUser(ownerId);
      if (remaining.length > 0) {
        remaining[0].isDefault = true;
        remaining[0].updatedAt = new Date().toISOString();
        this.savePayoutMethod(remaining[0]);
      }
    }

    this.saveDebounced();
    if (!this.isTestMode) {
      void Promise.resolve(serverSupabase.from("referral_payout_methods").delete().eq("id", id)).catch(() => {});
    }
    return true;
  }

  // ==========================================
  // WITHDRAWALS & PAYOUT ATTEMPTS
  // ==========================================
  public saveWithdrawal(w: ReferralWithdrawalRequest): ReferralWithdrawalRequest {
    this.data.withdrawals[w.id] = w;
    this.saveImmediate();
    this.syncRowToSupabase("referral_withdrawal_requests", {
      id: w.id,
      user_id: w.userId,
      wallet_id: w.walletId,
      amount_cents: w.amountCents,
      reserved_cents: w.reservedCents,
      currency: w.currency,
      payout_method_id: w.payoutMethodId,
      payout_method_snapshot: w.payoutMethodSnapshot,
      calendar_month_key: w.calendarMonthKey,
      platform_timezone: w.platformTimezone,
      status: w.status,
      risk_status: w.riskStatus,
      risk_check_summary: w.riskCheckSummary,
      validation_results: w.validationResults,
      request_date: w.requestDate,
      expected_processing_date: w.expectedProcessingDate,
      reviewed_by: w.reviewedBy || null,
      reviewed_at: w.reviewedAt || null,
      rejection_reason: w.rejectionReason || null,
      failure_reason: w.failureReason || null,
      provider_reference: w.providerReference || null,
      proof_evidence: w.proofEvidence || null,
      uncertain_state: Boolean(w.uncertainState),
      retry_count: w.retryCount,
      user_notes: w.userNotes || null,
      timeline: w.timeline,
      paid_at: w.paidAt || null,
      created_at: w.createdAt,
      updated_at: w.updatedAt,
    });
    return w;
  }

  public getWithdrawal(id: string): ReferralWithdrawalRequest | null {
    return this.data.withdrawals[id] || null;
  }

  public getWithdrawalsByUser(userId: string): ReferralWithdrawalRequest[] {
    return Object.values(this.data.withdrawals)
      .filter((w) => w.userId === userId)
      .sort((a, b) => new Date(b.requestDate).getTime() - new Date(a.requestDate).getTime());
  }

  public getAllWithdrawals(): ReferralWithdrawalRequest[] {
    return Object.values(this.data.withdrawals).sort(
      (a, b) => new Date(b.requestDate).getTime() - new Date(a.requestDate).getTime()
    );
  }

  public savePayoutAttempt(attempt: ReferralPayoutAttempt): ReferralPayoutAttempt {
    this.data.payoutAttempts[attempt.id] = attempt;
    this.saveDebounced();
    this.syncRowToSupabase("referral_payout_attempts", {
      id: attempt.id,
      withdrawal_id: attempt.withdrawalId,
      user_id: attempt.userId,
      provider_key: attempt.providerKey,
      mode: attempt.mode,
      amount_cents: attempt.amountCents,
      currency: attempt.currency,
      status: attempt.status,
      provider_transaction_id: attempt.providerTransactionId || null,
      proof_evidence: attempt.proofEvidence || null,
      provider_response_summary: attempt.providerResponseSummary || null,
      error_message: attempt.errorMessage || null,
      uncertain_state: attempt.uncertainState,
      reconciled: attempt.reconciled,
      idempotency_key: attempt.idempotencyKey,
      initiated_by: attempt.initiatedBy,
      created_at: attempt.createdAt,
      completed_at: attempt.completedAt || null,
    });
    return attempt;
  }

  public getPayoutAttemptsByWithdrawal(withdrawalId: string): ReferralPayoutAttempt[] {
    return Object.values(this.data.payoutAttempts)
      .filter((a) => a.withdrawalId === withdrawalId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  public getAllPayoutAttempts(): ReferralPayoutAttempt[] {
    return Object.values(this.data.payoutAttempts).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  // ==========================================
  // RISK ALERTS
  // ==========================================
  public saveRiskAlert(alert: ReferralRiskAlert): ReferralRiskAlert {
    this.data.riskAlerts[alert.id] = alert;
    this.saveImmediate();
    this.syncRowToSupabase("referral_risk_alerts", {
      id: alert.id,
      user_id: alert.userId,
      related_user_id: alert.relatedUserId || null,
      category: alert.category,
      risk_score: alert.riskScore,
      severity: alert.severity,
      triggered_rule: alert.triggeredRule,
      description: alert.description,
      evidence_references: alert.evidenceReferences,
      ai_assessment: alert.aiAssessment || null,
      human_notes: alert.humanNotes || null,
      assigned_reviewer: alert.assignedReviewer || null,
      status: alert.status,
      resolution_notes: alert.resolutionNotes || null,
      resolved_by: alert.resolvedBy || null,
      resolved_at: alert.resolvedAt || null,
      created_at: alert.createdAt,
      updated_at: alert.updatedAt,
    });
    return alert;
  }

  public getRiskAlert(id: string): ReferralRiskAlert | null {
    return this.data.riskAlerts[id] || null;
  }

  public getAllRiskAlerts(): ReferralRiskAlert[] {
    return Object.values(this.data.riskAlerts).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  // ==========================================
  // PAYMENT EVENTS & IDEMPOTENCY
  // ==========================================
  public savePaymentEvent(event: ReferralPaymentEvent): ReferralPaymentEvent {
    this.data.paymentEvents[event.idempotencyKey] = event;
    this.saveDebounced();
    this.syncRowToSupabase("referral_payment_events", {
      id: event.id,
      payment_id: event.paymentId,
      provider_event_id: event.providerEventId || null,
      user_id: event.userId,
      subscription_id: event.subscriptionId || null,
      referred_plan_tier: event.referredPlanTier,
      event_type: event.eventType,
      payment_status: event.paymentStatus,
      gross_amount_cents: event.grossAmountCents,
      discount_amount_cents: event.discountAmountCents,
      tax_cents: event.taxCents,
      fee_cents: event.feeCents,
      addon_cents: event.addOnCents,
      net_eligible_cents: event.netEligibleCents,
      currency: event.currency,
      webhook_signature_verified: event.webhookSignatureVerified,
      verification_status: event.verificationStatus,
      rejection_reason: event.rejectionReason || null,
      idempotency_key: event.idempotencyKey,
      commissions_created: event.commissionsCreated,
      created_at: event.createdAt,
    });
    return event;
  }

  public getPaymentEvent(idempotencyKey: string): ReferralPaymentEvent | null {
    return this.data.paymentEvents[idempotencyKey] || null;
  }

  public getAllPaymentEvents(): ReferralPaymentEvent[] {
    return Object.values(this.data.paymentEvents).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  // ==========================================
  // AUDIT LOGS
  // ==========================================
  public recordAuditLog(log: ReferralAuditLog): ReferralAuditLog {
    this.data.auditLogs.unshift(log);
    if (this.data.auditLogs.length > 5000) {
      this.data.auditLogs = this.data.auditLogs.slice(0, 5000);
    }
    this.saveDebounced();
    this.syncRowToSupabase("referral_audit_logs", {
      id: log.id,
      actor_id: log.actorId,
      actor_email: log.actorEmail || null,
      actor_type: log.actorType,
      action: log.action,
      entity_type: log.entityType,
      entity_id: log.entityId,
      previous_values: log.previousValues || null,
      new_values: log.newValues || null,
      reason: log.reason || null,
      correlation_id: log.correlationId || null,
      result: log.result,
      timestamp: log.timestamp,
    });
    return log;
  }

  public getAuditLogs(limit = 200): ReferralAuditLog[] {
    return this.data.auditLogs.slice(0, limit);
  }

  // ==========================================
  // NOTIFICATIONS & USER PREFERENCES
  // ==========================================
  public addNotification(notif: ReferralNotification): ReferralNotification {
    this.data.notifications.unshift(notif);
    if (this.data.notifications.length > 2000) {
      this.data.notifications = this.data.notifications.slice(0, 2000);
    }
    this.saveDebounced();
    this.syncRowToSupabase("referral_notifications", {
      id: notif.id,
      user_id: notif.userId,
      notification_type: notif.notificationType,
      title: notif.title,
      message: notif.message,
      reference_id: notif.referenceId || null,
      is_read: notif.isRead,
      created_at: notif.createdAt,
    });
    return notif;
  }

  public getNotificationsByUser(userId: string, limit = 50): ReferralNotification[] {
    return this.data.notifications.filter((n) => n.userId === userId).slice(0, limit);
  }

  public markNotificationRead(id: string, userId?: string): boolean {
    const found = this.data.notifications.find(
      (n) => n.id === id && (!userId || n.userId === userId)
    );
    if (!found) return false;
    found.isRead = true;
    this.saveDebounced();
    return true;
  }

  public markAllNotificationsRead(userId: string): number {
    let updated = 0;
    for (const n of this.data.notifications) {
      if (n.userId === userId && !n.isRead) {
        n.isRead = true;
        updated += 1;
      }
    }
    if (updated > 0) {
      this.saveDebounced();
    }
    return updated;
  }

  public getUserNotificationPrefs(userId: string): ReferralUserNotificationPrefs {
    return (
      this.data.userNotificationPrefs[userId] || {
        userId,
        emailAlerts: true,
        inAppAlerts: true,
        commissionUpdates: true,
        withdrawalUpdates: true,
        referralSignups: true,
        updatedAt: new Date().toISOString(),
      }
    );
  }

  public saveUserNotificationPrefs(prefs: ReferralUserNotificationPrefs): ReferralUserNotificationPrefs {
    const saved = { ...prefs, updatedAt: new Date().toISOString() };
    this.data.userNotificationPrefs[prefs.userId] = saved;
    this.saveDebounced();
    return saved;
  }

  // ==========================================
  // AGENT AUTOMATION CONFIGS & REPORT JOBS
  // ==========================================
  public getAgentConfig(agentId: string): ReferralAgentAutomationConfig | null {
    const clean = agentId.trim().toUpperCase();
    return this.data.agentConfigs[clean] || null;
  }

  public getAllAgentConfigs(): Record<string, ReferralAgentAutomationConfig> {
    return { ...this.data.agentConfigs };
  }

  public saveAgentConfig(config: ReferralAgentAutomationConfig): ReferralAgentAutomationConfig {
    const clean = config.agentId.trim().toUpperCase();
    const saved = { ...config, agentId: clean };
    this.data.agentConfigs[clean] = saved;
    this.saveImmediate();
    return saved;
  }

  public addReportJob(job: ReferralReportJobRecord): ReferralReportJobRecord {
    this.data.reportJobs.unshift(job);
    if (this.data.reportJobs.length > 150) {
      this.data.reportJobs = this.data.reportJobs.slice(0, 150);
    }
    this.saveDebounced();
    return job;
  }

  public getReportJobs(limit = 50): ReferralReportJobRecord[] {
    return this.data.reportJobs.slice(0, limit);
  }

  // ==========================================
  // DIAGNOSTICS & SAFE SUPABASE SYNC
  // ==========================================
  public getCounts(): Record<string, number> {
    return {
      applications: Object.keys(this.data.applications).length,
      accounts: Object.keys(this.data.accounts).length,
      codes: Object.keys(this.data.codes).length,
      attributions: Object.keys(this.data.attributions).length,
      configVersions: Object.keys(this.data.configVersions).length,
      commissionTransactions: Object.keys(this.data.commissionTransactions).length,
      wallets: Object.keys(this.data.wallets).length,
      walletLedger: this.data.walletLedger.length,
      payoutMethods: Object.keys(this.data.payoutMethods).length,
      withdrawals: Object.keys(this.data.withdrawals).length,
      payoutAttempts: Object.keys(this.data.payoutAttempts).length,
      riskAlerts: Object.keys(this.data.riskAlerts).length,
      paymentEvents: Object.keys(this.data.paymentEvents).length,
      auditLogs: this.data.auditLogs.length,
      notifications: this.data.notifications.length,
      agentConfigs: Object.keys(this.data.agentConfigs).length,
      reportJobs: this.data.reportJobs.length,
    };
  }

  private syncRowToSupabase(table: string, row: Record<string, unknown>): void {
    if (this.isTestMode) return;
    void Promise.resolve(serverSupabase.from(table).upsert(row)).catch(() => {
      // Non-fatal: remote SQL migration may not yet be applied in sandboxed previews;
      // full durable state is always persisted via platform_settings.alerts.referral_v2_state.
    });
  }
}

export const referralStorage = new ReferralStorage();

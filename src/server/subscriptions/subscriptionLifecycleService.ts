import crypto from "crypto";
import fs from "fs";
import path from "path";
import { bgSupabase, serverSupabase } from "../supabase";
import { normalizePlanTier, referralService } from "../referrals/referralService";
import { referralStorage } from "../referrals/referralStorage";

export type CanonicalPlanId = "free" | "standard" | "premium" | "lifetime";
export type PaidTierKey = "standard" | "premium";
export type BillingCycle = "monthly" | "yearly" | "lifetime" | "custom";
export type CustomDurationUnit = "days" | "months" | "years";

export type LifecycleStatus =
  | "active"
  | "trialing"
  | "renewal_due"
  | "renewal_processing"
  | "payment_failed"
  | "requires_action"
  | "past_due"
  | "expired"
  | "cancelled"
  | "refunded"
  | "lifetime"
  | "free";

export type ReminderType = "7d" | "3d" | "1d" | "on_expiry" | "after_expiry";

export type LifecycleEventType =
  | "subscription_activated"
  | "subscription_renewed"
  | "subscription_expiring_soon"
  | "renewal_reminder"
  | "renewal_checkout_required"
  | "automatic_renewal_processing"
  | "renewal_successful"
  | "renewal_failed"
  | "payment_requires_action"
  | "subscription_expired"
  | "downgraded_to_free"
  | "subscription_reactivated"
  | "auto_renew_enabled"
  | "auto_renew_disabled"
  | "cancellation_scheduled"
  | "payment_refunded"
  | "admin_review_correction";

export interface RenewalAttemptRecord {
  id: string;
  userId: string;
  subscriptionId: string;
  periodKey: string;
  attemptNumber: number;
  provider: "stripe" | "paypal" | "manual";
  paymentOrderId: string | null;
  status: "processing" | "succeeded" | "failed" | "requires_action" | "pending";
  amount: number;
  currency: string;
  failureCode?: string | null;
  failureReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SubscriptionLifecycleEvent {
  id: string;
  subscriptionId: string;
  userId: string;
  eventType: LifecycleEventType;
  planBefore: string | null;
  planAfter: string | null;
  cycle: BillingCycle | null;
  statusBefore: string | null;
  statusAfter: string | null;
  paymentOrderId?: string | null;
  amount?: number | null;
  currency?: string | null;
  reason?: string | null;
  metadata?: Record<string, any>;
  createdAt: string;
}

export interface SubscriptionUserNotification {
  id: string;
  userId: string;
  subscriptionId: string;
  eventType: LifecycleEventType;
  reminderType?: ReminderType | null;
  periodKey?: string | null;
  title: string;
  description: string;
  type: "billing" | "subscription";
  link: string;
  unread: boolean;
  readAt?: string | null;
  deliveryStatus: {
    inApp: "delivered";
    email: "not_configured" | "sent" | "failed";
    emailReason?: string;
  };
  metadata?: Record<string, any>;
  createdAt: string;
}

export interface UserSubscriptionLifecycleRecord {
  subscriptionId: string;
  userId: string;
  plan: CanonicalPlanId;
  paidTier: PaidTierKey | null;
  rawPlan: string;
  cycle: BillingCycle;
  status: LifecycleStatus;
  source: "checkout" | "admin_manual" | "auto_renew" | "system";
  startDate: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  expiryDate: string | null;
  nextRenewalDate: string | null;
  lastRenewalAt: string | null;
  lastPaymentAt: string | null;
  lastPaymentOrderId: string | null;
  amount: number;
  currency: string;
  autoRenew: boolean;
  recurringConsent: boolean;
  consentTimestamp: string | null;
  consentSource: string | null;
  provider: "stripe" | "paypal" | "admin_manual" | null;
  providerCustomerId: string | null;
  providerPaymentMethodId: string | null;
  paymentMethodLabel: string | null;
  cancelAtPeriodEnd: boolean;
  cancellationRequestedAt: string | null;
  cancellationEffectiveAt: string | null;
  upcomingCycle: "monthly" | "yearly" | null;
  expiredAt: string | null;
  downgradedAt: string | null;
  previousPaidPlan: CanonicalPlanId | null;
  previousPaidCycle: BillingCycle | null;
  previousExpiryDate: string | null;
  renewalAttemptCount: number;
  lastRenewalAttemptAt: string | null;
  lastLifecycleError: string | null;
  lastLifecycleProcessedAt: string | null;
  remindersSentByPeriod: Record<string, Record<string, string>>;
  isTrial?: boolean;
  customDurationValue?: number | null;
  customDurationUnit?: CustomDurationUnit | null;
  customDurationLabel?: string | null;
  updatedAt: string;
  createdAt: string;
}

export interface SchedulerRunSummary {
  id: string;
  triggerSource: "startup_catchup" | "interval" | "manual_admin" | "test";
  startedAt: string;
  finishedAt: string | null;
  status: "running" | "completed" | "failed" | "skipped_overlap";
  evaluatedCount: number;
  remindersSent: number;
  autoRenewedCount: number;
  failedRenewalsCount: number;
  expiredDowngradedCount: number;
  recoveredCount: number;
  errorMessage?: string | null;
}

interface LifecycleStoreShape {
  recordsByUserId: Record<string, UserSubscriptionLifecycleRecord>;
  history: UserSubscriptionLifecycleRecord[];
  events: SubscriptionLifecycleEvent[];
  notifications: SubscriptionUserNotification[];
  renewalAttempts: RenewalAttemptRecord[];
  schedulerRuns: SchedulerRunSummary[];
}

export const APPROVED_SUBSCRIPTION_GRACE_PERIOD_DAYS = 0;

export interface AutoRenewChargeResult {
  status: "SUCCEEDED" | "REQUIRES_ACTION" | "PENDING" | "FAILED";
  orderId?: string | null;
  captureId?: string | null;
  amountCents?: number;
  currency?: string;
  payerEmail?: string | null;
  paymentMethodLabel?: string | null;
  failureCode?: string | null;
  failureReason?: string | null;
  actionUrl?: string | null;
}

export type AutoRenewChargeExecutor = (params: {
  record: UserSubscriptionLifecycleRecord;
  periodKey: string;
  attemptNumber: number;
  amountCents: number;
  currency: string;
}) => Promise<AutoRenewChargeResult>;

let testStoreDirOverride: string | null = null;
let testNowProvider: (() => Date) | null = null;
let testAutoRenewExecutor: AutoRenewChargeExecutor | null = null;
let liveAutoRenewExecutor: AutoRenewChargeExecutor | null = null;
let schedulerIntervalHandle: NodeJS.Timeout | null = null;
let schedulerRunning = false;

const inFlightUserLocks = new Set<string>();
const MAX_STORED_EVENTS = 1000;
const MAX_STORED_NOTIFICATIONS = 1000;
const MAX_STORED_ATTEMPTS = 500;
const MAX_STORED_RUNS = 100;
const MAX_AUTO_RENEW_ATTEMPTS_PER_PERIOD = 2;

function isTestRuntime(): boolean {
  return Boolean(process.env.VITEST || process.env.NODE_ENV === "test");
}

export function getLifecycleNow(): Date {
  if (isTestRuntime() && testNowProvider) {
    return new Date(testNowProvider().getTime());
  }
  return new Date();
}

export function setLifecycleStoreDirForTests(dirPath: string | null): void {
  if (!isTestRuntime()) return;
  testStoreDirOverride = dirPath;
}

export function setLifecycleNowForTests(provider: (() => Date) | null): void {
  if (!isTestRuntime()) return;
  testNowProvider = provider;
}

export function setAutoRenewChargeExecutorForTests(executor: AutoRenewChargeExecutor | null): void {
  if (!isTestRuntime()) return;
  testAutoRenewExecutor = executor;
}

export function registerLiveAutoRenewChargeExecutor(executor: AutoRenewChargeExecutor): void {
  liveAutoRenewExecutor = executor;
}

function getStorePath(): string {
  const baseDir = testStoreDirOverride || path.join(process.cwd(), "data");
  return path.join(baseDir, "subscription_lifecycle_store.json");
}

function readStore(): LifecycleStoreShape {
  const filePath = getStorePath();
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    if (!fs.existsSync(filePath)) {
      return {
        recordsByUserId: {},
        history: [],
        events: [],
        notifications: [],
        renewalAttempts: [],
        schedulerRuns: [],
      };
    }
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8") || "{}");
    return {
      recordsByUserId: parsed.recordsByUserId && typeof parsed.recordsByUserId === "object" ? parsed.recordsByUserId : {},
      history: Array.isArray(parsed.history) ? parsed.history : [],
      events: Array.isArray(parsed.events) ? parsed.events : [],
      notifications: Array.isArray(parsed.notifications) ? parsed.notifications : [],
      renewalAttempts: Array.isArray(parsed.renewalAttempts) ? parsed.renewalAttempts : [],
      schedulerRuns: Array.isArray(parsed.schedulerRuns) ? parsed.schedulerRuns : [],
    };
  } catch {
    return {
      recordsByUserId: {},
      history: [],
      events: [],
      notifications: [],
      renewalAttempts: [],
      schedulerRuns: [],
    };
  }
}

function writeStore(store: LifecycleStoreShape): void {
  const filePath = getStorePath();
  try {
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    store.events = store.events.slice(0, MAX_STORED_EVENTS);
    store.notifications = store.notifications.slice(0, MAX_STORED_NOTIFICATIONS);
    store.renewalAttempts = store.renewalAttempts.slice(0, MAX_STORED_ATTEMPTS);
    store.schedulerRuns = store.schedulerRuns.slice(0, MAX_STORED_RUNS);
    fs.writeFileSync(filePath, JSON.stringify(store, null, 2), "utf8");
  } catch (err) {
    console.warn("Notice persisting subscription lifecycle store:", err);
  }
}

/**
 * Deterministic UTC calendar-day arithmetic preserving exact time-of-day.
 */
export function addCalendarDaysUTC(baseInput: Date | string, days: number): Date {
  const base = typeof baseInput === "string" ? new Date(baseInput) : new Date(baseInput.getTime());
  return new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
}

/**
 * Deterministic UTC calendar-month arithmetic clamping month-end days
 * (e.g., Jan 31 + 1 month -> Feb 28 in non-leap year, Feb 29 in leap year).
 */
export function addCalendarMonthsUTC(baseInput: Date | string, months: number): Date {
  const base = typeof baseInput === "string" ? new Date(baseInput) : new Date(baseInput.getTime());
  const origYear = base.getUTCFullYear();
  const origMonth = base.getUTCMonth();
  const origDay = base.getUTCDate();
  const hours = base.getUTCHours();
  const minutes = base.getUTCMinutes();
  const seconds = base.getUTCSeconds();
  const ms = base.getUTCMilliseconds();

  const totalMonths = origMonth + months;
  const targetYear = origYear + Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(origDay, daysInTargetMonth);

  return new Date(Date.UTC(targetYear, targetMonth, clampedDay, hours, minutes, seconds, ms));
}

/**
 * Deterministic UTC calendar-year arithmetic clamping Feb 29 -> Feb 28 on non-leap years.
 */
export function addCalendarYearsUTC(baseInput: Date | string, years: number): Date {
  return addCalendarMonthsUTC(baseInput, years * 12);
}

export function computeCustomPeriodEndUTC(
  startInput: Date | string,
  value: number,
  unit: CustomDurationUnit
): string {
  const cleanVal = Math.max(1, Math.floor(Number(value) || 1));
  if (unit === "days") {
    return addCalendarDaysUTC(startInput, cleanVal).toISOString();
  }
  if (unit === "years") {
    return addCalendarYearsUTC(startInput, cleanVal).toISOString();
  }
  return addCalendarMonthsUTC(startInput, cleanVal).toISOString();
}

export function formatCustomDurationLabel(value: number, unit: CustomDurationUnit): string {
  const cleanVal = Math.max(1, Math.floor(Number(value) || 1));
  const singular = unit === "days" ? "Day" : unit === "years" ? "Year" : "Month";
  const plural = unit === "days" ? "Days" : unit === "years" ? "Years" : "Months";
  return `${cleanVal} ${cleanVal === 1 ? singular : plural}`;
}

export function computePeriodEndUTC(
  startInput: Date | string,
  cycle: BillingCycle,
  customDuration?: { value: number; unit: CustomDurationUnit } | null
): string | null {
  if (cycle === "lifetime") return null;
  if (cycle === "custom") {
    if (customDuration && customDuration.value >= 1) {
      return computeCustomPeriodEndUTC(startInput, customDuration.value, customDuration.unit);
    }
    return addCalendarMonthsUTC(startInput, 1).toISOString();
  }
  const dt = cycle === "yearly" ? addCalendarYearsUTC(startInput, 1) : addCalendarMonthsUTC(startInput, 1);
  return dt.toISOString();
}

export function normalizeCanonicalPlanId(rawPlan?: string | null, rawCycle?: string | null): CanonicalPlanId {
  const p = String(rawPlan || "").toLowerCase().trim();
  const c = String(rawCycle || "").toLowerCase().trim();
  if (!p || p === "free") return "free";
  if (c === "lifetime" || p === "lifetime" || p === "unlimited" || p.endsWith("_lifetime")) {
    return "lifetime";
  }
  if (p.includes("premium") || p === "pro" || p.startsWith("pro_")) return "premium";
  if (p.includes("standard")) return "standard";
  return "free";
}

export function normalizeBillingCycle(rawPlan?: string | null, rawCycle?: string | null): BillingCycle {
  const p = String(rawPlan || "").toLowerCase().trim();
  const c = String(rawCycle || "").toLowerCase().trim();
  if (c === "lifetime" || p === "lifetime" || p === "unlimited" || p.includes("lifetime")) {
    return "lifetime";
  }
  if (c === "yearly" || c === "annual" || p.includes("yearly")) {
    return "yearly";
  }
  if (c === "custom" || p.includes("custom") || p.includes("trial")) {
    return "custom";
  }
  return "monthly";
}

export function formatCanonicalPlanSlug(
  plan: CanonicalPlanId,
  cycle: BillingCycle,
  paidTier?: PaidTierKey | null
): string {
  if (plan === "free") return "free";
  if (plan === "lifetime" || cycle === "lifetime") {
    return paidTier === "standard" ? "standard_lifetime" : "premium_lifetime";
  }
  if (cycle === "custom") {
    return `${plan}_custom`;
  }
  return `${plan}_${cycle === "yearly" ? "yearly" : "monthly"}`;
}

export function getNotificationChannelCapabilities() {
  const hasSmtp = Boolean(
    process.env.SMTP_HOST ||
      process.env.RESEND_API_KEY ||
      process.env.SENDGRID_API_KEY ||
      process.env.MAILGUN_API_KEY
  );
  return {
    inApp: true,
    bell: true,
    emailConfigured: hasSmtp,
    emailProvider: hasSmtp ? "configured_env" : null,
    emailStatus: hasSmtp ? ("configured" as const) : ("not_configured" as const),
    gracePeriodDays: APPROVED_SUBSCRIPTION_GRACE_PERIOD_DAYS,
    gracePeriodPolicyStatus: "not_defined_strict_expiry" as const,
  };
}

function buildPeriodKey(record: Pick<UserSubscriptionLifecycleRecord, "subscriptionId" | "currentPeriodEnd" | "expiryDate">): string {
  const end = record.currentPeriodEnd || record.expiryDate || "no-end";
  return `${record.subscriptionId || "sub"}::${end.slice(0, 10)}`;
}

async function withUserLifecycleLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const deadline = Date.now() + 5000;
  while (inFlightUserLocks.has(userId)) {
    if (Date.now() > deadline) {
      throw new Error(`Lifecycle lock timeout for user ${userId}`);
    }
    await new Promise((r) => setTimeout(r, 15));
  }
  inFlightUserLocks.add(userId);
  try {
    return await fn();
  } finally {
    inFlightUserLocks.delete(userId);
  }
}

function appendEvent(
  store: LifecycleStoreShape,
  ev: Omit<SubscriptionLifecycleEvent, "id" | "createdAt"> & { id?: string; createdAt?: string }
): SubscriptionLifecycleEvent {
  const record: SubscriptionLifecycleEvent = {
    id: ev.id || `subev_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
    subscriptionId: ev.subscriptionId,
    userId: ev.userId,
    eventType: ev.eventType,
    planBefore: ev.planBefore,
    planAfter: ev.planAfter,
    cycle: ev.cycle,
    statusBefore: ev.statusBefore,
    statusAfter: ev.statusAfter,
    paymentOrderId: ev.paymentOrderId || null,
    amount: ev.amount ?? null,
    currency: ev.currency || null,
    reason: ev.reason || null,
    metadata: ev.metadata || {},
    createdAt: ev.createdAt || getLifecycleNow().toISOString(),
  };
  store.events.unshift(record);
  void bestEffortInsertSupabaseEvent(record);
  return record;
}

async function bestEffortInsertSupabaseEvent(record: SubscriptionLifecycleEvent): Promise<void> {
  try {
    await serverSupabase.from("subscription_lifecycle_events").insert({
      id: record.id,
      subscription_id: record.subscriptionId,
      user_id: record.userId,
      event_type: record.eventType,
      plan_before: record.planBefore,
      plan_after: record.planAfter,
      cycle: record.cycle,
      status_before: record.statusBefore,
      status_after: record.statusAfter,
      payment_order_id: record.paymentOrderId,
      amount: record.amount,
      currency: record.currency,
      reason: record.reason,
      metadata: record.metadata || {},
      created_at: record.createdAt,
    });
  } catch {
    /* local store preserves audit log if Postgres migration not yet applied */
  }
}

function dispatchLifecycleNotification(
  store: LifecycleStoreShape,
  params: {
    userId: string;
    subscriptionId: string;
    eventType: LifecycleEventType;
    reminderType?: ReminderType | null;
    periodKey?: string | null;
    title: string;
    description: string;
    metadata?: Record<string, any>;
    dedupeKey?: string;
  }
): SubscriptionUserNotification | null {
  if (params.dedupeKey) {
    const exists = store.notifications.some(
      (n) =>
        n.userId === params.userId &&
        n.metadata?.dedupeKey &&
        n.metadata.dedupeKey === params.dedupeKey
    );
    if (exists) return null;
  }

  const caps = getNotificationChannelCapabilities();
  const nowIso = getLifecycleNow().toISOString();
  const notif: SubscriptionUserNotification = {
    id: `subnotif_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`,
    userId: params.userId,
    subscriptionId: params.subscriptionId,
    eventType: params.eventType,
    reminderType: params.reminderType || null,
    periodKey: params.periodKey || null,
    title: params.title,
    description: params.description,
    type: "billing",
    link: "/dashboard/subscription",
    unread: true,
    readAt: null,
    deliveryStatus: {
      inApp: "delivered",
      email: caps.emailConfigured ? "not_configured" : "not_configured",
      emailReason: caps.emailConfigured
        ? "Server email provider integration pending SMTP dispatch hook."
        : "No outbound SMTP/email provider is configured in environment.",
    },
    metadata: {
      ...(params.metadata || {}),
      ...(params.dedupeKey ? { dedupeKey: params.dedupeKey } : {}),
    },
    createdAt: nowIso,
  };
  store.notifications.unshift(notif);

  // Best-effort mirror to notifications table (non-blocking)
  void (async () => {
    try {
      await serverSupabase.from("notifications").insert({
        user_id: params.userId,
        title: notif.title,
        message: notif.description,
        type: "billing",
        read: false,
        created_at: nowIso,
      });
    } catch {
      /* ignore schema mismatch */
    }
  })();

  return notif;
}

const SAFE_SUBSCRIPTION_USER_ID_RE = /^[a-zA-Z0-9_-]{4,128}$/;

function isMissingColumnError(err: any): boolean {
  const msg = String(err?.message || err?.details || err?.hint || "").toLowerCase();
  const code = String(err?.code || "");
  return (
    code === "42703" ||
    code === "PGRST204" ||
    (msg.includes("column") && (msg.includes("does not exist") || msg.includes("schema cache") || msg.includes("could not find")))
  );
}

async function insertSubscriptionSafe(dbClient: any, row: Record<string, any>): Promise<{ error: any }> {
  const first = await dbClient.from("subscriptions").insert(row);
  if (!first?.error) return { error: null };
  if (isMissingColumnError(first.error)) {
    const coreRow: Record<string, any> = {
      owner_user_id: row.owner_user_id,
      tier: row.tier,
      cycle: row.cycle,
      status: row.status,
      amount: row.amount ?? 0,
      next_billing_date: row.next_billing_date ?? null,
      created_at: row.created_at || new Date().toISOString(),
      updated_at: row.updated_at || new Date().toISOString(),
    };
    const retry = await dbClient.from("subscriptions").insert(coreRow);
    return { error: retry?.error || null };
  }
  return { error: first.error };
}

async function updateSubscriptionsSafe(
  dbClient: any,
  ownerUserId: string,
  fromStatuses: string[],
  patch: Record<string, any>
): Promise<{ error: any }> {
  const first = await dbClient
    .from("subscriptions")
    .update(patch)
    .eq("owner_user_id", ownerUserId)
    .in("status", fromStatuses);
  if (!first?.error) return { error: null };
  if (isMissingColumnError(first.error)) {
    const corePatch: Record<string, any> = {
      status: patch.status,
      updated_at: patch.updated_at || new Date().toISOString(),
    };
    if (patch.next_billing_date !== undefined) corePatch.next_billing_date = patch.next_billing_date;
    if (patch.cycle !== undefined) corePatch.cycle = patch.cycle;
    if (patch.tier !== undefined) corePatch.tier = patch.tier;
    if (patch.amount !== undefined) corePatch.amount = patch.amount;
    const retry = await dbClient
      .from("subscriptions")
      .update(corePatch)
      .eq("owner_user_id", ownerUserId)
      .in("status", fromStatuses);
    return { error: retry?.error || null };
  }
  return { error: first.error };
}

async function syncUserPlanAndSubscriptionToDatabases(params: {
  userId: string;
  profilePlanSlug: string;
  subStatusUpdate?: {
    fromStatuses?: string[];
    newStatus: string;
    nextBillingDate?: string | null;
    cycle?: BillingCycle;
    tier?: string;
    amount?: number;
    expiredAt?: string | null;
    downgradedAt?: string | null;
  };
  updateAuthMetadata?: boolean;
}): Promise<void> {
  const nowIso = getLifecycleNow().toISOString();
  const safeIdFilter = SAFE_SUBSCRIPTION_USER_ID_RE.test(params.userId)
    ? `user_id.eq.${params.userId},id.eq.${params.userId}`
    : null;

  const updateProfile = (dbClient: any) => {
    const q = dbClient.from("profiles").update({ plan: params.profilePlanSlug, updated_at: nowIso });
    return safeIdFilter ? q.or(safeIdFilter) : q.eq("user_id", params.userId);
  };

  const tasks: Promise<any>[] = [
    Promise.resolve(updateProfile(serverSupabase)),
    Promise.resolve(updateProfile(bgSupabase)),
  ];

  if (params.updateAuthMetadata !== false) {
    tasks.push(
      serverSupabase.auth.admin
        .getUserById(params.userId)
        .then(({ data }) => {
          const existingMeta = { ...(data?.user?.user_metadata || {}) } as Record<string, any>;
          if (
            typeof existingMeta.avatar_url === "string" &&
            (existingMeta.avatar_url.startsWith("data:") || existingMeta.avatar_url.length > 1024)
          ) {
            delete existingMeta.avatar_url;
          }
          return serverSupabase.auth.admin.updateUserById(params.userId, {
            user_metadata: {
              ...existingMeta,
              plan: params.profilePlanSlug,
            },
          });
        })
        .catch(() => {})
    );
  }

  if (params.subStatusUpdate) {
    const upd = params.subStatusUpdate;
    const patch: Record<string, any> = {
      status: upd.newStatus,
      updated_at: nowIso,
    };
    if (upd.nextBillingDate !== undefined) patch.next_billing_date = upd.nextBillingDate;
    if (upd.cycle) patch.cycle = upd.cycle;
    if (upd.tier) patch.tier = upd.tier;
    if (upd.amount !== undefined) patch.amount = upd.amount;
    if (upd.expiredAt !== undefined) patch.expired_at = upd.expiredAt;
    if (upd.downgradedAt !== undefined) patch.downgrade_processed_at = upd.downgradedAt;

    const statuses =
      upd.fromStatuses && upd.fromStatuses.length > 0
        ? upd.fromStatuses
        : ["active", "trialing", "past_due", "renewal_due", "requires_action"];
    tasks.push(
      updateSubscriptionsSafe(serverSupabase, params.userId, statuses, patch),
      updateSubscriptionsSafe(bgSupabase, params.userId, statuses, patch)
    );
  }

  await Promise.allSettled(tasks);
}

async function resolveStandardRenewalQuote(
  plan: PaidTierKey,
  cycle: "monthly" | "yearly"
): Promise<{ amountCents: number; currency: string }> {
  const defaults: Record<PaidTierKey, Record<"monthly" | "yearly", number>> = {
    standard: { monthly: 9.99, yearly: 49.99 },
    premium: { monthly: 19.99, yearly: 149.99 },
  };
  let basePrice = defaults[plan][cycle];
  let taxPercentage = 0;

  try {
    const [{ data: planRow }, { data: paySettings }] = await Promise.all([
      serverSupabase.from("pricing_plans").select("*").eq("plan_key", plan).maybeSingle(),
      serverSupabase.from("payment_settings").select("tax_percentage").limit(1).maybeSingle(),
    ]);
    if (planRow) {
      if (cycle === "monthly" && Number(planRow.monthly_price) > 0) basePrice = Number(planRow.monthly_price);
      if (cycle === "yearly" && Number(planRow.yearly_price) > 0) basePrice = Number(planRow.yearly_price);
    }
    if (paySettings && Number(paySettings.tax_percentage) > 0) {
      taxPercentage = Number(paySettings.tax_percentage);
    }
  } catch {
    /* fallback to defaults */
  }

  const subtotalCents = Math.max(100, Math.round(basePrice * 100));
  const taxCents = Math.round(subtotalCents * (taxPercentage / 100));
  return {
    amountCents: subtotalCents + taxCents,
    currency: "USD",
  };
}

async function hydrateRecordFromSupabaseIfNeeded(
  userId: string,
  userEmail?: string | null
): Promise<{
  isAdmin: boolean;
  email: string | null;
  fullName: string | null;
  liveSubRow: any | null;
  profileRow: any | null;
}> {
  let email = userEmail || null;
  let fullName: string | null = null;
  let isAdmin = String(email || "").toLowerCase() === "gepardwebs@gmail.com";

  let liveSubRow: any | null = null;
  let profileRow: any | null = null;

  try {
    const [profRes, bgProfRes, subRes, bgSubRes, roleRes] = await Promise.all([
      serverSupabase
        .from("profiles")
        .select("user_id, email, full_name, plan, status")
        .eq("user_id", userId)
        .maybeSingle(),
      bgSupabase
        .from("profiles")
        .select("user_id, email, full_name, plan, status")
        .eq("user_id", userId)
        .maybeSingle(),
      serverSupabase
        .from("subscriptions")
        .select("*")
        .eq("owner_user_id", userId)
        .order("created_at", { ascending: false })
        .limit(5),
      bgSupabase
        .from("subscriptions")
        .select("*")
        .eq("owner_user_id", userId)
        .order("created_at", { ascending: false })
        .limit(5),
      serverSupabase
        .from("user_roles")
        .select("role")
        .eq("user_id", userId)
        .eq("role", "admin")
        .maybeSingle(),
    ]);

    profileRow = profRes.data || bgProfRes.data || null;
    if (!email && profileRow?.email) email = profileRow.email;
    if (profileRow?.full_name) fullName = profileRow.full_name;
    if (String(email || "").toLowerCase() === "gepardwebs@gmail.com" || roleRes.data?.role === "admin") {
      isAdmin = true;
    }

    const toArr = (v: any) => (Array.isArray(v) ? v : v ? [v] : []);
    const allSubs = [...toArr(subRes.data), ...toArr(bgSubRes.data)].sort((a, b) => {
      const aMs = new Date(a?.updated_at || a?.created_at || 0).getTime() || 0;
      const bMs = new Date(b?.updated_at || b?.created_at || 0).getTime() || 0;
      return bMs - aMs;
    });
    // Prefer newest active/trialing subscription first; otherwise newest past-due/expired row
    liveSubRow =
      allSubs.find((s) => s.status === "active" || s.status === "trialing") ||
      allSubs.find((s) => s.status === "past_due" || s.status === "renewal_due" || s.status === "requires_action") ||
      allSubs[0] ||
      null;
  } catch {
    /* fallback to store only */
  }

  return { isAdmin, email, fullName, liveSubRow, profileRow };
}

function buildRecordFromSupabaseRow(userId: string, subRow: any, existing?: UserSubscriptionLifecycleRecord): UserSubscriptionLifecycleRecord {
  const nowIso = getLifecycleNow().toISOString();
  const tierNorm = String(subRow.tier || "").toLowerCase().trim();
  const cycle = normalizeBillingCycle(subRow.tier, subRow.cycle);
  const plan = normalizeCanonicalPlanId(subRow.tier, cycle);
  const paidTier: PaidTierKey | null =
    plan === "free"
      ? null
      : tierNorm.includes("standard")
      ? "standard"
      : "premium";
  const startDate = subRow.start_date || subRow.created_at || existing?.startDate || nowIso;
  let expiryDate: string | null = null;
  if (cycle === "lifetime" || plan === "lifetime") {
    expiryDate = null;
  } else if (subRow.next_billing_date || subRow.current_period_end) {
    expiryDate = subRow.next_billing_date || subRow.current_period_end;
  } else if (plan !== "free") {
    expiryDate = computePeriodEndUTC(startDate, cycle);
  }

  const rawStatus = String(subRow.status || (plan === "free" ? "free" : "active")).toLowerCase();
  const status: LifecycleStatus =
    plan === "lifetime" && rawStatus === "active"
      ? "lifetime"
      : plan === "free"
      ? "free"
      : (rawStatus as LifecycleStatus);

  return {
    subscriptionId: String(subRow.id || existing?.subscriptionId || `sub_${userId}`),
    userId,
    plan,
    paidTier,
    rawPlan: formatCanonicalPlanSlug(plan, cycle, paidTier),
    cycle,
    status,
    source:
      subRow.source === "admin_manual"
        ? "admin_manual"
        : existing?.source || (Number(subRow.amount || 0) > 0 ? "checkout" : "system"),
    startDate,
    currentPeriodStart: subRow.current_period_start || startDate,
    currentPeriodEnd: expiryDate,
    expiryDate,
    nextRenewalDate: cycle === "lifetime" || plan === "lifetime" || plan === "free" ? null : expiryDate,
    lastRenewalAt: subRow.last_renewal_at || existing?.lastRenewalAt || null,
    lastPaymentAt: subRow.last_payment_at || existing?.lastPaymentAt || (Number(subRow.amount || 0) > 0 ? startDate : null),
    lastPaymentOrderId: existing?.lastPaymentOrderId || null,
    amount: Number(subRow.amount || existing?.amount || 0),
    currency: String(existing?.currency || "USD"),
    autoRenew: Boolean(subRow.auto_renew ?? existing?.autoRenew ?? false),
    recurringConsent: Boolean(subRow.recurring_consent ?? existing?.recurringConsent ?? false),
    consentTimestamp: subRow.consent_timestamp || existing?.consentTimestamp || null,
    consentSource: subRow.consent_source || existing?.consentSource || null,
    provider: subRow.provider || existing?.provider || null,
    providerCustomerId: subRow.provider_customer_id || existing?.providerCustomerId || null,
    providerPaymentMethodId: subRow.provider_payment_method_id || existing?.providerPaymentMethodId || null,
    paymentMethodLabel: subRow.payment_method || existing?.paymentMethodLabel || null,
    cancelAtPeriodEnd: Boolean(subRow.cancel_at_period_end ?? existing?.cancelAtPeriodEnd ?? false),
    cancellationRequestedAt: subRow.cancelled_at || existing?.cancellationRequestedAt || null,
    cancellationEffectiveAt: existing?.cancellationEffectiveAt || null,
    upcomingCycle:
      subRow.upcoming_cycle === "monthly" || subRow.upcoming_cycle === "yearly"
        ? subRow.upcoming_cycle
        : existing?.upcomingCycle || null,
    expiredAt: subRow.expired_at || existing?.expiredAt || null,
    downgradedAt: subRow.downgrade_processed_at || existing?.downgradedAt || null,
    previousPaidPlan: existing?.previousPaidPlan || null,
    previousPaidCycle: existing?.previousPaidCycle || null,
    previousExpiryDate: existing?.previousExpiryDate || null,
    renewalAttemptCount: Number(subRow.renewal_attempt_count ?? existing?.renewalAttemptCount ?? 0),
    lastRenewalAttemptAt: subRow.last_renewal_attempt_at || existing?.lastRenewalAttemptAt || null,
    lastLifecycleError: subRow.last_lifecycle_error || existing?.lastLifecycleError || null,
    lastLifecycleProcessedAt: existing?.lastLifecycleProcessedAt || null,
    remindersSentByPeriod: existing?.remindersSentByPeriod || {},
    isTrial: rawStatus === "trialing" || Boolean(existing?.isTrial),
    customDurationValue: existing?.customDurationValue ?? null,
    customDurationUnit: existing?.customDurationUnit ?? null,
    customDurationLabel: existing?.customDurationLabel ?? null,
    createdAt: subRow.created_at || existing?.createdAt || nowIso,
    updatedAt: subRow.updated_at || nowIso,
  };
}

/**
 * Called ONLY after verified payment succeeds (new purchase, manual renewal, or webhook reconciliation).
 * Handles:
 *  - Early renewal before expiry (extends from current period end if same recurring plan/not expired)
 *  - Renewal on expiry day or after downgrade (activates fresh period from now)
 *  - Resetting failure counters and cancelling old billing period reminders
 */
export async function recordVerifiedSubscriptionActivation(params: {
  userId: string;
  plan: PaidTierKey;
  cycle: BillingCycle;
  amount: number;
  currency: string;
  orderId: string;
  provider: "stripe" | "paypal";
  paymentMethodLabel: string;
  isRenewal?: boolean;
  recurringConsent?: boolean;
  consentSource?: string;
  providerCustomerId?: string | null;
  providerPaymentMethodId?: string | null;
  subscriptionId?: string | null;
  periodStartOverride?: string;
  periodEndOverride?: string | null;
}): Promise<UserSubscriptionLifecycleRecord> {
  return withUserLifecycleLock(params.userId, async () => {
    const store = readStore();
    const existing = store.recordsByUserId[params.userId];
    const now = getLifecycleNow();
    const nowIso = now.toISOString();

    const previousPlan = existing?.plan || "free";
    const previousStatus = existing?.status || "free";
    const wasExpiredOrFree =
      previousPlan === "free" ||
      previousStatus === "expired" ||
      previousStatus === "cancelled" ||
      previousStatus === "refunded";

    // Determine period start & end:
    // If renewing before expiry on an active recurring plan (same cycle/upgraded or explicitly renewing early),
    // extend from existing future period end to preserve paid days.
    let anchorStart = params.periodStartOverride ? new Date(params.periodStartOverride) : now;
    if (
      params.isRenewal &&
      params.cycle !== "lifetime" &&
      existing &&
      (existing.status === "active" || existing.status === "renewal_due") &&
      existing.cycle !== "lifetime" &&
      existing.expiryDate
    ) {
      const existingEnd = new Date(existing.expiryDate);
      if (existingEnd.getTime() > now.getTime()) {
        anchorStart = existingEnd;
      }
    }

    const periodEnd =
      params.cycle === "lifetime"
        ? null
        : params.periodEndOverride !== undefined
        ? params.periodEndOverride
        : computePeriodEndUTC(anchorStart, params.cycle);

    const canonicalPlan: CanonicalPlanId = params.cycle === "lifetime" ? "lifetime" : params.plan;
    const status: LifecycleStatus = params.cycle === "lifetime" ? "lifetime" : "active";

    // Auto-renew is ONLY enabled if user explicitly gave recurring consent AND provider is Stripe with reusable PM (or explicit consent captured)
    const explicitConsent = params.cycle === "lifetime" ? false : Boolean(params.recurringConsent);
    const supportsRecurring = params.provider === "stripe" && Boolean(params.providerPaymentMethodId);
    const autoRenewEnabled = explicitConsent && supportsRecurring;

    if (existing) {
      store.history.unshift({ ...existing });
      if (store.history.length > 500) store.history = store.history.slice(0, 500);
    }

    const updated: UserSubscriptionLifecycleRecord = {
      subscriptionId: params.subscriptionId || `sub_${params.orderId}`,
      userId: params.userId,
      plan: canonicalPlan,
      paidTier: params.plan,
      rawPlan: formatCanonicalPlanSlug(canonicalPlan, params.cycle, params.plan),
      cycle: params.cycle,
      status,
      source: "checkout",
      startDate: wasExpiredOrFree || !existing?.startDate ? nowIso : existing.startDate,
      currentPeriodStart: anchorStart.toISOString(),
      currentPeriodEnd: periodEnd,
      expiryDate: periodEnd,
      nextRenewalDate: periodEnd,
      lastRenewalAt: params.isRenewal || !wasExpiredOrFree ? nowIso : existing?.lastRenewalAt || null,
      lastPaymentAt: nowIso,
      lastPaymentOrderId: params.orderId,
      amount: params.amount,
      currency: params.currency.toUpperCase(),
      autoRenew: autoRenewEnabled,
      recurringConsent: explicitConsent || Boolean(existing?.recurringConsent && autoRenewEnabled),
      consentTimestamp: explicitConsent ? nowIso : existing?.consentTimestamp || null,
      consentSource: explicitConsent ? params.consentSource || "checkout_explicit_checkbox" : existing?.consentSource || null,
      provider: params.provider,
      providerCustomerId: params.providerCustomerId || existing?.providerCustomerId || null,
      providerPaymentMethodId: params.providerPaymentMethodId || existing?.providerPaymentMethodId || null,
      paymentMethodLabel: params.paymentMethodLabel,
      cancelAtPeriodEnd: false,
      cancellationRequestedAt: null,
      cancellationEffectiveAt: null,
      upcomingCycle: params.cycle === "lifetime" ? null : params.cycle,
      expiredAt: null,
      downgradedAt: null,
      previousPaidPlan: null,
      previousPaidCycle: null,
      previousExpiryDate: null,
      // Reset failure counters & clear outdated reminders on successful activation/renewal
      renewalAttemptCount: 0,
      lastRenewalAttemptAt: null,
      lastLifecycleError: null,
      lastLifecycleProcessedAt: nowIso,
      remindersSentByPeriod: {},
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    store.recordsByUserId[params.userId] = updated;

    // Mark unread expiry/failure notifications from old periods resolved cleanly
    store.notifications.forEach((n) => {
      if (
        n.userId === params.userId &&
        n.unread &&
        (n.eventType === "renewal_failed" ||
          n.eventType === "payment_requires_action" ||
          n.eventType === "subscription_expired" ||
          n.eventType === "renewal_reminder" ||
          n.eventType === "subscription_expiring_soon")
      ) {
        n.unread = false;
        n.readAt = nowIso;
      }
    });

    const eventType: LifecycleEventType = wasExpiredOrFree && existing?.previousPaidPlan
      ? "subscription_reactivated"
      : params.isRenewal
      ? "renewal_successful"
      : "subscription_activated";

    appendEvent(store, {
      subscriptionId: updated.subscriptionId,
      userId: params.userId,
      eventType,
      planBefore: previousPlan,
      planAfter: updated.plan,
      cycle: updated.cycle,
      statusBefore: previousStatus,
      statusAfter: updated.status,
      paymentOrderId: params.orderId,
      amount: params.amount,
      currency: params.currency,
      reason: `Verified ${params.provider} payment ${params.orderId}`,
      metadata: {
        recurringConsent: updated.recurringConsent,
        autoRenew: updated.autoRenew,
        nextRenewalDate: updated.nextRenewalDate,
      },
    });

    const prettyPlan =
      params.cycle === "lifetime"
        ? `${params.plan === "standard" ? "Standard" : "Premium"} Lifetime`
        : `${params.plan.toUpperCase()} (${params.cycle.toUpperCase()})`;
    dispatchLifecycleNotification(store, {
      userId: params.userId,
      subscriptionId: updated.subscriptionId,
      eventType,
      title:
        eventType === "subscription_reactivated"
          ? `Subscription Reactivated: ${prettyPlan}`
          : eventType === "renewal_successful"
          ? `Subscription Renewed: ${prettyPlan}`
          : `Subscription Activated: ${prettyPlan}`,
      description:
        params.cycle === "lifetime"
          ? `Verified payment (${params.currency} ${params.amount.toFixed(2)}) activated permanent Lifetime access.`
          : `Verified payment (${params.currency} ${params.amount.toFixed(2)}) activated your ${prettyPlan} plan through ${new Date(periodEnd!).toUTCString().slice(0, 16)}.`,
      dedupeKey: `${eventType}:${params.orderId}`,
    });

    writeStore(store);
    return updated;
  });
}

export async function recordAdminSubscriptionAssignment(params: {
  userId: string;
  plan: CanonicalPlanId;
  cycle: BillingCycle;
  status: "active" | "trialing" | "suspended";
  nextBillingDate: string | null;
  paidTier?: PaidTierKey | null;
  adminUserId?: string;
  reason?: string;
  isTrial?: boolean;
  customDuration?: { value: number; unit: CustomDurationUnit } | null;
  customDurationLabel?: string | null;
  startDateOverride?: string | null;
  paymentMethodLabel?: string | null;
  notifyUser?: boolean;
  isExtension?: boolean;
}): Promise<UserSubscriptionLifecycleRecord> {
  return withUserLifecycleLock(params.userId, async () => {
    const store = readStore();
    const existing = store.recordsByUserId[params.userId];
    const nowIso = getLifecycleNow().toISOString();

    if (existing) {
      store.history.unshift({ ...existing });
    }

    const paidTier: PaidTierKey | null =
      params.plan === "free"
        ? null
        : params.paidTier === "standard" || params.plan === "standard"
        ? "standard"
        : "premium";

    const computedStatus: LifecycleStatus =
      params.plan === "free"
        ? "free"
        : params.plan === "lifetime"
        ? "lifetime"
        : params.status === "suspended"
        ? "past_due"
        : params.status === "trialing" || params.isTrial
        ? "trialing"
        : "active";

    const customLabel =
      params.customDurationLabel ||
      (params.customDuration ? formatCustomDurationLabel(params.customDuration.value, params.customDuration.unit) : null);

    const record: UserSubscriptionLifecycleRecord = {
      subscriptionId: `sub_admin_${Date.now()}`,
      userId: params.userId,
      plan: params.plan,
      paidTier,
      rawPlan: formatCanonicalPlanSlug(params.plan, params.cycle, paidTier),
      cycle: params.cycle,
      status: computedStatus,
      source: "admin_manual",
      startDate: params.startDateOverride || nowIso,
      currentPeriodStart: nowIso,
      currentPeriodEnd: params.nextBillingDate,
      expiryDate: params.nextBillingDate,
      nextRenewalDate: params.plan === "free" || params.plan === "lifetime" ? null : params.nextBillingDate,
      lastRenewalAt: params.isExtension ? nowIso : existing?.lastRenewalAt || null,
      lastPaymentAt: null,
      lastPaymentOrderId: null,
      amount: 0,
      currency: "USD",
      autoRenew: false,
      recurringConsent: false,
      consentTimestamp: null,
      consentSource: null,
      provider: "admin_manual",
      providerCustomerId: null,
      providerPaymentMethodId: null,
      paymentMethodLabel:
        params.paymentMethodLabel ||
        (computedStatus === "trialing"
          ? `Admin Manual Trial${customLabel ? ` (${customLabel})` : ""}`
          : customLabel
          ? `Admin Manual (${customLabel})`
          : "Admin Manual Assignment"),
      cancelAtPeriodEnd: false,
      cancellationRequestedAt: null,
      cancellationEffectiveAt: null,
      upcomingCycle: params.cycle === "lifetime" || params.plan === "free" || params.cycle === "custom" ? null : params.cycle,
      expiredAt: null,
      downgradedAt: params.plan === "free" ? nowIso : null,
      previousPaidPlan: params.plan === "free" ? existing?.plan || null : null,
      previousPaidCycle: params.plan === "free" ? existing?.cycle || null : null,
      previousExpiryDate: params.plan === "free" ? existing?.expiryDate || null : null,
      renewalAttemptCount: 0,
      lastRenewalAttemptAt: null,
      lastLifecycleError: null,
      lastLifecycleProcessedAt: nowIso,
      remindersSentByPeriod: {},
      isTrial: computedStatus === "trialing",
      customDurationValue: params.customDuration?.value ?? null,
      customDurationUnit: params.customDuration?.unit ?? null,
      customDurationLabel: customLabel,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };

    store.recordsByUserId[params.userId] = record;
    appendEvent(store, {
      subscriptionId: record.subscriptionId,
      userId: params.userId,
      eventType: "admin_review_correction",
      planBefore: existing?.plan || "free",
      planAfter: record.plan,
      cycle: record.cycle,
      statusBefore: existing?.status || "free",
      statusAfter: record.status,
      reason: params.reason || "Admin assigned subscription tier",
      metadata: {
        adminUserId: params.adminUserId || null,
        source: "admin_manual",
        isTrial: Boolean(record.isTrial),
        isExtension: Boolean(params.isExtension),
        customDurationValue: record.customDurationValue,
        customDurationUnit: record.customDurationUnit,
        customDurationLabel: record.customDurationLabel,
        expiryDate: record.expiryDate,
      },
    });

    if (params.notifyUser) {
      const tierLabel = paidTier === "standard" ? "Standard" : "Premium";
      const expiryFormatted = params.nextBillingDate
        ? new Date(params.nextBillingDate).toUTCString().slice(0, 16)
        : null;
      const title =
        params.plan === "free"
          ? "Workspace Plan Changed to Free"
          : params.isExtension
          ? `Subscription Extended: ${tierLabel}`
          : computedStatus === "trialing"
          ? `Trial Access Granted: ${tierLabel}${customLabel ? ` (${customLabel})` : ""}`
          : `Plan Updated: ${params.plan === "lifetime" ? `${tierLabel} Lifetime` : tierLabel}`;
      const description =
        params.plan === "free"
          ? "An administrator updated your workspace subscription to the Free tier. Your existing business records remain preserved."
          : params.plan === "lifetime"
          ? `An administrator assigned permanent ${tierLabel} Lifetime access to your workspace.`
          : params.isExtension
          ? `Your ${tierLabel} access has been manually extended${customLabel ? ` by ${customLabel}` : ""}. New period ends on ${expiryFormatted || "N/A"}.`
          : computedStatus === "trialing"
          ? `You have been granted ${customLabel || "custom"} trial access to ${tierLabel} features through ${expiryFormatted || "N/A"}.`
          : `An administrator updated your workspace to ${tierLabel}${customLabel ? ` (${customLabel})` : ""} through ${expiryFormatted || "N/A"}.`;

      dispatchLifecycleNotification(store, {
        userId: params.userId,
        subscriptionId: record.subscriptionId,
        eventType: "subscription_activated",
        title,
        description,
      });
    }

    writeStore(store);
    return record;
  });
}

export async function recordRefundOrChargebackLifecycle(params: {
  userId: string;
  orderId: string;
  type: "refund" | "chargeback";
  reason: string;
}): Promise<void> {
  await withUserLifecycleLock(params.userId, async () => {
    const store = readStore();
    const existing = store.recordsByUserId[params.userId];
    const nowIso = getLifecycleNow().toISOString();

    if (existing) {
      store.history.unshift({ ...existing });
    }

    const updated: UserSubscriptionLifecycleRecord = {
      ...(existing || {
        subscriptionId: `sub_${params.userId}`,
        userId: params.userId,
        paidTier: null,
        source: "checkout",
        startDate: null,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        expiryDate: null,
        nextRenewalDate: null,
        lastRenewalAt: null,
        lastPaymentAt: null,
        lastPaymentOrderId: params.orderId,
        amount: 0,
        currency: "USD",
        autoRenew: false,
        recurringConsent: false,
        consentTimestamp: null,
        consentSource: null,
        provider: null,
        providerCustomerId: null,
        providerPaymentMethodId: null,
        paymentMethodLabel: null,
        cancelAtPeriodEnd: false,
        cancellationRequestedAt: null,
        cancellationEffectiveAt: null,
        upcomingCycle: null,
        expiredAt: null,
        previousPaidCycle: null,
        previousExpiryDate: null,
        renewalAttemptCount: 0,
        lastRenewalAttemptAt: null,
        lastLifecycleError: null,
        remindersSentByPeriod: {},
        createdAt: nowIso,
      }),
      plan: "free",
      paidTier: null,
      rawPlan: "free",
      cycle: "monthly",
      status: "refunded",
      autoRenew: false,
      cancelAtPeriodEnd: false,
      previousPaidPlan: existing?.plan && existing.plan !== "free" ? existing.plan : existing?.previousPaidPlan || null,
      previousPaidCycle: existing?.cycle || existing?.previousPaidCycle || null,
      previousExpiryDate: existing?.expiryDate || existing?.previousExpiryDate || null,
      downgradedAt: nowIso,
      lastLifecycleProcessedAt: nowIso,
      lastLifecycleError: params.reason,
      updatedAt: nowIso,
    };

    store.recordsByUserId[params.userId] = updated;
    appendEvent(store, {
      subscriptionId: updated.subscriptionId,
      userId: params.userId,
      eventType: "payment_refunded",
      planBefore: existing?.plan || "free",
      planAfter: "free",
      cycle: existing?.cycle || null,
      statusBefore: existing?.status || null,
      statusAfter: "refunded",
      paymentOrderId: params.orderId,
      reason: params.reason,
    });
    dispatchLifecycleNotification(store, {
      userId: params.userId,
      subscriptionId: updated.subscriptionId,
      eventType: "payment_refunded",
      title: `Subscription Revoked (${params.type === "chargeback" ? "Chargeback" : "Refunded"})`,
      description: `Your workspace has transitioned to the Free tier following a ${params.type}. Business data remains preserved.`,
      dedupeKey: `refund:${params.orderId}`,
    });
    writeStore(store);
  });
}

async function performExpiryAndDowngradeToFree(
  store: LifecycleStoreShape,
  record: UserSubscriptionLifecycleRecord,
  triggerReason: string
): Promise<UserSubscriptionLifecycleRecord> {
  const nowIso = getLifecycleNow().toISOString();
  const prevPlan = record.plan;
  const prevCycle = record.cycle;
  const prevStatus = record.status;
  const prevExpiry = record.expiryDate || nowIso;
  const periodKey = buildPeriodKey(record);

  store.history.unshift({ ...record });

  const targetDbStatus = record.cancelAtPeriodEnd ? "cancelled" : "expired";
  const downgraded: UserSubscriptionLifecycleRecord = {
    ...record,
    plan: "free",
    paidTier: null,
    rawPlan: "free",
    status: targetDbStatus,
    autoRenew: false,
    expiredAt: nowIso,
    downgradedAt: nowIso,
    cancellationEffectiveAt: record.cancelAtPeriodEnd ? nowIso : record.cancellationEffectiveAt,
    previousPaidPlan: prevPlan !== "free" ? prevPlan : record.previousPaidPlan,
    previousPaidCycle: prevPlan !== "free" ? prevCycle : record.previousPaidCycle,
    previousExpiryDate: prevPlan !== "free" ? prevExpiry : record.previousExpiryDate,
    nextRenewalDate: null,
    lastLifecycleProcessedAt: nowIso,
    updatedAt: nowIso,
  };

  store.recordsByUserId[record.userId] = downgraded;

  appendEvent(store, {
    subscriptionId: record.subscriptionId,
    userId: record.userId,
    eventType: "subscription_expired",
    planBefore: prevPlan,
    planAfter: "free",
    cycle: prevCycle,
    statusBefore: prevStatus,
    statusAfter: targetDbStatus,
    reason: triggerReason,
    metadata: { expiryDate: prevExpiry, gracePeriodDays: APPROVED_SUBSCRIPTION_GRACE_PERIOD_DAYS },
  });

  appendEvent(store, {
    subscriptionId: record.subscriptionId,
    userId: record.userId,
    eventType: "downgraded_to_free",
    planBefore: prevPlan,
    planAfter: "free",
    cycle: prevCycle,
    statusBefore: targetDbStatus,
    statusAfter: "free",
    reason: "Automatic Free plan fallback after paid period expiration",
  });

  if (!downgraded.remindersSentByPeriod[periodKey]) {
    downgraded.remindersSentByPeriod[periodKey] = {};
  }
  if (!downgraded.remindersSentByPeriod[periodKey].on_expiry) {
    downgraded.remindersSentByPeriod[periodKey].on_expiry = nowIso;
    dispatchLifecycleNotification(store, {
      userId: record.userId,
      subscriptionId: record.subscriptionId,
      eventType: "subscription_expired",
      reminderType: "on_expiry",
      periodKey,
      title: `Subscription Expired — Moved to Free Plan`,
      description: `Your ${prevPlan.toUpperCase()} (${prevCycle}) subscription ended on ${new Date(prevExpiry).toUTCString().slice(0, 16)}. Your account is now on the Free plan and all your business data is safe. Renew anytime to restore paid features.`,
      dedupeKey: `on_expiry:${periodKey}`,
    });
  }

  writeStore(store);

  await syncUserPlanAndSubscriptionToDatabases({
    userId: record.userId,
    profilePlanSlug: "free",
    subStatusUpdate: {
      fromStatuses: ["active", "trialing", "past_due", "renewal_due", "requires_action"],
      newStatus: targetDbStatus,
      expiredAt: nowIso,
      downgradedAt: nowIso,
    },
  });

  try {
    await referralStorage.ensureHydrated();
    referralService.syncUserEligibilityOnSubscriptionChange({
      userId: record.userId,
      newPlan: "free",
      newStatus: targetDbStatus,
      reason: triggerReason,
    });
    await referralStorage.flushSupabaseSync();
  } catch {
    /* ignore referral sync failures */
  }

  return downgraded;
}

/**
 * Core backend evaluator & source of truth for subscription access and lifecycle transitions.
 */
export async function evaluateUserSubscriptionLifecycle(
  userId: string,
  options?: {
    email?: string | null;
    fullName?: string | null;
    processTransitions?: boolean;
  }
): Promise<{
  record: UserSubscriptionLifecycleRecord;
  effectivePlan: CanonicalPlanId;
  rawPlan: string;
  cycle: BillingCycle;
  isAdmin: boolean;
  isExpired: boolean;
  remindersDispatched: number;
  autoRenewAttempted: boolean;
  downgradedNow: boolean;
}> {
  return withUserLifecycleLock(userId, async () => {
    const now = getLifecycleNow();
    const nowMs = now.getTime();
    const nowIso = now.toISOString();
    const processTransitions = options?.processTransitions !== false;

    const { isAdmin, email, fullName, liveSubRow, profileRow } = await hydrateRecordFromSupabaseIfNeeded(
      userId,
      options?.email
    );

    const store = readStore();
    let record = store.recordsByUserId[userId];

    // Admin exemption: always active lifetime
    if (isAdmin) {
      const adminRec: UserSubscriptionLifecycleRecord = {
        ...(record || {
          subscriptionId: `sub_admin_${userId}`,
          userId,
          paidTier: "premium",
          source: "admin_manual",
          startDate: nowIso,
          currentPeriodStart: nowIso,
          currentPeriodEnd: null,
          expiryDate: null,
          nextRenewalDate: null,
          lastRenewalAt: null,
          lastPaymentAt: null,
          lastPaymentOrderId: null,
          amount: 0,
          currency: "USD",
          autoRenew: false,
          recurringConsent: false,
          consentTimestamp: null,
          consentSource: null,
          provider: "admin_manual",
          providerCustomerId: null,
          providerPaymentMethodId: null,
          paymentMethodLabel: "Admin Privilege",
          cancelAtPeriodEnd: false,
          cancellationRequestedAt: null,
          cancellationEffectiveAt: null,
          upcomingCycle: null,
          expiredAt: null,
          downgradedAt: null,
          previousPaidPlan: null,
          previousPaidCycle: null,
          previousExpiryDate: null,
          renewalAttemptCount: 0,
          lastRenewalAttemptAt: null,
          lastLifecycleError: null,
          remindersSentByPeriod: {},
          createdAt: nowIso,
        }),
        plan: "lifetime",
        paidTier: "premium",
        rawPlan: "premium_lifetime",
        cycle: "lifetime",
        status: "lifetime",
        expiryDate: null,
        currentPeriodEnd: null,
        nextRenewalDate: null,
        lastLifecycleProcessedAt: nowIso,
        updatedAt: nowIso,
      };
      return {
        record: adminRec,
        effectivePlan: "lifetime",
        rawPlan: "premium_lifetime",
        cycle: "lifetime",
        isAdmin: true,
        isExpired: false,
        remindersDispatched: 0,
        autoRenewAttempted: false,
        downgradedNow: false,
      };
    }

    // Reconcile store record vs live Supabase subscriptions row.
    // Note: an active Supabase row supersedes stale store state if DB is newer OR store is missing.
    if (liveSubRow) {
      const liveStatus = String(liveSubRow.status || "").toLowerCase();
      const storeUpdatedMs = record ? new Date(record.updatedAt || 0).getTime() : 0;
      const dbUpdatedMs = new Date(liveSubRow.updated_at || liveSubRow.created_at || 0).getTime();
      const rebuilt = buildRecordFromSupabaseRow(userId, liveSubRow, record);
      const isSyntheticFreePlaceholder =
        Boolean(record) &&
        record.plan === "free" &&
        !record.downgradedAt &&
        String(record.subscriptionId || "").startsWith("sub_free_");
      const tierOrPlanDrifted =
        Boolean(record) &&
        (liveStatus === "active" || liveStatus === "trialing") &&
        rebuilt.plan !== "free" &&
        record.status !== "expired" &&
        record.status !== "cancelled" &&
        record.status !== "refunded" &&
        (record.paidTier !== rebuilt.paidTier ||
          record.rawPlan !== rebuilt.rawPlan ||
          record.plan !== rebuilt.plan ||
          record.cycle !== rebuilt.cycle ||
          (rebuilt.source === "admin_manual" &&
            dbUpdatedMs > storeUpdatedMs &&
            (record.expiryDate !== rebuilt.expiryDate || record.status !== rebuilt.status)));
      const newerDbRowThanDowngrade =
        Boolean(record) &&
        (liveStatus === "active" || liveStatus === "trialing") &&
        rebuilt.plan !== "free" &&
        (record.plan === "free" ||
          record.status === "expired" ||
          record.status === "refunded" ||
          record.status === "cancelled") &&
        (isSyntheticFreePlaceholder ||
          (dbUpdatedMs > storeUpdatedMs &&
            (!record.downgradedAt || dbUpdatedMs > new Date(record.downgradedAt).getTime())));

      if (!record) {
        record = rebuilt;
        store.recordsByUserId[userId] = record;
        writeStore(store);
      } else if (newerDbRowThanDowngrade || tierOrPlanDrifted) {
        // Reconcile local cache against authoritative active Supabase subscription row
        record = rebuilt;
        store.recordsByUserId[userId] = record;
        writeStore(store);
      } else if (
        (liveStatus === "expired" || liveStatus === "cancelled" || liveStatus === "refunded") &&
        record.status === "active" &&
        dbUpdatedMs >= storeUpdatedMs
      ) {
        record = {
          ...record,
          plan: "free",
          paidTier: null,
          rawPlan: "free",
          status: liveStatus as LifecycleStatus,
          previousPaidPlan: record.plan !== "free" ? record.plan : record.previousPaidPlan,
          previousPaidCycle: record.cycle,
          previousExpiryDate: record.expiryDate,
          updatedAt: nowIso,
        };
        store.recordsByUserId[userId] = record;
        writeStore(store);
      } else if (
        processTransitions &&
        (liveStatus === "active" ||
          liveStatus === "trialing" ||
          liveStatus === "past_due" ||
          liveStatus === "renewal_due" ||
          liveStatus === "requires_action") &&
        (record.plan === "free" || record.status === "expired" || record.status === "cancelled" || record.status === "refunded") &&
        rebuilt.plan !== "free" &&
        rebuilt.plan !== "lifetime" &&
        rebuilt.cycle !== "lifetime"
      ) {
        // Store already recorded expiry/downgrade, but a DB row remained active/trialing past expiry -> repair DB state!
        const dbExpIso = rebuilt.expiryDate || rebuilt.currentPeriodEnd;
        const dbExpMs = dbExpIso ? new Date(dbExpIso).getTime() : 0;
        if (!Number.isFinite(dbExpMs) || dbExpMs <= nowMs) {
          await syncUserPlanAndSubscriptionToDatabases({
            userId,
            profilePlanSlug: "free",
            subStatusUpdate: {
              fromStatuses: ["active", "trialing", "past_due", "renewal_due", "requires_action"],
              newStatus: record.status === "cancelled" ? "cancelled" : "expired",
              expiredAt: record.expiredAt || nowIso,
              downgradedAt: record.downgradedAt || nowIso,
            },
          });
        }
      }
    } else if (!record) {
      // STRICT SECURITY RULE: No active subscription row exists!
      // NEVER grant paid entitlements from stale profiles.plan or user_metadata.plan alone.
      record = {
        subscriptionId: `sub_free_${userId}`,
        userId,
        plan: "free",
        paidTier: null,
        rawPlan: "free",
        cycle: "monthly",
        status: "free",
        source: "system",
        startDate: null,
        currentPeriodStart: null,
        currentPeriodEnd: null,
        expiryDate: null,
        nextRenewalDate: null,
        lastRenewalAt: null,
        lastPaymentAt: null,
        lastPaymentOrderId: null,
        amount: 0,
        currency: "USD",
        autoRenew: false,
        recurringConsent: false,
        consentTimestamp: null,
        consentSource: null,
        provider: null,
        providerCustomerId: null,
        providerPaymentMethodId: null,
        paymentMethodLabel: null,
        cancelAtPeriodEnd: false,
        cancellationRequestedAt: null,
        cancellationEffectiveAt: null,
        upcomingCycle: null,
        expiredAt: null,
        downgradedAt: null,
        previousPaidPlan: null,
        previousPaidCycle: null,
        previousExpiryDate: null,
        renewalAttemptCount: 0,
        lastRenewalAttemptAt: null,
        lastLifecycleError: null,
        lastLifecycleProcessedAt: nowIso,
        remindersSentByPeriod: {},
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      store.recordsByUserId[userId] = record;
      writeStore(store);

      // Repair stale profiles.plan if it drifted to a paid plan without an active subscription
      if (profileRow?.plan && String(profileRow.plan).toLowerCase() !== "free") {
        await syncUserPlanAndSubscriptionToDatabases({
          userId,
          profilePlanSlug: "free",
        });
      }
    } else if (
      processTransitions &&
      record.plan === "free" &&
      profileRow?.plan &&
      String(profileRow.plan).toLowerCase() !== "free"
    ) {
      // Store already reflects free/expired, repair lingering paid slug on profiles
      await syncUserPlanAndSubscriptionToDatabases({
        userId,
        profilePlanSlug: "free",
      });
    }

    // Lifetime plan check: exempt from recurring expiry and reminders
    if (record.plan === "lifetime" || record.cycle === "lifetime") {
      if (record.status === "refunded" || record.status === "cancelled") {
        return {
          record,
          effectivePlan: "free",
          rawPlan: "free",
          cycle: "monthly",
          isAdmin: false,
          isExpired: true,
          remindersDispatched: 0,
          autoRenewAttempted: false,
          downgradedNow: false,
        };
      }
      const resolvedPaidTier: PaidTierKey = record.paidTier === "standard" ? "standard" : "premium";
      const resolvedRawPlan = formatCanonicalPlanSlug("lifetime", "lifetime", resolvedPaidTier);
      return {
        record: {
          ...record,
          plan: "lifetime",
          paidTier: resolvedPaidTier,
          rawPlan: resolvedRawPlan,
          cycle: "lifetime",
          status: "lifetime",
          expiryDate: null,
          nextRenewalDate: null,
        },
        effectivePlan: "lifetime",
        rawPlan: resolvedRawPlan,
        cycle: "lifetime",
        isAdmin: false,
        isExpired: false,
        remindersDispatched: 0,
        autoRenewAttempted: false,
        downgradedNow: false,
      };
    }

    // Already free / expired / cancelled / refunded -> check post-expiry reminder once
    let remindersDispatched = 0;
    if (
      record.plan === "free" ||
      record.status === "expired" ||
      record.status === "cancelled" ||
      record.status === "refunded"
    ) {
      if (
        processTransitions &&
        record.status === "expired" &&
        record.previousPaidPlan &&
        record.previousExpiryDate
      ) {
        const expMs = new Date(record.previousExpiryDate).getTime();
        if (Number.isFinite(expMs) && nowMs - expMs >= 24 * 60 * 60 * 1000) {
          const pKey = `${record.subscriptionId}::${record.previousExpiryDate.slice(0, 10)}`;
          if (!record.remindersSentByPeriod[pKey]) record.remindersSentByPeriod[pKey] = {};
          if (!record.remindersSentByPeriod[pKey].after_expiry) {
            record.remindersSentByPeriod[pKey].after_expiry = nowIso;
            dispatchLifecycleNotification(store, {
              userId,
              subscriptionId: record.subscriptionId,
              eventType: "renewal_checkout_required",
              reminderType: "after_expiry",
              periodKey: pKey,
              title: `Renewal Available: Restore Your ${record.previousPaidPlan.toUpperCase()} Plan`,
              description: `Your previous ${record.previousPaidPlan.toUpperCase()} plan expired on ${new Date(record.previousExpiryDate).toUTCString().slice(0, 16)}. Renew securely anytime to restore full access.`,
              dedupeKey: `after_expiry:${pKey}`,
            });
            remindersDispatched++;
            store.recordsByUserId[userId] = record;
            writeStore(store);
          }
        }
      }
      return {
        record,
        effectivePlan: "free",
        rawPlan: "free",
        cycle: "monthly",
        isAdmin: false,
        isExpired: record.status === "expired",
        remindersDispatched,
        autoRenewAttempted: false,
        downgradedNow: false,
      };
    }

    // Active Monthly / Yearly subscription: verify expiry timestamp
    const expiryIso =
      record.expiryDate ||
      record.currentPeriodEnd ||
      computePeriodEndUTC(record.currentPeriodStart || record.startDate || nowIso, record.cycle);
    if (!record.expiryDate && expiryIso) {
      record.expiryDate = expiryIso;
      record.currentPeriodEnd = expiryIso;
      record.nextRenewalDate = expiryIso;
    }

    const expiryMs = expiryIso ? new Date(expiryIso).getTime() : 0;
    const periodKey = buildPeriodKey(record);

    if (!Number.isFinite(expiryMs) || expiryMs <= 0) {
      // Defensive fail-closed: recurring plan with invalid expiry cannot grant permanent access
      if (processTransitions) {
        const downgraded = await performExpiryAndDowngradeToFree(
          store,
          record,
          "Recurring subscription lacked valid billing period end"
        );
        return {
          record: downgraded,
          effectivePlan: "free",
          rawPlan: "free",
          cycle: "monthly",
          isAdmin: false,
          isExpired: true,
          remindersDispatched: 1,
          autoRenewAttempted: false,
          downgradedNow: true,
        };
      }
      return {
        record,
        effectivePlan: "free",
        rawPlan: "free",
        cycle: "monthly",
        isAdmin: false,
        isExpired: true,
        remindersDispatched: 0,
        autoRenewAttempted: false,
        downgradedNow: false,
      };
    }

    let autoRenewAttempted = false;
    let downgradedNow = false;

    // 1. Overdue / reached expiry?
    if (nowMs >= expiryMs) {
      if (!processTransitions) {
        return {
          record: { ...record, plan: "free", status: "expired" },
          effectivePlan: "free",
          rawPlan: "free",
          cycle: "monthly",
          isAdmin: false,
          isExpired: true,
          remindersDispatched: 0,
          autoRenewAttempted: false,
          downgradedNow: false,
        };
      }

      // Check auto-renew eligibility ONLY when:
      // 1. User explicitly enabled auto-renew AND recurring consent was explicitly recorded
      // 2. User has NOT requested cancellation
      // 3. Supported provider (Stripe) with stored customer + payment method ref
      // 4. Not exceeding retry cap for this period
      const executor = (isTestRuntime() && testAutoRenewExecutor) || liveAutoRenewExecutor;
      const canAttemptAutoRenew =
        record.autoRenew === true &&
        record.recurringConsent === true &&
        record.cancelAtPeriodEnd !== true &&
        record.provider === "stripe" &&
        Boolean(record.providerCustomerId && record.providerPaymentMethodId) &&
        record.renewalAttemptCount < MAX_AUTO_RENEW_ATTEMPTS_PER_PERIOD &&
        Boolean(executor);

      if (canAttemptAutoRenew && executor) {
        autoRenewAttempted = true;
        const attemptNumber = record.renewalAttemptCount + 1;
        const targetCycle = record.upcomingCycle || (record.cycle === "yearly" ? "yearly" : "monthly");
        const targetTier: PaidTierKey = record.paidTier || (record.plan === "premium" ? "premium" : "standard");
        const quote = await resolveStandardRenewalQuote(targetTier, targetCycle);

        const attemptRec: RenewalAttemptRecord = {
          id: `renatt_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
          userId,
          subscriptionId: record.subscriptionId,
          periodKey,
          attemptNumber,
          provider: "stripe",
          paymentOrderId: null,
          status: "processing",
          amount: +(quote.amountCents / 100).toFixed(2),
          currency: quote.currency,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        store.renewalAttempts.unshift(attemptRec);

        appendEvent(store, {
          subscriptionId: record.subscriptionId,
          userId,
          eventType: "automatic_renewal_processing",
          planBefore: record.plan,
          planAfter: record.plan,
          cycle: targetCycle,
          statusBefore: record.status,
          statusAfter: "renewal_processing",
          amount: attemptRec.amount,
          currency: quote.currency,
          reason: `Attempt #${attemptNumber} automatic off-session renewal`,
        });

        let chargeResult: AutoRenewChargeResult;
        try {
          chargeResult = await executor({
            record,
            periodKey,
            attemptNumber,
            amountCents: quote.amountCents,
            currency: quote.currency,
          });
        } catch (err: any) {
          chargeResult = {
            status: "FAILED",
            failureCode: "provider_exception",
            failureReason: err?.message || "Payment provider communication error",
          };
        }

        const finishIso = getLifecycleNow().toISOString();
        attemptRec.paymentOrderId = chargeResult.orderId || null;
        attemptRec.updatedAt = finishIso;

        if (chargeResult.status === "SUCCEEDED") {
          attemptRec.status = "succeeded";
          const nextEnd = computePeriodEndUTC(expiryMs > nowMs ? new Date(expiryMs) : now, targetCycle);
          store.history.unshift({ ...record });

          record = {
            ...record,
            plan: targetTier,
            paidTier: targetTier,
            rawPlan: formatCanonicalPlanSlug(targetTier, targetCycle),
            cycle: targetCycle,
            status: "active",
            source: "auto_renew",
            currentPeriodStart: expiryIso,
            currentPeriodEnd: nextEnd,
            expiryDate: nextEnd,
            nextRenewalDate: nextEnd,
            lastRenewalAt: finishIso,
            lastPaymentAt: finishIso,
            lastPaymentOrderId: chargeResult.orderId || record.lastPaymentOrderId,
            amount: +(quote.amountCents / 100).toFixed(2),
            currency: quote.currency,
            renewalAttemptCount: 0,
            lastRenewalAttemptAt: finishIso,
            lastLifecycleError: null,
            lastLifecycleProcessedAt: finishIso,
            remindersSentByPeriod: {},
            updatedAt: finishIso,
          };
          store.recordsByUserId[userId] = record;

          appendEvent(store, {
            subscriptionId: record.subscriptionId,
            userId,
            eventType: "renewal_successful",
            planBefore: targetTier,
            planAfter: targetTier,
            cycle: targetCycle,
            statusBefore: "renewal_processing",
            statusAfter: "active",
            paymentOrderId: chargeResult.orderId || null,
            amount: record.amount,
            currency: quote.currency,
            reason: "Authorized automatic recurring renewal succeeded",
          });

          dispatchLifecycleNotification(store, {
            userId,
            subscriptionId: record.subscriptionId,
            eventType: "renewal_successful",
            title: `Auto-Renewal Successful: ${targetTier.toUpperCase()} (${targetCycle.toUpperCase()})`,
            description: `Your ${targetTier.toUpperCase()} plan renewed automatically for ${quote.currency} ${record.amount.toFixed(2)}. Next billing date: ${nextEnd ? new Date(nextEnd).toUTCString().slice(0, 16) : "N/A"}.`,
            dedupeKey: `auto_renew_ok:${periodKey}:${chargeResult.orderId || attemptNumber}`,
          });

          writeStore(store);

          // Mirror verified renewal to Supabase
          await syncUserPlanAndSubscriptionToDatabases({
            userId,
            profilePlanSlug: targetTier,
            subStatusUpdate: {
              fromStatuses: ["active", "trialing"],
              newStatus: "active",
              nextBillingDate: nextEnd,
              cycle: targetCycle,
              tier: targetTier,
              amount: record.amount,
            },
          });

          return {
            record,
            effectivePlan: record.plan,
            rawPlan: record.rawPlan,
            cycle: record.cycle,
            isAdmin: false,
            isExpired: false,
            remindersDispatched: 1,
            autoRenewAttempted: true,
            downgradedNow: false,
          };
        }

        // Handle REQUIRES_ACTION / PENDING / FAILED without extending paid period
        if (chargeResult.status === "REQUIRES_ACTION") {
          attemptRec.status = "requires_action";
          attemptRec.failureCode = chargeResult.failureCode || "authentication_required";
          attemptRec.failureReason =
            chargeResult.failureReason || "Bank requires additional authentication (3D Secure).";

          record.renewalAttemptCount = attemptNumber;
          record.lastRenewalAttemptAt = finishIso;
          record.lastLifecycleError = attemptRec.failureReason;
          record.status = "requires_action";

          appendEvent(store, {
            subscriptionId: record.subscriptionId,
            userId,
            eventType: "payment_requires_action",
            planBefore: record.plan,
            planAfter: "free",
            cycle: targetCycle,
            statusBefore: "active",
            statusAfter: "requires_action",
            paymentOrderId: chargeResult.orderId || null,
            amount: attemptRec.amount,
            currency: quote.currency,
            reason: attemptRec.failureReason,
          });

          dispatchLifecycleNotification(store, {
            userId,
            subscriptionId: record.subscriptionId,
            eventType: "payment_requires_action",
            title: `Action Required: Authorize Your ${record.plan.toUpperCase()} Renewal`,
            description: `Your card issuer requires additional authentication to complete your ${quote.currency} ${attemptRec.amount.toFixed(2)} renewal. Complete checkout on the Subscription page to restore paid access.`,
            dedupeKey: `requires_action:${periodKey}:${attemptNumber}`,
          });
        } else {
          attemptRec.status = chargeResult.status === "PENDING" ? "pending" : "failed";
          attemptRec.failureCode = chargeResult.failureCode || "payment_failed";
          attemptRec.failureReason = chargeResult.failureReason || "Automatic renewal payment could not be completed.";

          record.renewalAttemptCount = attemptNumber;
          record.lastRenewalAttemptAt = finishIso;
          record.lastLifecycleError = attemptRec.failureReason;

          appendEvent(store, {
            subscriptionId: record.subscriptionId,
            userId,
            eventType: "renewal_failed",
            planBefore: record.plan,
            planAfter: "free",
            cycle: targetCycle,
            statusBefore: "active",
            statusAfter: "payment_failed",
            paymentOrderId: chargeResult.orderId || null,
            amount: attemptRec.amount,
            currency: quote.currency,
            reason: attemptRec.failureReason,
          });

          dispatchLifecycleNotification(store, {
            userId,
            subscriptionId: record.subscriptionId,
            eventType: "renewal_failed",
            title: `Renewal Payment Failed — Action Needed`,
            description: `${attemptRec.failureReason} Use Renew Now on your Subscription page to reactivate your ${record.plan.toUpperCase()} plan.`,
            dedupeKey: `renewal_failed:${periodKey}:${attemptNumber}`,
          });
        }
      }

      // Grace period policy = 0 days (strict expiry per Spec §12: no unapproved grace period)
      const downgradeReason =
        record.cancelAtPeriodEnd
          ? "Scheduled cancellation took effect at end of paid billing period"
          : autoRenewAttempted
          ? `Subscription expired after unsuccessful automatic renewal (${record.lastLifecycleError || "payment failed"})`
          : "Paid billing period ended without verified renewal payment";

      const downgraded = await performExpiryAndDowngradeToFree(store, record, downgradeReason);
      downgradedNow = true;
      return {
        record: downgraded,
        effectivePlan: "free",
        rawPlan: "free",
        cycle: "monthly",
        isAdmin: false,
        isExpired: true,
        remindersDispatched: remindersDispatched + 1,
        autoRenewAttempted,
        downgradedNow,
      };
    }

    // 2. Active & not yet expired -> evaluate upcoming renewal reminders (7d, 3d, 1d)
    if (processTransitions) {
      const msRemaining = expiryMs - nowMs;
      const daysRemaining = Math.ceil(msRemaining / (24 * 60 * 60 * 1000));
      if (!record.remindersSentByPeriod[periodKey]) {
        record.remindersSentByPeriod[periodKey] = {};
      }
      const sentForPeriod = record.remindersSentByPeriod[periodKey];

      // Choose the single most-urgent applicable reminder for the remaining window (do not spam past intervals)
      let targetReminder: ReminderType | null = null;
      if (daysRemaining <= 1) {
        if (!sentForPeriod["1d"]) targetReminder = "1d";
      } else if (daysRemaining <= 3) {
        if (!sentForPeriod["3d"]) targetReminder = "3d";
      } else if (daysRemaining <= 7) {
        if (!sentForPeriod["7d"]) targetReminder = "7d";
      }

      if (targetReminder) {
        sentForPeriod[targetReminder] = nowIso;
        record.lastLifecycleProcessedAt = nowIso;
        record.updatedAt = nowIso;
        store.recordsByUserId[userId] = record;

        const targetCycle = record.upcomingCycle || (record.cycle === "yearly" ? "yearly" : "monthly");
        const tierKey: PaidTierKey = record.paidTier || (record.plan === "premium" ? "premium" : "standard");
        const quote = await resolveStandardRenewalQuote(tierKey, targetCycle);
        const renewalAmount = +(quote.amountCents / 100).toFixed(2);
        const expiryFormatted = new Date(expiryIso).toUTCString().slice(0, 16);

        const titleByType: Record<"7d" | "3d" | "1d", string> = {
          "7d": `Upcoming Renewal Notice: ${record.plan.toUpperCase()} (${daysRemaining} days left)`,
          "3d": `Renewal Reminder: ${record.plan.toUpperCase()} Expires in ${daysRemaining} Days`,
          "1d": `Final Reminder: ${record.plan.toUpperCase()} Expires Tomorrow`,
        };

        const eventType: LifecycleEventType =
          targetReminder === "7d" ? "subscription_expiring_soon" : "renewal_reminder";

        appendEvent(store, {
          subscriptionId: record.subscriptionId,
          userId,
          eventType,
          planBefore: record.plan,
          planAfter: record.plan,
          cycle: record.cycle,
          statusBefore: record.status,
          statusAfter: record.status,
          amount: renewalAmount,
          currency: quote.currency,
          reason: `Scheduled ${targetReminder} renewal reminder`,
          metadata: { daysRemaining, expiryDate: expiryIso, autoRenew: record.autoRenew },
        });

        const autoNote = record.autoRenew && record.recurringConsent && !record.cancelAtPeriodEnd
          ? "Auto-renew is enabled on your saved card."
          : record.cancelAtPeriodEnd
          ? "Cancellation is scheduled at period end. Use Renew Now anytime if you wish to continue."
          : "Auto-renew is off — use Renew Now on the Subscription page before expiry to avoid interruption.";

        dispatchLifecycleNotification(store, {
          userId,
          subscriptionId: record.subscriptionId,
          eventType,
          reminderType: targetReminder,
          periodKey,
          title: titleByType[targetReminder as "7d" | "3d" | "1d"],
          description: `Your ${record.plan.toUpperCase()} (${record.cycle}) subscription ends on ${expiryFormatted}. Renewal amount: ${quote.currency} ${renewalAmount.toFixed(2)}. ${autoNote}`,
          metadata: {
            plan: record.plan,
            cycle: targetCycle,
            expiryDate: expiryIso,
            renewalAmount,
            currency: quote.currency,
            autoRenew: record.autoRenew,
          },
          dedupeKey: `rem:${periodKey}:${targetReminder}`,
        });

        remindersDispatched++;
        writeStore(store);
      }
    }

    return {
      record,
      effectivePlan: record.plan,
      rawPlan: record.rawPlan,
      cycle: record.cycle,
      isAdmin: false,
      isExpired: false,
      remindersDispatched,
      autoRenewAttempted,
      downgradedNow: false,
    };
  });
}

/**
 * Authoritative scheduler pass across all stored & Supabase subscriptions.
 * Runs safely without requiring frontend/user session activity, prevents overlapping execution,
 * and handles missed overdue subscriptions after downtime.
 */
export async function runSubscriptionLifecycleScheduler(
  triggerSource: SchedulerRunSummary["triggerSource"] = "interval"
): Promise<SchedulerRunSummary> {
  const startedIso = getLifecycleNow().toISOString();
  const runId = `sched_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;

  if (schedulerRunning) {
    const skipped: SchedulerRunSummary = {
      id: runId,
      triggerSource,
      startedAt: startedIso,
      finishedAt: getLifecycleNow().toISOString(),
      status: "skipped_overlap",
      evaluatedCount: 0,
      remindersSent: 0,
      autoRenewedCount: 0,
      failedRenewalsCount: 0,
      expiredDowngradedCount: 0,
      recoveredCount: 0,
      errorMessage: "Previous scheduler sweep is still running.",
    };
    const store = readStore();
    store.schedulerRuns.unshift(skipped);
    writeStore(store);
    return skipped;
  }

  schedulerRunning = true;
  const summary: SchedulerRunSummary = {
    id: runId,
    triggerSource,
    startedAt: startedIso,
    finishedAt: null,
    status: "running",
    evaluatedCount: 0,
    remindersSent: 0,
    autoRenewedCount: 0,
    failedRenewalsCount: 0,
    expiredDowngradedCount: 0,
    recoveredCount: 0,
    errorMessage: null,
  };

  try {
    const store = readStore();
    const userIds = new Set<string>(Object.keys(store.recordsByUserId || {}));

    // Also pull all active/trialing/past-due recurring subscriptions & paid profiles from Supabase so offline users & downtime gaps are caught
    try {
      const [{ data: srvSubs }, { data: bgSubs }, { data: srvPaidProfs }, { data: bgPaidProfs }] = await Promise.all([
        serverSupabase
          .from("subscriptions")
          .select("owner_user_id, status, tier, cycle, next_billing_date")
          .in("status", ["active", "trialing", "past_due", "renewal_due", "requires_action"]),
        bgSupabase
          .from("subscriptions")
          .select("owner_user_id, status, tier, cycle, next_billing_date")
          .in("status", ["active", "trialing", "past_due", "renewal_due", "requires_action"]),
        serverSupabase
          .from("profiles")
          .select("user_id, plan")
          .neq("plan", "free"),
        bgSupabase
          .from("profiles")
          .select("user_id, plan")
          .neq("plan", "free"),
      ]);
      const toArr = (v: any) => (Array.isArray(v) ? v : v ? [v] : []);
      for (const s of [...toArr(srvSubs), ...toArr(bgSubs)]) {
        if (s?.owner_user_id) userIds.add(String(s.owner_user_id));
      }
      for (const p of [...toArr(srvPaidProfs), ...toArr(bgPaidProfs)]) {
        if (p?.user_id) userIds.add(String(p.user_id));
      }
    } catch {
      /* continue with known store userIds */
    }

    for (const uid of userIds) {
      summary.evaluatedCount++;
      try {
        const res = await evaluateUserSubscriptionLifecycle(uid, { processTransitions: true });
        summary.remindersSent += res.remindersDispatched;
        if (res.autoRenewAttempted && !res.isExpired) {
          summary.autoRenewedCount++;
        } else if (res.autoRenewAttempted && res.isExpired) {
          summary.failedRenewalsCount++;
        }
        if (res.downgradedNow) {
          summary.expiredDowngradedCount++;
          summary.recoveredCount++;
        }
      } catch (userErr: any) {
        summary.errorMessage = summary.errorMessage || userErr?.message || "Partial user evaluation failure";
      }
    }

    summary.status = "completed";
    summary.finishedAt = getLifecycleNow().toISOString();
  } catch (err: any) {
    summary.status = "failed";
    summary.finishedAt = getLifecycleNow().toISOString();
    summary.errorMessage = err?.message || "Scheduler execution failed";
  } finally {
    schedulerRunning = false;
    const latestStore = readStore();
    latestStore.schedulerRuns.unshift(summary);
    writeStore(latestStore);
    void (async () => {
      try {
        await serverSupabase.from("subscription_scheduler_runs").insert({
          id: summary.id,
          trigger_source: summary.triggerSource,
          started_at: summary.startedAt,
          finished_at: summary.finishedAt,
          status: summary.status,
          evaluated_count: summary.evaluatedCount,
          reminders_sent: summary.remindersSent,
          auto_renewed_count: summary.autoRenewedCount,
          failed_renewals_count: summary.failedRenewalsCount,
          expired_downgraded_count: summary.expiredDowngradedCount,
          recovered_count: summary.recoveredCount,
          error_message: summary.errorMessage || null,
        });
      } catch {
        /* ignore if migration not yet applied */
      }
    })();
  }

  return summary;
}

export function startSubscriptionLifecycleScheduler(intervalMs = 5 * 60 * 1000): void {
  if (schedulerIntervalHandle) return;
  // Startup catch-up sweep immediately to catch anything missed during downtime
  runSubscriptionLifecycleScheduler("startup_catchup").catch((err) => {
    console.warn("Notice during startup subscription lifecycle catch-up:", err);
  });

  schedulerIntervalHandle = setInterval(() => {
    runSubscriptionLifecycleScheduler("interval").catch((err) => {
      console.warn("Notice during interval subscription lifecycle sweep:", err);
    });
  }, intervalMs);

  if (typeof schedulerIntervalHandle.unref === "function") {
    schedulerIntervalHandle.unref();
  }
}

export function stopSubscriptionLifecycleScheduler(): void {
  if (schedulerIntervalHandle) {
    clearInterval(schedulerIntervalHandle);
    schedulerIntervalHandle = null;
  }
}

/**
 * Update user auto-renew or schedule cancellation at period end (never revoking already-paid days unless explicitly terminating).
 */
export async function updateUserAutoRenewPreference(params: {
  userId: string;
  autoRenew?: boolean;
  cancelAtPeriodEnd?: boolean;
  recurringConsent?: boolean;
  consentSource?: string;
}): Promise<{
  success: boolean;
  record: UserSubscriptionLifecycleRecord;
  message: string;
}> {
  // Ensure lifecycle is current first
  const current = await evaluateUserSubscriptionLifecycle(params.userId, { processTransitions: true });
  return withUserLifecycleLock(params.userId, async () => {
    const store = readStore();
    const record = store.recordsByUserId[params.userId] || current.record;
    const nowIso = getLifecycleNow().toISOString();

    if (record.plan === "free" || record.status === "expired") {
      throw new Error("Auto-renewal settings apply only to an active paid Monthly or Yearly subscription.");
    }
    if (record.plan === "lifetime" || record.cycle === "lifetime") {
      throw new Error("Lifetime VIP plans never expire or renew automatically.");
    }

    if (params.autoRenew === true) {
      // Security rule: NEVER enable auto-renew without valid consent + supported recurring Stripe payment method
      if (record.provider !== "stripe" || !record.providerCustomerId || !record.providerPaymentMethodId) {
        throw new Error(
          "Auto-renew requires a verified recurring Stripe card authorization. Complete a Stripe checkout with recurring billing consent to enable Auto-Renew."
        );
      }
      if (!record.recurringConsent && !params.recurringConsent) {
        throw new Error("Explicit recurring billing consent is required before enabling Auto-Renew.");
      }

      record.autoRenew = true;
      record.recurringConsent = true;
      record.consentTimestamp = record.consentTimestamp || nowIso;
      record.consentSource = record.consentSource || params.consentSource || "subscription_settings";
      record.cancelAtPeriodEnd = false;
      record.cancellationRequestedAt = null;
      record.updatedAt = nowIso;
      store.recordsByUserId[params.userId] = record;

      appendEvent(store, {
        subscriptionId: record.subscriptionId,
        userId: params.userId,
        eventType: "auto_renew_enabled",
        planBefore: record.plan,
        planAfter: record.plan,
        cycle: record.cycle,
        statusBefore: record.status,
        statusAfter: record.status,
        reason: "User enabled automatic renewal with verified recurring consent",
      });
      writeStore(store);

      return {
        success: true,
        record,
        message: "Automatic renewal enabled for your next billing date.",
      };
    }

    if (params.cancelAtPeriodEnd === true || params.autoRenew === false) {
      record.autoRenew = false;
      if (params.cancelAtPeriodEnd) {
        record.cancelAtPeriodEnd = true;
        record.cancellationRequestedAt = nowIso;
      }
      record.updatedAt = nowIso;
      store.recordsByUserId[params.userId] = record;

      const evType: LifecycleEventType = params.cancelAtPeriodEnd ? "cancellation_scheduled" : "auto_renew_disabled";
      appendEvent(store, {
        subscriptionId: record.subscriptionId,
        userId: params.userId,
        eventType: evType,
        planBefore: record.plan,
        planAfter: record.plan,
        cycle: record.cycle,
        statusBefore: record.status,
        statusAfter: record.status,
        reason: params.cancelAtPeriodEnd
          ? "User scheduled cancellation at end of paid billing period"
          : "User disabled automatic renewal",
      });

      dispatchLifecycleNotification(store, {
        userId: params.userId,
        subscriptionId: record.subscriptionId,
        eventType: evType,
        title: params.cancelAtPeriodEnd ? "Cancellation Scheduled (Access Preserved)" : "Auto-Renew Disabled",
        description: params.cancelAtPeriodEnd
          ? `Future renewals are cancelled. Your ${record.plan.toUpperCase()} access remains active through ${record.expiryDate ? new Date(record.expiryDate).toUTCString().slice(0, 16) : "period end"}, then transitions to Free.`
          : `Automatic charges are paused. Use Renew Now before ${record.expiryDate ? new Date(record.expiryDate).toUTCString().slice(0, 16) : "period end"} if you want to continue.`,
      });

      writeStore(store);
      return {
        success: true,
        record,
        message: params.cancelAtPeriodEnd
          ? "Future renewal cancelled. Access remains active until your paid period ends."
          : "Auto-renew disabled. Access remains active until your paid period ends.",
      };
    }

    return { success: true, record, message: "No changes requested." };
  });
}

export async function updateUpcomingRenewalCycle(params: {
  userId: string;
  upcomingCycle: "monthly" | "yearly";
}): Promise<UserSubscriptionLifecycleRecord> {
  const current = await evaluateUserSubscriptionLifecycle(params.userId, { processTransitions: true });
  return withUserLifecycleLock(params.userId, async () => {
    const store = readStore();
    const record = store.recordsByUserId[params.userId] || current.record;
    record.upcomingCycle = params.upcomingCycle;
    record.updatedAt = getLifecycleNow().toISOString();
    store.recordsByUserId[params.userId] = record;
    writeStore(store);
    return record;
  });
}

/**
 * Deduplicated manual/API reminder trigger (never sends duplicate reminders for same period + window).
 */
export async function sendDeduplicatedManualRenewalReminder(params: {
  userId: string;
  email?: string | null;
}): Promise<{
  sent: boolean;
  alreadySent: boolean;
  notification: SubscriptionUserNotification | null;
  channelCapabilities: ReturnType<typeof getNotificationChannelCapabilities>;
}> {
  const evalRes = await evaluateUserSubscriptionLifecycle(params.userId, { email: params.email, processTransitions: true });
  const record = evalRes.record;
  const caps = getNotificationChannelCapabilities();

  if (record.plan === "lifetime" || record.cycle === "lifetime") {
    return { sent: false, alreadySent: false, notification: null, channelCapabilities: caps };
  }

  return withUserLifecycleLock(params.userId, async () => {
    const store = readStore();
    const latest = store.recordsByUserId[params.userId] || record;
    const now = getLifecycleNow();
    const nowIso = now.toISOString();
    const periodKey = buildPeriodKey(latest);
    if (!latest.remindersSentByPeriod[periodKey]) latest.remindersSentByPeriod[periodKey] = {};

    const expiryIso = latest.expiryDate || latest.previousExpiryDate;
    const daysRemaining = expiryIso ? Math.ceil((new Date(expiryIso).getTime() - now.getTime()) / 86400000) : 0;
    const remKey: ReminderType =
      daysRemaining <= 0 ? "on_expiry" : daysRemaining <= 1 ? "1d" : daysRemaining <= 3 ? "3d" : "7d";

    if (latest.remindersSentByPeriod[periodKey][remKey]) {
      return { sent: false, alreadySent: true, notification: null, channelCapabilities: caps };
    }

    latest.remindersSentByPeriod[periodKey][remKey] = nowIso;
    store.recordsByUserId[params.userId] = latest;
    const notif = dispatchLifecycleNotification(store, {
      userId: params.userId,
      subscriptionId: latest.subscriptionId,
      eventType: daysRemaining <= 0 ? "renewal_checkout_required" : "renewal_reminder",
      reminderType: remKey,
      periodKey,
      title:
        daysRemaining <= 0
          ? `Renewal Available: Reactivate Your ${String(latest.previousPaidPlan || latest.plan).toUpperCase()} Plan`
          : `Renewal Reminder: ${latest.plan.toUpperCase()} (${daysRemaining} day(s) left)`,
      description:
        daysRemaining <= 0
          ? "Complete a secure renewal payment on the Subscription page to restore paid features."
          : `Your ${latest.plan.toUpperCase()} plan renews on ${expiryIso ? new Date(expiryIso).toUTCString().slice(0, 16) : "your billing date"}.`,
      dedupeKey: `rem:${periodKey}:${remKey}`,
    });
    writeStore(store);

    return { sent: Boolean(notif), alreadySent: false, notification: notif, channelCapabilities: caps };
  });
}

export function getUserSubscriptionNotifications(userId: string): SubscriptionUserNotification[] {
  const store = readStore();
  return store.notifications
    .filter((n) => n.userId === userId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export function markUserSubscriptionNotificationsRead(userId: string, notificationId?: string): number {
  const store = readStore();
  const nowIso = getLifecycleNow().toISOString();
  let updated = 0;
  for (const n of store.notifications) {
    if (n.userId === userId && n.unread && (!notificationId || n.id === notificationId)) {
      n.unread = false;
      n.readAt = nowIso;
      updated++;
    }
  }
  if (updated > 0) writeStore(store);
  return updated;
}

export async function getUserSubscriptionLifecycleSummary(userId: string, email?: string | null) {
  const evalRes = await evaluateUserSubscriptionLifecycle(userId, { email, processTransitions: true });
  const store = readStore();

  const events = store.events
    .filter((e) => e.userId === userId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 50);

  const renewalAttempts = store.renewalAttempts
    .filter((a) => a.userId === userId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 30);

  const history = [
    evalRes.record,
    ...store.history.filter((h) => h.userId === userId),
  ].slice(0, 30);

  const notifications = getUserSubscriptionNotifications(userId).slice(0, 25);

  return {
    subscription: evalRes.record,
    effectivePlan: evalRes.effectivePlan,
    rawPlan: evalRes.rawPlan,
    cycle: evalRes.cycle,
    isAdmin: evalRes.isAdmin,
    isExpired: evalRes.isExpired,
    history,
    events,
    renewalAttempts,
    notifications,
    channelCapabilities: getNotificationChannelCapabilities(),
  };
}

/**
 * Authoritative Plan Limits & Feature Check Helpers (for server-side API gates)
 */
const SERVER_DEFAULT_PLAN_LIMITS: Record<CanonicalPlanId, Record<string, { limitValue: number | null; isLocked: boolean }>> = {
  free: {
    products: { limitValue: 50, isLocked: false },
    branches: { limitValue: 1, isLocked: false },
    businesses: { limitValue: 1, isLocked: false },
    team_members: { limitValue: 0, isLocked: true },
  },
  standard: {
    products: { limitValue: 500, isLocked: false },
    branches: { limitValue: 3, isLocked: false },
    businesses: { limitValue: 3, isLocked: false },
    team_members: { limitValue: 5, isLocked: false },
  },
  premium: {
    products: { limitValue: null, isLocked: false },
    branches: { limitValue: 7, isLocked: false },
    businesses: { limitValue: 7, isLocked: false },
    team_members: { limitValue: null, isLocked: false },
  },
  lifetime: {
    products: { limitValue: null, isLocked: false },
    branches: { limitValue: 10, isLocked: false },
    businesses: { limitValue: 10, isLocked: false },
    team_members: { limitValue: null, isLocked: false },
  },
};

export async function checkServerResourceEntitlement(params: {
  userId: string;
  email?: string | null;
  resourceKey: "products" | "branches" | "businesses" | "team_members";
  currentUsage: number;
}): Promise<{
  allowed: boolean;
  effectivePlan: CanonicalPlanId;
  isExpired: boolean;
  limitValue: number | null;
  isLocked: boolean;
  code?: "SUBSCRIPTION_EXPIRED" | "PLAN_LIMIT_EXCEEDED" | "FEATURE_LOCKED";
  reason?: string;
}> {
  const ent = await evaluateUserSubscriptionLifecycle(params.userId, { email: params.email, processTransitions: true });
  if (ent.isAdmin) {
    return {
      allowed: true,
      effectivePlan: "lifetime",
      isExpired: false,
      limitValue: null,
      isLocked: false,
    };
  }

  const dbResourceKey = params.resourceKey === "businesses" ? "branches" : params.resourceKey;
  let limitValue: number | null = SERVER_DEFAULT_PLAN_LIMITS[ent.effectivePlan][params.resourceKey]?.limitValue ?? null;
  let isLocked = SERVER_DEFAULT_PLAN_LIMITS[ent.effectivePlan][params.resourceKey]?.isLocked ?? false;

  try {
    const { data: limitRow } = await serverSupabase
      .from("plan_limits")
      .select("limit_value, is_locked")
      .eq("plan_key", ent.effectivePlan)
      .eq("resource_key", dbResourceKey)
      .maybeSingle();
    if (limitRow) {
      limitValue = limitRow.limit_value !== undefined ? limitRow.limit_value : limitValue;
      isLocked = Boolean(limitRow.is_locked);
    }
  } catch {
    /* use authoritative fallback limits */
  }

  if (isLocked) {
    return {
      allowed: false,
      effectivePlan: ent.effectivePlan,
      isExpired: ent.isExpired,
      limitValue,
      isLocked: true,
      code: ent.isExpired ? "SUBSCRIPTION_EXPIRED" : "FEATURE_LOCKED",
      reason: ent.isExpired
        ? "Your paid subscription has expired and your workspace reverted to Free. Renew your plan to unlock this feature."
        : `This feature (${params.resourceKey}) is locked on the ${ent.effectivePlan.toUpperCase()} plan. Upgrade to unlock it.`,
    };
  }

  if (limitValue !== null && params.currentUsage >= limitValue) {
    return {
      allowed: false,
      effectivePlan: ent.effectivePlan,
      isExpired: ent.isExpired,
      limitValue,
      isLocked: false,
      code: ent.isExpired ? "SUBSCRIPTION_EXPIRED" : "PLAN_LIMIT_EXCEEDED",
      reason: ent.isExpired
        ? `Your subscription has expired (now on Free limit: ${limitValue} ${params.resourceKey}). Renew to add more while your existing records remain preserved.`
        : `Plan limit reached (${params.currentUsage}/${limitValue} ${params.resourceKey}) on ${ent.effectivePlan.toUpperCase()} plan.`,
    };
  }

  return {
    allowed: true,
    effectivePlan: ent.effectivePlan,
    isExpired: ent.isExpired,
    limitValue,
    isLocked: false,
  };
}

/**
 * Admin Subscription Monitoring Overview & Detail Inspection (DB-backed)
 */
export async function getAdminSubscriptionMonitoringOverview() {
  const store = readStore();
  const now = getLifecycleNow();
  const nowMs = now.getTime();
  const in7DaysMs = nowMs + 7 * 24 * 60 * 60 * 1000;

  let dbSubs: any[] = [];
  let dbProfiles: any[] = [];
  try {
    const [{ data: subs }, { data: profs }] = await Promise.all([
      serverSupabase.from("subscriptions").select("*").order("created_at", { ascending: false }),
      serverSupabase.from("profiles").select("user_id, full_name, email, plan, status"),
    ]);
    dbSubs = subs || [];
    dbProfiles = profs || [];
  } catch {
    /* fallback cleanly */
  }

  const profileMap = new Map(dbProfiles.map((p: any) => [String(p.user_id), p]));
  const latestByUser = new Map<string, UserSubscriptionLifecycleRecord>();

  // First seed from lifecycle store
  for (const [uid, rec] of Object.entries(store.recordsByUserId)) {
    latestByUser.set(uid, rec);
  }
  // Fill any users present in DB subscriptions but not yet in lifecycle store
  for (const s of dbSubs) {
    const uid = String(s.owner_user_id || "");
    if (!uid) continue;
    if (!latestByUser.has(uid)) {
      latestByUser.set(uid, buildRecordFromSupabaseRow(uid, s));
    }
  }

  const usersSummary = Array.from(latestByUser.values()).map((rec) => {
    const prof = profileMap.get(rec.userId);
    const userEvents = store.events.filter((e) => e.userId === rec.userId).slice(0, 20);
    const userAttempts = store.renewalAttempts.filter((a) => a.userId === rec.userId).slice(0, 10);
    return {
      ...rec,
      fullName: prof?.full_name || null,
      email: prof?.email || null,
      events: userEvents,
      attempts: userAttempts,
    };
  });

  const activeMonthly = usersSummary.filter((u) => (u.status === "active" || u.status === "renewal_due") && u.cycle === "monthly" && u.plan !== "free").length;
  const activeYearly = usersSummary.filter((u) => (u.status === "active" || u.status === "renewal_due") && u.cycle === "yearly" && u.plan !== "free").length;
  const activeLifetime = usersSummary.filter((u) => u.plan === "lifetime" && u.status === "lifetime").length;
  const expiringSoon = usersSummary.filter((u) => {
    if (u.plan === "free" || u.plan === "lifetime" || !u.expiryDate) return false;
    const ms = new Date(u.expiryDate).getTime();
    return ms > nowMs && ms <= in7DaysMs;
  }).length;
  const expired = usersSummary.filter((u) => u.status === "expired").length;
  const downgradedToFree = usersSummary.filter((u) => Boolean(u.downgradedAt) && u.plan === "free").length;
  const awaitingCustomerAction = usersSummary.filter(
    (u) => u.status === "requires_action" || (u.status === "expired" && u.lastLifecycleError)
  ).length;
  const renewalAttemptsCount = store.renewalAttempts.length;
  const failedRenewalsCount = store.renewalAttempts.filter((a) => a.status === "failed" || a.status === "requires_action").length;

  return {
    metrics: {
      activeMonthly,
      activeYearly,
      activeLifetime,
      expiringSoon,
      expired,
      renewalAttempts: renewalAttemptsCount,
      failedRenewals: failedRenewalsCount,
      downgradedToFree,
      awaitingCustomerAction,
    },
    users: usersSummary,
    recentSchedulerRuns: store.schedulerRuns.slice(0, 20),
    channelCapabilities: getNotificationChannelCapabilities(),
  };
}

/**
 * Audited admin review/correction (STRICTLY forbids forging verified payment records).
 */
export async function adminReviewSubscriptionLifecycle(params: {
  targetUserId: string;
  adminUserId: string;
  action: "re_evaluate" | "force_expire_to_free" | "grant_complimentary";
  plan?: PaidTierKey | "lifetime";
  cycle?: BillingCycle;
  reason: string;
}) {
  if (!params.reason || !params.reason.trim()) {
    throw new Error("Audit reason is required for administrative subscription actions.");
  }

  if (params.action === "re_evaluate") {
    const evaluated = await evaluateUserSubscriptionLifecycle(params.targetUserId, { processTransitions: true });
    return { success: true, action: params.action, result: evaluated };
  }

  if (params.action === "force_expire_to_free") {
    return withUserLifecycleLock(params.targetUserId, async () => {
      const store = readStore();
      const existing = store.recordsByUserId[params.targetUserId];
      if (!existing) {
        throw new Error("Subscription lifecycle record not found for user.");
      }
      if (existing.plan === "lifetime" && !params.reason.toLowerCase().includes("revoke")) {
        throw new Error("Lifetime subscriptions cannot be expired automatically without explicit revocation reason.");
      }
      const downgraded = await performExpiryAndDowngradeToFree(
        store,
        existing,
        `Admin audited expiration: ${params.reason.trim()}`
      );
      return { success: true, action: params.action, result: downgraded };
    });
  }

  // grant_complimentary (must explicitly mark source="admin_manual" and amount=0, never fake payment)
  const targetCycle: BillingCycle = params.cycle || (params.plan === "lifetime" ? "lifetime" : "monthly");
  const requestedTier: PaidTierKey = params.plan === "standard" ? "standard" : "premium";
  const targetPlan: CanonicalPlanId =
    params.plan === "lifetime" || targetCycle === "lifetime"
      ? "lifetime"
      : requestedTier;
  const nextDate = targetCycle === "lifetime" ? null : computePeriodEndUTC(getLifecycleNow(), targetCycle);
  const rec = await recordAdminSubscriptionAssignment({
    userId: params.targetUserId,
    plan: targetPlan,
    cycle: targetCycle,
    paidTier: requestedTier,
    status: "active",
    nextBillingDate: nextDate,
    adminUserId: params.adminUserId,
    reason: `Complimentary grant (${params.reason.trim()})`,
  });

  await syncUserPlanAndSubscriptionToDatabases({
    userId: params.targetUserId,
    profilePlanSlug: rec.rawPlan,
  });

  const nowIso = getLifecycleNow().toISOString();
  const supersedeStatuses = ["active", "trialing", "suspended", "past_due", "renewal_due", "requires_action"];
  await Promise.allSettled([
    updateSubscriptionsSafe(serverSupabase, params.targetUserId, supersedeStatuses, { status: "superseded", updated_at: nowIso }),
    updateSubscriptionsSafe(bgSupabase, params.targetUserId, supersedeStatuses, { status: "superseded", updated_at: nowIso }),
  ]);
  const compRow = {
    owner_user_id: params.targetUserId,
    tier: requestedTier,
    cycle: targetCycle,
    status: "active",
    amount: 0,
    start_date: nowIso,
    current_period_start: nowIso,
    current_period_end: nextDate,
    next_billing_date: nextDate,
    source: "admin_manual",
    created_at: nowIso,
    updated_at: nowIso,
  };
  await Promise.allSettled([
    insertSubscriptionSafe(serverSupabase, compRow),
    insertSubscriptionSafe(bgSupabase, compRow),
  ]);

  return { success: true, action: params.action, result: rec };
}

/**
 * Admin Manual Plan, Trial Access & Extension Manager:
 * Allows admins from Admin -> Users to upgrade/downgrade to Free/Standard/Premium,
 * appoint trial or manual paid access for custom days/months/years (or Monthly/Yearly/Lifetime),
 * and extend active plans before expiry while preserving remaining paid time.
 */
export async function adminManageUserManualPlan(params: {
  targetUserId: string;
  adminUserId: string;
  operation: "set" | "extend";
  tier: "free" | "standard" | "premium";
  durationMode: "monthly" | "yearly" | "lifetime" | "custom";
  customValue?: number;
  customUnit?: CustomDurationUnit;
  isTrial?: boolean;
  reason?: string;
  accountStatus?: "active" | "suspended";
}) {
  const now = getLifecycleNow();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();

  if (params.tier === "free") {
    if (params.operation === "extend") {
      throw new Error("Free plan cannot be extended. Select Standard or Premium to extend access.");
    }
    const rec = await recordAdminSubscriptionAssignment({
      userId: params.targetUserId,
      plan: "free",
      cycle: "monthly",
      paidTier: null,
      status: params.accountStatus === "suspended" ? "suspended" : "active",
      nextBillingDate: null,
      adminUserId: params.adminUserId,
      reason: params.reason?.trim() || "Admin manually changed plan to Free",
      paymentMethodLabel: "Admin Manual Assignment (Free)",
      notifyUser: true,
    });

    await syncUserPlanAndSubscriptionToDatabases({
      userId: params.targetUserId,
      profilePlanSlug: "free",
      subStatusUpdate: {
        fromStatuses: ["active", "trialing", "suspended", "past_due", "renewal_due", "requires_action"],
        newStatus: "superseded",
      },
    });

    try {
      const freeSubRow = {
        owner_user_id: params.targetUserId,
        tier: "free",
        cycle: "monthly",
        status: params.accountStatus === "suspended" ? "suspended" : "active",
        amount: 0,
        next_billing_date: null,
        source: "admin_manual",
        payment_method: "Admin Manual Assignment (Free)",
        created_at: nowIso,
        updated_at: nowIso,
      };
      await Promise.allSettled([
        insertSubscriptionSafe(serverSupabase, freeSubRow),
        insertSubscriptionSafe(bgSupabase, freeSubRow),
      ]);
    } catch {
      /* best effort DB mirror */
    }

    try {
      await referralStorage.ensureHydrated();
      referralService.syncUserEligibilityOnSubscriptionChange({
        userId: params.targetUserId,
        newPlan: "free",
        newStatus: "free",
        reason: params.reason?.trim() || "Admin manually downgraded to Free",
      });
      await referralStorage.flushSupabaseSync();
    } catch {
      /* ignore referral sync error */
    }

    return {
      success: true,
      canonicalPlan: "free",
      subscription: rec,
    };
  }

  const paidTier: PaidTierKey = params.tier === "standard" ? "standard" : "premium";

  if (params.durationMode === "lifetime") {
    const rec = await recordAdminSubscriptionAssignment({
      userId: params.targetUserId,
      plan: "lifetime",
      cycle: "lifetime",
      paidTier,
      status: params.accountStatus === "suspended" ? "suspended" : "active",
      nextBillingDate: null,
      adminUserId: params.adminUserId,
      reason: params.reason?.trim() || `Admin manually assigned ${paidTier} lifetime plan`,
      paymentMethodLabel: "Admin Manual Lifetime",
      notifyUser: true,
    });

    await syncUserPlanAndSubscriptionToDatabases({
      userId: params.targetUserId,
      profilePlanSlug: rec.rawPlan,
      subStatusUpdate: {
        fromStatuses: ["active", "trialing", "suspended", "past_due", "renewal_due", "requires_action"],
        newStatus: "superseded",
      },
    });

    const ltRow = {
      owner_user_id: params.targetUserId,
      tier: paidTier,
      cycle: "lifetime",
      status: params.accountStatus === "suspended" ? "suspended" : "active",
      amount: 0,
      start_date: nowIso,
      current_period_start: nowIso,
      current_period_end: null,
      next_billing_date: null,
      source: "admin_manual",
      payment_method: "Admin Manual Lifetime",
      created_at: nowIso,
      updated_at: nowIso,
    };
    await Promise.allSettled([
      insertSubscriptionSafe(serverSupabase, ltRow),
      insertSubscriptionSafe(bgSupabase, ltRow),
    ]);

    try {
      await referralStorage.ensureHydrated();
      referralService.syncUserEligibilityOnSubscriptionChange({
        userId: params.targetUserId,
        newPlan: normalizePlanTier(rec.rawPlan, "lifetime"),
        newStatus: "active",
        reason: params.reason?.trim() || `Admin assigned ${rec.rawPlan}`,
      });
      await referralStorage.flushSupabaseSync();
    } catch {
      /* ignore referral sync error */
    }

    return {
      success: true,
      canonicalPlan: rec.rawPlan,
      subscription: rec,
    };
  }

  // Monthly / Yearly / Custom Duration (Trial or Paid Manual Access)
  let durationValue = 1;
  let durationUnit: CustomDurationUnit = "months";
  let targetCycle: BillingCycle = "monthly";

  if (params.durationMode === "yearly") {
    durationValue = 1;
    durationUnit = "years";
    targetCycle = "yearly";
  } else if (params.durationMode === "monthly") {
    durationValue = 1;
    durationUnit = "months";
    targetCycle = "monthly";
  } else {
    const rawVal = Math.floor(Number(params.customValue) || 0);
    const unit: CustomDurationUnit =
      params.customUnit === "days" || params.customUnit === "years" ? params.customUnit : "months";
    const maxAllowed = unit === "days" ? 3650 : unit === "months" ? 120 : 50;
    if (!Number.isFinite(rawVal) || rawVal < 1 || rawVal > maxAllowed) {
      throw new Error(`Custom duration must be between 1 and ${maxAllowed} ${unit}.`);
    }
    durationValue = rawVal;
    durationUnit = unit;
    targetCycle = "custom";
  }

  // Resolve current active/trialing expiry if extending so remaining days are preserved
  const { liveSubRow } = await hydrateRecordFromSupabaseIfNeeded(params.targetUserId);
  const store = readStore();
  const existingStoreRec = store.recordsByUserId[params.targetUserId];

  let anchorDate = now;
  let preservedStartDate: string | null = null;
  let preservedCycle: BillingCycle = targetCycle;

  if (params.operation === "extend") {
    const candidates: Array<{ expiry: string | null; start: string | null; status: string | null; cycle: string | null }> = [];
    if (existingStoreRec) {
      candidates.push({
        expiry: existingStoreRec.expiryDate,
        start: existingStoreRec.startDate,
        status: existingStoreRec.status,
        cycle: existingStoreRec.cycle,
      });
    }
    if (liveSubRow) {
      candidates.push({
        expiry: liveSubRow.next_billing_date || liveSubRow.current_period_end || null,
        start: liveSubRow.start_date || liveSubRow.created_at || null,
        status: liveSubRow.status || null,
        cycle: liveSubRow.cycle || null,
      });
    }

    let bestFutureExpiryMs = 0;
    for (const c of candidates) {
      const st = String(c.status || "").toLowerCase();
      if (st !== "active" && st !== "trialing" && st !== "renewal_due") continue;
      if (String(c.cycle || "").toLowerCase() === "lifetime") continue;
      if (!c.expiry) continue;
      const ms = new Date(c.expiry).getTime();
      if (Number.isFinite(ms) && ms > nowMs && ms > bestFutureExpiryMs) {
        bestFutureExpiryMs = ms;
        preservedStartDate = c.start;
        if (c.cycle === "yearly" || c.cycle === "monthly" || c.cycle === "custom") {
          preservedCycle = c.cycle;
        }
      }
    }

    if (bestFutureExpiryMs > nowMs) {
      anchorDate = new Date(bestFutureExpiryMs);
      // If user was already on monthly/yearly and admin extends, keep custom if custom duration requested, or keep monthly/yearly
      if (params.durationMode === "monthly" && preservedCycle === "monthly") targetCycle = "monthly";
      else if (params.durationMode === "yearly" && preservedCycle === "yearly") targetCycle = "yearly";
    }
  }

  const nextBillingDate = computeCustomPeriodEndUTC(anchorDate, durationValue, durationUnit);
  const durationLabel = formatCustomDurationLabel(durationValue, durationUnit);
  const isTrial = Boolean(params.isTrial);
  const subStatus: "active" | "trialing" | "suspended" =
    params.accountStatus === "suspended" ? "suspended" : isTrial ? "trialing" : "active";

  const methodLabel = isTrial
    ? `Admin Manual Trial (${durationLabel})`
    : params.operation === "extend"
    ? `Admin Manual Extension (+${durationLabel})`
    : targetCycle === "custom"
    ? `Admin Manual (${durationLabel})`
    : `Admin Manual (${targetCycle === "yearly" ? "Yearly" : "Monthly"})`;

  const rec = await recordAdminSubscriptionAssignment({
    userId: params.targetUserId,
    plan: paidTier,
    cycle: targetCycle,
    paidTier,
    status: subStatus,
    nextBillingDate,
    adminUserId: params.adminUserId,
    reason:
      params.reason?.trim() ||
      (params.operation === "extend"
        ? `Admin extended ${paidTier} plan by ${durationLabel}`
        : isTrial
        ? `Admin granted ${durationLabel} ${paidTier} trial access`
        : `Admin assigned ${paidTier} (${durationLabel})`),
    isTrial,
    customDuration: { value: durationValue, unit: durationUnit },
    customDurationLabel: durationLabel,
    startDateOverride: preservedStartDate,
    paymentMethodLabel: methodLabel,
    notifyUser: true,
    isExtension: params.operation === "extend",
  });

  await syncUserPlanAndSubscriptionToDatabases({
    userId: params.targetUserId,
    profilePlanSlug: rec.rawPlan,
    subStatusUpdate: {
      fromStatuses: ["active", "trialing", "suspended", "past_due", "renewal_due", "requires_action"],
      newStatus: "superseded",
    },
  });

  const subRowInsert = {
    owner_user_id: params.targetUserId,
    tier: paidTier,
    cycle: targetCycle,
    status: subStatus,
    amount: 0,
    start_date: preservedStartDate || nowIso,
    current_period_start: nowIso,
    current_period_end: nextBillingDate,
    next_billing_date: nextBillingDate,
    source: "admin_manual",
    payment_method: methodLabel,
    created_at: nowIso,
    updated_at: nowIso,
  };

  await Promise.allSettled([
    insertSubscriptionSafe(serverSupabase, subRowInsert),
    insertSubscriptionSafe(bgSupabase, subRowInsert),
  ]);

  try {
    await referralStorage.ensureHydrated();
    referralService.syncUserEligibilityOnSubscriptionChange({
      userId: params.targetUserId,
      newPlan: normalizePlanTier(rec.rawPlan, targetCycle === "custom" ? "monthly" : targetCycle),
      newStatus: subStatus === "suspended" ? "suspended" : subStatus,
      reason: params.reason?.trim() || methodLabel,
    });
    await referralStorage.flushSupabaseSync();
  } catch {
    /* ignore referral sync error */
  }

  return {
    success: true,
    canonicalPlan: rec.rawPlan,
    subscription: rec,
  };
}

export function getLifecycleRecordForTests(userId: string): UserSubscriptionLifecycleRecord | null {
  const store = readStore();
  return store.recordsByUserId[userId] || null;
}

export function seedLifecycleRecordForTests(record: UserSubscriptionLifecycleRecord): void {
  if (!isTestRuntime()) return;
  const store = readStore();
  store.recordsByUserId[record.userId] = record;
  writeStore(store);
}

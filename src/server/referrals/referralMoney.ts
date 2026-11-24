/**
 * GeFlow AI — Deterministic Monetary, Timezone & Working-Day SLA Utilities
 *
 * All referral commission and wallet ledger math executes in integer cents
 * to prevent JavaScript IEEE-754 floating-point drift.
 */

export type IntegerCents = number;

/**
 * Converts a dollar amount (number or numeric string) into rounded integer cents.
 */
export function toCents(amount: number | string): IntegerCents {
  const num = typeof amount === "string" ? Number(amount.trim()) : Number(amount);
  if (!Number.isFinite(num)) {
    throw new Error(`Invalid monetary value: ${amount}`);
  }
  return Math.round((num + Number.EPSILON) * 100);
}

/**
 * Converts integer cents back into a 2-decimal dollar number.
 */
export function fromCents(cents: IntegerCents): number {
  if (!Number.isFinite(cents)) return 0;
  return Math.round(cents) / 100;
}

/**
 * Computes percentage of baseCents deterministically in integer cents.
 * Supports fractional percentages (e.g. 2.5%, 3%, 15%).
 * Uses basis points * 100 (or exact multiplication then Math.round).
 */
export function calculatePercentCents(baseCents: IntegerCents, percent: number): IntegerCents {
  if (!Number.isFinite(baseCents) || baseCents <= 0) return 0;
  if (!Number.isFinite(percent) || percent <= 0) return 0;
  // Convert percent to scaled integer (e.g., 3.25% -> 325 hundredths of a percent)
  const scaledPercent = Math.round(percent * 100);
  // (baseCents * scaledPercent) / 10_000 rounded half-up
  return Math.round((baseCents * scaledPercent) / 10000);
}

/**
 * Formats integer cents as currency string (e.g. "$125.00").
 */
export function formatCents(cents: IntegerCents, currency = "USD"): string {
  const value = fromCents(cents);
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency.toUpperCase(),
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `$${value.toFixed(2)}`;
  }
}

/**
 * Returns YYYY-MM in the configured IANA timezone (defaults to UTC).
 */
export function getCalendarMonthKey(date: Date | string, timeZone = "UTC"): string {
  const d = typeof date === "string" ? new Date(date) : date;
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
    }).formatToParts(d);
    const year = parts.find((p) => p.type === "year")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    if (year && month) return `${year}-${month}`;
  } catch {
    // Fallback if invalid timezone string is supplied
  }
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

/**
 * Returns YYYY-MM-DD in the configured IANA timezone.
 */
export function getDateKeyInTimezone(date: Date | string, timeZone = "UTC"): string {
  const d = typeof date === "string" ? new Date(date) : date;
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(d);
    const year = parts.find((p) => p.type === "year")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    const day = parts.find((p) => p.type === "day")?.value;
    if (year && month && day) return `${year}-${month}-${day}`;
  } catch {
    /* fallback */
  }
  return d.toISOString().slice(0, 10);
}

/**
 * Returns day-of-week index (0 = Sun .. 6 = Sat) in the configured timezone.
 */
function getWeekdayInTimezone(date: Date, timeZone = "UTC"): number {
  try {
    const str = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short" }).format(date);
    const map: Record<string, number> = {
      Sun: 0,
      Mon: 1,
      Tue: 2,
      Wed: 3,
      Thu: 4,
      Fri: 5,
      Sat: 6,
    };
    if (str in map) return map[str];
  } catch {
    /* fallback */
  }
  return date.getUTCDay();
}

/**
 * Adds N working days to a starting timestamp, skipping weekends (Sat/Sun)
 * and configured YYYY-MM-DD public holidays in the platform timezone.
 */
export function addWorkingDays(
  startDate: Date | string,
  workingDays: number,
  options?: { timeZone?: string; holidays?: string[] }
): Date {
  const timeZone = options?.timeZone || "UTC";
  const holidaySet = new Set((options?.holidays || []).map((h) => h.trim()));
  const cursor = new Date(typeof startDate === "string" ? new Date(startDate).getTime() : startDate.getTime());

  let added = 0;
  let guard = 0;
  while (added < workingDays && guard < 365) {
    guard++;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const dayOfWeek = getWeekdayInTimezone(cursor, timeZone);
    const dateKey = getDateKeyInTimezone(cursor, timeZone);
    if (dayOfWeek !== 0 && dayOfWeek !== 6 && !holidaySet.has(dateKey)) {
      added++;
    }
  }
  return cursor;
}

/**
 * GeFlow AI — Deterministic Referral Financial Math & Calendar/SLA Utilities
 *
 * Uses integer-cent math exclusively (never binary floating-point currency math).
 */

export function toCents(amount: number): number {
  const num = Number(amount);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100);
}

export function fromCents(cents: number): number {
  const num = Number(cents);
  if (!Number.isFinite(num)) return 0;
  return Number((Math.round(num) / 100).toFixed(2));
}

/**
 * Computes exact integer cents for (baseCents * ratePercent / 100).
 * Uses half-up rounding by default, or floor when configured.
 */
export function calculatePercentageCents(
  baseCents: number,
  ratePercent: number,
  rounding: "half_up" | "floor" = "half_up"
): number {
  if (baseCents <= 0 || ratePercent <= 0) return 0;
  // Convert ratePercent to basis points * 100 (integer) to avoid float inaccuracy (e.g. 19.99% -> 199900 / 10000)
  const rateScaled = Math.round(ratePercent * 10000); // e.g., 5% => 50000; 2.5% => 25000
  const numerator = BigInt(Math.round(baseCents)) * BigInt(rateScaled);
  const divisor = BigInt(1000000); // 100% * 10000

  if (rounding === "floor") {
    return Number(numerator / divisor);
  }
  const half = divisor / BigInt(2);
  return Number((numerator + half) / divisor);
}

/**
 * Returns YYYY-MM calendar month string in the specified IANA timezone.
 */
export function getCalendarMonthKey(dateInput: Date | string = new Date(), timeZone = "UTC"): string {
  const d = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  const safeDate = Number.isNaN(d.getTime()) ? new Date() : d;
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
    }).formatToParts(safeDate);
    const year = parts.find((p) => p.type === "year")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    if (year && month) return `${year}-${month}`;
  } catch {
    /* fallback to UTC */
  }
  return safeDate.toISOString().slice(0, 7);
}

/**
 * Formats YYYY-MM-DD in the specified timezone.
 */
export function getLocalDateKey(dateInput: Date | string, timeZone = "UTC"): string {
  const d = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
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
 * Adds N working days respecting configured workingDays (0=Sun..6=Sat) and YYYY-MM-DD holidays.
 */
export function addWorkingDays(
  startDate: Date,
  targetWorkingDays: number,
  options?: {
    workingDays?: number[];
    holidays?: string[];
    timeZone?: string;
  }
): Date {
  const workingDays = options?.workingDays?.length ? options.workingDays : [1, 2, 3, 4, 5];
  const holidaySet = new Set((options?.holidays || []).map((h) => h.trim()));
  const tz = options?.timeZone || "UTC";

  const cursor = new Date(startDate.getTime());
  let added = 0;
  let safetyCounter = 0;
  while (added < targetWorkingDays && safetyCounter < 60) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    safetyCounter++;
    const dateKey = getLocalDateKey(cursor, tz);
    // Determine day of week in target timezone
    let dow = cursor.getUTCDay();
    try {
      const weekdayShort = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(cursor);
      const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
      if (map[weekdayShort] !== undefined) dow = map[weekdayShort];
    } catch {
      /* fallback */
    }

    if (workingDays.includes(dow) && !holidaySet.has(dateKey)) {
      added++;
    }
  }
  return cursor;
}

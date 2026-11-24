/**
 * GeFlow AI — Exact Minor-Unit (Cents) & Decimal Financial Arithmetic
 *
 * Strictly prohibits binary IEEE-754 floating-point arithmetic inside financial
 * commission calculations, discounts, wallet reservations, and ledger reconciliations.
 */

export function parseDecimalToCents(input: number | string): number {
  if (typeof input === "number") {
    if (!Number.isFinite(input)) {
      throw new Error("Invalid non-finite monetary amount.");
    }
    return parseDecimalToCents(input.toFixed(2));
  }
  const raw = String(input ?? "").trim().replace(/[$,\s]/g, "");
  if (!raw) {
    throw new Error("Monetary amount cannot be empty.");
  }
  const match = raw.match(/^(-)?(\d+)(?:\.(\d+))?$/);
  if (!match) {
    throw new Error(`Malformed monetary amount: '${input}'.`);
  }
  const sign = match[1] ? -1 : 1;
  const whole = parseInt(match[2], 10);
  const fracRaw = (match[3] || "").padEnd(3, "0");
  const centsTwo = parseInt(fracRaw.slice(0, 2), 10);
  const thirdDigit = parseInt(fracRaw.slice(2, 3), 10);
  const roundUp = thirdDigit >= 5 ? 1 : 0;
  const total = sign * (whole * 100 + centsTwo + roundUp);
  if (!Number.isSafeInteger(total)) {
    throw new Error("Monetary amount exceeds safe integer minor-unit precision.");
  }
  return total;
}

export function centsToAmount(cents: number): number {
  if (!Number.isFinite(cents)) return 0;
  const rounded = Math.trunc(cents);
  return Number((rounded / 100).toFixed(2));
}

export function formatCentsUsd(cents: number, currency = "USD"): string {
  const safe = Math.trunc(cents || 0);
  const abs = Math.abs(safe);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, "0");
  const prefix = safe < 0 ? "-" : "";
  const symbol = currency.toUpperCase() === "USD" ? "$" : `${currency.toUpperCase()} `;
  return `${prefix}${symbol}${whole.toLocaleString("en-US")}.${frac}`;
}

/**
 * Deterministic half-up calculation in exact integer minor units:
 * commissionCents = round((baseCents * rateBps) / 10000)
 * using BigInt intermediate products to prevent overflow.
 */
export function calculateRateCommissionCents(baseCents: number, rateBps: number): number {
  if (!Number.isInteger(baseCents) || baseCents < 0) {
    throw new Error(`Commission base must be a non-negative integer in cents, got: ${baseCents}`);
  }
  if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > 10000) {
    throw new Error(`Commission rateBps must be an integer between 0 and 10000, got: ${rateBps}`);
  }
  const numerator = BigInt(baseCents) * BigInt(rateBps);
  const quotient = numerator / 10000n;
  const remainder = numerator % 10000n;
  const rounded = remainder >= 5000n ? quotient + 1n : quotient;
  return Number(rounded);
}

/**
 * Deterministic discount calculation in exact integer minor units.
 */
export function calculateDiscountCents(subtotalCents: number, discountBps: number): number {
  if (!Number.isInteger(subtotalCents) || subtotalCents < 0) {
    throw new Error(`Subtotal must be non-negative integer cents, got: ${subtotalCents}`);
  }
  if (!Number.isInteger(discountBps) || discountBps < 0 || discountBps > 10000) {
    throw new Error(`Discount bps must be 0..10000, got: ${discountBps}`);
  }
  const raw = calculateRateCommissionCents(subtotalCents, discountBps);
  return Math.min(subtotalCents, raw);
}

/**
 * Returns YYYY-MM calendar month string in the specified IANA platform timezone.
 */
export function getCalendarMonthKey(dateInput: Date | string, timeZone = "UTC"): string {
  const date = typeof dateInput === "string" ? new Date(dateInput) : dateInput;
  const safeTz = timeZone && timeZone.trim() ? timeZone.trim() : "UTC";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: safeTz,
      year: "numeric",
      month: "2-digit",
    }).formatToParts(date);
    const year = parts.find((p) => p.type === "year")?.value;
    const month = parts.find((p) => p.type === "month")?.value;
    if (year && month) return `${year}-${month}`;
  } catch {
    // Fallback to UTC if an invalid timezone string was saved
  }
  const utcYear = date.getUTCFullYear();
  const utcMonth = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${utcYear}-${utcMonth}`;
}

/**
 * Adds N working days (Mon–Fri) from the given date for SLA target computation.
 */
export function addWorkingDaysIso(fromDate: Date, workingDays = 3): string {
  const cursor = new Date(fromDate.getTime());
  let remaining = Math.max(0, Math.trunc(workingDays));
  while (remaining > 0) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) {
      remaining--;
    }
  }
  return cursor.toISOString();
}

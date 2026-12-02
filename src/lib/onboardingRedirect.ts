import { validateRedirectPath } from "@/lib/appUrl";

export const REFERRAL_CODE_KEY = "geflow_referral_code";
export const REFERRAL_VALIDATED_KEY = "geflow_referral_code_validated";
export const CHECKOUT_INTENT_KEY = "geflow_checkout_intent";
export const PENDING_ONBOARDING_KEY = "geflow_pending_business_onboarding";

export interface CheckoutIntent {
  plan: "standard" | "premium";
  period: "monthly" | "yearly" | "lifetime";
  coupon?: string | null;
  referralCode?: string | null;
  isRenewal?: boolean;
  savedAt: number;
}

export interface OnboardingResolveOptions {
  accessToken?: string | null;
  email?: string | null;
  userId?: string | null;
  requestedRedirect?: string | null;
  justPaid?: boolean;
  knownHasBusiness?: boolean | null;
  resumeCheckoutIntent?: boolean;
}

export function isAdminEmail(email?: string | null): boolean {
  return String(email || "").trim().toLowerCase() === "gepardwebs@gmail.com";
}

function readCookie(name: string): string {
  if (typeof document === "undefined") return "";
  try {
    const pairs = document.cookie ? document.cookie.split(";") : [];
    for (const part of pairs) {
      const idx = part.indexOf("=");
      if (idx === -1) continue;
      const k = part.slice(0, idx).trim();
      if (k === name) {
        return decodeURIComponent(part.slice(idx + 1).trim());
      }
    }
  } catch {
    /* ignore */
  }
  return "";
}

function writeCookie(name: string, value: string, maxAgeSeconds: number = 60 * 60 * 24 * 30): void {
  if (typeof document === "undefined") return;
  try {
    const secure = typeof window !== "undefined" && window.location?.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax${secure}`;
  } catch {
    /* ignore */
  }
}

function clearCookie(name: string): void {
  if (typeof document === "undefined") return;
  try {
    document.cookie = `${name}=; Path=/; Max-Age=0; SameSite=Lax`;
  } catch {
    /* ignore */
  }
}

export function getStoredReferralCode(): string {
  if (typeof window === "undefined") return "";
  try {
    const fromLs = (localStorage.getItem(REFERRAL_CODE_KEY) || "").trim().toUpperCase();
    const isValidated = localStorage.getItem(REFERRAL_VALIDATED_KEY) === "1";
    if (fromLs && isValidated) return fromLs;

    const fromCookie = readCookie(REFERRAL_CODE_KEY).trim().toUpperCase();
    if (fromCookie) {
      localStorage.setItem(REFERRAL_CODE_KEY, fromCookie);
      localStorage.setItem(REFERRAL_VALIDATED_KEY, "1");
      return fromCookie;
    }

    // Legacy fallback if present before REFERRAL_VALIDATED_KEY existed
    return fromLs;
  } catch {
    return "";
  }
}

export function hasValidatedReferralCode(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return Boolean(localStorage.getItem(REFERRAL_CODE_KEY)) && localStorage.getItem(REFERRAL_VALIDATED_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveValidatedReferralCode(code: string): boolean {
  const clean = String(code || "").trim().toUpperCase();
  if (!clean || typeof window === "undefined") return false;
  try {
    const existing = (localStorage.getItem(REFERRAL_CODE_KEY) || "").trim().toUpperCase();
    const existingValidated = localStorage.getItem(REFERRAL_VALIDATED_KEY) === "1";
    // First-valid-wins: do not overwrite an already validated referral attribution
    if (existing && existingValidated && existing !== clean) {
      return false;
    }
    localStorage.setItem(REFERRAL_CODE_KEY, clean);
    localStorage.setItem(REFERRAL_VALIDATED_KEY, "1");
    writeCookie(REFERRAL_CODE_KEY, clean);
    return true;
  } catch {
    return false;
  }
}

export function clearStoredReferralCode(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(REFERRAL_CODE_KEY);
    localStorage.removeItem(REFERRAL_VALIDATED_KEY);
    clearCookie(REFERRAL_CODE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Validates a referral code with the backend before persisting attribution locally.
 * Invalid/disabled codes NEVER overwrite a locked valid attribution and are never saved.
 */
export async function captureAndValidateReferralCode(
  rawCode: string,
  path: string = "/pricing",
  fetcher: typeof fetch = fetch
): Promise<{ valid: boolean; code: string | null; reason?: string }> {
  const clean = String(rawCode || "").trim().toUpperCase();
  if (!clean) {
    return { valid: false, code: null, reason: "Blank referral code" };
  }

  try {
    const res = await fetcher("/api/referrals/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: clean }),
    });
    const json = await res.json().catch(() => null);

    if (!res.ok || !json?.valid) {
      // Do not keep an unvalidated stale code in storage if it fails validation
      try {
        const stored = (localStorage.getItem(REFERRAL_CODE_KEY) || "").trim().toUpperCase();
        const isLockedValid = localStorage.getItem(REFERRAL_VALIDATED_KEY) === "1";
        if (stored === clean && !isLockedValid) {
          clearStoredReferralCode();
        }
      } catch {
        /* ignore */
      }
      console.warn("Ignoring invalid or unavailable referral code:", json?.reason || clean);
      return { valid: false, code: null, reason: json?.reason || "Invalid referral code" };
    }

    const canonicalCode = String(json.code || clean).trim().toUpperCase();
    saveValidatedReferralCode(canonicalCode);

    // Track link click at most once per session for validated codes only
    if (typeof window !== "undefined") {
      try {
        const sessionKey = `geflow_ref_click_${canonicalCode}`;
        if (!sessionStorage.getItem(sessionKey)) {
          sessionStorage.setItem(sessionKey, "1");
          fetcher("/api/referrals/click", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code: canonicalCode, path }),
          }).catch(() => {});
        }
      } catch {
        /* ignore sessionStorage errors */
      }
    }

    return { valid: true, code: canonicalCode };
  } catch {
    console.warn("Unable to validate referral code right now.");
    return { valid: false, code: null, reason: "Validation request failed" };
  }
}

export function saveCheckoutIntent(intent: Omit<CheckoutIntent, "savedAt">): void {
  if (typeof window === "undefined") return;
  try {
    const payload: CheckoutIntent = {
      ...intent,
      coupon: intent.coupon ? intent.coupon.trim().toUpperCase() : null,
      referralCode: intent.referralCode ? intent.referralCode.trim().toUpperCase() : null,
      savedAt: Date.now(),
    };
    sessionStorage.setItem(CHECKOUT_INTENT_KEY, JSON.stringify(payload));
    localStorage.setItem(CHECKOUT_INTENT_KEY, JSON.stringify(payload));
  } catch {
    /* ignore */
  }
}

export function getCheckoutIntent(maxAgeMs: number = 1000 * 60 * 60 * 4): CheckoutIntent | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(CHECKOUT_INTENT_KEY) || localStorage.getItem(CHECKOUT_INTENT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CheckoutIntent;
    if (!parsed || !parsed.plan || !parsed.period) return null;
    if (Date.now() - Number(parsed.savedAt || 0) > maxAgeMs) {
      clearCheckoutIntent();
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearCheckoutIntent(): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem(CHECKOUT_INTENT_KEY);
    localStorage.removeItem(CHECKOUT_INTENT_KEY);
  } catch {
    /* ignore */
  }
}

export function buildCheckoutUrlFromIntent(intent: CheckoutIntent): string {
  const qs = new URLSearchParams();
  qs.set("plan", intent.plan);
  qs.set("period", intent.period);
  if (intent.coupon) qs.set("coupon", intent.coupon);
  if (intent.referralCode) qs.set("ref", intent.referralCode);
  if (intent.isRenewal) qs.set("renew", "1");
  return `/checkout?${qs.toString()}`;
}

export function markPendingBusinessOnboarding(userId?: string | null): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(
      PENDING_ONBOARDING_KEY,
      JSON.stringify({ userId: userId || null, at: Date.now() })
    );
  } catch {
    /* ignore */
  }
}

export function clearPendingBusinessOnboarding(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(PENDING_ONBOARDING_KEY);
  } catch {
    /* ignore */
  }
}

export function hasPendingBusinessOnboarding(userId?: string | null, maxAgeMs: number = 1000 * 60 * 60 * 24): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = localStorage.getItem(PENDING_ONBOARDING_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (Date.now() - Number(parsed?.at || 0) > maxAgeMs) {
      clearPendingBusinessOnboarding();
      return false;
    }
    if (userId && parsed?.userId && parsed.userId !== userId) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function resolvePostPaymentDestination(opts: {
  isAdmin?: boolean;
  email?: string | null;
  hasBusiness: boolean;
}): string {
  if (opts.isAdmin || isAdminEmail(opts.email)) {
    return "/admin";
  }
  return opts.hasBusiness ? "/dashboard" : "/setup/business";
}

export async function fetchAuthoritativeUserBusinessStatus(
  accessToken: string,
  fetcher: typeof fetch = fetch
): Promise<{
  ownedCount: number;
  staffCount: number;
  plan: string;
  isAdmin: boolean;
} | null> {
  if (!accessToken) return null;
  try {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 3500) : null;
    const res = await fetcher("/api/user/businesses", {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (timer) clearTimeout(timer);
    if (!res.ok) return null;
    const json = await res.json().catch(() => null);
    if (!json?.success) return null;

    const owned = Array.isArray(json.owned) ? json.owned : [];
    const staff = Array.isArray(json.staff) ? json.staff : [];

    try {
      if (owned.length > 0) localStorage.setItem("geflow.workspaceMode", "business");
      else if (staff.length > 0) localStorage.setItem("geflow.workspaceMode", "employee");
    } catch {
      /* ignore */
    }

    return {
      ownedCount: owned.length,
      staffCount: staff.length,
      plan: String(json.plan || "free").toLowerCase(),
      isAdmin: Boolean(json.user?.isAdmin) || isAdminEmail(json.user?.email),
    };
  } catch {
    return null;
  }
}

export async function resolvePostAuthDestination(
  opts: OnboardingResolveOptions,
  fetcher: typeof fetch = fetch
): Promise<string> {
  const admin = isAdminEmail(opts.email);
  const safeRequested = opts.requestedRedirect
    ? validateRedirectPath(opts.requestedRedirect, "")
    : "";

  const isAuthPage =
    safeRequested === "/login" ||
    safeRequested === "/signup" ||
    safeRequested.startsWith("/login?") ||
    safeRequested.startsWith("/signup?") ||
    safeRequested.startsWith("/auth/callback");

  if (admin) {
    return safeRequested && !isAuthPage ? safeRequested : "/admin";
  }

  // If explicitly resuming a checkout route (e.g. /checkout?plan=standard&period=monthly)
  if (safeRequested && safeRequested.startsWith("/checkout")) {
    return safeRequested;
  }

  if (opts.resumeCheckoutIntent) {
    const intent = getCheckoutIntent();
    if (intent) {
      return buildCheckoutUrlFromIntent(intent);
    }
  }

  let ownedCount: number | null = typeof opts.knownHasBusiness === "boolean" ? (opts.knownHasBusiness ? 1 : 0) : null;
  let staffCount = 0;
  let plan = "free";
  let serverAdmin = admin;

  if (opts.accessToken) {
    const status = await fetchAuthoritativeUserBusinessStatus(opts.accessToken, fetcher);
    if (status) {
      ownedCount = status.ownedCount;
      staffCount = status.staffCount;
      plan = status.plan;
      serverAdmin = serverAdmin || status.isAdmin;
    }
  }

  if (serverAdmin) {
    return safeRequested && !isAuthPage ? safeRequested : "/admin";
  }

  const pendingOnboarding = hasPendingBusinessOnboarding(opts.userId);

  if (ownedCount === 0) {
    const hasPaidPlan = plan !== "free" && plan !== "";
    if (opts.justPaid || pendingOnboarding || (hasPaidPlan && staffCount === 0)) {
      return "/setup/business";
    }
  } else if (ownedCount !== null && ownedCount > 0) {
    clearPendingBusinessOnboarding();
    if (safeRequested && !isAuthPage && !safeRequested.startsWith("/setup")) {
      return safeRequested;
    }
    return "/dashboard";
  }

  if (safeRequested && !isAuthPage) {
    return safeRequested;
  }

  return "/dashboard";
}

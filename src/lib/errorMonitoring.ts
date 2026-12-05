export interface ClientErrorReport {
  source?: "frontend";
  component: string;
  message: string;
  stack?: string;
  route?: string;
  severity?: "WARNING" | "ERROR" | "CRITICAL";
  context?: Record<string, any>;
}

const recentReportFingerprints = new Map<string, number>();

export function reportClientError(payload: ClientErrorReport): void {
  if (typeof window === "undefined") return;

  const cleanMsg = String(payload.message || "").trim();
  if (!cleanMsg) return;

  // Suppress noisy harmless browser abort/network errors when offline
  const lower = cleanMsg.toLowerCase();
  if (
    lower.includes("aborterror") ||
    lower.includes("resizeobserver loop") ||
    lower.includes("failed to fetch")
  ) {
    return;
  }

  const fingerprint = `${payload.component}:${cleanMsg.slice(0, 100)}`;
  const now = Date.now();
  const lastSent = recentReportFingerprints.get(fingerprint) || 0;
  if (now - lastSent < 10_000) return; // Rate-limit duplicate bursts
  recentReportFingerprints.set(fingerprint, now);

  try {
    void fetch("/api/monitoring/errors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        component: payload.component,
        message: cleanMsg.slice(0, 800),
        stack: payload.stack ? String(payload.stack).slice(0, 1500) : undefined,
        route: payload.route || window.location.pathname,
        severity: payload.severity || "ERROR",
        context: payload.context,
      }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* never throw from error reporter */
  }
}

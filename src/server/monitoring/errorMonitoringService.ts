import crypto from "crypto";
import { serverSupabase } from "../supabase";

export type LogSeverity = "INFO" | "WARNING" | "ERROR" | "CRITICAL";

export interface MonitoredErrorEvent {
  id: string;
  timestamp: string;
  severity: LogSeverity;
  source: "backend" | "frontend";
  component: string;
  message: string;
  route?: string;
  method?: string;
  statusCode?: number;
  requestId?: string;
  userId?: string;
  businessId?: string;
  stack?: string;
  resolved: boolean;
  resolvedAt?: string;
  resolvedBy?: string;
  context?: Record<string, any>;
}

const SENSITIVE_KEY_RE =
  /^(password|currentPassword|newPassword|oldPassword|authorization|cookie|token|access_token|refresh_token|secret|api_key|apiKey|apikey|cvv|cvc|cardNumber|card_number|pan|pin|credentials)$/i;

export function scrubSensitiveValue(val: unknown, depth = 0): unknown {
  if (depth > 4) return "[redacted-depth]";
  if (val === null || val === undefined) return val;
  if (typeof val === "string") {
    return val
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
      .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9._-]*/g, "[JWT_REDACTED]")
      .replace(/AIza[0-9A-Za-z_-]{20,}/g, "[API_KEY_REDACTED]")
      .slice(0, 1500);
  }
  if (Array.isArray(val)) {
    return val.slice(0, 25).map((item) => scrubSensitiveValue(item, depth + 1));
  }
  if (typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = scrubSensitiveValue(v, depth + 1);
      }
    }
    return out;
  }
  return val;
}

class ErrorMonitoringService {
  private events: MonitoredErrorEvent[] = [];
  private maxEvents = 300;
  private persistInFlight = false;

  public emitStructuredLog(params: {
    severity: LogSeverity;
    source: "backend" | "frontend";
    component: string;
    message: string;
    route?: string;
    method?: string;
    statusCode?: number;
    requestId?: string;
    userId?: string;
    businessId?: string;
    stack?: string;
    context?: Record<string, any>;
  }): MonitoredErrorEvent {
    const event: MonitoredErrorEvent = {
      id: `err_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      timestamp: new Date().toISOString(),
      severity: params.severity,
      source: params.source,
      component: String(params.component || "geflow-server").slice(0, 80),
      message: String(scrubSensitiveValue(params.message) || "Unknown error"),
      route: params.route ? String(params.route).slice(0, 200) : undefined,
      method: params.method ? String(params.method).slice(0, 16) : undefined,
      statusCode: typeof params.statusCode === "number" ? params.statusCode : undefined,
      requestId: params.requestId ? String(params.requestId).slice(0, 64) : undefined,
      userId: params.userId ? String(params.userId).slice(0, 64) : undefined,
      businessId: params.businessId ? String(params.businessId).slice(0, 64) : undefined,
      stack: params.stack ? String(scrubSensitiveValue(params.stack)) : undefined,
      resolved: false,
      context: params.context
        ? (scrubSensitiveValue(params.context) as Record<string, any>)
        : undefined,
    };

    if (event.severity === "ERROR" || event.severity === "CRITICAL" || event.severity === "WARNING") {
      this.events.unshift(event);
      if (this.events.length > this.maxEvents) {
        this.events.length = this.maxEvents;
      }
    }

    // Emit Google Cloud Logging structured JSON payload for Cloud Run log collectors
    const cloudLogPayload = {
      severity: event.severity,
      time: event.timestamp,
      component: event.component,
      source: event.source,
      message: event.message,
      ...(event.route || event.method
        ? {
            httpRequest: {
              requestMethod: event.method,
              requestUrl: event.route,
              status: event.statusCode,
            },
          }
        : {}),
      ...(event.requestId ? { requestId: event.requestId } : {}),
      ...(event.userId ? { userId: event.userId } : {}),
      ...(event.businessId ? { businessId: event.businessId } : {}),
      ...(event.stack ? { stack_trace: event.stack } : {}),
      ...(event.context ? { context: event.context } : {}),
    };

    if (process.env.VITEST !== "true" && process.env.NODE_ENV !== "test") {
      if (event.severity === "ERROR" || event.severity === "CRITICAL") {
        console.error(JSON.stringify(cloudLogPayload));
        this.persistSummaryBestEffort().catch(() => {});
      } else if (event.severity === "WARNING") {
        console.warn(JSON.stringify(cloudLogPayload));
      }
    }

    return event;
  }

  private async persistSummaryBestEffort(): Promise<void> {
    if (this.persistInFlight) return;
    this.persistInFlight = true;
    try {
      const { data: row } = await serverSupabase
        .from("platform_settings")
        .select("id, alerts")
        .eq("singleton", true)
        .limit(1)
        .maybeSingle();

      if (!row?.id) return;
      const alerts = row.alerts && typeof row.alerts === "object" ? { ...(row.alerts as any) } : {};
      alerts.error_monitoring = {
        updated_at: new Date().toISOString(),
        recent_errors: this.events.slice(0, 40),
      };
      await serverSupabase
        .from("platform_settings")
        .update({ alerts, updated_at: new Date().toISOString() })
        .eq("id", row.id);
    } catch {
      /* non-fatal */
    } finally {
      this.persistInFlight = false;
    }
  }

  public async listErrors(limit = 100): Promise<MonitoredErrorEvent[]> {
    if (this.events.length === 0 && process.env.VITEST !== "true" && process.env.NODE_ENV !== "test") {
      try {
        const { data: row } = await serverSupabase
          .from("platform_settings")
          .select("alerts")
          .eq("singleton", true)
          .limit(1)
          .maybeSingle();
        const stored = (row?.alerts as any)?.error_monitoring?.recent_errors;
        if (Array.isArray(stored)) {
          this.events = stored;
        }
      } catch {
        /* ignore */
      }
    }
    return this.events.slice(0, limit);
  }

  public resolveError(errorId: string, resolvedBy: string): MonitoredErrorEvent | null {
    const idx = this.events.findIndex((e) => e.id === errorId);
    if (idx < 0) return null;
    this.events[idx] = {
      ...this.events[idx],
      resolved: true,
      resolvedAt: new Date().toISOString(),
      resolvedBy,
    };
    if (process.env.VITEST !== "true" && process.env.NODE_ENV !== "test") {
      this.persistSummaryBestEffort().catch(() => {});
    }
    return this.events[idx];
  }

  public getStatus() {
    return {
      cloudLoggingEnabled: true,
      bufferedCount: this.events.length,
      unresolvedCount: this.events.filter((e) => !e.resolved).length,
    };
  }

  public resetForTests(): void {
    this.events = [];
  }
}

export const errorMonitoringService = new ErrorMonitoringService();

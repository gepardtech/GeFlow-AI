import dotenv from "dotenv";
dotenv.config({ override: true });
import express, { Request, Response } from "express";
import cors from "cors";
import path from "path";
if (typeof (globalThis as any).__filename === "string" && (globalThis as any).__filename === "[eval]") {
  (globalThis as any).__filename = path.resolve(process.cwd(), "package.json");
}
import zlib from "zlib";
import { createServer as createViteServer } from "vite";

import { generateRequestId, getRecentTraces } from "./src/server/ai/tracing";
import { ModelRouter } from "./src/server/ai/router/modelRouter";
import { ProductAnalyzer } from "./src/server/ai/analyzer/productAnalyzer";
import { ProductVerifier } from "./src/server/ai/verifier/productVerifier";
import { extractAuthContext, verifyTenantAccess } from "./src/server/ai/auth";
import { AIServiceError, sanitizeError, redactSensitiveText } from "./src/server/ai/errors";
import { aiConfigurationService } from "./src/server/ai/config/aiConfigurationService";
import { credentialService } from "./src/server/ai/config/credentialService";
import { providerConnectionTester } from "./src/server/ai/tester/providerConnectionTester";
import { usageLogger } from "./src/server/ai/usage/usageLogger";
import { teamService } from "./src/server/team/teamService";
import { businessDataSyncService } from "./src/server/team/businessDataSyncService";
import { offlineTransactionSyncService } from "./src/server/pos/offlineTransactionSyncService";
import { settingsService } from "./src/server/settings/settingsService";
import { businessExtendedStorage } from "./src/server/businesses/businessExtendedStorage";
import { newsletterService } from "./src/server/newsletter/newsletterService";
import { promotionsService } from "./src/server/promotions/promotionsService";
import { uomService } from "./src/server/uom/uomService";
import { serverSupabase, bgSupabase, verifyUserToken } from "./src/server/supabase";
import { syncRealCategoriesToDatabase } from "./src/server/syncRealCategories";
import {
  clearUserPaymentMethodOnAdminManualUpdate,
  getUserPaymentMethod,
  saveUserPaymentMethod,
  removeUserPaymentMethod,
  detectCardBrand,
} from "./src/server/subscriptions/userPaymentMethodService";
import { GoogleGenAI } from "@google/genai";
import fs from "fs";
import { storeCreditsStorage } from "./src/server/storeCreditsStorage";
import { productVariationsStorage, CATEGORY_TEMPLATES } from "./src/server/productVariationsStorage";
import { organizationAuthService } from "./src/server/auth/organizationAuthService";
import { agentRegistryService } from "./src/server/agents/agentRegistryService";
import { agentVersioningService } from "./src/server/agents/agentVersioningService";
import { toolGatewayService } from "./src/server/tools/toolGatewayService";
import { agentExecutionEngine } from "./src/server/executions/agentExecutionEngine";
import { agentAuditService } from "./src/server/executions/agentAuditService";
import { agentConfigurationService } from "./src/server/configurations/agentConfigurationService";
import { CANONICAL_AGENT_SCHEMAS } from "./src/server/configurations/agentConfigurationSchemas";
import { cafeAgentService } from "./src/server/agents/cafe/cafeAgentService";
import { restaurantAgentService } from "./src/server/agents/restaurant/restaurantAgentService";
import { fastFoodAgentService } from "./src/server/agents/fastFood/fastFoodAgentService";
import { agentResolutionService } from "./src/server/agents/agentResolutionService";
import { adminReferralRouter, referralRouter } from "./src/server/referrals/referralRoutes";
import { adminAgentRouter } from "./src/server/agents/adminAgentRoutes";
import { normalizePlanTier, referralService } from "./src/server/referrals/referralService";
import { referralStorage } from "./src/server/referrals/referralStorage";
import { parseDecimalToCents } from "./src/server/referrals/moneyMath";
import { adminAgentManagementService } from "./src/server/agents/adminAgentManagementService";
import { AdminAgentPermission } from "./src/server/agents/adminAgentManagementTypes";
import { featureMetadataService } from "./src/server/features/featureMetadataService";
import {
  CheckoutValidationError,
  createCheckoutOrder,
  getCheckoutOrderStatus,
  getPublicPayPalGatewayConfig,
  getPublicStripeGatewayConfig,
  invalidatePayPalConfigCache,
  isValidStripePublishableKeyFormat,
  isValidStripeSecretKeyFormat,
  normalizeCheckoutPlanAndCycle,
  processPayPalWebhookEvent,
  processStripeWebhookEvent,
  resolveAuthoritativePlanQuote,
  verifyAndActivateCheckoutOrder,
} from "./src/server/subscriptions/checkoutVerificationService";
import {
  adminManageUserManualPlan,
  adminReviewSubscriptionLifecycle,
  checkServerResourceEntitlement,
  computePeriodEndUTC,
  CustomDurationUnit,
  evaluateUserSubscriptionLifecycle,
  getAdminSubscriptionMonitoringOverview,
  getLifecycleNow,
  getNotificationChannelCapabilities,
  getUserSubscriptionLifecycleSummary,
  getUserSubscriptionNotifications,
  markUserSubscriptionNotificationsRead,
  recordAdminSubscriptionAssignment,
  runSubscriptionLifecycleScheduler,
  sendDeduplicatedManualRenewalReminder,
  startSubscriptionLifecycleScheduler,
  updateUpcomingRenewalCycle,
  updateUserAutoRenewPreference,
} from "./src/server/subscriptions/subscriptionLifecycleService";
import { detectConversationalLanguage } from "./src/server/ai/languageDetector";
import { mobileNavigationService } from "./src/server/navigation/mobileNavigationService";
import { aiAssistantMobileSettingsService } from "./src/server/ai/aiAssistantMobileSettingsService";
import { passwordSecurityService } from "./src/server/auth/passwordSecurityService";
import { errorMonitoringService } from "./src/server/monitoring/errorMonitoringService";
import { databaseBackupService } from "./src/server/backup/backupService";
import crypto from "crypto";

async function requireLegacyAgentAdminPermission(
  req: Request,
  res: Response,
  permission: AdminAgentPermission
): Promise<{ userId: string; email?: string; isPlatformAdmin: boolean } | null> {
  const user = await organizationAuthService.resolveUser(req);
  if (!user) {
    res.status(401).json({ success: false, error: "Authentication required." });
    return null;
  }

  let isAdmin = user.isPlatformAdmin;
  let dbRole: string | null = null;
  if (process.env.NODE_ENV !== "test" && !process.env.VITEST) {
    try {
      const { data: roleRow } = await serverSupabase
        .from("user_roles")
        .select("role")
        .eq("user_id", user.userId)
        .maybeSingle();
      if (roleRow?.role) {
        dbRole = String(roleRow.role).toLowerCase();
        if (["admin", "super_admin", "agent_admin", "read_only_admin", "security_auditor"].includes(dbRole)) {
          isAdmin = true;
        }
      }
    } catch {
      /* ignore */
    }
  }

  const actor = adminAgentManagementService.resolveActorPermissions({
    userId: user.userId,
    email: user.email,
    isPlatformAdmin: isAdmin,
    dbRole,
  });

  if (!actor.isPlatformAdmin || !adminAgentManagementService.hasPermission(actor, permission)) {
    adminAgentManagementService.recordSecurityDenial({
      actor,
      action: `${req.method} ${req.path}`,
      targetType: "agent",
      targetId: req.params?.agentId || req.path,
      requiredPermission: permission,
    });
    res.status(403).json({
      success: false,
      error: `Forbidden: Missing required admin permission '${permission}'.`,
    });
    return null;
  }

  return user;
}

process.on("unhandledRejection", (reason) => {
  console.warn("Notice: Process unhandled promise rejection intercepted:", reason);
});

process.on("uncaughtException", (error) => {
  console.error("Notice: Process uncaught exception intercepted:", error);
});

const app = express();

function resolvePort(): number {
  const portArgIdx = process.argv.indexOf("--port");
  if (portArgIdx !== -1 && process.argv[portArgIdx + 1]) {
    const val = Number(process.argv[portArgIdx + 1]);
    if (!isNaN(val) && val > 0) return val;
  }
  if (process.env.NODE_ENV === "production") {
    return Number(process.env.PORT) || 3000;
  }
  return 3000;
}

const PORT = resolvePort();

app.use(cors());
app.use(
  express.json({
    limit: "25mb",
    verify: (req: any, _res, buf) => {
      req.rawBody = buf.toString("utf8");
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: "25mb" }));

// Serve public uploads statically
const uploadsDir = path.join(process.cwd(), "public", "uploads");
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}
const membersUploadDir = path.join(uploadsDir, "members");
if (!fs.existsSync(membersUploadDir)) {
  fs.mkdirSync(membersUploadDir, { recursive: true });
}
const avatarsUploadDir = path.join(uploadsDir, "avatars");
if (!fs.existsSync(avatarsUploadDir)) {
  fs.mkdirSync(avatarsUploadDir, { recursive: true });
}
app.use("/uploads", express.static(uploadsDir));

// Initialize Core AI Services
const modelRouter = new ModelRouter();
const productVerifier = new ProductVerifier(modelRouter);
const productAnalyzer = new ProductAnalyzer(modelRouter, productVerifier);

// Attach per-request correlation ID, security headers (HSTS on HTTPS), and native Brotli/Gzip compression
app.use((req: Request, res: Response, next: express.NextFunction) => {
  const reqId = (req.headers["x-request-id"] as string) || crypto.randomBytes(6).toString("hex");
  (req as any).requestId = reqId;
  res.setHeader("X-Request-Id", reqId);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  if (req.secure || req.headers["x-forwarded-proto"] === "https") {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
});

const COMPRESSIBLE_CT_RE = /^(text\/|application\/(javascript|json|xml|manifest\+json)|image\/svg\+xml)/i;
const BINARY_EXT_RE = /\.(png|jpe?g|webp|avif|gif|ico|woff2?|ttf|otf|eot|mp4|webm|mp3|wav|ogg|pdf|zip|gz|br|bin)$/i;
app.use((req: Request, res: Response, next: express.NextFunction) => {
  const rawUrl = req.originalUrl || req.url || "";
  const urlPath = rawUrl.split("?")[0] || "";
  // Never buffer/compress proxy streams, SSE, binary assets, or non-GET responses
  if (
    req.method !== "GET" ||
    BINARY_EXT_RE.test(urlPath) ||
    rawUrl.startsWith("/uploads/") ||
    rawUrl.startsWith("/rest/") ||
    rawUrl.startsWith("/auth/") ||
    rawUrl.startsWith("/storage/") ||
    rawUrl.startsWith("/realtime/")
  ) {
    return next();
  }
  const acceptEncoding = String(req.headers["accept-encoding"] || "");
  const useBrotli = /\bbr\b/i.test(acceptEncoding);
  const useGzip = /\bgzip\b/i.test(acceptEncoding);
  if (!useBrotli && !useGzip) {
    return next();
  }

  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);
  const chunks: Buffer[] = [];
  let bypassed = false;

  const canCompress = () => {
    if (res.getHeader("Content-Encoding")) return false;
    const ct = String(res.getHeader("Content-Type") || "");
    if (!ct || !COMPRESSIBLE_CT_RE.test(ct)) return false;
    return true;
  };

  (res as any).write = function (chunk: any, encoding?: any, cb?: any) {
    if (!bypassed && res.getHeader("Content-Type") && !canCompress()) {
      bypassed = true;
      for (const prev of chunks) origWrite(prev);
      chunks.length = 0;
    }
    if (bypassed) {
      return origWrite(chunk, encoding, cb);
    }
    if (chunk !== undefined && chunk !== null) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
    }
    if (typeof cb === "function") cb();
    return true;
  };

  (res as any).end = function (chunk?: any, encoding?: any, cb?: any) {
    if (bypassed) {
      return origEnd(chunk, encoding, cb);
    }
    if (typeof chunk === "function") {
      cb = chunk;
      chunk = undefined;
    }
    if (chunk !== undefined && chunk !== null) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
    }
    const body = Buffer.concat(chunks);
    if (body.length < 1024 || !canCompress() || res.headersSent) {
      return origEnd(body, cb);
    }
    try {
      res.setHeader("Vary", "Accept-Encoding");
      res.removeHeader("Content-Length");
      if (useBrotli) {
        const compressed = zlib.brotliCompressSync(body, {
          params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 },
        });
        res.setHeader("Content-Encoding", "br");
        res.setHeader("Content-Length", String(compressed.length));
        return origEnd(compressed, cb);
      }
      const compressed = zlib.gzipSync(body, { level: 6 });
      res.setHeader("Content-Encoding", "gzip");
      res.setHeader("Content-Length", String(compressed.length));
      return origEnd(compressed, cb);
    } catch {
      return origEnd(body, cb);
    }
  };

  next();
});

// General health check endpoint
app.get("/api/health", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
    monitoring: errorMonitoringService.getStatus(),
  });
});

// Public aggregate stats & admin-curated customer quotes (never exposes PII or fabricated numbers)
interface SocialProofQuote {
  id: string;
  quote: string;
  author: string;
  storeType: string;
  city: string;
}

const DEFAULT_VERIFIED_QUOTES: SocialProofQuote[] = [
  {
    id: "saram_zahid_digitsons",
    quote:
      "GeFlow strips away the clutter of traditional POS software. With real-time inventory tracking, AI-assisted SKU setup, and built-in customer credit (Udhar) management, everything a store owner needs is one click away.",
    author: "Saram Zahid",
    storeType: "Founder, DigitSons",
    city: "",
  },
];

const sanitizeSocialProofQuotes = (raw: unknown): SocialProofQuote[] => {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item: any, idx: number) => ({
      id: typeof item?.id === "string" && item.id.trim() ? item.id.trim().slice(0, 64) : `quote_${idx + 1}`,
      quote: typeof item?.quote === "string" ? item.quote.trim().slice(0, 320) : "",
      author: typeof item?.author === "string" ? item.author.trim().slice(0, 80) : "",
      storeType: typeof item?.storeType === "string" ? item.storeType.trim().slice(0, 80) : "",
      city: typeof item?.city === "string" ? item.city.trim().slice(0, 80) : "",
    }))
    .filter((q) => q.quote.length >= 10 && q.storeType.length >= 2)
    .slice(0, 12);
};

const resolveStoredQuotes = (alerts: any): SocialProofQuote[] => {
  if (alerts && Array.isArray(alerts.social_proof_quotes)) {
    return sanitizeSocialProofQuotes(alerts.social_proof_quotes);
  }
  return DEFAULT_VERIFIED_QUOTES;
};

let publicStatsCache: {
  at: number;
  activeStores: number;
  totalSalesRecorded: number;
  quotes: SocialProofQuote[];
} | null = null;

app.get("/api/public/stats", async (_req: Request, res: Response) => {
  const now = Date.now();
  if (publicStatsCache && now - publicStatsCache.at < 60_000) {
    res.setHeader("Cache-Control", "public, max-age=60");
    return res.json({
      success: true,
      activeStores: publicStatsCache.activeStores,
      totalSalesRecorded: publicStatsCache.totalSalesRecorded,
      quotes: publicStatsCache.quotes,
    });
  }

  let activeStores = 0;
  let totalSalesRecorded = 0;
  let quotes: SocialProofQuote[] = DEFAULT_VERIFIED_QUOTES;

  try {
    const [bizRes, salesRes, settingsRes] = await Promise.all([
      serverSupabase.from("businesses").select("id", { count: "exact", head: true }),
      serverSupabase.from("sales").select("id", { count: "exact", head: true }).eq("status", "completed"),
      serverSupabase.from("platform_settings").select("alerts").limit(1).maybeSingle(),
    ]);

    if (!bizRes.error && typeof bizRes.count === "number") {
      activeStores = bizRes.count;
    }
    if (!salesRes.error && typeof salesRes.count === "number") {
      totalSalesRecorded = salesRes.count;
    }
    if (!settingsRes.error && settingsRes.data?.alerts) {
      quotes = resolveStoredQuotes(settingsRes.data.alerts);
    }
  } catch (err) {
    console.warn("Notice fetching public stats:", (err as any)?.message || err);
  }

  publicStatsCache = { at: now, activeStores, totalSalesRecorded, quotes };
  res.setHeader("Cache-Control", "public, max-age=60");
  return res.json({
    success: true,
    activeStores,
    totalSalesRecorded,
    quotes,
  });
});

app.get("/api/admin/social-proof", requirePlatformAdmin, async (_req: Request, res: Response) => {
  try {
    const { data, error } = await serverSupabase
      .from("platform_settings")
      .select("id, alerts")
      .limit(1)
      .maybeSingle();
    if (error) {
      return res.status(500).json({ success: false, error: error.message });
    }
    const quotes = resolveStoredQuotes(data?.alerts);
    return res.json({ success: true, quotes });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to load customer quotes." });
  }
});

app.post("/api/admin/social-proof", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const quotes = sanitizeSocialProofQuotes(req.body?.quotes);
    const { data: setRow, error: readErr } = await serverSupabase
      .from("platform_settings")
      .select("id, alerts")
      .limit(1)
      .maybeSingle();

    if (readErr) {
      return res.status(500).json({ success: false, error: readErr.message });
    }

    const nextAlerts = {
      ...((setRow?.alerts as Record<string, any>) || {}),
      social_proof_quotes: quotes,
    };

    const writeRes = setRow?.id
      ? await serverSupabase.from("platform_settings").update({ alerts: nextAlerts }).eq("id", setRow.id)
      : await serverSupabase.from("platform_settings").insert({ singleton: true, alerts: nextAlerts });

    if (writeRes.error) {
      return res.status(500).json({ success: false, error: writeRes.error.message });
    }

    publicStatsCache = null;
    return res.json({ success: true, quotes });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to save customer quotes." });
  }
});

// GeFlow AI Referral & Commission System API endpoints
referralService.setAdminNotificationHook((ev) => {
  recordSystemActivity({
    type: ev.type,
    title: ev.title,
    description: ev.description,
  });
});
app.use("/api/referrals", referralRouter);
app.use("/api/admin/referrals", adminReferralRouter);
app.use("/api/admin/agents", adminAgentRouter);

// Resilient Supabase HTTP Proxy (bypasses browser iframe CORS / sandbox restrictions)
const FORBIDDEN_PROXY_HEADERS = new Set([
  "host",
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "content-length",
  "accept-encoding",
]);

app.use("/api/supabase-proxy", async (req: Request, res: Response) => {
  if (res.headersSent || res.writableEnded) return;

  try {
    const rawUrl = req.url || "/";
    const targetUrl = `https://gvkvljxhufsrgyfsqrkc.supabase.co${rawUrl.startsWith("/") ? rawUrl : "/" + rawUrl}`;

    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      const lower = key.toLowerCase();
      if (!FORBIDDEN_PROXY_HEADERS.has(lower) && typeof value === "string") {
        headers[key] = value;
      }
    }

    const srvKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
    const anonKey =
      process.env.VITE_SUPABASE_ANON_KEY ||
      process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imd2a3ZsanhodWZzcmd5ZnNxcmtjIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA1OTAzNDMsImV4cCI6MjA5NjE2NjM0M30.sef1DVX7ysCEXrNlptxJbht-RvsHxxVze6Op5o95NbE";

    // Public catalog/settings tables allow elevated read-only GET when explicitly requested by client,
    // while mutations require verified admin credentials.
    const isPublicReadPlatformTable =
      req.method === "GET" &&
      /^\/rest\/v1\/(pricing_plans|public_feature_modules|plan_limits|business_categories|product_categories|announcements|public_settings)/i.test(rawUrl);

    const authHdr = headers["authorization"] || "";
    let isElevatedUser = false;
    let proxyUser: { id: string; email?: string; isAdmin?: boolean } | null = null;
    if (authHdr.startsWith("Bearer ") && !authHdr.includes(anonKey)) {
      try {
        const decoded = await verifyUserToken(authHdr);
        if (decoded?.id) {
          let isDbAdmin =
            decoded.email?.toLowerCase() === "gepardwebs@gmail.com" ||
            (decoded as any)?.app_metadata?.role === "admin";
          if (!isDbAdmin) {
            const { data: roleRow } = await serverSupabase
              .from("user_roles")
              .select("role")
              .eq("user_id", decoded.id)
              .eq("role", "admin")
              .maybeSingle();
            if (roleRow) isDbAdmin = true;
          }
          proxyUser = { id: decoded.id, email: decoded.email, isAdmin: isDbAdmin };
          if (isDbAdmin) {
            isElevatedUser = true;
          }
        }
      } catch {
        /* ignore */
      }
    }

    if ((isPublicReadPlatformTable || isElevatedUser) && srvKey) {
      headers["apikey"] = srvKey;
      headers["authorization"] = `Bearer ${srvKey}`;
    } else {
      headers["apikey"] = anonKey;
      if (!headers["authorization"] || headers["authorization"].includes("placeholder") || headers["authorization"].includes("your-anon-key")) {
        headers["authorization"] = `Bearer ${anonKey}`;
      }
    }

    // Intercept email_template_configs since the physical table is not in Supabase schema cache
    if (/^\/rest\/v1\/email_template_configs/i.test(rawUrl)) {
      if (req.method === "GET") {
        try {
          const { data: row } = await serverSupabase
            .from("platform_settings")
            .select("id, alerts")
            .limit(1)
            .maybeSingle();

          let configMap: Record<string, any> = (row?.alerts as any)?.email_template_configs || {};
          if (!configMap || Object.keys(configMap).length === 0) {
            try {
              if (fs.existsSync("./data/email_template_configs.json")) {
                configMap = JSON.parse(fs.readFileSync("./data/email_template_configs.json", "utf-8"));
              }
            } catch (_e) {
              // Ignore file read error
            }
          }

          const rows = Object.entries(configMap).map(([template_id, config]) => ({
            id: template_id,
            template_id,
            config,
            updated_at: new Date().toISOString(),
          }));

          res.setHeader("content-type", "application/json");
          res.setHeader("content-range", `0-${Math.max(0, rows.length - 1)}/${rows.length}`);
          return res.status(200).json(rows);
        } catch {
          return res.status(200).json([]);
        }
      }

      if (req.method === "POST" || req.method === "PATCH" || req.method === "PUT") {
        try {
          const rawItems = Array.isArray(req.body)
            ? req.body
            : req.body?.template_id
            ? [req.body]
            : [];

          const { data: row } = await serverSupabase
            .from("platform_settings")
            .select("id, alerts")
            .limit(1)
            .maybeSingle();

          const existingAlerts = row?.alerts && typeof row.alerts === "object" ? { ...(row.alerts as any) } : {};
          const currentConfigs = { ...(existingAlerts.email_template_configs || {}) };

          for (const item of rawItems) {
            if (item.template_id && item.config) {
              currentConfigs[item.template_id] = item.config;
            }
          }

          existingAlerts.email_template_configs = currentConfigs;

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

          try {
            fs.writeFileSync("./data/email_template_configs.json", JSON.stringify(currentConfigs, null, 2), "utf-8");
          } catch (_e) {
            // Ignore file write error
          }

          const returnedRows = rawItems.map((u: any) => ({
            id: u.template_id,
            template_id: u.template_id,
            config: u.config,
            updated_at: new Date().toISOString(),
          }));

          res.setHeader("content-type", "application/json");
          return res.status(201).json(returnedRows);
        } catch {
          return res.status(200).json([]);
        }
      }
    }

    // Intercept businesses queries requesting solely extended_settings
    if (/^\/rest\/v1\/businesses/i.test(rawUrl) && req.method === "GET") {
      const isOnlyExtended = /select=extended_settings(&|$)/i.test(rawUrl);
      if (isOnlyExtended) {
        const idMatch = rawUrl.match(/id=eq\.([^&]+)/i);
        const bizId = idMatch ? decodeURIComponent(idMatch[1]) : "";
        const settings = businessExtendedStorage.getSettings(bizId);
        const acceptHdr = (headers["accept"] || "").toLowerCase();
        res.setHeader("content-type", "application/json");
        if (acceptHdr.includes("vnd.pgrst.object+json")) {
          return res.status(200).json({ extended_settings: settings });
        } else {
          return res.status(200).json([{ extended_settings: settings }]);
        }
      }
    }

    // Intercept held_orders queries and mutations (requires authorized tenant membership)
    if (/^\/rest\/v1\/held_orders/i.test(rawUrl)) {
      if (!proxyUser) {
        return res.status(401).json({ error: "Authentication required for held_orders." });
      }
      const bizMatch = rawUrl.match(/business_id=eq\.([^&]+)/i);
      const queryBizId = bizMatch ? decodeURIComponent(bizMatch[1]) : "";
      if (req.method === "GET") {
        if (!queryBizId) return res.status(200).json([]);
        const orgAuth = await organizationAuthService.authorizeOrganizationAccess({
          userId: proxyUser.id,
          businessId: queryBizId,
          isPlatformAdmin: Boolean(proxyUser.isAdmin),
        });
        if (!orgAuth.allowed) return res.status(403).json({ error: orgAuth.reason || "Forbidden" });
        const orders = businessDataSyncService.getOrCreateBusinessUnit(queryBizId).held_orders || [];
        res.setHeader("content-type", "application/json");
        res.setHeader("content-range", `0-${Math.max(0, orders.length - 1)}/${orders.length}`);
        return res.status(200).json(orders);
      }
      if (req.method === "POST") {
        const payload = Array.isArray(req.body) ? req.body[0] : req.body;
        if (payload && payload.business_id) {
          const orgAuth = await organizationAuthService.authorizeOrganizationAccess({
            userId: proxyUser.id,
            businessId: String(payload.business_id),
            isPlatformAdmin: Boolean(proxyUser.isAdmin),
          });
          if (!orgAuth.allowed) return res.status(403).json({ error: orgAuth.reason || "Forbidden" });
          const saved = businessDataSyncService.saveHeldOrder(payload.business_id, payload);
          res.setHeader("content-type", "application/json");
          const acceptHdr = (headers["accept"] || "").toLowerCase();
          if (acceptHdr.includes("vnd.pgrst.object+json")) {
            return res.status(201).json(saved);
          }
          return res.status(201).json([saved]);
        }
        return res.status(200).json([]);
      }
      if (req.method === "DELETE") {
        const idMatch = rawUrl.match(/id=eq\.([^&]+)/i);
        const orderId = idMatch ? decodeURIComponent(idMatch[1]) : "";
        if (!queryBizId) {
          return res.status(400).json({ error: "business_id filter is required." });
        }
        const orgAuth = await organizationAuthService.authorizeOrganizationAccess({
          userId: proxyUser.id,
          businessId: queryBizId,
          isPlatformAdmin: Boolean(proxyUser.isAdmin),
        });
        if (!orgAuth.allowed) return res.status(403).json({ error: orgAuth.reason || "Forbidden" });
        if (orderId) {
          businessDataSyncService.deleteHeldOrder(queryBizId, orderId);
        }
        return res.status(204).end();
      }
    }

    let proxyTargetUrl = targetUrl;
    if (/^\/rest\/v1\/businesses/i.test(rawUrl) && req.method === "GET") {
      // Strip extended_settings from select query string so Supabase does not fail with column does not exist
      proxyTargetUrl = targetUrl
        .replace(/([?&]select=.*?),extended_settings(?=[&,?]|$)/gi, "$1")
        .replace(/([?&]select=)extended_settings,(.*?)/gi, "$1$2")
        .replace(/([?&]select=)extended_settings(?=[&?]|$)/gi, "$1*");
    }

    let bodyPayload: any = req.body;

    // Intercept businesses mutations to safely save extended_settings and strip invalid column
    if (/^\/rest\/v1\/businesses/i.test(rawUrl) && (req.method === "POST" || req.method === "PATCH" || req.method === "PUT")) {
      if (bodyPayload && typeof bodyPayload === "object") {
        const sanitizeBizRow = (raw: any) => {
          const item = { ...raw };
          if ("extended_settings" in item) {
            const ext = item.extended_settings;
            const idMatch = rawUrl.match(/id=eq\.([^&]+)/i);
            const bizId = item.id || (idMatch ? decodeURIComponent(idMatch[1]) : "");
            if (bizId && ext && typeof ext === "object") {
              businessExtendedStorage.saveSettings(bizId, ext).catch(() => {});
            }
            delete item.extended_settings;
          }
          return item;
        };

        if (Array.isArray(bodyPayload)) {
          bodyPayload = bodyPayload.map(sanitizeBizRow);
        } else {
          bodyPayload = sanitizeBizRow(bodyPayload);
        }
      }
    }
    // Intercept platform_settings mutations to safely store parent_company in alerts JSON and strip invalid columns
    if (/^\/rest\/v1\/platform_settings/i.test(rawUrl) && (req.method === "POST" || req.method === "PATCH" || req.method === "PUT")) {
      if (bodyPayload && typeof bodyPayload === "object") {
        const ALLOWED_PLATFORM_COLS = new Set([
          "id", "singleton", "app_name", "interface_language", "system_timezone",
          "multi_business", "global_branch_sync", "api_maintenance", "logo_url",
          "primary_accent", "secondary_accent", "default_theme", "white_label",
          "base_currency", "universal_tax", "invoice_prefix", "automated_tax_receipts",
          "admin_2fa", "global_ip_guard", "hardware_key", "min_pass_length",
          "session_ttl", "alerts", "updated_at", "favicon_url", "tagline",
          "maintenance_mode", "maintenance_message"
        ]);

        const sanitizeRow = (raw: any) => {
          const item = { ...raw };
          const parentComp = (item.parent_company || item.alerts?.parent_company || "Gepard Techs").toString().trim();
          item.alerts = {
            ...(item.alerts || {}),
            parent_company: parentComp,
            general_settings: {
              ...(item.alerts?.general_settings || {}),
              parent_company: parentComp,
            },
          };
          delete item.parent_company;

          // Strip any fields not in the platform_settings table schema
          const cleanItem: Record<string, any> = {};
          for (const [k, v] of Object.entries(item)) {
            if (ALLOWED_PLATFORM_COLS.has(k)) {
              cleanItem[k] = v;
            }
          }

          // Asynchronously notify settingsService so local backup & cache update too
          settingsService.updateAllSettings({ parent_company: parentComp }).catch(() => {});
          return cleanItem;
        };

        if (Array.isArray(bodyPayload)) {
          bodyPayload = bodyPayload.map(sanitizeRow);
        } else {
          bodyPayload = sanitizeRow(bodyPayload);
        }
      }
    }

    const fetchOptions: RequestInit = {
      method: req.method,
      headers,
      signal: AbortSignal.timeout(15000),
    };

    if (req.method !== "GET" && req.method !== "HEAD") {
      if (bodyPayload !== undefined && bodyPayload !== null) {
        if (typeof bodyPayload === "string" || Buffer.isBuffer(bodyPayload)) {
          fetchOptions.body = bodyPayload;
        } else if (typeof bodyPayload === "object") {
          fetchOptions.body = JSON.stringify(bodyPayload);
          headers["content-type"] = headers["content-type"] || "application/json";
        }
      }
    }

    const upstreamRes = await fetch(proxyTargetUrl, fetchOptions);

    if (res.headersSent || res.writableEnded) return;

    const FORBIDDEN_RESPONSE_HEADERS = new Set([
      "connection",
      "keep-alive",
      "transfer-encoding",
      "content-encoding",
      "content-length",
      "alt-svc",
      "set-cookie",
      "strict-transport-security",
      "x-frame-options",
    ]);

    res.status(upstreamRes.status);
    upstreamRes.headers.forEach((v, k) => {
      const lower = k.toLowerCase();
      if (!FORBIDDEN_RESPONSE_HEADERS.has(lower)) {
        try {
          res.setHeader(k, v);
        } catch {
          /* ignore unparseable header */
        }
      }
    });

    const buffer = await upstreamRes.arrayBuffer();

    // If reading platform_settings, unpack parent_company onto rows for convenience
    if (/^\/rest\/v1\/platform_settings/i.test(rawUrl) && upstreamRes.status === 200 && req.method === "GET") {
      try {
        const text = new TextDecoder().decode(buffer);
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) {
          parsed.forEach((row: any) => {
            if (row && typeof row === "object") {
              const alerts = row.alerts || {};
              row.parent_company = alerts.parent_company || alerts.general_settings?.parent_company || "Gepard Techs";
            }
          });
          return res.json(parsed);
        } else if (parsed && typeof parsed === "object") {
          const alerts = parsed.alerts || {};
          parsed.parent_company = alerts.parent_company || alerts.general_settings?.parent_company || "Gepard Techs";
          return res.json(parsed);
        }
      } catch {
        /* fallback to raw buffer */
      }
    }

    // If reading businesses, unpack extended_settings onto rows
    if (/^\/rest\/v1\/businesses/i.test(rawUrl) && upstreamRes.status === 200 && req.method === "GET") {
      try {
        const text = new TextDecoder().decode(buffer);
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) {
          parsed.forEach((row: any) => {
            if (row && typeof row === "object" && row.id) {
              row.extended_settings = businessExtendedStorage.getSettings(row.id);
            }
          });
          return res.json(parsed);
        } else if (parsed && typeof parsed === "object" && parsed.id) {
          parsed.extended_settings = businessExtendedStorage.getSettings(parsed.id);
          return res.json(parsed);
        }
      } catch {
        /* fallback to raw buffer */
      }
    }

    res.send(Buffer.from(buffer));
  } catch (err: any) {
    if (res.headersSent || res.writableEnded) {
      try { res.end(); } catch (_e) { /* ignore */ }
      return;
    }

    // Gracefully handle upstream proxy fallbacks for PostgREST & Gotrue
    const isRest = req.url?.includes("/rest/v1/");
    if (isRest && req.method === "GET") {
      res.setHeader("content-type", "application/json");
      res.setHeader("content-range", "0-0/0");
      return res.status(200).json([]);
    }

    res.status(502).json({
      error: "supabase_proxy_unavailable",
      message: err?.message || "Service temporarily unavailable",
    });
  }
});

// Health check endpoint
app.get("/api/ai/health", (req: Request, res: Response) => {
  const providerViews = aiConfigurationService.getAllProviderViews();
  res.json({
    status: "ok",
    service: "GeFlow AI Product Intelligence Layer (Phase 4)",
    providers: providerViews.map((pv) => ({
      slug: pv.provider.slug,
      name: pv.provider.name,
      isActive: pv.provider.is_active,
      isDefault: pv.provider.is_default,
      healthStatus: pv.provider.health_status,
      isConfigured: pv.isConfigured,
      defaultModel: pv.defaultModel?.model_id,
      maskedKey: pv.maskedKeySummary,
    })),
    timestamp: new Date().toISOString(),
  });
});

// Providers & Models Configuration View Endpoint
app.get("/api/ai/providers", (req: Request, res: Response) => {
  const providerViews = aiConfigurationService.getAllProviderViews();
  res.json({
    success: true,
    data: providerViews,
  });
});

// Provider Connection Test Endpoint
app.post("/api/ai/test-provider", async (req: Request, res: Response) => {
  const requestId = generateRequestId();
  try {
    const authContext = await extractAuthContext(req, requestId);
    if (!authContext.isPlatformAdmin) {
      throw new AIServiceError("AI_TENANT_ACCESS_DENIED", "Platform administrator privileges required.", {
        statusCode: 403,
        requestId,
      });
    }
    const { provider, modelId } = req.body || {};

    if (!provider) {
      throw new AIServiceError("AI_VALIDATION_FAILED", "Provider name is required.", {
        statusCode: 400,
        requestId,
      });
    }

    const testResult = await providerConnectionTester.testProvider(provider, modelId);
    res.json({
      success: true,
      requestId,
      data: testResult,
    });
  } catch (err: any) {
    const sanitized = sanitizeError(err, requestId);
    res.status(sanitized.statusCode).json(sanitized.toJSON());
  }
});

// Admin Configuration Update Endpoint (Status, Defaults)
app.post("/api/ai/config/update-status", async (req: Request, res: Response) => {
  const requestId = generateRequestId();
  try {
    const authContext = await extractAuthContext(req, requestId);
    if (!authContext.isPlatformAdmin) {
      throw new AIServiceError("AI_TENANT_ACCESS_DENIED", "Platform administrator privileges required.", {
        statusCode: 403,
        requestId,
      });
    }
    const { providerSlug, isActive, isDefault, defaultModelId, modelId, modelActive } = req.body || {};

    if (providerSlug) {
      if (typeof isActive === "boolean") {
        aiConfigurationService.setProviderStatus(providerSlug, isActive);
      }
      if (isDefault) {
        aiConfigurationService.setDefaultProvider(providerSlug);
      }
      if (defaultModelId) {
        aiConfigurationService.setDefaultModel(providerSlug, defaultModelId);
      }
      if (modelId && typeof modelActive === "boolean") {
        aiConfigurationService.setModelStatus(providerSlug, modelId, modelActive);
      }
    }

    res.json({
      success: true,
      requestId,
      data: aiConfigurationService.getAllProviderViews(),
    });
  } catch (err: any) {
    const sanitized = sanitizeError(err, requestId);
    res.status(sanitized.statusCode).json(sanitized.toJSON());
  }
});

// Usage & Analytics Endpoint (Tenant Isolated)
app.get("/api/ai/usage", async (req: Request, res: Response) => {
  const requestId = generateRequestId();
  try {
    const authContext = await extractAuthContext(req, requestId);
    const businessId = (req.query.businessId as string) || "";

    await verifyTenantAccess(authContext, businessId, requestId);

    const summaries = usageLogger.getBusinessUsageSummary(businessId);
    const recentRequests = usageLogger.getBusinessRecentRequests(businessId);

    res.json({
      success: true,
      businessId,
      summaries,
      recentRequests,
    });
  } catch (err: any) {
    const sanitized = sanitizeError(err, requestId);
    res.status(sanitized.statusCode).json(sanitized.toJSON());
  }
});

// Product Analysis Endpoint
app.post("/api/ai/analyze-product", async (req: Request, res: Response) => {
  const requestId = generateRequestId();
  try {
    const authContext = await extractAuthContext(req, requestId);
    const { rawInput, businessContext, currentFormState, options } = req.body || {};

    if (!businessContext?.businessId) {
      throw new AIServiceError("AI_VALIDATION_FAILED", "businessContext with businessId is required", {
        statusCode: 400,
        requestId,
      });
    }

    await verifyTenantAccess(authContext, businessContext.businessId, requestId);

    const suggestion = await productAnalyzer.analyze({
      requestId,
      userId: authContext.userId,
      businessId: businessContext.businessId,
      rawInput: rawInput || "",
      businessContext,
      currentFormState,
      options,
    });

    res.json({
      success: true,
      requestId,
      data: suggestion,
    });
  } catch (err: any) {
    const sanitized = sanitizeError(err, requestId);
    res.status(sanitized.statusCode).json(sanitized.toJSON());
  }
});

// Product Verification Endpoint
app.post("/api/ai/verify-product", async (req: Request, res: Response) => {
  const requestId = generateRequestId();
  try {
    const authContext = await extractAuthContext(req, requestId);
    const { suggestion, businessContext, originalInput, searchEvidence, options } = req.body || {};

    if (!suggestion) {
      throw new AIServiceError("AI_VALIDATION_FAILED", "Suggestion payload is required for verification.", {
        statusCode: 400,
        requestId,
      });
    }

    if (!businessContext?.businessId) {
      throw new AIServiceError("AI_VALIDATION_FAILED", "businessContext with businessId is required", {
        statusCode: 400,
        requestId,
      });
    }

    await verifyTenantAccess(authContext, businessContext.businessId, requestId);

    const result = await productVerifier.verify(
      suggestion,
      businessContext,
      authContext.userId,
      requestId,
      originalInput,
      searchEvidence
    );

    res.json({
      success: true,
      requestId,
      data: result,
    });
  } catch (err: any) {
    const sanitized = sanitizeError(err, requestId);
    res.status(sanitized.statusCode).json(sanitized.toJSON());
  }
});

// Batch AI Variant Grouping Endpoint (Groups similar/variant rows into Variable Parents)
app.post("/api/ai/group-variants", async (req: Request, res: Response) => {
  const requestId = generateRequestId();
  try {
    const authContext = await extractAuthContext(req, requestId);
    const { businessId, businessContext, items } = req.body || {};

    if (businessId) {
      await verifyTenantAccess(authContext, businessId, requestId);
    } else if (!authContext.isPlatformAdmin) {
      throw new AIServiceError("AI_VALIDATION_FAILED", "businessId is required.", {
        statusCode: 400,
        requestId,
      });
    }

    if (!Array.isArray(items) || items.length < 2) {
      return res.json({ success: true, requestId, usedLLM: false, groups: [] });
    }

    const geminiKey = process.env.GEMINI_API_KEY;
    const isGeminiActive =
      Boolean(geminiKey && geminiKey.startsWith("AIza")) &&
      aiConfigurationService.isProviderActive("gemini");

    if (!isGeminiActive || !geminiKey) {
      return res.json({ success: true, requestId, usedLLM: false, groups: [] });
    }

    const compactItems = items.slice(0, 150).map((it: any) => ({
      id: String(it.id || ""),
      name: String(it.name || "").trim(),
      category: String(it.category || "").trim(),
      brand: String(it.brand || "").trim(),
      sku: String(it.sku || "").trim(),
      attributes: it.attributes && typeof it.attributes === "object" ? it.attributes : {},
    }));

    const prompt = `You are a retail/inventory catalog specialist for "${businessContext?.businessName || "Store"}" (Industry: ${businessContext?.industryType || "general"}).
Given these imported product rows, group ONLY products that are genuine variations/sizes/colors/flavors/weights/volumes/strengths/editions of the SAME parent product.

STRICT RULES:
1. NEVER group unrelated products (e.g., "Nike Air Max" and "Adidas Ultraboost", or "Milk" and "Cheese").
2. NEVER group items with conflicting categories or conflicting brands.
3. Each group MUST have at least 2 item IDs AND at least 2 distinct variant attributes (never group identical duplicate items).
4. Return clean parentName without the trailing size/color/variant qualifier.
5. Preserve every item id verbatim. Return ONLY valid JSON:
{
  "groups": [
    {
      "parentName": "string",
      "attributeKeys": ["Size", "Color"],
      "members": [
        { "id": "exact-item-id", "attributes": { "Size": "Small", "Color": "Black" }, "variationName": "Small / Black" }
      ]
    }
  ]
}

ITEMS:
${JSON.stringify(compactItems)}`;

    const ai = new GoogleGenAI({ apiKey: geminiKey });
    const configuredModel = aiConfigurationService.getDefaultModel("gemini");
    const modelName =
      configuredModel && !configuredModel.includes("3.7")
        ? configuredModel
        : "gemini-2.5-flash";

    const aiPromise = ai.models.generateContent({
      model: modelName,
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        temperature: 0.1,
      },
    });
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Variant grouping AI timeout")), 3800)
    );

    const response: any = await Promise.race([aiPromise, timeoutPromise]);
    const text = (response?.text || "{}").trim();
    const cleaned = text.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    const parsed = JSON.parse(cleaned);
    const groups = Array.isArray(parsed?.groups) ? parsed.groups : [];

    return res.json({
      success: true,
      requestId,
      usedLLM: true,
      groups,
    });
  } catch (err: any) {
    console.warn("Notice in /api/ai/group-variants fallback:", err?.message || err);
    return res.json({
      success: true,
      requestId,
      usedLLM: false,
      groups: [],
    });
  }
});

// Recent traces for auditing/debugging (Authenticated & Tenant-Scoped)
app.get("/api/ai/traces", async (req: Request, res: Response) => {
  const requestId = generateRequestId();
  try {
    const authContext = await extractAuthContext(req, requestId);
    const businessId = (req.query.businessId as string | undefined)?.trim();

    if (businessId) {
      await verifyTenantAccess(authContext, businessId, requestId);
    } else if (!authContext.isPlatformAdmin) {
      throw new AIServiceError("AI_TENANT_ACCESS_DENIED", "businessId is required unless authenticated as platform administrator.", {
        statusCode: 403,
        requestId,
      });
    }

    return res.json({
      success: true,
      traces: getRecentTraces(businessId),
    });
  } catch (err: any) {
    const sanitized = sanitizeError(err, requestId);
    return res.status(sanitized.statusCode).json(sanitized.toJSON());
  }
});

async function requirePlatformAdmin(req: Request, res: Response, next: express.NextFunction) {
  try {
    const auth = await organizationAuthService.resolveUser(req);
    if (!auth) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    let isAdmin = auth.isPlatformAdmin;
    if (!isAdmin) {
      const { data: roleRow } = await serverSupabase
        .from("user_roles")
        .select("role")
        .eq("user_id", auth.userId)
        .eq("role", "admin")
        .maybeSingle();
      if (roleRow) isAdmin = true;
    }
    if (!isAdmin) {
      return res.status(403).json({ success: false, error: "Administrator privileges required." });
    }
    (req as any).adminUser = auth;
    return next();
  } catch (err: any) {
    return res.status(401).json({ success: false, error: err?.message || "Unauthorized" });
  }
}

async function requireBusinessAccess(
  req: Request,
  res: Response,
  businessId: string,
  requiredRole?: "owner" | "admin" | "manager" | "cashier" | "inventory" | "member"
) {
  const actor = await organizationAuthService.resolveUser(req);
  if (!actor) {
    res.status(401).json({ success: false, code: "UNAUTHORIZED", error: "Authentication required." });
    return null;
  }
  const cleanBizId = String(businessId || "").trim();
  if (!cleanBizId) {
    res.status(400).json({ success: false, code: "VALIDATION_ERROR", error: "businessId is required." });
    return null;
  }
  const auth = await organizationAuthService.authorizeOrganizationAccess({
    userId: actor.userId,
    businessId: cleanBizId,
    requiredRole,
    isPlatformAdmin: actor.isPlatformAdmin,
  });
  if (!auth.allowed) {
    res.status(403).json({
      success: false,
      code: "ORG_ACCESS_DENIED",
      error: auth.reason || "Unauthorized access to target organization.",
    });
    return null;
  }
  return { actor, auth };
}

// ==========================================
// Team Invitation & Workspace Membership APIs
// ==========================================

// List registered users for auto-selecting / autocomplete in Team Hub invite modal
app.get("/api/team/registered-users", async (req: Request, res: Response) => {
  try {
    const actor = await organizationAuthService.resolveUser(req);
    if (!actor) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const q = ((req.query.q || req.query.query || "") as string).trim().toLowerCase();
    const excludeOwnerId = ((req.query.excludeOwnerId || "") as string).trim();

    const usersMap = new Map<string, { userId: string; email: string; fullName: string }>();

    // 1. Fetch from profiles
    let profQuery = serverSupabase
      .from("profiles")
      .select("user_id, email, full_name")
      .not("email", "is", null);

    if (excludeOwnerId && excludeOwnerId.length >= 32) {
      profQuery = profQuery.neq("user_id", excludeOwnerId);
    }

    const { data: profs } = await profQuery;
    (profs || []).forEach((p) => {
      if (p.email && p.user_id) {
        usersMap.set(p.email.toLowerCase(), {
          userId: p.user_id,
          email: p.email.toLowerCase(),
          fullName: p.full_name || p.email.split("@")[0],
        });
      }
    });

    // 2. Fetch from auth.admin
    try {
      const { data: authUsers } = await serverSupabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
      (authUsers?.users || []).forEach((u) => {
        if (u.email && u.id && u.id !== excludeOwnerId) {
          const em = u.email.toLowerCase();
          if (!usersMap.has(em)) {
            usersMap.set(em, {
              userId: u.id,
              email: em,
              fullName: u.user_metadata?.full_name || u.email.split("@")[0],
            });
          }
        }
      });
    } catch (authErr) {
      console.warn("Notice listing auth users for registered-users endpoint:", authErr);
    }

    let result = Array.from(usersMap.values());
    if (q) {
      result = result.filter(
        (u) => u.email.includes(q) || u.fullName.toLowerCase().includes(q)
      );
    }

    return res.json({ success: true, users: result });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Check if user is registered in Database or Auth
app.get("/api/team/check-user", async (req: Request, res: Response) => {
  try {
    const actor = await organizationAuthService.resolveUser(req);
    if (!actor) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const email = (req.query.email as string || "").trim().toLowerCase();
    if (!email || !email.includes("@")) {
      return res.json({ success: true, isRegistered: false });
    }

    // 1. Check profiles table with service role (bypasses RLS)
    const { data: profile } = await serverSupabase
      .from("profiles")
      .select("user_id, email, full_name, role, plan")
      .ilike("email", email)
      .maybeSingle();

    if (profile?.user_id) {
      return res.json({
        success: true,
        isRegistered: true,
        userId: profile.user_id,
        fullName: profile.full_name || undefined,
        email: profile.email || email,
      });
    }

    // 2. Check Supabase auth.users directly via admin API
    try {
      const { data: authUsers } = await serverSupabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
      const found = (authUsers?.users || []).find((u) => u.email?.toLowerCase() === email);
      if (found) {
        return res.json({
          success: true,
          isRegistered: true,
          userId: found.id,
          fullName: (found.user_metadata?.full_name || found.user_metadata?.name || found.email?.split("@")[0]),
          email: found.email || email,
        });
      }
    } catch (authErr) {
      console.warn("Notice checking auth.users for team invite:", authErr);
    }

    return res.json({ success: true, isRegistered: false });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Add or Invite User (Unified: Verifies database & auth first)
app.post("/api/team/add-or-invite-user", async (req: Request, res: Response) => {
  try {
    const actor = await organizationAuthService.resolveUser(req);
    if (!actor) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const {
      ownerId,
      ownerName,
      businessId,
      businessName,
      businessAddress,
      currency,
      email,
      fullName,
      role,
      password,
    } = req.body || {};

    const cleanEmail = (email || "").trim().toLowerCase();
    const cleanRole = role || "cashier";
    const cleanFullName = (fullName || cleanEmail.split("@")[0]).trim();

    if (!cleanEmail || !cleanEmail.includes("@")) {
      return res.status(400).json({ success: false, error: "Valid email is required." });
    }

    if (businessId) {
      const access = await requireBusinessAccess(req, res, String(businessId), "manager");
      if (!access) return;
    } else if (ownerId && ownerId !== actor.userId && !actor.isPlatformAdmin) {
      return res.status(403).json({ success: false, error: "Cannot manage team for another owner." });
    }

    // Resolve valid UUID for realOwnerId and realBizId
    let realOwnerId = (ownerId && ownerId.length >= 32 && /^[0-9a-f-]+$/i.test(ownerId)) ? ownerId : actor.userId;
    let realBizId = businessId || "";
    let realBizName = businessName || "Store";
    let realBizAddress = businessAddress || "";
    let realCurrency = currency || "USD";

    if (businessId && businessId.length >= 32 && /^[0-9a-f-]+$/i.test(businessId)) {
      const { data: bRow } = await serverSupabase
        .from("businesses")
        .select("id, business_name, owner_user_id, business_address, currency")
        .eq("id", businessId)
        .maybeSingle();

      if (bRow) {
        realBizId = bRow.id;
        realBizName = bRow.business_name || realBizName;
        realBizAddress = bRow.business_address || realBizAddress;
        realCurrency = bRow.currency || realCurrency;
        if (bRow.owner_user_id) {
          realOwnerId = bRow.owner_user_id;
        }
      }
    }

    // Enforce authoritative subscription team_members entitlement on realOwnerId
    if (realOwnerId) {
      const currentTeam = teamService.getTeamMembers({ ownerId: realOwnerId }) || [];
      const teamEntitlement = await checkServerResourceEntitlement({
        userId: realOwnerId,
        resourceKey: "team_members",
        currentUsage: currentTeam.length,
      });
      if (!teamEntitlement.allowed) {
        return res.status(403).json({
          success: false,
          code: teamEntitlement.code || "FEATURE_LOCKED",
          effectivePlan: teamEntitlement.effectivePlan,
          isExpired: teamEntitlement.isExpired,
          limit: teamEntitlement.limitValue,
          error: teamEntitlement.reason || "Your current plan does not permit adding team members.",
        });
      }
    }

    // 1. Verify if user is registered in Database or Auth
    let existingUserId: string | null = null;
    let existingFullName: string | null = null;

    // A. Check profiles table
    const { data: prof } = await serverSupabase
      .from("profiles")
      .select("user_id, email, full_name")
      .ilike("email", cleanEmail)
      .maybeSingle();

    if (prof?.user_id) {
      existingUserId = prof.user_id;
      existingFullName = prof.full_name;
    }

    // B. Check auth.users if not found in profiles
    if (!existingUserId) {
      try {
        const { data: authList } = await serverSupabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
        const match = (authList?.users || []).find((u) => u.email?.toLowerCase() === cleanEmail);
        if (match) {
          existingUserId = match.id;
          existingFullName = match.user_metadata?.full_name || match.email?.split("@")[0];
        }
      } catch (authErr) {
        console.warn("Notice listing auth users:", authErr);
      }
    }

    const now = new Date().toISOString();

    // -------------------------------------------------------------
    // PATH 1: USER IS ALREADY REGISTERED
    // DO NOT create new auth or profile. Only appoint employee role!
    // -------------------------------------------------------------
    if (existingUserId) {
      // 1. Add to teamService memory & local store
      teamService.addDirectMember({
        businessId: realBizId,
        businessName: realBizName,
        businessAddress: realBizAddress,
        currency: realCurrency,
        ownerId: realOwnerId || "owner",
        ownerName: ownerName || "Store Owner",
        email: cleanEmail,
        fullName: existingFullName || cleanFullName,
        role: cleanRole,
        userId: existingUserId,
        status: "active",
      });

      // 2. Persist to support_team_members with valid UUIDs
      try {
        await serverSupabase.from("support_team_members").upsert({
          user_id: existingUserId,
          role: `${cleanRole}::${realBizId}`,
          appointed_by_user_id: realOwnerId || existingUserId,
          is_active: true,
          updated_at: now,
        }, { onConflict: "user_id" });
      } catch (suppErr) {
        console.warn("Notice updating support_team_members for existing user:", suppErr);
      }

      return res.json({
        success: true,
        isExisting: true,
        userId: existingUserId,
        fullName: existingFullName || cleanFullName,
        role: cleanRole,
        businessName: realBizName,
        message: `User is already registered on GeFlow. Successfully appointed as ${cleanRole.toUpperCase()}. They can access "${realBizName}" immediately from the top left business switcher under Employee Access.`,
      });
    }

    // -------------------------------------------------------------
    // PATH 2: USER IS NOT REGISTERED
    // 1st add user as new user in auth and database with appointed role
    // -------------------------------------------------------------
    const initialPassword = (password || "").trim() || `Geflow@${Math.floor(1000 + Math.random() * 9000)}`;

    let newUserId = "";
    try {
      const { data: createdAuth, error: createErr } = await serverSupabase.auth.admin.createUser({
        email: cleanEmail,
        password: initialPassword,
        email_confirm: true,
        user_metadata: {
          full_name: cleanFullName,
          plan: "free",
          role: cleanRole,
          business_id: realBizId,
          business_name: realBizName,
          invited_by: realOwnerId,
        },
      });

      if (createErr) {
        console.warn("Auth admin createUser error:", createErr);
        // If it says user already exists, fallback to appointment
        if (createErr.message?.toLowerCase().includes("already") || createErr.message?.toLowerCase().includes("exists")) {
          const { data: authList } = await serverSupabase.auth.admin.listUsers();
          const match = (authList?.users || []).find((u) => u.email?.toLowerCase() === cleanEmail);
          const foundId = match?.id || "u_" + Date.now();
          teamService.addDirectMember({
            businessId: realBizId,
            businessName: realBizName,
            businessAddress: realBizAddress,
            currency: realCurrency,
            ownerId: realOwnerId || "owner",
            ownerName: ownerName || "Store Owner",
            email: cleanEmail,
            fullName: cleanFullName,
            role: cleanRole,
            userId: foundId,
            status: "active",
          });
          return res.json({
            success: true,
            isExisting: true,
            userId: foundId,
            role: cleanRole,
            businessName: realBizName,
            message: "User was already registered. Appointed employee role successfully.",
          });
        }
        return res.status(500).json({ success: false, error: createErr.message });
      }

      newUserId = createdAuth?.user?.id || "";
    } catch (authCreateErr: any) {
      console.error("Failed to create auth user:", authCreateErr);
      return res.status(500).json({ success: false, error: authCreateErr.message });
    }

    if (!newUserId) {
      return res.status(500).json({ success: false, error: "Failed to allocate new user ID." });
    }

    // Insert profile into profiles table with Free plan
    await serverSupabase.from("profiles").upsert({
      user_id: newUserId,
      email: cleanEmail,
      full_name: cleanFullName,
      plan: "free",
      role: "customer",
      status: "active",
      created_at: now,
      updated_at: now,
    }, { onConflict: "user_id" });

    // Appoint in teamService
    teamService.addDirectMember({
      businessId: realBizId,
      businessName: realBizName,
      businessAddress: realBizAddress,
      currency: realCurrency,
      ownerId: realOwnerId || "owner",
      ownerName: ownerName || "Store Owner",
      email: cleanEmail,
      fullName: cleanFullName,
      role: cleanRole,
      userId: newUserId,
      status: "active",
    });

    // Mirror to support_team_members with valid UUIDs
    try {
      await serverSupabase.from("support_team_members").upsert({
        user_id: newUserId,
        role: `${cleanRole}::${realBizId}`,
        appointed_by_user_id: realOwnerId || newUserId,
        is_active: true,
        updated_at: now,
      }, { onConflict: "user_id" });
    } catch (suppErr) {
      console.warn("Notice updating support_team_members for new user:", suppErr);
    }

    return res.json({
      success: true,
      isExisting: false,
      userId: newUserId,
      role: cleanRole,
      businessName: realBizName,
      credentials: {
        email: cleanEmail,
        password: initialPassword,
        fullName: cleanFullName,
      },
      message: `Account created for ${cleanFullName}. They can log in and access "${realBizName}" as ${cleanRole.toUpperCase()}, and can also create their own business from the top bar.`,
    });
  } catch (err: any) {
    console.error("Error in add-or-invite-user:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Create Team Invitation
app.post("/api/team/invite", async (req: Request, res: Response) => {
  try {
    const {
      ownerId,
      ownerName,
      ownerEmail,
      businessId,
      businessName,
      businessAddress,
      currency,
      email,
      fullName,
      role,
      permissions,
    } = req.body || {};

    if (!email || !businessId) {
      return res.status(400).json({ success: false, error: "Email and Business ID are required." });
    }

    const access = await requireBusinessAccess(req, res, String(businessId), "manager");
    if (!access) return;

    const result = teamService.createInvitation({
      ownerId: ownerId || access.actor.userId,
      ownerName: ownerName || "Store Owner",
      ownerEmail: ownerEmail || access.actor.email,
      businessId,
      businessName: businessName || "Store",
      businessAddress,
      currency: currency || "USD",
      email,
      fullName,
      role: role || "cashier",
      permissions,
    });

    if (!result.success) {
      return res.status(400).json(result);
    }

    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Get Pending Invitations for User
app.get("/api/team/invitations", async (req: Request, res: Response) => {
  try {
    const actor = await organizationAuthService.resolveUser(req);
    if (!actor) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const email = (req.query.email as string | undefined) || actor.email;
    const userId = (req.query.userId as string | undefined) || actor.userId;
    if (!actor.isPlatformAdmin && userId && userId !== actor.userId) {
      return res.status(403).json({ success: false, error: "Cannot query invitations for another user." });
    }
    const invitations = teamService.getPendingInvitations(email, userId);
    res.json({ success: true, invitations });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Accept Invitation
app.post("/api/team/accept", async (req: Request, res: Response) => {
  try {
    const actor = await organizationAuthService.resolveUser(req);
    if (!actor) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const { invitationId, userId, userEmail, userName } = req.body || {};
    const effectiveEmail = (actor.email || userEmail || "").trim();
    if (!invitationId || !effectiveEmail) {
      return res.status(400).json({ success: false, error: "Invitation ID and User Email are required." });
    }
    if (!actor.isPlatformAdmin && userId && userId !== actor.userId) {
      return res.status(403).json({ success: false, error: "Forbidden." });
    }

    const result = teamService.acceptInvitation({
      invitationId,
      userId: actor.userId,
      userEmail: effectiveEmail,
      userName,
    });

    if (!result.success) {
      return res.status(400).json(result);
    }

    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Decline Invitation
app.post("/api/team/decline", async (req: Request, res: Response) => {
  try {
    const actor = await organizationAuthService.resolveUser(req);
    if (!actor) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const { invitationId, userEmail } = req.body || {};
    const effectiveEmail = (actor.email || userEmail || "").trim();
    if (!invitationId || !effectiveEmail) {
      return res.status(400).json({ success: false, error: "Invitation ID and User Email are required." });
    }

    const result = teamService.declineInvitation({ invitationId, userEmail: effectiveEmail, userId: actor.userId });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Resend Invitation
app.post("/api/team/resend", async (req: Request, res: Response) => {
  try {
    const { invitationId, businessId, email, ownerName } = req.body || {};
    if (!email || !businessId) {
      return res.status(400).json({ success: false, error: "Email and Business ID are required." });
    }
    const access = await requireBusinessAccess(req, res, String(businessId), "manager");
    if (!access) return;

    const result = teamService.resendInvitation({ invitationId, businessId, email, ownerName });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Get Assigned Employee Stores for User
app.get("/api/team/employee-businesses", async (req: Request, res: Response) => {
  try {
    const actor = await organizationAuthService.resolveUser(req);
    if (!actor) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const email = (req.query.email as string | undefined) || actor.email;
    const userId = (req.query.userId as string | undefined) || actor.userId;
    if (!actor.isPlatformAdmin && userId && userId !== actor.userId) {
      return res.status(403).json({ success: false, error: "Forbidden." });
    }
    const businesses = teamService.getEmployeeBusinesses(userId, email);
    res.json({ success: true, businesses });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Get Team Members for Business Owner
app.get("/api/team/members", async (req: Request, res: Response) => {
  try {
    const actor = await organizationAuthService.resolveUser(req);
    if (!actor) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const businessId = (req.query.businessId as string | undefined)?.trim();
    const ownerId = (req.query.ownerId as string | undefined)?.trim();
    const cleanBizId = businessId && businessId !== "undefined" && businessId !== "null" ? businessId : undefined;
    const cleanOwnerId = ownerId && ownerId !== "undefined" && ownerId !== "null" ? ownerId : undefined;

    if (cleanBizId) {
      const access = await requireBusinessAccess(req, res, cleanBizId);
      if (!access) return;
    } else if (!actor.isPlatformAdmin && cleanOwnerId && cleanOwnerId !== actor.userId) {
      return res.status(403).json({ success: false, error: "Forbidden." });
    }

    const members = teamService.getTeamMembers({
      businessId: cleanBizId,
      ownerId: cleanBizId ? cleanOwnerId : (cleanOwnerId || actor.userId),
    });
    res.json({ success: true, members });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Add Direct Member (Store Owner adding an employee with credentials)
app.post("/api/team/add-member", async (req: Request, res: Response) => {
  try {
    const actor = await organizationAuthService.resolveUser(req);
    if (!actor) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const {
      businessId,
      businessName,
      businessAddress,
      currency,
      ownerId,
      ownerName,
      email,
      fullName,
      role,
      permissions,
      userId,
      status,
    } = req.body || {};

    if (!email || !businessId) {
      return res.status(400).json({ success: false, error: "Email and Business ID are required." });
    }
    const access = await requireBusinessAccess(req, res, String(businessId), "manager");
    if (!access) return;

    const result = teamService.addDirectMember({
      businessId,
      businessName,
      businessAddress,
      currency,
      ownerId: ownerId || actor.userId,
      ownerName,
      email,
      fullName: fullName || email.split("@")[0],
      role: role || "cashier",
      permissions,
      userId,
      status: status || "active",
    });

    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Remove Team Member
app.post("/api/team/remove-member", async (req: Request, res: Response) => {
  try {
    const actor = await organizationAuthService.resolveUser(req);
    if (!actor) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const { businessId, memberId, ownerId } = req.body || {};
    if ((!businessId && !ownerId) || !memberId) {
      return res.status(400).json({ success: false, error: "businessId (or ownerId) and memberId are required." });
    }
    if (businessId) {
      const access = await requireBusinessAccess(req, res, String(businessId), "manager");
      if (!access) return;
    } else if (!actor.isPlatformAdmin && ownerId !== actor.userId) {
      return res.status(403).json({ success: false, error: "Forbidden." });
    }
    const result = teamService.removeMember(businessId, memberId, ownerId || actor.userId);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Update Member Role
app.post("/api/team/update-role", async (req: Request, res: Response) => {
  try {
    const actor = await organizationAuthService.resolveUser(req);
    if (!actor) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const { businessId, memberId, role, ownerId } = req.body || {};
    if ((!businessId && !ownerId) || !memberId || !role) {
      return res.status(400).json({ success: false, error: "businessId, memberId and role are required." });
    }
    if (businessId) {
      const access = await requireBusinessAccess(req, res, String(businessId), "manager");
      if (!access) return;
    } else if (!actor.isPlatformAdmin && ownerId !== actor.userId) {
      return res.status(403).json({ success: false, error: "Forbidden." });
    }
    const result = teamService.updateMemberRole(businessId, memberId, role, ownerId || actor.userId);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Update Member Status (Active / Inactive)
app.post("/api/team/update-status", async (req: Request, res: Response) => {
  try {
    const actor = await organizationAuthService.resolveUser(req);
    if (!actor) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const { businessId, memberId, isActive, ownerId } = req.body || {};
    if ((!businessId && !ownerId) || !memberId || isActive === undefined) {
      return res.status(400).json({ success: false, error: "businessId, memberId and isActive are required." });
    }
    if (businessId) {
      const access = await requireBusinessAccess(req, res, String(businessId), "manager");
      if (!access) return;
    } else if (!actor.isPlatformAdmin && ownerId !== actor.userId) {
      return res.status(403).json({ success: false, error: "Forbidden." });
    }
    const result = teamService.updateMemberStatus(businessId, memberId, Boolean(isActive), ownerId || actor.userId);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Activity Event Hub for System Notifications
export interface ActivityEvent {
  id: string;
  type: "user_signup" | "user_login" | "ai_usage" | "business_registered" | "invoice_created" | "support_message" | "system";
  title: string;
  description: string;
  createdAt: string;
  unread: boolean;
  userId?: string;
  businessId?: string;
}

const systemActivityEvents: ActivityEvent[] = [];

export function recordSystemActivity(event: Omit<ActivityEvent, "id" | "createdAt" | "unread">) {
  const fullEvent: ActivityEvent = {
    id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
    unread: true,
    ...event,
  };
  systemActivityEvents.unshift(fullEvent);
  if (systemActivityEvents.length > 200) {
    systemActivityEvents.length = 200;
  }
}

// User Notifications (Invitations & In-app Alerts)
app.get("/api/team/notifications", async (req: Request, res: Response) => {
  try {
    const actor = await organizationAuthService.resolveUser(req);
    if (!actor) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const email = (req.query.email as string | undefined) || actor.email;
    const userId = (req.query.userId as string | undefined) || actor.userId;
    if (!actor.isPlatformAdmin && userId && userId !== actor.userId) {
      return res.status(403).json({ success: false, error: "Forbidden." });
    }
    const notifications = teamService.getNotifications(email, userId);
    res.json({ success: true, notifications });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

const ADMIN_NOTIF_STATE_PATH = path.join(process.cwd(), "data", "admin_notifications_state.json");

function loadAdminReadNotificationIds(): { readIds: Set<string>; clearedBefore: string | null } {
  try {
    if (!fs.existsSync(ADMIN_NOTIF_STATE_PATH)) {
      return { readIds: new Set<string>(), clearedBefore: null };
    }
    const raw = JSON.parse(fs.readFileSync(ADMIN_NOTIF_STATE_PATH, "utf8") || "{}");
    const ids = Array.isArray(raw.readIds) ? raw.readIds.map((v: any) => String(v)) : [];
    return {
      readIds: new Set(ids),
      clearedBefore: typeof raw.clearedBefore === "string" ? raw.clearedBefore : null,
    };
  } catch {
    return { readIds: new Set<string>(), clearedBefore: null };
  }
}

function saveAdminReadNotificationIds(readIds: Set<string>, clearedBefore: string | null): void {
  try {
    const dir = path.dirname(ADMIN_NOTIF_STATE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const bounded = Array.from(readIds).slice(-500);
    fs.writeFileSync(
      ADMIN_NOTIF_STATE_PATH,
      JSON.stringify({ readIds: bounded, clearedBefore, updatedAt: new Date().toISOString() }, null, 2),
      "utf8"
    );
  } catch {
    /* ignore */
  }
}

function resolveAdminNotifLink(type: string, fallback?: string): string {
  switch (type) {
    case "user_signup":
    case "user_login":
      return "/admin/users";
    case "business_registered":
      return "/admin/businesses";
    case "ai_usage":
      return "/admin/logs";
    case "support_message":
    case "support_ticket":
      return "/admin/support";
    case "referral_application":
      return "/admin/referrals/applications-users";
    case "withdrawal_requested":
    case "referral_withdrawal":
      return "/admin/referrals/wallets-withdrawals?tab=withdrawals";
    case "invoice_paid":
    case "invoice_created":
    case "payment_received":
      return "/admin/billing/invoices";
    default:
      return fallback || "/admin/notifications";
  }
}

function isNotifMarkedRead(
  id: string,
  createdAt: string | undefined,
  state: { readIds: Set<string>; clearedBefore: string | null }
): boolean {
  if (state.readIds.has(id)) return true;
  if (state.clearedBefore && createdAt) {
    const t = new Date(createdAt).getTime();
    const cb = new Date(state.clearedBefore).getTime();
    if (Number.isFinite(t) && Number.isFinite(cb) && t <= cb) {
      return true;
    }
  }
  return false;
}

// Mark Admin notifications as read persistently
app.post("/api/admin/notifications/read", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { ids, markAll } = req.body || {};
    const state = loadAdminReadNotificationIds();
    const cleanIds = Array.isArray(ids) ? ids.map((v: any) => String(v).trim()).filter(Boolean) : [];
    cleanIds.forEach((id) => state.readIds.add(id));

    systemActivityEvents.forEach((ev) => {
      if (markAll || cleanIds.includes(ev.id)) {
        ev.unread = false;
        state.readIds.add(ev.id);
      }
    });

    if (markAll) {
      state.clearedBefore = new Date().toISOString();
      try {
        await serverSupabase.from("contact_submissions").update({ is_read: true }).eq("is_read", false);
      } catch {
        /* ignore */
      }
    } else if (cleanIds.length > 0) {
      const contactIds = cleanIds
        .map((id) => (id.startsWith("msg-") ? id.slice(4) : id))
        .filter((id) => /^[0-9a-f-]{32,36}$/i.test(id));
      if (contactIds.length > 0) {
        try {
          await serverSupabase.from("contact_submissions").update({ is_read: true }).in("id", contactIds);
        } catch {
          /* ignore */
        }
      }
    }

    saveAdminReadNotificationIds(state.readIds, state.clearedBefore);
    return res.json({ success: true, clearedCount: cleanIds.length, markAll: Boolean(markAll) });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Admin Notifications Hub (Signups, Logins, AI usage, Businesses, Support, Referrals, Billing)
app.get("/api/admin/notifications", requirePlatformAdmin, async (_req: Request, res: Response) => {
  try {
    const notifs: any[] = [];
    const readState = loadAdminReadNotificationIds();

    // 1. Live recorded activity events (signups, logins, ai usages, business creations, invoices)
    systemActivityEvents.forEach((ev) => {
      const link = resolveAdminNotifLink(ev.type);
      notifs.push({
        id: ev.id,
        title: ev.title,
        description: ev.description,
        createdAt: ev.createdAt,
        unread: ev.unread && !isNotifMarkedRead(ev.id, ev.createdAt, readState),
        type: ev.type,
        link,
      });
    });

    // 2. Real contact submissions
    const { data: contacts } = await serverSupabase
      .from("contact_submissions")
      .select("id, name, email, subject, message, created_at, is_read")
      .order("created_at", { ascending: false })
      .limit(10);

    (contacts || []).forEach((c) => {
      if (!notifs.some((n) => n.id === c.id)) {
        const isReadPersisted = Boolean(c.is_read) || isNotifMarkedRead(c.id, c.created_at, readState) || isNotifMarkedRead(`msg-${c.id}`, c.created_at, readState);
        notifs.push({
          id: c.id,
          title: `Support: ${c.name}`,
          description: c.message?.slice(0, 100) || c.subject || "New contact message",
          createdAt: c.created_at,
          unread: !isReadPersisted,
          type: "support_message",
          link: "/admin/support",
        });
      }
    });

    // 3. Real user signups from profiles
    const { data: recentProfiles } = await serverSupabase
      .from("profiles")
      .select("user_id, full_name, email, plan, created_at")
      .order("created_at", { ascending: false })
      .limit(8);

    (recentProfiles || []).forEach((p) => {
      const pid = `signup-${p.user_id}`;
      if (!notifs.some((n) => n.id === pid)) {
        notifs.push({
          id: pid,
          title: `New User: ${p.full_name || p.email?.split("@")[0] || "User"}`,
          description: `Registered with ${p.email} (${p.plan || "free"} plan)`,
          createdAt: p.created_at,
          unread: !isNotifMarkedRead(pid, p.created_at, readState),
          type: "user_signup",
          link: "/admin/users",
        });
      }
    });

    // 4. Real registered businesses
    const { data: recentBusinesses } = await serverSupabase
      .from("businesses")
      .select("id, business_name, business_address, currency, created_at")
      .order("created_at", { ascending: false })
      .limit(8);

    (recentBusinesses || []).forEach((b) => {
      const bid = `biz-${b.id}`;
      if (!notifs.some((n) => n.id === bid)) {
        notifs.push({
          id: bid,
          title: `Store Registered: ${b.business_name}`,
          description: `New store configured in ${b.currency || "USD"}.`,
          createdAt: b.created_at,
          unread: !isNotifMarkedRead(bid, b.created_at, readState),
          type: "business_registered",
          link: "/admin/businesses",
        });
      }
    });

    // 5. Pending referral partner applications & withdrawal requests
    try {
      await referralStorage.ensureHydrated();
      const pendingRefApps = referralStorage
        .getAllApplications()
        .filter((a) => a.status === "pending")
        .slice(0, 8);
      pendingRefApps.forEach((a) => {
        const rid = `refapp-${a.id}`;
        if (!notifs.some((n) => n.id === rid)) {
          notifs.push({
            id: rid,
            title: `Referral Application: ${a.fullName || a.username || a.email}`,
            description: `${a.email} applied on ${String(a.subscriptionPlan || "").toUpperCase()} plan.`,
            createdAt: a.createdAt,
            unread: !isNotifMarkedRead(rid, a.createdAt, readState),
            type: "referral_application",
            link: "/admin/referrals/applications-users",
          });
        }
      });

      const pendingWithdrawals = referralStorage
        .getAllWithdrawals()
        .filter((w) => ["requested", "under_verification"].includes(w.status))
        .slice(0, 6);
      pendingWithdrawals.forEach((w) => {
        const wid = `refwd-${w.id}`;
        if (!notifs.some((n) => n.id === wid)) {
          notifs.push({
            id: wid,
            title: `Withdrawal Request: $${(Number(w.amountCents || 0) / 100).toFixed(2)}`,
            description: `Partner requested ${w.payoutMethodSnapshot || "payout"} (${w.status}).`,
            createdAt: w.createdAt,
            unread: !isNotifMarkedRead(wid, w.createdAt, readState),
            type: "withdrawal_requested",
            link: "/admin/referrals/wallets-withdrawals?tab=withdrawals",
          });
        }
      });
    } catch {
      /* non-fatal referral notifications hydration check */
    }

    // Sort by createdAt desc
    notifs.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    res.json({ success: true, notifications: notifs.slice(0, 30) });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// User Notifications (user-specific activity, invites, stock alerts, announcements)
app.get("/api/user/notifications", async (req: Request, res: Response) => {
  try {
    const authUser = await organizationAuthService.resolveUser(req);
    if (!authUser) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const requestedUserId = req.query.userId as string | undefined;
    if (requestedUserId && requestedUserId !== authUser.userId && !authUser.isPlatformAdmin) {
      return res.status(403).json({ success: false, error: "Cannot access notifications for another user." });
    }
    const userId = requestedUserId || authUser.userId;
    const email = (req.query.email as string | undefined) || authUser.email;
    const businessId = req.query.businessId as string | undefined;
    const notifs: any[] = [];

    // Invitations
    if (email || userId) {
      const invites = teamService.getNotifications(email, userId);
      (invites || []).forEach((inv: any) => notifs.push(inv));
    }

    // Tenant-scoped Stock Alerts for active business (strictly verified against caller)
    if (businessId) {
      const orgAuth = await organizationAuthService.authorizeOrganizationAccess({
        userId: authUser.userId,
        businessId,
        isPlatformAdmin: authUser.isPlatformAdmin,
      });
      if (!orgAuth.allowed) {
        return res.status(403).json({ success: false, error: orgAuth.reason || "Unauthorized business access." });
      }
      {
        const bizSettings = businessDataSyncService.getSettings(businessId) || {};
        if (bizSettings.inAppAlerts !== false) {
          const stockAlerts = businessDataSyncService.getStockAlerts(businessId);
          stockAlerts.forEach((sa) => {
            notifs.push({
              id: sa.id,
              title: sa.title,
              description: sa.description,
              createdAt: sa.createdAt,
              unread: sa.unread,
              type: "stock_alert",
              alertType: sa.alertType,
              businessId: sa.businessId,
              ringtone: sa.ringtone,
              link: sa.link,
            });
          });
        }
      }
    }

    // User's own activity (logins, store registrations, AI usage) and lifecycle notifications
    if (userId) {
      systemActivityEvents
        .filter((ev) => ev.userId === userId)
        .forEach((ev) => {
          notifs.push({
            id: ev.id,
            title: ev.title,
            description: ev.description,
            createdAt: ev.createdAt,
            unread: ev.unread,
            type: ev.type,
            link: (ev as any).link,
          });
        });

      const subNotifs = getUserSubscriptionNotifications(userId);
      subNotifs.forEach((sn) => {
        notifs.push({
          id: sn.id,
          title: sn.title,
          description: sn.description,
          createdAt: sn.createdAt,
          unread: sn.unread,
          type: sn.type,
          eventType: sn.eventType,
          reminderType: sn.reminderType,
          link: sn.link,
          deliveryStatus: sn.deliveryStatus,
        });
      });
    }

    // Announcements
    const { data: anns } = await serverSupabase
      .from("announcements")
      .select("id, title, body, created_at")
      .order("created_at", { ascending: false })
      .limit(5);

    (anns || []).forEach((a) => {
      notifs.push({
        id: `ann-${a.id}`,
        title: a.title,
        description: a.body?.slice(0, 90) || "",
        createdAt: a.created_at,
        unread: false,
        type: "announcement",
      });
    });

    notifs.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    res.json({ success: true, notifications: notifs.slice(0, 25) });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Mark subscription/lifecycle notifications read for authenticated caller
app.post("/api/user/notifications/mark-read", async (req: Request, res: Response) => {
  try {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const { notificationId } = req.body || {};
    const updatedCount = markUserSubscriptionNotificationsRead(authUser.id, notificationId ? String(notificationId) : undefined);
    return res.json({ success: true, updatedCount });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Persist and dispatch a zero-stock or low-stock alert notification scoped strictly to authorized business
app.post("/api/user/notifications/stock-alert", async (req: Request, res: Response) => {
  try {
    const authUser = await organizationAuthService.resolveUser(req);
    if (!authUser) {
      return res.status(401).json({ success: false, error: "Authentication required to record stock alerts." });
    }

    const body = req.body || {};
    const businessId = String(body.businessId || "").trim();
    if (!businessId) {
      return res.status(400).json({ success: false, error: "businessId is required." });
    }

    const orgAuth = await organizationAuthService.authorizeOrganizationAccess({
      userId: authUser.userId,
      businessId,
      isPlatformAdmin: authUser.isPlatformAdmin,
    });
    if (!orgAuth.allowed) {
      return res.status(403).json({ success: false, error: orgAuth.reason || "Cross-tenant stock alert access denied." });
    }

    const alertType =
      body.alertType === "zero_stock" || body.alertType === "low_stock" || body.alertType === "test_alert"
        ? body.alertType
        : "zero_stock";
    const productName = String(body.productName || "Item").trim();
    const record = businessDataSyncService.addStockAlert(businessId, {
      id: body.id ? String(body.id) : undefined,
      productId: String(body.productId || "unknown"),
      productName,
      prevStock: Number(body.prevStock) || 0,
      nextStock: Number(body.nextStock) || 0,
      threshold: Number(body.threshold) || 5,
      alertType,
      ringtone: String(body.ringtone || "single_bell"),
      title: String(body.title || (alertType === "zero_stock" ? `🚨 Zero Stock Alarm: ${productName}` : `⚠️ Low Stock Warning: ${productName}`)),
      description: String(body.description || `${productName} stock is now ${Number(body.nextStock) || 0}.`),
      source: String(body.source || "pos_sale"),
      createdAt: body.createdAt ? String(body.createdAt) : undefined,
    });

    return res.json({ success: true, alert: record });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Mark stock alerts read for an authorized business
app.post("/api/user/notifications/stock-alert/read", async (req: Request, res: Response) => {
  try {
    const authUser = await organizationAuthService.resolveUser(req);
    if (!authUser) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const businessId = String(req.body?.businessId || "").trim();
    if (!businessId) {
      return res.status(400).json({ success: false, error: "businessId is required." });
    }
    const orgAuth = await organizationAuthService.authorizeOrganizationAccess({
      userId: authUser.userId,
      businessId,
      isPlatformAdmin: authUser.isPlatformAdmin,
    });
    if (!orgAuth.allowed) {
      return res.status(403).json({ success: false, error: orgAuth.reason || "Unauthorized." });
    }
    businessDataSyncService.markStockAlertsRead(businessId);
    return res.json({ success: true });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ==========================================
// Operational Business Data Sync Engine
// Synchronizes products, inventory, sales,
// held orders, and reports between Owner & Staff
// ==========================================

// Get synced data for a business (tailored to role, hydrated directly from Supabase)
app.get("/api/sync/business-data", async (req: Request, res: Response) => {
  try {
    const businessId = req.query.businessId as string | undefined;
    const role = (req.query.role as string | undefined) || "manager";
    const forceRefresh = String(req.query.refresh || "").toLowerCase() === "true";
    if (!businessId) {
      return res.status(400).json({ success: false, error: "businessId query parameter is required." });
    }

    const access = await requireBusinessAccess(req, res, businessId);
    if (!access) return;

    let data = businessDataSyncService.getBusinessData(businessId, role);
    const needProducts = forceRefresh || !data.products || data.products.length === 0;
    const needSales = forceRefresh || !data.sales || data.sales.length === 0;
    const needSaleItems = forceRefresh || !data.sale_items || data.sale_items.length === 0;
    const needMovements = forceRefresh || !data.stock_movements || data.stock_movements.length === 0;
    const needPurchases = forceRefresh || !data.purchases || data.purchases.length === 0;
    const needPurchaseItems = forceRefresh || !data.purchase_items || data.purchase_items.length === 0;
    const needCategories = forceRefresh || !data.categories || data.categories.length === 0;

    if (
      needProducts ||
      needSales ||
      needSaleItems ||
      needMovements ||
      needPurchases ||
      needPurchaseItems ||
      needCategories
    ) {
      try {
        const [
          prodRes,
          salesRes,
          movRes,
          purRes,
          catRes,
        ] = await Promise.all([
          needProducts
            ? serverSupabase.from("products").select("*").eq("business_id", businessId).order("name")
            : Promise.resolve({ data: null }),
          needSales || needSaleItems
            ? serverSupabase.from("sales").select("*").eq("business_id", businessId).order("created_at", { ascending: false }).limit(500)
            : Promise.resolve({ data: null }),
          needMovements
            ? serverSupabase.from("stock_movements").select("*").eq("business_id", businessId).order("created_at", { ascending: false }).limit(500)
            : Promise.resolve({ data: null }),
          needPurchases || needPurchaseItems
            ? serverSupabase.from("purchases").select("*").eq("business_id", businessId).order("created_at", { ascending: false }).limit(500)
            : Promise.resolve({ data: null }),
          needCategories
            ? serverSupabase.from("product_categories").select("*").order("name")
            : Promise.resolve({ data: null }),
        ]);

        const loadedSales = Array.isArray(salesRes.data) ? salesRes.data : data.sales || [];
        const loadedPurchases = Array.isArray(purRes.data) ? purRes.data : data.purchases || [];
        const saleIds = loadedSales.map((s: any) => s.id).filter(Boolean).slice(0, 500);
        const purIds = loadedPurchases.map((p: any) => p.id).filter(Boolean).slice(0, 500);

        const [saleItemsRes, purchaseItemsRes] = await Promise.all([
          needSaleItems && saleIds.length > 0
            ? serverSupabase.from("sale_items").select("*").in("sale_id", saleIds)
            : Promise.resolve({ data: null }),
          needPurchaseItems && purIds.length > 0
            ? serverSupabase.from("purchase_items").select("*").in("purchase_id", purIds)
            : Promise.resolve({ data: null }),
        ]);

        const batchPayload: any = {
          replace: forceRefresh,
          skipSupabasePush: true,
        };
        if (Array.isArray(prodRes.data) && prodRes.data.length > 0) batchPayload.products = prodRes.data;
        if (Array.isArray(salesRes.data) && salesRes.data.length > 0) batchPayload.sales = salesRes.data;
        if (Array.isArray(saleItemsRes.data) && saleItemsRes.data.length > 0) batchPayload.sale_items = saleItemsRes.data;
        if (Array.isArray(movRes.data) && movRes.data.length > 0) batchPayload.stock_movements = movRes.data;
        if (Array.isArray(purRes.data) && purRes.data.length > 0) batchPayload.purchases = purRes.data;
        if (Array.isArray(purchaseItemsRes.data) && purchaseItemsRes.data.length > 0) batchPayload.purchase_items = purchaseItemsRes.data;
        if (Array.isArray(catRes.data) && catRes.data.length > 0) batchPayload.categories = catRes.data;

        if (Object.keys(batchPayload).length > 2) {
          businessDataSyncService.syncBatch(businessId, batchPayload);
          data = businessDataSyncService.getBusinessData(businessId, role);
        }
      } catch (dbErr) {
        console.warn("Notice hydrating business data from database:", dbErr);
      }
    }
    res.json(data);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Ingest master batch sync (from owner client / Supabase)
app.post("/api/sync/batch", async (req: Request, res: Response) => {
  try {
    const { businessId, products, sales, sale_items, stock_movements, categories, ownerUserId, businessName, replace } = req.body || {};
    if (!businessId) {
      return res.status(400).json({ success: false, error: "businessId is required." });
    }
    const access = await requireBusinessAccess(req, res, String(businessId));
    if (!access) return;
    const result = businessDataSyncService.syncBatch(businessId, {
      products,
      sales,
      sale_items,
      stock_movements,
      categories,
      ownerUserId,
      businessName,
      replace,
    });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Live Currency Rates & Gemini Live Google Price Conversion
let cachedRates: Record<string, number> = {
  USD: 1,
  PKR: 277.20,
  EUR: 0.92,
  GBP: 0.78,
  INR: 83.50,
  AED: 3.67,
  SAR: 3.75,
  CAD: 1.36,
  AUD: 1.52,
  JPY: 155.0,
  TRY: 34.0,
  BDT: 118.0,
  NGN: 1600.0,
  PHP: 58.5,
  IDR: 16000.0,
  BRL: 5.45,
  CNY: 7.24,
};
let lastRatesFetch = 0;

async function getLiveRates(): Promise<Record<string, number>> {
  const now = Date.now();
  if (now - lastRatesFetch < 15 * 60 * 1000 && Object.keys(cachedRates).length > 2) {
    return cachedRates;
  }
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/USD", { signal: AbortSignal.timeout(4000) });
    if (res.ok) {
      const json = await res.json();
      if (json?.rates && typeof json.rates === "object") {
        cachedRates = { ...cachedRates, ...json.rates, USD: 1 };
        lastRatesFetch = now;
        return cachedRates;
      }
    }
  } catch (e) {
    console.warn("Notice fetching live FX rates, using current live defaults:", e);
  }
  return cachedRates;
}

// Convert price using Gemini API with live Google search or calculation
async function convertWithGemini(amount: number, from: string, to: string): Promise<{ rate: number; convertedPrice: number } | null> {
  const fromClean = from.toUpperCase().trim();
  const toClean = to.toUpperCase().trim();
  if (fromClean === toClean) return { rate: 1, convertedPrice: amount };

  // First try Gemini API if available
  const client = getGeminiClient();
  if (client) {
    try {
      const prompt = `You are a financial exchange rate calculator using Google live market prices.
Calculate the live currency conversion:
Original Amount: ${amount} ${fromClean}
Target Currency: ${toClean}
Example: 1 USD = 277.20 PKR, so 4.99 USD = 1383.21 PKR.
Return strictly a valid JSON object without markdown formatting:
{"rate": number, "convertedPrice": number}`;

      const res = await client.models.generateContent({
        model: "gemini-3.8-flash",
        contents: prompt,
        config: {
          responseMimeType: "application/json"
        }
      });

      const txt = res.text?.trim() || "";
      const parsed = JSON.parse(txt);
      if (parsed?.rate && parsed?.convertedPrice) {
        return {
          rate: Number(parsed.rate),
          convertedPrice: Number(Number(parsed.convertedPrice).toFixed(2))
        };
      }
    } catch (e) {
      console.warn("Notice calculating currency with Gemini, using live FX rates:", e);
    }
  }

  // Fallback to live rates calculation
  const rates = await getLiveRates();
  const fromRate = rates[fromClean] || 1;
  const toRate = rates[toClean] || (toClean === "PKR" ? 277.20 : 1);
  const effectiveRate = toRate / fromRate;
  const converted = +(amount * effectiveRate).toFixed(2);
  return { rate: effectiveRate, convertedPrice: converted };
}

app.get("/api/currency/rates", async (_req: Request, res: Response) => {
  try {
    const rates = await getLiveRates();
    res.json({ success: true, base: "USD", rates, timestamp: Date.now() });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message, rates: cachedRates });
  }
});

app.get("/api/currency/convert", async (req: Request, res: Response) => {
  try {
    const amount = Number(req.query.amount) || 0;
    const from = String(req.query.from || "USD").toUpperCase();
    const to = String(req.query.to || "USD").toUpperCase();

    const result = await convertWithGemini(amount, from, to);
    res.json({
      success: true,
      originalPrice: amount,
      from,
      to,
      rate: result?.rate || 1,
      convertedPrice: result?.convertedPrice || amount
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Authoritative user products retrieval (synced directly with PostgreSQL database)
app.get("/api/user/products", async (req: Request, res: Response) => {
  try {
    const businessId = req.query.businessId as string;
    if (!businessId) {
      return res.status(400).json({ success: false, error: "businessId query parameter is required" });
    }

    const access = await requireBusinessAccess(req, res, businessId);
    if (!access) return;

    const [bgRes, srvRes] = await Promise.all([
      bgSupabase.from("products").select("*").eq("business_id", businessId).order("created_at", { ascending: false }),
      serverSupabase.from("products").select("*").eq("business_id", businessId).order("created_at", { ascending: false }),
    ]);
    const prodMap = new Map<string, any>();
    (bgRes.data || []).forEach((p: any) => prodMap.set(p.id, p));
    (srvRes.data || []).forEach((p: any) => prodMap.set(p.id, p));
    if (prodMap.size === 0) {
      const cached = businessDataSyncService.getBusinessData(businessId, "manager");
      (cached.products || []).forEach((p: any) => prodMap.set(p.id, p));
    }
    const products = Array.from(prodMap.values());
    return res.json({ success: true, products });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Securely save product to PostgreSQL database collection
app.post("/api/user/products/save", async (req: Request, res: Response) => {
  try {
    const { businessId, product, ownerUserId } = req.body || {};
    if (!businessId || !product) {
      return res.status(400).json({ success: false, error: "businessId and product required" });
    }
    const access = await requireBusinessAccess(req, res, String(businessId), "inventory");
    if (!access) return;

    const isUUID = (str?: string | null) =>
      Boolean(str && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str));

    let resolvedOwnerId = isUUID(ownerUserId) ? ownerUserId : undefined;
    if (!resolvedOwnerId) {
      const { data: bRow } = await serverSupabase.from("businesses").select("owner_user_id").eq("id", businessId).maybeSingle();
      if (bRow?.owner_user_id && isUUID(bRow.owner_user_id)) {
        resolvedOwnerId = bRow.owner_user_id;
      }
    }

    const cleanName = (product.name || "Untitled Product").trim();

    // Check whether this product ID already exists in this business
    let isExistingRecord = false;
    if (isUUID(product.id)) {
      const { data: byId } = await serverSupabase
        .from("products")
        .select("id")
        .eq("business_id", businessId)
        .eq("id", product.id)
        .maybeSingle();
      if (byId?.id) {
        isExistingRecord = true;
      }
    }

    // Prevent duplicate product creation in same business
    // Reject if a product with the same name already exists in this business (unless editing that exact record)
    const { data: existing } = await serverSupabase
      .from("products")
      .select("id, name, stock_units, retail_price")
      .eq("business_id", businessId)
      .ilike("name", cleanName)
      .limit(1)
      .maybeSingle();

    if (existing && (!isExistingRecord || existing.id !== product.id)) {
      return res.status(409).json({
        success: false,
        duplicate: true,
        existingProduct: existing,
        error: `"${existing.name}" is already listed in your inventory (Current Stock: ${existing.stock_units}). You cannot add the same product twice. Update its stock or edit it instead.`,
      });
    }

    // Enforce server-side product quota ONLY for NEW product creation (never block edits to existing products after downgrade)
    if (!isExistingRecord && resolvedOwnerId) {
      let currentProductCount = 0;
      try {
        const countRes = await serverSupabase
          .from("products")
          .select("id", { count: "exact", head: true })
          .eq("owner_user_id", resolvedOwnerId);
        if (typeof countRes?.count === "number") {
          currentProductCount = countRes.count;
        } else {
          const bizCountRes = await serverSupabase
            .from("products")
            .select("id", { count: "exact", head: true })
            .eq("business_id", businessId);
          currentProductCount = Number(bizCountRes?.count || 0);
        }
      } catch {
        currentProductCount = 0;
      }

      const prodEntitlement = await checkServerResourceEntitlement({
        userId: resolvedOwnerId,
        resourceKey: "products",
        currentUsage: currentProductCount,
      });
      if (!prodEntitlement.allowed) {
        return res.status(403).json({
          success: false,
          code: prodEntitlement.code || "PLAN_LIMIT_EXCEEDED",
          effectivePlan: prodEntitlement.effectivePlan,
          isExpired: prodEntitlement.isExpired,
          limit: prodEntitlement.limitValue,
          error: prodEntitlement.reason || "Product quota exceeded on your current subscription plan.",
        });
      }
    }

    const productId = isUUID(product.id) ? product.id : crypto.randomUUID();
    const now = new Date().toISOString();

    const productRow: any = {
      id: productId,
      business_id: businessId,
      owner_user_id: resolvedOwnerId,
      name: (product.name || "Untitled Product").trim(),
      internal_sku: product.internal_sku ? String(product.internal_sku).trim() : null,
      description: product.description || null,
      category_id: isUUID(product.category_id) ? product.category_id : null,
      subcategory_id: isUUID(product.subcategory_id) ? product.subcategory_id : null,
      purchase_cost: Number(product.purchase_cost) || 0,
      retail_price: Number(product.retail_price) || 0,
      discount_price: product.discount_price !== undefined && product.discount_price !== null && product.discount_price !== "" ? Number(product.discount_price) : null,
      stock_units: Number(product.stock_units) || 0,
      min_stock_alert: Number(product.min_stock_alert) || 5,
      batch_number: product.batch_number ? String(product.batch_number).trim() : null,
      expiry_date: product.expiry_date || null,
      barcode: product.barcode ? String(product.barcode).trim() : null,
      status: product.status || "active",
      images: Array.isArray(product.images) ? product.images : [],
      uom: product.uom ? String(product.uom).toLowerCase().trim() : "box",
      units_per_uom: Number(product.units_per_uom) || 1,
      base_unit: product.base_unit ? String(product.base_unit).toLowerCase().trim() : "piece",
      updated_at: now,
    };

    // Ensure variations config is embedded in productRow.description
    const incomingVConfig = req.body?.variationsConfig;
    if (incomingVConfig && (incomingVConfig.variants?.length > 0 || incomingVConfig.attributes?.length > 0 || incomingVConfig.product_type === "variable")) {
      const completeVConfig = {
        ...incomingVConfig,
        product_id: productId,
        business_id: businessId,
      };
      const cleanDesc = (productRow.description || "").replace(/\[VARIATIONS_DATA:\s*[^\]]+\]/gi, "").trim();
      const encodedTag = `[VARIATIONS_DATA: ${encodeURIComponent(JSON.stringify(completeVConfig))}]`;
      productRow.description = cleanDesc ? `${cleanDesc}\n${encodedTag}` : encodedTag;
    }

    const { data: savedData, error: saveErr } = await serverSupabase
      .from("products")
      .upsert(productRow, { onConflict: "id" })
      .select()
      .maybeSingle();

    if (saveErr) {
      console.error("serverSupabase product save error:", saveErr);
      return res.status(500).json({ success: false, error: saveErr.message });
    }

    // Keep business and profile listed_products count in sync
    try {
      const { count: bCount } = await serverSupabase.from("products").select("*", { count: "exact", head: true }).eq("business_id", businessId);
      if (bCount !== null && bCount !== undefined) {
        await serverSupabase.from("businesses").update({ listed_products: bCount, updated_at: now }).eq("id", businessId);
      }
      if (resolvedOwnerId) {
        const { count: uCount } = await serverSupabase.from("products").select("*", { count: "exact", head: true }).eq("owner_user_id", resolvedOwnerId);
        if (uCount !== null && uCount !== undefined) {
          await serverSupabase.from("profiles").update({ listed_products: uCount, updated_at: now }).eq("user_id", resolvedOwnerId);
        }
      }
    } catch {
      /* ignore product count update error */
    }

    // Also update sync service cache
    try {
      businessDataSyncService.saveProduct(businessId, productRow, resolvedOwnerId);
    } catch {
      /* ignore sync cache update error */
    }

    // Persist variations configuration if provided in payload
    if (req.body?.variationsConfig) {
      try {
        productVariationsStorage.saveConfig({
          ...req.body.variationsConfig,
          product_id: productId,
          business_id: businessId,
        });
      } catch (vErr) {
        console.warn("Notice saving variationsConfig in /api/user/products/save:", vErr);
      }
    }

    return res.json({ success: true, product: savedData || productRow });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

const isValidUuid = (val: string): boolean =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

async function cleanupProductChildRelations(targetIds: string[]): Promise<void> {
  if (targetIds.length === 0) return;
  try { await serverSupabase.from("sale_items").update({ product_id: null }).in("product_id", targetIds); } catch { /* ignore */ }
  try { await serverSupabase.from("purchase_items").update({ product_id: null }).in("product_id", targetIds); } catch { /* ignore */ }
  try { await serverSupabase.from("order_items").update({ product_id: null }).in("product_id", targetIds); } catch { /* ignore */ }
  try { await serverSupabase.from("stock_movements").delete().in("product_id", targetIds); } catch { /* ignore */ }
  try { await serverSupabase.from("inventory").delete().in("id", targetIds); } catch { /* ignore */ }
  try { await serverSupabase.from("inventory").delete().in("product_id", targetIds); } catch { /* ignore */ }
  try { await serverSupabase.from("inventory_items").delete().in("product_id", targetIds); } catch { /* ignore */ }
  try { await (serverSupabase as any).from("product_variations").delete().in("product_id", targetIds); } catch { /* ignore */ }
}

app.delete("/api/user/products/:id", async (req: Request, res: Response) => {
  try {
    const actor = await organizationAuthService.resolveUser(req);
    if (!actor) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const { id } = req.params;
    const businessId = (req.query.businessId as string) || (req.body?.businessId as string);
    if (!id) return res.status(400).json({ success: false, error: "product id required" });

    const isUUID = isValidUuid(id);

    // Resolve target business from DB before mutating so authorization is strictly verified
    let targetBizId = businessId;
    let targetOwnerId: string | undefined;
    if (isUUID) {
      try {
        const { data: prod } = await serverSupabase.from("products").select("business_id, owner_user_id").eq("id", id).maybeSingle();
        if (prod) {
          targetBizId = prod.business_id || targetBizId;
          targetOwnerId = prod.owner_user_id;
        }
      } catch {
        /* ignore fetch error */
      }
    }

    if (!targetBizId) {
      return res.status(400).json({ success: false, error: "businessId is required to delete a product." });
    }
    const access = await requireBusinessAccess(req, res, targetBizId, "inventory");
    if (!access) return;

    // 1. Mark deleted & remove from sync/variations cache FIRST so concurrent realtime sync cannot revive it
    businessDataSyncService.deleteProductsBulk(targetBizId, [id]);
    productVariationsStorage.deleteConfigsBulk([id]);

    if (isUUID) {
      // 3. Safely disassociate child records & delete product
      await cleanupProductChildRelations([id]);
      const { error: delErr } = await serverSupabase.from("products").delete().eq("id", id);
      if (delErr) {
        console.error("serverSupabase product delete error:", delErr.message);
        return res.status(500).json({ success: false, error: delErr.message });
      }
    }

    // 4. Ensure sync cache cleared with resolved targetBizId & update counters
    try {
      if (targetBizId && targetBizId !== businessId) {
        businessDataSyncService.deleteProductsBulk(targetBizId, [id]);
      }
      if (isUUID && targetBizId) {
        const { count: bCount } = await serverSupabase.from("products").select("*", { count: "exact", head: true }).eq("business_id", targetBizId);
        try {
          await serverSupabase.from("businesses").update({ listed_products: bCount ?? 0, updated_at: new Date().toISOString() }).eq("id", targetBizId);
        } catch {
          /* ignore business count update error */
        }
      }
    } catch {
      /* ignore sync cache delete error */
    }

    if (targetOwnerId && isUUID) {
      try {
        const { count: uCount } = await serverSupabase.from("products").select("*", { count: "exact", head: true }).eq("owner_user_id", targetOwnerId);
        try {
          await serverSupabase.from("profiles").update({ listed_products: uCount ?? 0, updated_at: new Date().toISOString() }).eq("user_id", targetOwnerId);
        } catch {
          /* ignore profile count update error */
        }
      } catch {
        /* ignore count query error */
      }
    }

    return res.json({ success: true, id });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/user/products/bulk-delete", async (req: Request, res: Response) => {
  try {
    const actor = await organizationAuthService.resolveUser(req);
    if (!actor) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const { ids, businessId } = req.body || {};
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, error: "ids array required" });
    }

    const cleanIds = Array.from(
      new Set(ids.map((id: any) => String(id || "").trim()).filter(Boolean))
    );
    if (cleanIds.length === 0) {
      return res.status(400).json({ success: false, error: "valid ids required" });
    }

    const bizIdStr = typeof businessId === "string" ? businessId.trim() : "";
    if (!bizIdStr) {
      return res.status(400).json({ success: false, error: "businessId is required." });
    }
    const access = await requireBusinessAccess(req, res, bizIdStr, "inventory");
    if (!access) return;

    // Restrict UUID deletions strictly to caller-authorized businessId
    const uuidList = cleanIds.filter((id) => isValidUuid(id));
    const nonUuidIds = cleanIds.filter((id) => !isValidUuid(id));
    const deletedUuids: string[] = [];
    const failedItems: Array<{ id: string; error: string }> = [];
    const affectedBusinessIds = new Set<string>([bizIdStr]);
    const affectedOwnerIds = new Set<string>();

    businessDataSyncService.deleteProductsBulk(bizIdStr, cleanIds);
    productVariationsStorage.deleteConfigsBulk(cleanIds);

    const CHUNK_SIZE = 35;

    // 2. Collect affected business_ids & owner_user_ids prior to deletion
    for (let i = 0; i < uuidList.length; i += CHUNK_SIZE) {
      const chunk = uuidList.slice(i, i + CHUNK_SIZE);
      try {
        const { data: metaRows } = await serverSupabase
          .from("products")
          .select("id, business_id, owner_user_id")
          .in("id", chunk);
        (metaRows || []).forEach((r: any) => {
          if (r.business_id) affectedBusinessIds.add(r.business_id);
          if (r.owner_user_id) affectedOwnerIds.add(r.owner_user_id);
        });
      } catch {
        /* ignore metadata prefetch failure */
      }
    }

    // 3. Delete in safe chunks, verify post-delete, and fall back to per-ID delete for any stubborn row
    for (let i = 0; i < uuidList.length; i += CHUNK_SIZE) {
      const chunk = uuidList.slice(i, i + CHUNK_SIZE);
      await cleanupProductChildRelations(chunk);

      const { error: delErr } = await serverSupabase
        .from("products")
        .delete()
        .in("id", chunk);

      let remainingIds: string[] = [];
      if (delErr) {
        remainingIds = [...chunk];
      } else {
        try {
          const { data: stillPresent } = await serverSupabase
            .from("products")
            .select("id")
            .in("id", chunk);
          remainingIds = (stillPresent || []).map((r: any) => String(r.id));
        } catch {
          remainingIds = [];
        }
      }

      const remainingSet = new Set(remainingIds);
      for (const cid of chunk) {
        if (!remainingSet.has(cid)) {
          deletedUuids.push(cid);
        }
      }

      // Per-ID resilient fallback for any row that wasn't removed by the batch .in() call
      for (const singleId of remainingIds) {
        try {
          await cleanupProductChildRelations([singleId]);
          const { error: singleErr } = await serverSupabase
            .from("products")
            .delete()
            .eq("id", singleId);
          if (singleErr) {
            failedItems.push({ id: singleId, error: singleErr.message });
          } else {
            deletedUuids.push(singleId);
          }
        } catch (singleEx: any) {
          failedItems.push({ id: singleId, error: singleEx?.message || "Failed to delete row" });
        }
      }
    }

    // 4. Purge any resolved business units & recalculate listed_products counters
    for (const targetBizId of affectedBusinessIds) {
      try {
        businessDataSyncService.deleteProductsBulk(targetBizId, cleanIds);
        const { count: bCount } = await serverSupabase
          .from("products")
          .select("*", { count: "exact", head: true })
          .eq("business_id", targetBizId);
        await serverSupabase
          .from("businesses")
          .update({ listed_products: bCount ?? 0, updated_at: new Date().toISOString() })
          .eq("id", targetBizId);
      } catch {
        /* ignore business count update error */
      }
    }

    for (const targetOwnerId of affectedOwnerIds) {
      try {
        const { count: uCount } = await serverSupabase
          .from("products")
          .select("*", { count: "exact", head: true })
          .eq("owner_user_id", targetOwnerId);
        await serverSupabase
          .from("profiles")
          .update({ listed_products: uCount ?? 0, updated_at: new Date().toISOString() })
          .eq("user_id", targetOwnerId);
      } catch {
        /* ignore profile count update error */
      }
    }

    const deletedIds = [...nonUuidIds, ...deletedUuids];
    if (deletedIds.length === 0 && failedItems.length > 0) {
      return res.status(500).json({
        success: false,
        error: failedItems[0].error || "Failed to delete selected products",
        count: 0,
        deletedIds: [],
        failedItems,
      });
    }

    return res.json({
      success: true,
      count: deletedIds.length,
      deletedIds,
      failedItems,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Save (insert or update) product
app.post("/api/sync/product", async (req: Request, res: Response) => {
  try {
    const { businessId, product, userId } = req.body || {};
    if (!businessId || !product) {
      return res.status(400).json({ success: false, error: "businessId and product are required." });
    }
    const access = await requireBusinessAccess(req, res, String(businessId), "inventory");
    if (!access) return;
    const saved = businessDataSyncService.saveProduct(businessId, product, userId || access.actor.userId);
    res.json({ success: true, product: saved });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Delete product
app.delete("/api/sync/product", async (req: Request, res: Response) => {
  try {
    const { businessId, productId } = req.body || {};
    if (!businessId || !productId) {
      return res.status(400).json({ success: false, error: "businessId and productId are required." });
    }
    const access = await requireBusinessAccess(req, res, String(businessId), "inventory");
    if (!access) return;
    const deleted = businessDataSyncService.deleteProduct(businessId, productId);
    res.json({ success: deleted });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Record checkout sale (atomically reduces stock & logs movement, idempotent on sale/idempotency key)
app.post("/api/sync/sale", async (req: Request, res: Response) => {
  try {
    const { businessId, sale, items, cashierName, userId, idempotencyKey } = req.body || {};
    if (!businessId || !sale || !items) {
      return res.status(400).json({ success: false, error: "businessId, sale, and items are required." });
    }
    const access = await requireBusinessAccess(req, res, String(businessId), "cashier");
    if (!access) return;

    const result = businessDataSyncService.recordSale(businessId, {
      sale,
      items,
      cashierName: cashierName || access.actor.email,
      userId: userId || access.actor.userId,
      idempotencyKey: idempotencyKey || sale?.idempotency_key || sale?.id,
    });
    if (!result.success) {
      const status = result.code === "INSUFFICIENT_STOCK" ? 409 : 400;
      return res.status(status).json(result);
    }
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Void completed sale & restore exact deducted stock idempotently (owner / manager / admin only)
app.post("/api/sync/void-sale", async (req: Request, res: Response) => {
  try {
    const { businessId, saleId, reason } = req.body || {};
    if (!businessId || !saleId) {
      return res.status(400).json({ success: false, error: "businessId and saleId are required." });
    }
    const access = await requireBusinessAccess(req, res, String(businessId), "manager");
    if (!access) return;

    const result = businessDataSyncService.voidSale(String(businessId), String(saleId), {
      reason: reason ? String(reason) : undefined,
      actorUserId: access.actor.userId,
      actorName: access.actor.email || access.actor.userId,
    });
    if (!result.success) {
      const status = result.code === "NOT_FOUND" ? 404 : 400;
      return res.status(status).json(result);
    }
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Authenticated Offline-First POS Synchronization (exact-once idempotent processing & DB reconciliation)
app.post("/api/pos/offline-sync", async (req: Request, res: Response) => {
  try {
    const actor = await organizationAuthService.resolveUser(req);
    if (!actor) {
      return res.status(401).json({
        success: false,
        code: "UNAUTHORIZED",
        error: "Authenticated session is required to synchronize offline POS transactions.",
      });
    }

    const result = await offlineTransactionSyncService.processOfflineSync({
      actorUserId: actor.userId,
      actorEmail: actor.email,
      isPlatformAdmin: actor.isPlatformAdmin,
      payload: req.body,
    });

    return res.status(result.httpStatus).json({
      success: result.success,
      duplicate: Boolean(result.duplicate),
      code: result.code,
      error: result.error,
      sale: result.sale,
      items: result.items,
      updatedProducts: result.updatedProducts,
      hasStockConflict: Boolean(result.hasStockConflict),
      conflicts: result.conflicts || [],
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      code: "INTERNAL_ERROR",
      error: err?.message || "Failed to synchronize offline POS transaction.",
    });
  }
});

// Retrieve multi-device offline stock conflicts & sync audit trail for authorized organization staff
app.get("/api/pos/offline-conflicts", async (req: Request, res: Response) => {
  try {
    const actor = await organizationAuthService.resolveUser(req);
    if (!actor) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }
    const businessId = String(req.query.businessId || "").trim();
    if (!businessId) {
      return res.status(400).json({ success: false, error: "businessId query parameter is required." });
    }
    const orgAuth = await organizationAuthService.authorizeOrganizationAccess({
      userId: actor.userId,
      businessId,
      isPlatformAdmin: actor.isPlatformAdmin,
    });
    if (!orgAuth.allowed) {
      return res.status(403).json({ success: false, error: orgAuth.reason || "Forbidden" });
    }
    const conflicts = offlineTransactionSyncService.listConflicts(businessId);
    const auditTrail = offlineTransactionSyncService.getAuditTrail(businessId);
    return res.json({ success: true, conflicts, auditTrail });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to fetch conflicts." });
  }
});

// Resolve stock overselling/shortage conflict (owner / manager / admin only)
app.post("/api/pos/offline-conflicts/:conflictId/resolve", async (req: Request, res: Response) => {
  try {
    const actor = await organizationAuthService.resolveUser(req);
    if (!actor) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }
    const conflictId = String(req.params.conflictId || "").trim();
    const { businessId, resolution, note, restockQuantity } = req.body || {};
    const result = await offlineTransactionSyncService.resolveConflict({
      actorUserId: actor.userId,
      isPlatformAdmin: actor.isPlatformAdmin,
      businessId: String(businessId || "").trim(),
      conflictId,
      resolution,
      note,
      restockQuantity,
    });
    return res.status(result.httpStatus).json(result);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to resolve conflict." });
  }
});

// Adjust stock / restock - Directly updates Supabase PostgreSQL database collection with service role
app.post("/api/sync/adjust-stock", async (req: Request, res: Response) => {
  try {
    const { businessId, productId, deltaQuantity, type, reason, note, userId, exactStock, description } = req.body || {};
    if (!businessId || !productId || (deltaQuantity === undefined && exactStock === undefined)) {
      return res.status(400).json({ success: false, error: "businessId, productId, and deltaQuantity/exactStock are required." });
    }
    const access = await requireBusinessAccess(req, res, String(businessId), "inventory");
    if (!access) return;

    const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(productId);
    let newStock = 0;
    let targetOwnerId = userId;
    let currentProd: any = null;

    if (isUUID) {
      try {
        const { data: dbProd } = await serverSupabase.from("products").select("*").eq("id", productId).maybeSingle();
        if (dbProd) {
          currentProd = dbProd;
          targetOwnerId = targetOwnerId || dbProd.owner_user_id;
          const currentStock = Number(dbProd.stock_units) || 0;
          if (exactStock !== undefined) {
            newStock = Math.max(0, Number(exactStock));
          } else if (type === "set") {
            newStock = Math.max(0, Number(deltaQuantity));
          } else if (type === "out") {
            newStock = Math.max(0, currentStock - Math.abs(Number(deltaQuantity)));
          } else {
            newStock = currentStock + Math.abs(Number(deltaQuantity));
          }

          const updateObj: any = {
            stock_units: newStock,
            updated_at: new Date().toISOString(),
          };
          if (description) {
            updateObj.description = description;
          }

          await serverSupabase.from("products").update(updateObj).eq("id", productId);

          // Log stock movement in database
          const moveQty = exactStock !== undefined ? (newStock - currentStock) : ((type === "out" ? -1 : 1) * Math.abs(Number(deltaQuantity)));
          if (moveQty !== 0) {
            try {
              await serverSupabase.from("stock_movements").insert({
                business_id: dbProd.business_id || businessId,
                owner_user_id: targetOwnerId || dbProd.owner_user_id,
                product_id: productId,
                quantity: moveQty,
                type: type === "out" ? "adjustment" : (type === "set" ? "adjustment" : "restock"),
                reason: reason || "Manual Stock Adjustment",
                note: note || `Stock updated from ${currentStock} to ${newStock}`,
                reference_id: productId,
                reference_type: "manual_adjustment",
                created_by: userId || targetOwnerId,
              });
            } catch (smErr) {
              console.warn("Notice inserting stock movement in PostgreSQL:", smErr);
            }
          }
        }
      } catch (dbErr) {
        console.warn("Notice querying/updating product in serverSupabase:", dbErr);
      }
    }

    // Also update in-memory / JSON sync engine
    const syncRes = businessDataSyncService.adjustStock(
      businessId,
      productId,
      exactStock !== undefined ? newStock : Number(deltaQuantity),
      exactStock !== undefined ? "set" : (type || "in"),
      reason || "Manual Adjustment",
      note,
      userId
    );

    const finalStock = isUUID && currentProd ? newStock : (syncRes.newStock ?? 0);
    res.json({ success: true, newStock: finalStock, product: currentProd ? { ...currentProd, stock_units: finalStock } : undefined });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Dedicated product stock update endpoint
app.post("/api/user/products/:id/stock", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { businessId, stock_units, deltaQuantity, mode, type, reason, note, userId, description } = req.body || {};
    if (!id) return res.status(400).json({ success: false, error: "product id required" });

    const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    let newStock = stock_units !== undefined ? Number(stock_units) : 0;
    let targetOwnerId = userId;
    let currentProd: any = null;

    if (isUUID) {
      const { data: dbProd } = await serverSupabase.from("products").select("*").eq("id", id).maybeSingle();
      if (dbProd) {
        currentProd = dbProd;
      }
    }

    const effectiveBizId = String(currentProd?.business_id || businessId || "").trim();
    const access = await requireBusinessAccess(req, res, effectiveBizId, "inventory");
    if (!access) return;

    if (isUUID && currentProd) {
      {
        targetOwnerId = targetOwnerId || currentProd.owner_user_id;
        const currentStock = Number(currentProd.stock_units) || 0;

        if (stock_units !== undefined) {
          newStock = Math.max(0, Number(stock_units));
        } else if (mode === "set" || type === "set") {
          newStock = Math.max(0, Number(deltaQuantity));
        } else if (mode === "remove" || type === "out") {
          newStock = Math.max(0, currentStock - Math.abs(Number(deltaQuantity || 0)));
        } else {
          newStock = currentStock + Math.abs(Number(deltaQuantity || 0));
        }

        const updateObj: any = {
          stock_units: newStock,
          updated_at: new Date().toISOString(),
        };
        if (description) {
          updateObj.description = description;
        }

        const { error: upErr } = await serverSupabase.from("products").update(updateObj).eq("id", id);
        if (upErr) {
          return res.status(500).json({ success: false, error: upErr.message });
        }

        // Record stock movement
        const moveQty = newStock - currentStock;
        if (moveQty !== 0) {
          try {
            await serverSupabase.from("stock_movements").insert({
              business_id: currentProd.business_id || businessId,
              owner_user_id: targetOwnerId || currentProd.owner_user_id,
              product_id: id,
              quantity: moveQty,
              type: moveQty > 0 ? "restock" : "adjustment",
              reason: reason || "Manual Stock Adjustment",
              note: note || `Stock updated to ${newStock}`,
              reference_id: id,
              reference_type: "manual_adjustment",
              created_by: userId || targetOwnerId,
            });
          } catch {
            /* ignore smErr */
          }
        }
      }
    }

    // Sync in memory cache
    const resolvedBizId = businessId || currentProd?.business_id || "";
    businessDataSyncService.adjustStock(
      resolvedBizId,
      id,
      newStock,
      "set",
      reason || "Manual Stock Update",
      note,
      userId
    );

    // Record server-side stock alert on zero-stock or low-stock transition
    let stockAlertTriggered: any = null;
    if (resolvedBizId && currentProd) {
      const prevStock = Number(currentProd.stock_units) || 0;
      const bizSettings = businessDataSyncService.getSettings(resolvedBizId) || {};
      const minThreshold = Math.max(1, Number(currentProd.min_stock_alert ?? bizSettings.lowStockThreshold ?? 5));
      const outOfStockNotify = bizSettings.outOfStockNotify !== undefined ? Boolean(bizSettings.outOfStockNotify) : true;
      const inAppAlerts = bizSettings.inAppAlerts !== undefined ? Boolean(bizSettings.inAppAlerts) : true;
      const ringtone = bizSettings.alertRingtone || "single_bell";

      if (prevStock > 0 && newStock <= 0 && outOfStockNotify && inAppAlerts) {
        stockAlertTriggered = businessDataSyncService.addStockAlert(resolvedBizId, {
          productId: id,
          productName: currentProd.name || "Product",
          prevStock,
          nextStock: newStock,
          threshold: minThreshold,
          alertType: "zero_stock",
          ringtone,
          title: `🚨 Zero Stock Alarm: ${currentProd.name || "Product"}`,
          description: `${currentProd.name || "Product"} depleted from ${prevStock} to 0 units.`,
          source: "stock_update",
        });
      } else if (prevStock > minThreshold && newStock > 0 && newStock <= minThreshold && inAppAlerts) {
        stockAlertTriggered = businessDataSyncService.addStockAlert(resolvedBizId, {
          productId: id,
          productName: currentProd.name || "Product",
          prevStock,
          nextStock: newStock,
          threshold: minThreshold,
          alertType: "low_stock",
          ringtone,
          title: `⚠️ Low Stock Warning: ${currentProd.name || "Product"}`,
          description: `${currentProd.name || "Product"} dropped to ${newStock} units (alert at ${minThreshold}).`,
          source: "stock_update",
        });
      }
    }

    return res.json({
      success: true,
      newStock,
      stockAlert: stockAlertTriggered,
      product: currentProd ? { ...currentProd, stock_units: newStock } : undefined,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Held Orders (Cart hold & resume) - Backed by PostgreSQL held_orders table with service role
app.get("/api/sync/held-orders", async (req: Request, res: Response) => {
  try {
    const businessId = req.query.businessId as string | undefined;
    if (!businessId) {
      return res.status(400).json({ success: false, error: "businessId is required." });
    }
    const access = await requireBusinessAccess(req, res, businessId, "cashier");
    if (!access) return;

    let dbOrders: any[] = [];
    try {
      const { data, error } = await serverSupabase
        .from("held_orders")
        .select("*")
        .eq("business_id", businessId)
        .order("created_at", { ascending: false });
      if (!error && Array.isArray(data)) {
        dbOrders = data;
      }
    } catch (err) {
      console.warn("Notice fetching held_orders from Supabase:", err);
    }

    const memoryData = businessDataSyncService.getBusinessData(businessId);
    const memOrders = memoryData.held_orders || [];

    const orderMap = new Map<string, any>();
    for (const mo of memOrders) {
      orderMap.set(String(mo.id), mo);
    }
    for (const dbo of dbOrders) {
      orderMap.set(String(dbo.id), dbo);
    }

    const combined = Array.from(orderMap.values()).sort(
      (a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime()
    );

    res.json({ success: true, heldOrders: combined });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/sync/held-orders", async (req: Request, res: Response) => {
  try {
    const { businessId, order } = req.body || {};
    if (!businessId || !order) {
      return res.status(400).json({ success: false, error: "businessId and order are required." });
    }
    const access = await requireBusinessAccess(req, res, String(businessId), "cashier");
    if (!access) return;

    let savedDbOrder: any = null;
    const isUUID = order.id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(order.id);
    const orderId = isUUID ? order.id : undefined;

    try {
      const insertPayload: any = {
        business_id: businessId,
        owner_user_id: order.owner_user_id || undefined,
        customer_name: order.customer_name || null,
        customer_phone: order.customer_phone || null,
        customer_note: order.customer_note || null,
        cart_data: order.cart_data || [],
        total_amount: Number(order.total_amount) || 0,
        item_count: Number(order.item_count) || (order.cart_data?.length || 0),
        updated_at: new Date().toISOString(),
      };
      if (orderId) {
        insertPayload.id = orderId;
      }

      const { data, error } = await serverSupabase
        .from("held_orders")
        .upsert(insertPayload)
        .select("*")
        .maybeSingle();

      if (!error && data) {
        savedDbOrder = data;
      }
    } catch (err) {
      console.warn("Notice persisting held order to serverSupabase:", err);
    }

    const saved = businessDataSyncService.saveHeldOrder(businessId, savedDbOrder || order);
    res.json({ success: true, heldOrder: savedDbOrder || saved });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.delete("/api/sync/held-orders", async (req: Request, res: Response) => {
  try {
    const { businessId, orderId } = req.body || {};
    if (!businessId || !orderId) {
      return res.status(400).json({ success: false, error: "businessId and orderId are required." });
    }
    const access = await requireBusinessAccess(req, res, String(businessId), "cashier");
    if (!access) return;

    try {
      await serverSupabase.from("held_orders").delete().eq("id", orderId).eq("business_id", businessId);
    } catch (err) {
      console.warn("Notice deleting held order from serverSupabase:", err);
    }

    const ok = businessDataSyncService.deleteHeldOrder(businessId, orderId);
    res.json({ success: ok });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Dedicated Store Credit / Udhar Ledger Endpoints
const formatCreditForClient = (c: any) => ({
  ...c,
  id: c.id,
  buyerId: c.buyer_id || c.buyerId || "BUY-10001",
  businessId: c.business_id || c.businessId,
  customerName: c.customer_name || c.customerName || "Customer",
  customerPhone: c.customer_phone || c.customerPhone || "",
  customerEmail: c.customer_email || c.customerEmail || "",
  customerAddress: c.customer_address || c.customerAddress || "",
  outstandingUdhar: Number(c.outstanding_udhar ?? c.balance ?? 0),
  availableDeposit: Number(c.available_deposit ?? 0),
  balance: Number(c.outstanding_udhar ?? c.balance ?? 0), // backward compatibility
  creditLimit: c.credit_limit !== undefined ? Number(c.credit_limit) : (c.creditLimit !== undefined ? Number(c.creditLimit) : 1000),
  notes: c.notes || "",
  createdAt: c.created_at || c.createdAt,
  updatedAt: c.updated_at || c.updatedAt,
  transactions: (c.transactions || []).map((t: any) => ({
    ...t,
    id: t.id || `txn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    type: t.type || "adjustment",
    amount: Number(t.amount || 0),
    paymentMethod: t.payment_method || t.paymentMethod || "Cash",
    depositBalanceAfter: Number(t.deposit_balance_after ?? t.depositBalanceAfter ?? 0),
    udharBalanceAfter: Number(t.udhar_balance_after ?? t.udharBalanceAfter ?? 0),
    balanceAfter: Number(t.balanceAfter ?? t.balance_after ?? t.udhar_balance_after ?? 0),
    referenceId: t.referenceId || t.reference_id || t.invoice_no || "",
    recordedBy: t.recordedBy || t.recorded_by || t.processed_by || "Register",
    createdAt: t.createdAt || t.created_at || t.date || new Date().toISOString(),
  })),
});

app.get("/api/sync/store-credits", async (req: Request, res: Response) => {
  try {
    const businessId = (req.query.businessId as string) || "";
    if (!businessId) {
      return res.status(400).json({ success: false, error: "businessId query parameter is required." });
    }
    const access = await requireBusinessAccess(req, res, businessId, "cashier");
    if (!access) return;
    const rawCredits = storeCreditsStorage.getByBusiness(businessId);
    const credits = rawCredits.map(formatCreditForClient);
    res.json({ success: true, credits });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get("/api/sync/store-credits/search", async (req: Request, res: Response) => {
  try {
    const businessId = (req.query.businessId as string) || "";
    const query = (req.query.q as string) || "";
    if (!businessId) {
      return res.status(400).json({ success: false, error: "businessId query parameter is required." });
    }
    const access = await requireBusinessAccess(req, res, businessId, "cashier");
    if (!access) return;
    const matched = storeCreditsStorage.findByIdentity(businessId, query);
    res.json({ success: true, buyers: matched.map(formatCreditForClient) });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/sync/store-credits", async (req: Request, res: Response) => {
  try {
    const { businessId, credit } = req.body || {};
    const effectiveBizId = businessId || req.body?.business_id;
    const payload = credit || req.body || {};
    if (!effectiveBizId) {
      return res.status(400).json({ success: false, error: "businessId required." });
    }
    const access = await requireBusinessAccess(req, res, String(effectiveBizId), "cashier");
    if (!access) return;
    const mappedPayload: any = {
      ...payload,
      buyer_id: payload.buyerId || payload.buyer_id,
      customer_name: payload.customerName || payload.customer_name || "Customer",
      customer_phone: payload.customerPhone || payload.customer_phone,
      customer_email: payload.customerEmail || payload.customer_email,
      customer_address: payload.customerAddress || payload.customer_address,
      credit_limit: payload.creditLimit !== undefined ? Number(payload.creditLimit) : Number(payload.credit_limit || 1000),
      outstanding_udhar: payload.outstandingUdhar !== undefined ? Number(payload.outstandingUdhar) : (payload.balance !== undefined ? Number(payload.balance) : 0),
      available_deposit: payload.availableDeposit !== undefined ? Number(payload.availableDeposit) : 0,
      balance: payload.outstandingUdhar !== undefined ? Number(payload.outstandingUdhar) : (payload.balance !== undefined ? Number(payload.balance) : 0),
      notes: payload.notes,
    };
    const saved = storeCreditsStorage.upsert(effectiveBizId, mappedPayload);
    res.json({ success: true, credit: formatCreditForClient(saved) });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/sync/store-credits/adjust", async (req: Request, res: Response) => {
  try {
    const { businessId, creditId, amount, type, note, invoiceNo, processedBy, paymentMethod } = req.body || {};
    if (!businessId || !creditId || amount === undefined || !type) {
      return res.status(400).json({ success: false, error: "businessId, creditId, amount, and type are required." });
    }
    const access = await requireBusinessAccess(req, res, String(businessId), "cashier");
    if (!access) return;
    const adjusted = storeCreditsStorage.adjustBalance(
      businessId,
      creditId,
      Number(amount),
      type,
      note,
      invoiceNo,
      processedBy,
      paymentMethod
    );
    if (!adjusted) {
      return res.status(404).json({ success: false, error: "Store credit record not found." });
    }
    res.json({ success: true, credit: formatCreditForClient(adjusted) });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/sync/store-credits/bulk-adjust", async (req: Request, res: Response) => {
  try {
    const { businessId, adjustments } = req.body || {};
    if (!businessId || !Array.isArray(adjustments)) {
      return res.status(400).json({ success: false, error: "businessId and adjustments array are required." });
    }
    const access = await requireBusinessAccess(req, res, String(businessId), "manager");
    if (!access) return;
    const updated = storeCreditsStorage.bulkAdjust(businessId, adjustments);
    res.json({ success: true, count: updated.length, credits: updated.map(formatCreditForClient) });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/sync/store-credits/bulk-delete", async (req: Request, res: Response) => {
  try {
    const { businessId, creditIds } = req.body || {};
    if (!businessId || !Array.isArray(creditIds)) {
      return res.status(400).json({ success: false, error: "businessId and creditIds array are required." });
    }
    const access = await requireBusinessAccess(req, res, String(businessId), "manager");
    if (!access) return;
    const deletedCount = storeCreditsStorage.bulkDelete(businessId, creditIds);
    res.json({ success: true, deletedCount });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.delete("/api/sync/store-credits/:id", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const businessId = (req.query.businessId as string) || (req.body?.businessId as string) || "";
    if (!businessId || !id) {
      return res.status(400).json({ success: false, error: "businessId and id are required." });
    }
    const access = await requireBusinessAccess(req, res, businessId, "manager");
    if (!access) return;
    const ok = storeCreditsStorage.delete(businessId, id);
    res.json({ success: ok });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ============================================================
// PRODUCT VARIATIONS, ATTRIBUTES & CATEGORY SETUP ENGINE
// ============================================================
app.get("/api/sync/product-variations", async (req: Request, res: Response) => {
  try {
    const actor = await organizationAuthService.resolveUser(req);
    if (!actor) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const productId = (req.query.productId || req.query.product_id) as string | undefined;
    const businessId = (req.query.businessId || req.query.business_id) as string | undefined;

    if (businessId) {
      const access = await requireBusinessAccess(req, res, businessId);
      if (!access) return;
    }

    if (productId) {
      let config = productVariationsStorage.getByProduct(productId);
      let resolvedBizId = config?.business_id || businessId;
      if (!config) {
        try {
          const { data: p } = await serverSupabase.from("products").select("business_id, description").eq("id", productId).maybeSingle();
          if (p?.business_id) resolvedBizId = resolvedBizId || p.business_id;
          if (p?.description && p.description.includes("[VARIATIONS_DATA:")) {
            const m = p.description.match(/\[VARIATIONS_DATA:\s*([^\]]+)\]/);
            if (m && m[1]) {
              const parsed = JSON.parse(decodeURIComponent(m[1].trim()));
              config = productVariationsStorage.saveConfig(parsed);
            }
          }
        } catch (_e) {
          /* ignore parse error */
        }
      }
      if (resolvedBizId) {
        const access = await requireBusinessAccess(req, res, resolvedBizId);
        if (!access) return;
      }
      return res.json({ success: true, config });
    }
    if (businessId) {
      const configs = productVariationsStorage.getByBusiness(businessId);
      try {
        const { data: prods } = await serverSupabase
          .from("products")
          .select("id, description")
          .eq("business_id", businessId)
          .like("description", "%[VARIATIONS_DATA:%");
        if (prods && prods.length > 0) {
          prods.forEach((p) => {
            if (!configs.some((c) => c.product_id === p.id) && p.description) {
              const m = p.description.match(/\[VARIATIONS_DATA:\s*([^\]]+)\]/);
              if (m && m[1]) {
                try {
                  const parsed = JSON.parse(decodeURIComponent(m[1].trim()));
                  productVariationsStorage.saveConfig(parsed);
                  configs.push(parsed);
                } catch (_pe) {
                  /* ignore item parse error */
                }
              }
            }
          });
        }
      } catch (_qe) {
        /* ignore query error */
      }
      return res.json({ success: true, configs });
    }
    return res.status(400).json({ success: false, error: "productId or businessId is required." });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/sync/product-variations", async (req: Request, res: Response) => {
  try {
    const config = req.body?.config || req.body;
    if (!config || !config.product_id || !config.business_id) {
      return res.status(400).json({ success: false, error: "Valid configuration with product_id and business_id is required." });
    }
    const access = await requireBusinessAccess(req, res, String(config.business_id), "inventory");
    if (!access) return;
    const saved = productVariationsStorage.saveConfig(config);
    return res.json({ success: true, config: saved });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/sync/product-variations/adjust-stock", async (req: Request, res: Response) => {
  try {
    const { productId, variantId, deltaQuantity, businessId } = req.body || {};
    if (!productId || !variantId || deltaQuantity === undefined) {
      return res.status(400).json({ success: false, error: "productId, variantId, and deltaQuantity are required." });
    }
    const existingConfig = productVariationsStorage.getByProduct(productId);
    const resolvedBizId = String(businessId || existingConfig?.business_id || "").trim();
    const access = await requireBusinessAccess(req, res, resolvedBizId, "cashier");
    if (!access) return;
    const updatedVariant = productVariationsStorage.adjustVariantStock(productId, variantId, Number(deltaQuantity));
    if (!updatedVariant) {
      return res.status(404).json({ success: false, error: "Variant or product not found." });
    }
    return res.json({ success: true, variant: updatedVariant });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.get("/api/sync/category-templates", (_req: Request, res: Response) => {
  try {
    return res.json({ success: true, templates: CATEGORY_TEMPLATES });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.get("/api/sync/category-templates/:industry", (req: Request, res: Response) => {
  try {
    const template = productVariationsStorage.getTemplateForIndustry(req.params.industry);
    return res.json({ success: true, template });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/ai/category-recommendations", async (req: Request, res: Response) => {
  try {
    const { industry, businessName, businessType } = req.body || {};
    const template = productVariationsStorage.getTemplateForIndustry(industry || businessType || "");

    const client = getGeminiClient();
    if (client) {
      try {
        const prompt = `You are a retail product configuration expert for GeFlow AI POS and Inventory.
Business Name: ${businessName || "Our Business"}
Category/Industry: ${industry || businessType || "Retail"}

Provide a clean JSON configuration with:
1. "recommended_product_type": "variable" | "simple" | "measured" | "addons" | "bundle"
2. "attributes": array of { "name": string, "values": string[], "inputType": "pills" | "dropdown" | "color" }
3. "pos_controls": array of strings (e.g. "Size Buttons", "Crust Selection", "Topping Add-ons", "Weight Scale Presets")
4. "uom_recommendation": string (e.g. "piece", "kg", "metre", "strip")
5. "guidance_summary": 2-3 sentence clear advice for this store owner.

Respond with strict JSON ONLY without markdown backticks.`;

        const response = await client.models.generateContent({
          model: "gemini-2.5-flash",
          contents: prompt,
        });

        const text = response.text || "";
        const cleanJson = text.replace(/```json/g, "").replace(/```/g, "").trim();
        const parsed = JSON.parse(cleanJson);
        return res.json({ success: true, recommendation: parsed });
      } catch (aiErr) {
        console.warn("AI recommendation fallback:", aiErr);
      }
    }

    // Deterministic fallback using comprehensive category templates
    return res.json({
      success: true,
      recommendation: {
        recommended_product_type: template.recommended_product_type,
        attributes: template.sample_attributes,
        pos_controls: template.pos_features,
        uom_recommendation: template.suggested_uom,
        guidance_summary: `Tailored configuration for ${template.display_name}. Products can be set up with ${template.sample_attributes.map((a) => a.name).join(" and ")} attributes with instant POS selection and stock tracking.`
      }
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Update Business Operational Settings with serverSupabase service role
app.post("/api/user/businesses/:id/settings", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { default_tax, currency, stock_alert_limit, business_name, business_address, extendedSettings } = req.body || {};
    if (!id) return res.status(400).json({ success: false, error: "business id is required" });
    const access = await requireBusinessAccess(req, res, id, "manager");
    if (!access) return;

    const updateFields: any = { updated_at: new Date().toISOString() };
    if (default_tax !== undefined) updateFields.default_tax = Number(default_tax) || 0;
    if (currency) {
      updateFields.currency = currency;
      updateFields.base_currency = currency;
    }
    if (stock_alert_limit !== undefined) updateFields.stock_alert_limit = Number(stock_alert_limit) || 10;
    if (business_name) updateFields.business_name = business_name.trim();
    if (business_address) updateFields.business_address = business_address.trim();

    try {
      await serverSupabase.from("businesses").update(updateFields).eq("id", id);
    } catch (e) {
      console.warn("Notice updating businesses row in PostgreSQL:", e);
    }

    if (extendedSettings) {
      try {
        businessDataSyncService.saveSettings(id, extendedSettings);
        businessExtendedStorage.saveSettings(id, extendedSettings).catch(() => {});
      } catch {
        /* ignore */
      }
    }

    return res.json({ success: true, updated: updateFields });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Returns & Refunds System Endpoints
app.get("/api/sync/returns", async (req: Request, res: Response) => {
  try {
    const businessId = req.query.businessId as string | undefined;
    if (!businessId) {
      return res.status(400).json({ success: false, error: "businessId is required." });
    }
    const access = await requireBusinessAccess(req, res, businessId, "cashier");
    if (!access) return;
    const returns = businessDataSyncService.getReturns(businessId);
    res.json({ success: true, returns });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/sync/return", async (req: Request, res: Response) => {
  try {
    const { businessId, returnRecord, items, userId } = req.body || {};
    if (!businessId || !returnRecord || !items || !Array.isArray(items)) {
      return res.status(400).json({ success: false, error: "businessId, returnRecord, and items are required." });
    }
    const access = await requireBusinessAccess(req, res, String(businessId), "cashier");
    if (!access) return;
    const result = await businessDataSyncService.recordReturn(businessId, {
      returnRecord,
      items,
      userId: userId || access.actor.userId,
    });
    if (!result.success) {
      const status =
        result.code === "SALE_VOIDED_REJECTED" || result.code === "OVER_RETURN_REJECTED" ? 409 : 400;
      return res.status(status).json(result);
    }
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/sync/sales/remove-from-return", async (req: Request, res: Response) => {
  try {
    const { businessId, saleId } = req.body || {};
    if (!businessId || !saleId) {
      return res.status(400).json({ success: false, error: "businessId and saleId are required." });
    }
    const access = await requireBusinessAccess(req, res, String(businessId), "manager");
    if (!access) return;
    const result = businessDataSyncService.dismissSaleFromReturn(businessId, saleId);
    try {
      const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(saleId);
      if (isUUID) {
        await serverSupabase.from("sales").update({ status: "refunded" }).eq("id", saleId).eq("business_id", businessId);
      } else {
        await serverSupabase
          .from("sales")
          .update({ status: "refunded" })
          .eq("business_id", businessId)
          .or(`id.eq.${saleId},invoice_no.eq.${saleId}`);
      }
    } catch {
      /* ignore sale status update error */
    }
    res.json({ success: true, removed: result });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Synchronize Business & POS Settings across terminals and employee sessions
app.get("/api/sync/settings", async (req: Request, res: Response) => {
  try {
    const businessId = (req.query.businessId as string) || "";
    if (!businessId) {
      return res.status(400).json({ success: false, error: "businessId query parameter is required." });
    }
    const access = await requireBusinessAccess(req, res, businessId);
    if (!access) return;
    const settings = businessDataSyncService.getSettings(businessId);
    res.json({ success: true, settings });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/sync/settings", async (req: Request, res: Response) => {
  try {
    const { businessId, settings } = req.body || {};
    if (!businessId) {
      return res.status(400).json({ success: false, error: "businessId is required." });
    }
    const access = await requireBusinessAccess(req, res, String(businessId), "manager");
    if (!access) return;
    const result = businessDataSyncService.saveSettings(businessId, settings || {});
    // Also mirror to businessExtendedStorage for persistent extended data
    businessExtendedStorage.saveSettings(businessId, settings || {}).catch(() => {});
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Dedicated Business Extended Settings endpoints (replaces non-existent businesses.extended_settings column)
app.get("/api/businesses/:id/extended-settings", async (req: Request, res: Response) => {
  try {
    const businessId = req.params.id || "";
    if (!businessId) {
      return res.status(400).json({ success: false, error: "businessId parameter is required." });
    }
    const access = await requireBusinessAccess(req, res, businessId);
    if (!access) return;
    const settings = businessExtendedStorage.getSettings(businessId);
    res.json({ success: true, settings });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/businesses/:id/extended-settings", async (req: Request, res: Response) => {
  try {
    const businessId = req.params.id || "";
    const { settings } = req.body || {};
    if (!businessId) {
      return res.status(400).json({ success: false, error: "businessId parameter is required." });
    }
    const access = await requireBusinessAccess(req, res, businessId, "manager");
    if (!access) return;
    const saved = await businessExtendedStorage.saveSettings(businessId, settings || {});
    // Mirror to businessDataSyncService as well
    businessDataSyncService.saveSettings(businessId, saved);
    res.json({ success: true, settings: saved });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Dedicated Business Payment Methods persistence (guarantees enabled/disabled states survive reloads)
app.get("/api/businesses/:id/payment-methods", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!id) return res.status(400).json({ success: false, error: "business id is required" });
    const access = await requireBusinessAccess(req, res, id);
    if (!access) return;

    // 1. Try PostgreSQL platform_settings
    try {
      const { data: row } = await serverSupabase
        .from("platform_settings")
        .select("alerts")
        .limit(1)
        .maybeSingle();

      if (row?.alerts && typeof row.alerts === "object") {
        const pmMap = (row.alerts as any).business_payment_methods;
        if (pmMap && Array.isArray(pmMap[id]) && pmMap[id].length > 0) {
          return res.json({ success: true, methods: pmMap[id] });
        }
      }
    } catch (e) {
      console.warn("Notice fetching payment methods from Supabase:", e);
    }

    // 2. Try disk backup file
    const filePath = path.join(process.cwd(), "data", `payment_methods_${id}.json`);
    if (fs.existsSync(filePath)) {
      try {
        const raw = fs.readFileSync(filePath, "utf-8");
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return res.json({ success: true, methods: parsed });
        }
      } catch {
        /* ignore */
      }
    }

    // 3. Try businessDataSyncService
    const syncData = businessDataSyncService.getSettings(id);
    if (syncData?.payment_methods && Array.isArray(syncData.payment_methods) && syncData.payment_methods.length > 0) {
      return res.json({ success: true, methods: syncData.payment_methods });
    }

    return res.json({ success: true, methods: null });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/businesses/:id/payment-methods", async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { methods } = req.body || {};
    if (!id || !Array.isArray(methods)) {
      return res.status(400).json({ success: false, error: "id and methods array are required" });
    }
    const access = await requireBusinessAccess(req, res, id, "manager");
    if (!access) return;

    // 1. Save disk backup
    try {
      const dir = path.join(process.cwd(), "data");
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `payment_methods_${id}.json`), JSON.stringify(methods, null, 2), "utf-8");
    } catch (e) {
      console.warn("Notice saving payment methods to file:", e);
    }

    // 2. Persist in PostgreSQL platform_settings alerts
    try {
      const { data: row } = await serverSupabase
        .from("platform_settings")
        .select("id, alerts")
        .limit(1)
        .maybeSingle();

      const existingAlerts = row?.alerts && typeof row.alerts === "object" ? { ...(row.alerts as any) } : {};
      if (!existingAlerts.business_payment_methods) {
        existingAlerts.business_payment_methods = {};
      }
      existingAlerts.business_payment_methods[id] = methods;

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
    } catch (e) {
      console.warn("Notice saving payment methods to Supabase:", e);
    }

    // 3. Mirror in sync service and extended storage
    try {
      businessDataSyncService.saveSettings(id, { payment_methods: methods });
      businessExtendedStorage.saveSettings(id, { pos: { paymentMethods: methods } as any }).catch(() => {});
    } catch {
      /* ignore */
    }

    return res.json({ success: true, methods });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});


// ==========================================
// Platform General Settings
// Social Links, Footer Copyright, & About Members
// ==========================================
app.get("/api/settings/general", async (req: Request, res: Response) => {
  try {
    const { data: row } = await serverSupabase
      .from("platform_settings")
      .select("id, alerts")
      .limit(1)
      .maybeSingle();

    const fallback = await settingsService.getAllSettings();
    let settings = row?.alerts?.general_settings ? { ...row.alerts.general_settings } : null;

    if (!settings) {
      settings = fallback;
    } else {
      if (!settings.footer_copyright && row?.alerts?.footer_copyright) {
        settings.footer_copyright = row.alerts.footer_copyright;
      }
      if (!settings.social_links && row?.alerts?.social_links) {
        settings.social_links = row.alerts.social_links;
      }
      if (!settings.parent_company && row?.alerts?.parent_company) {
        settings.parent_company = row.alerts.parent_company;
      }
    }

    res.json({ success: true, settings });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/settings/general", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const updated = await settingsService.updateAllSettings(req.body || {});
    res.json({ success: true, settings: updated });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/settings/general/social-links", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { links } = req.body || {};
    if (!Array.isArray(links)) {
      return res.status(400).json({ success: false, error: "links must be an array" });
    }
    const updated = await settingsService.updateSocialLinks(links);
    res.json({ success: true, settings: updated });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/settings/general/footer-copyright", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { copyright } = req.body || {};
    if (!copyright || typeof copyright.text !== "string") {
      return res.status(400).json({ success: false, error: "valid copyright object is required" });
    }
    const updated = await settingsService.updateFooterCopyright(copyright);
    res.json({ success: true, settings: updated });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/settings/general/about-members", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { members } = req.body || {};
    if (!Array.isArray(members)) {
      return res.status(400).json({ success: false, error: "members must be an array" });
    }
    const updated = await settingsService.updateAboutMembers(members);
    res.json({ success: true, settings: updated });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Platform Cache Purge & Refresh
app.post("/api/settings/cache/clear", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const hardReset = req.body?.hardReset !== false;
    const purgeInfo = await settingsService.purgeCache(hardReset);
    res.json({ 
      success: true, 
      message: "Platform cache memory refreshed, local disk cache deleted, and re-synchronized directly with database.",
      purgedFiles: purgeInfo.purgedFiles,
      timestamp: purgeInfo.timestamp,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Member Photo Device Upload API (Authenticated Admin + Strict MIME/Signature/Size Validation)
app.post("/api/upload/member-photo", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const user = (req as any).adminUser || await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Authentication required to upload files." });
    }
    if (!user.isPlatformAdmin) {
      return res.status(403).json({ success: false, error: "Administrator privileges required for member photo uploads." });
    }

    const { image, name, memberId } = req.body || {};
    if (!image || typeof image !== "string") {
      return res.status(400).json({ success: false, error: "Image data string is required" });
    }

    const allowedHeaderMatch = image.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,/i);
    if (!allowedHeaderMatch) {
      return res.status(400).json({
        success: false,
        error: "Unsupported file type. Only PNG, JPEG, and WEBP base64 images are allowed.",
      });
    }

    const mimeDeclared = allowedHeaderMatch[1].toLowerCase();
    const base64Data = image.slice(allowedHeaderMatch[0].length);
    const buffer = Buffer.from(base64Data, "base64");

    const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
    if (buffer.length === 0 || buffer.length > MAX_UPLOAD_BYTES) {
      return res.status(413).json({
        success: false,
        error: "Uploaded file exceeds 5MB limit or is empty.",
      });
    }

    // Validate binary magic bytes to prevent spoofed SVG/HTML/script payloads
    const isPng = buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
    const isJpeg = buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    const isWebp =
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP";

    let ext = "jpg";
    if (mimeDeclared === "image/png" && isPng) {
      ext = "png";
    } else if (mimeDeclared === "image/webp" && isWebp) {
      ext = "webp";
    } else if ((mimeDeclared === "image/jpeg" || mimeDeclared === "image/jpg") && isJpeg) {
      ext = "jpg";
    } else {
      return res.status(400).json({
        success: false,
        error: "Image file signature does not match declared MIME type.",
      });
    }

    const safeId = (memberId || name || `mem_${Date.now()}`).toString().replace(/[^a-zA-Z0-9_-]/g, "_").toLowerCase();
    const fileName = `member_${safeId}_${Date.now()}.${ext}`;
    const filePath = path.join(membersUploadDir, fileName);

    fs.writeFileSync(filePath, buffer);

    const publicUrl = `/uploads/members/${fileName}`;

    // Upload buffer to Supabase Storage bucket 'about_members'
    let supabaseStorageUrl = "";
    try {
      const mimeType = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
      const { error: storageErr } = await serverSupabase.storage
        .from("about_members")
        .upload(fileName, buffer, {
          contentType: mimeType,
          upsert: true,
        });

      if (!storageErr) {
        const { data: pubData } = serverSupabase.storage
          .from("about_members")
          .getPublicUrl(fileName);
        supabaseStorageUrl = pubData?.publicUrl || "";
      } else {
        console.warn("Notice: Supabase storage upload warning:", storageErr.message);
      }
    } catch (sErr) {
      console.warn("Supabase storage error:", sErr);
    }

    const finalUrl = supabaseStorageUrl || publicUrl;

    res.json({
      success: true,
      url: finalUrl,
      supabaseStorageUrl,
      localUrl: publicUrl,
      fileName,
      size: buffer.length,
    });
  } catch (err: any) {
    console.error("Member photo upload error:", err);
    res.status(500).json({ success: false, error: err.message || "Failed to upload image" });
  }
});

// Strip oversized or inline data: base64 avatar_url from auth.users.user_metadata
// so Supabase JWTs stay compact (<2KB) and never fail with HTTP 400 Header Too Large.
async function sanitizeOversizedUserMetadataAvatar(userObj: any): Promise<boolean> {
  try {
    if (!userObj?.id || !userObj?.user_metadata) return false;
    const rawAvatar = String(userObj.user_metadata.avatar_url || "").trim();
    if (!rawAvatar) return false;
    const isDataUri = rawAvatar.startsWith("data:image/");
    const isTooLong = rawAvatar.length > 2048;
    if (!isDataUri && !isTooLong) return false;

    const safeUserId = String(userObj.id).replace(/[^a-zA-Z0-9_-]/g, "");
    let nextAvatarUrl = "";
    const match = rawAvatar.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/i);
    if (match && safeUserId) {
      const ext = match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase();
      const buf = Buffer.from(match[2], "base64");
      if (buf.length > 0 && buf.length <= 5 * 1024 * 1024) {
        const fileName = `${safeUserId}.${ext}`;
        fs.writeFileSync(path.join(avatarsUploadDir, fileName), buf);
        nextAvatarUrl = `/uploads/avatars/${fileName}`;
      }
    }

    const updatedMeta: Record<string, any> = { ...userObj.user_metadata };
    if (nextAvatarUrl) {
      updatedMeta.avatar_url = nextAvatarUrl;
    } else {
      delete updatedMeta.avatar_url;
    }
    await serverSupabase.auth.admin.updateUserById(userObj.id, {
      user_metadata: updatedMeta,
    });
    return true;
  } catch (err) {
    console.warn("Notice sanitizing oversized user metadata avatar:", err);
    return false;
  }
}

// ==========================================
// UNIFIED AUTHENTICATION ENDPOINTS
// ==========================================

// Register account with password strength enforcement and duplicate-account protection
app.post("/api/auth/register", async (req: Request, res: Response) => {
  try {
    const { email, password, fullName, plan } = req.body || {};
    if (!email || typeof email !== "string" || !email.includes("@")) {
      return res.status(400).json({ success: false, error: "Valid email address is required" });
    }
    const pwCheck = passwordSecurityService.validatePasswordStrength(typeof password === "string" ? password : "");
    if (!pwCheck.valid) {
      return res.status(400).json({ success: false, error: pwCheck.error || "Password does not meet security requirements." });
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanName = (fullName || cleanEmail.split("@")[0] || "User").trim();
    const isAdminEmail = cleanEmail === "gepardwebs@gmail.com";
    let targetPlan = isAdminEmail ? "lifetime" : (plan ? String(plan).toLowerCase() : null);

    // 1. Check if user already exists in primary service project
    let targetUserId: string | null = null;
    try {
      const { data: userList } = await serverSupabase.auth.admin.listUsers();
      const existing = userList?.users?.find((u) => u.email?.toLowerCase() === cleanEmail);
      if (existing) {
        // Verify password matches existing account if already confirmed — NEVER silently overwrite another user's password!
        if (existing.email_confirmed_at) {
          const verifyExisting = await serverSupabase.auth.signInWithPassword({ email: cleanEmail, password });
          if (verifyExisting.error || !verifyExisting.data?.session) {
            return res.status(409).json({
              success: false,
              error: "An account with this email already exists. Please log in with your password.",
            });
          }
        }
        targetUserId = existing.id;
        if (!targetPlan) {
          const [prof, sub] = await Promise.all([
            serverSupabase.from("profiles").select("plan").eq("user_id", existing.id).maybeSingle(),
            serverSupabase.from("subscriptions").select("tier").eq("owner_user_id", existing.id).order("created_at", { ascending: false }).limit(1).maybeSingle()
          ]);
          targetPlan = sub.data?.tier || prof.data?.plan || (existing.user_metadata?.plan as string) || "free";
        }

        await sanitizeOversizedUserMetadataAvatar(existing);
        const { cleaned: cleanMeta } = passwordSecurityService.sanitizeUserMetadataObject(existing.user_metadata || {});
        if (typeof cleanMeta.avatar_url === "string" && (cleanMeta.avatar_url.startsWith("data:") || cleanMeta.avatar_url.length > 2048)) {
          delete cleanMeta.avatar_url;
        }

        await serverSupabase.auth.admin.updateUserById(existing.id, {
          email_confirm: true,
          user_metadata: { ...cleanMeta, full_name: cleanName, plan: targetPlan },
        });
      }
    } catch (findErr) {
      console.warn("Notice checking existing user on serverSupabase:", findErr);
    }

    if (!targetPlan) targetPlan = "free";

    // 2. If not found, create new auto-confirmed user
    if (!targetUserId) {
      const { data: createData, error: createErr } = await serverSupabase.auth.admin.createUser({
        email: cleanEmail,
        password,
        email_confirm: true,
        user_metadata: { full_name: cleanName, plan: targetPlan },
      });

      if (createErr) {
        return res.status(400).json({ success: false, error: createErr.message });
      }
      targetUserId = createData.user?.id || null;
    }

    if (!targetUserId) {
      return res.status(500).json({ success: false, error: "Failed to establish user account" });
    }

    // 3. Upsert user profile and roles to database instances
    const profileRow = {
      user_id: targetUserId,
      id: targetUserId,
      email: cleanEmail,
      full_name: cleanName,
      plan: targetPlan,
      status: "active",
      last_active: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    await Promise.allSettled([
      serverSupabase.from("profiles").upsert(profileRow, { onConflict: "user_id" }),
      bgSupabase.from("profiles").upsert(profileRow, { onConflict: "user_id" }),
    ]);

    if (isAdminEmail) {
      await Promise.allSettled([
        serverSupabase.from("user_roles").upsert({ user_id: targetUserId, role: "admin" }, { onConflict: "user_id" }),
        serverSupabase.from("subscriptions").upsert({
          owner_user_id: targetUserId,
          tier: "lifetime",
          cycle: "lifetime",
          status: "active",
          amount: 0,
          updated_at: new Date().toISOString()
        }, { onConflict: "owner_user_id" })
      ]);
    }

    // Also attempt registering on secondary project if not already present
    bgSupabase.auth.signUp({
      email: cleanEmail,
      password,
      options: { data: { full_name: cleanName, plan: targetPlan } },
    }).catch(() => {});

    // 4. Authenticate and retrieve live session
    const { data: loginData, error: loginErr } = await serverSupabase.auth.signInWithPassword({
      email: cleanEmail,
      password,
    });

    if (loginErr || !loginData.session) {
      recordSystemActivity({
        type: "user_signup",
        title: `New User: ${cleanName}`,
        description: `${cleanEmail} registered an account (${targetPlan} plan)`,
        userId: targetUserId,
      });
      return res.json({
        success: true,
        message: "Account registered successfully. Please log in.",
        userId: targetUserId,
      });
    }

    recordSystemActivity({
      type: "user_signup",
      title: `New User: ${cleanName}`,
      description: `${cleanEmail} registered an account (${targetPlan} plan)`,
      userId: targetUserId,
    });

    const sanitizedUser = loginData.user
      ? { ...loginData.user, user_metadata: passwordSecurityService.sanitizeUserMetadataObject(loginData.user.user_metadata).cleaned }
      : loginData.user;

    return res.json({
      success: true,
      session: loginData.session,
      user: sanitizedUser,
      message: "Account created successfully",
    });
  } catch (err: any) {
    console.error("Auth register error:", err);
    res.status(500).json({ success: false, error: err.message || "Internal registration error" });
  }
});

// Unified Login supporting both Supabase projects (strict credential check, no password overwrite)
app.post("/api/auth/login", async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ success: false, error: "Email and password are required" });
    }

    const cleanEmail = email.trim().toLowerCase();

    // 1. Verify credentials directly on primary project (never reset/overwrite password on invalid credentials)
    let srvRes = await serverSupabase.auth.signInWithPassword({
      email: cleanEmail,
      password,
    });

    if (!srvRes.error && srvRes.data?.session) {
      if (srvRes.data.user) {
        const avatarCleaned = await sanitizeOversizedUserMetadataAvatar(srvRes.data.user);
        const metaScrubbed = await passwordSecurityService.scrubLegacyPasswordData(srvRes.data.user.id, cleanEmail);
        if (avatarCleaned || metaScrubbed) {
          const refreshed = await serverSupabase.auth.signInWithPassword({
            email: cleanEmail,
            password,
          });
          if (!refreshed.error && refreshed.data?.session) {
            srvRes = refreshed;
          }
        }
      }
      recordSystemActivity({
        type: "user_login",
        title: `User Login: ${srvRes.data.user.email?.split("@")[0] || "User"}`,
        description: `${cleanEmail} signed into workspace`,
        userId: srvRes.data.user.id,
      });
      const sanitizedUser = srvRes.data.user
        ? { ...srvRes.data.user, user_metadata: passwordSecurityService.sanitizeUserMetadataObject(srvRes.data.user.user_metadata).cleaned }
        : srvRes.data.user;
      return res.json({
        success: true,
        session: srvRes.data.session,
        user: sanitizedUser,
      });
    }

    // 2. If primary credentials failed, check secondary project only if the user hasn't explicitly changed password on primary
    const bgRes = await bgSupabase.auth.signInWithPassword({
      email: cleanEmail,
      password,
    });

    if (!bgRes.error && bgRes.data?.session && !passwordSecurityService.isPasswordChangedRecently?.(bgRes.data.user?.id)) {
      recordSystemActivity({
        type: "user_login",
        title: `User Login: ${bgRes.data.user.email?.split("@")[0] || "User"}`,
        description: `${cleanEmail} signed into workspace`,
        userId: bgRes.data.user.id,
      });
      const sanitizedUser = bgRes.data.user
        ? { ...bgRes.data.user, user_metadata: passwordSecurityService.sanitizeUserMetadataObject(bgRes.data.user.user_metadata).cleaned }
        : bgRes.data.user;
      return res.json({
        success: true,
        session: bgRes.data.session,
        user: sanitizedUser,
      });
    }

    // 3. Check whether account exists to distinguish unregistered vs invalid credentials cleanly
    try {
      const { data: userList } = await serverSupabase.auth.admin.listUsers({ perPage: 1000 });
      const matched = userList?.users?.find((u) => u.email?.toLowerCase() === cleanEmail);
      if (!matched) {
        return res.status(404).json({
          success: false,
          notRegistered: true,
          error: "This email is not registered. Please sign up to create your account.",
        });
      }
    } catch {
      /* ignore lookup error */
    }

    return res.status(401).json({
      success: false,
      error: "Invalid email or password. Please verify your current credentials.",
    });
  } catch (err: any) {
    console.error("Auth login error:", err);
    res.status(500).json({ success: false, error: err.message || "Internal authentication error" });
  }
});

// Verify current session
app.get("/api/auth/me", async (req: Request, res: Response) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Not authenticated" });
    }
    const sanitizedUser = {
      ...user,
      user_metadata: passwordSecurityService.sanitizeUserMetadataObject(user.user_metadata).cleaned,
    };
    res.json({ success: true, user: sanitizedUser });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Authenticated Password Change (verifies old password, updates Auth, scrubs legacy password data, revokes prior sessions)
app.post("/api/auth/change-password", async (req: Request, res: Response) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.email) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || typeof currentPassword !== "string") {
      return res.status(400).json({ success: false, error: "Current password is required." });
    }

    const strength = passwordSecurityService.validatePasswordStrength(typeof newPassword === "string" ? newPassword : "");
    if (!strength.valid) {
      return res.status(400).json({ success: false, error: strength.error || "New password is too weak." });
    }
    if (currentPassword === newPassword) {
      return res.status(400).json({ success: false, error: "New password must differ from current password." });
    }

    const cleanEmail = user.email.trim().toLowerCase();
    const verifyRes = await serverSupabase.auth.signInWithPassword({
      email: cleanEmail,
      password: currentPassword,
    });
    if (verifyRes.error || !verifyRes.data?.session) {
      return res.status(401).json({ success: false, error: "Current password is incorrect." });
    }

    const { error: updErr } = await serverSupabase.auth.admin.updateUserById(user.id, {
      password: newPassword,
      email_confirm: true,
    });
    if (updErr) {
      return res.status(500).json({ success: false, error: updErr.message || "Failed to update password." });
    }

    // Revoke global sessions on Supabase & secondary project sync
    try {
      await (serverSupabase.auth.admin as any).signOut?.(user.id, "global");
    } catch {
      /* best effort */
    }
    try {
      await bgSupabase.auth.signInWithPassword({ email: cleanEmail, password: currentPassword }).then(async (r) => {
        if (r.data?.session?.access_token) {
          await bgSupabase.auth.updateUser({ password: newPassword });
        }
      });
    } catch {
      /* ignore secondary project if not registered there */
    }

    await passwordSecurityService.scrubLegacyPasswordData(user.id, cleanEmail);

    const freshLogin = await serverSupabase.auth.signInWithPassword({
      email: cleanEmail,
      password: newPassword,
    });
    const newIatSec = freshLogin.data?.session?.access_token
      ? passwordSecurityService.extractTokenIatSec(freshLogin.data.session.access_token) || undefined
      : undefined;

    await passwordSecurityService.recordPasswordChange({
      userId: user.id,
      email: cleanEmail,
      newTokenIatSec: newIatSec,
    });

    return res.json({
      success: true,
      message: "Password updated and all previous sessions revoked.",
      session: freshLogin.data?.session || null,
      user: freshLogin.data?.user
        ? { ...freshLogin.data.user, user_metadata: passwordSecurityService.sanitizeUserMetadataObject(freshLogin.data.user.user_metadata).cleaned }
        : null,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to change password." });
  }
});

// Revoke all active tokens/sessions across all devices for authenticated user
app.post("/api/auth/logout-all", async (req: Request, res: Response) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    await passwordSecurityService.recordPasswordChange({
      userId: user.id,
      email: user.email || undefined,
    });
    try {
      await (serverSupabase.auth.admin as any).signOut?.(user.id, "global");
    } catch {
      /* best effort */
    }
    return res.json({ success: true, message: "All active sessions have been signed out." });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to sign out all sessions." });
  }
});

// Cleanup legacy password metadata and revoke prior tokens after recovery password reset
app.post("/api/auth/password-changed-cleanup", async (req: Request, res: Response) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    await Promise.allSettled([
      passwordSecurityService.scrubLegacyPasswordData(user.id, user.email || undefined),
      passwordSecurityService.recordPasswordChange({
        userId: user.id,
        email: user.email || undefined,
      }),
    ]);
    try {
      await (serverSupabase.auth.admin as any).signOut?.(user.id, "global");
    } catch {
      /* best effort */
    }
    return res.json({ success: true, message: "Password security cleanup completed." });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to clean up password metadata." });
  }
});

// Authenticated User Profile Avatar Upload & Removal (writes disk asset instead of bloating JWT user_metadata)
app.post("/api/user/profile/avatar", async (req: Request, res: Response) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const dataUrl = String(req.body?.dataUrl || "").trim();
    const match = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/i);
    if (!match) {
      return res.status(400).json({ success: false, error: "Please provide a valid PNG, JPG, or WebP image." });
    }

    const ext = match[1].toLowerCase() === "jpeg" ? "jpg" : match[1].toLowerCase();
    const buf = Buffer.from(match[2], "base64");
    if (buf.length === 0 || buf.length > 5 * 1024 * 1024) {
      return res.status(400).json({ success: false, error: "Avatar image must be between 1 byte and 5 MB." });
    }

    const safeUserId = String(user.id).replace(/[^a-zA-Z0-9_-]/g, "");
    if (!safeUserId) {
      return res.status(400).json({ success: false, error: "Invalid user identifier." });
    }

    const fileName = `${safeUserId}.${ext}`;
    fs.writeFileSync(path.join(avatarsUploadDir, fileName), buf);
    const avatarUrl = `/uploads/avatars/${fileName}?t=${Date.now()}`;

    try {
      const nextMeta: Record<string, any> = { ...(user.user_metadata || {}), avatar_url: `/uploads/avatars/${fileName}` };
      await serverSupabase.auth.admin.updateUserById(user.id, { user_metadata: nextMeta });
    } catch (metaErr) {
      console.warn("Notice updating avatar_url in user_metadata:", metaErr);
    }

    return res.json({ success: true, avatarUrl });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to upload avatar." });
  }
});

app.delete("/api/user/profile/avatar", async (req: Request, res: Response) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const safeUserId = String(user.id).replace(/[^a-zA-Z0-9_-]/g, "");
    for (const ext of ["png", "jpg", "webp", "gif"]) {
      const filePath = path.join(avatarsUploadDir, `${safeUserId}.${ext}`);
      if (fs.existsSync(filePath)) {
        try {
          fs.unlinkSync(filePath);
        } catch {
          /* ignore */
        }
      }
    }

    try {
      const nextMeta: Record<string, any> = { ...(user.user_metadata || {}) };
      delete nextMeta.avatar_url;
      await serverSupabase.auth.admin.updateUserById(user.id, { user_metadata: nextMeta });
    } catch {
      /* ignore */
    }

    return res.json({ success: true });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to remove avatar." });
  }
});

// Helper to authenticate user from Bearer token
async function getAuthenticatedUser(req: Request) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.substring(7).trim();
  if (!token) return null;
  try {
    return await verifyUserToken(token);
  } catch {
    return null;
  }
}

// User businesses query (queries both databases safely to bypass RLS recursion)
app.get("/api/user/businesses", async (req: Request, res: Response) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    // 1. Fetch owned businesses from both Supabase projects
    const [bgOwnedRes, srvOwnedRes] = await Promise.all([
      bgSupabase
        .from("businesses")
        .select("id, business_name, business_address, status, currency, base_currency, default_tax, stock_alert_limit, category_id, owner_user_id, listed_products, created_at")
        .eq("owner_user_id", user.id)
        .order("created_at", { ascending: true }),
      serverSupabase
        .from("businesses")
        .select("id, business_name, business_address, status, currency, base_currency, default_tax, stock_alert_limit, category_id, owner_user_id, listed_products, created_at")
        .eq("owner_user_id", user.id)
        .order("created_at", { ascending: true }),
    ]);

    const ownedMap = new Map<string, any>();
    (bgOwnedRes.data || []).forEach((b: any) => ownedMap.set(b.id, b));
    (srvOwnedRes.data || []).forEach((b: any) => ownedMap.set(b.id, b));

    const ownedList = Array.from(ownedMap.values());

    // 2. Fetch staff memberships
    const staffData: any[] = [];
    try {
      const { data: memberRows } = await serverSupabase
        .from("business_members")
        .select("business_id, role, status")
        .eq("user_id", user.id)
        .eq("status", "active");
      if (memberRows && memberRows.length > 0) staffData.push(...memberRows);
    } catch {
      /* ignore */
    }

    try {
      const { data: staffRows } = await serverSupabase
        .from("business_staff")
        .select("business_id, role, status")
        .eq("user_id", user.id)
        .eq("status", "active");
      if (staffRows && staffRows.length > 0) staffData.push(...staffRows);
    } catch {
      /* ignore */
    }

    const staffBizIds = Array.from(new Set(staffData.map((s) => s.business_id)));
    let staffBizs: any[] = [];
    if (staffBizIds.length > 0) {
      const [bgStaffRes, srvStaffRes] = await Promise.all([
        bgSupabase
          .from("businesses")
          .select("id, business_name, business_address, status, currency, base_currency, default_tax, stock_alert_limit, category_id, owner_user_id, listed_products, created_at")
          .in("id", staffBizIds),
        serverSupabase
          .from("businesses")
          .select("id, business_name, business_address, status, currency, base_currency, default_tax, stock_alert_limit, category_id, owner_user_id, listed_products, created_at")
          .in("id", staffBizIds),
      ]);

      const staffMap = new Map<string, any>();
      (bgStaffRes.data || []).forEach((b: any) => staffMap.set(b.id, b));
      (srvStaffRes.data || []).forEach((b: any) => staffMap.set(b.id, b));

      staffBizs = Array.from(staffMap.values()).map((b) => {
        const sRow = staffData.find((s) => s.business_id === b.id);
        return {
          ...b,
          staff_role: sRow?.role || "cashier",
        };
      });
    }

    // 3. User businesses list is returned as-is (no fake/demo businesses auto-provisioned)

    // 5. Authoritative plan calculation via lifecycle engine (blocks expired subscriptions & stale profile/metadata leaks)
    let userPlan = "free";
    let rawPlan = "free";
    let paidTier: string | null = null;
    let fullName = (user.user_metadata?.full_name as string) || null;
    const isAdmin = user.email?.toLowerCase() === "gepardwebs@gmail.com";

    if (isAdmin) {
      userPlan = "lifetime";
      rawPlan = "premium_lifetime";
      paidTier = "premium";
    } else {
      try {
        const [profRes, bgProfRes, lifecycleEval] = await Promise.all([
          serverSupabase.from("profiles").select("full_name").eq("user_id", user.id).maybeSingle(),
          bgSupabase.from("profiles").select("full_name").eq("user_id", user.id).maybeSingle(),
          evaluateUserSubscriptionLifecycle(user.id, { email: user.email, processTransitions: true }),
        ]);
        if (profRes.data?.full_name || bgProfRes.data?.full_name) {
          fullName = profRes.data?.full_name || bgProfRes.data?.full_name;
        }
        userPlan = lifecycleEval.effectivePlan;
        rawPlan = lifecycleEval.rawPlan;
        paidTier = lifecycleEval.record.paidTier || null;
      } catch {
        userPlan = "free";
        rawPlan = "free";
      }
    }

    res.json({
      success: true,
      owned: ownedList,
      staff: staffBizs,
      plan: userPlan,
      rawPlan,
      paidTier,
      user: {
        id: user.id,
        email: user.email,
        full_name: fullName,
        isAdmin,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Dedicated User Plan Endpoint (Authoritative lifecycle-evaluated plan — never leaks expired/stale profiles.plan)
app.get("/api/user/plan", async (req: Request, res: Response) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    let fullName = (user.user_metadata?.full_name as string) || null;
    const isAdmin = user.email?.toLowerCase() === "gepardwebs@gmail.com";

    try {
      const [profRes, bgProfRes] = await Promise.all([
        serverSupabase.from("profiles").select("full_name").eq("user_id", user.id).maybeSingle(),
        bgSupabase.from("profiles").select("full_name").eq("user_id", user.id).maybeSingle(),
      ]);
      if (profRes.data?.full_name || bgProfRes.data?.full_name) {
        fullName = profRes.data?.full_name || bgProfRes.data?.full_name;
      }
    } catch {
      /* ignore profile name lookup failure */
    }

    const lifecycleEval = await evaluateUserSubscriptionLifecycle(user.id, {
      email: user.email,
      processTransitions: true,
    });

    return res.json({
      success: true,
      planId: lifecycleEval.effectivePlan,
      rawPlan: lifecycleEval.rawPlan,
      paidTier: lifecycleEval.record.paidTier || null,
      planCycle: lifecycleEval.cycle,
      status: lifecycleEval.record.status,
      expiryDate: lifecycleEval.record.expiryDate,
      nextRenewalDate: lifecycleEval.record.nextRenewalDate,
      cancelAtPeriodEnd: lifecycleEval.record.cancelAtPeriodEnd,
      autoRenew: lifecycleEval.record.autoRenew,
      isExpired: lifecycleEval.isExpired,
      previousPaidPlan: lifecycleEval.record.previousPaidPlan,
      previousPaidCycle: lifecycleEval.record.previousPaidCycle,
      previousExpiryDate: lifecycleEval.record.previousExpiryDate,
      fullName,
      email: user.email,
      userId: user.id,
      isAdmin: isAdmin || lifecycleEval.isAdmin,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Authenticated User Invoices Endpoint (scoped strictly to authenticated caller's invoices)
app.get("/api/user/invoices", async (req: Request, res: Response) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const userEmail = String(user.email || "").trim().toLowerCase();
    const { data, error } = await serverSupabase
      .from("invoices")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);

    if (error) {
      return res.status(500).json({ success: false, error: error.message });
    }

    const scoped = (data || []).filter((inv: any) => {
      const invEmail = String(inv.billing_email || "").trim().toLowerCase();
      return inv.owner_user_id === user.id || (userEmail && invEmail === userEmail);
    });

    return res.json({ success: true, invoices: scoped });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to load user invoices." });
  }
});

// Authenticated User Purchases Endpoints (scoped strictly to authorized business)
app.get("/api/user/purchases", async (req: Request, res: Response) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const businessId = String(req.query.businessId || "").trim();
    if (!businessId) {
      return res.status(400).json({ success: false, error: "businessId query parameter is required" });
    }

    const isAdmin = user.email?.toLowerCase() === "gepardwebs@gmail.com";
    const orgAuth = await organizationAuthService.authorizeOrganizationAccess({
      userId: user.id,
      businessId,
      isPlatformAdmin: isAdmin,
    });
    if (!orgAuth.allowed) {
      return res.status(403).json({ success: false, error: orgAuth.reason || "Unauthorized access to purchases." });
    }

    const [purRes, prodRes] = await Promise.all([
      serverSupabase
        .from("purchases")
        .select("*")
        .eq("business_id", businessId)
        .order("created_at", { ascending: false }),
      serverSupabase
        .from("products")
        .select("id, name, description, stock_units, purchase_cost, retail_price, uom, units_per_uom, base_unit, status")
        .eq("business_id", businessId)
        .eq("status", "active")
        .order("name"),
    ]);

    const purchases = purRes.data || [];
    const products = prodRes.data || [];
    const purIds = purchases.map((p: any) => p.id).filter(Boolean).slice(0, 500);
    let purchaseItems: any[] = [];
    if (purIds.length > 0) {
      const { data: piData } = await serverSupabase.from("purchase_items").select("*").in("purchase_id", purIds);
      purchaseItems = piData || [];
    }

    businessDataSyncService.syncBatch(businessId, {
      purchases,
      purchase_items: purchaseItems,
      products,
      skipSupabasePush: true,
    });

    return res.json({ success: true, purchases, purchase_items: purchaseItems, products });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to load purchases." });
  }
});

app.post("/api/user/purchases/save", async (req: Request, res: Response) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { businessId, supplier_name, invoice_ref, entry_date, total, items } = req.body || {};
    if (!businessId || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: "businessId and purchase items are required." });
    }

    const isAdmin = user.email?.toLowerCase() === "gepardwebs@gmail.com";
    const orgAuth = await organizationAuthService.authorizeOrganizationAccess({
      userId: user.id,
      businessId: String(businessId),
      isPlatformAdmin: isAdmin,
    });
    if (!orgAuth.allowed) {
      return res.status(403).json({ success: false, error: orgAuth.reason || "Unauthorized to record purchase." });
    }

    const { data: purchase, error: perr } = await serverSupabase
      .from("purchases")
      .insert({
        business_id: businessId,
        owner_user_id: user.id,
        supplier_name: String(supplier_name || "General Supplier").trim(),
        invoice_ref: invoice_ref ? String(invoice_ref).trim() : null,
        entry_date: entry_date ? String(entry_date) : new Date().toISOString().slice(0, 10),
        total: +(Number(total) || 0).toFixed(2),
        status: "completed",
      })
      .select("*")
      .single();

    if (perr || !purchase) {
      return res.status(500).json({ success: false, error: perr?.message || "Failed to record purchase." });
    }

    const insertedItems: any[] = [];
    for (const item of items) {
      const productId = item.product_id;
      const integerQty = Math.max(1, Math.round(Number(item.quantity) || 1));
      const baseUnitsAdded = Math.max(0, Math.round(Number(item.base_units_added ?? integerQty) || 0));
      const purchasePrice = Number(item.purchase_price) || 0;
      const salePrice = Number(item.sale_price) || 0;
      const sanitizedExpiry = item.expiry_date && String(item.expiry_date).trim() ? String(item.expiry_date).trim() : null;
      const batchNumber = item.batch_number && String(item.batch_number).trim() ? String(item.batch_number).trim() : null;

      const { data: pItem } = await serverSupabase
        .from("purchase_items")
        .insert({
          purchase_id: purchase.id,
          owner_user_id: user.id,
          product_id: productId,
          product_name: String(item.product_name || "Product"),
          quantity: integerQty,
          purchase_price: purchasePrice,
          sale_price: salePrice,
          batch_number: batchNumber,
          expiry_date: sanitizedExpiry,
        })
        .select("*")
        .maybeSingle();

      if (pItem) insertedItems.push(pItem);

      if (productId) {
        const { data: curProd } = await serverSupabase
          .from("products")
          .select("*")
          .eq("id", productId)
          .eq("business_id", businessId)
          .maybeSingle();

        const nextStock = Number(item.next_stock_units ?? (Number(curProd?.stock_units || 0) + baseUnitsAdded));
        const prodUpdate: any = {
          stock_units: nextStock,
          purchase_cost: purchasePrice,
          updated_at: new Date().toISOString(),
        };
        if (salePrice > 0) prodUpdate.retail_price = salePrice;
        if (batchNumber) prodUpdate.batch_number = batchNumber;
        if (sanitizedExpiry) prodUpdate.expiry_date = sanitizedExpiry;
        if (item.updated_description) prodUpdate.description = item.updated_description;

        const { data: updatedProd } = await serverSupabase
          .from("products")
          .update(prodUpdate)
          .eq("id", productId)
          .eq("business_id", businessId)
          .select("*")
          .maybeSingle();

        if (updatedProd) {
          businessDataSyncService.saveProduct(businessId, updatedProd, user.id);
        }

        await serverSupabase.from("stock_movements").insert({
          business_id: businessId,
          owner_user_id: user.id,
          product_id: productId,
          quantity: baseUnitsAdded,
          type: "in",
          reason: "purchase intake",
          note: String(item.movement_note || `PO: PUR-${purchase.id.slice(0, 8)}`),
          reference_id: purchase.id,
          reference_type: "purchase_intake",
          created_by: user.id,
        });
      }
    }

    businessDataSyncService.syncBatch(businessId, {
      purchases: [purchase],
      purchase_items: insertedItems,
      skipSupabasePush: true,
    });

    return res.json({ success: true, purchase, items: insertedItems });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to save purchase." });
  }
});

app.delete("/api/user/purchases/:id", async (req: Request, res: Response) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { id } = req.params;
    const { data: purchase } = await serverSupabase
      .from("purchases")
      .select("id, business_id, owner_user_id")
      .eq("id", id)
      .maybeSingle();

    if (!purchase) {
      return res.status(404).json({ success: false, error: "Purchase record not found." });
    }

    const isAdmin = user.email?.toLowerCase() === "gepardwebs@gmail.com";
    const orgAuth = await organizationAuthService.authorizeOrganizationAccess({
      userId: user.id,
      businessId: purchase.business_id,
      isPlatformAdmin: isAdmin,
    });
    if (!orgAuth.allowed) {
      return res.status(403).json({ success: false, error: orgAuth.reason || "Unauthorized to delete purchase." });
    }

    await serverSupabase.from("purchase_items").delete().eq("purchase_id", id);
    const { error: delErr } = await serverSupabase.from("purchases").delete().eq("id", id);
    if (delErr) {
      return res.status(500).json({ success: false, error: delErr.message });
    }

    const unit = businessDataSyncService.getOrCreateBusinessUnit(purchase.business_id);
    unit.purchases = (unit.purchases || []).filter((p: any) => p.id !== id);
    unit.purchase_items = (unit.purchase_items || []).filter((pi: any) => pi.purchase_id !== id);

    return res.json({ success: true, id });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to delete purchase." });
  }
});

// Update / Sync User Plan (Authorized — strictly blocks unpaid upgrades to paid/lifetime plans)
app.post("/api/user/plan", async (req: Request, res: Response) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }
    const { plan, period, fullName, cancelAtPeriodEnd, immediate } = req.body || {};
    const requestedPlan = String(plan || "").toLowerCase().trim();
    const isAdminCaller = user.email?.toLowerCase() === "gepardwebs@gmail.com";

    // Resolve current authoritative server plan via lifecycle engine
    const currentEval = await evaluateUserSubscriptionLifecycle(user.id, {
      email: user.email,
      processTransitions: true,
    });
    const currentServerPlan = currentEval.effectivePlan;

    // Security Gate: Non-admin users can NEVER self-grant or switch into any paid or lifetime plan via /api/user/plan.
    let targetPlan: string = currentServerPlan || "free";
    if (requestedPlan && requestedPlan !== currentServerPlan) {
      if (requestedPlan === "free") {
        // Respect cancelAtPeriodEnd: preserve already-paid access until period end unless immediate=true
        if (cancelAtPeriodEnd === true && !immediate && currentServerPlan !== "free" && currentServerPlan !== "lifetime") {
          const cancelRes = await updateUserAutoRenewPreference({
            userId: user.id,
            cancelAtPeriodEnd: true,
            autoRenew: false,
          });
          return res.json({
            success: true,
            planId: currentServerPlan,
            cancelAtPeriodEnd: true,
            expiryDate: cancelRes.record.expiryDate,
            message: cancelRes.message,
            fullName: fullName || user.user_metadata?.full_name || user.email?.split("@")[0] || "User",
          });
        }
        targetPlan = "free";
      } else if (isAdminCaller) {
        targetPlan = requestedPlan;
      } else {
        return res.status(403).json({
          success: false,
          code: "PAYMENT_VERIFICATION_REQUIRED",
          error: "Payment verification required. Paid and lifetime plans can only be activated after verified checkout payment.",
        });
      }
    }

    const cleanName = fullName || user.user_metadata?.full_name || user.email?.split("@")[0] || "User";
    const profileRow = {
      user_id: user.id,
      id: user.id,
      email: user.email,
      full_name: cleanName,
      plan: targetPlan,
      status: "active",
      last_active: new Date().toISOString(),
    };

    await Promise.allSettled([
      serverSupabase.from("profiles").upsert(profileRow, { onConflict: "user_id" }),
      bgSupabase.from("profiles").upsert(profileRow, { onConflict: "user_id" }),
      serverSupabase.auth.admin.updateUserById(user.id, {
        user_metadata: { ...user.user_metadata, plan: targetPlan, full_name: cleanName },
      }),
    ]);

    if (targetPlan === "free" && currentServerPlan !== "free") {
      try {
        await Promise.allSettled([
          serverSupabase
            .from("subscriptions")
            .update({ status: "cancelled", updated_at: new Date().toISOString() })
            .eq("owner_user_id", user.id)
            .eq("status", "active"),
          bgSupabase
            .from("subscriptions")
            .update({ status: "cancelled", updated_at: new Date().toISOString() })
            .eq("owner_user_id", user.id)
            .eq("status", "active"),
          recordAdminSubscriptionAssignment({
            userId: user.id,
            plan: "free",
            cycle: "monthly",
            status: "active",
            nextBillingDate: null,
            adminUserId: user.id,
            reason: "User reverted workspace immediately to free tier",
          }),
        ]);
        referralService.syncUserEligibilityOnSubscriptionChange({
          userId: user.id,
          newPlan: "free",
          newStatus: "cancelled",
          reason: "User reverted workspace to free tier",
        });
      } catch (subErr) {
        console.warn("Notice updating cancelled subscription record:", subErr);
      }
    } else if (isAdminCaller && period && requestedPlan !== "free") {
      const cycleNorm = period === "lifetime" ? "lifetime" : period === "yearly" ? "yearly" : "monthly";
      const nextDateIso = computePeriodEndUTC(new Date(), cycleNorm);
      const subRow = {
        owner_user_id: user.id,
        tier: targetPlan.includes("standard") ? "standard" : "premium",
        cycle: cycleNorm,
        status: "active",
        next_billing_date: nextDateIso,
      };
      await Promise.allSettled([
        serverSupabase.from("subscriptions").insert(subRow),
        bgSupabase.from("subscriptions").insert(subRow),
        recordAdminSubscriptionAssignment({
          userId: user.id,
          plan: cycleNorm === "lifetime" ? "lifetime" : targetPlan.includes("standard") ? "standard" : "premium",
          cycle: cycleNorm,
          status: "active",
          nextBillingDate: nextDateIso,
          adminUserId: user.id,
          reason: "Admin direct /api/user/plan assignment",
        }),
      ]);
    }

    return res.json({ success: true, planId: targetPlan, fullName: cleanName });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Create business endpoint with service-role guarantee (enforces server-side business quota)
app.post("/api/user/businesses/create", async (req: Request, res: Response) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const {
      business_name,
      business_address,
      currency,
      base_currency,
      default_tax,
      stock_alert_limit,
      category_id,
      status
    } = req.body || {};

    if (!business_name || !business_name.trim()) {
      return res.status(400).json({ success: false, error: "Business name is required." });
    }

    // Check current owned business count against authoritative subscription entitlement
    let ownedCount = 0;
    try {
      const { count } = await serverSupabase
        .from("businesses")
        .select("id", { count: "exact", head: true })
        .eq("owner_user_id", user.id);
      ownedCount = Number(count || 0);
    } catch {
      ownedCount = 0;
    }

    const bizEntitlement = await checkServerResourceEntitlement({
      userId: user.id,
      email: user.email,
      resourceKey: "businesses",
      currentUsage: ownedCount,
    });
    if (!bizEntitlement.allowed) {
      return res.status(403).json({
        success: false,
        code: bizEntitlement.code || "PLAN_LIMIT_EXCEEDED",
        effectivePlan: bizEntitlement.effectivePlan,
        isExpired: bizEntitlement.isExpired,
        limit: bizEntitlement.limitValue,
        error: bizEntitlement.reason || "Business branch limit reached for your current subscription plan.",
      });
    }

    // 1. Ensure owner profile exists using authoritative evaluated plan (NEVER stale user_metadata.plan)
    const cleanPlan = bizEntitlement.effectivePlan;
    await Promise.allSettled([
      serverSupabase.from("profiles").upsert({
        user_id: user.id,
        email: user.email,
        full_name: (user.user_metadata?.full_name as string) || user.email?.split("@")[0] || "User",
        plan: cleanPlan,
        status: "active",
        last_active: new Date().toISOString()
      }, { onConflict: "user_id" }),
      bgSupabase.from("profiles").upsert({
        user_id: user.id,
        email: user.email,
        full_name: (user.user_metadata?.full_name as string) || user.email?.split("@")[0] || "User",
        plan: cleanPlan,
        status: "active",
        last_active: new Date().toISOString()
      }, { onConflict: "user_id" })
    ]);

    const newBizId = crypto.randomUUID();
    const bizRow = {
      id: newBizId,
      owner_user_id: user.id,
      business_name: business_name.trim(),
      business_address: (business_address || "").trim() || null,
      category_id: category_id || null,
      currency: (currency || "USD").toUpperCase(),
      base_currency: (base_currency || currency || "USD").toUpperCase(),
      default_tax: Number(default_tax) || 0,
      stock_alert_limit: Number(stock_alert_limit) || 10,
      status: status || "active",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    const srvInsert = await serverSupabase.from("businesses").insert(bizRow).select().single();
    if (srvInsert.error) {
      console.warn("serverSupabase business insert error:", srvInsert.error.message);
    }
    try {
      await bgSupabase.from("businesses").insert(bizRow);
    } catch {
      /* ignore secondary db insert error */
    }

    recordSystemActivity({
      type: "business_registered",
      title: `Store Created: ${bizRow.business_name}`,
      description: `${user.email} registered new store "${bizRow.business_name}" (${bizRow.currency})`,
      userId: user.id,
      businessId: bizRow.id,
    });

    const returnedBiz = srvInsert.data || bizRow;
    res.json({ success: true, business: returnedBiz });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Admin Users Edge-Function Compatible Handler
app.post("/api/admin/users", async (req: Request, res: Response) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const isSuperAdmin = user.email?.toLowerCase() === "gepardwebs@gmail.com";

    // Check if caller is verified admin in app_metadata, database, or super-admin
    let isCallerAdmin = isSuperAdmin || (user as any)?.app_metadata?.role === "admin";
    if (!isCallerAdmin) {
      const [{ data: roleRow }, { data: profRow }] = await Promise.all([
        serverSupabase.from("user_roles").select("role").eq("user_id", user.id).maybeSingle(),
        serverSupabase.from("profiles").select("role").eq("user_id", user.id).maybeSingle(),
      ]);
      if (roleRow?.role === "admin" || (profRow as any)?.role === "admin") isCallerAdmin = true;
    }

    if (!isCallerAdmin) {
      return res.status(403).json({ success: false, error: "Access denied: admin credentials required." });
    }

    const { action, user_id, plan, role, status, email, password, full_name } = req.body || {};

    const safeIdPattern = /^[a-zA-Z0-9_-]{4,128}$/;
    if (user_id !== undefined && user_id !== null && !safeIdPattern.test(String(user_id).trim())) {
      return res.status(400).json({ success: false, error: "Invalid user_id format." });
    }
    const cleanUserId = user_id ? String(user_id).trim() : "";

    const normalizeAdminPlanSelection = (raw: string) => {
      const clean = String(raw || "free").toLowerCase().trim();
      if (clean === "free") {
        return { canonicalPlan: "free", subTier: "free", subCycle: "monthly" as const, nextBillingDate: null };
      }
      const isLifetime = clean === "lifetime" || clean === "unlimited" || clean.includes("lifetime");
      const isYearly = !isLifetime && (clean.includes("yearly") || clean.includes("annual"));
      const isCustom = !isLifetime && !isYearly && (clean.includes("custom") || clean.includes("trial"));
      const subTier = clean.includes("standard") ? "standard" : "premium";
      const subCycle: "monthly" | "yearly" | "lifetime" | "custom" = isLifetime
        ? "lifetime"
        : isYearly
        ? "yearly"
        : isCustom
        ? "custom"
        : "monthly";
      const canonicalPlan = `${subTier}_${subCycle}`;
      const nextBillingDate = isLifetime ? null : computePeriodEndUTC(getLifecycleNow(), subCycle);
      return { canonicalPlan, subTier, subCycle, nextBillingDate };
    };

    if (action === "managePlan") {
      if (!cleanUserId) {
        return res.status(400).json({ success: false, error: "user_id is required" });
      }
      const { operation, tier, durationMode, customValue, customUnit, isTrial, reason } = req.body || {};
      const cleanOp = operation === "extend" ? "extend" : "set";
      const cleanTier = String(tier || "").toLowerCase().trim();
      if (!["free", "standard", "premium"].includes(cleanTier)) {
        return res.status(400).json({ success: false, error: "Invalid plan tier. Choose free, standard, or premium." });
      }
      const cleanMode = String(durationMode || "monthly").toLowerCase().trim();
      if (!["monthly", "yearly", "lifetime", "custom"].includes(cleanMode)) {
        return res.status(400).json({ success: false, error: "Invalid durationMode." });
      }
      const cleanUnit: CustomDurationUnit =
        customUnit === "days" || customUnit === "years" ? customUnit : "months";

      let authUserId = cleanUserId;
      let existingAccountStatus: "active" | "suspended" = "active";
      const { data: matchedProf } = await serverSupabase
        .from("profiles")
        .select("id, user_id, status")
        .or(`user_id.eq.${cleanUserId},id.eq.${cleanUserId}`)
        .maybeSingle();
      if (matchedProf?.user_id) {
        authUserId = matchedProf.user_id;
      }
      if (matchedProf?.status === "suspended") {
        existingAccountStatus = "suspended";
      }

      try {
        const result = await adminManageUserManualPlan({
          targetUserId: authUserId,
          adminUserId: user.id,
          operation: cleanOp,
          tier: cleanTier as "free" | "standard" | "premium",
          durationMode: cleanMode as "monthly" | "yearly" | "lifetime" | "custom",
          customValue: customValue !== undefined ? Number(customValue) : undefined,
          customUnit: cleanUnit,
          isTrial: Boolean(isTrial),
          reason: reason ? String(reason).slice(0, 300) : undefined,
          accountStatus: existingAccountStatus,
        });

        await clearUserPaymentMethodOnAdminManualUpdate(authUserId).catch(() => {});

        return res.json({
          success: true,
          user_id: authUserId,
          plan: result.canonicalPlan,
          subscription: result.subscription,
        });
      } catch (planErr: any) {
        return res.status(400).json({
          success: false,
          error: planErr?.message || "Could not update user plan.",
        });
      }
    }

    if (action === "updateUser") {
      if (!cleanUserId) {
        return res.status(400).json({ success: false, error: "user_id is required" });
      }
      const nowIso = getLifecycleNow().toISOString();
      const profileUpdates: Record<string, any> = { updated_at: nowIso };
      const metadataUpdates: Record<string, any> = {};

      if (full_name !== undefined) {
        profileUpdates.full_name = String(full_name).trim();
        metadataUpdates.full_name = String(full_name).trim();
      }
      const planParsed = plan !== undefined ? normalizeAdminPlanSelection(String(plan)) : null;
      if (planParsed) {
        profileUpdates.plan = planParsed.canonicalPlan;
        metadataUpdates.plan = planParsed.canonicalPlan;
        metadataUpdates.plan_cycle = planParsed.subCycle;
      }
      if (status !== undefined) {
        profileUpdates.status = String(status).toLowerCase();
      }
      if (role !== undefined) {
        metadataUpdates.role = String(role).toLowerCase();
      }

      // Resolve the actual Auth UUID if cleanUserId passed might be the profiles.id
      let authUserId = cleanUserId;
      const { data: matchedProf } = await serverSupabase
        .from("profiles")
        .select("id, user_id")
        .or(`user_id.eq.${cleanUserId},id.eq.${cleanUserId}`)
        .maybeSingle();
      if (matchedProf?.user_id) {
        authUserId = matchedProf.user_id;
      }

      const { error: profErr } = await serverSupabase
        .from("profiles")
        .update(profileUpdates)
        .or(`user_id.eq.${cleanUserId},id.eq.${cleanUserId}`);
      if (profErr) {
        return res.status(500).json({ success: false, error: `Failed to update user profile: ${profErr.message}` });
      }

      const bgTasks: Promise<any>[] = [
        (async () => {
          try {
            await bgSupabase.from("profiles").update(profileUpdates).or(`user_id.eq.${cleanUserId},id.eq.${cleanUserId}`);
          } catch {
            /* ignore secondary db update error */
          }
        })(),
      ];

      if (Object.keys(metadataUpdates).length > 0 && authUserId) {
        bgTasks.push(
          serverSupabase.auth.admin.getUserById(authUserId)
            .then(({ data: existingUser }) =>
              serverSupabase.auth.admin.updateUserById(authUserId, {
                user_metadata: { ...(existingUser?.user?.user_metadata || {}), ...metadataUpdates },
              })
            )
            .catch(() => {})
        );
      }

      if (role !== undefined) {
        const cleanRole = String(role).toLowerCase();
        bgTasks.push(
          (async () => {
            try { await serverSupabase.from("user_roles").delete().or(`user_id.eq.${authUserId},user_id.eq.${cleanUserId}`); } catch { /* ignore */ }
            try { await serverSupabase.from("user_roles").insert({ user_id: authUserId, role: cleanRole }); } catch { /* ignore */ }
            try { await bgSupabase.from("user_roles").delete().or(`user_id.eq.${authUserId},user_id.eq.${cleanUserId}`); } catch { /* ignore */ }
            try { await bgSupabase.from("user_roles").insert({ user_id: authUserId, role: cleanRole }); } catch { /* ignore */ }
          })()
        );
      }

      let subInsertErr: string | null = null;
      if (planParsed && authUserId) {
        const targetSubStatus = status === "suspended" ? "suspended" : "active";
        const supersedeStatuses = ["active", "trialing", "suspended", "past_due", "renewal_due", "requires_action"];
        const { error: supErr } = await serverSupabase
          .from("subscriptions")
          .update({ status: "superseded", updated_at: nowIso })
          .eq("owner_user_id", authUserId)
          .in("status", supersedeStatuses);
        if (supErr) {
          console.warn("Notice superseding subscriptions:", supErr.message);
        }
        await Promise.resolve(
          bgSupabase
            .from("subscriptions")
            .update({ status: "superseded", updated_at: nowIso })
            .eq("owner_user_id", authUserId)
            .in("status", supersedeStatuses)
        ).catch(() => {});

        const newSubRow = {
          owner_user_id: authUserId,
          tier: planParsed.subTier,
          cycle: planParsed.subCycle,
          status: targetSubStatus,
          amount: 0,
          next_billing_date: planParsed.nextBillingDate,
          created_at: nowIso,
          updated_at: nowIso,
        };
        const { error: insErr } = await serverSupabase.from("subscriptions").insert(newSubRow);
        if (insErr) {
          subInsertErr = insErr.message;
          console.error("Failed inserting subscription on admin updateUser:", insErr.message);
        }
        await Promise.resolve(bgSupabase.from("subscriptions").insert(newSubRow)).catch(() => {});
        await Promise.allSettled([
          clearUserPaymentMethodOnAdminManualUpdate(authUserId),
          recordAdminSubscriptionAssignment({
            userId: authUserId,
            plan:
              planParsed.canonicalPlan === "free"
                ? "free"
                : planParsed.subCycle === "lifetime"
                ? "lifetime"
                : planParsed.subTier === "standard"
                ? "standard"
                : "premium",
            cycle: planParsed.subCycle,
            status: targetSubStatus,
            nextBillingDate: planParsed.nextBillingDate,
            adminUserId: user.id,
            reason: `Admin updateUser assigned ${planParsed.canonicalPlan}`,
          }),
        ]);
      }

      await Promise.allSettled(bgTasks);
      if (subInsertErr) {
        return res.status(500).json({ success: false, error: `Subscription update failed: ${subInsertErr}` });
      }

      if ((plan !== undefined || status !== undefined) && authUserId) {
        const subPlan = planParsed ? normalizePlanTier(planParsed.canonicalPlan, planParsed.subCycle) : undefined;
        const effectivePlan = subPlan || (await referralService.resolveUserSubscription(authUserId)).plan;
        const effectiveStatus = status ? String(status).toLowerCase() : "active";
        await referralStorage.ensureHydrated();
        referralService.syncUserEligibilityOnSubscriptionChange({
          userId: authUserId,
          newPlan: effectivePlan,
          newStatus: effectiveStatus,
          reason: `Admin updated user (${planParsed?.canonicalPlan || ""} ${status || ""})`.trim(),
        });
        await referralStorage.flushSupabaseSync();
      }
      return res.json({
        success: true,
        user_id,
        updates: {
          full_name,
          plan: planParsed ? planParsed.canonicalPlan : undefined,
          role,
          status,
        },
      });
    }

    if (action === "updatePlan") {
      if (!cleanUserId || !plan) {
        return res.status(400).json({ success: false, error: "user_id and plan required" });
      }
      const nowIso = getLifecycleNow().toISOString();
      const planParsed = normalizeAdminPlanSelection(String(plan));
      let authUserId = cleanUserId;
      const { data: matchedProf } = await serverSupabase
        .from("profiles")
        .select("id, user_id")
        .or(`user_id.eq.${cleanUserId},id.eq.${cleanUserId}`)
        .maybeSingle();
      if (matchedProf?.user_id) {
        authUserId = matchedProf.user_id;
      }

      const { error: profErr } = await serverSupabase
        .from("profiles")
        .update({ plan: planParsed.canonicalPlan, updated_at: nowIso })
        .or(`user_id.eq.${cleanUserId},id.eq.${cleanUserId}`);
      if (profErr) {
        return res.status(500).json({ success: false, error: `Failed to update profile plan: ${profErr.message}` });
      }

      const supersedeStatuses = ["active", "trialing", "suspended", "past_due", "renewal_due", "requires_action"];
      await Promise.allSettled([
        serverSupabase
          .from("subscriptions")
          .update({ status: "superseded", updated_at: nowIso })
          .eq("owner_user_id", authUserId)
          .in("status", supersedeStatuses),
        bgSupabase
          .from("subscriptions")
          .update({ status: "superseded", updated_at: nowIso })
          .eq("owner_user_id", authUserId)
          .in("status", supersedeStatuses),
      ]);

      const newPlanRow = {
        owner_user_id: authUserId,
        tier: planParsed.subTier,
        cycle: planParsed.subCycle,
        status: "active",
        amount: 0,
        next_billing_date: planParsed.nextBillingDate,
        created_at: nowIso,
        updated_at: nowIso,
      };
      const { error: subErr } = await serverSupabase.from("subscriptions").insert(newPlanRow);
      if (subErr) {
        return res.status(500).json({ success: false, error: `Failed to update subscription: ${subErr.message}` });
      }
      await Promise.resolve(bgSupabase.from("subscriptions").insert(newPlanRow)).catch(() => {});

      await Promise.allSettled([
        bgSupabase.from("profiles").update({ plan: planParsed.canonicalPlan, updated_at: nowIso }).or(`user_id.eq.${cleanUserId},id.eq.${cleanUserId}`),
        serverSupabase.auth.admin.getUserById(authUserId).then(({ data: existingUser }) =>
          serverSupabase.auth.admin.updateUserById(authUserId, {
            user_metadata: {
              ...(existingUser?.user?.user_metadata || {}),
              plan: planParsed.canonicalPlan,
              plan_cycle: planParsed.subCycle,
            },
          })
        ),
        clearUserPaymentMethodOnAdminManualUpdate(authUserId),
        recordAdminSubscriptionAssignment({
          userId: authUserId,
          plan:
            planParsed.canonicalPlan === "free"
              ? "free"
              : planParsed.subCycle === "lifetime"
              ? "lifetime"
              : planParsed.subTier === "standard"
              ? "standard"
              : "premium",
          cycle: planParsed.subCycle,
          status: "active",
          nextBillingDate: planParsed.nextBillingDate,
          adminUserId: user.id,
          reason: `Admin updatePlan assigned ${planParsed.canonicalPlan}`,
        }),
      ]);

      if (authUserId) {
        await referralStorage.ensureHydrated();
        referralService.syncUserEligibilityOnSubscriptionChange({
          userId: authUserId,
          newPlan: normalizePlanTier(planParsed.canonicalPlan, planParsed.subCycle),
          newStatus: planParsed.canonicalPlan === "free" ? "free" : "active",
          reason: `Admin plan update to ${planParsed.canonicalPlan}`,
        });
        await referralStorage.flushSupabaseSync();
      }
      return res.json({ success: true, user_id: cleanUserId, plan: planParsed.canonicalPlan });
    }

    if (action === "setRole") {
      if (!cleanUserId || !role) {
        return res.status(400).json({ success: false, error: "user_id and role required" });
      }
      const cleanRole = String(role).toLowerCase();
      await Promise.allSettled([
        (async () => {
          await serverSupabase.from("user_roles").delete().eq("user_id", cleanUserId);
          await serverSupabase.from("user_roles").insert({ user_id: cleanUserId, role: cleanRole });
          try { await bgSupabase.from("user_roles").delete().eq("user_id", cleanUserId); } catch { /* ignore */ }
          try { await bgSupabase.from("user_roles").insert({ user_id: cleanUserId, role: cleanRole }); } catch { /* ignore */ }
        })(),
        serverSupabase.auth.admin.updateUserById(cleanUserId, {
          user_metadata: { role: cleanRole }
        })
      ]);
      return res.json({ success: true, user_id: cleanUserId, role: cleanRole });
    }

    if (action === "suspend" || action === "updateStatus") {
      if (!cleanUserId) {
        return res.status(400).json({ success: false, error: "user_id is required" });
      }
      const targetStatus = status || "suspended";
      await Promise.allSettled([
        serverSupabase.from("profiles").update({ status: targetStatus, updated_at: new Date().toISOString() }).eq("user_id", cleanUserId),
        bgSupabase.from("profiles").update({ status: targetStatus, updated_at: new Date().toISOString() }).eq("user_id", cleanUserId)
      ]);
      await referralStorage.ensureHydrated();
      const sub = await referralService.resolveUserSubscription(cleanUserId);
      referralService.syncUserEligibilityOnSubscriptionChange({
        userId: cleanUserId,
        newPlan: sub.plan,
        newStatus: String(targetStatus).toLowerCase(),
        reason: `Admin status update to ${targetStatus}`,
      });
      await referralStorage.flushSupabaseSync();
      return res.json({ success: true, user_id: cleanUserId, status: targetStatus });
    }

    if (action === "create") {
      if (!email || !password) {
        return res.status(400).json({ success: false, error: "email and password required" });
      }
      const cleanEmail = String(email).trim().toLowerCase();
      const cleanName = (full_name || cleanEmail.split("@")[0] || "User").trim();
      const targetPlan = (plan || "free").toLowerCase();

      const { data: createData, error: createErr } = await serverSupabase.auth.admin.createUser({
        email: cleanEmail,
        password,
        email_confirm: true,
        user_metadata: { full_name: cleanName, plan: targetPlan }
      });

      if (createErr) {
        return res.status(400).json({ success: false, error: createErr.message });
      }

      const newUserId = createData.user?.id;
      if (newUserId) {
        const planParsed = normalizeAdminPlanSelection(targetPlan);
        const nowCreateIso = getLifecycleNow().toISOString();
        const pRow = {
          user_id: newUserId,
          id: newUserId,
          email: cleanEmail,
          full_name: cleanName,
          plan: planParsed.canonicalPlan,
          status: "active",
          created_at: nowCreateIso,
          updated_at: nowCreateIso,
        };
        await Promise.allSettled([
          serverSupabase.from("profiles").upsert(pRow, { onConflict: "user_id" }),
          bgSupabase.from("profiles").upsert(pRow, { onConflict: "user_id" }),
        ]);
        if (planParsed.canonicalPlan !== "free") {
          await adminManageUserManualPlan({
            targetUserId: newUserId,
            adminUserId: user.id,
            operation: "set",
            tier: planParsed.subTier === "standard" ? "standard" : "premium",
            durationMode: planParsed.subCycle,
            customValue: planParsed.subCycle === "custom" ? 1 : undefined,
            customUnit: "months",
            isTrial: false,
            reason: `Admin created user with ${planParsed.canonicalPlan}`,
            accountStatus: "active",
          }).catch(() => {});
        }
      }

      return res.json({ success: true, user: createData.user });
    }

    if (action === "delete") {
      if (!cleanUserId) return res.status(400).json({ success: false, error: "user_id required" });
      try {
        // Resolve profile to find the actual Auth UUID and email
        const { data: prof } = await serverSupabase
          .from("profiles")
          .select("id, user_id, email")
          .or(`user_id.eq.${cleanUserId},id.eq.${cleanUserId}`)
          .maybeSingle();

        const targetAuthId = prof?.user_id || cleanUserId;
        const targetEmail = prof?.email?.toLowerCase();

        // Find matching Auth User in Gotrue
        let authUuidToDelete = targetAuthId;
        try {
          const { data: authList } = await serverSupabase.auth.admin.listUsers({ perPage: 1000 });
          const matched = authList?.users?.find(
            (u) => u.id === targetAuthId || (targetEmail && u.email?.toLowerCase() === targetEmail)
          );
          if (matched?.id) {
            authUuidToDelete = matched.id;
          }
        } catch (_e) {
          // ignore
        }

        // Cascade delete all child / foreign key records referencing this user
        await Promise.allSettled([
          serverSupabase.from("user_roles").delete().or(`user_id.eq.${targetAuthId},user_id.eq.${cleanUserId}`),
          bgSupabase.from("user_roles").delete().or(`user_id.eq.${targetAuthId},user_id.eq.${cleanUserId}`),
          serverSupabase.from("support_team_members").delete().or(`user_id.eq.${targetAuthId},user_id.eq.${cleanUserId}`),
          serverSupabase.from("business_staff").delete().or(`user_id.eq.${targetAuthId},user_id.eq.${cleanUserId}`),
          serverSupabase.from("subscriptions").delete().or(`owner_user_id.eq.${targetAuthId},owner_user_id.eq.${cleanUserId}`),
          serverSupabase.from("notifications").delete().or(`user_id.eq.${targetAuthId},user_id.eq.${cleanUserId}`),
          serverSupabase.from("invoices").delete().or(`owner_user_id.eq.${targetAuthId},owner_user_id.eq.${cleanUserId}`),
          serverSupabase.from("refund_requests").delete().or(`owner_user_id.eq.${targetAuthId},owner_user_id.eq.${cleanUserId}`),
          serverSupabase.from("payment_transactions").delete().or(`user_id.eq.${targetAuthId},user_id.eq.${cleanUserId}`),
          serverSupabase.from("support_tickets").delete().or(`user_id.eq.${targetAuthId},user_id.eq.${cleanUserId}`),
        ]);

        // If user owns businesses, delete all associated setup, inventory, sales, and held orders
        const { data: userBizs } = await serverSupabase
          .from("businesses")
          .select("id")
          .or(`owner_user_id.eq.${targetAuthId},owner_user_id.eq.${cleanUserId}`);
        if (userBizs && userBizs.length > 0) {
          const bIds = userBizs.map((b: any) => b.id);
          await Promise.allSettled([
            serverSupabase.from("sale_items").delete().in("business_id", bIds),
            serverSupabase.from("purchase_items").delete().in("business_id", bIds),
            serverSupabase.from("order_items").delete().in("business_id", bIds),
            serverSupabase.from("stock_movements").delete().in("business_id", bIds),
            serverSupabase.from("products").delete().in("business_id", bIds),
            serverSupabase.from("sales").delete().in("business_id", bIds),
            serverSupabase.from("orders").delete().in("business_id", bIds),
            serverSupabase.from("purchases").delete().in("business_id", bIds),
            serverSupabase.from("held_orders").delete().in("business_id", bIds),
            serverSupabase.from("business_staff").delete().in("business_id", bIds),
            serverSupabase.from("business_settings").delete().in("business_id", bIds),
            serverSupabase.from("businesses").delete().in("id", bIds),
          ]);
        }

        // Delete profile from both databases
        await Promise.allSettled([
          serverSupabase.from("profiles").delete().or(`user_id.eq.${targetAuthId},id.eq.${targetAuthId},user_id.eq.${cleanUserId},id.eq.${cleanUserId}`),
          bgSupabase.from("profiles").delete().or(`user_id.eq.${targetAuthId},id.eq.${targetAuthId},user_id.eq.${cleanUserId},id.eq.${cleanUserId}`),
        ]);

        // Delete user account permanently from Supabase Auth
        if (authUuidToDelete) {
          const [srvDel, bgDel] = await Promise.allSettled([
            serverSupabase.auth.admin.deleteUser(authUuidToDelete),
            bgSupabase.auth.admin.deleteUser(authUuidToDelete),
          ]);
          if (srvDel.status === "rejected" || (srvDel.status === "fulfilled" && srvDel.value.error)) {
            console.warn("serverSupabase deleteUser result:", srvDel);
          }
          if (bgDel.status === "rejected" || (bgDel.status === "fulfilled" && bgDel.value.error)) {
            console.warn("bgSupabase deleteUser result:", bgDel);
          }
        }

        return res.json({ success: true, user_id: cleanUserId, auth_user_id: authUuidToDelete });
      } catch (delErr: any) {
        return res.status(500).json({ success: false, error: delErr.message });
      }
    }

    res.status(400).json({ success: false, error: `Unrecognized action: ${action}` });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

function resolveCanonicalSubscriptionPlanKey(params: {
  subscriptionTier?: string | null;
  subscriptionCycle?: string | null;
  profilePlan?: string | null;
  metadataPlan?: string | null;
}): string {
  const tierRaw = String(params.subscriptionTier || "").toLowerCase().trim();
  const cycleRaw = String(params.subscriptionCycle || "").toLowerCase().trim();
  const profRaw = String(params.profilePlan || "").toLowerCase().trim();
  const metaRaw = String(params.metadataPlan || "").toLowerCase().trim();

  if (tierRaw) {
    if (tierRaw === "free") return "free";
    const isStd = tierRaw.includes("standard");
    const prefix = isStd ? "standard" : "premium";
    if (cycleRaw === "lifetime" || tierRaw.includes("lifetime") || tierRaw === "unlimited") {
      return `${prefix}_lifetime`;
    }
    if (cycleRaw === "yearly" || cycleRaw === "annual" || tierRaw.includes("yearly")) {
      return `${prefix}_yearly`;
    }
    if (cycleRaw === "custom" || tierRaw.includes("custom") || tierRaw.includes("trial")) {
      return `${prefix}_custom`;
    }
    return `${prefix}_monthly`;
  }

  const fallback = profRaw || metaRaw || "free";
  if (fallback === "standard") return "standard_monthly";
  if (fallback === "premium" || fallback === "pro") return "premium_monthly";
  if (fallback === "lifetime" || fallback === "unlimited") return "premium_lifetime";
  return fallback;
}

// Admin Users Overview (bypasses RLS recursion using service role and syncs with Supabase Auth)
app.get("/api/admin/users-overview", async (req: Request, res: Response) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const isSuperAdmin = user.email?.toLowerCase() === "gepardwebs@gmail.com";

    let isCallerAdmin = isSuperAdmin || (user as any)?.app_metadata?.role === "admin";
    if (!isCallerAdmin) {
      const { data: roleRow } = await serverSupabase.from("user_roles").select("role").eq("user_id", user.id).maybeSingle();
      if (roleRow?.role === "admin") isCallerAdmin = true;
    }

    if (!isCallerAdmin) {
      return res.status(403).json({ success: false, error: "Access denied: admin credentials required." });
    }

    const [
      authRes,
      profRes,
      subRes,
      roleRes,
      bizRes,
      prodRes,
      lifecycleOverview
    ] = await Promise.all([
      Promise.resolve(serverSupabase.auth.admin.listUsers({ page: 1, perPage: 1000 })).catch((e) => {
        console.warn("auth.admin.listUsers notice:", e?.message);
        return { data: { users: [] } };
      }),
      Promise.resolve(serverSupabase.from("profiles").select("*").order("created_at", { ascending: false })).catch(() => ({ data: [] })),
      Promise.resolve(
        serverSupabase
          .from("subscriptions")
          .select("id, owner_user_id, tier, cycle, status, next_billing_date, current_period_end, start_date, source, payment_method, created_at, updated_at")
          .order("created_at", { ascending: false })
      ).catch(() => ({ data: [] })),
      Promise.resolve(serverSupabase.from("user_roles").select("id, user_id, role")).catch(() => ({ data: [] })),
      Promise.resolve(serverSupabase.from("businesses").select("id, owner_user_id, business_name, currency, status, created_at, category_id")).catch(() => ({ data: [] })),
      Promise.resolve(serverSupabase.from("products").select("id, business_id, owner_user_id, name, retail_price, stock_units, category_id, sku")).catch(() => ({ data: [] })),
      Promise.resolve(getAdminSubscriptionMonitoringOverview()).catch(() => null),
    ]);

    const authUsers = (authRes as any)?.data?.users || (authRes as any)?.users || [];
    const profs = (profRes as any)?.data || [];
    let subRows = (subRes as any)?.data || [];
    if ((!Array.isArray(subRows) || subRows.length === 0) && (subRes as any)?.error) {
      const { data: fallbackSubRows } = await Promise.resolve(
        serverSupabase
          .from("subscriptions")
          .select("id, owner_user_id, tier, cycle, status, next_billing_date, created_at, updated_at")
          .order("created_at", { ascending: false })
      ).catch(() => ({ data: [] }));
      if (Array.isArray(fallbackSubRows)) {
        subRows = fallbackSubRows;
      }
    }
    const roleRows = (roleRes as any)?.data || [];
    const bizRows = (bizRes as any)?.data || [];
    const prodRows = (prodRes as any)?.data || [];

    const lifecycleByUser = new Map<string, any>();
    if (Array.isArray(lifecycleOverview?.users)) {
      for (const lu of lifecycleOverview.users) {
        if (lu?.userId) lifecycleByUser.set(lu.userId, lu);
      }
    }

    const nowEvalMs = getLifecycleNow().getTime();
    const rolesMap: Record<string, string> = {};
    (roleRows || []).forEach((r: any) => {
      if (r.user_id && r.role) {
        rolesMap[r.user_id] = r.role;
      }
    });

    const isUserRowAdmin = (uid: string | null | undefined, emailStr?: string | null) => {
      if (String(emailStr || "").toLowerCase() === "gepardwebs@gmail.com") return true;
      if (uid && rolesMap[uid] === "admin") return true;
      return false;
    };

    const resolveRowExpiryMs = (s: any): number | null => {
      if (!s) return null;
      const tierStr = String(s.tier || "").toLowerCase();
      const cycleStr = String(s.cycle || "").toLowerCase();
      if (cycleStr === "lifetime" || tierStr.includes("lifetime")) return null;
      const rawEnd = s.next_billing_date || s.current_period_end;
      if (rawEnd) {
        const ms = new Date(rawEnd).getTime();
        return Number.isFinite(ms) ? ms : null;
      }
      if (tierStr && tierStr !== "free") {
        const computed = computePeriodEndUTC(
          s.start_date || s.created_at || new Date().toISOString(),
          cycleStr === "yearly" ? "yearly" : cycleStr === "custom" ? "custom" : "monthly"
        );
        return computed ? new Date(computed).getTime() : null;
      }
      return null;
    };

    // Proactively evaluate and downgrade any overdue or orphaned paid non-admin users BEFORE returning overview
    const overdueUsersToEvaluate = new Map<string, string | null>();
    for (const s of subRows) {
      const uid = s?.owner_user_id;
      if (!uid) continue;
      const st = String(s.status || "").toLowerCase();
      if (st !== "active" && st !== "trialing" && st !== "past_due" && st !== "renewal_due" && st !== "requires_action") {
        continue;
      }
      const expMs = resolveRowExpiryMs(s);
      if (expMs !== null && expMs <= nowEvalMs) {
        overdueUsersToEvaluate.set(uid, null);
      }
    }
    for (const p of profs) {
      const uid = p?.user_id || p?.id;
      if (!uid || isUserRowAdmin(uid, p?.email)) continue;
      const lc = lifecycleByUser.get(uid);
      if (
        lc &&
        lc.plan !== "free" &&
        lc.plan !== "lifetime" &&
        lc.cycle !== "lifetime" &&
        lc.expiryDate &&
        new Date(lc.expiryDate).getTime() <= nowEvalMs
      ) {
        overdueUsersToEvaluate.set(uid, p?.email || null);
      } else if (
        p?.plan &&
        String(p.plan).toLowerCase() !== "free" &&
        !String(p.plan).toLowerCase().includes("lifetime")
      ) {
        const hasAnyActiveSub = subRows.some(
          (s: any) =>
            s.owner_user_id === uid &&
            (s.status === "active" || s.status === "trialing" || s.status === "lifetime")
        );
        if (!hasAnyActiveSub && (!lc || lc.plan === "free" || lc.status === "expired")) {
          overdueUsersToEvaluate.set(uid, p?.email || null);
        }
      }
    }

    if (overdueUsersToEvaluate.size > 0) {
      const evalEntries = Array.from(overdueUsersToEvaluate.entries());
      const evalResults = await Promise.allSettled(
        evalEntries.map(([uid, em]) =>
          evaluateUserSubscriptionLifecycle(uid, { email: em, processTransitions: true })
        )
      );
      evalEntries.forEach(([uid], idx) => {
        const resItem = evalResults[idx];
        if (resItem?.status === "fulfilled" && resItem.value?.record) {
          lifecycleByUser.set(uid, resItem.value.record);
        }
      });
    }

    const activeSubByUser = new Map<string, any>();
    const latestSubByUser = new Map<string, any>();
    for (const s of subRows) {
      if (!s.owner_user_id) continue;
      if (!latestSubByUser.has(s.owner_user_id)) {
        latestSubByUser.set(s.owner_user_id, s);
      }
      const lc = lifecycleByUser.get(s.owner_user_id);
      const isDowngradedByLifecycle = Boolean(
        lc && (lc.plan === "free" || lc.status === "expired" || lc.status === "cancelled" || lc.status === "refunded")
      );
      if (isDowngradedByLifecycle) continue;
      const expMs = resolveRowExpiryMs(s);
      const isExpiredRow = expMs !== null && expMs <= nowEvalMs;
      if (!isExpiredRow && (s.status === "active" || s.status === "trialing" || s.status === "lifetime") && !activeSubByUser.has(s.owner_user_id)) {
        activeSubByUser.set(s.owner_user_id, s);
      }
    }

    const profilesList = [...(profs || [])];
    const profileUserIds = new Set(profilesList.map((p: any) => p.user_id || p.id));
    const profileEmails = new Set(profilesList.map((p: any) => p.email?.toLowerCase()).filter(Boolean));

    // Auto-sync any user registered in Supabase Auth who is missing a profile row, and sync real names
    const authUserMap = new Map<string, any>();
    authUsers.forEach((au: any) => {
      authUserMap.set(au.id, au);
      if (au.email) authUserMap.set(au.email.toLowerCase(), au);
    });

    for (const au of authUsers) {
      const email = au.email?.toLowerCase() || "";
      const hasByUid = profileUserIds.has(au.id);
      const hasByEmail = email && profileEmails.has(email);

      if (!hasByUid && !hasByEmail) {
        const fullName = au.user_metadata?.full_name || au.user_metadata?.name || (email === "gepardwebs@gmail.com" ? "SG Bilal" : email.split("@")[0]) || "User";
        const plan = email === "gepardwebs@gmail.com" ? "premium_lifetime" : "free";
        const newProf = {
          id: au.id,
          user_id: au.id,
          email: au.email || "",
          full_name: fullName,
          plan,
          status: "active",
          usage: 0,
          listed_products: 0,
          created_at: au.created_at || new Date().toISOString(),
          last_active: au.last_sign_in_at || au.created_at || new Date().toISOString(),
        };
        profilesList.push(newProf);
        profileUserIds.add(au.id);
        if (email) profileEmails.add(email);
        Promise.resolve(serverSupabase.from("profiles").upsert(newProf, { onConflict: "user_id" })).catch(() => {});
      } else if (hasByEmail && !hasByUid) {
        const existingProf = profilesList.find((p: any) => p.email?.toLowerCase() === email);
        if (existingProf && (!existingProf.user_id || existingProf.user_id !== au.id)) {
          existingProf.user_id = au.id;
          Promise.resolve(serverSupabase.from("profiles").update({ user_id: au.id }).eq("id", existingProf.id)).catch(() => {});
        }
      }
    }

    // Resolve real original name, last_active, and authoritative subscription plan for all profiles
    for (const p of profilesList) {
      const au = authUserMap.get(p.user_id) || authUserMap.get(p.id) || (p.email ? authUserMap.get(p.email.toLowerCase()) : null);
      const isSuperAdminEmail = p.email?.toLowerCase() === "gepardwebs@gmail.com" || rolesMap[p.user_id] === "admin";
      const realName = p.email?.toLowerCase() === "gepardwebs@gmail.com"
        ? "SG Bilal"
        : (au?.user_metadata?.full_name || au?.user_metadata?.name || (p.full_name && p.full_name !== p.email?.split("@")[0] ? p.full_name : null) || p.full_name);

      const userSub = activeSubByUser.get(p.user_id) || (p.id ? activeSubByUser.get(p.id) : null);
      const lc = lifecycleByUser.get(p.user_id) || (p.id ? lifecycleByUser.get(p.id) : null);

      let resolvedPlan = "free";
      if (isSuperAdminEmail) {
        resolvedPlan = "premium_lifetime";
      } else if (lc) {
        resolvedPlan =
          lc.plan === "free" || lc.status === "expired" || lc.status === "cancelled" || lc.status === "refunded"
            ? "free"
            : lc.rawPlan || resolveCanonicalSubscriptionPlanKey({ subscriptionTier: lc.paidTier || lc.plan, subscriptionCycle: lc.cycle });
      } else if (userSub) {
        resolvedPlan = resolveCanonicalSubscriptionPlanKey({
          subscriptionTier: userSub.tier,
          subscriptionCycle: userSub.cycle,
          profilePlan: p.plan,
          metadataPlan: au?.user_metadata?.plan,
        });
      }

      const updates: Record<string, any> = {};
      if (realName && p.full_name !== realName) {
        p.full_name = realName;
        updates.full_name = realName;
      }
      if (resolvedPlan && p.plan !== resolvedPlan) {
        p.plan = resolvedPlan;
        updates.plan = resolvedPlan;
      }
      if (au?.last_sign_in_at && (!p.last_active || new Date(au.last_sign_in_at).getTime() > new Date(p.last_active).getTime())) {
        p.last_active = au.last_sign_in_at;
        updates.last_active = au.last_sign_in_at;
      }
      if (Object.keys(updates).length > 0) {
        const safeTargetUid = String(p.user_id || p.id || "");
        if (/^[a-zA-Z0-9_-]{1,128}$/.test(safeTargetUid)) {
          Promise.resolve(serverSupabase.from("profiles").update(updates).or(`user_id.eq.${safeTargetUid},id.eq.${safeTargetUid}`)).catch(() => {});
        }
      }
    }

    // Default every user without a role to 'user', and gepardwebs to 'admin'
    for (const p of profilesList) {
      if (p.email?.toLowerCase() === "gepardwebs@gmail.com") {
        rolesMap[p.user_id] = "admin";
        if (p.id) rolesMap[p.id] = "admin";
      } else if (!rolesMap[p.user_id]) {
        rolesMap[p.user_id] = "user";
      }
    }

    // Build user -> businesses mapping and business product counts
    const userBusinessesMap: Record<string, any[]> = {};
    const bizToOwnerMap: Record<string, string> = {};
    const bizProductsCount: Record<string, number> = {};

    (bizRows || []).forEach((b: any) => {
      if (b.owner_user_id) {
        if (!userBusinessesMap[b.owner_user_id]) userBusinessesMap[b.owner_user_id] = [];
        userBusinessesMap[b.owner_user_id].push({
          id: b.id,
          name: b.business_name,
          currency: b.currency,
          status: b.status,
          created_at: b.created_at,
          category_id: b.category_id,
        });
        bizToOwnerMap[b.id] = b.owner_user_id;
      }
    });

    const userProductsMap: Record<string, any[]> = {};
    const userProductCounts: Record<string, number> = {};

    (prodRows || []).forEach((p: any) => {
      let ownerId = p.owner_user_id;
      if (!ownerId && p.business_id && bizToOwnerMap[p.business_id]) {
        ownerId = bizToOwnerMap[p.business_id];
      }
      if (p.business_id) {
        bizProductsCount[p.business_id] = (bizProductsCount[p.business_id] || 0) + 1;
      }
      if (ownerId) {
        userProductCounts[ownerId] = (userProductCounts[ownerId] || 0) + 1;
        if (!userProductsMap[ownerId]) userProductsMap[ownerId] = [];
        if (userProductsMap[ownerId].length < 100) {
          userProductsMap[ownerId].push({
            id: p.id,
            name: p.name,
            sku: p.sku,
            price: p.retail_price,
            stock: p.stock_units,
            business_id: p.business_id,
          });
        }
      }
    });

    // Enrich users with accurate live business details, listed product counts, and subscription expiry/trial state
    const enrichedUsers = profilesList.map((p: any) => {
      const uBiz = userBusinessesMap[p.user_id] || (p.id ? userBusinessesMap[p.id] : null) || [];
      const prodCount = userProductCounts[p.user_id] || (p.id ? userProductCounts[p.id] : 0) || p.listed_products || 0;
      const userSub = activeSubByUser.get(p.user_id) || (p.id ? activeSubByUser.get(p.id) : null);
      const latestSub = latestSubByUser.get(p.user_id) || (p.id ? latestSubByUser.get(p.id) : null);
      const lc = lifecycleByUser.get(p.user_id) || (p.id ? lifecycleByUser.get(p.id) : null);
      const isExpired = Boolean(
        p.plan === "free" &&
          (lc?.status === "expired" ||
            lc?.status === "cancelled" ||
            latestSub?.status === "expired" ||
            latestSub?.status === "cancelled")
      );
      const effectiveSub = userSub || (lc && lc.plan !== "free" ? null : latestSub);
      const prevPaidPlan =
        lc?.previousPaidPlan ||
        (isExpired && latestSub?.tier && latestSub.tier !== "free" ? `${latestSub.tier}_${latestSub.cycle || "monthly"}` : null);
      const prevExpiryDate =
        lc?.previousExpiryDate ||
        (isExpired ? latestSub?.next_billing_date || latestSub?.current_period_end || null : null);

      return {
        ...p,
        subscription_tier: userSub?.tier || lc?.paidTier || (isExpired ? latestSub?.tier || null : null),
        subscription_cycle: userSub?.cycle || lc?.cycle || (isExpired ? latestSub?.cycle || null : null),
        subscription_status: userSub?.status || lc?.status || latestSub?.status || null,
        subscription_expiry:
          userSub?.next_billing_date ||
          userSub?.current_period_end ||
          lc?.expiryDate ||
          (isExpired ? prevExpiryDate : null),
        subscription_start:
          userSub?.start_date ||
          userSub?.created_at ||
          lc?.startDate ||
          effectiveSub?.start_date ||
          effectiveSub?.created_at ||
          null,
        subscription_source: userSub?.source || lc?.source || latestSub?.source || null,
        subscription_payment_method: userSub?.payment_method || lc?.paymentMethodLabel || latestSub?.payment_method || null,
        is_trial: userSub?.status === "trialing" || Boolean(lc?.isTrial),
        is_expired: isExpired,
        previous_paid_plan: prevPaidPlan,
        previous_paid_cycle: lc?.previousPaidCycle || (isExpired ? latestSub?.cycle || null : null),
        previous_expiry_date: prevExpiryDate,
        custom_duration_label: lc?.customDurationLabel || null,
        business_count: uBiz.length,
        businesses: uBiz.map((b) => ({ ...b, products_count: bizProductsCount[b.id] || 0 })),
        business_names: uBiz.map((b) => b.name).join(", "),
        listed_products: prodCount,
        products_sample: userProductsMap[p.user_id] || (p.id ? userProductsMap[p.id] : []) || [],
      };
    });

    res.json({
      success: true,
      users: enrichedUsers,
      roles: rolesMap,
      businessesCount: (bizRows || []).length,
      productsCount: (prodRows || []).length
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Admin business delete (complete sequential removal of business, catalog, staff, orders, sales, movements and setup)
const executeBusinessCascadeDelete = async (businessId: string) => {
  if (!businessId) throw new Error("businessId is required");

  // 1. Gather child IDs to delete dependent sub-items first
  const [
    { data: bSales },
    { data: bPurchases },
    { data: bProducts },
    { data: bOrders },
  ] = await Promise.all([
    serverSupabase.from("sales").select("id").eq("business_id", businessId),
    serverSupabase.from("purchases").select("id").eq("business_id", businessId),
    serverSupabase.from("products").select("id").eq("business_id", businessId),
    serverSupabase.from("orders").select("id").eq("business_id", businessId),
  ]);

  const saleIds = (bSales || []).map((s: any) => s.id);
  const purchaseIds = (bPurchases || []).map((p: any) => p.id);
  const productIds = (bProducts || []).map((p: any) => p.id);
  const orderIds = (bOrders || []).map((o: any) => o.id);

  // 2. Delete grandchild records (sale_items, purchase_items, order_items, stock_movements)
  if (saleIds.length > 0) {
    await serverSupabase.from("sale_items").delete().in("sale_id", saleIds);
  }
  if (purchaseIds.length > 0) {
    await serverSupabase.from("purchase_items").delete().in("purchase_id", purchaseIds);
  }
  if (orderIds.length > 0) {
    await serverSupabase.from("order_items").delete().in("order_id", orderIds);
  }
  if (productIds.length > 0) {
    await Promise.allSettled([
      serverSupabase.from("sale_items").delete().in("product_id", productIds),
      serverSupabase.from("purchase_items").delete().in("product_id", productIds),
      serverSupabase.from("order_items").delete().in("product_id", productIds),
      serverSupabase.from("stock_movements").delete().in("product_id", productIds),
    ]);
  }

  // 3. Delete transactional & operational business tables
  await Promise.allSettled([
    serverSupabase.from("stock_movements").delete().eq("business_id", businessId),
    serverSupabase.from("held_orders").delete().eq("business_id", businessId),
    serverSupabase.from("order_items").delete().eq("business_id", businessId),
    serverSupabase.from("orders").delete().eq("business_id", businessId),
    serverSupabase.from("refund_requests").delete().eq("business_id", businessId),
    serverSupabase.from("invoices").delete().eq("business_id", businessId),
    serverSupabase.from("sales").delete().eq("business_id", businessId),
    serverSupabase.from("purchases").delete().eq("business_id", businessId),
    serverSupabase.from("business_staff").delete().eq("business_id", businessId),
    serverSupabase.from("business_settings").delete().eq("business_id", businessId),
    serverSupabase.from("customers").delete().eq("business_id", businessId),
    serverSupabase.from("suppliers").delete().eq("business_id", businessId),
    serverSupabase.from("products").delete().eq("business_id", businessId),
    serverSupabase.from("subscriptions").update({ business_id: null }).eq("business_id", businessId),
  ]);

  // 4. Delete the business record itself
  const { error: delErr } = await serverSupabase.from("businesses").delete().eq("id", businessId);
  if (delErr) {
    console.error("serverSupabase business delete error:", delErr.message);
    throw new Error(delErr.message);
  }
  return true;
};

app.delete("/api/admin/businesses/:id", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!id) return res.status(400).json({ success: false, error: "business ID is required" });

    await executeBusinessCascadeDelete(id);
    return res.json({ success: true, id });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/admin/businesses/delete", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { businessId } = req.body || {};
    if (!businessId) return res.status(400).json({ success: false, error: "businessId is required" });

    await executeBusinessCascadeDelete(businessId);
    return res.json({ success: true, businessId });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Admin business status update (bypasses RLS using service role)
app.post("/api/admin/businesses/update-status", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { businessId, status } = req.body || {};
    if (!businessId || !status) {
      return res.status(400).json({ success: false, error: "businessId and status required" });
    }

    if (status === "suspended") {
      // User rule: "when admin click on suspend its mean delete business setup, and all its info, products, settings"
      await Promise.allSettled([
        serverSupabase.from("products").delete().eq("business_id", businessId),
        serverSupabase.from("sales").delete().eq("business_id", businessId),
        serverSupabase.from("orders").delete().eq("business_id", businessId),
        serverSupabase.from("purchases").delete().eq("business_id", businessId),
        serverSupabase.from("held_orders").delete().eq("business_id", businessId),
        serverSupabase.from("business_staff").delete().eq("business_id", businessId),
        serverSupabase.from("business_settings").delete().eq("business_id", businessId),
        serverSupabase.from("businesses").delete().eq("id", businessId),
      ]);
      return res.json({ success: true, businessId, status: "suspended_and_purged" });
    }

    await Promise.allSettled([
      serverSupabase.from("businesses").update({ status, updated_at: new Date().toISOString() }).eq("id", businessId),
    ]);

    res.json({ success: true, businessId, status });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Admin business reset (bypasses RLS)
app.post("/api/admin/businesses/reset", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { businessId } = req.body || {};
    if (!businessId) {
      return res.status(400).json({ success: false, error: "businessId required" });
    }

    await Promise.allSettled([
      serverSupabase.from("products").delete().eq("business_id", businessId),
      serverSupabase.from("sales").delete().eq("business_id", businessId),
      serverSupabase.from("orders").delete().eq("business_id", businessId),
      serverSupabase.from("purchases").delete().eq("business_id", businessId),
    ]);

    res.json({ success: true, businessId });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Admin settings query (always returns latest database state with parent_company and invoice branding)
app.get("/api/admin/settings", async (_req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Expires", "0");
  try {
    const [{ data: initialData, error }, { data: payBranding }] = await Promise.all([
      serverSupabase
        .from("platform_settings")
        .select("*")
        .eq("singleton", true)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      serverSupabase.from("payment_settings").select("include_branding, company_address, tax_id, invoice_footer").limit(1).maybeSingle(),
    ]);
    let data = initialData;

    if (!data) {
      const fallback = await serverSupabase
        .from("platform_settings")
        .select("*")
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      data = fallback.data;
    }

    if (error && !data) {
      return res.status(500).json({ success: false, error: error.message });
    }

    const row = data || {};
    const alerts = (row.alerts as any) || {};
    const parentComp = alerts.parent_company || alerts.general_settings?.parent_company || "Gepard Techs";
    const normalizedCurrency = String(row.base_currency || "USD").trim().toUpperCase() || "USD";

    return res.json({
      success: true,
      settings: {
        ...row,
        base_currency: normalizedCurrency,
        parent_company: parentComp,
        invoice_branding: {
          include_branding: payBranding ? payBranding.include_branding !== false : true,
          company_address: payBranding?.company_address || "",
          tax_id: payBranding?.tax_id || "",
          invoice_footer: payBranding?.invoice_footer || "Thank you for your business!",
        },
      },
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Admin settings save (persists to platform_settings, public_settings, and settingsService without schema cache errors)
app.post("/api/admin/settings", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const parentComp = (body.parent_company || "Gepard Techs").trim();

    // Load existing alerts from database and fallback to prevent wiping footer_copyright, social_links or about_members
    const { data: existingRow } = await serverSupabase
      .from("platform_settings")
      .select("id, alerts")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const existingAlerts = existingRow?.alerts && typeof existingRow.alerts === "object" ? (existingRow.alerts as any) : {};
    const fallbackGeneral = await settingsService.getAllSettings();

    // Prepare alerts with parent_company and preserve all general_settings and footer_copyright
    const alerts = {
      ...existingAlerts,
      ...(typeof body.alerts === "object" ? body.alerts : {}),
      parent_company: parentComp,
      general_settings: {
        ...fallbackGeneral,
        ...(typeof existingAlerts.general_settings === "object" ? existingAlerts.general_settings : {}),
        ...(typeof body.alerts?.general_settings === "object" ? body.alerts.general_settings : {}),
        parent_company: parentComp,
      },
      footer_copyright: (typeof body.alerts?.footer_copyright === "object" && body.alerts.footer_copyright)
        ? body.alerts.footer_copyright
        : (existingAlerts.footer_copyright || existingAlerts.general_settings?.footer_copyright || fallbackGeneral.footer_copyright),
      social_links: (Array.isArray(body.alerts?.social_links))
        ? body.alerts.social_links
        : (existingAlerts.social_links || existingAlerts.general_settings?.social_links || fallbackGeneral.social_links),
      about_members: (Array.isArray(body.alerts?.about_members))
        ? body.alerts.about_members
        : (existingAlerts.about_members || existingAlerts.general_settings?.about_members || fallbackGeneral.about_members),
    };

    const ALLOWED_PLATFORM_COLS = new Set([
      "app_name", "interface_language", "system_timezone", "multi_business",
      "global_branch_sync", "api_maintenance", "logo_url", "primary_accent",
      "secondary_accent", "default_theme", "white_label", "base_currency",
      "universal_tax", "invoice_prefix", "automated_tax_receipts", "admin_2fa",
      "global_ip_guard", "hardware_key", "min_pass_length", "session_ttl",
      "alerts", "favicon_url", "tagline", "maintenance_mode", "maintenance_message"
    ]);

    const cleanPayload: Record<string, any> = {
      alerts,
      updated_at: new Date().toISOString(),
    };

    for (const [k, v] of Object.entries(body)) {
      if (ALLOWED_PLATFORM_COLS.has(k) && k !== "alerts") {
        cleanPayload[k] = v;
      }
    }

    if (cleanPayload.base_currency !== undefined && cleanPayload.base_currency !== null) {
      cleanPayload.base_currency = String(cleanPayload.base_currency).trim().toUpperCase() || "USD";
    }

    // Save base64 image data URLs to static files so they are permanent and fast in all browsers
    if (typeof cleanPayload.logo_url === "string" && cleanPayload.logo_url.startsWith("data:image")) {
      try {
        const base64Data = cleanPayload.logo_url.replace(/^data:image\/\w+;base64,/, "");
        const filePath = path.join(process.cwd(), "public", "uploads", "brand_logo.png");
        fs.writeFileSync(filePath, Buffer.from(base64Data, "base64"));
        fs.writeFileSync(path.join(process.cwd(), "public", "logo.png"), Buffer.from(base64Data, "base64"));
        cleanPayload.logo_url = "/uploads/brand_logo.png";
      } catch (err) {
        console.warn("Notice saving logo_url to file:", err);
      }
    }
    if (typeof cleanPayload.favicon_url === "string" && cleanPayload.favicon_url.startsWith("data:image")) {
      try {
        const base64Data = cleanPayload.favicon_url.replace(/^data:image\/\w+;base64,/, "");
        const filePath = path.join(process.cwd(), "public", "uploads", "brand_favicon.png");
        fs.writeFileSync(filePath, Buffer.from(base64Data, "base64"));
        fs.writeFileSync(path.join(process.cwd(), "public", "favicon.png"), Buffer.from(base64Data, "base64"));
        cleanPayload.favicon_url = "/uploads/brand_favicon.png";
      } catch (err) {
        console.warn("Notice saving favicon_url to file:", err);
      }
    }

    // 1. Update platform_settings with service role
    let updatedRow: any = null;
    let updateErr: any = null;

    if (existingRow?.id) {
      const resById = await serverSupabase
        .from("platform_settings")
        .update(cleanPayload)
        .eq("id", existingRow.id)
        .select("*")
        .maybeSingle();
      updatedRow = resById.data;
      updateErr = resById.error;
    } else {
      const resBySingleton = await serverSupabase
        .from("platform_settings")
        .update(cleanPayload)
        .eq("singleton", true)
        .select("*")
        .maybeSingle();
      updatedRow = resBySingleton.data;
      updateErr = resBySingleton.error;
    }

    if (updateErr || !updatedRow) {
      console.warn("Notice updating platform_settings directly, attempting upsert:", updateErr?.message);
      const upsertRes = await serverSupabase
        .from("platform_settings")
        .upsert(
          {
            ...cleanPayload,
            singleton: true,
          },
          { onConflict: "singleton" }
        )
        .select("*")
        .maybeSingle();

      if (upsertRes.error) {
        console.error("Failed to persist platform_settings to database:", upsertRes.error);
        return res.status(500).json({
          success: false,
          error: upsertRes.error.message || "Failed to persist platform settings.",
        });
      }
      updatedRow = upsertRes.data;
    }

    // Mirror to secondary database
    try {
      await bgSupabase.from("platform_settings").update(cleanPayload).eq("singleton", true);
    } catch {
      /* ignore secondary database error */
    }

    // 2. Also mirror to public_settings
    const ALLOWED_PUBLIC_COLS = new Set([
      "app_name", "tagline", "interface_language", "logo_url", "favicon_url",
      "primary_accent", "secondary_accent", "default_theme", "base_currency",
      "universal_tax", "invoice_prefix", "system_timezone", "maintenance_mode",
      "maintenance_message"
    ]);

    const publicPayload: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };
    for (const [k, v] of Object.entries(cleanPayload)) {
      if (ALLOWED_PUBLIC_COLS.has(k)) {
        publicPayload[k] = v;
      }
    }

    const { data: pubUpdated } = await serverSupabase
      .from("public_settings")
      .update(publicPayload)
      .neq("id", "00000000-0000-0000-0000-000000000000")
      .select("id");

    if (!pubUpdated || pubUpdated.length === 0) {
      await serverSupabase.from("public_settings").upsert({
        id: updatedRow?.id || existingRow?.id || "38210c01-351f-45f7-9916-fd258c765c8f",
        ...publicPayload,
      });
    }

    // 3. Reload settingsService from saved DB state (avoids stale second overwrite of platform_settings)
    await settingsService.reloadFromSupabase();

    const finalRow = updatedRow || cleanPayload;
    return res.json({
      success: true,
      settings: {
        ...finalRow,
        base_currency: String(finalRow.base_currency || cleanPayload.base_currency || "USD").trim().toUpperCase(),
        parent_company: parentComp,
      },
    });
  } catch (err: any) {
    console.error("Failed to save settings via /api/admin/settings:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Admin general settings save & retrieve (social media links, footer copyright, about page team)
app.get("/api/admin/general-settings", async (req: Request, res: Response) => {
  try {
    const { data: row, error: readErr } = await serverSupabase
      .from("platform_settings")
      .select("id, alerts")
      .limit(1)
      .maybeSingle();

    const fallback = await settingsService.getAllSettings();
    let settings = (!readErr && row?.alerts?.general_settings) ? { ...row.alerts.general_settings } : null;

    if (!settings) {
      settings = fallback;
    } else {
      // If Supabase general_settings exists but about_members is empty, restore from backup/fallback
      if ((!Array.isArray(settings.about_members) || settings.about_members.length === 0) && Array.isArray(fallback.about_members) && fallback.about_members.length > 0) {
        settings.about_members = fallback.about_members;
      }
      if (!Array.isArray(settings.social_links) || settings.social_links.length === 0) {
        if (Array.isArray(fallback.social_links) && fallback.social_links.length > 0) {
          settings.social_links = fallback.social_links;
        }
      }
    }

    return res.json({ success: true, settings });
  } catch (err: any) {
    try {
      const fallback = await settingsService.getAllSettings();
      return res.json({ success: true, settings: fallback });
    } catch {
      return res.status(500).json({ success: false, error: err?.message || "Failed to load general settings" });
    }
  }
});

app.post("/api/admin/general-settings", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const rawSettings = req.body?.settings || req.body || {};
    const parentComp = (rawSettings.parent_company || "Gepard Techs").toString().trim();

    const processedMembers = await Promise.all(
      (Array.isArray(rawSettings.about_members) ? rawSettings.about_members : []).map(async (m: any) => {
        let img = m.image_url || m.imageUrl || "";
        // If image is a base64 dataUrl, upload directly to Supabase storage bucket
        if (typeof img === "string" && img.startsWith("data:image/")) {
          try {
            let ext = "jpg";
            let base64Data = img;
            if (img.startsWith("data:image/png;base64,")) {
              ext = "png";
              base64Data = img.replace(/^data:image\/png;base64,/, "");
            } else if (img.startsWith("data:image/jpeg;base64,") || img.startsWith("data:image/jpg;base64,")) {
              ext = "jpg";
              base64Data = img.replace(/^data:image\/jpe?g;base64,/, "");
            } else if (img.startsWith("data:image/webp;base64,")) {
              ext = "webp";
              base64Data = img.replace(/^data:image\/webp;base64,/, "");
            } else {
              base64Data = img.replace(/^data:image\/[a-zA-Z+]+;base64,/, "");
            }
            const buf = Buffer.from(base64Data, "base64");
            const fName = `member_${(m.id || "mem").replace(/[^a-zA-Z0-9_-]/g, "_")}_${Date.now()}.${ext}`;
            const mimeType = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
            const { error: sErr } = await serverSupabase.storage
              .from("about_members")
              .upload(fName, buf, { contentType: mimeType, upsert: true });
            if (!sErr) {
              const { data: pData } = serverSupabase.storage.from("about_members").getPublicUrl(fName);
              if (pData?.publicUrl) {
                img = pData.publicUrl;
              }
            }
          } catch (uploadErr) {
            console.warn("Notice uploading member photo to Supabase storage during settings save:", uploadErr);
          }
        } else if (typeof img === "string" && (img.startsWith("/uploads/members/") || img.startsWith("uploads/members/"))) {
          try {
            const cleanPath = img.replace(/^\/?uploads\/members\//, "");
            const localFile = path.join(membersUploadDir, cleanPath);
            if (fs.existsSync(localFile)) {
              const fileBuf = fs.readFileSync(localFile);
              const ext = path.extname(cleanPath).replace(".", "") || "jpg";
              const mimeType = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
              const { error: sErr } = await serverSupabase.storage
                .from("about_members")
                .upload(cleanPath, fileBuf, { contentType: mimeType, upsert: true });
              if (!sErr) {
                const { data: pData } = serverSupabase.storage.from("about_members").getPublicUrl(cleanPath);
                if (pData?.publicUrl) {
                  img = pData.publicUrl;
                }
              }
            }
          } catch (e) {
            console.warn("Notice syncing local member photo to Supabase storage:", e);
          }
        }
        return {
          ...m,
          image_url: img,
          imageUrl: img,
        };
      })
    );

    const normalizedSettings = {
      parent_company: parentComp,
      social_links: Array.isArray(rawSettings.social_links) ? rawSettings.social_links : [],
      footer_copyright: {
        text: typeof rawSettings.footer_copyright?.text === "string" ? rawSettings.footer_copyright.text : "",
        wordUrls: Array.isArray(rawSettings.footer_copyright?.wordUrls) ? rawSettings.footer_copyright.wordUrls : [],
      },
      about_members: processedMembers,
    };

    const { data: row } = await serverSupabase
      .from("platform_settings")
      .select("id, alerts")
      .limit(1)
      .maybeSingle();

    const existingAlerts = row?.alerts && typeof row.alerts === "object" ? { ...(row.alerts as any) } : {};
    const nextAlerts = {
      ...existingAlerts,
      parent_company: parentComp,
      general_settings: normalizedSettings,
      footer_copyright: normalizedSettings.footer_copyright,
      social_links: normalizedSettings.social_links,
      about_members: normalizedSettings.about_members,
    };

    if (row?.id) {
      await serverSupabase
        .from("platform_settings")
        .update({ alerts: nextAlerts, updated_at: new Date().toISOString() })
        .eq("id", row.id);
    } else {
      await serverSupabase
        .from("platform_settings")
        .upsert(
          { singleton: true, alerts: nextAlerts, updated_at: new Date().toISOString() },
          { onConflict: "singleton" }
        );
    }

    // Keep settingsService in memory and disk backup updated
    await settingsService.updateAllSettings({
      parent_company: parentComp,
      social_links: normalizedSettings.social_links,
      footer_copyright: normalizedSettings.footer_copyright,
      about_members: normalizedSettings.about_members,
    });

    return res.json({ success: true, settings: normalizedSettings });
  } catch (err: any) {
    console.error("Failed to save general settings via /api/admin/general-settings:", err);
    return res.status(500).json({ success: false, error: err?.message || "Failed to save general settings" });
  }
});

// Admin email template custom configs (persisted to platform_settings.alerts.email_template_configs and file backup)
app.get("/api/admin/email-template-configs", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { data: row } = await serverSupabase
      .from("platform_settings")
      .select("id, alerts")
      .limit(1)
      .maybeSingle();

    let configs: Record<string, any> = (row?.alerts as any)?.email_template_configs || {};
    if (!configs || Object.keys(configs).length === 0) {
      try {
        if (fs.existsSync("./data/email_template_configs.json")) {
          configs = JSON.parse(fs.readFileSync("./data/email_template_configs.json", "utf-8"));
        }
      } catch (_e) {
        // Ignore file read error
      }
    }

    return res.json({ success: true, configs });
  } catch (err: any) {
    let fallback = {};
    try {
      if (fs.existsSync("./data/email_template_configs.json")) {
        fallback = JSON.parse(fs.readFileSync("./data/email_template_configs.json", "utf-8"));
      }
    } catch (_e) {
      // Ignore fallback read error
    }
    return res.json({ success: true, configs: fallback });
  }
});

app.post("/api/admin/email-template-configs", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const newConfigs: Record<string, any> = body.configs || (body.template_id ? { [body.template_id]: body.config } : body);

    const { data: row } = await serverSupabase
      .from("platform_settings")
      .select("id, alerts")
      .limit(1)
      .maybeSingle();

    const existingAlerts = row?.alerts && typeof row.alerts === "object" ? { ...(row.alerts as any) } : {};
    const mergedConfigs = {
      ...(existingAlerts.email_template_configs || {}),
      ...newConfigs,
    };

    existingAlerts.email_template_configs = mergedConfigs;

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

    try {
      fs.writeFileSync("./data/email_template_configs.json", JSON.stringify(mergedConfigs, null, 2), "utf-8");
    } catch (_e) {
      // Ignore backup file write error
    }

    return res.json({ success: true, configs: mergedConfigs });
  } catch (err: any) {
    console.error("Failed to save email template configs:", err);
    return res.status(500).json({ success: false, error: err?.message || "Failed to save email template configs" });
  }
});

// ============================================================
// ADMIN CORE DATA MANAGEMENT (Business & Product Categories, Pricing, Invoices, Refunds, Payments, Plan Activation)
// ============================================================

// 1. Business Categories
app.get("/api/admin/business-categories", async (_req: Request, res: Response) => {
  try {
    const [{ data: cats, error: catErr }, { data: notes }] = await Promise.all([
      serverSupabase.from("business_categories").select("*").order("created_at", { ascending: false }),
      serverSupabase.from("business_category_internal").select("category_id, internal_description"),
    ]);
    if (catErr) return res.status(500).json({ success: false, error: catErr.message });
    const noteMap: Record<string, string | null> = {};
    (notes || []).forEach((n: any) => { noteMap[n.category_id] = n.internal_description; });
    const categories = (cats || []).map((c: any) => ({
      ...c,
      internal_description: noteMap[c.id] || null,
    }));
    try {
      uomService.seedMappingsForCategories(categories);
    } catch {
      /* ignore uom mapping error */
    }
    return res.json({ success: true, categories });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/admin/business-categories", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { id, name, industry_type, status, enabled_modules, enabled_features, default_tax, currency, stock_alert_limit, internal_description } = req.body || {};
    if (!name || !name.trim()) return res.status(400).json({ success: false, error: "Name is required" });
    const authUser = await getAuthenticatedUser(req);
    const createdBy = authUser?.id || "a375b057-debe-4239-9549-9f83b5557df2";
    const payload: any = {
      name: name.trim(),
      industry_type: industry_type || "general",
      status: status || "active",
      enabled_modules: Array.isArray(enabled_modules) ? enabled_modules : ["dashboard", "inventory"],
      enabled_features: Array.isArray(enabled_features) ? enabled_features : [],
      default_tax: Number(default_tax) || 0,
      currency: currency || "USD",
      stock_alert_limit: Number(stock_alert_limit) || 10,
      created_by_user_id: createdBy,
      updated_at: new Date().toISOString(),
    };
    let savedCat: any;
    if (id) {
      const { data, error } = await serverSupabase.from("business_categories").update(payload).eq("id", id).select().maybeSingle();
      if (error) return res.status(500).json({ success: false, error: error.message });
      savedCat = data;
    } else {
      const { data, error } = await serverSupabase.from("business_categories").insert(payload).select().maybeSingle();
      if (error) return res.status(500).json({ success: false, error: error.message });
      savedCat = data;
    }
    if (savedCat?.id && internal_description !== undefined) {
      await serverSupabase.from("business_category_internal").upsert({
        category_id: savedCat.id,
        internal_description: internal_description || null,
        updated_at: new Date().toISOString(),
      }, { onConflict: "category_id" });
    }
    return res.json({ success: true, category: { ...savedCat, internal_description } });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.delete("/api/admin/business-categories/:id", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    // Unlink any businesses referencing this category first so foreign key doesn't fail
    await serverSupabase.from("businesses").update({ category_id: null }).eq("category_id", id);
    await Promise.allSettled([
      serverSupabase.from("business_category_internal").delete().eq("category_id", id),
      serverSupabase.from("business_categories").delete().eq("id", id),
    ]);
    return res.json({ success: true, id });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ============================================================
// AGENT REGISTRY BACKEND (Step 08 — 29-Agent Master Registry)
// ============================================================

// 1. Get all registered agents (Supports status & category filtering, authorized admin/operator only)
app.get("/api/agents", async (req: Request, res: Response) => {
  try {
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:read");
    if (!user) return;
    const status = req.query.status as any;
    const categoryId = req.query.categoryId as string | undefined;
    const agents = agentRegistryService.getAllAgents({ status, categoryId });
    return res.json({ success: true, count: agents.length, agents });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 2. Get registry version and metrics (Authorized admin/operator only)
app.get("/api/agents/version", async (req: Request, res: Response) => {
  try {
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:read");
    if (!user) return;
    const info = agentRegistryService.getRegistryVersionInfo();
    const integrity = agentRegistryService.validateRegistryIntegrity();
    return res.json({ success: true, ...info, integrity });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 3. Get all Category-to-Agent 1:1 associations (Authorized admin/operator only)
app.get("/api/agents/associations", async (req: Request, res: Response) => {
  try {
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:read");
    if (!user) return;
    const associations = agentRegistryService.getAllAssociations();
    return res.json({ success: true, count: associations.length, associations });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 4. Get primary agent for a category (Authorized admin/operator only; tenant users resolve via /api/ai/agent-context)
app.get("/api/agents/category/:categoryId", async (req: Request, res: Response) => {
  try {
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:read");
    if (!user) return;
    const { categoryId } = req.params;
    const agent = agentRegistryService.getPrimaryAgentForCategory(categoryId);
    if (!agent) {
      return res.status(404).json({ success: false, error: `No active primary agent found for category '${categoryId}'.` });
    }
    return res.json({ success: true, agent });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 5. Get agent by permanent ID (e.g. AGT-001) or internal UUID (Authorized admin/operator only)
app.get("/api/agents/:agentId", async (req: Request, res: Response, next) => {
  try {
    const { agentId } = req.params;
    if (["executions", "audit-events", "version", "associations", "contracts", "configurations", "cafe", "restaurant", "fast-food"].includes(agentId)) {
      return next();
    }
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:read");
    if (!user) return;
    const agent = agentRegistryService.getAgentById(agentId);
    if (!agent) {
      return res.status(404).json({ success: false, error: `Agent '${agentId}' not found in registry.` });
    }
    return res.json({ success: true, agent });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 6. Get agent configuration (Authorized admin/operator only)
app.get("/api/agents/:agentId/configuration", async (req: Request, res: Response) => {
  try {
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:read");
    if (!user) return;
    const { agentId } = req.params;
    const config = agentRegistryService.getAgentConfiguration(agentId);
    if (!config) {
      return res.status(404).json({ success: false, error: `Configuration for agent '${agentId}' not found.` });
    }
    return res.json({ success: true, agent_id: agentId, configuration: config });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 7. Get agent change history / audit trail (Authorized platform admin only)
app.get("/api/agents/:agentId/history", async (req: Request, res: Response) => {
  try {
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:view_audit");
    if (!user) return;
    const { agentId } = req.params;
    const history = agentRegistryService.getAuditHistory(agentId);
    return res.json({ success: true, agent_id: agentId, history });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 8. Update agent lifecycle status (Authorized platform admin only)
app.patch("/api/agents/:agentId/status", async (req: Request, res: Response) => {
  try {
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:manage_lifecycle");
    if (!user) return;
    const { agentId } = req.params;
    const { status, reason } = req.body || {};
    if (!status) {
      return res.status(400).json({ success: false, error: "Lifecycle status is required." });
    }
    const result = agentRegistryService.updateAgentStatus({
      agentId,
      newStatus: status,
      actorId: user.userId,
      actorEmail: user.email,
      reason,
    });
    if (!result.success) {
      return res.status(400).json(result);
    }
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 9. Update agent configuration & capabilities (Authorized platform admin only)
app.patch("/api/agents/:agentId/configuration", async (req: Request, res: Response) => {
  try {
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:manage_config");
    if (!user) return;
    const { agentId } = req.params;
    const { configuration, capabilities, permissions, reason } = req.body || {};
    const result = agentRegistryService.updateAgentConfiguration({
      agentId,
      configuration,
      capabilities,
      permissions,
      actorId: user.userId,
      actorEmail: user.email,
      reason,
    });
    if (!result.success) {
      return res.status(400).json(result);
    }
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// ============================================================
// AGENT CONFIGURATION FRAMEWORK API (Step 12)
// ============================================================

// 1. Get all configuration schemas (Precedence: before :agentId subroutes, Authorized admin only)
app.get("/api/agents/configurations/schemas", async (req: Request, res: Response) => {
  try {
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:read");
    if (!user) return;
    const schemas = Array.from(CANONICAL_AGENT_SCHEMAS.values());
    return res.json({ success: true, count: schemas.length, schemas });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 2. Get configuration schema for specific agent (Authorized admin only)
app.get("/api/agents/:agentId/schema", async (req: Request, res: Response) => {
  try {
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:read");
    if (!user) return;
    const { agentId } = req.params;
    const schema = agentConfigurationService.getSchema(agentId);
    return res.json({ success: true, agent_id: agentId, schema });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 3. Validate candidate configuration against agent schema (Authorized config admin only)
app.post("/api/agents/:agentId/configuration/validate", async (req: Request, res: Response) => {
  try {
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:manage_config");
    if (!user) return;
    const { agentId } = req.params;
    const { configuration } = req.body || {};
    const result = agentConfigurationService.validateConfiguration(configuration, agentId);
    return res.json({ success: result.is_valid, ...result });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 4. Resolve effective configuration snapshot for an agent & business context
app.get("/api/agents/:agentId/configuration/effective", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { agentId } = req.params;
    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);
    const version = req.query.version as string | undefined;

    if (!businessId) {
      return res.status(400).json({ success: false, error: "business_id is required to resolve effective configuration snapshot." });
    }

    const snapshot = await agentConfigurationService.resolveEffectiveConfiguration({
      agentId,
      businessId,
      version,
      caller: {
        userId: user.userId,
        email: user.email,
        isPlatformAdmin: user.isPlatformAdmin,
      },
    });

    return res.json({ success: true, snapshot });
  } catch (err: any) {
    const msg = String(err?.message || "");
    const status = /access denied|unauthorized|not a member|forbidden|belongs/i.test(msg) ? 403 : 400;
    return res.status(status).json({ success: false, error: redactSensitiveText(msg) });
  }
});

// 5. Get organization-level configuration override for an agent
app.get("/api/agents/:agentId/overrides", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { agentId } = req.params;
    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);

    if (!businessId) {
      return res.status(400).json({ success: false, error: "business_id is required." });
    }

    const override = await agentConfigurationService.getOrganizationOverride(businessId, agentId, {
      userId: user.userId,
      isPlatformAdmin: user.isPlatformAdmin,
    });

    return res.json({ success: true, override });
  } catch (err: any) {
    const msg = String(err?.message || "");
    const status = /access denied|unauthorized|not a member|forbidden|belongs/i.test(msg) ? 403 : 400;
    return res.status(status).json({ success: false, error: redactSensitiveText(msg) });
  }
});

// 6. Save/update organization-level configuration override for an agent
app.post("/api/agents/:agentId/overrides", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { agentId } = req.params;
    const {
      business_id,
      display_name_override,
      response_style_override,
      response_detail_level_override,
      execution_timeout_override,
      disabled_capabilities_override,
      restricted_tool_ids_override,
      custom_parameters,
    } = req.body || {};

    const targetBusinessId = business_id || (req.headers["x-business-id"] as string);
    if (!targetBusinessId) {
      return res.status(400).json({ success: false, error: "business_id is required." });
    }

    const override = await agentConfigurationService.saveOrganizationOverride(
      {
        businessId: targetBusinessId,
        agentId,
        displayNameOverride: display_name_override,
        responseStyleOverride: response_style_override,
        responseDetailLevelOverride: response_detail_level_override,
        executionTimeoutOverride: execution_timeout_override,
        disabledCapabilitiesOverride: disabled_capabilities_override,
        restrictedToolIdsOverride: restricted_tool_ids_override,
        customParameters: custom_parameters,
      },
      {
        userId: user.userId,
        email: user.email,
        isPlatformAdmin: user.isPlatformAdmin,
      }
    );

    return res.json({ success: true, override });
  } catch (err: any) {
    const msg = String(err?.message || "");
    const status = /access denied|unauthorized|not a member|forbidden|belongs/i.test(msg) ? 403 : 400;
    return res.status(status).json({ success: false, error: redactSensitiveText(msg) });
  }
});

// 7. Delete organization-level configuration override for an agent
app.delete("/api/agents/:agentId/overrides", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { agentId } = req.params;
    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);

    if (!businessId) {
      return res.status(400).json({ success: false, error: "business_id is required." });
    }

    const result = await agentConfigurationService.deleteOrganizationOverride(businessId, agentId, {
      userId: user.userId,
      email: user.email,
      isPlatformAdmin: user.isPlatformAdmin,
    });

    return res.json(result);
  } catch (err: any) {
    const msg = String(err?.message || "");
    const status = /access denied|unauthorized|not a member|forbidden|belongs/i.test(msg) ? 403 : 400;
    return res.status(status).json({ success: false, error: redactSensitiveText(msg) });
  }
});

// ============================================================
// AGENT VERSIONING OPERATIONS (Step 09 — Configuration Snapshots & Controlled Rollback)
// ============================================================

// Contract Version Definitions (Registered before :agentId parameter, Authorized admin only)
app.get("/api/agents/contracts/versions", async (req: Request, res: Response) => {
  try {
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:read");
    if (!user) return;
    const contracts = agentRegistryService.getContractVersions();
    return res.json({ success: true, count: contracts.length, contracts });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 10. Get all configuration version records for an agent (Authorized admin only)
app.get("/api/agents/:agentId/versions", async (req: Request, res: Response) => {
  try {
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:read");
    if (!user) return;
    const { agentId } = req.params;
    const history = agentVersioningService.getAgentVersionHistory(agentId);
    const active = agentVersioningService.getActiveVersion(agentId);
    return res.json({ success: true, agent_id: agentId, total: history.length, active_version: active?.version, versions: history });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 11. Get specific configuration version snapshot for an agent (Authorized admin only)
app.get("/api/agents/:agentId/versions/:version", async (req: Request, res: Response) => {
  try {
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:read");
    if (!user) return;
    const { agentId, version } = req.params;
    const record = agentVersioningService.getAgentVersion(agentId, version);
    if (!record) {
      return res.status(404).json({ success: false, error: `Version '${version}' not found for agent '${agentId}'.` });
    }
    return res.json({ success: true, version_record: record });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 12. Compare two configuration versions of an agent (Structured Diff, Authorized admin only)
app.get("/api/agents/:agentId/compare", async (req: Request, res: Response) => {
  try {
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:read");
    if (!user) return;
    const { agentId } = req.params;
    const fromVersion = req.query.from as string;
    const toVersion = req.query.to as string;

    if (!fromVersion || !toVersion) {
      return res.status(400).json({ success: false, error: "Query parameters 'from' and 'to' are required." });
    }

    const diff = agentVersioningService.compareVersions(agentId, fromVersion, toVersion);
    if (!diff) {
      return res.status(404).json({ success: false, error: `Could not compare: One or both versions not found for agent '${agentId}'.` });
    }
    return res.json({ success: true, comparison: diff });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 13. Create a new configuration version (Validated Draft, Authorized Platform Admin only)
app.post("/api/agents/:agentId/versions", async (req: Request, res: Response) => {
  try {
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:manage_versions");
    if (!user) return;
    const { agentId } = req.params;
    const { version, contractVersion, changeType, changeSummary, configuration, capabilities, permissions } = req.body || {};

    if (!version || !changeType) {
      return res.status(400).json({ success: false, error: "Fields 'version' and 'changeType' (major|minor|patch) are required." });
    }

    const result = agentVersioningService.createVersion({
      agentId,
      version,
      contractVersion,
      changeType,
      changeSummary: changeSummary || `Version ${version} created`,
      configuration: configuration || {},
      capabilities,
      permissions,
      actorId: user.userId,
      actorEmail: user.email,
    });

    if (!result.success) {
      return res.status(400).json(result);
    }
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 14. Approve a validated version (Authorized Platform Admin only)
app.post("/api/agents/:agentId/versions/:version/approve", async (req: Request, res: Response) => {
  try {
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:manage_versions");
    if (!user) return;
    const { agentId, version } = req.params;
    const { notes } = req.body || {};

    const result = agentVersioningService.approveVersion({
      agentId,
      version,
      actorId: user.userId,
      actorEmail: user.email,
      notes,
    });

    if (!result.success) {
      return res.status(400).json(result);
    }
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 15. Activate an approved version (Authorized Platform Admin only)
app.post("/api/agents/:agentId/versions/:version/activate", async (req: Request, res: Response) => {
  try {
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:manage_versions");
    if (!user) return;
    const { agentId, version } = req.params;
    const { reason } = req.body || {};

    const result = agentVersioningService.activateVersion({
      agentId,
      version,
      actorId: user.userId,
      actorEmail: user.email,
      reason,
    });

    if (!result.success) {
      return res.status(400).json(result);
    }
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 16. Controlled Rollback to a historical version (Creates NEW version record, Authorized Platform Admin only)
app.post("/api/agents/:agentId/rollback", async (req: Request, res: Response) => {
  try {
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:manage_versions");
    if (!user) return;
    const { agentId } = req.params;
    const { targetVersion, rollbackReason } = req.body || {};

    if (!targetVersion || !rollbackReason) {
      return res.status(400).json({ success: false, error: "Both 'targetVersion' and 'rollbackReason' are required for rollback accountability." });
    }

    const result = agentVersioningService.rollbackVersion({
      agentId,
      targetVersion,
      rollbackReason,
      actorId: user.userId,
      actorEmail: user.email,
    });

    if (!result.success) {
      return res.status(400).json(result);
    }
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// ==========================================
// SHARED TOOL GATEWAY ENDPOINTS (STEP 10)
// ==========================================

// 1. Tool Discovery: List permitted tools filtered by caller's agent, business, and category
app.get("/api/tools", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const agentId = req.query.agentId as string | undefined;
    const businessId = (req.query.businessId as string) || (req.headers["x-business-id"] as string);
    const moduleId = req.query.moduleId as string | undefined;
    const category = req.query.category as string | undefined;

    if (!user.isPlatformAdmin) {
      if (!businessId) {
        return res.status(400).json({ success: false, error: "businessId is required." });
      }
      const orgAuth = await organizationAuthService.authorizeOrganizationAccess({
        userId: user.userId,
        businessId,
      });
      if (!orgAuth.allowed) {
        return res.status(403).json({ success: false, error: orgAuth.reason || "Organization access denied." });
      }
    }

    const tools = await toolGatewayService.discoverTools({
      agent_id: agentId,
      business_id: businessId,
      user_id: user.userId,
      module_id: moduleId,
      category,
    });

    return res.json({
      success: true,
      count: tools.length,
      tools,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 2. Tool Invocation: Secure, multi-layer validated tool execution
app.post("/api/tools/invoke", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({
        success: false,
        error: { code: "UNAUTHENTICATED", message: "Missing or invalid authentication credentials." },
      });
    }

    const {
      tool_id,
      tool_version,
      parameters,
      agent_id,
      agent_version,
      contract_version,
      business_id,
      correlation_id,
    } = req.body || {};

    const targetBusinessId = business_id || (req.headers["x-business-id"] as string);
    const requestId = (req.headers["x-request-id"] as string) || `req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const execContext = {
      agent_id: agent_id || "",
      agent_version: agent_version || "",
      contract_version: contract_version || "1.0",
      business_id: targetBusinessId || "",
      actor_id: user.userId,
      actor_email: user.email,
      is_platform_admin: user.isPlatformAdmin,
      request_id: requestId,
      correlation_id: correlation_id || requestId,
    };

    const invocationResponse = await toolGatewayService.invokeTool(
      {
        tool_id,
        tool_version,
        parameters: parameters || {},
      },
      execContext
    );

    // Map error code to appropriate HTTP status while maintaining structured envelope
    let statusCode = 200;
    if (!invocationResponse.success) {
      switch (invocationResponse.error?.code) {
        case "UNAUTHENTICATED":
          statusCode = 401;
          break;
        case "ORGANIZATION_ACCESS_DENIED":
        case "CATEGORY_ACCESS_DENIED":
        case "TOOL_NOT_ALLOWED":
        case "RESOURCE_ACCESS_DENIED":
          statusCode = 403;
          break;
        case "TOOL_NOT_FOUND":
          statusCode = 404;
          break;
        case "APPROVAL_REQUIRED":
          statusCode = 202; // Accepted / Pending Approval
          break;
        case "RATE_LIMIT_EXCEEDED":
          statusCode = 429;
          break;
        case "EXECUTION_TIMEOUT":
          statusCode = 504;
          break;
        case "INVALID_REQUEST":
        case "VERSION_INCOMPATIBLE":
        case "AGENT_NOT_REGISTERED":
        case "AGENT_INACTIVE":
        case "TOOL_INACTIVE":
        default:
          statusCode = 400;
          break;
      }
    }

    return res.status(statusCode).json(invocationResponse);
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: { code: "EXECUTION_FAILED", message: err.message },
    });
  }
});

// 4. List Pending Approvals for a business
app.get("/api/tools/approvals", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const businessId = (req.query.businessId as string) || (req.headers["x-business-id"] as string);
    const status = req.query.status as any;

    if (!businessId && !user.isPlatformAdmin) {
      return res.status(400).json({ success: false, error: "businessId is required." });
    }

    if (businessId && !user.isPlatformAdmin) {
      const auth = await organizationAuthService.authorizeOrganizationAccess({
        userId: user.userId,
        businessId,
        requiredRole: "manager",
      });
      if (!auth.allowed) {
        return res.status(403).json({ success: false, error: auth.reason });
      }
    }

    const approvals = toolGatewayService.listApprovals({ businessId, status });
    return res.json({ success: true, count: approvals.length, approvals });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 5. Decide (Approve / Reject) a pending tool approval
app.post("/api/tools/approvals/:approvalId/decide", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const { approvalId } = req.params;
    const { decision, reason } = req.body || {};

    if (!decision || (decision !== "approved" && decision !== "rejected")) {
      return res.status(400).json({ success: false, error: "Decision must be 'approved' or 'rejected'." });
    }

    const result = await toolGatewayService.decideApproval({
      approvalId,
      decision,
      approverUserId: user.userId,
      approverEmail: user.email,
      decisionReason: reason,
      isPlatformAdmin: user.isPlatformAdmin,
    });

    if (!result.success) {
      const status = /access denied|unauthorized|forbidden|role|not a member/i.test(result.error || "") ? 403 : 400;
      return res.status(status).json(result);
    }

    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 6. Tool Execution Audit History
app.get("/api/tools/audit", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }

    const businessId = (req.query.businessId as string) || (req.headers["x-business-id"] as string);
    const agentId = req.query.agentId as string | undefined;
    const toolId = req.query.toolId as string | undefined;
    const status = req.query.status as string | undefined;
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));

    if (!businessId && !user.isPlatformAdmin) {
      return res.status(400).json({ success: false, error: "businessId is required." });
    }

    if (businessId && !user.isPlatformAdmin) {
      const auth = await organizationAuthService.authorizeOrganizationAccess({
        userId: user.userId,
        businessId,
        requiredRole: "manager",
      });
      if (!auth.allowed) {
        return res.status(403).json({ success: false, error: auth.reason });
      }
    }

    const audit = toolGatewayService.getAuditHistory({
      businessId,
      agentId,
      toolId,
      status,
      limit,
    });

    return res.json({ success: true, count: audit.length, audit });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 6. Tool Definition: Get contract schema for a specific tool (placed after specific subroutes)
app.get("/api/tools/:toolId", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }

    if (!user.isPlatformAdmin) {
      const businessId = (req.query.businessId as string) || (req.headers["x-business-id"] as string);
      if (!businessId) {
        return res.status(400).json({ success: false, error: "businessId is required." });
      }
      const orgAuth = await organizationAuthService.authorizeOrganizationAccess({
        userId: user.userId,
        businessId,
      });
      if (!orgAuth.allowed) {
        return res.status(403).json({ success: false, error: orgAuth.reason || "Organization access denied." });
      }
    }

    const { toolId } = req.params;
    const tool = toolGatewayService.getToolById(toolId);
    if (!tool) {
      return res.status(404).json({ success: false, error: `Tool '${toolId}' not found.` });
    }
    return res.json({ success: true, tool });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// ==========================================
// STEP 11: AGENT EXECUTION & AUDIT LOGGING API
// ==========================================

// 1. Submit Agent Execution
app.post("/api/agents/executions", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({
        success: false,
        error: { code: "UNAUTHENTICATED", message: "Missing or invalid authentication credentials." },
      });
    }

    const {
      agent_id,
      business_id,
      task_type,
      task_input,
      requested_tool_ids,
      agent_version,
      contract_version,
      idempotency_key,
      correlation_id,
      timeout_ms,
    } = req.body || {};

    const targetBusinessId = business_id || (req.headers["x-business-id"] as string);

    const result = await agentExecutionEngine.submitExecution(
      {
        agent_id,
        business_id: targetBusinessId,
        task_type,
        task_input,
        requested_tool_ids,
        agent_version,
        contract_version,
        idempotency_key,
        correlation_id,
        timeout_ms,
      },
      {
        userId: user.userId,
        email: user.email,
        isPlatformAdmin: user.isPlatformAdmin,
      }
    );

    const isSuccess =
      result.execution.status === "completed" ||
      result.execution.status === "awaiting_approval" ||
      result.execution.status === "running";

    let httpStatus = 200;
    if (result.execution.status === "rejected") {
      switch (result.execution.failure_code) {
        case "authorization_error":
        case "category_error":
        case "configuration_error":
          httpStatus = 403;
          break;
        case "rate_limit_error":
          httpStatus = 429;
          break;
        default:
          httpStatus = 400;
          break;
      }
    }

    return res.status(httpStatus).json({
      success: isSuccess,
      is_idempotent_replay: Boolean(result.is_idempotent_replay),
      in_progress: Boolean(result.in_progress),
      execution: result.execution,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 2. Execution Observability Metrics (Precedence: before /:executionId)
app.get("/api/agents/executions/metrics", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);
    if (!businessId) {
      return res.status(400).json({ success: false, error: "business_id is required" });
    }

    const metrics = await agentExecutionEngine.getExecutionMetrics(businessId, {
      userId: user.userId,
      isPlatformAdmin: user.isPlatformAdmin,
    });

    return res.json({ success: true, metrics });
  } catch (err: any) {
    const msg = String(err?.message || "");
    const status = /access denied|unauthorized|not a member|forbidden/i.test(msg) ? 403 : 500;
    return res.status(status).json({ success: false, error: redactSensitiveText(msg) });
  }
});

// 3. List Executions with Filtering and Pagination
app.get("/api/agents/executions", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);
    if (!businessId) {
      return res.status(400).json({ success: false, error: "business_id is required" });
    }

    const filter = {
      business_id: businessId,
      agent_id: req.query.agent_id as string | undefined,
      category_id: req.query.category_id as string | undefined,
      status: req.query.status as any,
      task_type: req.query.task_type as any,
      requesting_user_id: req.query.requesting_user_id as string | undefined,
      start_date: req.query.start_date as string | undefined,
      end_date: req.query.end_date as string | undefined,
      limit: req.query.limit ? Number(req.query.limit) : 50,
      offset: req.query.offset ? Number(req.query.offset) : 0,
    };

    const result = await agentExecutionEngine.listExecutions(filter, {
      userId: user.userId,
      isPlatformAdmin: user.isPlatformAdmin,
    });

    return res.json({ success: true, ...result });
  } catch (err: any) {
    const msg = String(err?.message || "");
    const status = /access denied|unauthorized|not a member|forbidden/i.test(msg) ? 403 : 500;
    return res.status(status).json({ success: false, error: redactSensitiveText(msg) });
  }
});

// 4. Retrieve Specific Execution by ID
app.get("/api/agents/executions/:executionId", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { executionId } = req.params;
    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);

    if (!user.isPlatformAdmin) {
      if (!businessId) {
        return res.status(400).json({ success: false, error: "business_id is required." });
      }
      const orgAuth = await organizationAuthService.authorizeOrganizationAccess({
        userId: user.userId,
        businessId,
      });
      if (!orgAuth.allowed) {
        return res.status(403).json({ success: false, error: orgAuth.reason || "Organization access denied." });
      }
    }

    const execution = agentExecutionEngine.getExecutionById(executionId, businessId, user.isPlatformAdmin);
    if (!execution) {
      return res.status(404).json({ success: false, error: `Execution '${executionId}' not found or access denied.` });
    }

    return res.json({ success: true, execution });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 5. Cancel an Active or Pending Execution
app.post("/api/agents/executions/:executionId/cancel", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { executionId } = req.params;
    const { business_id, reason } = req.body || {};
    const targetBusinessId = business_id || (req.headers["x-business-id"] as string);

    const result = await agentExecutionEngine.cancelExecution({
      executionId,
      businessId: targetBusinessId,
      userId: user.userId,
      reason,
      isPlatformAdmin: user.isPlatformAdmin,
    });

    if (result.error) {
      const status = /access denied|unauthorized|not a member|forbidden/i.test(result.error) ? 403 : 400;
      return res.status(status).json({ success: false, error: result.error });
    }

    return res.json({ success: true, execution: result.execution });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 6. Resume Execution Awaiting Approval
app.post("/api/agents/executions/:executionId/resume", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { executionId } = req.params;
    const { approval_id, decision, notes } = req.body || {};

    if (!approval_id) {
      return res.status(400).json({ success: false, error: "approval_id is required." });
    }

    const result = await agentExecutionEngine.resumeApprovedExecution({
      executionId,
      approvalId: approval_id,
      decision: decision === "rejected" ? "rejected" : "approved",
      notes,
      caller: {
        userId: user.userId,
        email: user.email,
        isPlatformAdmin: user.isPlatformAdmin,
      },
    });

    if (result.error) {
      const status = /access denied|unauthorized|not a member|forbidden/i.test(result.error) ? 403 : 400;
      return res.status(status).json({ success: false, error: result.error });
    }

    return res.json({ success: true, execution: result.execution });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 7. Verify Audit Ledger Cryptographic Integrity (Precedence: before /audit-events)
app.get("/api/agents/audit-events/integrity", async (req: Request, res: Response) => {
  try {
    const user = await requireLegacyAgentAdminPermission(req, res, "agents:view_audit");
    if (!user) return;

    const verification = agentAuditService.verifyAuditIntegrity();
    return res.json({ success: true, verification });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 8. Query Centralized Audit Events
app.get("/api/agents/audit-events", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);
    if (!businessId) {
      return res.status(400).json({ success: false, error: "business_id is required." });
    }

    const filter = {
      business_id: businessId,
      agent_id: req.query.agent_id as string | undefined,
      category_id: req.query.category_id as string | undefined,
      execution_id: req.query.execution_id as string | undefined,
      event_category: req.query.event_category as any,
      event_type: req.query.event_type as string | undefined,
      actor_id: req.query.actor_id as string | undefined,
      target_id: req.query.target_id as string | undefined,
      start_date: req.query.start_date as string | undefined,
      end_date: req.query.end_date as string | undefined,
      limit: req.query.limit ? Number(req.query.limit) : 50,
      offset: req.query.offset ? Number(req.query.offset) : 0,
    };

    const result = await agentAuditService.getAuditEvents(filter, {
      userId: user.userId,
      isPlatformAdmin: user.isPlatformAdmin,
    });

    return res.json({ success: true, ...result });
  } catch (err: any) {
    const msg = String(err?.message || "");
    const status = /access denied|unauthorized|not a member|forbidden/i.test(msg) ? 403 : 500;
    return res.status(status).json({ success: false, error: redactSensitiveText(msg) });
  }
});

// ==========================================
// STEP 13 — CAFE AGENT (AGT-019) PILOT ROUTES
// ==========================================

// 1. Get Cafe Agent Pilot Status & Metadata
app.get("/api/agents/cafe/status", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }
    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);
    if (!user.isPlatformAdmin) {
      if (!businessId) {
        return res.status(400).json({ success: false, error: "business_id is required" });
      }
      const auth = await cafeAgentService.validateAccess({
        userId: user.userId,
        businessId,
        isPlatformAdmin: false,
      });
      if (!auth.allowed) {
        return res.status(403).json({ success: false, error: auth.reason });
      }
    }
    const status = await cafeAgentService.getPilotStatus(businessId);
    return res.json({ success: true, ...status });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 2. Execute Specialized Cafe Task
app.post("/api/agents/cafe/execute", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { business_id, query, task_type, product_id, variant_name, timeframe, correlation_id } = req.body || {};
    if (!business_id) {
      return res.status(400).json({ success: false, error: "business_id is required" });
    }

    const payload = await cafeAgentService.executeTask(
      {
        business_id,
        query: query || "",
        task_type,
        product_id,
        variant_name,
        timeframe,
        correlation_id,
      },
      {
        userId: user.userId,
        email: user.email,
        isPlatformAdmin: user.isPlatformAdmin,
      }
    );

    const httpStatus = payload.response_status === "error" ? 403 : 200;
    return res.status(httpStatus).json(payload);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 3. Conversational Cafe Chat Query
app.post("/api/agents/cafe/chat", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { business_id, query, language, product_id, variant_name, timeframe } = req.body || {};
    if (!business_id) {
      return res.status(400).json({ success: false, error: "business_id is required" });
    }
    if (!query) {
      return res.status(400).json({ success: false, error: "query string is required" });
    }

    const result = await cafeAgentService.handleCafeChat(
      {
        business_id,
        query,
        language,
        product_id,
        variant_name,
        timeframe,
      },
      {
        userId: user.userId,
        email: user.email,
        isPlatformAdmin: user.isPlatformAdmin,
      }
    );

    if (result.task_response?.response_status === "error") {
      return res.status(403).json({ success: false, ...result });
    }
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 4. Cafe Menu Query
app.get("/api/agents/cafe/menu", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);
    if (!businessId) {
      return res.status(400).json({ success: false, error: "business_id is required" });
    }

    const auth = await cafeAgentService.validateAccess({
      userId: user.userId,
      businessId,
      isPlatformAdmin: user.isPlatformAdmin,
    });

    if (!auth.allowed) {
      return res.status(403).json({ success: false, error: auth.reason });
    }

    const menu = cafeAgentService.getCafeMenu(businessId);
    return res.json({ success: true, menu, total_count: menu.length });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 5. Recipe Costing for Product
app.get("/api/agents/cafe/products/:productId/costing", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { productId } = req.params;
    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);
    const variantName = req.query.variant_name as string | undefined;

    if (!businessId) {
      return res.status(400).json({ success: false, error: "business_id is required" });
    }

    const auth = await cafeAgentService.validateAccess({
      userId: user.userId,
      businessId,
      isPlatformAdmin: user.isPlatformAdmin,
    });

    if (!auth.allowed) {
      return res.status(403).json({ success: false, error: auth.reason });
    }

    const costing = cafeAgentService.calculateRecipeCosting({
      businessId,
      productId,
      variantName,
    });

    return res.json({ success: true, costing });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 6. Cafe Stock & Ingredient Audit
app.get("/api/agents/cafe/stock-audit", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);
    if (!businessId) {
      return res.status(400).json({ success: false, error: "business_id is required" });
    }

    const auth = await cafeAgentService.validateAccess({
      userId: user.userId,
      businessId,
      isPlatformAdmin: user.isPlatformAdmin,
    });

    if (!auth.allowed) {
      return res.status(403).json({ success: false, error: auth.reason });
    }

    const audit = cafeAgentService.auditStockAvailability(businessId);
    return res.json({ success: true, ...audit });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ==========================================
// STEP 15 — RESTAURANT AGENT (AGT-021) PILOT ROUTES
// ==========================================

// 1. Get Restaurant Agent Pilot Status & Metadata
app.get("/api/agents/restaurant/status", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }
    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);
    if (!user.isPlatformAdmin) {
      if (!businessId) {
        return res.status(400).json({ success: false, error: "business_id is required" });
      }
      const auth = await restaurantAgentService.validateAccess({
        userId: user.userId,
        businessId,
        isPlatformAdmin: false,
      });
      if (!auth.allowed) {
        return res.status(403).json({ success: false, error: auth.reason });
      }
    }
    const status = await restaurantAgentService.getPilotStatus(businessId);
    return res.json({ success: true, ...status });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 2. Execute Specialized Restaurant Task
app.post("/api/agents/restaurant/execute", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { business_id, query, task_type, product_id, variant_name, timeframe, correlation_id } = req.body || {};
    if (!business_id) {
      return res.status(400).json({ success: false, error: "business_id is required" });
    }

    const payload = await restaurantAgentService.executeTask(
      {
        business_id,
        query: query || "",
        task_type,
        product_id,
        variant_name,
        timeframe,
        correlation_id,
      },
      {
        userId: user.userId,
        email: user.email,
        isPlatformAdmin: user.isPlatformAdmin,
      }
    );

    const httpStatus = payload.response_status === "error" ? 403 : 200;
    return res.status(httpStatus).json(payload);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 3. Conversational Restaurant Chat Query
app.post("/api/agents/restaurant/chat", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { business_id, query, language, product_id, variant_name, timeframe, target_margin } = req.body || {};
    if (!business_id) {
      return res.status(400).json({ success: false, error: "business_id is required" });
    }
    if (!query) {
      return res.status(400).json({ success: false, error: "query string is required" });
    }

    const result = await restaurantAgentService.handleRestaurantChat(
      {
        business_id,
        query,
        language,
        product_id,
        variant_name,
        timeframe,
        target_margin,
      },
      {
        userId: user.userId,
        email: user.email,
        isPlatformAdmin: user.isPlatformAdmin,
      }
    );

    if (result.task_response?.response_status === "error") {
      return res.status(403).json({ success: false, ...result });
    }
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 4. Restaurant Menu Query
app.get("/api/agents/restaurant/menu", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);
    if (!businessId) {
      return res.status(400).json({ success: false, error: "business_id is required" });
    }

    const auth = await restaurantAgentService.validateAccess({
      userId: user.userId,
      businessId,
      isPlatformAdmin: user.isPlatformAdmin,
    });

    if (!auth.allowed) {
      return res.status(403).json({ success: false, error: auth.reason });
    }

    const menu = restaurantAgentService.getRestaurantMenu(businessId);
    return res.json({ success: true, menu, total_count: menu.length });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 5. Recipe Costing for Restaurant Dish
app.get("/api/agents/restaurant/products/:productId/costing", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { productId } = req.params;
    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);
    const variantName = req.query.variant_name as string | undefined;
    const shrinkageRate = req.query.shrinkage_rate ? Number(req.query.shrinkage_rate) : undefined;

    if (!businessId) {
      return res.status(400).json({ success: false, error: "business_id is required" });
    }

    const auth = await restaurantAgentService.validateAccess({
      userId: user.userId,
      businessId,
      isPlatformAdmin: user.isPlatformAdmin,
    });

    if (!auth.allowed) {
      return res.status(403).json({ success: false, error: auth.reason });
    }

    const costing = restaurantAgentService.calculateRecipeCosting({
      businessId,
      productId,
      variantName,
      meatShrinkageRate: shrinkageRate,
    });

    return res.json({ success: true, costing });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 6. Restaurant Stock & Perishable Audit
app.get("/api/agents/restaurant/stock-audit", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);
    if (!businessId) {
      return res.status(400).json({ success: false, error: "business_id is required" });
    }

    const auth = await restaurantAgentService.validateAccess({
      userId: user.userId,
      businessId,
      isPlatformAdmin: user.isPlatformAdmin,
    });

    if (!auth.allowed) {
      return res.status(403).json({ success: false, error: auth.reason });
    }

    const audit = restaurantAgentService.auditStockAvailability(businessId);
    return res.json({ success: true, ...audit });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 7. Table and Dine-In Status
app.get("/api/agents/restaurant/tables", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);
    if (!businessId) {
      return res.status(400).json({ success: false, error: "business_id is required" });
    }

    const auth = await restaurantAgentService.validateAccess({
      userId: user.userId,
      businessId,
      isPlatformAdmin: user.isPlatformAdmin,
    });

    if (!auth.allowed) {
      return res.status(403).json({ success: false, error: auth.reason });
    }

    const tableStatus = restaurantAgentService.checkTableStatus(businessId);
    return res.json({ success: true, table_status: tableStatus });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ==========================================
// STEP 17 — FAST FOOD & QUICK SERVICE AGENT (AGT-020) ROUTES
// ==========================================

// 1. Get Fast Food Agent Status & Metadata
app.get("/api/agents/fast-food/status", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }
    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);
    if (!user.isPlatformAdmin) {
      if (!businessId) {
        return res.status(400).json({ success: false, error: "business_id is required" });
      }
      const auth = await fastFoodAgentService.validateAccess({
        userId: user.userId,
        businessId,
        isPlatformAdmin: false,
      });
      if (!auth.allowed) {
        return res.status(403).json({ success: false, error: auth.reason });
      }
    }
    const status = await fastFoodAgentService.getPilotStatus(businessId);
    return res.json({ success: true, ...status });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 2. Execute Specialized Fast Food Task
app.post("/api/agents/fast-food/execute", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const {
      business_id,
      query,
      task_type,
      product_id,
      variant_name,
      timeframe,
      packaging_cost,
      combo_selling_price,
      combo_items,
      batch_params,
      variation_params,
      forecast_days,
      supplier_quotes,
      correlation_id,
    } = req.body || {};

    if (!business_id) {
      return res.status(400).json({ success: false, error: "business_id is required" });
    }

    const payload = await fastFoodAgentService.executeTask(
      {
        business_id,
        query: query || "",
        task_type,
        product_id,
        variant_name,
        timeframe,
        packaging_cost,
        combo_selling_price,
        combo_items,
        batch_params,
        variation_params,
        forecast_days,
        supplier_quotes,
        correlation_id,
      },
      {
        userId: user.userId,
        email: user.email,
        isPlatformAdmin: user.isPlatformAdmin,
      }
    );

    const httpStatus = payload.response_status === "error" ? 403 : 200;
    return res.status(httpStatus).json(payload);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 3. Conversational Fast Food Chat Query
app.post("/api/agents/fast-food/chat", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const {
      business_id,
      query,
      language,
      product_id,
      variant_name,
      timeframe,
      packaging_cost,
      combo_selling_price,
      combo_items,
      batch_params,
      variation_params,
      forecast_days,
      supplier_quotes,
    } = req.body || {};

    if (!business_id) {
      return res.status(400).json({ success: false, error: "business_id is required" });
    }
    if (!query) {
      return res.status(400).json({ success: false, error: "query string is required" });
    }

    const result = await fastFoodAgentService.handleFastFoodChat(
      {
        business_id,
        query,
        language,
        product_id,
        variant_name,
        timeframe,
        packaging_cost,
        combo_selling_price,
        combo_items,
        batch_params,
        variation_params,
        forecast_days,
        supplier_quotes,
      },
      {
        userId: user.userId,
        email: user.email,
        isPlatformAdmin: user.isPlatformAdmin,
      }
    );

    if (result.task_response?.response_status === "error") {
      return res.status(403).json({ success: false, ...result });
    }
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// 4. Fast Food Menu Query
app.get("/api/agents/fast-food/menu", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);
    if (!businessId) {
      return res.status(400).json({ success: false, error: "business_id is required" });
    }

    const auth = await fastFoodAgentService.validateAccess({
      userId: user.userId,
      businessId,
      isPlatformAdmin: user.isPlatformAdmin,
    });

    if (!auth.allowed) {
      return res.status(403).json({ success: false, error: auth.reason });
    }

    const menu = fastFoodAgentService.getFastFoodMenu(businessId);
    return res.json({ success: true, menu, total_count: menu.length });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 5. Fast Food Product & Recipe Costing
app.get("/api/agents/fast-food/products/:productId/costing", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { productId } = req.params;
    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);
    const variantName = req.query.variant_name as string | undefined;
    const packagingCostOverride =
      req.query.packaging_cost !== undefined ? Number(req.query.packaging_cost) : undefined;

    if (!businessId) {
      return res.status(400).json({ success: false, error: "business_id is required" });
    }

    const auth = await fastFoodAgentService.validateAccess({
      userId: user.userId,
      businessId,
      isPlatformAdmin: user.isPlatformAdmin,
    });

    if (!auth.allowed) {
      return res.status(403).json({ success: false, error: auth.reason });
    }

    const costing = fastFoodAgentService.calculateProductCosting({
      businessId,
      productId,
      variantName,
      packagingCostOverride,
    });

    return res.json({ success: true, costing });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 6. Fast Food Combo & Meal Deal Analysis
app.get("/api/agents/fast-food/combos/:productId/analysis", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const { productId } = req.params;
    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);
    const comboPackagingCost =
      req.query.packaging_cost !== undefined ? Number(req.query.packaging_cost) : undefined;

    if (!businessId) {
      return res.status(400).json({ success: false, error: "business_id is required" });
    }

    const auth = await fastFoodAgentService.validateAccess({
      userId: user.userId,
      businessId,
      isPlatformAdmin: user.isPlatformAdmin,
    });

    if (!auth.allowed) {
      return res.status(403).json({ success: false, error: auth.reason });
    }

    const combo_analysis = fastFoodAgentService.analyzeComboMeal({
      businessId,
      productId,
      comboPackagingCost,
    });

    return res.json({ success: true, combo_analysis });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 7. Fast Food Stock, Packaging & Expiry Audit
app.get("/api/agents/fast-food/stock-audit", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);
    if (!businessId) {
      return res.status(400).json({ success: false, error: "business_id is required" });
    }

    const auth = await fastFoodAgentService.validateAccess({
      userId: user.userId,
      businessId,
      isPlatformAdmin: user.isPlatformAdmin,
    });

    if (!auth.allowed) {
      return res.status(403).json({ success: false, error: auth.reason });
    }

    const audit = fastFoodAgentService.auditStockAvailability(businessId);
    return res.json({ success: true, ...audit });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 8. Fast Food Sales Performance & Peak Hours
app.get("/api/agents/fast-food/sales-performance", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }

    const businessId = (req.query.business_id as string) || (req.headers["x-business-id"] as string);
    const timeframe = (req.query.timeframe as string) || "this_month";
    if (!businessId) {
      return res.status(400).json({ success: false, error: "business_id is required" });
    }

    const auth = await fastFoodAgentService.validateAccess({
      userId: user.userId,
      businessId,
      isPlatformAdmin: user.isPlatformAdmin,
    });

    if (!auth.allowed) {
      return res.status(403).json({ success: false, error: auth.reason });
    }

    const sales_performance = fastFoodAgentService.analyzeSalesPerformance(businessId, timeframe);
    return res.json({ success: true, sales_performance });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 2. Product Categories
app.get("/api/admin/product-categories", async (_req: Request, res: Response) => {
  try {
    const { data, error } = await serverSupabase.from("product_categories").select("*").order("created_at", { ascending: false });
    if (error) return res.status(500).json({ success: false, error: error.message });
    return res.json({ success: true, categories: data || [] });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/admin/product-categories", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { id, name, slug, parent_id, description, industry_assignments, inherit_expiry, inherit_batch, inherit_barcode, inherit_alerts, status } = req.body || {};
    if (!name || !name.trim()) return res.status(400).json({ success: false, error: "Name is required" });
    const authUser = await getAuthenticatedUser(req);
    const createdBy = authUser?.id || "a375b057-debe-4239-9549-9f83b5557df2";
    const baseSlug = (slug || name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    const payload: any = {
      name: name.trim(),
      slug: baseSlug || `cat-${Date.now()}`,
      parent_id: parent_id || null,
      description: description || null,
      industry_assignments: Array.isArray(industry_assignments) ? industry_assignments : [],
      inherit_expiry: Boolean(inherit_expiry),
      inherit_batch: Boolean(inherit_batch),
      inherit_barcode: Boolean(inherit_barcode),
      inherit_alerts: Boolean(inherit_alerts),
      status: status || "active",
      created_by_user_id: createdBy,
      updated_at: new Date().toISOString(),
    };
    let savedCat: any;
    if (id) {
      const { data, error } = await serverSupabase.from("product_categories").update(payload).eq("id", id).select().maybeSingle();
      if (error) return res.status(500).json({ success: false, error: error.message });
      savedCat = data;
    } else {
      const { data, error } = await serverSupabase.from("product_categories").insert(payload).select().maybeSingle();
      if (error) return res.status(500).json({ success: false, error: error.message });
      savedCat = data;
    }
    return res.json({ success: true, category: savedCat });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.delete("/api/admin/product-categories/:id", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    // Unlink child categories and referencing products first so foreign keys don't fail
    await serverSupabase.from("product_categories").update({ parent_id: null }).eq("parent_id", id);
    await serverSupabase.from("products").update({ category_id: null }).eq("category_id", id);
    const { error } = await serverSupabase.from("product_categories").delete().eq("id", id);
    if (error) return res.status(500).json({ success: false, error: error.message });
    return res.json({ success: true, id });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ============================================================
// UOM (UNIT OF MEASURE) SYSTEM & BUSINESS CATEGORY HIERARCHY
// ============================================================

// GET all UoMs + real-time aggregation stats + filtering
app.get("/api/admin/uoms", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { businessCategory, search, status, parentId } = req.query as {
      businessCategory?: string;
      search?: string;
      status?: string;
      parentId?: string;
    };

    const uoms = uomService.getUoms({
      businessCategory,
      search,
      status,
      parentId: parentId === "root" ? null : parentId,
    });
    const stats = uomService.getStats();

    return res.json({
      success: true,
      uoms,
      stats,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// POST create or edit Master / Hierarchical UoM
app.post("/api/admin/uoms", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const authUser = await getAuthenticatedUser(req);
    const adminId = authUser?.id || "admin";
    const uomData = req.body?.uom || req.body || {};

    if (!uomData.name || !uomData.name.trim()) {
      return res.status(400).json({ success: false, error: "UoM Name is required" });
    }

    const saved = uomService.saveUom(uomData, adminId);
    return res.json({
      success: true,
      uom: saved,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// POST bulk operations on UoMs (status, categories, delete)
app.post("/api/admin/uoms/bulk", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const authUser = await getAuthenticatedUser(req);
    const adminId = authUser?.id || "admin";
    const { ids, action, status, targetBusinessCategories, addCategories } = req.body || {};

    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, error: "ids array is required" });
    }

    const result = uomService.bulkUpdateUoms(
      ids,
      {
        action,
        status,
        targetBusinessCategories,
        addCategories,
      },
      adminId
    );

    return res.json({ success: true, ...result });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// DELETE / Deactivate UOM
app.delete("/api/admin/uoms/:id", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    if (!id) return res.status(400).json({ success: false, error: "ID required" });

    const deleted = uomService.deleteUom(id);
    return res.json({ success: true, deleted, id });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// POST toggle UOM status (Active / Inactive)
app.post("/api/admin/uoms/status", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const authUser = await getAuthenticatedUser(req);
    const adminId = authUser?.id || "admin";
    const { uomId, id, status } = req.body || {};
    const targetId = id || uomId;
    if (!targetId) return res.status(400).json({ success: false, error: "uomId required" });

    const updated = uomService.saveUom({ id: targetId, status: status || "Active" }, adminId);
    return res.json({ success: true, uom: updated });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// GET public/user product form UoMs for a business category
app.get("/api/business-category-uoms/:categoryId", async (req: Request, res: Response) => {
  try {
    const { categoryId } = req.params;
    let categoryName = categoryId;

    // Check if categoryId is a UUID in database, resolve its actual name
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(categoryId)) {
      const { data: cat } = await serverSupabase
        .from("business_categories")
        .select("name, industry_type")
        .eq("id", categoryId)
        .maybeSingle();

      if (cat?.name) {
        categoryName = `${cat.name} ${cat.industry_type || ""}`;
      }
    }

    const result = uomService.getUomsForBusinessCategory(categoryName);
    return res.json({
      success: true,
      categoryId,
      defaultUom: result.defaultUom,
      uoms: result.uoms,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

let cachedPricingPayload: any = null;
let cachedPricingTimestamp = 0;

const DEFAULT_LIFETIME_CUSTOMIZATIONS: Record<string, any> = {
  standard: {
    badge_text: "Most Popular",
    badge_position: "top",
    is_popular: true,
    lifetime_price: 299.99,
  },
  premium: {
    badge_text: "Best Value",
    badge_position: "top",
    is_popular: false,
    lifetime_price: 499.99,
  },
};

const DEFAULT_FALLBACK_PLANS = [
  {
    id: "66b1e1e9-c498-47bb-98c0-55c7f333b894",
    plan_key: "free",
    name: "Free",
    tagline: "Always free for small stores",
    monthly_price: 0,
    yearly_price: 0,
    lifetime_price: 0,
    features: ["50 items limit", "Basic POS", "Single user", "Real-time Profit"],
    is_active: true,
    is_popular: false,
    sort_order: 1,
    badge_text: "Forever Free",
    badge_position: "top",
    badge_cycle: "all",
    payment_method_synced: true,
    cta_button_text: null,
  },
  {
    id: "00e49c70-0a74-4914-acaa-c5f2b81e8e92",
    plan_key: "standard",
    name: "Standard",
    tagline: "Ideal for growing retailers",
    monthly_price: 9.99,
    yearly_price: 49.99,
    lifetime_price: 299.99,
    features: ["1000 items limit", "Full POS & Returns", "Multi-user support", "Financial summaries", "Supplier Portal"],
    is_active: true,
    is_popular: true,
    sort_order: 2,
    badge_text: "Most Popular",
    badge_position: "top",
    badge_cycle: "monthly",
    payment_method_synced: true,
    cta_button_text: null,
  },
  {
    id: "e965c79c-bd2b-4991-9c21-259d2cdc23b8",
    plan_key: "premium",
    name: "Premium",
    tagline: "For advanced operations",
    monthly_price: 19.99,
    yearly_price: 149.99,
    lifetime_price: 499.99,
    features: ["Unlimited items", "Everything in Standard", "Batch & expiry tracking", "Advanced analytics", "Multi-branch support", "Priority support"],
    is_active: true,
    is_popular: false,
    sort_order: 3,
    badge_text: "25% off",
    badge_position: "top",
    badge_cycle: "yearly",
    payment_method_synced: true,
    cta_button_text: null,
  },
];

// 3. Pricing Plans
app.get("/api/admin/pricing-plans", async (_req: Request, res: Response) => {
  if (cachedPricingPayload && Date.now() - cachedPricingTimestamp < 15000) {
    return res.json(cachedPricingPayload);
  }

  try {
    const [planRes, setRes, subRes, profRes] = await Promise.allSettled([
      serverSupabase.from("pricing_plans").select("*").order("sort_order", { ascending: true }),
      serverSupabase.from("platform_settings").select("id, alerts").limit(1).maybeSingle(),
      serverSupabase.from("subscriptions").select("id, owner_user_id, tier, cycle, status, source").in("status", ["active", "trialing"]),
      serverSupabase.from("profiles").select("id, user_id, plan, status"),
    ]);

    let data = planRes.status === "fulfilled" ? planRes.value.data : null;
    const setRow = setRes.status === "fulfilled" ? setRes.value.data : null;
    const subData = subRes.status === "fulfilled" ? subRes.value.data : null;
    const profData = profRes.status === "fulfilled" ? profRes.value.data : null;

    const alerts = (setRow?.alerts && typeof setRow.alerts === "object" ? { ...(setRow.alerts as any) } : {}) as any;

    // One-time non-destructive restoration of canonical pricing & cycle badges in live DB
    if (!process.env.VITEST && process.env.NODE_ENV !== "test" && !alerts.pricing_restored_v20261213) {
      try {
        const nowIso = new Date().toISOString();
        for (const defPlan of DEFAULT_FALLBACK_PLANS) {
          const patch = {
            monthly_price: defPlan.monthly_price,
            yearly_price: defPlan.yearly_price,
            lifetime_price: defPlan.lifetime_price,
            badge_text: defPlan.badge_text,
            badge_position: defPlan.badge_position,
            badge_cycle: defPlan.badge_cycle,
            is_popular: defPlan.is_popular,
            updated_at: nowIso,
          };
          await serverSupabase.from("pricing_plans").update(patch).eq("plan_key", defPlan.plan_key);
        }
        const mergedLifetimeCustoms = {
          standard: {
            ...DEFAULT_LIFETIME_CUSTOMIZATIONS.standard,
            ...(alerts.lifetime_customizations?.standard || {}),
          },
          premium: {
            ...DEFAULT_LIFETIME_CUSTOMIZATIONS.premium,
            ...(alerts.lifetime_customizations?.premium || {}),
          },
        };
        alerts.lifetime_customizations = mergedLifetimeCustoms;
        alerts.pricing_restored_v20261213 = true;
        if ((setRow as any)?.id) {
          await serverSupabase.from("platform_settings").update({ alerts, updated_at: nowIso }).eq("id", (setRow as any).id);
        } else {
          await serverSupabase.from("platform_settings").insert({ singleton: true, alerts, updated_at: nowIso });
        }
        const { data: refreshedPlans } = await serverSupabase.from("pricing_plans").select("*").order("sort_order", { ascending: true });
        if (Array.isArray(refreshedPlans) && refreshedPlans.length > 0) {
          data = refreshedPlans;
        }
      } catch {
        /* ignore restoration error when DB unavailable */
      }
    }

    const lifetimeLimits = alerts.lifetime_plan_limits || { standard: 25, premium: 25 };
    const storedLifetimeCustomizations =
      alerts.lifetime_customizations && typeof alerts.lifetime_customizations === "object"
        ? alerts.lifetime_customizations
        : {};
    const lifetimeCustomizations: Record<string, any> = {
      standard: storedLifetimeCustomizations.standard
        ? { ...DEFAULT_LIFETIME_CUSTOMIZATIONS.standard, ...storedLifetimeCustomizations.standard }
        : { ...DEFAULT_LIFETIME_CUSTOMIZATIONS.standard },
      premium: storedLifetimeCustomizations.premium
        ? { ...DEFAULT_LIFETIME_CUSTOMIZATIONS.premium, ...storedLifetimeCustomizations.premium }
        : { ...DEFAULT_LIFETIME_CUSTOMIZATIONS.premium },
    };
    for (const [k, v] of Object.entries(storedLifetimeCustomizations)) {
      if (k !== "standard" && k !== "premium") {
        lifetimeCustomizations[k] = v;
      }
    }
    const planCustomizations = alerts.pricing_plan_customizations || {};

    const claimedStandardUsers = new Set<string>();
    const claimedPremiumUsers = new Set<string>();

    // 1. Inspect subscriptions (both automated and admin_manual)
    const subs = subData || [];
    for (const s of subs) {
      if (s.status === "suspended" || s.status === "cancelled" || s.status === "superseded") continue;
      const t = String(s.tier || "").toLowerCase();
      const c = String(s.cycle || "").toLowerCase();
      const isLifetimeCycle = c === "lifetime";
      const isManualLifetime = s.source === "admin_manual" && (c === "lifetime" || t.includes("lifetime") || t === "unlimited");
      const isLifetimeTier = t.includes("lifetime") || t === "unlimited";

      if (isLifetimeCycle || isManualLifetime || isLifetimeTier) {
        const uid = s.owner_user_id || s.id;
        if (t === "standard" || t === "standard_lifetime") {
          claimedStandardUsers.add(uid);
        } else {
          claimedPremiumUsers.add(uid);
        }
      }
    }

    // 2. Inspect profiles for admin manual plan assignments
    const profiles = profData || [];
    for (const p of profiles) {
      if (p.status === "suspended") continue;
      const uid = p.user_id || p.id;
      if (!uid) continue;
      const plan = String(p.plan || "").toLowerCase();

      if (plan === "standard_lifetime") {
        if (!claimedPremiumUsers.has(uid)) {
          claimedStandardUsers.add(uid);
        }
      } else if (plan === "lifetime" || plan === "unlimited" || plan === "premium_lifetime") {
        if (!claimedStandardUsers.has(uid)) {
          claimedPremiumUsers.add(uid);
        }
      }
    }

    const counts = {
      standard: claimedStandardUsers.size,
      premium: claimedPremiumUsers.size,
    };

    const sourcePlans = Array.isArray(data) && data.length > 0 ? data : DEFAULT_FALLBACK_PLANS;
    const enrichedPlans = sourcePlans.map((p: any) => {
      const planKey = (p.plan_key || "").toLowerCase();
      const cta = planCustomizations[planKey]?.cta_button_text ?? null;
      return {
        ...p,
        payment_method_synced: true,
        cta_button_text: cta,
      };
    });

    const payload = {
      success: true,
      plans: enrichedPlans,
      payment_method_synced: true,
      lifetime_plan_limits: lifetimeLimits,
      lifetime_offer_counts: counts,
      lifetime_customizations: lifetimeCustomizations,
    };

    cachedPricingPayload = payload;
    cachedPricingTimestamp = Date.now();

    return res.json(payload);
  } catch (_err: any) {
    // If database query failed, serve fallback immediately rather than 500
    const fallbackPayload = {
      success: true,
      plans: DEFAULT_FALLBACK_PLANS,
      payment_method_synced: true,
      lifetime_plan_limits: { standard: 25, premium: 25 },
      lifetime_offer_counts: { standard: 0, premium: 1 },
      lifetime_customizations: DEFAULT_LIFETIME_CUSTOMIZATIONS,
    };
    return res.json(fallbackPayload);
  }
});

app.post("/api/admin/pricing-plans/lifetime-customizations", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { plan_key, badge_text, badge_position, is_popular, lifetime_price, features, cta_button_text } = req.body || {};
    if (!plan_key) return res.status(400).json({ success: false, error: "plan_key is required" });
    const cleanKey = String(plan_key).toLowerCase().trim();
    const nowIso = new Date().toISOString();

    // 1. Update pricing_plans table strictly for lifetime_price (keep recurring badges/cycles independent)
    if (lifetime_price !== undefined) {
      const planUpdate: any = {
        lifetime_price: Number(lifetime_price) || 0,
        updated_at: nowIso,
      };
      await serverSupabase.from("pricing_plans").update(planUpdate).eq("plan_key", cleanKey);
      try {
        await bgSupabase.from("pricing_plans").update(planUpdate).eq("plan_key", cleanKey);
      } catch {
        /* ignore secondary db update */
      }
    }

    // 2. Save lifetime-specific badge, popular status, custom CTA button text, and features into platform_settings.alerts
    const { data: row, error: fetchRowErr } = await serverSupabase
      .from("platform_settings")
      .select("id, alerts")
      .limit(1)
      .maybeSingle();
    if (fetchRowErr) {
      return res.status(500).json({ success: false, error: fetchRowErr.message });
    }

    const baseAlerts = row?.alerts && typeof row.alerts === "object" ? { ...(row.alerts as any) } : {};
    const existingCustoms =
      baseAlerts.lifetime_customizations && typeof baseAlerts.lifetime_customizations === "object"
        ? { ...baseAlerts.lifetime_customizations }
        : {};
    const prevKeyCustom = existingCustoms[cleanKey] || DEFAULT_LIFETIME_CUSTOMIZATIONS[cleanKey] || {};

    existingCustoms[cleanKey] = {
      ...prevKeyCustom,
      badge_text: badge_text !== undefined ? (badge_text ? String(badge_text).trim() : null) : (prevKeyCustom.badge_text ?? null),
      badge_position: badge_position || prevKeyCustom.badge_position || "top",
      cta_button_text: cta_button_text !== undefined ? (cta_button_text ? String(cta_button_text).trim() : null) : (prevKeyCustom.cta_button_text ?? null),
      is_popular: is_popular !== undefined ? Boolean(is_popular) : Boolean(prevKeyCustom.is_popular),
      lifetime_price: lifetime_price !== undefined ? Number(lifetime_price) : prevKeyCustom.lifetime_price,
      features: Array.isArray(features)
        ? features
        : typeof features === "string"
        ? features.split("\n").map((s: string) => s.trim()).filter(Boolean)
        : prevKeyCustom.features,
    };

    const nextAlerts = {
      ...baseAlerts,
      pricing_restored_v20261213: true,
      lifetime_customizations: existingCustoms,
    };

    let saveErr: any = null;
    if (row?.id) {
      const { error } = await serverSupabase
        .from("platform_settings")
        .update({ alerts: nextAlerts, updated_at: nowIso })
        .eq("id", row.id);
      saveErr = error;
    } else {
      const { error } = await serverSupabase
        .from("platform_settings")
        .insert({ singleton: true, alerts: nextAlerts, updated_at: nowIso });
      saveErr = error;
    }

    if (saveErr) {
      return res.status(500).json({ success: false, error: saveErr.message || "Failed to persist lifetime badge configuration." });
    }

    try {
      await bgSupabase.from("platform_settings").update({ alerts: nextAlerts, updated_at: nowIso }).eq("singleton", true);
    } catch {
      /* ignore secondary db update */
    }

    // Immediately bust cache so UI and Landing Page reflect changes instantly
    cachedPricingPayload = null;
    cachedPricingTimestamp = 0;

    return res.json({ success: true, lifetime_customizations: existingCustoms });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/admin/pricing-plans/lifetime-limits", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { limits } = req.body || {};
    if (!limits || typeof limits !== "object") {
      return res.status(400).json({ success: false, error: "limits object required" });
    }

    const standard = Math.max(0, parseInt(limits.standard, 10) || 25);
    const premium = Math.max(0, parseInt(limits.premium, 10) || 25);
    const updatedLimits = { standard, premium };

    const { data: row } = await serverSupabase.from("platform_settings").select("id, alerts").limit(1).maybeSingle();
    const existingAlerts = row?.alerts && typeof row.alerts === "object" ? (row.alerts as any) : {};
    const nextAlerts = { ...existingAlerts, lifetime_plan_limits: updatedLimits };

    if (row?.id) {
      await serverSupabase.from("platform_settings").update({ alerts: nextAlerts, updated_at: new Date().toISOString() }).eq("id", row.id);
    } else {
      await serverSupabase.from("platform_settings").insert({ singleton: true, alerts: nextAlerts, updated_at: new Date().toISOString() });
    }

    cachedPricingPayload = null;
    cachedPricingTimestamp = 0;

    return res.json({ success: true, lifetime_plan_limits: updatedLimits });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/admin/pricing-plans", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { id, plan_key, name, tagline, monthly_price, yearly_price, lifetime_price, features, is_active, is_popular, sort_order, badge_text, badge_position, badge_cycle, payment_method_synced, cta_button_text } = req.body || {};
    if (!name || !plan_key) return res.status(400).json({ success: false, error: "Name and plan_key required" });
    const cleanKey = plan_key.toLowerCase().trim();
    const payload: any = {
      plan_key: cleanKey,
      name: name.trim(),
      tagline: tagline || null,
      monthly_price: Number(monthly_price) || 0,
      yearly_price: Number(yearly_price) || 0,
      lifetime_price: Number(lifetime_price) || 0,
      features: Array.isArray(features) ? features : (typeof features === "string" ? features.split("\n").map((s: string) => s.trim()).filter(Boolean) : []),
      is_active: is_active !== false,
      is_popular: Boolean(is_popular),
      sort_order: Number(sort_order) || 0,
      badge_text: badge_text || null,
      badge_position: badge_position || "top",
      badge_cycle: badge_cycle || "all",
      payment_method_synced: payment_method_synced !== undefined ? Boolean(payment_method_synced) : true,
      updated_at: new Date().toISOString(),
    };
    let savedPlan: any;
    if (id) {
      const { data, error } = await serverSupabase.from("pricing_plans").update(payload).eq("id", id).select().maybeSingle();
      if (error) return res.status(500).json({ success: false, error: error.message });
      try {
        await bgSupabase.from("pricing_plans").update(payload).eq("id", id);
      } catch {
        /* ignore secondary db error */
      }
      savedPlan = data;
    } else {
      const { data, error } = await serverSupabase.from("pricing_plans").insert(payload).select().maybeSingle();
      if (error) return res.status(500).json({ success: false, error: error.message });
      try {
        await bgSupabase.from("pricing_plans").insert(payload);
      } catch {
        /* ignore secondary db error */
      }
      savedPlan = data;
    }

    // Persist cta_button_text, lifetime_price sync, and plan customizations in platform_settings.alerts
    const cleanCta = cta_button_text !== undefined ? (cta_button_text ? String(cta_button_text).trim() : null) : null;
    try {
      const { data: row } = await serverSupabase.from("platform_settings").select("id, alerts").limit(1).maybeSingle();
      const existingAlerts = row?.alerts && typeof row.alerts === "object" ? (row.alerts as any) : {};
      const planCustomizations = existingAlerts.pricing_plan_customizations || {};
      planCustomizations[cleanKey] = {
        ...(planCustomizations[cleanKey] || {}),
        cta_button_text: cleanCta,
      };

      // Keep lifetime_customizations lifetime_price synced without clobbering independent lifetime badges
      const lifetimeCustoms = { ...(existingAlerts.lifetime_customizations || {}) };
      if (badge_cycle === "lifetime") {
        lifetimeCustoms[cleanKey] = {
          ...(lifetimeCustoms[cleanKey] || {}),
          lifetime_price: Number(lifetime_price) || 0,
          badge_text: badge_text || null,
          badge_position: badge_position || lifetimeCustoms[cleanKey]?.badge_position || "top",
          is_popular: Boolean(is_popular),
          features: Array.isArray(features) ? features : (typeof features === "string" ? features.split("\n").map((s: string) => s.trim()).filter(Boolean) : lifetimeCustoms[cleanKey]?.features || []),
        };
      } else if (lifetime_price !== undefined) {
        lifetimeCustoms[cleanKey] = {
          ...(DEFAULT_LIFETIME_CUSTOMIZATIONS[cleanKey] || {}),
          ...(lifetimeCustoms[cleanKey] || {}),
          lifetime_price: Number(lifetime_price) || 0,
        };
      }

      // Snapshot all plans for permanent resilience
      const { data: allPlans } = await serverSupabase.from("pricing_plans").select("*").order("sort_order");

      const nextAlerts = {
        ...existingAlerts,
        pricing_plan_customizations: planCustomizations,
        lifetime_customizations: lifetimeCustoms,
        pricing_plans_backup: allPlans || [],
      };
      if (row?.id) {
        await serverSupabase.from("platform_settings").update({ alerts: nextAlerts, updated_at: new Date().toISOString() }).eq("id", row.id);
      } else {
        await serverSupabase.from("platform_settings").insert({ singleton: true, alerts: nextAlerts, updated_at: new Date().toISOString() });
      }
    } catch (e) {
      console.warn("Notice saving plan customization:", e);
    }

    cachedPricingPayload = null;
    cachedPricingTimestamp = 0;

    return res.json({ success: true, plan: { ...savedPlan, cta_button_text: cleanCta } });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.delete("/api/admin/pricing-plans/:id", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { error } = await serverSupabase.from("pricing_plans").delete().eq("id", id);
    if (error) return res.status(500).json({ success: false, error: error.message });

    // Update backup snapshot in platform_settings
    try {
      const [{ data: row }, { data: allPlans }] = await Promise.all([
        serverSupabase.from("platform_settings").select("id, alerts").limit(1).maybeSingle(),
        serverSupabase.from("pricing_plans").select("*").order("sort_order"),
      ]);
      if (row?.id) {
        const alerts = row.alerts && typeof row.alerts === "object" ? { ...(row.alerts as any) } : {};
        alerts.pricing_plans_backup = allPlans || [];
        await serverSupabase.from("platform_settings").update({ alerts, updated_at: new Date().toISOString() }).eq("id", row.id);
      }
    } catch (_e) {
      /* ignore */
    }

    cachedPricingPayload = null;
    cachedPricingTimestamp = 0;
    return res.json({ success: true, id });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 4. Invoices
app.get("/api/admin/invoices", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { search } = req.query;
    let q = serverSupabase.from("invoices").select("*").order("created_at", { ascending: false });
    if (!search) q = q.limit(50);
    const { data, error } = await q;
    if (error) return res.status(500).json({ success: false, error: error.message });
    return res.json({ success: true, invoices: data || [] });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/admin/invoices", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { client_name, billing_email, plan, payment_method, amount, status, issue_date, notes, invoice_number } = req.body || {};
    if (!client_name || !billing_email) return res.status(400).json({ success: false, error: "Client name and email required" });
    const num = invoice_number || `INV-${Date.now().toString().slice(-6)}`;
    const payload = {
      invoice_number: num,
      client_name: client_name.trim(),
      billing_email: billing_email.trim(),
      plan: plan || "standard",
      payment_method: payment_method || "PayPal",
      amount: Number(amount) || 0,
      status: status || "paid",
      issue_date: issue_date || new Date().toISOString().slice(0, 10),
      notes: notes || null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await serverSupabase.from("invoices").insert(payload).select().maybeSingle();
    if (error) return res.status(500).json({ success: false, error: error.message });
    return res.json({ success: true, invoice: data });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.delete("/api/admin/invoices/:id", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { error } = await serverSupabase.from("invoices").delete().eq("id", id);
    if (error) return res.status(500).json({ success: false, error: error.message });
    return res.json({ success: true, id });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 5. Refunds
app.get("/api/admin/refunds", requirePlatformAdmin, async (_req: Request, res: Response) => {
  try {
    const { data, error } = await serverSupabase.from("refund_requests").select("*").order("created_at", { ascending: false });
    if (error) return res.status(500).json({ success: false, error: error.message });
    const list = data || [];
    const owners = Array.from(new Set(list.map((r: any) => r.owner_user_id).filter(Boolean)));
    const bizIds = Array.from(new Set(list.map((r: any) => r.business_id).filter(Boolean)));
    const [{ data: profs }, { data: biz }] = await Promise.all([
      owners.length ? serverSupabase.from("profiles").select("user_id, full_name, email").in("user_id", owners) : Promise.resolve({ data: [] }),
      bizIds.length ? serverSupabase.from("businesses").select("id, business_name").in("id", bizIds) : Promise.resolve({ data: [] }),
    ]);
    const pMap = new Map((profs || []).map((p: any) => [p.user_id, p]));
    const bMap = new Map((biz || []).map((b: any) => [b.id, b]));
    const refunds = list.map((r: any) => ({
      ...r,
      owner: pMap.get(r.owner_user_id) || null,
      business: r.business_id ? bMap.get(r.business_id) || null : null,
    }));
    return res.json({ success: true, refunds });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/admin/refunds/update-status", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { refundId, status, admin_notes } = req.body || {};
    if (!refundId || !status) return res.status(400).json({ success: false, error: "refundId and status required" });
    const { data: refRow, error: refErr } = await serverSupabase
      .from("refund_requests")
      .update({ status, admin_notes: admin_notes || null, resolved_at: new Date().toISOString() })
      .eq("id", refundId)
      .select()
      .maybeSingle();
    if (refErr) return res.status(500).json({ success: false, error: refErr.message });
    if (status === "approved" && refRow?.owner_user_id) {
      await Promise.allSettled([
        serverSupabase.from("profiles").update({ plan: "free", updated_at: new Date().toISOString() }).eq("user_id", refRow.owner_user_id),
        bgSupabase.from("profiles").update({ plan: "free", updated_at: new Date().toISOString() }).eq("user_id", refRow.owner_user_id),
        serverSupabase.auth.admin.updateUserById(refRow.owner_user_id, { user_metadata: { plan: "free" } }),
      ]);
      try {
        referralService.syncUserEligibilityOnSubscriptionChange({
          userId: refRow.owner_user_id,
          newPlan: "free",
          newStatus: "refunded",
          reason: `Subscription refund approved (Ticket: ${refRow.ticket_id || refundId})`,
        });
        const { data: latestPay } = await serverSupabase
          .from("payment_transactions")
          .select("id, provider_order_id, provider_capture_id")
          .eq("user_id", refRow.owner_user_id)
          .eq("status", "completed")
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        const paymentRef = latestPay?.provider_order_id || latestPay?.id || refRow.ticket_id || refundId;
        if (paymentRef) {
          referralService.processRefundOrChargeback({
            paymentId: String(paymentRef),
            eventType: "refund",
            reason: admin_notes || refRow.reason || "Subscription refund approved",
          });
        }
      } catch (refHookErr) {
        console.warn("Notice processing referral refund hook:", refHookErr);
      }
    }
    return res.json({ success: true, refund: refRow });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/admin/refunds", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { ticket_id, amount, reason, owner_user_id, business_id, status, admin_notes } = req.body || {};
    if (!reason || !reason.trim()) return res.status(400).json({ success: false, error: "Reason is required" });
    const payload = {
      ticket_id: ticket_id || `REF-${Date.now().toString().slice(-6)}`,
      amount: Number(amount) || 0,
      reason: reason.trim(),
      status: status || "pending",
      owner_user_id: owner_user_id || "a375b057-debe-4239-9549-9f83b5557df2",
      business_id: business_id || null,
      admin_notes: admin_notes || null,
      created_at: new Date().toISOString(),
    };
    const { data, error } = await serverSupabase.from("refund_requests").insert(payload).select().maybeSingle();
    if (error) return res.status(500).json({ success: false, error: error.message });
    return res.json({ success: true, refund: data });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.delete("/api/admin/refunds/:id", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { error } = await serverSupabase.from("refund_requests").delete().eq("id", id);
    if (error) return res.status(500).json({ success: false, error: error.message });
    return res.json({ success: true, id });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 6. Payment Settings & Gateways
const DEFAULT_PAYMENT_GATEWAYS = [
  { gateway_key: "paypal", name: "PayPal", enabled: false, mode: "live", sort_order: 1 },
  { gateway_key: "stripe", name: "Stripe", enabled: false, mode: "sandbox", sort_order: 2 },
  { gateway_key: "jazzcash", name: "JazzCash", enabled: false, mode: "sandbox", sort_order: 3 },
  { gateway_key: "razorpay", name: "Razorpay", enabled: false, mode: "sandbox", sort_order: 4 },
  { gateway_key: "bank", name: "Manual Bank Transfer", enabled: false, mode: "live", sort_order: 5 },
];

async function ensureDefaultPaymentInfra() {
  const [{ data: existingGws }, { data: existingSettings }] = await Promise.all([
    serverSupabase.from("payment_gateways").select("*").order("sort_order", { ascending: true }),
    serverSupabase.from("payment_settings").select("*").limit(1).maybeSingle(),
  ]);

  let gateways = existingGws || [];
  const existingKeys = new Set(gateways.map((g: any) => g.gateway_key));
  const missingGws = DEFAULT_PAYMENT_GATEWAYS.filter((d) => !existingKeys.has(d.gateway_key));
  if (missingGws.length > 0) {
    await serverSupabase
      .from("payment_gateways")
      .upsert(
        missingGws.map((g) => ({
          ...g,
          public_config: {},
          credentials: {},
          updated_at: new Date().toISOString(),
        })),
        { onConflict: "gateway_key" }
      );
    const { data: reloaded } = await serverSupabase.from("payment_gateways").select("*").order("sort_order", { ascending: true });
    gateways = reloaded || gateways;
  }

  let settings = existingSettings;
  if (!settings) {
    const { data: inserted } = await serverSupabase.from("payment_settings").insert({}).select("*").maybeSingle();
    settings = inserted || {};
  }

  return { gateways, settings };
}

app.get("/api/admin/payment-settings", requirePlatformAdmin, async (_req: Request, res: Response) => {
  try {
    const { gateways, settings } = await ensureDefaultPaymentInfra();
    return res.json({ success: true, gateways: gateways || [], settings: settings || {} });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/admin/payment-settings", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { gateways, settings: ps } = req.body || {};
    const nowIso = new Date().toISOString();

    if (Array.isArray(gateways)) {
      for (const gw of gateways) {
        const key = String(gw.gateway_key || "").trim();
        if (!gw.id && !key) continue;
        const gwPayload: Record<string, any> = {
          enabled: Boolean(gw.enabled),
          mode: gw.mode === "sandbox" ? "sandbox" : "live",
          public_config: gw.public_config && typeof gw.public_config === "object" ? gw.public_config : {},
          credentials: gw.credentials && typeof gw.credentials === "object"
            ? gw.credentials
            : (gw.secret_config && typeof gw.secret_config === "object" ? gw.secret_config : {}),
          webhook_url: gw.webhook_url ? String(gw.webhook_url).trim() : null,
          sort_order: Number(gw.sort_order) || 0,
          updated_at: nowIso,
        };
        if (gw.name) gwPayload.name = String(gw.name);

        let saveErr: any = null;
        if (key) {
          const { error } = await serverSupabase
            .from("payment_gateways")
            .upsert({ gateway_key: key, name: gw.name || key, ...gwPayload }, { onConflict: "gateway_key" });
          saveErr = error;
        } else if (gw.id) {
          const { error } = await serverSupabase
            .from("payment_gateways")
            .update(gwPayload)
            .eq("id", gw.id);
          saveErr = error;
        }
        if (saveErr) {
          return res.status(500).json({ success: false, error: `Failed to save ${gw.name || key || "gateway"}: ${saveErr.message}` });
        }
      }
      invalidatePayPalConfigCache();
      const anyActive = gateways.some((g: any) =>
        Boolean(g.enabled) && (
          Boolean(g.public_config?.client_id) ||
          Boolean(g.public_config?.publishable_key) ||
          Boolean(g.public_config?.merchant_id) ||
          Boolean(g.public_config?.key_id) ||
          g.gateway_key === "bank"
        )
      );
      if (anyActive) {
        await serverSupabase
          .from("pricing_plans")
          .update({ payment_method_synced: true, updated_at: nowIso })
          .neq("id", "00000000-0000-0000-0000-000000000000");
      }
    }

    if (ps && typeof ps === "object") {
      const pPayload: Record<string, any> = {
        retry_failed: ps.retry_failed !== undefined ? Boolean(ps.retry_failed) : true,
        retry_interval_hours: Number(ps.retry_interval_hours ?? 24),
        retry_count: Number(ps.retry_count ?? 3),
        notify_user_on_failure: ps.notify_user_on_failure !== undefined ? Boolean(ps.notify_user_on_failure) : true,
        enable_refunds: ps.enable_refunds !== undefined ? Boolean(ps.enable_refunds) : true,
        allow_partial_refunds: Boolean(ps.allow_partial_refunds),
        refund_window_days: Number(ps.refund_window_days ?? 14),
        include_branding: ps.include_branding !== undefined ? Boolean(ps.include_branding) : true,
        company_address: ps.company_address ?? null,
        tax_id: ps.tax_id ?? null,
        invoice_footer: ps.invoice_footer ?? null,
        multi_gateway_failover: ps.multi_gateway_failover !== undefined ? Boolean(ps.multi_gateway_failover) : true,
        sandbox_mode: Boolean(ps.sandbox_mode),
        fraud_detection: ps.fraud_detection !== undefined ? Boolean(ps.fraud_detection) : true,
        auto_send_invoices: Boolean(ps.auto_send_invoices),
        payout_method: ps.payout_method || "paypal",
        payout_account: ps.payout_account ?? null,
        payout_min_amount: Number(ps.payout_min_amount ?? 50),
        payout_schedule: ps.payout_schedule || "monthly",
        payout_currency: String(ps.payout_currency || "USD").toUpperCase(),
        updated_at: nowIso,
      };

      let settingsErr: any = null;
      if (ps.id) {
        const { error } = await serverSupabase.from("payment_settings").update(pPayload).eq("id", ps.id);
        settingsErr = error;
      } else {
        const { data: existingRow } = await serverSupabase.from("payment_settings").select("id").limit(1).maybeSingle();
        if (existingRow?.id) {
          const { error } = await serverSupabase.from("payment_settings").update(pPayload).eq("id", existingRow.id);
          settingsErr = error;
        } else {
          const { error } = await serverSupabase.from("payment_settings").insert(pPayload);
          settingsErr = error;
        }
      }
      if (settingsErr) {
        return res.status(500).json({ success: false, error: `Failed to save payment settings: ${settingsErr.message}` });
      }
    }

    const { gateways: freshGateways, settings: freshSettings } = await ensureDefaultPaymentInfra();
    return res.json({ success: true, gateways: freshGateways, settings: freshSettings });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/admin/payment-gateways/paypal/test", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const { data: gw } = await serverSupabase
      .from("payment_gateways")
      .select("mode, public_config, credentials")
      .eq("gateway_key", "paypal")
      .maybeSingle();

    const mode = String(body.mode || gw?.mode || process.env.PAYPAL_MODE || "live").toLowerCase();
    const clientId = String(body.client_id || (gw?.public_config as any)?.client_id || process.env.PAYPAL_CLIENT_ID || "").trim();
    const credsObj = (gw?.credentials as any) || {};
    const secret = String(body.secret || credsObj.secret || credsObj.client_secret || process.env.PAYPAL_SECRET || "").trim();

    if (!clientId || !secret) {
      return res.status(400).json({
        success: false,
        error: "PayPal Client ID and Secret Key are both required before testing the connection.",
      });
    }

    const baseUrl = mode === "sandbox" ? "https://api-m.sandbox.paypal.com" : "https://api-m.paypal.com";
    const basicAuth = Buffer.from(`${clientId}:${secret}`).toString("base64");
    const oauthRes = await fetch(`${baseUrl}/v1/oauth2/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${basicAuth}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    });

    const oauthJson: any = await oauthRes.json().catch(() => ({}));
    if (!oauthRes.ok || !oauthJson?.access_token) {
      return res.status(400).json({
        success: false,
        error:
          oauthJson?.error_description ||
          oauthJson?.message ||
          `PayPal ${mode} OAuth check failed (HTTP ${oauthRes.status}). Verify your Client ID and Secret Key.`,
      });
    }

    return res.json({
      success: true,
      mode,
      message: `PayPal ${mode === "sandbox" ? "Sandbox" : "Live"} OAuth verified cleanly.`,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || "PayPal connection test failed.",
    });
  }
});

app.post("/api/admin/payment-gateways/stripe/test", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const { data: gw } = await serverSupabase
      .from("payment_gateways")
      .select("mode, public_config, credentials")
      .eq("gateway_key", "stripe")
      .maybeSingle();

    const publishableKey = String(
      body.publishable_key || (gw?.public_config as any)?.publishable_key || process.env.STRIPE_PUBLISHABLE_KEY || ""
    ).trim();
    const credsObj = (gw?.credentials as any) || {};
    const secretKey = String(
      body.secret_key || credsObj.secret_key || process.env.STRIPE_SECRET_KEY || ""
    ).trim();
    const mode = String(body.mode || gw?.mode || (publishableKey.startsWith("pk_test_") ? "sandbox" : "live")).toLowerCase();

    if (!publishableKey) {
      return res.status(400).json({
        success: false,
        error: "Stripe Publishable Key (pk_live_... or pk_test_...) is required.",
      });
    }
    if (!isValidStripePublishableKeyFormat(publishableKey)) {
      return res.status(400).json({
        success: false,
        error: "Stripe Publishable Key format is invalid. Expected pk_live_... or pk_test_....",
      });
    }
    if (!secretKey) {
      return res.status(400).json({
        success: false,
        error: "Stripe Secret Key (sk_live_... or sk_test_...) is missing.",
      });
    }
    if (secretKey.startsWith("whsec_")) {
      return res.status(400).json({
        success: false,
        error: "A Stripe Webhook Signing Secret (whsec_...) was entered into Secret Key. Move whsec_... to Webhook Secret and enter your API Secret Key (sk_live_... or sk_test_...).",
      });
    }
    if (!isValidStripeSecretKeyFormat(secretKey)) {
      return res.status(400).json({
        success: false,
        error: "Stripe Secret Key format is invalid. Expected sk_live_..., sk_test_..., rk_live_..., or rk_test_....",
      });
    }

    const pubIsLive = publishableKey.startsWith("pk_live_");
    const secIsLive = secretKey.includes("_live_");
    if (pubIsLive !== secIsLive) {
      return res.status(400).json({
        success: false,
        error: "Key environment mismatch: Publishable Key and Secret Key must both be Live or both be Test.",
      });
    }

    const balanceRes = await fetch("https://api.stripe.com/v1/balance", {
      headers: {
        Authorization: `Bearer ${secretKey}`,
      },
    });
    const balanceJson: any = await balanceRes.json().catch(() => ({}));
    if (!balanceRes.ok || balanceJson?.error) {
      return res.status(400).json({
        success: false,
        error: balanceJson?.error?.message || `Stripe verification failed (HTTP ${balanceRes.status}). Check your Secret Key.`,
      });
    }

    let cardAvailable: boolean | undefined;
    let chargesEnabled: boolean | undefined;
    let cardCapability: string | undefined;
    try {
      const [pmcRes, acctRes] = await Promise.all([
        fetch("https://api.stripe.com/v1/payment_method_configurations", {
          headers: { Authorization: `Bearer ${secretKey}` },
        }),
        fetch("https://api.stripe.com/v1/account", {
          headers: { Authorization: `Bearer ${secretKey}` },
        }),
      ]);
      if (pmcRes.ok) {
        const pmcJson: any = await pmcRes.json().catch(() => ({}));
        if (pmcJson?.data?.[0]?.card && typeof pmcJson.data[0].card.available === "boolean") {
          cardAvailable = pmcJson.data[0].card.available;
        }
      }
      if (acctRes.ok) {
        const acctJson: any = await acctRes.json().catch(() => ({}));
        if (typeof acctJson?.charges_enabled === "boolean") {
          chargesEnabled = acctJson.charges_enabled;
        }
        if (acctJson?.capabilities?.card_payments) {
          cardCapability = String(acctJson.capabilities.card_payments);
        }
      }
    } catch {
      /* optional diagnostic capability check */
    }

    const baseMsg = `Stripe ${secIsLive ? "Live" : "Test"} API credentials verified cleanly.`;
    const needsActivation = chargesEnabled === false || cardAvailable === false || (cardCapability && cardCapability !== "active");
    const cardWarning = needsActivation
      ? " Note: Your Stripe account still shows live card charges inactive (charges_enabled: false / card_payments: inactive). Finish Stripe business verification & activate Cards at https://dashboard.stripe.com/settings/payment_methods before live cards can be charged."
      : "";

    return res.json({
      success: true,
      mode: secIsLive ? "live" : mode,
      livemode: Boolean(balanceJson?.livemode ?? secIsLive),
      cardAvailable,
      chargesEnabled,
      cardCapability,
      message: `${baseMsg}${cardWarning}`,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || "Stripe connection test failed.",
    });
  }
});

// Realtime Payment Transactions Management
app.get("/api/admin/payment-transactions", requirePlatformAdmin, async (_req: Request, res: Response) => {
  try {
    const { data, error } = await serverSupabase
      .from("payment_transactions")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) return res.status(500).json({ success: false, error: error.message });
    const mapped = (data || []).map((t: any) => ({
      ...t,
      gateway: t.provider || t.method || "stripe",
      customer_email: t.payer_email,
      transaction_reference: t.provider_order_id || t.provider_capture_id,
    }));
    return res.json({ success: true, transactions: mapped });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/admin/payment-transactions", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { gateway, provider, amount, currency, status, customer_email, payer_email, plan, transaction_reference } = req.body || {};
    if (!amount) return res.status(400).json({ success: false, error: "Amount required" });
    const payload = {
      provider: provider || gateway || "stripe",
      amount: Number(amount) || 0,
      currency: (currency || "USD").toUpperCase(),
      status: status || "completed",
      payer_email: payer_email || customer_email || null,
      plan: plan || "standard",
      cycle: "monthly",
      method: gateway || "card",
      provider_order_id: transaction_reference || `txn_${Date.now()}`,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await serverSupabase.from("payment_transactions").insert(payload).select().maybeSingle();
    if (error) return res.status(500).json({ success: false, error: error.message });
    return res.json({
      success: true,
      transaction: {
        ...data,
        gateway: data?.provider,
        customer_email: data?.payer_email,
        transaction_reference: data?.provider_order_id,
      },
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.delete("/api/admin/payment-transactions/:id", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { error } = await serverSupabase.from("payment_transactions").delete().eq("id", id);
    if (error) return res.status(500).json({ success: false, error: error.message });
    return res.json({ success: true, id });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 7. Authoritative Server-Side Checkout Quote, Order Creation, Capture Verification & Webhook
app.get("/api/checkout/payment-config", async (_req: Request, res: Response) => {
  try {
    const [paypal, stripe] = await Promise.all([
      getPublicPayPalGatewayConfig(),
      getPublicStripeGatewayConfig(),
    ]);
    return res.json({ success: true, paypal, stripe });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || "Failed to inspect checkout gateway configuration.",
    });
  }
});

app.post("/api/checkout/quote", async (req: Request, res: Response) => {
  try {
    const authUser = await getAuthenticatedUser(req);
    const { plan, cycle, couponCode, referralCode, currency, isRenewal } = req.body || {};
    const norm = normalizeCheckoutPlanAndCycle(plan, cycle);
    if (!norm.valid || !norm.plan || !norm.cycle) {
      return res.status(400).json({ success: false, error: norm.error || "Invalid plan or billing cycle." });
    }
    const quote = await resolveAuthoritativePlanQuote({
      plan: norm.plan,
      cycle: norm.cycle,
      userId: authUser?.id,
      couponCode: couponCode || null,
      referralCode: referralCode || null,
      requestedCurrency: currency || "USD",
      isRenewal: Boolean(isRenewal),
    });
    return res.json({
      success: true,
      quote: {
        ...quote,
        subtotal: +(quote.subtotalCents / 100).toFixed(2),
        discount: +(quote.discountCents / 100).toFixed(2),
        tax: +(quote.taxCents / 100).toFixed(2),
        total: +(quote.expectedAmountCents / 100).toFixed(2),
      },
    });
  } catch (err: any) {
    if (err instanceof CheckoutValidationError) {
      return res.status(err.status).json({ success: false, error: err.message });
    }
    return res.status(500).json({ success: false, error: err?.message || "Failed to compute checkout quote." });
  }
});

app.post("/api/checkout/create-order", async (req: Request, res: Response) => {
  try {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      return res.status(401).json({ success: false, error: "Authentication required before initiating payment." });
    }

    const { plan, cycle, couponCode, referralCode, currency, fullName, gateway, isRenewal, recurringConsent, consentSource } = req.body || {};
    const result = await createCheckoutOrder({
      userId: authUser.id,
      email: authUser.email || "",
      fullName: fullName || (authUser.user_metadata?.full_name as string) || undefined,
      plan,
      cycle,
      couponCode: couponCode || null,
      referralCode: referralCode || null,
      currency: currency || "USD",
      gateway: gateway === "stripe" ? "stripe" : "paypal",
      isRenewal: Boolean(isRenewal),
      recurringConsent: Boolean(recurringConsent),
      consentSource: consentSource ? String(consentSource) : null,
    });

    return res.json({
      success: true,
      gateway: result.gateway,
      orderId: result.orderId,
      approveUrl: result.approveUrl,
      clientSecret: result.clientSecret,
      quote: {
        ...result.quote,
        subtotal: +(result.quote.subtotalCents / 100).toFixed(2),
        discount: +(result.quote.discountCents / 100).toFixed(2),
        tax: +(result.quote.taxCents / 100).toFixed(2),
        total: +(result.quote.expectedAmountCents / 100).toFixed(2),
      },
    });
  } catch (err: any) {
    if (err instanceof CheckoutValidationError) {
      return res.status(err.status).json({ success: false, error: err.message });
    }
    return res.status(500).json({ success: false, error: err?.message || "Failed to create checkout order." });
  }
});

app.post("/api/checkout/verify-payment", async (req: Request, res: Response) => {
  try {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      return res.status(401).json({ success: false, error: "Authentication required to verify payment." });
    }
    const { orderId, plan, cycle, fullName, referralCode } = req.body || {};
    const isAdminCaller = authUser.email?.toLowerCase() === "gepardwebs@gmail.com";

    const verified = await verifyAndActivateCheckoutOrder({
      orderId,
      callerUserId: authUser.id,
      callerEmail: authUser.email,
      isAdminCaller,
      requestedPlan: plan || null,
      requestedCycle: cycle || null,
      fullName: fullName || null,
      referralCode: referralCode || null,
      source: "client_capture",
    });

    return res.json(verified);
  } catch (err: any) {
    if (err instanceof CheckoutValidationError) {
      return res.status(err.status).json({ success: false, error: err.message });
    }
    return res.status(500).json({ success: false, error: err?.message || "Payment verification failed." });
  }
});

app.get("/api/checkout/order-status/:orderId", async (req: Request, res: Response) => {
  try {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const orderId = String(req.params.orderId || "").trim();
    const isAdminCaller = authUser.email?.toLowerCase() === "gepardwebs@gmail.com";
    const status = await getCheckoutOrderStatus({
      orderId,
      callerUserId: authUser.id,
      callerEmail: authUser.email,
      isAdminCaller,
    });
    return res.json(status);
  } catch (err: any) {
    if (err instanceof CheckoutValidationError) {
      return res.status(err.status).json({ success: false, error: err.message });
    }
    return res.status(500).json({ success: false, error: err?.message || "Failed to inspect order status." });
  }
});

// Hardened legacy activation route: ALWAYS requires auth + real payment order verification (no unverified skip!)
app.post("/api/checkout/activate-plan", async (req: Request, res: Response) => {
  try {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      return res.status(401).json({ success: false, error: "Authentication and verified payment orderId required." });
    }
    const { orderId, plan, cycle, fullName, referralCode, userId } = req.body || {};
    const isAdminCaller = authUser.email?.toLowerCase() === "gepardwebs@gmail.com";
    if (userId && userId !== authUser.id && !isAdminCaller) {
      return res.status(403).json({ success: false, error: "Cannot activate a subscription for another user." });
    }
    if (!orderId) {
      return res.status(400).json({
        success: false,
        code: "PAYMENT_VERIFICATION_REQUIRED",
        error: "Verified gateway payment orderId is required before activating a plan.",
      });
    }

    const verified = await verifyAndActivateCheckoutOrder({
      orderId,
      callerUserId: authUser.id,
      callerEmail: authUser.email,
      isAdminCaller,
      requestedPlan: plan || null,
      requestedCycle: cycle || null,
      fullName: fullName || null,
      referralCode: referralCode || null,
      source: "client_capture",
    });

    return res.json(verified);
  } catch (err: any) {
    if (err instanceof CheckoutValidationError) {
      return res.status(err.status).json({ success: false, error: err.message });
    }
    console.error("Plan activation error:", err);
    return res.status(500).json({ success: false, error: err?.message || "Plan activation failed." });
  }
});

app.post("/api/webhooks/paypal", async (req: Request, res: Response) => {
  try {
    const rawBody = (req as any).rawBody || JSON.stringify(req.body || {});
    const result = await processPayPalWebhookEvent({
      headers: req.headers,
      rawBody,
      body: req.body,
    });
    return res.status(result.status).json(result.payload);
  } catch (err: any) {
    if (err instanceof CheckoutValidationError) {
      return res.status(err.status).json({ success: false, error: err.message });
    }
    return res.status(500).json({ success: false, error: err?.message || "Webhook processing failed." });
  }
});

app.post("/api/webhooks/stripe", async (req: Request, res: Response) => {
  try {
    const rawBody = (req as any).rawBody || JSON.stringify(req.body || {});
    const sigHeader = Array.isArray(req.headers["stripe-signature"])
      ? req.headers["stripe-signature"][0]
      : req.headers["stripe-signature"];
    const result = await processStripeWebhookEvent({
      signatureHeader: sigHeader,
      rawBody,
      body: req.body,
    });
    return res.status(result.status).json(result.payload);
  } catch (err: any) {
    if (err instanceof CheckoutValidationError) {
      return res.status(err.status).json({ success: false, error: err.message });
    }
    return res.status(500).json({ success: false, error: err?.message || "Stripe webhook processing failed." });
  }
});

// User Subscription Renewal Notification (authenticated, deduplicated, honest channel capabilities)
app.post("/api/user/subscription/send-renewal-reminder", async (req: Request, res: Response) => {
  try {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const { userId } = req.body || {};
    const targetUserId = userId || authUser.id;
    const isAdminCaller = authUser.email?.toLowerCase() === "gepardwebs@gmail.com";
    if (targetUserId !== authUser.id && !isAdminCaller) {
      return res.status(403).json({ success: false, error: "Cannot trigger reminders for another user." });
    }

    const result = await sendDeduplicatedManualRenewalReminder({
      userId: targetUserId,
      email: authUser.email,
    });

    return res.json({
      success: true,
      sent: result.sent,
      alreadySent: result.alreadySent,
      notification: result.notification,
      channelCapabilities: result.channelCapabilities,
      message: result.alreadySent
        ? "A renewal reminder for this billing window was already dispatched."
        : result.sent
        ? result.channelCapabilities.emailConfigured
          ? "In-app and email renewal reminders dispatched."
          : "In-app renewal reminder recorded. Note: external email SMTP/provider is not configured."
        : "No renewal reminder needed for this plan.",
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// User Subscription Lifecycle Summary (dates, status, history, attempts, notifications, honest channels)
app.get("/api/user/subscription/lifecycle", async (req: Request, res: Response) => {
  try {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const targetUserId = (req.query.userId as string) || authUser.id;
    const isAdminCaller = authUser.email?.toLowerCase() === "gepardwebs@gmail.com";
    if (targetUserId !== authUser.id && !isAdminCaller) {
      return res.status(403).json({ success: false, error: "Cannot access another user's subscription lifecycle." });
    }
    const summary = await getUserSubscriptionLifecycleSummary(targetUserId, authUser.email);
    return res.json({ success: true, ...summary });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// User Auto-Renew & Cancel-at-Period-End Control (authenticated, consent-gated)
app.post("/api/user/subscription/auto-renew", async (req: Request, res: Response) => {
  try {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const { userId, autoRenew, cancelAtPeriodEnd, recurringConsent, consentSource } = req.body || {};
    const targetUserId = userId || authUser.id;
    const isAdminCaller = authUser.email?.toLowerCase() === "gepardwebs@gmail.com";
    if (targetUserId !== authUser.id && !isAdminCaller) {
      return res.status(403).json({ success: false, error: "Cannot modify another user's auto-renew settings." });
    }

    const result = await updateUserAutoRenewPreference({
      userId: targetUserId,
      autoRenew: typeof autoRenew === "boolean" ? autoRenew : undefined,
      cancelAtPeriodEnd: typeof cancelAtPeriodEnd === "boolean" ? cancelAtPeriodEnd : undefined,
      recurringConsent: Boolean(recurringConsent),
      consentSource: consentSource ? String(consentSource) : "user_subscription_page",
    });
    return res.json({
      success: result.success,
      message: result.message,
      subscription: result.record,
      channelCapabilities: getNotificationChannelCapabilities(),
    });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

// Admin Subscription Lifecycle Monitoring & Recovery Routes
app.get("/api/admin/subscriptions/lifecycle", requirePlatformAdmin, async (_req: Request, res: Response) => {
  try {
    const overview = await getAdminSubscriptionMonitoringOverview();
    return res.json({ success: true, ...overview });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/admin/subscriptions/run-lifecycle", requirePlatformAdmin, async (_req: Request, res: Response) => {
  try {
    const run = await runSubscriptionLifecycleScheduler("manual_admin");
    return res.json({ success: true, run });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/admin/subscriptions/:userId/review", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const adminUser = await getAuthenticatedUser(req);
    const targetUserId = String(req.params.userId || "").trim();
    const { action, plan, cycle, reason } = req.body || {};
    if (!targetUserId) {
      return res.status(400).json({ success: false, error: "Target userId is required." });
    }
    if (!action || !["re_evaluate", "force_expire_to_free", "grant_complimentary"].includes(action)) {
      return res.status(400).json({ success: false, error: "Invalid review action." });
    }
    const result = await adminReviewSubscriptionLifecycle({
      targetUserId,
      adminUserId: adminUser?.id || "platform_admin",
      action,
      plan,
      cycle,
      reason: String(reason || ""),
    });
    return res.json(result);
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

// ============================================================================
// Mobile Navigation Configuration & Management API Routes
// ============================================================================
app.get("/api/mobile-navigation/config", async (req: Request, res: Response) => {
  try {
    const scopeParam = String(req.query.scope || "user").toLowerCase().trim();
    if (scopeParam !== "user" && scopeParam !== "admin") {
      return res.status(400).json({ success: false, error: "Invalid scope parameter. Must be 'user' or 'admin'." });
    }

    const actor = await mobileNavigationService.resolveActor(req);
    if (scopeParam === "admin") {
      if (!actor) {
        return res.status(401).json({ success: false, error: "Authentication required for admin mobile navigation." });
      }
      if (!actor.canReadAdminNav) {
        return res.status(403).json({ success: false, error: "Administrator privileges required for admin mobile navigation." });
      }
    }

    res.setHeader("Cache-Control", "no-store, max-age=0");
    const config = await mobileNavigationService.getConfigForScope(scopeParam);
    return res.json({ success: true, config });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to load mobile navigation configuration." });
  }
});

app.get("/api/admin/mobile-navigation", async (req: Request, res: Response) => {
  try {
    const actor = await mobileNavigationService.requireAdmin(req, res, "read");
    if (!actor) return;
    res.setHeader("Cache-Control", "no-store, max-age=0");
    const snapshot = await mobileNavigationService.getAdminSnapshot(actor);
    return res.json({ success: true, ...snapshot });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to load admin mobile navigation." });
  }
});

app.put("/api/admin/mobile-navigation/:scope", async (req: Request, res: Response) => {
  try {
    const actor = await mobileNavigationService.requireAdmin(req, res, "write");
    if (!actor) return;

    const scopeParam = String(req.params.scope || "").toLowerCase().trim();
    if (scopeParam !== "user" && scopeParam !== "admin") {
      return res.status(400).json({ success: false, error: "Invalid scope. Must be 'user' or 'admin'." });
    }

    const expectedVersion =
      req.body?.expected_version !== undefined ? Number(req.body.expected_version) : undefined;
    const result = await mobileNavigationService.saveConfig({
      scope: scopeParam,
      payload: req.body,
      actor,
      expectedVersion: expectedVersion !== undefined && !Number.isNaN(expectedVersion) ? expectedVersion : undefined,
    });

    if (!result.success) {
      return res.status(result.status).json({
        success: false,
        error: result.error,
        errors: result.errors,
      });
    }

    return res.json({
      success: true,
      config: result.config,
      audit: result.audit,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to save mobile navigation configuration." });
  }
});

app.post("/api/admin/mobile-navigation/:scope/reset", async (req: Request, res: Response) => {
  try {
    const actor = await mobileNavigationService.requireAdmin(req, res, "write");
    if (!actor) return;

    const scopeParam = String(req.params.scope || "").toLowerCase().trim();
    if (scopeParam !== "user" && scopeParam !== "admin") {
      return res.status(400).json({ success: false, error: "Invalid scope. Must be 'user' or 'admin'." });
    }

    const result = await mobileNavigationService.resetConfig({ scope: scopeParam, actor });
    return res.json({
      success: true,
      config: result.config,
      audit: result.audit,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to reset mobile navigation configuration." });
  }
});

// ============================================================================
// AI Assistant Mobile Avatar & Display Settings API Routes
// ============================================================================
app.get("/api/ai-assistant/mobile-settings", async (_req: Request, res: Response) => {
  try {
    res.setHeader("Cache-Control", "no-store, max-age=0");
    const settings = await aiAssistantMobileSettingsService.getSettings();
    return res.json({ success: true, settings });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || "Failed to load AI Assistant mobile settings.",
    });
  }
});

app.put("/api/admin/ai-assistant/mobile-settings", async (req: Request, res: Response) => {
  try {
    const actor = await mobileNavigationService.requireAdmin(req, res, "write");
    if (!actor) return;

    const result = await aiAssistantMobileSettingsService.saveSettings({
      payload: req.body,
      actor,
    });

    if (!result.success) {
      return res.status(result.status).json({
        success: false,
        error: result.error,
        errors: result.errors,
      });
    }

    return res.json({
      success: true,
      settings: result.settings,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || "Failed to save AI Assistant mobile settings.",
    });
  }
});

app.post("/api/admin/ai-assistant/mobile-settings/reset", async (req: Request, res: Response) => {
  try {
    const actor = await mobileNavigationService.requireAdmin(req, res, "write");
    if (!actor) return;

    const result = await aiAssistantMobileSettingsService.resetSettings(actor);
    return res.json({
      success: true,
      settings: result.settings,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || "Failed to reset AI Assistant mobile settings.",
    });
  }
});

app.post("/api/mobile-navigation/lookup-barcode", async (req: Request, res: Response) => {
  try {
    const authUser = await organizationAuthService.resolveUser(req);
    if (!authUser) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const businessId = String(req.body?.businessId || "").trim();
    const code = String(req.body?.code || "").trim();
    if (!businessId || !code) {
      return res.status(400).json({ success: false, error: "businessId and code are required." });
    }

    const access = await organizationAuthService.authorizeOrganizationAccess({
      userId: authUser.userId,
      businessId,
      isPlatformAdmin: authUser.isPlatformAdmin,
    });
    if (!access.allowed) {
      return res.status(403).json({ success: false, error: access.reason || "Business access denied." });
    }

    const [{ data: byBarcode, error: err1 }, { data: bySku, error: err2 }] = await Promise.all([
      serverSupabase
        .from("products")
        .select("id, name, internal_sku, barcode, retail_price, stock_units, status")
        .eq("business_id", businessId)
        .eq("barcode", code)
        .limit(5),
      serverSupabase
        .from("products")
        .select("id, name, internal_sku, barcode, retail_price, stock_units, status")
        .eq("business_id", businessId)
        .eq("internal_sku", code)
        .limit(5),
    ]);

    if (err1 || err2) {
      return res.status(500).json({ success: false, error: (err1 || err2)?.message || "Lookup failed." });
    }

    const seenIds = new Set<string>();
    const products = [...(byBarcode || []), ...(bySku || [])].filter((p: any) => {
      if (!p?.id || seenIds.has(p.id)) return false;
      seenIds.add(p.id);
      return true;
    });

    return res.json({
      success: true,
      matches: products.slice(0, 5),
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to look up barcode." });
  }
});

// User Subscription Change Upcoming Cycle & Auto-Renewal Handling (strictly authenticated + no unpaid tier/lifetime escalation)
app.post("/api/user/subscription/change-upcoming-cycle", async (req: Request, res: Response) => {
  try {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const { userId, upcomingCycle, upcomingTier } = req.body || {};
    const targetUserId = userId || authUser.id;
    const isAdminCaller = authUser.email?.toLowerCase() === "gepardwebs@gmail.com";
    if (targetUserId !== authUser.id && !isAdminCaller) {
      return res.status(403).json({ success: false, error: "Cannot modify another user's subscription." });
    }
    if (!upcomingCycle && !upcomingTier) {
      return res.status(400).json({ success: false, error: "upcomingCycle required" });
    }

    const reqCycle = upcomingCycle ? String(upcomingCycle).toLowerCase().trim() : "";
    if (reqCycle === "lifetime") {
      return res.status(403).json({
        success: false,
        code: "PAYMENT_VERIFICATION_REQUIRED",
        error: "Lifetime plan requires one-time checkout payment verification.",
      });
    }
    if (reqCycle && reqCycle !== "monthly" && reqCycle !== "yearly") {
      return res.status(400).json({ success: false, error: "Upcoming cycle must be 'monthly' or 'yearly'." });
    }

    // Evaluate lifecycle first so expired subscriptions cannot change upcoming cycle
    const currentEval = await evaluateUserSubscriptionLifecycle(targetUserId, {
      email: authUser.email,
      processTransitions: true,
    });
    if (currentEval.effectivePlan === "free") {
      return res.status(404).json({ success: false, error: "No active paid subscription found" });
    }

    // Retrieve active subscription
    const { data: subData } = await serverSupabase
      .from("subscriptions")
      .select("*")
      .eq("owner_user_id", targetUserId)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!subData) {
      return res.status(404).json({ success: false, error: "No active paid subscription found" });
    }

    const currentTier = String(subData.tier || "free").toLowerCase().trim();
    const reqTier = upcomingTier ? String(upcomingTier).toLowerCase().trim() : currentTier;

    if (reqTier !== currentTier && !isAdminCaller) {
      return res.status(403).json({
        success: false,
        code: "PAYMENT_VERIFICATION_REQUIRED",
        error: "Plan tier upgrades require verified checkout payment.",
      });
    }
    if (currentTier === "free" || String(subData.cycle || "").toLowerCase() === "lifetime") {
      return res.status(400).json({ success: false, error: "Upcoming cycle changes apply only to recurring paid subscriptions." });
    }

    const targetCycle = (reqCycle || subData.cycle || "monthly") as "monthly" | "yearly";
    const quote = await resolveAuthoritativePlanQuote({
      plan: currentTier === "premium" ? "premium" : "standard",
      cycle: targetCycle,
      userId: targetUserId,
    });
    const renewalAmount = +(quote.subtotalCents / 100).toFixed(2);

    const patch: Record<string, any> = {
      cycle: targetCycle,
      tier: currentTier,
      amount: renewalAmount,
      upcoming_cycle: targetCycle,
      updated_at: new Date().toISOString(),
    };

    await Promise.allSettled([
      serverSupabase.from("subscriptions").update(patch).eq("id", subData.id),
      bgSupabase.from("subscriptions").update(patch).eq("id", subData.id),
      updateUpcomingRenewalCycle({ userId: targetUserId, upcomingCycle: targetCycle }),
    ]);

    systemActivityEvents.unshift({
      id: `cycle_chg_${targetUserId}_${Date.now()}`,
      userId: targetUserId,
      title: `Upcoming Renewal Updated: ${String(targetCycle).toUpperCase()}`,
      description: `Your next renewal will now renew on the ${String(targetCycle).toUpperCase()} schedule ($${renewalAmount.toFixed(2)}) on ${subData.next_billing_date ? new Date(subData.next_billing_date).toLocaleDateString() : "next billing date"}.`,
      type: "billing",
      createdAt: new Date().toISOString(),
      unread: true,
    } as any);

    return res.json({
      success: true,
      message: `Upcoming renewal schedule updated to ${String(targetCycle).toUpperCase()}`,
      subscription: { ...subData, ...patch },
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// User Subscription Payment Method Management (authenticated owner only)
app.get("/api/user/subscription/payment-method", async (req: Request, res: Response) => {
  try {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const userId = (req.query.userId as string) || (req.query.user_id as string) || authUser.id;
    const isAdminCaller = authUser.email?.toLowerCase() === "gepardwebs@gmail.com";
    if (userId !== authUser.id && !isAdminCaller) {
      return res.status(403).json({ success: false, error: "Cannot access another user's payment method." });
    }

    const { data: subData } = await serverSupabase
      .from("subscriptions")
      .select("*")
      .eq("owner_user_id", userId)
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const isAdminManual = subData?.source === "admin_manual" || subData?.payment_method === null;
    const paymentMethod = await getUserPaymentMethod(userId);

    return res.json({
      success: true,
      paymentMethod,
      isAdminManual,
      subscription: subData || null,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/user/subscription/payment-method", async (req: Request, res: Response) => {
  try {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const { userId, type, card, paypal, source } = req.body || {};
    const targetUserId = userId || authUser.id;
    const isAdminCaller = authUser.email?.toLowerCase() === "gepardwebs@gmail.com";
    if (targetUserId !== authUser.id && !isAdminCaller) {
      return res.status(403).json({ success: false, error: "Cannot update another user's payment method." });
    }
    if (!type || (type !== "card" && type !== "paypal")) {
      return res.status(400).json({ success: false, error: "Valid payment method type ('card' or 'paypal') required" });
    }

    const saved = await saveUserPaymentMethod(targetUserId, {
      type,
      card,
      paypal,
      source: source || "user_manual",
    });

    return res.json({ success: true, paymentMethod: saved });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

app.delete("/api/user/subscription/payment-method", async (req: Request, res: Response) => {
  try {
    const authUser = await getAuthenticatedUser(req);
    if (!authUser) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const userId = (req.body?.userId as string) || (req.query?.userId as string) || authUser.id;
    const isAdminCaller = authUser.email?.toLowerCase() === "gepardwebs@gmail.com";
    if (userId !== authUser.id && !isAdminCaller) {
      return res.status(403).json({ success: false, error: "Cannot delete another user's payment method." });
    }

    await removeUserPaymentMethod(userId);
    return res.json({ success: true, message: "Payment method removed successfully" });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// 8. Plan Limits & Feature Modules
app.get("/api/admin/plan-limits", async (_req: Request, res: Response) => {
  try {
    const { data, error } = await serverSupabase.from("plan_limits").select("*");
    if (error) return res.status(500).json({ success: false, error: error.message });
    return res.json({ success: true, limits: data || [] });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/admin/plan-limits", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { updates } = req.body || {};
    if (!Array.isArray(updates) || updates.length === 0) {
      return res.status(400).json({ success: false, error: "updates array required" });
    }
    for (const item of updates) {
      if (!item.id) continue;
      await serverSupabase.from("plan_limits").update({
        limit_value: item.limit_value !== undefined ? item.limit_value : null,
        is_locked: Boolean(item.is_locked),
        updated_at: new Date().toISOString(),
      }).eq("id", item.id);
    }
    return res.json({ success: true });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Public read-only live feature control endpoint for User Panel & Marketing pages
app.get("/api/feature-modules", async (_req: Request, res: Response) => {
  try {
    const modules = await featureMetadataService.ensureCatalogSeeded();
    const safeModules = modules.map((m: any) => ({
      id: m.id,
      module_code: m.module_code,
      name: m.name,
      function_group: m.function_group,
      description: m.description,
      version_target: m.version_target,
      lifecycle_phase: m.lifecycle_phase,
      global_active: Boolean(m.global_active),
      plan_free: Boolean(m.plan_free),
      plan_standard: Boolean(m.plan_standard),
      plan_premium: Boolean(m.plan_premium),
      health: m.health || "optimal",
      latency_ms: Number(m.latency_ms ?? 15),
    }));
    return res.json({ success: true, modules: safeModules });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to load platform features" });
  }
});

app.get("/api/admin/feature-modules", requirePlatformAdmin, async (_req: Request, res: Response) => {
  try {
    const modules = await featureMetadataService.ensureCatalogSeeded();
    return res.json({ success: true, modules });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to load admin feature modules" });
  }
});

app.post("/api/admin/feature-modules/restore-roadmap", requirePlatformAdmin, async (_req: Request, res: Response) => {
  try {
    const modules = await featureMetadataService.ensureCatalogSeeded(true);
    return res.json({ success: true, modules });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to restore roadmap catalog" });
  }
});

app.post("/api/admin/feature-modules", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { id, module_code, updates } = req.body || {};

    const applySingleUpdate = async (item: Record<string, any>) => {
      if (!item.id && !item.module_code) return;
      const patch: Record<string, any> = { updated_at: new Date().toISOString() };
      if (item.global_active !== undefined) patch.global_active = Boolean(item.global_active);
      if (item.lifecycle_phase !== undefined) {
        const cleanPhase = featureMetadataService.sanitizeLifecyclePhase(item.lifecycle_phase);
        if (cleanPhase) patch.lifecycle_phase = cleanPhase;
      }
      if (item.plan_free !== undefined) patch.plan_free = Boolean(item.plan_free);
      if (item.plan_standard !== undefined) patch.plan_standard = Boolean(item.plan_standard);
      if (item.plan_premium !== undefined) patch.plan_premium = Boolean(item.plan_premium);
      if (typeof item.name === "string" && item.name.trim()) patch.name = item.name.trim().slice(0, 140);
      if (typeof item.description === "string") patch.description = item.description.trim().slice(0, 600);
      if (item.function_group !== undefined) {
        const cleanGroup = featureMetadataService.sanitizeFunctionGroup(item.function_group);
        if (cleanGroup) patch.function_group = cleanGroup;
      }

      const cleanVersion = featureMetadataService.sanitizeVersionTarget(item.version_target);
      let resolvedCode = typeof item.module_code === "string" ? item.module_code.trim() : "";

      if (item.id) {
        if (!resolvedCode) {
          const { data: existing } = await serverSupabase
            .from("feature_modules")
            .select("module_code")
            .eq("id", item.id)
            .maybeSingle();
          resolvedCode = existing?.module_code || "";
        }
        await Promise.allSettled([
          serverSupabase.from("feature_modules").update(patch).eq("id", item.id),
          serverSupabase.from("public_feature_modules").update(patch).eq("id", item.id),
          bgSupabase.from("feature_modules").update(patch).eq("id", item.id),
        ]);
      } else if (resolvedCode) {
        await Promise.allSettled([
          serverSupabase.from("feature_modules").update(patch).eq("module_code", resolvedCode),
          serverSupabase.from("public_feature_modules").update(patch).eq("module_code", resolvedCode),
          bgSupabase.from("feature_modules").update(patch).eq("module_code", resolvedCode),
        ]);
      }

      if (resolvedCode && (cleanVersion || typeof item.source_file_url === "string")) {
        featureMetadataService.setMetadata(resolvedCode, {
          version_target: cleanVersion,
          source_file_url: typeof item.source_file_url === "string" ? item.source_file_url : undefined,
        });
      }
    };

    if (Array.isArray(updates)) {
      if (updates.length > 200) {
        return res.status(400).json({ success: false, error: "Too many feature updates in a single batch." });
      }
      for (const item of updates) {
        if (item && typeof item === "object") {
          await applySingleUpdate(item);
        }
      }
      return res.json({ success: true, count: updates.length });
    }

    if (!id && !module_code) {
      return res.status(400).json({ success: false, error: "Feature id or module_code is required." });
    }

    await applySingleUpdate({ id, module_code, ...(updates || {}) });
    return res.json({ success: true });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to update feature modules" });
  }
});

app.post("/api/admin/feature-modules/create", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const {
      module_code,
      name,
      function_group,
      description,
      version_target,
      lifecycle_phase,
      plan_free,
      plan_standard,
      plan_premium,
      global_active,
      health,
      latency_ms,
      source_file_url,
    } = req.body || {};
    if (!name || typeof name !== "string" || !name.trim()) {
      return res.status(400).json({ success: false, error: "Feature name is required" });
    }
    const rawCode = String(module_code || name)
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 48);
    const code = rawCode || `FEAT_${Date.now()}`;
    const cleanGroup = featureMetadataService.sanitizeFunctionGroup(function_group) || "pos";
    const cleanPhase = featureMetadataService.sanitizeLifecyclePhase(lifecycle_phase) || "live";
    const cleanVersion = featureMetadataService.sanitizeVersionTarget(version_target) || "v1";
    const now = new Date().toISOString();

    const payload = {
      module_code: code,
      name: name.trim().slice(0, 140),
      function_group: cleanGroup,
      description: typeof description === "string" ? description.trim().slice(0, 600) : "",
      lifecycle_phase: cleanPhase,
      plan_free: Boolean(plan_free),
      plan_standard: Boolean(plan_standard),
      plan_premium: Boolean(plan_premium),
      global_active: global_active !== false,
      health: typeof health === "string" ? health : "optimal",
      latency_ms: Math.max(1, Math.min(5000, Number(latency_ms || 15))),
      source_file_url: typeof source_file_url === "string" ? source_file_url.trim().slice(0, 300) : undefined,
      created_by_user_id: "a375b057-debe-4239-9549-9f83b5557df2",
      created_at: now,
      updated_at: now,
    };

    const { data, error } = await serverSupabase.from("feature_modules").insert(payload).select().maybeSingle();
    if (error) return res.status(500).json({ success: false, error: error.message });

    featureMetadataService.setMetadata(code, {
      version_target: cleanVersion,
      source_file_url: payload.source_file_url,
    });

    if (data) {
      await Promise.allSettled([
        serverSupabase.from("public_feature_modules").upsert(
          {
            id: data.id,
            module_code: data.module_code,
            name: data.name,
            function_group: data.function_group,
            description: data.description,
            global_active: data.global_active,
            plan_free: data.plan_free,
            plan_standard: data.plan_standard,
            plan_premium: data.plan_premium,
          },
          { onConflict: "module_code" }
        ),
        bgSupabase.from("feature_modules").upsert(payload, { onConflict: "module_code" }),
      ]);
    }

    return res.json({ success: true, module: data ? featureMetadataService.enrichModuleRow(data) : null });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to create feature module" });
  }
});

app.delete("/api/admin/feature-modules/:id", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { data: existing } = await serverSupabase
      .from("feature_modules")
      .select("id, module_code")
      .eq("id", id)
      .maybeSingle();

    const { error } = await serverSupabase.from("feature_modules").delete().eq("id", id);
    if (error) return res.status(500).json({ success: false, error: error.message });

    await Promise.allSettled([
      serverSupabase.from("public_feature_modules").delete().eq("id", id),
      bgSupabase.from("feature_modules").delete().eq("id", id),
    ]);
    if (existing?.module_code) {
      featureMetadataService.deleteMetadata(existing.module_code);
    }
    return res.json({ success: true, id });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to delete feature module" });
  }
});

// Admin businesses query (all businesses for admin panel, authenticated admin only)
app.get("/api/admin/businesses", async (req: Request, res: Response) => {
  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const isSuperAdmin = user.email?.toLowerCase() === "gepardwebs@gmail.com";
    let isCallerAdmin = isSuperAdmin || (user as any)?.app_metadata?.role === "admin";
    if (!isCallerAdmin) {
      const [{ data: roleRow }, { data: profRow }] = await Promise.all([
        serverSupabase.from("user_roles").select("role").eq("user_id", user.id).maybeSingle(),
        serverSupabase.from("profiles").select("role").eq("user_id", user.id).maybeSingle(),
      ]);
      if (roleRow?.role === "admin" || (profRow as any)?.role === "admin") isCallerAdmin = true;
    }
    if (!isCallerAdmin) {
      return res.status(403).json({ success: false, error: "Access denied: administrator privileges required." });
    }

    // Query both projects to guarantee complete visibility without RLS recursion
    const [
      bgBizRes,
      srvBizRes,
      { data: profiles },
      { data: categories },
      { data: products }
    ] = await Promise.all([
      bgSupabase.from("businesses").select("*").order("created_at", { ascending: true }),
      serverSupabase.from("businesses").select("*").order("created_at", { ascending: true }),
      serverSupabase.from("profiles").select("user_id, full_name, email, plan"),
      serverSupabase.from("business_categories").select("id, name, industry_type"),
      serverSupabase.from("products").select("id, business_id"),
    ]);

    const bizMap = new Map<string, any>();
    (bgBizRes.data || []).forEach((b: any) => bizMap.set(b.id, b));
    (srvBizRes.data || []).forEach((b: any) => bizMap.set(b.id, b));

    const combinedBusinesses = Array.from(bizMap.values());

    res.json({
      success: true,
      businesses: combinedBusinesses,
      profiles: profiles || [],
      categories: categories || [],
      products: products || [],
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: redactSensitiveText(err.message) });
  }
});

// AI Assistant Endpoint (Powered by Google Gemini 3.8 Flash with rich Retail Knowledge fallback)
let geminiClient: GoogleGenAI | null = null;
function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  // Google Gemini API keys are 39 characters starting with "AIzaSy"
  if (!apiKey || !apiKey.startsWith("AIza")) {
    return null;
  }
  if (!geminiClient) {
    geminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "GeFlow-Server/1.0 (Gepard Techs)",
        },
      },
    });
  }
  return geminiClient;
}

app.get("/api/ai/agent-context", async (req: Request, res: Response) => {
  try {
    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({
        success: false,
        availability_status: "access_restricted",
        availability_code: "ORG_ACCESS_DENIED",
        availability_reason: "Authentication required to resolve agent context.",
        business: null,
        actor: null,
        agent: null,
        resolved_at: new Date().toISOString(),
      });
    }

    const businessId = String(req.query.businessId || req.headers["x-business-id"] || "").trim();
    const context = await agentResolutionService.resolveAgentContext({
      businessId,
      caller: {
        userId: user.userId,
        email: user.email,
        isPlatformAdmin: user.isPlatformAdmin,
      },
    });

    return res.status(context.httpStatus).json(context);
  } catch (err: any) {
    return res.status(503).json({
      success: false,
      availability_status: "temporarily_unavailable",
      availability_code: "TEMPORARY_RUNTIME_ERROR",
      availability_reason: err?.message || "Failed to resolve agent context.",
      business: null,
      actor: null,
      agent: null,
      resolved_at: new Date().toISOString(),
    });
  }
});

app.post("/api/ai/assistant", async (req: Request, res: Response) => {
  try {
    const {
      messages,
      mode,
      businessId,
      selectedLanguage = "english",
      requestedAgentId,
      idempotencyKey,
      requestId,
    } = req.body || {};

    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({
        success: false,
        code: "VALIDATION_ERROR",
        availability_status: "unavailable",
        error: "messages array is required",
      });
    }

    const user = await organizationAuthService.resolveUser(req);
    if (!user) {
      return res.status(401).json({
        success: false,
        code: "UNAUTHENTICATED",
        availability_status: "access_restricted",
        error: "Authentication required to execute GeFlow AI agents.",
      });
    }

    const targetBusinessId = String(businessId || req.headers["x-business-id"] || "").trim();
    if (!targetBusinessId) {
      return res.status(400).json({
        success: false,
        code: "INVALID_BUSINESS_CONTEXT",
        availability_status: "unavailable",
        error: "Active businessId is required.",
      });
    }

    const rawContent = messages[messages.length - 1]?.content;
    if (typeof rawContent !== "string") {
      return res.status(400).json({
        success: false,
        code: "VALIDATION_ERROR",
        availability_status: "unavailable",
        error: "Last message content must be a string.",
      });
    }
    const lastUserMessage = rawContent;

    const langResolution = detectConversationalLanguage({
      text: lastUserMessage,
      selectedLanguage,
      history: messages,
    });
    const targetLanguage = langResolution.targetLanguage;
    const requestedModeRaw = String(mode || "").toLowerCase().trim();
    const featureKeyReq = String(req.body?.featureKey || "").toUpperCase().trim();

    const modeFeatureCode =
      featureKeyReq ||
      (requestedModeRaw === "operator"
        ? "F-AI-OPERATOR"
        : requestedModeRaw === "advisor"
        ? "F-AI-ADVISOR"
        : requestedModeRaw === "knowledge"
        ? "F-AI-KNOWLEDGE"
        : "F-AI-ANALYST");

    // Enforce Admin Feature Control & paid AI entitlement checks
    const aiEntitlement = await evaluateUserSubscriptionLifecycle(user.userId, {
      email: user.email,
      processTransitions: true,
    });
    if (!aiEntitlement.isAdmin) {
      const featureGate = await featureMetadataService.isModuleEnabledOnServer(
        modeFeatureCode,
        aiEntitlement.effectivePlan
      );
      if (!featureGate.enabled) {
        return res.status(403).json({
          success: false,
          code: "FEATURE_DISABLED",
          availability_status: "access_restricted",
          effectivePlan: aiEntitlement.effectivePlan,
          error: featureGate.reason || "This AI capability is currently disabled by administrator Feature Control.",
        });
      }

      if (
        requestedModeRaw === "operator" ||
        requestedModeRaw === "advisor" ||
        featureKeyReq === "F-AI-OPERATOR" ||
        featureKeyReq === "F-AI-ADVISOR"
      ) {
        const requiresPremium = requestedModeRaw === "advisor" || featureKeyReq === "F-AI-ADVISOR";
        const hasOperator = aiEntitlement.effectivePlan !== "free";
        const hasAdvisor = aiEntitlement.effectivePlan === "premium" || aiEntitlement.effectivePlan === "lifetime";
        if ((requiresPremium && !hasAdvisor) || (!requiresPremium && !hasOperator)) {
          return res.status(403).json({
            success: false,
            code: aiEntitlement.isExpired ? "SUBSCRIPTION_EXPIRED" : "FEATURE_LOCKED",
            availability_status: "access_restricted",
            effectivePlan: aiEntitlement.effectivePlan,
            isExpired: aiEntitlement.isExpired,
            error: aiEntitlement.isExpired
              ? "Your paid subscription has expired. Renew your plan to regain access to advanced AI modes."
              : "This AI capability requires a paid Standard or Premium subscription.",
          });
        }
      }
    }

    const effectiveMode: "analyst" | "knowledge" =
      requestedModeRaw === "knowledge" ? "knowledge" : "analyst";

    recordSystemActivity({
      type: "ai_usage",
      title: "GeFlow AI Agent Query",
      description: `Controlled agent request in ${effectiveMode} mode (${targetLanguage})`,
      businessId: targetBusinessId,
    });

    const executionResult = await agentResolutionService.executeAssistantRequest({
      businessId: targetBusinessId,
      query: lastUserMessage,
      language: targetLanguage,
      mode: effectiveMode,
      conversationHistory: messages,
      dateRange: req.body?.dateRange,
      requestedAgentId,
      idempotencyKey: idempotencyKey || requestId,
      caller: {
        userId: user.userId,
        email: user.email,
        isPlatformAdmin: user.isPlatformAdmin,
      },
    });

    return res.status(executionResult.httpStatus).json(executionResult);
  } catch (err: any) {
    return res.status(503).json({
      success: false,
      code: "TEMPORARY_RUNTIME_ERROR",
      availability_status: "temporarily_unavailable",
      retryable: true,
      error: err?.message || "A temporary backend error occurred while executing the agent.",
    });
  }
});

// ==========================================
// Newsletter & Subscription Engine
// Syncs with Notifications, Broadcasts & Auto-Emails
// ==========================================
app.get("/api/newsletter/subscribers", requirePlatformAdmin, (_req: Request, res: Response) => {
  try {
    const subscribers = newsletterService.getSubscribers();
    res.json({ success: true, subscribers });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/newsletter/subscribe", (req: Request, res: Response) => {
  try {
    const { email, source, appName } = req.body || {};
    const result = newsletterService.subscribe(email, source, appName);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.delete("/api/newsletter/subscribers/:id", requirePlatformAdmin, (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const result = newsletterService.deleteSubscriber(id);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/newsletter/subscribers/:id/status", requirePlatformAdmin, (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { status } = req.body || {};
    const result = newsletterService.toggleStatus(id, status);
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post("/api/newsletter/send-direct", requirePlatformAdmin, (req: Request, res: Response) => {
  try {
    const { recipientEmail, subject, headline, body, ctaText, ctaUrl, footerText, appName } = req.body || {};
    if (!recipientEmail || !subject || !body) {
      return res.status(400).json({ success: false, error: "recipientEmail, subject, and body are required." });
    }
    const result = newsletterService.sendDirectEmail({
      recipientEmail,
      subject,
      headline,
      body,
      ctaText,
      ctaUrl,
      footerText,
      appName,
    });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get("/api/newsletter/templates", requirePlatformAdmin, (_req: Request, res: Response) => {
  try {
    const templates = newsletterService.getTemplates();
    res.json({ success: true, templates });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.put("/api/newsletter/templates/:id", requirePlatformAdmin, (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const updated = newsletterService.updateTemplate(id, req.body || {});
    res.json({ success: true, template: updated });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post("/api/newsletter/broadcast", requirePlatformAdmin, (req: Request, res: Response) => {
  try {
    const { templateId, title, body, ctaLabel, ctaUrl, appName } = req.body || {};
    if (!title || !body) {
      return res.status(400).json({ success: false, error: "Title and body are required for broadcast" });
    }
    const result = newsletterService.broadcast({ templateId, title, body, ctaLabel, ctaUrl, appName });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get("/api/newsletter/logs", requirePlatformAdmin, (_req: Request, res: Response) => {
  try {
    const logs = newsletterService.getLogs();
    res.json({ success: true, logs });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get("/api/newsletter/stats", requirePlatformAdmin, (_req: Request, res: Response) => {
  try {
    const stats = newsletterService.getStats();
    res.json({ success: true, stats });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ==========================================
// Announcements & Promotional Campaigns Engine
// Handles persistent sync, activation/inactivation and real-time deletion
// ==========================================
app.get("/api/announcements", (req: Request, res: Response) => {
  try {
    const activeOnly = req.query.activeOnly === "true" || req.query.active === "true";
    const audience = typeof req.query.audience === "string" ? req.query.audience : undefined;
    const position = typeof req.query.position === "string" ? req.query.position : undefined;
    const list = promotionsService.getAnnouncements(activeOnly, audience, position);
    res.json({ success: true, announcements: list });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/announcements", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const created = await promotionsService.createAnnouncement(req.body || {});
    res.json({ success: true, announcement: created });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.patch("/api/announcements/:id", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const updated = await promotionsService.updateAnnouncement(id, req.body || {});
    if (!updated) {
      return res.status(404).json({ success: false, error: "Announcement not found" });
    }
    res.json({ success: true, announcement: updated });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.delete("/api/announcements/:id", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const deleted = await promotionsService.deleteAnnouncement(id);
    res.json({ success: true, deleted });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/announcements/:id/track-open", (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const tracked = promotionsService.trackOpen(id);
    res.json({ success: true, tracked });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/announcements/track-conversion", (req: Request, res: Response) => {
  try {
    const { identifier, amount } = req.body || {};
    const tracked = promotionsService.trackConversion(identifier, Number(amount) || 0);
    res.json({ success: true, tracked });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get("/api/announcements/analytics", requirePlatformAdmin, (_req: Request, res: Response) => {
  try {
    const analytics = promotionsService.getAnalytics();
    res.json({ success: true, analytics });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ==========================================
// Coupons & Discount Engine
// 100% Synced with Supabase 'coupons' database collection
// ==========================================
app.get("/api/coupons", requirePlatformAdmin, async (_req: Request, res: Response) => {
  try {
    const { data, error } = await serverSupabase
      .from("coupons")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) return res.status(500).json({ success: false, error: error.message });
    return res.json({ success: true, coupons: data || [] });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/coupons", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { code, description, discount_type, discount_value, applies_to_plan, min_amount, max_uses, expires_at, active } = req.body || {};
    if (!code || !code.trim()) return res.status(400).json({ success: false, error: "Coupon code is required" });
    const payload = {
      code: code.trim().toUpperCase(),
      description: description || null,
      discount_type: discount_type === "fixed" ? "fixed" : "percent",
      discount_value: Number(discount_value) || 0,
      applies_to_plan: applies_to_plan === "all" || !applies_to_plan ? null : applies_to_plan,
      min_amount: Number(min_amount) || 0,
      max_uses: max_uses != null && max_uses !== "" ? Number(max_uses) : null,
      used_count: 0,
      expires_at: expires_at ? new Date(expires_at).toISOString() : null,
      active: active !== false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const { data, error } = await serverSupabase.from("coupons").insert(payload).select().maybeSingle();
    if (error) return res.status(500).json({ success: false, error: error.message });
    return res.json({ success: true, coupon: data });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

app.patch("/api/coupons/:id", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { code, description, discount_type, discount_value, applies_to_plan, min_amount, max_uses, expires_at, active } = req.body || {};
    const payload: any = { updated_at: new Date().toISOString() };
    if (code !== undefined) payload.code = code.trim().toUpperCase();
    if (description !== undefined) payload.description = description || null;
    if (discount_type !== undefined) payload.discount_type = discount_type;
    if (discount_value !== undefined) payload.discount_value = Number(discount_value);
    if (applies_to_plan !== undefined) payload.applies_to_plan = applies_to_plan === "all" || !applies_to_plan ? null : applies_to_plan;
    if (min_amount !== undefined) payload.min_amount = Number(min_amount);
    if (max_uses !== undefined) payload.max_uses = max_uses != null && max_uses !== "" ? Number(max_uses) : null;
    if (expires_at !== undefined) payload.expires_at = expires_at ? new Date(expires_at).toISOString() : null;
    if (active !== undefined) payload.active = Boolean(active);

    const { data, error } = await serverSupabase.from("coupons").update(payload).eq("id", id).select().maybeSingle();
    if (error) return res.status(500).json({ success: false, error: error.message });
    return res.json({ success: true, coupon: data });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

app.delete("/api/coupons/:id", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { error } = await serverSupabase.from("coupons").delete().eq("id", id);
    if (error) return res.status(500).json({ success: false, error: error.message });
    return res.json({ success: true, id });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/coupons/validate", async (req: Request, res: Response) => {
  try {
    const { code, plan, subtotal, period } = req.body || {};
    const cleanCode = (code || "").trim().toUpperCase();
    if (!cleanCode) {
      return res.json({ success: true, valid: false, code: "", amount: 0, label: "", reason: "No code provided" });
    }

    const { data: coupon, error } = await serverSupabase
      .from("coupons")
      .select("*")
      .ilike("code", cleanCode)
      .maybeSingle();

    if (error || !coupon || !coupon.active) {
      return res.json({ success: true, valid: false, code: cleanCode, amount: 0, label: "", reason: "Invalid or inactive promo code" });
    }
    if (coupon.expires_at && new Date(coupon.expires_at).getTime() < Date.now()) {
      return res.json({ success: true, valid: false, code: cleanCode, amount: 0, label: "", reason: "This coupon has expired" });
    }
    if (coupon.max_uses && (coupon.used_count || 0) >= coupon.max_uses) {
      return res.json({ success: true, valid: false, code: cleanCode, amount: 0, label: "", reason: "Coupon usage limit reached" });
    }

    // Strict plan & billing cycle validation
    if (coupon.applies_to_plan && coupon.applies_to_plan.toLowerCase() !== "all") {
      const allowed = coupon.applies_to_plan.toLowerCase().trim();
      const targetPlan = String(plan || "").toLowerCase().trim();
      const targetPeriod = String(period || "").toLowerCase().trim();

      let matches = false;
      if (allowed === targetPlan) {
        matches = true;
      } else if (targetPeriod && (allowed === `${targetPlan}_${targetPeriod}` || allowed === `${targetPeriod}_${targetPlan}`)) {
        matches = true;
      } else if (!targetPeriod && (allowed.startsWith(`${targetPlan}_`) || allowed === targetPlan)) {
        matches = true;
      }

      if (!matches) {
        const prettyPlan = allowed.replace(/_/g, " ").replace(/\b\w/g, (c: string) => c.toUpperCase());
        return res.json({
          success: true,
          valid: false,
          code: cleanCode,
          amount: 0,
          label: "",
          reason: `This coupon code is only valid for the ${prettyPlan} plan.`,
        });
      }
    }

    const sub = Number(subtotal) || 0;
    let discount = 0;
    if (coupon.discount_type === "percent") {
      discount = (sub * Number(coupon.discount_value || 0)) / 100;
    } else {
      discount = Number(coupon.discount_value || 0);
    }
    discount = Math.min(discount, sub);

    return res.json({
      success: true,
      valid: true,
      code: coupon.code,
      amount: discount,
      discountType: coupon.discount_type,
      discountValue: coupon.discount_value,
      label: coupon.description || `${coupon.discount_value}${coupon.discount_type === "percent" ? "%" : "$"} OFF`,
    });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

// ==========================================
// Production Error Monitoring & Daily Backups
// ==========================================
app.get("/api/admin/monitoring/errors", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const limit = Math.min(300, Math.max(1, Number(req.query.limit) || 100));
    const errors = await errorMonitoringService.listErrors(limit);
    return res.json({
      success: true,
      status: errorMonitoringService.getStatus(),
      errors,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to load monitored errors." });
  }
});

app.post("/api/admin/monitoring/errors/:id/resolve", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const adminEmail = (req as any).adminUser?.email || "platform_admin";
    const resolved = errorMonitoringService.resolveError(req.params.id, adminEmail);
    if (!resolved) {
      return res.status(404).json({ success: false, error: "Error event not found." });
    }
    return res.json({ success: true, errorEvent: resolved });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to resolve error event." });
  }
});

app.post("/api/monitoring/client-error", async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const message = String(body.message || "").trim().slice(0, 1200);
    if (!message) {
      return res.status(400).json({ success: false, error: "Error message is required." });
    }
    const authUser = await getAuthenticatedUser(req).catch(() => null);
    const event = errorMonitoringService.emitStructuredLog({
      severity: body.severity === "CRITICAL" ? "CRITICAL" : "ERROR",
      source: "frontend",
      component: String(body.component || "spa-client").slice(0, 80),
      message,
      route: body.route ? String(body.route).slice(0, 200) : undefined,
      requestId: (req as any).requestId,
      userId: authUser?.id,
      businessId: body.businessId ? String(body.businessId).slice(0, 64) : undefined,
      stack: body.stack ? String(body.stack).slice(0, 1500) : undefined,
      context: body.componentStack ? { componentStack: String(body.componentStack).slice(0, 800) } : undefined,
    });
    return res.json({ success: true, id: event.id });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to record client error." });
  }
});

app.get("/api/admin/backups", requirePlatformAdmin, async (_req: Request, res: Response) => {
  try {
    const backups = await databaseBackupService.listBackups();
    return res.json({ success: true, backups });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to list backups." });
  }
});

app.post("/api/admin/backups/run", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const adminEmail = (req as any).adminUser?.email || "platform_admin";
    const backup = await databaseBackupService.runBackup("manual", adminEmail);
    return res.json({ success: true, backup });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Backup run failed." });
  }
});

app.post("/api/admin/backups/:id/verify", requirePlatformAdmin, async (req: Request, res: Response) => {
  try {
    const adminEmail = (req as any).adminUser?.email || "platform_admin";
    const dryRun = req.body?.dryRun !== false;
    const verification = await databaseBackupService.verifyAndRestoreBackup(req.params.id, {
      dryRun,
      actorEmail: adminEmail,
    });
    return res.status(verification.success ? 200 : 409).json(verification);
  } catch (err: any) {
    return res.status(404).json({ success: false, error: err?.message || "Backup verification failed." });
  }
});

// Ensure unmatched /api/* endpoints ALWAYS return JSON (never HTML fallback)
app.use("/api", (req: Request, res: Response) => {
  res.status(404).json({
    success: false,
    error: `API endpoint not found: ${req.method} ${req.originalUrl}`,
  });
});

app.use((err: any, req: Request, res: Response, next: any) => {
  if (req.originalUrl?.startsWith("/api")) {
    const status = err?.type === "entity.parse.failed" ? 400 : (err?.status || 500);
    const message =
      err?.type === "entity.parse.failed"
        ? "Malformed JSON request body."
        : status >= 500
        ? "Internal server error."
        : redactSensitiveText(err?.message || "Bad request.");
    errorMonitoringService.emitStructuredLog({
      severity: status >= 500 ? "ERROR" : "WARNING",
      source: "backend",
      component: "express-error-handler",
      message: String(err?.message || message),
      route: req.originalUrl,
      method: req.method,
      statusCode: status,
      requestId: (req as any).requestId,
      stack: typeof err?.stack === "string" ? err.stack : undefined,
    });
    return res.status(status).json({
      success: false,
      error: message,
      requestId: (req as any).requestId,
    });
  }
  return next(err);
});

async function startServer() {
  // Hydrate revoked password change cutoffs before serving requests
  passwordSecurityService.ensureHydrated().catch((e) => console.warn("Notice hydrating password security service:", e));

  // Guarantee real 29 business categories and 96 product categories are synchronized to database
  syncRealCategoriesToDatabase().catch((e) => console.warn("Notice: syncRealCategories startup error:", e));

  // Hydrate persistent referral store from Supabase before startup sweep
  try {
    await referralStorage.ensureHydrated();
  } catch (e) {
    console.warn("Notice hydrating referral store at startup:", e);
  }

  // Periodic holding-period release sweep for referral commissions
  try {
    referralService.releaseEligiblePendingCommissions();
    const releaseTimer = setInterval(() => {
      try {
        referralService.releaseEligiblePendingCommissions();
      } catch (e) {
        console.warn("Notice: referral holding period sweep error:", e);
      }
    }, 15 * 60 * 1000);
    if (typeof releaseTimer.unref === "function") releaseTimer.unref();
  } catch (e) {
    console.warn("Notice initializing referral scheduler:", e);
  }

  // Automated Subscription Lifecycle, Expiry & Renewal Scheduler (startup catch-up sweep + 5-min interval)
  try {
    startSubscriptionLifecycleScheduler(5 * 60 * 1000);
  } catch (e) {
    console.warn("Notice initializing subscription lifecycle scheduler:", e);
  }

  // Automated Daily Managed Database Backups
  try {
    databaseBackupService.startDailyBackupScheduler();
  } catch (e) {
    console.warn("Notice initializing daily backup scheduler:", e);
  }

  // Explicitly handle Vite dev server health check ping so client reconnects immediately
  app.all(["/__vite_ping", "/@vite_ping"], (_req, res) => {
    res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
    res.setHeader("Content-Type", "text/plain");
    res.status(200).send("pong");
  });

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      configFile: path.resolve(process.cwd(), "vite.config.ts"),
      server: { middlewareMode: true, hmr: false },
      appType: "spa",
    });
    app.use(vite.middlewares);

    // Serve transformed index.html for all non-API SPA routes in development
    app.use(async (req, res, next) => {
      const url = req.originalUrl || req.url;
      if (url.startsWith("/api/") || url.startsWith("/uploads/")) {
        return next();
      }
      try {
        const indexPath = path.resolve(process.cwd(), "index.html");
        let template = fs.readFileSync(indexPath, "utf-8");
        template = await vite.transformIndexHtml(url, template);
        res.status(200).set({ "Content-Type": "text/html" }).end(template);
      } catch (e: any) {
        vite.ssrFixStacktrace(e);
        next(e);
      }
    });
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(
      express.static(distPath, {
        index: false,
        setHeaders: (res, filePath) => {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          } else if (/\.(png|jpg|jpeg|webp|svg|ico|woff2)$/i.test(filePath)) {
            res.setHeader("Cache-Control", "public, max-age=604800");
          } else if (/\.(xml|txt)$/i.test(filePath)) {
            res.setHeader("Cache-Control", "public, max-age=3600");
          } else {
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      })
    );
    app.use((req, res, next) => {
      if (req.method !== "GET" || req.originalUrl.startsWith("/api/")) {
        return next();
      }
      try {
        const html = fs.readFileSync(path.join(distPath, "index.html"), "utf-8");
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache");
        res.status(200).end(html);
      } catch (e) {
        next(e);
      }
    });
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`GeFlow AI Server running at http://0.0.0.0:${PORT}`);
  });

  server.on("error", (err: any) => {
    if (err.code === "EADDRINUSE") {
      console.warn(`[Server] Port ${PORT} already bound by existing process.`);
    } else {
      console.error("[Server Error]", err);
    }
  });
}

export { app };

if (!process.env.VITEST && process.env.NODE_ENV !== "test") {
  startServer();
}

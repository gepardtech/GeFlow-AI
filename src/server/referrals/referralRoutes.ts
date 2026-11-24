/**
 * GeFlow AI — Referral & Commission Management API Routes (v2)
 *
 * Provides strictly authenticated User endpoints (/api/referrals/*) and
 * role-verified Admin endpoints (/api/admin/referrals/* + /api/referrals/admin/*).
 */

import crypto from "crypto";
import { Router, Request, Response, NextFunction } from "express";
import { organizationAuthService } from "../auth/organizationAuthService";
import { serverSupabase } from "../supabase";
import { parseDecimalToCents } from "./moneyMath";
import { payoutIntegrationService } from "./payoutIntegrationService";
import { getStructureForPlan } from "./referralConfigService";
import { normalizePlanTier, OverviewDateRange, referralService } from "./referralService";
import { referralStorage } from "./referralStorage";
import { referralAgentsService } from "./referralAgentsService";
import { PaidReferralPlanTier, ReferralAdminPermission, ReferralLevelNumber } from "./referralTypes";

export const referralRouter = Router();
export const adminReferralRouter = Router();

referralRouter.use(async (_req: Request, _res: Response, next: NextFunction) => {
  try {
    await referralStorage.ensureHydrated();
  } catch {
    /* non-fatal */
  }
  next();
});

adminReferralRouter.use(async (_req: Request, _res: Response, next: NextFunction) => {
  try {
    await referralStorage.ensureHydrated();
  } catch {
    /* non-fatal */
  }
  next();
});

interface AuthedUser {
  userId: string;
  email?: string;
  isPlatformAdmin: boolean;
}

async function resolveAuth(req: Request): Promise<AuthedUser | null> {
  const resolved = await organizationAuthService.resolveUser(req);
  if (!resolved) return null;

  let isAdmin = resolved.isPlatformAdmin;
  if (!isAdmin && process.env.NODE_ENV !== "test" && !process.env.VITEST) {
    try {
      const { data: roleRow } = await serverSupabase
        .from("user_roles")
        .select("role")
        .eq("user_id", resolved.userId)
        .eq("role", "admin")
        .maybeSingle();
      if (roleRow) isAdmin = true;
    } catch {
      /* ignore */
    }
  }

  return {
    userId: resolved.userId,
    email: resolved.email,
    isPlatformAdmin: isAdmin,
  };
}

async function requireUser(req: Request, res: Response, next: NextFunction) {
  const user = await resolveAuth(req);
  if (!user) {
    return res.status(401).json({ success: false, error: "Authentication required." });
  }
  (req as any).authedUser = user;
  next();
}

async function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const user = await resolveAuth(req);
  if (!user) {
    return res.status(401).json({ success: false, error: "Authentication required." });
  }
  if (!user.isPlatformAdmin) {
    return res.status(403).json({
      success: false,
      error: "Administrator privileges are required for this endpoint.",
    });
  }
  (req as any).authedUser = user;
  next();
}

function requireReferralPermission(
  permission: ReferralAdminPermission | ((req: Request) => ReferralAdminPermission | null)
) {
  return (req: Request, res: Response, next: NextFunction) => {
    const admin = (req as any).authedUser as AuthedUser | undefined;
    if (!admin) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const resolvedPerm = typeof permission === "function" ? permission(req) : permission;
    if (!resolvedPerm) return next();

    if (!referralService.hasAdminPermission(admin.userId, admin.isPlatformAdmin, resolvedPerm)) {
      referralService.recordPermissionDeniedAudit({
        actorId: admin.userId,
        actorEmail: admin.email,
        permission: resolvedPerm,
        entityType: "referral_admin_endpoint",
        entityId: req.params.id || req.params.userId || req.path,
        requestId: typeof req.headers["x-request-id"] === "string" ? req.headers["x-request-id"] : undefined,
      });
      return res.status(403).json({
        success: false,
        error: `Missing required permission '${resolvedPerm}'.`,
        requiredPermission: resolvedPerm,
      });
    }
    next();
  };
}

function requireAnyReferralPermission(
  permissions: ReferralAdminPermission[] | ((req: Request) => ReferralAdminPermission[])
) {
  return (req: Request, res: Response, next: NextFunction) => {
    const admin = (req as any).authedUser as AuthedUser | undefined;
    if (!admin) {
      return res.status(401).json({ success: false, error: "Authentication required." });
    }
    const candidates = typeof permissions === "function" ? permissions(req) : permissions;
    if (!candidates || candidates.length === 0) return next();

    const granted = candidates.some((perm) =>
      referralService.hasAdminPermission(admin.userId, admin.isPlatformAdmin, perm)
    );
    if (!granted) {
      referralService.recordPermissionDeniedAudit({
        actorId: admin.userId,
        actorEmail: admin.email,
        permission: candidates[0],
        entityType: "referral_admin_endpoint",
        entityId: req.params.id || req.params.agentId || req.params.userId || req.path,
        requestId: typeof req.headers["x-request-id"] === "string" ? req.headers["x-request-id"] : undefined,
      });
      return res.status(403).json({
        success: false,
        error: `Missing required permission (${candidates.join(" or ")}).`,
        requiredPermissions: candidates,
      });
    }
    next();
  };
}

function getOrigin(req: Request): string {
  const hdrOrigin = req.headers.origin;
  if (typeof hdrOrigin === "string" && hdrOrigin.startsWith("http")) return hdrOrigin;
  const host = req.get("host");
  if (host) return `${req.protocol || "https"}://${host}`;
  return (process.env.APP_URL || process.env.VITE_APP_URL || "https://geflowai.com").replace(/\/+$/, "");
}

// ============================================================================
// PUBLIC / CHECKOUT ENDPOINTS
// ============================================================================

referralRouter.get("/config/public", (_req: Request, res: Response) => {
  const cfg = referralStorage.getActiveConfig();
  res.json({
    success: true,
    programEnabled: cfg.programEnabled,
    approvalRequired: cfg.approvalRequired,
    eligiblePlans: cfg.eligiblePlans,
    discounts: cfg.discounts,
    monthlyCommissionStructure: cfg.monthlyCommissionStructure,
    yearlyCommissionStructure: cfg.yearlyCommissionStructure,
    lifetimeCommissionStructure: cfg.lifetimeCommissionStructure,
    withdrawals: cfg.withdrawals,
  });
});

referralRouter.post("/validate", async (req: Request, res: Response) => {
  try {
    const { code } = req.body || {};
    if (!code || !String(code).trim()) {
      return res.status(400).json({ success: false, valid: false, reason: "Referral code is required." });
    }
    const result = await referralService.validateReferralCode(String(code));
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return res.status(400).json({ success: false, valid: false, error: err.message });
  }
});

referralRouter.post("/click", async (req: Request, res: Response) => {
  try {
    const { code } = req.body || {};
    if (!code || !String(code).trim()) {
      return res.status(400).json({ success: false, tracked: false, reason: "Referral code is required." });
    }
    const result = await referralService.trackReferralClick(String(code));
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return res.status(400).json({ success: false, tracked: false, error: err.message });
  }
});

referralRouter.post("/discount-preview", async (req: Request, res: Response) => {
  try {
    const { referralCode, referredUserId, plan, cycle, subtotal, subtotalCents, existingCouponCode } =
      req.body || {};
    const authUser = await resolveAuth(req);
    const cents =
      subtotalCents !== undefined
        ? Math.trunc(Number(subtotalCents))
        : subtotal !== undefined
        ? parseDecimalToCents(subtotal)
        : 0;

    const preview = await referralService.previewReferralDiscount({
      referralCode,
      referredUserId: referredUserId || authUser?.userId,
      plan: plan || "monthly",
      cycle,
      subtotalCents: cents,
      existingCouponCode: existingCouponCode || null,
    });
    return res.json({ success: true, ...preview });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

referralRouter.post("/attribute", async (req: Request, res: Response) => {
  try {
    const authUser = await resolveAuth(req);
    const { referredUserId, referredEmail, referredUsername, referralCode, source } = req.body || {};
    const effectiveUserId = authUser?.userId || referredUserId;
    if (!effectiveUserId || !referralCode) {
      return res.status(400).json({
        success: false,
        error: "referredUserId and referralCode are required.",
      });
    }

    const result = await referralService.attributeReferral({
      referredUserId: effectiveUserId,
      referredEmail: referredEmail || authUser?.email,
      referredUsername,
      referralCode: String(referralCode),
      source: source || "signup_code",
    });

    if (!result.success) {
      return res.status(400).json(result);
    }
    return res.json(result);
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

// ============================================================================
// AUTHENTICATED USER ENDPOINTS
// ============================================================================

referralRouter.get("/access", requireUser, async (req: Request, res: Response) => {
  try {
    const user = (req as any).authedUser as AuthedUser;
    const state = await referralService.getUserProgramAccessState(user.userId, {
      email: user.email,
    });
    return res.json({
      success: true,
      ...state,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

referralRouter.post("/apply", requireUser, async (req: Request, res: Response) => {
  try {
    const user = (req as any).authedUser as AuthedUser;
    const { requestedCode, motivation, fullName, username, agreementAccepted } = req.body || {};
    if (agreementAccepted !== true) {
      return res.status(400).json({
        success: false,
        error: "You must accept the Referral Program Agreement before submitting your application.",
      });
    }
    const result = await referralService.submitApplication({
      userId: user.userId,
      email: user.email,
      fullName,
      username,
      requestedCode,
      motivation,
      agreementAccepted: true,
      requireAgreement: true,
      originUrl: getOrigin(req),
    });
    await referralStorage.flushSupabaseSync();
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

referralRouter.get("/dashboard", requireUser, async (req: Request, res: Response) => {
  try {
    const user = (req as any).authedUser as AuthedUser;
    referralStorage.reconcileApprovedApplicationsAndAccounts();
    const sub = await referralService.resolveUserSubscription(user.userId, { email: user.email });
    const account = referralStorage.getAccountByUserId(user.userId);
    const latestApplication = referralStorage.getLatestApplicationByUser(user.userId);
    const config = referralStorage.getActiveConfig();
    const notifications = referralStorage.getNotificationsByUser(user.userId, 20);

    const statusState =
      account?.status === "suspended"
        ? "suspended"
        : account?.status === "active"
        ? "active"
        : latestApplication?.status === "pending"
        ? "pending"
        : latestApplication?.status === "rejected"
        ? "rejected"
        : sub.isPaidEligible
        ? "not_applied"
        : "ineligible";

    if (!account || account.status !== "active") {
      const attributions = referralStorage.getAttributionsByReferrer(user.userId);
      const commissions = referralStorage.getCommissionsByReferrer(user.userId);
      const wallet = account?.status === "suspended"
        ? referralService.recomputeWalletFromLedger(user.userId)
        : referralStorage.getOrCreateWallet(user.userId);
      return res.json({
        success: true,
        eligible: sub.isPaidEligible,
        approved: false,
        statusState,
        subscription: sub,
        account,
        latestApplication,
        wallet,
        holdingPeriodDays: config.holdingPeriodDays,
        stats: {
          totalClicks: referralStorage.getCodesByUserId(user.userId).reduce((s, c) => s + Number(c.clickCount || 0), 0),
          totalDirectAttributions: attributions.length,
          qualifiedDirectReferrals: account?.qualifiedDirectReferrals ?? 0,
          pendingCommissionsCount: commissions.filter((c) => c.status === "pending").length,
          availableCommissionsCount: commissions.filter((c) => c.status === "available").length,
          totalCommissionsCount: commissions.length,
          withdrawalsCount: referralStorage.getWithdrawalsByUser(user.userId).length,
        },
        notifications,
        unreadNotificationsCount: notifications.filter((n) => !n.isRead).length,
      });
    }

    const wallet = referralService.recomputeWalletFromLedger(user.userId);
    const attributions = referralStorage.getAttributionsByReferrer(user.userId);
    const commissions = referralStorage.getCommissionsByReferrer(user.userId);
    const withdrawals = referralStorage.getWithdrawalsByUser(user.userId);
    const planTier = (account.subscriptionPlan === "free" ? "monthly" : account.subscriptionPlan) as PaidReferralPlanTier;
    const structure = getStructureForPlan(config, planTier);
    const currentTier = structure.find((t) => t.level === account.currentLevel) || structure[0];
    const nextTier = structure.find((t) => t.level === account.currentLevel + 1) || null;

    const codes = referralStorage.getCodesByUserId(user.userId);
    const customUsed = codes.filter((c) => c.isCustom).length;

    const regMap = new Map<string, { date: string; registrations: number; qualified: number }>();
    for (const a of attributions) {
      const day = String(a.attributedAt || a.createdAt || "").slice(0, 10);
      if (!day) continue;
      const cur = regMap.get(day) || { date: day, registrations: 0, qualified: 0 };
      cur.registrations += 1;
      if (a.qualificationStatus === "qualified") cur.qualified += 1;
      regMap.set(day, cur);
    }

    const earnMap = new Map<string, { date: string; earningsUsd: number }>();
    for (const c of commissions) {
      if (c.status === "reversed" || c.status === "cancelled") continue;
      const day = String(c.createdAt || "").slice(0, 10);
      if (!day) continue;
      const cur = earnMap.get(day) || { date: day, earningsUsd: 0 };
      cur.earningsUsd = Number((cur.earningsUsd + c.commissionAmountCents / 100).toFixed(2));
      earnMap.set(day, cur);
    }

    const maskedRecentReferrals = attributions.slice(0, 6).map((a) => ({
      id: a.id,
      customerRef: a.referredEmail
        ? `${a.referredEmail.slice(0, 2)}***@${a.referredEmail.split("@")[1] || "***"}`
        : a.referredUsername || a.referredUserId.slice(0, 8),
      referralCode: a.referralCode,
      source: a.source,
      referredPlan: a.referredPlan || "pending",
      qualificationStatus: a.qualificationStatus,
      attributedAt: a.attributedAt,
      qualifiedAt: a.qualifiedAt || null,
    }));

    return res.json({
      success: true,
      eligible: sub.isPaidEligible,
      approved: true,
      statusState: "active",
      subscription: sub,
      account,
      latestApplication,
      wallet,
      currentTier,
      nextTier,
      structure,
      discounts: config.discounts,
      holdingPeriodDays: config.holdingPeriodDays,
      customCodeRules: {
        minLength: config.customCodeMinLength,
        maxLength: config.customCodeMaxLength,
        maxChanges: config.maxCustomCodeChangesPerUser,
      },
      remainingCustomCodeChanges: Math.max(0, config.maxCustomCodeChangesPerUser - customUsed),
      stats: {
        totalClicks: codes.reduce((s, c) => s + Number(c.clickCount || 0), 0),
        totalDirectAttributions: attributions.length,
        qualifiedDirectReferrals: account.qualifiedDirectReferrals,
        pendingCommissionsCount: commissions.filter((c) => c.status === "pending").length,
        availableCommissionsCount: commissions.filter((c) => c.status === "available").length,
        totalCommissionsCount: commissions.length,
        withdrawalsCount: withdrawals.length,
      },
      charts: {
        registrationsSeries: Array.from(regMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
        earningsSeries: Array.from(earnMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
      },
      recentCommissions: commissions.slice(0, 6),
      recentReferrals: maskedRecentReferrals,
      notifications,
      unreadNotificationsCount: notifications.filter((n) => !n.isRead).length,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

referralRouter.get("/profile", requireUser, async (req: Request, res: Response) => {
  try {
    const user = (req as any).authedUser as AuthedUser;
    const sub = await referralService.resolveUserSubscription(user.userId, { email: user.email });
    const account = referralStorage.getAccountByUserId(user.userId);
    const latestApplication = referralStorage.getLatestApplicationByUser(user.userId);
    const wallet = referralStorage.getOrCreateWallet(user.userId);
    return res.json({ success: true, subscription: sub, account, latestApplication, wallet });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

referralRouter.post("/custom-code", requireUser, async (req: Request, res: Response) => {
  try {
    const user = (req as any).authedUser as AuthedUser;
    const { requestedCode } = req.body || {};
    if (!requestedCode) {
      return res.status(400).json({ success: false, error: "requestedCode is required." });
    }
    const result = referralService.requestCustomCode({
      userId: user.userId,
      requestedCode: String(requestedCode),
      originUrl: getOrigin(req),
    });
    const config = referralStorage.getActiveConfig();
    const customUsed = referralStorage.getCodesByUserId(user.userId).filter((c) => c.isCustom).length;
    const remainingChanges = Math.max(0, config.maxCustomCodeChangesPerUser - customUsed);
    await referralStorage.flushSupabaseSync();
    return res.json({ success: true, ...result, remainingChanges });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

referralRouter.get("/my-referrals", requireUser, async (req: Request, res: Response) => {
  try {
    const user = (req as any).authedUser as AuthedUser;
    referralStorage.reconcileApprovedApplicationsAndAccounts();
    const sub = await referralService.resolveUserSubscription(user.userId, { email: user.email });
    const account = referralStorage.getAccountByUserId(user.userId);
    const latestApplication = referralStorage.getLatestApplicationByUser(user.userId);
    const config = referralStorage.getActiveConfig();

    const statusState =
      account?.status === "suspended"
        ? "suspended"
        : account?.status === "active"
        ? "active"
        : latestApplication?.status === "pending"
        ? "pending"
        : latestApplication?.status === "rejected"
        ? "rejected"
        : sub.isPaidEligible
        ? "not_applied"
        : "ineligible";

    if (!account || (account.status !== "active" && account.status !== "suspended")) {
      return res.json({
        success: true,
        approved: false,
        statusState,
        subscription: sub,
        account: account
          ? {
              status: account.status,
              subscriptionPlan: account.subscriptionPlan,
              currentLevel: account.currentLevel,
              suspensionReason: account.suspensionReason || null,
            }
          : null,
        latestApplication: latestApplication
          ? {
              id: latestApplication.id,
              status: latestApplication.status,
              rejectionReason: latestApplication.rejectionReason || null,
              createdAt: latestApplication.createdAt,
            }
          : null,
        referrals: [],
        summary: {
          currency: (config.withdrawals.currency || "USD").toUpperCase(),
          totalDirectReferrals: 0,
          qualifiedReferrals: 0,
          pendingReferrals: 0,
          totalCommissionGeneratedCents: 0,
          pendingCommissionCents: 0,
          availableCommissionCents: 0,
          reservedCommissionCents: 0,
          onHoldCommissionCents: 0,
          reversedCommissionCents: 0,
          paidWithdrawnCents: 0,
        },
        performance: {
          totalDirectReferrals: 0,
          qualifiedReferrals: 0,
          pendingQualification: 0,
          activeReferredSubscriptions: 0,
          cancelledOrExpiredSubscriptions: 0,
          disqualifiedReferrals: 0,
          conversionRatePercent: 0,
        },
        pagination: { total: 0, page: 1, pageSize: 15, totalPages: 1 },
      });
    }

    const result = referralService.listUserReferrals({
      userId: user.userId,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      plan: typeof req.query.plan === "string" ? req.query.plan : undefined,
      subStatus: typeof req.query.subStatus === "string" ? req.query.subStatus : undefined,
      qualificationStatus:
        typeof req.query.qualificationStatus === "string" ? req.query.qualificationStatus : undefined,
      commissionStatus:
        typeof req.query.commissionStatus === "string" ? req.query.commissionStatus : undefined,
      dateFrom: typeof req.query.dateFrom === "string" ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === "string" ? req.query.dateTo : undefined,
      sortBy:
        typeof req.query.sortBy === "string"
          ? (req.query.sortBy as "registration_desc" | "registration_asc" | "activity_desc")
          : undefined,
      page: req.query.page ? Number(req.query.page) : undefined,
      pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
    });

    return res.json({
      success: true,
      approved: account.status === "active",
      statusState,
      subscription: sub,
      account: {
        id: account.id,
        status: account.status,
        subscriptionPlan: account.subscriptionPlan,
        currentLevel: account.currentLevel,
        activeCode: account.activeCode,
        qualifiedDirectReferrals: account.qualifiedDirectReferrals,
        suspensionReason: account.suspensionReason || null,
        suspendedAt: account.suspendedAt || null,
      },
      holdingPeriodDays: config.holdingPeriodDays,
      ...result,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

referralRouter.get("/my-referrals/:id", requireUser, async (req: Request, res: Response) => {
  try {
    const user = (req as any).authedUser as AuthedUser;
    referralStorage.reconcileApprovedApplicationsAndAccounts();
    const account = referralStorage.getAccountByUserId(user.userId);
    if (!account || (account.status !== "active" && account.status !== "suspended")) {
      return res.status(403).json({
        success: false,
        error: "An approved referral account is required to inspect referral details.",
      });
    }
    const detail = referralService.getUserReferralDetail(user.userId, req.params.id);
    if (!detail) {
      return res.status(404).json({ success: false, error: "Referral record not found." });
    }
    return res.json({ success: true, ...detail });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

referralRouter.get("/commissions", requireUser, async (req: Request, res: Response) => {
  try {
    const user = (req as any).authedUser as AuthedUser;
    referralStorage.reconcileApprovedApplicationsAndAccounts();
    const sub = await referralService.resolveUserSubscription(user.userId, { email: user.email });
    const account = referralStorage.getAccountByUserId(user.userId);
    const latestApplication = referralStorage.getLatestApplicationByUser(user.userId);
    const config = referralStorage.getActiveConfig();

    const statusState =
      account?.status === "suspended"
        ? "suspended"
        : account?.status === "active"
        ? "active"
        : latestApplication?.status === "pending"
        ? "pending"
        : latestApplication?.status === "rejected"
        ? "rejected"
        : sub.isPaidEligible
        ? "not_applied"
        : "ineligible";

    if (!account || (account.status !== "active" && account.status !== "suspended")) {
      return res.json({
        success: true,
        approved: false,
        statusState,
        currency: (config.withdrawals.currency || "USD").toUpperCase(),
        summary: {
          currency: (config.withdrawals.currency || "USD").toUpperCase(),
          totalRecords: 0,
          totalGeneratedCents: 0,
          pendingCents: 0,
          availableCents: 0,
          reservedCents: 0,
          onHoldCents: 0,
          reversedCents: 0,
          cancelledCents: 0,
          paidWithdrawnCents: 0,
        },
        commissions: [],
        pagination: { total: 0, page: 1, pageSize: 15, totalPages: 1 },
      });
    }

    const result = referralService.listUserCommissions({
      userId: user.userId,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      level: typeof req.query.level === "string" ? req.query.level : undefined,
      plan: typeof req.query.plan === "string" ? req.query.plan : undefined,
      dateRange:
        typeof req.query.dateRange === "string"
          ? (req.query.dateRange as OverviewDateRange)
          : undefined,
      dateFrom: typeof req.query.dateFrom === "string" ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === "string" ? req.query.dateTo : undefined,
      sortBy:
        typeof req.query.sortBy === "string"
          ? (req.query.sortBy as "created_desc" | "created_asc" | "amount_desc" | "amount_asc")
          : undefined,
      page: req.query.page ? Number(req.query.page) : undefined,
      pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
    });

    return res.json({
      success: true,
      approved: account.status === "active",
      statusState,
      ...result,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

referralRouter.get("/commissions/:id", requireUser, async (req: Request, res: Response) => {
  try {
    const user = (req as any).authedUser as AuthedUser;
    referralStorage.reconcileApprovedApplicationsAndAccounts();
    const account = referralStorage.getAccountByUserId(user.userId);
    if (!account || (account.status !== "active" && account.status !== "suspended")) {
      return res.status(403).json({
        success: false,
        error: "An approved referral account is required to inspect commission details.",
      });
    }
    const detail = referralService.getUserCommissionDetail(user.userId, req.params.id);
    if (!detail) {
      return res.status(404).json({ success: false, error: "Commission transaction not found." });
    }
    return res.json({ success: true, ...detail });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

referralRouter.get("/wallet", requireUser, async (req: Request, res: Response) => {
  try {
    const user = (req as any).authedUser as AuthedUser;
    const countryOverride =
      typeof req.query.countryCode === "string" ? req.query.countryCode : undefined;
    const overview = await referralService.getUserWalletOverview(
      user.userId,
      user.email,
      countryOverride
    );
    return res.json({ success: true, ...overview });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

referralRouter.get("/payout-methods", requireUser, async (req: Request, res: Response) => {
  try {
    const user = (req as any).authedUser as AuthedUser;
    referralStorage.reconcileApprovedApplicationsAndAccounts();
    const account = referralStorage.getAccountByUserId(user.userId);
    if (!account || (account.status !== "active" && account.status !== "suspended")) {
      return res.json({ success: true, payoutMethods: [] });
    }
    const methods = referralStorage
      .getPayoutMethodsByUser(user.userId)
      .map((m) => referralService.sanitizePayoutMethod(m));
    return res.json({ success: true, payoutMethods: methods });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

const ALLOWED_PAYOUT_METHOD_TYPES = new Set([
  "bank_transfer",
  "paypal",
  "wise",
  "manual_bank",
  "jazzcash",
  "easypaisa",
  "sadapay",
  "nayapay",
  "raast_bank",
  "upi",
]);

referralRouter.post("/payout-methods", requireUser, async (req: Request, res: Response) => {
  try {
    const user = (req as any).authedUser as AuthedUser;
    referralStorage.reconcileApprovedApplicationsAndAccounts();
    const account = referralStorage.getAccountByUserId(user.userId);
    if (!account || account.status !== "active") {
      return res.status(403).json({
        success: false,
        error: "An active, approved referral account is required to add payout methods.",
      });
    }
    const { methodType, accountHolderName, countryCode, currency, details, isDefault } = req.body || {};
    const resolvedType = methodType ? String(methodType) : "bank_transfer";
    if (!ALLOWED_PAYOUT_METHOD_TYPES.has(resolvedType)) {
      return res.status(400).json({
        success: false,
        error:
          "Unsupported payout method type. Choose a valid bank, wallet (JazzCash, Easypaisa, SadaPay, NayaPay, Raast, UPI), PayPal, or Wise payout option.",
      });
    }
    const method = referralService.savePayoutMethod({
      userId: user.userId,
      methodType: resolvedType as any,
      accountHolderName: accountHolderName || details?.accountHolderName || "Partner Account",
      countryCode,
      currency,
      details: details || {},
      isDefault,
    });
    await referralStorage.flushSupabaseSync();
    return res.json({ success: true, payoutMethod: referralService.sanitizePayoutMethod(method) });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

referralRouter.put("/payout-methods/:id", requireUser, async (req: Request, res: Response) => {
  try {
    const user = (req as any).authedUser as AuthedUser;
    referralStorage.reconcileApprovedApplicationsAndAccounts();
    const account = referralStorage.getAccountByUserId(user.userId);
    if (!account || account.status !== "active") {
      return res.status(403).json({
        success: false,
        error: "An active, approved referral account is required to update payout methods.",
      });
    }
    const { methodType, accountHolderName, countryCode, currency, details, isDefault } = req.body || {};
    if (methodType !== undefined && !ALLOWED_PAYOUT_METHOD_TYPES.has(String(methodType))) {
      return res.status(400).json({
        success: false,
        error: "Unsupported payout method type.",
      });
    }
    const method = referralService.updatePayoutMethod({
      userId: user.userId,
      methodId: req.params.id,
      methodType,
      accountHolderName: accountHolderName || details?.accountHolderName,
      countryCode,
      currency,
      details,
      isDefault,
    });
    await referralStorage.flushSupabaseSync();
    return res.json({ success: true, payoutMethod: referralService.sanitizePayoutMethod(method) });
  } catch (err: any) {
    const status = String(err?.message || "").includes("not found") ? 404 : 400;
    return res.status(status).json({ success: false, error: err.message });
  }
});

referralRouter.patch("/payout-methods/:id/default", requireUser, async (req: Request, res: Response) => {
  try {
    const user = (req as any).authedUser as AuthedUser;
    referralStorage.reconcileApprovedApplicationsAndAccounts();
    const account = referralStorage.getAccountByUserId(user.userId);
    if (!account || account.status !== "active") {
      return res.status(403).json({
        success: false,
        error: "An active, approved referral account is required to change the default payout method.",
      });
    }
    const pm = referralStorage.getPayoutMethod(req.params.id);
    if (!pm || pm.userId !== user.userId) {
      return res.status(404).json({ success: false, error: "Payout method not found." });
    }
    pm.isDefault = true;
    pm.updatedAt = new Date().toISOString();
    referralStorage.savePayoutMethod(pm);
    await referralStorage.flushSupabaseSync();
    return res.json({ success: true, payoutMethod: referralService.sanitizePayoutMethod(pm) });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

referralRouter.delete("/payout-methods/:id", requireUser, async (req: Request, res: Response) => {
  try {
    const user = (req as any).authedUser as AuthedUser;
    referralStorage.reconcileApprovedApplicationsAndAccounts();
    const account = referralStorage.getAccountByUserId(user.userId);
    if (!account || account.status !== "active") {
      return res.status(403).json({
        success: false,
        error: "An active, approved referral account is required to remove payout methods.",
      });
    }
    const pm = referralStorage.getPayoutMethod(req.params.id);
    if (!pm || pm.userId !== user.userId) {
      return res.status(404).json({ success: false, error: "Payout method not found." });
    }
    const hasOpenWithdrawal = referralStorage
      .getWithdrawalsByUser(user.userId)
      .some(
        (w) =>
          w.payoutMethodId === pm.id &&
          ["requested", "under_verification", "approved", "processing", "uncertain"].includes(w.status)
      );
    if (hasOpenWithdrawal) {
      return res.status(400).json({
        success: false,
        error: "Cannot delete a payout method linked to an active withdrawal request.",
      });
    }
    referralStorage.deletePayoutMethod(pm.id);
    await referralStorage.flushSupabaseSync();
    return res.json({ success: true });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

referralRouter.get("/withdrawals", requireUser, async (req: Request, res: Response) => {
  try {
    const user = (req as any).authedUser as AuthedUser;
    const result = await referralService.listUserWithdrawals({
      userId: user.userId,
      email: user.email,
      status: typeof req.query.status === "string" ? req.query.status : undefined,
      search: typeof req.query.search === "string" ? req.query.search : undefined,
    });
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

referralRouter.get("/withdrawals/:id", requireUser, async (req: Request, res: Response) => {
  try {
    const user = (req as any).authedUser as AuthedUser;
    referralStorage.reconcileApprovedApplicationsAndAccounts();
    const account = referralStorage.getAccountByUserId(user.userId);
    if (!account || (account.status !== "active" && account.status !== "suspended")) {
      return res.status(403).json({
        success: false,
        error: "An approved referral account is required to inspect withdrawal details.",
      });
    }
    const detail = referralService.getUserWithdrawalDetail(user.userId, req.params.id);
    if (!detail) {
      return res.status(404).json({ success: false, error: "Withdrawal request not found." });
    }
    return res.json({ success: true, ...detail });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

referralRouter.post("/withdrawals", requireUser, async (req: Request, res: Response) => {
  try {
    const user = (req as any).authedUser as AuthedUser;
    const { amount, amountCents, payoutMethodId, userNotes, notes, idempotencyKey } = req.body || {};
    if (!payoutMethodId) {
      return res.status(400).json({ success: false, error: "payoutMethodId is required." });
    }
    const headerIdem = typeof req.headers["x-idempotency-key"] === "string" ? req.headers["x-idempotency-key"] : undefined;
    const withdrawal = await referralService.submitWithdrawalRequest({
      userId: user.userId,
      amountCents: amountCents !== undefined ? Number(amountCents) : undefined,
      amount: amount !== undefined ? amount : undefined,
      payoutMethodId: String(payoutMethodId),
      userNotes: userNotes || notes,
      idempotencyKey: idempotencyKey ? String(idempotencyKey) : headerIdem,
    });
    await referralStorage.flushSupabaseSync();
    return res.json({ success: true, withdrawal });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

referralRouter.post("/withdrawals/:id/cancel", requireUser, async (req: Request, res: Response) => {
  try {
    const user = (req as any).authedUser as AuthedUser;
    const w = referralStorage.getWithdrawal(req.params.id);
    if (!w || w.userId !== user.userId) {
      return res.status(404).json({ success: false, error: "Withdrawal request not found." });
    }
    if (w.status !== "requested" && w.status !== "under_verification") {
      return res.status(400).json({
        success: false,
        error: `Withdrawal cannot be cancelled by user once in '${w.status}' status.`,
      });
    }
    const updated = referralService.reviewWithdrawal({
      adminId: user.userId,
      adminEmail: user.email,
      withdrawalId: w.id,
      action: "cancel",
      reason: "Cancelled by user",
    });
    await referralStorage.flushSupabaseSync();
    return res.json({ success: true, withdrawal: updated });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

referralRouter.get("/settings", requireUser, (req: Request, res: Response) => {
  const user = (req as any).authedUser as AuthedUser;
  const prefs = referralStorage.getUserNotificationPrefs(user.userId);
  const notifications = referralStorage.getNotificationsByUser(user.userId, 50);
  const account = referralStorage.getAccountByUserId(user.userId);
  const codes = referralStorage.getCodesByUserId(user.userId);
  const config = referralStorage.getActiveConfig();
  res.json({
    success: true,
    preferences: prefs,
    notifications,
    account,
    codeHistory: codes,
    maxCustomCodeChangesPerUser: config.maxCustomCodeChangesPerUser,
  });
});

referralRouter.put("/settings", requireUser, async (req: Request, res: Response) => {
  const user = (req as any).authedUser as AuthedUser;
  const current = referralStorage.getUserNotificationPrefs(user.userId);
  const saved = referralStorage.saveUserNotificationPrefs({
    ...current,
    userId: user.userId,
    emailAlerts: req.body?.emailAlerts !== undefined ? Boolean(req.body.emailAlerts) : current.emailAlerts,
    inAppAlerts: req.body?.inAppAlerts !== undefined ? Boolean(req.body.inAppAlerts) : current.inAppAlerts,
    commissionUpdates:
      req.body?.commissionUpdates !== undefined ? Boolean(req.body.commissionUpdates) : current.commissionUpdates,
    withdrawalUpdates:
      req.body?.withdrawalUpdates !== undefined ? Boolean(req.body.withdrawalUpdates) : current.withdrawalUpdates,
    referralSignups:
      req.body?.referralSignups !== undefined ? Boolean(req.body.referralSignups) : current.referralSignups,
    updatedAt: new Date().toISOString(),
  });
  await referralStorage.flushSupabaseSync();
  res.json({ success: true, preferences: saved });
});

referralRouter.post("/notifications/:id/read", requireUser, async (req: Request, res: Response) => {
  const user = (req as any).authedUser as AuthedUser;
  const ok = referralStorage.markNotificationRead(req.params.id, user.userId);
  if (ok) await referralStorage.flushSupabaseSync();
  res.json({ success: ok });
});

referralRouter.post("/notifications/read-all", requireUser, async (req: Request, res: Response) => {
  const user = (req as any).authedUser as AuthedUser;
  const markedCount = referralStorage.markAllNotificationsRead(user.userId);
  if (markedCount > 0) await referralStorage.flushSupabaseSync();
  res.json({ success: true, markedCount });
});

// Server-verified / Admin-verified payment commission trigger
referralRouter.post("/process-payment", requireAdmin, async (req: Request, res: Response) => {
  try {
    const {
      userId,
      paymentId,
      subscriptionId,
      planTier,
      planType,
      cycle,
      grossAmountCents,
      discountAmountCents,
      taxCents,
      feeCents,
      addOnCents,
      netEligibleCents,
      amount,
      currency,
      webhookVerified,
      providerEventId,
      eventType,
    } = req.body || {};

    if (!userId || !paymentId) {
      return res.status(400).json({ success: false, error: "userId and paymentId are required." });
    }

    const result = await referralService.processVerifiedPaymentEvent({
      userId: String(userId),
      paymentId: String(paymentId),
      subscriptionId,
      planTier: normalizePlanTier(planTier || planType, cycle),
      cycle,
      grossAmountCents: grossAmountCents !== undefined ? Number(grossAmountCents) : undefined,
      discountAmountCents: discountAmountCents !== undefined ? Number(discountAmountCents) : 0,
      taxCents: taxCents !== undefined ? Number(taxCents) : 0,
      feeCents: feeCents !== undefined ? Number(feeCents) : 0,
      addOnCents: addOnCents !== undefined ? Number(addOnCents) : 0,
      netEligibleCents: netEligibleCents !== undefined ? Number(netEligibleCents) : undefined,
      amountPaid: amount,
      currency: currency || "USD",
      webhookVerified: webhookVerified !== false,
      providerEventId,
      eventType,
    });

    return res.json(result);
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err.message });
  }
});

// ============================================================================
// ADMIN REFERRAL ENDPOINTS (MOUNTED ON BOTH /api/admin/referrals & /api/referrals/admin)
// ============================================================================

adminReferralRouter.use(requireAdmin);
referralRouter.use("/admin", requireAdmin, adminReferralRouter);

const VALID_OVERVIEW_RANGES: OverviewDateRange[] = [
  "today",
  "7d",
  "30d",
  "90d",
  "this_month",
  "previous_month",
  "this_year",
  "custom",
  "all",
];

adminReferralRouter.get(
  ["/overview", "/dashboard"],
  requireReferralPermission("referral.overview.view"),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const rawRange = String(req.query.range || "30d") as OverviewDateRange;
      const range: OverviewDateRange = VALID_OVERVIEW_RANGES.includes(rawRange) ? rawRange : "30d";
      const from = typeof req.query.from === "string" ? req.query.from : undefined;
      const to = typeof req.query.to === "string" ? req.query.to : undefined;
      const overview = referralService.getAdminOverview({ range, from, to });
      const agents = referralAgentsService.listOperationalAgents();
      const permissions = referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin);
      return res.json({ success: true, ...overview, agents, permissions });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/applications",
  requireReferralPermission("referral.applications.view"),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const result = referralService.listApplicationsFiltered({
        search: typeof req.query.search === "string" ? req.query.search : undefined,
        status: typeof req.query.status === "string" ? req.query.status : undefined,
        plan: typeof req.query.plan === "string" ? req.query.plan : undefined,
        dateFrom: typeof req.query.dateFrom === "string" ? req.query.dateFrom : undefined,
        dateTo: typeof req.query.dateTo === "string" ? req.query.dateTo : undefined,
        sortBy: typeof req.query.sortBy === "string" ? (req.query.sortBy as any) : undefined,
        sortDir: typeof req.query.sortDir === "string" ? (req.query.sortDir as any) : undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
      });
      const permissions = referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin);
      return res.json({ success: true, ...result, permissions });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/applications/:id",
  requireReferralPermission("referral.applications.view"),
  async (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const app =
        referralStorage.getApplicationById(req.params.id) ||
        referralStorage.getLatestApplicationByUser(req.params.id);
      if (!app) {
        return res.status(404).json({ success: false, error: "Referral application not found." });
      }
      const subscription = await referralService.resolveUserSubscription(app.userId, {
        email: app.email,
        username: app.username,
        fullName: app.fullName,
      });
      const existingAccount = referralStorage.getAccountByUserId(app.userId);
      const permissions = referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin);
      return res.json({
        success: true,
        application: app,
        subscription,
        existingAccount,
        permissions,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.post(
  "/applications/:id/review",
  requireReferralPermission((req) => {
    const action = req.body?.action;
    if (action === "approve") return "referral.applications.approve";
    if (action === "reject") return "referral.applications.reject";
    if (action === "suspend") return "referral.users.suspend";
    return null;
  }),
  async (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const { action, reason } = req.body || {};
      if (!action || !["approve", "reject", "suspend"].includes(action)) {
        return res.status(400).json({
          success: false,
          error: "Action must be one of: approve, reject, suspend.",
        });
      }
      const result = await referralService.reviewApplication({
        adminId: admin.userId,
        adminEmail: admin.email,
        applicationId: req.params.id,
        action,
        reason,
        originUrl: getOrigin(req),
        requestId: typeof req.headers["x-request-id"] === "string" ? req.headers["x-request-id"] : undefined,
      });
      await referralStorage.flushSupabaseSync();
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/users",
  requireReferralPermission("referral.users.view"),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const result = referralService.listUsersFiltered({
        tab: typeof req.query.tab === "string" ? (req.query.tab as any) : undefined,
        search: typeof req.query.search === "string" ? req.query.search : undefined,
        plan: typeof req.query.plan === "string" ? req.query.plan : undefined,
        level: typeof req.query.level === "string" ? req.query.level : undefined,
        status: typeof req.query.status === "string" ? req.query.status : undefined,
        suspensionReason:
          typeof req.query.suspensionReason === "string" ? req.query.suspensionReason : undefined,
        dateFrom: typeof req.query.dateFrom === "string" ? req.query.dateFrom : undefined,
        dateTo: typeof req.query.dateTo === "string" ? req.query.dateTo : undefined,
        sortBy: typeof req.query.sortBy === "string" ? (req.query.sortBy as any) : undefined,
        sortDir: typeof req.query.sortDir === "string" ? (req.query.sortDir as any) : undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
      });
      const permissions = referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin);
      return res.json({ success: true, ...result, permissions });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/users/:userId",
  requireReferralPermission("referral.users.view"),
  async (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const { userId } = req.params;
      const account = referralStorage.getAccountByUserId(userId);
      const sub = await referralService.resolveUserSubscription(userId, { email: account?.email });
      const applications = referralStorage.getApplicationsByUser(userId);
      const codes = referralStorage.getCodesByUserId(userId);
      const attributions = referralStorage.getAttributionsByReferrer(userId);
      const commissions = referralStorage.getCommissionsByReferrer(userId);
      const wallet = referralService.recomputeWalletFromLedger(userId);
      const ledger = referralStorage.getLedgerByUser(userId);
      const withdrawals = referralStorage.getWithdrawalsByUser(userId);
      const payoutMethods = referralStorage.getPayoutMethodsByUser(userId).map((m) => ({
        id: m.id,
        methodType: m.methodType,
        currency: m.currency,
        maskedDetails: m.maskedDetails,
        isDefault: m.isDefault,
        verificationStatus: m.verificationStatus,
      }));
      const riskAlerts = referralStorage
        .getAllRiskAlerts()
        .filter((r) => r.userId === userId || r.relatedUserId === userId);

      const canViewAudit = referralService.hasAdminPermission(
        admin.userId,
        admin.isPlatformAdmin,
        "referral.audit.view"
      );
      const auditLogs = canViewAudit
        ? referralStorage
            .getAuditLogs(300)
            .filter(
              (l) =>
                l.entityId === userId ||
                l.entityId === account?.id ||
                l.actorId === userId ||
                applications.some((app) => app.id === l.entityId)
            )
            .slice(0, 40)
        : [];
      const permissions = referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin);
      return res.json({
        success: true,
        subscription: sub,
        account,
        applications,
        codes,
        attributions,
        commissions,
        wallet,
        ledger,
        withdrawals,
        payoutMethods,
        riskAlerts,
        auditLogs,
        permissions,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.post(
  "/users/:userId/status",
  requireReferralPermission((req) => {
    const action = req.body?.action;
    if (action === "suspend") return "referral.users.suspend";
    if (action === "restore") return "referral.users.reactivate";
    return null;
  }),
  async (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const { action, reason } = req.body || {};
      const requestId =
        typeof req.headers["x-request-id"] === "string" ? req.headers["x-request-id"] : undefined;
      if (action === "suspend") {
        const account = referralService.suspendAccount({
          adminId: admin.userId,
          adminEmail: admin.email,
          userId: req.params.userId,
          reason: reason || "Suspended by administrator",
        });
        await referralStorage.flushSupabaseSync();
        return res.json({ success: true, account });
      }
      if (action === "restore") {
        const account = await referralService.restoreAccount({
          adminId: admin.userId,
          adminEmail: admin.email,
          userId: req.params.userId,
          reason,
          requestId,
        });
        await referralStorage.flushSupabaseSync();
        return res.json({ success: true, account });
      }
      return res.status(400).json({ success: false, error: "action must be 'suspend' or 'restore'." });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/network",
  requireReferralPermission("referral.tracking.view"),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const rawRange = typeof req.query.dateRange === "string" ? (req.query.dateRange as OverviewDateRange) : undefined;
      const dateRange = rawRange && VALID_OVERVIEW_RANGES.includes(rawRange) ? rawRange : undefined;
      const result = referralService.listAttributionsFiltered({
        search: typeof req.query.search === "string" ? req.query.search : undefined,
        attributionStatus:
          typeof req.query.attributionStatus === "string" ? req.query.attributionStatus : undefined,
        qualificationStatus:
          typeof req.query.qualificationStatus === "string" ? req.query.qualificationStatus : undefined,
        referrerPlan: typeof req.query.referrerPlan === "string" ? req.query.referrerPlan : undefined,
        customerPlan: typeof req.query.customerPlan === "string" ? req.query.customerPlan : undefined,
        level: typeof req.query.level === "string" ? req.query.level : undefined,
        riskStatus: typeof req.query.riskStatus === "string" ? req.query.riskStatus : undefined,
        dateRange,
        dateFrom: typeof req.query.dateFrom === "string" ? req.query.dateFrom : undefined,
        dateTo: typeof req.query.dateTo === "string" ? req.query.dateTo : undefined,
        sortBy: typeof req.query.sortBy === "string" ? (req.query.sortBy as any) : undefined,
        sortDir: typeof req.query.sortDir === "string" ? (req.query.sortDir as any) : undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
      });
      const permissions = referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin);
      return res.json({ success: true, ...result, permissions });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/attributions/:id",
  requireReferralPermission("referral.tracking.view"),
  async (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const detail = await referralService.getAttributionDetail(req.params.id);
      if (!detail) {
        return res.status(404).json({ success: false, error: "Referral attribution not found." });
      }
      const canViewAudit = referralService.hasAdminPermission(
        admin.userId,
        admin.isPlatformAdmin,
        "referral.audit.view"
      );
      return res.json({
        success: true,
        ...detail,
        auditLogs: canViewAudit ? detail.auditLogs : [],
        permissions: referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.post(
  "/attributions/:id/reassign",
  requireReferralPermission("referral.attribution.reassign"),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const { newReferrerUserId, reason } = req.body || {};
      const updated = referralService.reassignAttribution({
        adminId: admin.userId,
        adminEmail: admin.email,
        attributionIdOrUserId: req.params.id,
        newReferrerUserId,
        reason,
      });
      return res.json({ success: true, attribution: updated });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/codes",
  requireReferralPermission("referral.codes.view"),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const rawRange = typeof req.query.dateRange === "string" ? (req.query.dateRange as OverviewDateRange) : undefined;
      const dateRange = rawRange && VALID_OVERVIEW_RANGES.includes(rawRange) ? rawRange : undefined;
      const result = referralService.listCodesFiltered({
        search: typeof req.query.search === "string" ? req.query.search : undefined,
        status: typeof req.query.status === "string" ? req.query.status : undefined,
        codeType: typeof req.query.codeType === "string" ? req.query.codeType : undefined,
        dateRange,
        dateFrom: typeof req.query.dateFrom === "string" ? req.query.dateFrom : undefined,
        dateTo: typeof req.query.dateTo === "string" ? req.query.dateTo : undefined,
        sortBy: typeof req.query.sortBy === "string" ? (req.query.sortBy as any) : undefined,
        sortDir: typeof req.query.sortDir === "string" ? (req.query.sortDir as any) : undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
      });
      const permissions = referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin);
      return res.json({ success: true, ...result, permissions });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/codes/:code",
  requireReferralPermission("referral.codes.view"),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const detail = referralService.getCodeDetail(req.params.code);
      if (!detail) {
        return res.status(404).json({ success: false, error: "Referral code not found." });
      }
      const canViewAudit = referralService.hasAdminPermission(
        admin.userId,
        admin.isPlatformAdmin,
        "referral.audit.view"
      );
      return res.json({
        success: true,
        ...detail,
        auditLogs: canViewAudit ? detail.auditLogs : [],
        permissions: referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.post(
  "/codes/:code/manage",
  requireReferralPermission("referral.codes.manage"),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const { action, reason } = req.body || {};
      if (!["disable", "enable", "regenerate"].includes(action)) {
        return res.status(400).json({ success: false, error: "Invalid action." });
      }
      const result = referralService.adminManageCode({
        adminId: admin.userId,
        adminEmail: admin.email,
        code: req.params.code,
        action,
        reason: reason || "",
        originUrl: getOrigin(req),
      });
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/levels",
  requireReferralPermission("referral.commission_rules.view"),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const accounts = referralStorage.getAllAccounts();
      const config = referralStorage.getActiveConfig();
      const permissions = referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin);
      return res.json({
        success: true,
        accounts,
        structures: {
          monthly: config.monthlyCommissionStructure,
          yearly: config.yearlyCommissionStructure,
          lifetime: config.lifetimeCommissionStructure,
        },
        permissions,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.post(
  "/levels/:userId/override",
  requireReferralPermission("referral.users.level_override"),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const { level, policy, reason } = req.body || {};
      const account = referralService.applyManualLevelOverride({
        adminId: admin.userId,
        adminEmail: admin.email,
        userId: req.params.userId,
        level: Number(level) as ReferralLevelNumber,
        policy: policy === "minimum_floor" ? "minimum_floor" : "locked",
        reason,
      });
      return res.json({ success: true, account });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.post(
  "/levels/:userId/restore",
  requireReferralPermission("referral.users.level_override"),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const { reason } = req.body || {};
      const account = referralService.restoreAutomaticLevel({
        adminId: admin.userId,
        adminEmail: admin.email,
        userId: req.params.userId,
        reason,
      });
      return res.json({ success: true, account });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  ["/rules", "/settings"],
  requireAnyReferralPermission(["referral.settings.view", "referral.commission_rules.view"]),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const activeConfig = referralStorage.getActiveConfig();
      const versions = referralStorage.getAllConfigVersions();
      const timezone = referralStorage.getPlatformTimezone();
      const permissions = referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin);
      return res.json({ success: true, activeConfig, versions, timezone, permissions });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.put(
  ["/rules", "/settings"],
  requireAnyReferralPermission((req) => {
    const patch = (req.body?.patch || req.body || {}) as Record<string, any>;
    const required: ReferralAdminPermission[] = ["referral.settings.manage", "referral.commission_rules.manage"];
    const hasEligibilityOnly = "eligiblePlans" in patch || "eligibilityExpiryPolicy" in patch;
    const hasCommissionOnly =
      "holdingPeriodDays" in patch ||
      "monthlyCommissionStructure" in patch ||
      "yearlyCommissionStructure" in patch ||
      "lifetimeCommissionStructure" in patch ||
      "calculationRules" in patch;
    const hasWithdrawalOnly = "withdrawals" in patch;
    if (hasEligibilityOnly && !hasCommissionOnly && !hasWithdrawalOnly) {
      required.push("referral.settings.eligibility.manage");
    }
    if (hasCommissionOnly && !hasEligibilityOnly && !hasWithdrawalOnly) {
      required.push("referral.settings.commission.manage");
    }
    if (hasWithdrawalOnly && !hasEligibilityOnly && !hasCommissionOnly) {
      required.push("referral.settings.withdrawal.manage");
    }
    return required;
  }),
  async (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const { patch, reason, platformTimezone } = req.body || {};
      const requestId =
        typeof req.headers["x-request-id"] === "string" ? req.headers["x-request-id"] : undefined;
      const updated = referralService.updateRuleConfig({
        adminId: admin.userId,
        adminEmail: admin.email,
        patch: patch || req.body,
        reason: reason || req.body?.changeReason || "",
        platformTimezone: typeof platformTimezone === "string" ? platformTimezone : undefined,
        requestId,
      });
      await referralStorage.flushSupabaseSync();
      const versions = referralStorage.getAllConfigVersions();
      return res.json({
        success: true,
        activeConfig: updated,
        versions,
        timezone: referralStorage.getPlatformTimezone(),
      });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/transactions",
  requireReferralPermission("referral.commissions.view"),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const rawRange = typeof req.query.dateRange === "string" ? (req.query.dateRange as OverviewDateRange) : undefined;
      const dateRange = rawRange && VALID_OVERVIEW_RANGES.includes(rawRange) ? rawRange : undefined;
      const result = referralService.listTransactionsFiltered({
        search: typeof req.query.search === "string" ? req.query.search : undefined,
        referrer: typeof req.query.referrer === "string" ? req.query.referrer : undefined,
        referredCustomer: typeof req.query.referredCustomer === "string" ? req.query.referredCustomer : undefined,
        status: typeof req.query.status === "string" ? req.query.status : undefined,
        plan: typeof req.query.plan === "string" ? req.query.plan : undefined,
        level: typeof req.query.level === "string" ? req.query.level : undefined,
        currency: typeof req.query.currency === "string" ? req.query.currency : undefined,
        minAmountCents: req.query.minAmountCents !== undefined ? Number(req.query.minAmountCents) : undefined,
        maxAmountCents: req.query.maxAmountCents !== undefined ? Number(req.query.maxAmountCents) : undefined,
        dateRange,
        dateFrom: typeof req.query.dateFrom === "string" ? req.query.dateFrom : undefined,
        dateTo: typeof req.query.dateTo === "string" ? req.query.dateTo : undefined,
        sortBy: typeof req.query.sortBy === "string" ? (req.query.sortBy as any) : undefined,
        sortDir: typeof req.query.sortDir === "string" ? (req.query.sortDir as any) : undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
      });
      const permissions = referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin);
      return res.json({ success: true, ...result, permissions });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/transactions/:id",
  requireReferralPermission("referral.commissions.view"),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const detail = referralService.getTransactionDetail(req.params.id);
      if (!detail) {
        return res.status(404).json({ success: false, error: "Commission transaction not found." });
      }
      const canViewAudit = referralService.hasAdminPermission(
        admin.userId,
        admin.isPlatformAdmin,
        "referral.audit.view"
      );
      return res.json({
        success: true,
        ...detail,
        auditLogs: canViewAudit ? detail.auditLogs : [],
        permissions: referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.post(
  "/transactions/release-due",
  requireReferralPermission("referral.commissions.review"),
  (_req: Request, res: Response) => {
    try {
      const result = referralService.releaseEligiblePendingCommissions();
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.post(
  "/transactions/:id/hold",
  requireReferralPermission("referral.commissions.review"),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const tx = referralService.holdCommission({
        adminId: admin.userId,
        adminEmail: admin.email,
        transactionId: req.params.id,
        reason: req.body?.reason || "",
      });
      return res.json({ success: true, transaction: tx });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.post(
  "/transactions/:id/unhold",
  requireReferralPermission("referral.commissions.review"),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const tx = referralService.releaseHeldCommission({
        adminId: admin.userId,
        adminEmail: admin.email,
        transactionId: req.params.id,
        reason: req.body?.reason,
        releaseImmediately: Boolean(req.body?.releaseImmediately),
      });
      return res.json({ success: true, transaction: tx });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.post(
  "/transactions/:paymentId/reverse",
  requireReferralPermission("referral.commissions.review"),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const { eventType, reason } = req.body || {};
      const result = referralService.processRefundOrChargeback({
        paymentId: req.params.paymentId,
        eventType: eventType === "chargeback" ? "chargeback" : "refund",
        reason,
        adminId: admin.userId,
      });
      return res.json(result);
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/wallets",
  requireReferralPermission("referral.wallets.view"),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const rawRange = typeof req.query.dateRange === "string" ? (req.query.dateRange as OverviewDateRange) : undefined;
      const dateRange = rawRange && VALID_OVERVIEW_RANGES.includes(rawRange) ? rawRange : undefined;
      const result = referralService.listWalletsFiltered({
        search: typeof req.query.search === "string" ? req.query.search : undefined,
        plan: typeof req.query.plan === "string" ? req.query.plan : undefined,
        level: typeof req.query.level === "string" ? req.query.level : undefined,
        walletStatus: typeof req.query.walletStatus === "string" ? req.query.walletStatus : undefined,
        currency: typeof req.query.currency === "string" ? req.query.currency : undefined,
        minBalanceCents: req.query.minBalanceCents !== undefined ? Number(req.query.minBalanceCents) : undefined,
        maxBalanceCents: req.query.maxBalanceCents !== undefined ? Number(req.query.maxBalanceCents) : undefined,
        dateRange,
        dateFrom: typeof req.query.dateFrom === "string" ? req.query.dateFrom : undefined,
        dateTo: typeof req.query.dateTo === "string" ? req.query.dateTo : undefined,
        sortBy: typeof req.query.sortBy === "string" ? (req.query.sortBy as any) : undefined,
        sortDir: typeof req.query.sortDir === "string" ? (req.query.sortDir as any) : undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
      });
      const permissions = referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin);
      return res.json({ success: true, ...result, permissions });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/wallets/:userId/reconcile",
  requireReferralPermission("referral.wallets.ledger.view"),
  async (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const detail = await referralService.getWalletDetail(req.params.userId);
      const canViewAudit = referralService.hasAdminPermission(
        admin.userId,
        admin.isPlatformAdmin,
        "referral.audit.view"
      );
      return res.json({
        success: true,
        ...detail,
        auditLogs: canViewAudit ? detail.auditLogs : [],
        permissions: referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.post(
  "/wallets/:userId/adjust",
  requireReferralPermission("referral.wallets.ledger.view"),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const { bucket, direction, amount, amountCents, reason } = req.body || {};
      const cents =
        amountCents !== undefined ? Number(amountCents) : parseDecimalToCents(amount);
      const result = referralService.applyAuthorizedAdjustment({
        adminId: admin.userId,
        adminEmail: admin.email,
        userId: req.params.userId,
        bucket: bucket === "pending" ? "pending" : "available",
        direction: direction === "debit" ? "debit" : "credit",
        amountCents: cents,
        reason,
      });
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/withdrawals",
  requireReferralPermission("referral.withdrawals.view"),
  async (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const rawRange = typeof req.query.dateRange === "string" ? (req.query.dateRange as OverviewDateRange) : undefined;
      const dateRange = rawRange && VALID_OVERVIEW_RANGES.includes(rawRange) ? rawRange : undefined;
      const result = referralService.listWithdrawalsFiltered({
        search: typeof req.query.search === "string" ? req.query.search : undefined,
        status: typeof req.query.status === "string" ? req.query.status : undefined,
        currency: typeof req.query.currency === "string" ? req.query.currency : undefined,
        payoutMethod: typeof req.query.payoutMethod === "string" ? req.query.payoutMethod : undefined,
        riskStatus: typeof req.query.riskStatus === "string" ? req.query.riskStatus : undefined,
        minAmountCents: req.query.minAmountCents !== undefined ? Number(req.query.minAmountCents) : undefined,
        maxAmountCents: req.query.maxAmountCents !== undefined ? Number(req.query.maxAmountCents) : undefined,
        dateRange,
        dateFrom: typeof req.query.dateFrom === "string" ? req.query.dateFrom : undefined,
        dateTo: typeof req.query.dateTo === "string" ? req.query.dateTo : undefined,
        sortBy: typeof req.query.sortBy === "string" ? (req.query.sortBy as any) : undefined,
        sortDir: typeof req.query.sortDir === "string" ? (req.query.sortDir as any) : undefined,
        page: req.query.page ? Number(req.query.page) : undefined,
        pageSize: req.query.pageSize ? Number(req.query.pageSize) : undefined,
      });
      const capabilities = await payoutIntegrationService.getGatewayCapabilities();
      const permissions = referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin);
      return res.json({ success: true, ...result, gatewayCapabilities: capabilities, permissions });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/withdrawals/:id",
  requireReferralPermission("referral.withdrawals.view"),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const detail = referralService.getWithdrawalDetail(req.params.id);
      if (!detail) {
        return res.status(404).json({ success: false, error: "Withdrawal request not found." });
      }
      const canViewAudit = referralService.hasAdminPermission(
        admin.userId,
        admin.isPlatformAdmin,
        "referral.audit.view"
      );
      return res.json({
        success: true,
        ...detail,
        auditLogs: canViewAudit ? detail.auditLogs : [],
        permissions: referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.post(
  "/withdrawals/:id/review",
  requireReferralPermission((req) => {
    const action = req.body?.action;
    if (action === "reject" || action === "cancel") return "referral.withdrawals.reject";
    return "referral.withdrawals.process";
  }),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const { action, reason, payoutReference, proofEvidence, reconcileOutcome } = req.body || {};
      const validActions = [
        "verify",
        "approve",
        "process",
        "mark_paid",
        "fail",
        "mark_uncertain",
        "reconcile_uncertain",
        "retry",
        "reject",
        "cancel",
        "add_note",
      ];
      if (!action || !validActions.includes(action)) {
        return res.status(400).json({
          success: false,
          error: `action must be one of: ${validActions.join(", ")}`,
        });
      }
      const withdrawal = referralService.reviewWithdrawal({
        adminId: admin.userId,
        adminEmail: admin.email,
        withdrawalId: req.params.id,
        action,
        reason,
        payoutReference,
        proofEvidence,
        reconcileOutcome,
      });
      return res.json({ success: true, withdrawal });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/payout-methods",
  requireReferralPermission("referral.payout_methods.view"),
  async (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const payoutMethods = referralStorage.getAllPayoutMethods();
      const accounts = referralStorage.getAllAccounts();
      const acctMap = new Map(accounts.map((a) => [a.userId, a]));
      const enriched = payoutMethods.map(({ protectedTokenHash: _redacted, ...m }) => ({
        ...m,
        partnerName: acctMap.get(m.userId)?.fullName || acctMap.get(m.userId)?.username || m.userId,
        partnerEmail: acctMap.get(m.userId)?.email,
      }));
      const gatewayCapabilities = await payoutIntegrationService.getGatewayCapabilities();
      const payoutAttempts = referralStorage.getAllPayoutAttempts();
      const recentPaymentEvents = referralStorage.getAllPaymentEvents().slice(0, 40).map((e) => ({
        id: e.id,
        paymentId: e.paymentId,
        providerEventId: e.providerEventId,
        eventType: e.eventType,
        paymentStatus: e.paymentStatus,
        currency: e.currency,
        netEligibleCents: e.netEligibleCents,
        webhookSignatureVerified: e.webhookSignatureVerified,
        verificationStatus: e.verificationStatus,
        rejectionReason: e.rejectionReason,
        createdAt: e.createdAt,
      }));
      const permissions = referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin);
      return res.json({
        success: true,
        payoutMethods: enriched,
        gatewayCapabilities,
        payoutAttempts,
        recentPaymentEvents,
        permissions,
        lastUpdatedAt: new Date().toISOString(),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.post(
  "/payout-methods/test-connectivity",
  requireReferralPermission("referral.payout_methods.manage"),
  async (req: Request, res: Response) => {
    try {
      const providerKey = typeof req.body?.providerKey === "string" ? req.body.providerKey : undefined;
      const report = await payoutIntegrationService.runConnectivityCheck(providerKey);
      return res.json({
        success: true,
        ...report,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/risk",
  requireAnyReferralPermission(["referral.risk.view"]),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const result = referralService.getRiskOverviewAndCases({
        search: typeof req.query.search === "string" ? req.query.search : undefined,
        severity: typeof req.query.severity === "string" ? req.query.severity : undefined,
        category: typeof req.query.category === "string" ? req.query.category : undefined,
        status: typeof req.query.status === "string" ? req.query.status : undefined,
        assignedReviewer: typeof req.query.assignedReviewer === "string" ? req.query.assignedReviewer : undefined,
        dateFrom: typeof req.query.dateFrom === "string" ? req.query.dateFrom : undefined,
        dateTo: typeof req.query.dateTo === "string" ? req.query.dateTo : undefined,
      });
      const permissions = referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin);
      return res.json({ success: true, ...result, permissions });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/risk/:id",
  requireAnyReferralPermission(["referral.risk.view"]),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const detail = referralService.getRiskCaseDetail(req.params.id);
      if (!detail) {
        return res.status(404).json({ success: false, error: "Risk case not found." });
      }
      const canViewAudit = referralService.hasAdminPermission(
        admin.userId,
        admin.isPlatformAdmin,
        "referral.audit.view"
      );
      return res.json({
        success: true,
        ...detail,
        auditLogs: canViewAudit ? detail.auditLogs : [],
        permissions: referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin),
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.post(
  "/risk/:id/action",
  requireAnyReferralPermission((req) => {
    const action = req.body?.action;
    if (action === "assign") return ["referral.risk.assign"];
    if (action === "hold") return ["referral.risk.hold"];
    if (action === "release_hold") return ["referral.risk.release"];
    if (action === "suspend_account") return ["referral.users.suspend"];
    if (action === "reactivate_account") return ["referral.users.reactivate"];
    if (action === "resolve" || action === "false_positive") return ["referral.risk.resolve"];
    return ["referral.risk.investigate", "referral.risk.resolve"];
  }),
  async (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const { action, assignedReviewer, note, reason, severity, accountRiskStatus } = req.body || {};
      const validActions = [
        "investigate",
        "assign",
        "note",
        "escalate",
        "hold",
        "release_hold",
        "suspend_account",
        "reactivate_account",
        "resolve",
        "false_positive",
      ];
      if (!action || !validActions.includes(action)) {
        return res.status(400).json({
          success: false,
          error: `action must be one of: ${validActions.join(", ")}`,
        });
      }
      const requestId =
        typeof req.headers["x-request-id"] === "string" ? req.headers["x-request-id"] : undefined;
      const result = referralService.performRiskAction({
        adminId: admin.userId,
        adminEmail: admin.email,
        alertId: req.params.id,
        action,
        assignedReviewer,
        note,
        reason,
        severity,
        accountRiskStatus,
        requestId,
      });
      await referralStorage.flushSupabaseSync();
      return res.json({ success: true, ...result });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.post(
  "/risk/:id/resolve",
  requireAnyReferralPermission(["referral.risk.resolve"]),
  async (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const { status, notes, accountRiskStatus } = req.body || {};
      const alert = referralService.resolveRiskAlert({
        adminId: admin.userId,
        adminEmail: admin.email,
        alertId: req.params.id,
        status: status || "resolved",
        notes,
        accountRiskStatus,
      });
      await referralStorage.flushSupabaseSync();
      return res.json({ success: true, alert });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/report-jobs",
  requireAnyReferralPermission(["referral.reports.view"]),
  (_req: Request, res: Response) => {
    try {
      return res.json({ success: true, reportJobs: referralStorage.getReportJobs(50) });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.post(
  "/reports/export-audit",
  requireAnyReferralPermission(["referral.reports.export", "referral.audit.export"]),
  async (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const { reportType, title, format, rowCount, filters } = req.body || {};
      const now = new Date().toISOString();
      const cleanFormat = format === "pdf" ? "pdf" : "csv";
      const job = referralStorage.addReportJob({
        id: `rep_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        reportType: String(reportType || "custom_export"),
        title: String(title || reportType || "Exported Report"),
        requestedBy: admin.userId,
        requestedByEmail: admin.email,
        filters: filters && typeof filters === "object" ? filters : {},
        exportFormat: cleanFormat,
        rowCount: Math.max(0, Number(rowCount) || 0),
        status: "completed",
        createdAt: now,
        completedAt: now,
      });
      referralStorage.recordAuditLog({
        id: `aud_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        actorId: admin.userId,
        actorEmail: admin.email,
        actorType: "admin",
        action: `report_exported_${cleanFormat}`,
        entityType: "referral_report",
        entityId: job.id,
        newValues: { reportType: job.reportType, format: cleanFormat, rowCount: job.rowCount, filters: job.filters },
        reason: `Admin exported ${job.title} as ${cleanFormat.toUpperCase()}`,
        result: "success",
        timestamp: now,
      });
      await referralStorage.flushSupabaseSync();
      return res.json({ success: true, job, reportJobs: referralStorage.getReportJobs(50) });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  ["/reports", "/reports/:type"],
  requireAnyReferralPermission(["referral.reports.view"]),
  async (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const reportType = req.params.type || String(req.query.type || "summary");
      const filters = {
        dateFrom: typeof req.query.dateFrom === "string" ? req.query.dateFrom : undefined,
        dateTo: typeof req.query.dateTo === "string" ? req.query.dateTo : undefined,
        plan: typeof req.query.plan === "string" ? req.query.plan : undefined,
        referralStatus: typeof req.query.referralStatus === "string" ? req.query.referralStatus : undefined,
        level: typeof req.query.level === "string" ? req.query.level : undefined,
        txStatus: typeof req.query.txStatus === "string" ? req.query.txStatus : undefined,
        accountStatus: typeof req.query.accountStatus === "string" ? req.query.accountStatus : undefined,
        currency: typeof req.query.currency === "string" ? req.query.currency : undefined,
        riskCategory: typeof req.query.riskCategory === "string" ? req.query.riskCategory : undefined,
        agentId: typeof req.query.agentId === "string" ? req.query.agentId : undefined,
        executionStatus: typeof req.query.executionStatus === "string" ? req.query.executionStatus : undefined,
      };
      let agentTelemetry: any = undefined;
      if (reportType.startsWith("ai_")) {
        const telemetry = await referralAgentsService.listOperationalAgentsWithTelemetry({ userId: admin.userId });
        agentTelemetry = {
          executions: telemetry.executions,
          metrics: telemetry.metrics,
          providers: telemetry.providerSummary?.providers || [],
        };
      }
      const recordJob = req.query.recordJob === "1" || req.query.recordJob === "true";
      const report = referralService.generateReport(reportType, filters, {
        recordJob,
        actorId: admin.userId,
        actorEmail: admin.email,
        exportFormat: "view",
        agentTelemetry,
      });
      const permissions = referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin);
      return res.json({
        success: true,
        report,
        reportJobs: referralStorage.getReportJobs(50),
        permissions,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/audit-logs",
  requireAnyReferralPermission(["referral.audit.view"]),
  (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const result = referralService.listAuditLogsFiltered({
        search: typeof req.query.search === "string" ? req.query.search : undefined,
        actorType: typeof req.query.actorType === "string" ? req.query.actorType : undefined,
        result: typeof req.query.result === "string" ? req.query.result : undefined,
        entityType: typeof req.query.entityType === "string" ? req.query.entityType : undefined,
        action: typeof req.query.action === "string" ? req.query.action : undefined,
        dateFrom: typeof req.query.dateFrom === "string" ? req.query.dateFrom : undefined,
        dateTo: typeof req.query.dateTo === "string" ? req.query.dateTo : undefined,
        limit: req.query.limit ? Number(req.query.limit) : 300,
      });
      const permissions = referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin);
      return res.json({ success: true, ...result, permissions });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/audit-logs/:id",
  requireAnyReferralPermission(["referral.audit.view"]),
  (req: Request, res: Response) => {
    try {
      const detail = referralService.getAuditLogDetail(req.params.id);
      if (!detail) {
        return res.status(404).json({ success: false, error: "Audit log entry not found." });
      }
      return res.json({ success: true, ...detail });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

// ============================================================================
// OPERATIONAL REFERRAL AI AGENTS (AGT-REF-001, AGT-REF-002, AGT-REF-003)
// ============================================================================

adminReferralRouter.get(
  "/agents",
  requireAnyReferralPermission(["referral.agents.view"]),
  async (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const payload = await referralAgentsService.listOperationalAgentsWithTelemetry({ userId: admin.userId });
      const permissions = referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin);
      return res.json({
        success: true,
        ...payload,
        permissions,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.get(
  "/agents/:agentId",
  requireAnyReferralPermission(["referral.agents.view"]),
  async (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const detail = await referralAgentsService.getAgentDetail(req.params.agentId, { userId: admin.userId });
      if (!detail) {
        return res.status(404).json({ success: false, error: `Agent '${req.params.agentId}' not found.` });
      }
      const permissions = referralService.getAdminPermissionsForUser(admin.userId, admin.isPlatformAdmin);
      return res.json({ success: true, ...detail, permissions });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.put(
  "/agents/:agentId/config",
  requireAnyReferralPermission(["referral.agents.configure", "referral.agents.manage"]),
  async (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const { patch, reason } = req.body || {};
      const updated = referralAgentsService.updateAgentConfig({
        agentId: req.params.agentId,
        patch: patch || req.body,
        actorId: admin.userId,
        actorEmail: admin.email,
        reason: reason || req.body?.changeReason || "",
      });
      await referralStorage.flushSupabaseSync();
      return res.json({ success: true, ...updated });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.post(
  "/agents/:agentId/run",
  requireAnyReferralPermission(["referral.agents.execute"]),
  async (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const { taskInput, requestedToolIds } = req.body || {};
      const execution = await referralAgentsService.runOperationalAgent({
        agentId: req.params.agentId,
        taskInput: taskInput || {},
        requestedToolIds: Array.isArray(requestedToolIds) ? requestedToolIds : undefined,
        actorId: admin.userId,
        actorEmail: admin.email,
      });
      await referralStorage.flushSupabaseSync();
      return res.json({ success: true, execution });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.post(
  "/agents/:agentId/pause",
  requireAnyReferralPermission(["referral.agents.manage"]),
  async (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const agent = referralAgentsService.setAgentStatus({
        agentId: req.params.agentId,
        status: "inactive",
        actorId: admin.userId,
        actorEmail: admin.email,
        reason: req.body?.reason,
      });
      await referralStorage.flushSupabaseSync();
      return res.json({ success: true, agent });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.post(
  "/agents/:agentId/resume",
  requireAnyReferralPermission(["referral.agents.manage"]),
  async (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const agent = referralAgentsService.setAgentStatus({
        agentId: req.params.agentId,
        status: "active",
        actorId: admin.userId,
        actorEmail: admin.email,
        reason: req.body?.reason,
      });
      await referralStorage.flushSupabaseSync();
      return res.json({ success: true, agent });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

adminReferralRouter.post(
  "/agents/:agentId/escalate",
  requireAnyReferralPermission(["referral.agents.execute"]),
  async (req: Request, res: Response) => {
    try {
      const admin = (req as any).authedUser as AuthedUser;
      const { userId, summary, severity } = req.body || {};
      if (!userId || !summary) {
        return res.status(400).json({ success: false, error: "userId and summary are required." });
      }
      const execution = await referralAgentsService.escalateToHuman({
        agentId: req.params.agentId,
        userId: String(userId),
        summary: String(summary),
        severity,
        actorId: admin.userId,
        actorEmail: admin.email,
      });
      await referralStorage.flushSupabaseSync();
      return res.json({ success: true, execution });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  }
);

import http from "http";
import express from "express";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { adminReferralRouter, referralRouter } from "./referralRoutes";
import { referralService } from "./referralService";
import { referralStorage } from "./referralStorage";
import { PaidReferralPlanTier } from "./referralTypes";

const ADMIN_ID = "admin_qa_02";
const ADMIN_EMAIL = "gepardwebs@gmail.com";

async function seedPartner(params: {
  userId: string;
  email: string;
  fullName: string;
  plan: PaidReferralPlanTier;
  requestedCode?: string;
}) {
  referralService.setSubscriptionSnapshotForUser({
    userId: params.userId,
    email: params.email,
    fullName: params.fullName,
    plan: params.plan,
    status: "active",
  });
  const { application } = await referralService.submitApplication({
    userId: params.userId,
    email: params.email,
    fullName: params.fullName,
    username: params.userId,
    requestedCode: params.requestedCode,
  });
  const { account } = await referralService.reviewApplication({
    adminId: ADMIN_ID,
    adminEmail: ADMIN_EMAIL,
    applicationId: application.id,
    action: "approve",
    reason: "Test seed approval",
  });
  return { application, account };
}

describe("Referral Overview & Applications/Users Redesign Verification Suite", () => {
  beforeEach(() => {
    referralStorage.resetInMemoryForTests();
    referralService.setAdminPermissionsForUser(ADMIN_ID, null);
  });

  afterEach(() => {
    referralService.setAdminPermissionsForUser(ADMIN_ID, null);
  });

  it("01. Overview separates All-Time, Selected Period, and Current Balances cleanly and never conflates signup with qualification", async () => {
    const p1 = await seedPartner({
      userId: "ov_p1",
      email: "ovp1@example.com",
      fullName: "Partner One",
      plan: "yearly",
      requestedCode: "OVPART1",
    });

    // Pending application (must NOT inflate totalReferrers)
    referralService.setSubscriptionSnapshotForUser({
      userId: "ov_pending_app",
      email: "ovpending@example.com",
      fullName: "Pending User",
      plan: "monthly",
      status: "active",
    });
    const pendingRes = await referralService.submitApplication({
      userId: "ov_pending_app",
      email: "ovpending@example.com",
      fullName: "Pending User",
    });

    // Backdate the pending application >72h to verify stale backlog alert
    const pendingApp = referralStorage.getApplicationById(pendingRes.application.id)!;
    pendingApp.createdAt = new Date(Date.now() - 72 * 3600 * 1000).toISOString();
    referralStorage.saveApplication(pendingApp);

    // 2 attributed signups: only 1 pays & qualifies
    referralService.setSubscriptionSnapshotForUser({
      userId: "ov_buyer_1",
      email: "buyer1@example.com",
      plan: "monthly",
      status: "active",
    });
    referralService.setSubscriptionSnapshotForUser({
      userId: "ov_signup_only",
      email: "signuponly@example.com",
      plan: "free",
      status: "free",
    });

    await referralService.attributeReferral({
      referredUserId: "ov_buyer_1",
      referralCode: p1.account.activeCode!,
    });
    await referralService.attributeReferral({
      referredUserId: "ov_signup_only",
      referralCode: p1.account.activeCode!,
    });

    await referralService.processVerifiedPaymentEvent({
      userId: "ov_buyer_1",
      paymentId: "pay_ov_1",
      planTier: "monthly",
      grossAmountCents: 10000,
      webhookVerified: true,
    });

    // Overview for "today" should still keep current queue balances (pendingApplications=1)
    const todayOv = referralService.getAdminOverview({ range: "today" });
    expect(todayOv.kpis.totalReferrers).toBe(1); // Only approved partner, not pending applicant
    expect(todayOv.kpis.pendingApplications).toBe(1);
    expect(todayOv.kpis.oldestPendingAgeHours).toBeGreaterThanOrEqual(71);
    expect(todayOv.kpis.totalAttributions).toBe(2);
    expect(todayOv.kpis.qualifiedReferrals).toBe(1);
    expect(todayOv.kpis.conversionRatePercent).toBe(50);
    expect(todayOv.kpis.pendingCommissionCount).toBe(1);
    expect(todayOv.kpis.pendingCommissionCents).toBeGreaterThan(0);
    expect(todayOv.operationalAlerts.some((a) => a.type === "stale_pending_applications")).toBe(true);
    expect(todayOv.recentApplications.length).toBeLessThanOrEqual(5);
    expect(todayOv.reconciliation.mismatchedWallets).toBe(0);

    // Previous month should show 0 period attributions while preserving All-Time & Current Pending Applications
    const prevMonthOv = referralService.getAdminOverview({ range: "previous_month" });
    expect(prevMonthOv.kpis.totalAttributions).toBe(0);
    expect(prevMonthOv.kpis.allTimeTotalAttributions).toBe(2);
    expect(prevMonthOv.kpis.pendingApplications).toBe(1);
    expect(prevMonthOv.kpis.pendingCommissionCents).toBe(todayOv.kpis.pendingCommissionCents);
  });

  it("02. Overview currency handling never mixes different currencies into a single combined currency bucket", async () => {
    const pUsd = await seedPartner({
      userId: "cur_usd_1",
      email: "curusd@example.com",
      fullName: "USD Partner",
      plan: "monthly",
      requestedCode: "CURUSD1",
    });

    referralService.setSubscriptionSnapshotForUser({
      userId: "cur_buyer_usd",
      email: "busd@example.com",
      plan: "monthly",
      status: "active",
    });
    await referralService.attributeReferral({
      referredUserId: "cur_buyer_usd",
      referralCode: pUsd.account.activeCode!,
    });
    await referralService.processVerifiedPaymentEvent({
      userId: "cur_buyer_usd",
      paymentId: "pay_cur_usd",
      planTier: "monthly",
      grossAmountCents: 10000,
      currency: "USD",
      webhookVerified: true,
    });

    // Record a EUR commission transaction directly via verified payment event
    referralService.setSubscriptionSnapshotForUser({
      userId: "cur_buyer_eur",
      email: "beur@example.com",
      plan: "monthly",
      status: "active",
    });
    await referralService.attributeReferral({
      referredUserId: "cur_buyer_eur",
      referralCode: pUsd.account.activeCode!,
    });
    await referralService.processVerifiedPaymentEvent({
      userId: "cur_buyer_eur",
      paymentId: "pay_cur_eur",
      planTier: "monthly",
      grossAmountCents: 20000,
      currency: "EUR",
      webhookVerified: true,
    });

    const ov = referralService.getAdminOverview({ range: "all" });
    expect(ov.hasMultipleCurrencies).toBe(true);
    expect(ov.currencies).toContain("USD");
    expect(ov.currencies).toContain("EUR");
    expect(ov.currencyTotals.USD.commissionGeneratedCents).toBe(200); // 2% of $100
    expect(ov.currencyTotals.EUR.commissionGeneratedCents).toBe(400); // 2% of €200
  });

  it("03. Commission Performance chart tracks lifecycle timestamps without double-counting status transitions", async () => {
    const partner = await seedPartner({
      userId: "lc_partner",
      email: "lcp@example.com",
      fullName: "Lifecycle Partner",
      plan: "lifetime",
      requestedCode: "LCPART1",
    });

    referralService.setSubscriptionSnapshotForUser({
      userId: "lc_buyer",
      email: "lcb@example.com",
      plan: "yearly",
      status: "active",
    });
    await referralService.attributeReferral({
      referredUserId: "lc_buyer",
      referralCode: partner.account.activeCode!,
    });
    const payRes = await referralService.processVerifiedPaymentEvent({
      userId: "lc_buyer",
      paymentId: "pay_lc_1",
      planTier: "yearly",
      grossAmountCents: 20000,
      webhookVerified: true,
    });

    const tx = payRes.transactions[0];
    // Move hold window to the past and release to Available
    tx.holdUntil = new Date(Date.now() - 1000).toISOString();
    referralStorage.saveCommissionTransaction(tx);
    referralService.releaseEligiblePendingCommissions();

    const ov = referralService.getAdminOverview({ range: "30d" });
    expect(ov.charts.commissionSeries.length).toBeGreaterThanOrEqual(1);
    const totalPendingGen = ov.charts.commissionSeries.reduce(
      (s: number, b: any) => s + b.pendingGeneratedUsd,
      0
    );
    const totalReleased = ov.charts.commissionSeries.reduce(
      (s: number, b: any) => s + b.releasedAvailableUsd,
      0
    );
    // Commission amount is $20.00 (10% of $200). Pending Generated = $20, Released = $20; never $40
    expect(totalPendingGen).toBe(tx.commissionAmountCents / 100);
    expect(totalReleased).toBe(tx.commissionAmountCents / 100);
    expect(ov.kpis.totalCommissionGeneratedCents).toBe(tx.commissionAmountCents);
  });

  it("04. Wallet reconciliation mismatch surfaces a critical operational alert", async () => {
    const partner = await seedPartner({
      userId: "rec_partner",
      email: "recp@example.com",
      fullName: "Rec Partner",
      plan: "monthly",
      requestedCode: "RECP1",
    });

    // Corrupt wallet projection intentionally to verify mismatch detection
    const wallet = referralStorage.getOrCreateWallet(partner.account.userId);
    wallet.availableCents = 99999;
    referralStorage.saveWallet(wallet);

    const ov = referralService.getAdminOverview({ range: "all" });
    expect(ov.reconciliation.mismatchedWallets).toBe(1);
    const alert = ov.operationalAlerts.find((a) => a.type === "wallet_reconciliation_mismatch");
    expect(alert).toBeDefined();
    expect(alert?.severity).toBe("critical");
  });

  it("05. Idempotent approval reuses existing account & code; invalid rejected/approved transitions are blocked", async () => {
    referralService.setSubscriptionSnapshotForUser({
      userId: "idem_user",
      email: "idem@example.com",
      fullName: "Idem User",
      plan: "yearly",
      status: "active",
    });
    const { application } = await referralService.submitApplication({
      userId: "idem_user",
      email: "idem@example.com",
      fullName: "Idem User",
      requestedCode: "IDEMCODE",
    });

    const first = await referralService.reviewApplication({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      applicationId: application.id,
      action: "approve",
    });
    expect(first.account.activeCode).toBe("IDEMCODE");

    // Repeat approval call must be idempotent and NOT create duplicate account/code
    const second = await referralService.reviewApplication({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      applicationId: application.id,
      action: "approve",
    });
    expect(second.alreadyApproved).toBe(true);
    expect(second.account.id).toBe(first.account.id);
    expect(referralStorage.getCodesByUserId("idem_user").length).toBe(1);

    // Rejecting an already approved application is forbidden
    await expect(
      referralService.reviewApplication({
        adminId: ADMIN_ID,
        adminEmail: ADMIN_EMAIL,
        applicationId: application.id,
        action: "reject",
        reason: "Cannot reject approved",
      })
    ).rejects.toThrow(/Only pending applications can be rejected/i);

    // Rejecting a pending application, then trying to approve without reapplying is forbidden
    referralService.setSubscriptionSnapshotForUser({
      userId: "rej_blocked",
      email: "rejblocked@example.com",
      fullName: "Rejected Blocked",
      plan: "monthly",
      status: "active",
    });
    const { application: rejApp } = await referralService.submitApplication({
      userId: "rej_blocked",
      email: "rejblocked@example.com",
      fullName: "Rejected Blocked",
    });
    await referralService.reviewApplication({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      applicationId: rejApp.id,
      action: "reject",
      reason: "Invalid details",
    });
    await expect(
      referralService.reviewApplication({
        adminId: ADMIN_ID,
        adminEmail: ADMIN_EMAIL,
        applicationId: rejApp.id,
        action: "approve",
      })
    ).rejects.toThrow(/Cannot approve an already rejected application/i);
  });

  it("06. Suspension preserves history and Reactivation validates eligibility & unresolved risk alerts", async () => {
    const partner = await seedPartner({
      userId: "susp_react_1",
      email: "suspreact@example.com",
      fullName: "Susp React",
      plan: "yearly",
      requestedCode: "SUSPREACT",
    });

    referralService.suspendAccount({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      userId: partner.account.userId,
      reason: "Compliance audit",
    });

    // Open a critical risk alert -> blocks reactivation until resolved
    const alert = referralService.createRiskAlert({
      userId: partner.account.userId,
      category: "suspicious_attribution",
      riskScore: 95,
      severity: "critical",
      triggeredRule: "velocity_spike",
      description: "High velocity attribution spike",
    });

    await expect(
      referralService.restoreAccount({
        adminId: ADMIN_ID,
        adminEmail: ADMIN_EMAIL,
        userId: partner.account.userId,
        reason: "Attempt early restore",
      })
    ).rejects.toThrow(/unresolved high\/critical risk alert/i);

    // Resolve risk alert -> now if subscription drops to free, still blocked
    referralService.resolveRiskAlert({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      alertId: alert.id,
      status: "resolved",
      notes: "Verified clean",
      accountRiskStatus: "normal",
    });

    referralService.setSubscriptionSnapshotForUser({
      userId: partner.account.userId,
      email: partner.account.email,
      plan: "free",
      status: "free",
    });
    await expect(
      referralService.restoreAccount({
        adminId: ADMIN_ID,
        adminEmail: ADMIN_EMAIL,
        userId: partner.account.userId,
        reason: "Restore on free plan",
      })
    ).rejects.toThrow(/active paid subscription/i);

    // Restore paid subscription -> succeeds and sets reactivatedAt & reactivatedBy
    referralService.setSubscriptionSnapshotForUser({
      userId: partner.account.userId,
      email: partner.account.email,
      plan: "yearly",
      status: "active",
    });
    const restored = await referralService.restoreAccount({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      userId: partner.account.userId,
      reason: "Verified active subscription and cleared risk",
    });
    expect(restored.status).toBe("active");
    expect(restored.reactivatedAt).toBeDefined();
    expect(restored.reactivatedBy).toBe(ADMIN_ID);
  });

  it("07. Server-side search, filtering, and pagination work on Applications and Users endpoints", async () => {
    await seedPartner({
      userId: "pg_u1",
      email: "alpha@example.com",
      fullName: "Alpha Partner",
      plan: "monthly",
      requestedCode: "ALPHA01",
    });
    await seedPartner({
      userId: "pg_u2",
      email: "beta@example.com",
      fullName: "Beta Partner",
      plan: "lifetime",
      requestedCode: "BETA02",
    });
    referralService.suspendAccount({
      adminId: ADMIN_ID,
      userId: "pg_u2",
      reason: "Policy hold",
    });

    const appsPage1 = referralService.listApplicationsFiltered({
      status: "approved",
      plan: "monthly",
      search: "alpha",
      page: 1,
      pageSize: 10,
    });
    expect(appsPage1.total).toBe(1);
    expect(appsPage1.applications[0].email).toBe("alpha@example.com");

    const approvedList = referralService.listUsersFiltered({ tab: "approved", page: 1, pageSize: 10 });
    expect(approvedList.total).toBe(1);
    expect(approvedList.users[0].userId).toBe("pg_u1");

    const suspendedList = referralService.listUsersFiltered({
      tab: "suspended",
      suspensionReason: "policy",
      page: 1,
      pageSize: 10,
    });
    expect(suspendedList.total).toBe(1);
    expect(suspendedList.users[0].userId).toBe("pg_u2");
  });

  it("08. Fine-grained RBAC blocks unauthorized approval/suspension/override with 403 & denied audit log, and strips payout secrets", async () => {
    referralService.setSubscriptionSnapshotForUser({
      userId: "rbac_applicant",
      email: "rbacapp@example.com",
      fullName: "RBAC Applicant",
      plan: "monthly",
      status: "active",
    });
    const { application } = await referralService.submitApplication({
      userId: "rbac_applicant",
      email: "rbacapp@example.com",
      fullName: "RBAC Applicant",
    });

    const partner = await seedPartner({
      userId: "rbac_partner",
      email: "rbacpartner@example.com",
      fullName: "RBAC Partner",
      plan: "yearly",
      requestedCode: "RBACP1",
    });

    // Save payout method with token hash to verify /users/:userId strips protectedTokenHash
    referralStorage.savePayoutMethod({
      id: "pm_secret_1",
      userId: partner.account.userId,
      methodType: "bank_transfer",
      providerKey: "manual_bank",
      accountHolderName: "RBAC Partner",
      countryCode: "US",
      currency: "USD",
      maskedDetails: "****4321",
      detailsSummary: { bank: "Chase" },
      protectedTokenHash: "SUPER_SECRET_HASH_DO_NOT_LEAK",
      isDefault: true,
      verificationStatus: "verified",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    // Restrict admin to read-only view permissions (no approve/suspend/level_override)
    referralService.setAdminPermissionsForUser(ADMIN_ID, [
      "referral.overview.view",
      "referral.applications.view",
      "referral.users.view",
    ]);

    const app = express();
    app.use(express.json());
    app.use("/api/referrals", referralRouter);
    app.use("/api/admin/referrals", adminReferralRouter);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as any).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      // View overview succeeds
      const ovRes = await fetch(`${base}/api/admin/referrals/overview?range=30d`, {
        headers: { "x-user-id": ADMIN_ID, "x-user-email": ADMIN_EMAIL },
      });
      expect(ovRes.status).toBe(200);

      // View user details succeeds & strips protectedTokenHash
      const userDetailRes = await fetch(`${base}/api/admin/referrals/users/${partner.account.userId}`, {
        headers: { "x-user-id": ADMIN_ID, "x-user-email": ADMIN_EMAIL },
      });
      expect(userDetailRes.status).toBe(200);
      const userDetailJson = await userDetailRes.json();
      expect(JSON.stringify(userDetailJson)).not.toContain("SUPER_SECRET_HASH_DO_NOT_LEAK");

      // Attempt to approve without referral.applications.approve -> 403 + denied audit entry
      const approveRes = await fetch(`${base}/api/admin/referrals/applications/${application.id}/review`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": ADMIN_ID,
          "x-user-email": ADMIN_EMAIL,
        },
        body: JSON.stringify({ action: "approve", reason: "Bypass attempt" }),
      });
      expect(approveRes.status).toBe(403);

      // Attempt to suspend without referral.users.suspend -> 403
      const suspendRes = await fetch(`${base}/api/admin/referrals/users/${partner.account.userId}/status`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": ADMIN_ID,
          "x-user-email": ADMIN_EMAIL,
        },
        body: JSON.stringify({ action: "suspend", reason: "Bypass suspend" }),
      });
      expect(suspendRes.status).toBe(403);

      // Attempt level override without referral.users.level_override -> 403
      const overrideRes = await fetch(`${base}/api/admin/referrals/levels/${partner.account.userId}/override`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": ADMIN_ID,
          "x-user-email": ADMIN_EMAIL,
        },
        body: JSON.stringify({ level: 5, policy: "locked", reason: "Bypass override" }),
      });
      expect(overrideRes.status).toBe(403);

      // Verify denied attempts were recorded in immutable audit logs
      const deniedLogs = referralStorage
        .getAuditLogs(50)
        .filter((l) => l.action === "permission_denied" && l.result === "denied");
      expect(deniedLogs.length).toBeGreaterThanOrEqual(3);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

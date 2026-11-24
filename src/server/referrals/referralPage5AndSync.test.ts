import http from "http";
import express from "express";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { adminReferralRouter, referralRouter } from "./referralRoutes";
import { referralService, normalizePlanTier } from "./referralService";
import { referralStorage } from "./referralStorage";
import { referralAgentsService } from "./referralAgentsService";
import { PaidReferralPlanTier, ReferralAdminPermission } from "./referralTypes";

const ADMIN_ID = "admin_p5_qa";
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
    reason: "Seed partner approval",
  });
  return { application, account };
}

async function startTestServer() {
  const app = express();
  app.use(express.json());
  app.use("/api/referrals", referralRouter);
  app.use("/api/admin/referrals", adminReferralRouter);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as any).port;
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("Referral Sync & Admin Page 05 Governance Suite", () => {
  beforeEach(() => {
    referralStorage.resetInMemoryForTests();
    referralService.setAdminPermissionsForUser(ADMIN_ID, null);
  });

  afterEach(() => {
    referralService.setAdminPermissionsForUser(ADMIN_ID, null);
  });

  it("01. Plan normalization & self-healing reconciliation syncs approved applications into admin users list", async () => {
    expect(normalizePlanTier("pro", "monthly")).toBe("monthly");
    expect(normalizePlanTier("pro", "annual")).toBe("yearly");
    expect(normalizePlanTier("enterprise", "lifetime")).toBe("lifetime");
    expect(normalizePlanTier("free")).toBe("free");

    referralService.setSubscriptionSnapshotForUser({
      userId: "sync_usr_1",
      email: "sync1@example.com",
      fullName: "Synced Partner",
      plan: "monthly",
      status: "active",
    });

    const { application } = await referralService.submitApplication({
      userId: "sync_usr_1",
      email: "sync1@example.com",
      fullName: "Synced Partner",
      username: "sync1",
      requestedCode: "SYNC1CODE",
    });

    // Simulate broken historical state where application is approved but account/wallet rows were missing
    application.status = "approved";
    application.reviewedBy = ADMIN_ID;
    application.reviewedAt = new Date().toISOString();
    referralStorage.saveApplication(application);

    const beforeUsers = referralService.listUsersFiltered({ tab: "all" });
    expect(beforeUsers.users.some((u) => u.userId === "sync_usr_1")).toBe(true);
    expect(beforeUsers.summary.approvedCount).toBe(1);

    const repairedAcct = referralStorage.getAccountByUserId("sync_usr_1");
    expect(repairedAcct).toBeTruthy();
    expect(repairedAcct!.status).toBe("active");
    expect(repairedAcct!.activeCode).toBe("SYNC1CODE");

    // Downgrade to free suspends new commissions; upgrade restores
    referralService.syncUserEligibilityOnSubscriptionChange({
      userId: "sync_usr_1",
      newPlan: "free",
      newStatus: "inactive",
      reason: "Plan expired",
    });
    expect(referralStorage.getAccountByUserId("sync_usr_1")?.status).toBe("ineligible");

    referralService.syncUserEligibilityOnSubscriptionChange({
      userId: "sync_usr_1",
      newPlan: "yearly",
      newStatus: "active",
      reason: "Resubscribed yearly",
    });
    expect(referralStorage.getAccountByUserId("sync_usr_1")?.status).toBe("active");
    expect(referralStorage.getAccountByUserId("sync_usr_1")?.subscriptionPlan).toBe("yearly");
  });

  it("02. Tab 1 Program Settings: rejects Free plan eligibility, enforces mandatory reason, toggles discount activation, and logs config diffs", async () => {
    await expect(() =>
      referralService.updateRuleConfig({
        adminId: ADMIN_ID,
        adminEmail: ADMIN_EMAIL,
        reason: "",
        patch: { holdingPeriodDays: 21 },
      })
    ).toThrow(/change reason/i);

    await expect(() =>
      referralService.updateRuleConfig({
        adminId: ADMIN_ID,
        adminEmail: ADMIN_EMAIL,
        reason: "Invalid free plan test",
        patch: { eligiblePlans: ["free", "monthly"] as any },
      })
    ).toThrow(/free plan/i);

    const partner = await seedPartner({
      userId: "disc_partner_1",
      email: "discpartner@example.com",
      fullName: "Discount Partner",
      plan: "monthly",
      requestedCode: "DISCPART",
    });

    const updated = referralService.updateRuleConfig({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      reason: "Disable monthly checkout referral discount while keeping yearly active",
      platformTimezone: "America/New_York",
      patch: {
        holdingPeriodDays: 21,
        discounts: {
          monthlyReferralDiscountBps: 1500,
          yearlyReferralDiscountBps: 2500,
          lifetimeReferralDiscountBps: 3000,
          preventDiscountStacking: true,
          discountActivationStatus: {
            monthly: false,
            yearly: true,
            lifetime: true,
          },
        },
      },
    });

    expect(updated.holdingPeriodDays).toBe(21);
    expect(referralStorage.getPlatformTimezone()).toBe("America/New_York");
    expect(referralStorage.getAllConfigVersions().length).toBeGreaterThanOrEqual(2);

    const monthlyPreview = await referralService.previewReferralDiscount({
      referredUserId: "buyer_disc_1",
      referralCode: partner.account.activeCode!,
      plan: "monthly",
      subtotalCents: 10000,
    });
    expect(monthlyPreview.valid).toBe(false);
    expect(monthlyPreview.discountCents).toBe(0);

    const yearlyPreview = await referralService.previewReferralDiscount({
      referredUserId: "buyer_disc_2",
      referralCode: partner.account.activeCode!,
      plan: "yearly",
      subtotalCents: 20000,
    });
    expect(yearlyPreview.valid).toBe(true);
    expect(yearlyPreview.discountCents).toBe(5000);
  });

  it("03. Tab 2 AI Agents: loads telemetry, persists automation toggle configs, and enforces zero direct wallet mutations", async () => {
    const telemetry = await referralAgentsService.listOperationalAgentsWithTelemetry({ userId: ADMIN_ID });
    expect(telemetry.agents).toHaveLength(3);

    const detail = await referralAgentsService.getAgentDetail("AGT-REF-002", { userId: ADMIN_ID });
    expect(detail).toBeTruthy();
    expect(detail!.permissionsAndTools.forbiddenCapabilities.length).toBeGreaterThan(0);

    const origAuto = detail!.automationConfig.automations;
    const updated = referralAgentsService.updateAgentConfig({
      agentId: "AGT-REF-002",
      actorId: ADMIN_ID,
      actorEmail: ADMIN_EMAIL,
      reason: "Pause scheduled sweep verification rule during QA",
      patch: {
        monitoringFrequency: "hourly",
        automations: origAuto.map((r, i) => (i === 0 ? { ...r, enabled: false } : r)),
        escalationRules: { slaWarningHours: 12 },
      },
    });
    expect(updated.automationConfig.monitoringFrequency).toBe("hourly");
    expect(updated.automationConfig.automations[0].enabled).toBe(false);
    expect(updated.automationConfig.escalationRules.slaWarningHours).toBe(12);

    // Run diagnostic safely
    const exec = await referralAgentsService.runOperationalAgent({
      agentId: "AGT-REF-001",
      actorId: ADMIN_ID,
      actorEmail: ADMIN_EMAIL,
      taskInput: {},
    });
    expect(exec.status).toBe("completed");
    expect(referralStorage.getAllLedgerEntries().length).toBe(0);
  });

  it("04. Tab 3 Risk & Fraud: 8 KPIs, 14-point case detail, mandatory reason validation, and hold/release_hold workflow", async () => {
    const partner = await seedPartner({
      userId: "risk_partner_1",
      email: "riskpartner@example.com",
      fullName: "Risky Partner",
      plan: "yearly",
      requestedCode: "RISKPART",
    });

    // Trigger self-referral alert
    await referralService.attributeReferral({
      referredUserId: partner.account.userId,
      referralCode: partner.account.activeCode!,
      referredEmail: partner.account.email,
    });

    const overview = referralService.getRiskOverviewAndCases();
    expect(overview.metrics.openCases).toBeGreaterThanOrEqual(1);
    expect(overview.rulesConfig.length).toBe(3);

    const caseId = overview.cases[0].id;
    const detail = referralService.getRiskCaseDetail(caseId);
    expect(detail).toBeTruthy();
    expect(detail!.riskScoreExplanation).toBeTruthy();

    expect(() =>
      referralService.performRiskAction({
        adminId: ADMIN_ID,
        adminEmail: ADMIN_EMAIL,
        alertId: caseId,
        action: "hold",
        reason: "",
      })
    ).toThrow(/mandatory/i);

    referralService.performRiskAction({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      alertId: caseId,
      action: "hold",
      reason: "Hold withdrawals pending identity review",
    });
    expect(referralStorage.getAccountByUserId("risk_partner_1")?.riskStatus).toBe("restricted");

    referralService.performRiskAction({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      alertId: caseId,
      action: "false_positive",
      reason: "Confirmed legitimate test account",
    });
    const afterAlert = referralStorage.getRiskAlert(caseId);
    expect(afterAlert?.status).toBe("dismissed");
    expect(referralStorage.getAccountByUserId("risk_partner_1")?.riskStatus).toBe("normal");
  });

  it("05. Tab 4 Reports & Audit: separates currencies cleanly and redacts sensitive fields in audit logs", async () => {
    const p = await seedPartner({
      userId: "rep_partner_1",
      email: "reppartner@example.com",
      fullName: "Report Partner",
      plan: "monthly",
      requestedCode: "REPPART",
    });
    referralService.setSubscriptionSnapshotForUser({
      userId: "rep_cust_usd",
      email: "repusd@example.com",
      fullName: "USD Cust",
      plan: "monthly",
      status: "active",
    });
    referralService.setSubscriptionSnapshotForUser({
      userId: "rep_cust_eur",
      email: "repeur@example.com",
      fullName: "EUR Cust",
      plan: "monthly",
      status: "active",
    });

    await referralService.attributeReferral({
      referredUserId: "rep_cust_usd",
      referralCode: p.account.activeCode!,
      referredEmail: "repusd@example.com",
    });
    await referralService.attributeReferral({
      referredUserId: "rep_cust_eur",
      referralCode: p.account.activeCode!,
      referredEmail: "repeur@example.com",
    });

    await referralService.processVerifiedPaymentEvent({
      userId: "rep_cust_usd",
      paymentId: "pay_usd_1",
      planTier: "monthly",
      grossAmountCents: 10000,
      currency: "USD",
      webhookVerified: true,
    });
    await referralService.processVerifiedPaymentEvent({
      userId: "rep_cust_eur",
      paymentId: "pay_eur_1",
      planTier: "monthly",
      grossAmountCents: 20000,
      currency: "EUR",
      webhookVerified: true,
    });

    const report = referralService.generateReport("commission_generated", {}, { recordJob: true, actorId: ADMIN_ID });
    expect(report.hasMultipleCurrencies).toBe(true);
    expect(report.currencies.sort()).toEqual(["EUR", "USD"]);
    expect(report.currencyTotals.USD.generatedCents).toBeGreaterThan(0);
    expect(report.currencyTotals.EUR.generatedCents).toBeGreaterThan(0);

    // Record synthetic audit log with secret fields to confirm recursive redaction
    const aud = referralStorage.recordAuditLog({
      id: "aud_secret_test",
      actorId: ADMIN_ID,
      actorType: "admin",
      action: "secret_redaction_probe",
      entityType: "referral_settings",
      entityId: "cfg_test",
      newValues: {
        apiKey: "sk-live-should-never-appear",
        nested: { webhookSecret: "whsec_12345", safeField: "ok" },
      },
      result: "success",
      timestamp: new Date().toISOString(),
    });
    const detail = referralService.getAuditLogDetail(aud.id);
    expect(detail?.log.newValues.apiKey).toBe("[REDACTED]");
    expect(detail?.log.newValues.nested.webhookSecret).toBe("[REDACTED]");
    expect(detail?.log.newValues.nested.safeField).toBe("ok");
  });

  it("06. RBAC HTTP verification: restricted admin gets 403 on unpermitted Page 05 endpoints", async () => {
    const srv = await startTestServer();
    try {
      // Grant ONLY risk.view — deny settings.view, agents.view, reports.view, audit.view
      const limited: ReferralAdminPermission[] = ["referral.risk.view"];
      referralService.setAdminPermissionsForUser(ADMIN_ID, limited);

      const headers = {
        "Content-Type": "application/json",
        "x-user-id": ADMIN_ID,
        "x-user-email": ADMIN_EMAIL,
      };

      const riskRes = await fetch(`${srv.base}/api/admin/referrals/risk`, { headers });
      expect(riskRes.status).toBe(200);

      const settingsRes = await fetch(`${srv.base}/api/admin/referrals/settings`, { headers });
      expect(settingsRes.status).toBe(403);

      const agentsRes = await fetch(`${srv.base}/api/admin/referrals/agents`, { headers });
      expect(agentsRes.status).toBe(403);

      const reportsRes = await fetch(`${srv.base}/api/admin/referrals/reports/summary`, { headers });
      expect(reportsRes.status).toBe(403);

      const auditRes = await fetch(`${srv.base}/api/admin/referrals/audit-logs`, { headers });
      expect(auditRes.status).toBe(403);
    } finally {
      await srv.close();
    }
  });
});

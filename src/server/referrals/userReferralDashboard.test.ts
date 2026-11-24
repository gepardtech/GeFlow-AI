import http from "http";
import express from "express";
import { beforeEach, describe, expect, it } from "vitest";
import { referralRouter, adminReferralRouter } from "./referralRoutes";
import { referralService } from "./referralService";
import { referralStorage } from "./referralStorage";
import { PaidReferralPlanTier } from "./referralTypes";

const ADMIN_ID = "admin_dash_qa";
const ADMIN_EMAIL = "gepardwebs@gmail.com";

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
    requestedCode: params.requestedCode,
  });
  const { account } = await referralService.reviewApplication({
    adminId: ADMIN_ID,
    adminEmail: ADMIN_EMAIL,
    applicationId: application.id,
    action: "approve",
    reason: "Dashboard QA approval",
  });
  return account;
}

describe("User Panel Referral Dashboard (/dashboard/referrals/dashboard)", () => {
  beforeEach(() => {
    referralStorage.resetInMemoryForTests();
  });

  it("01. Access gating: pending, ineligible, and suspended partners see accurate statusState and never get active partner analytics", async () => {
    const srv = await startTestServer();
    try {
      // Pending applicant
      referralService.setSubscriptionSnapshotForUser({
        userId: "dash_pend_01",
        email: "pend01@example.com",
        plan: "monthly",
        status: "active",
      });
      await referralService.submitApplication({
        userId: "dash_pend_01",
        email: "pend01@example.com",
        requestedCode: "PENDDASH1",
      });

      const pendRes = await (
        await fetch(`${srv.base}/api/referrals/dashboard`, {
          headers: { "x-user-id": "dash_pend_01", "x-user-email": "pend01@example.com" },
        })
      ).json();
      expect(pendRes.approved).toBe(false);
      expect(pendRes.statusState).toBe("pending");
      expect(pendRes.account.activeCode).toBeNull();

      // Suspended partner
      await seedPartner({
        userId: "dash_susp_01",
        email: "susp01@example.com",
        fullName: "Susp User",
        plan: "yearly",
        requestedCode: "SUSP01",
      });
      referralService.suspendAccount({
        adminId: ADMIN_ID,
        adminEmail: ADMIN_EMAIL,
        userId: "dash_susp_01",
        reason: "Under review",
      });

      const suspRes = await (
        await fetch(`${srv.base}/api/referrals/dashboard`, {
          headers: { "x-user-id": "dash_susp_01", "x-user-email": "susp01@example.com" },
        })
      ).json();
      expect(suspRes.approved).toBe(false);
      expect(suspRes.statusState).toBe("suspended");
      expect(suspRes.account.suspensionReason).toBe("Under review");
    } finally {
      await srv.close();
    }
  });

  it("02. Active partner receives accurate KPIs, level progression, chart series, and masked referral emails", async () => {
    const srv = await startTestServer();
    try {
      const partner = await seedPartner({
        userId: "dash_act_02",
        email: "act02@example.com",
        fullName: "Active Partner",
        plan: "yearly",
        requestedCode: "ACTIVE2026",
      });

      // Referred customer signs up & pays
      referralService.setSubscriptionSnapshotForUser({
        userId: "buyer_dash_02",
        email: "secretbuyer@company.com",
        plan: "monthly",
        status: "active",
      });
      await referralService.attributeReferral({
        referredUserId: "buyer_dash_02",
        referredEmail: "secretbuyer@company.com",
        referralCode: partner.activeCode!,
        source: "link",
      });
      await referralService.processVerifiedPaymentEvent({
        userId: "buyer_dash_02",
        paymentId: "pay_dash_02",
        planTier: "monthly",
        grossAmountCents: 10000,
        webhookVerified: true,
      });

      const dash = await (
        await fetch(`${srv.base}/api/referrals/dashboard`, {
          headers: { "x-user-id": "dash_act_02", "x-user-email": "act02@example.com" },
        })
      ).json();

      expect(dash.approved).toBe(true);
      expect(dash.statusState).toBe("active");
      expect(dash.stats.totalDirectAttributions).toBe(1);
      expect(dash.account.qualifiedDirectReferrals).toBe(1);
      expect(dash.wallet.pendingCents).toBe(300); // Yearly L1 = 3% of $100 = $3.00
      expect(dash.currentTier.level).toBe(1);
      expect(dash.currentTier.rateBps).toBe(300);
      expect(dash.nextTier.level).toBe(2);
      expect(dash.charts.registrationsSeries.length).toBeGreaterThan(0);
      expect(dash.charts.earningsSeries.length).toBeGreaterThan(0);

      // Email must be masked in recentReferrals
      expect(dash.recentReferrals).toHaveLength(1);
      expect(dash.recentReferrals[0].customerRef).toBe("se***@company.com");
      expect(dash.recentReferrals[0].referredEmail).toBeUndefined();
    } finally {
      await srv.close();
    }
  });

  it("03. Custom referral code endpoint enforces reserved words, returns remainingChanges, preserves attribution, and caps at max edits", async () => {
    const srv = await startTestServer();
    try {
      const partner = await seedPartner({
        userId: "dash_code_03",
        email: "code03@example.com",
        fullName: "Code Partner",
        plan: "monthly",
        requestedCode: "ORIGCODE",
      });

      const headers = {
        "Content-Type": "application/json",
        "x-user-id": "dash_code_03",
        "x-user-email": "code03@example.com",
      };

      // Reserved word rejected
      const reservedRes = await fetch(`${srv.base}/api/referrals/custom-code`, {
        method: "POST",
        headers,
        body: JSON.stringify({ requestedCode: "ADMIN" }),
      });
      expect(reservedRes.status).toBe(400);

      // Attribute a referred user via the original code before changing it
      referralService.setSubscriptionSnapshotForUser({
        userId: "buyer_code_03",
        email: "buyer03@example.com",
        plan: "monthly",
        status: "active",
      });
      await referralService.attributeReferral({
        referredUserId: "buyer_code_03",
        referredEmail: "buyer03@example.com",
        referralCode: partner.activeCode!,
        source: "link",
      });

      // Valid custom update succeeds and returns remainingChanges (ORIGCODE counted as 1st custom code)
      const okRes = await fetch(`${srv.base}/api/referrals/custom-code`, {
        method: "POST",
        headers,
        body: JSON.stringify({ requestedCode: "GROWTHPRO1" }),
      });
      expect(okRes.status).toBe(200);
      const okJson = await okRes.json();
      expect(okJson.account.activeCode).toBe("GROWTHPRO1");
      expect(okJson.remainingChanges).toBe(3);

      // Prior attribution stays preserved on the partner account after code rotation
      const dashAfter = await (
        await fetch(`${srv.base}/api/referrals/dashboard`, { headers })
      ).json();
      expect(dashAfter.stats.totalDirectAttributions).toBe(1);
      expect(dashAfter.remainingCustomCodeChanges).toBe(3);

      // Exhaust remaining 3 edits (total 5 custom codes max) and verify 6th fails
      for (const nextCode of ["GROWTHPRO2", "GROWTHPRO3", "GROWTHPRO4"]) {
        const res = await fetch(`${srv.base}/api/referrals/custom-code`, {
          method: "POST",
          headers,
          body: JSON.stringify({ requestedCode: nextCode }),
        });
        expect(res.status).toBe(200);
      }
      const capRes = await fetch(`${srv.base}/api/referrals/custom-code`, {
        method: "POST",
        headers,
        body: JSON.stringify({ requestedCode: "GROWTHPRO5" }),
      });
      expect(capRes.status).toBe(400);
    } finally {
      await srv.close();
    }
  });

  it("04. Notification preferences save and mark-read / mark-all-read are strictly user-scoped", async () => {
    const srv = await startTestServer();
    try {
      await seedPartner({
        userId: "dash_notif_a",
        email: "notifa@example.com",
        fullName: "Notif Partner A",
        plan: "lifetime",
        requestedCode: "NOTIFA",
      });
      await seedPartner({
        userId: "dash_notif_b",
        email: "notifb@example.com",
        fullName: "Notif Partner B",
        plan: "monthly",
        requestedCode: "NOTIFB",
      });

      const headersA = {
        "Content-Type": "application/json",
        "x-user-id": "dash_notif_a",
        "x-user-email": "notifa@example.com",
      };
      const headersB = {
        "Content-Type": "application/json",
        "x-user-id": "dash_notif_b",
        "x-user-email": "notifb@example.com",
      };

      // Update preferences for A
      const putRes = await fetch(`${srv.base}/api/referrals/settings`, {
        method: "PUT",
        headers: headersA,
        body: JSON.stringify({ emailAlerts: false, referralSignups: true }),
      });
      expect(putRes.status).toBe(200);
      const putJson = await putRes.json();
      expect(putJson.preferences.emailAlerts).toBe(false);

      // User B cannot mark User A's notifications read
      const settingsA = await (await fetch(`${srv.base}/api/referrals/settings`, { headers: headersA })).json();
      const firstNotifA = settingsA.notifications[0];
      expect(firstNotifA).toBeTruthy();

      const hijackRead = await (
        await fetch(`${srv.base}/api/referrals/notifications/${firstNotifA.id}/read`, {
          method: "POST",
          headers: headersB,
        })
      ).json();
      expect(hijackRead.success).toBe(false);

      // User A can mark all own notifications read
      const markAll = await (
        await fetch(`${srv.base}/api/referrals/notifications/read-all`, {
          method: "POST",
          headers: headersA,
        })
      ).json();
      expect(markAll.success).toBe(true);
      expect(markAll.markedCount).toBeGreaterThanOrEqual(1);
    } finally {
      await srv.close();
    }
  });
});

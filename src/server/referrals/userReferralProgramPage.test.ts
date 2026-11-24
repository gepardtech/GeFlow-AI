import http from "http";
import express from "express";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { adminReferralRouter, referralRouter } from "./referralRoutes";
import { referralService } from "./referralService";
import { referralStorage } from "./referralStorage";

const ADMIN_ID = "admin_prog_qa";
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

describe("User Panel Referral Program Page (/dashboard/referrals/program)", () => {
  beforeEach(() => {
    referralStorage.resetInMemoryForTests();
    referralService.setAdminPermissionsForUser(ADMIN_ID, null);
    referralService.setAdminNotificationHook(null);
  });

  afterEach(() => {
    referralService.setAdminPermissionsForUser(ADMIN_ID, null);
    referralService.setAdminNotificationHook(null);
  });

  it("01. Eligibility: Free plan is denied and receives Not Eligible state with upgrade path", async () => {
    const srv = await startTestServer();
    try {
      referralService.setSubscriptionSnapshotForUser({
        userId: "usr_free_01",
        email: "free01@example.com",
        fullName: "Free User",
        plan: "free",
        status: "free",
      });

      const headers = {
        "Content-Type": "application/json",
        "x-user-id": "usr_free_01",
        "x-user-email": "free01@example.com",
      };

      const accessRes = await fetch(`${srv.base}/api/referrals/access`, { headers });
      expect(accessRes.status).toBe(200);
      const access = await accessRes.json();
      expect(access.statusState).toBe("ineligible");
      expect(access.isPlanEligible).toBe(false);
      expect(access.eligibility.canApply).toBe(false);
      expect(access.eligibility.upgradeAvailable).toBe(true);
      expect(access.eligibility.upgradeRoute).toBe("/dashboard/subscription");

      // Attempt direct POST /apply even with agreementAccepted: true must fail server-side
      const applyRes = await fetch(`${srv.base}/api/referrals/apply`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          agreementAccepted: true,
          requestedCode: "FREETRY",
        }),
      });
      expect(applyRes.status).toBe(400);
      const applyJson = await applyRes.json();
      expect(applyJson.success).toBe(false);
      expect(applyJson.error).toMatch(/monthly, yearly, or lifetime/i);
    } finally {
      await srv.close();
    }
  });

  it("02. Monthly, Yearly, and Lifetime users receive accurate plan eligibility, commission tables, and discounts", async () => {
    const srv = await startTestServer();
    try {
      const plans = [
        { userId: "usr_m_02", email: "m02@example.com", plan: "monthly" as const, expectedL1: 200, expectedL5: 1000 },
        { userId: "usr_y_02", email: "y02@example.com", plan: "yearly" as const, expectedL1: 300, expectedL5: 1500 },
        { userId: "usr_l_02", email: "l02@example.com", plan: "lifetime" as const, expectedL1: 300, expectedL5: 1500 },
      ];

      for (const p of plans) {
        referralService.setSubscriptionSnapshotForUser({
          userId: p.userId,
          email: p.email,
          fullName: `Partner ${p.plan}`,
          plan: p.plan,
          status: "active",
        });

        const res = await fetch(`${srv.base}/api/referrals/access`, {
          headers: {
            "x-user-id": p.userId,
            "x-user-email": p.email,
          },
        });
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.statusState).toBe("eligible_not_applied");
        expect(body.isPlanEligible).toBe(true);
        expect(body.eligibility.canApply).toBe(true);
        expect(body.subscription.plan).toBe(p.plan);

        const struct = body.configSummary.planCommissionStructure;
        expect(struct).toHaveLength(5);
        expect(struct[0].rateBps).toBe(p.expectedL1);
        expect(struct[4].rateBps).toBe(p.expectedL5);

        // Discounts from backend configuration
        expect(body.configSummary.discounts.monthlyReferralDiscountBps).toBeGreaterThanOrEqual(0);
        expect(body.configSummary.discounts.yearlyReferralDiscountBps).toBe(2000); // 20%
        expect(body.configSummary.discounts.lifetimeReferralDiscountBps).toBe(3000); // 30%
      }
    } finally {
      await srv.close();
    }
  });

  it("03. Application submission enforces Agreement checkbox, prevents duplicates, and notifies admins", async () => {
    const srv = await startTestServer();
    const capturedAdminEvents: any[] = [];
    referralService.setAdminNotificationHook((ev) => capturedAdminEvents.push(ev));

    try {
      referralService.setSubscriptionSnapshotForUser({
        userId: "usr_apply_03",
        email: "apply03@example.com",
        fullName: "Nadia Merchant",
        plan: "yearly",
        status: "active",
      });

      const headers = {
        "Content-Type": "application/json",
        "x-user-id": "usr_apply_03",
        "x-user-email": "apply03@example.com",
      };

      // 1. Missing agreementAccepted must fail 400
      const noAgree = await fetch(`${srv.base}/api/referrals/apply`, {
        method: "POST",
        headers,
        body: JSON.stringify({ requestedCode: "NADIA2026" }),
      });
      expect(noAgree.status).toBe(400);

      // 2. Valid application with agreementAccepted: true succeeds (even if client sends forged fields)
      const okRes = await fetch(`${srv.base}/api/referrals/apply`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          requestedCode: "NADIA2026",
          motivation: "B2B retail POS consulting",
          agreementAccepted: true,
          status: "approved", // forged field must be ignored
          plan: "lifetime", // forged field must be ignored
        }),
      });
      expect(okRes.status).toBe(200);
      const okJson = await okRes.json();
      expect(okJson.application.status).toBe("pending");
      expect(okJson.application.subscriptionPlan).toBe("yearly");
      expect(okJson.application.agreementAccepted).toBe(true);
      expect(okJson.account.status).toBe("pending");
      expect(okJson.account.activeCode).toBeNull();

      // Admin notification triggered
      expect(capturedAdminEvents.length).toBe(1);
      expect(capturedAdminEvents[0].type).toBe("referral_application");
      const platformAdminNotifs = referralStorage.getNotificationsByUser("platform_admin", 10);
      expect(platformAdminNotifs.some((n) => n.referenceId === okJson.application.id)).toBe(true);

      // Access endpoint now reflects Pending
      const accessPending = await (
        await fetch(`${srv.base}/api/referrals/access`, { headers })
      ).json();
      expect(accessPending.statusState).toBe("pending");
      expect(accessPending.eligibility.canApply).toBe(false);

      // 3. Duplicate submission prevented
      const dupRes = await fetch(`${srv.base}/api/referrals/apply`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          agreementAccepted: true,
          requestedCode: "SECONDTRY",
        }),
      });
      expect(dupRes.status).toBe(400);
    } finally {
      await srv.close();
    }
  });

  it("04. Rejected, reapplied, approved, and suspended states transition accurately via admin review", async () => {
    const srv = await startTestServer();
    try {
      referralService.setSubscriptionSnapshotForUser({
        userId: "usr_flow_04",
        email: "flow04@example.com",
        fullName: "Bilal Retail",
        plan: "lifetime",
        status: "active",
      });

      const userHeaders = {
        "Content-Type": "application/json",
        "x-user-id": "usr_flow_04",
        "x-user-email": "flow04@example.com",
      };

      const adminHeaders = {
        "Content-Type": "application/json",
        "x-user-id": ADMIN_ID,
        "x-user-email": ADMIN_EMAIL,
      };

      const app1 = await (
        await fetch(`${srv.base}/api/referrals/apply`, {
          method: "POST",
          headers: userHeaders,
          body: JSON.stringify({ requestedCode: "BILAL01", agreementAccepted: true }),
        })
      ).json();

      // Admin rejects with reason
      const rejRes = await fetch(`${srv.base}/api/admin/referrals/applications/${app1.application.id}/review`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ action: "reject", reason: "Please include website URL for partner verification." }),
      });
      expect(rejRes.status).toBe(200);

      const accessRej = await (await fetch(`${srv.base}/api/referrals/access`, { headers: userHeaders })).json();
      expect(accessRej.statusState).toBe("rejected");
      expect(accessRej.latestApplication.rejectionReason).toBe("Please include website URL for partner verification.");
      expect(accessRej.eligibility.reapplicationAllowed).toBe(true);
      expect(accessRej.eligibility.canApply).toBe(true);

      // Reapply
      const app2 = await (
        await fetch(`${srv.base}/api/referrals/apply`, {
          method: "POST",
          headers: userHeaders,
          body: JSON.stringify({
            requestedCode: "BILAL02",
            motivation: "https://bilalpos.example.com",
            agreementAccepted: true,
          }),
        })
      ).json();
      expect(app2.application.status).toBe("pending");

      // Admin approves
      const apprRes = await fetch(`${srv.base}/api/admin/referrals/applications/${app2.application.id}/review`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ action: "approve", reason: "Website verified." }),
      });
      expect(apprRes.status).toBe(200);

      const accessApproved = await (await fetch(`${srv.base}/api/referrals/access`, { headers: userHeaders })).json();
      expect(accessApproved.statusState).toBe("approved");
      expect(accessApproved.account.status).toBe("active");
      expect(accessApproved.account.activeCode).toBe("BILAL02");
      expect(accessApproved.eligibility.canApply).toBe(false);

      // Admin suspends user referral account
      const suspRes = await fetch(`${srv.base}/api/admin/referrals/users/usr_flow_04/status`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ action: "suspend", reason: "Compliance review in progress." }),
      });
      expect(suspRes.status).toBe(200);

      const accessSuspended = await (await fetch(`${srv.base}/api/referrals/access`, { headers: userHeaders })).json();
      expect(accessSuspended.statusState).toBe("suspended");
      expect(accessSuspended.account.suspensionReason).toBe("Compliance review in progress.");
      expect(accessSuspended.eligibility.canApply).toBe(false);
      // Historical records remain accessible
      expect(accessSuspended.applicationHistory.length).toBeGreaterThanOrEqual(2);
    } finally {
      await srv.close();
    }
  });

  it("05. Security & IDOR protection: users cannot approve self, read other users, or mutate admin rules", async () => {
    const srv = await startTestServer();
    try {
      referralService.setSubscriptionSnapshotForUser({
        userId: "usr_a_sec",
        email: "seca@example.com",
        plan: "monthly",
        status: "active",
      });
      referralService.setSubscriptionSnapshotForUser({
        userId: "usr_b_sec",
        email: "secb@example.com",
        plan: "yearly",
        status: "active",
      });

      const appA = await referralService.submitApplication({
        userId: "usr_a_sec",
        email: "seca@example.com",
        requestedCode: "SECA01",
      });

      const headersB = {
        "Content-Type": "application/json",
        "x-user-id": "usr_b_sec",
        "x-user-email": "secb@example.com",
      };

      // User B querying /access with forged userId query param only ever sees User B
      const bAccess = await (
        await fetch(`${srv.base}/api/referrals/access?userId=usr_a_sec`, { headers: headersB })
      ).json();
      expect(bAccess.userProfile.userId).toBe("usr_b_sec");
      expect(bAccess.latestApplication).toBeNull();

      // User A cannot self-approve
      const selfApproveRes = await fetch(
        `${srv.base}/api/admin/referrals/applications/${appA.application.id}/review`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-user-id": "usr_a_sec",
            "x-user-email": "seca@example.com",
          },
          body: JSON.stringify({ action: "approve", reason: "Self approve attempt" }),
        }
      );
      expect(selfApproveRes.status).toBe(403);

      // User B cannot inspect or change admin settings
      const adminSettingsRes = await fetch(`${srv.base}/api/admin/referrals/settings`, {
        headers: headersB,
      });
      expect(adminSettingsRes.status).toBe(403);
    } finally {
      await srv.close();
    }
  });
});

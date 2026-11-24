import http from "http";
import express from "express";
import { beforeEach, describe, expect, it } from "vitest";
import { referralRouter, adminReferralRouter } from "./referralRoutes";
import { referralService } from "./referralService";
import { referralStorage } from "./referralStorage";
import { PaidReferralPlanTier } from "./referralTypes";

const ADMIN_ID = "admin_rc_qa";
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
  requestedCode: string;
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
    reason: "QA approval",
  });
  return account;
}

describe("User Panel Referrals & Commissions (/dashboard/referrals/referrals-commissions)", () => {
  beforeEach(() => {
    referralStorage.resetInMemoryForTests();
  });

  it("01. Access gating & suspended preservation: non-approved gets empty gated payload; suspended retains read-only history", async () => {
    const srv = await startTestServer();
    try {
      // Pending applicant -> gated
      referralService.setSubscriptionSnapshotForUser({
        userId: "rc_pend_01",
        email: "rcpend@example.com",
        plan: "monthly",
        status: "active",
      });
      await referralService.submitApplication({
        userId: "rc_pend_01",
        email: "rcpend@example.com",
        requestedCode: "RCPEND01",
      });

      const pendRes = await (
        await fetch(`${srv.base}/api/referrals/my-referrals`, {
          headers: { "x-user-id": "rc_pend_01", "x-user-email": "rcpend@example.com" },
        })
      ).json();
      expect(pendRes.approved).toBe(false);
      expect(pendRes.statusState).toBe("pending");
      expect(pendRes.referrals).toEqual([]);

      // Active partner gets a direct referral + payment -> then suspended
      const partner = await seedPartner({
        userId: "rc_susp_01",
        email: "rcsusp@example.com",
        fullName: "Suspended Partner",
        plan: "yearly",
        requestedCode: "RCSUSP01",
      });
      referralService.setSubscriptionSnapshotForUser({
        userId: "buyer_susp_01",
        email: "buyersusp@domain.com",
        plan: "monthly",
        status: "active",
      });
      await referralService.attributeReferral({
        referredUserId: "buyer_susp_01",
        referredEmail: "buyersusp@domain.com",
        referralCode: partner.activeCode!,
        source: "link",
      });
      await referralService.processVerifiedPaymentEvent({
        userId: "buyer_susp_01",
        paymentId: "pay_susp_01",
        planTier: "monthly",
        grossAmountCents: 10000,
        webhookVerified: true,
      });

      referralService.suspendAccount({
        adminId: ADMIN_ID,
        adminEmail: ADMIN_EMAIL,
        userId: "rc_susp_01",
        reason: "Compliance audit hold",
      });

      const suspRef = await (
        await fetch(`${srv.base}/api/referrals/my-referrals`, {
          headers: { "x-user-id": "rc_susp_01", "x-user-email": "rcsusp@example.com" },
        })
      ).json();
      expect(suspRef.approved).toBe(false);
      expect(suspRef.statusState).toBe("suspended");
      expect(suspRef.account.suspensionReason).toBe("Compliance audit hold");
      expect(suspRef.referrals).toHaveLength(1);
      expect(suspRef.summary.totalCommissionGeneratedCents).toBe(300);
    } finally {
      await srv.close();
    }
  });

  it("02. Direct referrals only (no downlines), privacy masking, server-side filtering & pagination", async () => {
    const srv = await startTestServer();
    try {
      const partnerA = await seedPartner({
        userId: "rc_partner_a",
        email: "partnera@example.com",
        fullName: "Partner A",
        plan: "monthly",
        requestedCode: "RCPARTA",
      });
      const partnerB = await seedPartner({
        userId: "rc_partner_b",
        email: "partnerb@example.com",
        fullName: "Partner B",
        plan: "yearly",
        requestedCode: "RCPARTB",
      });

      // Partner B was attributed under Partner A (1st direct referral for A)
      await referralService.attributeReferral({
        referredUserId: partnerB.userId,
        referredEmail: "partnerb@example.com",
        referralCode: partnerA.activeCode!,
        source: "link",
      });
      await referralService.processVerifiedPaymentEvent({
        userId: partnerB.userId,
        paymentId: "pay_pb_yearly",
        planTier: "yearly",
        grossAmountCents: 20000,
        webhookVerified: true,
      });

      // Free pending signup for Partner A (2nd direct referral, unpaid)
      referralService.setSubscriptionSnapshotForUser({
        userId: "cust_free_a2",
        email: "freesignup@company.io",
        plan: "free",
        status: "free",
      });
      await referralService.attributeReferral({
        referredUserId: "cust_free_a2",
        referredEmail: "freesignup@company.io",
        referralCode: partnerA.activeCode!,
        source: "signup_code",
      });

      // Downline customer referred by Partner B -> MUST NOT appear in Partner A's referrals or commissions
      referralService.setSubscriptionSnapshotForUser({
        userId: "downline_c",
        email: "downline@other.com",
        plan: "lifetime",
        status: "active",
      });
      await referralService.attributeReferral({
        referredUserId: "downline_c",
        referredEmail: "downline@other.com",
        referralCode: partnerB.activeCode!,
        source: "link",
      });
      await referralService.processVerifiedPaymentEvent({
        userId: "downline_c",
        paymentId: "pay_downline_c",
        planTier: "lifetime",
        grossAmountCents: 50000,
        webhookVerified: true,
      });

      const headersA = { "x-user-id": "rc_partner_a", "x-user-email": "partnera@example.com" };
      const allA = await (await fetch(`${srv.base}/api/referrals/my-referrals`, { headers: headersA })).json();

      // Strictly 2 direct referrals (downline_c excluded), 1 qualified, 1 pending -> 50% conversion
      expect(allA.summary.totalDirectReferrals).toBe(2);
      expect(allA.summary.qualifiedReferrals).toBe(1);
      expect(allA.summary.pendingReferrals).toBe(1);
      expect(allA.performance.conversionRatePercent).toBe(50);
      // Monthly L1 = 2% of $200 = $4.00 (400 cents) -> NO commission from downline_c
      expect(allA.summary.totalCommissionGeneratedCents).toBe(400);

      // Privacy masking check: raw emails never exposed
      const serialized = JSON.stringify(allA);
      expect(serialized).not.toContain("partnerb@example.com");
      expect(serialized).not.toContain("freesignup@company.io");
      expect(serialized).not.toContain("downline@other.com");

      // Server-side filtering & pagination
      const qualOnly = await (
        await fetch(`${srv.base}/api/referrals/my-referrals?qualificationStatus=qualified&page=1&pageSize=1`, {
          headers: headersA,
        })
      ).json();
      expect(qualOnly.pagination.total).toBe(1);
      expect(qualOnly.referrals[0].referredPlan).toBe("yearly");
      expect(qualOnly.referrals[0].referralStatusLabel).toBe("Active Subscription");
    } finally {
      await srv.close();
    }
  });

  it("03. Commission details snapshot preservation, lifecycle transitions (pending->on_hold->available->reversed), & cross-user IDOR blocking", async () => {
    const srv = await startTestServer();
    try {
      const partnerA = await seedPartner({
        userId: "rc_snap_a",
        email: "snapa@example.com",
        fullName: "Snap A",
        plan: "yearly",
        requestedCode: "RCSNAPA",
      });
      await seedPartner({
        userId: "rc_snap_b",
        email: "snapb@example.com",
        fullName: "Snap B",
        plan: "monthly",
        requestedCode: "RCSNAPB",
      });

      referralService.setSubscriptionSnapshotForUser({
        userId: "buyer_snap_1",
        email: "buyersnap@corp.net",
        plan: "lifetime",
        status: "active",
      });
      const attr = await referralService.attributeReferral({
        referredUserId: "buyer_snap_1",
        referredEmail: "buyersnap@corp.net",
        referralCode: partnerA.activeCode!,
        source: "checkout_code",
      });
      const pay = await referralService.processVerifiedPaymentEvent({
        userId: "buyer_snap_1",
        paymentId: "pay_snap_1",
        planTier: "lifetime",
        grossAmountCents: 100000,
        discountAmountCents: 30000,
        taxCents: 5000,
        feeCents: 2000,
        webhookVerified: true,
      });
      const txId = pay.transactions[0].id;
      const oldVersion = pay.transactions[0].configVersion;

      // Update global config AFTER transaction creation — historical transaction snapshot must NOT change
      const curCfg = referralStorage.getActiveConfig();
      referralService.updateRuleConfig({
        adminId: ADMIN_ID,
        adminEmail: ADMIN_EMAIL,
        reason: "Rate schedule bump",
        patch: {
          yearlyCommissionStructure: curCfg.yearlyCommissionStructure.map((t) =>
            t.level === 1 ? { ...t, rateBps: 900 } : t
          ),
        },
      });

      // Transition pending -> on_hold -> available -> reversed
      referralService.holdCommission({
        adminId: ADMIN_ID,
        adminEmail: ADMIN_EMAIL,
        transactionId: txId,
        reason: "Routine verification",
      });
      referralService.releaseHeldCommission({
        adminId: ADMIN_ID,
        adminEmail: ADMIN_EMAIL,
        transactionId: txId,
        reason: "Invoice cleared",
        releaseImmediately: true,
      });
      referralService.processRefundOrChargeback({
        paymentId: "pay_snap_1",
        eventType: "refund",
        reason: "Customer 14-day refund",
        adminId: ADMIN_ID,
      });

      const headersA = { "x-user-id": "rc_snap_a", "x-user-email": "snapa@example.com" };
      const headersB = { "x-user-id": "rc_snap_b", "x-user-email": "snapb@example.com" };

      // Partner A inspects detail: snapshot preserves Yearly L1 3% (300 bps) & old configVersion + 5 sections
      const detailRes = await fetch(`${srv.base}/api/referrals/commissions/${txId}`, {
        headers: headersA,
      });
      expect(detailRes.status).toBe(200);
      const detail = await detailRes.json();
      expect(detail.transaction.rateBps).toBe(300);
      expect(detail.transaction.configVersion).toBe(oldVersion);
      expect(detail.transaction.eligibleBaseCents).toBe(63000); // 100000 - 30000 - 5000 - 2000
      expect(detail.transaction.commissionAmountCents).toBe(1890); // 3% of 63000
      expect(detail.transaction.status).toBe("reversed");
      expect(detail.transaction.reversalReason).toBe("Customer 14-day refund");
      expect(detail.statusHistory.some((h: any) => h.status === "reversed")).toBe(true);
      expect(JSON.stringify(detail)).not.toContain("buyersnap@corp.net");

      // Partner B CANNOT access Partner A's referral detail or commission detail (strict 404)
      const idorRef = await fetch(`${srv.base}/api/referrals/my-referrals/${attr.attribution!.id}`, {
        headers: headersB,
      });
      expect(idorRef.status).toBe(404);

      const idorComm = await fetch(`${srv.base}/api/referrals/commissions/${txId}`, {
        headers: headersB,
      });
      expect(idorComm.status).toBe(404);
    } finally {
      await srv.close();
    }
  });
});

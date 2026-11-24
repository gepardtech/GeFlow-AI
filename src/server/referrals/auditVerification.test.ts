import http from "http";
import fs from "fs";
import path from "path";
import express from "express";
import { beforeEach, describe, expect, it } from "vitest";
import { referralRouter } from "./referralRoutes";
import { referralService } from "./referralService";
import { referralStorage } from "./referralStorage";
import { PaidReferralPlanTier } from "./referralTypes";
import { getAppUrl, getAuthRedirectUrl, getCanonicalUrl, validateRedirectPath } from "../../lib/appUrl";

const ADMIN_ID = "admin_audit_01";
const ADMIN_EMAIL = "gepardwebs@gmail.com";

function createTestServer() {
  const app = express();
  app.use(express.json());
  app.use("/api/referrals", referralRouter);

  const server = http.createServer(app);
  return {
    app,
    start: () =>
      new Promise<string>((resolve) => {
        server.listen(0, "127.0.0.1", () => {
          const addr = server.address() as any;
          resolve(`http://127.0.0.1:${addr.port}`);
        });
      }),
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function seedPartner(userId: string, email: string, plan: PaidReferralPlanTier, code: string) {
  referralService.setSubscriptionSnapshotForUser({
    userId,
    email,
    fullName: userId,
    plan,
    status: "active",
  });
  const { application } = await referralService.submitApplication({
    userId,
    email,
    fullName: userId,
    username: userId,
    requestedCode: code,
  });
  await referralService.reviewApplication({
    adminId: ADMIN_ID,
    adminEmail: ADMIN_EMAIL,
    applicationId: application.id,
    action: "approve",
    reason: "Audit verification seed",
  });
}

describe("System Audit Verification Suite — Referrals, Click Tracking, Domain & Security", () => {
  beforeEach(() => {
    referralStorage.resetInMemoryForTests();
  });

  it("returns exact discount preview shape (valid, discountBps, discountCents, finalCents) for 10%/20%/30% tiers and blocks stacking & renewals", async () => {
    const srv = createTestServer();
    const baseUrl = await srv.start();
    try {
      await seedPartner("partner_disc_01", "partnerdisc01@example.com", "yearly", "SAVE20PRO");

      // Monthly 10%
      const monthlyRes = await fetch(`${baseUrl}/api/referrals/discount-preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ referralCode: "SAVE20PRO", plan: "standard", cycle: "monthly", subtotalCents: 999 }),
      });
      const monthlyJson = await monthlyRes.json();
      expect(monthlyJson).toMatchObject({
        success: true,
        valid: true,
        discountBps: 1000,
        discountCents: 100,
        finalCents: 899,
        codeUsed: "SAVE20PRO",
      });

      // Yearly 20%
      const yearlyRes = await fetch(`${baseUrl}/api/referrals/discount-preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ referralCode: "SAVE20PRO", plan: "standard", cycle: "yearly", subtotalCents: 4999 }),
      });
      const yearlyJson = await yearlyRes.json();
      expect(yearlyJson).toMatchObject({
        success: true,
        valid: true,
        discountBps: 2000,
        discountCents: 1000,
        finalCents: 3999,
      });

      // Lifetime 30%
      const lifeRes = await fetch(`${baseUrl}/api/referrals/discount-preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ referralCode: "SAVE20PRO", plan: "premium", cycle: "lifetime", subtotalCents: 49999 }),
      });
      const lifeJson = await lifeRes.json();
      expect(lifeJson).toMatchObject({
        success: true,
        valid: true,
        discountBps: 3000,
        discountCents: 15000,
        finalCents: 34999,
      });

      // Discount stacking prevention
      const stackRes = await fetch(`${baseUrl}/api/referrals/discount-preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          referralCode: "SAVE20PRO",
          plan: "standard",
          cycle: "monthly",
          subtotalCents: 999,
          existingCouponCode: "SUMMER50",
        }),
      });
      const stackJson = await stackRes.json();
      expect(stackJson.valid).toBe(false);
      expect(stackJson.stackingBlocked).toBe(true);
      expect(stackJson.discountCents).toBe(0);

      // Apply on renewals = false check after customer has a qualified referral purchase
      await referralService.attributeReferral({
        referredUserId: "buyer_renew_01",
        referredEmail: "buyerrenew01@example.com",
        referralCode: "SAVE20PRO",
        source: "link",
      });
      await referralService.processVerifiedPaymentEvent({
        paymentId: "pay_first_001",
        userId: "buyer_renew_01",
        planTier: "monthly",
        cycle: "monthly",
        grossAmountCents: 999,
        discountAmountCents: 100,
        taxCents: 0,
        feeCents: 0,
        addOnCents: 0,
        netEligibleCents: 899,
        webhookVerified: true,
        eventType: "subscription_purchase",
      });

      const renewalRes = await fetch(`${baseUrl}/api/referrals/discount-preview`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          referralCode: "SAVE20PRO",
          referredUserId: "buyer_renew_01",
          plan: "standard",
          cycle: "monthly",
          subtotalCents: 999,
        }),
      });
      const renewalJson = await renewalRes.json();
      expect(renewalJson.valid).toBe(false);
      expect(renewalJson.discountCents).toBe(0);
      expect(renewalJson.reason).toContain("first eligible subscription purchase");
    } finally {
      await srv.close();
    }
  });

  it("tracks active referral link clicks and surfaces totalClicks in partner dashboard stats", async () => {
    const srv = createTestServer();
    const baseUrl = await srv.start();
    try {
      await seedPartner("partner_click_01", "partnerclick01@example.com", "monthly", "CLICKPRO");

      const click1 = await fetch(`${baseUrl}/api/referrals/click`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: "clickpro" }),
      });
      expect((await click1.json())).toMatchObject({ success: true, tracked: true, code: "CLICKPRO", clickCount: 1 });

      const click2 = await fetch(`${baseUrl}/api/referrals/click`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: "CLICKPRO" }),
      });
      expect((await click2.json()).clickCount).toBe(2);

      const badClick = await fetch(`${baseUrl}/api/referrals/click`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: "NONEXISTENT99" }),
      });
      expect((await badClick.json()).tracked).toBe(false);

      const dashRes = await fetch(`${baseUrl}/api/referrals/dashboard`, {
        headers: {
          "x-user-id": "partner_click_01",
          "x-user-email": "partnerclick01@example.com",
        },
      });
      const dashJson = await dashRes.json();
      expect(dashJson.success).toBe(true);
      expect(dashJson.stats.totalClicks).toBe(2);
    } finally {
      await srv.close();
    }
  });

  it("ensures custom domain readiness: strips query strings from canonical URLs and avoids staging fallback in vite.config.ts", () => {
    const viteConfigContent = fs.readFileSync(path.resolve(process.cwd(), "vite.config.ts"), "utf-8");
    expect(viteConfigContent).not.toContain("geflow-415950067555.us-west1.run.app");

    const base = getAppUrl();
    expect(base).not.toContain("geflow-415950067555.us-west1.run.app");

    expect(getCanonicalUrl("/pricing?ref=ABC123")).toBe(`${base}/pricing`);
    expect(getCanonicalUrl("/")).toBe(`${base}/`);
    expect(getAuthRedirectUrl("/auth/callback")).toBe(`${base}/auth/callback`);
    expect(validateRedirectPath("//evil.com/phish", "/dashboard")).toBe("/dashboard");
    expect(validateRedirectPath("javascript:alert(1)", "/dashboard")).toBe("/dashboard");
    expect(validateRedirectPath("/dashboard/pos", "/dashboard")).toBe("/dashboard/pos");
  });

  it("enforces fail-closed AdminGuard rules (no lifetime-plan or substring email privilege escalation)", () => {
    const adminGuardSource = fs.readFileSync(path.resolve(process.cwd(), "src/components/AdminGuard.tsx"), "utf-8");
    expect(adminGuardSource).not.toContain('plan === "lifetime"');
    expect(adminGuardSource).not.toContain('userEmail.includes("admin")');

    const adminPaymentsSource = fs.readFileSync(path.resolve(process.cwd(), "src/pages/admin/AdminPayments.tsx"), "utf-8");
    expect(adminPaymentsSource).not.toContain("DEFAULT_PAYPAL_SECRET");
    expect(adminPaymentsSource).toContain("getAuthHeaders");
  });
});

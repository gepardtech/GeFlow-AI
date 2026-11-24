import http from "http";
import express from "express";
import { beforeEach, describe, expect, it } from "vitest";
import { organizationAuthService } from "../auth/organizationAuthService";
import { agentExecutionEngine } from "../executions/agentExecutionEngine";
import { toolGatewayService } from "../tools/toolGatewayService";
import { calculateRateCommissionCents, parseDecimalToCents } from "./moneyMath";
import { referralAgentsService } from "./referralAgentsService";
import { computeLevelForQualifiedCount, getRateBpsForPlanAndLevel } from "./referralConfigService";
import { adminReferralRouter, referralRouter } from "./referralRoutes";
import { referralService } from "./referralService";
import { referralStorage } from "./referralStorage";
import { PaidReferralPlanTier, ReferralPlanTier } from "./referralTypes";

const ADMIN_ID = "admin_qa_01";
const ADMIN_EMAIL = "gepardwebs@gmail.com";

async function seedApprovedPartner(params: {
  userId: string;
  email: string;
  plan: PaidReferralPlanTier;
  requestedCode?: string;
  qualifiedCount?: number;
}) {
  referralService.setSubscriptionSnapshotForUser({
    userId: params.userId,
    email: params.email,
    fullName: params.userId,
    plan: params.plan,
    status: "active",
  });

  const { application } = await referralService.submitApplication({
    userId: params.userId,
    email: params.email,
    fullName: params.userId,
    username: params.userId,
    requestedCode: params.requestedCode,
  });

  const { account } = await referralService.reviewApplication({
    adminId: ADMIN_ID,
    adminEmail: ADMIN_EMAIL,
    applicationId: application.id,
    action: "approve",
    reason: "QA partner approval",
  });

  if (params.qualifiedCount && params.qualifiedCount > 0 && account) {
    account.qualifiedDirectReferrals = params.qualifiedCount;
    const cfg = referralStorage.getActiveConfig();
    account.autoCalculatedLevel = computeLevelForQualifiedCount(cfg, params.plan, params.qualifiedCount);
    account.currentLevel = account.autoCalculatedLevel;
    referralStorage.saveAccount(account);
  }

  return referralStorage.getAccountByUserId(params.userId)!;
}

function createPaidCustomerSnapshot(userId: string, email: string, plan: ReferralPlanTier = "monthly", status = "active") {
  referralService.setSubscriptionSnapshotForUser({
    userId,
    email,
    fullName: userId,
    plan,
    status,
  });
}

describe("GeFlow AI — Referral & Commission Management System (40-Case Compliance Suite)", () => {
  beforeEach(() => {
    referralStorage.resetInMemoryForTests();
  });

  // ── SECTION A: Eligibility & Application Approval Gate ───────────────────

  it("01. Free-plan user is strictly blocked from applying to the referral program", async () => {
    referralService.setSubscriptionSnapshotForUser({
      userId: "usr_free_01",
      email: "free01@example.com",
      plan: "free",
      status: "active",
    });

    await expect(
      referralService.submitApplication({
        userId: "usr_free_01",
        email: "free01@example.com",
        requestedCode: "FREEUSER",
      })
    ).rejects.toThrow(/Free plan users cannot apply/i);
  });

  it("02. Free-plan user cannot claim custom code or generate commission on subscription change", async () => {
    referralService.setSubscriptionSnapshotForUser({
      userId: "usr_free_02",
      email: "free02@example.com",
      plan: "free",
      status: "active",
    });

    expect(() =>
      referralService.requestCustomCode({ userId: "usr_free_02", requestedCode: "MYCODE" })
    ).toThrow(/approved, active referral account/i);

    const partner = await seedApprovedPartner({
      userId: "usr_downgrade_02",
      email: "down02@example.com",
      plan: "monthly",
    });

    // Referrer downgrades to free -> becomes ineligible for new commissions
    referralService.syncUserEligibilityOnSubscriptionChange({
      userId: partner.userId,
      newPlan: "free",
      newStatus: "active",
      reason: "Plan downgraded to Free",
    });

    const buyer = "usr_buyer_02";
    createPaidCustomerSnapshot(buyer, "buyer02@example.com", "monthly");
    await referralService.attributeReferral({
      referredUserId: buyer,
      referredEmail: "buyer02@example.com",
      referralCode: partner.activeCode!,
    });

    const payRes = await referralService.processVerifiedPaymentEvent({
      userId: buyer,
      paymentId: "pay_down_02",
      planTier: "monthly",
      grossAmountCents: 2900,
      webhookVerified: true,
    });

    expect(payRes.commissionsCreated).toBe(0);
    expect(referralStorage.getAccountByUserId(partner.userId)?.status).toBe("ineligible");
  });

  it("03. Paid user application stays pending without active code until approved by admin", async () => {
    createPaidCustomerSnapshot("usr_paid_pend", "pend@example.com", "yearly");
    const { application, account } = await referralService.submitApplication({
      userId: "usr_paid_pend",
      email: "pend@example.com",
      requestedCode: "PENDINGPRO",
    });

    expect(application.status).toBe("pending");
    expect(account.status).toBe("pending");
    expect(account.activeCode).toBeNull();

    const codeCheck = await referralService.validateReferralCode("PENDINGPRO");
    expect(codeCheck.valid).toBe(false);
  });

  it("04. Admin approval re-validates active paid subscription and fails if user downgraded to free before review", async () => {
    createPaidCustomerSnapshot("usr_reval_04", "reval@example.com", "monthly");
    const { application } = await referralService.submitApplication({
      userId: "usr_reval_04",
      email: "reval@example.com",
    });

    // User cancels / reverts to free before admin clicks Approve
    createPaidCustomerSnapshot("usr_reval_04", "reval@example.com", "free", "cancelled");

    await expect(
      referralService.reviewApplication({
        adminId: ADMIN_ID,
        applicationId: application.id,
        action: "approve",
        reason: "Approve check",
      })
    ).rejects.toThrow(/Only active Monthly, Yearly, or Lifetime subscribers can be approved/i);

    const updatedApp = referralStorage.getApplicationById(application.id);
    expect(updatedApp?.status).toBe("pending");
    expect(updatedApp?.reviewHistory.some((h) => h.action === "revalidated_ineligible")).toBe(true);
  });

  it("05. Admin rejection requires a mandatory reason and preserves full review history", async () => {
    createPaidCustomerSnapshot("usr_rej_05", "rej05@example.com", "monthly");
    const { application } = await referralService.submitApplication({
      userId: "usr_rej_05",
      email: "rej05@example.com",
    });

    await expect(
      referralService.reviewApplication({
        adminId: ADMIN_ID,
        applicationId: application.id,
        action: "reject",
        reason: "   ",
      })
    ).rejects.toThrow(/Rejection reason is mandatory/i);

    const rejected = await referralService.reviewApplication({
      adminId: ADMIN_ID,
      applicationId: application.id,
      action: "reject",
      reason: "Insufficient partner channel verification",
    });

    expect(rejected.application.status).toBe("rejected");
    expect(rejected.application.rejectionReason).toBe("Insufficient partner channel verification");
    expect(rejected.application.reviewHistory.length).toBeGreaterThanOrEqual(2);
  });

  it("06. Admin suspension disables active code & pauses commissions while preserving existing wallet ledger", async () => {
    const partner = await seedApprovedPartner({
      userId: "usr_susp_06",
      email: "susp06@example.com",
      plan: "yearly",
    });

    // Credit an initial commission before suspension
    createPaidCustomerSnapshot("usr_buyer_06a", "b06a@example.com", "yearly");
    await referralService.attributeReferral({ referredUserId: "usr_buyer_06a", referralCode: partner.activeCode! });
    await referralService.processVerifiedPaymentEvent({
      userId: "usr_buyer_06a",
      paymentId: "pay_06a",
      planTier: "yearly",
      grossAmountCents: 20000,
      webhookVerified: true,
    });

    const beforeSuspendWallet = referralService.recomputeWalletFromLedger(partner.userId);
    expect(beforeSuspendWallet.pendingCents).toBe(600); // 3% of $200.00

    referralService.suspendAccount({
      adminId: ADMIN_ID,
      userId: partner.userId,
      reason: "Policy audit pause",
    });

    const suspendedAcct = referralStorage.getAccountByUserId(partner.userId)!;
    expect(suspendedAcct.status).toBe("suspended");
    expect((await referralService.validateReferralCode(partner.activeCode!)).valid).toBe(false);

    // Wallet balance preserved
    const afterSuspendWallet = referralService.recomputeWalletFromLedger(partner.userId);
    expect(afterSuspendWallet.pendingCents).toBe(600);

    // Future purchase earns $0 while suspended
    createPaidCustomerSnapshot("usr_buyer_06b", "b06b@example.com", "yearly");
    const pay06b = await referralService.processVerifiedPaymentEvent({
      userId: "usr_buyer_06b",
      paymentId: "pay_06b",
      planTier: "yearly",
      grossAmountCents: 20000,
      webhookVerified: true,
    });
    expect(pay06b.commissionsCreated).toBe(0);
  });

  // ── SECTION B: Codes, Attribution, Self-Referral & Reassignment ──────────

  it("07. Auto-generated referral code is unique, formatted, and valid", async () => {
    const p1 = await seedApprovedPartner({ userId: "usr_code_a", email: "ca@example.com", plan: "monthly" });
    const p2 = await seedApprovedPartner({ userId: "usr_code_b", email: "cb@example.com", plan: "yearly" });

    expect(p1.activeCode).toMatch(/^[A-Z0-9]{3,4}-[A-Z0-9]{4,}$/);
    expect(p2.activeCode).toMatch(/^[A-Z0-9]{3,4}-[A-Z0-9]{4,}$/);
    expect(p1.activeCode).not.toBe(p2.activeCode);
    expect(referralService.generateUniqueCode()).toMatch(/^GEF-[A-Z0-9]{4,}$/);
  });

  it("08. Custom code change enforces quota (max 5), reserved words, and uniqueness", async () => {
    const partner = await seedApprovedPartner({ userId: "usr_cust_08", email: "c08@example.com", plan: "monthly" });
    await seedApprovedPartner({
      userId: "usr_other_08",
      email: "o08@example.com",
      plan: "monthly",
      requestedCode: "TAKEN99",
    });

    expect(() =>
      referralService.requestCustomCode({ userId: partner.userId, requestedCode: "ADMIN" })
    ).toThrow(/reserved/i);

    expect(() =>
      referralService.requestCustomCode({ userId: partner.userId, requestedCode: "TAKEN99" })
    ).toThrow(/already in use/i);

    for (let i = 1; i <= 5; i++) {
      const r = referralService.requestCustomCode({ userId: partner.userId, requestedCode: `CUSTOM${i}` });
      expect(r.codeRecord.code).toBe(`CUSTOM${i}`);
      const customCount = referralStorage.getCodesByUserId(partner.userId).filter((c) => c.isCustom).length;
      expect(customCount).toBe(i);
    }

    expect(() =>
      referralService.requestCustomCode({ userId: partner.userId, requestedCode: "CUSTOM6" })
    ).toThrow(/limit/i);
  });

  it("09. Renaming referral code preserves existing attributions and still credits old attributed buyers", async () => {
    const partner = await seedApprovedPartner({
      userId: "usr_ren_09",
      email: "ren09@example.com",
      plan: "yearly",
      requestedCode: "OLDHERO",
    });

    await referralService.attributeReferral({
      referredUserId: "usr_buy_09",
      referredEmail: "buy09@example.com",
      referralCode: "OLDHERO",
    });

    referralService.requestCustomCode({ userId: partner.userId, requestedCode: "NEWHERO" });

    const pay = await referralService.processVerifiedPaymentEvent({
      userId: "usr_buy_09",
      paymentId: "pay_ren_09",
      planTier: "yearly",
      grossAmountCents: 10000,
      webhookVerified: true,
    });

    expect(pay.commissionsCreated).toBe(1);
    expect(pay.transactions[0].referrerUserId).toBe(partner.userId);
    expect(pay.transactions[0].commissionAmountCents).toBe(300); // 3% of $100
  });

  it("10. First-valid-wins locks referral attribution on signup and blocks overwriting", async () => {
    const p1 = await seedApprovedPartner({ userId: "usr_first_10", email: "f10@example.com", plan: "monthly", requestedCode: "FIRST10" });
    const p2 = await seedApprovedPartner({ userId: "usr_second_10", email: "s10@example.com", plan: "monthly", requestedCode: "SECOND10" });

    const a1 = await referralService.attributeReferral({
      referredUserId: "usr_locked_10",
      referredEmail: "locked10@example.com",
      referralCode: p1.activeCode!,
      source: "signup_code",
    });
    expect(a1.success).toBe(true);
    expect(a1.attribution?.referrerUserId).toBe(p1.userId);

    const a2 = await referralService.attributeReferral({
      referredUserId: "usr_locked_10",
      referredEmail: "locked10@example.com",
      referralCode: p2.activeCode!,
      source: "checkout_code",
    });
    expect(a2.alreadyAttributed).toBe(true);
    expect(a2.attribution?.referrerUserId).toBe(p1.userId);
  });

  it("11. Self-referral is strictly blocked (matching ID or normalized email) and triggers high-severity risk alert", async () => {
    const partner = await seedApprovedPartner({
      userId: "usr_self_11",
      email: "Owner.Self@Example.com",
      plan: "monthly",
      requestedCode: "SELF11",
    });

    const sameId = await referralService.attributeReferral({
      referredUserId: partner.userId,
      referredEmail: "other@example.com",
      referralCode: "SELF11",
    });
    expect(sameId.success).toBe(false);

    const sameEmail = await referralService.attributeReferral({
      referredUserId: "usr_alt_11",
      referredEmail: "  owner.self@example.com ",
      referralCode: "SELF11",
    });
    expect(sameEmail.success).toBe(false);

    const alerts = referralStorage.getAllRiskAlerts();
    const selfAlerts = alerts.filter((a) => a.category === "self_referral" && a.severity === "high");
    expect(selfAlerts.length).toBe(2);
  });

  it("12. Admin attribution reassignment requires mandatory reason and appends reassignmentHistory", async () => {
    const p1 = await seedApprovedPartner({ userId: "usr_reas_1", email: "r1@example.com", plan: "monthly", requestedCode: "REAS1" });
    const p2 = await seedApprovedPartner({ userId: "usr_reas_2", email: "r2@example.com", plan: "monthly", requestedCode: "REAS2" });

    await referralService.attributeReferral({
      referredUserId: "usr_target_12",
      referredEmail: "target12@example.com",
      referralCode: p1.activeCode!,
    });

    expect(() =>
      referralService.reassignAttribution({
        adminId: ADMIN_ID,
        attributionIdOrUserId: "usr_target_12",
        newReferrerUserId: p2.userId,
        reason: "",
      })
    ).toThrow(/mandatory reason/i);

    const updated = referralService.reassignAttribution({
      adminId: ADMIN_ID,
      attributionIdOrUserId: "usr_target_12",
      newReferrerUserId: p2.userId,
      reason: "Customer provided wrong tracking link during migration",
    });

    expect(updated.referrerUserId).toBe(p2.userId);
    expect(updated.reassignmentHistory.length).toBe(1);
    expect(referralStorage.getAccountByUserId(p1.userId)?.totalDirectAttributions).toBe(0);
    expect(referralStorage.getAccountByUserId(p2.userId)?.totalDirectAttributions).toBe(1);
  });

  // ── SECTION C: All 15 Rate Tiers Across Monthly / Yearly / Lifetime + NO MLM ──

  it("13. Monthly Plan Level 1 (0–9 refs): 2% commission rate on $100.00 = $2.00", async () => {
    const partner = await seedApprovedPartner({ userId: "m_l1", email: "ml1@ex.com", plan: "monthly", qualifiedCount: 0 });
    await referralService.attributeReferral({ referredUserId: "mb_1", referralCode: partner.activeCode! });
    const res = await referralService.processVerifiedPaymentEvent({
      userId: "mb_1",
      paymentId: "pm_l1",
      planTier: "monthly",
      grossAmountCents: 10000,
      webhookVerified: true,
    });
    expect(res.transactions[0].commissionLevel).toBe(1);
    expect(res.transactions[0].rateBps).toBe(200);
    expect(res.transactions[0].commissionAmountCents).toBe(200);
  });

  it("14. Monthly Plan Level 2 (10–14 refs): 3% commission rate on $100.00 = $3.00", async () => {
    const partner = await seedApprovedPartner({ userId: "m_l2", email: "ml2@ex.com", plan: "monthly", qualifiedCount: 10 });
    await referralService.attributeReferral({ referredUserId: "mb_2", referralCode: partner.activeCode! });
    const res = await referralService.processVerifiedPaymentEvent({
      userId: "mb_2",
      paymentId: "pm_l2",
      planTier: "monthly",
      grossAmountCents: 10000,
      webhookVerified: true,
    });
    expect(res.transactions[0].commissionLevel).toBe(2);
    expect(res.transactions[0].rateBps).toBe(300);
    expect(res.transactions[0].commissionAmountCents).toBe(300);
  });

  it("15. Monthly Plan Level 3 (15–19 refs): 5% commission rate on $100.00 = $5.00", async () => {
    const partner = await seedApprovedPartner({ userId: "m_l3", email: "ml3@ex.com", plan: "monthly", qualifiedCount: 15 });
    await referralService.attributeReferral({ referredUserId: "mb_3", referralCode: partner.activeCode! });
    const res = await referralService.processVerifiedPaymentEvent({
      userId: "mb_3",
      paymentId: "pm_l3",
      planTier: "monthly",
      grossAmountCents: 10000,
      webhookVerified: true,
    });
    expect(res.transactions[0].commissionLevel).toBe(3);
    expect(res.transactions[0].rateBps).toBe(500);
    expect(res.transactions[0].commissionAmountCents).toBe(500);
  });

  it("16. Monthly Plan Level 4 (20–24 refs): 7% commission rate on $100.00 = $7.00", async () => {
    const partner = await seedApprovedPartner({ userId: "m_l4", email: "ml4@ex.com", plan: "monthly", qualifiedCount: 20 });
    await referralService.attributeReferral({ referredUserId: "mb_4", referralCode: partner.activeCode! });
    const res = await referralService.processVerifiedPaymentEvent({
      userId: "mb_4",
      paymentId: "pm_l4",
      planTier: "monthly",
      grossAmountCents: 10000,
      webhookVerified: true,
    });
    expect(res.transactions[0].commissionLevel).toBe(4);
    expect(res.transactions[0].rateBps).toBe(700);
    expect(res.transactions[0].commissionAmountCents).toBe(700);
  });

  it("17. Monthly Plan Level 5 (25+ / target 30 cap): 10% commission rate on $100.00 = $10.00", async () => {
    const partner = await seedApprovedPartner({ userId: "m_l5", email: "ml5@ex.com", plan: "monthly", qualifiedCount: 30 });
    await referralService.attributeReferral({ referredUserId: "mb_5", referralCode: partner.activeCode! });
    const res = await referralService.processVerifiedPaymentEvent({
      userId: "mb_5",
      paymentId: "pm_l5",
      planTier: "monthly",
      grossAmountCents: 10000,
      webhookVerified: true,
    });
    expect(res.transactions[0].commissionLevel).toBe(5);
    expect(res.transactions[0].rateBps).toBe(1000);
    expect(res.transactions[0].commissionAmountCents).toBe(1000);
  });

  it("18. Yearly Plan Levels 1–5 rates & targets: 3%(0-4), 5%(5-9), 7%(10-14), 10%(15-19), 15%(20+/Final)", async () => {
    const cfg = referralStorage.getActiveConfig();
    const cases: [number, number, number][] = [
      [0, 1, 300],
      [5, 2, 500],
      [10, 3, 700],
      [15, 4, 1000],
      [20, 5, 1500],
      [45, 5, 1500],
    ];
    for (const [refs, expectedLevel, expectedBps] of cases) {
      const lvl = computeLevelForQualifiedCount(cfg, "yearly", refs);
      const bps = getRateBpsForPlanAndLevel(cfg, "yearly", lvl);
      expect(lvl).toBe(expectedLevel);
      expect(bps).toBe(expectedBps);
    }

    const pY5 = await seedApprovedPartner({ userId: "y_l5", email: "yl5@ex.com", plan: "yearly", qualifiedCount: 20 });
    await referralService.attributeReferral({ referredUserId: "yb_5", referralCode: pY5.activeCode! });
    const res = await referralService.processVerifiedPaymentEvent({
      userId: "yb_5",
      paymentId: "py_l5",
      planTier: "yearly",
      grossAmountCents: 20000,
      webhookVerified: true,
    });
    expect(res.transactions[0].commissionLevel).toBe(5);
    expect(res.transactions[0].rateBps).toBe(1500);
    expect(res.transactions[0].commissionAmountCents).toBe(3000);
  });

  it("19. Lifetime Plan Levels 1–5 rates & targets: 3%(0-4), 5%(5-9), 7%(10-14), 10%(15-19), 15%(20+/Final)", async () => {
    const cfg = referralStorage.getActiveConfig();
    const cases: [number, number, number][] = [
      [2, 1, 300],
      [7, 2, 500],
      [12, 3, 700],
      [19, 4, 1000],
      [20, 5, 1500],
    ];
    for (const [refs, expectedLevel, expectedBps] of cases) {
      const lvl = computeLevelForQualifiedCount(cfg, "lifetime", refs);
      const bps = getRateBpsForPlanAndLevel(cfg, "lifetime", lvl);
      expect(lvl).toBe(expectedLevel);
      expect(bps).toBe(expectedBps);
    }

    const pL5 = await seedApprovedPartner({ userId: "l_l5", email: "ll5@ex.com", plan: "lifetime", qualifiedCount: 22 });
    await referralService.attributeReferral({ referredUserId: "lb_5", referralCode: pL5.activeCode! });
    const res = await referralService.processVerifiedPaymentEvent({
      userId: "lb_5",
      paymentId: "pl_l5",
      planTier: "lifetime",
      grossAmountCents: 100000,
      webhookVerified: true,
    });
    expect(res.transactions[0].commissionLevel).toBe(5);
    expect(res.transactions[0].rateBps).toBe(1500);
    expect(res.transactions[0].commissionAmountCents).toBe(15000);
  });

  it("20. Strictly Direct-Only (NO MLM / NO upline multi-tier payouts): U1 -> U2 -> Buyer pays only U2", async () => {
    const u1 = await seedApprovedPartner({ userId: "mlm_u1", email: "mu1@ex.com", plan: "lifetime", qualifiedCount: 25 });
    const u2 = await seedApprovedPartner({ userId: "mlm_u2", email: "mu2@ex.com", plan: "monthly", qualifiedCount: 0 });
    await referralService.attributeReferral({ referredUserId: u2.userId, referralCode: u1.activeCode! });
    await referralService.attributeReferral({ referredUserId: "mlm_buyer", referralCode: u2.activeCode! });

    const pay = await referralService.processVerifiedPaymentEvent({
      userId: "mlm_buyer",
      paymentId: "pay_no_mlm",
      planTier: "lifetime",
      grossAmountCents: 100000,
      webhookVerified: true,
    });

    // Only 1 commission transaction for direct referrer U2 at U2's own Monthly L1 rate (2% = $20), NOT U1!
    expect(pay.commissionsCreated).toBe(1);
    expect(pay.transactions[0].referrerUserId).toBe(u2.userId);
    expect(pay.transactions[0].referrerPlanAtEvent).toBe("monthly");
    expect(pay.transactions[0].rateBps).toBe(200);
    expect(pay.transactions[0].commissionAmountCents).toBe(2000);

    const w1 = referralService.recomputeWalletFromLedger(u1.userId);
    expect(w1.pendingCents + w1.availableCents).toBe(0);
  });

  // ── SECTION D: Manual Level Overrides & Restoring Automatic Mode ──────────

  it("21. Manual override 'locked' holds exact level despite additional referrals", async () => {
    const partner = await seedApprovedPartner({ userId: "ovr_lock", email: "ol@ex.com", plan: "yearly", qualifiedCount: 1 });
    const overridden = referralService.applyManualLevelOverride({
      adminId: ADMIN_ID,
      userId: partner.userId,
      level: 4,
      policy: "locked",
      reason: "Strategic launch partner agreement",
    });
    expect(overridden.currentLevel).toBe(4);
    expect(overridden.autoCalculatedLevel).toBe(1);

    // Qualify 5 more referrals -> auto becomes L2, effective remains locked L4
    for (let i = 1; i <= 5; i++) {
      await referralService.attributeReferral({ referredUserId: `ol_b_${i}`, referralCode: partner.activeCode! });
      await referralService.processVerifiedPaymentEvent({
        userId: `ol_b_${i}`,
        paymentId: `pay_ol_${i}`,
        planTier: "monthly",
        grossAmountCents: 2900,
        webhookVerified: true,
      });
    }

    const updated = referralStorage.getAccountByUserId(partner.userId)!;
    expect(updated.autoCalculatedLevel).toBe(2);
    expect(updated.currentLevel).toBe(4);
  });

  it("22. Manual override 'minimum_floor' advances above floor when auto surpasses it, and restore returns to auto", async () => {
    const partner = await seedApprovedPartner({ userId: "ovr_floor", email: "of@ex.com", plan: "yearly", qualifiedCount: 1 });
    referralService.applyManualLevelOverride({
      adminId: ADMIN_ID,
      userId: partner.userId,
      level: 2,
      policy: "minimum_floor",
      reason: "Onboarding floor boost",
    });

    // Advance qualifiedCount past L3 threshold (10)
    for (let i = 1; i <= 10; i++) {
      await referralService.attributeReferral({ referredUserId: `of_b_${i}`, referralCode: partner.activeCode! });
      await referralService.processVerifiedPaymentEvent({
        userId: `of_b_${i}`,
        paymentId: `pay_of_${i}`,
        planTier: "yearly",
        grossAmountCents: 10000,
        webhookVerified: true,
      });
    }

    let acct = referralStorage.getAccountByUserId(partner.userId)!;
    expect(acct.autoCalculatedLevel).toBe(3);
    expect(acct.currentLevel).toBe(3);

    // Now lower floor test + restore automatic
    referralService.applyManualLevelOverride({
      adminId: ADMIN_ID,
      userId: partner.userId,
      level: 5,
      policy: "locked",
      reason: "Temporary promo",
    });
    expect(referralStorage.getAccountByUserId(partner.userId)?.currentLevel).toBe(5);

    acct = referralService.restoreAutomaticLevel({
      adminId: ADMIN_ID,
      userId: partner.userId,
      reason: "Promo ended",
    });
    expect(acct.manualOverride).toBeNull();
    expect(acct.currentLevel).toBe(3);
  });

  // ── SECTION E: Discounts, Coupon Stacking, Minor-Unit Math & Exclusions ──

  it("23. Referred discounts return Monthly 10% (configurable), Yearly 20%, Lifetime 30%", async () => {
    const partner = await seedApprovedPartner({ userId: "disc_p", email: "dp@ex.com", plan: "lifetime", requestedCode: "SAVEALL" });

    const m = await referralService.previewReferralDiscount({ referralCode: partner.activeCode!, plan: "monthly", subtotalCents: 2900 });
    expect(m.discountBps).toBe(1000);
    expect(m.discountCents).toBe(290);
    expect(m.finalCents).toBe(2610);

    const y = await referralService.previewReferralDiscount({ referralCode: partner.activeCode!, plan: "yearly", subtotalCents: 29000 });
    expect(y.discountBps).toBe(2000);
    expect(y.discountCents).toBe(5800);

    const l = await referralService.previewReferralDiscount({ referralCode: partner.activeCode!, plan: "lifetime", subtotalCents: 99900 });
    expect(l.discountBps).toBe(3000);
    expect(l.discountCents).toBe(29970);
  });

  it("24. Prevents coupon + referral discount stacking when an existing coupon code is applied", async () => {
    const partner = await seedApprovedPartner({ userId: "stack_p", email: "sp@ex.com", plan: "yearly", requestedCode: "NOSTACK" });
    const preview = await referralService.previewReferralDiscount({
      referralCode: partner.activeCode!,
      plan: "yearly",
      subtotalCents: 10000,
      existingCouponCode: "SUMMER25",
    });

    expect(preview.valid).toBe(false);
    expect(preview.stackingBlocked).toBe(true);
    expect(preview.discountCents).toBe(0);
    expect(preview.finalCents).toBe(10000);
  });

  it("25. Exact integer minor-unit BigInt half-up rounding: $99.99 * 15% = $15.00 and $24.99 * 3% = $0.75", () => {
    expect(parseDecimalToCents("99.99")).toBe(9999);
    expect(calculateRateCommissionCents(9999, 1500)).toBe(1500); // 1499.85 cents -> 1500 cents ($15.00)
    expect(calculateRateCommissionCents(2499, 300)).toBe(75);    // 74.97 cents -> 75 cents ($0.75)
    expect(calculateRateCommissionCents(100, 150)).toBe(2);      // 1.5 cents -> HALF_UP = 2 cents
  });

  it("26. Eligible commission base excludes discounts, taxes, gateway fees, and add-ons", async () => {
    const partner = await seedApprovedPartner({ userId: "excl_p", email: "ex@ex.com", plan: "yearly", qualifiedCount: 20 }); // L5 = 15%
    await referralService.attributeReferral({ referredUserId: "excl_buyer", referralCode: partner.activeCode! });

    // Gross $200.00 - $40.00 discount - $10.00 tax - $5.00 fee - $25.00 addOn = $120.00 (12000 cents) base
    // 15% of 12000 cents = 1800 cents ($18.00)
    const pay = await referralService.processVerifiedPaymentEvent({
      userId: "excl_buyer",
      paymentId: "pay_excl_26",
      planTier: "yearly",
      grossAmountCents: 20000,
      discountAmountCents: 4000,
      taxCents: 1000,
      feeCents: 500,
      addOnCents: 2500,
      webhookVerified: true,
    });

    expect(pay.transactions[0].eligibleBaseCents).toBe(12000);
    expect(pay.transactions[0].commissionAmountCents).toBe(1800);
  });

  // ── SECTION F: Security, Idempotency, Holding, Risk Hold & Reversals ──────

  it("27. Unverified webhook signature is strictly rejected with zero commission created", async () => {
    const partner = await seedApprovedPartner({ userId: "unver_p", email: "uv@ex.com", plan: "monthly" });
    await referralService.attributeReferral({ referredUserId: "unver_b", referralCode: partner.activeCode! });

    const res = await referralService.processVerifiedPaymentEvent({
      userId: "unver_b",
      paymentId: "pay_unverified_27",
      planTier: "yearly",
      grossAmountCents: 30000,
      webhookVerified: false,
    });

    expect(res.success).toBe(false);
    expect(res.commissionsCreated).toBe(0);
    expect(res.reason).toMatch(/verified/i);
  });

  it("28. Payment processing idempotency prevents duplicate commission credits", async () => {
    const partner = await seedApprovedPartner({ userId: "idem_p", email: "ip@ex.com", plan: "yearly" });
    await referralService.attributeReferral({ referredUserId: "idem_b", referralCode: partner.activeCode! });

    const first = await referralService.processVerifiedPaymentEvent({
      userId: "idem_b",
      paymentId: "pay_idem_28",
      planTier: "yearly",
      grossAmountCents: 20000,
      webhookVerified: true,
    });
    const second = await referralService.processVerifiedPaymentEvent({
      userId: "idem_b",
      paymentId: "pay_idem_28",
      planTier: "yearly",
      grossAmountCents: 20000,
      webhookVerified: true,
    });

    expect(first.commissionsCreated).toBe(1);
    expect(second.duplicate).toBe(true);
    expect(referralStorage.getAllCommissionTransactions().length).toBe(1);
    expect(referralService.recomputeWalletFromLedger(partner.userId).pendingCents).toBe(600);
  });

  it("29. Holding window release moves pending commission to available balance after holdUntil", async () => {
    const partner = await seedApprovedPartner({ userId: "hold_p", email: "hp@ex.com", plan: "yearly" });
    await referralService.attributeReferral({ referredUserId: "hold_b", referralCode: partner.activeCode! });

    await referralService.processVerifiedPaymentEvent({
      userId: "hold_b",
      paymentId: "pay_hold_29",
      planTier: "yearly",
      grossAmountCents: 20000,
      webhookVerified: true,
    });

    // Before holdUntil expires: 0 released
    const early = referralService.releaseEligiblePendingCommissions(new Date());
    expect(early.releasedCount).toBe(0);

    // 10 days later (> 7 day holdingPeriodDays): releases $6.00 from pending -> available
    const futureDate = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
    const sweep = referralService.releaseEligiblePendingCommissions(futureDate);
    expect(sweep.releasedCount).toBe(1);

    const w = referralService.recomputeWalletFromLedger(partner.userId);
    expect(w.pendingCents).toBe(0);
    expect(w.availableCents).toBe(600);
  });

  it("30. Admin Hold and Unhold controls block auto-release until explicitly unheld", async () => {
    const partner = await seedApprovedPartner({ userId: "hld_p", email: "hld@ex.com", plan: "yearly" });
    await referralService.attributeReferral({ referredUserId: "hld_b", referralCode: partner.activeCode! });
    const pay = await referralService.processVerifiedPaymentEvent({
      userId: "hld_b",
      paymentId: "pay_hld_30",
      planTier: "yearly",
      grossAmountCents: 10000,
      webhookVerified: true,
    });

    const txId = pay.transactions[0].id;
    const held = referralService.holdCommission({ adminId: ADMIN_ID, transactionId: txId, reason: "Velocity check" });
    expect(held.status).toBe("on_hold");

    // Holding sweep skips on_hold commissions
    const future = new Date(Date.now() + 20 * 24 * 60 * 60 * 1000);
    expect(referralService.releaseEligiblePendingCommissions(future).releasedCount).toBe(0);

    const unheld = referralService.releaseHeldCommission({
      adminId: ADMIN_ID,
      transactionId: txId,
      reason: "Verified legitimate order",
      releaseImmediately: true,
    });
    expect(unheld.status).toBe("available");
    expect(referralService.recomputeWalletFromLedger(partner.userId).availableCents).toBe(300);
  });

  it("31. Full refund/chargeback reverses ledger entry, decrements qualified referrals, and preserves immutable history", async () => {
    const partner = await seedApprovedPartner({ userId: "rev_p", email: "rp@ex.com", plan: "yearly" });
    await referralService.attributeReferral({ referredUserId: "rev_b", referralCode: partner.activeCode! });
    const pay = await referralService.processVerifiedPaymentEvent({
      userId: "rev_b",
      paymentId: "pay_rev_31",
      planTier: "yearly",
      grossAmountCents: 20000,
      webhookVerified: true,
    });

    // Release pending -> available
    const future = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
    referralService.releaseEligiblePendingCommissions(future);
    expect(referralStorage.getAccountByUserId(partner.userId)?.qualifiedDirectReferrals).toBe(1);

    const revRes = referralService.processRefundOrChargeback({
      paymentId: "pay_rev_31",
      eventType: "refund",
      reason: "Customer refunded subscription",
      adminId: ADMIN_ID,
    });

    expect(revRes.reversedCount).toBe(1);
    expect(referralStorage.getCommissionTransaction(pay.transactions[0].id)?.status).toBe("reversed");
    expect(referralStorage.getAccountByUserId(partner.userId)?.qualifiedDirectReferrals).toBe(0);

    const wallet = referralService.recomputeWalletFromLedger(partner.userId);
    expect(wallet.availableCents).toBe(0);
    expect(wallet.totalReversedCents).toBe(600);
  });

  it("32. Chargeback after withdrawal creates negative balance deficit & triggers high/critical compliance alert", async () => {
    const partner = await seedApprovedPartner({ userId: "cb_p", email: "cbp@ex.com", plan: "lifetime", qualifiedCount: 20 }); // L5 15%
    await referralService.attributeReferral({ referredUserId: "cb_b", referralCode: partner.activeCode! });
    await referralService.processVerifiedPaymentEvent({
      userId: "cb_b",
      paymentId: "pay_cb_32",
      planTier: "lifetime",
      grossAmountCents: 100000, // $150 commission
      webhookVerified: true,
    });

    referralService.releaseEligiblePendingCommissions(new Date(Date.now() + 10 * 24 * 60 * 60 * 1000));
    const pm = referralService.savePayoutMethod({
      userId: partner.userId,
      methodType: "paypal",
      accountHolderName: "Partner CB",
      details: { paypalEmail: "cbp@ex.com" },
    });

    const wdr = await referralService.submitWithdrawalRequest({
      userId: partner.userId,
      amountCents: 12000, // $120 withdrawn
      payoutMethodId: pm.id,
    });
    referralService.reviewWithdrawal({ adminId: ADMIN_ID, withdrawalId: wdr.id, action: "approve" });
    referralService.reviewWithdrawal({
      adminId: ADMIN_ID,
      withdrawalId: wdr.id,
      action: "mark_paid",
      payoutReference: "PP-CB-1",
      proofEvidence: "receipt.pdf",
    });

    // Now chargeback hits for the original $150 commission
    const cbRes = referralService.processRefundOrChargeback({
      paymentId: "pay_cb_32",
      eventType: "chargeback",
      reason: "Disputed card transaction",
    });

    expect(cbRes.reversedCount).toBe(1);
    const wallet = referralService.recomputeWalletFromLedger(partner.userId);
    expect(wallet.availableCents).toBeLessThan(0);

    const cbAlert = referralStorage.getAllRiskAlerts().find((a) => a.category === "chargeback");
    expect(cbAlert).toBeDefined();
  });

  it("33. Wallet ledger reconciliation matches computed projection and detects authorized adjustments", async () => {
    const partner = await seedApprovedPartner({ userId: "rec_p", email: "rec@ex.com", plan: "monthly" });
    referralService.applyAuthorizedAdjustment({
      adminId: ADMIN_ID,
      userId: partner.userId,
      bucket: "available",
      direction: "credit",
      amountCents: 15000,
      reason: "Manual onboarding bonus",
    });

    const recon = referralService.reconcileWallet(partner.userId);
    expect(recon.matched).toBe(true);
    expect(recon.discrepancies.length).toBe(0);
    expect(recon.computed.availableCents).toBe(15000);
  });

  // ── SECTION G: Withdrawals, Limits, Timezone Boundaries, SLA & Proof Rules ─

  it("34. Withdrawal enforces exact min $100.00 / max $500.00 bounds ($99.99 fails, $100.00 passes, $500.01 fails)", async () => {
    const partner = await seedApprovedPartner({ userId: "lim_p", email: "lim@ex.com", plan: "yearly" });
    referralService.applyAuthorizedAdjustment({
      adminId: ADMIN_ID,
      userId: partner.userId,
      bucket: "available",
      direction: "credit",
      amountCents: 80000, // $800
      reason: "Test balance",
    });
    const pm = referralService.savePayoutMethod({
      userId: partner.userId,
      methodType: "bank_transfer",
      accountHolderName: "Lim User",
      details: { bankName: "Chase", accountNumber: "123456789" },
    });

    await expect(
      referralService.submitWithdrawalRequest({ userId: partner.userId, amount: "99.99", payoutMethodId: pm.id })
    ).rejects.toThrow(/Minimum withdrawal amount is \$100\.00/);

    await expect(
      referralService.submitWithdrawalRequest({ userId: partner.userId, amount: "500.01", payoutMethodId: pm.id })
    ).rejects.toThrow(/Maximum withdrawal amount per request is \$500\.00/);

    const okMin = await referralService.submitWithdrawalRequest({
      userId: partner.userId,
      amount: "100.00",
      payoutMethodId: pm.id,
    });
    expect(okMin.amountCents).toBe(10000);
  });

  it("35. Withdrawal enforces 1 request/calendar month in configured timezone and handles month rollover", async () => {
    const partner = await seedApprovedPartner({ userId: "tz_p", email: "tz@ex.com", plan: "yearly" });
    referralService.applyAuthorizedAdjustment({
      adminId: ADMIN_ID,
      userId: partner.userId,
      bucket: "available",
      direction: "credit",
      amountCents: 100000,
      reason: "Test balance",
    });
    const pm = referralService.savePayoutMethod({
      userId: partner.userId,
      methodType: "wise",
      accountHolderName: "TZ User",
      details: { wiseEmail: "tz@ex.com" },
    });

    // At 2026-11-30T23:30:00Z, America/New_York is still 2026-11; Asia/Tokyo is already 2026-12!
    const boundaryDate = new Date("2026-11-30T23:30:00.000Z");
    const first = await referralService.submitWithdrawalRequest({
      userId: partner.userId,
      amountCents: 20000,
      payoutMethodId: pm.id,
      timezoneOverride: "America/New_York",
      requestDateOverride: boundaryDate,
    });
    expect(first.calendarMonthKey).toBe("2026-11");

    // Second request in same calendar month (America/New_York 2026-11) is rejected
    await expect(
      referralService.submitWithdrawalRequest({
        userId: partner.userId,
        amountCents: 20000,
        payoutMethodId: pm.id,
        timezoneOverride: "America/New_York",
        requestDateOverride: boundaryDate,
      })
    ).rejects.toThrow(/Monthly withdrawal limit reached/i);

    // Same instant in Asia/Tokyo is 2026-12 (next calendar month), so allowed
    const secondTokyo = await referralService.submitWithdrawalRequest({
      userId: partner.userId,
      amountCents: 50000, // Exact $500 max allowed
      payoutMethodId: pm.id,
      timezoneOverride: "Asia/Tokyo",
      requestDateOverride: boundaryDate,
    });
    expect(secondTokyo.calendarMonthKey).toBe("2026-12");
    expect(secondTokyo.amountCents).toBe(50000);
  });

  it("36. Withdrawal computes 3-working-day SLA target skipping weekends & releases funds on cancel", async () => {
    const partner = await seedApprovedPartner({ userId: "sla_p", email: "sla@ex.com", plan: "yearly" });
    referralService.applyAuthorizedAdjustment({
      adminId: ADMIN_ID,
      userId: partner.userId,
      bucket: "available",
      direction: "credit",
      amountCents: 30000,
      reason: "Test balance",
    });
    const pm = referralService.savePayoutMethod({
      userId: partner.userId,
      methodType: "manual_bank",
      accountHolderName: "SLA User",
      details: { bankName: "HSBC", accountNumber: "44556677" },
    });

    // Friday Nov 13, 2026 + 3 working days = Wednesday Nov 18, 2026 (skips Sat/Sun)
    const friday = new Date("2026-11-13T12:00:00.000Z");
    const req = await referralService.submitWithdrawalRequest({
      userId: partner.userId,
      amountCents: 25000,
      payoutMethodId: pm.id,
      requestDateOverride: friday,
    });
    expect(req.expectedProcessingDate.startsWith("2026-11-18")).toBe(true);
    expect(referralService.recomputeWalletFromLedger(partner.userId).reservedCents).toBe(25000);

    const cancelled = referralService.reviewWithdrawal({
      adminId: partner.userId,
      withdrawalId: req.id,
      action: "cancel",
      reason: "Cancelled by user",
    });
    expect(cancelled.status).toBe("cancelled");
    expect(referralService.recomputeWalletFromLedger(partner.userId).availableCents).toBe(30000);
  });

  it("37. Payout workflow: fail + retry preserves idempotency, uncertain state blocks retry/mark_paid until reconciled", async () => {
    const partner = await seedApprovedPartner({ userId: "unc_p", email: "unc@ex.com", plan: "yearly" });
    referralService.applyAuthorizedAdjustment({
      adminId: ADMIN_ID,
      userId: partner.userId,
      bucket: "available",
      direction: "credit",
      amountCents: 40000,
      reason: "Test balance",
    });
    const pm = referralService.savePayoutMethod({
      userId: partner.userId,
      methodType: "paypal",
      accountHolderName: "Uncertain User",
      details: { paypalEmail: "unc@ex.com" },
    });

    const wdr = await referralService.submitWithdrawalRequest({
      userId: partner.userId,
      amountCents: 25000,
      payoutMethodId: pm.id,
    });
    referralService.reviewWithdrawal({ adminId: ADMIN_ID, withdrawalId: wdr.id, action: "approve" });
    referralService.reviewWithdrawal({ adminId: ADMIN_ID, withdrawalId: wdr.id, action: "process" });

    // Timeout puts payout in uncertainState -> blocks blind retry & blocks mark_paid
    referralService.reviewWithdrawal({
      adminId: ADMIN_ID,
      withdrawalId: wdr.id,
      action: "mark_uncertain",
      reason: "Gateway timeout",
    });

    expect(() =>
      referralService.reviewWithdrawal({ adminId: ADMIN_ID, withdrawalId: wdr.id, action: "retry" })
    ).toThrow(/uncertain provider state/i);

    expect(() =>
      referralService.reviewWithdrawal({
        adminId: ADMIN_ID,
        withdrawalId: wdr.id,
        action: "mark_paid",
        payoutReference: "REF1",
        proofEvidence: "proof.pdf",
      })
    ).toThrow(/uncertain/i);

    // Reconcile as failed -> unlocks safe retry -> retry increments retryCount with new idempotency key
    referralService.reviewWithdrawal({
      adminId: ADMIN_ID,
      withdrawalId: wdr.id,
      action: "reconcile_uncertain",
      reconcileOutcome: "failed",
      reason: "Confirmed not sent",
    });
    const retried = referralService.reviewWithdrawal({ adminId: ADMIN_ID, withdrawalId: wdr.id, action: "retry" });
    expect(retried.retryCount).toBe(1);
    expect(retried.status).toBe("processing");

    // Mark paid without proofEvidence MUST fail
    expect(() =>
      referralService.reviewWithdrawal({
        adminId: ADMIN_ID,
        withdrawalId: wdr.id,
        action: "mark_paid",
        payoutReference: "WIRE-88",
        proofEvidence: "",
      })
    ).toThrow(/mandatory/i);

    const paid = referralService.reviewWithdrawal({
      adminId: ADMIN_ID,
      withdrawalId: wdr.id,
      action: "mark_paid",
      payoutReference: "WIRE-88",
      proofEvidence: "bank-confirmation-88.pdf",
    });
    expect(paid.status).toBe("paid");
    expect(referralService.recomputeWalletFromLedger(partner.userId).totalWithdrawnCents).toBe(25000);
  });

  // ── SECTION H: AI Agent Boundaries & HTTP RBAC Enforcement ────────────────

  it("38. Three Operational Referral AI Agents enforce read/advisory/escalation boundaries & cross-domain isolation", async () => {
    const agents = referralAgentsService.listOperationalAgents();
    expect(agents.map((a) => a.agent_id).sort()).toEqual(["AGT-REF-001", "AGT-REF-002", "AGT-REF-003"]);

    // 1. Operational agent CANNOT access a tenant business store (fails closed)
    const crossDomain = await organizationAuthService.authorizeCategoryAccess({
      businessId: "biz_tenant_store_123",
      requestedAgentId: "AGT-REF-001",
    });
    expect(crossDomain.allowed).toBe(false);

    // 2. Category agent (AGT-001 Retail) CANNOT invoke internal referral tools
    const wrongAgent = await toolGatewayService.invokeTool(
      { tool_id: "referrals.commission.audit", parameters: {} },
      {
        agent_id: "AGT-001",
        business_id: "PLATFORM-REFERRALS",
        actor_id: ADMIN_ID,
        is_platform_admin: true,
      }
    );
    expect(wrongAgent.success).toBe(false);
    expect(wrongAgent.error?.code).toMatch(/DENIED|NOT_ALLOWED/i);

    // 3. Running AGT-REF-003 operational sweep completes safely without altering wallet balances
    const partner = await seedApprovedPartner({ userId: "agt_p", email: "ap@ex.com", plan: "yearly" });
    referralService.applyAuthorizedAdjustment({
      adminId: ADMIN_ID,
      userId: partner.userId,
      bucket: "available",
      direction: "credit",
      amountCents: 20000,
      reason: "Balance before agent run",
    });

    const exec = await referralAgentsService.runOperationalAgent({
      agentId: "AGT-REF-003",
      actorId: ADMIN_ID,
      actorEmail: ADMIN_EMAIL,
    });
    expect(exec.status).toBe("completed");
    expect(referralService.recomputeWalletFromLedger(partner.userId).availableCents).toBe(20000);
  });

  it("39. Non-admin users are strictly denied operational agent executions (AGT-REF-*) and can escalate safely via admin only", async () => {
    const denied = await agentExecutionEngine.submitExecution(
      {
        agent_id: "AGT-REF-001",
        business_id: "PLATFORM-REFERRALS",
        task_type: "referral_audit",
        task_input: {},
      },
      {
        userId: "usr_normal_39",
        email: "normal39@example.com",
        isPlatformAdmin: false,
      }
    );
    expect(denied.execution.status).toBe("rejected");
    expect(denied.execution.failure_reason).toMatch(/admin|denied|authorized/i);
  });

  it("40. HTTP API RBAC enforces 401 Unauthenticated, 403 Non-Admin on admin routes, and 200 for authorized roles", async () => {
    const app = express();
    app.use(express.json());
    app.use("/api/referrals", referralRouter);
    app.use("/api/admin/referrals", adminReferralRouter);

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as any).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      // Unauthenticated user endpoint -> 401
      const r1 = await fetch(`${base}/api/referrals/access`);
      expect(r1.status).toBe(401);

      // Unauthenticated admin endpoint -> 401
      const r2 = await fetch(`${base}/api/admin/referrals/overview`);
      expect(r2.status).toBe(401);

      // Authenticated standard non-admin hitting admin endpoint -> 403
      const r3 = await fetch(`${base}/api/admin/referrals/overview`, {
        headers: { "x-user-id": "usr_regular", "x-user-email": "regular@example.com" },
      });
      expect(r3.status).toBe(403);

      // Authenticated standard non-admin hitting agent endpoint -> 403
      const r4 = await fetch(`${base}/api/admin/referrals/agents`, {
        headers: { "x-user-id": "usr_regular", "x-user-email": "regular@example.com" },
      });
      expect(r4.status).toBe(403);

      // Authenticated standard user hitting user endpoint -> 200
      const r5 = await fetch(`${base}/api/referrals/access`, {
        headers: { "x-user-id": "usr_regular", "x-user-email": "regular@example.com" },
      });
      expect(r5.status).toBe(200);
      const j5 = await r5.json();
      expect(j5.success).toBe(true);

      // Authenticated platform admin hitting admin agents & overview -> 200
      const r6 = await fetch(`${base}/api/admin/referrals/agents`, {
        headers: { "x-user-id": ADMIN_ID, "x-user-email": ADMIN_EMAIL },
      });
      expect(r6.status).toBe(200);
      const j6 = await r6.json();
      expect(j6.agents.length).toBe(3);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

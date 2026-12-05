import http from "http";
import express from "express";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { adminReferralRouter, referralRouter } from "./referralRoutes";
import { referralService } from "./referralService";
import { referralStorage } from "./referralStorage";
import { payoutIntegrationService } from "./payoutIntegrationService";
import { PaidReferralPlanTier, ReferralAdminPermission } from "./referralTypes";

const ADMIN_ID = "admin_qa_p34";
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

describe("Admin Referral Pages 03 & 04 Comprehensive Verification Suite", () => {
  beforeEach(() => {
    referralStorage.resetInMemoryForTests();
    referralService.setAdminPermissionsForUser(ADMIN_ID, null);
  });

  afterEach(() => {
    referralService.setAdminPermissionsForUser(ADMIN_ID, null);
  });

  it("01. Referral Tracking: first-valid-wins lock, self-referral prevention, manual reassignment with audit log, & 13-point inspector detail", async () => {
    const p1 = await seedPartner({
      userId: "trk_p1",
      email: "trkp1@example.com",
      fullName: "Partner Alpha",
      plan: "yearly",
      requestedCode: "TRKALPHA",
    });
    const p2 = await seedPartner({
      userId: "trk_p2",
      email: "trkp2@example.com",
      fullName: "Partner Beta",
      plan: "monthly",
      requestedCode: "TRKBETA",
    });

    // Self-referral must be denied with risk & audit log
    const selfRes = await referralService.attributeReferral({
      referredUserId: p1.account.userId,
      referralCode: p1.account.activeCode!,
      referredEmail: "trkp1@example.com",
    });
    expect(selfRes.success).toBe(false);
    expect(selfRes.reason).toMatch(/self-referral/i);

    // Valid attribution using p1's code
    referralService.setSubscriptionSnapshotForUser({
      userId: "cust_trk_1",
      email: "cust1@example.com",
      fullName: "Customer One",
      plan: "monthly",
      status: "active",
    });
    const attrRes1 = await referralService.attributeReferral({
      referredUserId: "cust_trk_1",
      referralCode: p1.account.activeCode!,
      referredEmail: "cust1@example.com",
      source: "link",
    });
    expect(attrRes1.success).toBe(true);
    const attr1 = attrRes1.attribution!;
    expect(attr1.locked).toBe(true);
    expect(attr1.referrerUserId).toBe(p1.account.userId);

    // Second attribution attempt must preserve first-valid-wins lock (still p1)
    const secondAttempt = await referralService.attributeReferral({
      referredUserId: "cust_trk_1",
      referralCode: p2.account.activeCode!,
      referredEmail: "cust1@example.com",
    });
    expect(secondAttempt.attribution?.referrerUserId).toBe(p1.account.userId);

    // Manual reassignment requires mandatory reason
    expect(() =>
      referralService.reassignAttribution({
        adminId: ADMIN_ID,
        adminEmail: ADMIN_EMAIL,
        attributionIdOrUserId: attr1.id,
        newReferrerUserId: p2.account.userId,
        reason: "",
      })
    ).toThrow(/reason/i);

    // Valid reassignment updates attribution & creates immutable audit log
    const reassigned = referralService.reassignAttribution({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      attributionIdOrUserId: attr1.id,
      newReferrerUserId: p2.account.userId,
      reason: "Corrected attribution ticket #4410",
    });
    expect(reassigned.referrerUserId).toBe(p2.account.userId);
    expect(reassigned.referralCode).toBe(p2.account.activeCode);
    expect(reassigned.reassignmentHistory[0]?.reason).toContain("4410");

    // Server-side filtered query & 13-point detail payload
    const listRes = referralService.listAttributionsFiltered({
      search: "cust1@example.com",
      attributionStatus: "locked",
      page: 1,
      pageSize: 10,
    });
    expect(listRes.total).toBe(1);
    expect(listRes.attributions[0].referrerName).toBe("Partner Beta");
    expect(listRes.kpis.allTimeTotalReferrals).toBe(1);

    const detail = await referralService.getAttributionDetail(attr1.id);
    expect(detail).not.toBeNull();
    expect(detail!.attribution.id).toBe(attr1.id);
    expect(detail!.referrerAccount?.userId).toBe(p2.account.userId);
    expect(detail!.referredSubscription.userId).toBe("cust_trk_1");
    expect(detail!.codeRecord?.code).toBe(p2.account.activeCode);
    expect(detail!.auditLogs.some((l) => l.action === "attribution_reassigned")).toBe(true);
  });

  it("02. Codes & Links: duplicate/reserved rejection, disable/reactivate, & regenerate preserving historical attributions", async () => {
    const p1 = await seedPartner({
      userId: "cod_p1",
      email: "codp1@example.com",
      fullName: "Code Owner",
      plan: "monthly",
      requestedCode: "CODOWN1",
    });
    const p2 = await seedPartner({
      userId: "cod_p2",
      email: "codp2@example.com",
      fullName: "Other Owner",
      plan: "monthly",
      requestedCode: "CODOWN2",
    });

    // Reject duplicate custom code claim across users
    expect(() =>
      referralService.requestCustomCode({
        userId: p2.account.userId,
        requestedCode: "CODOWN1",
      })
    ).toThrow(/already|in use|reserved/i);

    // Attribute a customer under CODOWN1
    await referralService.attributeReferral({
      referredUserId: "cust_cod_1",
      referralCode: "CODOWN1",
      referredEmail: "custcod1@example.com",
    });

    // Disable CODOWN1 -> new attributions blocked, old attribution preserved
    const disabled = referralService.adminManageCode({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      code: "CODOWN1",
      action: "disable",
      reason: "Temporary campaign pause",
    });
    expect(disabled.codeRecord.status).toBe("disabled");

    const blockedAttr = await referralService.attributeReferral({
      referredUserId: "cust_cod_2",
      referralCode: "CODOWN1",
      referredEmail: "custcod2@example.com",
    });
    expect(blockedAttr.success).toBe(false);
    expect(blockedAttr.reason).toMatch(/disabled/i);

    // Reactivate CODOWN1
    const enabled = referralService.adminManageCode({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      code: "CODOWN1",
      action: "enable",
      reason: "Campaign resumed",
    });
    expect(enabled.codeRecord.status).toBe("active");

    // Regenerate issues a fresh code while preserving old code attribution history
    const regen = referralService.adminManageCode({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      code: "CODOWN1",
      action: "regenerate",
      reason: "Security rotation",
    });
    expect(regen.codeRecord.code).toBeDefined();
    expect(regen.codeRecord.code).not.toBe("CODOWN1");
    expect(regen.account?.activeCode).not.toBe("CODOWN1");

    const codeDetail = referralService.getCodeDetail("CODOWN1");
    expect(codeDetail?.attributions.length).toBe(1);
    expect(codeDetail?.allUserCodes.length).toBeGreaterThanOrEqual(2);
  });

  it("03. Commission Rules: validation, plan-based Monthly/Yearly/Lifetime tiers, & immutable version snapshots on old transactions", async () => {
    const p1 = await seedPartner({
      userId: "rule_p1",
      email: "rulep1@example.com",
      fullName: "Rule Partner",
      plan: "monthly",
      requestedCode: "RULEP1",
    });
    referralService.setSubscriptionSnapshotForUser({
      userId: "cust_rule_1",
      email: "custrule1@example.com",
      plan: "monthly",
      status: "active",
    });
    await referralService.attributeReferral({
      referredUserId: "cust_rule_1",
      referralCode: "RULEP1",
    });

    // Payment 1 under v1 (Monthly L1 = 200 bps = 2%)
    const pay1 = await referralService.processVerifiedPaymentEvent({
      userId: "cust_rule_1",
      paymentId: "pay_rule_v1",
      planTier: "monthly",
      grossAmountCents: 10000,
      discountAmountCents: 1000,
      taxCents: 500,
      feeCents: 200,
      addOnCents: 300,
      webhookVerified: true,
    });
    const tx1 = pay1.transactions[0];
    expect(tx1?.rateBps).toBe(200);
    expect(tx1?.eligibleBaseCents).toBe(8000); // 10000 - 1000 - 500 - 200 - 300
    expect(tx1?.commissionAmountCents).toBe(160); // 2% of $80
    const oldConfigVersion = tx1?.configVersion;

    // Publish v2 raising Monthly L1 to 2500 bps (25%)
    const current = referralStorage.getActiveConfig();
    const updated = referralService.updateRuleConfig({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      reason: "Promotional Q4 monthly L1 rate bump",
      patch: {
        monthlyCommissionStructure: current.monthlyCommissionStructure.map((tier) =>
          tier.level === 1 ? { ...tier, rateBps: 2500 } : tier
        ),
      },
    });
    expect(updated.version).not.toBe(oldConfigVersion);

    // Historical tx1 retains original v1 snapshot rateBps & configVersion
    const historicalTx1 = referralStorage.getCommissionTransaction(tx1.id)!;
    expect(historicalTx1.rateBps).toBe(200);
    expect(historicalTx1.configVersion).toBe(oldConfigVersion);

    // New payment uses v2 (2500 bps = 25%)
    const pay2 = await referralService.processVerifiedPaymentEvent({
      userId: "cust_rule_1",
      paymentId: "pay_rule_v2",
      planTier: "monthly",
      grossAmountCents: 10000,
      webhookVerified: true,
    });
    expect(pay2.transactions[0]?.rateBps).toBe(2500);
    expect(pay2.transactions[0]?.configVersion).toBe(updated.version);

    // Validation blocks out-of-range commission bps (>10000) or missing reason
    expect(() =>
      referralService.updateRuleConfig({
        adminId: ADMIN_ID,
        reason: "",
        patch: { holdingPeriodDays: 7 },
      })
    ).toThrow(/reason/i);

    expect(() =>
      referralService.updateRuleConfig({
        adminId: ADMIN_ID,
        reason: "Invalid bps > 10000",
        patch: {
          yearlyCommissionStructure: current.yearlyCommissionStructure.map((t) =>
            t.level === 1 ? { ...t, rateBps: 15000 } : t
          ),
        },
      })
    ).toThrow(/rateBps|0.*10000|invalid|100%/i);
  });

  it("04. Commission Transactions: idempotency, pending->hold->unhold->available, & non-destructive refund/chargeback reversals", async () => {
    const p1 = await seedPartner({
      userId: "tx_p1",
      email: "txp1@example.com",
      fullName: "Tx Partner",
      plan: "yearly",
      requestedCode: "TXPART1",
    });
    referralService.setSubscriptionSnapshotForUser({
      userId: "cust_tx_1",
      email: "custtx1@example.com",
      plan: "yearly",
      status: "active",
    });
    await referralService.attributeReferral({
      referredUserId: "cust_tx_1",
      referralCode: "TXPART1",
    });

    const payRes = await referralService.processVerifiedPaymentEvent({
      userId: "cust_tx_1",
      paymentId: "pay_idem_1",
      planTier: "yearly",
      grossAmountCents: 20000,
      webhookVerified: true,
    });
    const txId = payRes.transactions[0].id;

    // Duplicate webhook paymentId must NOT double-credit
    const dupRes = await referralService.processVerifiedPaymentEvent({
      userId: "cust_tx_1",
      paymentId: "pay_idem_1",
      planTier: "yearly",
      grossAmountCents: 20000,
      webhookVerified: true,
    });
    expect(dupRes.duplicate).toBe(true);
    expect(referralStorage.getAllCommissionTransactions().length).toBe(1);

    // Hold -> Unhold (immediate release to available)
    const held = referralService.holdCommission({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      transactionId: txId,
      reason: "Manual compliance spot-check",
    });
    expect(held.status).toBe("on_hold");

    const released = referralService.releaseHeldCommission({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      transactionId: txId,
      reason: "Verified clean invoice",
      releaseImmediately: true,
    });
    expect(released.status).toBe("available");
    expect(referralService.recomputeWalletFromLedger(p1.account.userId).availableCents).toBe(
      released.commissionAmountCents
    );

    // Refund reverses available balance cleanly WITHOUT deleting original commission transaction
    const rev = referralService.processRefundOrChargeback({
      paymentId: "pay_idem_1",
      eventType: "refund",
      reason: "Customer requested 14-day refund",
      adminId: ADMIN_ID,
    });
    expect(rev.reversedCount).toBe(1);

    const txAfter = referralStorage.getCommissionTransaction(txId)!;
    expect(txAfter).toBeDefined();
    expect(txAfter.status).toBe("reversed");

    const walletAfter = referralService.recomputeWalletFromLedger(p1.account.userId);
    expect(walletAfter.availableCents).toBe(0);
    expect(walletAfter.totalReversedCents).toBe(released.commissionAmountCents);

    const txDetail = referralService.getTransactionDetail(txId);
    expect(txDetail?.ledgerEntries.length).toBeGreaterThanOrEqual(2);
  });

  it("05. Multi-currency wallet separation, reconciliation, & authorized credit/debit adjustment", async () => {
    const pUsd = await seedPartner({
      userId: "mc_usd",
      email: "mcusd@example.com",
      fullName: "USD Partner",
      plan: "monthly",
      requestedCode: "MCUSD1",
    });
    const pEur = await seedPartner({
      userId: "mc_eur",
      email: "mceur@example.com",
      fullName: "EUR Partner",
      plan: "monthly",
      requestedCode: "MCEUR1",
    });

    // Credit USD partner via adjustment and set EUR currency on second partner's wallet
    referralService.applyAuthorizedAdjustment({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      userId: pUsd.account.userId,
      bucket: "available",
      direction: "credit",
      amountCents: 15000,
      reason: "Partner migration bonus USD",
    });

    const eurWallet = referralStorage.getOrCreateWallet(pEur.account.userId);
    eurWallet.currency = "EUR";
    referralStorage.saveWallet(eurWallet);
    referralService.applyAuthorizedAdjustment({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      userId: pEur.account.userId,
      bucket: "available",
      direction: "credit",
      amountCents: 22000,
      reason: "Partner migration bonus EUR",
    });

    const listed = referralService.listWalletsFiltered({ page: 1, pageSize: 20 });
    expect(listed.currencies.sort()).toEqual(["EUR", "USD"]);
    expect(listed.summaryByCurrency["USD"].availableCents).toBe(15000);
    expect(listed.summaryByCurrency["EUR"].availableCents).toBe(22000);
    expect(listed.reconciliationSummary.mismatched).toBe(0);

    // Debit cannot drive wallet negative
    expect(() =>
      referralService.applyAuthorizedAdjustment({
        adminId: ADMIN_ID,
        adminEmail: ADMIN_EMAIL,
        userId: pUsd.account.userId,
        bucket: "available",
        direction: "debit",
        amountCents: 99900,
        reason: "Over-debit check",
      })
    ).toThrow(/insufficient|negative/i);
  });

  it("06. Withdrawals: bounds, 1/month limit, idempotency, uncertain lock/reconcile, internal notes, & mandatory proof for paid", async () => {
    const partner = await seedPartner({
      userId: "wd_p1",
      email: "wdp1@example.com",
      fullName: "Withdrawal Partner",
      plan: "lifetime",
      requestedCode: "WDPART1",
    });
    const pm = referralService.savePayoutMethod({
      userId: partner.account.userId,
      methodType: "bank_transfer",
      accountHolderName: "Withdrawal Partner",
      countryCode: "US",
      currency: "USD",
      details: { bankName: "Chase Bank", iban: "US88123456789012" },
      isDefault: true,
    });
    referralService.applyAuthorizedAdjustment({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      userId: partner.account.userId,
      bucket: "available",
      direction: "credit",
      amountCents: 60000, // $600 available
      reason: "Earned pool credit",
    });

    // Reject below $100 and above $500
    await expect(
      referralService.submitWithdrawalRequest({
        userId: partner.account.userId,
        amountCents: 5000,
        payoutMethodId: pm.id,
      })
    ).rejects.toThrow(/100/);

    await expect(
      referralService.submitWithdrawalRequest({
        userId: partner.account.userId,
        amountCents: 55000,
        payoutMethodId: pm.id,
      })
    ).rejects.toThrow(/500/);

    // Submit $200 with idempotency key
    const wd1 = await referralService.submitWithdrawalRequest({
      userId: partner.account.userId,
      amountCents: 20000,
      payoutMethodId: pm.id,
      idempotencyKey: "wd_idem_abc",
    });
    expect(wd1.availableBalanceAtRequestCents).toBe(60000);

    // Repeating same idempotencyKey returns existing request instead of throwing or double reserving
    const wdDup = await referralService.submitWithdrawalRequest({
      userId: partner.account.userId,
      amountCents: 20000,
      payoutMethodId: pm.id,
      idempotencyKey: "wd_idem_abc",
    });
    expect(wdDup.id).toBe(wd1.id);

    // Second separate withdrawal in same calendar month is blocked
    await expect(
      referralService.submitWithdrawalRequest({
        userId: partner.account.userId,
        amountCents: 15000,
        payoutMethodId: pm.id,
        idempotencyKey: "wd_idem_second",
      })
    ).rejects.toThrow(/1 withdrawal|calendar month/i);

    // Add internal note without altering status or wallet balance
    const withNote = referralService.reviewWithdrawal({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      withdrawalId: wd1.id,
      action: "add_note",
      reason: "Confirmed IBAN matches KYC profile",
    });
    expect(withNote.status).toBe("requested");
    expect(withNote.internalNotes?.length).toBe(1);

    // Process -> mark_uncertain -> retry blocked until reconciled
    referralService.reviewWithdrawal({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      withdrawalId: wd1.id,
      action: "process",
    });
    referralService.reviewWithdrawal({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      withdrawalId: wd1.id,
      action: "mark_uncertain",
      reason: "Gateway read timeout",
    });
    expect(() =>
      referralService.reviewWithdrawal({
        adminId: ADMIN_ID,
        adminEmail: ADMIN_EMAIL,
        withdrawalId: wd1.id,
        action: "retry",
      })
    ).toThrow(/uncertain/i);

    // Reconcile uncertain as failed -> then retry -> mark_paid requires payoutReference & proofEvidence
    referralService.reviewWithdrawal({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      withdrawalId: wd1.id,
      action: "reconcile_uncertain",
      reconcileOutcome: "failed",
      reason: "Verified bank batch never queued",
    });
    referralService.reviewWithdrawal({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      withdrawalId: wd1.id,
      action: "retry",
      reason: "Re-issuing wire batch",
    });

    expect(() =>
      referralService.reviewWithdrawal({
        adminId: ADMIN_ID,
        adminEmail: ADMIN_EMAIL,
        withdrawalId: wd1.id,
        action: "mark_paid",
        payoutReference: "WIRE-991",
      })
    ).toThrow(/proofEvidence/i);

    const paid = referralService.reviewWithdrawal({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      withdrawalId: wd1.id,
      action: "mark_paid",
      payoutReference: "WIRE-991",
      proofEvidence: "https://treasury.internal/receipts/wire-991",
    });
    expect(paid.status).toBe("paid");
    expect(paid.reservedCents).toBe(0);

    const wAfter = referralService.recomputeWalletFromLedger(partner.account.userId);
    expect(wAfter.availableCents).toBe(40000);
    expect(wAfter.reservedCents).toBe(0);
    expect(wAfter.totalWithdrawnCents).toBe(20000);
  });

  it("07. Payout Gateway honesty, HTTP routes, token hash redaction, & fine-grained RBAC 403 enforcement", async () => {
    const partner = await seedPartner({
      userId: "http_p1",
      email: "httpp1@example.com",
      fullName: "HTTP Partner",
      plan: "yearly",
      requestedCode: "HTTPP1",
    });
    const pm = referralService.savePayoutMethod({
      userId: partner.account.userId,
      methodType: "paypal",
      accountHolderName: "HTTP Partner",
      countryCode: "US",
      currency: "USD",
      details: { paypalEmail: "payouts@example.com" },
      isDefault: true,
    });
    expect(pm.protectedTokenHash).toBeDefined();

    // Verify gateway capability honesty reports manual_fallback or not_configured cleanly
    const caps = await payoutIntegrationService.getGatewayCapabilities();
    expect(caps.length).toBeGreaterThanOrEqual(3);
    expect(caps.every((c) => ["connected", "manual_fallback", "not_configured"].includes(c.integrationStatus))).toBe(true);

    // Seed an active withdrawal for HTTP RBAC tests
    referralService.applyAuthorizedAdjustment({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      userId: partner.account.userId,
      bucket: "available",
      direction: "credit",
      amountCents: 30000,
      reason: "Test seed credit",
    });
    const wd = await referralService.submitWithdrawalRequest({
      userId: partner.account.userId,
      amountCents: 15000,
      payoutMethodId: pm.id,
    });

    const srv = await startTestServer();
    try {
      // 1. Grant read-only view permissions across Page 03 & Page 04 (no mutations)
      const viewOnlyPerms: ReferralAdminPermission[] = [
        "referral.tracking.view",
        "referral.codes.view",
        "referral.commission_rules.view",
        "referral.commissions.view",
        "referral.wallets.view",
        "referral.withdrawals.view",
        "referral.payout_methods.view",
      ];
      referralService.setAdminPermissionsForUser(ADMIN_ID, viewOnlyPerms);

      // GET /payout-methods returns 200 and MUST NOT expose protectedTokenHash
      const pmRes = await fetch(`${srv.base}/api/admin/referrals/payout-methods`, {
        headers: { "x-user-id": ADMIN_ID, "x-user-email": ADMIN_EMAIL },
      });
      expect(pmRes.status).toBe(200);
      const pmJson = await pmRes.json();
      expect(JSON.stringify(pmJson)).not.toContain(pm.protectedTokenHash!);
      expect(pmJson.gatewayCapabilities.length).toBeGreaterThanOrEqual(3);

      // GET /wallets/:userId/reconcile blocked without referral.wallets.ledger.view -> 403
      const reconRes = await fetch(
        `${srv.base}/api/admin/referrals/wallets/${partner.account.userId}/reconcile`,
        { headers: { "x-user-id": ADMIN_ID, "x-user-email": ADMIN_EMAIL } }
      );
      expect(reconRes.status).toBe(403);

      // POST /rules PUT blocked without referral.commission_rules.manage -> 403
      const rulePutRes = await fetch(`${srv.base}/api/admin/referrals/rules`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": ADMIN_ID,
          "x-user-email": ADMIN_EMAIL,
        },
        body: JSON.stringify({ reason: "Bypass attempt", patch: { pendingHoldDays: 5 } }),
      });
      expect(rulePutRes.status).toBe(403);

      // POST /codes/:code/manage blocked without referral.codes.manage -> 403
      const codeManageRes = await fetch(`${srv.base}/api/admin/referrals/codes/HTTPP1/manage`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": ADMIN_ID,
          "x-user-email": ADMIN_EMAIL,
        },
        body: JSON.stringify({ action: "disable", reason: "Bypass" }),
      });
      expect(codeManageRes.status).toBe(403);

      // POST /withdrawals/:id/review (approve) blocked without referral.withdrawals.process -> 403
      const approveWdRes = await fetch(`${srv.base}/api/admin/referrals/withdrawals/${wd.id}/review`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": ADMIN_ID,
          "x-user-email": ADMIN_EMAIL,
        },
        body: JSON.stringify({ action: "approve", reason: "Bypass approve" }),
      });
      expect(approveWdRes.status).toBe(403);

      // POST /withdrawals/:id/review (reject) blocked without referral.withdrawals.reject -> 403
      const rejectWdRes = await fetch(`${srv.base}/api/admin/referrals/withdrawals/${wd.id}/review`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-id": ADMIN_ID,
          "x-user-email": ADMIN_EMAIL,
        },
        body: JSON.stringify({ action: "reject", reason: "Bypass reject" }),
      });
      expect(rejectWdRes.status).toBe(403);

      // POST /payout-methods/test-connectivity blocked without referral.payout_methods.manage -> 403
      const connBlockedRes = await fetch(
        `${srv.base}/api/admin/referrals/payout-methods/test-connectivity`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-user-id": ADMIN_ID,
            "x-user-email": ADMIN_EMAIL,
          },
          body: JSON.stringify({ providerKey: "paypal" }),
        }
      );
      expect(connBlockedRes.status).toBe(403);

      // Grant full platform admin permissions & test connectivity check succeeds
      referralService.setAdminPermissionsForUser(ADMIN_ID, null);
      const connOkRes = await fetch(
        `${srv.base}/api/admin/referrals/payout-methods/test-connectivity`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-user-id": ADMIN_ID,
            "x-user-email": ADMIN_EMAIL,
          },
          body: JSON.stringify({ providerKey: "paypal" }),
        }
      );
      expect(connOkRes.status).toBe(200);
      const connJson = await connOkRes.json();
      expect(connJson.checkedAt).toBeDefined();
      expect(Array.isArray(connJson.results)).toBe(true);

      // Denied attempts must be captured in immutable audit logs
      const deniedLogs = referralStorage
        .getAuditLogs(100)
        .filter((l) => l.action === "permission_denied" && l.result === "denied");
      expect(deniedLogs.length).toBeGreaterThanOrEqual(6);
    } finally {
      await srv.close();
    }
  });
});

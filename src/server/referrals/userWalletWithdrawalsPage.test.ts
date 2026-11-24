import http from "http";
import express from "express";
import { beforeEach, describe, expect, it } from "vitest";
import { referralRouter, adminReferralRouter } from "./referralRoutes";
import { referralService } from "./referralService";
import { referralStorage } from "./referralStorage";
import { PaidReferralPlanTier } from "./referralTypes";

const ADMIN_ID = "admin_ww_qa";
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

async function creditAvailableBalance(params: {
  partnerId: string;
  partnerCode: string;
  buyerId: string;
  buyerEmail: string;
  paymentId: string;
  grossAmountCents: number;
}) {
  referralService.setSubscriptionSnapshotForUser({
    userId: params.buyerId,
    email: params.buyerEmail,
    plan: "lifetime",
    status: "active",
  });
  await referralService.attributeReferral({
    referredUserId: params.buyerId,
    referredEmail: params.buyerEmail,
    referralCode: params.partnerCode,
    source: "link",
  });
  const pay = await referralService.processVerifiedPaymentEvent({
    userId: params.buyerId,
    paymentId: params.paymentId,
    planTier: "lifetime",
    grossAmountCents: params.grossAmountCents,
    webhookVerified: true,
  });
  for (const tx of pay.transactions) {
    referralService.holdCommission({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      transactionId: tx.id,
      reason: "QA verification prior to immediate release",
    });
    referralService.releaseHeldCommission({
      adminId: ADMIN_ID,
      adminEmail: ADMIN_EMAIL,
      transactionId: tx.id,
      reason: "QA immediate release to Available",
      releaseImmediately: true,
    });
  }
}

describe("User Panel Wallet & Withdrawals (/dashboard/referrals/wallet-withdrawals)", () => {
  beforeEach(() => {
    referralStorage.resetInMemoryForTests();
  });

  it("01. Access gating & suspended preservation: unapproved is gated; suspended retains read-only history & blocks writes", async () => {
    const srv = await startTestServer();
    try {
      // Pending user -> gated
      referralService.setSubscriptionSnapshotForUser({
        userId: "ww_pend_1",
        email: "wwpend@example.com",
        plan: "monthly",
        status: "active",
      });
      await referralService.submitApplication({
        userId: "ww_pend_1",
        email: "wwpend@example.com",
        requestedCode: "WWPEND1",
      });
      const pendHeaders = { "x-user-id": "ww_pend_1", "x-user-email": "wwpend@example.com" };
      const pendWallet = await (await fetch(`${srv.base}/api/referrals/wallet`, { headers: pendHeaders })).json();
      expect(pendWallet.approved).toBe(false);
      expect(pendWallet.statusState).toBe("pending");
      expect(pendWallet.wallet.availableCents).toBe(0);

      const pendPmCreate = await fetch(`${srv.base}/api/referrals/payout-methods`, {
        method: "POST",
        headers: { ...pendHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          methodType: "paypal",
          accountHolderName: "Pending User",
          details: { paypalEmail: "pend@example.com" },
        }),
      });
      expect(pendPmCreate.status).toBe(403);

      // Approved partner earns balance, creates payout method, gets suspended
      const acct = await seedPartner({
        userId: "ww_susp_1",
        email: "wwsusp@example.com",
        fullName: "Suspended Wallet Partner",
        plan: "lifetime",
        requestedCode: "WWSUSP1",
      });
      await creditAvailableBalance({
        partnerId: acct.userId,
        partnerCode: acct.activeCode!,
        buyerId: "ww_buyer_s1",
        buyerEmail: "buyers1@example.com",
        paymentId: "pay_ww_s1",
        grossAmountCents: 600000, // 5% L1 = $300.00 (30000 cents)
      });

      const suspHeaders = { "x-user-id": "ww_susp_1", "x-user-email": "wwsusp@example.com" };
      const pmCreateRes = await (
        await fetch(`${srv.base}/api/referrals/payout-methods`, {
          method: "POST",
          headers: { ...suspHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({
            methodType: "paypal",
            accountHolderName: "Suspended Partner",
            details: { paypalEmail: "payout@example.com" },
          }),
        })
      ).json();
      expect(pmCreateRes.success).toBe(true);

      referralService.suspendAccount({
        adminId: ADMIN_ID,
        adminEmail: ADMIN_EMAIL,
        userId: acct.userId,
        reason: "Compliance verification hold",
      });

      const suspWallet = await (await fetch(`${srv.base}/api/referrals/wallet`, { headers: suspHeaders })).json();
      expect(suspWallet.approved).toBe(false);
      expect(suspWallet.statusState).toBe("suspended");
      expect(suspWallet.account.suspensionReason).toBe("Compliance verification hold");
      expect(suspWallet.wallet.availableCents).toBe(18000);
      expect(suspWallet.ledger.length).toBeGreaterThan(0);

      // Suspended cannot submit withdrawal or create payout method
      const suspWRes = await fetch(`${srv.base}/api/referrals/withdrawals`, {
        method: "POST",
        headers: { ...suspHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: "150.00",
          payoutMethodId: pmCreateRes.payoutMethod.id,
        }),
      });
      expect(suspWRes.status).toBe(400);

      const suspPmRes = await fetch(`${srv.base}/api/referrals/payout-methods`, {
        method: "POST",
        headers: { ...suspHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          methodType: "paypal",
          accountHolderName: "Second Method",
          details: { paypalEmail: "other@example.com" },
        }),
      });
      expect(suspPmRes.status).toBe(403);
    } finally {
      await srv.close();
    }
  });

  it("02. Payout method security & lifecycle: strips protectedTokenHash, masks credentials, promotes default on delete, & guards active withdrawals", async () => {
    const srv = await startTestServer();
    try {
      const acct = await seedPartner({
        userId: "ww_pm_1",
        email: "wwpm@example.com",
        fullName: "PM Partner",
        plan: "lifetime",
        requestedCode: "WWPM01",
      });
      await creditAvailableBalance({
        partnerId: acct.userId,
        partnerCode: acct.activeCode!,
        buyerId: "ww_buyer_pm",
        buyerEmail: "buyerpm@example.com",
        paymentId: "pay_ww_pm",
        grossAmountCents: 600000, // $300 available
      });

      const headers = { "x-user-id": acct.userId, "x-user-email": "wwpm@example.com" };

      // Create bank method (becomes default automatically)
      const bankCreate = await (
        await fetch(`${srv.base}/api/referrals/payout-methods`, {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({
            methodType: "bank_transfer",
            accountHolderName: "PM Partner LLC",
            countryCode: "US",
            details: { bankName: "Mercury", accountNumber: "9876543210", routingCode: "021000021" },
          }),
        })
      ).json();
      expect(bankCreate.success).toBe(true);
      expect(bankCreate.payoutMethod.protectedTokenHash).toBeUndefined();
      expect(bankCreate.payoutMethod.isDefault).toBe(true);
      expect(JSON.stringify(bankCreate)).not.toContain("9876543210");
      expect(bankCreate.payoutMethod.maskedDetails).toContain("3210");

      // Create Wise second method
      const wiseCreate = await (
        await fetch(`${srv.base}/api/referrals/payout-methods`, {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({
            methodType: "wise",
            accountHolderName: "PM Partner Wise",
            countryCode: "GB",
            details: { wiseEmail: "finance.secret@acme.io" },
          }),
        })
      ).json();
      expect(wiseCreate.payoutMethod.protectedTokenHash).toBeUndefined();
      expect(wiseCreate.payoutMethod.isDefault).toBe(false);
      expect(JSON.stringify(wiseCreate)).not.toContain("finance.secret@acme.io");

      // List GET strips protectedTokenHash from all methods
      const listRes = await (await fetch(`${srv.base}/api/referrals/payout-methods`, { headers })).json();
      expect(listRes.payoutMethods).toHaveLength(2);
      listRes.payoutMethods.forEach((m: any) => expect(m.protectedTokenHash).toBeUndefined());

      // Submit withdrawal using bankCreate -> cannot delete or edit bankCreate while open
      const wRes = await (
        await fetch(`${srv.base}/api/referrals/withdrawals`, {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: "120.00",
            payoutMethodId: bankCreate.payoutMethod.id,
            idempotencyKey: "pm_guard_1",
          }),
        })
      ).json();
      expect(wRes.success).toBe(true);

      const delBlocked = await fetch(`${srv.base}/api/referrals/payout-methods/${bankCreate.payoutMethod.id}`, {
        method: "DELETE",
        headers,
      });
      expect(delBlocked.status).toBe(400);

      // Cancel withdrawal -> now deleting default bankCreate works and promotes wiseCreate to default
      const cancelRes = await fetch(`${srv.base}/api/referrals/withdrawals/${wRes.withdrawal.id}/cancel`, {
        method: "POST",
        headers,
      });
      expect(cancelRes.status).toBe(200);

      const delOk = await fetch(`${srv.base}/api/referrals/payout-methods/${bankCreate.payoutMethod.id}`, {
        method: "DELETE",
        headers,
      });
      expect(delOk.status).toBe(200);

      const afterDeleteList = await (await fetch(`${srv.base}/api/referrals/payout-methods`, { headers })).json();
      expect(afterDeleteList.payoutMethods).toHaveLength(1);
      expect(afterDeleteList.payoutMethods[0].id).toBe(wiseCreate.payoutMethod.id);
      expect(afterDeleteList.payoutMethods[0].isDefault).toBe(true);
    } finally {
      await srv.close();
    }
  });

  it("03. Withdrawal lifecycle, bounds, monthly quota, idempotency, detail inspection, cancel release, & cross-user IDOR", async () => {
    const srv = await startTestServer();
    try {
      const partnerA = await seedPartner({
        userId: "ww_life_a",
        email: "lifea@example.com",
        fullName: "Life A",
        plan: "lifetime",
        requestedCode: "WWLIFEA",
      });
      const partnerB = await seedPartner({
        userId: "ww_life_b",
        email: "lifeb@example.com",
        fullName: "Life B",
        plan: "monthly",
        requestedCode: "WWLIFEB",
      });

      await creditAvailableBalance({
        partnerId: partnerA.userId,
        partnerCode: partnerA.activeCode!,
        buyerId: "ww_buyer_life",
        buyerEmail: "buyerlife@example.com",
        paymentId: "pay_ww_life",
        grossAmountCents: 1000000, // 5% L1 = $500.00 (50000 cents)
      });

      const headersA = { "x-user-id": partnerA.userId, "x-user-email": "lifea@example.com" };
      const headersB = { "x-user-id": partnerB.userId, "x-user-email": "lifeb@example.com" };

      const pmA = await (
        await fetch(`${srv.base}/api/referrals/payout-methods`, {
          method: "POST",
          headers: { ...headersA, "Content-Type": "application/json" },
          body: JSON.stringify({
            methodType: "paypal",
            accountHolderName: "Life A",
            details: { paypalEmail: "lifea.payout@example.com" },
          }),
        })
      ).json();

      // Reject below $100 or above $500
      const belowMin = await fetch(`${srv.base}/api/referrals/withdrawals`, {
        method: "POST",
        headers: { ...headersA, "Content-Type": "application/json" },
        body: JSON.stringify({ amount: "99.99", payoutMethodId: pmA.payoutMethod.id }),
      });
      expect(belowMin.status).toBe(400);

      const aboveMax = await fetch(`${srv.base}/api/referrals/withdrawals`, {
        method: "POST",
        headers: { ...headersA, "Content-Type": "application/json" },
        body: JSON.stringify({ amount: "500.01", payoutMethodId: pmA.payoutMethod.id }),
      });
      expect(aboveMax.status).toBe(400);

      // Idempotent withdrawal submission ($250.00)
      const idemKey = "idem_life_250";
      const sub1 = await (
        await fetch(`${srv.base}/api/referrals/withdrawals`, {
          method: "POST",
          headers: { ...headersA, "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: "250.00",
            payoutMethodId: pmA.payoutMethod.id,
            userNotes: "October invoice batch",
            idempotencyKey: idemKey,
          }),
        })
      ).json();
      expect(sub1.success).toBe(true);
      const wId = sub1.withdrawal.id;

      // Re-sending same idempotencyKey returns the exact same withdrawal without duplicate reservation
      const sub2 = await (
        await fetch(`${srv.base}/api/referrals/withdrawals`, {
          method: "POST",
          headers: { ...headersA, "Content-Type": "application/json" },
          body: JSON.stringify({
            amount: "250.00",
            payoutMethodId: pmA.payoutMethod.id,
            idempotencyKey: idemKey,
          }),
        })
      ).json();
      expect(sub2.withdrawal.id).toBe(wId);

      // Wallet now shows $50.00 available ($300.00 - $250.00), $250.00 reserved, monthlyQuota used=1 remaining=0
      const walAfter = await (await fetch(`${srv.base}/api/referrals/wallet`, { headers: headersA })).json();
      expect(walAfter.wallet.availableCents).toBe(5000);
      expect(walAfter.wallet.reservedCents).toBe(25000);
      expect(walAfter.monthlyQuota.used).toBe(1);
      expect(walAfter.monthlyQuota.remaining).toBe(0);

      // Second request in same calendar month blocked cleanly
      const secondInMonth = await fetch(`${srv.base}/api/referrals/withdrawals`, {
        method: "POST",
        headers: { ...headersA, "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: "100.00",
          payoutMethodId: pmA.payoutMethod.id,
          idempotencyKey: "second_in_month",
        }),
      });
      expect(secondInMonth.status).toBe(400);

      // Admin adds internal note -> user detail endpoint must redact internalNotes and [Internal Note] timeline items
      referralService.reviewWithdrawal({
        adminId: ADMIN_ID,
        adminEmail: ADMIN_EMAIL,
        withdrawalId: wId,
        action: "add_note",
        reason: "SECRET_INTERNAL_COMPLIANCE_COMMENT",
      });

      const detailA = await (await fetch(`${srv.base}/api/referrals/withdrawals/${wId}`, { headers: headersA })).json();
      expect(detailA.success).toBe(true);
      expect(detailA.withdrawal.internalNotes).toBeUndefined();
      expect(JSON.stringify(detailA)).not.toContain("SECRET_INTERNAL_COMPLIANCE_COMMENT");
      expect(detailA.payoutMethod.protectedTokenHash).toBeUndefined();
      expect(detailA.ledgerEntries.length).toBeGreaterThanOrEqual(1);

      // Cross-user IDOR checks -> strict 404
      expect((await fetch(`${srv.base}/api/referrals/withdrawals/${wId}`, { headers: headersB })).status).toBe(404);
      expect(
        (
          await fetch(`${srv.base}/api/referrals/withdrawals/${wId}/cancel`, {
            method: "POST",
            headers: headersB,
          })
        ).status
      ).toBe(404);
      expect(
        (
          await fetch(`${srv.base}/api/referrals/payout-methods/${pmA.payoutMethod.id}`, {
            method: "DELETE",
            headers: headersB,
          })
        ).status
      ).toBe(404);

      // Partner A cancels withdrawal -> reserved returns to Available & monthly quota re-opens
      const cancelA = await (
        await fetch(`${srv.base}/api/referrals/withdrawals/${wId}/cancel`, {
          method: "POST",
          headers: headersA,
        })
      ).json();
      expect(cancelA.withdrawal.status).toBe("cancelled");

      const walFinal = await (await fetch(`${srv.base}/api/referrals/wallet`, { headers: headersA })).json();
      expect(walFinal.wallet.availableCents).toBe(30000);
      expect(walFinal.wallet.reservedCents).toBe(0);
      expect(walFinal.monthlyQuota.used).toBe(0);
      expect(walFinal.monthlyQuota.remaining).toBe(1);
    } finally {
      await srv.close();
    }
  });

  it("Test 04: Country-specific payout methods filter by registered country and mask local wallet/bank credentials", async () => {
    const { detectCountryCodeFromBusiness, getPayoutMethodsForCountry } = await import(
      "../../lib/countryPayoutMethods"
    );

    expect(detectCountryCodeFromBusiness({ address: "Gulberg III, Lahore, Pakistan", currency: "PKR" })).toBe("PK");
    expect(detectCountryCodeFromBusiness({ city: "Mumbai", country: "India", currency: "INR" })).toBe("IN");
    expect(detectCountryCodeFromBusiness({ address: "Marina, Dubai, UAE", currency: "AED" })).toBe("AE");

    const pkOptions = getPayoutMethodsForCountry("PK").map((m) => m.methodType);
    expect(pkOptions).toContain("jazzcash");
    expect(pkOptions).toContain("easypaisa");
    expect(pkOptions).toContain("sadapay");
    expect(pkOptions).toContain("nayapay");
    expect(pkOptions).toContain("raast_bank");
    expect(pkOptions).toContain("wise");
    expect(pkOptions).not.toContain("paypal");

    const srv = await startTestServer();
    try {
      const pkPartner = await seedPartner({
        userId: "ww_pk_partner",
        email: "pkpartner@example.com",
        fullName: "Bilal Ahmed",
        plan: "monthly",
        requestedCode: "WWPK01",
      });
      const pkHeaders = {
        "x-user-id": pkPartner.userId,
        "x-user-email": "pkpartner@example.com",
        "Content-Type": "application/json",
      };

      const walletPk = await (
        await fetch(`${srv.base}/api/referrals/wallet?countryCode=PK`, { headers: pkHeaders })
      ).json();
      expect(walletPk.success).toBe(true);
      expect(walletPk.registeredCountryCode).toBe("PK");
      expect(walletPk.registeredCountryName).toBe("Pakistan");
      expect(walletPk.supportedPayoutMethods.map((m: any) => m.methodType)).toEqual(
        expect.arrayContaining(["jazzcash", "easypaisa", "sadapay", "nayapay", "raast_bank", "wise"])
      );
      expect(walletPk.supportedPayoutMethods.map((m: any) => m.methodType)).not.toContain("paypal");

      // Invalid JazzCash mobile (<10 digits) returns 400
      const invalidJc = await fetch(`${srv.base}/api/referrals/payout-methods`, {
        method: "POST",
        headers: pkHeaders,
        body: JSON.stringify({
          methodType: "jazzcash",
          accountHolderName: "Bilal Ahmed",
          countryCode: "PK",
          details: { mobileNumber: "0300" },
        }),
      });
      expect(invalidJc.status).toBe(400);

      // Valid JazzCash saves & masks mobileNumber, strips protectedTokenHash
      const jcRes = await fetch(`${srv.base}/api/referrals/payout-methods`, {
        method: "POST",
        headers: pkHeaders,
        body: JSON.stringify({
          methodType: "jazzcash",
          accountHolderName: "Bilal Ahmed",
          countryCode: "PK",
          currency: "PKR",
          details: { mobileNumber: "03001234567", cnicLast4: "9876" },
        }),
      });
      expect(jcRes.status).toBe(200);
      const jcJson = await jcRes.json();
      expect(jcJson.payoutMethod.methodType).toBe("jazzcash");
      expect(jcJson.payoutMethod.countryCode).toBe("PK");
      expect(jcJson.payoutMethod.protectedTokenHash).toBeUndefined();
      expect(JSON.stringify(jcJson)).not.toContain("03001234567");
      expect(jcJson.payoutMethod.detailsSummary.mobileNumber).toContain("4567");
      expect(jcJson.payoutMethod.maskedDetails).toContain("4567");

      // Valid Raast / Pakistani Bank Account
      const raastRes = await fetch(`${srv.base}/api/referrals/payout-methods`, {
        method: "POST",
        headers: pkHeaders,
        body: JSON.stringify({
          methodType: "raast_bank",
          accountHolderName: "Bilal Ahmed",
          countryCode: "PK",
          currency: "PKR",
          details: {
            bankName: "Meezan Bank",
            iban: "PK36MEZN0002810104567890",
            raastId: "03001234567",
          },
        }),
      });
      expect(raastRes.status).toBe(200);
      const raastJson = await raastRes.json();
      expect(raastJson.payoutMethod.detailsSummary.bankName).toBe("Meezan Bank");
      expect(raastJson.payoutMethod.maskedDetails).toContain("Meezan Bank");
      expect(JSON.stringify(raastJson)).not.toContain("PK36MEZN0002810104567890");

      // India UPI payout method validation & masking
      const upiRes = await fetch(`${srv.base}/api/referrals/payout-methods`, {
        method: "POST",
        headers: pkHeaders,
        body: JSON.stringify({
          methodType: "upi",
          accountHolderName: "Aarav Sharma",
          countryCode: "IN",
          currency: "INR",
          details: { upiId: "aarav.sharma@okicici" },
        }),
      });
      expect(upiRes.status).toBe(200);
      const upiJson = await upiRes.json();
      expect(upiJson.payoutMethod.methodType).toBe("upi");
      expect(JSON.stringify(upiJson)).not.toContain("aarav.sharma@okicici");
      expect(upiJson.payoutMethod.detailsSummary.upiId).toContain("@okicici");
      expect(upiJson.payoutMethod.maskedDetails).toContain("@okicici");
    } finally {
      await srv.close();
    }
  });
});


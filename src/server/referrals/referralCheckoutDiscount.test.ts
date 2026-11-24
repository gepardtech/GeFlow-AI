import fs from "fs";
import os from "os";
import path from "path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { referralService } from "./referralService";
import { referralStorage } from "./referralStorage";
import {
  createCheckoutOrder,
  resolveAuthoritativePlanQuote,
  setCheckoutStoreDirForTests,
  setPayPalGatewayAdapterForTests,
} from "../subscriptions/checkoutVerificationService";

const TMP_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "geflow-ref-discount-"));

async function seedPartner(userId: string, email: string, plan: "monthly" | "yearly" | "lifetime", code: string) {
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
  const { account } = await referralService.reviewApplication({
    adminId: "admin_ref_test",
    adminEmail: "gepardwebs@gmail.com",
    applicationId: application.id,
    action: "approve",
    reason: "QA approval",
  });
  return account!;
}

describe("Referral Checkout Discount & Partner Eligibility Regression", () => {
  beforeEach(() => {
    referralStorage.resetInMemoryForTests();
    setCheckoutStoreDirForTests(TMP_DIR);
    setPayPalGatewayAdapterForTests({
      createOrder: async ({ customId }) => ({
        orderId: `PAYPAL_REF_${customId.slice(0, 12)}_${Date.now()}`,
      }),
      captureOrder: async (orderId) => ({
        orderId,
        status: "COMPLETED",
        captureId: `CAP_${orderId}`,
        amountCents: 0,
        currency: "USD",
      }),
      verifyWebhookSignature: async () => true,
    });
  });

  afterAll(() => {
    setPayPalGatewayAdapterForTests(null);
    setCheckoutStoreDirForTests(null);
    fs.rmSync(TMP_DIR, { recursive: true, force: true });
  });

  it("applies exact configured Monthly (10%), Yearly (20%), and Lifetime (30%) referral discounts on quotes & PayPal orders", async () => {
    await seedPartner("partner_life_1", "partner1@example.com", "lifetime", "LIFEWIN");

    // Monthly (10% off resolved subtotal)
    const monthlyQuote = await resolveAuthoritativePlanQuote({
      plan: "premium",
      cycle: "monthly",
      userId: "new_buyer_m",
      referralCode: "LIFEWIN",
    });
    expect(monthlyQuote.discountSource).toBe("referral");
    expect(monthlyQuote.referralCode).toBe("LIFEWIN");
    expect(monthlyQuote.discountCents).toBe(Math.round((monthlyQuote.subtotalCents * 1000) / 10000));
    expect(monthlyQuote.expectedAmountCents).toBe(
      monthlyQuote.subtotalCents - monthlyQuote.discountCents + monthlyQuote.taxCents
    );

    // Yearly (20% off resolved subtotal)
    const yearlyQuote = await resolveAuthoritativePlanQuote({
      plan: "premium",
      cycle: "yearly",
      userId: "new_buyer_y",
      referralCode: "LIFEWIN",
    });
    expect(yearlyQuote.discountSource).toBe("referral");
    expect(yearlyQuote.discountCents).toBe(Math.round((yearlyQuote.subtotalCents * 2000) / 10000));
    expect(yearlyQuote.expectedAmountCents).toBe(
      yearlyQuote.subtotalCents - yearlyQuote.discountCents + yearlyQuote.taxCents
    );

    // Lifetime (30% off resolved subtotal)
    const lifetimeQuote = await resolveAuthoritativePlanQuote({
      plan: "premium",
      cycle: "lifetime",
      userId: "new_buyer_l",
      referralCode: "LIFEWIN",
    });
    expect(lifetimeQuote.discountSource).toBe("referral");
    expect(lifetimeQuote.discountCents).toBe(Math.round((lifetimeQuote.subtotalCents * 3000) / 10000));
    expect(lifetimeQuote.expectedAmountCents).toBe(
      lifetimeQuote.subtotalCents - lifetimeQuote.discountCents + lifetimeQuote.taxCents
    );

    // Authoritative checkout order creation uses server-computed discounted price
    const { orderId, quote } = await createCheckoutOrder({
      userId: "new_buyer_l",
      email: "newbuyer_l@example.com",
      fullName: "New Buyer",
      plan: "premium",
      cycle: "lifetime",
      referralCode: "LIFEWIN",
    });
    expect(orderId).toBeTruthy();
    expect(quote.discountCents).toBe(lifetimeQuote.discountCents);
    expect(quote.expectedAmountCents).toBe(lifetimeQuote.expectedAmountCents);
    expect(quote.referralCode).toBe("LIFEWIN");
  });

  it("auto-applies referral discount from user attribution even when referralCode is omitted at checkout", async () => {
    await seedPartner("partner_attr_1", "pattr@example.com", "yearly", "YEARPRO");
    await referralService.attributeReferral({
      referredUserId: "buyer_attr_only",
      referredEmail: "buyerattr@example.com",
      referralCode: "YEARPRO",
      source: "signup_code",
    });

    const quote = await resolveAuthoritativePlanQuote({
      plan: "standard",
      cycle: "yearly",
      userId: "buyer_attr_only",
    });
    expect(quote.discountSource).toBe("referral");
    expect(quote.referralCode).toBe("YEARPRO");
    expect(quote.discountCents).toBe(Math.round((quote.subtotalCents * 2000) / 10000));
  });

  it("rejects free plan referral discount, self-referral, and stacking with promo coupon", async () => {
    await seedPartner("partner_rules_1", "prules@example.com", "monthly", "RULEPRO");

    const freePrev = await referralService.previewReferralDiscount({
      referralCode: "RULEPRO",
      referredUserId: "buyer_free_check",
      plan: "free",
      subtotalCents: 0,
    });
    expect(freePrev.valid).toBe(false);
    expect(freePrev.discountCents).toBe(0);

    const selfPrev = await referralService.previewReferralDiscount({
      referralCode: "RULEPRO",
      referredUserId: "partner_rules_1",
      plan: "standard",
      cycle: "yearly",
      subtotalCents: 1499,
    });
    expect(selfPrev.valid).toBe(false);
    expect(selfPrev.reason).toMatch(/self-referral/i);

    const stackPrev = await referralService.previewReferralDiscount({
      referralCode: "RULEPRO",
      referredUserId: "buyer_stack",
      plan: "premium",
      cycle: "lifetime",
      subtotalCents: 9999,
      existingCouponCode: "WELCOME20",
    });
    expect(stackPrev.valid).toBe(false);
    expect(stackPrev.stackingBlocked).toBe(true);
  });

  it("reconciles approved partner accounts cleanly even if code record was missing", async () => {
    const acct = await seedPartner("partner_reconcile", "prec@example.com", "lifetime", "HEALCODE");
    expect(acct.activeCode).toBe("HEALCODE");

    // Simulate missing code map entry while active account holds code
    const rawStore = (referralStorage as any).data;
    delete rawStore.codes["HEALCODE"];

    const validation = await referralService.validateReferralCode("HEALCODE");
    expect(validation.valid).toBe(true);
    expect(validation.referrer?.userId).toBe("partner_reconcile");
  });
});

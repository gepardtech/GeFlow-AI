import { useState, useEffect, useMemo } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import Layout from "@/components/Layout";
import { Check, Minus, Tag, Crown, Flame, Clock, Sparkles, ArrowRight, ShieldCheck, Zap } from "lucide-react";
import { useMoney } from "@/lib/currency";
import { usePricingPlans } from "@/hooks/usePricingPlans";
import { getPendingCoupon } from "@/lib/couponHelper";
import {
  captureAndValidateReferralCode,
  getStoredReferralCode,
  hasValidatedReferralCode,
} from "@/lib/onboardingRedirect";
import { supabase } from "@/integrations/supabase/client";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { LazyHydrate } from "@/components/common/LazyHydrate";

const freeFeatures = ["50 items limit", "Basic POS", "Single user", "Real-time Profit"];
const standardFeatures = ["1000 items limit", "Full POS & Returns", "Multi-user support", "Financial summaries", "Supplier Portal"];
const premiumFeatures = ["Unlimited items", "Everything in Standard", "Batch & expiry tracking", "Advanced analytics", "Multi-branch support", "Priority support"];

const freeLifetime = ["100 items limit", "Basic POS", "Basic Reports"];
const standardLifetime = ["1000 items limit", "Lifetime support", "Full POS Features"];
const premiumLifetime = ["Unlimited everything", "AI Insights Lifetime", "Enterprise Control"];

const faqs = [
  { q: "Can I upgrade my plan later?", a: "Yes — you can upgrade or downgrade anytime from your account dashboard. Changes apply instantly with prorated billing." },
  { q: "What happens if I exceed the item limit?", a: "You'll be notified before reaching your limit. You can upgrade your plan or archive old items to stay within limits." },
  { q: "Is my data secure?", a: "Absolutely. All data is encrypted in transit and at rest, with daily automated backups and enterprise-grade security." },
  { q: "Do you offer a refund for lifetime plans?", a: "Yes — we offer a 14-day money-back guarantee on all lifetime plans, no questions asked." },
  { q: "Is there any hidden cost?", a: "No hidden fees. The price you see is the price you pay. Taxes may apply based on your location." },
  { q: "Does POS work offline?", a: "Yes, our POS continues to function offline and syncs automatically when your connection is restored." },
];

const Cell = ({ value }: { value: string | boolean }) => {
  if (value === true) return <Check className="h-4 w-4 text-primary mx-auto" />;
  if (value === false) return <Minus className="h-4 w-4 text-muted-foreground mx-auto" />;
  return <span className="text-sm font-semibold text-muted-foreground">{value}</span>;
};

const Pricing = () => {
  const [searchParams] = useSearchParams();
  const { price } = useMoney({ scope: "platform" });
  const { priceOf, featuresOf, byKey, badgeOf, isPopular, badgePositionOf, nameOf, taglineOf, ctaTextOf } = usePricingPlans();
  const [billingPeriod, setBillingPeriod] = useState<"monthly" | "yearly" | "lifetime">("monthly");
  const [lifetimeLimits, setLifetimeLimits] = useState<{ standard: number; premium: number }>({ standard: 25, premium: 25 });
  const [lifetimeCounts, setLifetimeCounts] = useState<{ standard: number; premium: number }>({ standard: 0, premium: 0 });
  const [planLimits, setPlanLimits] = useState<Record<string, Record<string, { value: number | null; isLocked: boolean }>>>({});
  const [countdown, setCountdown] = useState({ days: 2, hours: 14, minutes: 36, seconds: 45 });
  const [validatedReferralCode, setValidatedReferralCode] = useState<string>(() =>
    hasValidatedReferralCode() ? getStoredReferralCode() : ""
  );

  useEffect(() => {
    const timer = setInterval(() => {
      setCountdown((prev) => {
        if (prev.seconds > 0) return { ...prev, seconds: prev.seconds - 1 };
        if (prev.minutes > 0) return { ...prev, minutes: prev.minutes - 1, seconds: 59 };
        if (prev.hours > 0) return { ...prev, hours: prev.hours - 1, minutes: 59, seconds: 59 };
        if (prev.days > 0) return { days: prev.days - 1, hours: 23, minutes: 59, seconds: 59 };
        return { days: 2, hours: 23, minutes: 59, seconds: 59 };
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    fetch("/api/admin/pricing-plans")
      .then((r) => r.json())
      .then((d) => {
        if (d?.lifetime_plan_limits) {
          setLifetimeLimits({
            standard: d.lifetime_plan_limits.standard ?? 25,
            premium: d.lifetime_plan_limits.premium ?? 25,
          });
        }
        if (d?.lifetime_offer_counts) {
          setLifetimeCounts({
            standard: d.lifetime_offer_counts.standard ?? 0,
            premium: d.lifetime_offer_counts.premium ?? 0,
          });
        }
      })
      .catch(() => {});

    // Sync comparison table live with Admin Plan Limits & Feature Controls
    const loadLimits = async () => {
      try {
        const res = await fetch("/api/admin/plan-limits");
        const json = await res.json();
        if (json.success && Array.isArray(json.limits)) {
          const map: Record<string, Record<string, { value: number | null; isLocked: boolean }>> = {};
          json.limits.forEach((r: any) => {
            const p = (r.plan_key || "").toLowerCase();
            const resKey = (r.resource_key || "").toLowerCase();
            if (!map[p]) map[p] = {};
            map[p][resKey] = {
              value: r.limit_value !== undefined ? r.limit_value : null,
              isLocked: Boolean(r.is_locked),
            };
          });
          setPlanLimits(map);
        }
      } catch (err) {
        console.warn("Notice loading plan limits:", err);
      }
    };
    loadLimits();

    const channelId = `pricing_table_limits_${Math.random().toString(36).slice(2, 9)}`;
    const ch = supabase
      .channel(channelId)
      .on("postgres_changes", { event: "*", schema: "public", table: "plan_limits" }, () => {
        loadLimits();
      })
      .subscribe();

    const onLimitsRefresh = () => loadLimits();
    window.addEventListener("panel:refresh", onLimitsRefresh);
    window.addEventListener("geflow:pricing-updated", onLimitsRefresh);

    return () => {
      supabase.removeChannel(ch);
      window.removeEventListener("panel:refresh", onLimitsRefresh);
      window.removeEventListener("geflow:pricing-updated", onLimitsRefresh);
    };
  }, []);

  const dynamicCompareRows = useMemo(() => {
    const getVal = (plan: string, key: string, fallback: string | boolean, unit?: string, altKey?: string) => {
      const entry = planLimits[plan]?.[key] ?? (altKey ? planLimits[plan]?.[altKey] : undefined);
      if (!entry) return fallback;
      if (entry.isLocked) return false;
      if (entry.value === null) return "Unlimited";
      if (entry.value === 0) return false;
      if (unit) {
        const label = entry.value === 1 && unit.endsWith("s") ? unit.slice(0, -1) : unit;
        return `${entry.value.toLocaleString()} ${label}`;
      }
      return `${entry.value.toLocaleString()}`;
    };

    return [
      {
        feature: "Inventory / Products Limit",
        free: getVal("free", "products", "50 items", "items"),
        standard: getVal("standard", "products", "1,000 items", "items"),
        premium: getVal("premium", "products", "Unlimited", "items"),
      },
      {
        feature: "Branches & Outlets Limit",
        free: getVal("free", "branches", "1 Outlet", "Outlets"),
        standard: getVal("standard", "branches", "3 Outlets", "Outlets"),
        premium: getVal("premium", "branches", "Unlimited", "Outlets"),
      },
      {
        feature: "Business Categories Limit",
        free: getVal("free", "categories", "1 Category", "Categories", "business_categories"),
        standard: getVal("standard", "categories", "1 Category", "Categories", "business_categories"),
        premium: getVal("premium", "categories", "Unlimited", "Categories", "business_categories"),
      },
      {
        feature: "Team Members / Staff Accounts",
        free: getVal("free", "team_members", "1 Member", "Members"),
        standard: getVal("standard", "team_members", "3 Members", "Members"),
        premium: getVal("premium", "team_members", "Unlimited", "Members"),
      },
      {
        feature: "Low Stock Alert Tracking",
        free: getVal("free", "low_stock", "5 items", "items"),
        standard: getVal("standard", "low_stock", "25 items", "items"),
        premium: getVal("premium", "low_stock", "Unlimited", "items"),
      },
      {
        feature: "Out of Stock Ledger Tracking",
        free: getVal("free", "out_of_stock", "5 items", "items"),
        standard: getVal("standard", "out_of_stock", "25 items", "items"),
        premium: getVal("premium", "out_of_stock", "Unlimited", "items"),
      },
      {
        feature: "Sales Reports History",
        free: getVal("free", "reports_days", "7 Days", "Days"),
        standard: getVal("standard", "reports_days", "30 Days", "Days"),
        premium: getVal("premium", "reports_days", "Unlimited Analytics", "Days"),
      },
      {
        feature: "AI Assistant Requests / Month",
        free: getVal("free", "ai_requests", "20 req/mo", "req/mo"),
        standard: getVal("standard", "ai_requests", "200 req/mo", "req/mo"),
        premium: getVal("premium", "ai_requests", "Unlimited AI", "req/mo"),
      },
      { feature: "POS Terminal & Offline Mode", free: "Basic POS", standard: "Full POS + Returns", premium: "Full POS + Multi-Terminal" },
      { feature: "Multi-user Access & Roles", free: false, standard: true, premium: true },
      { feature: "Supplier & Purchase Orders", free: false, standard: true, premium: true },
      { feature: "Real-time Profit Insights", free: true, standard: true, premium: true },
      { feature: "Batch & Expiry Date Tracking", free: false, standard: false, premium: true },
      { feature: "Barcode & Thermal Receipts", free: "Basic", standard: true, premium: true },
      { feature: "Support SLA", free: "Email", standard: "Priority Support", premium: "24/7 VIP Dedicated" },
    ];
  }, [planLimits]);

  const urlRef = (searchParams.get("ref") || searchParams.get("referral") || "").trim().toUpperCase();

  useEffect(() => {
    let active = true;
    if (!urlRef) {
      if (hasValidatedReferralCode()) {
        setValidatedReferralCode(getStoredReferralCode());
      }
      return;
    }
    captureAndValidateReferralCode(urlRef, "/pricing")
      .then((res) => {
        if (!active) return;
        if (res.valid && res.code) {
          setValidatedReferralCode(getStoredReferralCode() || res.code);
        } else {
          // Fall back cleanly to any already-locked valid attribution or normal pricing page
          setValidatedReferralCode(hasValidatedReferralCode() ? getStoredReferralCode() : "");
        }
      })
      .catch(() => {
        if (!active) return;
        setValidatedReferralCode(hasValidatedReferralCode() ? getStoredReferralCode() : "");
      });
    return () => {
      active = false;
    };
  }, [urlRef]);

  const urlCoupon = searchParams.get("coupon") || searchParams.get("code") || searchParams.get("promo");
  const activePromoCode = (urlCoupon || getPendingCoupon() || "").trim().toUpperCase();

  const getCheckoutUrl = (plan: string, period: string) => {
    let url = `/checkout?plan=${encodeURIComponent(plan)}&period=${encodeURIComponent(period)}`;
    if (activePromoCode) {
      url += `&coupon=${encodeURIComponent(activePromoCode)}`;
    }
    if (validatedReferralCode) {
      url += `&ref=${encodeURIComponent(validatedReferralCode)}`;
    }
    return url;
  };

  const getFreeSignupUrl = () => {
    let url = "/signup?from=pricing";
    if (validatedReferralCode) {
      url += `&ref=${encodeURIComponent(validatedReferralCode)}`;
    }
    return url;
  };

  return (
    <Layout>
      {/* Header */}
      <section className="pt-20 pb-10">
        <div className="container mx-auto px-4 text-center">
          {activePromoCode && (
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-primary/10 border border-primary/20 text-primary text-xs font-bold mb-4 animate-in fade-in">
              <Tag className="w-3.5 h-3.5" />
              <span>Promo Code {activePromoCode} Active — Discount applied at checkout</span>
            </div>
          )}
          {!activePromoCode && validatedReferralCode && (
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-xs font-bold mb-4 animate-in fade-in">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Partner Referral {validatedReferralCode} Active — Select a plan to claim your discount at checkout</span>
            </div>
          )}
          <h1 className="text-3xl sm:text-4xl md:text-5xl font-bold mb-4 leading-tight">
            Simple, Fair Pricing for <span className="text-gradient">Every Shop</span>
          </h1>
          <p className="text-muted-foreground text-sm sm:text-base max-w-xl mx-auto mb-8">
            Start free with basic counter checkout and live stock. Upgrade only when your product catalog grows, or own it forever with lifetime access.
          </p>

          <div className="inline-flex items-center bg-card border border-border rounded-full p-1 gap-1 justify-center shadow-xs">
            <button
              onClick={() => setBillingPeriod("monthly")}
              className={`px-6 py-2 rounded-full text-sm font-semibold transition-all cursor-pointer ${
                billingPeriod === "monthly" ? "bg-foreground text-background shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
            >Monthly</button>
            <button
              onClick={() => setBillingPeriod("yearly")}
              className={`px-6 py-2 rounded-full text-sm font-semibold transition-all cursor-pointer ${
                billingPeriod === "yearly" ? "bg-foreground text-background shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
            >Yearly (Save up to 40%)</button>
          </div>
        </div>
      </section>

      {/* Subscription Plans */}
      <section className="pb-20">
        <div className="container mx-auto px-4">
          <div className="grid md:grid-cols-3 gap-6 max-w-5xl mx-auto">
            {/* Free */}
            {(() => {
              const badge = badgeOf("free", billingPeriod) || "Forever Free";
              const pos = badgePositionOf("free");
              const pop = isPopular("free", billingPeriod);
              return (
                <div className={`premium-card card-glow-sky p-7 flex flex-col animate-enter stagger-1 ${pop ? "ring-2 ring-sky-500 shadow-2xl shadow-sky-500/20" : ""}`}>
                  {badge && pos === "top" ? (
                    <span className={`inline-block text-xs font-bold px-3 py-1 rounded-full self-start mb-4 tracking-wider ${pop ? "bg-sky-500 text-white" : "text-sky-600 dark:text-sky-400 bg-sky-500/10"}`}>
                      {badge}
                    </span>
                  ) : <div className="h-7 mb-4" />}
                  <h3 className="text-xl font-bold mb-1">{nameOf("free", "Free")}</h3>
                  <p className="text-sm text-muted-foreground mb-5">{taglineOf("free", "Always free for small stores.")}</p>
                  <div className="flex items-baseline gap-1 mb-6">
                    <p className="text-4xl font-bold">{price(priceOf("free", billingPeriod, 0))}</p>
                    <span className="text-sm text-muted-foreground">/{billingPeriod === "monthly" ? "mo" : "yr"}</span>
                  </div>
                  <ul className="space-y-3 mb-8 flex-1">
                    {featuresOf("free", freeFeatures).map((f) => (
                      <li key={f} className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Check className="h-4 w-4 text-primary flex-shrink-0" /> {f}
                      </li>
                    ))}
                  </ul>
                  {badge && pos === "bottom" && (
                    <span className="inline-block text-xs font-bold text-primary bg-primary/10 px-3 py-1 rounded-full text-center mb-3 tracking-wider">
                      {badge}
                    </span>
                  )}
                  <div className="flex justify-center mb-3">
                    <span className="inline-block text-[11px] font-bold text-sky-600 dark:text-sky-400 bg-sky-500/10 border border-sky-500/20 px-3 py-1 rounded-full tracking-wider">
                      No Card Needed
                    </span>
                  </div>
                  <Button className="cta-btn w-full rounded-full" asChild>
                    <Link to={getFreeSignupUrl()}>{ctaTextOf("free", "GET STARTED")}</Link>
                  </Button>
                </div>
              );
            })()}

            {/* Standard */}
            {(() => {
              const badge = badgeOf("standard", billingPeriod);
              const pos = badgePositionOf("standard");
              const pop = isPopular("standard", billingPeriod);
              const displayBadge = badge;
              return (
                <div className={`premium-card card-glow-indigo p-7 flex flex-col relative animate-enter stagger-2 ${pop ? "ring-2 ring-sky-500 shadow-2xl shadow-sky-500/20" : ""}`}>
                  {displayBadge && pos === "top" ? (
                    <span className={`inline-block text-xs font-bold px-3 py-1 rounded-full self-start mb-4 tracking-wider ${pop ? "bg-sky-500 text-white" : "text-sky-600 dark:text-sky-400 bg-sky-500/10"}`}>
                      {displayBadge}
                    </span>
                  ) : <div className="h-7 mb-4" />}
                  <h3 className="text-xl font-bold mb-1">{nameOf("standard", "Standard")}</h3>
                  <p className="text-sm text-muted-foreground mb-5">{taglineOf("standard", "Ideal for growing retailers.")}</p>
                  <div className="flex items-baseline gap-1 mb-6">
                    <p className="text-4xl font-bold">{price(priceOf("standard", billingPeriod, billingPeriod === "yearly" ? 49.99 : 9.99))}</p>
                    <span className="text-sm text-muted-foreground">/{billingPeriod === "monthly" ? "mo" : "yr"}</span>
                  </div>
                  <ul className="space-y-3 mb-8 flex-1">
                    {featuresOf("standard", standardFeatures).map((f) => (
                      <li key={f} className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Check className="h-4 w-4 text-primary flex-shrink-0" /> {f}
                      </li>
                    ))}
                  </ul>
                  {displayBadge && pos === "bottom" && (
                    <span className="inline-block text-xs font-bold text-primary bg-primary/10 px-3 py-1 rounded-full text-center mb-3 tracking-wider">
                      {displayBadge}
                    </span>
                  )}
                  <Button className="cta-btn w-full rounded-full" asChild>
                    <Link to={getCheckoutUrl("standard", billingPeriod)}>{ctaTextOf("standard", "CHOOSE PLAN", billingPeriod)}</Link>
                  </Button>
                </div>
              );
            })()}

            {/* Premium */}
            {(() => {
              const badge = badgeOf("premium", billingPeriod);
              const pos = badgePositionOf("premium");
              const pop = isPopular("premium", billingPeriod);
              const displayBadge = badge;
              return (
                <div className={`premium-card card-glow-violet p-7 flex flex-col relative animate-enter stagger-3 ${pop || billingPeriod === "yearly" ? "ring-2 ring-violet-500 shadow-2xl shadow-violet-500/20" : ""}`}>
                  {displayBadge && pos === "top" ? (
                    <span className={`inline-block text-xs font-bold px-3 py-1 rounded-full self-start mb-4 tracking-wider ${pop || billingPeriod === "yearly" ? "bg-violet-600 text-white" : "text-violet-600 dark:text-violet-400 bg-violet-500/10"}`}>
                      {displayBadge}
                    </span>
                  ) : <div className="h-7 mb-4" />}
                  <h3 className="text-xl font-bold mb-1">{nameOf("premium", "Premium")}</h3>
                  <p className="text-sm text-muted-foreground mb-5">{taglineOf("premium", "For advanced operations & multi-branch.")}</p>
                  <div className="flex items-baseline gap-1 mb-6">
                    <p className="text-4xl font-bold">{price(priceOf("premium", billingPeriod, billingPeriod === "yearly" ? 149.99 : 19.99))}</p>
                    <span className="text-sm text-muted-foreground">/{billingPeriod === "monthly" ? "mo" : "yr"}</span>
                  </div>
                  <ul className="space-y-3 mb-8 flex-1">
                    {featuresOf("premium", premiumFeatures).map((f) => (
                      <li key={f} className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Check className="h-4 w-4 text-primary flex-shrink-0" /> {f}
                      </li>
                    ))}
                  </ul>
                  {displayBadge && pos === "bottom" && (
                    <span className="inline-block text-xs font-bold text-secondary bg-secondary/10 px-3 py-1 rounded-full text-center mb-3 tracking-wider">
                      {displayBadge}
                    </span>
                  )}
                  <Button className="cta-btn w-full rounded-full" asChild>
                    <Link to={getCheckoutUrl("premium", billingPeriod)}>{ctaTextOf("premium", "CHOOSE PLAN", billingPeriod)}</Link>
                  </Button>
                </div>
              );
            })()}
          </div>
        </div>
      </section>

      {/* Lifetime Plans */}
      <section className="pb-20">
        <div className="container mx-auto px-4">
          <div className="text-center mb-12">
            <h2 className="text-3xl md:text-4xl font-bold mb-3">Exclusive Lifetime Access</h2>
            <p className="text-muted-foreground">Pay once, own the system forever.</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5 sm:gap-6 md:gap-8 max-w-4xl mx-auto">
            {/* Standard Lifetime */}
            {(() => {
              const badge = badgeOf("standard", "lifetime");
              const pop = isPopular("standard", "lifetime");
              const limit = lifetimeLimits.standard || 25;
              const claimed = lifetimeCounts.standard || 0;
              const remaining = Math.max(0, limit - claimed);
              return (
                <div className={`premium-card card-glow-amber p-5 sm:p-7 flex flex-col min-w-0 animate-enter stagger-1 ${pop ? "ring-2 ring-amber-500 shadow-2xl shadow-amber-500/20" : ""}`}>
                  <div className="flex items-center justify-between mb-4">
                    {badge ? (
                      <span className="inline-block text-xs font-bold text-amber-600 dark:text-amber-400 bg-amber-500/15 px-3 py-1 rounded-full tracking-wider">
                        {badge}
                      </span>
                    ) : <span />}
                    <span className="text-[10px] font-bold text-muted-foreground font-mono">{remaining} left</span>
                  </div>
                  <h3 className="text-xl font-bold mb-1">{nameOf("standard", "Standard")} Lifetime</h3>
                  <div className="flex items-baseline gap-1 mb-6 mt-3">
                    <p className="text-4xl font-bold">{price(priceOf("standard", "lifetime", 299.99))}</p>
                    <span className="text-sm text-muted-foreground">one-time</span>
                  </div>
                  <div className="mb-4 p-2.5 rounded-xl bg-muted/40 border border-border text-xs flex items-center justify-between">
                    <span className="font-semibold text-foreground">Standard Registration Limit:</span>
                    <span className="font-bold text-amber-500">{limit} spots offer</span>
                  </div>
                  <ul className="space-y-3 mb-8 flex-1">
                    {featuresOf("standard", standardLifetime, "lifetime").map((f) => (
                      <li key={f} className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Check className="h-4 w-4 text-primary flex-shrink-0" /> {f}
                      </li>
                    ))}
                  </ul>
                  <Button className="cta-btn w-full rounded-full" asChild>
                    <Link to={getCheckoutUrl("standard", "lifetime")}>{ctaTextOf("standard", "UNLOCK LIFETIME", "lifetime")}</Link>
                  </Button>
                </div>
              );
            })()}

            {/* Premium Lifetime */}
            {(() => {
              const badge = badgeOf("premium", "lifetime");
              const pop = isPopular("premium", "lifetime");
              const limit = lifetimeLimits.premium || 25;
              const claimed = lifetimeCounts.premium || 0;
              const remaining = Math.max(0, limit - claimed);
              return (
                <div className={`premium-card card-glow-violet p-5 sm:p-7 flex flex-col min-w-0 animate-enter stagger-2 ${pop ? "ring-2 ring-violet-500 shadow-2xl shadow-violet-500/20" : ""}`}>
                  <div className="flex items-center justify-between mb-4">
                    {badge ? (
                      <span className="inline-block text-xs font-bold text-violet-600 dark:text-violet-400 bg-violet-500/15 px-3 py-1 rounded-full tracking-wider">
                        {badge}
                      </span>
                    ) : <span />}
                    <span className="text-[10px] font-bold text-muted-foreground font-mono">{remaining} left</span>
                  </div>
                  <h3 className="text-xl font-bold mb-1">{nameOf("premium", "Premium")} Lifetime</h3>
                  <div className="flex items-baseline gap-1 mb-6 mt-3">
                    <p className="text-4xl font-bold">{price(priceOf("premium", "lifetime", 499.99))}</p>
                    <span className="text-sm text-muted-foreground">one-time</span>
                  </div>
                  <div className="mb-4 p-2.5 rounded-xl bg-muted/40 border border-border text-xs flex items-center justify-between">
                    <span className="font-semibold text-foreground">Premium Registration Limit:</span>
                    <span className="font-bold text-amber-500">{limit} spots offer</span>
                  </div>
                  <ul className="space-y-3 mb-8 flex-1">
                    {featuresOf("premium", premiumLifetime, "lifetime").map((f) => (
                      <li key={f} className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Check className="h-4 w-4 text-primary flex-shrink-0" /> {f}
                      </li>
                    ))}
                  </ul>
                  <Button className="cta-btn w-full rounded-full" asChild>
                    <Link to={getCheckoutUrl("premium", "lifetime")}>{ctaTextOf("premium", "UNLOCK LIFETIME", "lifetime")}</Link>
                  </Button>
                </div>
              );
            })()}
          </div>
        </div>
      </section>

      {/* Live Lifetime Seats Countdown Section */}
      <section className="pb-20">
        <div className="container mx-auto px-4">
          <div className="premium-card card-glow-amber max-w-4xl mx-auto rounded-3xl bg-gradient-to-b from-card to-card/60 border border-amber-500/30 p-6 sm:p-8 md:p-10 relative overflow-hidden shadow-xl shadow-amber-500/10">
            {/* Background subtle glow effect */}
            <div className="absolute -top-24 -right-24 w-64 h-64 bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute -bottom-24 -left-24 w-64 h-64 bg-sky-500/10 rounded-full blur-3xl pointer-events-none" />

            <div className="relative z-10">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 pb-6 border-b border-border/80">
                <div>
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-600 dark:text-amber-400 text-xs font-bold uppercase tracking-wider mb-2.5">
                    <span className="relative flex h-2 w-2">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span>
                    </span>
                    <Flame className="w-3.5 h-3.5" />
                    Live Registration Window · Remaining Seats
                  </div>
                  <h3 className="text-2xl sm:text-3xl font-extrabold tracking-tight">
                    Limited Lifetime Enrollment Countdown
                  </h3>
                  <p className="text-xs sm:text-sm text-muted-foreground mt-1 max-w-xl">
                    Seats are claimed live on a first-come, first-served basis. Once current batch spots are filled, lifetime deals lock permanently.
                  </p>
                </div>

                {/* Live Ticking Countdown Timer */}
                <div className="flex items-center gap-2 sm:gap-2.5 self-start sm:self-center shrink-0 bg-background/80 backdrop-blur-xs border border-border/80 px-3.5 py-2.5 rounded-2xl shadow-xs">
                  <div className="text-center px-1.5 sm:px-2">
                    <span className="text-xl sm:text-2xl font-mono font-black text-foreground">
                      {String(countdown.days).padStart(2, "0")}
                    </span>
                    <span className="block text-[9px] font-bold tracking-wider text-muted-foreground uppercase">DAYS</span>
                  </div>
                  <span className="text-lg font-bold text-muted-foreground/60 -mt-3">:</span>
                  <div className="text-center px-1.5 sm:px-2">
                    <span className="text-xl sm:text-2xl font-mono font-black text-foreground">
                      {String(countdown.hours).padStart(2, "0")}
                    </span>
                    <span className="block text-[9px] font-bold tracking-wider text-muted-foreground uppercase">HOURS</span>
                  </div>
                  <span className="text-lg font-bold text-muted-foreground/60 -mt-3">:</span>
                  <div className="text-center px-1.5 sm:px-2">
                    <span className="text-xl sm:text-2xl font-mono font-black text-foreground">
                      {String(countdown.minutes).padStart(2, "0")}
                    </span>
                    <span className="block text-[9px] font-bold tracking-wider text-muted-foreground uppercase">MINS</span>
                  </div>
                  <span className="text-lg font-bold text-muted-foreground/60 -mt-3">:</span>
                  <div className="text-center px-1.5 sm:px-2">
                    <span className="text-xl sm:text-2xl font-mono font-black text-amber-500">
                      {String(countdown.seconds).padStart(2, "0")}
                    </span>
                    <span className="block text-[9px] font-bold tracking-wider text-muted-foreground uppercase">SECS</span>
                  </div>
                </div>
              </div>

              {/* Two Tiers Live Seats Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
                {/* Standard Lifetime Seats */}
                {(() => {
                  const limit = lifetimeLimits.standard || 25;
                  const claimed = lifetimeCounts.standard || 0;
                  const remaining = Math.max(0, limit - claimed);
                  const percent = Math.min(100, Math.round((claimed / Math.max(1, limit)) * 100));
                  return (
                    <div className="glass-card card-glow-violet rounded-2xl border border-border/80 bg-background/60 backdrop-blur-xs p-5 flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-3">
                          <span className="text-xs font-bold tracking-wider uppercase text-purple-600 dark:text-purple-400 bg-purple-500/10 px-2.5 py-0.5 rounded-full border border-purple-500/20">
                            Standard Lifetime
                          </span>
                          <span className="text-[11px] font-mono font-bold text-amber-600 dark:text-amber-400 flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {remaining > 0 ? `${remaining} spots left` : "Registration Full"}
                          </span>
                        </div>

                        <div className="flex items-baseline justify-between mb-2">
                          <div>
                            <span className="text-3xl font-black text-foreground tracking-tight">{remaining}</span>
                            <span className="text-xs font-semibold text-muted-foreground ml-1.5">seats left</span>
                          </div>
                          <span className="text-xs text-muted-foreground font-mono">
                            {claimed} / {limit} claimed ({percent}%)
                          </span>
                        </div>

                        {/* Progress Bar */}
                        <div className="w-full h-2.5 bg-muted rounded-full overflow-hidden mb-3">
                          <div
                            className="h-full bg-gradient-to-r from-purple-500 to-amber-500 rounded-full transition-all duration-500"
                            style={{ width: `${Math.max(8, percent)}%` }}
                          />
                        </div>

                        <p className="text-[11px] text-muted-foreground leading-relaxed">
                          Includes 1,000 items catalog capacity, point-of-sale terminal, returns processing, and forever updates.
                        </p>
                      </div>

                      <div className="mt-4 pt-4 border-t border-border/60 flex items-center justify-between gap-3">
                        <div>
                          <p className="text-[10px] uppercase font-bold text-muted-foreground">ONE-TIME PASS</p>
                          <p className="text-lg font-bold text-foreground">{price(priceOf("standard", "lifetime"))}</p>
                        </div>
                        <Button
                          size="sm"
                          className="cta-btn rounded-xl font-bold text-xs bg-purple-600 hover:bg-purple-500 text-white cursor-pointer shadow-md shadow-purple-500/25 hover:shadow-lg hover:shadow-purple-500/35"
                          asChild
                        >
                          <Link to={getCheckoutUrl("standard", "lifetime")}>
                            Claim Standard Seat <ArrowRight className="w-3.5 h-3.5 ml-1" />
                          </Link>
                        </Button>
                      </div>
                    </div>
                  );
                })()}

                {/* Premium Lifetime Seats */}
                {(() => {
                  const limit = lifetimeLimits.premium || 25;
                  const claimed = lifetimeCounts.premium || 0;
                  const remaining = Math.max(0, limit - claimed);
                  const percent = Math.min(100, Math.round((claimed / Math.max(1, limit)) * 100));
                  return (
                    <div className="glass-card card-glow-sky rounded-2xl border border-sky-500/30 bg-background/60 backdrop-blur-xs p-5 flex flex-col justify-between shadow-xs">
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-3">
                          <span className="text-xs font-bold tracking-wider uppercase text-sky-600 dark:text-sky-400 bg-sky-500/10 px-2.5 py-0.5 rounded-full border border-sky-500/20 flex items-center gap-1">
                            <Sparkles className="w-3 h-3" /> Premium Lifetime VIP
                          </span>
                          <span className="text-[11px] font-mono font-bold text-sky-600 dark:text-sky-400 flex items-center gap-1">
                            <Zap className="w-3 h-3" />
                            {remaining > 0 ? `${remaining} spots left` : "Registration Full"}
                          </span>
                        </div>

                        <div className="flex items-baseline justify-between mb-2">
                          <div>
                            <span className="text-3xl font-black text-foreground tracking-tight">{remaining}</span>
                            <span className="text-xs font-semibold text-muted-foreground ml-1.5">seats left</span>
                          </div>
                          <span className="text-xs text-muted-foreground font-mono">
                            {claimed} / {limit} claimed ({percent}%)
                          </span>
                        </div>

                        {/* Progress Bar */}
                        <div className="w-full h-2.5 bg-muted rounded-full overflow-hidden mb-3">
                          <div
                            className="h-full bg-gradient-to-r from-sky-500 via-indigo-500 to-amber-500 rounded-full transition-all duration-500"
                            style={{ width: `${Math.max(8, percent)}%` }}
                          />
                        </div>

                        <p className="text-[11px] text-muted-foreground leading-relaxed">
                          Unlimited items, multi-branch syncing, batch and expiry management, enterprise analytics, and VIP priority support.
                        </p>
                      </div>

                      <div className="mt-4 pt-4 border-t border-border/60 flex items-center justify-between gap-3">
                        <div>
                          <p className="text-[10px] uppercase font-bold text-muted-foreground">ONE-TIME PASS</p>
                          <p className="text-lg font-bold text-foreground">{price(priceOf("premium", "lifetime"))}</p>
                        </div>
                        <Button
                          size="sm"
                          className="cta-btn rounded-xl font-bold text-xs bg-sky-500 hover:bg-sky-600 text-white cursor-pointer shadow-md shadow-sky-500/25 hover:shadow-lg hover:shadow-sky-500/35"
                          asChild
                        >
                          <Link to={getCheckoutUrl("premium", "lifetime")}>
                            Claim Premium Seat <ArrowRight className="w-3.5 h-3.5 ml-1" />
                          </Link>
                        </Button>
                      </div>
                    </div>
                  );
                })()}
              </div>

              <div className="mt-6 pt-4 border-t border-border/60 flex items-center justify-between flex-wrap gap-2 text-[11px] text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                  14-Day Money Back Guarantee · Instant Activation Upon Checkout
                </span>
                <span className="font-mono text-[10px]">
                  Real-time synchronization with platform database
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Compare Plans */}
      <LazyHydrate whenVisible>
        <section className="pb-20">
        <div className="container mx-auto px-4">
          <div className="text-center mb-10">
            <h2 className="text-3xl md:text-4xl font-bold mb-3">Compare Our Plans</h2>
            <p className="text-muted-foreground">Real-time feature breakdown synchronized with platform plan limits.</p>
          </div>

          <div className="premium-card card-glow-indigo max-w-5xl mx-auto overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="bg-muted/50 border-b border-border">
                    <th className="text-left p-4 text-xs font-bold tracking-wider text-foreground">FEATURE</th>
                    <th className="text-center p-4 text-xs font-bold tracking-wider text-muted-foreground">FREE</th>
                    <th className="text-center p-4 text-xs font-bold tracking-wider text-primary">STANDARD</th>
                    <th className="text-center p-4 text-xs font-bold tracking-wider text-secondary">PREMIUM</th>
                  </tr>
                </thead>
                <tbody>
                  {dynamicCompareRows.map((row) => (
                    <tr key={row.feature} className="border-b border-border last:border-0 hover:bg-muted/30 transition-colors">
                      <td className="p-4 text-sm font-semibold">{row.feature}</td>
                      <td className="p-4 text-center"><Cell value={row.free} /></td>
                      <td className="p-4 text-center"><Cell value={row.standard} /></td>
                      <td className="p-4 text-center"><Cell value={row.premium} /></td>
                    </tr>
                  ))}
                  <tr>
                    <td className="p-4"></td>
                    <td className="p-4 text-center">
                      <Button size="sm" className="cta-btn rounded-full text-xs font-bold" asChild>
                        <Link to={getFreeSignupUrl()}>{ctaTextOf("free", "GET STARTED", billingPeriod)}</Link>
                      </Button>
                    </td>
                    <td className="p-4 text-center">
                      <Button size="sm" className="cta-btn rounded-full text-xs font-bold" asChild>
                        <Link to={getCheckoutUrl("standard", billingPeriod)}>{ctaTextOf("standard", "CHOOSE STANDARD", billingPeriod)}</Link>
                      </Button>
                    </td>
                    <td className="p-4 text-center">
                      <Button size="sm" className="cta-btn rounded-full text-xs font-bold" asChild>
                        <Link to={getCheckoutUrl("premium", billingPeriod)}>{ctaTextOf("premium", "CHOOSE PREMIUM", billingPeriod)}</Link>
                      </Button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* Lifetime Deal Callout within Compare Section */}
          <div className="premium-card card-glow-amber mt-6 p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-sky-500/10 border border-amber-500/30 flex flex-col sm:flex-row items-center justify-between gap-4 max-w-5xl mx-auto shadow-sm">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <Crown className="w-5 h-5 stroke-[2.2]" />
              </div>
              <div>
                <p className="font-bold text-foreground text-sm flex items-center gap-2">
                  <span>Looking for Lifetime Ownership?</span>
                  <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300">LIMITED OFFERS</span>
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Single one-time payment. No monthly renewal fees, complete VIP feature package forever.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2.5 shrink-0 w-full sm:w-auto">
              <Button size="sm" className="cta-btn rounded-full text-xs font-bold px-4" asChild>
                <Link to={getCheckoutUrl("standard", "lifetime")}>{ctaTextOf("standard", "LIFETIME STANDARD", "lifetime")}</Link>
              </Button>
              <Button size="sm" className="cta-btn rounded-full text-xs font-bold px-4 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white" asChild>
                <Link to={getCheckoutUrl("premium", "lifetime")}>{ctaTextOf("premium", "LIFETIME PREMIUM", "lifetime")}</Link>
              </Button>
            </div>
          </div>
        </div>
      </section>
      </LazyHydrate>

      {/* FAQs */}
      <LazyHydrate whenVisible>
        <section className="pb-20">
          <div className="container mx-auto px-4">
            <div className="text-center mb-10">
              <h2 className="text-3xl md:text-4xl font-bold mb-3">Pricing FAQs</h2>
              <p className="text-muted-foreground">Answers to common billing and plan questions.</p>
            </div>

            <div className="max-w-2xl mx-auto space-y-3">
              <Accordion type="single" collapsible className="space-y-3">
                {faqs.map((faq, i) => (
                  <AccordionItem
                    key={i}
                    value={`item-${i}`}
                    className="premium-card px-5 border-0"
                  >
                    <AccordionTrigger className="text-sm font-semibold hover:no-underline py-4">
                      {faq.q}
                    </AccordionTrigger>
                    <AccordionContent className="text-sm text-muted-foreground">
                      {faq.a}
                    </AccordionContent>
                  </AccordionItem>
                ))}
              </Accordion>
            </div>
          </div>
        </section>
      </LazyHydrate>

      {/* CTA */}
      <section className="pb-24">
        <div className="container mx-auto px-4">
          <div className="premium-card card-glow-multi max-w-4xl mx-auto p-12 md:p-16 text-center">
            <h2 className="text-3xl md:text-4xl font-bold mb-4">
              Ready to unlock your business
              <br />
              details with <span className="text-gradient">GeFlow</span>?
            </h2>
            <p className="text-muted-foreground max-w-md mx-auto mb-8">
              No credit card required. Get instant access to powerful business analysis.
            </p>
            <Button size="lg" className="cta-btn rounded-full px-8" asChild>
              <Link to={getFreeSignupUrl()}>SIGN UP FREE</Link>
            </Button>
          </div>
        </div>
      </section>
    </Layout>
  );
};

export default Pricing;

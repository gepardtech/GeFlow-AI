import { useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import Layout from "@/components/Layout";
import CTASection from "@/components/CTASection";
import { useMoney } from "@/lib/currency";
import { usePricingPlans } from "@/hooks/usePricingPlans";
import { usePublicStats } from "@/hooks/usePublicStats";
import { CustomerReviewsSlider } from "@/components/CustomerReviewsSlider";
import heroLaptop from "@/assets/hero-laptop.jpg";
import aboutOffice from "@/assets/about-office.jpg";
import { LazyImage } from "@/components/common/LazyImage";
import { LazyHydrate } from "@/components/common/LazyHydrate";
import {
  Package,
  ShoppingCart,
  TrendingUp,
  BarChart3,
  Users,
  ArrowRight,
  Check,
  Clipboard,
  Truck,
  Activity,
  Smartphone,
  Expand,
  Crown,
  Sparkles,
  Store,
  ShieldCheck,
  WifiOff,
  Clock,
} from "lucide-react";

const workflowSteps = [
  {
    icon: Clipboard,
    num: "01",
    title: "Set Up Your Store",
    desc: "Enter your business name, address, and local currency in two minutes.",
  },
  {
    icon: Package,
    num: "02",
    title: "Scan & List Products",
    desc: "Add items with barcodes, purchase costs, sale prices, and low-stock alerts.",
  },
  {
    icon: ShoppingCart,
    num: "03",
    title: "Fast Counter Checkout",
    desc: "Scan barcodes and hand customers printed thermal receipts in seconds.",
  },
  {
    icon: Truck,
    num: "04",
    title: "Log Supplier Deliveries",
    desc: "Record incoming supplier bills to update stock counts and costs automatically.",
  },
  {
    icon: Activity,
    num: "05",
    title: "See Today's Profit",
    desc: "Check exact cash in hand, net margins, and top sellers at the end of the day.",
  },
];

const features = [
  {
    icon: Package,
    title: "Real-Time Stock Alerts",
    desc: "Keep shelves stocked with live inventory counts and sound alerts before items sell out.",
  },
  {
    icon: ShoppingCart,
    title: "Fast Counter POS & Billing",
    desc: "Lightning-quick checkout with barcode scanning, custom discounts, and thermal printing.",
  },
  {
    icon: Sparkles,
    title: "Smart Run-Out Predictions",
    desc: "Never run out of your top sellers. See 'runs out in 3 days' warnings calculated from your real POS sales pace.",
  },
  {
    icon: TrendingUp,
    title: "Store Credit & Buy-Now-Pay-Later Ledger",
    desc: "Track customers who buy on credit and pay later, record partial payments, and manage trusted buyers (also known as udhar/tab).",
  },
  {
    icon: BarChart3,
    title: "Daily Profit & Cash Summaries",
    desc: "Know exactly what your store earned today after product costs and store expenses.",
  },
  {
    icon: Users,
    title: "Staff & Cashier Roles",
    desc: "Let staff ring up sales while keeping cost prices, financial books, and reports private.",
  },
];

const freePlanFeatures = [
  "100 items limit",
  "Basic POS",
  "Single user",
  "Real time Profit",
];
const standardFeatures = [
  "1000 items limit",
  "Full POS & Returns",
  "Multi user support",
  "Financial summaries",
  "Supplier Portal",
];
const premiumFeatures = [
  "Unlimited items",
  "Everything in Standard",
  "Batch & expiry tracking",
  "Advanced analytics",
  "Multi-branch support",
  "Priority support",
];

const Index = () => {
  const [billingPeriod, setBillingPeriod] = useState<"monthly" | "yearly">("monthly");
  const { price } = useMoney({ scope: "platform" });
  const { priceOf, featuresOf, byKey, badgeOf, isPopular, badgePositionOf, nameOf, taglineOf, ctaTextOf } = usePricingPlans();
  const { activeStores, totalSalesRecorded, quotes } = usePublicStats();

  return (
    <Layout>
      {/* Hero Section */}
      <section className="py-10 sm:py-14 md:py-20 overflow-hidden">
        <div className="container mx-auto px-4 sm:px-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-12 items-center">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-sky-700 dark:text-sky-300 bg-sky-500/10 border border-sky-500/20 px-3 py-1.5 rounded-full mb-4 max-w-full">
                <Store className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {activeStores > 0
                    ? `${activeStores.toLocaleString()} retail ${activeStores === 1 ? "store" : "stores"} running on GeFlow`
                    : "Free forever up to 100 items • No card needed"}
                </span>
              </div>
              <h1 className="text-3xl sm:text-4xl lg:text-[2.75rem] font-display font-bold leading-tight mb-4 sm:mb-5 text-foreground">
                Run your retail store smoothly with{" "}
                <span className="text-gradient">smart stock &amp; billing</span>
              </h1>
              <p className="text-muted-foreground text-sm sm:text-base mb-2 leading-relaxed max-w-lg">
                Say goodbye to missing stock and manual paper registers. Ring up sales in seconds, print thermal receipts, get stockout predictions, and see today&apos;s exact profit before you close shop.
              </p>
              <div className="flex flex-col sm:flex-row flex-wrap gap-3 mt-6 sm:mt-7">
                <Button
                  size="lg"
                  asChild
                  className="gap-2 px-6 sm:px-7 w-full sm:w-auto cta-btn justify-center font-semibold"
                >
                  <Link to="/signup">
                    Start Free, No Card Needed <ArrowRight size={16} />
                  </Link>
                </Button>
                <Button
                  size="lg"
                  variant="outline"
                  asChild
                  className="px-6 sm:px-7 w-full sm:w-auto cta-btn-outline justify-center"
                >
                  <Link to="/features">Explore Features</Link>
                </Button>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <Check className="h-3.5 w-3.5 text-emerald-500 shrink-0" /> Set up in ~2 minutes
                </span>
                <Link
                  to="/pharmacies"
                  className="inline-flex items-center gap-1 font-semibold text-sky-600 dark:text-sky-400 hover:underline"
                >
                  Running a pharmacy? See pharmacy edition <ArrowRight size={12} />
                </Link>
              </div>
            </div>
            <div className="flex justify-center min-w-0">
              <div className="w-full max-w-md md:max-w-none rounded-2xl overflow-hidden shadow-2xl border border-sky-500/30 animate-float cursor-pointer transition-all duration-300 hover:shadow-[0_24px_48px_-12px_rgba(14,165,233,0.35),0_10px_24px_-8px_rgba(168,85,247,0.25)]">
                <LazyImage
                  src={heroLaptop}
                  srcSet={`${heroLaptop} 800w, ${heroLaptop} 1200w`}
                  sizes="(max-width: 768px) 100vw, 50vw"
                  alt="GeFlow retail counter software displaying POS terminal and live stock inventory"
                  priority={true}
                  width={800}
                  height={600}
                  className="w-full h-auto object-cover"
                />
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="container mx-auto px-4 sm:px-6">
        <div className="border-t border-border" />
      </div>

      {/* How It Works */}
      <LazyHydrate whenVisible>
        <section className="py-12 sm:py-16 md:py-20">
          <div className="container mx-auto px-4 sm:px-6">
            <div className="text-center mb-10 sm:mb-14 max-w-2xl mx-auto">
              <h2 className="text-2xl sm:text-3xl md:text-4xl font-display font-bold mb-3 text-foreground">
                Simple 5-Step Daily Routine
              </h2>
              <p className="text-xs sm:text-sm md:text-base text-muted-foreground">
                Built for busy shop owners — quick to learn, fast to use, and zero complicated setup.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4 sm:gap-5 min-w-0">
              {workflowSteps.map((step, idx) => {
                const glows = ["card-glow-sky", "card-glow-emerald", "card-glow-violet", "card-glow-amber", "card-glow-indigo"];
                return (
                <div
                  key={step.title}
                  className={`text-center group cursor-pointer p-4 sm:p-5 rounded-2xl border border-border bg-card shadow-sm min-w-0 animate-enter stagger-${(idx % 5) + 1} ${glows[idx % glows.length]}`}
                >
                  <div className="relative w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-sky-500/10 flex items-center justify-center mx-auto mb-3 group-hover:bg-sky-500 group-hover:shadow-lg group-hover:shadow-sky-500/30 transition-all duration-300 shrink-0">
                    <step.icon className="h-5 w-5 sm:h-6 sm:w-6 text-sky-600 dark:text-sky-400 group-hover:text-white transition-colors duration-300" />
                    <span className="absolute -top-1.5 -right-1.5 w-5 h-5 sm:w-6 sm:h-6 rounded-full bg-violet-600 text-white text-[10px] font-bold flex items-center justify-center shadow-xs">
                      {step.num}
                    </span>
                  </div>
                  <h3 className="font-semibold text-xs sm:text-sm mb-1 truncate text-foreground">
                    {step.title}
                  </h3>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {step.desc}
                  </p>
                </div>
                );
              })}
            </div>
            <div className="mt-10 sm:mt-12 text-center">
              <Button
                size="lg"
                asChild
                className="gap-2 px-7 rounded-full cta-btn font-semibold shadow-md shadow-sky-500/20"
              >
                <Link to="/signup">
                  Start Free, No Card Needed <ArrowRight size={16} />
                </Link>
              </Button>
              <p className="text-xs text-muted-foreground mt-2.5">
                Start with up to 100 items free forever. Upgrade only when your store grows.
              </p>
            </div>
          </div>
        </section>
      </LazyHydrate>

      {/* Features */}
      <LazyHydrate whenVisible>
        <section className="py-12 sm:py-16 md:py-20 bg-muted/30">
          <div className="container mx-auto px-4 sm:px-6">
            <div className="text-center mb-10 sm:mb-14 max-w-2xl mx-auto">
              <h2 className="text-2xl sm:text-3xl md:text-4xl font-display font-bold mb-3 text-foreground">
                Tools Every Shopkeeper Needs
              </h2>
              <p className="text-xs sm:text-sm md:text-base text-muted-foreground">
                Everything you need to run your store smoothly and prevent stock mistakes.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6 max-w-5xl mx-auto min-w-0">
              {features.map((f, idx) => {
                const glows = ["card-glow-sky", "card-glow-violet", "card-glow-emerald", "card-glow-amber", "card-glow-indigo"];
                return (
                <div
                  key={f.title}
                  className={`glass-card p-5 sm:p-6 group cursor-pointer min-w-0 animate-enter stagger-${(idx % 5) + 1} ${glows[idx % glows.length]}`}
                >
                  <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-sky-500/10 flex items-center justify-center mb-3 sm:mb-4 group-hover:bg-sky-500 group-hover:scale-110 group-hover:shadow-md group-hover:shadow-sky-500/30 transition-all duration-300 shrink-0">
                    <f.icon className="h-5 w-5 text-sky-600 dark:text-sky-400 group-hover:text-white transition-colors duration-300" />
                  </div>
                  <h3 className="font-semibold text-sm sm:text-base mb-1 truncate text-foreground">
                    {f.title}
                  </h3>
                  <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed">
                    {f.desc}
                  </p>
                </div>
                );
              })}
            </div>
          </div>
        </section>
      </LazyHydrate>

      {/* About Section */}
      <LazyHydrate whenVisible>
        <section className="py-12 sm:py-16 md:py-20">
          <div className="container mx-auto px-4 sm:px-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-12 items-center max-w-5xl mx-auto min-w-0">
              <div className="rounded-2xl overflow-hidden shadow-xl border border-sky-500/25 animate-float cursor-pointer transition-all duration-300 hover:shadow-[0_24px_48px_-12px_rgba(14,165,233,0.35),0_10px_24px_-8px_rgba(168,85,247,0.25)] min-w-0">
                <LazyImage
                  src={aboutOffice}
                  srcSet={`${aboutOffice} 800w, ${aboutOffice} 1200w`}
                  sizes="(max-width: 768px) 100vw, 50vw"
                  alt="Shop owner managing inventory and customer receipts with GeFlow"
                  width={800}
                  height={600}
                  className="w-full h-auto object-cover"
                />
              </div>
            <div className="min-w-0">
              <h2 className="text-2xl sm:text-3xl md:text-4xl font-display font-bold mb-3 sm:mb-4 text-foreground">
                Built for Real Retail Counters
              </h2>
              <p className="text-sm sm:text-base text-muted-foreground leading-relaxed mb-3 sm:mb-4">
                GeFlow was made for store owners who want quick sales without the headache of complicated enterprise systems.
              </p>
              <p className="text-sm sm:text-base text-muted-foreground leading-relaxed mb-5 sm:mb-6">
                Whether you run a pharmacy, grocery, boutique, or corner store, you get barcode scanning, thermal printing, customer credit &amp; pay-later ledgers (udhar), and instant profit calculations in one simple place.
              </p>
              <ul className="space-y-2.5 sm:space-y-3">
                {[
                  { icon: Activity, text: "Instant stock deduction on every sale" },
                  { icon: Smartphone, text: "Works on desktop, tablet, and mobile" },
                  { icon: Expand, text: "Grows with your store from 1 to multiple branches" },
                ].map((item) => (
                  <li key={item.text} className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                      <item.icon className="h-4 w-4 text-primary" />
                    </div>
                    <span className="text-xs sm:text-sm font-medium text-foreground">
                      {item.text}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="mt-6">
                <Link
                  to="/pharmacies"
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-sky-600 dark:text-sky-400 hover:underline"
                >
                  Built for independent pharmacies too — explore pharmacy tools <ArrowRight size={14} />
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>
      </LazyHydrate>

      {/* Real Proof & Verified Store Feedback */}
      <LazyHydrate whenVisible>
        <section className="py-12 sm:py-16 border-y border-border/60 bg-card/40">
          <div className="container mx-auto px-4 sm:px-6 max-w-5xl space-y-8 sm:space-y-10">
            {quotes.length > 0 && (
              <CustomerReviewsSlider
                quotes={quotes}
                activeStores={activeStores}
                totalSalesRecorded={totalSalesRecorded}
              />
            )}

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">
              <div className="flex items-start gap-3 p-3.5 sm:p-4 rounded-2xl border border-border/70 bg-background">
                <div className="w-9 h-9 rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                  <Store className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="font-bold text-sm sm:text-base text-foreground truncate">
                    {activeStores > 0 ? activeStores.toLocaleString() : "100 items"}
                  </p>
                  <p className="text-[11px] sm:text-xs text-muted-foreground leading-snug">
                    {activeStores > 0 ? "Retail stores on GeFlow" : "Included on Free plan"}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3 p-3.5 sm:p-4 rounded-2xl border border-border/70 bg-background">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <ShieldCheck className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="font-bold text-sm sm:text-base text-foreground truncate">No Card</p>
                  <p className="text-[11px] sm:text-xs text-muted-foreground leading-snug">
                    Required to start free
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3 p-3.5 sm:p-4 rounded-2xl border border-border/70 bg-background">
                <div className="w-9 h-9 rounded-xl bg-violet-500/10 text-violet-600 dark:text-violet-400 flex items-center justify-center shrink-0">
                  <Clock className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="font-bold text-sm sm:text-base text-foreground truncate">~2 Min</p>
                  <p className="text-[11px] sm:text-xs text-muted-foreground leading-snug">
                    Quick store setup flow
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3 p-3.5 sm:p-4 rounded-2xl border border-border/70 bg-background">
                <div className="w-9 h-9 rounded-xl bg-amber-500/10 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                  <WifiOff className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="font-bold text-sm sm:text-base text-foreground truncate">Offline POS</p>
                  <p className="text-[11px] sm:text-xs text-muted-foreground leading-snug">
                    Keep billing if internet drops
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>
      </LazyHydrate>

      {/* Pricing Section */}
      <LazyHydrate whenVisible>
        <section className="py-12 sm:py-16 md:py-20 bg-muted/30">
        <div className="container mx-auto px-4 sm:px-6">
          <div className="text-center mb-8 sm:mb-10 max-w-2xl mx-auto">
            <h2 className="text-2xl sm:text-3xl md:text-4xl font-display font-bold mb-3 text-foreground">
              Choose your GeFlow Plan
            </h2>
            <p className="text-xs sm:text-sm md:text-base text-muted-foreground mb-6">
              Simple, transparent pricing for every business stage.
            </p>

            <div className="inline-flex items-center bg-card border border-border rounded-full p-1 gap-1" role="group" aria-label="Billing frequency selection">
              <button
                type="button"
                aria-pressed={billingPeriod === "monthly"}
                onClick={() => setBillingPeriod("monthly")}
                className={`px-4 sm:px-5 py-1.5 sm:py-2 rounded-full text-xs sm:text-sm font-semibold transition-all focus:outline-none focus:ring-2 focus:ring-sky-500 cursor-pointer ${
                  billingPeriod === "monthly"
                    ? "bg-sky-500 text-white shadow-md shadow-sky-500/25"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                aria-pressed={billingPeriod === "yearly"}
                onClick={() => setBillingPeriod("yearly")}
                className={`px-4 sm:px-5 py-1.5 sm:py-2 rounded-full text-xs sm:text-sm font-semibold transition-all focus:outline-none focus:ring-2 focus:ring-sky-500 cursor-pointer ${
                  billingPeriod === "yearly"
                    ? "bg-sky-500 text-white shadow-md shadow-sky-500/25"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Yearly
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 max-w-5xl mx-auto min-w-0">
            {/* Free Plan */}
            {(() => {
              const badge = badgeOf("free", billingPeriod) || "Forever Free";
              const pos = badgePositionOf("free");
              const pop = isPopular("free", billingPeriod);
              return (
                <div
                  className={`premium-card card-glow-sky p-5 sm:p-7 flex flex-col min-w-0 animate-enter stagger-1 ${
                    pop ? "border-sky-500/40 shadow-lg ring-1 ring-sky-500/30" : ""
                  }`}
                >
                  {badge && pos === "top" ? (
                    <span className="inline-block text-xs font-semibold text-sky-600 dark:text-sky-400 bg-sky-500/10 px-3 py-1 rounded-full self-start mb-3">
                      {badge}
                    </span>
                  ) : (
                    <div className="h-[26px] mb-3" />
                  )}
                  <h3 className="text-xl font-bold mb-1 text-foreground">
                    {nameOf("free", "Free")}
                  </h3>
                  <p className="text-sm text-muted-foreground mb-4 truncate">
                    {taglineOf("free", "Always free")}
                  </p>
                  <p className="text-3xl sm:text-4xl font-bold mb-1 text-foreground">
                    {price(priceOf("free", billingPeriod, 0))}
                  </p>
                  <p className="text-xs text-muted-foreground mb-6">
                    per {billingPeriod === "monthly" ? "month" : "year"}
                  </p>
                  <ul className="space-y-3 mb-8 flex-1">
                    {featuresOf("free", freePlanFeatures).map((f) => (
                      <li
                        key={f}
                        className="flex items-center gap-2 text-xs sm:text-sm text-muted-foreground"
                      >
                        <Check className="h-4 w-4 text-sky-500 shrink-0" /> {f}
                      </li>
                    ))}
                  </ul>
                  {badge && pos === "bottom" && (
                    <span className="inline-block text-xs font-semibold text-sky-600 dark:text-sky-400 bg-sky-500/10 px-3 py-1 rounded-full text-center mb-3">
                      {badge}
                    </span>
                  )}
                  <div className="flex justify-center mb-3">
                    <span className="inline-block text-[11px] font-semibold text-sky-600 dark:text-sky-400 bg-sky-500/10 border border-sky-500/20 px-3 py-1 rounded-full">
                      No Card Needed
                    </span>
                  </div>
                  <Button
                    variant="outline"
                    className="w-full cta-btn-outline rounded-full"
                    asChild
                  >
                    <Link to="/signup">{ctaTextOf("free", "Get Started Free", billingPeriod)}</Link>
                  </Button>
                </div>
              );
            })()}

            {/* Standard Plan */}
            {(() => {
              const badge = badgeOf("standard", billingPeriod);
              const pos = badgePositionOf("standard");
              const pop = isPopular("standard", billingPeriod);
              return (
                <div
                  className={`premium-card card-glow-indigo p-5 sm:p-7 flex flex-col min-w-0 animate-enter stagger-2 ${
                    pop ? "border-sky-500/40 shadow-lg ring-1 ring-sky-500/30" : ""
                  }`}
                >
                  {badge && pos === "top" ? (
                    <span className="inline-block text-xs font-semibold text-white bg-sky-500 px-3 py-1 rounded-full self-start mb-3 shadow-xs">
                      {badge}
                    </span>
                  ) : (
                    <div className="h-[26px] mb-3" />
                  )}
                  <h3 className="text-xl font-bold mb-1 text-foreground">
                    {nameOf("standard", "Standard")}
                  </h3>
                  <p className="text-sm text-muted-foreground mb-4 truncate">
                    {taglineOf("standard", "For growing retailers")}
                  </p>
                  <p className="text-3xl sm:text-4xl font-bold text-sky-600 dark:text-sky-400 mb-1">
                    {price(priceOf("standard", billingPeriod, billingPeriod === "yearly" ? 49.99 : 9.99))}
                  </p>
                  <p className="text-xs text-muted-foreground mb-6">
                    per {billingPeriod === "monthly" ? "month" : "year"}
                  </p>
                  <ul className="space-y-3 mb-8 flex-1">
                    {featuresOf("standard", standardFeatures).map((f) => (
                      <li
                        key={f}
                        className="flex items-center gap-2 text-xs sm:text-sm text-muted-foreground"
                      >
                        <Check className="h-4 w-4 text-sky-500 shrink-0" /> {f}
                      </li>
                    ))}
                  </ul>
                  {badge && pos === "bottom" && (
                    <span className="inline-block text-xs font-semibold text-white bg-sky-500 px-3 py-1 rounded-full text-center mb-3 shadow-xs">
                      {badge}
                    </span>
                  )}
                  <Button className="w-full cta-btn rounded-full" asChild>
                    <Link to={`/checkout?plan=standard&period=${billingPeriod}`}>
                      {ctaTextOf("standard", "Choose Plan", billingPeriod)}
                    </Link>
                  </Button>
                </div>
              );
            })()}

            {/* Premium Plan */}
            {(() => {
              const badge = badgeOf("premium", billingPeriod);
              const pos = badgePositionOf("premium");
              const pop = isPopular("premium", billingPeriod);
              return (
                <div
                  className={`premium-card card-glow-violet p-5 sm:p-7 flex flex-col min-w-0 animate-enter stagger-3 ${
                    pop || billingPeriod === "yearly" ? "border-violet-500/40 shadow-lg ring-1 ring-violet-500/30" : ""
                  }`}
                >
                  {badge && pos === "top" ? (
                    <span className="inline-block text-xs font-semibold text-white bg-violet-600 px-3 py-1 rounded-full self-start mb-3 shadow-xs">
                      {badge}
                    </span>
                  ) : (
                    <div className="h-[26px] mb-3" />
                  )}
                  <h3 className="text-xl font-bold mb-1 text-foreground">
                    {nameOf("premium", "Premium")}
                  </h3>
                  <p className="text-sm text-muted-foreground mb-4 truncate">
                    {taglineOf("premium", "For advanced operations")}
                  </p>
                  <p className="text-3xl sm:text-4xl font-bold mb-1 text-foreground">
                    <span
                      className={billingPeriod === "yearly" ? "text-primary" : ""}
                    >
                      {price(priceOf("premium", billingPeriod, billingPeriod === "yearly" ? 149.99 : 19.99))}
                    </span>
                  </p>
                  <p className="text-xs text-muted-foreground mb-6">
                    per {billingPeriod === "monthly" ? "month" : "year"}
                  </p>
                  <ul className="space-y-3 mb-8 flex-1">
                    {featuresOf("premium", premiumFeatures).map((f) => (
                      <li
                        key={f}
                        className="flex items-center gap-2 text-xs sm:text-sm text-muted-foreground"
                      >
                        <Check className="h-4 w-4 text-primary shrink-0" /> {f}
                      </li>
                    ))}
                  </ul>
                  {badge && pos === "bottom" && (
                    <span className="inline-block text-xs font-semibold text-secondary-foreground bg-secondary px-3 py-1 rounded-full text-center mb-3">
                      {badge}
                    </span>
                  )}
                  <Button
                    variant={billingPeriod === "yearly" ? "default" : "outline"}
                    className={`w-full rounded-full ${
                      billingPeriod === "yearly" ? "cta-btn" : "cta-btn-outline"
                    }`}
                    asChild
                  >
                    <Link to={`/checkout?plan=premium&period=${billingPeriod}`}>
                      {ctaTextOf("premium", "Choose Plan", billingPeriod)}
                    </Link>
                  </Button>
                </div>
              );
            })()}
          </div>

          {/* Lifetime Deal Callout with Direct CTA */}
          <div className="premium-card card-glow-amber mt-8 p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-sky-500/10 border border-amber-500/30 flex flex-col lg:flex-row items-center justify-between gap-4 max-w-5xl mx-auto shadow-sm animate-enter stagger-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <Crown className="w-5 h-5 stroke-[2.2]" />
              </div>
              <div>
                <p className="font-bold text-foreground text-sm flex flex-wrap items-center gap-2">
                  <span>Exclusive Lifetime Pass</span>
                  <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300">ONE-TIME FEE</span>
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Standard Lifetime ({price(priceOf("standard", "lifetime", 299.99))}) • Premium Lifetime ({price(priceOf("premium", "lifetime", 499.99))}) — Pay once, own GeFlow forever.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0 w-full lg:w-auto">
              <Button size="sm" className="cta-btn rounded-full text-xs font-bold px-4" asChild>
                <Link to="/checkout?plan=standard&period=lifetime">
                  Standard Lifetime • {price(priceOf("standard", "lifetime", 299.99))}
                </Link>
              </Button>
              <Button size="sm" className="cta-btn rounded-full text-xs font-bold px-4" asChild>
                <Link to="/checkout?plan=premium&period=lifetime">
                  Premium Lifetime • {price(priceOf("premium", "lifetime", 499.99))}
                </Link>
              </Button>
              <Button size="sm" variant="outline" className="cta-btn-outline rounded-full text-xs font-bold px-4" asChild>
                <Link to="/pricing">Compare Deals →</Link>
              </Button>
            </div>
          </div>
        </div>
      </section>
      </LazyHydrate>

      <LazyHydrate whenVisible>
        <CTASection />
      </LazyHydrate>
    </Layout>
  );
};

export default Index;

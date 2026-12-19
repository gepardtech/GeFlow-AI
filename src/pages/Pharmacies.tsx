import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Layout from "@/components/Layout";
import CTASection from "@/components/CTASection";
import { Button } from "@/components/ui/button";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { useMoney } from "@/lib/currency";
import { usePricingPlans } from "@/hooks/usePricingPlans";
import {
  ArrowRight,
  CalendarClock,
  Check,
  ShieldCheck,
  Sparkles,
  ScanLine,
  Truck,
  Users,
  Pill,
  FileText,
  WifiOff,
} from "lucide-react";

const pharmacyFeatures = [
  {
    icon: CalendarClock,
    title: "Batch & Expiry Date Tracking",
    desc: "Log batch numbers and expiry dates for every delivery. Spot medicines expiring within 30 days early and sell oldest stock first to reduce shelf waste.",
    glow: "card-glow-rose",
  },
  {
    icon: Sparkles,
    title: "Predicted Run-Out Alerts",
    desc: "Never run out of essential prescriptions or OTC bestsellers. GeFlow estimates run-out dates from your real daily POS sales pace and suggests reorder quantities.",
    glow: "card-glow-sky",
  },
  {
    icon: ScanLine,
    title: "Fast Barcode Counter Checkout",
    desc: "Plug in any USB or wireless scanner to sell strips, boxes, or single tablets accurately with multi-unit conversions and 58mm/80mm thermal receipts.",
    glow: "card-glow-emerald",
  },
  {
    icon: ShieldCheck,
    title: "Controlled-Stock Staff Roles",
    desc: "Give cashiers fast counter checkout while keeping supplier purchase costs, margin reports, and stock adjustments restricted to managers and owners.",
    glow: "card-glow-violet",
  },
  {
    icon: Truck,
    title: "Distributor & Purchase Cost Logs",
    desc: "Record incoming wholesale bills from each supplier so stock counts and weighted average costs update automatically for exact net profit reporting.",
    glow: "card-glow-amber",
  },
  {
    icon: Users,
    title: "Patient Credit & Pay-Later Ledger",
    desc: "Track regular patients and clinic accounts who buy on credit and pay later, record partial repayments cleanly, and maintain clear balances.",
    glow: "card-glow-indigo",
  },
];

const pharmacyRoutine = [
  {
    num: "01",
    title: "Import Your Medicine Catalog",
    desc: "Add medicines with barcodes, box/strip units, purchase costs, selling prices, and safety thresholds.",
  },
  {
    num: "02",
    title: "Record Batch & Expiry Dates",
    desc: "Capture expiry dates when logging wholesale deliveries so expiring stock triggers timely alerts.",
  },
  {
    num: "03",
    title: "Bill Safely at the Counter",
    desc: "Scan packs or strips in seconds, print clear thermal receipts, and keep working offline if internet drops.",
  },
  {
    num: "04",
    title: "Restock Before You Run Dry",
    desc: "Review daily cash summaries, predicted run-out alerts, and low-stock reorder lists before placing supplier orders.",
  },
];

const pharmacyFaqs = [
  {
    q: "Can GeFlow track boxes, strips, and single tablets separately?",
    a: "Yes. GeFlow supports unit-of-measure conversions so you can restock in boxes or cartons while selling strips or individual units with accurate stock deduction.",
  },
  {
    q: "How do batch and expiry date alerts help my pharmacy?",
    a: "Medicines nearing expiry within 30 days automatically surface in your Dashboard alerts so your team can prioritize older batches and reduce expired write-offs.",
  },
  {
    q: "Can I keep wholesale costs hidden from counter cashiers?",
    a: "Yes. Staff roles restrict cost prices, net profit figures, financial books, and stock edits to owners and authorized managers while cashiers stay fast at the counter.",
  },
  {
    q: "What happens if the pharmacy loses internet during rush hour?",
    a: "GeFlow includes offline POS support for cash sales so your counter keeps moving and transactions sync safely once your connection returns.",
  },
  {
    q: "How much does it cost to start?",
    a: "You can start on the Forever Free plan (up to 100 items, no card required). Standard and Premium unlock higher item limits, staff roles, batch & expiry tracking, and multi-branch control.",
  },
];

const Pharmacies = () => {
  const [openFaq, setOpenFaq] = useState<string>("faq-0");
  const { price } = useMoney({ scope: "platform" });
  const { priceOf } = usePricingPlans();

  useEffect(() => {
    const prevTitle = document.title;
    const descEl = document.querySelector('meta[name="description"]');
    const prevDesc = descEl?.getAttribute("content") ?? "";

    document.title = "POS & Inventory Software for Independent Pharmacies | GeFlow";
    if (descEl) {
      descEl.setAttribute(
        "content",
        "Manage batch & expiry tracking, box-to-strip stock units, controlled-stock staff roles, and predicted medicine run-out alerts in one simple pharmacy POS."
      );
    }

    return () => {
      document.title = prevTitle;
      if (descEl) descEl.setAttribute("content", prevDesc);
    };
  }, []);

  return (
    <Layout>
      {/* Pharmacy Hero */}
      <section className="py-12 sm:py-16 md:py-22 bg-muted/25 border-b border-border/60">
        <div className="container mx-auto px-4 sm:px-6 max-w-5xl text-center">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-3.5 py-1.5 rounded-full mb-5">
            <Pill className="h-3.5 w-3.5 shrink-0" />
            <span>Built for Independent Pharmacies &amp; Chemists</span>
          </div>
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-display font-bold leading-tight text-foreground mb-4 sm:mb-5">
            POS and inventory software for{" "}
            <span className="text-gradient">independent pharmacies</span>
          </h1>
          <p className="text-sm sm:text-base md:text-lg text-muted-foreground max-w-2xl mx-auto leading-relaxed mb-7">
            Prevent expired shelf waste, catch fast-moving medicine shortages before they happen, and keep cashiers fast at the counter with built-in batch tracking and staff permissions.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            <Button
              size="lg"
              asChild
              className="cta-btn rounded-full px-7 w-full sm:w-auto font-semibold shadow-lg shadow-sky-500/25 gap-2"
            >
              <Link to="/signup">
                Start Free, No Card Needed <ArrowRight size={16} />
              </Link>
            </Button>
            <Button
              size="lg"
              variant="outline"
              asChild
              className="cta-btn-outline rounded-full px-7 w-full sm:w-auto"
            >
              <Link to="/pricing">Compare Plans</Link>
            </Button>
          </div>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5">
              <Check className="h-3.5 w-3.5 text-emerald-500" /> Free forever up to 100 items
            </span>
            <span className="inline-flex items-center gap-1.5">
              <WifiOff className="h-3.5 w-3.5 text-sky-500" /> Works offline during outages
            </span>
            <span className="inline-flex items-center gap-1.5">
              <FileText className="h-3.5 w-3.5 text-violet-500" /> 58mm &amp; 80mm thermal receipts
            </span>
          </div>
        </div>
      </section>

      {/* Pharmacy-Specific Capabilities */}
      <section className="py-14 sm:py-20">
        <div className="container mx-auto px-4 sm:px-6 max-w-6xl">
          <div className="text-center max-w-2xl mx-auto mb-10 sm:mb-14">
            <h2 className="text-2xl sm:text-3xl md:text-4xl font-display font-bold text-foreground mb-3">
              Designed Around Real Pharmacy Counters
            </h2>
            <p className="text-xs sm:text-sm md:text-base text-muted-foreground">
              Generic retail software ignores expiry dates, strip-level sales, and staff cost privacy. GeFlow handles them out of the box.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
            {pharmacyFeatures.map((f) => (
              <div key={f.title} className={`premium-card ${f.glow} p-6 flex flex-col min-w-0`}>
                <div className="h-11 w-11 rounded-xl bg-sky-500/10 text-sky-600 dark:text-sky-400 flex items-center justify-center mb-4 shrink-0">
                  <f.icon className="h-5 w-5" />
                </div>
                <h3 className="font-bold text-base text-foreground mb-2">{f.title}</h3>
                <p className="text-sm text-muted-foreground leading-relaxed">{f.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Simple 4-Step Pharmacy Workflow */}
      <section className="py-14 sm:py-20 bg-muted/30">
        <div className="container mx-auto px-4 sm:px-6 max-w-5xl">
          <div className="text-center max-w-2xl mx-auto mb-10 sm:mb-12">
            <h2 className="text-2xl sm:text-3xl md:text-4xl font-display font-bold text-foreground mb-3">
              Up and Running Between Shifts
            </h2>
            <p className="text-xs sm:text-sm md:text-base text-muted-foreground">
              Simple enough for every counter assistant to learn in one shift.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {pharmacyRoutine.map((step) => (
              <div key={step.num} className="glass-card card-glow-sky p-5 rounded-2xl min-w-0">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-sky-500 text-white text-xs font-bold mb-3">
                  {step.num}
                </span>
                <h3 className="font-bold text-sm text-foreground mb-1.5">{step.title}</h3>
                <p className="text-xs text-muted-foreground leading-relaxed">{step.desc}</p>
              </div>
            ))}
          </div>
          <div className="mt-10 text-center">
            <Button size="lg" asChild className="cta-btn rounded-full px-7 font-semibold gap-2">
              <Link to="/signup">
                Start Free, No Card Needed <ArrowRight size={16} />
              </Link>
            </Button>
          </div>
        </div>
      </section>

      {/* Straightforward Pricing Snapshot */}
      <section className="py-14 sm:py-20">
        <div className="container mx-auto px-4 sm:px-6 max-w-5xl">
          <div className="text-center max-w-2xl mx-auto mb-10">
            <h2 className="text-2xl sm:text-3xl font-display font-bold text-foreground mb-2">
              Affordable for Independent Stores
            </h2>
            <p className="text-xs sm:text-sm text-muted-foreground">
              Transparent monthly pricing — far below legacy enterprise pharmacy suites.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="premium-card card-glow-sky p-6 rounded-2xl flex flex-col">
              <h3 className="font-bold text-lg text-foreground">Free</h3>
              <p className="text-3xl font-bold text-foreground mt-2">{price(priceOf("free", "monthly", 0))}</p>
              <p className="text-xs text-muted-foreground mb-4">Forever free • No card needed</p>
              <ul className="space-y-2 text-xs text-muted-foreground mb-6 flex-1">
                <li className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-sky-500" /> Up to 100 items</li>
                <li className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-sky-500" /> Basic counter POS</li>
                <li className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-sky-500" /> Real-time profit tracking</li>
              </ul>
              <Button variant="outline" className="cta-btn-outline rounded-full w-full" asChild>
                <Link to="/signup">Start Free</Link>
              </Button>
            </div>
            <div className="premium-card card-glow-indigo p-6 rounded-2xl flex flex-col border-sky-500/40 ring-1 ring-sky-500/20">
              <h3 className="font-bold text-lg text-foreground">Standard</h3>
              <p className="text-3xl font-bold text-sky-600 dark:text-sky-400 mt-2">{price(priceOf("standard", "monthly", 9.99))}</p>
              <p className="text-xs text-muted-foreground mb-4">per month • For single-branch pharmacies</p>
              <ul className="space-y-2 text-xs text-muted-foreground mb-6 flex-1">
                <li className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-sky-500" /> Up to 1,000 items</li>
                <li className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-sky-500" /> Staff &amp; cashier permissions</li>
                <li className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-sky-500" /> Store credit &amp; supplier portal</li>
              </ul>
              <Button className="cta-btn rounded-full w-full" asChild>
                <Link to="/checkout?plan=standard&period=monthly">Choose Standard</Link>
              </Button>
            </div>
            <div className="premium-card card-glow-violet p-6 rounded-2xl flex flex-col">
              <h3 className="font-bold text-lg text-foreground">Premium</h3>
              <p className="text-3xl font-bold text-foreground mt-2">{price(priceOf("premium", "monthly", 19.99))}</p>
              <p className="text-xs text-muted-foreground mb-4">per month • Full batch &amp; expiry control</p>
              <ul className="space-y-2 text-xs text-muted-foreground mb-6 flex-1">
                <li className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-primary" /> Unlimited medicines &amp; SKUs</li>
                <li className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-primary" /> Batch &amp; expiry tracking</li>
                <li className="flex items-center gap-2"><Check className="h-3.5 w-3.5 text-primary" /> Multi-branch &amp; advanced analytics</li>
              </ul>
              <Button variant="outline" className="cta-btn-outline rounded-full w-full" asChild>
                <Link to="/checkout?plan=premium&period=monthly">Choose Premium</Link>
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* Pharmacy FAQ */}
      <section className="py-12 sm:py-16 bg-muted/25">
        <div className="container mx-auto px-4 sm:px-6 max-w-2xl">
          <h2 className="text-2xl sm:text-3xl font-display font-bold text-center text-foreground mb-8">
            Pharmacy Questions, Answered
          </h2>
          <Accordion type="single" collapsible value={openFaq} onValueChange={setOpenFaq} className="space-y-3">
            {pharmacyFaqs.map((item, i) => (
              <AccordionItem key={item.q} value={`faq-${i}`} className="glass-card card-glow-sky px-5 border">
                <AccordionTrigger className="text-sm font-semibold text-left hover:no-underline">
                  {item.q}
                </AccordionTrigger>
                <AccordionContent className="text-sm text-muted-foreground leading-relaxed">
                  {item.a}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </section>

      <CTASection />
    </Layout>
  );
};

export default Pharmacies;

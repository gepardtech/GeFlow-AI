import { Component, ReactNode, useEffect, useMemo, useState } from "react";
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import {
  CardCvcElement,
  CardExpiryElement,
  CardNumberElement,
  Elements,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js";
import { AlertCircle, ArrowRight, CreditCard, Loader2, Lock, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import type { CaptureResult } from "./PayPalPayment";

interface StripeCardSectionProps {
  publishableKey: string;
  plan: string;
  cycle: string;
  amount: number;
  couponCode?: string | null;
  referralCode?: string | null;
  email?: string;
  fullName?: string;
  ensureAuth: () => Promise<boolean>;
  onSuccess: (result: CaptureResult) => void;
  ctaLabel: string;
  priceLabel: string;
  isRenewal?: boolean;
}

const stripePromiseCache = new Map<string, Promise<Stripe | null>>();

function getStripePromise(publishableKey: string): Promise<Stripe | null> {
  let cached = stripePromiseCache.get(publishableKey);
  if (!cached) {
    cached = loadStripe(publishableKey).catch(() => null);
    stripePromiseCache.set(publishableKey, cached);
  }
  return cached;
}

async function getBearerToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) {
    throw new Error("Please sign in to your account before completing payment.");
  }
  return token;
}

function readDocumentDarkMode(): boolean {
  if (typeof document === "undefined") return false;
  const root = document.documentElement;
  const body = document.body;
  return (
    root.classList.contains("dark") ||
    body?.classList.contains("dark") ||
    root.getAttribute("data-theme") === "dark"
  );
}

function useIsDarkMode(): boolean {
  const [isDark, setIsDark] = useState(readDocumentDarkMode);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    const body = document.body;
    const update = () => setIsDark(readDocumentDarkMode());
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ["class", "data-theme"] });
    if (body) {
      observer.observe(body, { attributes: true, attributeFilter: ["class", "data-theme"] });
    }
    return () => observer.disconnect();
  }, []);

  return isDark;
}

class StripeSectionErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  state = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error) {
    return {
      hasError: true,
      message: error?.message || "Stripe card checkout could not be initialized.",
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-700 dark:text-amber-300 flex items-start gap-2.5">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Stripe card form unavailable</p>
            <p className="mt-0.5">{this.state.message}</p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const StripeCardForm = ({
  plan,
  cycle,
  couponCode,
  referralCode,
  email,
  fullName,
  ensureAuth,
  onSuccess,
  ctaLabel,
  priceLabel,
  isRenewal = false,
  stripeLoadFailed,
}: Omit<StripeCardSectionProps, "publishableKey"> & { stripeLoadFailed: boolean }) => {
  const stripe = useStripe();
  const elements = useElements();
  const { toast } = useToast();
  const isDark = useIsDarkMode();

  const [busy, setBusy] = useState(false);
  const [numberReady, setNumberReady] = useState(false);
  const [numberComplete, setNumberComplete] = useState(false);
  const [expiryComplete, setExpiryComplete] = useState(false);
  const [cvcComplete, setCvcComplete] = useState(false);
  const [cardHolderName, setCardHolderName] = useState(fullName || "");
  const [recurringConsent, setRecurringConsent] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);
  const isRecurringCycle = cycle !== "lifetime";

  useEffect(() => {
    if (fullName && !cardHolderName) {
      setCardHolderName(fullName);
    }
  }, [fullName, cardHolderName]);

  const elementStyle = useMemo(
    () => ({
      style: {
        base: {
          fontSize: "15px",
          fontWeight: "500",
          color: isDark ? "#f8fafc" : "#0f172a",
          iconColor: isDark ? "#38bdf8" : "#0284c7",
          fontFamily: "Inter, system-ui, -apple-system, sans-serif",
          fontSmoothing: "antialiased",
          lineHeight: "24px",
          "::placeholder": {
            color: isDark ? "#64748b" : "#94a3b8",
          },
          "::selection": {
            color: isDark ? "#f8fafc" : "#0f172a",
            backgroundColor: isDark ? "#0284c7" : "#bae6fd",
          },
          ":-webkit-autofill": {
            color: isDark ? "#000000" : "#0f172a",
          },
        },
        complete: {
          color: isDark ? "#f8fafc" : "#0f172a",
          iconColor: isDark ? "#38bdf8" : "#0284c7",
          ":-webkit-autofill": {
            color: isDark ? "#000000" : "#0f172a",
          },
        },
        invalid: {
          color: "#ef4444",
          iconColor: "#ef4444",
        },
      },
    }),
    [isDark]
  );

  const cardNumberOptions = useMemo(
    () => ({
      ...elementStyle,
      showIcon: true,
      iconStyle: (isDark ? "solid" : "default") as "solid" | "default",
      disableLink: true,
      placeholder: "1234 5678 9012 3456",
    }),
    [elementStyle, isDark]
  );

  const cardExpiryOptions = useMemo(
    () => ({
      ...elementStyle,
      placeholder: "MM / YY",
    }),
    [elementStyle]
  );

  const cardCvcOptions = useMemo(
    () => ({
      ...elementStyle,
      placeholder: "CVC",
    }),
    [elementStyle]
  );

  const handlePayWithStripe = async () => {
    if (!stripe || !elements) {
      toast({
        title: "Stripe is loading",
        description: "Please wait a moment for the secure card form to initialize.",
        variant: "destructive",
      });
      return;
    }

    const cardNumberElement = elements.getElement(CardNumberElement);
    if (!cardNumberElement) {
      toast({
        title: "Card form unavailable",
        description: "Please reload and try again.",
        variant: "destructive",
      });
      return;
    }

    if (!numberComplete || !expiryComplete || !cvcComplete) {
      const msg = !numberComplete
        ? "Please enter a valid card number."
        : !expiryComplete
        ? "Please enter your card expiration date (MM / YY)."
        : "Please enter your 3 or 4 digit security code (CVC).";
      setCardError(msg);
      toast({ title: "Incomplete card details", description: msg, variant: "destructive" });
      return;
    }

    setBusy(true);
    setCardError(null);
    try {
      const ok = await ensureAuth();
      if (!ok) {
        setBusy(false);
        return;
      }

      const token = await getBearerToken();
      const effectiveName = cardHolderName.trim() || fullName?.trim() || undefined;
      const createRes = await fetch("/api/checkout/create-order", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          gateway: "stripe",
          plan,
          cycle,
          couponCode: couponCode || null,
          referralCode: referralCode || null,
          fullName: effectiveName,
          currency: "USD",
          isRenewal: Boolean(isRenewal),
          recurringConsent: isRecurringCycle ? recurringConsent : false,
          consentSource: isRecurringCycle && recurringConsent ? "stripe_checkout_checkbox" : null,
        }),
      });
      const createJson = await createRes.json().catch(() => ({}));
      if (!createRes.ok || !createJson?.success || !createJson?.clientSecret) {
        throw new Error(createJson?.error || "Could not initialize Stripe checkout session.");
      }

      const confirmed = await stripe.confirmCardPayment(createJson.clientSecret as string, {
        payment_method: {
          card: cardNumberElement,
          billing_details: {
            name: effectiveName,
            email: email?.trim() || undefined,
          },
        },
      });

      if (confirmed.error) {
        throw new Error(confirmed.error.message || "Your card payment could not be confirmed.");
      }

      const paymentIntentId = confirmed.paymentIntent?.id || createJson.orderId;
      if (!paymentIntentId) {
        throw new Error("Missing Stripe payment confirmation reference.");
      }

      const verifyToken = await getBearerToken();
      const verifyRes = await fetch("/api/checkout/verify-payment", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${verifyToken}`,
        },
        body: JSON.stringify({
          orderId: paymentIntentId,
          plan,
          cycle,
          referralCode: referralCode || null,
          fullName: effectiveName,
        }),
      });
      const verifyJson = await verifyRes.json().catch(() => ({}));
      if (!verifyRes.ok || !verifyJson?.success || verifyJson?.status !== "COMPLETED") {
        throw new Error(verifyJson?.error || "Payment verification failed. No plan changes were made.");
      }

      let hasBusiness = Boolean(verifyJson.hasBusiness);
      const { data: { user } } = await supabase.auth.getUser();
      if (!hasBusiness && user) {
        const { count } = await supabase
          .from("businesses")
          .select("id", { count: "exact", head: true })
          .eq("owner_user_id", user.id);
        hasBusiness = (count ?? 0) > 0;
      }

      onSuccess({
        status: "COMPLETED",
        orderId: verifyJson.orderId || paymentIntentId,
        plan: verifyJson.plan || plan,
        cycle: verifyJson.cycle || cycle,
        amount: Number(verifyJson.amount || 0),
        currency: verifyJson.currency || "USD",
        method: verifyJson.method || "Stripe Card",
        payerEmail: verifyJson.payerEmail || user?.email || email || "",
        invoiceNumber: verifyJson.invoiceNumber || `INV-${String(paymentIntentId).slice(-8).toUpperCase()}`,
        hasBusiness,
      });
    } catch (err: any) {
      const msg = err?.message || "Card payment could not be completed.";
      setCardError(msg);
      toast({
        title: "Card payment failed",
        description: msg,
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  if (stripeLoadFailed) {
    return (
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-700 dark:text-amber-300 flex items-start gap-2.5">
        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold">Unable to load Stripe card input</p>
          <p className="mt-0.5">
            Verify your Stripe Publishable Key in Admin → Payment Settings or disable any browser blocker preventing js.stripe.com from loading.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-[10px] font-bold tracking-wider text-muted-foreground uppercase flex items-center gap-1.5">
          <CreditCard className="h-3.5 w-3.5 text-sky-500" />
          Card Details
        </span>
        <div className="flex items-center gap-1.5 text-[10px] font-bold tracking-wider">
          <span className="px-2 py-0.5 rounded bg-white dark:bg-[#0d1526] border border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300">VISA</span>
          <span className="px-2 py-0.5 rounded bg-white dark:bg-[#0d1526] border border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300">MC</span>
          <span className="px-2 py-0.5 rounded bg-white dark:bg-[#0d1526] border border-slate-200 dark:border-slate-700/80 text-slate-600 dark:text-slate-300">AMEX</span>
        </div>
      </div>

      {/* Cardholder Name */}
      <div>
        <label className="text-[10px] font-bold tracking-wider text-muted-foreground mb-1.5 block uppercase">
          Name on Card
        </label>
        <Input
          type="text"
          name="card_holder_label"
          value={cardHolderName}
          onChange={(e) => setCardHolderName(e.target.value)}
          placeholder="Full name as shown on card"
          autoComplete="off"
          data-lpignore="true"
          data-form-type="other"
          className="h-12 rounded-xl bg-white dark:bg-[#0d1526] border-slate-200 dark:border-slate-700/80 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus-visible:border-sky-500 focus-visible:ring-2 focus-visible:ring-sky-500/20"
        />
      </div>

      {/* Card Number */}
      <div>
        <label className="text-[10px] font-bold tracking-wider text-muted-foreground mb-1.5 block uppercase">
          Credit or Debit Card Number
        </label>
        <div className="stripe-field-shell relative min-h-[48px] w-full rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#0d1526] px-3.5 py-3 shadow-xs focus-within:border-sky-500 focus-within:ring-2 focus-within:ring-sky-500/20 transition-all">
          {!numberReady && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground pb-1">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-500" />
              <span>Loading secure card fields...</span>
            </div>
          )}
          <div className="w-full">
            <CardNumberElement
              onReady={() => setNumberReady(true)}
              onChange={(evt) => {
                setNumberComplete(Boolean(evt.complete));
                setCardError(evt.error ? evt.error.message : null);
              }}
              options={cardNumberOptions}
            />
          </div>
        </div>
      </div>

      {/* Expiry + CVC */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <div>
          <label className="text-[10px] font-bold tracking-wider text-muted-foreground mb-1.5 block uppercase">
            Expiration Date
          </label>
          <div className="stripe-field-shell min-h-[48px] w-full rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#0d1526] px-3.5 py-3 shadow-xs focus-within:border-sky-500 focus-within:ring-2 focus-within:ring-sky-500/20 transition-all">
            <CardExpiryElement
              onChange={(evt) => {
                setExpiryComplete(Boolean(evt.complete));
                setCardError(evt.error ? evt.error.message : null);
              }}
              options={cardExpiryOptions}
            />
          </div>
        </div>

        <div>
          <label className="text-[10px] font-bold tracking-wider text-muted-foreground mb-1.5 block uppercase">
            CVC / CVV
          </label>
          <div className="stripe-field-shell min-h-[48px] w-full rounded-xl border border-slate-200 dark:border-slate-700/80 bg-white dark:bg-[#0d1526] px-3.5 py-3 shadow-xs focus-within:border-sky-500 focus-within:ring-2 focus-within:ring-sky-500/20 transition-all">
            <CardCvcElement
              onChange={(evt) => {
                setCvcComplete(Boolean(evt.complete));
                setCardError(evt.error ? evt.error.message : null);
              }}
              options={cardCvcOptions}
            />
          </div>
        </div>
      </div>

      {isRecurringCycle && (
        <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-[#0d1526]/80 px-3.5 py-3 text-xs cursor-pointer select-none">
          <input
            type="checkbox"
            checked={recurringConsent}
            onChange={(e) => setRecurringConsent(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-sky-500 focus:ring-sky-500"
          />
          <span className="text-slate-700 dark:text-slate-300 leading-relaxed">
            <strong className="text-slate-900 dark:text-slate-100">Authorize automatic recurring renewals</strong> on this card for future{" "}
            <span className="uppercase font-semibold">{cycle}</span> billing cycles. Optional — if unchecked, your plan will expire at period end until you renew manually.
          </span>
        </label>
      )}

      {cardError && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-400 flex items-start gap-2">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{cardError}</span>
        </div>
      )}

      <Button
        type="button"
        onClick={handlePayWithStripe}
        disabled={busy || !stripe}
        className="cta-btn w-full h-14 rounded-full text-sm font-bold tracking-wider gap-2 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 shadow-lg shadow-sky-500/25 active:scale-[0.99]"
      >
        {busy ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Processing Card Payment...
          </>
        ) : (
          <>
            <Lock className="h-4 w-4" />
            {ctaLabel} • {priceLabel}
            <ArrowRight className="h-4 w-4" />
          </>
        )}
      </Button>

      <p className="text-[11px] font-semibold text-muted-foreground flex items-center justify-center gap-1.5 tracking-wider">
        <ShieldCheck className="h-4 w-4 text-sky-500 flex-shrink-0" />
        <span>POWERED BY STRIPE • PCI-DSS LEVEL 1 ENCRYPTED</span>
      </p>
    </div>
  );
};

export const StripeCardSection = (props: StripeCardSectionProps) => {
  const [stripeLoadFailed, setStripeLoadFailed] = useState(false);

  const stripePromise = useMemo(
    () => getStripePromise(props.publishableKey),
    [props.publishableKey]
  );

  useEffect(() => {
    let active = true;
    setStripeLoadFailed(false);
    stripePromise.then((instance) => {
      if (active && !instance) {
        setStripeLoadFailed(true);
      }
    });
    return () => {
      active = false;
    };
  }, [stripePromise]);

  return (
    <StripeSectionErrorBoundary>
      <Elements stripe={stripePromise}>
        <StripeCardForm {...props} stripeLoadFailed={stripeLoadFailed} />
      </Elements>
    </StripeSectionErrorBoundary>
  );
};

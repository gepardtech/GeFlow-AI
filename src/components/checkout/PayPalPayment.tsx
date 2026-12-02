import { Component, ReactNode, useState } from "react";
import {
  PayPalButtons,
  PayPalCardFieldsProvider,
  PayPalNumberField,
  PayPalExpiryField,
  PayPalCVVField,
  usePayPalCardFields,
  usePayPalScriptReducer,
} from "@paypal/react-paypal-js";
import { ArrowRight, ShieldCheck, Lock, Loader2, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";

export interface CaptureResult {
  status: string;
  orderId?: string;
  plan: string;
  cycle: string;
  amount: number;
  currency: string;
  method: string;
  payerEmail: string;
  invoiceNumber: string;
  hasBusiness: boolean;
}

interface Props {
  plan: string;
  cycle: string;
  amount: number;
  couponCode?: string | null;
  referralCode?: string | null;
  email?: string;
  fullName?: string;
  /** Creates/authenticates the account. Must resolve true before payment starts. */
  ensureAuth: () => Promise<boolean>;
  onSuccess: (result: CaptureResult) => void;
  ctaLabel: string;
  priceLabel: string;
}

async function getBearerToken(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  if (!token) {
    throw new Error("Please sign in to your account before completing payment.");
  }
  return token;
}

const createOrder = async (
  plan: string,
  cycle: string,
  coupon?: string | null,
  referralCode?: string | null,
  fullName?: string
): Promise<string> => {
  const token = await getBearerToken();
  const res = await fetch("/api/checkout/create-order", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      plan,
      cycle,
      couponCode: coupon || null,
      referralCode: referralCode || null,
      fullName: fullName || undefined,
      currency: "USD",
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.success || !json?.orderId) {
    throw new Error(json?.error || "Could not create verified checkout order. Please try again.");
  }
  return json.orderId as string;
};

const captureOrder = async (
  orderId: string,
  plan: string,
  cycle: string,
  referralCode?: string | null,
  fullName?: string
): Promise<CaptureResult> => {
  const token = await getBearerToken();
  const res = await fetch("/api/checkout/verify-payment", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      orderId,
      plan,
      cycle,
      referralCode: referralCode || null,
      fullName: fullName || undefined,
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.success || json?.status !== "COMPLETED") {
    throw new Error(json?.error || "Payment verification failed. No plan changes were made.");
  }

  let hasBusiness = Boolean(json.hasBusiness);
  const { data: { user } } = await supabase.auth.getUser();
  if (!hasBusiness && user) {
    const { count } = await supabase
      .from("businesses")
      .select("id", { count: "exact", head: true })
      .eq("owner_user_id", user.id);
    hasBusiness = (count ?? 0) > 0;
  }

  return {
    status: "COMPLETED",
    orderId: json.orderId || orderId,
    plan: json.plan || plan,
    cycle: json.cycle || cycle,
    amount: Number(json.amount || 0),
    currency: json.currency || "USD",
    method: json.method || "PayPal",
    payerEmail: json.payerEmail || user?.email || "",
    invoiceNumber: json.invoiceNumber || `INV-${orderId.slice(-8).toUpperCase()}`,
    hasBusiness,
  };
};

/* --------------------------- Card submit button --------------------------- */
const CardSubmit = ({ ctaLabel, priceLabel, busy, setBusy }: {
  ctaLabel: string; priceLabel: string; busy: boolean; setBusy: (v: boolean) => void;
}) => {
  const { cardFieldsForm } = usePayPalCardFields();
  const { toast } = useToast();

  const submit = async () => {
    if (!cardFieldsForm) return;
    const state = await cardFieldsForm.getState();
    if (!state.isFormValid) {
      toast({ title: "Check your card details", description: "Please complete all card fields.", variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      await cardFieldsForm.submit();
    } catch (e) {
      setBusy(false);
      toast({ title: "Payment failed", description: (e as Error).message, variant: "destructive" });
    }
  };

  return (
    <div className="space-y-4 pt-2">
      <Button
        type="button"
        onClick={submit}
        disabled={busy}
        className="cta-btn w-full h-14 rounded-full text-sm font-bold tracking-wider gap-2 bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 shadow-lg shadow-sky-500/25 active:scale-[0.99]"
      >
        {busy ? (
          "PROCESSING TRANSACTION..."
        ) : (
          <>
            <Lock className="h-4 w-4" />
            {ctaLabel} • {priceLabel}
            <ArrowRight className="h-4 w-4" />
          </>
        )}
      </Button>
      <div className="flex items-center justify-center gap-2 text-[11px] font-semibold text-muted-foreground tracking-wider">
        <ShieldCheck className="h-4 w-4 text-sky-500 flex-shrink-0" />
        <span>PCI-DSS LEVEL 1 COMPLIANT • 256-BIT SSL ENCRYPTED</span>
      </div>
    </div>
  );
};

class PayPalSectionErrorBoundary extends Component<
  { children: ReactNode; fallbackMessage: string },
  { hasError: boolean; errorMsg: string }
> {
  state = { hasError: false, errorMsg: "" };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, errorMsg: error?.message || "PayPal checkout could not be initialized." };
  }

  componentDidCatch(error: Error) {
    console.warn("PayPal payment widget notice:", error?.message || error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-700 dark:text-amber-300 flex items-start gap-2.5">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">Payment form unavailable</p>
            <p>{this.props.fallbackMessage}</p>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/* ------------------------------ Card section ------------------------------ */
export const PayPalCardSection = ({
  plan,
  cycle,
  couponCode,
  referralCode,
  fullName,
  ensureAuth,
  onSuccess,
  ctaLabel,
  priceLabel,
}: Props) => {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [{ isPending, isRejected, isResolved }] = usePayPalScriptReducer();

  if (isPending || !isResolved && !isRejected) {
    return (
      <div className="py-8 flex items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin text-sky-500" />
        <span>Loading secure card checkout...</span>
      </div>
    );
  }

  if (isRejected) {
    return (
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-700 dark:text-amber-300 flex items-start gap-2.5">
        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold">Unable to connect to PayPal checkout</p>
          <p className="mt-0.5">Verify your PayPal Client ID in Admin → Payment Settings or check your connection.</p>
        </div>
      </div>
    );
  }

  if (isResolved && typeof window !== "undefined" && !(window as any).paypal?.CardFields) {
    return (
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-700 dark:text-amber-300 flex items-start gap-2.5">
        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold">Direct Card Fields unavailable on this PayPal account</p>
          <p className="mt-0.5">Switch to "Pay with PayPal" above to pay with your debit/credit card or PayPal wallet safely.</p>
        </div>
      </div>
    );
  }

  return (
    <PayPalSectionErrorBoundary fallbackMessage="Card payment fields could not initialize. Please switch to 'Pay with PayPal' or verify your gateway credentials.">
    <div className="space-y-4">
      <PayPalCardFieldsProvider
        createOrder={async () => {
          const ok = await ensureAuth();
          if (!ok) throw new Error("Account details are required");
          return createOrder(plan, cycle, couponCode, referralCode, fullName);
        }}
        onApprove={async (data) => {
          try {
            const result = await captureOrder(data.orderID, plan, cycle, referralCode, fullName);
            onSuccess(result);
          } catch (e) {
            toast({ title: "Payment failed", description: (e as Error).message, variant: "destructive" });
          } finally {
            setBusy(false);
          }
        }}
        onError={(err) => {
          setBusy(false);
          toast({ title: "Payment failed", description: String((err as any)?.message ?? err), variant: "destructive" });
        }}
        style={{
          input: {
            "font-size": "15px",
            "font-family": "Inter, system-ui, sans-serif",
            padding: "12px 14px",
            color: "currentColor",
          },
        }}
      >
        <div>
          <label className="text-[10px] font-bold tracking-wider text-muted-foreground mb-2 block uppercase">
            Credit or Debit Card Number
          </label>
          <div className="paypal-field rounded-xl border border-input bg-background/80 dark:bg-muted/40 hover:border-primary/50 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20 px-3 transition-all">
            <PayPalNumberField />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="text-[10px] font-bold tracking-wider text-muted-foreground mb-2 block uppercase">
              Expiration Date
            </label>
            <div className="paypal-field rounded-xl border border-input bg-background/80 dark:bg-muted/40 hover:border-primary/50 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20 px-3 transition-all">
              <PayPalExpiryField />
            </div>
          </div>
          <div>
            <label className="text-[10px] font-bold tracking-wider text-muted-foreground mb-2 block uppercase">
              CVC / CVV
            </label>
            <div className="paypal-field rounded-xl border border-input bg-background/80 dark:bg-muted/40 hover:border-primary/50 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/20 px-3 transition-all">
              <PayPalCVVField />
            </div>
          </div>
        </div>

        <CardSubmit ctaLabel={ctaLabel} priceLabel={priceLabel} busy={busy} setBusy={setBusy} />
      </PayPalCardFieldsProvider>
    </div>
    </PayPalSectionErrorBoundary>
  );
};

/* ----------------------------- PayPal buttons ----------------------------- */
export const PayPalWalletSection = ({
  plan,
  cycle,
  couponCode,
  referralCode,
  fullName,
  ensureAuth,
  onSuccess,
  payerEmail,
  priceLabel,
}: Props & { payerEmail?: string }) => {
  const { toast } = useToast();
  const [{ isPending, isRejected }] = usePayPalScriptReducer();

  if (isPending) {
    return (
      <div className="py-8 flex items-center justify-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin text-sky-500" />
        <span>Connecting to PayPal...</span>
      </div>
    );
  }

  if (isRejected) {
    return (
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-700 dark:text-amber-300 flex items-start gap-2.5">
        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold">PayPal checkout unavailable</p>
          <p className="mt-0.5">Verify your PayPal REST Client ID in Admin → Payment Settings or disable ad-blockers for PayPal.</p>
        </div>
      </div>
    );
  }

  return (
    <PayPalSectionErrorBoundary fallbackMessage="PayPal Instant Checkout could not be rendered. Please check gateway configuration in Admin → Payment Settings.">
    <div className="space-y-4 pt-1">
      <div className="rounded-2xl border border-border/80 bg-card/60 dark:bg-card/40 backdrop-blur-sm p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-3 pb-3 border-b border-border/60">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 rounded-lg bg-primary/10 dark:bg-primary/20 flex items-center justify-center flex-shrink-0">
              <ShieldCheck className="h-4 w-4 text-primary" />
            </div>
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-foreground">PayPal Instant Checkout</p>
              <p className="text-[11px] text-muted-foreground">Authorize with your PayPal account balance or linked cards</p>
            </div>
          </div>
          <div className="text-right flex-shrink-0">
            <span className="text-xs font-bold text-primary">{priceLabel}</span>
          </div>
        </div>

        {payerEmail ? (
          <div className="rounded-lg bg-muted/60 dark:bg-muted/30 p-3 border border-border/50 text-xs text-muted-foreground flex items-center justify-between gap-2">
            <span>Billing account:</span>
            <span className="font-semibold text-foreground truncate max-w-[220px]">{payerEmail}</span>
          </div>
        ) : null}

        <div className="paypal-btn-wrapper relative z-10 w-full min-h-[48px]">
          <PayPalButtons
            style={{ layout: "vertical", shape: "pill", color: "gold", height: 48, label: "paypal" }}
            createOrder={async () => {
              const ok = await ensureAuth();
              if (!ok) throw new Error("Account details are required");
              return createOrder(plan, cycle, couponCode, referralCode, fullName);
            }}
            onApprove={async (data) => {
              try {
                const result = await captureOrder(data.orderID, plan, cycle, referralCode, fullName);
                onSuccess(result);
              } catch (e) {
                toast({ title: "Payment failed", description: (e as Error).message, variant: "destructive" });
              }
            }}
            onCancel={() => {
              toast({
                title: "Payment cancelled",
                description: "No charges were made and your plan remains unchanged.",
              });
            }}
            onError={(err) => {
              toast({ title: "PayPal error", description: String((err as any)?.message ?? err), variant: "destructive" });
            }}
          />
        </div>

        <p className="text-center text-[11px] text-muted-foreground">
          Click above to authenticate in a secure PayPal popup. You will review the <span className="font-semibold text-foreground">{priceLabel}</span> total before completing.
        </p>
      </div>

      <div className="flex items-center justify-center gap-2 text-[11px] font-semibold text-muted-foreground tracking-wider pt-1">
        <ShieldCheck className="h-4 w-4 text-primary flex-shrink-0" />
        <span>PCI-DSS LEVEL 1 COMPLIANT • 256-BIT SSL ENCRYPTED</span>
      </div>
    </div>
    </PayPalSectionErrorBoundary>
  );
};


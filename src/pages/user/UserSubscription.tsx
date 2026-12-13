import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  Crown,
  Zap,
  Box,
  Check,
  ArrowUpRight,
  ArrowRight,
  CreditCard,
  FileText,
  Download,
  Loader2,
  Settings,
  ShieldCheck,
  ShieldAlert,
  Tag,
  AlertCircle,
  Clock,
  Sparkles,
  Plus,
  RefreshCw,
  Wallet,
  Trash2,
  ExternalLink,
  Mail,
} from "lucide-react";
import UserPanelGate from "@/components/UserPanelGate";
import { usePlan } from "@/hooks/usePlan";
import { usePricingPlans } from "@/hooks/usePricingPlans";
import { useActiveBusiness } from "@/hooks/useActiveBusiness";
import { Skeleton } from "@/components/ui/skeleton";
import { usePlatformSettings } from "@/components/PlatformSettingsProvider";
import { useMoney } from "@/lib/currency";
import { usePaymentGateways } from "@/hooks/usePaymentGateways";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  clearPendingBusinessOnboarding,
  clearStoredReferralCode,
  fetchAuthoritativeUserBusinessStatus,
  isAdminEmail,
  markPendingBusinessOnboarding,
} from "@/lib/onboardingRedirect";
import {
  validateCoupon,
  getPendingCoupon,
  clearPendingCoupon,
} from "@/lib/couponHelper";
import { PayPalScriptProvider } from "@paypal/react-paypal-js";
import { PayPalCardSection, PayPalWalletSection, CaptureResult } from "@/components/checkout/PayPalPayment";
import { StripeCardSection } from "@/components/checkout/StripePayment";
import jsPDF from "jspdf";

interface InvoiceRecord {
  id: string;
  invoice_number: string;
  client_name: string;
  billing_email: string;
  plan: string;
  payment_method: string;
  amount: number;
  status: string;
  issue_date: string;
}

interface SavedPaymentMethod {
  id?: string;
  type?: "card" | "paypal";
  brand?: string;
  last4?: string;
  expMonth?: string;
  expYear?: string;
  holderName?: string;
  paypalEmail?: string;
  source?: "user_manual" | "checkout";
}

const detectCardBrand = (digits: string): "VISA" | "Mastercard" | "American Express" | "Discover" | "Card" => {
  const clean = digits.replace(/\D/g, "");
  if (/^4/.test(clean)) return "VISA";
  if (/^(5[1-5]|2[2-7])/.test(clean)) return "Mastercard";
  if (/^3[47]/.test(clean)) return "American Express";
  if (/^(6011|65|64[4-9]|622)/.test(clean)) return "Discover";
  return "Card";
};

const formatBrandedInvoiceNumber = (rawNumber: string, prefixSetting?: string | null): string => {
  const cleanRaw = String(rawNumber || "").trim();
  const cleanPrefix = String(prefixSetting || "").trim().replace(/-+$/, "");
  if (!cleanPrefix) return cleanRaw;
  if (/^INV-/i.test(cleanRaw) && cleanPrefix.toUpperCase() !== "INV") {
    return `${cleanPrefix}-${cleanRaw.replace(/^INV-/i, "")}`;
  }
  return cleanRaw;
};

const loadImageAsPngDataUrl = (src?: string | null): Promise<{ dataUrl: string; width: number; height: number } | null> => {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    if (!src.startsWith("data:") && !src.startsWith("/")) {
      img.crossOrigin = "anonymous";
    }
    const timer = setTimeout(() => resolve(null), 4000);
    img.onload = () => {
      clearTimeout(timer);
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth || 200;
        canvas.height = img.naturalHeight || 80;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0);
        resolve({
          dataUrl: canvas.toDataURL("image/png"),
          width: canvas.width,
          height: canvas.height,
        });
      } catch {
        resolve(src.startsWith("data:image/png") ? { dataUrl: src, width: 200, height: 80 } : null);
      }
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
};

export const UserSubscription = () => {
  const [searchParams] = useSearchParams();
  const { planId, rawPlan, paidTier, planCycle, plan: planSummary, fullName, email, userId, refreshPlan } = usePlan();
  const { plans: livePricing, loading: pricingLoading, priceOf, ctaTextOf, badgeOf, isPopular } = usePricingPlans();
  const { activeBusiness } = useActiveBusiness();
  const { settings } = usePlatformSettings();
  const { price: fx } = useMoney({ scope: "platform" });
  const { toast } = useToast();

  const [billingCycle, setBillingCycle] = useState<"monthly" | "yearly" | "lifetime">("monthly");
  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [loadingInvoices, setLoadingInvoices] = useState(true);
  const [activeSub, setActiveSub] = useState<any>(null);
  const [lifecycleSummary, setLifecycleSummary] = useState<any>(null);
  const [isRenewalCheckout, setIsRenewalCheckout] = useState(false);

  const {
    paypalClientId,
    paypal,
    loading: gatewaysLoading,
    paypalCardFieldsSupported,
    paypalConfigReason,
    stripeEnabled,
    stripePublishableKey,
    stripeConfigReason,
  } = usePaymentGateways();
  const isPaypalEnabled = paypal ? paypal.enabled : true;

  // Real payment method state — only real methods; never fake demo/fluffy cards
  const [paymentCard, setPaymentCard] = useState<SavedPaymentMethod | null>(null);
  const [loadingPaymentMethod, setLoadingPaymentMethod] = useState(true);

  // Modal States
  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false);
  const [manageModalOpen, setManageModalOpen] = useState(false);
  const [cardModalOpen, setCardModalOpen] = useState(false);
  const [selectedPlanKey, setSelectedPlanKey] = useState<string>("premium");

  // Upgrade Form State
  const [couponCode, setCouponCode] = useState("");
  const [couponDiscount, setCouponDiscount] = useState<number>(0);
  const [couponApplied, setCouponApplied] = useState(false);
  const [appliedCouponData, setAppliedCouponData] = useState<{
    code: string;
    label: string;
    amount: number;
    discountType: "percent" | "amount";
    discountValue: number;
    isAnnouncementPromo?: boolean;
  } | null>(null);
  const [validatingCoupon, setValidatingCoupon] = useState(false);
  const [upgradeReferralCode, setUpgradeReferralCode] = useState(() => {
    try {
      const fromUrl = searchParams.get("ref") || searchParams.get("referral") || "";
      const stored = localStorage.getItem("geflow_referral_code") || "";
      return (fromUrl || stored).trim().toUpperCase();
    } catch {
      return "";
    }
  });
  const [upgradeReferralApplied, setUpgradeReferralApplied] = useState<{
    code: string;
    discountBps: number;
    discountAmountCents: number;
    label: string;
  } | null>(null);
  const [upgradeReferralError, setUpgradeReferralError] = useState("");
  const [validatingReferral, setValidatingReferral] = useState(false);
  const [upgradeCheckoutTab, setUpgradeCheckoutTab] = useState<"card" | "paypal">("card");
  const [upgradeBusy, setUpgradeBusy] = useState(false);
  const [selectedCycleForUpgrade, setSelectedCycleForUpgrade] = useState<"monthly" | "yearly" | "lifetime">("monthly");

  // Payment Method Modal Form State (Synced with Checkout & Admin Gateways)
  const [paymentMethodType, setPaymentMethodType] = useState<"card" | "paypal">("card");
  const [paypalEmailInput, setPaypalEmailInput] = useState("");
  const [cardName, setCardName] = useState("");
  const [cardNumber, setCardNumber] = useState("");
  const [cardExp, setCardExp] = useState("");
  const [cardCvc, setCardCvc] = useState("");
  const [cardZip, setCardZip] = useState("");
  const [savingCard, setSavingCard] = useState(false);
  const [removingPaymentMethod, setRemovingPaymentMethod] = useState(false);

  // Renewal email reminder states
  const [reminderSending, setReminderSending] = useState(false);
  const [reminderSent, setReminderSent] = useState(false);
  const autoRenewalReminderSentRef = React.useRef(false);
  const userRemovedReferralRef = React.useRef(false);

  // Sync form inputs when editing existing payment card
  useEffect(() => {
    if (paymentCard?.type === "card") {
      setPaymentMethodType("card");
      setCardName(paymentCard.holderName || "");
      setCardNumber(paymentCard.last4 ? `•••• •••• •••• ${paymentCard.last4}` : "");
      setCardExp(paymentCard.expMonth && paymentCard.expYear ? `${paymentCard.expMonth}/${paymentCard.expYear}` : "");
    } else if (paymentCard?.type === "paypal") {
      setPaymentMethodType("paypal");
      setPaypalEmailInput(paymentCard.paypalEmail || "");
    } else {
      setCardName("");
      setCardNumber("");
      setCardExp("");
      setCardCvc("");
      setCardZip("");
      setPaypalEmailInput("");
    }
  }, [paymentCard]);

  // Load real user payment method from backend
  const loadPaymentMethod = useCallback(async (activeUserId: string) => {
    if (!activeUserId) return;
    setLoadingPaymentMethod(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      const res = await fetch(`/api/user/subscription/payment-method?userId=${encodeURIComponent(activeUserId)}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (res.ok) {
        const json = await res.json();
        if (json.success && json.paymentMethod) {
          const pm = json.paymentMethod;
          setPaymentCard({
            id: pm.id,
            type: pm.type,
            brand: pm.card?.brand,
            last4: pm.card?.last4,
            expMonth: pm.card?.expMonth,
            expYear: pm.card?.expYear,
            holderName: pm.card?.holderName,
            paypalEmail: pm.paypal?.email,
            source: pm.source,
          });
          setLoadingPaymentMethod(false);
          return;
        }
      }
      setPaymentCard(null);
    } catch (err) {
      console.warn("Notice loading user payment method:", err);
      setPaymentCard(null);
    } finally {
      setLoadingPaymentMethod(false);
    }
  }, []);

  // Manage Subscription State (Authoritative server state — default false until explicitly authorized)
  const [autoRenew, setAutoRenew] = useState(false);
  const [savingManage, setSavingManage] = useState(false);
  const [expiryNotificationDismissed, setExpiryNotificationDismissed] = useState(false);

  const handleToggleAutoRenew = async (val: boolean) => {
    const hasStripeRecurringMethod = Boolean(
      lifecycleSummary?.subscription?.provider === "stripe" &&
        lifecycleSummary?.subscription?.providerCustomerId &&
        lifecycleSummary?.subscription?.providerPaymentMethodId
    );

    if (val && !hasStripeRecurringMethod) {
      setAutoRenew(false);
      toast({
        title: "Card Authorization Required for Auto-Renew",
        description:
          "Complete a Stripe card renewal with recurring billing enabled to turn on automatic renewals.",
      });
      if (manageModalOpen) {
        setManageModalOpen(false);
      }
      openRenewNowModal();
      return false;
    }

    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      const effectiveUid = userId || sessionData?.session?.user?.id;
      if (!token || !effectiveUid) {
        throw new Error("Please sign in again to change auto-renewal.");
      }

      const res = await fetch("/api/user/subscription/auto-renew", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          userId: effectiveUid,
          autoRenew: val,
          recurringConsent: val ? true : false,
          consentSource: "user_subscription_toggle",
        }),
      });
      const rawText = await res.text();
      let json: any = {};
      try {
        json = rawText ? JSON.parse(rawText) : {};
      } catch {
        json = {};
      }
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || rawText || "Could not update auto-renew preference.");
      }

      setAutoRenew(Boolean(json.subscription?.autoRenew));
      await loadSubscriptionData();
      toast({
        title: val ? "Auto-Renew Enabled" : "Auto-Renew Disabled",
        description:
          json.message ||
          (val
            ? "Your plan will automatically renew on the next billing date."
            : "Automatic charges are off. Access remains active until your paid period ends."),
      });
      return true;
    } catch (err: any) {
      setAutoRenew(Boolean(lifecycleSummary?.subscription?.autoRenew));
      toast({
        title: "Auto-Renew Update Failed",
        description: err?.message || "Could not update auto-renewal.",
        variant: "destructive",
      });
      return false;
    }
  };

  // Load real subscription, lifecycle & invoice records from backend + Supabase
  const loadSubscriptionData = useCallback(async () => {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const user = sessionData?.session?.user;
      const token = sessionData?.session?.access_token;
      if (!user) return;

      // 1. Fetch user's authoritative lifecycle summary + latest subscription row
      const [{ data: subData }, lifecycleRes] = await Promise.all([
        supabase
          .from("subscriptions")
          .select("*")
          .eq("owner_user_id", user.id)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle(),
        token
          ? fetch(`/api/user/subscription/lifecycle?userId=${encodeURIComponent(user.id)}`, {
              headers: { Authorization: `Bearer ${token}` },
            })
              .then((r) => (r.ok ? r.json() : null))
              .catch(() => null)
          : Promise.resolve(null),
      ]);

      if (lifecycleRes?.success) {
        setLifecycleSummary(lifecycleRes);
        if (lifecycleRes.subscription) {
          setAutoRenew(Boolean(lifecycleRes.subscription.autoRenew));
        }
      }

      if (subData) {
        setActiveSub(subData);
        if (subData.cycle === "yearly") setBillingCycle("yearly");
        else if (subData.cycle === "lifetime") setBillingCycle("lifetime");
      } else if (lifecycleRes?.subscription) {
        const lr = lifecycleRes.subscription;
        setActiveSub({
          tier: lr.paidTier || lr.effectivePlan,
          cycle: lr.cycle,
          status: lr.status,
          next_billing_date: lr.expiryDate,
          created_at: lr.startDate,
          source: lr.source,
        });
        if (lr.cycle === "yearly") setBillingCycle("yearly");
        else if (lr.cycle === "lifetime") setBillingCycle("lifetime");
      }

      // Load user's real payment method (Card or PayPal)
      await loadPaymentMethod(user.id);

      // 2. Fetch user's invoices (direct Supabase first, then authenticated backend endpoint)
      let userInvoices: any[] = [];
      try {
        const { data: invData } = await supabase
          .from("invoices")
          .select("*")
          .or(`owner_user_id.eq.${user.id},billing_email.eq.${user.email}`)
          .order("created_at", { ascending: false });

        if (invData && invData.length > 0) {
          userInvoices = invData;
        }
      } catch {
        /* fallback below */
      }

      if (userInvoices.length === 0 && token) {
        try {
          const res = await fetch("/api/user/invoices", {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (res.ok) {
            const json = await res.json();
            if (json.success && Array.isArray(json.invoices) && json.invoices.length > 0) {
              userInvoices = json.invoices;
            }
          }
        } catch {
          /* ignore */
        }
      }

      if (userInvoices.length > 0) {
        setInvoices(userInvoices as InvoiceRecord[]);
      } else {
        setInvoices([]);
      }
    } catch (err) {
      console.error("Error loading subscription data:", err);
    } finally {
      setLoadingInvoices(false);
    }
  }, [fullName, planId, loadPaymentMethod]);

  useEffect(() => {
    loadSubscriptionData();

    const ch = supabase
      .channel(`user_subs_rt_${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "subscriptions" }, loadSubscriptionData)
      .on("postgres_changes", { event: "*", schema: "public", table: "invoices" }, loadSubscriptionData)
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, loadSubscriptionData)
      .subscribe();

    return () => {
      supabase.removeChannel(ch);
    };
  }, [loadSubscriptionData]);

  // Current Plan Details
  const currentPlanNormalized = (planId || "free").toLowerCase();
  const effectiveTier = useMemo(() => {
    const raw = (rawPlan || "").toLowerCase();
    const tier = (paidTier || "").toLowerCase();
    if (tier === "standard" || raw.includes("standard")) return "standard";
    if (tier === "premium" || raw.includes("premium") || raw === "pro" || raw.startsWith("pro_")) return "premium";
    if (currentPlanNormalized === "lifetime") return "lifetime";
    return currentPlanNormalized;
  }, [rawPlan, paidTier, currentPlanNormalized]);

  const lifecycleRec = lifecycleSummary?.subscription || null;
  const effectiveExpiryIso = lifecycleRec?.expiryDate || activeSub?.next_billing_date || null;

  const activeCycleIsLifetime =
    currentPlanNormalized === "lifetime" ||
    planCycle === "lifetime" ||
    activeSub?.cycle === "lifetime" ||
    lifecycleRec?.cycle === "lifetime" ||
    lifecycleRec?.status === "lifetime" ||
    String(activeSub?.tier || "").toLowerCase().includes("lifetime") ||
    (rawPlan || "").toLowerCase().includes("lifetime");

  const currentPlanDisplayName = useMemo(() => {
    const raw = (rawPlan || "").toLowerCase();
    if (raw === "standard_lifetime" || (activeCycleIsLifetime && effectiveTier === "standard")) {
      return "Standard Lifetime Plan";
    }
    if (raw === "premium_lifetime" || (activeCycleIsLifetime && effectiveTier === "premium")) {
      return "Premium Lifetime Plan";
    }
    if (raw === "unlimited" || currentPlanNormalized === "lifetime" || activeCycleIsLifetime) {
      return "Lifetime VIP Plan";
    }
    if (effectiveTier === "premium") return "Premium Plan";
    if (effectiveTier === "standard") return "Standard Plan";
    if (planSummary?.label && planSummary.label !== "Free") {
      return `${planSummary.label} Plan`;
    }
    return "Free Plan";
  }, [rawPlan, activeCycleIsLifetime, effectiveTier, currentPlanNormalized, planSummary?.label]);

  const planPricing = useMemo(() => {
    const freeRow = livePricing.find((p) => p.plan_key === "free");
    const stdRow = livePricing.find((p) => p.plan_key === "standard");
    const premRow = livePricing.find((p) => p.plan_key === "premium");

    return {
      free: {
        monthly: freeRow?.monthly_price ?? 0,
        yearly: freeRow?.yearly_price ?? 0,
      },
      standard: {
        monthly: stdRow?.monthly_price ?? 9.99,
        yearly: stdRow?.yearly_price ?? 49.99,
      },
      premium: {
        monthly: premRow?.monthly_price ?? 19.99,
        yearly: premRow?.yearly_price ?? 149.99,
      },
    };
  }, [livePricing]);

  const isTrialAccess =
    lifecycleRec?.status === "trialing" ||
    activeSub?.status === "trialing" ||
    Boolean(lifecycleRec?.isTrial);
  const isCustomCycle =
    activeSub?.cycle === "custom" ||
    lifecycleRec?.cycle === "custom" ||
    planCycle === "custom";

  const activeCycleDisplay = useMemo(() => {
    if (activeCycleIsLifetime) {
      return "LIFETIME";
    }
    if (isTrialAccess) {
      return lifecycleRec?.customDurationLabel
        ? `TRIAL (${String(lifecycleRec.customDurationLabel).toUpperCase()})`
        : "TRIAL ACCESS";
    }
    if (isCustomCycle && lifecycleRec?.customDurationLabel) {
      return `CUSTOM (${String(lifecycleRec.customDurationLabel).toUpperCase()})`;
    }
    if (activeSub?.source === "admin_manual" || activeSub?.payment_method === "Admin Manual Assignment" || activeSub?.payment_method?.toLowerCase()?.includes("admin")) {
      return "ADMIN ASSIGNED";
    }
    if (activeSub?.cycle === "yearly" || planCycle === "yearly") {
      return "ANNUAL";
    }
    if (activeSub?.cycle === "monthly" || (currentPlanNormalized !== "free" && planCycle === "monthly")) {
      return "MONTHLY";
    }
    if (currentPlanNormalized === "free") {
      return "FREE TIER";
    }
    return "ACTIVE";
  }, [activeSub, activeCycleIsLifetime, isTrialAccess, isCustomCycle, lifecycleRec?.customDurationLabel, currentPlanNormalized, planCycle]);

  const currentRenewalRate = useMemo(() => {
    if (currentPlanNormalized === "free") return 0;
    if (activeCycleIsLifetime) return 0;
    if (activeSub?.source === "admin_manual" || activeSub?.payment_method === "Admin Manual Assignment" || activeSub?.payment_method?.toLowerCase()?.includes("admin")) {
      return 0;
    }
    const effCycle = activeSub?.cycle || (planCycle === "yearly" ? "yearly" : "monthly");
    if (currentPlanNormalized === "standard") {
      return effCycle === "yearly" ? planPricing.standard.yearly : planPricing.standard.monthly;
    }
    if (currentPlanNormalized === "premium") {
      return effCycle === "yearly" ? planPricing.premium.yearly : planPricing.premium.monthly;
    }
    return 0;
  }, [currentPlanNormalized, activeCycleIsLifetime, activeSub, planCycle, planPricing]);

  const nextAuditDate = useMemo(() => {
    if (activeCycleIsLifetime) return "LIFETIME (NEVER EXPIRES)";
    if (effectiveExpiryIso) {
      return new Date(effectiveExpiryIso).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      }).toUpperCase();
    }
    return "NONE SCHEDULED";
  }, [activeCycleIsLifetime, effectiveExpiryIso]);

  const localStartDateDisplay = useMemo(() => {
    const startIso = lifecycleRec?.startDate || activeSub?.created_at || null;
    if (!startIso) return "—";
    return new Date(startIso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  }, [lifecycleRec?.startDate, activeSub?.created_at]);

  const localExpiryDateDisplay = useMemo(() => {
    if (activeCycleIsLifetime) return "Lifetime — Never Expires";
    if (!effectiveExpiryIso) return "—";
    return new Date(effectiveExpiryIso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  }, [effectiveExpiryIso, activeCycleIsLifetime]);

  const isAdminManualPlan = useMemo(() => {
    return (
      lifecycleRec?.source === "admin_manual" ||
      activeSub?.source === "admin_manual" ||
      activeSub?.payment_method === "Admin Manual Assignment" ||
      activeSub?.payment_method === null ||
      activeSub?.payment_method?.toLowerCase()?.includes("admin") ||
      activeSub?.payment_method?.toLowerCase()?.includes("manual")
    );
  }, [lifecycleRec, activeSub]);

  const isRecurringPaidPlan = currentPlanNormalized !== "free" && !activeCycleIsLifetime;

  const daysRemaining = useMemo<number | null>(() => {
    if (activeCycleIsLifetime || currentPlanNormalized === "free" || !effectiveExpiryIso) {
      return null;
    }
    const diff = new Date(effectiveExpiryIso).getTime() - Date.now();
    if (!Number.isFinite(diff)) return null;
    return Math.ceil(diff / (1000 * 60 * 60 * 24));
  }, [activeCycleIsLifetime, effectiveExpiryIso, currentPlanNormalized]);

  const isNearExpiry =
    isRecurringPaidPlan &&
    daysRemaining !== null &&
    daysRemaining <= 7 &&
    daysRemaining >= -30;
  const isPlanExpired =
    !activeCycleIsLifetime &&
    (Boolean(lifecycleSummary?.isExpired) ||
      (currentPlanNormalized !== "free" && daysRemaining !== null && daysRemaining <= 0));
  const wasDowngradedOnExpiry =
    currentPlanNormalized === "free" &&
    Boolean(lifecycleRec?.previousPaidPlan && (lifecycleRec?.status === "expired" || lifecycleRec?.downgradedAt));

  // Auto-dispatch deduplicated in-app renewal reminder when near expiry (authenticated, once per session)
  useEffect(() => {
    if (isNearExpiry && userId && email && !autoRenewalReminderSentRef.current) {
      autoRenewalReminderSentRef.current = true;
      supabase.auth.getSession().then(({ data }) => {
        const token = data?.session?.access_token;
        if (!token) return;
        fetch("/api/user/subscription/send-renewal-reminder", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ userId }),
        }).catch(() => {});
      }).catch(() => {});
    }
  }, [isNearExpiry, userId, email]);

  // PDF Generator for Invoices
  const handleDownloadInvoice = async (inv: InvoiceRecord) => {
    try {
      const doc = new jsPDF();
      const appName = (settings?.app_name || "GeFlow").trim();
      const branding = settings?.invoice_branding || {};
      const includeBranding = branding.include_branding !== false;
      const companyAddress = String(branding.company_address || "").trim();
      const taxId = String(branding.tax_id || "").trim();
      const invoiceFooter =
        String(branding.invoice_footer || "").trim() ||
        `Thank you for choosing ${appName}. This receipt verifies active architectural authorization and encryption rights.`;
      const displayInvNumber = formatBrandedInvoiceNumber(inv.invoice_number, settings?.invoice_prefix);

      let leftHeaderBottomY = 30;
      const logoAsset = includeBranding ? await loadImageAsPngDataUrl(settings?.logo_url) : null;
      if (logoAsset?.dataUrl) {
        try {
          const maxW = 42;
          const maxH = 16;
          const aspect = logoAsset.width && logoAsset.height ? logoAsset.width / logoAsset.height : 2.5;
          const drawH = Math.min(maxH, maxW / aspect);
          const drawW = drawH * aspect;
          doc.addImage(logoAsset.dataUrl, "PNG", 20, 12, drawW, drawH);
          doc.setFontSize(10);
          doc.setFont("helvetica", "bold");
          doc.text(appName, 20, 14 + drawH + 5);
          leftHeaderBottomY = 14 + drawH + 9;
        } catch {
          doc.setFontSize(22);
          doc.setFont("helvetica", "bold");
          doc.text(appName, 20, 24);
          leftHeaderBottomY = 28;
        }
      } else {
        doc.setFontSize(22);
        doc.setFont("helvetica", "bold");
        doc.text(appName, 20, 24);
        leftHeaderBottomY = 29;
      }

      doc.setFontSize(9);
      doc.setFont("helvetica", "normal");
      doc.setTextColor(95, 100, 115);
      if (includeBranding && settings?.tagline) {
        doc.text(String(settings.tagline), 20, leftHeaderBottomY);
        leftHeaderBottomY += 4.5;
      } else {
        doc.text("Official Tax Invoice & Audit Receipt", 20, leftHeaderBottomY);
        leftHeaderBottomY += 4.5;
      }
      if (includeBranding && companyAddress) {
        doc.text(companyAddress.slice(0, 75), 20, leftHeaderBottomY);
        leftHeaderBottomY += 4.5;
      }
      if (includeBranding && taxId) {
        doc.text(`Tax ID: ${taxId}`, 20, leftHeaderBottomY);
        leftHeaderBottomY += 4.5;
      }

      doc.setTextColor(20, 24, 35);
      doc.setFontSize(16);
      doc.setFont("helvetica", "bold");
      doc.text("INVOICE", 190, 24, { align: "right" });

      doc.setFontSize(10);
      doc.setFont("helvetica", "normal");
      doc.text(`#${displayInvNumber}`, 190, 30, { align: "right" });
      doc.text(`Date: ${inv.issue_date}`, 190, 36, { align: "right" });

      const dividerY = Math.max(46, leftHeaderBottomY + 3);
      doc.setDrawColor(220, 220, 230);
      doc.line(20, dividerY, 190, dividerY);

      const metaY = dividerY + 10;
      doc.setFontSize(9);
      doc.setFont("helvetica", "bold");
      doc.text("BILL TO:", 20, metaY);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.text(inv.client_name, 20, metaY + 6);
      doc.text(inv.billing_email, 20, metaY + 12);

      doc.setFont("helvetica", "bold");
      doc.text("PAYMENT METHOD:", 190, metaY, { align: "right" });
      doc.setFont("helvetica", "normal");
      doc.text(inv.payment_method, 190, metaY + 6, { align: "right" });

      const tableY = metaY + 24;
      doc.setFillColor(245, 247, 250);
      doc.rect(20, tableY, 170, 10, "F");

      doc.setFontSize(9);
      doc.setFont("helvetica", "bold");
      doc.text("TIER DESCRIPTION", 25, tableY + 6.5);
      doc.text("STATUS", 120, tableY + 6.5);
      doc.text("AMOUNT", 185, tableY + 6.5, { align: "right" });

      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.text(`${appName} ${inv.plan} Subscription Tier`, 25, tableY + 18);
      doc.text(String(inv.status || "Paid").toUpperCase(), 120, tableY + 18);
      doc.text(`$${Number(inv.amount || 0).toFixed(2)}`, 185, tableY + 18, { align: "right" });

      doc.line(20, tableY + 26, 190, tableY + 26);

      doc.setFontSize(11);
      doc.setFont("helvetica", "bold");
      doc.text("TOTAL PAID:", 120, tableY + 36);
      doc.text(`$${Number(inv.amount || 0).toFixed(2)}`, 185, tableY + 36, { align: "right" });

      doc.setFontSize(8);
      doc.setFont("helvetica", "italic");
      doc.setTextColor(110, 115, 130);
      const footerLines = doc.splitTextToSize(invoiceFooter, 170);
      doc.text(footerLines, 20, Math.min(272, tableY + 62));

      doc.save(`${displayInvNumber}.pdf`);
      toast({
        title: "Invoice Downloaded",
        description: `Receipt ${displayInvNumber} saved as PDF.`,
      });
    } catch (err) {
      toast({
        title: "Download Failed",
        description: "Could not generate invoice PDF.",
        variant: "destructive",
      });
    }
  };

  // Upgrade price computations
  const rawUpgradePrice = useMemo(() => {
    if (selectedPlanKey === "free") return 0;
    if (selectedCycleForUpgrade === "lifetime") {
      return priceOf(selectedPlanKey, "lifetime", selectedPlanKey === "standard" ? 299.99 : 499.99);
    }
    if (selectedPlanKey === "standard") {
      return selectedCycleForUpgrade === "yearly"
        ? planPricing.standard.yearly
        : planPricing.standard.monthly;
    }
    return selectedCycleForUpgrade === "yearly"
      ? planPricing.premium.yearly
      : planPricing.premium.monthly;
  }, [selectedPlanKey, selectedCycleForUpgrade, planPricing, priceOf]);

  const calculatedDiscountAmount = useMemo(() => {
    if (couponApplied && appliedCouponData) {
      if (appliedCouponData.discountType === "percent") {
        return +((rawUpgradePrice * appliedCouponData.discountValue) / 100).toFixed(2);
      }
      return Math.min(rawUpgradePrice, appliedCouponData.amount);
    }
    if (upgradeReferralApplied && upgradeReferralApplied.discountAmountCents > 0) {
      return Math.min(rawUpgradePrice, +(upgradeReferralApplied.discountAmountCents / 100).toFixed(2));
    }
    return 0;
  }, [couponApplied, appliedCouponData, upgradeReferralApplied, rawUpgradePrice]);

  const finalUpgradePrice = useMemo(() => {
    return Math.max(0, +(rawUpgradePrice - calculatedDiscountAmount).toFixed(2));
  }, [rawUpgradePrice, calculatedDiscountAmount]);

  const handleApplyUpgradeReferral = useCallback(
    async (overrideCode?: string, overridePlan?: string, overrideCycle?: "monthly" | "yearly" | "lifetime", silent: boolean = false) => {
      const codeClean = (overrideCode !== undefined ? overrideCode : upgradeReferralCode).trim().toUpperCase();
      if (!codeClean && !userId) {
        if (!silent) setUpgradeReferralError("Enter a referral code to apply discount.");
        return;
      }
      if (!codeClean && userRemovedReferralRef.current) return;
      const targetPlan = overridePlan || selectedPlanKey;
      const targetCycle = overrideCycle || selectedCycleForUpgrade;
      if (targetPlan === "free") {
        setUpgradeReferralApplied(null);
        if (codeClean) setUpgradeReferralError("Referral discounts apply to paid Standard or Premium plans.");
        return;
      }
      const priceToValidate =
        targetCycle === "lifetime"
          ? priceOf(targetPlan, "lifetime", targetPlan === "standard" ? 299.99 : 499.99)
          : targetPlan === "standard"
          ? targetCycle === "yearly"
            ? planPricing.standard.yearly
            : planPricing.standard.monthly
          : targetCycle === "yearly"
          ? planPricing.premium.yearly
          : planPricing.premium.monthly;

      if (codeClean) {
        userRemovedReferralRef.current = false;
        setUpgradeReferralCode(codeClean);
      }
      setValidatingReferral(true);
      if (codeClean) setUpgradeReferralError("");
      try {
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData?.session?.access_token;
        const res = await fetch("/api/referrals/discount-preview", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            referralCode: codeClean || undefined,
            referredUserId: userId || undefined,
            plan: targetPlan,
            cycle: targetCycle,
            subtotalCents: Math.round(priceToValidate * 100),
            existingCouponCode: couponApplied && appliedCouponData ? appliedCouponData.code : null,
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error || "Unable to verify referral code.");
        }
        if (!json.valid) {
          setUpgradeReferralApplied(null);
          if (codeClean) {
            setUpgradeReferralError(json.reason || "Referral code is not eligible on this order.");
          }
          if (!silent && codeClean) {
            toast({
              title: "Referral Not Applied",
              description: json.reason || "Referral code is not eligible on this order.",
              variant: "destructive",
            });
          }
          return;
        }
        const appliedCode = String(json.codeUsed || codeClean).toUpperCase();
        const discountCents = Number(json.discountCents ?? json.discountAmountCents ?? 0);
        try {
          localStorage.setItem("geflow_referral_code", appliedCode);
        } catch {
          /* ignore */
        }
        setUpgradeReferralCode(appliedCode);
        setUpgradeReferralError("");
        setUpgradeReferralApplied({
          code: appliedCode,
          discountBps: Number(json.discountBps || 0),
          discountAmountCents: discountCents,
          label: `${Math.round(Number(json.discountBps || 0) / 100)}% REFERRAL OFF`,
        });
        if (!silent) {
          toast({
            title: "Referral Discount Applied!",
            description: `Saved ${Math.round(Number(json.discountBps || 0) / 100)}% (${appliedCode}) on this upgrade.`,
          });
        }
      } catch (e: any) {
        setUpgradeReferralApplied(null);
        if (codeClean) setUpgradeReferralError(e?.message || "Failed to verify referral code.");
      } finally {
        setValidatingReferral(false);
      }
    },
    [upgradeReferralCode, selectedPlanKey, selectedCycleForUpgrade, priceOf, planPricing, userId, couponApplied, appliedCouponData, toast]
  );

  // Apply Coupon
  const handleApplyCoupon = async (overrideCode?: string, overridePlan?: string) => {
    const raw = overrideCode !== undefined ? overrideCode : couponCode;
    const codeClean = raw.trim().toUpperCase();
    if (!codeClean) return;
    setCouponCode(codeClean);
    setValidatingCoupon(true);
    try {
      const planToValidate = overridePlan || selectedPlanKey;
      const priceToValidate =
        planToValidate === "free"
          ? 0
          : selectedCycleForUpgrade === "lifetime"
          ? priceOf(planToValidate, "lifetime", planToValidate === "standard" ? 299.99 : 499.99)
          : planToValidate === "standard"
          ? selectedCycleForUpgrade === "yearly"
            ? planPricing.standard.yearly
            : planPricing.standard.monthly
          : selectedCycleForUpgrade === "yearly"
          ? planPricing.premium.yearly
          : planPricing.premium.monthly;

      const res = await validateCoupon(codeClean, planToValidate, priceToValidate, selectedCycleForUpgrade);
      if (res.valid) {
        if (upgradeReferralApplied) {
          setUpgradeReferralApplied(null);
          setUpgradeReferralError("Cleared referral discount — coupon and referral discounts cannot be stacked.");
        }
        setCouponDiscount(res.discountType === "percent" ? res.discountValue : 0);
        setCouponApplied(true);
        setAppliedCouponData({
          code: res.code,
          label: res.label,
          amount: res.amount,
          discountType: res.discountType,
          discountValue: res.discountValue,
          isAnnouncementPromo: res.isAnnouncementPromo,
        });
        toast({
          title: res.isAnnouncementPromo ? "Announcement Promo Applied!" : "Coupon Applied!",
          description: `${res.label} discount applied.`,
        });
        clearPendingCoupon();
      } else {
        setCouponApplied(false);
        setAppliedCouponData(null);
        setCouponDiscount(0);
        toast({
          title: "Invalid Coupon Code",
          description: res.reason || "The coupon code provided is invalid or expired.",
          variant: "destructive",
        });
      }
    } catch {
      toast({
        title: "Verification Error",
        description: "Could not verify coupon.",
        variant: "destructive",
      });
    } finally {
      setValidatingCoupon(false);
    }
  };

  // Re-validate applied coupon / referral whenever selected plan or cycle changes
  useEffect(() => {
    if (!upgradeModalOpen || selectedPlanKey === "free") return;
    if (appliedCouponData?.code) {
      let isMounted = true;
      (async () => {
        const priceToValidate =
          selectedCycleForUpgrade === "lifetime"
            ? priceOf(selectedPlanKey, "lifetime", selectedPlanKey === "standard" ? 299.99 : 499.99)
            : selectedPlanKey === "standard"
            ? selectedCycleForUpgrade === "yearly"
              ? planPricing.standard.yearly
              : planPricing.standard.monthly
            : selectedCycleForUpgrade === "yearly"
            ? planPricing.premium.yearly
            : planPricing.premium.monthly;

        const res = await validateCoupon(appliedCouponData.code, selectedPlanKey, priceToValidate, selectedCycleForUpgrade);
        if (!isMounted) return;
        if (!res.valid) {
          setCouponApplied(false);
          setAppliedCouponData(null);
          setCouponDiscount(0);
          toast({
            title: "Coupon Not Valid For Selected Plan",
            description: res.reason || `Coupon ${appliedCouponData.code} is not applicable to the ${selectedPlanKey} plan.`,
            variant: "destructive",
          });
        } else {
          setCouponDiscount(res.discountType === "percent" ? res.discountValue : 0);
          setAppliedCouponData((prev) => (prev ? { ...prev, amount: res.amount } : null));
        }
      })();
      return () => {
        isMounted = false;
      };
    } else if (upgradeReferralCode.trim() || (userId && !userRemovedReferralRef.current)) {
      handleApplyUpgradeReferral(upgradeReferralCode || undefined, selectedPlanKey, selectedCycleForUpgrade, true);
    }
  }, [upgradeModalOpen, selectedPlanKey, selectedCycleForUpgrade, planPricing, priceOf, appliedCouponData?.code, toast]);

  // Open Upgrade or Renewal Modal
  const openUpgradeModal = (
    planKey: string,
    opts?: { isRenewal?: boolean; cycle?: "monthly" | "yearly" | "lifetime" }
  ) => {
    const targetCycle = opts?.cycle || billingCycle;
    setIsRenewalCheckout(Boolean(opts?.isRenewal));
    setSelectedPlanKey(planKey);
    setSelectedCycleForUpgrade(targetCycle);
    setUpgradeModalOpen(true);

    if (!couponApplied) {
      const urlCoupon = searchParams.get("coupon") || searchParams.get("code") || searchParams.get("promo");
      const pending = getPendingCoupon();
      const target = (urlCoupon || pending || "").trim().toUpperCase();
      if (target) {
        setCouponCode(target);
        setTimeout(() => {
          handleApplyCoupon(target, planKey);
        }, 50);
      } else if (planKey !== "free" && (upgradeReferralCode.trim() || (userId && !userRemovedReferralRef.current))) {
        setTimeout(() => {
          handleApplyUpgradeReferral(upgradeReferralCode || undefined, planKey, targetCycle, true);
        }, 50);
      }
    }
  };

  const openRenewNowModal = () => {
    const targetTier =
      currentPlanNormalized === "standard" || currentPlanNormalized === "premium"
        ? currentPlanNormalized
        : lifecycleRec?.previousPaidPlan === "standard"
        ? "standard"
        : "premium";
    const rawCycle =
      currentPlanNormalized !== "free"
        ? lifecycleRec?.upcomingCycle || lifecycleRec?.cycle || activeSub?.cycle
        : lifecycleRec?.previousPaidCycle;
    const targetCycle: "monthly" | "yearly" = rawCycle === "yearly" ? "yearly" : "monthly";
    openUpgradeModal(targetTier, { isRenewal: true, cycle: targetCycle });
  };

  // Check URL parameters on mount
  useEffect(() => {
    const urlPlan = searchParams.get("plan");
    const urlCoupon = searchParams.get("coupon") || searchParams.get("code") || searchParams.get("promo");
    const pendingCoupon = getPendingCoupon();

    if (urlPlan && (urlPlan === "standard" || urlPlan === "premium")) {
      openUpgradeModal(urlPlan);
    } else if (urlCoupon || pendingCoupon) {
      const target = (urlCoupon || pendingCoupon || "").trim().toUpperCase();
      if (target) {
        setCouponCode(target);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Execute verified free-tier switch ONLY (paid upgrades always go through verified PayPal/Card checkout below)
  const handleDowngradeToFree = async () => {
    if (selectedPlanKey !== "free") {
      toast({
        title: "Payment Verification Required",
        description: "Complete Card or PayPal checkout to activate a paid or lifetime plan.",
        variant: "destructive",
      });
      return;
    }
    setUpgradeBusy(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      if (!token) throw new Error("No active session found.");

      const res = await fetch("/api/user/plan", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ plan: "free" }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Could not switch to the Free tier.");
      }

      toast({
        title: "Switched to Free Tier",
        description: "Your workspace has been switched to the Free tier.",
      });
      setUpgradeModalOpen(false);
      await loadSubscriptionData();
    } catch (err: any) {
      toast({
        title: "Action Failed",
        description: err?.message || "Could not switch plan.",
        variant: "destructive",
      });
    } finally {
      setUpgradeBusy(false);
    }
  };

  const ensureAuthenticatedForUpgrade = useCallback(async (): Promise<boolean> => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.access_token || !session?.user) {
      toast({
        title: "Authentication Required",
        description: "Please sign in again before completing checkout.",
        variant: "destructive",
      });
      return false;
    }
    return true;
  }, [toast]);

  const navigate = useNavigate();

  const handleUpgradeCheckoutSuccess = async (result: CaptureResult) => {
    clearStoredReferralCode();
    const newInv: InvoiceRecord = {
      id: `inv-${Date.now()}`,
      invoice_number: result.invoiceNumber || `INV-${(result.orderId || Date.now().toString()).slice(-8).toUpperCase()}`,
      client_name: fullName || email?.split("@")[0] || "Workspace Owner",
      billing_email: result.payerEmail || email || "owner@geflowai.com",
      plan: String(result.plan || selectedPlanKey).toUpperCase(),
      payment_method: result.method || "PayPal",
      amount: Number(result.amount || finalUpgradePrice),
      status: "paid",
      issue_date: new Date().toISOString().slice(0, 10),
    };
    setInvoices((prev) => [newInv, ...prev]);

    toast({
      title: "Payment Verified & Plan Activated!",
      description: `Your ${String(result.plan || selectedPlanKey).toUpperCase()} (${result.cycle || selectedCycleForUpgrade}) tier is now active.`,
    });

    setUpgradeModalOpen(false);
    setIsRenewalCheckout(false);
    await Promise.allSettled([loadSubscriptionData(), refreshPlan()]);
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("panel:refresh"));
      window.dispatchEvent(new CustomEvent("geflow:plan-changed"));
    }

    // Check if the upgraded payer needs to complete Business Registration
    if (!isAdminEmail(email)) {
      let hasBiz = Boolean(result.hasBusiness);
      if (!hasBiz) {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.access_token) {
          const status = await fetchAuthoritativeUserBusinessStatus(session.access_token);
          if (status && status.ownedCount > 0) hasBiz = true;
        }
      }
      if (!hasBiz) {
        markPendingBusinessOnboarding(userId);
        navigate("/setup/business", { replace: true });
      } else {
        clearPendingBusinessOnboarding();
      }
    }
  };

  // Save or Update Real Payment Method (Card or PayPal - Synced with Backend & Checkout)
  const handleSavePaymentMethod = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId) {
      toast({ title: "Authentication Required", description: "Please sign in to link a payment method.", variant: "destructive" });
      return;
    }

    setSavingCard(true);
    try {
      if (paymentMethodType === "card") {
        if (!cardName.trim()) {
          toast({ title: "Cardholder Name Required", description: "Please enter the full name on the card.", variant: "destructive" });
          setSavingCard(false);
          return;
        }
        const cleanDigits = cardNumber.replace(/\D/g, "");
        if (cleanDigits.length < 13) {
          toast({ title: "Invalid Card Number", description: "Please enter a valid card number with at least 13 digits.", variant: "destructive" });
          setSavingCard(false);
          return;
        }
        const parts = cardExp.split("/");
        const mm = parts[0]?.trim() || "12";
        const rawYy = parts[1]?.trim() || "28";
        const yy = rawYy.length === 2 ? `20${rawYy}` : rawYy;

        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData?.session?.access_token;
        // Security: extract only last4 + card brand on client; never transmit raw full PAN or CVC to display store
        const res = await fetch("/api/user/subscription/payment-method", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            userId,
            type: "card",
            card: {
              brand: detectCardBrand(cleanDigits),
              last4: cleanDigits.slice(-4),
              expMonth: mm,
              expYear: yy,
              holderName: cardName.trim(),
              zip: cardZip.trim(),
            },
            source: "user_manual",
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error || "Failed to save card payment method");
        }
        setPaymentCard({
          id: json.paymentMethod?.id,
          type: "card",
          brand: json.paymentMethod?.card?.brand || "Card",
          last4: json.paymentMethod?.card?.last4,
          expMonth: json.paymentMethod?.card?.expMonth,
          expYear: json.paymentMethod?.card?.expYear,
          holderName: json.paymentMethod?.card?.holderName,
          source: "user_manual",
        });
        toast({
          title: "Payment Card Linked Successfully",
          description: `${json.paymentMethod?.card?.brand || "Card"} ending in •••• ${json.paymentMethod?.card?.last4} is now your active billing method.`,
        });
      } else {
        // PayPal
        if (!paypalEmailInput.trim() || !paypalEmailInput.includes("@")) {
          toast({ title: "Valid PayPal Email Required", description: "Please enter your verified PayPal account email.", variant: "destructive" });
          setSavingCard(false);
          return;
        }
        const { data: sessionData } = await supabase.auth.getSession();
        const token = sessionData?.session?.access_token;
        const res = await fetch("/api/user/subscription/payment-method", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            userId,
            type: "paypal",
            paypal: {
              email: paypalEmailInput.trim(),
            },
            source: "user_manual",
          }),
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
          throw new Error(json.error || "Failed to link PayPal account");
        }
        setPaymentCard({
          id: json.paymentMethod?.id,
          type: "paypal",
          paypalEmail: json.paymentMethod?.paypal?.email,
          source: "user_manual",
        });
        toast({
          title: "PayPal Account Linked Successfully",
          description: `PayPal (${json.paymentMethod?.paypal?.email}) authorized for automatic renewals.`,
        });
      }
      setCardModalOpen(false);
      await loadSubscriptionData();
    } catch (err: any) {
      toast({
        title: "Could Not Save Payment Method",
        description: err.message || "Please check your inputs and try again.",
        variant: "destructive",
      });
    } finally {
      setSavingCard(false);
    }
  };

  // Remove Payment Method
  const handleRemovePaymentMethod = async () => {
    if (!userId) return;
    setRemovingPaymentMethod(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      const res = await fetch(`/api/user/subscription/payment-method?userId=${encodeURIComponent(userId)}`, {
        method: "DELETE",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to remove payment method");
      }
      setPaymentCard(null);
      toast({
        title: "Payment Method Removed",
        description: "Your payment method has been detached from your subscription.",
      });
      await loadSubscriptionData();
    } catch (err: any) {
      toast({
        title: "Remove Failed",
        description: err.message || "Could not remove payment method.",
        variant: "destructive",
      });
    } finally {
      setRemovingPaymentMethod(false);
    }
  };

  // Dispatch Manual Renewal Reminder (Authenticated, deduplicated, honest capabilities)
  const handleSendRenewalReminder = async () => {
    if (!userId) return;
    setReminderSending(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      if (!token) throw new Error("Sign in required to send reminder.");
      const res = await fetch("/api/user/subscription/send-renewal-reminder", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ userId }),
      });
      const json = await res.json();
      if (json.success) {
        setReminderSent(true);
        toast({
          title: json.alreadySent ? "Reminder Already Dispatched" : "Renewal Reminder Recorded",
          description: json.message || "In-app renewal notice added to your notifications.",
        });
      }
    } catch (e: any) {
      toast({ title: "Reminder Notice", description: e.message || "Could not dispatch reminder.", variant: "destructive" });
    } finally {
      setReminderSending(false);
    }
  };

  // Manage Subscription Submit (persisted server-side)
  const handleSaveManage = async () => {
    setSavingManage(true);
    try {
      const serverAutoRenew = Boolean(lifecycleRec?.autoRenew);
      if (autoRenew !== serverAutoRenew) {
        const updated = await handleToggleAutoRenew(autoRenew);
        if (updated) {
          setManageModalOpen(false);
        }
      } else {
        setManageModalOpen(false);
        toast({
          title: "Preferences Saved",
          description: "Your subscription preferences are up to date.",
        });
      }
    } finally {
      setSavingManage(false);
    }
  };

  // Cancel future renewal at period end (preserves already-paid access until expiry date)
  const handleCancelSub = async () => {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      if (!token) return;

      const isPaidRecurring = currentPlanNormalized !== "free" && currentPlanNormalized !== "lifetime";
      const res = await fetch("/api/user/plan", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          plan: "free",
          cancelAtPeriodEnd: isPaidRecurring,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Could not schedule cancellation.");
      }

      toast({
        title: isPaidRecurring ? "Cancellation Scheduled (Access Preserved)" : "Workspace on Free Tier",
        description:
          json.message ||
          (isPaidRecurring
            ? `Your paid access stays active through ${nextAuditDate}, then transitions to Free.`
            : "Your workspace is on the Free tier."),
      });
      setManageModalOpen(false);
      await Promise.allSettled([loadSubscriptionData(), refreshPlan()]);
    } catch (e: any) {
      toast({
        title: "Action Failed",
        description: e?.message || "Could not cancel subscription.",
        variant: "destructive",
      });
    }
  };

  // Change upcoming billing cycle (e.g. from yearly to monthly or monthly to yearly)
  const [updatingUpcomingCycle, setUpdatingUpcomingCycle] = useState(false);

  const handleChangeUpcomingCycle = async (newCycle: "monthly" | "yearly") => {
    if (currentPlanNormalized === "free" || currentPlanNormalized === "lifetime") return;
    setUpdatingUpcomingCycle(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData?.session?.access_token;
      const res = await fetch("/api/user/subscription/change-upcoming-cycle", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          userId,
          upcomingCycle: newCycle,
          upcomingTier: currentPlanNormalized,
        }),
      });
      const json = await res.json();
      if (json.success) {
        toast({
          title: `Upcoming Renewal Changed to ${newCycle.toUpperCase()}`,
          description: `Your subscription will renew on the ${newCycle.toUpperCase()} schedule on ${nextAuditDate}. If you do not change it again, it will automatically renew as ${newCycle.toUpperCase()}.`,
        });
        await loadSubscriptionData();
      } else {
        toast({
          title: "Could Not Update Renewal",
          description: json.error || "Please try again.",
          variant: "destructive",
        });
      }
    } catch (e: any) {
      toast({
        title: "Update Failed",
        description: e.message || "Failed to update upcoming renewal cycle.",
        variant: "destructive",
      });
    } finally {
      setUpdatingUpcomingCycle(false);
    }
  };

  return (
    <UserPanelGate pageTitle="Subscription" module="subscription">
      <div className="w-full space-y-10 min-w-0 pb-16">
        {/* ========================================================================= */}
        {/* EXPIRED / FREE FALLBACK BANNER (WITH DATA PRESERVATION & RENEW NOW CTA)   */}
        {/* ========================================================================= */}
        {wasDowngradedOnExpiry && (
          <div className="glass-card card-glow-amber animate-enter p-5 rounded-2xl border border-rose-500/30 bg-rose-500/10 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-500 text-white flex items-center justify-center shrink-0">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-extrabold text-sm text-foreground">
                    Previous {String(lifecycleRec?.previousPaidPlan || "").toUpperCase()} Subscription Expired — Free Plan Active
                  </span>
                  <span className="text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/30">
                    FREE FALLBACK ACTIVE
                  </span>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  Your prior paid subscription expired on{" "}
                  <strong className="text-foreground">
                    {lifecycleRec?.previousExpiryDate
                      ? new Date(lifecycleRec.previousExpiryDate).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
                      : "period end"}
                  </strong>
                  . All your businesses, products, invoices, and transaction history are safely preserved. Renew anytime to restore paid limits.
                </p>
                {lifecycleRec?.lastLifecycleError && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-300 font-semibold">
                    Notice: {lifecycleRec.lastLifecycleError}
                  </p>
                )}
              </div>
            </div>
            <Button
              size="sm"
              onClick={openRenewNowModal}
              className="cta-btn h-10 px-5 text-xs font-extrabold rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 gap-1.5 shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Renew Now
            </Button>
          </div>
        )}

        {/* ========================================================================= */}
        {/* EXPIRY & RENEWAL NOTIFICATION SYSTEM (MONTHLY / YEARLY ONLY)              */}
        {/* ========================================================================= */}
        {!expiryNotificationDismissed && !activeCycleIsLifetime && (isNearExpiry || (isAdminManualPlan && !paymentCard && currentPlanNormalized !== "free")) && (
          <div className={`glass-card animate-enter p-4 sm:p-5 rounded-2xl text-xs flex flex-col md:flex-row md:items-center justify-between gap-4 border ${
            !paymentCard
              ? "card-glow-amber bg-amber-500/10 border-amber-500/30 text-amber-900 dark:text-amber-200"
              : "card-glow-sky bg-sky-500/10 border-sky-500/30 text-sky-950 dark:text-sky-200"
          }`}>
            <div className="flex items-start sm:items-center gap-3">
              <div className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 font-bold ${
                !paymentCard
                  ? "bg-amber-500 text-slate-950 shadow-sm"
                  : "bg-sky-500 text-white shadow-sm"
              }`}>
                {!paymentCard ? <ShieldAlert className="w-5 h-5" /> : <Clock className="w-5 h-5" />}
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-extrabold text-foreground text-sm">
                    {isAdminManualPlan && !paymentCard
                      ? "Plan Assigned by Admin — Renew via Checkout Before Expiry"
                      : isPlanExpired
                      ? "Subscription Billing Cycle Due"
                      : "Subscription Renewal Notice"}
                  </span>
                  <span className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md ${
                    !paymentCard
                      ? "bg-amber-500/25 text-amber-700 dark:text-amber-300 border border-amber-500/30"
                      : "bg-sky-500/25 text-sky-700 dark:text-sky-300 border border-sky-500/30"
                  }`}>
                    {daysRemaining === null
                      ? "ADMIN ASSIGNED"
                      : daysRemaining <= 0
                      ? "RENEWAL DUE"
                      : `${daysRemaining} ${daysRemaining === 1 ? "DAY" : "DAYS"} REMAINING`}
                  </span>
                </div>
                <p className="text-muted-foreground text-xs leading-relaxed">
                  {isAdminManualPlan && !paymentCard ? (
                    <>
                      Your <strong className="text-foreground capitalize">{currentPlanNormalized} Plan</strong> was activated by an administrator and ends on{" "}
                      <strong className="text-foreground">{localExpiryDateDisplay}</strong>. Click <strong>Renew Now</strong> to extend your period securely.
                    </>
                  ) : (
                    <>
                      Your <strong className="text-foreground capitalize">{currentPlanNormalized} Plan</strong> ends on{" "}
                      <strong className="text-foreground">{localExpiryDateDisplay}</strong>. Auto-renew is currently{" "}
                      <span className={autoRenew ? "text-emerald-500 font-bold" : "text-rose-500 font-bold"}>
                        {autoRenew ? "ENABLED" : "OFF (MANUAL RENEWAL)"}
                      </span>.
                    </>
                  )}
                </p>
                {lifecycleSummary?.channelCapabilities && !lifecycleSummary.channelCapabilities.emailConfigured && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300">
                    Notification channel status: In-app bell active • Email SMTP not configured.
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <Button
                size="sm"
                onClick={openRenewNowModal}
                className="cta-btn h-9 px-4 text-xs font-extrabold rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Renew Now
              </Button>

              <Button
                size="sm"
                variant="outline"
                onClick={handleSendRenewalReminder}
                disabled={reminderSending}
                className="cta-btn-outline h-9 px-3 text-xs font-bold rounded-xl gap-1.5"
                title="Record an in-app renewal reminder notification"
              >
                {reminderSending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : reminderSent ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Mail className="w-3.5 h-3.5 text-muted-foreground" />
                )}
                <span>{reminderSent ? "Reminder Recorded" : "Send Reminder"}</span>
              </Button>

              <Button
                size="sm"
                variant="ghost"
                onClick={() => setExpiryNotificationDismissed(true)}
                className="h-9 px-2 text-xs font-semibold rounded-xl text-muted-foreground hover:text-foreground"
              >
                Dismiss
              </Button>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* TOP ACTIVE SUBSCRIPTION BANNER CARD                                       */}
        {/* ========================================================================= */}
        <div className="premium-card card-glow-multi animate-enter stagger-1 p-4 sm:p-8 rounded-2xl sm:rounded-3xl relative overflow-hidden group">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 sm:gap-6">
            {/* Left Side: Plan Info & Limits */}
            <div className="flex-1 space-y-3 sm:space-y-4 min-w-0">
              <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
                <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-2xl bg-purple-500/10 dark:bg-purple-500/15 text-purple-500 flex items-center justify-center shrink-0 border border-purple-500/20 group-hover:scale-110 transition-transform">
                  <Crown className="w-5 h-5 sm:w-6 sm:h-6 stroke-[2.2]" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
                    <h2 className="text-xl sm:text-3xl font-black tracking-tight text-foreground">
                      {currentPlanDisplayName}
                    </h2>
                    <span className="px-2 sm:px-2.5 py-0.5 rounded-full text-[9px] sm:text-[10px] font-extrabold uppercase tracking-wider bg-muted text-muted-foreground border border-border">
                      CYCLE: {activeCycleDisplay}
                    </span>
                  </div>
                </div>
              </div>

              <p className="text-xs sm:text-sm text-muted-foreground max-w-2xl leading-relaxed">
                You are currently on the{" "}
                <span className="font-bold text-foreground">{currentPlanDisplayName}</span>. Your
                architectural limits allow for{" "}
                <span className="font-semibold text-foreground">
                  {effectiveTier === "premium" || currentPlanNormalized === "premium" || (currentPlanNormalized === "lifetime" && effectiveTier !== "standard")
                    ? "Unlimited SKUs, multi-branch synchronization, and automated AI financial forecasting."
                    : effectiveTier === "standard" || currentPlanNormalized === "standard"
                    ? "1,000 SKUs, full POS & returns, and supplier intelligence."
                    : "100 SKUs and standard core POS terminal access."}
                </span>
              </p>

              {/* Auto-Renew Switch Bar & Action Buttons */}
              <div className="mobile-cta-row sm:flex-wrap gap-2 sm:gap-3 pt-1">
                <Button
                  onClick={() => openUpgradeModal("premium")}
                  className="cta-btn h-8 sm:h-11 px-3 sm:px-5 rounded-xl sm:rounded-2xl text-[11px] sm:text-xs font-extrabold uppercase tracking-wider bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <ArrowUpRight className="w-3.5 h-3.5 sm:w-4 sm:h-4 stroke-[2.5]" /> Upgrade Plan
                </Button>

                {!activeCycleIsLifetime && (currentPlanNormalized !== "free" || wasDowngradedOnExpiry) && (
                  <Button
                    variant="outline"
                    onClick={openRenewNowModal}
                    className="cta-btn-outline h-8 sm:h-11 px-3 sm:px-5 rounded-xl sm:rounded-2xl text-[11px] sm:text-xs font-extrabold uppercase tracking-wider text-sky-600 dark:text-sky-400 border-sky-500/40 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="w-3.5 h-3.5 sm:w-4 sm:h-4" /> Renew Now
                  </Button>
                )}

                <Button
                  variant="outline"
                  onClick={() => setManageModalOpen(true)}
                  className="cta-btn-outline h-8 sm:h-11 px-3 sm:px-5 rounded-xl sm:rounded-2xl text-[11px] sm:text-xs font-bold text-foreground whitespace-nowrap shrink-0"
                >
                  Manage Subscription
                </Button>

                {/* Direct Auto-Renew Toggle */}
                {isRecurringPaidPlan && (
                  <div className="flex items-center gap-2 px-3 sm:px-4 py-1.5 sm:py-2 rounded-xl sm:rounded-2xl bg-muted/40 border border-border whitespace-nowrap shrink-0">
                    <Switch
                      id="auto-renew-banner-toggle"
                      checked={autoRenew}
                      onCheckedChange={handleToggleAutoRenew}
                    />
                    <Label htmlFor="auto-renew-banner-toggle" className="text-[11px] sm:text-xs font-bold cursor-pointer">
                      Auto-Renew {autoRenew ? <span className="text-emerald-500">(On)</span> : <span className="text-muted-foreground">(Off)</span>}
                    </Label>
                  </div>
                )}
              </div>

              {/* Start / Expiry / Next Renewal Local Timezone Metadata */}
              <div className="stories-slider-2col md:grid-cols-3 gap-2 pt-1 text-[11px]">
                <div className="px-3 py-2 rounded-xl bg-muted/30 border border-border/50 min-w-0">
                  <span className="text-muted-foreground block text-[9px] font-bold uppercase tracking-wider">Started</span>
                  <span className="font-semibold text-foreground truncate block">{localStartDateDisplay}</span>
                </div>
                <div className="px-3 py-2 rounded-xl bg-muted/30 border border-border/50 min-w-0">
                  <span className="text-muted-foreground block text-[9px] font-bold uppercase tracking-wider">Period End / Expiry</span>
                  <span className="font-semibold text-foreground truncate block">{localExpiryDateDisplay}</span>
                </div>
                <div className="px-3 py-2 rounded-xl bg-muted/30 border border-border/50 min-w-0">
                  <span className="text-muted-foreground block text-[9px] font-bold uppercase tracking-wider">Next Renewal</span>
                  <span className="font-semibold text-foreground truncate block">
                    {activeCycleIsLifetime
                      ? "Lifetime — Perpetual Access"
                      : lifecycleRec?.cancelAtPeriodEnd
                      ? "Cancelled at period end"
                      : autoRenew && lifecycleRec?.nextRenewalDate
                      ? new Date(lifecycleRec.nextRenewalDate).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })
                      : currentPlanNormalized === "free"
                      ? "Free Tier"
                      : "Manual Renewal"}
                  </span>
                </div>
              </div>
            </div>

            {/* Right Side: Status Badge & Rate Box */}
            <div className="flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-end justify-between gap-4 shrink-0">
              {/* Status Pill */}
              <div className="text-left sm:text-right lg:text-right">
                <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-extrabold tracking-wider border uppercase ${
                  activeCycleIsLifetime
                    ? "bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/30"
                    : lifecycleRec?.cancelAtPeriodEnd
                    ? "bg-amber-500/10 text-amber-500 border-amber-500/20"
                    : lifecycleRec?.status === "requires_action" || lifecycleRec?.status === "past_due"
                    ? "bg-rose-500/10 text-rose-500 border-rose-500/20"
                    : "bg-emerald-500/10 text-emerald-500 border-emerald-500/20"
                }`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${
                    activeCycleIsLifetime
                      ? "bg-amber-500"
                      : lifecycleRec?.cancelAtPeriodEnd
                      ? "bg-amber-500"
                      : lifecycleRec?.status === "requires_action" || lifecycleRec?.status === "past_due"
                      ? "bg-rose-500"
                      : "bg-emerald-500"
                  }`} />
                  {activeCycleIsLifetime
                    ? effectiveTier === "standard"
                      ? "STANDARD LIFETIME"
                      : effectiveTier === "premium"
                      ? "PREMIUM LIFETIME"
                      : "LIFETIME VIP"
                    : lifecycleRec?.cancelAtPeriodEnd
                    ? "CANCELLED (ACTIVE UNTIL EXPIRY)"
                    : lifecycleRec?.status === "requires_action"
                    ? "3DS ACTION REQUIRED"
                    : `STATUS: ${String(lifecycleRec?.status || (currentPlanNormalized === "free" ? "FREE" : "ACTIVE")).toUpperCase()}`}
                </span>
                <p className="text-[10px] font-extrabold uppercase tracking-widest text-muted-foreground mt-1">
                  {activeCycleIsLifetime
                    ? "PERPETUAL LIFETIME ACCESS — NOW TO FOREVER"
                    : currentPlanNormalized === "free"
                    ? "FREE WORKSPACE TIER"
                    : `EXPIRES: ${nextAuditDate}`}
                </p>
                {isRecurringPaidPlan && daysRemaining !== null && (
                  <p className={`text-[10px] font-extrabold uppercase tracking-wider mt-0.5 ${daysRemaining <= 3 ? "text-rose-500" : "text-sky-600 dark:text-sky-400"}`} data-testid="subscription-days-remaining">
                    {daysRemaining <= 0 ? "RENEWAL DUE" : `${daysRemaining} ${daysRemaining === 1 ? "DAY" : "DAYS"} REMAINING`}
                  </p>
                )}
              </div>

              {/* Renewal Rate Metric Box */}
              <div className="w-full sm:w-48 p-4 rounded-2xl bg-muted/40 dark:bg-muted/20 border border-border/70 text-left sm:text-right lg:text-right">
                <p className="text-[10px] font-extrabold uppercase tracking-widest text-muted-foreground">
                  RENEWAL RATE
                </p>
                <p className="text-2xl sm:text-3xl font-black text-foreground tracking-tight mt-0.5">
                  ${currentRenewalRate.toFixed(2)}
                </p>
                <p className="text-[9px] font-bold uppercase tracking-wider text-muted-foreground/80 mt-0.5">
                  {activeCycleIsLifetime
                    ? "LIFETIME ACCESS — NO RENEWAL"
                    : isTrialAccess
                    ? "TRIAL ACCESS — NO AUTO-CHARGE"
                    : activeSub?.source === "admin_manual" || activeSub?.payment_method?.toLowerCase()?.includes("admin")
                    ? "ADMIN ASSIGNED — NO AUTO-CHARGE"
                    : activeSub?.cycle === "yearly"
                    ? "BILLED ANNUALLY"
                    : "NEXT AUTOMATIC CHARGE"}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* SECTION: UPCOMING PLAN RENEWAL & BILLING CYCLE MANAGEMENT                 */}
        {/* ========================================================================= */}
        {isRecurringPaidPlan && (
          <div className="glass-card card-glow-sky animate-enter stagger-2 p-5 sm:p-6 rounded-3xl space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-sky-500/10 text-sky-500 flex items-center justify-center shrink-0 border border-sky-500/20">
                  <RefreshCw className={`w-5 h-5 ${updatingUpcomingCycle ? "animate-spin" : ""}`} />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-bold text-foreground">
                    Upcoming Renewal & Plan Cycle Management
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Your next renewal date is <strong className="text-foreground">{nextAuditDate}</strong>
                    {daysRemaining !== null && (
                      <> ({daysRemaining > 0 ? `${daysRemaining} ${daysRemaining === 1 ? "day" : "days"} remaining` : "Renewal due"})</>
                    )}.
                  </p>
                </div>
              </div>

              {/* Cycle Status Badge */}
              <div className="flex items-center gap-2">
                <span className="px-2.5 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20">
                  NEXT BILLING: {activeSub?.cycle === "yearly" ? "YEARLY PLAN" : "MONTHLY PLAN"}
                </span>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-muted/30 border border-border/60 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-1 max-w-xl">
                <p className="text-xs font-bold text-foreground">
                  Switch Your Upcoming Renewal Schedule:
                </p>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  Before your plan ends, you can switch between <strong>Yearly</strong> and <strong>Monthly</strong> billing.
                  If you do not change it, your subscription will automatically renew on the same{" "}
                  <strong className="text-foreground uppercase">{activeSub?.cycle === "yearly" ? "Yearly" : "Monthly"}</strong> cycle as configured.
                </p>
              </div>

              {/* Toggle Buttons to Change Cycle */}
              <div className="mobile-cta-row shrink-0">
                <button
                  type="button"
                  disabled={updatingUpcomingCycle || activeSub?.cycle === "monthly"}
                  onClick={() => handleChangeUpcomingCycle("monthly")}
                  className={`h-9 sm:h-10 px-3 sm:px-4 rounded-xl text-[11px] sm:text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border whitespace-nowrap shrink-0 ${
                    activeSub?.cycle === "monthly"
                      ? "bg-gradient-to-r from-sky-500 to-blue-600 text-white border-sky-500 shadow-sm cursor-default"
                      : "cta-btn-outline bg-card text-foreground"
                  }`}
                >
                  <span>Monthly</span>
                  <span className="font-mono text-[10px] opacity-80">
                    ({fx(planPricing[currentPlanNormalized as "standard" | "premium"]?.monthly || 9.99)}/mo)
                  </span>
                  {activeSub?.cycle === "monthly" && <Check className="w-3.5 h-3.5" />}
                </button>

                <button
                  type="button"
                  disabled={updatingUpcomingCycle || activeSub?.cycle === "yearly"}
                  onClick={() => handleChangeUpcomingCycle("yearly")}
                  className={`h-9 sm:h-10 px-3 sm:px-4 rounded-xl text-[11px] sm:text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border whitespace-nowrap shrink-0 ${
                    activeSub?.cycle === "yearly"
                      ? "bg-gradient-to-r from-sky-500 to-blue-600 text-white border-sky-500 shadow-sm cursor-default"
                      : "cta-btn-outline bg-card text-foreground"
                  }`}
                >
                  <span>Yearly</span>
                  <span className="font-mono text-[10px] opacity-80">
                    ({fx(planPricing[currentPlanNormalized as "standard" | "premium"]?.yearly || 99.9)}/yr)
                  </span>
                  <span className="px-1 py-0.2 rounded text-[9px] font-black bg-emerald-500/20 text-emerald-600 dark:text-emerald-400">
                    -20%
                  </span>
                  {activeSub?.cycle === "yearly" && <Check className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            {/* Clear System Guarantee Rule */}
            <div className="flex items-center gap-2 text-[11px] text-muted-foreground px-1">
              <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
              <span>
                <strong>Automatic Renewal Guarantee:</strong> If unchanged, your workspace automatically renews on the current{" "}
                <strong className="text-foreground uppercase">{activeSub?.cycle === "yearly" ? "Yearly" : "Monthly"}</strong> cycle at{" "}
                <strong className="text-foreground">{fx(currentRenewalRate)}</strong> on{" "}
                <strong className="text-foreground">{nextAuditDate}</strong>.
              </span>
            </div>
          </div>
        )}

        {/* ========================================================================= */}
        {/* SECTION: EXPAND YOUR CAPABILITIES (PRICING TIERS)                         */}
        {/* ========================================================================= */}
        <div className="space-y-6">
          <div className="text-center space-y-2 max-w-xl mx-auto">
            <h2 className="text-xl sm:text-3xl font-black tracking-tight text-foreground">
              Expand Your Capabilities
            </h2>
            <p className="text-xs sm:text-sm text-muted-foreground">
              Select a new architectural tier to unlock advanced intelligence.
            </p>

            {/* Monthly / Yearly / Lifetime Toggle */}
            <div className="pt-3 flex justify-center">
              <div className="inline-flex max-w-full overflow-x-auto no-scrollbar p-1 rounded-2xl bg-muted/70 dark:bg-muted/40 border border-border/80 gap-0.5 sm:gap-1">
                <button
                  type="button"
                  onClick={() => setBillingCycle("monthly")}
                  className={`px-2.5 sm:px-5 py-1.5 sm:py-2 rounded-xl text-[10px] sm:text-xs font-extrabold tracking-wider transition-all whitespace-nowrap shrink-0 ${
                    billingCycle === "monthly"
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  MONTHLY
                </button>
                <button
                  type="button"
                  onClick={() => setBillingCycle("yearly")}
                  className={`px-2.5 sm:px-5 py-1.5 sm:py-2 rounded-xl text-[10px] sm:text-xs font-extrabold tracking-wider transition-all flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 ${
                    billingCycle === "yearly"
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  YEARLY
                  <span className="px-1 sm:px-1.5 py-0.2 rounded-full text-[8px] sm:text-[9px] font-black bg-emerald-500/15 text-emerald-500">
                    SAVE 20%
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setBillingCycle("lifetime")}
                  className={`px-2.5 sm:px-5 py-1.5 sm:py-2 rounded-xl text-[10px] sm:text-xs font-extrabold tracking-wider transition-all flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0 ${
                    billingCycle === "lifetime"
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  LIFETIME
                  <span className="px-1 sm:px-1.5 py-0.2 rounded-full text-[8px] sm:text-[9px] font-black bg-amber-500/15 text-amber-500">
                    DEAL
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* 3 ARCHITECTURAL PLAN CARDS */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-2">
            {/* 1. FREE PLAN */}
            {(() => {
              const freeBadge = badgeOf("free", billingCycle) || "Forever Free";
              return (
                <div
                  className={`premium-card card-glow-sky animate-enter stagger-1 p-6 sm:p-7 rounded-3xl flex flex-col justify-between group ${
                    currentPlanNormalized === "free"
                      ? "border-sky-500/60 ring-2 ring-sky-500/20"
                      : ""
                  }`}
                >
                  <div className="space-y-5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="w-12 h-12 rounded-2xl bg-slate-500/10 text-slate-600 dark:text-slate-300 flex items-center justify-center border border-slate-500/20 group-hover:scale-110 transition-transform">
                        <Box className="w-6 h-6" />
                      </div>
                      <span className="inline-block text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20">
                        {freeBadge}
                      </span>
                    </div>
                    <div>
                      <h3 className="text-xl font-bold text-foreground">Free Plan</h3>
                      <p className="text-xs text-muted-foreground mt-1">
                        Perfect for testing the architectural core.
                      </p>
                    </div>

                    <div className="flex items-baseline gap-1">
                      <span className="text-3xl sm:text-4xl font-black text-foreground">$0</span>
                      <span className="text-xs font-bold text-muted-foreground uppercase">
                        {billingCycle === "lifetime" ? "FREE FOREVER" : billingCycle === "yearly" ? "/ YR" : "/ MO"}
                      </span>
                    </div>

                    {/* Features */}
                    <div className="space-y-3 pt-2 border-t border-border/60 text-xs">
                      <div className="flex items-center gap-2.5 text-muted-foreground">
                        <div className="w-4 h-4 rounded-full bg-sky-500/10 text-sky-500 flex items-center justify-center shrink-0">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </div>
                        <span>100 items limit</span>
                      </div>
                      <div className="flex items-center gap-2.5 text-muted-foreground">
                        <div className="w-4 h-4 rounded-full bg-sky-500/10 text-sky-500 flex items-center justify-center shrink-0">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </div>
                        <span>Basic POS</span>
                      </div>
                      <div className="flex items-center gap-2.5 text-muted-foreground">
                        <div className="w-4 h-4 rounded-full bg-sky-500/10 text-sky-500 flex items-center justify-center shrink-0">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </div>
                        <span>Basic Reports</span>
                      </div>
                      <div className="flex items-center gap-2.5 text-muted-foreground">
                        <div className="w-4 h-4 rounded-full bg-sky-500/10 text-sky-500 flex items-center justify-center shrink-0">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </div>
                        <span>Single user</span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-6 space-y-2.5">
                    <div className="flex justify-center">
                      <span className="inline-block text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20">
                        No Card Needed
                      </span>
                    </div>
                    <Button
                      disabled={currentPlanNormalized === "free"}
                      onClick={() => openUpgradeModal("free")}
                      variant={currentPlanNormalized === "free" ? "outline" : "default"}
                      className={`w-full h-11 rounded-2xl text-xs font-extrabold uppercase tracking-wider ${
                        currentPlanNormalized === "free"
                          ? "border-border text-muted-foreground cursor-default"
                          : "cta-btn bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0"
                      }`}
                    >
                      {currentPlanNormalized === "free" ? "ACTIVE TIER" : "SWITCH TO FREE"}
                    </Button>
                  </div>
                </div>
              );
            })()}

            {/* 2. STANDARD PLAN */}
            {(() => {
              const stdBadge = badgeOf("standard", billingCycle);
              const stdPop = typeof isPopular === "function" ? isPopular("standard", billingCycle) : false;
              return (
                <div
                  className={`premium-card card-glow-indigo animate-enter stagger-2 p-6 sm:p-7 rounded-3xl flex flex-col justify-between group ${
                    effectiveTier === "standard" || stdPop
                      ? "border-sky-500/60 ring-2 ring-sky-500/20"
                      : ""
                  }`}
                >
                  <div className="space-y-5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="w-12 h-12 rounded-2xl bg-sky-500/10 text-sky-500 flex items-center justify-center border border-sky-500/20 group-hover:scale-110 transition-transform">
                        <Zap className="w-6 h-6" />
                      </div>
                      {stdBadge && (
                        <span className="inline-block text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full bg-sky-500 text-white shadow-xs">
                          {stdBadge}
                        </span>
                      )}
                    </div>
                    <div>
                      <h3 className="text-xl font-bold text-foreground">Standard Plan</h3>
                      <p className="text-xs text-muted-foreground mt-1">
                        The standard for growing retail businesses.
                      </p>
                    </div>

                    <div className="flex items-baseline gap-1">
                      <span className="text-3xl sm:text-4xl font-black text-foreground">
                        {fx(billingCycle === "lifetime" ? priceOf("standard", "lifetime", 299.99) : billingCycle === "yearly" ? planPricing.standard.yearly : planPricing.standard.monthly)}
                      </span>
                      <span className="text-xs font-bold text-muted-foreground uppercase">
                        {billingCycle === "lifetime" ? "ONE-TIME" : billingCycle === "yearly" ? "/ YR" : "/ MO"}
                      </span>
                    </div>

                    {/* Features */}
                    <div className="space-y-3 pt-2 border-t border-border/60 text-xs">
                      <div className="flex items-center gap-2.5 text-muted-foreground">
                        <div className="w-4 h-4 rounded-full bg-sky-500/10 text-sky-500 flex items-center justify-center shrink-0">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </div>
                        <span>1,000 items limit</span>
                      </div>
                      <div className="flex items-center gap-2.5 text-muted-foreground">
                        <div className="w-4 h-4 rounded-full bg-sky-500/10 text-sky-500 flex items-center justify-center shrink-0">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </div>
                        <span>Full POS &amp; Returns</span>
                      </div>
                      <div className="flex items-center gap-2.5 text-muted-foreground">
                        <div className="w-4 h-4 rounded-full bg-sky-500/10 text-sky-500 flex items-center justify-center shrink-0">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </div>
                        <span>Multi-user support</span>
                      </div>
                      <div className="flex items-center gap-2.5 text-muted-foreground">
                        <div className="w-4 h-4 rounded-full bg-sky-500/10 text-sky-500 flex items-center justify-center shrink-0">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </div>
                        <span>Supplier Portal</span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-6">
                    <Button
                      disabled={
                        effectiveTier === "premium" ||
                        (currentPlanNormalized === "lifetime" && effectiveTier !== "standard") ||
                        (effectiveTier === "standard" && (billingCycle !== "lifetime" || activeCycleIsLifetime))
                      }
                      onClick={() => openUpgradeModal("standard")}
                      className={`w-full h-11 rounded-2xl text-xs font-extrabold uppercase tracking-wider ${
                        effectiveTier === "premium" ||
                        (currentPlanNormalized === "lifetime" && effectiveTier !== "standard") ||
                        (effectiveTier === "standard" && (billingCycle !== "lifetime" || activeCycleIsLifetime))
                          ? "border-border bg-muted/60 text-muted-foreground cursor-default"
                          : "cta-btn bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white border-0 flex items-center justify-center gap-1.5"
                      }`}
                    >
                      {effectiveTier === "standard" && activeCycleIsLifetime ? (
                        "ACTIVE TIER (LIFETIME)"
                      ) : effectiveTier === "premium" || (currentPlanNormalized === "lifetime" && effectiveTier !== "standard") ? (
                        "LIFETIME VIP ACTIVE"
                      ) : effectiveTier === "standard" && billingCycle !== "lifetime" ? (
                        "ACTIVE TIER"
                      ) : (
                        <>
                          {billingCycle === "lifetime" ? ctaTextOf("standard", "UNLOCK LIFETIME", "lifetime") : "UPGRADE NOW"} <ArrowRight className="w-4 h-4" />
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              );
            })()}

            {/* 3. PREMIUM PLAN */}
            {(() => {
              const premBadge = badgeOf("premium", billingCycle);
              const premPop = typeof isPopular === "function" ? isPopular("premium", billingCycle) : false;
              return (
                <div
                  className={`premium-card card-glow-violet animate-enter stagger-3 p-6 sm:p-7 rounded-3xl flex flex-col justify-between group ${
                    effectiveTier === "premium" || (currentPlanNormalized === "lifetime" && effectiveTier !== "standard") || premPop || billingCycle === "yearly"
                      ? "border-purple-500/60 ring-2 ring-purple-500/20"
                      : ""
                  }`}
                >
                  <div className="space-y-5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="w-12 h-12 rounded-2xl bg-purple-500/10 text-purple-400 flex items-center justify-center border border-purple-500/20 group-hover:scale-110 transition-transform">
                        <Crown className="w-6 h-6" />
                      </div>
                      {premBadge && (
                        <span className="inline-block text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-full bg-violet-600 text-white shadow-xs">
                          {premBadge}
                        </span>
                      )}
                    </div>
                    <div>
                      <h3 className="text-xl font-bold text-foreground">Premium Plan</h3>
                      <p className="text-xs text-muted-foreground mt-1">
                        Total business intelligence &amp; AI automation.
                      </p>
                    </div>

                    <div className="flex items-baseline gap-1">
                      <span className="text-3xl sm:text-4xl font-black text-foreground">
                        {fx(billingCycle === "lifetime" ? priceOf("premium", "lifetime", 499.99) : billingCycle === "yearly" ? planPricing.premium.yearly : planPricing.premium.monthly)}
                      </span>
                      <span className="text-xs font-bold text-muted-foreground uppercase">
                        {billingCycle === "lifetime" ? "ONE-TIME" : billingCycle === "yearly" ? "/ YR" : "/ MO"}
                      </span>
                    </div>

                    {/* Features */}
                    <div className="space-y-3 pt-2 border-t border-border/60 text-xs">
                      <div className="flex items-center gap-2.5 text-muted-foreground">
                        <div className="w-4 h-4 rounded-full bg-purple-500/10 text-purple-400 flex items-center justify-center shrink-0">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </div>
                        <span>Unlimited items</span>
                      </div>
                      <div className="flex items-center gap-2.5 text-muted-foreground">
                        <div className="w-4 h-4 rounded-full bg-purple-500/10 text-purple-400 flex items-center justify-center shrink-0">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </div>
                        <span>Multi-branch sync</span>
                      </div>
                      <div className="flex items-center gap-2.5 text-muted-foreground">
                        <div className="w-4 h-4 rounded-full bg-purple-500/10 text-purple-400 flex items-center justify-center shrink-0">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </div>
                        <span>AI Insights</span>
                      </div>
                      <div className="flex items-center gap-2.5 text-muted-foreground">
                        <div className="w-4 h-4 rounded-full bg-purple-500/10 text-purple-400 flex items-center justify-center shrink-0">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </div>
                        <span>Expiry Tracking</span>
                      </div>
                    </div>
                  </div>

                  <div className="pt-6">
                    <Button
                      disabled={
                        (effectiveTier === "premium" || (currentPlanNormalized === "lifetime" && effectiveTier !== "standard")) &&
                        (billingCycle !== "lifetime" || activeCycleIsLifetime)
                      }
                      onClick={() => openUpgradeModal("premium")}
                      className={`w-full h-11 rounded-2xl text-xs font-extrabold uppercase tracking-wider ${
                        (effectiveTier === "premium" || (currentPlanNormalized === "lifetime" && effectiveTier !== "standard")) &&
                        (billingCycle !== "lifetime" || activeCycleIsLifetime)
                          ? "border-border bg-muted/60 text-muted-foreground cursor-default"
                          : "cta-btn bg-gradient-to-r from-violet-500 to-purple-600 hover:from-violet-600 hover:to-purple-700 text-white border-0 flex items-center justify-center gap-1.5"
                      }`}
                    >
                      {(effectiveTier === "premium" || (currentPlanNormalized === "lifetime" && effectiveTier !== "standard")) &&
                      (billingCycle !== "lifetime" || activeCycleIsLifetime) ? (
                        activeCycleIsLifetime ? "ACTIVE TIER (LIFETIME)" : "ACTIVE TIER"
                      ) : (
                        <>
                          {billingCycle === "lifetime" ? ctaTextOf("premium", "UNLOCK LIFETIME", "lifetime") : "UPGRADE NOW"} <ArrowRight className="w-4 h-4" />
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>

        {/* ========================================================================= */}
        {/* DETAILED INFRASTRUCTURE COMPARISON TABLE (NON-SCROLLABLE ON ALL SCREENS)  */}
        {/* ========================================================================= */}
        <div className="premium-card card-glow-sky animate-enter p-4 sm:p-8 rounded-2xl sm:rounded-3xl overflow-hidden space-y-4">
          <div className="pb-3 border-b border-border/60">
            <h3 className="text-base sm:text-lg font-bold text-foreground">Infrastructure Comparison</h3>
            <p className="text-xs text-muted-foreground">
              Deep-dive matrix of architectural limitations and module allocations.
            </p>
          </div>

          {(() => {
            const comparisonRows = [
              { label: "Inventory Management", free: "BASIC", standard: "ADVANCED", premium: "ENTERPRISE" },
              { label: "POS System", free: "STANDARD", standard: "STANDARD", premium: "HIGH-VELOCITY" },
              { label: "Purchases System", free: false, standard: true, premium: true },
              { label: "Reports", free: "BASIC (PDF)", standard: "ADVANCED (CSV)", premium: "REAL-TIME AI" },
              { label: "Analytics", free: false, standard: false, premium: true },
              { label: "Team Members", free: "1 USER", standard: "UP TO 5", premium: "UNLIMITED" },
              { label: "Barcode Scanner", free: "MANUAL", standard: "HARDWARE", premium: "VISION + HW" },
              { label: "Expiry Tracking", free: false, standard: false, premium: true },
              { label: "Priority Support", free: false, standard: "EMAIL", premium: "24/7 DEDICATED" },
            ];

            const renderCell = (val: string | boolean, tone: "free" | "standard" | "premium") => {
              if (val === false) return <span className="text-muted-foreground">—</span>;
              if (val === true) {
                return (
                  <span
                    className={`w-4 h-4 rounded-full inline-flex items-center justify-center ${
                      tone === "premium"
                        ? "bg-purple-500/15 text-purple-500 dark:text-purple-400"
                        : "bg-sky-500/15 text-sky-500"
                    }`}
                  >
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                  </span>
                );
              }
              return (
                <span
                  className={
                    tone === "premium"
                      ? "font-bold text-purple-500 dark:text-purple-400"
                      : tone === "standard"
                      ? "font-semibold text-foreground"
                      : "text-muted-foreground"
                  }
                >
                  {val}
                </span>
              );
            };

            return (
              <>
                {/* Mobile & Small Screen Stacked Comparison Matrix (< md) — Zero Left-Right Scroll */}
                <div className="md:hidden divide-y divide-border/50" data-testid="subscription-comparison-mobile">
                  {comparisonRows.map((row) => (
                    <div key={row.label} className="py-3 first:pt-1 last:pb-1 space-y-2 min-w-0">
                      <p className="text-xs font-bold text-foreground">{row.label}</p>
                      <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                        <div className="rounded-lg bg-muted/40 border border-border/50 px-2 py-1.5 min-w-0 text-center">
                          <span className="block text-[8px] font-extrabold tracking-wider text-muted-foreground uppercase">FREE</span>
                          <div className="mt-0.5 truncate">{renderCell(row.free, "free")}</div>
                        </div>
                        <div className="rounded-lg bg-sky-500/5 border border-sky-500/20 px-2 py-1.5 min-w-0 text-center">
                          <span className="block text-[8px] font-extrabold tracking-wider text-sky-500 dark:text-sky-400 uppercase">STANDARD</span>
                          <div className="mt-0.5 truncate">{renderCell(row.standard, "standard")}</div>
                        </div>
                        <div className="rounded-lg bg-purple-500/5 border border-purple-500/20 px-2 py-1.5 min-w-0 text-center">
                          <span className="block text-[8px] font-extrabold tracking-wider text-purple-500 dark:text-purple-400 uppercase">PREMIUM</span>
                          <div className="mt-0.5 truncate">{renderCell(row.premium, "premium")}</div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop Table (>= md) — Fits natively with zero horizontal scrolling */}
                <div className="hidden md:block w-full">
                  <table className="w-full table-fixed text-xs text-left">
                    <thead>
                      <tr className="border-b border-border/60 text-[10px] font-extrabold uppercase tracking-widest text-muted-foreground">
                        <th className="py-3 px-3 w-[34%]">INFRASTRUCTURE</th>
                        <th className="py-3 px-3 w-[22%]">FREE</th>
                        <th className="py-3 px-3 w-[22%] text-sky-500 dark:text-sky-400">STANDARD</th>
                        <th className="py-3 px-3 w-[22%] text-purple-500 dark:text-purple-400">PREMIUM</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/40 font-medium">
                      {comparisonRows.map((row) => (
                        <tr key={row.label}>
                          <td className="py-3.5 px-3 font-semibold text-foreground">{row.label}</td>
                          <td className="py-3.5 px-3">{renderCell(row.free, "free")}</td>
                          <td className="py-3.5 px-3">{renderCell(row.standard, "standard")}</td>
                          <td className="py-3.5 px-3">{renderCell(row.premium, "premium")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            );
          })()}
        </div>

        {/* ========================================================================= */}
        {/* BOTTOM 2-COLUMN GRID (AUTHORIZED GATEWAY + RECENT AUDIT HISTORY)          */}
        {/* ========================================================================= */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* LEFT: AUTHORIZED GATEWAY */}
          <div className="glass-card card-glow-sky animate-enter stagger-1 p-5 sm:p-7 rounded-3xl flex flex-col justify-between space-y-5">
            <div className="space-y-4">
              <div className="flex items-center gap-2.5">
                <CreditCard className="w-5 h-5 text-sky-500" />
                <h3 className="text-base font-bold text-foreground">Authorized Gateway</h3>
              </div>

              {/* Case 1: Plan Assigned Manually by Admin (recurring plans only; Lifetime never needs renewal method) */}
              {isAdminManualPlan && !paymentCard && isRecurringPaidPlan ? (
                <div className="p-4 sm:p-5 rounded-2xl bg-amber-500/10 dark:bg-amber-500/5 border border-amber-500/30 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                  <div className="flex items-start sm:items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-amber-500/20 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 border border-amber-500/30">
                      <ShieldAlert className="w-5 h-5 stroke-[2.2]" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-xs font-bold text-foreground">Admin Manual Plan Assignment</p>
                        <span className="text-[9px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                          NO PAYMENT METHOD
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">
                        This plan was assigned manually by the admin. Please add your personal payment method (Card or PayPal) to enable renewals.
                      </p>
                    </div>
                  </div>
                  <Button
                    onClick={() => setCardModalOpen(true)}
                    className="cta-btn h-8 px-3.5 rounded-xl text-xs font-bold bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white border-0 shrink-0 gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Payment Method
                  </Button>
                </div>
              ) : paymentCard ? (
                /* Case 2: Real User-Added Payment Method (Card or PayPal) */
                <div className="p-4 sm:p-5 rounded-2xl bg-card border border-border/80 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                  <div className="flex items-start sm:items-center gap-3.5">
                    <div className="w-11 h-11 rounded-2xl bg-sky-500/10 text-sky-500 flex items-center justify-center shrink-0 border border-sky-500/20 font-bold">
                      {paymentCard.type === "paypal" ? (
                        <Wallet className="w-5 h-5 text-sky-500" />
                      ) : (
                        <CreditCard className="w-5 h-5 text-sky-500" />
                      )}
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-extrabold text-foreground tracking-wide">
                          {paymentCard.type === "paypal"
                            ? "PayPal Account"
                            : `${paymentCard.brand || "Card"} •••• ${paymentCard.last4}`}
                        </p>
                        <span className="text-[9px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25">
                          USER VERIFIED METHOD
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        {paymentCard.type === "paypal"
                          ? `Account Email: ${paymentCard.paypalEmail || email}`
                          : `Expires: ${paymentCard.expMonth}/${paymentCard.expYear} • Cardholder: ${paymentCard.holderName || "Workspace Owner"}`}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setCardModalOpen(true)}
                      className="h-8 px-3 rounded-xl text-[11px] font-bold border-border/80 hover:bg-muted"
                    >
                      Update
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleRemovePaymentMethod}
                      disabled={removingPaymentMethod}
                      className="h-8 px-2 rounded-xl text-[11px] font-semibold text-rose-500 hover:text-rose-600 hover:bg-rose-500/10"
                      title="Detach payment method"
                    >
                      {removingPaymentMethod ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                    </Button>
                  </div>
                </div>
              ) : currentPlanNormalized === "free" ? (
                /* Case 3: Free Tier with no method */
                <div className="p-4 rounded-2xl bg-muted/40 dark:bg-muted/20 border border-border/80 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-muted text-muted-foreground flex items-center justify-center shrink-0">
                      <Box className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-xs font-bold text-foreground">Free Tier • No Payment Method Required</p>
                      <p className="text-[10px] text-muted-foreground mt-0.5">Link a personal card or PayPal anytime for instant upgrades</p>
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCardModalOpen(true)}
                    className="h-8 px-3 rounded-xl text-[10px] font-bold border-border/80 hover:bg-muted gap-1"
                  >
                    <Plus className="w-3 h-3" /> ADD METHOD
                  </Button>
                </div>
              ) : (
                /* Case 4: No payment method on file */
                <div className="p-4 rounded-2xl bg-muted/40 dark:bg-muted/20 border border-border/80 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-muted text-muted-foreground flex items-center justify-center shrink-0">
                      <CreditCard className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-xs font-bold text-foreground">No payment method on file</p>
                      <p className="text-[10px] text-muted-foreground mt-0.5">Add a Credit/Debit Card or PayPal to authorize automatic renewals</p>
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setCardModalOpen(true)}
                    className="h-8 px-3 rounded-xl text-[10px] font-bold border-border/80 hover:bg-muted gap-1"
                  >
                    <Plus className="w-3 h-3" /> ADD METHOD
                  </Button>
                </div>
              )}
            </div>

            <Button
              variant="outline"
              onClick={() => setCardModalOpen(true)}
              className="cta-btn-outline w-full h-11 rounded-2xl border-dashed text-xs font-bold text-foreground flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> {paymentCard ? "LINK OR REPLACE PAYMENT METHOD" : "ADD PERSONAL PAYMENT METHOD"}
            </Button>
          </div>

          {/* RIGHT: RECENT AUDIT HISTORY (INVOICES) */}
          <div className="glass-card card-glow-violet animate-enter stagger-2 p-6 sm:p-7 rounded-3xl flex flex-col justify-between space-y-4">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  {settings?.invoice_branding?.include_branding !== false && settings?.logo_url ? (
                    <img
                      src={settings.logo_url}
                      alt={settings?.app_name || "Brand Logo"}
                      className="h-6 max-w-[90px] object-contain rounded-md"
                    />
                  ) : (
                    <FileText className="w-5 h-5 text-purple-400" />
                  )}
                  <h3 className="text-base font-bold text-foreground">Recent Audit History</h3>
                </div>
                <span className="text-[10px] font-bold text-muted-foreground uppercase">
                  {invoices.length} RECEIPTS
                </span>
              </div>

              {/* Invoices List */}
              <div className="space-y-2.5 divide-y divide-border/30 max-h-56 overflow-y-auto pr-1">
                {loadingInvoices ? (
                  <div className="space-y-3 py-2">
                    {Array.from({ length: 3 }).map((_, i) => (
                      <div key={i} className="flex items-center justify-between gap-3 py-1">
                        <div className="flex items-center gap-3">
                          <Skeleton className="w-8 h-8 rounded-xl shrink-0" />
                          <div className="space-y-1">
                            <Skeleton className="h-3.5 w-24" />
                            <Skeleton className="h-2.5 w-16" />
                          </div>
                        </div>
                        <Skeleton className="h-4 w-14" />
                      </div>
                    ))}
                  </div>
                ) : invoices.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-6 text-center">No invoices on record.</p>
                ) : (
                  invoices.slice(0, 5).map((inv) => {
                    const displayInvNum = formatBrandedInvoiceNumber(inv.invoice_number, settings?.invoice_prefix);
                    return (
                    <div key={inv.id} className="pt-2.5 first:pt-0 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-xl bg-purple-500/10 text-purple-400 flex items-center justify-center shrink-0">
                          <FileText className="w-4 h-4" />
                        </div>
                        <div>
                          <p className="text-xs font-bold text-foreground">{displayInvNum}</p>
                          <p className="text-[10px] text-muted-foreground uppercase">
                            {new Date(inv.issue_date).toLocaleDateString("en-US", {
                              month: "short",
                              day: "2-digit",
                              year: "numeric",
                            })}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="text-right">
                          <p className="text-xs font-extrabold text-foreground">${inv.amount.toFixed(2)}</p>
                          <span className="inline-block px-1.5 py-0.2 rounded text-[9px] font-extrabold uppercase bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
                            {inv.status}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDownloadInvoice(inv)}
                          title="Download PDF"
                          className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted/80 transition-colors"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );})
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ========================================================================= */}
        {/* SUBSCRIPTION LIFECYCLE & RENEWAL ATTEMPT LOGS                             */}
        {/* ========================================================================= */}
        {(lifecycleSummary?.events?.length > 0 || lifecycleSummary?.renewalAttempts?.length > 0) && (
          <div className="glass-card card-glow-sky animate-enter p-6 rounded-3xl space-y-4">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h3 className="text-base font-bold text-foreground">Subscription Lifecycle & Renewal History</h3>
                <p className="text-xs text-muted-foreground">
                  Authoritative audit trail of activations, renewals, expiry transitions, and payment attempts.
                </p>
              </div>
              {lifecycleSummary?.channelCapabilities && (
                <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-muted text-muted-foreground border border-border">
                  In-App Bell: Active • Email Transport: {lifecycleSummary.channelCapabilities.emailConfigured ? "Configured" : "Not Configured"}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="space-y-2">
                <p className="text-[10px] font-extrabold uppercase tracking-wider text-muted-foreground">Lifecycle Events</p>
                {(lifecycleSummary?.events || []).slice(0, 6).map((ev: any) => (
                  <div key={ev.id} className="p-3 rounded-xl bg-muted/30 border border-border/60 flex items-start justify-between gap-2">
                    <div>
                      <p className="font-bold text-foreground uppercase text-[11px]">{String(ev.eventType || "").replace(/_/g, " ")}</p>
                      <p className="text-[11px] text-muted-foreground">{ev.reason}</p>
                    </div>
                    <span className="text-[10px] text-muted-foreground shrink-0">
                      {new Date(ev.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                ))}
              </div>
              <div className="space-y-2">
                <p className="text-[10px] font-extrabold uppercase tracking-wider text-muted-foreground">Auto-Renew Attempts</p>
                {(lifecycleSummary?.renewalAttempts || []).length === 0 ? (
                  <p className="text-xs text-muted-foreground p-3 rounded-xl bg-muted/20 border border-border/50">
                    No off-session auto-renewal charges attempted yet.
                  </p>
                ) : (
                  (lifecycleSummary?.renewalAttempts || []).slice(0, 6).map((att: any) => (
                    <div key={att.id} className="p-3 rounded-xl bg-muted/30 border border-border/60 flex items-start justify-between gap-2">
                      <div>
                        <p className="font-bold text-foreground text-[11px] uppercase">
                          {att.provider} • {att.status} ({att.currency} {Number(att.amount || 0).toFixed(2)})
                        </p>
                        {att.failureReason && <p className="text-[11px] text-rose-500">{att.failureReason}</p>}
                      </div>
                      <span className="text-[10px] text-muted-foreground shrink-0">
                        {new Date(att.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ========================================================================= */}
      {/* UPGRADE / CHECKOUT CONFIRMATION MODAL (VERIFIED PAYMENT REQUIRED)         */}
      {/* ========================================================================= */}
      <Dialog open={upgradeModalOpen} onOpenChange={setUpgradeModalOpen}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto p-6 sm:p-7 rounded-3xl">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-sky-400/15 text-sky-500 flex items-center justify-center shrink-0">
                <Crown className="w-6 h-6 stroke-[2.2]" />
              </div>
              <div>
                <DialogTitle className="text-xl sm:text-2xl font-bold tracking-tight text-foreground capitalize">
                  {selectedPlanKey === "free" ? "Switch to Free Tier" : `Checkout • ${selectedPlanKey} Plan`}
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                  {selectedPlanKey === "free"
                    ? "Revert your workspace to the complimentary Free tier."
                    : "Complete secure Card or PayPal checkout to unlock your upgraded plan."}
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="space-y-4 pt-3 text-xs">
            {/* Cycle Selector */}
            {selectedPlanKey !== "free" && (
              <div>
                <label className="text-[10px] font-extrabold uppercase tracking-widest text-muted-foreground block mb-1.5">
                  BILLING FREQUENCY
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedCycleForUpgrade("monthly")}
                    className={`p-2.5 sm:p-3 rounded-2xl border text-left transition-all ${
                      selectedCycleForUpgrade === "monthly"
                        ? "border-sky-500 bg-sky-500/5 text-foreground font-bold"
                        : "border-border/80 text-muted-foreground hover:border-border"
                    }`}
                  >
                    <p className="text-xs">Monthly</p>
                    <p className="text-[10px] font-bold text-muted-foreground mt-0.5">
                      {fx(selectedPlanKey === "premium" ? planPricing.premium.monthly : planPricing.standard.monthly)}
                      /mo
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedCycleForUpgrade("yearly")}
                    className={`p-2.5 sm:p-3 rounded-2xl border text-left transition-all ${
                      selectedCycleForUpgrade === "yearly"
                        ? "border-sky-500 bg-sky-500/5 text-foreground font-bold"
                        : "border-border/80 text-muted-foreground hover:border-border"
                    }`}
                  >
                    <p className="text-xs flex items-center justify-between">
                      <span>Yearly</span>
                      <span className="text-[9px] font-black text-emerald-500">-20%</span>
                    </p>
                    <p className="text-[10px] font-bold text-muted-foreground mt-0.5">
                      {fx(selectedPlanKey === "premium" ? planPricing.premium.yearly : planPricing.standard.yearly)}
                      /yr
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedCycleForUpgrade("lifetime")}
                    className={`p-2.5 sm:p-3 rounded-2xl border text-left transition-all ${
                      selectedCycleForUpgrade === "lifetime"
                        ? "border-amber-500 bg-amber-500/5 text-foreground font-bold"
                        : "border-border/80 text-muted-foreground hover:border-border"
                    }`}
                  >
                    <p className="text-xs flex items-center justify-between">
                      <span>Lifetime</span>
                      <span className="text-[9px] font-black text-amber-500">DEAL</span>
                    </p>
                    <p className="text-[10px] font-bold text-muted-foreground mt-0.5">
                      {fx(priceOf(selectedPlanKey, "lifetime", selectedPlanKey === "standard" ? 299.99 : 499.99))}
                    </p>
                  </button>
                </div>
              </div>
            )}

            {/* Coupon & Referral Fields (paid plans only) */}
            {selectedPlanKey !== "free" && (
              <div className="space-y-3">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-[10px] font-extrabold uppercase tracking-widest text-muted-foreground">
                      PROMOTIONAL COUPON
                    </label>
                    {couponApplied && (
                      <button
                        type="button"
                        onClick={() => {
                          setCouponApplied(false);
                          setAppliedCouponData(null);
                          setCouponDiscount(0);
                          setCouponCode("");
                        }}
                        className="text-[10px] text-muted-foreground hover:text-destructive underline cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <Input
                      value={couponCode}
                      onChange={(e) => {
                        setCouponCode(e.target.value);
                        if (couponApplied) {
                          setCouponApplied(false);
                          setAppliedCouponData(null);
                          setCouponDiscount(0);
                        }
                      }}
                      placeholder="Enter discount code"
                      className="h-10 rounded-2xl uppercase tracking-wider text-xs font-mono font-bold"
                      disabled={couponApplied}
                    />
                    <Button
                      type="button"
                      onClick={() => handleApplyCoupon()}
                      disabled={validatingCoupon || couponApplied || !couponCode.trim()}
                      variant="outline"
                      className="h-10 px-4 rounded-2xl text-xs font-bold shrink-0"
                    >
                      {validatingCoupon ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : couponApplied ? "Applied ✓" : "Apply"}
                    </Button>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-[10px] font-extrabold uppercase tracking-widest text-muted-foreground">
                      REFERRAL CODE (OPTIONAL)
                    </label>
                    {upgradeReferralApplied && (
                      <button
                        type="button"
                        onClick={() => {
                          userRemovedReferralRef.current = true;
                          setUpgradeReferralApplied(null);
                          setUpgradeReferralCode("");
                          setUpgradeReferralError("");
                          try {
                            localStorage.removeItem("geflow_referral_code");
                          } catch {
                            /* ignore */
                          }
                        }}
                        className="text-[10px] text-muted-foreground hover:text-destructive underline cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  <div className="flex gap-2">
                    <Input
                      value={upgradeReferralCode}
                      onChange={(e) => {
                        setUpgradeReferralCode(e.target.value.toUpperCase());
                        setUpgradeReferralError("");
                        if (upgradeReferralApplied) setUpgradeReferralApplied(null);
                      }}
                      placeholder="GEF-XXXX"
                      className="h-10 rounded-2xl uppercase tracking-wider text-xs font-mono font-bold"
                    />
                    <Button
                      type="button"
                      onClick={() => handleApplyUpgradeReferral()}
                      disabled={validatingReferral || !upgradeReferralCode.trim()}
                      variant="outline"
                      className="h-10 px-4 rounded-2xl text-xs font-bold shrink-0"
                    >
                      {validatingReferral ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : upgradeReferralApplied ? "Verified ✓" : "Apply"}
                    </Button>
                  </div>
                  {upgradeReferralError && (
                    <div className="mt-1 space-y-1">
                      <p className="text-[11px] text-amber-600 dark:text-amber-400">{upgradeReferralError}</p>
                      {couponApplied && upgradeReferralCode.trim() && (
                        <button
                          type="button"
                          onClick={() => {
                            const codeToUse = upgradeReferralCode.trim().toUpperCase();
                            setCouponApplied(false);
                            setAppliedCouponData(null);
                            setCouponDiscount(0);
                            setCouponCode("");
                            userRemovedReferralRef.current = false;
                            setTimeout(() => handleApplyUpgradeReferral(codeToUse, selectedPlanKey, selectedCycleForUpgrade, false), 60);
                          }}
                          className="text-[11px] font-semibold text-primary underline cursor-pointer"
                        >
                          Remove coupon & apply referral instead
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Price Summary */}
            <div className="p-4 rounded-2xl bg-sky-500/5 border border-sky-500/20 space-y-1.5">
              <div className="flex justify-between text-muted-foreground">
                <span>Subtotal</span>
                <span>{fx(rawUpgradePrice)}</span>
              </div>
              {couponApplied && appliedCouponData && (
                <div className="flex justify-between text-emerald-500 font-bold">
                  <span>Coupon ({appliedCouponData.label})</span>
                  <span>-{fx(calculatedDiscountAmount)}</span>
                </div>
              )}
              {!couponApplied && upgradeReferralApplied && calculatedDiscountAmount > 0 && (
                <div className="flex justify-between text-emerald-500 font-bold">
                  <span>Referral ({upgradeReferralApplied.code})</span>
                  <span>-{fx(calculatedDiscountAmount)}</span>
                </div>
              )}
              <div className="flex justify-between font-bold text-sm text-foreground pt-1.5 border-t border-sky-500/20">
                <span>Total Due Now</span>
                <span className="text-base text-sky-400 font-black">
                  {fx(finalUpgradePrice)}
                </span>
              </div>
            </div>

            {selectedPlanKey === "free" ? (
              <Button
                onClick={handleDowngradeToFree}
                disabled={upgradeBusy}
                className="cta-btn w-full h-12 rounded-2xl bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white font-bold text-sm border-0"
              >
                {upgradeBusy ? "Updating Plan..." : "Confirm Switch to Free Tier"}
              </Button>
            ) : gatewaysLoading ? (
              <div className="py-6 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin text-sky-500" />
                <span>Checking payment gateway...</span>
              </div>
            ) : !stripeEnabled && !stripePublishableKey && !paypalClientId ? (
              <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs">
                {stripeConfigReason || paypalConfigReason || "Online checkout gateway is not currently enabled. Paid plans cannot be activated without verified payment."}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2 p-1 bg-muted/60 rounded-2xl border border-border/70">
                  <button
                    type="button"
                    onClick={() => setUpgradeCheckoutTab("card")}
                    className={`flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-extrabold tracking-wider transition-all ${
                      upgradeCheckoutTab === "card"
                        ? "bg-card text-foreground shadow-xs border border-border/80"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <CreditCard className="w-4 h-4 text-sky-500" />
                    <span>PAY WITH CARD</span>
                    {stripeEnabled && (
                      <span className="text-[9px] px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-600 dark:text-sky-400 font-extrabold">
                        STRIPE
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setUpgradeCheckoutTab("paypal")}
                    className={`flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-extrabold tracking-wider transition-all ${
                      upgradeCheckoutTab === "paypal"
                        ? "bg-card text-foreground shadow-xs border border-border/80"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Wallet className="w-4 h-4 text-sky-500" />
                    <span>PAY WITH PAYPAL</span>
                  </button>
                </div>

                {upgradeCheckoutTab === "card" && stripeEnabled ? (
                  stripePublishableKey ? (
                    <StripeCardSection
                      publishableKey={stripePublishableKey}
                      plan={selectedPlanKey}
                      cycle={selectedCycleForUpgrade}
                      amount={finalUpgradePrice}
                      couponCode={couponApplied && appliedCouponData ? appliedCouponData.code : null}
                      referralCode={!couponApplied ? (upgradeReferralApplied?.code || upgradeReferralCode.trim() || null) : null}
                      email={email || undefined}
                      fullName={fullName || undefined}
                      ensureAuth={ensureAuthenticatedForUpgrade}
                      onSuccess={handleUpgradeCheckoutSuccess}
                      isRenewal={isRenewalCheckout}
                      ctaLabel={
                        selectedCycleForUpgrade === "lifetime"
                          ? "COMPLETE LIFETIME PURCHASE"
                          : isRenewalCheckout
                          ? "RENEW SUBSCRIPTION NOW"
                          : "COMPLETE UPGRADE PAYMENT"
                      }
                      priceLabel={fx(finalUpgradePrice)}
                    />
                  ) : (
                    <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs">
                      {stripeConfigReason || "Stripe card checkout is enabled in Admin → Payment Settings, waiting for valid Publishable & Secret keys."}
                    </div>
                  )
                ) : paypalClientId ? (
                  <PayPalScriptProvider
                    key={paypalClientId}
                    options={{
                      clientId: paypalClientId,
                      currency: "USD",
                      intent: "capture",
                      components: paypalCardFieldsSupported ? "buttons,card-fields" : "buttons",
                    }}
                  >
                    {upgradeCheckoutTab === "card" ? (
                      <PayPalCardSection
                        plan={selectedPlanKey}
                        cycle={selectedCycleForUpgrade}
                        amount={finalUpgradePrice}
                        couponCode={couponApplied && appliedCouponData ? appliedCouponData.code : null}
                        referralCode={!couponApplied ? (upgradeReferralApplied?.code || upgradeReferralCode.trim() || null) : null}
                        email={email || undefined}
                        fullName={fullName || undefined}
                        ensureAuth={ensureAuthenticatedForUpgrade}
                        onSuccess={handleUpgradeCheckoutSuccess}
                        ctaLabel={selectedCycleForUpgrade === "lifetime" ? "COMPLETE LIFETIME PURCHASE" : "COMPLETE UPGRADE PAYMENT"}
                        priceLabel={fx(finalUpgradePrice)}
                      />
                    ) : (
                      <PayPalWalletSection
                        plan={selectedPlanKey}
                        cycle={selectedCycleForUpgrade}
                        amount={finalUpgradePrice}
                        couponCode={couponApplied && appliedCouponData ? appliedCouponData.code : null}
                        referralCode={!couponApplied ? (upgradeReferralApplied?.code || upgradeReferralCode.trim() || null) : null}
                        email={email || undefined}
                        fullName={fullName || undefined}
                        payerEmail={email || undefined}
                        ensureAuth={ensureAuthenticatedForUpgrade}
                        onSuccess={handleUpgradeCheckoutSuccess}
                        ctaLabel={selectedCycleForUpgrade === "lifetime" ? "PAY LIFETIME WITH PAYPAL" : "PAY WITH PAYPAL"}
                        priceLabel={fx(finalUpgradePrice)}
                      />
                    )}
                  </PayPalScriptProvider>
                ) : (
                  <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-xs">
                    {paypalConfigReason || "PayPal checkout is currently disabled. Please switch to Pay with Card."}
                  </div>
                )}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* ========================================================================= */}
      {/* MANAGE SUBSCRIPTION MODAL                                                 */}
      {/* ========================================================================= */}
      <Dialog open={manageModalOpen} onOpenChange={setManageModalOpen}>
        <DialogContent className="max-w-md p-6 sm:p-7 rounded-3xl">
          <DialogHeader>
            <DialogTitle className="text-xl font-bold tracking-tight text-foreground">
              Manage Subscription
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground mt-0.5">
              Control renewal triggers, architectural limits, and billing state.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 pt-3 text-xs">
            {/* Auto-renew Switch */}
            <div className="p-4 rounded-2xl bg-card border border-border/80 flex items-center justify-between gap-4">
              <div>
                <p className="font-bold text-foreground">Automatic Renewal</p>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  {activeCycleIsLifetime
                    ? "Your Lifetime tier never expires and requires no automatic renewal."
                    : lifecycleRec?.provider === "stripe" && lifecycleRec?.providerCustomerId && lifecycleRec?.providerPaymentMethodId
                    ? `Automatically audit and renew tier on ${nextAuditDate}.`
                    : "Requires a recurring Stripe card authorization. Toggle on to authorize via card checkout."}
                </p>
              </div>
              <Switch
                checked={autoRenew}
                onCheckedChange={(checked) => {
                  const hasStripe = Boolean(
                    lifecycleRec?.provider === "stripe" &&
                      lifecycleRec?.providerCustomerId &&
                      lifecycleRec?.providerPaymentMethodId
                  );
                  if (checked && !hasStripe) {
                    void handleToggleAutoRenew(true);
                  } else {
                    setAutoRenew(checked);
                  }
                }}
                disabled={activeCycleIsLifetime || currentPlanNormalized === "free"}
              />
            </div>

            {/* Cancel Future Renewal at Period End */}
            <div className="p-4 rounded-2xl bg-rose-500/5 border border-rose-500/20 flex items-center justify-between gap-3">
              <div>
                <p className="font-bold text-rose-500">Cancel Future Renewal</p>
                <p className="text-[10px] text-muted-foreground mt-0.5">
                  {activeCycleIsLifetime
                    ? "Lifetime plans remain active permanently with no future billing."
                    : `Keep your already-paid access until ${nextAuditDate}, then transition cleanly to Free.`}
                </p>
              </div>
              <Button
                variant="destructive"
                size="sm"
                onClick={handleCancelSub}
                disabled={currentPlanNormalized === "free" || activeCycleIsLifetime || Boolean(lifecycleRec?.cancelAtPeriodEnd)}
                className="h-8 px-3 rounded-xl text-xs font-bold bg-rose-500 hover:bg-rose-600 shrink-0"
              >
                {activeCycleIsLifetime ? "Lifetime" : lifecycleRec?.cancelAtPeriodEnd ? "Scheduled" : "Cancel Plan"}
              </Button>
            </div>

            <Button
              onClick={handleSaveManage}
              disabled={savingManage}
              className="cta-btn w-full h-11 rounded-2xl bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white font-bold text-xs border-0"
            >
              {savingManage ? "Saving..." : "Save Preferences"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* ========================================================================= */}
      {/* ADD / UPDATE PAYMENT METHOD MODAL (SYNCED WITH CHECKOUT & ADMIN GATEWAYS) */}
      {/* ========================================================================= */}
      <Dialog open={cardModalOpen} onOpenChange={setCardModalOpen}>
        <DialogContent className="max-w-md p-6 sm:p-7 rounded-3xl">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-sky-400/15 text-sky-500 flex items-center justify-center shrink-0">
                {paymentMethodType === "paypal" ? (
                  <Wallet className="w-6 h-6 stroke-[2.2]" />
                ) : (
                  <CreditCard className="w-6 h-6 stroke-[2.2]" />
                )}
              </div>
              <div>
                <DialogTitle className="text-xl font-bold tracking-tight text-foreground">
                  {paymentCard ? "Update Payment Method" : "Add Personal Payment Method"}
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                  Synchronized with platform checkout and automated renewal gateways.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          {/* Payment Method Selector Tabs */}
          <div className="grid grid-cols-2 gap-2 p-1 bg-muted/60 rounded-2xl mt-2 border border-border/70">
            <button
              type="button"
              onClick={() => setPaymentMethodType("card")}
              className={`flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-extrabold tracking-wider transition-all ${
                paymentMethodType === "card"
                  ? "bg-card text-foreground shadow-xs border border-border/80"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <CreditCard className="w-4 h-4 text-sky-500" />
              <span>CARD</span>
            </button>
            <button
              type="button"
              onClick={() => setPaymentMethodType("paypal")}
              className={`flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-extrabold tracking-wider transition-all ${
                paymentMethodType === "paypal"
                  ? "bg-card text-foreground shadow-xs border border-border/80"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Wallet className="w-4 h-4 text-sky-500" />
              <span>PAYPAL</span>
              {isPaypalEnabled && (
                <span className="text-[9px] font-black px-1.5 py-0.2 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                  LIVE
                </span>
              )}
            </button>
          </div>

          <form onSubmit={handleSavePaymentMethod} className="space-y-4 pt-2 text-xs">
            {paymentMethodType === "card" ? (
              <>
                <div>
                  <label className="text-[10px] font-extrabold uppercase tracking-widest text-muted-foreground block mb-1.5">
                    CARDHOLDER NAME
                  </label>
                  <Input
                    value={cardName}
                    onChange={(e) => setCardName(e.target.value)}
                    placeholder="e.g. Bilal Ahmad"
                    className="h-11 rounded-2xl text-xs"
                    required
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="text-[10px] font-extrabold uppercase tracking-widest text-muted-foreground">
                      CARD NUMBER
                    </label>
                    {cardNumber.replace(/\D/g, "").length >= 4 && (
                      <span className="text-[10px] font-bold text-sky-500 bg-sky-500/10 px-2 py-0.5 rounded-md uppercase font-mono">
                        {detectCardBrand(cardNumber)}
                      </span>
                    )}
                  </div>
                  <div className="relative">
                    <Input
                      value={cardNumber}
                      onChange={(e) => {
                        const clean = e.target.value.replace(/\D/g, "").slice(0, 16);
                        const formatted = clean.replace(/(\d{4})(?=\d)/g, "$1 ");
                        setCardNumber(formatted);
                      }}
                      placeholder="4000 1234 5678 9010"
                      className="h-11 rounded-2xl text-xs font-mono tracking-wider"
                      maxLength={19}
                      required
                    />
                    <CreditCard className="w-4 h-4 text-muted-foreground absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="text-[10px] font-extrabold uppercase tracking-widest text-muted-foreground block mb-1.5">
                      EXP (MM/YY)
                    </label>
                    <Input
                      value={cardExp}
                      onChange={(e) => {
                        const clean = e.target.value.replace(/\D/g, "").slice(0, 4);
                        if (clean.length > 2) {
                          setCardExp(`${clean.slice(0, 2)}/${clean.slice(2)}`);
                        } else {
                          setCardExp(clean);
                        }
                      }}
                      placeholder="12/28"
                      className="h-11 rounded-2xl text-xs font-mono"
                      maxLength={5}
                      required
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-extrabold uppercase tracking-widest text-muted-foreground block mb-1.5">
                      CVC / CVV
                    </label>
                    <Input
                      value={cardCvc}
                      onChange={(e) => setCardCvc(e.target.value.replace(/\D/g, "").slice(0, 4))}
                      placeholder="123"
                      className="h-11 rounded-2xl text-xs font-mono"
                      maxLength={4}
                      required
                    />
                  </div>

                  <div>
                    <label className="text-[10px] font-extrabold uppercase tracking-widest text-muted-foreground block mb-1.5">
                      ZIP / POSTAL
                    </label>
                    <Input
                      value={cardZip}
                      onChange={(e) => setCardZip(e.target.value.slice(0, 10))}
                      placeholder="94103"
                      className="h-11 rounded-2xl text-xs font-mono"
                      required
                    />
                  </div>
                </div>
              </>
            ) : (
              <div className="space-y-3.5">
                <div>
                  <label className="text-[10px] font-extrabold uppercase tracking-widest text-muted-foreground block mb-1.5">
                    PAYPAL ACCOUNT EMAIL
                  </label>
                  <div className="relative">
                    <Input
                      type="email"
                      value={paypalEmailInput}
                      onChange={(e) => setPaypalEmailInput(e.target.value)}
                      placeholder="your.email@paypal.com"
                      className="h-11 rounded-2xl text-xs pl-10"
                      required
                    />
                    <Wallet className="w-4 h-4 text-muted-foreground absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-1.5 leading-relaxed">
                    Enter the primary email address linked to your verified PayPal wallet. Renewals will be billed automatically.
                  </p>
                </div>

                <div className="p-3.5 rounded-2xl bg-muted/40 border border-border/70 flex items-center gap-3">
                  <ShieldCheck className="w-5 h-5 text-emerald-500 shrink-0" />
                  <p className="text-[11px] text-muted-foreground">
                    Secured via PayPal Gateway and synchronized with platform checkout rules.
                  </p>
                </div>
              </div>
            )}

            <Button
              type="submit"
              disabled={savingCard}
              className="cta-btn w-full h-11 rounded-2xl bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white font-bold text-xs border-0 mt-2 gap-2"
            >
              {savingCard ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Verifying & Saving...
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" /> Save & Authorize Payment Method
                </>
              )}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </UserPanelGate>
  );
};

export default UserSubscription;

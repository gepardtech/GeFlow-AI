import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import Layout from "@/components/Layout";
import { ArrowLeft, ArrowRight, CheckCircle2, CreditCard, Lock, ShieldCheck, Wallet, Zap } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { getAuthRedirectUrl } from "@/lib/appUrl";
import { useToast } from "@/hooks/use-toast";
import InvoiceDialog, { InvoiceData } from "@/components/InvoiceDialog";
import { useMoney } from "@/lib/currency";
import { usePricingPlans } from "@/hooks/usePricingPlans";
import { PayPalScriptProvider } from "@paypal/react-paypal-js";
import { usePaymentGateways } from "@/hooks/usePaymentGateways";
import { PayPalCardSection, PayPalWalletSection, CaptureResult } from "@/components/checkout/PayPalPayment";
import { StripeCardSection } from "@/components/checkout/StripePayment";
import {
  validateCoupon,
  getPendingCoupon,
  clearPendingCoupon,
  isPendingCouponFromCta,
  ValidatedCouponResult,
} from "@/lib/couponHelper";
import { Tag } from "lucide-react";
import { trackAnnouncementConversion } from "@/lib/promotionsClient";
import {
  captureAndValidateReferralCode,
  clearCheckoutIntent,
  clearPendingBusinessOnboarding,
  clearStoredReferralCode,
  fetchAuthoritativeUserBusinessStatus,
  getStoredReferralCode,
  hasValidatedReferralCode,
  isAdminEmail as isPlatformAdminEmail,
  markPendingBusinessOnboarding,
  resolvePostPaymentDestination,
  saveCheckoutIntent,
  saveValidatedReferralCode,
} from "@/lib/onboardingRedirect";


type Plan = "standard" | "premium";
type Period = "monthly" | "yearly" | "lifetime";

const PLAN_DATA: Record<Plan, { name: string; entitlements: string[]; pricing: Record<Period, number> }> = {
  standard: {
    name: "Standard Plan",
    entitlements: ["1,000 items limit", "Full POS & Returns", "Multi-user support", "Financial summaries", "Supplier Portal"],
    pricing: { monthly: 9.99, yearly: 49.99, lifetime: 299.99 },
  },
  premium: {
    name: "Premium Plan",
    entitlements: ["Unlimited items", "Batch & expiry tracking", "Advanced analytics", "Multi-branch support", "Priority 24/7 support"],
    pricing: { monthly: 19.99, yearly: 149.99, lifetime: 499.99 },
  },
};

const PERIOD_LABEL: Record<Period, string> = {
  monthly: "MONTHLY CYCLE",
  yearly: "YEARLY CYCLE",
  lifetime: "LIFETIME • ONE-TIME",
};

const Checkout = () => {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { symbol: sym, taxRate, invoiceNo, price: fx } = useMoney({ scope: "platform" });
  const { priceOf, featuresOf, byKey } = usePricingPlans();
  const {
    paypalEnabled,
    paypalClientId,
    loading: gatewaysLoading,
    paypalCardFieldsSupported,
    paypalConfigReason,
    stripeEnabled,
    stripePublishableKey,
    stripeConfigReason,
  } = usePaymentGateways();

  const rawPlanParam = (params.get("plan") || "").toLowerCase().trim();
  const rawPeriodParam = (
    params.get("period") ||
    params.get("billing") ||
    params.get("cycle") ||
    params.get("billing_cycle") ||
    ""
  ).toLowerCase().trim();

  let resolvedPlan: Plan = "standard";
  let resolvedPeriod: Period = "monthly";

  if (rawPlanParam.includes("premium") || rawPlanParam === "lifetime") {
    resolvedPlan = "premium";
  } else if (rawPlanParam.includes("standard")) {
    resolvedPlan = "standard";
  }

  if (rawPlanParam.includes("lifetime") || rawPeriodParam === "lifetime") {
    resolvedPeriod = "lifetime";
  } else if (rawPlanParam.includes("yearly") || rawPeriodParam === "yearly" || rawPeriodParam === "annual") {
    resolvedPeriod = "yearly";
  } else if (rawPlanParam.includes("monthly") || rawPeriodParam === "monthly") {
    resolvedPeriod = "monthly";
  }

  const plan = resolvedPlan;
  const period = resolvedPeriod;
  const isRenewal = params.get("renew") === "1" || params.get("renewal") === "1";
  const data = PLAN_DATA[plan] ?? PLAN_DATA.standard;
  const subtotal = priceOf(plan, period, data.pricing[period] ?? data.pricing.monthly);

  const tax = useMemo(() => +(Math.max(subtotal, 0) * (taxRate / 100)).toFixed(2), [subtotal, taxRate]);

  const [authMode, setAuthMode] = useState<"signup" | "login">("signup");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [resolvedName, setResolvedName] = useState("");
  const [hasBusiness, setHasBusiness] = useState(false);
  const [currentUser, setCurrentUser] = useState<any>(null);

  // Sync with current authenticated Supabase session on mount
  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        setCurrentUser(user);
        setEmail(user.email ?? "");
        const userFullName = (user.user_metadata?.full_name as string) || "";
        if (userFullName) {
          setFullName(userFullName);
          setResolvedName(userFullName);
        } else {
          const { data: profile } = await supabase
            .from("profiles")
            .select("full_name")
            .eq("user_id", user.id)
            .maybeSingle();
          if (profile?.full_name) {
            setFullName(profile.full_name);
            setResolvedName(profile.full_name);
          }
        }
      }
    })();
  }, []);

  const [loading, setLoading] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<"card" | "paypal">("card");

  useEffect(() => {
    if (gatewaysLoading) return;
    if (stripeEnabled && !paypalEnabled) {
      setPaymentMethod("card");
    } else if (!stripeEnabled && !paypalCardFieldsSupported && paypalClientId) {
      setPaymentMethod("paypal");
    }
  }, [gatewaysLoading, stripeEnabled, paypalEnabled, paypalCardFieldsSupported, paypalClientId]);
  const [paypalEmail, setPaypalEmail] = useState("");
  const [coupon, setCoupon] = useState("");
  const [appliedCoupon, setAppliedCoupon] = useState<{
    code: string;
    amount: number;
    label: string;
    discountType?: "percent" | "amount";
    discountValue?: number;
    isAnnouncementPromo?: boolean;
  } | null>(null);
  const [couponError, setCouponError] = useState("");
  const [couponLoading, setCouponLoading] = useState(false);

  // Referral discount state (non-stackable with promo coupons)
  const [referralCode, setReferralCode] = useState(() => {
    try {
      const fromUrl = params.get("ref") || params.get("referral") || "";
      const stored = hasValidatedReferralCode() ? getStoredReferralCode() : "";
      return (fromUrl || stored).trim().toUpperCase();
    } catch {
      return "";
    }
  });

  // Preserve checkout intent & validate any incoming referral code without blocking
  useEffect(() => {
    const urlRef = (params.get("ref") || params.get("referral") || "").trim().toUpperCase();
    const urlCouponParam = (params.get("coupon") || params.get("code") || params.get("promo") || "").trim().toUpperCase();
    saveCheckoutIntent({
      plan,
      period,
      coupon: urlCouponParam || null,
      referralCode: urlRef || (hasValidatedReferralCode() ? getStoredReferralCode() : null) || null,
      isRenewal,
    });
    if (urlRef) {
      captureAndValidateReferralCode(urlRef, "/checkout")
        .then((res) => {
          if (res.valid && res.code) {
            setReferralCode(getStoredReferralCode() || res.code);
          } else if (!hasValidatedReferralCode()) {
            setReferralCode("");
          } else {
            setReferralCode(getStoredReferralCode());
          }
        })
        .catch(() => {});
    }
  }, [plan, period, isRenewal, params]);
  const [referralApplied, setReferralApplied] = useState<{
    code: string;
    discountBps: number;
    discountAmountCents: number;
    label: string;
  } | null>(null);
  const [referralError, setReferralError] = useState("");
  const [referralLoading, setReferralLoading] = useState(false);

  const [invoice, setInvoice] = useState<InvoiceData | null>(null);
  const [showInvoice, setShowInvoice] = useState(false);
  const [isAdminEmail, setIsAdminEmail] = useState(false);

  // Tracking refs to respect user intent on coupon/referral removal and CTA auto-apply
  const hasAutoAppliedRef = useRef(false);
  const userRemovedCouponRef = useRef(false);
  const userRemovedReferralRef = useRef(false);

  const discount = useMemo(() => {
    if (appliedCoupon) {
      if (appliedCoupon.discountType === "percent" && appliedCoupon.discountValue) {
        return +((subtotal * appliedCoupon.discountValue) / 100).toFixed(2);
      }
      return Math.min(subtotal, appliedCoupon.amount);
    }
    if (referralApplied && referralApplied.discountAmountCents > 0) {
      return +(referralApplied.discountAmountCents / 100).toFixed(2);
    }
    return 0;
  }, [appliedCoupon, referralApplied, subtotal]);

  const total = useMemo(() => +(Math.max(subtotal - discount, 0) + tax).toFixed(2), [subtotal, discount, tax]);

  const applyCoupon = useCallback(async (codeToApply?: string, isAutoApply: boolean = false) => {
    const raw = codeToApply !== undefined ? codeToApply : coupon;
    const code = raw.trim().toUpperCase();
    if (!code) {
      setCouponError("Please enter a coupon code.");
      return;
    }

    // Prevent re-applying the exact same code
    if (appliedCoupon && appliedCoupon.code === code) {
      toast({
        title: "Coupon Already Active",
        description: `Coupon ${code} (${appliedCoupon.label}) is already applied to this order.`,
      });
      return;
    }

    const previousCouponCode = appliedCoupon?.code;
    setCoupon(code);
    setCouponLoading(true);
    setCouponError("");

    try {
      const res = await validateCoupon(code, plan, subtotal, period);
      if (res.valid) {
        if (referralApplied) {
          setReferralApplied(null);
          setReferralError("Replaced active referral discount — coupon and referral discounts cannot be stacked.");
        }
        setAppliedCoupon({
          code: res.code,
          amount: res.amount,
          label: res.label,
          discountType: res.discountType,
          discountValue: res.discountValue,
          isAnnouncementPromo: res.isAnnouncementPromo,
        });
        setCouponError("");
        clearPendingCoupon();
        userRemovedCouponRef.current = false;
        
        if (previousCouponCode && previousCouponCode !== res.code) {
          toast({
            title: "Coupon Replaced",
            description: `Replaced ${previousCouponCode} with ${res.code} (${res.label}). Only one coupon can be active per order.`,
          });
        } else {
          toast({
            title: res.isAnnouncementPromo ? "Announcement Promo Applied!" : "Promo Coupon Applied!",
            description: `${res.label} activated for your order.`,
          });
        }
      } else {
        setAppliedCoupon(null);
        setCouponError(res.reason || "Invalid or inactive coupon code.");
        if (!isAutoApply) {
          toast({
            title: "Coupon Cannot Be Applied",
            description: res.reason || "Invalid, expired, or inactive coupon code.",
            variant: "destructive",
          });
        }
      }
    } catch (e: any) {
      console.warn("Coupon validation error", e);
      setAppliedCoupon(null);
      setCouponError("Unable to validate coupon code.");
    } finally {
      setCouponLoading(false);
    }
  }, [coupon, plan, subtotal, period, toast, appliedCoupon, referralApplied]);

  const applyReferralDiscount = useCallback(async (overrideCode?: string, silent: boolean = false) => {
    if (referralLoading && !silent) return;
    const code = (overrideCode !== undefined ? overrideCode : referralCode).trim().toUpperCase();
    if (!code) {
      if (!silent) {
        setReferralError("Enter a referral code to preview savings.");
        return;
      }
      if (!currentUser?.id) return;
    }
    if (code) {
      setReferralCode(code);
    }
    setReferralLoading(true);
    if (!silent) {
      setReferralError("");
    }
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
          referralCode: code || undefined,
          referredUserId: currentUser?.id,
          plan,
          cycle: period,
          subtotalCents: Math.round(subtotal * 100),
          existingCouponCode: appliedCoupon?.code || null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Unable to verify referral code.");
      }
      if (!json.valid) {
        setReferralApplied(null);
        if (!silent || code) {
          setReferralError(json.reason || "Referral code is invalid or inactive.");
        }
        if (!silent) {
          toast({
            title: json.stackingBlocked ? "Referral Not Applied" : "Referral Code Invalid",
            description: json.reason || "Code not active.",
            variant: "destructive",
          });
        }
        return;
      }
      const appliedCode = String(json.codeUsed || code).toUpperCase();
      const discountCents = Number(json.discountCents ?? json.discountAmountCents ?? 0);
      const saved = saveValidatedReferralCode(appliedCode);
      const lockedCode = hasValidatedReferralCode() ? getStoredReferralCode() : "";
      if (!saved && lockedCode && lockedCode !== appliedCode) {
        setReferralCode(lockedCode);
        setReferralError(`Referral attribution (${lockedCode}) is locked and cannot be overwritten.`);
        if (!silent) {
          toast({
            title: "Referral Attribution Locked",
            description: `Existing referral code ${lockedCode} is locked for this session.`,
            variant: "destructive",
          });
        }
        return;
      }
      userRemovedReferralRef.current = false;
      setReferralCode(appliedCode);
      setReferralError("");
      setReferralApplied({
        code: appliedCode,
        discountBps: Number(json.discountBps || 0),
        discountAmountCents: discountCents,
        label: `${(Number(json.discountBps || 0) / 100).toFixed(0)}% REFERRAL OFF`,
      });
      if (!silent) {
        toast({ title: "Referral Discount Applied", description: `Saved ${(Number(json.discountBps || 0) / 100).toFixed(0)}% on ${period} plan.` });
      }
    } catch (e: any) {
      setReferralApplied(null);
      if (!silent || code) {
        setReferralError(e?.message || "Failed to validate referral code.");
      }
    } finally {
      setReferralLoading(false);
    }
  }, [referralLoading, referralCode, currentUser?.id, plan, period, subtotal, appliedCoupon?.code, toast]);

  useEffect(() => {
    if (userRemovedReferralRef.current) return;
    if ((referralCode || currentUser?.id) && !appliedCoupon && subtotal > 0) {
      applyReferralDiscount(referralCode || undefined, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, period, subtotal, appliedCoupon?.code, currentUser?.id]);

  const handleRemoveCoupon = useCallback(() => {
    userRemovedCouponRef.current = true;
    setAppliedCoupon(null);
    setCoupon("");
    setCouponError("");
    clearPendingCoupon();

    // Clean URL query parameters so coupon/from_cta isn't lingering or re-read
    const newParams = new URLSearchParams(params);
    newParams.delete("coupon");
    newParams.delete("code");
    newParams.delete("promo");
    newParams.delete("from_cta");
    newParams.delete("cta");
    navigate({ search: newParams.toString() }, { replace: true });

    toast({
      title: "Coupon Removed",
      description: "The discount has been removed from this order.",
    });
  }, [params, navigate, toast]);

  // Re-validate coupon whenever plan, period, or subtotal changes
  const appliedCouponCode = appliedCoupon?.code;
  useEffect(() => {
    if (!appliedCouponCode) return;
    let isCancelled = false;

    const revalidate = async () => {
      const res = await validateCoupon(appliedCouponCode, plan, subtotal, period);
      if (isCancelled) return;
      if (res.valid) {
        setAppliedCoupon((prev) =>
          prev
            ? {
                ...prev,
                amount: res.amount,
                label: res.label,
                discountType: res.discountType,
                discountValue: res.discountValue,
              }
            : null
        );
      } else {
        setAppliedCoupon(null);
        setCouponError(res.reason || "Coupon is not valid for the selected plan.");
        toast({
          title: "Coupon Removed",
          description: res.reason || "This coupon does not apply to the selected plan or billing cycle.",
          variant: "destructive",
        });
      }
    };

    revalidate();

    return () => {
      isCancelled = true;
    };
  }, [appliedCouponCode, plan, period, subtotal, toast]);

  // Apply coupon automatically ONLY when user arrives via Announcement CTA Button
  useEffect(() => {
    let isCancelled = false;

    const checkAutoApply = async () => {
      const isFromCta =
        params.get("from_cta") === "1" ||
        params.get("cta") === "1" ||
        isPendingCouponFromCta();

      const urlCoupon = (params.get("coupon") || params.get("code") || params.get("promo") || "").trim().toUpperCase();
      const pendingCoupon = getPendingCoupon();
      const targetCoupon = urlCoupon || pendingCoupon;

      if (isFromCta && targetCoupon && !hasAutoAppliedRef.current && !userRemovedCouponRef.current) {
        hasAutoAppliedRef.current = true;
        if (!isCancelled && subtotal > 0) {
          setCoupon(targetCoupon);
          await applyCoupon(targetCoupon, true);
        }
      } else if (!isFromCta && urlCoupon) {
        // User visited directly or with a URL param without CTA button:
        // Do NOT auto-apply. Just populate the input for convenience, user has to click APPLY manually.
        setCoupon((current) => current || urlCoupon);
      }
    };

    checkAutoApply();

    return () => {
      isCancelled = true;
    };
  }, [params, subtotal, applyCoupon]);


  const ctaLabel = period === "lifetime" ? "AUTHORIZE & START NODE" : "AUTHORIZE & START TRIAL";

  /**
   * Creates (or signs into) the Supabase account before the PayPal order is
   * created, so the transaction is always tied to a real user record.
   */
  const ensureAuth = async (): Promise<boolean> => {
    const { data: { user: current } } = await supabase.auth.getUser();
    if (current && current.email?.toLowerCase() === email.trim().toLowerCase()) {
      const name = (current.user_metadata?.full_name as string) || fullName || email.split("@")[0];
      setResolvedName(name);
      setCurrentUser(current);
      return true;
    }
    if (!email.trim() || password.length < 6 || (authMode === "signup" && !fullName.trim())) {
      toast({ title: "Account details required", description: "Complete your account fields to continue.", variant: "destructive" });
      return false;
    }
    setLoading(true);
    if (authMode === "login") {
      const { data: loginData, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      setLoading(false);
      if (error) {
        toast({ title: "Sign in failed", description: error.message, variant: "destructive" });
        return false;
      }
      const u = loginData?.user;
      setCurrentUser(u);
      const resolved = (u?.user_metadata?.full_name as string) || email.split("@")[0];
      setResolvedName(resolved);
      return true;
    }
    const { data: signUpData, error } = await supabase.auth.signUp({
      email: email.trim(),
      password,
      options: {
        data: { full_name: fullName.trim(), plan, period },
        emailRedirectTo: getAuthRedirectUrl("/auth/callback"),
      },
    });
    if (error) {
      // Account already exists → sign in with the same credentials.
      const { data: loginData, error: loginError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      setLoading(false);
      if (loginError) {
        toast({ title: "Checkout failed", description: error.message, variant: "destructive" });
        return false;
      }
      const u = loginData?.user;
      setCurrentUser(u);
      const resolved = (u?.user_metadata?.full_name as string) || fullName.trim() || email.split("@")[0];
      setResolvedName(resolved);
      return true;
    }
    if (!signUpData.session) {
      // Email confirmation is on — sign in so the payment can be authorised.
      const { data: loginData } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (loginData?.user) {
        setCurrentUser(loginData.user);
        if (referralCode.trim()) {
          fetch("/api/referrals/attribute", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              referredUserId: loginData.user.id,
              referredEmail: loginData.user.email || email.trim().toLowerCase(),
              referralCode: referralCode.trim().toUpperCase(),
              source: "checkout",
            }),
          }).catch(() => {});
        }
      }
    } else if (signUpData.user) {
      setCurrentUser(signUpData.user);
      if (referralCode.trim()) {
        fetch("/api/referrals/attribute", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            referredUserId: signUpData.user.id,
            referredEmail: signUpData.user.email || email.trim().toLowerCase(),
            referralCode: referralCode.trim().toUpperCase(),
            source: "checkout",
          }),
        }).catch(() => {});
      }
    }
    setLoading(false);
    setResolvedName(fullName.trim() || email.split("@")[0]);
    return true;
  };

  const handleSuccess = async (result: CaptureResult) => {
    const { data: { session } } = await supabase.auth.getSession();
    const { data: { user } } = await supabase.auth.getUser();
    const activeUser = user || session?.user || currentUser;
    let userHasBusiness = Boolean(result.hasBusiness);

    if (activeUser) {
      clearStoredReferralCode();
      clearCheckoutIntent();

      if (!userHasBusiness && session?.access_token) {
        const status = await fetchAuthoritativeUserBusinessStatus(session.access_token);
        if (status && status.ownedCount > 0) {
          userHasBusiness = true;
        }
      }

      if (!userHasBusiness) {
        const { count } = await supabase
          .from("businesses")
          .select("id", { count: "exact", head: true })
          .eq("owner_user_id", activeUser.id);
        userHasBusiness = (count ?? 0) > 0;
      }
    }

    const adminUser =
      isPlatformAdminEmail(email) || isPlatformAdminEmail(activeUser?.email);

    if (!adminUser && activeUser) {
      if (userHasBusiness) {
        clearPendingBusinessOnboarding();
      } else {
        markPendingBusinessOnboarding(activeUser.id);
      }
    }

    const inv: InvoiceData = {
      invoiceNumber: result.invoiceNumber || invoiceNo(Date.now().toString()),
      date: new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" }),
      customerName: resolvedName || fullName || email.split("@")[0],
      customerEmail: email || activeUser?.email || "",
      planName: data.name,
      period: PERIOD_LABEL[period],
      paymentMethod: result.method,
      subtotal,
      discount,
      couponCode: appliedCoupon?.code,
      tax,
      total: Number(result.amount || total),
      currencySymbol: sym,
      taxRate,
    };
    setInvoice(inv);
    setHasBusiness(userHasBusiness);
    setIsAdminEmail(adminUser);
    setShowInvoice(true);
    toast({ title: "Payment successful!", description: `${data.name} activated on your account.` });

    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("geflow:plan-changed"));
      window.dispatchEvent(new CustomEvent("panel:refresh"));
    }

    // Track announcement conversion & earnings if coupon or announcement CTA was used
    try {
      const annId = sessionStorage.getItem("geflow_announcement_id");
      const fromCta = sessionStorage.getItem("geflow_from_announcement_cta");
      const couponCode = appliedCoupon?.code;
      if (annId || fromCta || couponCode) {
        trackAnnouncementConversion(annId || couponCode || "announcement_cta", Number(result.amount || total) || 0);
        sessionStorage.removeItem("geflow_announcement_id");
        sessionStorage.removeItem("geflow_from_announcement_cta");
      }
    } catch (e) {
      console.warn("Notice tracking announcement conversion:", e);
    }
  };

  const handleContinue = () => {
    setShowInvoice(false);
    const dest = resolvePostPaymentDestination({
      isAdmin: isAdminEmail,
      email: currentUser?.email || email,
      hasBusiness,
    });
    navigate(dest, { replace: true });
  };
  const payProps = {
    plan,
    cycle: period,
    amount: Number(total),
    couponCode: appliedCoupon?.code ?? null,
    referralCode: !appliedCoupon ? (referralApplied?.code || referralCode.trim() || null) : null,
    email,
    fullName: resolvedName || fullName,
    ensureAuth,
    onSuccess: handleSuccess,
  };

  return (
    <Layout>
      <section className="py-10 md:py-16">
        <div className="container mx-auto px-4 max-w-6xl">
          <Link to="/pricing" className="inline-flex items-center gap-2 text-sm font-semibold text-foreground/80 hover:text-primary transition-colors mb-8">
            <ArrowLeft className="h-4 w-4" /> Back to Plans
          </Link>

          <div className="grid lg:grid-cols-[1fr_400px] gap-6">
            {/* LEFT — Form */}
            <form onSubmit={(e) => e.preventDefault()} className="premium-card p-6 md:p-10">

              <div className="flex items-start justify-between mb-2">
                <div>
                  <h1 className="text-3xl md:text-4xl font-bold mb-2">Secure Checkout</h1>
                  <p className="text-sm italic text-muted-foreground">"Finalize your details to activate your business cloud node."</p>
                </div>
                <div className="h-12 w-12 rounded-xl bg-primary/10 flex items-center justify-center flex-shrink-0">
                  <Lock className="h-5 w-5 text-primary" />
                </div>
              </div>

              <div className="border-t border-border my-6" />

              {/* Step 1 */}
              <div className="flex items-center gap-3 mb-4">
                <div className="h-9 w-9 rounded-full bg-foreground text-background flex items-center justify-center text-sm font-bold">1</div>
                <div>
                  <h2 className="text-lg font-bold">Account Identity</h2>
                  <p className="text-xs text-muted-foreground">{authMode === "signup" ? "Create your GeFlow account to activate this plan." : "Sign in to your existing GeFlow account."}</p>
                </div>
              </div>

              {/* Auth mode toggler */}
              <div className="grid grid-cols-2 gap-2 p-1 bg-muted/40 rounded-xl border border-border mb-5">
                <button
                  type="button"
                  onClick={() => setAuthMode("signup")}
                  className={`py-2.5 rounded-lg text-xs font-bold tracking-wider transition-all ${
                    authMode === "signup"
                      ? "bg-gradient-to-r from-sky-500 to-blue-600 text-white shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  NEW ACCOUNT
                </button>
                <button
                  type="button"
                  onClick={() => setAuthMode("login")}
                  className={`py-2.5 rounded-lg text-xs font-bold tracking-wider transition-all ${
                    authMode === "login"
                      ? "bg-gradient-to-r from-sky-500 to-blue-600 text-white shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  EXISTING ACCOUNT
                </button>
              </div>

              <div className="space-y-4 mb-8">
                {authMode === "signup" && (
                  <div>
                    <label className="text-[10px] font-bold tracking-wider text-muted-foreground mb-2 block">FULL LEGAL NAME</label>
                    <Input value={fullName} onChange={(e) => setFullName(e.target.value)} required placeholder="e.g. Alex Gepard" className="h-12" />
                  </div>
                )}
                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-[10px] font-bold tracking-wider text-muted-foreground mb-2 block">{authMode === "signup" ? "WORK EMAIL IDENTITY" : "ACCOUNT EMAIL"}</label>
                    <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="alex@geflowai.com" className="h-12" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold tracking-wider text-muted-foreground mb-2 block">ACCOUNT PASSWORD</label>
                    <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} placeholder="••••••••" className="h-12" />
                  </div>
                </div>
                {authMode === "login" && (
                  <p className="text-xs text-muted-foreground">Don't have an account?{" "}
                    <button type="button" onClick={() => setAuthMode("signup")} className="font-semibold text-sky-600 dark:text-sky-400 hover:underline">Create one</button>
                  </p>
                )}
              </div>

              {/* Step 2 */}
              <div className="flex items-center gap-3 mb-5">
                <div className="h-9 w-9 rounded-full bg-foreground text-background flex items-center justify-center text-sm font-bold">2</div>
                <h2 className="text-lg font-bold">Secure Payment</h2>
              </div>

              <div className="bg-muted/40 rounded-2xl p-5 space-y-4">
                {/* Payment method toggler */}
                <div className="grid grid-cols-2 gap-2 p-1 bg-background/90 dark:bg-card/90 rounded-xl border border-border/80 shadow-sm">
                  <button
                    type="button"
                    onClick={() => setPaymentMethod("card")}
                    className={`flex items-center justify-center gap-2 py-3 rounded-lg text-xs font-bold tracking-wider transition-all ${
                      paymentMethod === "card"
                        ? "bg-gradient-to-r from-sky-500 to-blue-600 text-white shadow-md"
                        : "text-muted-foreground hover:text-foreground hover:bg-muted/40"
                    }`}
                  >
                    <CreditCard className="h-4 w-4" />
                    <span>PAY WITH CARD</span>
                    {stripeEnabled && (
                      <span className={`text-[9px] px-1.5 py-0.5 rounded font-extrabold tracking-wider ${
                        paymentMethod === "card" ? "bg-white/20 text-white" : "bg-sky-500/10 text-sky-600 dark:text-sky-400"
                      }`}>
                        STRIPE
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMethod("paypal")}
                    className={`flex items-center justify-center gap-2 py-3 rounded-lg text-xs font-bold tracking-wider transition-all ${
                      paymentMethod === "paypal"
                        ? "bg-gradient-to-r from-sky-500 to-blue-600 text-white shadow-md"
                        : "text-muted-foreground hover:text-foreground hover:bg-muted/40"
                    }`}
                  >
                    <Wallet className="h-4 w-4" /> PAY WITH PAYPAL
                  </button>
                </div>

                {gatewaysLoading ? (
                  <p className="text-sm text-muted-foreground py-6 text-center">
                    Loading payment gateway configuration...
                  </p>
                ) : !stripeEnabled && !stripePublishableKey && !paypalClientId ? (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-300 text-center">
                    {stripeConfigReason || paypalConfigReason || "Online payments are being configured. Please check Admin → Payment Settings or try again shortly."}
                  </div>
                ) : paymentMethod === "card" ? (
                  stripeEnabled ? (
                    stripePublishableKey ? (
                      <StripeCardSection
                        publishableKey={stripePublishableKey}
                        {...payProps}
                        isRenewal={isRenewal}
                        ctaLabel={ctaLabel}
                        priceLabel={fx(Number(total))}
                      />
                    ) : (
                      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-300 text-center">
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
                      <PayPalCardSection {...payProps} ctaLabel={ctaLabel} priceLabel={fx(Number(total))} />
                    </PayPalScriptProvider>
                  ) : (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-300 text-center">
                      {stripeConfigReason || "Card checkout is not enabled. Enable Stripe in Admin → Payment Settings."}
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
                    <div className="space-y-4">
                      <div>
                        <label className="text-[10px] font-bold tracking-wider text-muted-foreground mb-2 block uppercase">
                          PayPal Account Identity (Optional)
                        </label>
                        <div className="relative">
                          <Wallet className="h-4 w-4 text-muted-foreground absolute left-4 top-1/2 -translate-y-1/2" />
                          <Input
                            type="email"
                            value={paypalEmail}
                            onChange={(e) => setPaypalEmail(e.target.value)}
                            placeholder="you@paypal.com"
                            className="h-12 pl-11 bg-background/80 dark:bg-muted/30 border-input"
                          />
                        </div>
                        <p className="text-xs text-muted-foreground mt-2">
                          You can specify your PayPal email or proceed directly to login in the popup window.
                        </p>
                      </div>

                      <PayPalWalletSection
                        {...payProps}
                        ctaLabel={ctaLabel}
                        priceLabel={fx(Number(total))}
                        payerEmail={paypalEmail}
                      />
                    </div>
                  </PayPalScriptProvider>
                ) : (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-300 text-center">
                    {paypalConfigReason || "PayPal checkout is currently disabled. Please switch to Pay with Card."}
                  </div>
                )}
              </div>

            </form>

            {/* RIGHT — Summary */}
            <aside className="premium-card p-6 md:p-7 h-fit lg:sticky lg:top-24">
              <h2 className="text-xl font-bold mb-5">Order Summary</h2>
              <div className="border-t border-border" />

              <div className="flex items-start justify-between py-5">
                <div>
                  <p className="font-bold text-base">{byKey(plan)?.name ?? data.name}</p>
                  <p className="text-[10px] font-bold tracking-wider text-primary mt-1">{PERIOD_LABEL[period]}</p>
                </div>
                <p className="text-2xl font-bold">{fx(subtotal)}</p>
              </div>

              <div className="border-t border-border" />

              <div className="space-y-2.5 py-5 text-sm">
                <div className="flex justify-between text-muted-foreground">
                  <span>Subtotal</span><span className="text-foreground font-semibold">{fx(subtotal)}</span>
                </div>
                {appliedCoupon && (
                  <div className="flex justify-between text-primary">
                    <span>Coupon ({appliedCoupon.code})</span>
                    <span className="font-semibold">−{fx(discount)}</span>
                  </div>
                )}
                {!appliedCoupon && referralApplied && (
                  <div className="flex justify-between text-primary">
                    <span>Referral ({referralApplied.code})</span>
                    <span className="font-semibold">−{fx(discount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-muted-foreground">
                  <span>Architectural Tax ({taxRate}%)</span><span className="text-foreground font-semibold">{fx(tax)}</span>
                </div>
              </div>

              {/* Coupon */}
              <div className="border-t border-border pt-5">
                <label className="text-[10px] font-bold tracking-wider text-muted-foreground mb-2 block">COUPON CODE</label>
                <div className="flex gap-2">
                  <Input
                    value={coupon}
                    onChange={(e) => {
                      setCoupon(e.target.value.toUpperCase());
                      setCouponError("");
                    }}
                    placeholder={appliedCoupon ? `Applied: ${appliedCoupon.code}` : "Enter code"}
                    className="h-10 uppercase font-mono font-bold"
                  />
                  <Button
                    type="button"
                    onClick={() => applyCoupon()}
                    disabled={couponLoading || !coupon.trim()}
                    variant="outline"
                    className="h-10 px-4 text-xs font-bold tracking-wider"
                  >
                    {couponLoading ? "..." : appliedCoupon ? "REPLACE" : "APPLY"}
                  </Button>
                </div>
                {couponError && <p className="text-xs text-destructive mt-2">{couponError}</p>}
                {appliedCoupon && (
                  <div className="flex items-center justify-between mt-2.5 p-2 rounded-lg bg-primary/10 border border-primary/20 text-xs">
                    <span className="font-semibold text-primary flex items-center gap-1.5">
                      <span>✓</span>
                      <span>{appliedCoupon.label} ({appliedCoupon.code}) applied</span>
                    </span>
                    <button
                      type="button"
                      onClick={handleRemoveCoupon}
                      className="text-muted-foreground hover:text-destructive text-xs font-semibold underline ml-2 cursor-pointer transition-colors"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>

              {/* Referral Code */}
              <div className="border-t border-border pt-4 mt-4">
                <label className="text-[10px] font-bold tracking-wider text-muted-foreground mb-2 block">REFERRAL CODE (OPTIONAL)</label>
                <div className="flex gap-2">
                  <Input
                    value={referralCode}
                    onChange={(e) => {
                      setReferralCode(e.target.value.toUpperCase());
                      setReferralError("");
                    }}
                    placeholder="GEF-XXXX"
                    className="h-10 uppercase font-mono font-bold"
                  />
                  <Button
                    type="button"
                    onClick={() => applyReferralDiscount()}
                    disabled={referralLoading || !referralCode.trim()}
                    variant="outline"
                    className="h-10 px-4 text-xs font-bold tracking-wider"
                  >
                    {referralLoading ? "..." : referralApplied ? "VERIFIED" : "APPLY"}
                  </Button>
                </div>
                {referralError && (
                  <div className="mt-2 space-y-1">
                    <p className="text-xs text-amber-600 dark:text-amber-400">{referralError}</p>
                    {appliedCoupon && referralCode.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          const codeToUse = referralCode.trim().toUpperCase();
                          handleRemoveCoupon();
                          userRemovedReferralRef.current = false;
                          setTimeout(() => applyReferralDiscount(codeToUse, false), 60);
                        }}
                        className="text-xs font-semibold text-primary underline cursor-pointer"
                      >
                        Remove coupon ({appliedCoupon.code}) & apply referral instead
                      </button>
                    )}
                  </div>
                )}
                {referralApplied && !appliedCoupon && (
                  <div className="flex items-center justify-between mt-2.5 p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-xs">
                    <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                      ✓ {referralApplied.label} ({referralApplied.code}) active
                    </span>
                    <button
                      type="button"
                      onClick={() => { userRemovedReferralRef.current = true; setReferralApplied(null); setReferralCode(""); setReferralError(""); clearStoredReferralCode(); }}
                      className="text-muted-foreground hover:text-destructive text-xs font-semibold underline ml-2 cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>

              <div className="border-t border-border" />

              <div className="flex items-center justify-between py-5">
                <p className="text-base font-bold">Grand Total</p>
                <p className="text-3xl font-bold text-primary">{fx(Number(total))}</p>
              </div>

              <div className="border-t border-border" />

              <div className="pt-5">
                <p className="text-[10px] font-bold tracking-wider text-primary mb-3 inline-flex items-center gap-1.5">
                  <Zap className="h-3.5 w-3.5" /> ACTIVE ENTITLEMENTS
                </p>
                <ul className="space-y-2.5">
                  {data.entitlements.map((e) => (
                    <li key={e} className="flex items-center gap-2 text-sm font-semibold">
                      <CheckCircle2 className="h-4 w-4 text-primary flex-shrink-0" /> {e}
                    </li>
                  ))}
                </ul>
              </div>

              <p className="text-[10px] font-semibold tracking-wider text-muted-foreground mt-6 pt-5 border-t border-border">
                BY COMPLETING THIS PURCHASE, YOU AGREE TO OUR <span className="text-foreground font-bold">TERMS OF SERVICE.</span>
              </p>
            </aside>
          </div>
        </div>
      </section>
      <InvoiceDialog
        open={showInvoice}
        onClose={handleContinue}
        onContinue={handleContinue}
        invoice={invoice}
      />
    </Layout>
  );
};

export default Checkout;

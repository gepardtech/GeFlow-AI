import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sparkles,
  Building2,
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  Loader2,
  Rocket,
} from "lucide-react";
import { usePlan } from "@/hooks/usePlan";
import { usePlanLimits } from "@/hooks/usePlanLimits";
import { FullWorkspaceSkeleton } from "@/components/ui/PageSkeletons";
import { CURRENCY_SYMBOLS, refreshBusinessMoney } from "@/lib/currency";
import { clearPendingBusinessOnboarding } from "@/lib/onboardingRedirect";

interface Category {
  id: string;
  name: string;
  industry_type: string;
  currency: string;
  default_tax?: number | null;
  stock_alert_limit?: number | null;
}

const Step = ({
  n,
  label,
  active,
  done,
}: {
  n: number;
  label: string;
  active: boolean;
  done: boolean;
}) => (
  <div className="flex items-center gap-3 flex-1">
    <div
      className={`h-9 w-9 rounded-full flex items-center justify-center text-xs font-bold border-2 transition ${
        done
          ? "bg-emerald-500 border-emerald-500 text-white"
          : active
          ? "bg-primary border-primary text-primary-foreground"
          : "bg-card border-border text-muted-foreground"
      }`}
    >
      {done ? <CheckCircle2 className="h-4 w-4" /> : n}
    </div>
    <span
      className={`text-xs font-bold tracking-wider ${
        active || done ? "text-foreground" : "text-muted-foreground"
      }`}
    >
      {label}
    </span>
  </div>
);

const SetupBusiness = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { plan, planId, fullName, userId, loading: planLoading, refreshPlan } = usePlan();
  const { getLimit, isLocked, loading: limitsLoading } = usePlanLimits();

  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [bizCount, setBizCount] = useState(0);

  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [categoryId, setCategoryId] = useState<string>("");
  const [currency, setCurrency] = useState<string>("");

  // branches limit from Supabase plan_limits (null = unlimited)
  const branchLimitRaw = getLimit("branches");
  const limit =
    isLocked("branches") || branchLimitRaw === 0
      ? 0
      : branchLimitRaw === null
      ? Infinity
      : branchLimitRaw;
  const overLimit = limit !== Infinity && bizCount >= limit;
  const limitLabel = limit === Infinity ? "unlimited" : String(limit);

  useEffect(() => {
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      let u = session?.user;
      if (!u) {
        const res = await supabase.auth.getUser();
        u = res.data?.user;
      }
      if (!u) {
        navigate("/login");
        return;
      }

      setEmail(u?.email ?? null);

      let totalCount = 0;
      // 1. Check via backend API to bypass RLS restrictions
      try {
        const token = session?.access_token;
        const apiRes = await fetch("/api/user/businesses", {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (apiRes.ok) {
          const apiJson = await apiRes.json();
          if (apiJson?.success && Array.isArray(apiJson.owned)) {
            totalCount = apiJson.owned.length;
          }
        }
      } catch {
        /* fallback to database count */
      }

      const [{ data: cats }, { count }] = await Promise.all([
        supabase
          .from("business_categories")
          .select("id, name, industry_type, currency, default_tax, stock_alert_limit")
          .eq("status", "active")
          .order("name"),
        supabase
          .from("businesses")
          .select("id", { count: "exact", head: true })
          .eq("owner_user_id", u.id),
      ]);

      setCategories((cats as Category[]) ?? []);
      const dbCount = count ?? 0;
      const effectiveCount = Math.max(totalCount, dbCount);
      setBizCount(effectiveCount);

      // If user already has a business registered, don't trap them in setup step 1!
      if (effectiveCount > 0) {
        clearPendingBusinessOnboarding();
        const queryParams = new URLSearchParams(window.location.search);
        if (!queryParams.get("new") && !queryParams.get("create")) {
          navigate("/dashboard", { replace: true });
          return;
        }
      }
    })();
  }, [navigate]);

  const handleSubmit = async () => {
    let effectiveUserId = userId;
    if (!effectiveUserId) {
      const { data: { user } } = await supabase.auth.getUser();
      effectiveUserId = user?.id ?? null;
    }
    if (!effectiveUserId) return;
    if (!name.trim()) {
      toast({ title: "Business name required", variant: "destructive" });
      return;
    }
    if (overLimit) {
      toast({
        title: "Business limit reached",
        description: `Your ${plan.label} plan allows ${limitLabel} business(es). Upgrade to add more.`,
        variant: "destructive",
      });
      return;
    }

    setBusy(true);
    const selectedCat = categories.find((c) => c.id === categoryId);
    const chosenCurrency = (
      currency ||
      selectedCat?.currency ||
      "USD"
    ).toUpperCase();
    const chosenTax =
      selectedCat?.default_tax !== undefined && selectedCat?.default_tax !== null
        ? Number(selectedCat.default_tax) || 0
        : 0;
    const chosenStockAlert =
      selectedCat?.stock_alert_limit !== undefined && selectedCat?.stock_alert_limit !== null
        ? Number(selectedCat.stock_alert_limit) || 10
        : 10;

    const payload: Record<string, unknown> = {
      owner_user_id: effectiveUserId,
      business_name: name.trim(),
      business_address: address.trim() || null,
      currency: chosenCurrency,
      base_currency: chosenCurrency,
      default_tax: chosenTax,
      stock_alert_limit: chosenStockAlert,
    };
    if (categoryId && categoryId.trim()) {
      payload.category_id = categoryId;
    }

    let createdBizId: string | null = null;
    const { data: insData, error } = await supabase.from("businesses").insert(payload).select("id").maybeSingle();
    if (insData?.id) {
      createdBizId = insData.id;
    }

    if (error) {
      try {
        const { data: sData } = await supabase.auth.getSession();
        const token = sData?.session?.access_token;
        const res = await fetch("/api/user/businesses/create", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify(payload),
        });
        if (res.ok) {
          const resJson = await res.json();
          createdBizId = resJson.business?.id;
        } else {
          throw new Error(error.message || "Failed to create business");
        }
      } catch (err: any) {
        setBusy(false);
        toast({
          title: "Could not create business",
          description: err?.message || error.message,
          variant: "destructive",
        });
        return;
      }
    }

    setBusy(false);
    if (createdBizId) {
      localStorage.setItem("geflow.activeBusinessId", createdBizId);
      localStorage.setItem("geflow_active_business_id", createdBizId);
      localStorage.setItem("geflow.workspaceMode", "business");
      localStorage.setItem("geflow_workspace_mode", "business");

      const newBizObj = {
        id: createdBizId,
        business_name: name.trim(),
        business_address: address.trim() || null,
        status: "active",
        currency: chosenCurrency,
        base_currency: chosenCurrency,
        default_tax: chosenTax,
        stock_alert_limit: chosenStockAlert,
        category_id: categoryId || null,
        owner_user_id: userId,
      };

      try {
        const cachedRaw = localStorage.getItem("geflow_cached_owned_businesses");
        let list = cachedRaw ? JSON.parse(cachedRaw) : [];
        if (!Array.isArray(list)) list = [];
        if (!list.some((b: any) => b.id === createdBizId)) {
          list.unshift(newBizObj);
        }
        localStorage.setItem("geflow_cached_owned_businesses", JSON.stringify(list));
        localStorage.setItem("geflow_owned_businesses", JSON.stringify(list));
        localStorage.setItem(
          `geflow_settings_${createdBizId}`,
          JSON.stringify({
            businessName: name.trim(),
            businessAddress: address.trim(),
            currency: chosenCurrency,
            enableTaxCalculation: chosenTax > 0,
            defaultTaxRate: chosenTax,
            lowStockThreshold: chosenStockAlert,
          })
        );
      } catch {
        /* ignore */
      }
    }

    clearPendingBusinessOnboarding();
    await Promise.allSettled([refreshBusinessMoney(), refreshPlan()]);
    window.dispatchEvent(new CustomEvent("panel:refresh"));
    window.dispatchEvent(new CustomEvent("geflow:business-changed", { detail: { id: createdBizId, currency: chosenCurrency } }));
    window.dispatchEvent(new CustomEvent("geflow:business-updated", { detail: { id: createdBizId, currency: chosenCurrency } }));
    window.dispatchEvent(new CustomEvent("geflow:currency-changed", { detail: { currency: chosenCurrency } }));
    setBizCount((c) => c + 1);
    setStep(3);

    toast({
      title: "Business Created! 🚀",
      description: `Welcome to ${name.trim()}! Launching your dashboard...`,
    });

    // Automatically forward user to their dashboard command center
    setTimeout(() => {
      navigate("/dashboard", { replace: true });
    }, 1200);
  };

  if (planLoading || limitsLoading || !userId) {
    return <FullWorkspaceSkeleton title="Preparing Business Setup..." />;
  }

  const displayName = fullName?.split(" ")[0] || "there";

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-3xl mx-auto px-4 py-12">
        <div className="bg-card border border-border rounded-3xl shadow-2xl shadow-primary/5 overflow-hidden">
          <div className="bg-hero-gradient p-6 text-primary-foreground">
            <div className="flex items-center gap-2 mb-2">
              <Rocket className="h-5 w-5" />
              <span className="text-xs font-bold tracking-widest uppercase">
                Business Setup
              </span>
            </div>
            <h1 className="text-2xl md:text-3xl font-bold">Welcome to GeFlow</h1>
            <p className="text-sm text-primary-foreground/80">
              Three quick steps to launch your command center.
            </p>
          </div>

          <div className="p-6 border-b border-border">
            <div className="flex items-center gap-3">
              <Step n={1} label="WELCOME" active={step === 1} done={step > 1} />
              <div className="h-px flex-1 bg-border" />
              <Step
                n={2}
                label="YOUR BUSINESS"
                active={step === 2}
                done={step > 2}
              />
              <div className="h-px flex-1 bg-border" />
              <Step n={3} label="ALL SETUP" active={step === 3} done={false} />
            </div>
          </div>

          <div className="p-8 min-h-[360px]">
            {step === 1 && (
              <div className="text-center space-y-5">
                <div className="h-16 w-16 rounded-2xl bg-primary/15 text-primary mx-auto flex items-center justify-center">
                  <Sparkles className="h-7 w-7" />
                </div>
                <div>
                  <h2 className="text-2xl font-bold mb-2">
                    Hi {displayName} — Let&apos;s Build Your Command Center 🚀
                  </h2>
                  <p className="text-sm text-muted-foreground max-w-md mx-auto">
                    You&apos;re on the{" "}
                    <span className="font-bold text-foreground">
                      {plan.label}
                    </span>{" "}
                    plan. You can register up to{" "}
                    <span className="font-bold text-foreground">
                      {limitLabel}
                    </span>{" "}
                    business{limit === 1 ? "" : "es"}. Let&apos;s set up the
                    first one — it only takes a minute.
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-3 max-w-md mx-auto pt-2">
                  {["Real-time inventory", "Smart POS", "Profit insights"].map(
                    (t) => (
                      <div
                        key={t}
                        className="bg-muted/40 rounded-xl p-3 text-xs font-semibold"
                      >
                        {t}
                      </div>
                    )
                  )}
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-5 max-w-md mx-auto">
                <h2 className="text-xl font-bold">Tell us about your business</h2>
                {overLimit && (
                  <div className="bg-rose-500/10 border border-rose-500/30 text-rose-500 text-sm rounded-xl p-3">
                    Your{" "}
                    <span className="font-bold">{plan.label}</span> plan
                    allows {limitLabel} business(es). Upgrade to add more.
                  </div>
                )}
                <div>
                  <label className="text-sm font-semibold mb-2 block">
                    Business Name *
                  </label>
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Bilal Pharmacy"
                    className="h-11"
                  />
                </div>
                <div>
                  <label className="text-sm font-semibold mb-2 block">
                    Address
                  </label>
                  <Textarea
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Street, City, Country"
                    rows={2}
                  />
                </div>
                <div>
                  <label className="text-sm font-semibold mb-2 block">
                    Business Category{" "}
                    <span className="text-muted-foreground font-normal">
                      (Optional)
                    </span>
                  </label>
                  <Select
                    value={categoryId}
                    onValueChange={(v) => {
                      setCategoryId(v);
                      setCurrency(
                        categories.find((c) => c.id === v)?.currency ??
                          currency ??
                          "USD"
                      );
                    }}
                  >
                    <SelectTrigger className="h-11">
                      <SelectValue
                        placeholder={
                          categories.length
                            ? "Choose a category"
                            : "General Business"
                        }
                      />
                    </SelectTrigger>
                    <SelectContent>
                      {categories.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}{" "}
                          <span className="text-muted-foreground ml-1">
                            · {c.industry_type}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {categories.length === 0 && (
                    <p className="text-xs text-muted-foreground mt-2">
                      You can configure business categories at any time from
                      Settings or Admin Panel.
                    </p>
                  )}
                </div>
                <div>
                  <label className="text-sm font-semibold mb-2 block">
                    Operating Currency
                  </label>
                  <Select
                    value={currency || "USD"}
                    onValueChange={setCurrency}
                  >
                    <SelectTrigger className="h-11">
                      <SelectValue placeholder="Choose currency" />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(CURRENCY_SYMBOLS).map(([code, sym]) => (
                        <SelectItem key={code} value={code}>
                          {code}{" "}
                          <span className="text-muted-foreground ml-1">
                            {sym}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground mt-2">
                    Default currency for your POS orders, invoices, and product
                    pricing.
                  </p>
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="text-center space-y-5 py-4">
                <div className="h-20 w-20 rounded-3xl bg-emerald-500/15 text-emerald-500 mx-auto flex items-center justify-center animate-bounce">
                  <CheckCircle2 className="h-10 w-10" />
                </div>
                <div>
                  <h2 className="text-2xl font-bold mb-2">
                    All set, {displayName}! 🎉
                  </h2>
                  <p className="text-sm text-muted-foreground max-w-md mx-auto">
                    <span className="font-bold text-foreground">{name}</span> is
                    live and configured. Redirecting to your User Panel &amp; Dashboard now...
                  </p>
                </div>
                <div className="flex items-center justify-center gap-2 text-xs text-sky-500 font-semibold pt-1">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Launching retail command center...</span>
                </div>
              </div>
            )}
          </div>

          <div className="p-6 border-t border-border flex items-center justify-between gap-3 bg-muted/20">
            {step === 1 && (
              <Button onClick={() => setStep(2)} className="ml-auto">
                Get Started <ArrowRight className="h-4 w-4 ml-2" />
              </Button>
            )}
            {step === 2 && (
              <>
                <Button variant="outline" onClick={() => setStep(1)}>
                  <ArrowLeft className="h-4 w-4 mr-2" />
                  Back
                </Button>
                <div className="flex items-center gap-2 ml-auto">
                  <Button variant="ghost" onClick={() => navigate("/dashboard")}>
                    Cancel
                  </Button>
                  <Button
                    onClick={handleSubmit}
                    disabled={busy || overLimit || !name.trim()}
                  >
                    {busy ? (
                      <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    ) : (
                      <Building2 className="h-4 w-4 mr-2" />
                    )}{" "}
                    Create Business
                  </Button>
                </div>
              </>
            )}
            {step === 3 && (
              <Button
                onClick={() => navigate("/dashboard")}
                className="ml-auto"
              >
                Go to Dashboard <ArrowRight className="h-4 w-4 ml-2" />
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default SetupBusiness;
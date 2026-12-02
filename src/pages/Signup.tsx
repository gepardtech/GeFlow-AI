import { useState, useEffect } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import Layout from "@/components/Layout";
import { supabase } from "@/integrations/supabase/client";
import { getAuthRedirectUrl, validateRedirectPath } from "@/lib/appUrl";
import {
  captureAndValidateReferralCode,
  getCheckoutIntent,
  getStoredReferralCode,
  hasValidatedReferralCode,
  resolvePostAuthDestination,
} from "@/lib/onboardingRedirect";
import { useToast } from "@/hooks/use-toast";
import { Camera, CheckCircle2, Eye, EyeOff, Heart, Loader2, Lock, Mail, ShieldCheck, Sparkles, User, Gift } from "lucide-react";

const Signup = () => {
  const [searchParams] = useSearchParams();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [acceptTerms, setAcceptTerms] = useState(true);
  const [loading, setLoading] = useState(false);
  const [referralCode, setReferralCode] = useState<string>("");
  const navigate = useNavigate();
  const { toast } = useToast();

  const rawRedirectParam = searchParams.get("redirect");
  const safeRedirectParam = rawRedirectParam ? validateRedirectPath(rawRedirectParam, "") : "";
  const pendingIntent = getCheckoutIntent();

  useEffect(() => {
    const urlCode = (searchParams.get("ref") || searchParams.get("referral") || "").trim().toUpperCase();
    const fromSource = (searchParams.get("from") || "").trim().toLowerCase();

    // BUG 1: Direct referral link hits to /signup?ref= must open public /pricing?ref=
    // unless coming from Pricing Free CTA (?from=pricing) or returning for checkout.
    if (urlCode && fromSource !== "pricing" && !safeRedirectParam.startsWith("/checkout")) {
      captureAndValidateReferralCode(urlCode, "/pricing").catch(() => {});
      const qs = window.location.search || `?ref=${encodeURIComponent(urlCode)}`;
      navigate(`/pricing${qs}`, { replace: true });
      return;
    }

    if (hasValidatedReferralCode()) {
      setReferralCode(getStoredReferralCode());
    }

    if (urlCode) {
      captureAndValidateReferralCode(urlCode, "/signup")
        .then((res) => {
          if (res.valid && res.code) {
            setReferralCode(getStoredReferralCode() || res.code);
          } else {
            setReferralCode(hasValidatedReferralCode() ? getStoredReferralCode() : "");
          }
        })
        .catch(() => {});
    }
  }, [searchParams, navigate, safeRedirectParam]);

  const attributeNewUser = async (userId: string, userEmail?: string) => {
    const activeRef = referralCode || (hasValidatedReferralCode() ? getStoredReferralCode() : "");
    if (!activeRef || !userId) return;
    try {
      await fetch("/api/referrals/attribute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          referredUserId: userId,
          referredEmail: userEmail || email.trim().toLowerCase() || undefined,
          referralCode: activeRef,
          source: searchParams.get("ref") ? "link" : "signup_code",
          landingPage: window.location.href,
        }),
      });
    } catch (e) {
      console.warn("Referral attribution background sync notice:", e);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!acceptTerms) {
      toast({ title: "Terms Agreement Required", description: "Please accept the terms to proceed.", variant: "destructive" });
      return;
    }
    if (password !== confirm) {
      toast({ title: "Passwords don't match", description: "Ensure both password fields match exactly.", variant: "destructive" });
      return;
    }
    if (password.length < 6) {
      toast({ title: "Password Too Short", description: "Password must contain at least 6 characters.", variant: "destructive" });
      return;
    }
    setLoading(true);

    try {
      const cleanEmail = email.trim().toLowerCase();
      const goHome = async (accessToken?: string | null, createdUserId?: string | null) => {
        const dest = await resolvePostAuthDestination({
          accessToken: accessToken || null,
          email: cleanEmail,
          userId: createdUserId || null,
          requestedRedirect: safeRedirectParam || null,
          resumeCheckoutIntent: Boolean(safeRedirectParam.startsWith("/checkout") || pendingIntent),
        });
        navigate(dest, { replace: true });
      };

      const callbackRedirect = safeRedirectParam
        ? getAuthRedirectUrl(`/auth/callback?next=${encodeURIComponent(safeRedirectParam)}`)
        : getAuthRedirectUrl("/auth/callback");

      // 1) PRIMARY: direct Supabase signUp
      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          data: { full_name: fullName.trim(), plan: "free" },
          emailRedirectTo: callbackRedirect,
        },
      });

      if (!error && data?.session) {
        if (data.session.user?.id) await attributeNewUser(data.session.user.id, cleanEmail);
        toast({ title: "Account created!", description: "Welcome to GeFlow 🚀" });
        await goHome(data.session.access_token, data.session.user?.id);
        return;
      }

      // 2) No session yet (email confirm may be on) — try password login
      if (!error && data?.user) {
        if (data.user.id) await attributeNewUser(data.user.id, cleanEmail);
        const { data: logData, error: logErr } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (!logErr && logData?.session) {
          toast({ title: "Account created!", description: "Welcome to GeFlow 🚀" });
          await goHome(logData.session.access_token, logData.session.user?.id);
          return;
        }
      }

      // 3) FALLBACK: server register (auto-confirm via service role)
      try {
        const regRes = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: cleanEmail,
            password,
            fullName: fullName.trim(),
            plan: "free",
          }),
        });
        const regJson = await regRes.json().catch(() => null);

        if (regRes.ok && regJson?.success && regJson?.session) {
          if (regJson.session.user?.id) await attributeNewUser(regJson.session.user.id, cleanEmail);
          const { error: setErr } = await supabase.auth.setSession({
            access_token: regJson.session.access_token,
            refresh_token: regJson.session.refresh_token,
          });
          if (!setErr) {
            toast({ title: "Account created!", description: "Welcome to GeFlow 🚀" });
            await goHome(regJson.session.access_token, regJson.session.user?.id);
            return;
          }
        }
      } catch {
        /* server optional */
      }

      if (error) {
        if (
          error.message?.toLowerCase().includes("already registered") ||
          error.message?.toLowerCase().includes("already in use") ||
          error.message?.toLowerCase().includes("user already exists")
        ) {
          toast({
            title: "Account Already Exists",
            description: "An account with this email already exists. Redirecting to sign in...",
          });
          const loginQuery = new URLSearchParams({ email: cleanEmail });
          if (safeRedirectParam) loginQuery.set("redirect", safeRedirectParam);
          navigate(`/login?${loginQuery.toString()}`);
          return;
        }
        toast({
          title: "Signup failed",
          description: error.message,
          variant: "destructive",
        });
        return;
      }

      toast({
        title: "Check your email",
        description:
          "Account created. Confirm your email if required, then sign in from the login page.",
      });
      navigate(safeRedirectParam ? `/login?redirect=${encodeURIComponent(safeRedirectParam)}` : "/login");
    } catch (err: any) {
      toast({ title: "Signup failed", description: err?.message || "Failed to create account", variant: "destructive" });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Layout>
      <section className="min-h-[calc(100vh-140px)] flex items-center justify-center px-3 sm:px-6 py-6 sm:py-12 bg-background">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-2 rounded-2xl sm:rounded-3xl overflow-hidden shadow-xl border border-border bg-card min-w-0 card-glow-multi animate-enter">
          {/* LEFT — Welcome Panel */}
          <div className="relative bg-hero-gradient p-6 sm:p-8 md:p-10 lg:p-12 flex flex-col justify-center text-primary-foreground overflow-hidden order-2 lg:order-1">
            <div className="absolute -top-20 -left-20 h-60 w-60 rounded-full bg-white/10 blur-3xl pointer-events-none" />
            <div className="absolute -bottom-20 -right-20 h-60 w-60 rounded-full bg-secondary/30 blur-3xl pointer-events-none" />

            <div className="relative z-10 space-y-6">
              <div>
                <h2 className="text-2xl sm:text-3xl md:text-4xl font-extrabold tracking-tight mb-2 flex items-center gap-2.5">
                  Join GeFlow Today <span className="text-2xl sm:text-3xl">✨</span>
                </h2>
                <p className="text-primary-foreground/90 text-xs sm:text-sm leading-relaxed max-w-md">
                  Unlock the full power of real-time intelligence, high-speed POS checkouts, and seamless multi-store operations.
                </p>
              </div>

              <ul className="space-y-3 sm:space-y-4">
                {[
                  { icon: Camera, title: "AI Image & Receipt Scanning", desc: "Automated batch barcode generation and intelligent OCR parsing" },
                  { icon: Heart, title: "Executive Margin Reports", desc: "Deep financial breakdowns, FIFO cost accounting, and tax filing digests" },
                  { icon: ShieldCheck, title: "Enterprise Cloud Security", desc: "Realtime data encryption, automatic backups, and multi-user RBAC" },
                ].map(({ icon: Icon, title, desc }) => (
                  <li key={title} className="group flex items-start gap-3 p-3.5 rounded-2xl bg-white/10 backdrop-blur-md border border-white/15 hover:bg-white/15 hover:-translate-y-0.5 hover:shadow-lg transition-all duration-300">
                    <div className="h-9 w-9 rounded-xl bg-white/20 flex items-center justify-center flex-shrink-0 mt-0.5 transition-transform duration-300 group-hover:scale-110">
                      <Icon className="h-4 w-4 text-white" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-bold text-white leading-tight">{title}</p>
                      <p className="text-[11px] text-white/80 leading-tight mt-0.5">{desc}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          {/* RIGHT — Form */}
          <div className="p-5 sm:p-8 md:p-10 lg:p-12 flex flex-col justify-center order-1 lg:order-2 min-w-0">
            <div className="mb-6 sm:mb-8">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-bold mb-3">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Get Started in Seconds</span>
              </div>
              <h1 className="text-2xl sm:text-3xl md:text-4xl font-black tracking-tight text-foreground">
                Create Account
              </h1>
              <p className="text-xs sm:text-sm text-muted-foreground mt-1.5">
                Set up your free business workspace and start selling today.
              </p>
              {referralCode && (
                <div className="mt-3 p-3 rounded-xl bg-gradient-to-r from-emerald-500/15 via-teal-500/15 to-transparent border border-emerald-500/30 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
                  <Gift className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>
                    Invited via <strong>{referralCode}</strong>: Unlock referral savings (10% Monthly, 20% Yearly &amp; 30% Lifetime) on your first paid subscription!
                  </span>
                </div>
              )}
            </div>

            <form onSubmit={handleSignup} className="space-y-3.5 sm:space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="signup-name" className="text-xs font-bold text-foreground">
                  Full Name
                </Label>
                <div className="relative">
                  <User className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                  <Input
                    id="signup-name"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    required
                    placeholder="John Doe"
                    className="h-11 sm:h-12 pl-10 rounded-xl sm:rounded-2xl text-xs sm:text-sm bg-background border-border text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-primary"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="signup-email" className="text-xs font-bold text-foreground">
                  Email Address
                </Label>
                <div className="relative">
                  <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                  <Input
                    id="signup-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    autoComplete="email"
                    placeholder="name@company.com"
                    className="h-11 sm:h-12 pl-10 rounded-xl sm:rounded-2xl text-xs sm:text-sm bg-background border-border text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-primary"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="signup-password" className="text-xs font-bold text-foreground">
                  Password
                </Label>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                  <Input
                    id="signup-password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    placeholder="•••••••• (Min 6 chars)"
                    className="h-11 sm:h-12 pl-10 pr-11 rounded-xl sm:rounded-2xl text-xs sm:text-sm bg-background border-border text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-primary"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-muted-foreground hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="signup-confirm" className="text-xs font-bold text-foreground">
                  Confirm Password
                </Label>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                  <Input
                    id="signup-confirm"
                    type={showPassword ? "text" : "password"}
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    required
                    minLength={6}
                    autoComplete="new-password"
                    placeholder="••••••••"
                    className="h-11 sm:h-12 pl-10 rounded-xl sm:rounded-2xl text-xs sm:text-sm bg-background border-border text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-primary"
                  />
                </div>
              </div>

              <div className="pt-1">
                <label className="inline-flex items-start gap-2.5 text-xs text-muted-foreground cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={acceptTerms}
                    onChange={(e) => setAcceptTerms(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-border text-primary accent-primary focus:ring-primary"
                  />
                  <span>
                    I agree to the{" "}
                    <Link to="/terms" className="text-primary font-bold hover:underline">
                      Terms of Service
                    </Link>{" "}
                    and{" "}
                    <Link to="/privacy" className="text-primary font-bold hover:underline">
                      Privacy Policy
                    </Link>
                    .
                  </span>
                </label>
              </div>

              <Button
                type="submit"
                disabled={loading}
                className="cta-btn w-full h-11 sm:h-12 rounded-xl sm:rounded-2xl bg-gradient-to-r from-sky-500 to-violet-600 hover:from-sky-400 hover:to-violet-500 text-white font-bold text-xs sm:text-sm shadow-lg shadow-sky-500/25 hover:shadow-xl hover:shadow-sky-500/35 border-0 flex items-center justify-center gap-2 mt-2"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Creating Workspace...</span>
                  </>
                ) : (
                  <span>Create Free Account</span>
                )}
              </Button>
            </form>

            <p className="text-center text-xs sm:text-sm text-muted-foreground mt-6">
              Already have an account?{" "}
              <Link
                to={safeRedirectParam ? `/login?redirect=${encodeURIComponent(safeRedirectParam)}` : "/login"}
                className="text-primary font-bold hover:underline"
              >
                Sign In
              </Link>
            </p>
          </div>
        </div>
      </section>
    </Layout>
  );
};

export default Signup;

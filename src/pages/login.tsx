import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import Layout from "@/components/Layout";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { validateRedirectPath } from "@/lib/appUrl";
import {
  getCheckoutIntent,
  isAdminEmail,
  resolvePostAuthDestination,
} from "@/lib/onboardingRedirect";
import {
  canResumeOfflineAccount,
  clearExplicitSignOutFlag,
  isBrowserOnline,
  saveOfflineAuthSnapshot,
  setOfflineSessionActive,
  wasExplicitSignOut,
  type OfflineAuthSnapshot,
} from "@/lib/offlineAuth";
import {
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Shield,
  Sparkles,
  TrendingUp,
  Zap,
} from "lucide-react";

const Login = () => {
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [remember, setRemember] = useState(false);
  const [loading, setLoading] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() => isBrowserOnline());
  const [offlineCandidate, setOfflineCandidate] = useState<OfflineAuthSnapshot | null>(() =>
    canResumeOfflineAccount()
  );
  const { toast } = useToast();

  useEffect(() => {
    const syncNetwork = () => {
      setIsOnline(isBrowserOnline());
      setOfflineCandidate(canResumeOfflineAccount());
    };
    window.addEventListener("online", syncNetwork);
    window.addEventListener("offline", syncNetwork);
    return () => {
      window.removeEventListener("online", syncNetwork);
      window.removeEventListener("offline", syncNetwork);
    };
  }, []);

  const resumeOfflineWorkspace = (snapshot: OfflineAuthSnapshot) => {
    clearExplicitSignOutFlag();
    setOfflineSessionActive(true);
    saveOfflineAuthSnapshot({
      userId: snapshot.userId,
      email: snapshot.email,
      fullName: snapshot.fullName,
      isAdmin: snapshot.isAdmin,
    });
    const adminUser = isAdminEmail(snapshot.email) || Boolean(snapshot.isAdmin);
    try {
      localStorage.setItem("geflow.user_email", snapshot.email);
      localStorage.setItem("geflow.user_id", snapshot.userId);
      if (adminUser) {
        localStorage.setItem("geflow_is_admin", "true");
        localStorage.setItem("geflow_admin_auth", "true");
      }
    } catch {
      /* ignore */
    }
    const params = new URLSearchParams(window.location.search);
    const rawRedirect = params.get("redirect");
    const safeRedirect = rawRedirect ? validateRedirectPath(rawRedirect, "") : "";
    const cachedRole = (typeof window !== "undefined" ? localStorage.getItem("geflow_cached_staff_role") : "") || "";
    const defaultRoute = adminUser
      ? "/admin"
      : cachedRole === "cashier"
        ? "/dashboard/pos"
        : "/dashboard";
    toast({
      title: "Offline workspace resumed",
      description: `Continuing as ${snapshot.email}. Changes will sync automatically once online.`,
    });
    navigate(safeRedirect || defaultRoute, { replace: true });
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || (!password && isBrowserOnline())) {
      toast({
        title: "Missing fields",
        description: "Email and password are required.",
        variant: "destructive",
      });
      setLoading(false);
      return;
    }

    if (!isBrowserOnline()) {
      if (wasExplicitSignOut()) {
        toast({
          title: "Internet required",
          description: "You signed out previously. Reconnect to the internet to authenticate.",
          variant: "destructive",
        });
        setLoading(false);
        return;
      }
      const match = canResumeOfflineAccount(cleanEmail);
      if (!match) {
        toast({
          title: "Offline continuity unavailable",
          description: "No verified offline workspace session exists on this device for this email.",
          variant: "destructive",
        });
        setLoading(false);
        return;
      }
      setLoading(false);
      resumeOfflineWorkspace(match);
      return;
    }

    let session: { access_token: string; refresh_token: string; user?: any } | null = null;
    let authError: string | null = null;

    try {
      // 1) PRIMARY: direct Supabase Auth (most reliable — no server dependency)
      const { data, error } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });

      if (!error && data?.session) {
        session = data.session;
      } else if (error) {
        authError = error.message;
      }

      // 2) FALLBACK: server /api/auth/login (service-role helpers) only if client failed
      if (!session) {
        try {
          const apiRes = await fetch("/api/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: cleanEmail, password }),
          });
          const apiJson = await apiRes.json().catch(() => null);

          if (apiRes.ok && apiJson?.success && apiJson?.session) {
            session = apiJson.session;
            const { error: setErr } = await supabase.auth.setSession({
              access_token: session.access_token,
              refresh_token: session.refresh_token,
            });
            if (setErr) {
              authError = setErr.message;
              session = null;
            } else {
              authError = null;
            }
          } else if (apiJson?.error) {
            authError = apiJson.error;
          }
        } catch {
          /* server optional — keep client error */
        }
      }

      if (!session) {
        const lowerErr = (authError || "").toLowerCase();
        const friendlyError =
          lowerErr.includes("invalid login credentials") || lowerErr.includes("invalid email or password")
            ? "Invalid email or password. Please check your credentials or use Forgot Password."
            : authError || "Invalid email or password. Please verify your credentials.";

        toast({
          title: "Login failed",
          description: friendlyError,
          variant: "destructive",
        });
        return;
      }

      toast({ title: "Welcome back!" });

      const adminUser = isAdminEmail(cleanEmail);
      const effectiveUserId =
        session?.user?.id ||
        (await supabase.auth.getUser().then((r) => r.data?.user?.id).catch(() => null)) ||
        "";
      clearExplicitSignOutFlag();
      setOfflineSessionActive(false);
      if (effectiveUserId) {
        saveOfflineAuthSnapshot({
          userId: effectiveUserId,
          email: cleanEmail,
          fullName: (session?.user?.user_metadata?.full_name as string) || null,
          isAdmin: adminUser,
        });
      }
      try {
        localStorage.setItem("geflow.user_email", cleanEmail);
        if (effectiveUserId) {
          localStorage.setItem("geflow.user_id", effectiveUserId);
        }
        if (adminUser) {
          localStorage.setItem("geflow_is_admin", "true");
          localStorage.setItem("geflow_admin_auth", "true");
        } else {
          localStorage.removeItem("geflow_is_admin");
          localStorage.removeItem("geflow_admin_auth");
        }
      } catch {
        /* ignore */
      }

      const params = new URLSearchParams(window.location.search);
      const rawRedirect = params.get("redirect");
      const safeRedirect = rawRedirect ? validateRedirectPath(rawRedirect, "") : "";
      const hasCheckoutReturn = Boolean(safeRedirect.startsWith("/checkout") || getCheckoutIntent());

      const targetRoute = await resolvePostAuthDestination({
        accessToken: session?.access_token || null,
        email: cleanEmail,
        userId: session?.user?.id || null,
        requestedRedirect: safeRedirect || null,
        resumeCheckoutIntent: hasCheckoutReturn,
      });

      navigate(targetRoute, { replace: true });
    } catch (err: any) {
      toast({
        title: "Login error",
        description: err?.message || "Failed to log in. Please try again.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Layout>
      <section className="min-h-[calc(100vh-140px)] flex items-center justify-center px-3 sm:px-6 py-6 sm:py-12 bg-background">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-2 rounded-2xl sm:rounded-3xl overflow-hidden shadow-xl border border-border bg-card min-w-0 card-glow-multi animate-enter">
          <div className="p-5 sm:p-8 md:p-10 lg:p-12 flex flex-col justify-center min-w-0">
            <div className="mb-6 sm:mb-8">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 text-primary text-xs font-bold mb-3">
                <Sparkles className="w-3.5 h-3.5" />
                <span>GeFlow Authentication</span>
              </div>
              <h1 className="text-2xl sm:text-3xl md:text-4xl font-black tracking-tight text-foreground">
                Sign In
              </h1>
              <p className="text-xs sm:text-sm text-muted-foreground mt-1.5">
                Enter your registered credentials to access your store workspace.
              </p>
            </div>

            {!isOnline && offlineCandidate && (
              <div className="mb-5 p-3.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-amber-800 dark:text-amber-200">
                    Offline Workspace Continuity Available
                  </p>
                  <p className="text-[11px] text-amber-700/90 dark:text-amber-300/90 truncate">
                    Resume working offline as {offlineCandidate.email}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => resumeOfflineWorkspace(offlineCandidate)}
                  className="cta-btn rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold h-9 shrink-0 border-0"
                >
                  Resume Offline
                </Button>
              </div>
            )}

            <form onSubmit={handleLogin} className="space-y-4 sm:space-y-5">
              <div className="space-y-1.5">
                <Label htmlFor="login-email" className="text-xs font-bold text-foreground">
                  Email Address
                </Label>
                <div className="relative">
                  <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                  <Input
                    id="login-email"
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
                <div className="flex items-center justify-between">
                  <Label htmlFor="login-password" className="text-xs font-bold text-foreground">
                    Password
                  </Label>
                  <Link
                    to="/forgot-password"
                    className="text-xs font-semibold text-primary hover:underline"
                  >
                    Forgot Password?
                  </Link>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
                  <Input
                    id="login-password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    autoComplete="current-password"
                    placeholder="••••••••"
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

              <div className="flex items-center justify-between pt-1">
                <label className="inline-flex items-center gap-2 text-xs sm:text-sm cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(e) => setRemember(e.target.checked)}
                    className="h-4 w-4 rounded border-border text-primary accent-primary focus:ring-primary"
                  />
                  <span className="text-muted-foreground font-medium">Keep me signed in</span>
                </label>
              </div>

              <Button
                type="submit"
                disabled={loading}
                className="cta-btn w-full h-11 sm:h-12 rounded-xl sm:rounded-2xl bg-gradient-to-r from-sky-500 to-violet-600 hover:from-sky-400 hover:to-violet-500 text-white font-bold text-xs sm:text-sm shadow-lg shadow-sky-500/25 hover:shadow-xl hover:shadow-sky-500/35 border-0 flex items-center justify-center gap-2"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Verifying Credentials...</span>
                  </>
                ) : (
                  <span>Sign In to Dashboard</span>
                )}
              </Button>
            </form>

            <p className="text-center text-xs sm:text-sm text-muted-foreground mt-6">
              Don't have an account yet?{" "}
              <Link
                to={(() => {
                  const r = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("redirect") : null;
                  const safe = r ? validateRedirectPath(r, "") : "";
                  return safe ? `/signup?from=pricing&redirect=${encodeURIComponent(safe)}` : "/signup";
                })()}
                className="text-primary font-bold hover:underline"
              >
                Create Free Account
              </Link>
            </p>
          </div>

          <div className="relative bg-hero-gradient p-6 sm:p-8 md:p-10 lg:p-12 flex flex-col justify-center text-primary-foreground overflow-hidden">
            <div className="absolute -top-20 -right-20 h-60 w-60 rounded-full bg-white/10 blur-3xl pointer-events-none" />
            <div className="absolute -bottom-20 -left-20 h-60 w-60 rounded-full bg-secondary/30 blur-3xl pointer-events-none" />

            <div className="relative z-10 space-y-6">
              <div>
                <h2 className="text-2xl sm:text-3xl md:text-4xl font-extrabold tracking-tight mb-2 flex items-center gap-2.5">
                  Welcome Back <span className="text-2xl sm:text-3xl">🚀</span>
                </h2>
                <p className="text-primary-foreground/90 text-xs sm:text-sm leading-relaxed max-w-md">
                  Log in to manage your inventory, process high-speed POS orders, and track your multi-store margins in real time.
                </p>
              </div>

              <ul className="space-y-3 sm:space-y-4">
                {[
                  {
                    icon: Zap,
                    title: "High-Speed POS & Billing",
                    desc: "Thermal receipt printing and cash drawer kick integration",
                  },
                  {
                    icon: TrendingUp,
                    title: "Realtime Profit Analytics",
                    desc: "Automated FIFO margin accounting and multi-currency metrics",
                  },
                  {
                    icon: Shield,
                    title: "Multi-Location Security",
                    desc: "Role-gated employee permissions and audit logging",
                  },
                ].map(({ icon: Icon, title, desc }) => (
                  <li
                    key={title}
                    className="group flex items-start gap-3 p-3.5 rounded-2xl bg-white/10 backdrop-blur-md border border-white/15 hover:bg-white/15 hover:-translate-y-0.5 hover:shadow-lg transition-all duration-300"
                  >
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
        </div>
      </section>
    </Layout>
  );
};

export default Login;
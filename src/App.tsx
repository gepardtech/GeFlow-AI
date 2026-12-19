import { lazy, Suspense, useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { ThemeProvider } from "next-themes";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import PlatformSettingsProvider from "./components/PlatformSettingsProvider";
import AdminGuard from "./components/AdminGuard";
import I18nProvider from "./components/I18nProvider";
import AuthGuard from "./components/AuthGuard";
import ErrorBoundary from "./components/ErrorBoundary";
import ScrollToTop from "./components/ScrollToTop";
import { useBusinessRealtimeSync } from "./hooks/useBusinessRealtimeSync";
import { FullWorkspaceSkeleton } from "./components/ui/PageSkeletons";
import { getCanonicalUrl } from "./lib/appUrl";
import { captureAndValidateReferralCode } from "./lib/onboardingRedirect";
import { isBrowserOnline, resolveEffectiveUserId } from "./lib/offlineAuth";
import { useActiveBusiness } from "./hooks/useActiveBusiness";
import { offlineSyncEngine } from "./lib/offlineSyncEngine";
import { supabase } from "./integrations/supabase/client";

// Eagerly load primary public landing
import Index from "./pages/Index";

// Helper to make dynamic module imports resilient against transient network drops or server restarts
const ROUTE_RELOAD_KEY = "route_reload_flag";

function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    const attemptLoad = async () => {
      const mod = await factory();
      if (typeof window !== "undefined") {
        try {
          sessionStorage.removeItem(ROUTE_RELOAD_KEY);
        } catch {
          /* ignore */
        }
      }
      return mod;
    };

    try {
      return await attemptLoad();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 350));
      try {
        return await attemptLoad();
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 750));
        return await attemptLoad().catch((e) => {
          if (typeof window !== "undefined" && isBrowserOnline()) {
            try {
              const lastReloadRaw = sessionStorage.getItem(ROUTE_RELOAD_KEY);
              const lastReloadAt = lastReloadRaw ? Number(lastReloadRaw) : 0;
              const elapsed = Number.isFinite(lastReloadAt) ? Date.now() - lastReloadAt : Infinity;
              if (!lastReloadRaw || elapsed > 10000) {
                sessionStorage.setItem(ROUTE_RELOAD_KEY, String(Date.now()));
                window.location.reload();
              }
            } catch {
              /* ignore */
            }
          }
          throw e;
        });
      }
    }
  });
}

// Lazy-loaded pages for optimized FCP/LCP and 90%+ performance score
const Features = lazyWithRetry(() => import("./pages/Features"));
const Pharmacies = lazyWithRetry(() => import("./pages/Pharmacies"));
const Pricing = lazyWithRetry(() => import("./pages/Pricing"));
const HowItWorks = lazyWithRetry(() => import("./pages/HowItWorks"));
const Contact = lazyWithRetry(() => import("./pages/Contact"));
const Login = lazyWithRetry(() => import("./pages/login"));
const Signup = lazyWithRetry(() => import("./pages/Signup"));
const ForgotPassword = lazyWithRetry(() => import("./pages/ForgotPassword"));
const ResetPassword = lazyWithRetry(() => import("./pages/ResetPassword"));
const AuthCallback = lazyWithRetry(() => import("./pages/AuthCallback"));
const Checkout = lazyWithRetry(() => import("./pages/Checkout"));
const Dashboard = lazyWithRetry(() => import("./pages/Dashboard"));
const About = lazyWithRetry(() => import("./pages/About"));
const Privacy = lazyWithRetry(() => import("./pages/Privacy"));
const Refund = lazyWithRetry(() => import("./pages/Refund"));
const Terms = lazyWithRetry(() => import("./pages/Terms"));
const Disclaimer = lazyWithRetry(() => import("./pages/Disclaimer"));
const NotFound = lazyWithRetry(() => import("./pages/NotFound"));
const SetupBusiness = lazyWithRetry(() => import("./pages/SetupBusiness"));

// Admin pages lazy-loaded
const Admin = lazyWithRetry(() => import("./pages/Admin"));
const AdminBillingCoupons = lazyWithRetry(() => import("./pages/admin/AdminBillingCoupons"));
const AdminUsers = lazyWithRetry(() => import("./pages/admin/AdminUsers"));
const AdminBusinesses = lazyWithRetry(() => import("./pages/admin/AdminBusinesses"));
const AdminBusinessCategories = lazyWithRetry(() => import("./pages/admin/AdminBusinessCategories"));
const AdminUoM = lazyWithRetry(() => import("./pages/admin/AdminUoM"));
const AdminProductCategories = lazyWithRetry(() => import("./pages/admin/AdminProductCategories"));
const AdminBilling = lazyWithRetry(() => import("./pages/admin/AdminBilling"));
const AdminPayments = lazyWithRetry(() => import("./pages/admin/AdminPayments"));
const AdminBillingSubscriptions = lazyWithRetry(() => import("./pages/admin/AdminBillingSubscriptions"));
const AdminBillingPricing = lazyWithRetry(() => import("./pages/admin/AdminBillingPricing"));
const AdminBillingInvoices = lazyWithRetry(() => import("./pages/admin/AdminBillingInvoices"));
const AdminBillingRefunds = lazyWithRetry(() => import("./pages/admin/AdminBillingRefunds"));
const AdminFeatures = lazyWithRetry(() => import("./pages/admin/AdminFeatures"));
const AdminAnalytics = lazyWithRetry(() => import("./pages/admin/AdminAnalytics"));
const AdminSupport = lazyWithRetry(() => import("./pages/admin/AdminSupport"));
const AdminSettings = lazyWithRetry(() => import("./pages/admin/AdminSettings"));
const AdminMobileNavigation = lazyWithRetry(() => import("./pages/admin/AdminMobileNavigation"));
const AdminPlanLimits = lazyWithRetry(() => import("./pages/admin/AdminPlanLimits"));
const AdminNotifications = lazyWithRetry(() => import("./pages/admin/AdminNotifications"));
const AdminLogs = lazyWithRetry(() => import("./pages/admin/AdminLogs"));
const AdminNewsletter = lazyWithRetry(() => import("./pages/admin/AdminNewsletter"));
const AdminProfile = lazyWithRetry(() => import("./pages/admin/AdminProfile"));
const AdminReferrals = lazyWithRetry(() => import("./pages/admin/AdminReferrals"));
const AdminReferralOverview = lazyWithRetry(() => import("./pages/admin/referrals/AdminReferralOverview"));
const AdminApplicationsAndUsersPage = lazyWithRetry(() => import("./pages/admin/referrals/AdminApplicationsAndUsersPage"));
const AdminReferralsAndCommissionsPage = lazyWithRetry(() => import("./pages/admin/referrals/AdminReferralsAndCommissionsPage"));
const AdminWalletsAndWithdrawalsPage = lazyWithRetry(() => import("./pages/admin/referrals/AdminWalletsAndWithdrawalsPage"));
const AdminSettingsAndAutomationPage = lazyWithRetry(() => import("./pages/admin/referrals/AdminSettingsAndAutomationPage"));
const AdminAgentOverviewPage = lazyWithRetry(() => import("./pages/admin/agents/AdminAgentOverviewPage"));
const AdminAgentsDirectoryPage = lazyWithRetry(() => import("./pages/admin/agents/AdminAgentsDirectoryPage"));
const AdminAgentConfigPage = lazyWithRetry(() => import("./pages/admin/agents/AdminAgentConfigPage"));
const AdminAgentExecutionsPage = lazyWithRetry(() => import("./pages/admin/agents/AdminAgentExecutionsPage"));

// User dashboard pages lazy-loaded
const UserInventory = lazyWithRetry(() => import("./pages/user/UserInventory"));
const UserLowStock = lazyWithRetry(() => import("./pages/user/UserLowStock"));
const UserBusinesses = lazyWithRetry(() => import("./pages/user/UserBusinesses"));
const UserOutOfStock = lazyWithRetry(() => import("./pages/user/UserOutOfStock"));
const UserPOS = lazyWithRetry(() => import("./pages/user/UserPOS"));
const UserReturns = lazyWithRetry(() => import("./pages/user/UserReturns"));
const UserPurchases = lazyWithRetry(() => import("./pages/user/UserPurchases"));
const UserReports = lazyWithRetry(() => import("./pages/user/UserReports"));
const UserAnalytics = lazyWithRetry(() => import("./pages/user/UserAnalytics"));
const UserTeam = lazyWithRetry(() => import("./pages/user/UserTeam"));
const UserReferrals = lazyWithRetry(() => import("./pages/user/UserReferrals"));
const UserReferralProgramPage = lazyWithRetry(() => import("./pages/user/referrals/UserReferralProgramPage"));
const UserReferralDashboard = lazyWithRetry(() => import("./pages/user/referrals/UserReferralDashboard"));
const UserReferralsAndCommissionsPage = lazyWithRetry(() => import("./pages/user/referrals/UserReferralsAndCommissionsPage"));
const UserWalletAndWithdrawalsPage = lazyWithRetry(() => import("./pages/user/referrals/UserWalletAndWithdrawalsPage"));
const UserSubscription = lazyWithRetry(() => import("./pages/user/UserSubscription"));
const UserWorkspace = lazyWithRetry(() => import("./pages/user/UserWorkspace"));
const UserSettings = lazyWithRetry(() => import("./pages/user/UserSettings"));
const UserAnnouncements = lazyWithRetry(() => import("./pages/user/UserAnnouncements"));
const UserNotifications = lazyWithRetry(() => import("./pages/user/UserNotifications"));
const UserSupport = lazyWithRetry(() => import("./pages/user/UserSupport"));
const UserProfile = lazyWithRetry(() => import("./pages/user/UserProfile"));
const UserCustomerCredits = lazyWithRetry(() => import("./pages/user/UserCustomerCredits"));

function BusinessSyncObserver() {
  useBusinessRealtimeSync();
  return null;
}

function OfflineSyncObserver() {
  const { active } = useActiveBusiness();

  useEffect(() => {
    let mounted = true;
    const bindScope = async () => {
      const uid = await resolveEffectiveUserId();
      if (!mounted) return;
      if (active?.id && uid) {
        await offlineSyncEngine.setActiveScope(active.id, uid);
      }
    };
    void bindScope();

    const onOnline = () => {
      void bindScope().then(() => offlineSyncEngine.checkReachabilityAndSync());
    };
    window.addEventListener("online", onOnline);
    window.addEventListener("geflow:offline-auth-resumed", onOnline);

    const authSub =
      typeof supabase?.auth?.onAuthStateChange === "function"
        ? supabase.auth.onAuthStateChange((event) => {
            if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
              void bindScope().then(() => offlineSyncEngine.checkReachabilityAndSync());
            }
          })
        : null;

    return () => {
      mounted = false;
      window.removeEventListener("online", onOnline);
      window.removeEventListener("geflow:offline-auth-resumed", onOnline);
      authSub?.data?.subscription?.unsubscribe?.();
    };
  }, [active?.id]);

  return null;
}

const ROUTE_SEO: Record<string, { title: string; description: string }> = {
  "/": {
    title: "GeFlow — Retail POS, Inventory & Profit Tracking",
    description:
      "Simple and fast retail POS and inventory system. Track stock levels, ring up sales, print thermal receipts, and monitor daily profits free up to 100 items.",
  },
  "/features": {
    title: "Features — POS, Stock Alerts & Udhar Ledger | GeFlow",
    description:
      "Explore GeFlow POS checkout, real-time inventory alerts, smart run-out predictions, thermal receipt printing, supplier bills, and store credit ledgers.",
  },
  "/pharmacies": {
    title: "Pharmacy POS & Expiry Tracking Software | GeFlow",
    description:
      "Purpose-built pharmacy software with batch and expiry tracking, fast barcode billing, supplier restocking, and daily profit summaries for independent pharmacies.",
  },
  "/pricing": {
    title: "Pricing Plans — Free, Standard, Premium & Lifetime | GeFlow",
    description:
      "Transparent GeFlow pricing for retail stores and pharmacies. Start forever free up to 100 items or upgrade to monthly, yearly, or one-time lifetime plans.",
  },
  "/how-it-works": {
    title: "How GeFlow Works — 5-Step Daily Store Routine",
    description:
      "Learn how shopkeepers set up GeFlow in two minutes, scan products, print receipts, log supplier deliveries, and review exact daily profit before closing.",
  },
  "/about": {
    title: "About GeFlow — Built for Real Retail Counters",
    description:
      "Built by Gepard Techs for independent shop owners who need reliable stock control, fast checkout, and clear daily profit tracking without enterprise bloat.",
  },
  "/contact": {
    title: "Contact GeFlow Support & Sales",
    description:
      "Reach the GeFlow team for onboarding help, pharmacy migration questions, billing support, or custom multi-branch retail inquiries.",
  },
  "/login": {
    title: "Sign In to GeFlow",
    description:
      "Access your GeFlow retail POS terminal, inventory catalog, supplier invoices, and daily profit dashboard from desktop, tablet, or mobile.",
  },
  "/signup": {
    title: "Start Free on GeFlow — No Card Needed",
    description:
      "Create your free GeFlow store account in under two minutes. Manage up to 100 items with real-time stock tracking, POS billing, and profit summaries.",
  },
  "/privacy": {
    title: "Privacy Policy | GeFlow",
    description:
      "Read how GeFlow collects, protects, and handles store data, customer ledgers, and account security across our cloud POS platform.",
  },
  "/terms": {
    title: "Terms of Service | GeFlow",
    description:
      "Review the terms and conditions governing the use of GeFlow POS, inventory management tools, subscriptions, and lifetime licenses.",
  },
  "/refund": {
    title: "Refund Policy | GeFlow",
    description:
      "Understand GeFlow subscription billing cycles, cancellations, and refund eligibility for monthly, annual, and lifetime plans.",
  },
  "/disclaimer": {
    title: "Disclaimer | GeFlow",
    description:
      "Important operational and compliance disclaimers for GeFlow retail and pharmacy management software users.",
  },
};

function upsertMeta(attr: "name" | "property", key: string, content: string) {
  let el = document.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

function ReferralAndSeoObserver() {
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    try {
      const canonicalHref = getCanonicalUrl(location.pathname);
      let canonicalEl = document.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
      if (!canonicalEl) {
        canonicalEl = document.createElement("link");
        canonicalEl.setAttribute("rel", "canonical");
        document.head.appendChild(canonicalEl);
      }
      canonicalEl.setAttribute("href", canonicalHref);
      upsertMeta("property", "og:url", canonicalHref);

      const seo = ROUTE_SEO[location.pathname];
      if (seo) {
        document.title = seo.title;
        upsertMeta("name", "description", seo.description);
        upsertMeta("property", "og:title", seo.title);
        upsertMeta("property", "og:description", seo.description);
        upsertMeta("name", "twitter:title", seo.title);
        upsertMeta("name", "twitter:description", seo.description);
      }
    } catch {
      /* ignore DOM errors in non-browser tests */
    }

    try {
      const params = new URLSearchParams(location.search);
      const rawRef = (params.get("ref") || params.get("referral") || "").trim().toUpperCase();
      if (!rawRef) return;

      // BUG 1 fix: Referral entry links hitting /signup?ref= must land on public /pricing?ref=
      // unless visitor intentionally arrived from Pricing Free CTA (?from=pricing) or checkout auth redirect.
      const fromSource = (params.get("from") || "").trim().toLowerCase();
      const redirectTarget = (params.get("redirect") || "").trim();
      if (
        location.pathname === "/signup" &&
        fromSource !== "pricing" &&
        !redirectTarget.startsWith("/checkout")
      ) {
        captureAndValidateReferralCode(rawRef, "/pricing").catch(() => {});
        navigate(`/pricing${location.search}`, { replace: true });
        return;
      }

      captureAndValidateReferralCode(rawRef, location.pathname).catch(() => {});
    } catch {
      /* ignore storage/network errors */
    }
  }, [location.pathname, location.search, navigate]);

  return null;
}

const PageLoaderFallback = () => <FullWorkspaceSkeleton title="Loading workspace..." />;

const queryClient = new QueryClient();

const App = () => (
  <ErrorBoundary>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider attribute="class" defaultTheme="light" enableSystem={true} disableTransitionOnChange>
        <TooltipProvider>
          <Toaster />
          <Sonner />
          <PlatformSettingsProvider>
            <I18nProvider>
              <BusinessSyncObserver />
              <BrowserRouter>
                <OfflineSyncObserver />
                <ReferralAndSeoObserver />
                <ScrollToTop />
                <ErrorBoundary>
                  <Suspense fallback={<PageLoaderFallback />}>
                    <Routes>
                      <Route path="/" element={<Index />} />
                      <Route path="/features" element={<Features />} />
                      <Route path="/pharmacies" element={<Pharmacies />} />
                      <Route path="/pharmacy" element={<Navigate to="/pharmacies" replace />} />
                      <Route path="/pricing" element={<Pricing />} />
                      <Route path="/how-it-works" element={<HowItWorks />} />
                      <Route path="/contact" element={<Contact />} />
                      <Route path="/login" element={<Login />} />
                      <Route path="/signup" element={<Signup />} />
                      <Route path="/forgot-password" element={<ForgotPassword />} />
                      <Route path="/reset-password" element={<ResetPassword />} />
                      <Route path="/update-password" element={<ResetPassword />} />
                      <Route path="/auth/callback" element={<AuthCallback />} />
                      <Route path="/auth/confirm" element={<AuthCallback />} />
                      <Route path="/checkout" element={<Checkout />} />
                      <Route path="/admin" element={<AdminGuard><Admin /></AdminGuard>} />
                      <Route path="/admin/dashboard" element={<AdminGuard><Admin /></AdminGuard>} />
                      <Route path="/admin/users" element={<AdminGuard><AdminUsers /></AdminGuard>} />
                      <Route path="/admin/businesses" element={<AdminGuard><AdminBusinesses /></AdminGuard>} />
                      <Route path="/admin/business-categories" element={<AdminGuard><AdminBusinessCategories /></AdminGuard>} />
                      <Route path="/admin/business-categories/uom" element={<AdminGuard><AdminUoM /></AdminGuard>} />
                      <Route path="/admin/uom" element={<AdminGuard><AdminUoM /></AdminGuard>} />
                      <Route path="/admin/product-categories" element={<AdminGuard><AdminProductCategories /></AdminGuard>} />
                      <Route path="/admin/billing" element={<AdminGuard><AdminBilling /></AdminGuard>} />
                      <Route path="/admin/billing/subscriptions" element={<AdminGuard><AdminBillingSubscriptions /></AdminGuard>} />
                      <Route path="/admin/billing/pricing-plans" element={<AdminGuard><AdminBillingPricing /></AdminGuard>} />
                      <Route path="/admin/billing/invoices" element={<AdminGuard><AdminBillingInvoices /></AdminGuard>} />
                      <Route path="/admin/billing/refunds" element={<AdminGuard><AdminBillingRefunds /></AdminGuard>} />
                      <Route path="/admin/billing/coupons" element={<AdminGuard><AdminBillingCoupons /></AdminGuard>} />
                      <Route path="/admin/features" element={<AdminGuard><AdminFeatures /></AdminGuard>} />
                      <Route path="/admin/analytics" element={<AdminGuard><AdminAnalytics /></AdminGuard>} />
                      <Route path="/admin/payments" element={<AdminGuard><AdminPayments /></AdminGuard>} />
                      <Route path="/admin/support" element={<AdminGuard><AdminSupport /></AdminGuard>} />
                      <Route path="/admin/plan-limits" element={<AdminGuard><AdminPlanLimits /></AdminGuard>} />
                      <Route path="/admin/logs" element={<AdminGuard><AdminLogs /></AdminGuard>} />
                      <Route path="/admin/notifications" element={<AdminGuard><AdminNotifications /></AdminGuard>} />
                      <Route path="/admin/newsletter" element={<AdminGuard><AdminNewsletter /></AdminGuard>} />
                      <Route path="/admin/settings" element={<AdminGuard><AdminSettings /></AdminGuard>} />
                      <Route path="/admin/settings/mobile-navigation" element={<AdminGuard><AdminMobileNavigation /></AdminGuard>} />
                      <Route path="/admin/profile" element={<AdminGuard><AdminProfile /></AdminGuard>} />
                      <Route path="/admin/referrals" element={<AdminGuard><AdminReferrals /></AdminGuard>} />
                      <Route path="/admin/referrals/overview" element={<AdminGuard><AdminReferralOverview /></AdminGuard>} />
                      <Route path="/admin/referrals/applications-users" element={<AdminGuard><AdminApplicationsAndUsersPage /></AdminGuard>} />
                      <Route path="/admin/referrals/referrals-commissions" element={<AdminGuard><AdminReferralsAndCommissionsPage /></AdminGuard>} />
                      <Route path="/admin/referrals/wallets-withdrawals" element={<AdminGuard><AdminWalletsAndWithdrawalsPage /></AdminGuard>} />
                      <Route path="/admin/referrals/settings-automation" element={<AdminGuard><AdminSettingsAndAutomationPage /></AdminGuard>} />
                      {/* Legacy Admin referral route aliases */}
                      <Route path="/admin/referrals/applications" element={<Navigate to="/admin/referrals/applications-users?tab=applications" replace />} />
                      <Route path="/admin/referrals/users" element={<Navigate to="/admin/referrals/applications-users?tab=approved" replace />} />
                      <Route path="/admin/referrals/network" element={<Navigate to="/admin/referrals/referrals-commissions?tab=tracking" replace />} />
                      <Route path="/admin/referrals/codes" element={<Navigate to="/admin/referrals/referrals-commissions?tab=codes" replace />} />
                      <Route path="/admin/referrals/levels" element={<Navigate to="/admin/referrals/referrals-commissions?tab=rules" replace />} />
                      <Route path="/admin/referrals/rules" element={<Navigate to="/admin/referrals/referrals-commissions?tab=rules" replace />} />
                      <Route path="/admin/referrals/transactions" element={<Navigate to="/admin/referrals/referrals-commissions?tab=transactions" replace />} />
                      <Route path="/admin/referrals/wallets" element={<Navigate to="/admin/referrals/wallets-withdrawals?tab=wallets" replace />} />
                      <Route path="/admin/referrals/withdrawals" element={<Navigate to="/admin/referrals/wallets-withdrawals?tab=withdrawals" replace />} />
                      <Route path="/admin/referrals/payout-methods" element={<Navigate to="/admin/referrals/wallets-withdrawals?tab=payout-methods" replace />} />
                      <Route path="/admin/referrals/settings" element={<Navigate to="/admin/referrals/settings-automation?tab=settings" replace />} />
                      <Route path="/admin/referrals/agents" element={<Navigate to="/admin/referrals/settings-automation?tab=agents" replace />} />
                      <Route path="/admin/referrals/risk" element={<Navigate to="/admin/referrals/settings-automation?tab=risk" replace />} />
                      <Route path="/admin/referrals/reports" element={<Navigate to="/admin/referrals/settings-automation?tab=reports" replace />} />
                      <Route path="/admin/referrals/audit-logs" element={<Navigate to="/admin/referrals/settings-automation?tab=reports" replace />} />
                      <Route path="/admin/agents" element={<AdminGuard><AdminAgentOverviewPage /></AdminGuard>} />
                      <Route path="/admin/agents/overview" element={<AdminGuard><AdminAgentOverviewPage /></AdminGuard>} />
                      <Route path="/admin/agents/directory" element={<AdminGuard><AdminAgentsDirectoryPage /></AdminGuard>} />
                      <Route path="/admin/agents/configuration" element={<AdminGuard><AdminAgentConfigPage /></AdminGuard>} />
                      <Route path="/admin/agents/executions" element={<AdminGuard><AdminAgentExecutionsPage /></AdminGuard>} />
                      <Route path="/setup/business" element={<AuthGuard><SetupBusiness /></AuthGuard>} />
                      <Route path="/setup-business" element={<AuthGuard><SetupBusiness /></AuthGuard>} />
                      <Route path="/setup" element={<AuthGuard><SetupBusiness /></AuthGuard>} />
                      <Route path="/business-setup" element={<AuthGuard><SetupBusiness /></AuthGuard>} />
                      <Route path="/business/setup" element={<AuthGuard><SetupBusiness /></AuthGuard>} />
                      <Route path="/onboarding" element={<AuthGuard><SetupBusiness /></AuthGuard>} />
                      <Route path="/dashboard" element={<AuthGuard><Dashboard /></AuthGuard>} />
                      <Route path="/dashboard/inventory" element={<AuthGuard><UserInventory /></AuthGuard>} />
                      <Route path="/dashboard/low-stock" element={<AuthGuard><UserLowStock /></AuthGuard>} />
                      <Route path="/dashboard/businesses" element={<AuthGuard><UserBusinesses /></AuthGuard>} />
                      <Route path="/dashboard/my-businesses" element={<AuthGuard><UserBusinesses /></AuthGuard>} />
                      <Route path="/businesses" element={<AuthGuard><UserBusinesses /></AuthGuard>} />
                      <Route path="/dashboard/out-of-stock" element={<AuthGuard><UserOutOfStock /></AuthGuard>} />
                      <Route path="/dashboard/pos" element={<AuthGuard><UserPOS /></AuthGuard>} />
                      <Route path="/dashboard/customer-credits" element={<AuthGuard><UserCustomerCredits /></AuthGuard>} />
                      <Route path="/dashboard/udhar" element={<AuthGuard><UserCustomerCredits /></AuthGuard>} />
                      <Route path="/customer-credits" element={<AuthGuard><UserCustomerCredits /></AuthGuard>} />
                      <Route path="/dashboard/returns" element={<AuthGuard><UserReturns /></AuthGuard>} />
                      <Route path="/returns" element={<AuthGuard><UserReturns /></AuthGuard>} />
                      <Route path="/dashboard/purchases" element={<AuthGuard><UserPurchases /></AuthGuard>} />
                      <Route path="/dashboard/purchase" element={<AuthGuard><UserPurchases /></AuthGuard>} />
                      <Route path="/dashboard/reports" element={<AuthGuard><UserReports /></AuthGuard>} />
                      <Route path="/dashboard/report" element={<AuthGuard><UserReports /></AuthGuard>} />
                      <Route path="/reports" element={<AuthGuard><UserReports /></AuthGuard>} />
                      <Route path="/report" element={<AuthGuard><UserReports /></AuthGuard>} />
                      <Route path="/dashboard/analytics" element={<AuthGuard><UserAnalytics /></AuthGuard>} />
                      <Route path="/dashboard/team" element={<AuthGuard><UserTeam /></AuthGuard>} />
                      <Route path="/dashboard/team-hub" element={<AuthGuard><UserTeam /></AuthGuard>} />
                      <Route path="/dashboard/referrals" element={<AuthGuard><UserReferrals /></AuthGuard>} />
                      <Route path="/dashboard/referral" element={<AuthGuard><UserReferrals /></AuthGuard>} />
                      <Route path="/referrals" element={<AuthGuard><UserReferrals /></AuthGuard>} />
                      <Route path="/dashboard/referrals/program" element={<AuthGuard><UserReferralProgramPage /></AuthGuard>} />
                      <Route path="/dashboard/referrals/dashboard" element={<AuthGuard><UserReferralDashboard /></AuthGuard>} />
                      <Route path="/dashboard/referrals/referrals-commissions" element={<AuthGuard><UserReferralsAndCommissionsPage /></AuthGuard>} />
                      <Route path="/dashboard/referrals/wallet-withdrawals" element={<AuthGuard><UserWalletAndWithdrawalsPage /></AuthGuard>} />
                      {/* Legacy User referral route aliases */}
                      <Route path="/dashboard/referrals/access" element={<Navigate to="/dashboard/referrals/program" replace />} />
                      <Route path="/dashboard/referrals/my-referrals" element={<Navigate to="/dashboard/referrals/referrals-commissions?tab=referrals" replace />} />
                      <Route path="/dashboard/referrals/commissions" element={<Navigate to="/dashboard/referrals/referrals-commissions?tab=commissions" replace />} />
                      <Route path="/dashboard/referrals/wallet" element={<Navigate to="/dashboard/referrals/wallet-withdrawals" replace />} />
                      <Route path="/dashboard/referrals/withdrawals" element={<Navigate to="/dashboard/referrals/wallet-withdrawals" replace />} />
                      <Route path="/dashboard/referrals/payout-methods" element={<Navigate to="/dashboard/referrals/wallet-withdrawals" replace />} />
                      <Route path="/dashboard/referrals/settings" element={<Navigate to="/dashboard/referrals/dashboard" replace />} />
                      <Route path="/dashboard/subscription" element={<AuthGuard><UserSubscription /></AuthGuard>} />
                      <Route path="/dashboard/announcements" element={<AuthGuard><UserAnnouncements /></AuthGuard>} />
                      <Route path="/dashboard/announcements/notifications" element={<AuthGuard><UserNotifications /></AuthGuard>} />
                      <Route path="/dashboard/support" element={<AuthGuard><UserSupport /></AuthGuard>} />
                      <Route path="/dashboard/settings" element={<AuthGuard><UserSettings /></AuthGuard>} />
                      <Route path="/dashboard/workspace" element={<AuthGuard><UserSettings /></AuthGuard>} />
                      <Route path="/dashboard/profile" element={<AuthGuard><UserProfile /></AuthGuard>} />
                      <Route path="/profile" element={<AuthGuard><UserProfile /></AuthGuard>} />
                      <Route path="/app/profile" element={<AuthGuard><UserProfile /></AuthGuard>} />
                      <Route path="/about" element={<About />} />
                      <Route path="/privacy" element={<Privacy />} />
                      <Route path="/refund" element={<Refund />} />
                      <Route path="/terms" element={<Terms />} />
                      <Route path="/disclaimer" element={<Disclaimer />} />
                      <Route path="*" element={<NotFound />} />
                    </Routes>
                  </Suspense>
                </ErrorBoundary>
      </BrowserRouter>
      </I18nProvider>
      </PlatformSettingsProvider>
    </TooltipProvider>
    </ThemeProvider>
  </QueryClientProvider>
  </ErrorBoundary>
);

export default App;

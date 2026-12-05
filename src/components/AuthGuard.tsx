import { ReactNode, useEffect, useState, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { FullWorkspaceSkeleton } from "@/components/ui/PageSkeletons";
import {
  getAnyStoredSupabaseUser,
  getOfflineAuthSnapshot,
  isBrowserOnline,
  isOfflineSessionActive,
  saveOfflineAuthSnapshot,
  setOfflineSessionActive,
  wasExplicitSignOut,
} from "@/lib/offlineAuth";

interface Props {
  children: ReactNode;
}

/**
 * Inspects localStorage for an existing Supabase auth session or verified offline snapshot.
 * Enables synchronous session detection so authenticated users never experience
 * loading delay or unexpected redirects offline or when navigating workspace pages.
 */
function getStoredSessionUser(): { id: string; email?: string; fullName?: string } | null {
  if (typeof window === "undefined" || wasExplicitSignOut()) return null;
  const sbUser = getAnyStoredSupabaseUser();
  if (sbUser?.id) return sbUser;
  const snap = getOfflineAuthSnapshot();
  if (snap?.userId) {
    return {
      id: snap.userId,
      email: snap.email || undefined,
      fullName: snap.fullName || undefined,
    };
  }
  return null;
}

let cachedAuthUserId: string | null = getStoredSessionUser()?.id ?? null;

/**
 * Wraps every authenticated route (/dashboard/*, /setup/*) and enforces a
 * valid session online while preserving seamless continuity offline unless
 * the user explicitly signed out.
 */
const AuthGuard = ({ children }: Props) => {
  const [checking, setChecking] = useState<boolean>(() => !(getStoredSessionUser()?.id || cachedAuthUserId));
  const [allowed, setAllowed] = useState<boolean>(() => Boolean(getStoredSessionUser()?.id || cachedAuthUserId));
  const navigate = useNavigate();
  const location = useLocation();
  const hasRedirectedRef = useRef(false);

  useEffect(() => {
    let active = true;

    const redirectToLogin = () => {
      if (hasRedirectedRef.current || !active) return;
      hasRedirectedRef.current = true;
      cachedAuthUserId = null;
      setAllowed(false);
      setChecking(false);

      if (location.pathname === "/login") return;

      const destination =
        location.pathname.startsWith("/auth/") || location.pathname === "/login"
          ? "/dashboard"
          : location.pathname;

      navigate(`/login?redirect=${encodeURIComponent(destination)}`, { replace: true });
    };

    const stored = getStoredSessionUser();
    if (stored?.id && !wasExplicitSignOut()) {
      cachedAuthUserId = stored.id;
      saveOfflineAuthSnapshot({
        userId: stored.id,
        email: stored.email,
        fullName: stored.fullName,
      });
      if (!isBrowserOnline()) {
        setOfflineSessionActive(true);
      }
      setAllowed(true);
      setChecking(false);
    } else if (wasExplicitSignOut()) {
      redirectToLogin();
      return () => {
        active = false;
      };
    }

    // Safety fallback: if no stored user and session resolution hangs over 3.5s, route to login
    const safetyTimer = setTimeout(() => {
      if (active && !cachedAuthUserId && !getStoredSessionUser()) {
        redirectToLogin();
      }
    }, 3500);

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      if (event === "SIGNED_OUT") {
        // Offline token refresh failures must NOT kick active cashiers out mid-shift
        const localUser = getStoredSessionUser();
        if (!wasExplicitSignOut() && (!isBrowserOnline() || isOfflineSessionActive()) && localUser?.id) {
          setOfflineSessionActive(true);
          cachedAuthUserId = localUser.id;
          setAllowed(true);
          setChecking(false);
          return;
        }
        redirectToLogin();
      } else if (session?.user) {
        cachedAuthUserId = session.user.id;
        saveOfflineAuthSnapshot({
          userId: session.user.id,
          email: session.user.email,
          fullName: (session.user.user_metadata?.full_name as string) || undefined,
        });
        setOfflineSessionActive(false);
        setAllowed(true);
        setChecking(false);
      }
    });

    (async () => {
      try {
        if (!isBrowserOnline()) {
          const localUser = getStoredSessionUser();
          if (localUser?.id && !wasExplicitSignOut()) {
            cachedAuthUserId = localUser.id;
            setOfflineSessionActive(true);
            setAllowed(true);
            setChecking(false);
          } else {
            redirectToLogin();
          }
          return;
        }

        if (typeof supabase?.auth?.getSession === "function") {
          const { data: { session } } = await supabase.auth.getSession();
          if (!active) return;
          if (session?.user) {
            cachedAuthUserId = session.user.id;
            saveOfflineAuthSnapshot({
              userId: session.user.id,
              email: session.user.email,
              fullName: (session.user.user_metadata?.full_name as string) || undefined,
            });
            setOfflineSessionActive(false);
            setAllowed(true);
            setChecking(false);
            return;
          }
        }

        if (typeof supabase?.auth?.getUser === "function") {
          const { data: { user } } = await supabase.auth.getUser();
          if (!active) return;
          if (user) {
            cachedAuthUserId = user.id;
            saveOfflineAuthSnapshot({
              userId: user.id,
              email: user.email,
              fullName: (user.user_metadata?.full_name as string) || undefined,
            });
            setOfflineSessionActive(false);
            setAllowed(true);
            setChecking(false);
            return;
          }
        }

        // Fallback check: if network dropped right now, preserve active local user
        const localUser = getStoredSessionUser();
        if (!isBrowserOnline() && localUser?.id && !wasExplicitSignOut()) {
          cachedAuthUserId = localUser.id;
          setOfflineSessionActive(true);
          setAllowed(true);
          setChecking(false);
          return;
        }

        // Definitely unauthenticated
        redirectToLogin();
      } catch {
        if (!active) return;
        const localUser = getStoredSessionUser();
        if (!localUser || wasExplicitSignOut()) {
          redirectToLogin();
        } else {
          cachedAuthUserId = localUser.id;
          setAllowed(true);
          setChecking(false);
        }
      }
    })();

    return () => {
      active = false;
      clearTimeout(safetyTimer);
      sub?.subscription?.unsubscribe?.();
    };
  }, [navigate, location.pathname]);

  if (checking || !allowed) {
    return <FullWorkspaceSkeleton title="Loading workspace session..." />;
  }

  return <>{children}</>;
};

export default AuthGuard;

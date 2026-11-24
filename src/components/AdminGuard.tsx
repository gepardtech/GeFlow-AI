import { ReactNode, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import { FullWorkspaceSkeleton } from "@/components/ui/PageSkeletons";

interface Props {
  children: ReactNode;
}

let cachedAdminUserId: string | null = null;
let cachedIsAdmin = false;

/**
 * Wraps every /admin/* page and enforces the admin role.
 * Non-admins are redirected before any admin UI is rendered.
 * Uses persistent session caching to prevent re-render flicker across admin route changes.
 */
const AdminGuard = ({ children }: Props) => {
  const [allowed, setAllowed] = useState<boolean | null>(() => {
    if (cachedIsAdmin && cachedAdminUserId) return true;
    return null;
  });
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;

    // Fast-path: if already verified admin in memory for this session, retain access
    if (cachedAdminUserId && cachedIsAdmin) {
      setAllowed(true);
      return;
    }

    (async () => {
      try {
        const session = (await supabase.auth.getSession()).data?.session;
        let user = session?.user;
        if (!user) {
          await new Promise((r) => setTimeout(r, 400));
          user = (await supabase.auth.getSession()).data?.session?.user;
        }
        if (!user) {
          const res = await supabase.auth.getUser();
          user = res.data?.user;
        }

        if (!user) {
          cachedAdminUserId = null;
          cachedIsAdmin = false;
          if (active) {
            setAllowed(false);
            navigate("/login?redirect=/admin", { replace: true });
          }
          return;
        }

        if (cachedAdminUserId === user.id && cachedIsAdmin) {
          if (active) setAllowed(true);
          return;
        }

        const userEmail = user.email?.toLowerCase() || "";
        const isAdminClaim =
          userEmail === "gepardwebs@gmail.com" ||
          user.user_metadata?.role === "admin" ||
          user.app_metadata?.role === "admin" ||
          user.app_metadata?.is_admin === true;
        let hasAdmin = isAdminClaim;

        if (!hasAdmin) {
          const [{ data: roles }, { data: profile }] = await Promise.all([
            supabase
              .from("user_roles")
              .select("role")
              .eq("user_id", user.id)
              .eq("role", "admin"),
            supabase
              .from("profiles")
              .select("role")
              .eq("user_id", user.id)
              .maybeSingle()
              .catch(() => ({ data: null })),
          ]);

          if (roles && roles.length > 0) {
            hasAdmin = true;
          } else if ((profile as any)?.role === "admin") {
            hasAdmin = true;
          }
        }

        if (!active) return;

        if (!hasAdmin) {
          cachedAdminUserId = user.id;
          cachedIsAdmin = false;
          try {
            localStorage.removeItem("geflow_is_admin");
            localStorage.removeItem("geflow_admin_auth");
          } catch {
            /* ignore */
          }
          toast({ title: "Access denied", description: "You are not an admin.", variant: "destructive" });
          navigate("/dashboard", { replace: true });
          return;
        }

        cachedAdminUserId = user.id;
        cachedIsAdmin = true;
        try {
          localStorage.setItem("geflow_is_admin", "true");
        } catch {
          /* ignore */
        }
        setAllowed(true);
      } catch (err) {
        console.warn("Notice in admin verification:", err);
        if (active) {
          navigate("/login?redirect=/admin", { replace: true });
        }
      }
    })();
    return () => { active = false; };
  }, [navigate]);

  if (allowed !== true) {
    return <FullWorkspaceSkeleton title="Verifying administrator access..." />;
  }

  return <>{children}</>;
};

export default AdminGuard;

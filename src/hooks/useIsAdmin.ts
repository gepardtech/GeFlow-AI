import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import {
  getAnyStoredSupabaseUser,
  getOfflineAuthSnapshot,
  isBrowserOnline,
  resolveEffectiveUserId,
  saveOfflineAuthSnapshot,
  wasExplicitSignOut,
} from "@/lib/offlineAuth";

/** Returns whether the current user has the admin role. */
export const useIsAdmin = () => {
  const [isAdmin, setIsAdmin] = useState<boolean>(() => {
    if (typeof window === "undefined" || wasExplicitSignOut()) return false;
    const stored = getAnyStoredSupabaseUser();
    const snap = getOfflineAuthSnapshot(stored?.id);
    if (snap?.isAdmin) return true;
    const email = (stored?.email || snap?.email || localStorage.getItem("geflow.user_email") || "").toLowerCase();
    if (email === "gepardwebs@gmail.com") return true;
    const storedUid = localStorage.getItem("geflow.user_id");
    if (stored?.id && storedUid === stored.id && localStorage.getItem("geflow_is_admin") === "true") {
      return true;
    }
    return false;
  });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const check = async () => {
      try {
        if (wasExplicitSignOut()) {
          if (active) {
            setIsAdmin(false);
            setLoading(false);
          }
          return;
        }

        const effectiveUid = await resolveEffectiveUserId();
        if (!effectiveUid) {
          if (active) {
            setIsAdmin(false);
            setLoading(false);
          }
          return;
        }

        const stored = getAnyStoredSupabaseUser();
        const snap = getOfflineAuthSnapshot(effectiveUid);
        const email = (stored?.email || snap?.email || localStorage.getItem("geflow.user_email") || "").toLowerCase();

        if (!isBrowserOnline()) {
          const offlineAdmin =
            Boolean(snap?.isAdmin) ||
            email === "gepardwebs@gmail.com" ||
            (localStorage.getItem("geflow.user_id") === effectiveUid && localStorage.getItem("geflow_is_admin") === "true");
          if (active) {
            setIsAdmin(offlineAdmin);
            setLoading(false);
          }
          return;
        }

        if (email === "gepardwebs@gmail.com") {
          saveOfflineAuthSnapshot({ userId: effectiveUid, email, isAdmin: true });
          if (active) {
            setIsAdmin(true);
            setLoading(false);
          }
          return;
        }

        const { data } = await supabase
          .from("user_roles")
          .select("role")
          .eq("user_id", effectiveUid)
          .eq("role", "admin");
        const flag = (data?.length ?? 0) > 0;
        saveOfflineAuthSnapshot({ userId: effectiveUid, email, isAdmin: flag });
        if (active) {
          setIsAdmin(flag);
          setLoading(false);
        }
      } catch (err) {
        console.warn("Failed to check admin status:", err);
        if (active) {
          setLoading(false);
        }
      }
    };

    check();
    window.addEventListener("online", check);
    return () => {
      active = false;
      window.removeEventListener("online", check);
    };
  }, []);

  return { isAdmin, loading };
};

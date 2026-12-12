import { useEffect, useState, useMemo, useCallback } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { getPasswordResetRedirectUrl } from "@/lib/appUrl";
import PanelLayout from "@/components/PanelLayout";
import ExportReportDialog from "@/components/ExportReportDialog";
import { ADMIN_NAV, ADMIN_IDENTITY } from "@/lib/panelNav";
import { useToast } from "@/hooks/use-toast";
import {
  Search, Filter, UserPlus, MoreVertical, Users as UsersIcon,
  UserCheck, Star, ShieldAlert, Eye, KeyRound, ShieldOff, ShieldCheck, Trash2, Pencil, Loader2, Package,
  CalendarClock, Sparkles, Clock, ArrowRight,
} from "lucide-react";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";

interface UserRow {
  user_id: string;
  full_name: string | null;
  email: string | null;
  plan: string;
  status: string;
  usage: number;
  listed_products: number;
  created_at: string;
  last_active: string;
  subscription_tier?: string | null;
  subscription_cycle?: string | null;
  subscription_status?: string | null;
  subscription_expiry?: string | null;
  subscription_start?: string | null;
  subscription_source?: string | null;
  subscription_payment_method?: string | null;
  is_trial?: boolean;
  is_expired?: boolean;
  previous_paid_plan?: string | null;
  previous_paid_cycle?: string | null;
  previous_expiry_date?: string | null;
  custom_duration_label?: string | null;
  business_count?: number;
  businesses?: Array<{ id: string; name: string; currency: string; status: string; products_count?: number }>;
  business_names?: string;
  products_sample?: Array<{ id: string; name: string; price: number; stock: number; sku?: string }>;
}

const PLANS = [
  "free",
  "standard_monthly",
  "standard_yearly",
  "standard_custom",
  "standard_lifetime",
  "premium_monthly",
  "premium_yearly",
  "premium_custom",
  "premium_lifetime",
];

const PLAN_LABELS: Record<string, string> = {
  free: "Free (Forever)",
  standard: "Standard (Monthly)",
  standard_monthly: "Standard (Monthly)",
  standard_yearly: "Standard (Yearly)",
  standard_custom: "Standard (Custom)",
  standard_trial: "Standard (Trial)",
  standard_lifetime: "Standard (Lifetime)",
  premium: "Premium (Monthly)",
  premium_monthly: "Premium (Monthly)",
  premium_yearly: "Premium (Yearly)",
  premium_custom: "Premium (Custom)",
  premium_trial: "Premium (Trial)",
  premium_lifetime: "Premium (Lifetime)",
};

const PLAN_STYLES: Record<string, string> = {
  free: "bg-slate-400/15 text-slate-500",
  standard: "bg-purple-400/15 text-purple-500",
  standard_monthly: "bg-purple-400/15 text-purple-500",
  standard_yearly: "bg-indigo-400/15 text-indigo-500",
  standard_custom: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
  standard_trial: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  standard_lifetime: "bg-purple-500/20 text-purple-600 dark:text-purple-400 font-semibold",
  premium: "bg-sky-400/15 text-sky-500",
  premium_monthly: "bg-sky-400/15 text-sky-500",
  premium_yearly: "bg-blue-400/15 text-blue-500",
  premium_custom: "bg-cyan-500/15 text-cyan-600 dark:text-cyan-400",
  premium_trial: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  premium_lifetime: "bg-sky-500/20 text-sky-600 dark:text-sky-400 font-semibold",
};
const STATUS_DOT: Record<string, string> = { active: "bg-emerald-500", suspended: "bg-rose-500", pending: "bg-amber-500" };

type DurationUnit = "days" | "months" | "years";

const computeDurationEndPreview = (
  anchorDate: Date,
  value: number,
  unit: DurationUnit
): Date => {
  const cleanVal = Math.max(1, Math.floor(value || 1));
  if (unit === "days") {
    return new Date(anchorDate.getTime() + cleanVal * 24 * 60 * 60 * 1000);
  }
  const monthsToAdd = unit === "years" ? cleanVal * 12 : cleanVal;
  const origYear = anchorDate.getUTCFullYear();
  const origMonth = anchorDate.getUTCMonth();
  const origDay = anchorDate.getUTCDate();
  const totalMonths = origMonth + monthsToAdd;
  const targetYear = origYear + Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const clampedDay = Math.min(origDay, daysInTargetMonth);
  return new Date(
    Date.UTC(
      targetYear,
      targetMonth,
      clampedDay,
      anchorDate.getUTCHours(),
      anchorDate.getUTCMinutes(),
      anchorDate.getUTCSeconds(),
      anchorDate.getUTCMilliseconds()
    )
  );
};

const formatDurationHuman = (value: number, unit: DurationUnit) => {
  const clean = Math.max(1, Math.floor(value || 1));
  const singular = unit === "days" ? "Day" : unit === "years" ? "Year" : "Month";
  const plural = unit === "days" ? "Days" : unit === "years" ? "Years" : "Months";
  return `${clean} ${clean === 1 ? singular : plural}`;
};

const formatShortDate = (iso?: string | null): string | null => {
  if (!iso) return null;
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return null;
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
};

const formatElapsedDuration = (startIso?: string | null): string | null => {
  if (!startIso) return null;
  const startMs = new Date(startIso).getTime();
  if (!Number.isFinite(startMs)) return null;
  const diffDays = Math.max(0, Math.floor((Date.now() - startMs) / 86400000));
  if (diffDays === 0) return "Started today";
  if (diffDays < 30) return `${diffDays}d active`;
  const months = Math.floor(diffDays / 30);
  const remDays = diffDays % 30;
  if (months < 12) {
    return remDays > 0 ? `${months}m ${remDays}d active` : `${months}m active`;
  }
  const years = Math.floor(months / 12);
  const remMonths = months % 12;
  return remMonths > 0 ? `${years}y ${remMonths}m active` : `${years}y active`;
};

const getUserPlanTimeline = (
  u: UserRow
): {
  activeLabel: string;
  expiryLabel: string;
  isExpired: boolean;
  isLifetime: boolean;
  isExpiringSoon: boolean;
} => {
  const planStr = String(u.plan || "free").toLowerCase();
  const cycleStr = String(u.subscription_cycle || "").toLowerCase();
  const startFormatted = formatShortDate(u.subscription_start);
  const elapsedLabel = formatElapsedDuration(u.subscription_start);

  if (cycleStr === "lifetime" || planStr.includes("lifetime") || planStr === "unlimited") {
    return {
      activeLabel: startFormatted
        ? `Active: Lifetime • Since ${startFormatted}`
        : "Active: Lifetime",
      expiryLabel: "Lifetime — Never expires",
      isExpired: false,
      isLifetime: true,
      isExpiringSoon: false,
    };
  }

  if (planStr === "free") {
    if (u.is_expired && (u.previous_paid_plan || u.previous_expiry_date)) {
      const combinedPrevKey =
        u.previous_paid_plan && !u.previous_paid_plan.includes("_") && u.previous_paid_cycle
          ? `${u.previous_paid_plan}_${u.previous_paid_cycle}`.toLowerCase()
          : u.previous_paid_plan?.toLowerCase();
      const prevLabel =
        (combinedPrevKey && PLAN_LABELS[combinedPrevKey]) ||
        (u.previous_paid_plan && PLAN_LABELS[u.previous_paid_plan.toLowerCase()]) ||
        (u.previous_paid_plan ? u.previous_paid_plan.replace(/_/g, " ") : "Paid plan");
      const prevExp = formatShortDate(u.previous_expiry_date || u.subscription_expiry);
      return {
        activeLabel: `Prev: ${prevLabel}${startFormatted ? ` (From ${startFormatted})` : ""}`,
        expiryLabel: prevExp ? `Expired ${prevExp} • Moved to Free` : "Expired • Moved to Free",
        isExpired: true,
        isLifetime: false,
        isExpiringSoon: false,
      };
    }
    const joinedDate = formatShortDate(u.created_at);
    return {
      activeLabel: joinedDate ? `Active: Free • Since ${joinedDate}` : "Active: Free Tier",
      expiryLabel: "No expiry (Free plan)",
      isExpired: false,
      isLifetime: false,
      isExpiringSoon: false,
    };
  }

  const termLabel =
    u.custom_duration_label ||
    (cycleStr === "yearly" || planStr.includes("yearly")
      ? "1 Year"
      : cycleStr === "monthly" || planStr.includes("monthly")
      ? "1 Month"
      : cycleStr === "custom" || planStr.includes("custom") || u.is_trial
      ? "Custom Term"
      : "1 Month");

  const activeParts: string[] = [termLabel];
  if (elapsedLabel) activeParts.push(elapsedLabel);
  else if (startFormatted) activeParts.push(`Since ${startFormatted}`);
  const activeLabel = `Active: ${activeParts.join(" • ")}${
    elapsedLabel && startFormatted ? ` (${startFormatted})` : ""
  }`;

  if (!u.subscription_expiry) {
    return {
      activeLabel,
      expiryLabel:
        u.is_trial || u.subscription_status === "trialing"
          ? "Trial Access — Pending expiry date"
          : "Expires: Pending schedule",
      isExpired: false,
      isLifetime: false,
      isExpiringSoon: false,
    };
  }

  const expMs = new Date(u.subscription_expiry).getTime();
  if (!Number.isFinite(expMs)) {
    return {
      activeLabel,
      expiryLabel: "Expires: Scheduled",
      isExpired: false,
      isLifetime: false,
      isExpiringSoon: false,
    };
  }

  const daysLeft = Math.ceil((expMs - Date.now()) / 86400000);
  const dateLabel = formatShortDate(u.subscription_expiry) || u.subscription_expiry;
  if (daysLeft <= 0) {
    return {
      activeLabel,
      expiryLabel: `Expired (${dateLabel})`,
      isExpired: true,
      isLifetime: false,
      isExpiringSoon: false,
    };
  }

  const prefix = u.is_trial || u.subscription_status === "trialing" ? "Trial ends" : "Expires";
  return {
    activeLabel,
    expiryLabel: `${prefix}: ${dateLabel} (${daysLeft}d left)`,
    isExpired: false,
    isLifetime: false,
    isExpiringSoon: daysLeft <= 7,
  };
};

const getUserExpirySummary = (u: UserRow): { label: string; isExpired: boolean; isLifetime: boolean } | null => {
  const timeline = getUserPlanTimeline(u);
  if (String(u.plan || "free").toLowerCase() === "free" && !timeline.isExpired) return null;
  return {
    label: timeline.expiryLabel,
    isExpired: timeline.isExpired,
    isLifetime: timeline.isLifetime,
  };
};

const timeAgo = (iso: string) => {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min${m > 1 ? "s" : ""} ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hour${h > 1 ? "s" : ""} ago`;
  const d = Math.floor(h / 24);
  return `${d} day${d > 1 ? "s" : ""} ago`;
};

const colorFromName = (name: string) => {
  const colors = ["bg-rose-400/20 text-rose-500", "bg-sky-400/20 text-sky-500", "bg-purple-400/20 text-purple-500", "bg-emerald-400/20 text-emerald-500", "bg-amber-400/20 text-amber-500", "bg-violet-400/20 text-violet-500"];
  return colors[(name?.charCodeAt(0) || 0) % colors.length];
};

const ROLE_STYLES: Record<string, string> = {
  admin: "bg-purple-500/15 text-purple-600 dark:text-purple-400 border border-purple-500/30",
  manager: "bg-sky-500/15 text-sky-600 dark:text-sky-400 border border-sky-500/30",
  cashier: "bg-amber-500/15 text-amber-600 dark:text-amber-400 border border-amber-500/30",
  user: "bg-slate-500/15 text-slate-600 dark:text-slate-400 border border-slate-500/30",
};

const callAdmin = async (body: Record<string, unknown>) => {
  let networkOrMissingRoute = false;
  try {
    const { data: sData } = await supabase.auth.getSession();
    const token = sData?.session?.access_token;
    const res = await fetch("/api/admin/users", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });

    if (res.status === 404 || res.status >= 502) {
      networkOrMissingRoute = true;
    }

    const text = await res.text();
    let json: any = {};
    try {
      json = JSON.parse(text);
    } catch {
      // Non-JSON or HTML fallback
    }

    if (res.ok && json && json.success !== false) {
      return json;
    }

    if (json && json.error) {
      throw new Error(json.error);
    }

    if (!res.ok) {
      throw new Error(`Admin operation failed with status ${res.status}`);
    }

    return json || { success: true };
  } catch (err: any) {
    if (err instanceof TypeError || String(err?.message || "").includes("Failed to fetch")) {
      networkOrMissingRoute = true;
    }
    const { action, user_id, plan, role, status, full_name } = body as any;

    // Fallback when API route is unreachable/preview-only
    if (networkOrMissingRoute && action === "managePlan" && user_id) {
      const { operation, tier, durationMode, customValue, customUnit, isTrial, reason } = body as any;
      const now = new Date();
      const nowIso = now.toISOString();
      let canonicalPlan = "free";
      let subTier = "free";
      let subCycle = "monthly";
      let nextBillingDate: string | null = null;
      let subStatus = isTrial ? "trialing" : "active";
      let methodLabel = "Admin Manual Assignment";

      if (tier !== "free") {
        subTier = tier === "standard" ? "standard" : "premium";
        if (durationMode === "lifetime") {
          subCycle = "lifetime";
          canonicalPlan = `${subTier}_lifetime`;
          subStatus = "active";
          methodLabel = "Admin Manual Lifetime";
        } else {
          let anchor = now;
          if (operation === "extend") {
            const curSubRes = await supabase
              .from("subscriptions")
              .select("next_billing_date, current_period_end, status, cycle" as any)
              .eq("owner_user_id", user_id)
              .in("status", ["active", "trialing"])
              .order("created_at", { ascending: false })
              .limit(1)
              .maybeSingle();
            let curSub: any = curSubRes.data;
            if (!curSub && curSubRes.error) {
              const baseCur = await supabase
                .from("subscriptions")
                .select("next_billing_date, status, cycle")
                .eq("owner_user_id", user_id)
                .in("status", ["active", "trialing"])
                .order("created_at", { ascending: false })
                .limit(1)
                .maybeSingle();
              curSub = baseCur.data;
            }
            const existingExp = curSub?.next_billing_date || curSub?.current_period_end;
            if (existingExp && new Date(existingExp).getTime() > now.getTime()) {
              anchor = new Date(existingExp);
            }
          }
          const val = durationMode === "custom" ? Math.max(1, Math.floor(Number(customValue) || 1)) : 1;
          const unit: DurationUnit =
            durationMode === "yearly" ? "years" : durationMode === "monthly" ? "months" : customUnit === "days" || customUnit === "years" ? customUnit : "months";
          subCycle = durationMode === "yearly" ? "yearly" : durationMode === "monthly" ? "monthly" : "custom";
          canonicalPlan = `${subTier}_${subCycle}`;
          nextBillingDate = computeDurationEndPreview(anchor, val, unit).toISOString();
          const dLabel = formatDurationHuman(val, unit);
          methodLabel = isTrial ? `Admin Manual Trial (${dLabel})` : operation === "extend" ? `Admin Manual Extension (+${dLabel})` : `Admin Manual (${dLabel})`;
        }
      }

      const { error: pErr } = await supabase.from("profiles").update({ plan: canonicalPlan, updated_at: nowIso }).eq("user_id", user_id);
      await supabase.from("subscriptions").update({ status: "superseded", updated_at: nowIso }).eq("owner_user_id", user_id).in("status", ["active", "trialing", "suspended"]);
      const fullSubInsert: any = {
        owner_user_id: user_id,
        tier: subTier,
        cycle: subCycle,
        status: tier === "free" ? "active" : subStatus,
        amount: 0,
        start_date: nowIso,
        current_period_start: nowIso,
        current_period_end: nextBillingDate,
        next_billing_date: nextBillingDate,
        source: "admin_manual",
        payment_method: reason ? `${methodLabel} — ${reason}` : methodLabel,
        created_at: nowIso,
        updated_at: nowIso,
      };
      const { error: insSubErr } = await supabase.from("subscriptions").insert(fullSubInsert);
      if (insSubErr) {
        await supabase.from("subscriptions").insert({
          owner_user_id: user_id,
          tier: subTier,
          cycle: subCycle,
          status: tier === "free" ? "active" : subStatus,
          amount: 0,
          next_billing_date: nextBillingDate,
          created_at: nowIso,
          updated_at: nowIso,
        });
      }
      if (!pErr) {
        return {
          success: true,
          user_id,
          plan: canonicalPlan,
          subscription: { expiryDate: nextBillingDate, cycle: subCycle, status: subStatus },
        };
      }
    }

    if (action === "updateUser" || action === "updatePlan") {
      const updates: any = {};
      if (plan) updates.plan = String(plan).toLowerCase();
      if (status) updates.status = String(status).toLowerCase();
      if (full_name !== undefined) updates.full_name = String(full_name).trim();

      const { error: pErr } = await supabase.from("profiles").update(updates).eq("user_id", user_id);
      if (role) {
        try { await supabase.from("user_roles").delete().eq("user_id", user_id); } catch { /* ignore */ }
        try { await supabase.from("user_roles").insert({ user_id, role: String(role).toLowerCase() }); } catch { /* ignore */ }
      }
      if (plan) {
        try {
          const cleanP = String(plan).toLowerCase().trim();
          const isLifetime = cleanP === "lifetime" || cleanP === "unlimited" || cleanP.includes("lifetime");
          const isYearly = cleanP.includes("yearly") || cleanP.includes("annual");
          const isCustom = !isLifetime && !isYearly && (cleanP.includes("custom") || cleanP.includes("trial"));
          const subTier = cleanP.includes("standard") ? "standard" : (cleanP === "free" ? "free" : "premium");
          const subCycle = isLifetime ? "lifetime" : isYearly ? "yearly" : isCustom ? "custom" : "monthly";
          const nowDate = new Date();
          const nowIso = nowDate.toISOString();
          const nextBillingDate =
            subTier === "free" || isLifetime
              ? null
              : computeDurationEndPreview(nowDate, 1, isYearly ? "years" : "months").toISOString();
          await supabase
            .from("subscriptions")
            .update({ status: "superseded", updated_at: nowIso })
            .eq("owner_user_id", user_id)
            .in("status", ["active", "trialing", "past_due", "renewal_due"]);
          await supabase.from("subscriptions").insert({
            owner_user_id: user_id,
            tier: subTier,
            cycle: subCycle,
            status: status === "suspended" ? "suspended" : "active",
            amount: 0,
            next_billing_date: nextBillingDate,
            created_at: nowIso,
            updated_at: nowIso,
          });
        } catch {
          /* ignore subscription insert error */
        }
      }
      if (!pErr) {
        return { success: true, user_id, plan, role, status };
      }
    }
    throw err;
  }
};

const AdminUsers = () => {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [planFilter, setPlanFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { toast } = useToast();

  // Modal state
  const [addOpen, setAddOpen] = useState(false);
  const [viewUser, setViewUser] = useState<UserRow | null>(null);
  const [editUser, setEditUser] = useState<UserRow | null>(null);
  const [planModalUser, setPlanModalUser] = useState<UserRow | null>(null);
  const [resetUser, setResetUser] = useState<UserRow | null>(null);
  const [suspendUser, setSuspendUser] = useState<UserRow | null>(null);
  const [deleteUser, setDeleteUser] = useState<UserRow | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      let profs: any[] | null = null;
      let roleRows: any[] | null = null;
      let bizRows: any[] | null = null;
      let prodRows: any[] | null = null;

      try {
        const { data: sData } = await supabase.auth.getSession();
        const token = sData?.session?.access_token;
        const fetchOverview = () =>
          fetch("/api/admin/users-overview", {
            headers: {
              "Content-Type": "application/json",
              ...(token ? { Authorization: `Bearer ${token}` } : {}),
            },
          });

        let apiRes = await fetchOverview();
        if (!apiRes.ok) {
          await new Promise((r) => setTimeout(r, 300));
          apiRes = await fetchOverview();
        }

        if (apiRes.ok) {
          const apiJson = await apiRes.json();
          if (apiJson.success && Array.isArray(apiJson.users)) {
            profs = apiJson.users;
            if (apiJson.roles) {
              setRoles(apiJson.roles);
            }
          }
        }
      } catch (apiErr) {
        console.warn("Notice loading /api/admin/users-overview:", apiErr);
      }

      if (!profs) {
        const [
          { data: pData, error },
          { data: rRows },
          { data: bRows },
          { data: prRows },
          subListRes,
        ] = await Promise.all([
          supabase
            .from("profiles")
            .select("user_id, full_name, email, plan, status, usage, listed_products, created_at, last_active")
            .order("created_at", { ascending: false }),
          supabase.from("user_roles").select("user_id, role"),
          supabase.from("businesses").select("id, owner_user_id"),
          supabase.from("products").select("id, business_id, owner_user_id"),
          supabase
            .from("subscriptions")
            .select("owner_user_id, tier, cycle, status, next_billing_date, current_period_end, start_date, source, payment_method, created_at" as any)
            .in("status", ["active", "trialing", "lifetime"])
            .order("created_at", { ascending: false }),
        ]);
        let sRows: any[] | null = subListRes.data as any[] | null;
        if (!sRows && subListRes.error) {
          const baseSubsRes = await supabase
            .from("subscriptions")
            .select("owner_user_id, tier, cycle, status, next_billing_date, created_at")
            .in("status", ["active", "trialing", "lifetime"])
            .order("created_at", { ascending: false });
          sRows = baseSubsRes.data as any[] | null;
        }
        profs = pData;
        roleRows = rRows;
        bizRows = bRows;
        prodRows = prRows;

        if (error) {
          toast({ title: "Failed to load users", description: error.message, variant: "destructive" });
        }
        const map: Record<string, string> = {};
        (roleRows ?? []).forEach((r: any) => { map[r.user_id] = r.role; });
        setRoles(map);

        const subMap = new Map<string, any>();
        (sRows ?? []).forEach((s: any) => {
          if (s.owner_user_id && !subMap.has(s.owner_user_id)) {
            subMap.set(s.owner_user_id, s);
          }
        });

        // Map business IDs to owner user ID and collect business listed counts
        const bizToOwner: Record<string, string> = {};
        const ownerBizCount: Record<string, number> = {};
        (bizRows ?? []).forEach((b: any) => {
          if (b.owner_user_id) {
            bizToOwner[b.id] = b.owner_user_id;
            ownerBizCount[b.owner_user_id] = (ownerBizCount[b.owner_user_id] || 0) + 1;
          }
        });

        // Count products per user from direct product rows
        const userProductCounts: Record<string, number> = {};
        (prodRows ?? []).forEach((p: any) => {
          let ownerId = p.owner_user_id;
          if (!ownerId && p.business_id && bizToOwner[p.business_id]) {
            ownerId = bizToOwner[p.business_id];
          }
          if (ownerId) {
            userProductCounts[ownerId] = (userProductCounts[ownerId] || 0) + 1;
          }
        });

        const enrichedProfs: UserRow[] = (profs ?? []).map((p: any) => {
          const directCount = userProductCounts[p.user_id] || p.listed_products || 0;
          const uSub = subMap.get(p.user_id);
          const subCycle = String(uSub?.cycle || "").toLowerCase();
          const subTier = String(uSub?.tier || "").toLowerCase();
          const isLifetime = subCycle === "lifetime" || subTier.includes("lifetime");
          const rawExpiry = uSub?.next_billing_date || uSub?.current_period_end || null;
          const expMs = rawExpiry ? new Date(rawExpiry).getTime() : NaN;
          const subExpired = Boolean(uSub && !isLifetime && Number.isFinite(expMs) && expMs <= Date.now());
          const effectivePlan = subExpired
            ? "free"
            : uSub?.tier && uSub.tier !== "free"
            ? `${subTier.includes("standard") ? "standard" : "premium"}_${isLifetime ? "lifetime" : subCycle === "yearly" ? "yearly" : subCycle === "custom" ? "custom" : "monthly"}`
            : p.plan;
          return {
            ...p,
            plan: effectivePlan,
            subscription_tier: uSub?.tier || null,
            subscription_cycle: uSub?.cycle || null,
            subscription_status: subExpired ? "expired" : uSub?.status || null,
            subscription_expiry: rawExpiry,
            subscription_start: uSub?.start_date || uSub?.created_at || null,
            subscription_source: uSub?.source || null,
            subscription_payment_method: uSub?.payment_method || null,
            is_trial: !subExpired && uSub?.status === "trialing",
            is_expired: subExpired,
            previous_paid_plan: subExpired && uSub?.tier ? `${uSub.tier}_${uSub.cycle || "monthly"}` : null,
            previous_expiry_date: subExpired ? rawExpiry : null,
            listed_products: directCount,
            business_count: ownerBizCount[p.user_id] ?? p.business_count ?? 0,
          };
        });

        setUsers(enrichedProfs);
      } else {
        // Enriched users already provided with live database counts and business catalog
        setUsers(profs as UserRow[]);
      }
      if (roleRows && roleRows.length > 0) {
        const map: Record<string, string> = {};
        (roleRows ?? []).forEach((r: any) => { map[r.user_id] = r.role; });
        setRoles(map);
      }
    } catch (err: any) {
      console.warn("Failed to load user records:", err);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
    const channel = supabase
      .channel(`admin_users_realtime_${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "subscriptions" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "user_roles" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "businesses" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "products" }, load)
      .subscribe();
    const onRefresh = () => load();
    window.addEventListener("panel:refresh", onRefresh);
    return () => {
      supabase.removeChannel(channel);
      window.removeEventListener("panel:refresh", onRefresh);
    };
  }, [load]);

  useEffect(() => {
    const f = params.get("filter");
    if (f === "active") setStatusFilter("active");
  }, [params]);

  const filtered = useMemo(() => {
    return users.filter((u) => {
      if (planFilter !== "all" && u.plan !== planFilter) return false;
      if (statusFilter !== "all") {
        if (statusFilter === "active") {
          const isActive24h = Date.now() - new Date(u.last_active).getTime() < 24 * 60 * 60 * 1000 && u.status === "active";
          if (!isActive24h) return false;
        } else if (u.status !== statusFilter) return false;
      }
      if (search) {
        const q = search.toLowerCase();
        return (u.full_name ?? "").toLowerCase().includes(q) || (u.email ?? "").toLowerCase().includes(q);
      }
      return true;
    });
  }, [users, search, planFilter, statusFilter]);

  const totalUsers = users.length;
  const activeUsers = users.filter((u) => u.status === "active").length;
  const premiumUsers = users.filter((u) => {
    const p = String(u.plan || "").toLowerCase();
    return p.includes("premium") || p.includes("lifetime") || p === "unlimited";
  }).length;
  const suspendedCount = users.filter((u) => u.status === "suspended").length;

  // Quick actions on profile row
  const updateProfile = async (userId: string, patch: Partial<UserRow>) => {
    const { error } = await supabase.from("profiles").update(patch).eq("user_id", userId);
    if (error) {
      toast({ title: "Update failed", description: error.message, variant: "destructive" });
      return false;
    }
    return true;
  };

  // Export metrics shared with dashboard popup
  const exportMetrics = useMemo(() => {
    const PLAN_PRICES: Record<string, number> = { free: 0, standard: 29, premium: 79, unlimited: 0, lifetime: 0 };
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    const active24h = users.filter((u) => new Date(u.last_active).getTime() >= dayAgo && u.status === "active").length;
    const mrr = users.reduce((s, u) => s + (PLAN_PRICES[u.plan] ?? 0), 0);
    return {
      totalUsers: users.length,
      activeUsers: active24h,
      mrr,
      aiUsage: users.reduce((s, u) => s + (u.usage ?? 0), 0),
      systemHealth: 99.98,
      openTickets: 0,
      usersCreatedAt: users.map((u) => u.created_at),
      usersLastActive: users.map((u) => u.last_active),
      ticketsCreatedAt: [] as string[],
      ticketsRead: [] as boolean[],
      usersUsage: users.map((u) => u.usage ?? 0),
      usersPlan: users.map((u) => u.plan),
    };
  }, [users]);

  const StatPill = ({ label, value, icon: Icon, accent = "card-glow-sky", iconBg = "bg-sky-500/15 text-sky-500", delayClass = "stagger-1" }: any) => (
    <div className={`glass-card ${accent} animate-enter ${delayClass} p-5 group`}>
      <div className="flex items-start justify-between mb-3">
        <p className="text-xs font-semibold text-muted-foreground">{label}</p>
        <div className={`h-9 w-9 rounded-xl flex items-center justify-center group-hover:scale-110 transition-transform ${iconBg}`}><Icon className="h-4 w-4" /></div>
      </div>
      <p className="text-3xl font-bold">{value}</p>
    </div>
  );

  // ---------- Add User form ----------
  const [addForm, setAddForm] = useState({ full_name: "", email: "", plan: "free", password: "", confirm: "" });
  const resetAddForm = () => setAddForm({ full_name: "", email: "", plan: "free", password: "", confirm: "" });
  const submitAdd = async () => {
    if (!addForm.email || !addForm.password) { toast({ title: "Email and password required", variant: "destructive" }); return; }
    if (addForm.password.length < 6) { toast({ title: "Password must be 6+ characters", variant: "destructive" }); return; }
    if (addForm.password !== addForm.confirm) { toast({ title: "Passwords do not match", variant: "destructive" }); return; }
    setBusy(true);
    try {
      await callAdmin({ action: "create", email: addForm.email, password: addForm.password, full_name: addForm.full_name, plan: addForm.plan });
      toast({ title: "User created", description: `${addForm.email} is now active.` });
      setAddOpen(false); resetAddForm(); load();
    } catch (e: any) {
      toast({ title: "Create failed", description: e.message, variant: "destructive" });
    } finally { setBusy(false); }
  };

  // ---------- Edit Permission & Profile ----------
  const [editForm, setEditForm] = useState({ full_name: "", role: "user", plan: "free", status: "active" });
  useEffect(() => {
    if (editUser) {
      let currentPlan = editUser.plan || "free";
      if (currentPlan === "standard") currentPlan = "standard_monthly";
      if (currentPlan === "premium") currentPlan = "premium_monthly";
      if (currentPlan === "lifetime" || currentPlan === "unlimited") currentPlan = "premium_lifetime";
      setEditForm({
        full_name: editUser.full_name || "",
        role: roles[editUser.user_id] ?? "user",
        plan: currentPlan,
        status: editUser.status || "active",
      });
    }
  }, [editUser, roles]);

  const submitEdit = async () => {
    if (!editUser) return;
    const targetUserId = editUser.user_id || (editUser as any).id;
    if (!targetUserId) {
      toast({ title: "Update failed", description: "User ID is required", variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      await callAdmin({
        action: "updateUser",
        user_id: targetUserId,
        full_name: editForm.full_name,
        role: editForm.role,
        plan: editForm.plan,
        status: editForm.status,
      });

      // Dispatch instant events for current session if editing active user
      window.dispatchEvent(new CustomEvent("geflow:plan-changed", { detail: { planId: editForm.plan } }));
      window.dispatchEvent(new CustomEvent("panel:refresh"));

      // Optimistically update local table state so UI changes immediately
      setUsers((prev) =>
        prev.map((u) =>
          (u.user_id === targetUserId || (u as any).id === targetUserId)
            ? { ...u, full_name: editForm.full_name, plan: editForm.plan, status: editForm.status }
            : u
        )
      );
      setRoles((prev) => ({ ...prev, [targetUserId]: editForm.role }));

      toast({
        title: "User updated successfully",
        description: `${editForm.full_name || editUser.email} is now ${editForm.role.toUpperCase()} on ${editForm.plan.toUpperCase()} plan.`,
      });
      setEditUser(null);
      load();
    } catch (e: any) {
      toast({ title: "Update failed", description: e.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  // ---------- Manage Plan & Trial (Custom Days / Months / Years & Extend) ----------
  const [planForm, setPlanForm] = useState<{
    operation: "set" | "extend";
    tier: "free" | "standard" | "premium";
    durationMode: "custom" | "monthly" | "yearly" | "lifetime";
    customValue: string;
    customUnit: DurationUnit;
    isTrial: boolean;
    reason: string;
  }>({
    operation: "set",
    tier: "standard",
    durationMode: "custom",
    customValue: "14",
    customUnit: "days",
    isTrial: true,
    reason: "",
  });

  const openPlanModal = (u: UserRow) => {
    const rawP = String(u.plan || "free").toLowerCase();
    const subCycle = String(u.subscription_cycle || "").toLowerCase();
    const isLifetimeUser = subCycle === "lifetime" || rawP.includes("lifetime") || rawP === "unlimited";
    const detectedTier: "free" | "standard" | "premium" = rawP.includes("standard")
      ? "standard"
      : rawP.includes("premium") || rawP === "pro" || isLifetimeUser
      ? "premium"
      : "free";
    const hasFuturePaidExpiry =
      detectedTier !== "free" &&
      !isLifetimeUser &&
      Boolean(u.subscription_expiry) &&
      new Date(u.subscription_expiry as string).getTime() > Date.now();

    if (hasFuturePaidExpiry) {
      setPlanForm({
        operation: "extend",
        tier: detectedTier,
        durationMode: subCycle === "yearly" ? "yearly" : subCycle === "monthly" ? "monthly" : "custom",
        customValue: "1",
        customUnit: "months",
        isTrial: false,
        reason: "",
      });
    } else {
      setPlanForm({
        operation: "set",
        tier: detectedTier === "free" ? "standard" : detectedTier,
        durationMode: "custom",
        customValue: "14",
        customUnit: "days",
        isTrial: detectedTier === "free",
        reason: "",
      });
    }
    setPlanModalUser(u);
  };

  const planPreview = useMemo(() => {
    if (!planModalUser) return null;
    if (planForm.tier === "free") {
      return {
        planLabel: "Free (Forever)",
        statusLabel: "FREE TIER",
        anchorLabel: "Immediate downgrade",
        expiryLabel: "No paid expiry — Business data preserved",
        daysTotal: null as number | null,
      };
    }
    const tierTitle = planForm.tier === "standard" ? "Standard" : "Premium";
    if (planForm.durationMode === "lifetime") {
      return {
        planLabel: `${tierTitle} (Lifetime)`,
        statusLabel: "LIFETIME ACCESS",
        anchorLabel: "Immediate permanent access",
        expiryLabel: "Never Expires (Lifetime)",
        daysTotal: null as number | null,
      };
    }

    const now = new Date();
    const currentExpiryMs = planModalUser.subscription_expiry
      ? new Date(planModalUser.subscription_expiry).getTime()
      : 0;
    const canExtendFromCurrent =
      planForm.operation === "extend" &&
      Number.isFinite(currentExpiryMs) &&
      currentExpiryMs > now.getTime() &&
      String(planModalUser.subscription_cycle || "").toLowerCase() !== "lifetime" &&
      String(planModalUser.plan || "free").toLowerCase() !== "free";

    const anchor = canExtendFromCurrent ? new Date(currentExpiryMs) : now;
    const val =
      planForm.durationMode === "custom"
        ? Math.max(1, Math.floor(Number(planForm.customValue) || 1))
        : 1;
    const unit: DurationUnit =
      planForm.durationMode === "yearly"
        ? "years"
        : planForm.durationMode === "monthly"
        ? "months"
        : planForm.customUnit;

    const nextEnd = computeDurationEndPreview(anchor, val, unit);
    const daysTotal = Math.max(1, Math.ceil((nextEnd.getTime() - now.getTime()) / 86400000));
    const durationHuman = formatDurationHuman(val, unit);

    return {
      planLabel:
        planForm.durationMode === "monthly"
          ? `${tierTitle} (Monthly)`
          : planForm.durationMode === "yearly"
          ? `${tierTitle} (Yearly)`
          : `${tierTitle} (${durationHuman})`,
      statusLabel: planForm.isTrial ? "TRIAL ACCESS" : "ACTIVE (MANUAL)",
      anchorLabel: canExtendFromCurrent
        ? `Extends from current expiry (${anchor.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })})`
        : "Starts from today",
      expiryLabel: `${nextEnd.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })} (${daysTotal} ${daysTotal === 1 ? "day" : "days"} remaining)`,
      daysTotal,
    };
  }, [planModalUser, planForm]);

  const submitManagePlan = async () => {
    if (!planModalUser) return;
    const targetUserId = planModalUser.user_id || (planModalUser as any).id;
    if (!targetUserId) {
      toast({ title: "Update failed", description: "User ID is required", variant: "destructive" });
      return;
    }

    if (planForm.tier !== "free" && planForm.durationMode === "custom") {
      const parsedVal = Math.floor(Number(planForm.customValue) || 0);
      const maxVal = planForm.customUnit === "days" ? 3650 : planForm.customUnit === "months" ? 120 : 50;
      if (!Number.isFinite(parsedVal) || parsedVal < 1 || parsedVal > maxVal) {
        toast({
          title: "Invalid duration",
          description: `Enter a duration between 1 and ${maxVal} ${planForm.customUnit}.`,
          variant: "destructive",
        });
        return;
      }
    }

    setBusy(true);
    try {
      const res = await callAdmin({
        action: "managePlan",
        user_id: targetUserId,
        operation: planForm.tier === "free" ? "set" : planForm.operation,
        tier: planForm.tier,
        durationMode: planForm.tier === "free" ? "monthly" : planForm.durationMode,
        customValue: planForm.durationMode === "custom" ? Math.max(1, Math.floor(Number(planForm.customValue) || 1)) : 1,
        customUnit: planForm.customUnit,
        isTrial: planForm.tier !== "free" && planForm.durationMode !== "lifetime" ? planForm.isTrial : false,
        reason: planForm.reason.trim(),
      });

      const nextPlanSlug = res?.plan || (planForm.tier === "free" ? "free" : `${planForm.tier}_${planForm.durationMode}`);
      const nextSub = res?.subscription || {};

      window.dispatchEvent(new CustomEvent("geflow:plan-changed", { detail: { planId: nextPlanSlug } }));
      window.dispatchEvent(new CustomEvent("panel:refresh"));

      setUsers((prev) =>
        prev.map((u) =>
          u.user_id === targetUserId || (u as any).id === targetUserId
            ? {
                ...u,
                plan: nextPlanSlug,
                subscription_tier: planForm.tier,
                subscription_cycle: nextSub.cycle || planForm.durationMode,
                subscription_status: nextSub.status || (planForm.isTrial ? "trialing" : "active"),
                subscription_expiry: nextSub.expiryDate ?? null,
                is_trial: Boolean(nextSub.isTrial ?? (planForm.isTrial && planForm.tier !== "free" && planForm.durationMode !== "lifetime")),
                custom_duration_label: nextSub.customDurationLabel || null,
              }
            : u
        )
      );

      toast({
        title: planForm.operation === "extend" && planForm.tier !== "free" ? "Plan extended successfully" : "Plan updated successfully",
        description: `${planModalUser.full_name || planModalUser.email} is now on ${planPreview?.planLabel || nextPlanSlug}.`,
      });
      setPlanModalUser(null);
      load();
    } catch (e: any) {
      toast({ title: "Plan update failed", description: e?.message || "Could not update user plan.", variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  // ---------- Reset Password ----------
  const submitReset = async () => {
    if (!resetUser?.email) return;
    setBusy(true);
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(resetUser.email, {
        redirectTo: getPasswordResetRedirectUrl(),
      });
      if (error) throw error;
      toast({ title: "Reset link sent", description: `An email was sent to ${resetUser.email}.` });
      setResetUser(null);
    } catch (e: any) {
      toast({ title: "Failed to send", description: e.message, variant: "destructive" });
    } finally { setBusy(false); }
  };

  // ---------- Suspend / Activate ----------
  const submitSuspend = async () => {
    if (!suspendUser) return;
    setBusy(true);
    const next = suspendUser.status === "suspended" ? "active" : "suspended";
    try {
      await callAdmin({ action: "updateStatus", user_id: suspendUser.user_id, status: next });
      toast({ title: next === "suspended" ? "Account suspended" : "Account activated" });
      load();
    } catch {
      const ok = await updateProfile(suspendUser.user_id, { status: next });
      if (ok) {
        toast({ title: next === "suspended" ? "Account suspended" : "Account activated" });
        load();
      }
    }
    setSuspendUser(null); setBusy(false);
  };

  // ---------- Delete ----------
  const submitDelete = async () => {
    if (!deleteUser) return;
    setBusy(true);
    try {
      await callAdmin({ action: "delete", user_id: deleteUser.user_id });
      toast({ title: "User deleted", description: `${deleteUser.email ?? deleteUser.user_id} removed.` });
      setDeleteUser(null); load();
    } catch (e: any) {
      toast({ title: "Delete failed", description: e.message, variant: "destructive" });
    } finally { setBusy(false); }
  };

  return (
    <PanelLayout navItems={ADMIN_NAV} {...ADMIN_IDENTITY} isAdmin>
      <div className="flex items-start justify-between flex-wrap gap-4 mb-6">
        <div>
          <h1 className="text-3xl md:text-4xl font-bold mb-1">Users Management</h1>
          <p className="text-sm text-muted-foreground">Monitor platform identity, access levels, and account lifecycle.</p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search identity..."
              className="h-10 w-64 pl-10 pr-3 bg-card border border-border rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/30"
            />
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="cta-btn-outline h-10 px-4 rounded-xl bg-card border border-border text-sm font-bold inline-flex items-center gap-2">
                <Filter className="h-4 w-4" /> Filter
                {(planFilter !== "all" || statusFilter !== "all") && (
                  <span className="h-2 w-2 rounded-full bg-sky-500" />
                )}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72 p-3">
              <p className="text-[10px] font-bold tracking-widest text-muted-foreground mb-1.5">ACCOUNT STATUS</p>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-9 mb-3"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All status</SelectItem>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="suspended">Suspended</SelectItem>
                  <SelectItem value="pending">Pending</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-[10px] font-bold tracking-widest text-muted-foreground mb-1.5">SUBSCRIPTION PLAN</p>
              <Select value={planFilter} onValueChange={setPlanFilter}>
                <SelectTrigger className="h-9 mb-3"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All plans</SelectItem>
                  {PLANS.map((p) => <SelectItem key={p} value={p}>{PLAN_LABELS[p] || p}</SelectItem>)}
                </SelectContent>
              </Select>
              <button
                onClick={() => { setPlanFilter("all"); setStatusFilter("all"); }}
                className="w-full h-9 rounded-lg text-xs font-bold text-muted-foreground hover:bg-muted transition"
              >Clear filters</button>
            </DropdownMenuContent>
          </DropdownMenu>

          <ExportReportDialog metrics={exportMetrics} filename="geflow-users-report" />

          <button
            onClick={() => setAddOpen(true)}
            className="cta-btn h-10 px-4 rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 text-white text-sm font-bold inline-flex items-center gap-2 shadow-md shadow-sky-500/25"
          >
            <UserPlus className="h-4 w-4" /> Add New User
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <StatPill label="Total Users" value={totalUsers} icon={UsersIcon} accent="card-glow-sky" iconBg="bg-sky-500/15 text-sky-500" delayClass="stagger-1" />
        <StatPill label="Active Users" value={activeUsers} icon={UserCheck} accent="card-glow-emerald" iconBg="bg-emerald-500/15 text-emerald-500" delayClass="stagger-2" />
        <StatPill label="Premium Users" value={premiumUsers} icon={Star} accent="card-glow-violet" iconBg="bg-violet-500/15 text-violet-500" delayClass="stagger-3" />
        <StatPill label="Suspended" value={suspendedCount} icon={ShieldAlert} accent="card-glow-rose" iconBg="bg-rose-500/15 text-rose-500" delayClass="stagger-4" />
      </div>

      <div className="premium-card card-glow-sky overflow-hidden">
        {/* Mobile & Small Screen Non-Scrollable User Cards (< lg) */}
        <div className="lg:hidden divide-y divide-border" data-testid="admin-users-mobile-list">
          {loading ? (
            <div className="p-8 text-center text-muted-foreground text-xs">Loading users...</div>
          ) : filtered.length === 0 ? (
            <div className="p-10 text-center text-muted-foreground text-sm">No users match your filters.</div>
          ) : filtered.map((u) => {
            const initial = (u.full_name || u.email || "?").charAt(0).toUpperCase();
            const isSuspended = u.status === "suspended";
            const userRole = roles[u.user_id] || (u.email?.toLowerCase() === "gepardwebs@gmail.com" ? "admin" : "user");
            const planTimeline = getUserPlanTimeline(u);
            return (
              <div key={u.user_id} className="p-3.5 sm:p-4 space-y-2.5 hover:bg-muted/20 transition-colors min-w-0">
                <div className="flex items-start justify-between gap-2 min-w-0">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className={`h-9 w-9 rounded-full flex items-center justify-center font-bold shrink-0 ${colorFromName(u.full_name || u.email || "")}`}>{initial}</div>
                    <div className="min-w-0">
                      <p className="font-bold text-sm truncate">{u.full_name || "Unnamed"}</p>
                      <p className="text-xs text-muted-foreground truncate">{u.email}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => openPlanModal(u)}
                      className="h-8 px-2.5 rounded-lg bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <CalendarClock className="h-3.5 w-3.5" /> Plan
                    </button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button className="h-8 w-8 rounded-lg hover:bg-muted flex items-center justify-center"><MoreVertical className="h-4 w-4" /></button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-52">
                        <DropdownMenuItem onClick={() => setViewUser(u)}><Eye className="h-4 w-4 mr-2" /> View Profile</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => openPlanModal(u)}><CalendarClock className="h-4 w-4 mr-2 text-sky-500" /> Manage Plan & Trial</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setEditUser(u)}><Pencil className="h-4 w-4 mr-2" /> Edit Permission</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setResetUser(u)}><KeyRound className="h-4 w-4 mr-2" /> Reset Password</DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => setSuspendUser(u)}>
                          {isSuspended ? <><ShieldCheck className="h-4 w-4 mr-2" /> Activate Account</> : <><ShieldOff className="h-4 w-4 mr-2" /> Suspend Account</>}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setDeleteUser(u)} className="text-destructive focus:text-destructive">
                          <Trash2 className="h-4 w-4 mr-2" /> Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`text-[10px] font-bold tracking-wider px-2 py-0.5 rounded-full uppercase ${ROLE_STYLES[userRole] || ROLE_STYLES.user}`}>
                    {userRole}
                  </span>
                  <span className={`text-[10px] font-bold tracking-wider px-2 py-0.5 rounded-full uppercase ${PLAN_STYLES[u.plan] || PLAN_STYLES.free}`}>
                    {PLAN_LABELS[u.plan] || u.plan}
                  </span>
                  {(u.is_trial || u.subscription_status === "trialing") && (
                    <span className="text-[10px] font-bold tracking-wider px-2 py-0.5 rounded-full uppercase bg-amber-500/15 text-amber-600 dark:text-amber-400">
                      TRIAL
                    </span>
                  )}
                  {planTimeline.isExpired && u.plan === "free" && (
                    <span className="text-[10px] font-bold tracking-wider px-2 py-0.5 rounded-full uppercase bg-rose-500/15 text-rose-600 dark:text-rose-400">
                      EXPIRED
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold capitalize ml-auto">
                    <span className={`h-1.5 w-1.5 rounded-full ${STATUS_DOT[u.status] || "bg-slate-400"}`} />
                    {u.status}
                  </span>
                </div>

                <div className="text-[11px] space-y-0.5 pt-0.5">
                  <p className="text-muted-foreground font-medium truncate">{planTimeline.activeLabel}</p>
                  <p className={`font-semibold truncate ${planTimeline.isExpired ? "text-rose-500" : planTimeline.isLifetime ? "text-amber-600 dark:text-amber-400" : planTimeline.isExpiringSoon ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}`}>
                    {planTimeline.expiryLabel}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Desktop Table (>= lg) */}
        <div className="hidden lg:block w-full overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-[10px] font-bold tracking-widest text-muted-foreground border-b border-border">
                <th className="text-left px-6 py-4">USER</th>
                <th className="text-left px-4 py-4">ROLE</th>
                <th className="text-left px-4 py-4">PLAN</th>
                <th className="text-left px-4 py-4">STATUS</th>
                <th className="text-left px-4 py-4">JOINED</th>
                <th className="text-left px-4 py-4">LAST ACTIVE</th>
                <th className="text-right px-4 py-4">PRODUCTS</th>
                <th className="text-right px-6 py-4">ACTIONS</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="p-12 text-center text-muted-foreground">Loading users...</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={8} className="p-12 text-center text-muted-foreground">No users match your filters.</td></tr>
              ) : filtered.map((u) => {
                const initial = (u.full_name || u.email || "?").charAt(0).toUpperCase();
                const isSuspended = u.status === "suspended";
                const userRole = roles[u.user_id] || (u.email?.toLowerCase() === "gepardwebs@gmail.com" ? "admin" : "user");
                const planTimeline = getUserPlanTimeline(u);
                return (
                  <tr key={u.user_id} className="border-b border-border last:border-0 hover:bg-muted/30 transition-colors">
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-3">
                        <div className={`h-9 w-9 rounded-full flex items-center justify-center font-bold ${colorFromName(u.full_name || u.email || "")}`}>{initial}</div>
                        <div className="min-w-0">
                          <p className="font-bold">{u.full_name || "Unnamed"}</p>
                          <p className="text-xs text-muted-foreground truncate">{u.email}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-4">
                      <span className={`text-[10px] font-bold tracking-wider px-2.5 py-1 rounded-full uppercase ${ROLE_STYLES[userRole] || ROLE_STYLES.user}`}>
                        {userRole}
                      </span>
                    </td>
                    <td className="px-4 py-4" data-testid="user-plan-cell">
                      <div className="flex flex-col items-start gap-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className={`text-[10px] font-bold tracking-wider px-2.5 py-1 rounded-full uppercase ${PLAN_STYLES[u.plan] || PLAN_STYLES.free}`}>
                            {PLAN_LABELS[u.plan] || u.plan}
                          </span>
                          {(u.is_trial || u.subscription_status === "trialing") && (
                            <span className="text-[9px] font-extrabold tracking-wider px-2 py-0.5 rounded-full uppercase bg-amber-500/15 text-amber-600 dark:text-amber-400">
                              TRIAL
                            </span>
                          )}
                          {planTimeline.isExpired && u.plan === "free" && (
                            <span className="text-[9px] font-extrabold tracking-wider px-2 py-0.5 rounded-full uppercase bg-rose-500/15 text-rose-600 dark:text-rose-400">
                              EXPIRED
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] font-medium text-muted-foreground" data-testid="user-plan-active-period">
                          {planTimeline.activeLabel}
                        </span>
                        <span
                          className={`text-[10px] font-semibold ${
                            planTimeline.isExpired
                              ? "text-rose-500"
                              : planTimeline.isLifetime
                              ? "text-amber-600 dark:text-amber-400"
                              : planTimeline.isExpiringSoon
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-muted-foreground"
                          }`}
                          data-testid="user-plan-expiry"
                        >
                          {planTimeline.expiryLabel}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-4">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold capitalize">
                        <span className={`h-2 w-2 rounded-full ${STATUS_DOT[u.status] || "bg-slate-400"}`} />
                        {u.status}
                      </span>
                    </td>
                    <td className="px-4 py-4 text-xs text-muted-foreground">{new Date(u.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</td>
                    <td className="px-4 py-4 text-xs text-muted-foreground">{timeAgo(u.last_active)}</td>
                    <td className="px-4 py-4 text-right">
                      <div className="flex flex-col items-end">
                        <span className={`inline-flex items-center justify-center px-2.5 py-1 rounded-lg text-xs font-bold ${
                          u.listed_products > 0
                            ? "bg-primary/10 text-primary border border-primary/20"
                            : "bg-muted text-muted-foreground"
                        }`}>
                          <Package className="w-3 h-3 mr-1.5 opacity-70" />
                          {u.listed_products} {u.listed_products === 1 ? "item" : "items"}
                        </span>
                        {u.business_names ? (
                          <span className="text-[10px] text-muted-foreground truncate max-w-[140px] mt-0.5" title={u.business_names}>
                            {u.business_names}
                          </span>
                        ) : u.business_count && u.business_count > 0 ? (
                          <span className="text-[10px] text-muted-foreground mt-0.5">
                            {u.business_count} store{u.business_count === 1 ? "" : "s"}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button className="h-8 w-8 rounded-lg hover:bg-muted flex items-center justify-center ml-auto"><MoreVertical className="h-4 w-4" /></button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-56">
                          <DropdownMenuItem onClick={() => setViewUser(u)}><Eye className="h-4 w-4 mr-2" /> View Profile</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => openPlanModal(u)}><CalendarClock className="h-4 w-4 mr-2 text-sky-500" /> Manage Plan & Trial</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setEditUser(u)}><Pencil className="h-4 w-4 mr-2" /> Edit Permission</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setResetUser(u)}><KeyRound className="h-4 w-4 mr-2" /> Reset Password</DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onClick={() => setSuspendUser(u)}>
                            {isSuspended ? <><ShieldCheck className="h-4 w-4 mr-2" /> Activate Account</> : <><ShieldOff className="h-4 w-4 mr-2" /> Suspend Account</>}
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setDeleteUser(u)} className="text-destructive focus:text-destructive">
                            <Trash2 className="h-4 w-4 mr-2" /> Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add User dialog */}
      <Dialog open={addOpen} onOpenChange={(v) => { setAddOpen(v); if (!v) resetAddForm(); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add New User</DialogTitle>
            <DialogDescription>Creates an authenticated account and profile.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div><Label>Full Name</Label><Input value={addForm.full_name} onChange={(e) => setAddForm({ ...addForm, full_name: e.target.value })} placeholder="Jane Doe" /></div>
            <div><Label>Email</Label><Input type="email" value={addForm.email} onChange={(e) => setAddForm({ ...addForm, email: e.target.value })} placeholder="user@example.com" /></div>
            <div>
              <Label>Subscription Plan</Label>
              <Select value={addForm.plan} onValueChange={(v) => setAddForm({ ...addForm, plan: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{PLANS.map((p) => <SelectItem key={p} value={p}>{PLAN_LABELS[p] || p}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label>Password</Label><Input type="password" value={addForm.password} onChange={(e) => setAddForm({ ...addForm, password: e.target.value })} /></div>
              <div><Label>Confirm</Label><Input type="password" value={addForm.confirm} onChange={(e) => setAddForm({ ...addForm, confirm: e.target.value })} /></div>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button onClick={submitAdd} disabled={busy}>{busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Create User</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* View Profile */}
      <Dialog open={!!viewUser} onOpenChange={(v) => !v && setViewUser(null)}>
        <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>User Profile & Business Overview</DialogTitle></DialogHeader>
          {viewUser && (
            <div className="space-y-4">
              <div className="flex items-center gap-4">
                <div className={`h-16 w-16 rounded-full flex items-center justify-center font-bold text-2xl shrink-0 ${colorFromName(viewUser.full_name || viewUser.email || "")}`}>
                  {(viewUser.full_name || viewUser.email || "?").charAt(0).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <p className="font-bold text-lg truncate">{viewUser.full_name || "Unnamed"}</p>
                  <p className="text-sm text-muted-foreground truncate">{viewUser.email}</p>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="bg-muted/40 rounded-xl p-3">
                  <p className="text-[10px] font-bold tracking-widest text-muted-foreground">PLAN</p>
                  <p className="font-bold capitalize mt-1 text-sm">{PLAN_LABELS[viewUser.plan] || viewUser.plan}</p>
                </div>
                <div className="bg-muted/40 rounded-xl p-3"><p className="text-[10px] font-bold tracking-widest text-muted-foreground">STATUS</p><p className="font-bold capitalize mt-1 text-sm">{viewUser.status}</p></div>
                <div className="bg-muted/40 rounded-xl p-3"><p className="text-[10px] font-bold tracking-widest text-muted-foreground">INVENTORY</p><p className="font-bold mt-1 text-sm text-primary">{viewUser.listed_products} items</p></div>
                <div className="bg-muted/40 rounded-xl p-3"><p className="text-[10px] font-bold tracking-widest text-muted-foreground">STORES</p><p className="font-bold mt-1 text-sm">{viewUser.business_count ?? (viewUser.businesses?.length || 0)}</p></div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl bg-sky-500/5 border border-sky-500/20 text-xs">
                <div className="space-y-0.5 min-w-0">
                  <p className="font-bold text-foreground flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-sky-500 shrink-0" />
                    <span>{getUserPlanTimeline(viewUser).expiryLabel}</span>
                  </p>
                  <p className="text-[11px] text-muted-foreground truncate">
                    {getUserPlanTimeline(viewUser).activeLabel}
                  </p>
                  {viewUser.subscription_payment_method && (
                    <p className="text-[11px] text-muted-foreground truncate">{viewUser.subscription_payment_method}</p>
                  )}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const target = viewUser;
                    setViewUser(null);
                    openPlanModal(target);
                  }}
                  className="h-8 text-xs font-bold shrink-0"
                >
                  <CalendarClock className="h-3.5 w-3.5 mr-1.5 text-sky-500" />
                  Manage Plan & Trial
                </Button>
              </div>

              {/* Registered Businesses */}
              <div className="border border-border/80 rounded-2xl p-4 bg-card">
                <div className="flex items-center justify-between mb-2.5">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Registered Businesses ({viewUser.businesses?.length || viewUser.business_count || 0})
                  </h4>
                </div>
                {viewUser.businesses && viewUser.businesses.length > 0 ? (
                  <div className="space-y-2">
                    {viewUser.businesses.map((b) => (
                      <div key={b.id} className="flex items-center justify-between p-2.5 rounded-xl bg-muted/30 border border-border/50 text-xs">
                        <div>
                          <p className="font-bold text-foreground">{b.name}</p>
                          <p className="text-[11px] text-muted-foreground">Currency: {b.currency} • Status: <span className="capitalize">{b.status}</span></p>
                        </div>
                        <span className="px-2 py-1 rounded-md bg-primary/10 text-primary font-bold text-[11px]">
                          {b.products_count ?? 0} products
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground italic">No businesses registered by this user yet.</p>
                )}
              </div>

              {/* Listed Products Sample */}
              <div className="border border-border/80 rounded-2xl p-4 bg-card">
                <div className="flex items-center justify-between mb-2.5">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Listed Products ({viewUser.listed_products})
                  </h4>
                </div>
                {viewUser.products_sample && viewUser.products_sample.length > 0 ? (
                  <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1 divide-y divide-border/40">
                    {viewUser.products_sample.map((p) => (
                      <div key={p.id} className="pt-1.5 first:pt-0 flex items-center justify-between text-xs">
                        <div className="min-w-0 pr-2">
                          <p className="font-medium text-foreground truncate">{p.name}</p>
                          {p.sku && <p className="text-[10px] text-muted-foreground">SKU: {p.sku}</p>}
                        </div>
                        <div className="text-right shrink-0">
                          <span className="font-bold text-foreground">${Number(p.price || 0).toFixed(2)}</span>
                          <span className="text-[10px] text-muted-foreground block">{p.stock} in stock</span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground italic">No listed products found.</p>
                )}
              </div>

              <div className="text-[11px] text-muted-foreground pt-1">
                Joined: {new Date(viewUser.created_at).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })} • Last active: {timeAgo(viewUser.last_active)}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit User & Permissions */}
      <Dialog open={!!editUser} onOpenChange={(v) => !v && setEditUser(null)}>
        <DialogContent className="w-[95vw] sm:max-w-md max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit User & Permissions</DialogTitle>
            <DialogDescription>Modify user name, role, subscription plan tier, and account status.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div>
              <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Full Name</Label>
              <Input
                value={editForm.full_name}
                onChange={(e) => setEditForm({ ...editForm, full_name: e.target.value })}
                placeholder="User Full Name"
                className="mt-1"
              />
            </div>
            <div>
              <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Email (Login Identity)</Label>
              <Input
                value={editUser?.email || ""}
                disabled
                className="mt-1 bg-muted/50 cursor-not-allowed"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">System Role</Label>
                <Select value={editForm.role} onValueChange={(v) => setEditForm({ ...editForm, role: v })}>
                  <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="user">User</SelectItem>
                    <SelectItem value="admin">System Admin</SelectItem>
                    <SelectItem value="manager">Manager</SelectItem>
                    <SelectItem value="cashier">Cashier</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Account Status</Label>
                <Select value={editForm.status} onValueChange={(v) => setEditForm({ ...editForm, status: v })}>
                  <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="suspended">Suspended</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div>
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Subscription Plan Tier</Label>
                {editUser && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = editUser;
                      setEditUser(null);
                      openPlanModal(target);
                    }}
                    className="text-[11px] font-bold text-sky-600 dark:text-sky-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    Custom Trial / Extend <ArrowRight className="h-3 w-3" />
                  </button>
                )}
              </div>
              <Select value={editForm.plan} onValueChange={(v) => setEditForm({ ...editForm, plan: v })}>
                <SelectTrigger className="mt-1"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PLANS.map((p) => (
                    <SelectItem key={p} value={p}>
                      {PLAN_LABELS[p] || `${p.toUpperCase()} Plan`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] text-muted-foreground mt-1">
                Pages and features are dynamically enabled or locked according to the selected plan tier.
              </p>
            </div>
          </div>
          <DialogFooter className="flex-col-reverse sm:flex-row gap-2">
            <Button variant="outline" onClick={() => setEditUser(null)}>Cancel</Button>
            <Button onClick={submitEdit} disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Manage User Plan, Trial Access & Manual Extension Dialog */}
      <Dialog open={!!planModalUser} onOpenChange={(v) => !v && setPlanModalUser(null)}>
        <DialogContent className="w-[95vw] sm:max-w-lg max-h-[90vh] overflow-y-auto p-4 sm:p-6" data-testid="manage-plan-dialog">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-lg">
              <CalendarClock className="h-5 w-5 text-sky-500 shrink-0" />
              <span>Manage User Plan & Trial Access</span>
            </DialogTitle>
            <DialogDescription>
              Upgrade, downgrade, grant custom trial access (days, months, or years), or manually extend{" "}
              <strong className="text-foreground">{planModalUser?.full_name || planModalUser?.email}</strong>.
            </DialogDescription>
          </DialogHeader>

          {planModalUser && (
            <div className="space-y-4 py-1">
              {/* Current Plan Summary */}
              <div className="p-3 rounded-xl bg-muted/40 border border-border/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Current Subscription</p>
                  <p className="font-bold text-foreground mt-0.5">
                    {PLAN_LABELS[planModalUser.plan] || planModalUser.plan}
                    {(planModalUser.is_trial || planModalUser.subscription_status === "trialing") && " • Trial"}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">Current Expiry</p>
                  <p className="font-semibold text-foreground mt-0.5">
                    {getUserExpirySummary(planModalUser)?.label || "No active expiry"}
                  </p>
                </div>
              </div>

              {/* Operation Mode */}
              <div>
                <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Action Type</Label>
                <div className="grid grid-cols-2 gap-2 mt-1.5">
                  <button
                    type="button"
                    onClick={() => setPlanForm((prev) => ({ ...prev, operation: "set" }))}
                    className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                      planForm.operation === "set"
                        ? "border-sky-500 bg-sky-500/10 text-foreground"
                        : "border-border bg-card text-muted-foreground hover:bg-muted/40"
                    }`}
                  >
                    <p className="text-xs font-bold">Assign / Change Plan</p>
                    <p className="text-[10px] opacity-80 mt-0.5">Upgrade, downgrade, or start custom trial</p>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPlanForm((prev) => ({
                        ...prev,
                        operation: "extend",
                        tier: prev.tier === "free" ? "standard" : prev.tier,
                        durationMode: prev.durationMode === "lifetime" ? "monthly" : prev.durationMode,
                      }))
                    }
                    className={`p-2.5 rounded-xl border text-left transition cursor-pointer ${
                      planForm.operation === "extend"
                        ? "border-emerald-500 bg-emerald-500/10 text-foreground"
                        : "border-border bg-card text-muted-foreground hover:bg-muted/40"
                    }`}
                  >
                    <p className="text-xs font-bold">Extend Current Plan</p>
                    <p className="text-[10px] opacity-80 mt-0.5">Add time onto existing expiry date</p>
                  </button>
                </div>
              </div>

              {/* Plan Feature Tier */}
              <div>
                <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Plan Features Tier</Label>
                <div className="grid grid-cols-3 gap-2 mt-1.5">
                  {(["free", "standard", "premium"] as const).map((tierKey) => {
                    const disabled = tierKey === "free" && planForm.operation === "extend";
                    const selected = planForm.tier === tierKey;
                    return (
                      <button
                        key={tierKey}
                        type="button"
                        disabled={disabled}
                        onClick={() =>
                          setPlanForm((prev) => ({
                            ...prev,
                            tier: tierKey,
                            isTrial: tierKey === "free" ? false : prev.isTrial,
                          }))
                        }
                        className={`p-2.5 rounded-xl border text-center transition cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                          selected
                            ? "border-sky-500 bg-sky-500/10 text-foreground shadow-sm"
                            : "border-border bg-card text-muted-foreground hover:bg-muted/40"
                        }`}
                      >
                        <p className="text-xs font-bold capitalize">{tierKey}</p>
                        <p className="text-[10px] opacity-75 mt-0.5">
                          {tierKey === "free" ? "Base Tier" : tierKey === "standard" ? "Standard Tools" : "Full AI & Unlimited"}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Duration / Cycle Mode */}
              {planForm.tier !== "free" && (
                <>
                  <div>
                    <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      Duration Schedule
                    </Label>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-1.5">
                      {[
                        { key: "custom", label: "Custom" },
                        { key: "monthly", label: "Monthly" },
                        { key: "yearly", label: "Yearly" },
                        ...(planForm.operation === "set" ? [{ key: "lifetime", label: "Lifetime" }] : []),
                      ].map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() =>
                            setPlanForm((prev) => ({
                              ...prev,
                              durationMode: opt.key as any,
                              isTrial: opt.key === "lifetime" ? false : prev.isTrial,
                            }))
                          }
                          className={`h-9 px-2.5 rounded-xl border text-xs font-bold transition cursor-pointer ${
                            planForm.durationMode === opt.key
                              ? "border-sky-500 bg-sky-500 text-white"
                              : "border-border bg-card text-foreground hover:bg-muted/40"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Custom Days / Months / Years Inputs + Quick Presets */}
                  {planForm.durationMode === "custom" && (
                    <div className="p-3 rounded-xl border border-border/80 bg-muted/20 space-y-3">
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          { label: "7 Days", value: "7", unit: "days" as DurationUnit },
                          { label: "14 Days", value: "14", unit: "days" as DurationUnit },
                          { label: "30 Days", value: "30", unit: "days" as DurationUnit },
                          { label: "1 Month", value: "1", unit: "months" as DurationUnit },
                          { label: "3 Months", value: "3", unit: "months" as DurationUnit },
                          { label: "6 Months", value: "6", unit: "months" as DurationUnit },
                          { label: "1 Year", value: "1", unit: "years" as DurationUnit },
                        ].map((preset) => (
                          <button
                            key={preset.label}
                            type="button"
                            onClick={() =>
                              setPlanForm((prev) => ({
                                ...prev,
                                customValue: preset.value,
                                customUnit: preset.unit,
                              }))
                            }
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                              planForm.customValue === preset.value && planForm.customUnit === preset.unit
                                ? "border-sky-500 bg-sky-500/15 text-sky-600 dark:text-sky-400"
                                : "border-border bg-card text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <Label htmlFor="custom-duration-value" className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                            Duration Amount
                          </Label>
                          <Input
                            id="custom-duration-value"
                            type="number"
                            min={1}
                            max={planForm.customUnit === "days" ? 3650 : planForm.customUnit === "months" ? 120 : 50}
                            value={planForm.customValue}
                            onChange={(e) => setPlanForm((prev) => ({ ...prev, customValue: e.target.value }))}
                            className="mt-1 h-9"
                          />
                        </div>
                        <div>
                          <Label htmlFor="custom-duration-unit" className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                            Duration Unit
                          </Label>
                          <Select
                            value={planForm.customUnit}
                            onValueChange={(v) => setPlanForm((prev) => ({ ...prev, customUnit: v as DurationUnit }))}
                          >
                            <SelectTrigger id="custom-duration-unit" className="mt-1 h-9">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="days">Days</SelectItem>
                              <SelectItem value="months">Months</SelectItem>
                              <SelectItem value="years">Years</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Access Type: Trial Access vs Manual Paid Plan */}
                  {planForm.durationMode !== "lifetime" && (
                    <div>
                      <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        Access Designation
                      </Label>
                      <div className="grid grid-cols-2 gap-2 mt-1.5">
                        <button
                          type="button"
                          onClick={() => setPlanForm((prev) => ({ ...prev, isTrial: true }))}
                          className={`p-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                            planForm.isTrial
                              ? "border-amber-500 bg-amber-500/15 text-amber-600 dark:text-amber-400"
                              : "border-border bg-card text-muted-foreground"
                          }`}
                        >
                          <Sparkles className="h-3.5 w-3.5" /> Trial Access
                        </button>
                        <button
                          type="button"
                          onClick={() => setPlanForm((prev) => ({ ...prev, isTrial: false }))}
                          className={`p-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
                            !planForm.isTrial
                              ? "border-emerald-500 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                              : "border-border bg-card text-muted-foreground"
                          }`}
                        >
                          <ShieldCheck className="h-3.5 w-3.5" /> Manual Paid Access
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* Optional Admin Note */}
              <div>
                <Label htmlFor="manual-plan-reason" className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Admin Note / Manual Payment Ref (Optional)
                </Label>
                <Input
                  id="manual-plan-reason"
                  value={planForm.reason}
                  onChange={(e) => setPlanForm((prev) => ({ ...prev, reason: e.target.value }))}
                  placeholder={
                    planForm.operation === "extend"
                      ? "e.g., Manual payment received — extended 1 month"
                      : planForm.isTrial
                      ? "e.g., 14-day onboarding trial access"
                      : "e.g., Manual bank transfer upgrade"
                  }
                  className="mt-1 h-9 text-xs"
                />
              </div>

              {/* Live Preview Box */}
              {planPreview && (
                <div className="p-3.5 rounded-xl bg-sky-500/10 border border-sky-500/25 space-y-1.5 text-xs" data-testid="manage-plan-preview">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-foreground">{planPreview.planLabel}</span>
                    <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-sky-500/20 text-sky-600 dark:text-sky-300">
                      {planPreview.statusLabel}
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground">{planPreview.anchorLabel}</p>
                  <p className="text-[11px] font-semibold text-foreground">{planPreview.expiryLabel}</p>
                </div>
              )}
            </div>
          )}

          <DialogFooter className="flex-col-reverse sm:flex-row gap-2 pt-2">
            <Button variant="outline" onClick={() => setPlanModalUser(null)}>Cancel</Button>
            <Button onClick={submitManagePlan} disabled={busy} className="bg-gradient-to-r from-sky-500 to-blue-600 text-white border-0">
              {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {planForm.operation === "extend" && planForm.tier !== "free" ? "Extend Plan Now" : "Apply Plan Change"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reset Password confirm */}
      <AlertDialog open={!!resetUser} onOpenChange={(v) => !v && setResetUser(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Send password reset link?</AlertDialogTitle>
            <AlertDialogDescription>
              An email will be sent to <strong>{resetUser?.email}</strong> with a secure link to set a new password. After resetting they will be redirected to the login page.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={submitReset} disabled={busy}>Send Link</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Suspend / Activate confirm */}
      <AlertDialog open={!!suspendUser} onOpenChange={(v) => !v && setSuspendUser(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{suspendUser?.status === "suspended" ? "Activate this account?" : "Suspend this account?"}</AlertDialogTitle>
            <AlertDialogDescription>
              {suspendUser?.status === "suspended"
                ? `${suspendUser?.email} will regain access immediately.`
                : `${suspendUser?.email} will lose access until reactivated.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={submitSuspend} disabled={busy}>Confirm</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete confirm */}
      <AlertDialog open={!!deleteUser} onOpenChange={(v) => !v && setDeleteUser(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this user?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes <strong>{deleteUser?.email}</strong>, their profile, role and authentication record. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={submitDelete} disabled={busy} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PanelLayout>
  );
};

export default AdminUsers;

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Inbox,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import AdminGuard from "@/components/AdminGuard";
import PanelLayout from "@/components/PanelLayout";
import { ADMIN_IDENTITY, ADMIN_NAV } from "@/lib/panelNav";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import {
  ConfirmReasonDialog,
  PanelEmptyState,
  PanelErrorState,
  ReferralPageHeader,
  StatusTag,
} from "@/components/referrals/ReferralUi";
import { formatBps, formatCents, formatDateOnly, formatDateTime, referralFetch } from "@/lib/referralApi";

function getInitials(name?: string | null, email?: string | null): string {
  const source = (name || email || "U").trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

function TableSkeleton({ rows = 5, cols = 6 }: { rows?: number; cols?: number }) {
  const gridClass = cols === 8 ? "grid-cols-8" : "grid-cols-6";
  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden shadow-sm">
      <div className="p-4 space-y-3">
        {Array.from({ length: rows }).map((_, r) => (
          <div key={r} className={`grid gap-3 ${gridClass}`}>
            {Array.from({ length: cols }).map((__, c) => (
              <div key={c} className="h-5 rounded bg-muted animate-pulse" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function PaginationBar({
  page,
  totalPages,
  total,
  pageSize,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  total: number;
  pageSize: number;
  onPageChange: (next: number) => void;
}) {
  if (total === 0) return null;
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 border-t border-border text-xs text-muted-foreground">
      <span className="font-mono">
        Showing {start}–{end} of {total} record(s)
      </span>
      <div className="flex items-center gap-1.5">
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-xs gap-1"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft className="h-3.5 w-3.5" /> Prev
        </Button>
        <span className="font-mono px-2">
          Page {page} / {totalPages}
        </span>
        <Button
          size="sm"
          variant="outline"
          className="h-7 px-2 text-xs gap-1"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Next <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}

export const AdminApplicationsAndUsersPage: React.FC = () => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const urlTab = searchParams.get("tab") || "applications";
  const initialTab = ["applications", "approved", "suspended"].includes(urlTab) ? urlTab : "applications";
  const initialAppStatus = searchParams.get("status") || "pending";
  const initialAppId = searchParams.get("appId");

  const [activeTab, setActiveTab] = useState<string>(initialTab);
  const [permissions, setPermissions] = useState<string[]>([]);

  // Shared KPI summary
  const [appSummary, setAppSummary] = useState<{
    total: number;
    pending: number;
    approved: number;
    rejected: number;
    suspended: number;
  }>({ total: 0, pending: 0, approved: 0, rejected: 0, suspended: 0 });
  const [userSummary, setUserSummary] = useState<{
    totalAccounts: number;
    approvedCount: number;
    suspendedCount: number;
    ineligibleCount: number;
    suspendedOrIneligibleCount: number;
  }>({
    totalAccounts: 0,
    approvedCount: 0,
    suspendedCount: 0,
    ineligibleCount: 0,
    suspendedOrIneligibleCount: 0,
  });

  // Tab A: Applications state (server-side filtered + paginated)
  const [apps, setApps] = useState<any[]>([]);
  const [appsTotal, setAppsTotal] = useState(0);
  const [appsPage, setAppsPage] = useState(1);
  const [appsTotalPages, setAppsTotalPages] = useState(1);
  const [appsLoading, setAppsLoading] = useState(true);
  const [appsError, setAppsError] = useState<string | null>(null);
  const [appSearch, setAppSearch] = useState("");
  const [appStatus, setAppStatus] = useState(initialAppStatus);
  const [appPlan, setAppPlan] = useState("all");
  const [appDateFrom, setAppDateFrom] = useState("");
  const [appDateTo, setAppDateTo] = useState("");

  // Tab B: Approved Users state (server-side filtered + paginated)
  const [approvedUsers, setApprovedUsers] = useState<any[]>([]);
  const [approvedTotal, setApprovedTotal] = useState(0);
  const [approvedPage, setApprovedPage] = useState(1);
  const [approvedTotalPages, setApprovedTotalPages] = useState(1);
  const [approvedLoading, setApprovedLoading] = useState(true);
  const [approvedError, setApprovedError] = useState<string | null>(null);
  const [approvedSearch, setApprovedSearch] = useState("");
  const [approvedPlan, setApprovedPlan] = useState("all");
  const [approvedLevel, setApprovedLevel] = useState("all");
  const [approvedStatus, setApprovedStatus] = useState("active");
  const [approvedDateFrom, setApprovedDateFrom] = useState("");
  const [approvedDateTo, setApprovedDateTo] = useState("");

  // Tab C: Suspended Users state (server-side filtered + paginated)
  const [suspendedUsers, setSuspendedUsers] = useState<any[]>([]);
  const [suspendedTotal, setSuspendedTotal] = useState(0);
  const [suspendedPage, setSuspendedPage] = useState(1);
  const [suspendedTotalPages, setSuspendedTotalPages] = useState(1);
  const [suspendedLoading, setSuspendedLoading] = useState(true);
  const [suspendedError, setSuspendedError] = useState<string | null>(null);
  const [suspendedSearch, setSuspendedSearch] = useState("");
  const [suspendedPlan, setSuspendedPlan] = useState("all");
  const [suspendedReasonFilter, setSuspendedReasonFilter] = useState("");
  const [suspendedDateFrom, setSuspendedDateFrom] = useState("");
  const [suspendedDateTo, setSuspendedDateTo] = useState("");

  const PAGE_SIZE = 15;

  // Drawers & Modals
  const [appDrawerOpen, setAppDrawerOpen] = useState(false);
  const [appDrawerLoading, setAppDrawerLoading] = useState(false);
  const [appDrawerError, setAppDrawerError] = useState<string | null>(null);
  const [appDrawerData, setAppDrawerData] = useState<any>(null);

  const [approveModalApp, setApproveModalApp] = useState<any>(null);
  const [approveSubCheck, setApproveSubCheck] = useState<any>(null);
  const [approveModalLoading, setApproveModalLoading] = useState(false);
  const [approveNote, setApproveNote] = useState("");

  const [rejectModalApp, setRejectModalApp] = useState<any>(null);

  const [userDrawerOpen, setUserDrawerOpen] = useState(false);
  const [userDrawerLoading, setUserDrawerLoading] = useState(false);
  const [userDrawerError, setUserDrawerError] = useState<string | null>(null);
  const [userDrawerData, setUserDrawerData] = useState<any>(null);

  const [suspendTarget, setSuspendTarget] = useState<any>(null);
  const [reactivateTarget, setReactivateTarget] = useState<any>(null);
  const [reactivateCheckData, setReactivateCheckData] = useState<any>(null);
  const [reactivateCheckLoading, setReactivateCheckLoading] = useState(false);

  const [overrideTarget, setOverrideTarget] = useState<any>(null);
  const [overrideLevel, setOverrideLevel] = useState("3");
  const [overridePolicy, setOverridePolicy] = useState<"minimum_floor" | "locked">("minimum_floor");
  const [overrideReason, setOverrideReason] = useState("");
  const [restoreAutoTarget, setRestoreAutoTarget] = useState<any>(null);

  const [busy, setBusy] = useState(false);

  const hasPerm = useCallback(
    (perm: string) => permissions.length === 0 || permissions.includes(perm),
    [permissions]
  );

  const fetchApplications = useCallback(
    async (page = appsPage) => {
      setAppsLoading(true);
      setAppsError(null);
      try {
        const params = new URLSearchParams();
        if (appSearch.trim()) params.set("search", appSearch.trim());
        if (appStatus !== "all") params.set("status", appStatus);
        if (appPlan !== "all") params.set("plan", appPlan);
        if (appDateFrom) params.set("dateFrom", appDateFrom);
        if (appDateTo) params.set("dateTo", appDateTo);
        params.set("page", String(page));
        params.set("pageSize", String(PAGE_SIZE));
        params.set("sortBy", "createdAt");
        params.set("sortDir", "desc");

        const res = await referralFetch(`/api/admin/referrals/applications?${params.toString()}`);
        setApps(res.applications || []);
        setAppsTotal(res.total ?? (res.applications || []).length);
        setAppsPage(res.page || 1);
        setAppsTotalPages(res.totalPages || 1);
        if (res.summary) setAppSummary(res.summary);
        if (Array.isArray(res.permissions)) setPermissions(res.permissions);
      } catch (e: any) {
        setAppsError(e?.message || "Failed to load referral applications.");
      } finally {
        setAppsLoading(false);
      }
    },
    [appDateFrom, appDateTo, appPlan, appSearch, appStatus, appsPage]
  );

  const fetchApprovedUsers = useCallback(
    async (page = approvedPage) => {
      setApprovedLoading(true);
      setApprovedError(null);
      try {
        const params = new URLSearchParams();
        params.set("tab", approvedStatus === "all" ? "all" : "approved");
        if (approvedStatus !== "all" && approvedStatus !== "active") {
          params.set("status", approvedStatus);
        }
        if (approvedSearch.trim()) params.set("search", approvedSearch.trim());
        if (approvedPlan !== "all") params.set("plan", approvedPlan);
        if (approvedLevel !== "all") params.set("level", approvedLevel);
        if (approvedDateFrom) params.set("dateFrom", approvedDateFrom);
        if (approvedDateTo) params.set("dateTo", approvedDateTo);
        params.set("page", String(page));
        params.set("pageSize", String(PAGE_SIZE));
        params.set("sortBy", "approvedAt");
        params.set("sortDir", "desc");

        const res = await referralFetch(`/api/admin/referrals/users?${params.toString()}`);
        setApprovedUsers(res.users || []);
        setApprovedTotal(res.total ?? (res.users || []).length);
        setApprovedPage(res.page || 1);
        setApprovedTotalPages(res.totalPages || 1);
        if (res.summary) setUserSummary(res.summary);
        if (Array.isArray(res.permissions)) setPermissions(res.permissions);
      } catch (e: any) {
        setApprovedError(e?.message || "Failed to load approved referral users.");
      } finally {
        setApprovedLoading(false);
      }
    },
    [approvedDateFrom, approvedDateTo, approvedLevel, approvedPage, approvedPlan, approvedSearch, approvedStatus]
  );

  const fetchSuspendedUsers = useCallback(
    async (page = suspendedPage) => {
      setSuspendedLoading(true);
      setSuspendedError(null);
      try {
        const params = new URLSearchParams();
        params.set("tab", "suspended");
        if (suspendedSearch.trim()) params.set("search", suspendedSearch.trim());
        if (suspendedPlan !== "all") params.set("plan", suspendedPlan);
        if (suspendedReasonFilter.trim()) params.set("suspensionReason", suspendedReasonFilter.trim());
        if (suspendedDateFrom) params.set("dateFrom", suspendedDateFrom);
        if (suspendedDateTo) params.set("dateTo", suspendedDateTo);
        params.set("page", String(page));
        params.set("pageSize", String(PAGE_SIZE));
        params.set("sortBy", "suspendedAt");
        params.set("sortDir", "desc");

        const res = await referralFetch(`/api/admin/referrals/users?${params.toString()}`);
        setSuspendedUsers(res.users || []);
        setSuspendedTotal(res.total ?? (res.users || []).length);
        setSuspendedPage(res.page || 1);
        setSuspendedTotalPages(res.totalPages || 1);
        if (res.summary) setUserSummary(res.summary);
        if (Array.isArray(res.permissions)) setPermissions(res.permissions);
      } catch (e: any) {
        setSuspendedError(e?.message || "Failed to load suspended referral users.");
      } finally {
        setSuspendedLoading(false);
      }
    },
    [
      suspendedDateFrom,
      suspendedDateTo,
      suspendedPage,
      suspendedPlan,
      suspendedReasonFilter,
      suspendedSearch,
    ]
  );

  const refreshAllTabs = useCallback(async () => {
    await Promise.all([
      fetchApplications(appsPage),
      fetchApprovedUsers(approvedPage),
      fetchSuspendedUsers(suspendedPage),
    ]);
  }, [approvedPage, appsPage, fetchApplications, fetchApprovedUsers, fetchSuspendedUsers, suspendedPage]);

  useEffect(() => {
    fetchApplications(appsPage);
  }, [fetchApplications, appsPage]);

  useEffect(() => {
    fetchApprovedUsers(approvedPage);
  }, [fetchApprovedUsers, approvedPage]);

  useEffect(() => {
    fetchSuspendedUsers(suspendedPage);
  }, [fetchSuspendedUsers, suspendedPage]);

  const openApplicationDrawer = useCallback(async (appId: string) => {
    setAppDrawerOpen(true);
    setAppDrawerLoading(true);
    setAppDrawerError(null);
    setAppDrawerData(null);
    try {
      const res = await referralFetch(`/api/admin/referrals/applications/${encodeURIComponent(appId)}`);
      setAppDrawerData(res);
    } catch (e: any) {
      setAppDrawerError(e?.message || "Failed to verify application details.");
    } finally {
      setAppDrawerLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialAppId) {
      openApplicationDrawer(initialAppId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const openUserDrawer = async (userId: string) => {
    setUserDrawerOpen(true);
    setUserDrawerLoading(true);
    setUserDrawerError(null);
    setUserDrawerData(null);
    try {
      const res = await referralFetch(`/api/admin/referrals/users/${encodeURIComponent(userId)}`);
      setUserDrawerData(res);
    } catch (e: any) {
      setUserDrawerError(e?.message || "Failed to load user referral profile.");
    } finally {
      setUserDrawerLoading(false);
    }
  };

  const openApproveConfirmation = async (app: any) => {
    setApproveModalApp(app);
    setApproveNote("");
    setApproveSubCheck(null);
    setApproveModalLoading(true);
    try {
      const res = await referralFetch(`/api/admin/referrals/applications/${encodeURIComponent(app.id)}`);
      setApproveSubCheck(res.subscription);
    } catch (e: any) {
      toast({
        title: "Subscription verification failed",
        description: e?.message || "Could not verify current subscription eligibility.",
        variant: "destructive",
      });
    } finally {
      setApproveModalLoading(false);
    }
  };

  const handleConfirmApprove = async () => {
    if (!approveModalApp || busy) return;
    setBusy(true);
    try {
      const res = await referralFetch(
        `/api/admin/referrals/applications/${encodeURIComponent(approveModalApp.id)}/review`,
        {
          method: "POST",
          body: JSON.stringify({
            action: "approve",
            reason: approveNote.trim() || "Approved after subscription eligibility verification",
          }),
        }
      );
      toast({
        title: res.alreadyApproved ? "Application already approved" : "Application approved",
        description: `Referral code ${res.account?.activeCode || "assigned"} is active for ${
          approveModalApp.email
        }.`,
      });
      setApproveModalApp(null);
      setAppDrawerOpen(false);
      await refreshAllTabs();
    } catch (e: any) {
      toast({
        title: "Approval blocked",
        description: e?.message || "Eligibility verification or status rule prevented approval.",
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReject = async (reason: string) => {
    if (!rejectModalApp || busy) return;
    setBusy(true);
    try {
      await referralFetch(
        `/api/admin/referrals/applications/${encodeURIComponent(rejectModalApp.id)}/review`,
        {
          method: "POST",
          body: JSON.stringify({ action: "reject", reason }),
        }
      );
      toast({
        title: "Application rejected",
        description: `Rejection recorded for ${rejectModalApp.email}.`,
      });
      setRejectModalApp(null);
      setAppDrawerOpen(false);
      await refreshAllTabs();
    } catch (e: any) {
      toast({
        title: "Rejection failed",
        description: e?.message || "Could not reject application.",
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmSuspend = async (reason: string) => {
    if (!suspendTarget || busy) return;
    setBusy(true);
    try {
      await referralFetch(`/api/admin/referrals/users/${encodeURIComponent(suspendTarget.userId)}/status`, {
        method: "POST",
        body: JSON.stringify({ action: "suspend", reason }),
      });
      toast({
        title: "Referral account suspended",
        description: "Referral links and new commissions are paused while historical ledger records remain preserved.",
      });
      setSuspendTarget(null);
      if (userDrawerOpen && userDrawerData?.account?.userId === suspendTarget.userId) {
        openUserDrawer(suspendTarget.userId);
      }
      await refreshAllTabs();
    } catch (e: any) {
      toast({
        title: "Suspension failed",
        description: e?.message,
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  const openReactivateModal = async (user: any) => {
    setReactivateTarget(user);
    setReactivateCheckData(null);
    setReactivateCheckLoading(true);
    try {
      const res = await referralFetch(`/api/admin/referrals/users/${encodeURIComponent(user.userId)}`);
      setReactivateCheckData(res);
    } catch (e: any) {
      toast({
        title: "Eligibility check failed",
        description: e?.message,
        variant: "destructive",
      });
    } finally {
      setReactivateCheckLoading(false);
    }
  };

  const handleConfirmReactivate = async (reason: string) => {
    if (!reactivateTarget || busy) return;
    setBusy(true);
    try {
      await referralFetch(
        `/api/admin/referrals/users/${encodeURIComponent(reactivateTarget.userId)}/status`,
        {
          method: "POST",
          body: JSON.stringify({ action: "restore", reason }),
        }
      );
      toast({
        title: "Referral account reactivated",
        description: `Partner ${reactivateTarget.email} restored to active status.`,
      });
      setReactivateTarget(null);
      if (userDrawerOpen && userDrawerData?.account?.userId === reactivateTarget.userId) {
        openUserDrawer(reactivateTarget.userId);
      }
      await refreshAllTabs();
    } catch (e: any) {
      toast({
        title: "Reactivation blocked",
        description: e?.message || "Subscription or risk verification prevented reactivation.",
        variant: "destructive",
      });
    } finally {
      setBusy(false);
    }
  };

  const handleApplyOverride = async () => {
    if (!overrideTarget || !overrideReason.trim() || busy) return;
    setBusy(true);
    try {
      await referralFetch(`/api/admin/referrals/levels/${encodeURIComponent(overrideTarget.userId)}/override`, {
        method: "POST",
        body: JSON.stringify({
          level: Number(overrideLevel),
          policy: overridePolicy,
          reason: overrideReason.trim(),
        }),
      });
      toast({ title: "Commission level override saved" });
      setOverrideTarget(null);
      setOverrideReason("");
      if (userDrawerOpen && userDrawerData?.account?.userId === overrideTarget.userId) {
        openUserDrawer(overrideTarget.userId);
      }
      await refreshAllTabs();
    } catch (e: any) {
      toast({ title: "Level override failed", description: e?.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreAutoLevel = async (reason: string) => {
    if (!restoreAutoTarget || busy) return;
    setBusy(true);
    try {
      await referralFetch(`/api/admin/referrals/levels/${encodeURIComponent(restoreAutoTarget.userId)}/restore`, {
        method: "POST",
        body: JSON.stringify({ reason }),
      });
      toast({ title: "Automatic level progression restored" });
      setRestoreAutoTarget(null);
      if (userDrawerOpen && userDrawerData?.account?.userId === restoreAutoTarget.userId) {
        openUserDrawer(restoreAutoTarget.userId);
      }
      await refreshAllTabs();
    } catch (e: any) {
      toast({ title: "Restore failed", description: e?.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const handleTabChange = (val: string) => {
    setActiveTab(val);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set("tab", val);
    nextParams.delete("appId");
    setSearchParams(nextParams, { replace: true });
  };

  // Chronological timeline for User Detail Drawer
  const userTimeline = useMemo(() => {
    if (!userDrawerData) return [];
    const items: { id: string; title: string; detail: string; timestamp: string; status?: string }[] = [];

    (userDrawerData.applications || []).forEach((app: any) => {
      items.push({
        id: `tl_app_sub_${app.id}`,
        title: "Application Submitted",
        detail: `App ${app.id} on ${app.subscriptionPlan} plan`,
        timestamp: app.createdAt,
        status: "submitted",
      });
      if (app.reviewedAt) {
        items.push({
          id: `tl_app_rev_${app.id}`,
          title: `Application ${app.status}`,
          detail: app.rejectionReason || `Reviewed by ${app.reviewedByEmail || app.reviewedBy || "admin"}`,
          timestamp: app.reviewedAt,
          status: app.status,
        });
      }
    });

    (userDrawerData.codes || []).forEach((c: any) => {
      items.push({
        id: `tl_code_${c.id}`,
        title: `Referral Code Generated (${c.code})`,
        detail: c.isCustom ? "Custom referral code" : "Auto-generated code",
        timestamp: c.createdAt,
        status: c.status,
      });
    });

    (userDrawerData.account?.levelHistory || []).forEach((lh: any) => {
      items.push({
        id: `tl_lvl_${lh.id}`,
        title: `Level Changed (L${lh.previousLevel} → L${lh.newLevel})`,
        detail: `${lh.source}: ${lh.reason}`,
        timestamp: lh.timestamp,
      });
    });

    (userDrawerData.auditLogs || []).forEach((l: any) => {
      items.push({
        id: `tl_aud_${l.id}`,
        title: l.action.replace(/_/g, " "),
        detail: l.reason || `${l.actorEmail || l.actorId} (${l.actorRole || l.actorType})`,
        timestamp: l.timestamp,
        status: l.result,
      });
    });

    return items.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
  }, [userDrawerData]);

  // Read-only commission summary for User Detail Drawer
  const userCommissionTotals = useMemo(() => {
    if (!userDrawerData) return { pending: 0, available: 0, lifetime: 0, reversed: 0 };
    const wallet = userDrawerData.wallet;
    const comms: any[] = userDrawerData.commissions || [];
    const reversed = comms
      .filter((c) => c.status === "reversed" || c.status === "cancelled")
      .reduce((s, c) => s + (c.commissionAmountCents || 0), 0);
    return {
      pending: wallet?.pendingCents ?? 0,
      available: wallet?.availableCents ?? 0,
      lifetime: wallet?.totalEarnedCents ?? 0,
      reversed: wallet?.totalReversedCents ?? reversed,
    };
  }, [userDrawerData]);

  return (
    <AdminGuard>
      <PanelLayout
        isAdmin
        navItems={ADMIN_NAV}
        sidebarLabel={ADMIN_IDENTITY.sidebarLabel}
        identityName={ADMIN_IDENTITY.identityName}
        identityRole={ADMIN_IDENTITY.identityRole}
        identityBadgeClass={ADMIN_IDENTITY.identityBadgeClass}
        initial={ADMIN_IDENTITY.initial}
      >
        <div className="space-y-6">
          <ReferralPageHeader
            title="Applications & Users"
            description="Review referral program applications and manage approved referral accounts."
            actions={
              <Button
                variant="outline"
                size="sm"
                onClick={refreshAllTabs}
                disabled={appsLoading || approvedLoading || suspendedLoading}
                className="cta-btn-outline h-9 gap-1.5 whitespace-nowrap shrink-0 text-xs hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200 shadow-sm hover:shadow-md hover:shadow-sky-500/20"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    appsLoading || approvedLoading || suspendedLoading ? "animate-spin" : ""
                  }`}
                />
                Refresh
              </Button>
            }
          />

          {/* 3 Compact Summary KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="animate-enter stagger-1 group rounded-xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-2 shadow-md shadow-sky-500/10 hover:shadow-xl hover:shadow-sky-500/25 hover:border-sky-400/50 hover:-translate-y-1 transition-all duration-300">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Total Applications
                </span>
                <span className="h-8 w-8 rounded-lg bg-sky-500/12 text-sky-600 dark:text-sky-400 ring-1 ring-sky-500/20 flex items-center justify-center group-hover:scale-110 group-hover:bg-sky-500 group-hover:text-white group-hover:shadow-md group-hover:shadow-sky-500/35 transition-all duration-300">
                  <Inbox className="h-4 w-4" />
                </span>
              </div>
              <span className="text-2xl font-bold font-mono tabular-nums text-foreground">
                {appSummary.total}
              </span>
              <span className="text-xs text-muted-foreground">
                {appSummary.pending} pending review · {appSummary.rejected} rejected
              </span>
            </div>

            <div className="animate-enter stagger-2 group rounded-xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-2 shadow-md shadow-emerald-500/10 hover:shadow-xl hover:shadow-emerald-500/25 hover:border-emerald-400/50 hover:-translate-y-1 transition-all duration-300">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Approved Referral Users
                </span>
                <span className="h-8 w-8 rounded-lg bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-emerald-500/20 flex items-center justify-center group-hover:scale-110 group-hover:bg-emerald-500 group-hover:text-white group-hover:shadow-md group-hover:shadow-emerald-500/35 transition-all duration-300">
                  <UserCheck className="h-4 w-4" />
                </span>
              </div>
              <span className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                {userSummary.approvedCount}
              </span>
              <span className="text-xs text-muted-foreground">
                Active referral partner accounts
              </span>
            </div>

            <div className="animate-enter stagger-3 group rounded-xl border border-border/80 bg-card p-5 flex flex-col justify-between gap-2 shadow-md shadow-rose-500/10 hover:shadow-xl hover:shadow-rose-500/25 hover:border-rose-400/50 hover:-translate-y-1 transition-all duration-300">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                  Suspended Referral Users
                </span>
                <span className="h-8 w-8 rounded-lg bg-rose-500/12 text-rose-600 dark:text-rose-400 ring-1 ring-rose-500/20 flex items-center justify-center group-hover:scale-110 group-hover:bg-rose-500 group-hover:text-white group-hover:shadow-md group-hover:shadow-rose-500/35 transition-all duration-300">
                  <ShieldAlert className="h-4 w-4" />
                </span>
              </div>
              <span
                className={`text-2xl font-bold font-mono tabular-nums ${
                  userSummary.suspendedCount > 0 ? "text-destructive" : "text-foreground"
                }`}
              >
                {userSummary.suspendedCount}
              </span>
              <span className="text-xs text-muted-foreground">
                {userSummary.ineligibleCount} subscription-ineligible account(s)
              </span>
            </div>
          </div>

          {/* 3 Main Tabs */}
          <Tabs value={activeTab} onValueChange={handleTabChange} className="space-y-4">
            <TabsList className="shadow-sm">
              <TabsTrigger value="applications" className="gap-2 transition-all duration-200">
                <span>Applications</span>
                {appSummary.pending > 0 ? (
                  <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-mono text-[10px] font-bold">
                    {appSummary.pending} pending
                  </span>
                ) : null}
              </TabsTrigger>
              <TabsTrigger value="approved" className="transition-all duration-200">
                Approved Users ({userSummary.approvedCount})
              </TabsTrigger>
              <TabsTrigger value="suspended" className="transition-all duration-200">
                Suspended Users ({userSummary.suspendedOrIneligibleCount})
              </TabsTrigger>
            </TabsList>

            {/* ── TAB A: APPLICATIONS ─────────────────────────────────────────── */}
            <TabsContent value="applications" className="space-y-4 animate-enter">
              {/* Applications Toolbar */}
              <div className="rounded-xl border border-border/80 bg-card p-3.5 shadow-md shadow-sky-500/5 hover:shadow-lg hover:shadow-sky-500/10 transition-all duration-300 flex flex-col lg:flex-row lg:items-end justify-between gap-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 flex-1">
                  <div className="relative sm:col-span-2 lg:col-span-1">
                    <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <Input
                      aria-label="Search applications"
                      value={appSearch}
                      onChange={(e) => {
                        setAppSearch(e.target.value);
                        setAppsPage(1);
                      }}
                      placeholder="Name, email, or ID..."
                      className="pl-8 h-9 text-xs"
                    />
                  </div>
                  <Select
                    value={appStatus}
                    onValueChange={(v) => {
                      setAppStatus(v);
                      setAppsPage(1);
                    }}
                  >
                    <SelectTrigger aria-label="Application status filter" className="h-9 text-xs">
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="pending">Pending</SelectItem>
                      <SelectItem value="approved">Approved</SelectItem>
                      <SelectItem value="rejected">Rejected</SelectItem>
                      <SelectItem value="suspended">Suspended</SelectItem>
                      <SelectItem value="all">All Statuses</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select
                    value={appPlan}
                    onValueChange={(v) => {
                      setAppPlan(v);
                      setAppsPage(1);
                    }}
                  >
                    <SelectTrigger aria-label="Subscription plan filter" className="h-9 text-xs">
                      <SelectValue placeholder="Subscription Plan" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Plans</SelectItem>
                      <SelectItem value="monthly">Monthly</SelectItem>
                      <SelectItem value="yearly">Yearly</SelectItem>
                      <SelectItem value="lifetime">Lifetime</SelectItem>
                      <SelectItem value="free">Free</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input
                    aria-label="Application date from"
                    type="date"
                    value={appDateFrom}
                    onChange={(e) => {
                      setAppDateFrom(e.target.value);
                      setAppsPage(1);
                    }}
                    className="h-9 text-xs"
                  />
                  <Input
                    aria-label="Application date to"
                    type="date"
                    value={appDateTo}
                    onChange={(e) => {
                      setAppDateTo(e.target.value);
                      setAppsPage(1);
                    }}
                    className="h-9 text-xs"
                  />
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    variant="outline"
                    size="sm"
                    className="cta-btn-outline h-9 text-xs gap-1 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                    onClick={() => {
                      setAppSearch("");
                      setAppStatus("pending");
                      setAppPlan("all");
                      setAppDateFrom("");
                      setAppDateTo("");
                      setAppsPage(1);
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Clear
                  </Button>
                </div>
              </div>

              {appsLoading ? (
                <TableSkeleton rows={5} cols={6} />
              ) : appsError ? (
                <PanelErrorState message={appsError} onRetry={() => fetchApplications(appsPage)} />
              ) : apps.length === 0 ? (
                <PanelEmptyState
                  title={
                    appStatus === "pending" && !appSearch && appPlan === "all"
                      ? "No pending applications"
                      : "No matching referral applications"
                  }
                  description="Adjust your status, plan, or date filters to inspect historical submissions."
                  action={
                    appStatus !== "all" || appSearch || appPlan !== "all" ? (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setAppStatus("all");
                          setAppSearch("");
                          setAppPlan("all");
                          setAppDateFrom("");
                          setAppDateTo("");
                        }}
                      >
                        Show all applications
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <div className="rounded-xl border border-border/80 bg-card overflow-hidden shadow-md shadow-sky-500/10 hover:shadow-xl hover:shadow-sky-500/15 transition-all duration-300">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                          <th className="py-3 px-4 font-semibold">Applicant</th>
                          <th className="py-3 px-4 font-semibold">Email</th>
                          <th className="py-3 px-4 font-semibold">Subscription Plan</th>
                          <th className="py-3 px-4 font-semibold">Applied Date</th>
                          <th className="py-3 px-4 font-semibold">Application Status</th>
                          <th className="py-3 px-4 font-semibold text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {apps.map((app) => {
                          const planEligible =
                            app.subscriptionPlan !== "free" && app.subscriptionStatus === "active";
                          return (
                            <tr
                              key={app.id}
                              onClick={() => openApplicationDrawer(app.id)}
                              className="border-b border-border/60 last:border-0 hover:bg-sky-500/5 cursor-pointer transition-colors duration-150"
                            >
                              <td className="py-3 px-4">
                                <div className="flex items-center gap-2.5">
                                  <div className="h-8 w-8 rounded-full bg-muted border border-border flex items-center justify-center text-[11px] font-mono font-semibold text-foreground shrink-0">
                                    {getInitials(app.fullName, app.email)}
                                  </div>
                                  <div className="min-w-0">
                                    <p className="font-semibold text-foreground truncate max-w-[160px]">
                                      {app.fullName || app.username || "Applicant"}
                                    </p>
                                    <p className="text-[11px] font-mono text-muted-foreground truncate max-w-[160px]">
                                      {app.userId}
                                    </p>
                                  </div>
                                </div>
                              </td>
                              <td className="py-3 px-4 font-mono text-muted-foreground">{app.email}</td>
                              <td className="py-3 px-4">
                                <span className="font-mono capitalize font-medium text-foreground">
                                  {app.subscriptionPlan}
                                </span>
                                <span className="block text-[11px] text-muted-foreground">
                                  {planEligible ? "Eligible paid plan" : `Status: ${app.subscriptionStatus}`}
                                </span>
                              </td>
                              <td className="py-3 px-4 font-mono text-muted-foreground whitespace-nowrap">
                                {formatDateTime(app.createdAt)}
                              </td>
                              <td className="py-3 px-4">
                                <StatusTag status={app.status} />
                                {app.rejectionReason ? (
                                  <p
                                    className="text-[11px] text-rose-600 dark:text-rose-400 mt-1 max-w-[200px] truncate"
                                    title={app.rejectionReason}
                                  >
                                    {app.rejectionReason}
                                  </p>
                                ) : null}
                              </td>
                              <td className="py-3 px-4 text-right">
                                <div
                                  className="inline-flex items-center gap-1.5"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="cta-btn-outline h-7 px-2.5 text-xs hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                                    onClick={() => openApplicationDrawer(app.id)}
                                  >
                                    View Details
                                  </Button>
                                  {app.status === "pending" && hasPerm("referral.applications.approve") ? (
                                    <Button
                                      size="sm"
                                      className="cta-btn h-7 px-2.5 text-xs bg-gradient-to-r from-emerald-500 to-teal-600 text-white border-0 shadow-md shadow-emerald-500/25 hover:shadow-lg hover:shadow-emerald-500/40 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                                      onClick={() => openApproveConfirmation(app)}
                                    >
                                      Approve
                                    </Button>
                                  ) : null}
                                  {app.status === "pending" && hasPerm("referral.applications.reject") ? (
                                    <Button
                                      size="sm"
                                      variant="destructive"
                                      className="cta-btn h-7 px-2.5 text-xs bg-gradient-to-r from-rose-500 to-red-600 text-white border-0 shadow-md shadow-rose-500/25 hover:shadow-lg hover:shadow-rose-500/40 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                                      onClick={() => setRejectModalApp(app)}
                                    >
                                      Reject
                                    </Button>
                                  ) : null}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <PaginationBar
                    page={appsPage}
                    totalPages={appsTotalPages}
                    total={appsTotal}
                    pageSize={PAGE_SIZE}
                    onPageChange={setAppsPage}
                  />
                </div>
              )}
            </TabsContent>

            {/* ── TAB B: APPROVED USERS ──────────────────────────────────────── */}
            <TabsContent value="approved" className="space-y-4 animate-enter">
              <div className="rounded-xl border border-border/80 bg-card p-3.5 shadow-md shadow-emerald-500/5 hover:shadow-lg hover:shadow-emerald-500/10 transition-all duration-300 flex flex-col lg:flex-row lg:items-end justify-between gap-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 flex-1">
                  <div className="relative sm:col-span-2 lg:col-span-2">
                    <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <Input
                      aria-label="Search approved referral users"
                      value={approvedSearch}
                      onChange={(e) => {
                        setApprovedSearch(e.target.value);
                        setApprovedPage(1);
                      }}
                      placeholder="Name, email, user ID, or referral code..."
                      className="pl-8 h-9 text-xs"
                    />
                  </div>
                  <Select
                    value={approvedPlan}
                    onValueChange={(v) => {
                      setApprovedPlan(v);
                      setApprovedPage(1);
                    }}
                  >
                    <SelectTrigger aria-label="Approved users plan filter" className="h-9 text-xs">
                      <SelectValue placeholder="Plan" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Plans</SelectItem>
                      <SelectItem value="monthly">Monthly</SelectItem>
                      <SelectItem value="yearly">Yearly</SelectItem>
                      <SelectItem value="lifetime">Lifetime</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select
                    value={approvedLevel}
                    onValueChange={(v) => {
                      setApprovedLevel(v);
                      setApprovedPage(1);
                    }}
                  >
                    <SelectTrigger aria-label="Commission level filter" className="h-9 text-xs">
                      <SelectValue placeholder="Level" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Levels</SelectItem>
                      <SelectItem value="1">Level 1</SelectItem>
                      <SelectItem value="2">Level 2</SelectItem>
                      <SelectItem value="3">Level 3</SelectItem>
                      <SelectItem value="4">Level 4</SelectItem>
                      <SelectItem value="5">Level 5</SelectItem>
                    </SelectContent>
                  </Select>
                  <Select
                    value={approvedStatus}
                    onValueChange={(v) => {
                      setApprovedStatus(v);
                      setApprovedPage(1);
                    }}
                  >
                    <SelectTrigger aria-label="Account status filter" className="h-9 text-xs">
                      <SelectValue placeholder="Status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="active">Active</SelectItem>
                      <SelectItem value="all">All Accounts</SelectItem>
                      <SelectItem value="ineligible">Ineligible</SelectItem>
                      <SelectItem value="suspended">Suspended</SelectItem>
                    </SelectContent>
                  </Select>
                  <div className="flex items-center gap-1.5">
                    <Input
                      aria-label="Approval date from"
                      type="date"
                      value={approvedDateFrom}
                      onChange={(e) => {
                        setApprovedDateFrom(e.target.value);
                        setApprovedPage(1);
                      }}
                      className="h-9 text-xs"
                    />
                  </div>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="cta-btn-outline h-9 text-xs gap-1 shrink-0 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                  onClick={() => {
                    setApprovedSearch("");
                    setApprovedPlan("all");
                    setApprovedLevel("all");
                    setApprovedStatus("active");
                    setApprovedDateFrom("");
                    setApprovedDateTo("");
                    setApprovedPage(1);
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Clear
                </Button>
              </div>

              {approvedLoading ? (
                <TableSkeleton rows={5} cols={8} />
              ) : approvedError ? (
                <PanelErrorState message={approvedError} onRetry={() => fetchApprovedUsers(approvedPage)} />
              ) : approvedUsers.length === 0 ? (
                <PanelEmptyState
                  title="No approved referral users found"
                  description="Approved Monthly, Yearly, and Lifetime referral partner accounts appear here."
                />
              ) : (
                <div className="rounded-xl border border-border/80 bg-card overflow-hidden shadow-md shadow-emerald-500/10 hover:shadow-xl hover:shadow-emerald-500/15 transition-all duration-300">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                          <th className="py-3 px-4 font-semibold">User</th>
                          <th className="py-3 px-4 font-semibold">Email</th>
                          <th className="py-3 px-4 font-semibold">Subscription Plan</th>
                          <th className="py-3 px-4 font-semibold">Referral Code</th>
                          <th className="py-3 px-4 font-semibold">Commission Level</th>
                          <th className="py-3 px-4 font-semibold text-right">Direct Referrals</th>
                          <th className="py-3 px-4 font-semibold">Account Status</th>
                          <th className="py-3 px-4 font-semibold text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {approvedUsers.map((u) => (
                          <tr
                            key={u.userId}
                            onClick={() => openUserDrawer(u.userId)}
                            className="border-b border-border/60 last:border-0 hover:bg-emerald-500/5 cursor-pointer transition-colors duration-150"
                          >
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-2.5">
                                <div className="h-8 w-8 rounded-full bg-muted border border-border flex items-center justify-center text-[11px] font-mono font-semibold text-foreground shrink-0">
                                  {getInitials(u.fullName, u.email)}
                                </div>
                                <div className="min-w-0">
                                  <p className="font-semibold text-foreground truncate max-w-[150px]">
                                    {u.fullName || u.username}
                                  </p>
                                  <p className="text-[11px] font-mono text-muted-foreground">
                                    Approved {formatDateOnly(u.approvedAt || u.createdAt)}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="py-3 px-4 font-mono text-muted-foreground">{u.email}</td>
                            <td className="py-3 px-4 font-mono capitalize">{u.subscriptionPlan}</td>
                            <td className="py-3 px-4 font-mono font-bold text-foreground">
                              {u.activeCode || "—"}
                            </td>
                            <td className="py-3 px-4 font-mono">
                              <span>Level {u.currentLevel}</span>
                              {u.manualOverride ? (
                                <span className="block text-[10px] text-amber-600 dark:text-amber-400">
                                  Override ({u.manualOverride.policy})
                                </span>
                              ) : null}
                            </td>
                            <td className="py-3 px-4 font-mono tabular-nums text-right">
                              <span className="font-semibold text-foreground">{u.totalDirectAttributions}</span>
                              <span className="block text-[11px] text-muted-foreground">
                                {u.qualifiedDirectReferrals} qualified
                              </span>
                            </td>
                            <td className="py-3 px-4">
                              <StatusTag status={u.status} />
                            </td>
                            <td className="py-3 px-4 text-right">
                              <div
                                className="inline-flex flex-wrap justify-end items-center gap-1.5"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="cta-btn-outline h-7 px-2 text-xs hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                                  onClick={() => openUserDrawer(u.userId)}
                                >
                                  View Details
                                </Button>
                                {hasPerm("referral.users.level_override") ? (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="cta-btn-outline h-7 px-2 text-xs hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                                    onClick={() => {
                                      setOverrideTarget(u);
                                      setOverrideLevel(String(u.currentLevel));
                                      setOverridePolicy(u.manualOverride?.policy || "minimum_floor");
                                      setOverrideReason("");
                                    }}
                                  >
                                    Manage Level
                                  </Button>
                                ) : null}
                                {u.status === "active" && hasPerm("referral.users.suspend") ? (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    className="h-7 px-2 text-xs border-rose-500/35 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 hover:border-rose-500/60 hover:shadow-md hover:shadow-rose-500/20 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                                    onClick={() => setSuspendTarget(u)}
                                  >
                                    Suspend
                                  </Button>
                                ) : null}
                                {u.status !== "active" && hasPerm("referral.users.reactivate") ? (
                                  <Button
                                    size="sm"
                                    className="cta-btn h-7 px-2 text-xs bg-gradient-to-r from-emerald-500 to-teal-600 text-white border-0 shadow-md shadow-emerald-500/25 hover:shadow-lg hover:shadow-emerald-500/40 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                                    onClick={() => openReactivateModal(u)}
                                  >
                                    Reactivate
                                  </Button>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <PaginationBar
                    page={approvedPage}
                    totalPages={approvedTotalPages}
                    total={approvedTotal}
                    pageSize={PAGE_SIZE}
                    onPageChange={setApprovedPage}
                  />
                </div>
              )}
            </TabsContent>

            {/* ── TAB C: SUSPENDED USERS ─────────────────────────────────────── */}
            <TabsContent value="suspended" className="space-y-4 animate-enter">
              <div className="rounded-xl border border-border/80 bg-card p-3.5 shadow-md shadow-rose-500/5 hover:shadow-lg hover:shadow-rose-500/10 transition-all duration-300 flex flex-col lg:flex-row lg:items-end justify-between gap-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 flex-1">
                  <div className="relative">
                    <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <Input
                      aria-label="Search suspended users"
                      value={suspendedSearch}
                      onChange={(e) => {
                        setSuspendedSearch(e.target.value);
                        setSuspendedPage(1);
                      }}
                      placeholder="Name, email, or code..."
                      className="pl-8 h-9 text-xs"
                    />
                  </div>
                  <Select
                    value={suspendedPlan}
                    onValueChange={(v) => {
                      setSuspendedPlan(v);
                      setSuspendedPage(1);
                    }}
                  >
                    <SelectTrigger aria-label="Suspended users plan filter" className="h-9 text-xs">
                      <SelectValue placeholder="Subscription Plan" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Plans</SelectItem>
                      <SelectItem value="monthly">Monthly</SelectItem>
                      <SelectItem value="yearly">Yearly</SelectItem>
                      <SelectItem value="lifetime">Lifetime</SelectItem>
                      <SelectItem value="free">Free</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input
                    aria-label="Suspension reason filter"
                    value={suspendedReasonFilter}
                    onChange={(e) => {
                      setSuspendedReasonFilter(e.target.value);
                      setSuspendedPage(1);
                    }}
                    placeholder="Filter by reason..."
                    className="h-9 text-xs"
                  />
                  <Input
                    aria-label="Suspension date from"
                    type="date"
                    value={suspendedDateFrom}
                    onChange={(e) => {
                      setSuspendedDateFrom(e.target.value);
                      setSuspendedPage(1);
                    }}
                    className="h-9 text-xs"
                  />
                  <Input
                    aria-label="Suspension date to"
                    type="date"
                    value={suspendedDateTo}
                    onChange={(e) => {
                      setSuspendedDateTo(e.target.value);
                      setSuspendedPage(1);
                    }}
                    className="h-9 text-xs"
                  />
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="cta-btn-outline h-9 text-xs gap-1 shrink-0 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                  onClick={() => {
                    setSuspendedSearch("");
                    setSuspendedPlan("all");
                    setSuspendedReasonFilter("");
                    setSuspendedDateFrom("");
                    setSuspendedDateTo("");
                    setSuspendedPage(1);
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Clear
                </Button>
              </div>

              {suspendedLoading ? (
                <TableSkeleton rows={5} cols={8} />
              ) : suspendedError ? (
                <PanelErrorState message={suspendedError} onRetry={() => fetchSuspendedUsers(suspendedPage)} />
              ) : suspendedUsers.length === 0 ? (
                <PanelEmptyState
                  title="No suspended users"
                  description="Suspended or subscription-ineligible referral accounts appear here with full historical commission & ledger preservation."
                />
              ) : (
                <div className="rounded-xl border border-border/80 bg-card overflow-hidden shadow-md shadow-rose-500/10 hover:shadow-xl hover:shadow-rose-500/15 transition-all duration-300">
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-border bg-muted/40 text-left text-muted-foreground">
                          <th className="py-3 px-4 font-semibold">User</th>
                          <th className="py-3 px-4 font-semibold">Email</th>
                          <th className="py-3 px-4 font-semibold">Subscription Plan</th>
                          <th className="py-3 px-4 font-semibold">Referral Code</th>
                          <th className="py-3 px-4 font-semibold">Suspension Date</th>
                          <th className="py-3 px-4 font-semibold">Suspension Reason</th>
                          <th className="py-3 px-4 font-semibold">Current Status</th>
                          <th className="py-3 px-4 font-semibold text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {suspendedUsers.map((u) => (
                          <tr
                            key={u.userId}
                            onClick={() => openUserDrawer(u.userId)}
                            className="border-b border-border/60 last:border-0 hover:bg-rose-500/5 cursor-pointer transition-colors duration-150"
                          >
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-2.5">
                                <div className="h-8 w-8 rounded-full bg-muted border border-border flex items-center justify-center text-[11px] font-mono font-semibold text-foreground shrink-0">
                                  {getInitials(u.fullName, u.email)}
                                </div>
                                <span className="font-semibold text-foreground truncate max-w-[140px]">
                                  {u.fullName || u.username}
                                </span>
                              </div>
                            </td>
                            <td className="py-3 px-4 font-mono text-muted-foreground">{u.email}</td>
                            <td className="py-3 px-4 font-mono capitalize">{u.subscriptionPlan}</td>
                            <td className="py-3 px-4 font-mono text-muted-foreground">
                              {u.activeCode || "—"}
                            </td>
                            <td className="py-3 px-4 font-mono text-muted-foreground whitespace-nowrap">
                              {formatDateOnly(u.suspendedAt || u.updatedAt)}
                            </td>
                            <td className="py-3 px-4 text-muted-foreground max-w-[200px] truncate" title={u.suspensionReason || u.ineligibilityReason || ""}>
                              {u.suspensionReason || u.ineligibilityReason || "Subscription inactive"}
                            </td>
                            <td className="py-3 px-4">
                              <StatusTag status={u.status} />
                            </td>
                            <td className="py-3 px-4 text-right">
                              <div
                                className="inline-flex items-center gap-1.5"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="cta-btn-outline h-7 px-2.5 text-xs hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                                  onClick={() => openUserDrawer(u.userId)}
                                >
                                  View Details
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  className="cta-btn-outline h-7 px-2.5 text-xs hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                                  onClick={() => openUserDrawer(u.userId)}
                                >
                                  Review Suspension
                                </Button>
                                {hasPerm("referral.users.reactivate") ? (
                                  <Button
                                    size="sm"
                                    className="cta-btn h-7 px-2.5 text-xs bg-gradient-to-r from-emerald-500 to-teal-600 text-white border-0 shadow-md shadow-emerald-500/25 hover:shadow-lg hover:shadow-emerald-500/40 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                                    onClick={() => openReactivateModal(u)}
                                  >
                                    Reactivate
                                  </Button>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <PaginationBar
                    page={suspendedPage}
                    totalPages={suspendedTotalPages}
                    total={suspendedTotal}
                    pageSize={PAGE_SIZE}
                    onPageChange={setSuspendedPage}
                  />
                </div>
              )}
            </TabsContent>
          </Tabs>
        </div>

        {/* ── APPLICATION DETAIL SIDE DRAWER (4 STRUCTURED SECTIONS) ──────────── */}
        <Sheet open={appDrawerOpen} onOpenChange={(o) => !o && setAppDrawerOpen(false)}>
          <SheetContent className="sm:max-w-lg overflow-y-auto">
            <SheetHeader>
              <SheetTitle>Application Details</SheetTitle>
            </SheetHeader>
            {appDrawerLoading ? (
              <div className="py-8 space-y-3">
                <div className="h-24 rounded-lg bg-muted animate-pulse" />
                <div className="h-24 rounded-lg bg-muted animate-pulse" />
                <p className="text-xs text-muted-foreground">Verifying applicant profile and live subscription...</p>
              </div>
            ) : appDrawerError ? (
              <div className="mt-4">
                <PanelErrorState message={appDrawerError} />
              </div>
            ) : appDrawerData ? (
              (() => {
                const app = appDrawerData.application;
                const sub = appDrawerData.subscription;
                const acct = appDrawerData.existingAccount;
                const eligible = Boolean(sub?.isPaidEligible && sub?.plan !== "free");
                return (
                  <div className="space-y-4 mt-4 text-xs animate-enter">
                    {/* A. Applicant Profile */}
                    <section className="rounded-xl border border-border/80 p-3.5 space-y-2 shadow-sm hover:shadow-md hover:shadow-sky-500/10 hover:border-sky-400/40 transition-all duration-200">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                          A. Applicant Profile
                        </h3>
                        <StatusTag status={acct?.status || app.status} />
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="h-10 w-10 rounded-full bg-muted border border-border flex items-center justify-center font-mono font-bold text-foreground shrink-0">
                          {getInitials(app.fullName, app.email)}
                        </div>
                        <div className="min-w-0">
                          <p className="font-semibold text-sm text-foreground">{app.fullName || app.username}</p>
                          <p className="font-mono text-muted-foreground truncate">{app.email}</p>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2 pt-1 font-mono text-[11px]">
                        <div>
                          <span className="text-muted-foreground block">User ID</span>
                          <span className="text-foreground break-all">{app.userId}</span>
                        </div>
                        <div>
                          <span className="text-muted-foreground block">Account Created</span>
                          <span className="text-foreground">{formatDateTime(acct?.createdAt || app.createdAt)}</span>
                        </div>
                      </div>
                    </section>

                    {/* B. Subscription Information (Verified Server-Side) */}
                    <section className="rounded-xl border border-border/80 p-3.5 space-y-2 shadow-sm hover:shadow-md hover:shadow-emerald-500/10 hover:border-emerald-400/40 transition-all duration-200">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                          B. Subscription Information
                        </h3>
                        <span
                          className={`inline-flex items-center gap-1 font-mono text-[11px] font-semibold ${
                            eligible ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"
                          }`}
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          {eligible ? "Eligible Paid Plan" : "Not Eligible"}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                        <div>
                          <span className="text-muted-foreground block">Verified Plan</span>
                          <span className="capitalize font-semibold text-foreground">{sub?.plan || app.subscriptionPlan}</span>
                        </div>
                        <div>
                          <span className="text-muted-foreground block">Subscription Status</span>
                          <span className="capitalize text-foreground">{sub?.status || app.subscriptionStatus}</span>
                        </div>
                      </div>
                    </section>

                    {/* C. Application Information */}
                    <section className="rounded-xl border border-border/80 p-3.5 space-y-2 shadow-sm hover:shadow-md hover:shadow-indigo-500/10 hover:border-indigo-400/40 transition-all duration-200">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                          C. Application Information
                        </h3>
                        <StatusTag status={app.status} />
                      </div>
                      <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                        <div>
                          <span className="text-muted-foreground block">Application ID</span>
                          <span className="text-foreground break-all">{app.id}</span>
                        </div>
                        <div>
                          <span className="text-muted-foreground block">Applied Date</span>
                          <span className="text-foreground">{formatDateTime(app.createdAt)}</span>
                        </div>
                        <div>
                          <span className="text-muted-foreground block">Requested Code</span>
                          <span className="text-foreground">{app.requestedCode || "Auto-generate"}</span>
                        </div>
                        {app.reviewedAt ? (
                          <div>
                            <span className="text-muted-foreground block">Last Reviewed</span>
                            <span className="text-foreground">{formatDateTime(app.reviewedAt)}</span>
                          </div>
                        ) : null}
                      </div>
                      {app.motivation ? (
                        <div className="pt-1 border-t border-border/60">
                          <span className="text-muted-foreground font-semibold block mb-1">Submitted Notes</span>
                          <p className="text-foreground whitespace-pre-wrap">{app.motivation}</p>
                        </div>
                      ) : null}
                      {app.rejectionReason ? (
                        <div className="rounded border border-destructive/40 bg-destructive/5 p-2.5">
                          <span className="font-semibold text-destructive block mb-0.5">Rejection Reason</span>
                          <p>{app.rejectionReason}</p>
                        </div>
                      ) : null}
                      {(app.reviewHistory || []).length > 0 ? (
                        <div className="pt-1 border-t border-border/60 space-y-1.5">
                          <span className="text-muted-foreground font-semibold block">Review History</span>
                          {app.reviewHistory.map((h: any) => (
                            <div key={h.id} className="rounded border border-border/70 p-2 flex items-start justify-between gap-2">
                              <div>
                                <p className="font-mono font-semibold capitalize">{h.action.replace(/_/g, " ")}</p>
                                <p className="text-muted-foreground">{h.reason || h.actorEmail || h.actorId}</p>
                              </div>
                              <span className="font-mono text-[10px] text-muted-foreground shrink-0">
                                {formatDateTime(h.timestamp)}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </section>

                    {/* D. Administrative Actions */}
                    <section className="rounded-xl border border-border/80 p-3.5 space-y-2.5 shadow-sm hover:shadow-md hover:shadow-sky-500/10 transition-all duration-200">
                      <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        D. Administrative Actions
                      </h3>
                      {app.status === "pending" ? (
                        <>
                          {!eligible ? (
                            <p className="text-destructive text-xs">
                              Cannot approve: verified subscription is not an active Monthly, Yearly, or Lifetime plan.
                            </p>
                          ) : null}
                          <div className="flex flex-wrap items-center gap-2">
                            {hasPerm("referral.applications.approve") ? (
                              <Button
                                size="sm"
                                className="cta-btn bg-gradient-to-r from-emerald-500 to-teal-600 text-white border-0 shadow-md shadow-emerald-500/30 hover:shadow-lg hover:shadow-emerald-500/45 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                                disabled={!eligible || busy}
                                onClick={() => openApproveConfirmation(app)}
                              >
                                Approve Application
                              </Button>
                            ) : null}
                            {hasPerm("referral.applications.reject") ? (
                              <Button
                                size="sm"
                                variant="destructive"
                                className="cta-btn bg-gradient-to-r from-rose-500 to-red-600 text-white border-0 shadow-md shadow-rose-500/25 hover:shadow-lg hover:shadow-rose-500/40 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                                disabled={busy}
                                onClick={() => setRejectModalApp(app)}
                              >
                                Reject Application
                              </Button>
                            ) : null}
                          </div>
                        </>
                      ) : (
                        <p className="text-muted-foreground">
                          Application status is <span className="font-semibold capitalize">{app.status}</span>. No further review transitions permitted.
                        </p>
                      )}
                    </section>
                  </div>
                );
              })()
            ) : null}
          </SheetContent>
        </Sheet>

        {/* ── APPROVAL CONFIRMATION MODAL ─────────────────────────────────────── */}
        <Dialog open={Boolean(approveModalApp)} onOpenChange={(o) => !o && setApproveModalApp(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Confirm Application Approval</DialogTitle>
              <DialogDescription>
                Review identity, verified subscription eligibility, and account activation consequences before confirming.
              </DialogDescription>
            </DialogHeader>
            {approveModalLoading ? (
              <div className="py-6 text-xs text-muted-foreground">Verifying live subscription eligibility...</div>
            ) : approveModalApp ? (
              <div className="space-y-3 text-xs py-1">
                <div className="rounded-lg border border-border p-3 space-y-1">
                  <p className="font-semibold text-foreground">
                    Applicant: {approveModalApp.fullName || approveModalApp.username}
                  </p>
                  <p className="font-mono text-muted-foreground">{approveModalApp.email}</p>
                  <p className="font-mono text-muted-foreground">User ID: {approveModalApp.userId}</p>
                </div>

                <div className="rounded-lg border border-border p-3 space-y-1">
                  <span className="font-semibold block">Verified Subscription Eligibility</span>
                  <p className="font-mono capitalize">
                    Plan: {approveSubCheck?.plan || approveModalApp.subscriptionPlan} (
                    {approveSubCheck?.status || approveModalApp.subscriptionStatus})
                  </p>
                  <p
                    className={`font-semibold ${
                      approveSubCheck?.isPaidEligible ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"
                    }`}
                  >
                    {approveSubCheck?.isPaidEligible
                      ? "Verified eligible paid subscriber"
                      : "Eligibility check failed — approval blocked by backend"}
                  </p>
                </div>

                <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1 text-muted-foreground">
                  <span className="font-semibold text-foreground block">Consequences of Approval</span>
                  <p>• Marks application as Approved and records your admin identity.</p>
                  <p>• Activates the user&apos;s Referral Partner Account and referral wallet.</p>
                  <p>• Assigns a unique referral code ({approveModalApp.requestedCode || "Auto-generated"}).</p>
                </div>

                <div>
                  <label className="font-semibold block mb-1">Optional Audit Note</label>
                  <Textarea
                    rows={2}
                    value={approveNote}
                    onChange={(e) => setApproveNote(e.target.value)}
                    placeholder="Optional verification note..."
                    className="text-xs"
                  />
                </div>
              </div>
            ) : null}
            <DialogFooter>
              <Button
                variant="outline"
                className="cta-btn-outline hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                onClick={() => setApproveModalApp(null)}
                disabled={busy}
              >
                Cancel
              </Button>
              <Button
                className="cta-btn bg-gradient-to-r from-emerald-500 to-teal-600 text-white border-0 shadow-md shadow-emerald-500/30 hover:shadow-lg hover:shadow-emerald-500/45 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                onClick={handleConfirmApprove}
                disabled={busy || approveModalLoading || !approveSubCheck?.isPaidEligible}
              >
                {busy ? "Approving..." : "Approve & Activate Account"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* ── REJECTION CONFIRMATION MODAL (MANDATORY REASON) ─────────────────── */}
        <ConfirmReasonDialog
          open={Boolean(rejectModalApp)}
          onOpenChange={(o) => !o && setRejectModalApp(null)}
          title="Reject Referral Application"
          description={`Decline application ${rejectModalApp?.id || ""} for ${
            rejectModalApp?.email || ""
          }. A rejection reason is mandatory and will be stored permanently in audit history.`}
          confirmLabel="Reject Application"
          destructive
          confirmClassName="cta-btn bg-gradient-to-r from-rose-500 to-red-600 text-white border-0 shadow-md shadow-rose-500/30 hover:shadow-lg hover:shadow-rose-500/45 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
          reasonRequired
          busy={busy}
          onConfirm={handleConfirmReject}
        />

        {/* ── USER DETAIL SIDE DRAWER (6 STRUCTURED SECTIONS) ────────────────── */}
        <Sheet open={userDrawerOpen} onOpenChange={(o) => !o && setUserDrawerOpen(false)}>
          <SheetContent className="sm:max-w-xl overflow-y-auto">
            <SheetHeader>
              <SheetTitle>Referral User Profile</SheetTitle>
            </SheetHeader>
            {userDrawerLoading ? (
              <div className="py-8 space-y-3">
                <div className="h-24 rounded-lg bg-muted animate-pulse" />
                <div className="h-24 rounded-lg bg-muted animate-pulse" />
                <p className="text-xs text-muted-foreground">Loading partner account, ledger, and audit activity...</p>
              </div>
            ) : userDrawerError ? (
              <div className="mt-4">
                <PanelErrorState message={userDrawerError} />
              </div>
            ) : userDrawerData ? (
              (() => {
                const acct = userDrawerData.account;
                const sub = userDrawerData.subscription;
                const userId = acct?.userId || sub?.userId;
                const displayName = acct?.fullName || sub?.fullName || acct?.username || "User";
                const email = acct?.email || sub?.email || "";

                return (
                  <div className="space-y-4 mt-4 text-xs animate-enter">
                    {/* A. Profile */}
                    <section className="rounded-xl border border-border/80 p-3.5 space-y-2 shadow-sm hover:shadow-md hover:shadow-sky-500/10 hover:border-sky-400/40 transition-all duration-200">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                          A. Profile
                        </h3>
                        <StatusTag status={acct?.status || sub?.status} />
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="h-10 w-10 rounded-full bg-muted border border-border flex items-center justify-center font-mono font-bold text-foreground shrink-0">
                          {getInitials(displayName, email)}
                        </div>
                        <div className="min-w-0">
                          <p className="font-semibold text-sm text-foreground">{displayName}</p>
                          <p className="font-mono text-muted-foreground truncate">{email}</p>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2 pt-1 font-mono text-[11px]">
                        <div>
                          <span className="text-muted-foreground block">User ID</span>
                          <span className="text-foreground break-all">{userId}</span>
                        </div>
                        <div>
                          <span className="text-muted-foreground block">Account Created</span>
                          <span className="text-foreground">{formatDateTime(acct?.createdAt)}</span>
                        </div>
                      </div>
                      {acct?.suspensionReason || acct?.ineligibilityReason ? (
                        <div className="rounded border border-rose-500/30 bg-rose-500/5 p-2.5 text-rose-700 dark:text-rose-300">
                          <span className="font-semibold block">Suspension / Ineligibility Note</span>
                          <p>{acct.suspensionReason || acct.ineligibilityReason}</p>
                        </div>
                      ) : null}
                    </section>

                    {/* B. Subscription */}
                    <section className="rounded-xl border border-border/80 p-3.5 space-y-1.5 shadow-sm hover:shadow-md hover:shadow-emerald-500/10 hover:border-emerald-400/40 transition-all duration-200">
                      <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        B. Subscription
                      </h3>
                      <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                        <div>
                          <span className="text-muted-foreground block">Plan</span>
                          <span className="capitalize font-semibold">{sub?.plan || acct?.subscriptionPlan}</span>
                        </div>
                        <div>
                          <span className="text-muted-foreground block">Status</span>
                          <span className="capitalize">{sub?.status || acct?.subscriptionStatus}</span>
                        </div>
                        <div>
                          <span className="text-muted-foreground block">Eligibility</span>
                          <span className={sub?.isPaidEligible ? "text-emerald-600 font-semibold" : "text-destructive font-semibold"}>
                            {sub?.isPaidEligible ? "Eligible" : "Ineligible"}
                          </span>
                        </div>
                      </div>
                    </section>

                    {/* C. Referral Information */}
                    <section className="rounded-xl border border-border/80 p-3.5 space-y-2 shadow-sm hover:shadow-md hover:shadow-indigo-500/10 hover:border-indigo-400/40 transition-all duration-200">
                      <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        C. Referral Information
                      </h3>
                      <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                        <div>
                          <span className="text-muted-foreground block">Referral Account ID</span>
                          <span className="text-foreground break-all">{acct?.id || "—"}</span>
                        </div>
                        <div>
                          <span className="text-muted-foreground block">Current Referral Code</span>
                          <span className="font-bold text-foreground">{acct?.activeCode || "None"}</span>
                        </div>
                        <div>
                          <span className="text-muted-foreground block">Activation Date</span>
                          <span className="text-foreground">{formatDateTime(acct?.approvedAt)}</span>
                        </div>
                        <div>
                          <span className="text-muted-foreground block">Commission Plan &amp; Level</span>
                          <span className="capitalize text-foreground">
                            {acct?.subscriptionPlan} · Level {acct?.currentLevel || 1}
                            {acct?.manualOverride ? ` (${acct.manualOverride.policy})` : ""}
                          </span>
                        </div>
                        <div>
                          <span className="text-muted-foreground block">Direct Referrals</span>
                          <span className="font-semibold text-foreground">
                            {acct?.totalDirectAttributions ?? userDrawerData.attributions?.length ?? 0}
                          </span>
                        </div>
                        <div>
                          <span className="text-muted-foreground block">Qualified Direct Referrals</span>
                          <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                            {acct?.qualifiedDirectReferrals ?? 0}
                          </span>
                        </div>
                      </div>
                    </section>

                    {/* D. Commission Summary (Read-Only from Backend Ledger/Wallet) */}
                    <section className="rounded-xl border border-border/80 p-3.5 space-y-2 shadow-sm hover:shadow-md hover:shadow-violet-500/10 hover:border-violet-400/40 transition-all duration-200">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                          D. Commission Summary (Read-Only)
                        </h3>
                        <span className="font-mono text-[10px] text-muted-foreground">
                          {userDrawerData.wallet?.currency || "USD"}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-2 shadow-sm shadow-amber-500/10 hover:-translate-y-0.5 transition-all duration-200">
                          <span className="text-[10px] uppercase text-muted-foreground block">Pending</span>
                          <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                            {formatCents(userCommissionTotals.pending, userDrawerData.wallet?.currency)}
                          </span>
                        </div>
                        <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-2 shadow-sm shadow-emerald-500/10 hover:-translate-y-0.5 transition-all duration-200">
                          <span className="text-[10px] uppercase text-muted-foreground block">Available</span>
                          <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                            {formatCents(userCommissionTotals.available, userDrawerData.wallet?.currency)}
                          </span>
                        </div>
                        <div className="rounded-lg border border-sky-500/25 bg-sky-500/5 p-2 shadow-sm shadow-sky-500/10 hover:-translate-y-0.5 transition-all duration-200">
                          <span className="text-[10px] uppercase text-muted-foreground block">Lifetime Earned</span>
                          <span className="font-mono font-bold text-foreground">
                            {formatCents(userCommissionTotals.lifetime, userDrawerData.wallet?.currency)}
                          </span>
                        </div>
                        <div className="rounded-lg border border-rose-500/25 bg-rose-500/5 p-2 shadow-sm shadow-rose-500/10 hover:-translate-y-0.5 transition-all duration-200">
                          <span className="text-[10px] uppercase text-muted-foreground block">Reversed</span>
                          <span className="font-mono font-bold text-destructive">
                            {formatCents(userCommissionTotals.reversed, userDrawerData.wallet?.currency)}
                          </span>
                        </div>
                      </div>

                      {(userDrawerData.riskAlerts || []).length > 0 ? (
                        <div className="pt-1 space-y-1">
                          <span className="text-[11px] font-semibold text-amber-600 flex items-center gap-1">
                            <ShieldAlert className="h-3.5 w-3.5" />
                            Risk Flags ({userDrawerData.riskAlerts.length})
                          </span>
                          {userDrawerData.riskAlerts.slice(0, 3).map((r: any) => (
                            <div
                              key={r.id}
                              className="rounded border border-amber-500/30 bg-amber-500/5 p-2 flex items-center justify-between gap-2"
                            >
                              <span className="truncate">{r.description}</span>
                              <StatusTag status={r.status} />
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </section>

                    {/* E. Account Activity (Chronological) */}
                    <section className="rounded-xl border border-border/80 p-3.5 space-y-2 shadow-sm hover:shadow-md hover:shadow-cyan-500/10 hover:border-cyan-400/40 transition-all duration-200">
                      <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        E. Account Activity
                      </h3>
                      {userTimeline.length === 0 ? (
                        <p className="text-muted-foreground">No historical events recorded for this account.</p>
                      ) : (
                        <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                          {userTimeline.slice(0, 15).map((item) => (
                            <div
                              key={item.id}
                              className="rounded border border-border/70 p-2 flex items-start justify-between gap-2 hover:bg-muted/30 transition-colors"
                            >
                              <div className="min-w-0">
                                <p className="font-semibold text-foreground capitalize">{item.title}</p>
                                <p className="text-[11px] text-muted-foreground truncate">{item.detail}</p>
                              </div>
                              <div className="flex flex-col items-end gap-1 shrink-0">
                                <span className="font-mono text-[10px] text-muted-foreground">
                                  {formatDateTime(item.timestamp)}
                                </span>
                                {item.status ? <StatusTag status={item.status} /> : null}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </section>

                    {/* F. Administrative Actions */}
                    <section className="rounded-xl border border-border/80 p-3.5 space-y-2.5 shadow-sm hover:shadow-md hover:shadow-sky-500/10 transition-all duration-200">
                      <h3 className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                        F. Administrative Actions
                      </h3>
                      <div className="flex flex-wrap items-center gap-2">
                        {acct?.status === "active" && hasPerm("referral.users.suspend") ? (
                          <Button
                            size="sm"
                            variant="destructive"
                            className="cta-btn bg-gradient-to-r from-rose-500 to-red-600 text-white border-0 shadow-md shadow-rose-500/25 hover:shadow-lg hover:shadow-rose-500/40 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                            onClick={() => setSuspendTarget(acct)}
                          >
                            Suspend Account
                          </Button>
                        ) : null}
                        {acct && acct.status !== "active" && acct.status !== "closed" && hasPerm("referral.users.reactivate") ? (
                          <Button
                            size="sm"
                            className="cta-btn bg-gradient-to-r from-emerald-500 to-teal-600 text-white border-0 shadow-md shadow-emerald-500/30 hover:shadow-lg hover:shadow-emerald-500/45 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                            onClick={() => openReactivateModal(acct)}
                          >
                            Reactivate Account
                          </Button>
                        ) : null}
                        {acct && hasPerm("referral.users.level_override") ? (
                          <Button
                            size="sm"
                            variant="outline"
                            className="cta-btn-outline hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                            onClick={() => {
                              setOverrideTarget(acct);
                              setOverrideLevel(String(acct.currentLevel));
                              setOverridePolicy(acct.manualOverride?.policy || "minimum_floor");
                              setOverrideReason("");
                            }}
                          >
                            Manage Commission Level
                          </Button>
                        ) : null}
                        <Button
                          size="sm"
                          variant="outline"
                          className="cta-btn-outline gap-1 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                          onClick={() => {
                            setUserDrawerOpen(false);
                            navigate(
                              `/admin/referrals/referrals-commissions?tab=tracking&q=${encodeURIComponent(
                                email || userId
                              )}`
                            );
                          }}
                        >
                          View Referral History <ExternalLink className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </section>
                  </div>
                );
              })()
            ) : null}
          </SheetContent>
        </Sheet>

        {/* ── SUSPEND ACCOUNT MODAL ──────────────────────────────────────────── */}
        <ConfirmReasonDialog
          open={Boolean(suspendTarget)}
          onOpenChange={(o) => !o && setSuspendTarget(null)}
          title="Suspend Referral Account"
          description={`Suspend ${suspendTarget?.fullName || suspendTarget?.email || "this account"}. Referral links and new commissions pause while historical referral relationships, commissions, and ledger entries are preserved.`}
          confirmLabel="Suspend Account"
          destructive
          confirmClassName="cta-btn bg-gradient-to-r from-rose-500 to-red-600 text-white border-0 shadow-md shadow-rose-500/30 hover:shadow-lg hover:shadow-rose-500/45 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
          reasonRequired
          busy={busy}
          onConfirm={handleConfirmSuspend}
        />

        {/* ── REACTIVATE ACCOUNT MODAL (WITH VERIFIED ELIGIBILITY & RISK CHECK) ─ */}
        <ConfirmReasonDialog
          open={Boolean(reactivateTarget)}
          onOpenChange={(o) => !o && setReactivateTarget(null)}
          title="Reactivate Referral Account"
          description={
            reactivateCheckLoading
              ? "Checking verified subscription eligibility and unresolved risk alerts..."
              : `Subscription: ${
                  reactivateCheckData?.subscription?.plan || reactivateTarget?.subscriptionPlan || "unknown"
                } (${
                  reactivateCheckData?.subscription?.isPaidEligible ? "Eligible" : "Ineligible"
                }) · Open risk alerts: ${
                  (reactivateCheckData?.riskAlerts || []).filter((r: any) =>
                    ["open", "investigating", "escalated"].includes(r.status)
                  ).length
                }. Enter audit reason to confirm reactivation.`
          }
          confirmLabel="Confirm Reactivation"
          confirmClassName="cta-btn bg-gradient-to-r from-emerald-500 to-teal-600 text-white border-0 shadow-md shadow-emerald-500/30 hover:shadow-lg hover:shadow-emerald-500/45 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
          reasonRequired
          busy={busy || reactivateCheckLoading}
          onConfirm={handleConfirmReactivate}
        />

        {/* ── MANUAL LEVEL OVERRIDE DIALOG ───────────────────────────────────── */}
        <Dialog open={Boolean(overrideTarget)} onOpenChange={(o) => !o && setOverrideTarget(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Manage Commission Level</DialogTitle>
              <DialogDescription>
                Partner: {overrideTarget?.fullName || overrideTarget?.email} (Auto-calculated: Level{" "}
                {overrideTarget?.autoCalculatedLevel}).
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-3 py-2 text-xs">
              <div>
                <label className="font-semibold block mb-1">Commission Level (L1–L5)</label>
                <Select value={overrideLevel} onValueChange={setOverrideLevel}>
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1">Level 1</SelectItem>
                    <SelectItem value="2">Level 2</SelectItem>
                    <SelectItem value="3">Level 3</SelectItem>
                    <SelectItem value="4">Level 4</SelectItem>
                    <SelectItem value="5">Level 5</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="font-semibold block mb-1">Override Policy</label>
                <Select
                  value={overridePolicy}
                  onValueChange={(v) => setOverridePolicy(v as "minimum_floor" | "locked")}
                >
                  <SelectTrigger className="h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="minimum_floor">Minimum Floor (allows automatic upgrades)</SelectItem>
                    <SelectItem value="locked">Locked (fixed at selected level)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="font-semibold block mb-1">Mandatory Audit Reason *</label>
                <Textarea
                  rows={3}
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder="Enter clear audit justification..."
                  className="text-xs"
                />
              </div>
              {overrideTarget?.manualOverride ? (
                <div className="pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="cta-btn-outline hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                    onClick={() => {
                      const target = overrideTarget;
                      setOverrideTarget(null);
                      setRestoreAutoTarget(target);
                    }}
                  >
                    Restore Automatic Progression Instead
                  </Button>
                </div>
              ) : null}
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                className="cta-btn-outline hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                onClick={() => setOverrideTarget(null)}
                disabled={busy}
              >
                Cancel
              </Button>
              <Button
                className="cta-btn bg-gradient-to-r from-sky-500 to-blue-600 text-white border-0 shadow-md shadow-sky-500/30 hover:shadow-lg hover:shadow-sky-500/45 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
                onClick={handleApplyOverride}
                disabled={busy || !overrideReason.trim()}
              >
                {busy ? "Saving..." : "Apply Level Override"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <ConfirmReasonDialog
          open={Boolean(restoreAutoTarget)}
          onOpenChange={(o) => !o && setRestoreAutoTarget(null)}
          title="Restore Automatic Level Progression"
          description={`Remove manual override for ${
            restoreAutoTarget?.fullName || restoreAutoTarget?.email
          } and recalculate from ${restoreAutoTarget?.qualifiedDirectReferrals ?? 0} qualified direct referrals.`}
          confirmClassName="cta-btn bg-gradient-to-r from-sky-500 to-blue-600 text-white border-0 shadow-md shadow-sky-500/30 hover:shadow-lg hover:shadow-sky-500/45 hover:-translate-y-0.5 active:scale-[0.98] transition-all duration-200"
          reasonRequired
          busy={busy}
          onConfirm={handleRestoreAutoLevel}
        />
      </PanelLayout>
    </AdminGuard>
  );
};

export default AdminApplicationsAndUsersPage;

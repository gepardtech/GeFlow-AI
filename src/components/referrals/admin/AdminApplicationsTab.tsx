import React, { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Search, ShieldCheck, ShieldAlert, GitBranch, KeyRound, Check, X, Ban, RotateCcw } from "lucide-react";
import { formatDateTime, formatMoney, statusToneClass } from "./AdminReferralTypes";

interface Props {
  section: "applications" | "users" | "network" | "codes";
  applications: any[];
  users: any[];
  attributions: any[];
  codeRequests: any[];
  onReviewApplication: (userId: string, action: string, reason?: string) => Promise<void>;
  onOverrideLevel: (userId: string, level: number | null, reason: string) => Promise<void>;
  onSyncPlan: (userId: string, planType: string) => Promise<void>;
  onToggleCode: (userId: string, codeActive: boolean) => Promise<void>;
  onReassignAttribution: (referredUserId: string, newReferrer: string, reason: string) => Promise<void>;
  onReviewCodeRequest: (requestId: string, action: "approve" | "reject", reason?: string) => Promise<void>;
}

export const AdminApplicationsTab: React.FC<Props> = ({
  section,
  applications,
  users,
  attributions,
  codeRequests,
  onReviewApplication,
  onOverrideLevel,
  onSyncPlan,
  onToggleCode,
  onReassignAttribution,
  onReviewCodeRequest,
}) => {
  const [appFilter, setAppFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [actionReason, setActionReason] = useState("");
  const [selectedAppUser, setSelectedAppUser] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Level override inline state
  const [overrideUserId, setOverrideUserId] = useState<string>("");
  const [overrideLevel, setOverrideLevel] = useState<string>("");
  const [overrideReason, setOverrideReason] = useState<string>("");

  // Network inspection & attribution reassignment
  const [inspectedUserId, setInspectedUserId] = useState<string>("");
  const [reassignTargetUser, setReassignTargetUser] = useState("");
  const [reassignNewReferrer, setReassignNewReferrer] = useState("");
  const [reassignReason, setReassignReason] = useState("");

  const filteredApps = useMemo(() => {
    return applications.filter((a) => {
      if (appFilter !== "all" && a.status !== appFilter) return false;
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        a.email?.toLowerCase().includes(q) ||
        a.fullName?.toLowerCase().includes(q) ||
        a.userId?.toLowerCase().includes(q) ||
        a.desiredCustomCode?.toLowerCase().includes(q)
      );
    });
  }, [applications, appFilter, searchQuery]);

  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      return (
        u.userId?.toLowerCase().includes(q) ||
        u.email?.toLowerCase().includes(q) ||
        u.fullName?.toLowerCase().includes(q) ||
        u.referralCode?.toLowerCase().includes(q) ||
        u.subscriptionPlan?.toLowerCase().includes(q)
      );
    });
  }, [users, searchQuery]);

  const inspectedProfile = useMemo(
    () => users.find((u) => u.userId === inspectedUserId) || null,
    [users, inspectedUserId]
  );

  const inspectedDownline = useMemo(() => {
    if (!inspectedUserId) return [];
    return attributions.filter((a) => a.referrerUserId === inspectedUserId);
  }, [attributions, inspectedUserId]);

  const handleAppAction = async (userId: string, action: string) => {
    setBusyId(userId);
    try {
      await onReviewApplication(userId, action, actionReason || undefined);
      setActionReason("");
      setSelectedAppUser(null);
    } finally {
      setBusyId(null);
    }
  };

  if (section === "applications") {
    return (
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            {["all", "pending", "under_review", "approved", "rejected", "suspended", "revoked"].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setAppFilter(st)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                  appFilter === st
                    ? "bg-foreground text-background border-foreground"
                    : "bg-card text-muted-foreground border-border hover:text-foreground"
                }`}
              >
                {st === "all" ? `All (${applications.length})` : st.replace("_", " ").toUpperCase()}
              </button>
            ))}
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search applicant..."
              className="pl-8 h-9 text-xs"
            />
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/50 border-b border-border text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="py-3 px-4">Applicant</th>
                  <th className="py-3 px-4">Plan</th>
                  <th className="py-3 px-4">Channel &amp; Desired Code</th>
                  <th className="py-3 px-4">AI Screening (REF-AGT-001)</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Submitted</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredApps.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-muted-foreground">
                      No referral applications match this filter.
                    </td>
                  </tr>
                ) : (
                  filteredApps.map((app) => (
                    <tr key={app.id} className="hover:bg-muted/30 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-foreground">{app.fullName || app.email}</div>
                        <div className="text-[11px] text-muted-foreground font-mono">{app.email}</div>
                      </td>
                      <td className="py-3 px-4 uppercase font-bold text-foreground">{app.subscriptionPlan}</td>
                      <td className="py-3 px-4">
                        <div className="text-foreground">{app.promotionChannel || "General"}</div>
                        {app.desiredCustomCode && (
                          <div className="text-[11px] font-mono text-primary mt-0.5">Code: {app.desiredCustomCode}</div>
                        )}
                      </td>
                      <td className="py-3 px-4 max-w-xs">
                        <div className="font-medium text-foreground">
                          Risk {app.aiRiskScore ?? 0}/100 · {app.aiRecommendedDecision || "recommend_approve"}
                        </div>
                        <div className="text-[11px] text-muted-foreground truncate">{app.aiScreeningSummary}</div>
                      </td>
                      <td className="py-3 px-4">
                        <span className={`inline-flex px-2 py-0.5 rounded-md text-[11px] font-semibold border ${statusToneClass(app.status)}`}>
                          {app.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-muted-foreground whitespace-nowrap">
                        {formatDateTime(app.submittedAt || app.createdAt)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5 justify-end">
                          {["pending", "under_review", "rejected"].includes(app.status) && (
                            <Button
                              size="sm"
                              disabled={busyId === app.userId}
                              onClick={() => handleAppAction(app.userId, "approve")}
                              className="h-7 px-2.5 text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white whitespace-nowrap shrink-0"
                            >
                              <Check className="w-3 h-3 mr-1" /> Approve
                            </Button>
                          )}
                          {app.status === "pending" && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busyId === app.userId}
                              onClick={() => handleAppAction(app.userId, "under_review")}
                              className="h-7 px-2.5 text-[11px] whitespace-nowrap shrink-0"
                            >
                              Under Review
                            </Button>
                          )}
                          {["pending", "under_review"].includes(app.status) && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busyId === app.userId}
                              onClick={() => setSelectedAppUser(selectedAppUser === app.userId ? null : app.userId)}
                              className="h-7 px-2.5 text-[11px] text-rose-600 border-rose-500/30 whitespace-nowrap shrink-0"
                            >
                              <X className="w-3 h-3 mr-1" /> Reject
                            </Button>
                          )}
                          {["approved", "restored"].includes(app.status) && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busyId === app.userId}
                              onClick={() => setSelectedAppUser(selectedAppUser === app.userId ? null : app.userId)}
                              className="h-7 px-2.5 text-[11px] text-amber-600 border-amber-500/30 whitespace-nowrap shrink-0"
                            >
                              <Ban className="w-3 h-3 mr-1" /> Suspend / Revoke
                            </Button>
                          )}
                          {app.status === "suspended" && (
                            <Button
                              size="sm"
                              disabled={busyId === app.userId}
                              onClick={() => handleAppAction(app.userId, "restore")}
                              className="h-7 px-2.5 text-[11px] bg-sky-600 hover:bg-sky-700 text-white whitespace-nowrap shrink-0"
                            >
                              <RotateCcw className="w-3 h-3 mr-1" /> Restore
                            </Button>
                          )}
                        </div>
                        {selectedAppUser === app.userId && (
                          <div className="mt-2 p-2.5 rounded-xl bg-muted/60 border border-border text-left space-y-2">
                            <Input
                              value={actionReason}
                              onChange={(e) => setActionReason(e.target.value)}
                              placeholder="Enter audit reason (required)..."
                              className="h-8 text-xs"
                            />
                            <div className="flex items-center justify-end gap-1.5">
                              {["pending", "under_review"].includes(app.status) ? (
                                <Button
                                  size="sm"
                                  disabled={!actionReason.trim()}
                                  onClick={() => handleAppAction(app.userId, "reject")}
                                  className="h-7 px-2.5 text-[11px] bg-rose-600 hover:bg-rose-700 text-white"
                                >
                                  Confirm Reject
                                </Button>
                              ) : (
                                <>
                                  <Button
                                    size="sm"
                                    disabled={!actionReason.trim()}
                                    onClick={() => handleAppAction(app.userId, "suspend")}
                                    className="h-7 px-2.5 text-[11px] bg-amber-600 hover:bg-amber-700 text-white"
                                  >
                                    Suspend
                                  </Button>
                                  <Button
                                    size="sm"
                                    disabled={!actionReason.trim()}
                                    onClick={() => handleAppAction(app.userId, "revoke")}
                                    className="h-7 px-2.5 text-[11px] bg-rose-600 hover:bg-rose-700 text-white"
                                  >
                                    Revoke Permanently
                                  </Button>
                                </>
                              )}
                            </div>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  if (section === "users") {
    return (
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            Manage referrer eligibility, plan sync, level overrides (Levels 1–5), and code status across all participants.
          </p>
          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search user, code, plan..."
              className="pl-8 h-9 text-xs"
            />
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/50 border-b border-border text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th className="py-3 px-4">Referrer</th>
                  <th className="py-3 px-4">Plan</th>
                  <th className="py-3 px-4">Level &amp; Qualified</th>
                  <th className="py-3 px-4">Code</th>
                  <th className="py-3 px-4">Earned / Avail</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredUsers.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-muted-foreground">
                      No referral profiles found.
                    </td>
                  </tr>
                ) : (
                  filteredUsers.map((u) => (
                    <tr key={u.userId} className="hover:bg-muted/30 transition-colors">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-foreground">{u.fullName || u.email || u.userId}</div>
                        <div className="text-[11px] font-mono text-muted-foreground">{u.email || u.userId}</div>
                      </td>
                      <td className="py-3 px-4">
                        <select
                          value={u.subscriptionPlan}
                          onChange={(e) => onSyncPlan(u.userId, e.target.value)}
                          className="h-7 px-2 rounded-md border border-border bg-background text-xs font-semibold uppercase"
                        >
                          <option value="free">FREE</option>
                          <option value="monthly">MONTHLY</option>
                          <option value="yearly">YEARLY</option>
                          <option value="lifetime">LIFETIME</option>
                        </select>
                      </td>
                      <td className="py-3 px-4 tabular-nums">
                        <div className="font-semibold text-foreground">
                          Level {u.manualLevelOverride || u.currentLevel}
                          {u.manualLevelOverride ? " (Override)" : ""}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {u.qualifiedDirectReferrals || 0} qualified · {u.totalDirectReferrals || 0} signups
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono">
                        <div className="font-bold text-foreground">{u.referralCode}</div>
                        <div className="text-[11px] text-muted-foreground">{u.codeActive ? "Active" : "Paused"}</div>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums">
                        <div className="font-semibold text-foreground">{formatMoney(u.totalEarned)}</div>
                        <div className="text-[11px] text-emerald-600 dark:text-emerald-400">
                          Avail: {formatMoney(u.wallet?.availableBalance)}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <span className={`inline-flex px-2 py-0.5 rounded-md text-[11px] font-semibold border ${statusToneClass(u.status)}`}>
                          {u.status}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => onToggleCode(u.userId, !u.codeActive)}
                            className="h-7 px-2.5 text-[11px] whitespace-nowrap shrink-0"
                          >
                            {u.codeActive ? "Pause Code" : "Enable Code"}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setOverrideUserId(overrideUserId === u.userId ? "" : u.userId);
                              setOverrideLevel(String(u.manualLevelOverride || ""));
                            }}
                            className="h-7 px-2.5 text-[11px] whitespace-nowrap shrink-0"
                          >
                            Level Override
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {overrideUserId && (
          <div className="p-4 rounded-2xl border border-border bg-card flex flex-col sm:flex-row items-end gap-3">
            <div className="flex-1 space-y-1 w-full">
              <Label className="text-xs">Manual Level Override for {overrideUserId}</Label>
              <select
                value={overrideLevel}
                onChange={(e) => setOverrideLevel(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-border bg-background text-xs"
              >
                <option value="">Auto-Calculated (Clear Override)</option>
                <option value="1">Level 1</option>
                <option value="2">Level 2</option>
                <option value="3">Level 3</option>
                <option value="4">Level 4</option>
                <option value="5">Level 5</option>
              </select>
            </div>
            <div className="flex-1 space-y-1 w-full">
              <Label className="text-xs">Audit Reason</Label>
              <Input
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="Reason for overriding tier..."
                className="h-9 text-xs"
              />
            </div>
            <Button
              size="sm"
              onClick={async () => {
                await onOverrideLevel(
                  overrideUserId,
                  overrideLevel ? Number(overrideLevel) : null,
                  overrideReason || "Admin level adjustment"
                );
                setOverrideUserId("");
                setOverrideReason("");
              }}
              className="h-9 px-4 text-xs whitespace-nowrap shrink-0"
            >
              Save Level
            </Button>
          </div>
        )}
      </div>
    );
  }

  if (section === "network") {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-5 rounded-2xl border border-border bg-card space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-foreground">
              <GitBranch className="w-4 h-4 text-primary" /> Inspect Referrer Direct Tree
            </div>
            <select
              value={inspectedUserId}
              onChange={(e) => setInspectedUserId(e.target.value)}
              className="w-full h-9 px-3 rounded-lg border border-border bg-background text-xs"
            >
              <option value="">Select a referrer account...</option>
              {users.map((u) => (
                <option key={u.userId} value={u.userId}>
                  {u.fullName || u.email || u.userId} ({u.referralCode} · {u.subscriptionPlan.toUpperCase()})
                </option>
              ))}
            </select>

            {inspectedProfile && (
              <div className="pt-2 space-y-2 text-xs">
                <div className="flex items-center justify-between text-muted-foreground border-b border-border pb-2">
                  <span>Active Policy: <strong className="text-foreground uppercase">{inspectedProfile.subscriptionPlan}</strong></span>
                  <span>Direct Referrals: <strong className="text-foreground font-mono">{inspectedDownline.length}</strong></span>
                </div>
                {inspectedDownline.length === 0 ? (
                  <p className="text-muted-foreground py-3">No direct referrals attributed to this user yet.</p>
                ) : (
                  <div className="space-y-1.5 max-h-60 overflow-y-auto">
                    {inspectedDownline.map((a) => (
                      <div key={a.id} className="flex items-center justify-between py-1.5 px-2.5 rounded-lg bg-muted/40">
                        <div>
                          <div className="font-mono font-semibold text-foreground">{a.referredEmail || a.referredUserId}</div>
                          <div className="text-[11px] text-muted-foreground">Source: {a.source} · {formatDateTime(a.attributedAt)}</div>
                        </div>
                        <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${statusToneClass(a.attributionStatus)}`}>
                          {a.attributionStatus}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="p-5 rounded-2xl border border-border bg-card space-y-3">
            <div className="flex items-center gap-2 text-sm font-bold text-foreground">
              <ShieldAlert className="w-4 h-4 text-amber-500" /> Admin Attribution Correction
            </div>
            <p className="text-xs text-muted-foreground">
              Reassign a locked referral attribution only with mandatory audit justification. Circular loops and self-referrals remain blocked.
            </p>
            <div className="space-y-2.5">
              <div>
                <Label className="text-[11px]">Referred User ID</Label>
                <Input
                  value={reassignTargetUser}
                  onChange={(e) => setReassignTargetUser(e.target.value)}
                  placeholder="usr_..."
                  className="h-9 text-xs font-mono mt-1"
                />
              </div>
              <div>
                <Label className="text-[11px]">New Referrer Code or User ID</Label>
                <Input
                  value={reassignNewReferrer}
                  onChange={(e) => setReassignNewReferrer(e.target.value)}
                  placeholder="e.g. ALICE100"
                  className="h-9 text-xs font-mono mt-1"
                />
              </div>
              <div>
                <Label className="text-[11px]">Mandatory Reason</Label>
                <Input
                  value={reassignReason}
                  onChange={(e) => setReassignReason(e.target.value)}
                  placeholder="Verified support ticket #..."
                  className="h-9 text-xs mt-1"
                />
              </div>
              <Button
                size="sm"
                disabled={!reassignTargetUser.trim() || !reassignNewReferrer.trim() || reassignReason.trim().length < 5}
                onClick={async () => {
                  await onReassignAttribution(reassignTargetUser.trim(), reassignNewReferrer.trim(), reassignReason.trim());
                  setReassignTargetUser("");
                  setReassignNewReferrer("");
                  setReassignReason("");
                }}
                className="h-9 px-4 text-xs"
              >
                Reassign Attribution
              </Button>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-card overflow-hidden">
          <div className="px-4 py-3 border-b border-border text-xs font-bold text-foreground">
            All Locked Referral Attributions ({attributions.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/50 border-b border-border text-[11px] font-semibold uppercase text-muted-foreground">
                <tr>
                  <th className="py-2.5 px-4">Referred User</th>
                  <th className="py-2.5 px-4">Referrer</th>
                  <th className="py-2.5 px-4">Code Used</th>
                  <th className="py-2.5 px-4">Source</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {attributions.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-muted-foreground">No attributions recorded yet.</td>
                  </tr>
                ) : (
                  attributions.map((a) => (
                    <tr key={a.id}>
                      <td className="py-2.5 px-4 font-mono">{a.referredEmail || a.referredUserId}</td>
                      <td className="py-2.5 px-4 font-mono">{a.referrerUserId}</td>
                      <td className="py-2.5 px-4 font-mono font-bold">{a.referralCode}</td>
                      <td className="py-2.5 px-4">{a.source}</td>
                      <td className="py-2.5 px-4">
                        <span className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${statusToneClass(a.attributionStatus)}`}>
                          {a.attributionStatus}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-muted-foreground">{formatDateTime(a.attributedAt)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // section === "codes"
  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-border bg-card overflow-hidden">
        <div className="px-4 py-3 border-b border-border flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-bold text-foreground">
            <KeyRound className="w-4 h-4 text-primary" /> Custom Referral Code Requests ({codeRequests.length})
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-muted/50 border-b border-border text-[11px] font-semibold uppercase text-muted-foreground">
              <tr>
                <th className="py-2.5 px-4">User ID</th>
                <th className="py-2.5 px-4">Current Code</th>
                <th className="py-2.5 px-4">Requested Code</th>
                <th className="py-2.5 px-4">Reason</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Review</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {codeRequests.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-muted-foreground">
                    No custom referral code requests submitted yet.
                  </td>
                </tr>
              ) : (
                codeRequests.map((cr) => (
                  <tr key={cr.id}>
                    <td className="py-2.5 px-4 font-mono">{cr.userId}</td>
                    <td className="py-2.5 px-4 font-mono text-muted-foreground">{cr.currentCode}</td>
                    <td className="py-2.5 px-4 font-mono font-bold text-foreground">{cr.requestedCode}</td>
                    <td className="py-2.5 px-4 text-muted-foreground">{cr.reason || "—"}</td>
                    <td className="py-2.5 px-4">
                      <span className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${statusToneClass(cr.status)}`}>
                        {cr.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      {cr.status === "pending" ? (
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            size="sm"
                            onClick={() => onReviewCodeRequest(cr.id, "approve")}
                            className="h-7 px-2.5 text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white"
                          >
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => onReviewCodeRequest(cr.id, "reject", "Requested vanity code rejected")}
                            className="h-7 px-2.5 text-[11px] text-rose-600 border-rose-500/30"
                          >
                            Reject
                          </Button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">
                          {cr.reviewedBy ? `By ${cr.reviewedBy}` : "Completed"}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-card overflow-hidden">
        <div className="px-4 py-3 border-b border-border text-xs font-bold text-foreground">
          Active Codes &amp; Referral Links ({users.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-muted/50 border-b border-border text-[11px] font-semibold uppercase text-muted-foreground">
              <tr>
                <th className="py-2.5 px-4">Owner</th>
                <th className="py-2.5 px-4">Code</th>
                <th className="py-2.5 px-4">Link</th>
                <th className="py-2.5 px-4">Previous Codes</th>
                <th className="py-2.5 px-4 text-right">Toggle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {users.map((u) => (
                <tr key={u.userId}>
                  <td className="py-2.5 px-4 font-medium">{u.fullName || u.email || u.userId}</td>
                  <td className="py-2.5 px-4 font-mono font-bold">{u.referralCode}</td>
                  <td className="py-2.5 px-4 font-mono text-[11px] text-muted-foreground truncate max-w-xs">{u.referralLink}</td>
                  <td className="py-2.5 px-4 font-mono text-[11px] text-muted-foreground">
                    {(u.previousCodes || []).join(", ") || "—"}
                  </td>
                  <td className="py-2.5 px-4 text-right">
                    <Button size="sm" variant="outline" onClick={() => onToggleCode(u.userId, !u.codeActive)} className="h-7 text-[11px]">
                      {u.codeActive ? "Pause" : "Activate"}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

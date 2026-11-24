import React, { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Bot, Play, ShieldAlert, Download, Settings, ScrollText, Save } from "lucide-react";
import { ReferralProgramSettings, formatDateTime, formatMoney, statusToneClass } from "./AdminReferralTypes";

interface Props {
  section: "agents" | "fraud" | "reports" | "settings" | "audit";
  agents: any[];
  agentLogs: any[];
  automationJobs: any[];
  riskFlags: any[];
  reports: any;
  settings: ReferralProgramSettings | null;
  auditLogs: any[];
  onToggleAgent: (agentId: string, enabled: boolean) => Promise<void>;
  onRunAgent: (agentId: string) => Promise<void>;
  onRunAutomation: (jobType: string) => Promise<void>;
  onResolveRiskFlag: (flagId: string, notes: string) => Promise<void>;
  onSaveSettings: (updated: ReferralProgramSettings) => Promise<void>;
}

export const AdminAgentsRiskReportsTab: React.FC<Props> = ({
  section,
  agents,
  agentLogs,
  automationJobs,
  riskFlags,
  reports,
  settings,
  auditLogs,
  onToggleAgent,
  onRunAgent,
  onRunAutomation,
  onResolveRiskFlag,
  onSaveSettings,
}) => {
  const [settingsDraft, setSettingsDraft] = useState<ReferralProgramSettings | null>(null);
  const [reservedInput, setReservedInput] = useState("");
  const [holidaysInput, setHolidaysInput] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);

  const [resolveNotes, setResolveNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    if (settings) {
      setSettingsDraft(JSON.parse(JSON.stringify(settings)));
      setReservedInput((settings.reservedCodes || []).join(", "));
      setHolidaysInput((settings.publicHolidays || []).join(", "));
    }
  }, [settings]);

  if (section === "agents") {
    return (
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="text-sm font-bold text-foreground">Dedicated Referral AI Agents &amp; Automation</div>
            <p className="text-xs text-muted-foreground">
              Registered in GeFlow Agent Registry and executed exclusively through the permission-enforced Tool Gateway.
            </p>
          </div>
          <Button size="sm" onClick={() => onRunAutomation("all")} className="h-9 px-4 text-xs gap-1.5 whitespace-nowrap shrink-0">
            <Play className="w-3.5 h-3.5" /> Run Full Automation Sweep
          </Button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {agents.map((ag) => (
            <div key={ag.agentId} className="p-5 rounded-2xl border border-border bg-card space-y-3 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Bot className="w-4 h-4 text-primary" />
                    <span className="font-mono text-xs font-bold text-foreground">{ag.agentId}</span>
                  </div>
                  <Switch checked={Boolean(ag.enabledByPolicy)} onCheckedChange={(v) => onToggleAgent(ag.agentId, v)} />
                </div>
                <div className="text-sm font-bold text-foreground">{ag.name}</div>
                <p className="text-xs text-muted-foreground leading-relaxed">{ag.description}</p>
                {ag.lastRunSummary && (
                  <div className="p-2.5 rounded-xl bg-muted/50 border border-border text-[11px] text-foreground">
                    {ag.lastRunSummary}
                  </div>
                )}
              </div>
              <div className="pt-2 border-t border-border flex items-center justify-between text-[11px] text-muted-foreground">
                <span>Runs: {ag.totalRunsCount || 0}</span>
                <Button size="sm" variant="outline" onClick={() => onRunAgent(ag.agentId)} className="h-7 px-3 text-[11px] gap-1">
                  <Play className="w-3 h-3" /> Execute Now
                </Button>
              </div>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl border border-border bg-card overflow-hidden">
            <div className="px-4 py-3 border-b border-border text-xs font-bold text-foreground">
              Agent Execution Logs ({agentLogs.length})
            </div>
            <div className="divide-y divide-border max-h-72 overflow-y-auto">
              {agentLogs.length === 0 ? (
                <div className="py-8 text-center text-xs text-muted-foreground">No agent executions yet.</div>
              ) : (
                agentLogs.map((log) => (
                  <div key={log.id} className="p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-bold text-foreground">{log.agentId} · {log.action}</span>
                      <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${statusToneClass(log.status)}`}>
                        {log.status}
                      </span>
                    </div>
                    <div className="text-muted-foreground">{log.summary}</div>
                    <div className="text-[10px] font-mono text-muted-foreground">{formatDateTime(log.createdAt)} · {log.durationMs}ms</div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-card overflow-hidden">
            <div className="px-4 py-3 border-b border-border text-xs font-bold text-foreground">
              Scheduled Automation Runs ({automationJobs.length})
            </div>
            <div className="divide-y divide-border max-h-72 overflow-y-auto">
              {automationJobs.length === 0 ? (
                <div className="py-8 text-center text-xs text-muted-foreground">No scheduled automation runs logged yet.</div>
              ) : (
                automationJobs.map((job) => (
                  <div key={job.id} className="p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-foreground">{job.jobType.replace(/_/g, " ").toUpperCase()}</span>
                      <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${statusToneClass(job.status)}`}>
                        {job.status}
                      </span>
                    </div>
                    <div className="text-muted-foreground">{job.summary}</div>
                    <div className="text-[10px] font-mono text-muted-foreground">{formatDateTime(job.completedAt || job.startedAt)}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (section === "fraud") {
    return (
      <div className="rounded-2xl border border-border bg-card overflow-hidden">
        <div className="px-4 py-3 border-b border-border flex items-center gap-2 text-xs font-bold text-foreground">
          <ShieldAlert className="w-4 h-4 text-rose-500" /> Fraud &amp; Risk Flags ({riskFlags.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-muted/50 border-b border-border text-[11px] font-semibold uppercase text-muted-foreground">
              <tr>
                <th className="py-3 px-4">Type &amp; Severity</th>
                <th className="py-3 px-4">User ID</th>
                <th className="py-3 px-4">Details</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Resolution</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {riskFlags.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-muted-foreground">
                    Zero fraud or self-referral flags recorded.
                  </td>
                </tr>
              ) : (
                riskFlags.map((f) => (
                  <tr key={f.id}>
                    <td className="py-3 px-4">
                      <div className="font-semibold uppercase text-foreground">{f.riskType.replace(/_/g, " ")}</div>
                      <span className={`inline-flex mt-1 px-2 py-0.5 rounded text-[10px] font-semibold border ${statusToneClass(f.riskSeverity)}`}>
                        {f.riskSeverity}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono">{f.userId}</td>
                    <td className="py-3 px-4 text-muted-foreground max-w-sm">{f.description}</td>
                    <td className="py-3 px-4">
                      <span className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${statusToneClass(f.status)}`}>
                        {f.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      {f.status !== "resolved" ? (
                        <div className="inline-flex items-center gap-1.5">
                          <Input
                            value={resolveNotes[f.id] || ""}
                            onChange={(e) => setResolveNotes({ ...resolveNotes, [f.id]: e.target.value })}
                            placeholder="Resolution notes..."
                            className="h-7 w-40 text-xs"
                          />
                          <Button
                            size="sm"
                            onClick={() => onResolveRiskFlag(f.id, resolveNotes[f.id] || "Reviewed and resolved by admin")}
                            className="h-7 px-2.5 text-[11px]"
                          >
                            Resolve
                          </Button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">Resolved {formatDateTime(f.resolvedAt)}</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (section === "reports") {
    const levelRows = reports?.levelBreakdown ? Object.entries(reports.levelBreakdown) : [];
    return (
      <div className="space-y-5">
        <div className="p-4 rounded-2xl border border-border bg-card flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-bold text-foreground">Referral Program Reports &amp; Exports</div>
            <p className="text-xs text-muted-foreground">Export real verified ledger datasets in CSV or Excel XLSX format.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(["commissions", "withdrawals", "referrers"] as const).map((ds) => (
              <React.Fragment key={ds}>
                <a
                  href={`/api/admin/referrals/reports/export?dataset=${ds}&format=csv`}
                  download
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background hover:bg-muted text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" /> {ds.toUpperCase()} CSV
                </a>
                <a
                  href={`/api/admin/referrals/reports/export?dataset=${ds}&format=xlsx`}
                  download
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border bg-background hover:bg-muted text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" /> {ds.toUpperCase()} XLSX
                </a>
              </React.Fragment>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-4 rounded-2xl border border-border bg-card">
            <div className="text-xs text-muted-foreground">Monthly Plan Referrer Payouts</div>
            <div className="text-xl font-bold font-mono tabular-nums mt-1">{formatMoney(reports?.monthlyCommissions)}</div>
          </div>
          <div className="p-4 rounded-2xl border border-border bg-card">
            <div className="text-xs text-muted-foreground">Yearly Plan Referrer Payouts</div>
            <div className="text-xl font-bold font-mono tabular-nums mt-1">{formatMoney(reports?.yearlyCommissions)}</div>
          </div>
          <div className="p-4 rounded-2xl border border-border bg-card">
            <div className="text-xs text-muted-foreground">Lifetime Plan Referrer Payouts</div>
            <div className="text-xl font-bold font-mono tabular-nums mt-1">{formatMoney(reports?.lifetimeCommissions)}</div>
          </div>
          <div className="p-4 rounded-2xl border border-border bg-card">
            <div className="text-xs text-muted-foreground">Total Reversed / Clawed Back</div>
            <div className="text-xl font-bold font-mono tabular-nums text-rose-600 mt-1">{formatMoney(reports?.reversedCommissions)}</div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-2xl border border-border bg-card overflow-hidden">
            <div className="px-4 py-3 border-b border-border text-xs font-bold text-foreground">Commission Volume by Referrer Level</div>
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/50 border-b border-border text-[11px] uppercase text-muted-foreground">
                <tr>
                  <th className="py-2.5 px-4">Level</th>
                  <th className="py-2.5 px-4">Transactions</th>
                  <th className="py-2.5 px-4 text-right">Total Commission</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border font-mono">
                {levelRows.map(([lvl, data]: any) => (
                  <tr key={lvl}>
                    <td className="py-2.5 px-4 font-bold">Level {lvl}</td>
                    <td className="py-2.5 px-4">{data.count}</td>
                    <td className="py-2.5 px-4 text-right font-bold">{formatMoney(data.totalAmount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="rounded-2xl border border-border bg-card overflow-hidden">
            <div className="px-4 py-3 border-b border-border text-xs font-bold text-foreground">Top Performing Referrers</div>
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/50 border-b border-border text-[11px] uppercase text-muted-foreground">
                <tr>
                  <th className="py-2.5 px-4">Referrer</th>
                  <th className="py-2.5 px-4">Plan / Level</th>
                  <th className="py-2.5 px-4">Qualified</th>
                  <th className="py-2.5 px-4 text-right">Total Earned</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(reports?.topReferrers || []).length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-muted-foreground">No referrer performance data yet.</td>
                  </tr>
                ) : (
                  (reports?.topReferrers || []).map((r: any) => (
                    <tr key={r.userId}>
                      <td className="py-2.5 px-4 font-medium">{r.fullName}</td>
                      <td className="py-2.5 px-4 uppercase font-mono text-[11px]">{r.subscriptionPlan} · L{r.currentLevel}</td>
                      <td className="py-2.5 px-4 font-mono">{r.qualifiedDirectReferrals}</td>
                      <td className="py-2.5 px-4 text-right font-mono font-bold">{formatMoney(r.totalEarned)}</td>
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

  if (section === "settings") {
    if (!settingsDraft) return <div className="p-8 text-xs text-muted-foreground">Loading settings...</div>;
    return (
      <div className="p-5 rounded-2xl border border-border bg-card space-y-5">
        <div className="flex items-center gap-2 text-sm font-bold text-foreground border-b border-border pb-3">
          <Settings className="w-4 h-4 text-primary" /> Referral Program Governance Settings
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {[
            { key: "programEnabled", label: "Referral Program Active", desc: "Master switch for all referral attribution & earnings" },
            { key: "allowMonthlyUsersToRefer", label: "Monthly Plan Can Refer", desc: "Allow Monthly subscribers to apply & earn" },
            { key: "allowYearlyUsersToRefer", label: "Yearly Plan Can Refer", desc: "Allow Yearly subscribers to apply & earn" },
            { key: "allowLifetimeUsersToRefer", label: "Lifetime Plan Can Refer", desc: "Allow Lifetime subscribers to apply & earn" },
            { key: "autoApproveEligibleApplications", label: "Auto-Approve Applications", desc: "Bypass manual review for risk-free paid applicants" },
            { key: "requireAdminApprovalForCustomCode", label: "Custom Code Approval", desc: "Require admin approval for vanity code changes" },
          ].map((item) => (
            <div key={item.key} className="flex items-center justify-between p-3 rounded-xl bg-muted/40 border border-border/60 gap-3">
              <div>
                <div className="text-xs font-semibold text-foreground">{item.label}</div>
                <div className="text-[11px] text-muted-foreground">{item.desc}</div>
              </div>
              <Switch
                checked={Boolean((settingsDraft as any)[item.key])}
                onCheckedChange={(v) => setSettingsDraft({ ...settingsDraft, [item.key]: v })}
              />
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <Label className="text-xs">Code Change Cooldown (Days)</Label>
            <Input
              type="number"
              min={0}
              value={settingsDraft.codeCooldownDays}
              onChange={(e) => setSettingsDraft({ ...settingsDraft, codeCooldownDays: Number(e.target.value) })}
              className="h-9 text-xs font-mono mt-1"
            />
          </div>
          <div>
            <Label className="text-xs">Attribution Window (Days)</Label>
            <Input
              type="number"
              min={1}
              value={settingsDraft.attributionWindowDays}
              onChange={(e) => setSettingsDraft({ ...settingsDraft, attributionWindowDays: Number(e.target.value) })}
              className="h-9 text-xs font-mono mt-1"
            />
          </div>
          <div>
            <Label className="text-xs">Platform Timezone (Monthly Withdrawal Quota &amp; SLA)</Label>
            <Input
              value={settingsDraft.platformTimezone}
              onChange={(e) => setSettingsDraft({ ...settingsDraft, platformTimezone: e.target.value })}
              placeholder="UTC or America/New_York"
              className="h-9 text-xs font-mono mt-1"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <Label className="text-xs">Reserved System Codes (Comma-separated)</Label>
            <Input
              value={reservedInput}
              onChange={(e) => setReservedInput(e.target.value)}
              className="h-9 text-xs font-mono mt-1"
            />
          </div>
          <div>
            <Label className="text-xs">Public Holidays for Working-Day SLA (YYYY-MM-DD, comma-separated)</Label>
            <Input
              value={holidaysInput}
              onChange={(e) => setHolidaysInput(e.target.value)}
              placeholder="2026-12-25, 2027-01-01"
              className="h-9 text-xs font-mono mt-1"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <Button
            disabled={savingSettings}
            onClick={async () => {
              setSavingSettings(true);
              try {
                await onSaveSettings({
                  ...settingsDraft,
                  reservedCodes: reservedInput
                    .split(",")
                    .map((s) => s.trim().toUpperCase())
                    .filter(Boolean),
                  publicHolidays: holidaysInput
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean),
                });
              } finally {
                setSavingSettings(false);
              }
            }}
            className="h-9 px-5 text-xs gap-1.5"
          >
            <Save className="w-3.5 h-3.5" /> {savingSettings ? "Saving..." : "Save Program Settings"}
          </Button>
        </div>
      </div>
    );
  }

  // section === "audit"
  return (
    <div className="rounded-2xl border border-border bg-card overflow-hidden">
      <div className="px-4 py-3 border-b border-border flex items-center gap-2 text-xs font-bold text-foreground">
        <ScrollText className="w-4 h-4 text-primary" /> Immutable Audit Logs ({auditLogs.length})
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-muted/50 border-b border-border text-[11px] font-semibold uppercase text-muted-foreground">
            <tr>
              <th className="py-2.5 px-4">Timestamp</th>
              <th className="py-2.5 px-4">Actor</th>
              <th className="py-2.5 px-4">Action</th>
              <th className="py-2.5 px-4">Entity</th>
              <th className="py-2.5 px-4">Details / Reason</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {auditLogs.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-muted-foreground">No audit events recorded yet.</td>
              </tr>
            ) : (
              auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="py-2.5 px-4 font-mono text-[11px] text-muted-foreground whitespace-nowrap">{formatDateTime(log.timestamp)}</td>
                  <td className="py-2.5 px-4 font-mono">{log.actorType}: {log.actorId}</td>
                  <td className="py-2.5 px-4 font-semibold text-foreground">{log.action}</td>
                  <td className="py-2.5 px-4 font-mono text-[11px]">{log.entityType} ({log.entityId})</td>
                  <td className="py-2.5 px-4 text-muted-foreground max-w-md truncate">
                    {log.reason || (log.newValues ? JSON.stringify(log.newValues) : "—")}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

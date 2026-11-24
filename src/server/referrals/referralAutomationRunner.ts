/**
 * GeFlow AI — Scheduled Referral Automation Runner (v2)
 *
 * Executes periodic deterministic jobs cleanly & idempotently:
 * 1. holding_period_release — moves matured pending commissions -> available balance
 * 2. level_progression_audit — evaluates active referrers for Level 1..5 promotions
 * 3. withdrawal_sla_monitor — flags active withdrawals exceeding 3 working days
 * 4. ledger_reconciliation — verifies exact 5-bucket double-entry wallet parity
 */

import crypto from "crypto";
import { referralStorage } from "./referralStorage";
import { referralAgentsService } from "./referralAgentsService";
import { referralService } from "./referralService";
import { ReferralAutomationJobRun } from "./referralTypes";

export type AutomationJobType =
  | "all"
  | "holding_period_release"
  | "level_progression_audit"
  | "withdrawal_sla_monitor"
  | "ledger_reconciliation";

let schedulerTimer: NodeJS.Timeout | null = null;

export async function runAutomationJob(
  jobType: AutomationJobType = "all",
  actorId = "scheduler"
): Promise<ReferralAutomationJobRun[]> {
  const results: ReferralAutomationJobRun[] = [];
  const asOfDate = new Date();

  const runSingle = async (
    type: ReferralAutomationJobRun["jobType"],
    fn: () => Promise<{ itemsProcessed: number; itemsAffected: number; summary: string; status?: "completed" | "failed" }>
  ) => {
    const startedAt = new Date().toISOString();
    const id = `job_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    try {
      const outcome = await fn();
      const record: ReferralAutomationJobRun = {
        id,
        jobType: type,
        jobName: type,
        triggeredBy: actorId === "scheduler" ? "scheduler" : "admin",
        status: outcome.status || "completed",
        startedAt,
        completedAt: new Date().toISOString(),
        itemsProcessed: outcome.itemsProcessed,
        itemsAffected: outcome.itemsAffected,
        itemsUpdated: outcome.itemsAffected,
        errors: [],
        summary: outcome.summary,
      };
      referralStorage.recordAutomationRun(record);
      results.push(record);
    } catch (err: any) {
      const record: ReferralAutomationJobRun = {
        id,
        jobType: type,
        jobName: type,
        triggeredBy: actorId === "scheduler" ? "scheduler" : "admin",
        status: "failed",
        startedAt,
        completedAt: new Date().toISOString(),
        itemsProcessed: 0,
        itemsAffected: 0,
        itemsUpdated: 0,
        errors: [err?.message || "Unknown error"],
        summary: "Automation job encountered an error.",
        errorMessage: err?.message || "Unknown error",
      };
      referralStorage.recordAutomationRun(record);
      results.push(record);
    }
  };

  if (jobType === "all" || jobType === "holding_period_release") {
    await runSingle("holding_period_release", async () => {
      const res = referralService.releaseMaturedCommissions(asOfDate);
      return {
        itemsProcessed: res.releasedCount,
        itemsAffected: res.releasedCount,
        summary: `Released ${res.releasedCount} matured commission(s) ($${(res.releasedAmountCents / 100).toFixed(2)}).`,
      };
    });
  }

  if (jobType === "all" || jobType === "level_progression_audit") {
    await runSingle("level_progression_audit", async () => {
      const res = await referralAgentsService.runReferralManagementAgent({ actorId });
      return {
        itemsProcessed: res.details.activeAudited || 0,
        itemsAffected: (res.details.upgradedCount || 0) + (res.details.screened?.length || 0),
        summary: res.log.summary,
      };
    });
  }

  if (jobType === "all" || jobType === "withdrawal_sla_monitor") {
    await runSingle("withdrawal_sla_monitor", async () => {
      const res = await referralAgentsService.runWithdrawalManagementAgent({ actorId, asOfDate });
      return {
        itemsProcessed: res.details.sla?.checked || 0,
        itemsAffected: res.details.sla?.breachedCount || 0,
        summary: res.log.summary,
      };
    });
  }

  if (jobType === "all" || jobType === "ledger_reconciliation") {
    await runSingle("ledger_reconciliation", async () => {
      const res = referralService.reconcileAllWallets();
      return {
        itemsProcessed: res.totalWallets,
        itemsAffected: res.unhealthyWallets,
        summary: `Reconciled ${res.totalWallets} wallet(s): ${res.healthyWallets} healthy, ${res.unhealthyWallets} variance(s).`,
      };
    });
  }

  return results;
}

export function startReferralAutomationScheduler(): void {
  if (process.env.VITEST || schedulerTimer) return;
  const intervalMs = 15 * 60 * 1000; // Every 15 minutes
  schedulerTimer = setInterval(() => {
    runAutomationJob("all", "scheduler").catch((err) => {
      console.warn("Referral automation sweep notice:", err?.message || err);
    });
  }, intervalMs);
  if (typeof schedulerTimer.unref === "function") {
    schedulerTimer.unref();
  }
}

export function stopReferralAutomationScheduler(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer);
    schedulerTimer = null;
  }
}

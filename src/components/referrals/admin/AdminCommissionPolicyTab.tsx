import React, { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Percent, Save, Tag, ArrowUpRight, Undo2 } from "lucide-react";
import {
  PlanLevelRule,
  ReferralCommissionPolicy,
  ReferralDiscountPolicy,
  formatDateTime,
  formatMoney,
  statusToneClass,
} from "./AdminReferralTypes";

interface Props {
  section: "levels" | "discounts" | "transactions";
  activePolicy: ReferralCommissionPolicy | null;
  discountPolicy: ReferralDiscountPolicy | null;
  transactions: any[];
  onSavePolicy: (payload: any) => Promise<void>;
  onSaveDiscountPolicy: (payload: ReferralDiscountPolicy) => Promise<void>;
  onReleaseCommission: (txId: string) => Promise<void>;
  onReverseCommission: (txId: string, reason: string) => Promise<void>;
}

export const AdminCommissionPolicyTab: React.FC<Props> = ({
  section,
  activePolicy,
  discountPolicy,
  transactions,
  onSavePolicy,
  onSaveDiscountPolicy,
  onReleaseCommission,
  onReverseCommission,
}) => {
  const [planTab, setPlanTab] = useState<"monthly" | "yearly" | "lifetime">("monthly");
  const [policyDraft, setPolicyDraft] = useState<ReferralCommissionPolicy | null>(null);
  const [changeReason, setChangeReason] = useState("");
  const [savingPolicy, setSavingPolicy] = useState(false);

  const [discountDraft, setDiscountDraft] = useState<ReferralDiscountPolicy | null>(null);
  const [savingDiscount, setSavingDiscount] = useState(false);

  const [txStatusFilter, setTxStatusFilter] = useState("all");

  useEffect(() => {
    if (activePolicy) setPolicyDraft(JSON.parse(JSON.stringify(activePolicy)));
  }, [activePolicy]);

  useEffect(() => {
    if (discountPolicy) setDiscountDraft(JSON.parse(JSON.stringify(discountPolicy)));
  }, [discountPolicy]);

  const updateRule = (
    tier: "monthly" | "yearly" | "lifetime",
    idx: number,
    patch: Partial<PlanLevelRule>
  ) => {
    if (!policyDraft) return;
    const next = { ...policyDraft };
    const rules = [...next[tier].rules];
    rules[idx] = { ...rules[idx], ...patch };
    next[tier] = { ...next[tier], rules };
    setPolicyDraft(next);
  };

  if (section === "levels") {
    if (!policyDraft) return <div className="p-8 text-xs text-muted-foreground">Loading commission policy...</div>;
    const currentTier = policyDraft[planTab];

    return (
      <div className="space-y-5">
        <div className="p-4 rounded-2xl border border-border bg-card flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="text-sm font-bold text-foreground">
              3-Plan Independent 5-Level Policy (Direct-Only Commission · Version {policyDraft.version})
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Commission rate is determined strictly by the referrer&apos;s own active paid plan (Monthly, Yearly, or Lifetime) and applied to the buyer&apos;s verified net paid amount. Free plan users earn $0.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {(["monthly", "yearly", "lifetime"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setPlanTab(t)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold uppercase border transition-colors whitespace-nowrap shrink-0 ${
                  planTab === t
                    ? "bg-foreground text-background border-foreground"
                    : "bg-background text-muted-foreground border-border hover:text-foreground"
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-border bg-card overflow-hidden">
          <div className="px-4 py-3 border-b border-border flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-bold uppercase text-foreground">
              <Percent className="w-4 h-4 text-primary" /> {planTab} Plan — 5-Level Commission Table
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-muted-foreground">Tier Enabled</span>
              <Switch
                checked={currentTier.enabled}
                onCheckedChange={(val) =>
                  setPolicyDraft({
                    ...policyDraft,
                    [planTab]: { ...currentTier, enabled: val },
                  })
                }
              />
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-muted/50 border-b border-border text-[11px] font-semibold uppercase text-muted-foreground">
                <tr>
                  <th className="py-3 px-4">Level</th>
                  <th className="py-3 px-4">Label</th>
                  <th className="py-3 px-4">Commission Rate (%)</th>
                  <th className="py-3 px-4">Min Qualified Referrals</th>
                  <th className="py-3 px-4">Next Target (Blank = Final)</th>
                  <th className="py-3 px-4">Enabled</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {currentTier.rules.map((r, idx) => (
                  <tr key={r.level}>
                    <td className="py-3 px-4 font-mono font-bold text-foreground">Level {r.level}</td>
                    <td className="py-3 px-4">
                      <Input
                        value={r.label}
                        onChange={(e) => updateRule(planTab, idx, { label: e.target.value })}
                        className="h-8 text-xs w-44"
                      />
                    </td>
                    <td className="py-3 px-4">
                      <Input
                        type="number"
                        step="0.5"
                        min={0}
                        max={100}
                        value={r.commissionRatePercent}
                        onChange={(e) => updateRule(planTab, idx, { commissionRatePercent: Number(e.target.value) })}
                        className="h-8 text-xs font-mono w-24"
                      />
                    </td>
                    <td className="py-3 px-4">
                      <Input
                        type="number"
                        min={0}
                        value={r.minQualifiedReferrals}
                        onChange={(e) => updateRule(planTab, idx, { minQualifiedReferrals: Number(e.target.value) })}
                        className="h-8 text-xs font-mono w-24"
                      />
                    </td>
                    <td className="py-3 px-4">
                      <Input
                        type="number"
                        min={0}
                        placeholder="Final"
                        value={r.targetQualifiedReferrals ?? ""}
                        onChange={(e) =>
                          updateRule(planTab, idx, {
                            targetQualifiedReferrals: e.target.value === "" ? null : Number(e.target.value),
                          })
                        }
                        className="h-8 text-xs font-mono w-24"
                      />
                    </td>
                    <td className="py-3 px-4">
                      <Switch checked={r.enabled} onCheckedChange={(val) => updateRule(planTab, idx, { enabled: val })} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="p-4 rounded-2xl border border-border bg-card grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
          <div>
            <Label className="text-[11px]">Holding Period (Days)</Label>
            <Input
              type="number"
              min={0}
              value={policyDraft.holdingPeriodDays}
              onChange={(e) => setPolicyDraft({ ...policyDraft, holdingPeriodDays: Number(e.target.value) })}
              className="h-9 text-xs font-mono mt-1"
            />
          </div>
          <div>
            <Label className="text-[11px]">Min Withdrawal ($)</Label>
            <Input
              type="number"
              min={1}
              value={policyDraft.minimumWithdrawalAmount}
              onChange={(e) => setPolicyDraft({ ...policyDraft, minimumWithdrawalAmount: Number(e.target.value) })}
              className="h-9 text-xs font-mono mt-1"
            />
          </div>
          <div>
            <Label className="text-[11px]">Max Withdrawal ($)</Label>
            <Input
              type="number"
              min={1}
              value={policyDraft.maximumWithdrawalAmount}
              onChange={(e) => setPolicyDraft({ ...policyDraft, maximumWithdrawalAmount: Number(e.target.value) })}
              className="h-9 text-xs font-mono mt-1"
            />
          </div>
          <div>
            <Label className="text-[11px]">Working Days SLA</Label>
            <Input
              type="number"
              min={1}
              value={policyDraft.workingDaysSla}
              onChange={(e) => setPolicyDraft({ ...policyDraft, workingDaysSla: Number(e.target.value) })}
              className="h-9 text-xs font-mono mt-1"
            />
          </div>
          <Button
            disabled={savingPolicy}
            onClick={async () => {
              setSavingPolicy(true);
              try {
                await onSavePolicy({
                  policy: policyDraft,
                  activateNow: true,
                  changeReason: changeReason || "Updated 3-plan commission rules",
                });
                setChangeReason("");
              } finally {
                setSavingPolicy(false);
              }
            }}
            className="h-9 text-xs gap-1.5 whitespace-nowrap shrink-0"
          >
            <Save className="w-3.5 h-3.5" /> {savingPolicy ? "Publishing..." : "Publish New Policy Version"}
          </Button>
        </div>
      </div>
    );
  }

  if (section === "discounts") {
    if (!discountDraft) return <div className="p-8 text-xs text-muted-foreground">Loading discount rules...</div>;
    return (
      <div className="p-5 rounded-2xl border border-border bg-card space-y-5">
        <div className="flex items-center justify-between border-b border-border pb-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-bold text-foreground">
              <Tag className="w-4 h-4 text-primary" /> Referred Buyer Checkout Discount Rules
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">
              Controls automatic server-validated checkout &amp; upgrade discounts for users attributed via a referral code.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span>Discounts Enabled</span>
            <Switch
              checked={discountDraft.enabled}
              onCheckedChange={(val) => setDiscountDraft({ ...discountDraft, enabled: val })}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div>
            <Label className="text-xs">Discount Mode</Label>
            <select
              value={discountDraft.discountMode}
              onChange={(e) => setDiscountDraft({ ...discountDraft, discountMode: e.target.value as "percentage" | "fixed" })}
              className="w-full h-9 px-3 rounded-lg border border-border bg-background text-xs mt-1"
            >
              <option value="percentage">Percentage (%)</option>
              <option value="fixed">Fixed USD ($)</option>
            </select>
          </div>

          {discountDraft.discountMode === "percentage" ? (
            <>
              <div>
                <Label className="text-xs">Monthly Buyer Discount (%)</Label>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={discountDraft.monthlyDiscountPercent}
                  onChange={(e) => setDiscountDraft({ ...discountDraft, monthlyDiscountPercent: Number(e.target.value) })}
                  className="h-9 text-xs font-mono mt-1"
                />
              </div>
              <div>
                <Label className="text-xs">Yearly Buyer Discount (%)</Label>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={discountDraft.yearlyDiscountPercent}
                  onChange={(e) => setDiscountDraft({ ...discountDraft, yearlyDiscountPercent: Number(e.target.value) })}
                  className="h-9 text-xs font-mono mt-1"
                />
              </div>
              <div>
                <Label className="text-xs">Lifetime Buyer Discount (%)</Label>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={discountDraft.lifetimeDiscountPercent}
                  onChange={(e) => setDiscountDraft({ ...discountDraft, lifetimeDiscountPercent: Number(e.target.value) })}
                  className="h-9 text-xs font-mono mt-1"
                />
              </div>
            </>
          ) : (
            <>
              <div>
                <Label className="text-xs">Monthly Fixed Discount ($)</Label>
                <Input
                  type="number"
                  min={0}
                  value={discountDraft.monthlyFixedAmount}
                  onChange={(e) => setDiscountDraft({ ...discountDraft, monthlyFixedAmount: Number(e.target.value) })}
                  className="h-9 text-xs font-mono mt-1"
                />
              </div>
              <div>
                <Label className="text-xs">Yearly Fixed Discount ($)</Label>
                <Input
                  type="number"
                  min={0}
                  value={discountDraft.yearlyFixedAmount}
                  onChange={(e) => setDiscountDraft({ ...discountDraft, yearlyFixedAmount: Number(e.target.value) })}
                  className="h-9 text-xs font-mono mt-1"
                />
              </div>
              <div>
                <Label className="text-xs">Lifetime Fixed Discount ($)</Label>
                <Input
                  type="number"
                  min={0}
                  value={discountDraft.lifetimeFixedAmount}
                  onChange={(e) => setDiscountDraft({ ...discountDraft, lifetimeFixedAmount: Number(e.target.value) })}
                  className="h-9 text-xs font-mono mt-1"
                />
              </div>
            </>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-border">
          <div className="flex items-center justify-between p-3 rounded-xl bg-muted/40">
            <div>
              <div className="text-xs font-semibold text-foreground">Allow Coupon Stacking</div>
              <div className="text-[11px] text-muted-foreground">Combine referral discount with promotional coupon codes</div>
            </div>
            <Switch
              checked={discountDraft.allowCouponStacking}
              onCheckedChange={(v) => setDiscountDraft({ ...discountDraft, allowCouponStacking: v })}
            />
          </div>
          <div className="flex items-center justify-between p-3 rounded-xl bg-muted/40">
            <div>
              <div className="text-xs font-semibold text-foreground">Apply on Subscription Renewals</div>
              <div className="text-[11px] text-muted-foreground">Otherwise restricted to initial paid purchase only</div>
            </div>
            <Switch
              checked={discountDraft.applyOnRenewals}
              onCheckedChange={(v) => setDiscountDraft({ ...discountDraft, applyOnRenewals: v })}
            />
          </div>
        </div>

        <div className="flex justify-end">
          <Button
            disabled={savingDiscount}
            onClick={async () => {
              setSavingDiscount(true);
              try {
                await onSaveDiscountPolicy(discountDraft);
              } finally {
                setSavingDiscount(false);
              }
            }}
            className="h-9 px-5 text-xs gap-1.5"
          >
            <Save className="w-3.5 h-3.5" /> {savingDiscount ? "Saving..." : "Save Discount Rules"}
          </Button>
        </div>
      </div>
    );
  }

  // section === "transactions"
  const filteredTxs = transactions.filter((t) => txStatusFilter === "all" || t.status === txStatusFilter);
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 flex-wrap">
        {["all", "pending", "available", "reversed"].map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setTxStatusFilter(st)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 ${
              txStatusFilter === st
                ? "bg-foreground text-background border-foreground"
                : "bg-card text-muted-foreground border-border hover:text-foreground"
            }`}
          >
            {st === "all" ? `All (${transactions.length})` : st.toUpperCase()}
          </button>
        ))}
      </div>

      <div className="rounded-2xl border border-border bg-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-muted/50 border-b border-border text-[11px] font-semibold uppercase text-muted-foreground">
              <tr>
                <th className="py-3 px-4">Payment / Tx ID</th>
                <th className="py-3 px-4">Referrer (Policy Plan)</th>
                <th className="py-3 px-4">Buyer (Plan)</th>
                <th className="py-3 px-4">Level &amp; Rate</th>
                <th className="py-3 px-4">Net Base → Earned</th>
                <th className="py-3 px-4">Status / Release</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {filteredTxs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-muted-foreground">
                    No commission transactions recorded yet.
                  </td>
                </tr>
              ) : (
                filteredTxs.map((tx) => (
                  <tr key={tx.id}>
                    <td className="py-3 px-4 font-mono">
                      <div className="font-semibold text-foreground">{tx.paymentId}</div>
                      <div className="text-[11px] text-muted-foreground">{formatDateTime(tx.createdAt)}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-mono">{tx.recipientUserId}</div>
                      <div className="text-[11px] uppercase font-bold text-primary">{tx.referrerPlanType} policy</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-mono">{tx.referredUserId}</div>
                      <div className="text-[11px] uppercase text-muted-foreground">{tx.planType} purchase</div>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums">
                      L{tx.referralLevel} · {tx.commissionRate}%
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums">
                      {formatMoney(tx.commissionBase)} → <strong className="text-foreground">{formatMoney(tx.commissionAmount)}</strong>
                    </td>
                    <td className="py-3 px-4">
                      <span className={`inline-flex px-2 py-0.5 rounded text-[11px] font-semibold border ${statusToneClass(tx.status)}`}>
                        {tx.status}
                      </span>
                      {tx.status === "pending" && tx.holdingReleaseAt && (
                        <div className="text-[10px] text-muted-foreground mt-0.5">Releases {formatDateTime(tx.holdingReleaseAt)}</div>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {tx.status === "pending" && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => onReleaseCommission(tx.id)}
                            className="h-7 px-2.5 text-[11px] whitespace-nowrap shrink-0"
                          >
                            <ArrowUpRight className="w-3 h-3 mr-1" /> Release
                          </Button>
                        )}
                        {tx.status !== "reversed" && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => onReverseCommission(tx.id, "Admin manual reversal")}
                            className="h-7 px-2.5 text-[11px] text-rose-600 border-rose-500/30 whitespace-nowrap shrink-0"
                          >
                            <Undo2 className="w-3 h-3 mr-1" /> Reverse
                          </Button>
                        )}
                      </div>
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
};

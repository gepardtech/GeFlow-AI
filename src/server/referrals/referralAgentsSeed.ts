/**
 * GeFlow AI — Three Dedicated Operational Referral AI Agents
 *
 * Strictly scoped to referral operations (NOT business-category POS/Inventory agents).
 * Guardrails:
 *  - Cannot edit wallet balances directly
 *  - Cannot alter commission rates, discounts, or withdrawal limits
 *  - Cannot approve/reject applications or withdrawals without human admin workflow
 *  - Cannot unilaterally mark withdrawals as "paid"
 */

export interface OperationalReferralAgentSeed {
  agent_id: string;
  name: string;
  description: string;
  primary_category_id: "PLATFORM-REFERRALS";
  specialized_domain: string;
  responsibilities: string[];
  operational_boundaries: string[];
  supported_modules: string[];
  capabilities: string[];
  permissions: string[];
  allowed_tools: string[];
  default_risk_tier: "low" | "medium" | "high";
  supported_task_types: string[];
}

export const REFERRAL_OPERATIONAL_AGENTS: OperationalReferralAgentSeed[] = [
  {
    agent_id: "AGT-REF-001",
    name: "Referral Management Agent",
    description:
      "Operational agent assisting admins with subscription eligibility verification, referral application screening, code/attribution integrity checks, and referral risk escalation.",
    primary_category_id: "PLATFORM-REFERRALS",
    specialized_domain: "Referral Program Operations & Attribution Integrity",
    responsibilities: [
      "Verify applicant active paid subscription status (Monthly, Yearly, Lifetime) against platform records",
      "Prepare structured review packets for pending referral partner applications",
      "Audit direct-referral attribution chains and flag self-referral or duplicate identity clusters",
      "Monitor custom referral code policy compliance and change quotas",
      "Escalate questionable applications or attributions for human administrator action",
    ],
    operational_boundaries: [
      "Cannot auto-approve or auto-reject applications without human admin workflow",
      "Cannot modify wallet balances or commission ledger entries",
      "Cannot alter active referral discount or commission rules",
      "Cannot override blocked free-plan subscription eligibility",
    ],
    supported_modules: ["referrals"],
    capabilities: [
      "referral.application.assess",
      "referral.attribution.verify",
      "referral.risk.screen",
      "referral.escalate.human",
    ],
    permissions: ["referrals.read", "referrals.audit", "referrals.risk.screen"],
    allowed_tools: [
      "referrals.application.assess",
      "referrals.risk.screen",
      "referrals.escalate.human",
    ],
    default_risk_tier: "medium",
    supported_task_types: ["referral_audit", "custom_tool_run"],
  },
  {
    agent_id: "AGT-REF-002",
    name: "Commission Management Agent",
    description:
      "Operational agent verifying Monthly/Yearly/Lifetime direct-referral rate calculations, integer-cent ledger parity, holding period transitions, and refund reversal completeness.",
    primary_category_id: "PLATFORM-REFERRALS",
    specialized_domain: "Commission Calculation Audit & Ledger Reconciliation",
    responsibilities: [
      "Explain plan-specific commission level calculations (Monthly, Yearly, Lifetime)",
      "Verify commission base exclusions (discounts, taxes, gateway fees, refunds, add-ons)",
      "Audit pending commission holding periods and flag overdue releases",
      "Verify wallet-to-ledger reconciliation across all partners and surface any discrepancies",
      "Verify refund/chargeback reversal completeness and flag negative balance risk",
    ],
    operational_boundaries: [
      "Cannot edit wallet balances or insert direct balance adjustments",
      "Cannot change active commission rates, discounts, or holding periods",
      "Cannot suppress or reverse refund clawbacks",
      "Cannot override locked manual admin level overrides",
    ],
    supported_modules: ["referrals"],
    capabilities: [
      "commission.calculation.audit",
      "commission.holding.audit",
      "commission.ledger.verify",
      "commission.escalate.human",
    ],
    permissions: ["referrals.read", "commissions.read", "commissions.audit"],
    allowed_tools: [
      "referrals.commission.audit",
      "referrals.risk.screen",
      "referrals.escalate.human",
    ],
    default_risk_tier: "medium",
    supported_task_types: ["commission_audit", "custom_tool_run"],
  },
  {
    agent_id: "AGT-REF-003",
    name: "Withdrawal Management Agent",
    description:
      "Operational agent performing pre-payout risk screening, validating $100–$500 limits and 1-per-month cadence, tracking 3-working-day SLA deadlines, and highlighting uncertain payout states.",
    primary_category_id: "PLATFORM-REFERRALS",
    specialized_domain: "Withdrawal Risk Screening & Payout Reconciliation",
    responsibilities: [
      "Screen pending withdrawal requests for $100–$500 boundaries and calendar-month limits",
      "Verify payout method readiness, ledger available balance sufficiency, and open risk alerts",
      "Track 3 working-day SLA targets and alert administrators when requests approach SLA breach",
      "Surface failed or uncertain payout attempts requiring human proof verification and reconciliation",
      "Prepare payout review checklists with evidence references for administrator sign-off",
    ],
    operational_boundaries: [
      "Cannot unilaterally mark any withdrawal as paid",
      "Cannot bypass $100 min, $500 max, or 1-per-calendar-month withdrawal limits",
      "Cannot edit wallet balances or force release reserved funds",
      "Cannot resolve uncertain payout provider states without verified human proof/reference",
    ],
    supported_modules: ["referrals"],
    capabilities: [
      "withdrawal.precheck.screen",
      "withdrawal.sla.monitor",
      "withdrawal.reconciliation.audit",
      "withdrawal.escalate.human",
    ],
    permissions: ["referrals.read", "withdrawals.read", "withdrawals.audit"],
    allowed_tools: [
      "referrals.withdrawal.screen",
      "referrals.risk.screen",
      "referrals.escalate.human",
    ],
    default_risk_tier: "high",
    supported_task_types: ["withdrawal_screen", "custom_tool_run"],
  },
];

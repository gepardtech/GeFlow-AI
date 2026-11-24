/**
 * GeFlow AI — Referral & Commission Management System Types
 *
 * Implements the domain model for:
 * - Subscription eligibility & application workflow
 * - Direct referral attribution & code management
 * - Plan-specific 5-level commission structures (Monthly / Yearly / Lifetime)
 * - Exact minor-unit (cents) financial ledger & commission transactions
 * - Ledger-derived wallets & $100–$500 / 1-per-month withdrawals
 * - Payout attempts, risk alerts, versioned settings, and audit logs
 */

export type ReferralPlanTier = "free" | "monthly" | "yearly" | "lifetime";
export type PaidReferralPlanTier = "monthly" | "yearly" | "lifetime";
export type ReferralLevelNumber = 1 | 2 | 3 | 4 | 5;

export type ReferralApplicationStatus = "pending" | "approved" | "rejected" | "suspended";
export type ReferralAccountStatus = "pending" | "active" | "suspended" | "ineligible" | "closed";

export type ReferralAdminPermission =
  | "referral.overview.view"
  | "referral.applications.view"
  | "referral.applications.approve"
  | "referral.applications.reject"
  | "referral.users.view"
  | "referral.users.suspend"
  | "referral.users.reactivate"
  | "referral.users.level_override"
  | "referral.audit.view"
  | "referral.audit.export"
  | "referral.tracking.view"
  | "referral.attribution.reassign"
  | "referral.codes.view"
  | "referral.codes.manage"
  | "referral.commission_rules.view"
  | "referral.commission_rules.manage"
  | "referral.commissions.view"
  | "referral.commissions.review"
  | "referral.wallets.view"
  | "referral.wallets.ledger.view"
  | "referral.withdrawals.view"
  | "referral.withdrawals.process"
  | "referral.withdrawals.reject"
  | "referral.payout_methods.view"
  | "referral.payout_methods.manage"
  | "referral.settings.view"
  | "referral.settings.manage"
  | "referral.settings.eligibility.manage"
  | "referral.settings.commission.manage"
  | "referral.settings.withdrawal.manage"
  | "referral.agents.view"
  | "referral.agents.manage"
  | "referral.agents.configure"
  | "referral.agents.execute"
  | "referral.agents.logs.view"
  | "referral.risk.view"
  | "referral.risk.investigate"
  | "referral.risk.assign"
  | "referral.risk.hold"
  | "referral.risk.release"
  | "referral.risk.resolve"
  | "referral.reports.view"
  | "referral.reports.export";

export const ALL_REFERRAL_ADMIN_PERMISSIONS: ReferralAdminPermission[] = [
  "referral.overview.view",
  "referral.applications.view",
  "referral.applications.approve",
  "referral.applications.reject",
  "referral.users.view",
  "referral.users.suspend",
  "referral.users.reactivate",
  "referral.users.level_override",
  "referral.audit.view",
  "referral.audit.export",
  "referral.tracking.view",
  "referral.attribution.reassign",
  "referral.codes.view",
  "referral.codes.manage",
  "referral.commission_rules.view",
  "referral.commission_rules.manage",
  "referral.commissions.view",
  "referral.commissions.review",
  "referral.wallets.view",
  "referral.wallets.ledger.view",
  "referral.withdrawals.view",
  "referral.withdrawals.process",
  "referral.withdrawals.reject",
  "referral.payout_methods.view",
  "referral.payout_methods.manage",
  "referral.settings.view",
  "referral.settings.manage",
  "referral.settings.eligibility.manage",
  "referral.settings.commission.manage",
  "referral.settings.withdrawal.manage",
  "referral.agents.view",
  "referral.agents.manage",
  "referral.agents.configure",
  "referral.agents.execute",
  "referral.agents.logs.view",
  "referral.risk.view",
  "referral.risk.investigate",
  "referral.risk.assign",
  "referral.risk.hold",
  "referral.risk.release",
  "referral.risk.resolve",
  "referral.reports.view",
  "referral.reports.export",
];

export type CommissionStatus = "pending" | "available" | "on_hold" | "reversed" | "cancelled";

export type LedgerEntryType =
  | "pending_credit"
  | "available_credit"
  | "withdrawal_reservation"
  | "confirmed_withdrawal_debit"
  | "reservation_release"
  | "commission_reversal"
  | "authorized_adjustment";

export type WalletBucket = "pending" | "available" | "reserved" | "withdrawn" | "reversed";

export type WithdrawalStatus =
  | "requested"
  | "under_verification"
  | "approved"
  | "processing"
  | "paid"
  | "failed"
  | "rejected"
  | "cancelled";

export type RiskCategory =
  | "self_referral"
  | "duplicate_account"
  | "suspicious_attribution"
  | "unusual_referral_activity"
  | "payment_reversal"
  | "chargeback"
  | "repeated_failed_withdrawal"
  | "unusual_withdrawal_activity"
  | "suspicious_application";

export type RiskSeverity = "low" | "medium" | "high" | "critical";
export type RiskAlertStatus = "open" | "investigating" | "escalated" | "resolved" | "dismissed";

export interface ApplicationReviewHistoryEntry {
  id: string;
  action: "submitted" | "approved" | "rejected" | "suspended" | "restored" | "revalidated_ineligible";
  actorId: string;
  actorEmail?: string;
  reason?: string;
  subscriptionPlanAtReview: ReferralPlanTier;
  subscriptionStatusAtReview: string;
  timestamp: string;
}

export interface ReferralApplication {
  id: string;
  userId: string;
  email: string;
  username: string;
  fullName: string;
  subscriptionPlan: ReferralPlanTier;
  subscriptionStatus: string;
  requestedCode?: string;
  motivation?: string;
  agreementAccepted?: boolean;
  agreementAcceptedAt?: string;
  status: ReferralApplicationStatus;
  rejectionReason?: string;
  reviewedBy?: string;
  reviewedByEmail?: string;
  reviewedAt?: string;
  reviewHistory: ApplicationReviewHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface ManualLevelOverride {
  level: ReferralLevelNumber;
  policy: "locked" | "minimum_floor";
  reason: string;
  adminId: string;
  adminEmail?: string;
  auditRef: string;
  appliedAt: string;
}

export interface LevelChangeHistoryEntry {
  id: string;
  previousLevel: ReferralLevelNumber;
  newLevel: ReferralLevelNumber;
  source: "automatic" | "manual_override" | "restored_automatic";
  reason: string;
  actorId: string;
  actorEmail?: string;
  auditRef?: string;
  timestamp: string;
}

export interface ReferralAccount {
  id: string;
  userId: string;
  email: string;
  username: string;
  fullName: string;
  subscriptionPlan: ReferralPlanTier;
  subscriptionStatus: string;
  status: ReferralAccountStatus;
  activeCode: string | null;
  referralLink: string | null;
  currentLevel: ReferralLevelNumber;
  autoCalculatedLevel: ReferralLevelNumber;
  manualOverride: ManualLevelOverride | null;
  levelHistory: LevelChangeHistoryEntry[];
  qualifiedDirectReferrals: number;
  totalDirectAttributions: number;
  riskStatus: "normal" | "flagged" | "restricted";
  approvedAt?: string;
  approvedBy?: string;
  suspendedAt?: string;
  suspendedBy?: string;
  suspensionReason?: string;
  reactivatedAt?: string;
  reactivatedBy?: string;
  reactivationReason?: string;
  ineligibilityReason?: string;
  closedAt?: string;
  closureReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReferralCodeHistoryEntry {
  id: string;
  action: "created" | "custom_requested" | "enabled" | "disabled" | "regenerated";
  previousCode?: string | null;
  newCode: string;
  actorId: string;
  reason?: string;
  timestamp: string;
}

export interface ReferralCodeRecord {
  id: string;
  userId: string;
  code: string;
  isCustom: boolean;
  status: "active" | "disabled";
  clickCount?: number;
  lastClickedAt?: string;
  attributedCount: number;
  qualifiedCount: number;
  history: ReferralCodeHistoryEntry[];
  createdAt: string;
  updatedAt: string;
}

export interface AttributionHistoryEntry {
  id: string;
  previousReferrerUserId?: string;
  newReferrerUserId: string;
  referralCodeUsed: string;
  reason: string;
  actorId: string;
  actorEmail?: string;
  timestamp: string;
}

export interface ReferralAttribution {
  id: string;
  referredUserId: string;
  referredEmail?: string;
  referredUsername?: string;
  referrerUserId: string;
  referralCode: string;
  source: "link" | "signup_code" | "checkout_code" | "admin_reassignment";
  locked: boolean;
  referredPlan?: ReferralPlanTier;
  referredSubscriptionStatus?: string;
  qualificationStatus: "pending_payment" | "qualified" | "refunded" | "ineligible";
  qualifiedAt?: string;
  qualifiedPaymentId?: string;
  reassignmentHistory: AttributionHistoryEntry[];
  attributedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface LevelRuleTier {
  level: ReferralLevelNumber;
  rateBps: number; // e.g., 200 = 2.00%
  progressionTarget: number | null; // cumulative qualified direct referrals threshold/milestone
  milestoneLabel: string;
}

export interface ReferralRuleConfig {
  id: string;
  version: string;
  status: "active" | "superseded";
  programEnabled: boolean;
  newApplicationsEnabled?: boolean;
  newAttributionEnabled?: boolean;
  maintenanceMode?: boolean;
  effectiveAt?: string;
  approvalRequired: boolean;
  eligiblePlans: PaidReferralPlanTier[];
  eligibilityExpiryPolicy: "suspend_new_commissions_preserve_history" | "keep_active_grace_period";
  holdingPeriodDays: number;
  maxCustomCodeChangesPerUser: number;
  customCodeMinLength: number;
  customCodeMaxLength: number;
  reservedWords: string[];
  attributionFirstValidWins: boolean;
  attributionLockOnSignup: boolean;
  allowAdminAttributionReassignment: boolean;
  monthlyCommissionStructure: LevelRuleTier[];
  yearlyCommissionStructure: LevelRuleTier[];
  lifetimeCommissionStructure: LevelRuleTier[];
  discounts: {
    monthlyReferralDiscountBps: number; // existing configured Monthly discount (bps)
    yearlyReferralDiscountBps: number; // default 2000 = 20%
    lifetimeReferralDiscountBps: number; // default 3000 = 30%
    preventDiscountStacking: boolean;
    discountActivationStatus?: {
      monthly: boolean;
      yearly: boolean;
      lifetime: boolean;
    };
    applyOnRenewals?: boolean;
    effectiveAt?: string;
  };
  calculationRules: {
    baseDescription: string;
    excludeTaxes: boolean;
    excludeGatewayFees: boolean;
    excludeRefunds: boolean;
    excludeNonSubscriptionCharges: boolean;
    excludeAddOns: boolean;
    roundingMode: "HALF_UP_MINOR_UNIT";
  };
  withdrawals: {
    minAmountCents: number; // 10000 ($100.00)
    maxAmountCents: number; // 50000 ($500.00)
    maxRequestsPerCalendarMonth: number; // 1
    processingTargetWorkingDays: number; // 3
    currency: string;
    automaticPayoutEnabled: boolean;
    workingDays?: number[]; // 0=Sun..6=Sat
    publicHolidays?: string[];
    supportedCurrencies?: string[];
    supportedPayoutRegions?: string[];
    manualProcessingEnabled?: boolean;
    payoutVerificationRequired?: boolean;
  };
  riskRules: {
    blockSelfReferral: boolean;
    holdOnSuspiciousActivity: boolean;
    escalateThresholdScore: number;
  };
  notificationPreferences: {
    applicationReceived: boolean;
    applicationApproved: boolean;
    applicationRejected: boolean;
    commissionPending: boolean;
    commissionAvailable: boolean;
    withdrawalRequested: boolean;
    withdrawalProcessing: boolean;
    withdrawalPaid: boolean;
    withdrawalFailed: boolean;
  };
  changeReason: string;
  createdBy: string;
  updatedByEmail?: string;
  createdAt: string;
}

export interface ReferralCommissionTransaction {
  id: string;
  paymentId: string;
  providerEventId?: string;
  subscriptionId?: string;
  referrerUserId: string;
  referredUserId: string;
  referredCustomerRef: string; // masked customer reference for safe display
  referrerPlanAtEvent: PaidReferralPlanTier;
  referredPlanAtEvent: PaidReferralPlanTier;
  commissionLevel: ReferralLevelNumber;
  rateBps: number;
  grossAmountCents: number;
  discountAmountCents: number;
  excludedTaxCents: number;
  excludedFeeCents: number;
  excludedAddOnCents: number;
  eligibleBaseCents: number;
  commissionAmountCents: number;
  currency: string;
  configVersion: string;
  status: CommissionStatus;
  holdUntil: string;
  holdReason?: string;
  placedOnHoldBy?: string;
  reversalReason?: string;
  idempotencyKey: string;
  webhookVerified: boolean;
  attributionId: string;
  ledgerEntryIds: string[];
  createdAt: string;
  availableAt?: string;
  reversedAt?: string;
  cancelledAt?: string;
}

export interface ReferralWallet {
  id: string;
  userId: string;
  currency: string;
  pendingCents: number;
  availableCents: number;
  reservedCents: number;
  totalEarnedCents: number;
  totalWithdrawnCents: number;
  totalReversedCents: number;
  lastTransactionAt?: string;
  updatedAt: string;
}

export interface ReferralWalletLedgerEntry {
  id: string;
  walletId: string;
  userId: string;
  entryType: LedgerEntryType;
  amountCents: number; // always positive magnitude; direction indicates +/- effect on bucket
  currency: string;
  direction: "credit" | "debit";
  bucket: WalletBucket;
  referenceType: "commission" | "withdrawal" | "adjustment" | "reversal";
  referenceId: string;
  relatedPaymentId?: string;
  description: string;
  actorId: string;
  reason?: string;
  idempotencyKey: string;
  createdAt: string;
}

export interface ReferralPayoutMethod {
  id: string;
  userId: string;
  methodType:
    | "bank_transfer"
    | "paypal"
    | "wise"
    | "manual_bank"
    | "jazzcash"
    | "easypaisa"
    | "sadapay"
    | "nayapay"
    | "raast_bank"
    | "upi"
    | "other";
  providerKey: string;
  accountHolderName: string;
  countryCode: string;
  currency: string;
  maskedDetails: string;
  detailsSummary: Record<string, string>; // strictly non-secret masked fields only
  protectedTokenHash: string;
  isDefault: boolean;
  verificationStatus: "pending" | "verified" | "rejected";
  verifiedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReferralWithdrawalTimelineEntry {
  status: WithdrawalStatus;
  note: string;
  actorId: string;
  timestamp: string;
}

export interface ReferralWithdrawalRequest {
  id: string;
  userId: string;
  walletId: string;
  amountCents: number;
  reservedCents: number;
  currency: string;
  payoutMethodId: string;
  payoutMethodSnapshot: string;
  calendarMonthKey: string;
  platformTimezone: string;
  status: WithdrawalStatus;
  riskStatus: "normal" | "flagged" | "under_review";
  riskCheckSummary: string[];
  validationResults: string[];
  requestDate: string;
  expectedProcessingDate: string;
  reviewedBy?: string;
  reviewedAt?: string;
  rejectionReason?: string;
  failureReason?: string;
  providerReference?: string;
  proofEvidence?: string;
  uncertainState?: boolean;
  retryCount: number;
  userNotes?: string;
  availableBalanceAtRequestCents?: number;
  internalNotes?: {
    id: string;
    note: string;
    actorId: string;
    actorEmail?: string;
    createdAt: string;
  }[];
  timeline: ReferralWithdrawalTimelineEntry[];
  paidAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReferralPayoutAttempt {
  id: string;
  withdrawalId: string;
  userId: string;
  providerKey: string;
  mode: "manual_fallback" | "provider_api";
  amountCents: number;
  currency: string;
  status: "initiated" | "processing" | "succeeded" | "failed" | "uncertain";
  providerTransactionId?: string;
  proofEvidence?: string;
  providerResponseSummary?: string;
  errorMessage?: string;
  uncertainState: boolean;
  reconciled: boolean;
  idempotencyKey: string;
  initiatedBy: string;
  createdAt: string;
  completedAt?: string;
}

export interface ReferralRiskAlert {
  id: string;
  userId: string;
  relatedUserId?: string;
  category: RiskCategory;
  riskScore: number;
  severity: RiskSeverity;
  triggeredRule: string;
  detectionSource?: "rule_engine" | "ai_agent" | "admin" | "webhook";
  description: string;
  signals?: string[];
  evidenceReferences: string[];
  aiAssessment?: string;
  humanNotes?: string;
  notesHistory?: {
    id: string;
    note: string;
    actorId: string;
    actorEmail?: string;
    createdAt: string;
  }[];
  investigationHistory?: {
    id: string;
    action: string;
    status: RiskAlertStatus;
    actorId: string;
    actorEmail?: string;
    note?: string;
    timestamp: string;
  }[];
  assignedReviewer?: string;
  status: RiskAlertStatus;
  resolutionNotes?: string;
  resolvedBy?: string;
  resolvedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ReferralAgentAutomationRule {
  id: string;
  key: string;
  name: string;
  description: string;
  triggerType: "event_driven" | "scheduled" | "manual_diagnostic";
  enabled: boolean;
  eventTrigger?: string;
  scheduleFrequency?: string;
  implementedBackendTool: string;
  lastTriggeredAt?: string;
}

export interface ReferralAgentAutomationConfig {
  agentId: "AGT-REF-001" | "AGT-REF-002" | "AGT-REF-003" | string;
  automations: ReferralAgentAutomationRule[];
  monitoringFrequency: "realtime_event" | "every_15m" | "hourly" | "daily" | "manual_only";
  notificationRecipients: string[];
  escalationRules: {
    autoEscalateHighSeverity: boolean;
    escalateOnToolFailure: boolean;
    slaWarningHours: number;
  };
  updatedAt: string;
  updatedBy: string;
}

export interface ReferralReportJobRecord {
  id: string;
  reportType: string;
  title: string;
  requestedBy: string;
  requestedByEmail?: string;
  filters: Record<string, unknown>;
  exportFormat: "view" | "csv" | "pdf";
  rowCount: number;
  status: "completed" | "failed";
  error?: string;
  createdAt: string;
  completedAt: string;
  expiresAt?: string;
}

export interface ReferralPaymentEvent {
  id: string;
  paymentId: string;
  providerEventId?: string;
  userId: string;
  subscriptionId?: string;
  referredPlanTier: ReferralPlanTier;
  eventType: "subscription_purchase" | "subscription_renewal" | "refund" | "chargeback";
  paymentStatus: "completed" | "refunded" | "chargeback" | "failed";
  grossAmountCents: number;
  discountAmountCents: number;
  taxCents: number;
  feeCents: number;
  addOnCents: number;
  netEligibleCents: number;
  currency: string;
  webhookSignatureVerified: boolean;
  verificationStatus: "verified" | "rejected" | "duplicate";
  rejectionReason?: string;
  idempotencyKey: string;
  commissionsCreated: number;
  createdAt: string;
}

export interface ReferralAuditLog {
  id: string;
  actorId: string;
  actorEmail?: string;
  actorType: "admin" | "system" | "user" | "agent";
  actorRole?: string;
  action: string;
  entityType: string;
  entityId: string;
  previousValues?: Record<string, unknown>;
  newValues?: Record<string, unknown>;
  reason?: string;
  correlationId?: string;
  requestId?: string;
  result: "success" | "denied" | "failed";
  timestamp: string;
}

export interface ReferralNotification {
  id: string;
  userId: string;
  notificationType:
    | "application_received"
    | "application_approved"
    | "application_rejected"
    | "account_suspended"
    | "account_restored"
    | "referral_registered"
    | "commission_pending"
    | "commission_available"
    | "commission_hold"
    | "commission_reversed"
    | "withdrawal_requested"
    | "withdrawal_processing"
    | "withdrawal_paid"
    | "withdrawal_failed"
    | "withdrawal_rejected"
    | "admin_alert";
  title: string;
  message: string;
  referenceId?: string;
  isRead: boolean;
  createdAt: string;
}

export interface ReferralUserNotificationPrefs {
  userId: string;
  emailAlerts: boolean;
  inAppAlerts: boolean;
  commissionUpdates: boolean;
  withdrawalUpdates: boolean;
  referralSignups: boolean;
  updatedAt: string;
}

/**
 * GeFlow AI — Controlled Agent Resolution & UI Integration Service (Step 19)
 *
 * Bridges the existing GeFlow UI assistant to the verified backend agent registry,
 * 1:1 category authorization, effective configuration resolution, verified runtime
 * execution engines, idempotency protection, and centralized audit logging.
 *
 * Guarantees:
 * - Registry existence alone NEVER marks an agent as available; runtime
 *   implementation and valid active configuration are strictly verified.
 * - Cross-tenant and cross-category requests fail closed with audit logging.
 * - Duplicate/retried submissions with the same idempotency_key are safely deduped.
 */

import crypto from "crypto";
import { organizationAuthService, OrganizationRole } from "../auth/organizationAuthService";
import { agentRegistryService } from "./agentRegistryService";
import { agentVersioningService } from "./agentVersioningService";
import { agentConfigurationService } from "../configurations/agentConfigurationService";
import { agentAuditService } from "../executions/agentAuditService";
import { businessDataSyncService } from "../team/businessDataSyncService";
import { serverSupabase } from "../supabase";
import { cafeAgentService } from "./cafe/cafeAgentService";
import { fastFoodAgentService } from "./fastFood/fastFoodAgentService";
import { restaurantAgentService } from "./restaurant/restaurantAgentService";
import {
  categoryAgentRuntimeService,
  SPECIALIZED_CATEGORY_AGENT_IDS,
} from "./categoryAgentRuntimeService";
import { screenPromptInjectionQuery } from "../ai/errors";

export type AgentAvailabilityStatus =
  | "available"
  | "unavailable"
  | "access_restricted"
  | "temporarily_unavailable";

export type AgentAvailabilityCode =
  | "AVAILABLE"
  | "INVALID_BUSINESS_CONTEXT"
  | "ORG_ACCESS_DENIED"
  | "CATEGORY_ACCESS_DENIED"
  | "MISSING_CATEGORY_MAPPING"
  | "MISSING_AGENT_MAPPING"
  | "AGENT_INACTIVE"
  | "AGENT_DISABLED"
  | "IMPLEMENTATION_INCOMPLETE"
  | "CONFIGURATION_ERROR"
  | "TEMPORARY_RUNTIME_ERROR";

export interface AgentCallerIdentity {
  userId: string;
  email?: string;
  isPlatformAdmin?: boolean;
}

export interface ResolvedAgentContext {
  success: boolean;
  httpStatus: number;
  availability_status: AgentAvailabilityStatus;
  availability_code: AgentAvailabilityCode;
  availability_reason: string;
  business: {
    id: string;
    name: string;
    category_id: string | null;
    standard_category_id: string | null;
    category_name: string | null;
    industry_type: string | null;
  } | null;
  actor: {
    user_id: string;
    email?: string;
    role: OrganizationRole;
    is_owner: boolean;
  } | null;
  agent: {
    agent_id: string;
    agent_name: string;
    description: string;
    registry_status: string;
    active_version: string;
    contract_version: string;
    implementation_complete: boolean;
    capabilities: string[];
    allowed_tools: string[];
  } | null;
  resolved_at: string;
}

export interface AgentAssistantExecutionResult {
  success: boolean;
  httpStatus: number;
  code: string;
  availability_status: AgentAvailabilityStatus;
  error?: string;
  retryable?: boolean;
  is_idempotent_replay?: boolean;
  in_progress?: boolean;
  correlation_id: string;
  stages_completed: string[];
  reply?: string;
  agentId?: string;
  agentName?: string;
  categoryId?: string;
  categoryName?: string;
  taskResponse?: any;
  context?: ResolvedAgentContext;
}

interface RuntimeHandler {
  executeChat: (
    req: {
      business_id: string;
      query: string;
      language?: string;
      mode?: "analyst" | "knowledge";
      conversation_history?: Array<{ role: string; content: string }>;
      date_range?: { from?: string; to?: string };
    },
    caller: AgentCallerIdentity
  ) => Promise<{ reply: string; task_response?: any }>;
}

/**
 * Authoritative registry of agents whose domain runtime, calculators,
 * tool-gateway integration, and test suites are verified and implemented.
 *
 * All 29 canonical business category agents (AGT-001 through AGT-029) are registered
 * with dedicated specialized runtimes.
 */
const VERIFIED_AGENT_RUNTIMES: Record<string, RuntimeHandler> = {
  ...Object.fromEntries(
    SPECIALIZED_CATEGORY_AGENT_IDS.map((agentId) => [
      agentId,
      {
        executeChat: (req, caller) => categoryAgentRuntimeService.executeChat(agentId, req, caller),
      } as RuntimeHandler,
    ])
  ),
  "AGT-019": {
    executeChat: (req, caller) => cafeAgentService.handleCafeChat(req, caller),
  },
  "AGT-020": {
    executeChat: (req, caller) => fastFoodAgentService.handleFastFoodChat(req, caller),
  },
  "AGT-021": {
    executeChat: (req, caller) => restaurantAgentService.handleRestaurantChat(req, caller),
  },
};

interface IdempotencyEntry {
  status: "in_progress" | "completed";
  startedAt: number;
  result?: AgentAssistantExecutionResult;
}

const IDEMPOTENCY_TTL_MS = 5 * 60 * 1000;

export class AgentResolutionService {
  private idempotencyStore = new Map<string, IdempotencyEntry>();

  public isRuntimeImplemented(agentId: string): boolean {
    const clean = (agentId || "").trim().toUpperCase();
    return Boolean(VERIFIED_AGENT_RUNTIMES[clean]);
  }

  public getImplementedAgentIds(): string[] {
    return Object.keys(VERIFIED_AGENT_RUNTIMES).sort();
  }

  private pruneExpiredIdempotency(): void {
    const now = Date.now();
    for (const [k, entry] of this.idempotencyStore.entries()) {
      if (now - entry.startedAt > IDEMPOTENCY_TTL_MS) {
        this.idempotencyStore.delete(k);
      }
    }
  }

  /**
   * Resolves the authorized category agent and honest runtime availability
   * for a given (user, business) pair without invoking side effects.
   */
  public async resolveAgentContext(params: {
    businessId: string;
    caller: AgentCallerIdentity;
  }): Promise<ResolvedAgentContext> {
    const now = new Date().toISOString();
    const businessId = (params.businessId || "").trim();

    if (!businessId) {
      return {
        success: false,
        httpStatus: 400,
        availability_status: "unavailable",
        availability_code: "INVALID_BUSINESS_CONTEXT",
        availability_reason: "Active business ID is required to resolve an AI agent.",
        business: null,
        actor: null,
        agent: null,
        resolved_at: now,
      };
    }

    // 1. Organization-level access control
    const orgAuth = await organizationAuthService.authorizeOrganizationAccess({
      userId: params.caller.userId,
      businessId,
      isPlatformAdmin: params.caller.isPlatformAdmin,
    });

    if (!orgAuth.allowed) {
      return {
        success: false,
        httpStatus: 403,
        availability_status: "access_restricted",
        availability_code: "ORG_ACCESS_DENIED",
        availability_reason: orgAuth.reason || "You do not have authorized access to this business.",
        business: null,
        actor: {
          user_id: params.caller.userId,
          email: params.caller.email,
          role: orgAuth.role || "member",
          is_owner: false,
        },
        agent: null,
        resolved_at: now,
      };
    }

    const userRole = (orgAuth.role as OrganizationRole) || "member";
    const actorSummary = {
      user_id: params.caller.userId,
      email: params.caller.email,
      role: userRole,
      is_owner: userRole === "owner",
    };
    const businessName = orgAuth.business?.business_name || "Workspace Store";

    // 2. Category-level mapping resolution
    const catAuth = await organizationAuthService.authorizeCategoryAccess({
      businessId,
      userRole,
    });

    if (!catAuth.allowed || !catAuth.category) {
      const missingCategory =
        !catAuth.category ||
        (catAuth.reason || "").toLowerCase().includes("does not exist") ||
        (catAuth.reason || "").toLowerCase().includes("not associated");

      return {
        success: false,
        httpStatus: missingCategory ? 404 : 403,
        availability_status: missingCategory ? "unavailable" : "access_restricted",
        availability_code: missingCategory ? "MISSING_CATEGORY_MAPPING" : "CATEGORY_ACCESS_DENIED",
        availability_reason:
          catAuth.reason || "Business does not have an active, verified category mapping.",
        business: {
          id: businessId,
          name: businessName,
          category_id: orgAuth.business?.category_id || null,
          standard_category_id: catAuth.category?.standardId || null,
          category_name: catAuth.category?.categoryName || null,
          industry_type: catAuth.category?.industryType || null,
        },
        actor: actorSummary,
        agent: null,
        resolved_at: now,
      };
    }

    const category = catAuth.category;
    const businessSummary = {
      id: businessId,
      name: businessName,
      category_id: category.categoryId,
      standard_category_id: category.standardId,
      category_name: category.categoryName,
      industry_type: category.industryType,
    };

    // 3. Registry & 1:1 Category Association Lookup
    const registeredAgent = agentRegistryService.getAgentById(category.primaryAgentId);
    const association = agentRegistryService
      .getAllAssociations()
      .find(
        (a) =>
          a.is_primary &&
          (a.standard_category_id.toUpperCase() === category.standardId.toUpperCase() ||
            a.category_id === category.categoryId)
      );

    if (!registeredAgent || !association || association.status !== "active") {
      return {
        success: false,
        httpStatus: 409,
        availability_status: "unavailable",
        availability_code: "MISSING_AGENT_MAPPING",
        availability_reason: `No active category-to-agent association is available for '${category.categoryName}'.`,
        business: businessSummary,
        actor: actorSummary,
        agent: null,
        resolved_at: now,
      };
    }

    const activeVer = agentVersioningService.getActiveVersion(registeredAgent.agent_id);
    const activeVersionStr = activeVer?.version || registeredAgent.version || "1.0.0";
    const contractVersionStr = activeVer?.contract_version || registeredAgent.contract_version || "1.0";
    const implementationComplete = this.isRuntimeImplemented(registeredAgent.agent_id);

    const baseAgentSummary = {
      agent_id: registeredAgent.agent_id,
      agent_name: registeredAgent.name,
      description: registeredAgent.description,
      registry_status: registeredAgent.status,
      active_version: activeVersionStr,
      contract_version: contractVersionStr,
      implementation_complete: implementationComplete,
      capabilities: registeredAgent.capabilities || [],
      allowed_tools: [],
    };

    // 4. Registry Lifecycle Status Check
    if (registeredAgent.status !== "active") {
      return {
        success: false,
        httpStatus: 409,
        availability_status: "unavailable",
        availability_code: "AGENT_INACTIVE",
        availability_reason: `${registeredAgent.name} (${registeredAgent.agent_id}) is currently '${registeredAgent.status}' and cannot execute.`,
        business: businessSummary,
        actor: actorSummary,
        agent: baseAgentSummary,
        resolved_at: now,
      };
    }

    // 5. Effective Configuration Validation (with organization overrides)
    let resolvedConfigSnapshot;
    try {
      resolvedConfigSnapshot = await agentConfigurationService.resolveEffectiveConfiguration({
        agentId: registeredAgent.agent_id,
        businessId,
        caller: params.caller,
      });
    } catch (cfgErr: any) {
      return {
        success: false,
        httpStatus: 409,
        availability_status: "unavailable",
        availability_code: "CONFIGURATION_ERROR",
        availability_reason: cfgErr?.message || `Configuration validation failed for ${registeredAgent.agent_id}.`,
        business: businessSummary,
        actor: actorSummary,
        agent: baseAgentSummary,
        resolved_at: now,
      };
    }

    const effectiveConfig = resolvedConfigSnapshot.effective_configuration;
    const enrichedAgentSummary = {
      ...baseAgentSummary,
      capabilities: effectiveConfig?.capabilities?.enabled_capabilities || baseAgentSummary.capabilities,
      allowed_tools: effectiveConfig?.tools?.allowed_tool_ids || [],
    };

    if (effectiveConfig?.general?.enabled_status === false) {
      return {
        success: false,
        httpStatus: 409,
        availability_status: "unavailable",
        availability_code: "AGENT_DISABLED",
        availability_reason: `${registeredAgent.name} (${registeredAgent.agent_id}) is disabled by configuration.`,
        business: businessSummary,
        actor: actorSummary,
        agent: enrichedAgentSummary,
        resolved_at: now,
      };
    }

    // 6. Verified Runtime Implementation Check (Never simulate unimplemented agents!)
    if (!implementationComplete) {
      return {
        success: false,
        httpStatus: 409,
        availability_status: "unavailable",
        availability_code: "IMPLEMENTATION_INCOMPLETE",
        availability_reason: `${registeredAgent.name} (${registeredAgent.agent_id}) is mapped to ${category.categoryName}, but its specialized runtime module is not yet implemented.`,
        business: businessSummary,
        actor: actorSummary,
        agent: enrichedAgentSummary,
        resolved_at: now,
      };
    }

    return {
      success: true,
      httpStatus: 200,
      availability_status: "available",
      availability_code: "AVAILABLE",
      availability_reason: `${registeredAgent.name} (${registeredAgent.agent_id}) is active, authorized, and ready.`,
      business: businessSummary,
      actor: actorSummary,
      agent: enrichedAgentSummary,
      resolved_at: now,
    };
  }

  /**
   * Hydrates in-memory businessDataSyncService from Supabase only if the store unit
   * has not yet synced any operational records and Supabase is reachable.
   */
  private async hydrateBusinessDataIfEmpty(businessId: string): Promise<void> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(businessId)) {
      return;
    }
    try {
      const existing = businessDataSyncService.getBusinessData(businessId, "manager");
      const needProducts = existing.products.length === 0;
      const needSales = existing.sales.length === 0;
      const needSaleItems = existing.sale_items.length === 0;
      const needPurchases = existing.purchases.length === 0;

      if (!needProducts && !needSales && !needSaleItems && !needPurchases) {
        return;
      }

      const [prodSettled, salesSettled, saleItemsSettled, purchasesSettled] = await Promise.allSettled([
        needProducts
          ? serverSupabase.from("products").select("*").eq("business_id", businessId)
          : Promise.resolve({ data: null }),
        needSales
          ? serverSupabase
              .from("sales")
              .select("*")
              .eq("business_id", businessId)
              .order("created_at", { ascending: false })
              .limit(250)
          : Promise.resolve({ data: null }),
        needSaleItems
          ? serverSupabase
              .from("sale_items")
              .select("*, sales!inner(business_id)")
              .eq("sales.business_id", businessId)
              .order("created_at", { ascending: false })
              .limit(400)
          : Promise.resolve({ data: null }),
        needPurchases
          ? serverSupabase
              .from("purchases")
              .select("*")
              .eq("business_id", businessId)
              .order("created_at", { ascending: false })
              .limit(150)
          : Promise.resolve({ data: null }),
      ]);

      const products =
        prodSettled.status === "fulfilled" && Array.isArray((prodSettled.value as any)?.data)
          ? (prodSettled.value as any).data
          : [];
      const sales =
        salesSettled.status === "fulfilled" && Array.isArray((salesSettled.value as any)?.data)
          ? (salesSettled.value as any).data
          : [];
      const saleItems =
        saleItemsSettled.status === "fulfilled" && Array.isArray((saleItemsSettled.value as any)?.data)
          ? (saleItemsSettled.value as any).data
          : [];
      const purchases =
        purchasesSettled.status === "fulfilled" && Array.isArray((purchasesSettled.value as any)?.data)
          ? (purchasesSettled.value as any).data
          : [];

      if (products.length > 0 || sales.length > 0 || saleItems.length > 0 || purchases.length > 0) {
        businessDataSyncService.syncBatch(businessId, {
          ...(products.length > 0 ? { products } : {}),
          ...(sales.length > 0 ? { sales } : {}),
          ...(saleItems.length > 0 ? { sale_items: saleItems } : {}),
          ...(purchases.length > 0 ? { purchases } : {}),
        });
      }
    } catch {
      /* Ignore Supabase hydration fallback errors in offline/test mode */
    }
  }

  private screenPromptInjection(query: string): { blocked: boolean; reason?: string } {
    return screenPromptInjectionQuery(query);
  }

  /**
   * Executes a UI assistant turn strictly through the resolved category agent runtime.
   */
  public async executeAssistantRequest(params: {
    businessId: string;
    query: string;
    language?: string;
    mode?: "analyst" | "knowledge";
    conversationHistory?: Array<{ role: string; content: string }>;
    dateRange?: { from?: string; to?: string };
    requestedAgentId?: string;
    idempotencyKey?: string;
    caller: AgentCallerIdentity;
  }): Promise<AgentAssistantExecutionResult> {
    const correlationId = `corr_ui_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const businessId = typeof params.businessId === "string" ? params.businessId.trim() : "";
    const query = typeof params.query === "string" ? params.query.trim() : "";
    const stagesCompleted: string[] = ["Request received"];

    if (!query) {
      return {
        success: false,
        httpStatus: 400,
        code: "VALIDATION_ERROR",
        availability_status: "unavailable",
        error: "Query message cannot be empty.",
        correlation_id: correlationId,
        stages_completed: stagesCompleted,
      };
    }

    const screenResult = this.screenPromptInjection(query);
    if (screenResult.blocked) {
      const isTooLong = query.length > 8000;
      agentAuditService.recordEvent({
        event_type: "authorization_denied",
        event_category: "security",
        correlation_id: correlationId,
        business_id: businessId || "unknown",
        actor_type: params.caller.isPlatformAdmin ? "admin" : "user",
        actor_id: params.caller.userId,
        actor_email: params.caller.email,
        target_type: "agent",
        target_id: params.requestedAgentId || "assistant",
        action: "ui_assistant_prompt_screen",
        authorization_decision: "denied",
        result_status: "rejected",
        failure_code: isTooLong ? "VALIDATION_ERROR" : "PROMPT_INJECTION_BLOCKED",
        sanitized_metadata: { query_length: query.length },
      });

      return {
        success: false,
        httpStatus: isTooLong ? 400 : 403,
        code: isTooLong ? "VALIDATION_ERROR" : "PROMPT_INJECTION_BLOCKED",
        availability_status: isTooLong ? "unavailable" : "access_restricted",
        error: screenResult.reason,
        retryable: false,
        correlation_id: correlationId,
        stages_completed: stagesCompleted,
      };
    }

    // 1. Idempotency check
    this.pruneExpiredIdempotency();
    const idemKey = params.idempotencyKey
      ? `${businessId}:${params.caller.userId}:${params.idempotencyKey}`
      : "";
    if (idemKey) {
      const existing = this.idempotencyStore.get(idemKey);
      if (existing) {
        if (existing.status === "in_progress") {
          return {
            success: false,
            httpStatus: 409,
            code: "DUPLICATE_IN_FLIGHT",
            availability_status: "available",
            in_progress: true,
            error: "This request is already being processed.",
            correlation_id: correlationId,
            stages_completed: stagesCompleted,
          };
        }
        if (existing.status === "completed" && existing.result) {
          return {
            ...existing.result,
            is_idempotent_replay: true,
          };
        }
      }
      this.idempotencyStore.set(idemKey, { status: "in_progress", startedAt: Date.now() });
    }

    const finalize = (res: AgentAssistantExecutionResult, cacheIdempotent = false): AgentAssistantExecutionResult => {
      if (idemKey) {
        if (cacheIdempotent && res.success) {
          this.idempotencyStore.set(idemKey, {
            status: "completed",
            startedAt: Date.now(),
            result: res,
          });
        } else {
          this.idempotencyStore.delete(idemKey);
        }
      }
      return res;
    };

    // 2. Resolve Agent & Verify Authorization + Config + Implementation
    const context = await this.resolveAgentContext({
      businessId,
      caller: params.caller,
    });

    if (context.agent) {
      stagesCompleted.push("Agent identified");
    }

    // Reject explicit cross-category agent spoofing
    if (
      params.requestedAgentId &&
      context.agent &&
      params.requestedAgentId.trim().toUpperCase() !== context.agent.agent_id
    ) {
      const mismatchReason = `Agent '${params.requestedAgentId.trim().toUpperCase()}' is not authorized for ${context.business?.category_name || "this business"} (Authorized: ${context.agent.agent_id}).`;
      agentAuditService.recordEvent({
        event_type: "authorization_denied",
        event_category: "security",
        correlation_id: correlationId,
        agent_id: params.requestedAgentId.trim().toUpperCase(),
        business_id: businessId || "unknown",
        category_id: context.business?.standard_category_id || undefined,
        actor_type: params.caller.isPlatformAdmin ? "admin" : "user",
        actor_id: params.caller.userId,
        actor_email: params.caller.email,
        target_type: "agent",
        target_id: params.requestedAgentId.trim().toUpperCase(),
        action: "ui_assistant_execute",
        authorization_decision: "denied",
        result_status: "rejected",
        failure_code: "CATEGORY_ACCESS_DENIED",
        sanitized_metadata: { expected_agent_id: context.agent.agent_id },
      });
      return finalize({
        success: false,
        httpStatus: 403,
        code: "CATEGORY_ACCESS_DENIED",
        availability_status: "access_restricted",
        error: mismatchReason,
        correlation_id: correlationId,
        stages_completed: stagesCompleted,
        context,
      });
    }

    if (!context.success || context.availability_status !== "available" || !context.agent) {
      const isAuthFailure = context.availability_status === "access_restricted";
      agentAuditService.recordEvent({
        event_type: isAuthFailure ? "authorization_denied" : "execution_rejected",
        event_category: isAuthFailure ? "security" : "execution",
        correlation_id: correlationId,
        agent_id: context.agent?.agent_id,
        business_id: businessId || "unknown",
        category_id: context.business?.standard_category_id || undefined,
        actor_type: params.caller.isPlatformAdmin ? "admin" : "user",
        actor_id: params.caller.userId,
        actor_email: params.caller.email,
        target_type: "agent",
        target_id: context.agent?.agent_id || businessId || "unknown",
        action: "ui_assistant_execute",
        authorization_decision: isAuthFailure ? "denied" : "allowed",
        result_status: "rejected",
        failure_code: context.availability_code,
        sanitized_metadata: {
          availability_status: context.availability_status,
          category_id: context.business?.standard_category_id,
        },
      });

      return finalize({
        success: false,
        httpStatus: context.httpStatus,
        code: context.availability_code,
        availability_status: context.availability_status,
        error: context.availability_reason,
        retryable: false,
        correlation_id: correlationId,
        stages_completed: stagesCompleted,
        agentId: context.agent?.agent_id,
        agentName: context.agent?.agent_name,
        categoryId: context.business?.standard_category_id || undefined,
        categoryName: context.business?.category_name || undefined,
        context,
      });
    }

    stagesCompleted.push("Authorization validated");

    // 3. Hydrate business data if needed & execute verified agent runtime
    const runtime = VERIFIED_AGENT_RUNTIMES[context.agent.agent_id];
    if (!runtime) {
      return finalize({
        success: false,
        httpStatus: 409,
        code: "IMPLEMENTATION_INCOMPLETE",
        availability_status: "unavailable",
        error: `No verified runtime found for ${context.agent.agent_id}.`,
        correlation_id: correlationId,
        stages_completed: stagesCompleted,
        context,
      });
    }

    try {
      await this.hydrateBusinessDataIfEmpty(businessId);
      stagesCompleted.push("Business data retrieved");

      const chatResult = await runtime.executeChat(
        {
          business_id: businessId,
          query,
          language: params.language,
          mode: params.mode,
          conversation_history: params.conversationHistory,
          date_range: params.dateRange,
        },
        params.caller
      );

      if (chatResult?.task_response?.response_status === "error") {
        const errCode =
          chatResult.task_response?.error?.code ||
          chatResult.task_response?.error_code ||
          "RUNTIME_ERROR";
        const errCodeLower = String(errCode).toLowerCase();
        const isAuthErr =
          errCodeLower.includes("auth") ||
          errCodeLower.includes("denied") ||
          errCodeLower.includes("prompt_injection");
        return finalize({
          success: false,
          httpStatus: isAuthErr ? 403 : 503,
          code: errCode,
          availability_status: isAuthErr ? "access_restricted" : "temporarily_unavailable",
          error:
            chatResult.task_response?.error?.message ||
            chatResult.task_response?.response_message ||
            chatResult.reply ||
            "Agent execution failed.",
          retryable: !isAuthErr,
          correlation_id: correlationId,
          stages_completed: stagesCompleted,
          agentId: context.agent.agent_id,
          agentName: context.agent.agent_name,
          categoryId: context.business?.standard_category_id || undefined,
          categoryName: context.business?.category_name || undefined,
          taskResponse: chatResult.task_response,
          context,
        });
      }

      if (!chatResult?.reply || !chatResult.reply.trim()) {
        return finalize({
          success: false,
          httpStatus: 503,
          code: "EMPTY_AGENT_RESPONSE",
          availability_status: "temporarily_unavailable",
          error: `${context.agent.agent_name} returned an empty response. Please try again.`,
          retryable: true,
          correlation_id: correlationId,
          stages_completed: stagesCompleted,
          agentId: context.agent.agent_id,
          agentName: context.agent.agent_name,
          context,
        });
      }

      stagesCompleted.push("Analysis completed");
      stagesCompleted.push("Response generated");

      return finalize(
        {
          success: true,
          httpStatus: 200,
          code: "EXECUTED",
          availability_status: "available",
          correlation_id: correlationId,
          stages_completed: stagesCompleted,
          reply: chatResult.reply,
          agentId: context.agent.agent_id,
          agentName: context.agent.agent_name,
          categoryId: context.business?.standard_category_id || undefined,
          categoryName: context.business?.category_name || undefined,
          taskResponse: chatResult.task_response,
          context,
        },
        true
      );
    } catch (err: any) {
      agentAuditService.recordEvent({
        event_type: "execution_failed",
        event_category: "execution",
        correlation_id: correlationId,
        agent_id: context.agent.agent_id,
        business_id: businessId,
        category_id: context.business?.standard_category_id || undefined,
        actor_type: params.caller.isPlatformAdmin ? "admin" : "user",
        actor_id: params.caller.userId,
        actor_email: params.caller.email,
        target_type: "agent",
        target_id: context.agent.agent_id,
        action: "ui_assistant_execute",
        authorization_decision: "allowed",
        result_status: "failed",
        failure_code: "TEMPORARY_RUNTIME_ERROR",
        sanitized_metadata: { error: err?.message || "Unknown runtime error" },
      });

      return finalize({
        success: false,
        httpStatus: 503,
        code: "TEMPORARY_RUNTIME_ERROR",
        availability_status: "temporarily_unavailable",
        error: err?.message || "A temporary backend error occurred while executing the agent.",
        retryable: true,
        correlation_id: correlationId,
        stages_completed: stagesCompleted,
        agentId: context.agent.agent_id,
        agentName: context.agent.agent_name,
        context,
      });
    }
  }
}

export const agentResolutionService = new AgentResolutionService();

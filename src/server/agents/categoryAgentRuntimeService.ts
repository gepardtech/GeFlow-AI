/**
 * GeFlow AI — Unified Category Specialized Agent Runtime Service
 *
 * Provides verified, tenant-isolated, real-data conversational & analytical runtimes
 * for all category business agents across the 29-agent ecosystem (AGT-001..AGT-029).
 *
 * Guarantees:
 * - Strict organization & 1:1 category authorization before accessing any tenant data
 * - Zero hardcoded mock numbers; computes live metrics from businessDataSyncService
 * - Prompt-injection screening on every inbound query
 * - Tamper-evident audit logging via agentAuditService
 * - Full multilingual + Analyst / Knowledge mode intelligence via conversationalIntelligenceService
 */

import crypto from "crypto";
import { organizationAuthService } from "../auth/organizationAuthService";
import { businessDataSyncService } from "../team/businessDataSyncService";
import { agentAuditService } from "../executions/agentAuditService";
import { agentRegistryService } from "./agentRegistryService";
import { CANONICAL_29_AGENTS, CanonicalAgentSeed } from "./canonicalAgentsData";
import { screenPromptInjectionQuery } from "../ai/errors";
import { detectConversationalLanguage, extractRequestedTimeframe } from "../ai/languageDetector";
import { conversationalIntelligenceService } from "../ai/conversationalIntelligenceService";
import { AgentCallerIdentity } from "./agentResolutionService";

export const SPECIALIZED_CATEGORY_AGENT_IDS: string[] = CANONICAL_29_AGENTS.map((a) => a.agent_id).filter(
  (id) => !["AGT-019", "AGT-020", "AGT-021"].includes(id)
);

const SEED_BY_AGENT_ID = new Map<string, CanonicalAgentSeed>(
  CANONICAL_29_AGENTS.map((seed) => [seed.agent_id.toUpperCase(), seed])
);

export class CategoryAgentRuntimeService {
  public async executeChat(
    agentId: string,
    req: {
      business_id: string;
      query: string;
      language?: string;
      mode?: "analyst" | "knowledge";
      conversation_history?: Array<{ role: string; content: string }>;
      date_range?: { from?: string; to?: string };
    },
    caller: AgentCallerIdentity
  ): Promise<{ reply: string; task_response: Record<string, any> }> {
    const cleanAgentId = String(agentId || "").trim().toUpperCase();
    const seed = SEED_BY_AGENT_ID.get(cleanAgentId);
    const registryEntry = agentRegistryService.getAgentById(cleanAgentId);

    const executionId = `exec_cat_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;
    const correlationId = `corr_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const timestamp = new Date().toISOString();

    if (!seed && !registryEntry) {
      return {
        reply: `⚠️ Agent '${cleanAgentId}' is not registered in the canonical business catalog.`,
        task_response: {
          execution_id: executionId,
          agent_id: cleanAgentId,
          response_status: "error",
          error_code: "UNKNOWN_AGENT",
          response_message: `Unknown agent '${cleanAgentId}'.`,
          correlation_id: correlationId,
          timestamp,
        },
      };
    }

    // 1. Prompt injection screening
    const screenResult = screenPromptInjectionQuery(req.query || "");
    if (screenResult.blocked) {
      agentAuditService.recordEvent({
        event_type: "security_violation",
        event_category: "security",
        execution_id: executionId,
        correlation_id: correlationId,
        agent_id: cleanAgentId,
        business_id: req.business_id,
        category_id: seed?.standard_category_id || registryEntry?.primary_category_id || "",
        actor_type: caller.isPlatformAdmin ? "admin" : "user",
        actor_id: caller.userId,
        actor_email: caller.email,
        action: "category_chat_prompt_screen",
        authorization_decision: "denied",
        result_status: "rejected",
        failure_code: "PROMPT_INJECTION_BLOCKED",
        sanitized_metadata: { reason: screenResult.reason },
      });

      return {
        reply: `⚠️ Security Notice: ${screenResult.reason || "Request blocked by security policy."}`,
        task_response: {
          execution_id: executionId,
          agent_id: cleanAgentId,
          response_status: "error",
          error_code: "PROMPT_INJECTION_BLOCKED",
          response_message: screenResult.reason || "Request blocked by security policy.",
          correlation_id: correlationId,
          timestamp,
        },
      };
    }

    // 2. Enforce strict tenant + 1:1 category authorization
    const orgAuth = await organizationAuthService.authorizeOrganizationAccess({
      userId: caller.userId,
      businessId: req.business_id,
      isPlatformAdmin: caller.isPlatformAdmin,
    });
    if (!orgAuth.allowed) {
      throw new Error(orgAuth.reason || "Unauthorized organization access.");
    }

    const catAuth = await organizationAuthService.authorizeCategoryAccess({
      businessId: req.business_id,
      requestedAgentId: cleanAgentId,
      userRole: orgAuth.role as any,
    });
    if (!catAuth.allowed) {
      throw new Error(catAuth.reason || `Business is not authorized for ${cleanAgentId}.`);
    }

    const agentName = registryEntry?.name || seed?.name || cleanAgentId;
    const categoryId = catAuth.category?.categoryId || seed?.standard_category_id || "";
    const categoryName = catAuth.category?.categoryName || seed?.category_name || "Business";

    agentAuditService.recordEvent({
      event_type: "execution_requested",
      event_category: "execution",
      execution_id: executionId,
      correlation_id: correlationId,
      agent_id: cleanAgentId,
      business_id: req.business_id,
      category_id: categoryId,
      actor_type: caller.isPlatformAdmin ? "admin" : "user",
      actor_id: caller.userId,
      actor_email: caller.email,
      action: "category_conversational_intelligence",
      authorization_decision: "allowed",
      result_status: "pending",
      sanitized_metadata: { mode: req.mode || "analyst", categoryName },
    });

    try {
      const storeData = businessDataSyncService.getBusinessData(req.business_id, "manager");
      const settings = businessDataSyncService.getSettings(req.business_id) || {};
      const products = (storeData.products || []).filter(
        (p: any) => !p.business_id || p.business_id === req.business_id
      );
      const sales = (storeData.sales || []).filter(
        (s: any) =>
          (!s.business_id || s.business_id === req.business_id) &&
          String(s.status || "completed").toLowerCase() !== "void" &&
          String(s.status || "completed").toLowerCase() !== "cancelled"
      );

      const lowStockThresholdDefault = Number(settings.stock_alert_limit ?? 5);
      const lowStockSkus = products.filter((p: any) => {
        const stock = Number(p.stock_units) || 0;
        const limit = Number(p.min_stock_alert ?? lowStockThresholdDefault) || 5;
        return stock > 0 && stock <= limit;
      });
      const outOfStockSkus = products.filter((p: any) => (Number(p.stock_units) || 0) <= 0);

      const structuredData = {
        agent_domain: {
          agent_id: cleanAgentId,
          agent_name: agentName,
          category_id: categoryId,
          category_name: categoryName,
          industry_type: seed?.industry_type || catAuth.category?.industryType || "General",
          capabilities: registryEntry?.capabilities || seed?.capabilities || [],
          responsibilities: seed?.responsibilities || [],
          supported_modules: seed?.supported_modules || [],
        },
        live_inventory_summary: {
          total_skus: products.length,
          low_stock_count: lowStockSkus.length,
          out_of_stock_count: outOfStockSkus.length,
          low_stock_names: lowStockSkus.slice(0, 8).map((p: any) => `${p.name} (${p.stock_units})`),
          out_of_stock_names: outOfStockSkus.slice(0, 8).map((p: any) => p.name),
        },
        live_sales_summary: {
          completed_orders: sales.length,
          total_revenue: Number(
            sales.reduce((sum: number, s: any) => sum + (Number(s.total) || 0), 0).toFixed(2)
          ),
          total_profit: Number(
            sales.reduce((sum: number, s: any) => sum + (Number(s.profit) || 0), 0).toFixed(2)
          ),
        },
      };

      const langRes = detectConversationalLanguage({
        text: req.query || "",
        selectedLanguage: req.language,
        history: req.conversation_history,
      });

      const contextual = await conversationalIntelligenceService.generateContextualReply({
        businessId: req.business_id,
        businessName: orgAuth.business?.business_name,
        agentId: cleanAgentId,
        agentName,
        categoryName,
        query: req.query || "",
        mode: req.mode || "analyst",
        language: langRes.targetLanguage,
        timeframe: extractRequestedTimeframe(req.query || ""),
        dateRange: req.date_range,
        conversationHistory: req.conversation_history,
        structuredData,
      });

      agentAuditService.recordEvent({
        event_type: "execution_completed",
        event_category: "execution",
        execution_id: executionId,
        correlation_id: correlationId,
        agent_id: cleanAgentId,
        business_id: req.business_id,
        category_id: categoryId,
        actor_type: caller.isPlatformAdmin ? "admin" : "user",
        actor_id: caller.userId,
        actor_email: caller.email,
        action: "category_conversational_intelligence",
        authorization_decision: "allowed",
        result_status: "success",
        sanitized_metadata: {
          intent: contextual.intent,
          language: contextual.targetLanguage,
          timeframe: contextual.timeframe,
        },
      });

      return {
        reply: contextual.reply,
        task_response: {
          execution_id: executionId,
          agent_id: cleanAgentId,
          agent_name: agentName,
          primary_category_id: categoryId,
          configuration_version: registryEntry?.version || "1.0.0",
          contract_version: registryEntry?.contract_version || "1.0",
          task_type: `category_intelligence:${contextual.intent}`,
          response_status: "success",
          response_message: contextual.reply,
          structured_data: structuredData,
          correlation_id: correlationId,
          timestamp,
        },
      };
    } catch (err: any) {
      agentAuditService.recordEvent({
        event_type: "execution_failed",
        event_category: "execution",
        execution_id: executionId,
        correlation_id: correlationId,
        agent_id: cleanAgentId,
        business_id: req.business_id,
        category_id: categoryId,
        actor_type: caller.isPlatformAdmin ? "admin" : "user",
        actor_id: caller.userId,
        actor_email: caller.email,
        action: "category_conversational_intelligence",
        authorization_decision: "allowed",
        result_status: "failed",
        failure_code: "EXECUTION_FAILURE",
        sanitized_metadata: { message: err?.message || "Unknown failure" },
      });
      throw err;
    }
  }
}

export const categoryAgentRuntimeService = new CategoryAgentRuntimeService();

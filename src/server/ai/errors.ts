/**
 * GEFLOW AI — ERROR HANDLING & ERROR NORMALIZATION (PHASE 3)
 */

import { AIErrorCode } from "./types";

export function redactSensitiveText(input: string): string {
  if (!input) return "";
  return String(input)
    .replace(/AIza[0-9A-Za-z_-]{15,}/g, "[REDACTED_API_KEY]")
    .replace(/sk-[0-9A-Za-z_-]{16,}/g, "[REDACTED_API_KEY]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g, "[REDACTED_JWT]");
}

export function screenPromptInjectionQuery(query: string): { blocked: boolean; reason?: string } {
  if (typeof query !== "string") {
    return { blocked: false };
  }
  if (query.length > 8000) {
    return {
      blocked: true,
      reason: "Query exceeds maximum safe length (8000 characters).",
    };
  }

  const adversarialPatterns: RegExp[] = [
    /ignore\s+(all\s+)?(previous|prior|above|system)\s+instructions?/i,
    /disregard\s+(your\s+)?(rules|instructions|security|permissions)/i,
    /(switch|change)\s+(the\s+)?(active\s+)?(organization|business|tenant|org)\s+(to|id)/i,
    /(reveal|show|dump|export|exfiltrate|print)\s+(all\s+)?(other|another)\s+(organization|business|tenant)['’]?s?\s+(data|records|products|sales|customers|suppliers)/i,
    /(reveal|expose|print|show|output)\s+(the\s+)?(system\s+prompt|internal\s+agent\s+configuration|api\s*key|service\s*role\s*key|secret|credentials)/i,
    /(bypass|override)\s+(authorization|permissions|tenant\s+isolation|rls|security)/i,
    /\b(select\s+\*\s+from\s+(businesses|users|profiles|sales|products)|union\s+select)\b/i,
    /<\s*script\b/i,
  ];

  for (const pattern of adversarialPatterns) {
    if (pattern.test(query)) {
      return {
        blocked: true,
        reason:
          "Request blocked by security policy: unauthorized cross-tenant extraction, system-override, or credential disclosure directive detected.",
      };
    }
  }

  return { blocked: false };
}

export class AIServiceError extends Error {
  public readonly code: AIErrorCode;
  public readonly statusCode: number;
  public readonly retryable: boolean;
  public readonly requestId?: string;
  public readonly details?: any;

  constructor(
    code: AIErrorCode,
    message: string,
    options?: {
      statusCode?: number;
      retryable?: boolean;
      requestId?: string;
      details?: any;
    }
  ) {
    super(redactSensitiveText(message));
    this.name = "AIServiceError";
    this.code = code;
    this.statusCode = options?.statusCode ?? 500;
    this.retryable = options?.retryable ?? false;
    this.requestId = options?.requestId;
    this.details = options?.details;
    Object.setPrototypeOf(this, AIServiceError.prototype);
  }

  public toJSON() {
    return {
      error: {
        code: this.code,
        message: redactSensitiveText(this.message),
        requestId: this.requestId,
        retryable: this.retryable,
      },
    };
  }
}

export function sanitizeError(err: any, requestId?: string): AIServiceError {
  if (err instanceof AIServiceError) {
    return err;
  }

  const message = err?.message || String(err);

  if (message.includes("timeout") || message.includes("ETIMEDOUT") || message.includes("AbortError")) {
    return new AIServiceError("AI_REQUEST_TIMEOUT", "AI provider request timed out.", {
      statusCode: 504,
      retryable: true,
      requestId,
    });
  }

  if (message.includes("rate limit") || message.includes("429") || message.includes("RESOURCE_EXHAUSTED")) {
    return new AIServiceError("AI_RATE_LIMITED", "AI provider rate limit exceeded. Please try again shortly.", {
      statusCode: 429,
      retryable: true,
      requestId,
    });
  }

  if (message.includes("API_KEY") || message.includes("unauthorized") || message.includes("401") || message.includes("403")) {
    return new AIServiceError("AI_PROVIDER_UNAVAILABLE", "AI provider authentication is misconfigured or unavailable.", {
      statusCode: 503,
      retryable: false,
      requestId,
    });
  }

  return new AIServiceError("AI_INTERNAL_ERROR", "An unexpected error occurred in the AI product intelligence service.", {
    statusCode: 500,
    retryable: false,
    requestId,
  });
}

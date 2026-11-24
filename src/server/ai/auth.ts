/**
 * GEFLOW AI — AUTHENTICATION & TENANT ISOLATION (PHASE 3)
 *
 * Validates request authorization and ensures tenant boundaries.
 * Prevents cross-tenant leaks of inventory, catalog structures, or AI queries.
 */

import { Request } from "express";
import { AIServiceError } from "./errors";
import { organizationAuthService } from "../auth/organizationAuthService";

export interface AuthenticatedUserContext {
  userId: string;
  email?: string;
  role?: string;
  isPlatformAdmin?: boolean;
}

/**
 * Extracts and verifies user authentication from incoming Express request.
 * Delegates exclusively to verified backend token & test-mode checks (no forged tokens).
 */
export async function extractAuthContext(
  req: Request,
  requestId: string
): Promise<AuthenticatedUserContext> {
  const resolved = await organizationAuthService.resolveUser(req);
  if (!resolved) {
    throw new AIServiceError("AI_UNAUTHORIZED", "Missing or invalid authentication token.", {
      statusCode: 401,
      requestId,
    });
  }

  return {
    userId: resolved.userId,
    email: resolved.email,
    isPlatformAdmin: resolved.isPlatformAdmin,
  };
}

/**
 * Verifies that the authenticated user has active organization access to the target businessId.
 */
export async function verifyTenantAccess(
  userContext: AuthenticatedUserContext,
  targetBusinessId: string,
  requestId: string
): Promise<void> {
  if (!targetBusinessId || typeof targetBusinessId !== "string" || targetBusinessId.trim().length === 0) {
    throw new AIServiceError("AI_TENANT_ACCESS_DENIED", "Invalid or missing business identifier.", {
      statusCode: 400,
      requestId,
    });
  }

  if (targetBusinessId.includes("*") || targetBusinessId.includes("../") || targetBusinessId.includes("..")) {
    throw new AIServiceError("AI_TENANT_ACCESS_DENIED", "Malformed business identifier rejected.", {
      statusCode: 403,
      requestId,
    });
  }

  const decision = await organizationAuthService.authorizeOrganizationAccess({
    userId: userContext.userId,
    businessId: targetBusinessId.trim(),
    isPlatformAdmin: userContext.isPlatformAdmin,
  });

  if (!decision.allowed) {
    throw new AIServiceError(
      "AI_TENANT_ACCESS_DENIED",
      decision.reason || "Unauthorized access to target organization.",
      {
        statusCode: 403,
        requestId,
      }
    );
  }
}

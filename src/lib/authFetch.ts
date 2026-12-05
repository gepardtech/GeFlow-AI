import { supabase } from "@/integrations/supabase/client";

let installed = false;

const PUBLIC_AUTH_ROUTES = new Set([
  "/api/auth/login",
  "/api/auth/register",
  "/api/health",
  "/api/checkout/payment-config",
]);

function extractApiPathname(input: RequestInfo | URL): string | null {
  try {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof Request
          ? input.url
          : String(input);

    if (raw.startsWith("/api/")) {
      return raw.split("?")[0];
    }

    if (typeof window !== "undefined") {
      const parsed = new URL(raw, window.location.origin);
      if (parsed.origin === window.location.origin && parsed.pathname.startsWith("/api/")) {
        return parsed.pathname;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Installs a transparent fetch wrapper so every same-origin `/api/*` request
 * automatically carries the user's Supabase Bearer token when available.
 */
export function installAuthenticatedApiFetch(): void {
  if (installed || typeof window === "undefined" || typeof window.fetch !== "function") return;
  installed = true;

  const nativeFetch = window.fetch.bind(window);

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const apiPath = extractApiPathname(input);

    // Do not intercept external URLs, Supabase proxy calls (handled by safeSupabaseFetch), or public login/register
    if (
      !apiPath ||
      apiPath.startsWith("/api/supabase-proxy") ||
      PUBLIC_AUTH_ROUTES.has(apiPath) ||
      apiPath.startsWith("/api/webhooks/")
    ) {
      return nativeFetch(input, init);
    }

    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined)
    );

    if (!headers.has("Authorization")) {
      try {
        const { data } = await supabase.auth.getSession();
        const token = data?.session?.access_token;
        if (token) {
          headers.set("Authorization", `Bearer ${token}`);
        }
      } catch {
        /* ignore session lookup issues */
      }
    }

    const nextInit: RequestInit = {
      ...init,
      headers,
    };

    return nativeFetch(input, nextInit);
  };
}

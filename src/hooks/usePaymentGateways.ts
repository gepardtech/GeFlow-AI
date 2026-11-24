import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";

export interface PublicGateway {
  id: string;
  gateway_key: string;
  name: string;
  enabled: boolean;
  mode: string;
  public_client_id: string | null;
  sort_order: number;
}

interface ServerPaypalConfig {
  enabled: boolean;
  configured: boolean;
  clientId: string | null;
  mode?: string;
  supportsCardFields?: boolean;
  reason?: string;
}

interface ServerStripeConfig {
  enabled: boolean;
  configured: boolean;
  publishableKey: string | null;
  mode?: string;
  reason?: string;
}

// Legacy invalid/non-REST client ID seeded by initial migration; rejected by PayPal /sdk/js with HTTP 400
const LEGACY_UNRECOGNIZED_PAYPAL_CLIENT_IDS = new Set([
  "BAAxlkvHkBSK_FKe9MeTzSTeTyQGBrs3nTkbrWKlwRBgoy6iBFxfQtHQknHKoneEY_D-B22eJ1bjkX-LRo",
]);

export const DEFAULT_PAYPAL_CLIENT_ID = "";

function sanitizePaypalClientId(raw?: string | null): string | null {
  const clean = typeof raw === "string" ? raw.trim() : "";
  if (!clean || LEGACY_UNRECOGNIZED_PAYPAL_CLIENT_IDS.has(clean)) {
    return null;
  }
  return clean;
}

function sanitizeStripePublishableKey(raw?: string | null): string | null {
  const clean = typeof raw === "string" ? raw.trim() : "";
  if (!/^pk_(live|test)_[0-9A-Za-z]{16,}$/.test(clean)) {
    return null;
  }
  return clean;
}

/** Public, realtime list of gateways the checkout is allowed to use. */
export const usePaymentGateways = () => {
  const [gateways, setGateways] = useState<PublicGateway[]>([]);
  const [serverPaypal, setServerPaypal] = useState<ServerPaypalConfig | null>(null);
  const [serverStripe, setServerStripe] = useState<ServerStripeConfig | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const [{ data }, configRes] = await Promise.all([
          supabase
            .from("public_payment_gateways")
            .select("*")
            .order("sort_order", { ascending: true }),
          fetch(`/api/checkout/payment-config?_t=${Date.now()}`)
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null),
        ]);
        if (!active) return;
        setGateways((data as unknown as PublicGateway[]) ?? []);
        if (configRes?.success && configRes?.paypal) {
          setServerPaypal(configRes.paypal as ServerPaypalConfig);
        } else {
          setServerPaypal(null);
        }
        if (configRes?.success && configRes?.stripe) {
          setServerStripe(configRes.stripe as ServerStripeConfig);
        } else {
          setServerStripe(null);
        }
      } catch {
        if (!active) return;
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    const ch = supabase
      .channel(`public_gateways_${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "public_payment_gateways" }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: "payment_gateways" }, load)
      .subscribe();

    const onFocus = () => load();
    const onGatewaySyncEvent = () => load();
    const onStorage = (evt: StorageEvent) => {
      if (evt.key === "geflow_payment_gateways_sync") load();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("geflow:payment-gateways-updated", onGatewaySyncEvent);
    window.addEventListener("storage", onStorage);

    return () => {
      active = false;
      supabase.removeChannel(ch);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("geflow:payment-gateways-updated", onGatewaySyncEvent);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const byKey = (key: string) => gateways.find((g) => g.gateway_key === key) ?? null;
  const paypal = byKey("paypal");
  const stripe = byKey("stripe");

  let paypalEnabled = false;
  let paypalClientId: string | null = null;
  let paypalCardFieldsSupported = true;
  let paypalConfigReason: string | null = null;

  let stripeEnabled = false;
  let stripeConfigured = false;
  let stripePublishableKey: string | null = null;
  let stripeConfigReason: string | null = null;

  if (!loading) {
    if (serverPaypal) {
      paypalEnabled = Boolean(serverPaypal.enabled);
      paypalClientId = serverPaypal.enabled ? sanitizePaypalClientId(serverPaypal.clientId) : null;
      paypalCardFieldsSupported = serverPaypal.supportsCardFields !== false;
      paypalConfigReason = serverPaypal.reason || null;
    } else {
      const isPaypalEnabled = paypal ? paypal.enabled : true;
      paypalEnabled = isPaypalEnabled;
      const envClientId = sanitizePaypalClientId((import.meta as any)?.env?.VITE_PAYPAL_CLIENT_ID);
      const dbClientId = sanitizePaypalClientId(paypal?.public_client_id);
      paypalClientId = isPaypalEnabled ? (dbClientId || envClientId) : null;
      if (isPaypalEnabled && !paypalClientId && paypal?.public_client_id) {
        paypalConfigReason = "Configured PayPal Client ID is invalid or unrecognized. Update it in Admin → Payment Settings.";
      }
    }

    if (serverStripe) {
      stripeEnabled = Boolean(serverStripe.enabled);
      stripeConfigured = Boolean(serverStripe.configured);
      stripePublishableKey = serverStripe.enabled && serverStripe.configured
        ? sanitizeStripePublishableKey(serverStripe.publishableKey)
        : null;
      stripeConfigReason = serverStripe.reason || null;
    } else {
      stripeEnabled = Boolean(stripe?.enabled);
      const envPub = sanitizeStripePublishableKey((import.meta as any)?.env?.VITE_STRIPE_PUBLISHABLE_KEY);
      const dbPub = sanitizeStripePublishableKey(stripe?.public_client_id);
      stripePublishableKey = stripeEnabled ? (dbPub || envPub) : null;
      stripeConfigured = Boolean(stripePublishableKey);
      if (stripeEnabled && !stripePublishableKey) {
        stripeConfigReason = "Stripe Publishable Key is missing or invalid in Admin → Payment Settings.";
      }
    }
  }

  return {
    gateways,
    loading,
    byKey,
    paypal,
    paypalEnabled,
    paypalClientId,
    paypalCardFieldsSupported,
    paypalConfigReason,
    stripe,
    stripeEnabled,
    stripeConfigured,
    stripePublishableKey,
    stripeConfigReason,
  };
};

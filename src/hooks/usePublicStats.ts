import { useEffect, useState } from "react";

export interface PublicSocialQuote {
  id: string;
  quote: string;
  author: string;
  storeType: string;
  city: string;
}

export interface PublicStatsState {
  activeStores: number;
  totalSalesRecorded: number;
  quotes: PublicSocialQuote[];
  loaded: boolean;
}

export const DEFAULT_VERIFIED_QUOTES: PublicSocialQuote[] = [
  {
    id: "saram_zahid_digitsons",
    quote:
      "GeFlow strips away the clutter of traditional POS software. With real-time inventory tracking, AI-assisted SKU setup, and built-in customer credit (Udhar) management, everything a store owner needs is one click away.",
    author: "Saram Zahid",
    storeType: "Founder, DigitSons",
    city: "",
  },
];

const DEFAULT_STATS: PublicStatsState = {
  activeStores: 0,
  totalSalesRecorded: 0,
  quotes: DEFAULT_VERIFIED_QUOTES,
  loaded: false,
};

export function usePublicStats(): PublicStatsState {
  const [stats, setStats] = useState<PublicStatsState>(DEFAULT_STATS);

  useEffect(() => {
    let active = true;

    const load = async () => {
      try {
        const res = await fetch("/api/public/stats", { cache: "no-store" });
        if (!res.ok) {
          if (active) setStats((prev) => ({ ...prev, loaded: true }));
          return;
        }
        const json = await res.json();
        if (active && json?.success) {
          setStats({
            activeStores: typeof json.activeStores === "number" ? json.activeStores : 0,
            totalSalesRecorded: typeof json.totalSalesRecorded === "number" ? json.totalSalesRecorded : 0,
            quotes: Array.isArray(json.quotes) ? json.quotes : [],
            loaded: true,
          });
        }
      } catch {
        if (active) setStats((prev) => ({ ...prev, loaded: true }));
      }
    };

    load();
    const onUpdated = () => load();
    window.addEventListener("geflow:social-proof-updated", onUpdated);
    return () => {
      active = false;
      window.removeEventListener("geflow:social-proof-updated", onUpdated);
    };
  }, []);

  return stats;
}

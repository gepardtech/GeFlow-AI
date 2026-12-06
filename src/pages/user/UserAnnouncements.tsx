import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import UserPanelGate from "@/components/UserPanelGate";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Megaphone,
  Loader2,
  ExternalLink,
  Info,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Calendar,
  ArrowRight,
  Ticket,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  detectAnnouncementCoupon as detectCouponDetailed,
  setPendingCoupon,
} from "@/lib/couponHelper";

const detectAnnouncementCoupon = (a: any): string | null => {
  const res = detectCouponDetailed(a);
  return res ? res.code : null;
};

interface Announcement {
  id: string;
  title: string;
  body: string;
  variant: string;
  link_url: string | null;
  link_label: string | null;
  audience: string;
  created_at: string;
}

const variantStyles = (v: string) => {
  switch (v) {
    case "success":
      return {
        cardBorder: "hover:border-emerald-500/50",
        glow: "card-glow-emerald",
        badge: "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
        icon: CheckCircle2,
        iconBg: "bg-emerald-500/15 text-emerald-600 border-emerald-500/30",
        btn: "bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-600 hover:to-teal-700 text-white",
        label: "Update",
      };
    case "warning":
      return {
        cardBorder: "hover:border-amber-500/50",
        glow: "card-glow-amber",
        badge: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
        icon: AlertTriangle,
        iconBg: "bg-amber-500/15 text-amber-600 border-amber-500/30",
        btn: "bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white",
        label: "Notice",
      };
    case "promo":
      return {
        cardBorder: "hover:border-violet-500/50",
        glow: "card-glow-violet",
        badge: "bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/30",
        icon: Sparkles,
        iconBg: "bg-violet-500/15 text-violet-600 border-violet-500/30",
        btn: "bg-gradient-to-r from-violet-500 to-purple-600 hover:from-violet-600 hover:to-purple-700 text-white",
        label: "Special",
      };
    case "info":
    default:
      return {
        cardBorder: "hover:border-sky-500/50",
        glow: "card-glow-sky",
        badge: "bg-sky-500/15 text-sky-600 dark:text-sky-400 border-sky-500/30",
        icon: Info,
        iconBg: "bg-sky-500/15 text-sky-600 border-sky-500/30",
        btn: "bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-600 hover:to-blue-700 text-white",
        label: "Announcement",
      };
  }
};

const UserAnnouncements = () => {
  const navigate = useNavigate();
  const [items, setItems] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedItem, setSelectedItem] = useState<Announcement | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("announcements")
      .select("id, title, body, variant, link_url, link_label, audience, created_at")
      .order("created_at", { ascending: false });
    const filtered = (data ?? []).filter((a: any) => a.audience === "all" || a.audience === "users");
    setItems(filtered as Announcement[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
    const ch = supabase
      .channel(`user_announcements_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "announcements" }, load)
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [load]);

  const handleRedirect = (url: string, couponCode?: string | null) => {
    if (!url) return;
    let target = url.trim();
    const code = couponCode || detectAnnouncementCoupon(selectedItem);
    if (code) {
      setPendingCoupon(code);
      const hasCoupon = /[?&](?:coupon|code|promo)=/i.test(target);
      if (!hasCoupon && (target.includes("/checkout") || target.includes("/pricing") || target.includes("/subscription") || target.startsWith("/"))) {
        target += (target.includes("?") ? "&" : "?") + `coupon=${encodeURIComponent(code)}`;
      }
    }

    if (target.startsWith("http://") || target.startsWith("https://")) {
      window.open(target, "_blank", "noopener,noreferrer");
    } else {
      navigate(target);
    }
  };

  return (
    <UserPanelGate pageTitle="Announcements">
      <div className="mb-6">
        <div className="flex items-center gap-2.5 mb-1">
          <div className="p-2 rounded-xl bg-sky-500/10 text-sky-500">
            <Megaphone className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">Announcements</h1>
            <p className="text-xs sm:text-sm text-muted-foreground">
              Platform updates, system notices, and feature releases for your workspace.
            </p>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-2 md:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="bg-card border border-border/80 rounded-2xl p-3 sm:p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <Skeleton className="h-5 w-24 sm:w-40 rounded-md" />
                <Skeleton className="h-4 w-14 sm:w-20 rounded-md" />
              </div>
              <Skeleton className="h-4 w-full rounded" />
              <Skeleton className="h-4 w-3/4 rounded" />
              <div className="pt-2 flex items-center justify-between gap-2">
                <Skeleton className="h-6 w-16 rounded-full" />
                <Skeleton className="h-8 w-20 rounded-lg" />
              </div>
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="glass-card card-glow-sky animate-enter rounded-2xl p-12 text-center max-w-lg mx-auto">
          <div className="w-12 h-12 rounded-2xl bg-sky-500/15 text-sky-500 flex items-center justify-center mx-auto mb-3">
            <Megaphone className="h-6 w-6" />
          </div>
          <p className="font-bold text-foreground">No announcements yet</p>
          <p className="text-xs text-muted-foreground mt-1">
            You're all caught up. Any new business updates or notices will appear here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-4">
          {items.map((a, idx) => {
            const style = variantStyles(a.variant);
            const Icon = style.icon;
            return (
              <div
                key={a.id}
                className={`premium-card ${style.glow} animate-enter stagger-${(idx % 6) + 1} group rounded-2xl p-3 sm:p-5 ${style.cardBorder} flex flex-col justify-between gap-2.5 sm:gap-4 min-w-0`}
              >
                <div className="flex flex-col gap-2 min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <div
                      className={`h-8 w-8 sm:h-10 sm:w-10 rounded-xl border flex items-center justify-center flex-shrink-0 transition-transform duration-300 group-hover:scale-110 ${style.iconBg}`}
                    >
                      <Icon className="h-4 w-4 sm:h-5 sm:w-5" />
                    </div>
                    <span className={`text-[9px] sm:text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border truncate ${style.badge}`}>
                      {style.label}
                    </span>
                  </div>
                  <div className="min-w-0 space-y-1">
                    <h3 className="font-bold text-xs sm:text-base text-foreground leading-snug line-clamp-2">
                      {a.title}
                    </h3>
                    <span className="text-[10px] sm:text-[11px] text-muted-foreground flex items-center gap-1 font-medium">
                      <Calendar className="h-3 w-3 opacity-70 shrink-0" />
                      {new Date(a.created_at).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <Button
                    type="button"
                    onClick={() => setSelectedItem(a)}
                    className={`cta-btn w-full h-8 sm:h-9 px-2.5 sm:px-4 text-[11px] sm:text-xs font-bold rounded-xl border-0 whitespace-nowrap ${style.btn}`}
                  >
                    <span className="truncate">{a.link_label?.trim() || "View Details"}</span>
                    <ArrowRight className="h-3 w-3 sm:h-3.5 sm:w-3.5 ml-1 sm:ml-1.5 shrink-0" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Announcement Detail Modal */}
      {selectedItem && (
        <Dialog
          open={!!selectedItem}
          onOpenChange={(open) => !open && setSelectedItem(null)}
        >
          <DialogContent className="w-[calc(100vw-1rem)] sm:w-full max-w-lg max-h-[92dvh] p-0 gap-0 overflow-hidden border border-border rounded-2xl shadow-xl flex flex-col min-w-0">
            <div className={`p-4 sm:p-6 pr-10 border-b border-border/70 shrink-0 ${variantStyles(selectedItem.variant).badge}`}>
              <div className="flex items-center gap-2.5 flex-wrap mb-2">
                <span className={`text-[10px] font-bold uppercase tracking-widest px-2.5 py-0.5 rounded-full border ${variantStyles(selectedItem.variant).badge}`}>
                  {variantStyles(selectedItem.variant).label}
                </span>
                <span className="text-[11px] text-muted-foreground flex items-center gap-1 font-medium">
                  <Calendar className="h-3 w-3 opacity-70" />
                  {new Date(selectedItem.created_at).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })}
                </span>
              </div>
              <DialogTitle className="text-lg sm:text-xl font-bold tracking-tight text-foreground leading-snug">
                {selectedItem.title}
              </DialogTitle>
            </div>

            <div className="p-4 sm:p-6 space-y-4 flex-1 min-h-0 overflow-y-auto text-sm text-foreground/90 leading-relaxed whitespace-pre-wrap">
              {selectedItem.body}

              {/* Automatic Promo Code Detection Callout */}
              {(() => {
                const detectedCode = detectAnnouncementCoupon(selectedItem);
                if (!detectedCode) return null;
                return (
                  <div className="mt-4 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Ticket className="h-5 w-5 text-amber-600 dark:text-amber-400 flex-shrink-0" />
                      <div className="min-w-0">
                        <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest">
                          Promo Coupon Code
                        </p>
                        <p className="font-mono font-black text-sm text-foreground tracking-wider">
                          {detectedCode}
                        </p>
                      </div>
                    </div>
                    <span className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 rounded-full flex-shrink-0">
                      ✓ Auto-applied at checkout
                    </span>
                  </div>
                );
              })()}
            </div>

            <DialogFooter className="p-4 sm:p-5 bg-muted/30 border-t border-border shrink-0 flex flex-col-reverse sm:flex-row items-center justify-between gap-2.5">
              <Button
                type="button"
                variant="outline"
                onClick={() => setSelectedItem(null)}
                className="cta-btn-outline w-full sm:w-auto text-xs font-semibold rounded-xl"
              >
                Close
              </Button>

              {selectedItem.link_url ? (
                <Button
                  type="button"
                  onClick={() => {
                    const code = detectAnnouncementCoupon(selectedItem);
                    handleRedirect(selectedItem.link_url!, code);
                    setSelectedItem(null);
                  }}
                  className={`cta-btn w-full sm:w-auto text-xs font-bold rounded-xl px-5 gap-1.5 border-0 ${
                    variantStyles(selectedItem.variant).btn
                  }`}
                >
                  <span>{selectedItem.link_label?.trim() || "Proceed to Target Page"}</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </Button>
              ) : (() => {
                const code = detectAnnouncementCoupon(selectedItem);
                if (code) {
                  return (
                    <Button
                      type="button"
                      onClick={() => {
                        handleRedirect(`/checkout?coupon=${encodeURIComponent(code)}`, code);
                        setSelectedItem(null);
                      }}
                      className={`cta-btn w-full sm:w-auto text-xs font-bold rounded-xl px-5 gap-1.5 border-0 ${
                        variantStyles(selectedItem.variant).btn
                      }`}
                    >
                      <span>Claim & Go to Checkout</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Button>
                  );
                }
                return (
                  <Button
                    type="button"
                    onClick={() => setSelectedItem(null)}
                    className={`cta-btn w-full sm:w-auto text-xs font-bold rounded-xl px-5 border-0 ${
                      variantStyles(selectedItem.variant).btn
                    }`}
                  >
                    Got It
                  </Button>
                );
              })()}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </UserPanelGate>
  );
};

export default UserAnnouncements;

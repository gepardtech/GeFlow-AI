import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { fetchAllContactSubmissions, markLocalContactSubmissionRead } from "@/lib/contactService";
import PanelLayout from "@/components/PanelLayout";
import { ADMIN_NAV, ADMIN_IDENTITY } from "@/lib/panelNav";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Bell, Loader2, Mail, MailOpen, LifeBuoy, Megaphone, CheckCheck, Search, Filter, UserPlus, Store, Sparkles, Users, CreditCard,
} from "lucide-react";

type Kind = "message" | "ticket" | "announcement" | "user" | "business" | "ai" | "referral" | "billing";
interface Item {
  id: string; kind: Kind; title: string; description: string; createdAt: string; unread: boolean; to: string;
}

const kindMeta: Record<Kind, { icon: typeof Bell; label: string; cls: string }> = {
  message: { icon: Mail, label: "Contact", cls: "bg-sky-500/15 text-sky-500 border-sky-500/30" },
  ticket: { icon: LifeBuoy, label: "Support", cls: "bg-amber-500/15 text-amber-600 border-amber-500/30" },
  announcement: { icon: Megaphone, label: "Announcement", cls: "bg-violet-500/15 text-violet-500 border-violet-500/30" },
  user: { icon: UserPlus, label: "User Account", cls: "bg-emerald-500/15 text-emerald-600 border-emerald-500/30" },
  business: { icon: Store, label: "Store", cls: "bg-blue-500/15 text-blue-600 border-blue-500/30" },
  ai: { icon: Sparkles, label: "AI Usage", cls: "bg-purple-500/15 text-purple-600 border-purple-500/30" },
  referral: { icon: Users, label: "Referral", cls: "bg-indigo-500/15 text-indigo-600 border-indigo-500/30" },
  billing: { icon: CreditCard, label: "Billing", cls: "bg-teal-500/15 text-teal-600 border-teal-500/30" },
};

const getAdminTargetRoute = (n: any): { kind: Kind; to: string } => {
  const type = String(n?.type || "").toLowerCase();
  const explicitLink = typeof n?.link === "string" && n.link.trim().startsWith("/") ? n.link.trim() : null;

  if (type === "user_signup" || type === "user_login") {
    return { kind: "user", to: explicitLink || "/admin/users" };
  }
  if (type === "business_registered") {
    return { kind: "business", to: explicitLink || "/admin/businesses" };
  }
  if (type === "ai_usage") {
    return { kind: "ai", to: explicitLink || "/admin/logs" };
  }
  if (type === "referral_application") {
    return { kind: "referral", to: explicitLink || "/admin/referrals/applications-users" };
  }
  if (type === "withdrawal_requested" || type === "referral_withdrawal") {
    return { kind: "referral", to: explicitLink || "/admin/referrals/wallets-withdrawals?tab=withdrawals" };
  }
  if (type === "invoice_paid" || type === "payment_received") {
    return { kind: "billing", to: explicitLink || "/admin/billing/invoices" };
  }
  if (type === "support_ticket") {
    return { kind: "ticket", to: explicitLink || "/admin/support" };
  }
  if (type === "announcement") {
    return { kind: "announcement", to: explicitLink || "/admin/settings" };
  }
  return { kind: "message", to: explicitLink || "/admin/support" };
};

const AdminNotifications = () => {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | Kind>("all");
  const [onlyUnread, setOnlyUnread] = useState(false);

  const persistAdminRead = useCallback(async (ids: string[], markAll = false) => {
    try {
      const { data } = await supabase.auth.getSession();
      const token = data?.session?.access_token;
      await fetch("/api/admin/notifications/read", {
        method: "POST",
        keepalive: true,
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ ids, markAll }),
      });
      window.dispatchEvent(new CustomEvent("geflow:admin-notifications-read", { detail: { ids, markAll } }));
    } catch {
      /* ignore network failure */
    }
  }, []);

  const load = useCallback(async (autoAckUnread = false) => {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData?.session?.access_token;
    const [msgs, tickets, anns, apiNotifs] = await Promise.all([
      fetchAllContactSubmissions(),
      supabase.from("support_tickets").select("id, ticket_number, subject, status, priority, created_at").order("created_at", { ascending: false }).limit(50),
      supabase.from("announcements").select("id, title, body, audience, created_at").order("created_at", { ascending: false }).limit(30),
      fetch("/api/admin/notifications", {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }).then((r) => r.json()).catch(() => null),
    ]);

    const liveApiItems: Item[] = (apiNotifs?.success && Array.isArray(apiNotifs.notifications) ? apiNotifs.notifications : []).map((n: any) => {
      const { kind, to } = getAdminTargetRoute(n);
      return {
        id: n.id,
        kind,
        title: n.title,
        description: n.description || "",
        createdAt: n.createdAt,
        unread: Boolean(n.unread),
        to,
      };
    });

    const dbItems: Item[] = [
      ...(msgs ?? []).map((d: any) => ({
        id: `msg-${d.id}`, kind: "message" as Kind,
        title: `New message from ${d.name}`,
        description: `${d.email} — ${d.message ?? ""}`,
        createdAt: d.created_at, unread: !d.is_read, to: "/admin/support",
      })),
      ...(tickets.data ?? []).map((t: any) => ({
        id: `tkt-${t.id}`, kind: "ticket" as Kind,
        title: `${t.ticket_number} · ${t.subject}`,
        description: `Priority ${t.priority} · Status ${t.status}`,
        createdAt: t.created_at, unread: t.status === "open", to: "/admin/support",
      })),
      ...(anns.data ?? []).filter((a: any) => a.audience === "all" || a.audience === "admins").map((a: any) => ({
        id: `ann-${a.id}`, kind: "announcement" as Kind,
        title: a.title, description: a.body, createdAt: a.created_at, unread: false, to: "/admin/settings",
      })),
    ];

    // Merge and deduplicate by id
    const seen = new Set<string>();
    const merged: Item[] = [];
    [...liveApiItems, ...dbItems].forEach((item) => {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        merged.push(item);
      }
    });

    merged.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));

    if (autoAckUnread) {
      const unreadIds = merged.filter((m) => m.unread).map((m) => m.id);
      if (unreadIds.length > 0) {
        persistAdminRead(unreadIds, false);
      }
      setItems(merged.map((m) => ({ ...m, unread: false })));
    } else {
      setItems(merged);
    }
    setLoading(false);
  }, [persistAdminRead]);

  useEffect(() => {
    load(true);
    const onSubChange = () => load(false);
    window.addEventListener("panel:refresh", onSubChange);
    window.addEventListener("geflow:data-refresh", onSubChange);
    window.addEventListener("geflow:contact-submission-added", onSubChange);
    window.addEventListener("geflow:contact-submission-updated", onSubChange);
    window.addEventListener("geflow:contact-submission-deleted", onSubChange);
    const ch = supabase.channel(`admin_notifications_page_${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "contact_submissions" }, () => load(false))
      .on("postgres_changes", { event: "*", schema: "public", table: "support_tickets" }, () => load(false))
      .on("postgres_changes", { event: "*", schema: "public", table: "announcements" }, () => load(false))
      .subscribe();
    return () => {
      window.removeEventListener("panel:refresh", onSubChange);
      window.removeEventListener("geflow:data-refresh", onSubChange);
      window.removeEventListener("geflow:contact-submission-added", onSubChange);
      window.removeEventListener("geflow:contact-submission-updated", onSubChange);
      window.removeEventListener("geflow:contact-submission-deleted", onSubChange);
      supabase.removeChannel(ch);
    };
  }, [load]);

  const markAllRead = async () => {
    const allIds = items.map((i) => i.id);
    items.forEach((it) => {
      if (it.kind === "message" && it.unread) {
        markLocalContactSubmissionRead(it.id.replace("msg-", ""), true);
      }
    });
    setItems((prev) => prev.map((it) => ({ ...it, unread: false })));
    await Promise.allSettled([
      supabase.from("contact_submissions").update({ is_read: true }).eq("is_read", false),
      persistAdminRead(allIds, true),
    ]);
  };

  const markRead = (item: Item) => {
    if (!item.unread) return;
    setItems((prev) => prev.map((it) => (it.id === item.id ? { ...it, unread: false } : it)));
    if (item.kind === "message") {
      const rawId = item.id.replace("msg-", "");
      markLocalContactSubmissionRead(rawId, true);
      Promise.resolve(supabase.from("contact_submissions").update({ is_read: true }).eq("id", rawId)).catch(() => {});
    }
    void persistAdminRead([item.id], false);
  };

  const filtered = useMemo(() => items.filter((i) => {
    if (filter !== "all" && i.kind !== filter) return false;
    if (onlyUnread && !i.unread) return false;
    const s = q.trim().toLowerCase();
    if (!s) return true;
    return (i.title || "").toLowerCase().includes(s) || (i.description || "").toLowerCase().includes(s);
  }), [items, filter, onlyUnread, q]);

  const unread = items.filter((i) => i.unread).length;

  return (
    <PanelLayout navItems={ADMIN_NAV} {...ADMIN_IDENTITY} isAdmin>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl md:text-4xl font-bold mb-1">Notifications</h1>
          <p className="text-sm text-muted-foreground">Every inbound signal across the platform — contact messages, support tickets and announcements.</p>
        </div>
        <button onClick={markAllRead} className="cta-btn h-10 px-4 rounded-xl bg-sky-500 hover:bg-sky-600 text-white text-xs font-bold inline-flex items-center gap-2 shadow-md shadow-sky-500/20">
          <CheckCheck className="h-4 w-4" /> Mark all read
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
        {[
          { label: "TOTAL", value: items.length, cls: "text-foreground", glow: "card-glow-sky", delay: "stagger-1" },
          { label: "UNREAD", value: unread, cls: "text-sky-500", glow: "card-glow-indigo", delay: "stagger-2" },
          { label: "SUPPORT", value: items.filter((i) => i.kind === "ticket").length, cls: "text-amber-500", glow: "card-glow-amber", delay: "stagger-3" },
          { label: "ANNOUNCEMENTS", value: items.filter((i) => i.kind === "announcement").length, cls: "text-violet-500", glow: "card-glow-violet", delay: "stagger-4" },
        ].map((k) => (
          <div key={k.label} className={`glass-card ${k.glow} animate-enter ${k.delay} p-4`}>
            <p className="text-[10px] font-bold tracking-widest text-muted-foreground">{k.label}</p>
            <p className={`text-2xl font-bold mt-1 ${k.cls}`}>{k.value}</p>
          </div>
        ))}
      </div>

      <div className="premium-card card-glow-sky overflow-hidden">
        <div className="p-4 border-b border-border flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search notifications..."
              className="w-full h-10 pl-10 pr-4 bg-muted/40 border-0 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
          </div>
          <div className="flex items-center gap-1.5">
            <Filter className="h-4 w-4 text-muted-foreground" />
            {(["all", "message", "ticket", "referral", "announcement"] as const).map((f) => (
              <button key={f} onClick={() => setFilter(f)}
                className={`h-9 px-3 rounded-lg text-[11px] font-bold uppercase tracking-wider transition-colors ${filter === f ? "bg-sky-500 text-white shadow-sm shadow-sky-500/20" : "bg-muted/50 text-muted-foreground hover:text-foreground"}`}>
                {f === "all" ? "All" : kindMeta[f].label}
              </button>
            ))}
            <button onClick={() => setOnlyUnread((v) => !v)}
              className={`h-9 px-3 rounded-lg text-[11px] font-bold uppercase tracking-wider transition-colors ${onlyUnread ? "bg-violet-500 text-white" : "bg-muted/50 text-muted-foreground hover:text-foreground"}`}>
              Unread
            </button>
          </div>
        </div>

        {loading ? (
          <div className="divide-y divide-border/40 p-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="p-4 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3 flex-1">
                  <Skeleton className="h-10 w-10 rounded-xl shrink-0" />
                  <div className="space-y-1.5 flex-1">
                    <Skeleton className="h-4 w-48" />
                    <Skeleton className="h-3 w-72" />
                  </div>
                </div>
                <Skeleton className="h-3.5 w-20 shrink-0" />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center">
            <Bell className="h-8 w-8 mx-auto text-muted-foreground mb-3" />
            <p className="font-bold">Nothing here</p>
            <p className="text-sm text-muted-foreground mt-1">No notifications match your filters.</p>
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {filtered.map((n) => {
              const meta = kindMeta[n.kind];
              const Icon = meta.icon;
              return (
                <li key={n.id}>
                  <Link to={n.to} onClick={() => markRead(n)}
                    className={`w-full text-left p-4 flex gap-4 hover:bg-muted/40 transition-colors ${n.unread ? "bg-sky-400/5" : ""}`}>
                    <div className={`h-10 w-10 rounded-xl border flex items-center justify-center flex-shrink-0 ${meta.cls}`}>
                      <Icon className="h-4 w-4" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-bold text-sm truncate">{n.title}</p>
                        <span className={`text-[9px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full border ${meta.cls}`}>{meta.label}</span>
                        {n.unread && <span className="text-[9px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full bg-destructive/15 text-destructive border border-destructive/30">New</span>}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{n.description}</p>
                      <p className="text-[10px] text-muted-foreground mt-1.5">{new Date(n.createdAt).toLocaleString()}</p>
                    </div>
                    {n.unread ? <Mail className="h-4 w-4 text-sky-500 flex-shrink-0" /> : <MailOpen className="h-4 w-4 text-muted-foreground flex-shrink-0" />}
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </PanelLayout>
  );
};

export default AdminNotifications;

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import PanelLayout from "@/components/PanelLayout";
import { ADMIN_NAV, ADMIN_IDENTITY } from "@/lib/panelNav";
import BillingTabs from "@/components/BillingTabs";
import { TableRowSkeletons } from "@/components/ui/PageSkeletons";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Ticket, Plus, Loader2, Pencil, Trash2, Percent, DollarSign, Copy, CheckCircle2, XCircle, Check,
} from "lucide-react";
import { usePricingPlans } from "@/hooks/usePricingPlans";
import {
  getLiveCoupons,
  saveLiveCoupon,
  toggleLiveCouponActive,
  deleteLiveCoupon,
  formatPlanTargetLabel,
  CouponItem,
} from "@/lib/promotionsClient";

const emptyForm = {
  code: "", description: "", discount_type: "percent", discount_value: 10,
  applies_to_plan: "all", min_amount: 0, max_uses: "", expires_at: "", active: true,
};

const AdminBillingCoupons = () => {
  const { toast } = useToast();
  const { priceOf } = usePricingPlans();
  const [coupons, setCoupons] = useState<CouponItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<CouponItem | null>(null);
  const [form, setForm] = useState<any>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CouponItem | null>(null);

  // Live dynamic plan pricing from admin settings
  const stdMonthly = priceOf("standard", "monthly", 9.99);
  const stdYearly = priceOf("standard", "yearly", 49.99);
  const stdLifetime = priceOf("standard", "lifetime", 999.99);

  const premMonthly = priceOf("premium", "monthly", 14.99);
  const premYearly = priceOf("premium", "yearly", 74.99);
  const premLifetime = priceOf("premium", "lifetime", 1699.99);

  const availablePlanOptions = useMemo(() => [
    { key: "all", label: "🌟 All Plans & Cycles" },
    { key: "standard", label: "Standard (All Cycles)" },
    { key: "standard_monthly", label: `Standard — Monthly ($${stdMonthly}/mo)` },
    { key: "standard_yearly", label: `Standard — Yearly ($${stdYearly}/yr)` },
    { key: "standard_lifetime", label: `Standard — Lifetime ($${stdLifetime})` },
    { key: "premium", label: "Premium (All Cycles)" },
    { key: "premium_monthly", label: `Premium — Monthly ($${premMonthly}/mo)` },
    { key: "premium_yearly", label: `Premium — Yearly ($${premYearly}/yr)` },
    { key: "premium_lifetime", label: `Premium — Lifetime ($${premLifetime})` },
    { key: "free", label: "Free Plan ($0)" },
  ], [stdMonthly, stdYearly, stdLifetime, premMonthly, premYearly, premLifetime]);

  const selectedPlans: string[] = useMemo(() => {
    if (!form.applies_to_plan || form.applies_to_plan === "all") return ["all"];
    return form.applies_to_plan.split(/[,;]+/).map((s: string) => s.trim()).filter(Boolean);
  }, [form.applies_to_plan]);

  const togglePlan = (key: string) => {
    if (key === "all") {
      set("applies_to_plan", "all");
      return;
    }
    const current = selectedPlans.filter((k: string) => k !== "all");
    let next: string[];
    if (current.includes(key)) {
      next = current.filter((k: string) => k !== key);
    } else {
      next = [...current, key];
    }
    if (next.length === 0) {
      set("applies_to_plan", "all");
    } else {
      set("applies_to_plan", next.join(","));
    }
  };

  const load = useCallback(async () => {
    try {
      const data = await getLiveCoupons();
      setCoupons(data);
    } catch (err) {
      console.warn("Failed to load coupons:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const handleUpdate = () => load();
    window.addEventListener("geflow:coupons-updated", handleUpdate);
    const ch = supabase.channel(`admin_coupons_rt_${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "coupons" }, load)
      .subscribe();

    return () => {
      window.removeEventListener("geflow:coupons-updated", handleUpdate);
      supabase.removeChannel(ch);
    };
  }, [load]);

  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));

  const openCreate = () => { setEditing(null); setForm(emptyForm); setOpen(true); };
  const openEdit = (c: CouponItem) => {
    setEditing(c);
    setForm({
      code: c.code,
      description: c.description ?? "",
      discount_type: c.discount_type,
      discount_value: c.discount_value,
      applies_to_plan: c.applies_to_plan ?? "all",
      min_amount: c.min_amount,
      max_uses: c.max_uses ?? "",
      expires_at: c.expires_at ? c.expires_at.slice(0, 10) : "",
      active: c.active,
    });
    setOpen(true);
  };

  const submit = async () => {
    if (!form.code.trim()) { toast({ title: "Code required", variant: "destructive" }); return; }
    setSaving(true);
    const payload: Partial<CouponItem> = {
      code: form.code.trim().toUpperCase(),
      description: form.description || null,
      discount_type: form.discount_type,
      discount_value: Number(form.discount_value) || 0,
      applies_to_plan: form.applies_to_plan === "all" ? null : form.applies_to_plan,
      min_amount: Number(form.min_amount) || 0,
      max_uses: form.max_uses === "" ? null : Number(form.max_uses),
      expires_at: form.expires_at ? new Date(form.expires_at).toISOString() : null,
      active: form.active,
    };

    const res = await saveLiveCoupon(payload, editing?.id);
    setSaving(false);

    if (res.error) {
      toast({ title: "Save failed", description: res.error, variant: "destructive" });
      return;
    }

    toast({
      title: editing ? "Coupon updated" : "Coupon created",
      description: `Coupon ${payload.code} saved and synchronized with checkout.`,
    });
    setOpen(false);
    load();
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const targetCode = deleteTarget.code;
    setCoupons((prev) => prev.filter((c) => c.id !== deleteTarget.id));
    await deleteLiveCoupon(deleteTarget.id);
    toast({ title: "Coupon deleted", description: `${targetCode} removed successfully.` });
    setDeleteTarget(null);
    load();
  };

  const toggleActive = async (c: CouponItem) => {
    const nextActive = !c.active;
    // Optimistic UI update
    setCoupons((prev) => prev.map((item) => item.id === c.id ? { ...item, active: nextActive } : item));
    await toggleLiveCouponActive(c.id, nextActive);
    toast({
      title: nextActive ? "Coupon Activated" : "Coupon Inactivated",
      description: `${c.code} is now ${nextActive ? "active" : "inactive and will not apply at checkout"}.`,
    });
    load();
  };

  const copyCode = (code: string) => { navigator.clipboard.writeText(code); toast({ title: "Copied", description: code }); };

  const stats = useMemo(() => ({
    total: coupons.length,
    active: coupons.filter((c) => c.active).length,
    redemptions: coupons.reduce((s, c) => s + (c.used_count ?? 0), 0),
  }), [coupons]);

  const isExpired = (c: CouponItem) => c.expires_at && new Date(c.expires_at) < new Date();

  return (
    <PanelLayout navItems={ADMIN_NAV} {...ADMIN_IDENTITY} isAdmin>
      <BillingTabs />

      <div className="flex items-center justify-between gap-4 flex-wrap mb-6">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2"><Ticket className="h-5 w-5 text-sky-500" /> Coupon Codes</h2>
          <p className="text-sm text-muted-foreground">Create discount codes that sync instantly to the checkout page.</p>
        </div>
        <Button onClick={openCreate} className="cta-btn h-11 px-5 rounded-xl bg-sky-500 hover:bg-sky-600 text-white font-bold shadow-md shadow-sky-500/25">
          <Plus className="h-4 w-4 mr-2" /> New Coupon
        </Button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
        <Stat label="TOTAL COUPONS" value={stats.total} icon={Ticket} glow="card-glow-sky stagger-1" accent="bg-sky-500/15 text-sky-500" />
        <Stat label="ACTIVE" value={stats.active} icon={CheckCircle2} glow="card-glow-emerald stagger-2" accent="bg-emerald-500/15 text-emerald-500" />
        <Stat label="REDEMPTIONS" value={stats.redemptions} icon={Percent} glow="card-glow-violet stagger-3" accent="bg-violet-500/15 text-violet-500" />
      </div>

      <div className="premium-card card-glow-sky rounded-2xl overflow-hidden">
        {loading ? (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[10px] font-bold tracking-widest text-muted-foreground border-b border-border bg-muted/20">
                  <th className="px-5 py-3">CODE</th>
                  <th className="px-5 py-3">DISCOUNT</th>
                  <th className="px-5 py-3">APPLIES TO PLAN</th>
                  <th className="px-5 py-3">USAGE</th>
                  <th className="px-5 py-3">EXPIRES</th>
                  <th className="px-5 py-3">STATUS</th>
                  <th className="px-5 py-3 text-right">ACTIONS</th>
                </tr>
              </thead>
              <tbody>
                <TableRowSkeletons rows={5} columns={7} />
              </tbody>
            </table>
          </div>
        ) : coupons.length === 0 ? (
          <div className="p-16 text-center text-sm text-muted-foreground">No coupons yet. Create your first discount code.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-[10px] font-bold tracking-widest text-muted-foreground border-b border-border">
                  <th className="px-5 py-3">CODE</th>
                  <th className="px-5 py-3">DISCOUNT</th>
                  <th className="px-5 py-3">APPLIES TO PLAN</th>
                  <th className="px-5 py-3">USAGE</th>
                  <th className="px-5 py-3">EXPIRES</th>
                  <th className="px-5 py-3">STATUS</th>
                  <th className="px-5 py-3 text-right">ACTIONS</th>
                </tr>
              </thead>
              <tbody>
                {coupons.map((c) => (
                  <tr key={c.id} className="border-b border-border last:border-0 hover:bg-muted/40">
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold bg-muted px-2 py-1 rounded-lg">{c.code}</span>
                        <button onClick={() => copyCode(c.code)} className="text-muted-foreground hover:text-foreground"><Copy className="h-3.5 w-3.5" /></button>
                      </div>
                      {c.description && <p className="text-xs text-muted-foreground mt-1">{c.description}</p>}
                    </td>
                    <td className="px-5 py-4 font-bold">
                      {c.discount_type === "percent" ? `${c.discount_value}%` : `$${Number(c.discount_value).toFixed(2)}`}
                    </td>
                    <td className="px-5 py-4">
                      {c.applies_to_plan ? (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20">
                          {formatPlanTargetLabel(c.applies_to_plan)}
                        </span>
                      ) : (
                        <span className="text-muted-foreground text-xs font-medium">All Plans</span>
                      )}
                    </td>
                    <td className="px-5 py-4 text-muted-foreground">{c.used_count}{c.max_uses != null ? ` / ${c.max_uses}` : ""}</td>
                    <td className="px-5 py-4 text-muted-foreground">{c.expires_at ? new Date(c.expires_at).toLocaleDateString() : "—"}</td>
                    <td className="px-5 py-4">
                      {isExpired(c) ? (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-amber-500"><XCircle className="h-3.5 w-3.5" /> Expired</span>
                      ) : (
                        <button onClick={() => toggleActive(c)} className={`inline-flex items-center gap-1 text-xs font-bold cursor-pointer transition-colors ${c.active ? "text-emerald-500 hover:text-emerald-600" : "text-muted-foreground hover:text-foreground"}`}>
                          {c.active ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />} {c.active ? "Active" : "Inactive"}
                        </button>
                      )}
                    </td>
                    <td className="px-5 py-4">
                      <div className="flex items-center justify-end gap-1">
                        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => openEdit(c)}><Pencil className="h-4 w-4" /></Button>
                        <Button variant="ghost" size="icon" className="h-8 w-8 text-rose-500" onClick={() => setDeleteTarget(c)}><Trash2 className="h-4 w-4" /></Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create / Edit dialog */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>{editing ? "Edit Coupon" : "Create Coupon"}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Coupon Code"><Input value={form.code} onChange={(e) => set("code", e.target.value.toUpperCase())} placeholder="SUMMER25" className="font-mono uppercase" /></Field>
              <Field label="Status">
                <div className="flex items-center gap-2 h-10"><Switch checked={form.active} onCheckedChange={(v) => set("active", v)} /><span className="text-sm text-muted-foreground">{form.active ? "Active" : "Inactive"}</span></div>
              </Field>
            </div>
            <Field label="Description"><Input value={form.description} onChange={(e) => set("description", e.target.value)} placeholder="Optional internal note" /></Field>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Discount Type">
                <Select value={form.discount_type} onValueChange={(v) => set("discount_type", v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="percent"><span className="flex items-center gap-2"><Percent className="h-3.5 w-3.5" /> Percentage</span></SelectItem>
                    <SelectItem value="fixed"><span className="flex items-center gap-2"><DollarSign className="h-3.5 w-3.5" /> Fixed amount</span></SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field label={form.discount_type === "percent" ? "Discount (%)" : "Discount ($)"}>
                <Input type="number" value={form.discount_value} onChange={(e) => set("discount_value", e.target.value)} />
              </Field>
            </div>
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <p className="text-[10px] font-bold tracking-widest text-muted-foreground uppercase">
                  APPLIES TO PLANS (SELECT ONE OR MULTIPLE)
                </p>
                <span className="text-[11px] font-semibold text-sky-600 dark:text-sky-400">
                  {selectedPlans.includes("all") ? "All Plans" : `${selectedPlans.length} Selected`}
                </span>
              </div>
              <div className="p-3 bg-muted/40 rounded-xl border border-border/70 space-y-2 max-h-56 overflow-y-auto">
                <div className="flex flex-wrap gap-1.5">
                  {availablePlanOptions.map((opt) => {
                    const isSelected = selectedPlans.includes(opt.key);
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => togglePlan(opt.key)}
                        className={`text-xs px-2.5 py-1.5 rounded-lg border font-medium flex items-center gap-1.5 transition-all cursor-pointer ${
                          isSelected
                            ? "bg-sky-500 text-white border-sky-600 shadow-xs"
                            : "bg-card hover:bg-muted text-foreground border-border/80"
                        }`}
                      >
                        {isSelected && <Check className="h-3 w-3" />}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <p className="text-[10px] text-muted-foreground mt-1">
                Admin can select multiple plans or billing cycles for a single coupon with real updated plan prices.
              </p>
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Min Order ($)"><Input type="number" value={form.min_amount} onChange={(e) => set("min_amount", e.target.value)} /></Field>
              <Field label="Max Uses (blank = ∞)"><Input type="number" value={form.max_uses} onChange={(e) => set("max_uses", e.target.value)} placeholder="Unlimited" /></Field>
            </div>
              <Field label="Expiry Date"><Input type="date" value={form.expires_at} onChange={(e) => set("expires_at", e.target.value)} /></Field>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} className="cta-btn-outline">Cancel</Button>
            <Button onClick={submit} disabled={saving} className="cta-btn bg-sky-500 hover:bg-sky-600 text-white font-bold">
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : editing ? "Save changes" : "Create coupon"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={(o) => !o && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete coupon {deleteTarget?.code}?</AlertDialogTitle>
            <AlertDialogDescription>This permanently removes the coupon and it will no longer work at checkout.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-rose-500 hover:bg-rose-600">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PanelLayout>
  );
};

const Stat = ({ label, value, icon: Icon, glow = "card-glow-sky", accent = "bg-sky-500/15 text-sky-500" }: { label: string; value: number; icon: any; glow?: string; accent?: string }) => (
  <div className={`glass-card ${glow} animate-enter group rounded-2xl p-5 flex items-start justify-between gap-3`}>
    <div>
      <p className="text-[10px] font-bold tracking-widest text-muted-foreground">{label}</p>
      <p className="text-3xl font-bold mt-1">{value}</p>
    </div>
    <div className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 transition-transform duration-300 group-hover:scale-110 ${accent}`}>
      <Icon className="h-5 w-5" />
    </div>
  </div>
);

const Field = ({ label, children }: any) => (
  <div>
    <Label className="text-xs font-bold tracking-widest text-muted-foreground">{label.toUpperCase()}</Label>
    <div className="mt-1.5">{children}</div>
  </div>
);

export default AdminBillingCoupons;

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import PanelLayout from "@/components/PanelLayout";
import BillingTabs from "@/components/BillingTabs";
import { ADMIN_NAV, ADMIN_IDENTITY } from "@/lib/panelNav";
import { usePlatformSettings } from "@/components/PlatformSettingsProvider";
import { Search, Plus, MoreVertical, Loader2, Download, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import jsPDF from "jspdf";
import { TableRowSkeletons } from "@/components/ui/PageSkeletons";

interface BrandOpts {
  logo?: string | null;
  appName?: string;
  tagline?: string | null;
  invoicePrefix?: string | null;
  companyAddress?: string | null;
  taxId?: string | null;
  invoiceFooter?: string | null;
  includeBranding?: boolean;
}

interface Inv {
  id: string; invoice_number: string; client_name: string; billing_email: string;
  plan: string; payment_method: string; amount: number; status: string; issue_date: string;
}

const statusBadge = (s: string) => ({
  paid: "bg-emerald-400/15 text-emerald-500",
  pending: "bg-amber-400/15 text-amber-500",
  overdue: "bg-rose-400/15 text-rose-500",
  refunded: "bg-violet-400/15 text-violet-500",
}[s.toLowerCase()] ?? "bg-muted text-muted-foreground");

const blank = () => ({ client_name: "", billing_email: "", plan: "standard", payment_method: "Stripe", amount: 0, status: "paid", issue_date: new Date().toISOString().slice(0,10), notes: "" });

const loadImageAsPngDataUrl = (src?: string | null): Promise<{ dataUrl: string; width: number; height: number } | null> => {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    if (!src.startsWith("data:") && !src.startsWith("/")) {
      img.crossOrigin = "anonymous";
    }
    const timer = setTimeout(() => resolve(null), 4000);
    img.onload = () => {
      clearTimeout(timer);
      try {
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth || 200;
        canvas.height = img.naturalHeight || 80;
        const ctx = canvas.getContext("2d");
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0);
        resolve({ dataUrl: canvas.toDataURL("image/png"), width: canvas.width, height: canvas.height });
      } catch {
        resolve(src.startsWith("data:image/png") ? { dataUrl: src, width: 200, height: 80 } : null);
      }
    };
    img.onerror = () => { clearTimeout(timer); resolve(null); };
    img.src = src;
  });
};

const formatInvNum = (raw: string, prefix?: string | null) => {
  const cleanRaw = String(raw || "").trim();
  const cleanPrefix = String(prefix || "").trim().replace(/-+$/, "");
  if (cleanPrefix && /^INV-/i.test(cleanRaw) && cleanPrefix.toUpperCase() !== "INV") {
    return `${cleanPrefix}-${cleanRaw.replace(/^INV-/i, "")}`;
  }
  return cleanRaw;
};

const downloadInvoicePdf = async (inv: Inv & { notes?: string | null }, brand: BrandOpts = {}) => {
  const doc = new jsPDF();
  const appName = brand.appName || "GeFlow";
  const includeBranding = brand.includeBranding !== false;
  const displayNumber = formatInvNum(inv.invoice_number, brand.invoicePrefix);
  let headerY = 28;
  const logoImg = includeBranding ? await loadImageAsPngDataUrl(brand.logo) : null;
  if (logoImg?.dataUrl) {
    try {
      const aspect = logoImg.width && logoImg.height ? logoImg.width / logoImg.height : 2.5;
      const drawH = Math.min(16, 42 / aspect);
      const drawW = drawH * aspect;
      doc.addImage(logoImg.dataUrl, "PNG", 20, 12, drawW, drawH);
      headerY = 14 + drawH + 5;
    } catch { /* fall back to text below */ }
  }
  if (!logoImg?.dataUrl) {
    doc.setFontSize(22); doc.setFont("helvetica","bold"); doc.text(appName, 20, 22);
    headerY = 28;
  }
  doc.setFontSize(9); doc.setFont("helvetica","normal"); doc.text(brand.tagline || "by Gepard Techs", 20, headerY);
  if (includeBranding && brand.companyAddress) {
    headerY += 5;
    doc.text(String(brand.companyAddress).slice(0, 75), 20, headerY);
  }
  if (includeBranding && brand.taxId) {
    headerY += 5;
    doc.text(`Tax ID: ${brand.taxId}`, 20, headerY);
  }
  doc.setFontSize(18); doc.setFont("helvetica","bold"); doc.text("INVOICE", 190, 22, { align: "right" });
  doc.setFontSize(10); doc.setFont("helvetica","normal");
  doc.text(`#${displayNumber}`, 190, 28, { align: "right" });
  doc.text(inv.issue_date, 190, 34, { align: "right" });
  doc.line(20, Math.max(42, headerY + 6), 190, Math.max(42, headerY + 6));
  doc.setFontSize(9); doc.setFont("helvetica","bold"); doc.text("BILL TO", 20, 54);
  doc.setFont("helvetica","normal"); doc.setFontSize(11);
  doc.text(inv.client_name, 20, 61); doc.setFontSize(9); doc.text(inv.billing_email, 20, 67);
  doc.setFont("helvetica","bold"); doc.text("PAYMENT METHOD", 190, 54, { align: "right" });
  doc.setFont("helvetica","normal"); doc.setFontSize(11); doc.text(inv.payment_method, 190, 61, { align: "right" });
  doc.setFillColor(245,245,250); doc.rect(20, 80, 170, 10, "F");
  doc.setFont("helvetica","bold"); doc.setFontSize(9);
  doc.text("PLAN", 23, 87); doc.text("STATUS", 130, 87); doc.text("AMOUNT", 187, 87, { align: "right" });
  doc.setFont("helvetica","normal"); doc.setFontSize(11);
  doc.text(inv.plan, 23, 100); doc.text(inv.status, 130, 100); doc.text(`$${Number(inv.amount).toFixed(2)}`, 187, 100, { align: "right" });
  doc.line(20, 110, 190, 110);
  doc.setFont("helvetica","bold"); doc.setFontSize(13);
  doc.text("TOTAL", 130, 122); doc.text(`$${Number(inv.amount).toFixed(2)}`, 187, 122, { align: "right" });
  doc.setFont("helvetica","normal"); doc.setFontSize(8); doc.setTextColor(120);
  const footerText = brand.invoiceFooter || `Thank you for choosing ${appName}. For support, contact gepardwebs@gmail.com`;
  doc.text(footerText, 105, 270, { align: "center" });
  doc.save(`${appName}-${displayNumber}.pdf`);
};

const AdminBillingInvoices = () => {
  const { toast } = useToast();
  const { settings } = usePlatformSettings();
  const brand: BrandOpts = {
    logo: settings?.logo_url,
    appName: settings?.app_name,
    tagline: settings?.tagline,
    invoicePrefix: settings?.invoice_prefix,
    companyAddress: settings?.invoice_branding?.company_address,
    taxId: settings?.invoice_branding?.tax_id,
    invoiceFooter: settings?.invoice_branding?.invoice_footer,
    includeBranding: settings?.invoice_branding?.include_branding !== false,
  };
  const [rows, setRows] = useState<Inv[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [delTarget, setDelTarget] = useState<Inv | null>(null);

  const [form, setForm] = useState(blank());
  const [busy, setBusy] = useState(false);
  const [pricingPlans, setPricingPlans] = useState<any[]>([]);

  useEffect(() => {
    fetch("/api/admin/pricing-plans")
      .then((r) => r.json())
      .then((d) => {
        if (d.success && Array.isArray(d.plans)) {
          setPricingPlans(d.plans);
        }
      })
      .catch(() => {});
  }, []);

  const planOptions = useMemo(() => {
    const list: { key: string; label: string; basePrice: number; cycle: string; planKey: string }[] = [];
    
    // Free
    list.push({ key: "free", label: "Free Plan", basePrice: 0, cycle: "forever", planKey: "free" });

    // Standard
    const std = pricingPlans.find((p) => p.plan_key === "standard");
    const stdMonthly = Number(std?.monthly_price ?? 9.99);
    const stdYearly = Number(std?.yearly_price ?? 49.99);
    const stdLifetime = Number(std?.lifetime_price ?? 299.99);
    list.push({ key: "standard_monthly", label: "Standard Monthly", basePrice: stdMonthly, cycle: "monthly", planKey: "standard" });
    list.push({ key: "standard_yearly", label: "Standard Yearly", basePrice: stdYearly, cycle: "yearly", planKey: "standard" });
    list.push({ key: "standard_lifetime", label: "Standard Lifetime", basePrice: stdLifetime, cycle: "lifetime", planKey: "standard" });

    // Premium
    const prem = pricingPlans.find((p) => p.plan_key === "premium");
    const premMonthly = Number(prem?.monthly_price ?? 19.99);
    const premYearly = Number(prem?.yearly_price ?? 149.99);
    const premLifetime = Number(prem?.lifetime_price ?? 499.99);
    list.push({ key: "premium_monthly", label: "Premium Monthly", basePrice: premMonthly, cycle: "monthly", planKey: "premium" });
    list.push({ key: "premium_yearly", label: "Premium Yearly", basePrice: premYearly, cycle: "yearly", planKey: "premium" });
    list.push({ key: "premium_lifetime", label: "Premium Lifetime", basePrice: premLifetime, cycle: "lifetime", planKey: "premium" });

    return list;
  }, [pricingPlans]);

  const handlePlanSelect = (selectedKey: string) => {
    const found = planOptions.find((o) => o.key === selectedKey || o.label.toLowerCase() === selectedKey.toLowerCase());
    if (found) {
      const taxRate = Number(settings?.tax_percentage ?? settings?.default_tax ?? 0);
      const tax = found.basePrice * (taxRate / 100);
      const total = Number((found.basePrice + tax).toFixed(2));
      setForm((f) => ({
        ...f,
        plan: found.label,
        amount: total,
      }));
    } else {
      setForm((f) => ({ ...f, plan: selectedKey }));
    }
  };

  const load = useCallback(async () => {
    try {
      const qUrl = search ? `/api/admin/invoices?search=${encodeURIComponent(search)}` : "/api/admin/invoices";
      const res = await fetch(qUrl);
      const json = await res.json();
      if (json.success && Array.isArray(json.invoices)) {
        setRows(json.invoices as Inv[]);
      } else {
        let q = supabase.from("invoices").select("*").order("created_at", { ascending: false });
        if (!search) q = q.limit(50);
        const { data } = await q;
        setRows((data as Inv[]) ?? []);
      }
    } catch {
      let q = supabase.from("invoices").select("*").order("created_at", { ascending: false });
      if (!search) q = q.limit(50);
      const { data } = await q;
      setRows((data as Inv[]) ?? []);
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    load();
    const ch = supabase.channel(`admin_inv_rt_${Math.random().toString(36).slice(2)}`).on("postgres_changes", { event: "*", schema: "public", table: "invoices" }, load).subscribe();
    const onRefresh = () => load();
    window.addEventListener("panel:refresh", onRefresh);
    window.addEventListener("geflow:data-refresh", onRefresh);
    return () => {
      supabase.removeChannel(ch);
      window.removeEventListener("panel:refresh", onRefresh);
      window.removeEventListener("geflow:data-refresh", onRefresh);
    };
  }, [load]);

  const filtered = useMemo(() => {
    if (!search) return rows;
    const q = search.toLowerCase();
    return rows.filter((r) =>
      r.invoice_number.toLowerCase().includes(q) ||
      r.client_name.toLowerCase().includes(q) ||
      r.billing_email.toLowerCase().includes(q));
  }, [rows, search]);

  const submit = async () => {
    if (!form.client_name.trim() || !form.billing_email.trim()) { toast({ title: "Client name and email required", variant: "destructive" }); return; }
    setBusy(true);
    const prefix = (settings?.invoice_prefix?.trim() || "INV").replace(/-+$/, "");
    const num = `${prefix}-${Date.now().toString().slice(-6)}`;
    const payload = {
      invoice_number: num,
      client_name: form.client_name.trim(),
      billing_email: form.billing_email.trim(),
      plan: form.plan,
      payment_method: form.payment_method,
      amount: Number(form.amount),
      status: form.status,
      issue_date: form.issue_date,
      notes: form.notes || null,
    };

    try {
      let createdInvoice: any = null;
      try {
        const res = await fetch("/api/admin/invoices", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const json = await res.json().catch(() => null);
        if (res.ok && json?.success && json?.invoice) {
          createdInvoice = json.invoice;
        }
      } catch {
        /* fallback to direct client insert via elevated proxy */
      }

      if (!createdInvoice) {
        const { data: dbData, error: dbErr } = await supabase
          .from("invoices")
          .insert(payload)
          .select("*")
          .single();
        if (dbErr) {
          throw new Error(dbErr.message || "Failed to create invoice");
        }
        createdInvoice = dbData || payload;
      }

      toast({ title: "Invoice created" });
      setOpen(false);
      if (createdInvoice) downloadInvoicePdf(createdInvoice as any, brand);
      setForm(blank());
      load();
    } catch (err: any) {
      toast({ title: "Save failed", description: err.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!delTarget) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/invoices/${delTarget.id}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to delete invoice");
      }
      toast({ title: "Invoice deleted", description: delTarget.invoice_number });
      setDelTarget(null);
      load();
    } catch (err: any) {
      toast({ title: "Delete failed", description: err.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };


  return (
    <PanelLayout navItems={ADMIN_NAV} {...ADMIN_IDENTITY} isAdmin>
      <BillingTabs />

      <div className="flex items-center gap-3 mb-6 flex-wrap">
        <div className="relative flex-1 min-w-[260px]">
          <Search className="h-4 w-4 absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search business, ID or email..."
            className="h-12 w-full pl-11 pr-4 bg-card border border-border rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" />
        </div>
        <Button onClick={() => setOpen(true)} className="cta-btn h-12 px-5 rounded-xl bg-sky-500 hover:bg-sky-600 text-white font-bold shadow-md shadow-sky-500/25">
          <Plus className="h-4 w-4 mr-2" /> New Manual Invoice
        </Button>
      </div>

      <div className="premium-card card-glow-sky rounded-2xl overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-[10px] font-bold tracking-widest text-muted-foreground border-b border-border bg-muted/20">
              <th className="text-left px-6 py-4">ID / STATUS</th>
              <th className="text-left px-4 py-4">BILLING ENTITY</th>
              <th className="text-center px-4 py-4">ISSUE DATE</th>
              <th className="text-center px-4 py-4">GATEWAY</th>
              <th className="text-right px-4 py-4">AMOUNT</th>
              <th className="text-right px-6 py-4">&nbsp;</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <TableRowSkeletons rows={5} columns={6} />
            ) : filtered.length === 0 ? (
              <tr><td colSpan={6} className="p-12 text-center text-muted-foreground">No invoices yet — create one with "New Manual Invoice".</td></tr>
            ) : filtered.map((r) => (
              <tr key={r.id} className="border-b border-border last:border-0 hover:bg-muted/30">
                <td className="px-6 py-4">
                  <p className="font-bold">{r.invoice_number}</p>
                  <span className={`inline-block mt-1 px-2 py-0.5 rounded-md text-[9px] font-bold tracking-wider uppercase ${statusBadge(r.status)}`}>{r.status}</span>
                </td>
                <td className="px-4 py-4">
                  <p className="font-bold">{r.client_name}</p>
                  <p className="text-xs text-muted-foreground">{r.billing_email}</p>
                </td>
                <td className="px-4 py-4 text-center text-muted-foreground">{r.issue_date}</td>
                <td className="px-4 py-4 text-center">{r.payment_method}</td>
                <td className="px-4 py-4 text-right font-bold">${Number(r.amount).toFixed(2)}</td>
                <td className="px-6 py-4 text-right">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button className="h-8 w-8 rounded-lg hover:bg-muted inline-flex items-center justify-center"><MoreVertical className="h-4 w-4" /></button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onClick={() => downloadInvoicePdf(r as any, brand)}><Download className="h-4 w-4 mr-2" /> Download PDF</DropdownMenuItem>
                      <DropdownMenuItem onClick={() => setDelTarget(r)} className="text-rose-500 focus:text-rose-500"><Trash2 className="h-4 w-4 mr-2" /> Delete Invoice</DropdownMenuItem>
                    </DropdownMenuContent>

                  </DropdownMenu>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>New Manual Invoice</DialogTitle>
            <DialogDescription>Fill the form on the left — preview updates instantly on the right.</DialogDescription>
          </DialogHeader>
          <div className="grid md:grid-cols-2 gap-6">
            {/* LEFT: form */}
            <div className="space-y-3">
              <Field label="CLIENT NAME"><input value={form.client_name} onChange={(e) => setForm((f) => ({ ...f, client_name: e.target.value }))} className="h-10 w-full px-3 bg-muted/40 rounded-lg text-sm" /></Field>
              <Field label="BILLING EMAIL"><input value={form.billing_email} onChange={(e) => setForm((f) => ({ ...f, billing_email: e.target.value }))} className="h-10 w-full px-3 bg-muted/40 rounded-lg text-sm" /></Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="SUBSCRIPTION PLAN">
                  <Select value={form.plan} onValueChange={handlePlanSelect}>
                    <SelectTrigger className="h-10 bg-muted/40 border-0"><SelectValue placeholder="Select plan..." /></SelectTrigger>
                    <SelectContent>
                      {planOptions.map((opt) => (
                        <SelectItem key={opt.key} value={opt.key}>
                          {opt.label} (${opt.basePrice.toFixed(2)})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="PAYMENT METHOD">
                  <Select value={form.payment_method} onValueChange={(v) => setForm((f) => ({ ...f, payment_method: v }))}>
                    <SelectTrigger className="h-10 bg-muted/40 border-0"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {["Stripe","PayPal","Credit Card","Bank Transfer","Admin Manual Assignment","Manual","N/A"].map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="TOTAL AMOUNT ($)"><input type="number" step="0.01" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: Number(e.target.value) }))} className="h-10 w-full px-3 bg-muted/40 rounded-lg text-sm" /></Field>
                <Field label="STATUS">
                  <Select value={form.status} onValueChange={(v) => setForm((f) => ({ ...f, status: v }))}>
                    <SelectTrigger className="h-10 bg-muted/40 border-0"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {["paid","pending","overdue","refunded"].map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              <Field label="ISSUE DATE"><input type="date" value={form.issue_date} onChange={(e) => setForm((f) => ({ ...f, issue_date: e.target.value }))} className="h-10 w-full px-3 bg-muted/40 rounded-lg text-sm" /></Field>
              <Button onClick={submit} disabled={busy} className="cta-btn w-full h-11 rounded-xl bg-sky-500 hover:bg-sky-600 text-white font-bold mt-2">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Download className="h-4 w-4 mr-2" /> Create &amp; Download PDF</>}
              </Button>
            </div>

            {/* RIGHT: preview */}
            <div className="glass-card card-glow-indigo rounded-2xl p-6">
              <div className="flex items-start justify-between mb-4">
                <div>
                  {brand.logo ? (
                    <img src={brand.logo} alt={brand.appName || "Logo"} className="animate-float-soft h-8 max-w-[150px] object-contain mb-1" />
                  ) : (
                    <div className="flex items-center gap-2 mb-1">
                      <div className="h-7 w-7 rounded-lg bg-gradient-to-br from-violet-500 to-sky-400 flex items-center justify-center text-white font-extrabold text-xs shadow-xs">
                        {(brand.appName || "G").charAt(0).toUpperCase()}
                      </div>
                      <span className="text-lg font-black text-foreground">{brand.appName || "GeFlow"}</span>
                    </div>
                  )}
                  <p className="text-[10px] text-muted-foreground">{brand.tagline || "Enterprise Retail POS & ERP"}</p>
                </div>
                <div className="text-right">
                  <p className="font-bold">INVOICE</p>
                  <p className="text-[10px] text-muted-foreground">PREVIEW</p>
                  <p className="text-xs mt-1">{form.issue_date}</p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3 mb-4">
                <div><p className="text-[10px] font-bold tracking-widest text-muted-foreground">BILL TO</p><p className="font-bold mt-1">{form.client_name || "Client name"}</p><p className="text-xs text-muted-foreground">{form.billing_email || "client@email.com"}</p></div>
                <div className="text-right"><p className="text-[10px] font-bold tracking-widest text-muted-foreground">METHOD</p><p className="font-bold mt-1">{form.payment_method}</p></div>
              </div>
              <div className="bg-background rounded-lg p-3 mb-3">
                <div className="flex justify-between text-[10px] font-bold tracking-widest text-muted-foreground mb-2">
                  <span>PLAN</span><span>STATUS</span><span>AMOUNT</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="capitalize">{form.plan}</span>
                  <span className="capitalize">{form.status}</span>
                  <span className="font-bold">${Number(form.amount).toFixed(2)}</span>
                </div>
              </div>
              <div className="flex justify-between border-t border-border pt-3">
                <span className="font-bold">TOTAL</span>
                <span className="text-xl font-bold text-sky-500">${Number(form.amount).toFixed(2)}</span>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!delTarget} onOpenChange={(o) => !o && setDelTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete invoice?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes <span className="font-semibold">{delTarget?.invoice_number}</span>. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-rose-500 hover:bg-rose-600 text-white">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PanelLayout>

  );
};

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div><p className="text-[10px] font-bold tracking-widest text-muted-foreground mb-1.5">{label}</p>{children}</div>
);

export default AdminBillingInvoices;

import { useEffect, useState } from "react";
import { Plus, Trash2, Save, Loader2, MessageSquareQuote } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export interface SocialProofQuoteItem {
  id: string;
  quote: string;
  author: string;
  storeType: string;
  city: string;
}

const getAuthHeaders = async () => {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  try {
    const { data } = await supabase.auth.getSession();
    const token = data?.session?.access_token;
    if (token) headers.Authorization = `Bearer ${token}`;
  } catch {
    /* ignore */
  }
  return headers;
};

export const AdminSocialProofManager = () => {
  const { toast } = useToast();
  const [quotes, setQuotes] = useState<SocialProofQuoteItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const headers = await getAuthHeaders();
        const res = await fetch(`/api/admin/social-proof?_t=${Date.now()}`, {
          headers,
          cache: "no-store",
        });
        if (res.ok) {
          const json = await res.json();
          if (active && Array.isArray(json?.quotes)) {
            setQuotes(json.quotes);
          }
        }
      } catch (err) {
        console.warn("Failed to load customer quotes:", err);
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, []);

  const addQuote = () => {
    setQuotes((prev) => [
      ...prev,
      {
        id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        quote: "",
        author: "",
        storeType: "",
        city: "",
      },
    ]);
  };

  const updateQuote = (id: string, field: keyof SocialProofQuoteItem, value: string) => {
    setQuotes((prev) => prev.map((q) => (q.id === id ? { ...q, [field]: value } : q)));
  };

  const removeQuote = (id: string) => {
    setQuotes((prev) => prev.filter((q) => q.id !== id));
  };

  const saveQuotes = async () => {
    const incomplete = quotes.some((q) => q.quote.trim().length < 10 || q.storeType.trim().length < 2);
    if (incomplete) {
      toast({
        title: "Complete each quote first",
        description: "Each entry needs a short customer quote (10+ characters) and a store type (e.g. Pharmacy).",
        variant: "destructive",
      });
      return;
    }

    setSaving(true);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch("/api/admin/social-proof", {
        method: "POST",
        headers,
        body: JSON.stringify({ quotes }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "Could not save customer quotes.");
      }
      setQuotes(Array.isArray(json.quotes) ? json.quotes : quotes);
      window.dispatchEvent(new CustomEvent("geflow:social-proof-updated"));
      toast({
        title: "Customer quotes saved",
        description: "Verified quotes are now live on your public homepage.",
      });
    } catch (err: any) {
      toast({
        title: "Save failed",
        description: err?.message || "Please try again.",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="premium-card card-glow-sky p-4 sm:p-6 w-full rounded-2xl min-w-0 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <MessageSquareQuote className="h-5 w-5 text-sky-500 shrink-0" />
            <h3 className="font-bold text-base sm:text-lg">Homepage Customer Quotes</h3>
          </div>
          <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
            Manage verified reviews shown in the homepage slider (add 5–7+ real customer quotes with name, role/business, and city; slider arrows and auto-advance activate automatically with 2+ reviews).
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <Button type="button" variant="outline" size="sm" onClick={addQuote} className="rounded-xl gap-1.5">
            <Plus className="h-4 w-4" /> Add Quote
          </Button>
          <Button type="button" size="sm" onClick={saveQuotes} disabled={saving || loading} className="cta-btn rounded-xl gap-1.5">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save Quotes
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="py-10 text-center text-sm text-muted-foreground">Loading customer quotes...</div>
      ) : quotes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center">
          <p className="font-semibold text-sm text-foreground">No customer quotes added yet</p>
          <p className="text-xs text-muted-foreground mt-1 max-w-md mx-auto">
            Message 2 or 3 early users and ask what GeFlow saves them in one sentence. Click &ldquo;Add Quote&rdquo; to publish them with their store type and city.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {quotes.map((item, idx) => (
            <div key={item.id} className="rounded-xl border border-border bg-muted/20 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Quote #{idx + 1}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  onClick={() => removeQuote(item.id)}
                  aria-label={`Remove quote ${idx + 1}`}
                  className="h-8 w-8 text-muted-foreground hover:text-rose-500"
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
              <div>
                <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Customer Quote
                </Label>
                <Textarea
                  value={item.quote}
                  onChange={(e) => updateQuote(item.id, "quote", e.target.value)}
                  placeholder="Example: We cut expiry waste in half and finish closing cash counts in under 5 minutes."
                  className="mt-1.5 min-h-[72px]"
                  maxLength={320}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Owner Name (Optional)
                  </Label>
                  <Input
                    value={item.author}
                    onChange={(e) => updateQuote(item.id, "author", e.target.value)}
                    placeholder="e.g. Amina K."
                    className="mt-1.5"
                    maxLength={80}
                  />
                </div>
                <div>
                  <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    Store Type *
                  </Label>
                  <Input
                    value={item.storeType}
                    onChange={(e) => updateQuote(item.id, "storeType", e.target.value)}
                    placeholder="e.g. Independent Pharmacy"
                    className="mt-1.5"
                    maxLength={80}
                  />
                </div>
                <div>
                  <Label className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                    City / Region
                  </Label>
                  <Input
                    value={item.city}
                    onChange={(e) => updateQuote(item.id, "city", e.target.value)}
                    placeholder="e.g. Lagos"
                    className="mt-1.5"
                    maxLength={80}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

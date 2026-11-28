import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';

/**
 * Live FX rates with USD as the base.
 * Primary source: open.er-api.com (free, no key).
 * Fallback: Gemini or OpenAI rate lookup when primary source is unreachable.
 * Results are cached in-memory for 1 hour per isolate.
 */
const CACHE_TTL_MS = 15 * 60 * 1000;
let cache: { at: number; rates: Record<string, number> } | null = null;

const fromGemini = async (codes: string[]): Promise<Record<string, number>> => {
  const geminiKey = Deno.env.get('GEMINI_API_KEY');
  const openaiKey = Deno.env.get('OPENAI_API_KEY');
  const key = geminiKey || openaiKey;
  if (!key) return {};
  const endpoint = geminiKey
    ? 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
    : 'https://api.openai.com/v1/chat/completions';
  const model = geminiKey ? 'gemini-2.0-flash' : 'gpt-4o-mini';
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: 'You are an FX rate service. Reply with JSON only.' },
        {
          role: 'user',
          content: `Give the latest approximate exchange rates with USD as base for these currencies: ${codes.join(', ')}. Respond as JSON: {"USD":1,"PKR":276.89,...} with no extra text.`,
        },
      ],
    }),
  });
  if (!res.ok) return {};
  const json = await res.json();
  const text = json?.choices?.[0]?.message?.content ?? '';
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return {};
  try {
    const parsed = JSON.parse(match[0]);
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) out[k.toUpperCase()] = n;
    }
    return out;
  } catch {
    return {};
  }
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  const wanted = [
    'USD', 'EUR', 'GBP', 'PKR', 'INR', 'AED', 'SAR', 'QAR', 'KWD', 'BHD', 'OMR',
    'TRY', 'EGP', 'NGN', 'ZAR', 'KES', 'CAD', 'AUD', 'NZD', 'CHF', 'SEK', 'NOK',
    'DKK', 'PLN', 'CZK', 'RUB', 'CNY', 'JPY', 'KRW', 'HKD', 'SGD', 'MYR', 'IDR',
    'THB', 'PHP', 'VND', 'BDT', 'LKR', 'AFN', 'BRL', 'MXN', 'ARS',
  ];

  if (cache && Date.now() - cache.at < CACHE_TTL_MS) {
    return new Response(JSON.stringify({ base: 'USD', rates: cache.rates, cached: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  let rates: Record<string, number> = {};
  try {
    const r = await fetch('https://open.er-api.com/v6/latest/USD');
    if (r.ok) {
      const j = await r.json();
      if (j?.rates) {
        for (const c of wanted) if (Number.isFinite(j.rates[c])) rates[c] = Number(j.rates[c]);
      }
    }
  } catch (_e) {
    // fall through to AI
  }

  if (Object.keys(rates).length < 3) {
    rates = { ...(await fromGemini(wanted)), ...rates };
  }

  rates.USD = 1;

  if (Object.keys(rates).length > 1) cache = { at: Date.now(), rates };

  return new Response(JSON.stringify({ base: 'USD', rates, cached: false }), {
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
});

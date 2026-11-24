import { supabase } from "@/integrations/supabase/client";

export const ALARM_RINGTONES = [
  { id: "single_bell", name: "Single Bell 🔔 (Standard Default)", icon: "🔔" },
  { id: "double_chime", name: "Double Chime 🛎️ (Warm Retail)", icon: "🛎️" },
  { id: "triple_ding", name: "Triple Ding 🔔 (High Urgency)", icon: "🔔" },
  { id: "soft_sonar", name: "Soft Sonar 📡 (Subtle Echo)", icon: "📡" },
  { id: "digital_pulse", name: "Digital Pulse ⚡ (Modern Tech)", icon: "⚡" },
  { id: "cash_register", name: "Cash Register 💰 (Ka-Ching)", icon: "💰" },
  { id: "marimba_pop", name: "Marimba Pop 🎶 (Pleasant Melodic)", icon: "🎶" },
  { id: "crystal_glass", name: "Crystal Glass 🍷 (Clean High Ting)", icon: "🍷" },
  { id: "warning_beep", name: "Warning Beep ⚠️ (Attention Horn)", icon: "⚠️" },
  { id: "gentle_pluck", name: "Gentle Pluck 🎸 (Soft Harmonic)", icon: "🎸" },
  { id: "airport_ding", name: "Airport Chime 🛫 (Two-Tone Concierge)", icon: "🛫" },
  { id: "bubble_pop", name: "Bubble Pop 🫧 (Playful Bounce)", icon: "🫧" },
  { id: "elevator_ping", name: "Elevator Ping 🛗 (Classic Ping)", icon: "🛗" },
  { id: "brass_fanfare", name: "Brass Fanfare 🎺 (Bright Alert)", icon: "🎺" },
  { id: "zen_bowl", name: "Tibetan Bowl 🧘 (Calm Resonant)", icon: "🧘" },
  { id: "radar_sweep", name: "Radar Sweep 🛸 (Futuristic Scan)", icon: "🛸" },
  { id: "woodblock_tap", name: "Woodblock Tap 🪵 (Percussion Tap)", icon: "🪵" },
  { id: "arcade_blip", name: "Arcade Blip 🕹️ (Retro 8-Bit)", icon: "🕹️" },
  { id: "subtle_pulse", name: "Subtle Pulse 🎧 (Low-Key Ambient)", icon: "🎧" },
  { id: "crystal_ting", name: "Crystal Ting ✨ (Double Shimmer)", icon: "✨" },
];

export interface StockAlertSettings {
  outOfStockNotify: boolean;
  alertAudible: boolean;
  inAppAlerts: boolean;
  alertRingtone: string;
  lowStockThreshold: number;
  highReturnAlert: boolean;
  emailDigestFrequency: "instant" | "daily" | "weekly" | "off";
  alertRecipients: string;
}

export type StockAlertType = "zero_stock" | "low_stock" | "test_alert";

export interface StockAlertNotificationRecord {
  id: string;
  businessId: string;
  productId: string;
  productName: string;
  prevStock: number;
  nextStock: number;
  threshold: number;
  alertType: StockAlertType;
  ringtone: string;
  title: string;
  description: string;
  source: "pos_sale" | "stock_update" | "branch_transfer" | "test_alert";
  unread: boolean;
  createdAt: string;
  link: string;
}

export interface StockTransitionInput {
  businessId: string;
  productId: string;
  productName: string;
  prevStock: number;
  nextStock: number;
  minStockAlert?: number;
  uomLabel?: string;
  source: "pos_sale" | "stock_update" | "branch_transfer" | "test_alert";
  userId?: string;
  settings?: Partial<StockAlertSettings>;
}

export interface StockTransitionEvaluation {
  triggered: boolean;
  alertType?: StockAlertType;
  reason?: string;
  threshold: number;
  shouldPlaySound: boolean;
  ringtone: string;
  shouldNotifyBell: boolean;
  title?: string;
  description?: string;
}

// Track zero-stock transitions per business+product so 0->0 does not spam while restock>0 re-arms it
const zeroStockTriggeredKeys = new Set<string>();
const lowStockTriggeredKeys = new Set<string>();
const recentAudioDedupeMap = new Map<string, number>();

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
  if (!AudioCtx) return null;
  try {
    if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === "suspended" && typeof sharedAudioCtx.resume === "function") {
      sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function playAlarmSound(soundId: string = "single_bell"): boolean {
  try {
    const ctx = getAudioContext();
    if (!ctx) return false;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    switch (soundId) {
      case "double_chime":
        osc.frequency.setValueAtTime(659.25, now);
        osc.frequency.setValueAtTime(880, now + 0.12);
        gain.gain.setValueAtTime(0.3, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
        osc.start(now);
        osc.stop(now + 0.6);
        break;
      case "triple_ding":
        [0, 0.1, 0.2].forEach((offset, idx) => {
          const o = ctx.createOscillator();
          const g = ctx.createGain();
          o.connect(g);
          g.connect(ctx.destination);
          o.frequency.setValueAtTime(800 + idx * 200, now + offset);
          g.gain.setValueAtTime(0.25, now + offset);
          g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.25);
          o.start(now + offset);
          o.stop(now + offset + 0.25);
        });
        break;
      case "cash_register":
        osc.frequency.setValueAtTime(987.77, now);
        osc.frequency.exponentialRampToValueAtTime(1318.51, now + 0.1);
        gain.gain.setValueAtTime(0.35, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
        osc.start(now);
        osc.stop(now + 0.45);
        break;
      case "warning_beep":
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(440, now);
        osc.frequency.setValueAtTime(880, now + 0.15);
        gain.gain.setValueAtTime(0.25, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
        osc.start(now);
        osc.stop(now + 0.4);
        break;
      case "airport_ding":
        osc.frequency.setValueAtTime(587.33, now);
        osc.frequency.setValueAtTime(880, now + 0.2);
        gain.gain.setValueAtTime(0.3, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
        osc.start(now);
        osc.stop(now + 0.7);
        break;
      case "soft_sonar":
        osc.type = "sine";
        osc.frequency.setValueAtTime(1200, now);
        osc.frequency.exponentialRampToValueAtTime(600, now + 0.5);
        gain.gain.setValueAtTime(0.2, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
        osc.start(now);
        osc.stop(now + 0.5);
        break;
      case "digital_pulse":
        osc.type = "square";
        osc.frequency.setValueAtTime(1046.5, now);
        osc.frequency.setValueAtTime(1318.5, now + 0.08);
        gain.gain.setValueAtTime(0.25, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        osc.start(now);
        osc.stop(now + 0.35);
        break;
      case "marimba_pop":
        osc.type = "triangle";
        osc.frequency.setValueAtTime(523.25, now);
        osc.frequency.setValueAtTime(1046.5, now + 0.06);
        gain.gain.setValueAtTime(0.3, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
        osc.start(now);
        osc.stop(now + 0.4);
        break;
      case "crystal_glass":
        osc.type = "sine";
        osc.frequency.setValueAtTime(1760, now);
        gain.gain.setValueAtTime(0.25, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
        osc.start(now);
        osc.stop(now + 0.9);
        break;
      case "gentle_pluck":
        osc.type = "triangle";
        osc.frequency.setValueAtTime(329.63, now);
        gain.gain.setValueAtTime(0.3, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
        osc.start(now);
        osc.stop(now + 0.5);
        break;
      case "bubble_pop":
        osc.type = "sine";
        osc.frequency.setValueAtTime(400, now);
        osc.frequency.exponentialRampToValueAtTime(900, now + 0.12);
        gain.gain.setValueAtTime(0.25, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        osc.start(now);
        osc.stop(now + 0.25);
        break;
      case "elevator_ping":
        osc.type = "sine";
        osc.frequency.setValueAtTime(783.99, now);
        gain.gain.setValueAtTime(0.35, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.7);
        osc.start(now);
        osc.stop(now + 0.7);
        break;
      case "brass_fanfare":
        [0, 0.1, 0.2].forEach((offset, idx) => {
          const notes = [523.25, 659.25, 783.99];
          const o = ctx.createOscillator();
          const g = ctx.createGain();
          o.type = "sawtooth";
          o.connect(g);
          g.connect(ctx.destination);
          o.frequency.setValueAtTime(notes[idx], now + offset);
          g.gain.setValueAtTime(0.18, now + offset);
          g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.25);
          o.start(now + offset);
          o.stop(now + offset + 0.25);
        });
        break;
      case "zen_bowl":
        osc.type = "sine";
        osc.frequency.setValueAtTime(440, now);
        gain.gain.setValueAtTime(0.3, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 1.2);
        osc.start(now);
        osc.stop(now + 1.2);
        break;
      case "radar_sweep":
        osc.type = "sine";
        osc.frequency.setValueAtTime(400, now);
        osc.frequency.linearRampToValueAtTime(1600, now + 0.35);
        gain.gain.setValueAtTime(0.2, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
        osc.start(now);
        osc.stop(now + 0.4);
        break;
      case "woodblock_tap":
        osc.type = "triangle";
        osc.frequency.setValueAtTime(600, now);
        gain.gain.setValueAtTime(0.35, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
        osc.start(now);
        osc.stop(now + 0.15);
        break;
      case "arcade_blip":
        osc.type = "square";
        osc.frequency.setValueAtTime(300, now);
        osc.frequency.exponentialRampToValueAtTime(1200, now + 0.15);
        gain.gain.setValueAtTime(0.2, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
        osc.start(now);
        osc.stop(now + 0.2);
        break;
      case "subtle_pulse":
        [0, 0.12].forEach((offset) => {
          const o = ctx.createOscillator();
          const g = ctx.createGain();
          o.type = "sine";
          o.connect(g);
          g.connect(ctx.destination);
          o.frequency.setValueAtTime(520, now + offset);
          g.gain.setValueAtTime(0.15, now + offset);
          g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.12);
          o.start(now + offset);
          o.stop(now + offset + 0.12);
        });
        break;
      case "crystal_ting":
        [0, 0.08].forEach((offset, idx) => {
          const o = ctx.createOscillator();
          const g = ctx.createGain();
          o.type = "sine";
          o.connect(g);
          g.connect(ctx.destination);
          o.frequency.setValueAtTime(idx === 0 ? 1480 : 2200, now + offset);
          g.gain.setValueAtTime(0.2, now + offset);
          g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.6);
          o.start(now + offset);
          o.stop(now + offset + 0.6);
        });
        break;
      default: // single_bell
        osc.type = "sine";
        osc.frequency.setValueAtTime(880, now);
        gain.gain.setValueAtTime(0.35, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.8);
        osc.start(now);
        osc.stop(now + 0.8);
        break;
    }
    return true;
  } catch (e) {
    console.debug("Audio synthesis notice:", e);
    return false;
  }
}

export function resetStockAlertTransitionCache(): void {
  zeroStockTriggeredKeys.clear();
  lowStockTriggeredKeys.clear();
  recentAudioDedupeMap.clear();
  if (sharedAudioCtx && typeof sharedAudioCtx.close === "function" && sharedAudioCtx.state !== "closed") {
    try {
      sharedAudioCtx.close().catch(() => {});
    } catch {
      /* ignore close errors */
    }
  }
  sharedAudioCtx = null;
}

export function getResolvedStockAlertSettings(
  businessId?: string | null,
  fallbackLowStockLimit?: number
): StockAlertSettings {
  const defaults: StockAlertSettings = {
    outOfStockNotify: true,
    alertAudible: true,
    inAppAlerts: true,
    alertRingtone: "single_bell",
    lowStockThreshold: fallbackLowStockLimit ?? 10,
    highReturnAlert: true,
    emailDigestFrequency: "daily",
    alertRecipients: "",
  };

  if (typeof window === "undefined" || typeof localStorage === "undefined") {
    return defaults;
  }

  try {
    const rawBiz = businessId ? localStorage.getItem(`geflow_settings_${businessId}`) : null;
    const rawGlobal = localStorage.getItem("geflow_settings_global");
    const raw = rawBiz || rawGlobal;
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      outOfStockNotify: parsed.outOfStockNotify !== undefined ? Boolean(parsed.outOfStockNotify) : defaults.outOfStockNotify,
      alertAudible: parsed.alertAudible !== undefined ? Boolean(parsed.alertAudible) : defaults.alertAudible,
      inAppAlerts: parsed.inAppAlerts !== undefined ? Boolean(parsed.inAppAlerts) : defaults.inAppAlerts,
      alertRingtone: typeof parsed.alertRingtone === "string" && parsed.alertRingtone.trim()
        ? parsed.alertRingtone.trim()
        : defaults.alertRingtone,
      lowStockThreshold: parsed.lowStockThreshold !== undefined && Number.isFinite(Number(parsed.lowStockThreshold))
        ? Math.max(1, Number(parsed.lowStockThreshold))
        : defaults.lowStockThreshold,
      highReturnAlert: parsed.highReturnAlert !== undefined ? Boolean(parsed.highReturnAlert) : defaults.highReturnAlert,
      emailDigestFrequency: parsed.emailDigestFrequency || defaults.emailDigestFrequency,
      alertRecipients: typeof parsed.alertRecipients === "string" ? parsed.alertRecipients : defaults.alertRecipients,
    };
  } catch {
    return defaults;
  }
}

export async function syncStockAlertSettingsFromServer(businessId?: string | null): Promise<StockAlertSettings> {
  const local = getResolvedStockAlertSettings(businessId);
  if (!businessId || typeof fetch === "undefined") return local;
  try {
    const res = await fetch(`/api/sync/settings?businessId=${encodeURIComponent(businessId)}`);
    if (!res.ok) return local;
    const json = await res.json();
    if (!json?.success || !json?.settings) return local;

    const server = json.settings;
    if (typeof localStorage !== "undefined") {
      const key = `geflow_settings_${businessId}`;
      const existingRaw = localStorage.getItem(key);
      const existing = existingRaw ? JSON.parse(existingRaw) : {};
      const merged = {
        ...existing,
        ...(server.outOfStockNotify !== undefined ? { outOfStockNotify: Boolean(server.outOfStockNotify) } : {}),
        ...(server.alertAudible !== undefined ? { alertAudible: Boolean(server.alertAudible) } : {}),
        ...(server.inAppAlerts !== undefined ? { inAppAlerts: Boolean(server.inAppAlerts) } : {}),
        ...(server.alertRingtone ? { alertRingtone: server.alertRingtone } : {}),
        ...(server.lowStockThreshold !== undefined ? { lowStockThreshold: Number(server.lowStockThreshold) || 10 } : {}),
        ...(server.expiryWarningDays !== undefined ? { expiryWarningDays: Number(server.expiryWarningDays) || 30 } : {}),
        ...(server.highReturnAlert !== undefined ? { highReturnAlert: Boolean(server.highReturnAlert) } : {}),
        ...(server.emailDigestFrequency ? { emailDigestFrequency: server.emailDigestFrequency } : {}),
        ...(server.alertRecipients !== undefined ? { alertRecipients: server.alertRecipients } : {}),
      };
      localStorage.setItem(key, JSON.stringify(merged));
    }
    return getResolvedStockAlertSettings(businessId);
  } catch {
    return local;
  }
}

export function evaluateStockAlertTransition(input: StockTransitionInput): StockTransitionEvaluation {
  const resolvedSettings: StockAlertSettings = {
    ...getResolvedStockAlertSettings(input.businessId),
    ...(input.settings || {}),
  };
  const threshold = Math.max(
    1,
    Number(input.minStockAlert ?? resolvedSettings.lowStockThreshold ?? 5)
  );
  const ringtone = resolvedSettings.alertRingtone || "single_bell";
  const key = `${input.businessId}:${input.productId}`;
  const prevStock = Number(input.prevStock) || 0;
  const nextStock = Number(input.nextStock) || 0;
  const unitLabel = input.uomLabel || "unit";

  // Re-arm transition tracker once stock is replenished back above 0 / threshold
  if (nextStock > 0) {
    zeroStockTriggeredKeys.delete(key);
  }
  if (nextStock > threshold) {
    lowStockTriggeredKeys.delete(key);
  }

  // 1. Zero Stock Immediate Transition (prevStock > 0 && nextStock <= 0)
  if (prevStock > 0 && nextStock <= 0) {
    if (!resolvedSettings.outOfStockNotify) {
      return {
        triggered: false,
        reason: "zero_stock_alarm_disabled",
        threshold,
        shouldPlaySound: false,
        ringtone,
        shouldNotifyBell: false,
      };
    }

    if (zeroStockTriggeredKeys.has(key)) {
      return {
        triggered: false,
        reason: "already_zero_stock",
        threshold,
        shouldPlaySound: false,
        ringtone,
        shouldNotifyBell: false,
      };
    }

    zeroStockTriggeredKeys.add(key);
    return {
      triggered: true,
      alertType: "zero_stock",
      threshold,
      shouldPlaySound: Boolean(resolvedSettings.alertAudible),
      ringtone,
      shouldNotifyBell: resolvedSettings.inAppAlerts !== false,
      title: `🚨 Zero Stock Alarm: ${input.productName}`,
      description: `${input.productName} just reached 0 ${unitLabel}s (was ${prevStock}). Immediate restock required.`,
    };
  }

  // 2. Low Stock Threshold Crossing (prevStock > threshold && 0 < nextStock <= threshold)
  if (prevStock > threshold && nextStock > 0 && nextStock <= threshold) {
    if (!resolvedSettings.alertAudible && !resolvedSettings.inAppAlerts) {
      return {
        triggered: false,
        reason: "low_stock_alerts_disabled",
        threshold,
        shouldPlaySound: false,
        ringtone,
        shouldNotifyBell: false,
      };
    }
    if (lowStockTriggeredKeys.has(key)) {
      return {
        triggered: false,
        reason: "already_low_stock",
        threshold,
        shouldPlaySound: false,
        ringtone,
        shouldNotifyBell: false,
      };
    }
    lowStockTriggeredKeys.add(key);
    return {
      triggered: true,
      alertType: "low_stock",
      threshold,
      shouldPlaySound: Boolean(resolvedSettings.alertAudible),
      ringtone,
      shouldNotifyBell: resolvedSettings.inAppAlerts !== false,
      title: `⚠️ Low Stock Warning: ${input.productName}`,
      description: `${input.productName} dropped to ${nextStock} ${unitLabel}s (alert threshold: ${threshold}).`,
    };
  }

  return {
    triggered: false,
    reason: "no_threshold_crossing",
    threshold,
    shouldPlaySound: false,
    ringtone,
    shouldNotifyBell: false,
  };
}

const STORAGE_PREFIX = "geflow_stock_alerts_";

export function getStoredStockAlerts(businessId?: string | null): StockAlertNotificationRecord[] {
  if (!businessId || typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${businessId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((a) => a && a.businessId === businessId) : [];
  } catch {
    return [];
  }
}

export function saveStoredStockAlert(businessId: string, alert: StockAlertNotificationRecord): void {
  if (!businessId || typeof localStorage === "undefined") return;
  try {
    const existing = getStoredStockAlerts(businessId);
    const updated = [alert, ...existing.filter((a) => a.id !== alert.id)].slice(0, 50);
    localStorage.setItem(`${STORAGE_PREFIX}${businessId}`, JSON.stringify(updated));
  } catch {
    /* ignore storage limits */
  }
}

async function persistMarkReadToBackend(businessId: string): Promise<void> {
  if (!businessId || typeof fetch === "undefined") return;
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    try {
      const { data } = await supabase.auth.getSession();
      if (data?.session?.access_token) {
        headers.Authorization = `Bearer ${data.session.access_token}`;
      }
    } catch {
      /* ignore session lookup issues */
    }
    if (!headers.Authorization) return;
    await fetch("/api/user/notifications/stock-alert/read", {
      method: "POST",
      headers,
      body: JSON.stringify({ businessId }),
    });
  } catch {
    /* ignore */
  }
}

export function markStockAlertsSeen(businessId?: string | null): void {
  if (!businessId) return;
  if (typeof localStorage !== "undefined") {
    try {
      const existing = getStoredStockAlerts(businessId);
      if (existing.length > 0) {
        const updated = existing.map((a) => ({ ...a, unread: false }));
        localStorage.setItem(`${STORAGE_PREFIX}${businessId}`, JSON.stringify(updated));
      }
    } catch {
      /* ignore */
    }
  }
  void persistMarkReadToBackend(businessId);
}

export function clearStoredStockAlerts(businessId?: string | null): void {
  if (!businessId || typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(`${STORAGE_PREFIX}${businessId}`);
  } catch {
    /* ignore */
  }
}

function shouldPlayAudioNow(dedupeKey: string): boolean {
  const now = Date.now();
  const prev = recentAudioDedupeMap.get(dedupeKey);
  if (prev && now - prev < 1500) {
    return false;
  }
  recentAudioDedupeMap.set(dedupeKey, now);
  return true;
}

async function persistAlertToBackend(record: StockAlertNotificationRecord, userId?: string): Promise<void> {
  if (typeof fetch === "undefined") return;
  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    try {
      const { data } = await supabase.auth.getSession();
      if (data?.session?.access_token) {
        headers.Authorization = `Bearer ${data.session.access_token}`;
      }
    } catch {
      /* ignore session fetch failures in test env */
    }
    await fetch("/api/user/notifications/stock-alert", {
      method: "POST",
      headers,
      body: JSON.stringify({
        businessId: record.businessId,
        productId: record.productId,
        productName: record.productName,
        prevStock: record.prevStock,
        nextStock: record.nextStock,
        threshold: record.threshold,
        alertType: record.alertType,
        ringtone: record.ringtone,
        title: record.title,
        description: record.description,
        source: record.source,
        userId,
        id: record.id,
        createdAt: record.createdAt,
      }),
    });
  } catch {
    /* local notification already persisted */
  }
}

export async function triggerStockAlertIfNeeded(input: StockTransitionInput): Promise<{
  triggered: boolean;
  soundPlayed: boolean;
  record?: StockAlertNotificationRecord;
  evaluation: StockTransitionEvaluation;
}> {
  const evaluation = evaluateStockAlertTransition(input);
  if (!evaluation.triggered || !evaluation.alertType) {
    return { triggered: false, soundPlayed: false, evaluation };
  }

  let soundPlayed = false;
  if (evaluation.shouldPlaySound) {
    const audioKey = `${input.businessId}:${input.productId}:${evaluation.alertType}`;
    if (shouldPlayAudioNow(audioKey)) {
      soundPlayed = playAlarmSound(evaluation.ringtone);
    }
  }

  const record: StockAlertNotificationRecord = {
    id: `stk_alert_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    businessId: input.businessId,
    productId: input.productId,
    productName: input.productName,
    prevStock: Number(input.prevStock) || 0,
    nextStock: Number(input.nextStock) || 0,
    threshold: evaluation.threshold,
    alertType: evaluation.alertType,
    ringtone: evaluation.ringtone,
    title: evaluation.title || `${input.productName} stock alert`,
    description: evaluation.description || "",
    source: input.source,
    unread: true,
    createdAt: new Date().toISOString(),
    link: evaluation.alertType === "zero_stock" ? "/dashboard/out-of-stock" : "/dashboard/low-stock",
  };

  if (evaluation.shouldNotifyBell) {
    saveStoredStockAlert(input.businessId, record);
    void persistAlertToBackend(record, input.userId);
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("geflow:stock-alert", {
        detail: {
          ...record,
          shouldPlaySound: evaluation.shouldPlaySound,
          shouldNotifyBell: evaluation.shouldNotifyBell,
          soundPlayed,
        },
      })
    );
  }

  return { triggered: true, soundPlayed, record, evaluation };
}

export async function dispatchTestStockAlert(params: {
  businessId: string;
  settings: Partial<StockAlertSettings>;
  userId?: string;
}): Promise<{ soundPlayed: boolean; notifiedBell: boolean; record: StockAlertNotificationRecord }> {
  const resolved = {
    ...getResolvedStockAlertSettings(params.businessId),
    ...params.settings,
  };
  const ringtone = resolved.alertRingtone || "single_bell";
  const soundPlayed = resolved.alertAudible ? playAlarmSound(ringtone) : false;
  const notifiedBell = resolved.inAppAlerts !== false;

  const record: StockAlertNotificationRecord = {
    id: `stk_test_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    businessId: params.businessId,
    productId: "test-alert",
    productName: "Test Stock Alert",
    prevStock: Math.max(1, resolved.lowStockThreshold),
    nextStock: 0,
    threshold: resolved.lowStockThreshold,
    alertType: "test_alert",
    ringtone,
    title: "🔔 Test Zero-Stock Alarm Verified",
    description: `Ringtone "${ALARM_RINGTONES.find((r) => r.id === ringtone)?.name || ringtone}" & bell alert tested (${
      resolved.alertRecipients || "Workspace Owner"
    }).`,
    source: "test_alert",
    unread: true,
    createdAt: new Date().toISOString(),
    link: "/dashboard/out-of-stock",
  };

  if (notifiedBell && params.businessId) {
    saveStoredStockAlert(params.businessId, record);
    void persistAlertToBackend(record, params.userId);
  }

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("geflow:stock-alert", {
        detail: {
          ...record,
          shouldPlaySound: resolved.alertAudible,
          shouldNotifyBell: notifiedBell,
          soundPlayed: true,
        },
      })
    );
  }

  return { soundPlayed, notifiedBell, record };
}

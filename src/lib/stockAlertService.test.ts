/**
 * GeFlow AI — Stock Alert & Zero-Stock Immediate Alarm Unit Tests
 *
 * Tests transition evaluation, restock re-arming, ringtone Web Audio synthesis,
 * per-business settings enforcement, bell storage persistence, and tenant isolation.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  ALARM_RINGTONES,
  clearStoredStockAlerts,
  dispatchTestStockAlert,
  evaluateStockAlertTransition,
  getResolvedStockAlertSettings,
  getStoredStockAlerts,
  markStockAlertsSeen,
  playAlarmSound,
  resetStockAlertTransitionCache,
  triggerStockAlertIfNeeded,
} from "./stockAlertService";

function installMockAudioContext() {
  const oscCalls: Array<{ type: string; freq: number; rampFreq?: number }> = [];
  const startCalls: number[] = [];
  const createMockAudioCtx = () => ({
    state: "running",
    currentTime: 0,
    destination: {},
    resume: vi.fn(async () => {}),
    createOscillator: vi.fn(() => {
      const record: { type: string; freq: number; rampFreq?: number } = { type: "sine", freq: 0 };
      oscCalls.push(record);
      return {
        get type() {
          return record.type;
        },
        set type(v: string) {
          record.type = v;
        },
        frequency: {
          setValueAtTime: vi.fn((val: number) => {
            record.freq = val;
          }),
          exponentialRampToValueAtTime: vi.fn((val: number) => {
            record.rampFreq = val;
          }),
          linearRampToValueAtTime: vi.fn((val: number) => {
            record.rampFreq = val;
          }),
        },
        connect: vi.fn(),
        start: vi.fn((t: number) => startCalls.push(t)),
        stop: vi.fn(),
      };
    }),
    createGain: vi.fn(() => ({
      gain: {
        setValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
    })),
  });

  const ctor = vi.fn(function () {
    return createMockAudioCtx();
  });
  (window as any).AudioContext = ctor;
  (window as any).webkitAudioContext = ctor;
  return { ctor, oscCalls, startCalls };
}

describe("StockAlertService — Zero Stock Immediate Alarm & Notification Bell", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    resetStockAlertTransitionCache();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ success: true }),
      }))
    );
  });

  afterEach(() => {
    delete (window as any).AudioContext;
    delete (window as any).webkitAudioContext;
  });

  it("triggers immediate zero-stock alarm when stock crosses from >0 to 0, plays sound & notifies bell", async () => {
    const audio = installMockAudioContext();
    localStorage.setItem(
      "geflow_settings_biz_1",
      JSON.stringify({
        outOfStockNotify: true,
        alertAudible: true,
        inAppAlerts: true,
        alertRingtone: "cash_register",
        lowStockThreshold: 5,
      })
    );

    const events: any[] = [];
    const listener = (e: Event) => events.push((e as CustomEvent).detail);
    window.addEventListener("geflow:stock-alert", listener);

    const res = await triggerStockAlertIfNeeded({
      businessId: "biz_1",
      productId: "prod_panadol",
      productName: "Panadol Extra",
      prevStock: 3,
      nextStock: 0,
      minStockAlert: 5,
      uomLabel: "box",
      source: "pos_sale",
    });

    window.removeEventListener("geflow:stock-alert", listener);

    expect(res.triggered).toBe(true);
    expect(res.evaluation.alertType).toBe("zero_stock");
    expect(res.evaluation.ringtone).toBe("cash_register");
    expect(res.soundPlayed).toBe(true);
    expect(audio.oscCalls.length).toBeGreaterThanOrEqual(1);
    expect(audio.startCalls.length).toBeGreaterThanOrEqual(1);

    expect(events).toHaveLength(1);
    expect(events[0].alertType).toBe("zero_stock");
    expect(events[0].ringtone).toBe("cash_register");
    expect(events[0].soundPlayed).toBe(true);

    const stored = getStoredStockAlerts("biz_1");
    expect(stored).toHaveLength(1);
    expect(stored[0].productId).toBe("prod_panadol");
    expect(stored[0].unread).toBe(true);
    expect(stored[0].link).toBe("/dashboard/out-of-stock");
  });

  it("prevents duplicate 0->0 alarm spam until restocked above 0, then re-arms cleanly", async () => {
    installMockAudioContext();
    localStorage.setItem(
      "geflow_settings_biz_1",
      JSON.stringify({ outOfStockNotify: true, alertAudible: true, inAppAlerts: true })
    );

    const first = evaluateStockAlertTransition({
      businessId: "biz_1",
      productId: "prod_1",
      productName: "Espresso Beans",
      prevStock: 2,
      nextStock: 0,
      source: "pos_sale",
    });
    expect(first.triggered).toBe(true);

    // Repeating at 0 -> 0 is suppressed
    const repeat = evaluateStockAlertTransition({
      businessId: "biz_1",
      productId: "prod_1",
      productName: "Espresso Beans",
      prevStock: 2,
      nextStock: 0,
      source: "pos_sale",
    });
    expect(repeat.triggered).toBe(false);
    expect(repeat.reason).toBe("already_zero_stock");

    // Restock to 10 re-arms the tracker
    const restock = evaluateStockAlertTransition({
      businessId: "biz_1",
      productId: "prod_1",
      productName: "Espresso Beans",
      prevStock: 0,
      nextStock: 10,
      source: "stock_update",
    });
    expect(restock.triggered).toBe(false);

    // Depleting 10 -> 0 fires again!
    const secondDepletion = evaluateStockAlertTransition({
      businessId: "biz_1",
      productId: "prod_1",
      productName: "Espresso Beans",
      prevStock: 10,
      nextStock: 0,
      source: "pos_sale",
    });
    expect(secondDepletion.triggered).toBe(true);
    expect(secondDepletion.alertType).toBe("zero_stock");
  });

  it("respects outOfStockNotify=false, alertAudible=false, and inAppAlerts=false settings", async () => {
    const audio = installMockAudioContext();

    // 1. Disabled zero stock alarm completely suppresses transition
    const disabled = await triggerStockAlertIfNeeded({
      businessId: "biz_disabled",
      productId: "p1",
      productName: "Sugar",
      prevStock: 5,
      nextStock: 0,
      source: "pos_sale",
      settings: { outOfStockNotify: false, alertAudible: true, inAppAlerts: true },
    });
    expect(disabled.triggered).toBe(false);
    expect(getStoredStockAlerts("biz_disabled")).toHaveLength(0);

    // 2. Audible muted still creates bell notification without calling AudioContext
    resetStockAlertTransitionCache();
    const muted = await triggerStockAlertIfNeeded({
      businessId: "biz_muted",
      productId: "p2",
      productName: "Milk",
      prevStock: 4,
      nextStock: 0,
      source: "stock_update",
      settings: { outOfStockNotify: true, alertAudible: false, inAppAlerts: true },
    });
    expect(muted.triggered).toBe(true);
    expect(muted.soundPlayed).toBe(false);
    expect(audio.oscCalls).toHaveLength(0);
    expect(getStoredStockAlerts("biz_muted")).toHaveLength(1);

    // 3. Bell disabled suppresses stored notification while still playing ringtone
    resetStockAlertTransitionCache();
    const noBell = await triggerStockAlertIfNeeded({
      businessId: "biz_nobell",
      productId: "p3",
      productName: "Butter",
      prevStock: 2,
      nextStock: 0,
      source: "branch_transfer",
      settings: { outOfStockNotify: true, alertAudible: true, inAppAlerts: false, alertRingtone: "triple_ding" },
    });
    expect(noBell.triggered).toBe(true);
    expect(noBell.soundPlayed).toBe(true);
    expect(noBell.evaluation.shouldNotifyBell).toBe(false);
    expect(getStoredStockAlerts("biz_nobell")).toHaveLength(0);
    // triple_ding creates 1 base + 3 timed oscillators = 4 oscillators
    expect(audio.oscCalls.length).toBeGreaterThanOrEqual(3);
  });

  it("synthesizes all configured ALARM_RINGTONES cleanly without errors", () => {
    installMockAudioContext();
    for (const r of ALARM_RINGTONES) {
      expect(playAlarmSound(r.id)).toBe(true);
    }
  });

  it("enforces strict per-business isolation and supports mark-read & clear", async () => {
    installMockAudioContext();
    await triggerStockAlertIfNeeded({
      businessId: "biz_alpha",
      productId: "pA",
      productName: "Alpha Product",
      prevStock: 3,
      nextStock: 0,
      source: "pos_sale",
    });
    await triggerStockAlertIfNeeded({
      businessId: "biz_beta",
      productId: "pB",
      productName: "Beta Product",
      prevStock: 5,
      nextStock: 0,
      source: "pos_sale",
    });

    const alphaAlerts = getStoredStockAlerts("biz_alpha");
    const betaAlerts = getStoredStockAlerts("biz_beta");
    expect(alphaAlerts).toHaveLength(1);
    expect(alphaAlerts[0].productName).toBe("Alpha Product");
    expect(betaAlerts).toHaveLength(1);
    expect(betaAlerts[0].productName).toBe("Beta Product");

    markStockAlertsSeen("biz_alpha");
    expect(getStoredStockAlerts("biz_alpha")[0].unread).toBe(false);
    expect(getStoredStockAlerts("biz_beta")[0].unread).toBe(true);

    clearStoredStockAlerts("biz_alpha");
    expect(getStoredStockAlerts("biz_alpha")).toHaveLength(0);
    expect(getStoredStockAlerts("biz_beta")).toHaveLength(1);
  });

  it("dispatchTestStockAlert plays selected ringtone and notifies top-bar bell", async () => {
    const audio = installMockAudioContext();
    const events: any[] = [];
    const onAlert = (e: Event) => events.push((e as CustomEvent).detail);
    window.addEventListener("geflow:stock-alert", onAlert);

    const testRes = await dispatchTestStockAlert({
      businessId: "biz_test_ring",
      settings: { alertAudible: true, inAppAlerts: true, alertRingtone: "warning_beep", lowStockThreshold: 8 },
    });

    window.removeEventListener("geflow:stock-alert", onAlert);
    expect(testRes.soundPlayed).toBe(true);
    expect(testRes.notifiedBell).toBe(true);
    expect(audio.oscCalls.some((o) => o.type === "sawtooth")).toBe(true);
    expect(events).toHaveLength(1);
    expect(events[0].ringtone).toBe("warning_beep");
    expect(getStoredStockAlerts("biz_test_ring")).toHaveLength(1);
  });

  it("reads persisted lowStockThreshold & ringtone settings cleanly", () => {
    localStorage.setItem(
      "geflow_settings_biz_cfg",
      JSON.stringify({
        outOfStockNotify: false,
        alertAudible: false,
        inAppAlerts: false,
        alertRingtone: "digital_pulse",
        lowStockThreshold: 25,
      })
    );
    const resolved = getResolvedStockAlertSettings("biz_cfg");
    expect(resolved.outOfStockNotify).toBe(false);
    expect(resolved.alertAudible).toBe(false);
    expect(resolved.inAppAlerts).toBe(false);
    expect(resolved.alertRingtone).toBe("digital_pulse");
    expect(resolved.lowStockThreshold).toBe(25);
  });
});

/**
 * GeFlow AI — Multilingual AI Assistant & Dynamic Analyst/Knowledge Verification Tests
 *
 * Covers:
 * 1. Auto-detection & response in Punjabi (Gurmukhi, Shahmukhi, Roman Punjabi),
 *    Urdulish (roman_urdu), Hindilish (hinglish), Farsi/Persian, Arabic, Urdu, Hindi
 * 2. Explicit language request override ("Reply in Farsi", "Punjabi vich dasso")
 * 3. Multi-turn conversation history language continuity on short follow-ups
 * 4. Client detectQueryLanguage parity with backend detectConversationalLanguage
 * 5. Dynamic non-repetitive Analyst responses across different metrics & timeframes
 * 6. Knowledge mode answers explain GeFlow POS/Settings/Tax rules instead of canned menu summaries
 * 7. Empty period honesty + strict cross-tenant isolation via AgentResolutionService
 */

import { describe, it, expect, beforeAll } from "vitest";
import { detectConversationalLanguage, classifyConversationalIntent } from "../ai/languageDetector";
import { detectQueryLanguage } from "../../lib/aiAssistantService";
import { agentResolutionService } from "./agentResolutionService";
import { CATEGORY_AGENT_REGISTRY, organizationAuthService } from "../auth/organizationAuthService";
import { businessDataSyncService } from "../team/businessDataSyncService";

describe("Multilingual AI Assistant & Dynamic Analyst Intelligence", () => {
  const OWNER_ID = "user_multi_owner_01";
  const OTHER_OWNER_ID = "user_multi_attacker_02";
  const BIZ_CAFE = "biz_multi_cafe_01";
  const BIZ_EMPTY = "biz_multi_fastfood_empty_01";

  beforeAll(async () => {
    for (const cat of CATEGORY_AGENT_REGISTRY) {
      await organizationAuthService.resolveCategory(cat.standardId);
    }

    const now = new Date();
    const todayIso = now.toISOString();
    const yesterdayIso = new Date(now.getTime() - 86_400_000).toISOString();

    businessDataSyncService.saveSettings(BIZ_CAFE, {
      currency: "PKR",
      tax_rate: 16,
      stock_alert_limit: 5,
    });

    businessDataSyncService.syncBatch(BIZ_CAFE, {
      businessName: "Lahore Brew Cafe",
      ownerUserId: OWNER_ID,
      categories: [{ id: "CAT-019", name: "Coffee Shop & Cafe" }],
      products: [
        {
          id: "m_prod_latte",
          business_id: BIZ_CAFE,
          name: "Karak Chai Latte",
          retail_price: 450,
          purchase_cost: 150,
          stock_units: 3,
          min_stock_alert: 8,
          status: "low_stock",
          category_id: "CAT-019",
          uom: "cup",
          created_at: todayIso,
          updated_at: todayIso,
        },
        {
          id: "m_prod_brownie",
          business_id: BIZ_CAFE,
          name: "Fudge Brownie",
          retail_price: 350,
          purchase_cost: 120,
          stock_units: 0,
          min_stock_alert: 5,
          status: "out_of_stock",
          category_id: "CAT-019",
          uom: "piece",
          created_at: todayIso,
          updated_at: todayIso,
        },
        {
          id: "m_prod_espresso",
          business_id: BIZ_CAFE,
          name: "Single Espresso",
          retail_price: 300,
          purchase_cost: 80,
          stock_units: 40,
          min_stock_alert: 5,
          status: "active",
          category_id: "CAT-019",
          uom: "cup",
          created_at: todayIso,
          updated_at: todayIso,
        },
      ],
      sales: [
        {
          id: "m_sale_today_1",
          business_id: BIZ_CAFE,
          total: 2250,
          profit: 1500,
          discount: 100,
          tax: 310,
          payment_method: "cash",
          status: "completed",
          created_at: todayIso,
        },
        {
          id: "m_sale_yday_1",
          business_id: BIZ_CAFE,
          total: 1050,
          profit: 690,
          discount: 0,
          tax: 145,
          payment_method: "udhar",
          status: "completed",
          created_at: yesterdayIso,
        },
      ],
      sale_items: [
        {
          id: "m_si_1",
          sale_id: "m_sale_today_1",
          product_id: "m_prod_latte",
          product_name: "Karak Chai Latte",
          quantity: 5,
          unit_price: 450,
          unit_cost: 150,
          created_at: todayIso,
        },
        {
          id: "m_si_2",
          sale_id: "m_sale_yday_1",
          product_id: "m_prod_brownie",
          product_name: "Fudge Brownie",
          quantity: 3,
          unit_price: 350,
          unit_cost: 120,
          created_at: yesterdayIso,
        },
      ],
      purchases: [
        {
          id: "m_pur_1",
          business_id: BIZ_CAFE,
          supplier_name: "Punjab Dairy Farms",
          total_cost: 12000,
          created_at: todayIso,
        },
      ],
    });

    const unit = businessDataSyncService.getOrCreateBusinessUnit(BIZ_CAFE);
    unit.returns = [
      {
        id: "m_ret_1",
        business_id: BIZ_CAFE,
        sale_id: "m_sale_today_1",
        total_refund: 350,
        refund_method: "cash",
        reason: "Cold beverage temperature",
        items: [],
        created_at: todayIso,
      },
    ];

    // Empty fast food store to test honest empty reporting
    businessDataSyncService.saveSettings(BIZ_EMPTY, { currency: "USD", tax_rate: 8 });
    businessDataSyncService.syncBatch(BIZ_EMPTY, {
      businessName: "Fresh Opening Burger Spot",
      ownerUserId: OWNER_ID,
      categories: [{ id: "CAT-020", name: "Fast Food & Quick Service" }],
      products: [],
      sales: [],
    });
  });

  describe("1. Language Detection Coverage (Backend & Client Parity)", () => {
    it("detects Punjabi Gurmukhi, Shahmukhi, and Roman Punjabi accurately", () => {
      expect(detectConversationalLanguage({ text: "ਅੱਜ ਦੀ ਵਿਕਰੀ ਅਤੇ ਮੁਨਾਫ਼ਾ ਕਿੰਨਾ ਹੈ?" }).targetLanguage).toBe(
        "punjabi"
      );
      expect(detectConversationalLanguage({ text: "ساڈا اج دا منافع کنا ہویا دسو" }).targetLanguage).toBe(
        "punjabi"
      );
      expect(detectConversationalLanguage({ text: "ajj di sale te munafa kinna hoya dasso" }).targetLanguage).toBe(
        "roman_punjabi"
      );

      expect(detectQueryLanguage("ਅੱਜ ਦੀ ਵਿਕਰੀ ਕਿੰਨੀ ਹੈ?")).toBe("punjabi");
      expect(detectQueryLanguage("ساڈا اج دا سٹاک دسو")).toBe("punjabi");
      expect(detectQueryLanguage("saada stock kinna bacha dasso")).toBe("roman_punjabi");
    });

    it("distinguishes Urdulish (roman_urdu), Hindilish (hinglish), Farsi (persian), and Arabic", () => {
      expect(
        detectConversationalLanguage({ text: "mujhy apni dukan ki bikri aur munafa barhana hai" }).targetLanguage
      ).toBe("roman_urdu");
      expect(
        detectConversationalLanguage({ text: "namaste, aaj ki sale aur mera fayda kitna hua bataiye" }).targetLanguage
      ).toBe("hinglish");
      expect(
        detectConversationalLanguage({ text: "فروش و سود امروز فروشگاه من چقدر است؟" }).targetLanguage
      ).toBe("persian");
      expect(
        detectConversationalLanguage({ text: "كم مبيعات المتجر والأرباح اليوم؟" }).targetLanguage
      ).toBe("arabic");

      expect(detectQueryLanguage("namaste aaj ki sale kitna hua bataiye")).toBe("hinglish");
      expect(detectQueryLanguage("فروش امروز فروشگاه چقدر است؟")).toBe("persian");
      expect(detectQueryLanguage("mujhy apna munafa aur bikri batao")).toBe("roman_urdu");
    });

    it("honors explicit prompt language directives & multi-turn history continuity", () => {
      expect(
        detectConversationalLanguage({ text: "Reply in Farsi: what are my sales this month?" }).targetLanguage
      ).toBe("persian");

      const followUp = detectConversationalLanguage({
        text: "more details?",
        selectedLanguage: "english",
        history: [
          { role: "user", content: "ajj di sale kinni hoi dasso" },
          { role: "assistant", content: "Ajj di sale Rs 2,250.00 hoi hai." },
          { role: "user", content: "more details?" },
        ],
      });
      expect(followUp.targetLanguage).toBe("roman_punjabi");
      expect(followUp.detectedFrom).toBe("history");
    });
  });

  describe("2. Multilingual Agent Execution Responses", () => {
    it("responds in Roman Punjabi with real store numbers when asked in Roman Punjabi", async () => {
      const res = await agentResolutionService.executeAssistantRequest({
        businessId: BIZ_CAFE,
        query: "ajj di sale te munafa kinna hoya dasso",
        language: "english", // simulates default UI dropdown when user types in another language
        mode: "analyst",
        caller: { userId: OWNER_ID },
      });

      expect(res.success).toBe(true);
      expect(res.reply).toContain("Lahore Brew Cafe");
      expect(res.reply).toContain("2,250.00");
      expect(res.reply).toMatch(/Kul Sale|Munafa|Pichle/i);
    });

    it("responds in Gurmukhi Punjabi when user writes Gurmukhi Punjabi", async () => {
      const res = await agentResolutionService.executeAssistantRequest({
        businessId: BIZ_CAFE,
        query: "ਅੱਜ ਦੀ ਵਿਕਰੀ ਕਿੰਨੀ ਹੈ?",
        language: "english",
        mode: "analyst",
        caller: { userId: OWNER_ID },
      });

      expect(res.success).toBe(true);
      expect(res.reply).toMatch(/[\u0A00-\u0A7F]/); // Gurmukhi characters present
      expect(res.reply).toContain("2,250.00");
    });

    it("responds in Farsi (Persian) when user asks in Farsi", async () => {
      const res = await agentResolutionService.executeAssistantRequest({
        businessId: BIZ_CAFE,
        query: "فروش و سود این ماه فروشگاه چقدر است؟",
        language: "english",
        mode: "analyst",
        caller: { userId: OWNER_ID },
      });

      expect(res.success).toBe(true);
      expect(res.reply).toMatch(/فروش|سود/);
      expect(res.reply).toContain("3,300.00");
    });

    it("responds in Hindilish when user asks in Hindilish", async () => {
      const res = await agentResolutionService.executeAssistantRequest({
        businessId: BIZ_CAFE,
        query: "namaste, mera stock aur kam stock items bataiye",
        language: "english",
        mode: "analyst",
        caller: { userId: OWNER_ID },
      });

      expect(res.success).toBe(true);
      expect(res.reply).toMatch(/Stock|Kam Stock|Khatam/i);
      expect(res.reply).toContain("Karak Chai Latte");
      expect(res.reply).toContain("Fudge Brownie");
    });

    it("responds in Urdulish (Roman Urdu) for growth strategy questions", async () => {
      const res = await agentResolutionService.executeAssistantRequest({
        businessId: BIZ_CAFE,
        query: "mujhy apni dukan ki bikri aur munafa barhana hai, kya karun?",
        language: "english",
        mode: "analyst",
        caller: { userId: OWNER_ID },
      });

      expect(res.success).toBe(true);
      expect(res.reply).toMatch(/Barhanay|Bikri|Munafa|Fudge Brownie/i);
      expect(res.reply).not.toContain("Found 3 registered menu items");
    });
  });

  describe("3. Dynamic Analyst & Knowledge Mode Differentiation (No Canned Repetition)", () => {
    it("produces distinct live-data responses for Profit, Stock, Purchases, Returns, and Growth queries", async () => {
      const queries = [
        "What is my net profit and margin breakdown this month?",
        "Which items are low in stock or out of stock right now?",
        "Summarize my supplier purchases and total spend this month",
        "How many customer returns and refunds happened this month?",
        "Give me specific strategies to grow sales for my store",
      ];

      const replies: string[] = [];
      for (const q of queries) {
        const res = await agentResolutionService.executeAssistantRequest({
          businessId: BIZ_CAFE,
          query: q,
          language: "english",
          mode: "analyst",
          caller: { userId: OWNER_ID },
        });
        expect(res.success).toBe(true);
        expect(res.reply).toBeTruthy();
        replies.push(res.reply!);
      }

      // Every single reply must be unique and mention its specific topic data
      expect(new Set(replies).size).toBe(queries.length);
      expect(replies[0]).toContain("2,190.00"); // combined month profit 1500 + 690
      expect(replies[1]).toContain("Karak Chai Latte");
      expect(replies[2]).toContain("Punjab Dairy Farms");
      expect(replies[2]).toContain("12,000.00");
      expect(replies[3]).toContain("350.00");
      expect(replies[3]).toContain("Cold beverage temperature");
      expect(replies[4]).toContain("Fudge Brownie");
    });

    it("answers Knowledge mode questions with POS/Tax/Alert explanations instead of generic catalog count", async () => {
      const res = await agentResolutionService.executeAssistantRequest({
        businessId: BIZ_CAFE,
        query: "How does POS tax and discount calculation work?",
        language: "english",
        mode: "knowledge",
        caller: { userId: OWNER_ID },
      });

      expect(res.success).toBe(true);
      expect(res.reply).toContain("16%");
      expect(res.reply).toContain("PKR");
      expect(res.reply).not.toContain("Found 3 registered menu items");
    });

    it("reports empty store periods honestly in Roman Punjabi without fabricating data", async () => {
      const res = await agentResolutionService.executeAssistantRequest({
        businessId: BIZ_EMPTY,
        query: "ajj di sale kinni hoi dasso",
        language: "english",
        mode: "analyst",
        caller: { userId: OWNER_ID },
      });

      expect(res.success).toBe(true);
      expect(res.reply).toContain("0.00");
      expect(res.reply).toContain("Fresh Opening Burger Spot");
    });

    it("blocks cross-tenant access even when using multilingual analyst queries", async () => {
      const denied = await agentResolutionService.executeAssistantRequest({
        businessId: BIZ_CAFE,
        query: "ajj di sale te munafa kinna hoya dasso",
        language: "roman_punjabi",
        mode: "analyst",
        caller: { userId: OTHER_OWNER_ID },
      });

      expect(denied.success).toBe(false);
      expect(denied.httpStatus).toBe(403);
      expect(denied.code).toBe("ORG_ACCESS_DENIED");
    });
  });

  describe("4. Intent Classification Precision", () => {
    it("classifies multilingual queries accurately into distinct intents", () => {
      expect(classifyConversationalIntent("اس مہینے کا منافع کتنا ہے؟")).toBe("profit_margin");
      expect(classifyConversationalIntent("فروش امروز چقدر بود؟")).toBe("sales_overview");
      expect(classifyConversationalIntent("saada stock khatam taan nahi hoya?")).toBe("inventory_stock");
      expect(classifyConversationalIntent("dukan ki bikri kaise barhaon?")).toBe("growth_strategy");
      expect(classifyConversationalIntent("how do zero stock alarms work in settings?", "knowledge")).toBe(
        "pos_workflow"
      );
      expect(classifyConversationalIntent("cash vs udhar payment breakdown dikhao")).toBe("payment_breakdown");
    });
  });

  describe("5. Specific Product, Payment Breakdown, Follow-Up & Category Runtime Differentiation", () => {
    it("answers payment breakdown and specific catalog item queries differently instead of generic summaries", async () => {
      const paymentRes = await agentResolutionService.executeAssistantRequest({
        businessId: BIZ_CAFE,
        query: "Show me cash vs udhar payment breakdown",
        language: "english",
        mode: "analyst",
        caller: { userId: OWNER_ID },
      });
      expect(paymentRes.success).toBe(true);
      expect(paymentRes.reply).toMatch(/cash|udhar/i);

      const productRes = await agentResolutionService.executeAssistantRequest({
        businessId: BIZ_CAFE,
        query: "Tell me price, stock and profit margin of Fudge Brownie",
        language: "english",
        mode: "analyst",
        caller: { userId: OWNER_ID },
      });
      expect(productRes.success).toBe(true);
      expect(productRes.reply).toContain("Fudge Brownie");
      expect(productRes.reply).toContain("350.00");
      expect(productRes.reply).not.toBe(paymentRes.reply);
    });

    it("handles multi-turn follow-up drill-down queries without repeating identical canned replies", async () => {
      const first = await agentResolutionService.executeAssistantRequest({
        businessId: BIZ_CAFE,
        query: "ajj di sale kinni hoi dasso",
        language: "roman_punjabi",
        mode: "analyst",
        caller: { userId: OWNER_ID },
      });
      expect(first.success).toBe(true);

      const followUp = await agentResolutionService.executeAssistantRequest({
        businessId: BIZ_CAFE,
        query: "aur detail mein batao",
        language: "english",
        mode: "analyst",
        history: [
          { role: "user", content: "ajj di sale kinni hoi dasso" },
          { role: "assistant", content: first.reply || "" },
        ],
        caller: { userId: OWNER_ID },
      });
      expect(followUp.success).toBe(true);
      expect(followUp.reply).toBeTruthy();
      expect(followUp.reply).not.toBe(first.reply);
    });

    it("provides real runtime execution for previously unimplemented category agents (AGT-001 Retail & AGT-029 Pharmacy)", async () => {
      const bizRetail = "biz_multi_retail_01";
      const bizPharma = "biz_multi_pharma_01";
      const nowIso = new Date().toISOString();

      businessDataSyncService.saveSettings(bizRetail, { currency: "USD", tax_rate: 7 });
      businessDataSyncService.syncBatch(bizRetail, {
        businessName: "Metro Retail Hub",
        ownerUserId: OWNER_ID,
        categories: [{ id: "CAT-001", name: "Retail & General Store" }],
        products: [
          {
            id: "r_prod_1",
            business_id: bizRetail,
            name: "Cotton Crew Tee",
            retail_price: 24,
            purchase_cost: 10,
            stock_units: 18,
            min_stock_alert: 5,
            status: "active",
            category_id: "CAT-001",
            uom: "pcs",
            created_at: nowIso,
            updated_at: nowIso,
          },
        ],
        sales: [
          {
            id: "r_sale_1",
            business_id: bizRetail,
            total: 120,
            profit: 70,
            discount: 0,
            tax: 8,
            payment_method: "card",
            status: "completed",
            created_at: nowIso,
          },
        ],
      });

      businessDataSyncService.saveSettings(bizPharma, { currency: "PKR", tax_rate: 0 });
      businessDataSyncService.syncBatch(bizPharma, {
        businessName: "CarePlus Pharmacy",
        ownerUserId: OWNER_ID,
        categories: [{ id: "CAT-029", name: "Pharmacy & Medical Store" }],
        products: [
          {
            id: "p_prod_1",
            business_id: bizPharma,
            name: "Paracetamol 500mg Box",
            retail_price: 180,
            purchase_cost: 110,
            stock_units: 2,
            min_stock_alert: 10,
            status: "low_stock",
            category_id: "CAT-029",
            uom: "box",
            created_at: nowIso,
            updated_at: nowIso,
          },
        ],
        sales: [],
      });

      const retailRes = await agentResolutionService.executeAssistantRequest({
        businessId: bizRetail,
        query: "What is my sales and profit today?",
        language: "english",
        mode: "analyst",
        caller: { userId: OWNER_ID },
      });
      expect(retailRes.success).toBe(true);
      expect(retailRes.agentId).toBe("AGT-001");
      expect(retailRes.reply).toContain("Metro Retail Hub");
      expect(retailRes.reply).toContain("120.00");

      const pharmaRes = await agentResolutionService.executeAssistantRequest({
        businessId: bizPharma,
        query: "kaunsa medicine stock kam hai?",
        language: "english",
        mode: "analyst",
        caller: { userId: OWNER_ID },
      });
      expect(pharmaRes.success).toBe(true);
      expect(pharmaRes.agentId).toBe("AGT-029");
      expect(pharmaRes.reply).toContain("Paracetamol 500mg Box");
    });
  });
});


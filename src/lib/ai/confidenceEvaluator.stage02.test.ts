import { describe, it, expect } from "vitest";
import { analyzeProductInput } from "./productIntelligenceEngine";
import { evaluateProductSuggestionConfidence } from "./confidenceEvaluator";
import { normalizeToProductSuggestion } from "./productIntelligenceNormalization";
import { validateProductSuggestion } from "./productIntelligenceValidation";
import { createEmptyProductSuggestion } from "./productIntelligenceContract";
import { CategoryValidationContext } from "@/types/aiProductIntelligence";

const pharmaContext: CategoryValidationContext = {
  allowedPrimaryCategories: [
    { id: "cat-pharma", name: "Pharmaceuticals & Medicines", slug: "pharma" },
  ],
  allowedSubcategories: [
    { id: "sub-pain", parentId: "cat-pharma", name: "Pain Relief & Analgesics", slug: "pain-relief" },
  ],
  allowedUomUnits: ["piece", "box", "strip", "tablet", "bottle"],
};

const noSubContext: CategoryValidationContext = {
  allowedPrimaryCategories: [
    { id: "cat-pharma", name: "Pharmaceuticals & Medicines", slug: "pharma" },
  ],
  allowedSubcategories: [],
  allowedUomUnits: ["piece", "box", "strip", "tablet", "bottle"],
};

describe("Stage 02 — Confidence Evaluator & Normalization Data Integrity", () => {
  it("never assigns HIGH CONFIDENCE or field_confidence_details to empty fields for bare 'Panadol'", async () => {
    const suggestion = await analyzeProductInput({
      rawText: "Panadol",
      categoryContext: noSubContext,
      businessIndustry: "Pharmacy",
    });

    expect(suggestion.identification.product_name).toBe("Panadol");
    expect(suggestion.classification.subcategory_id).toBeNull();
    expect(suggestion.uom.pack_size).toBeNull();
    expect(suggestion.attributes.strength).toBeNull();
    expect(suggestion.identification.description).toBeNull();
    expect(suggestion.extracted_business_data?.purchase_cost).toBeNull();
    expect(suggestion.extracted_business_data?.retail_price).toBeNull();

    // Empty fields must NOT exist in field_confidence_details with fabricated high confidence
    expect(suggestion.field_confidence_details?.subcategory).toBeUndefined();
    expect(suggestion.field_confidence_details?.pack_size).toBeUndefined();
    expect(suggestion.field_confidence_details?.strength).toBeUndefined();
    expect(suggestion.field_confidence_details?.pricing).toBeUndefined();
    expect(suggestion.field_confidence_details?.description).toBeUndefined();

    // Populated fields DO have accurate per-field confidence details
    expect(suggestion.field_confidence_details?.product_name?.confidence_level).toBe("high");
    expect(suggestion.field_confidence_details?.primary_category?.confidence_level).toBe("high");
    expect(suggestion.field_confidence_details?.stock_unit?.confidence_level).toBe("high");
  });

  it("assigns accurate confidence only to populated fields when full specs are provided", async () => {
    const suggestion = await analyzeProductInput({
      rawText: "Paracetamol 500mg box of 20 tablets buy 100 sell 150",
      categoryContext: pharmaContext,
      businessIndustry: "Pharmacy",
    });

    expect(suggestion.attributes.strength).toBe("500mg");
    expect(suggestion.uom.pack_size).toBe(20);
    expect(suggestion.extracted_business_data?.purchase_cost).toBe(100);
    expect(suggestion.extracted_business_data?.retail_price).toBe(150);

    const evaluatedWithRawInput = evaluateProductSuggestionConfidence(suggestion, {
      rawInput: "Paracetamol 500mg box of 20 tablets buy 100 sell 150",
      categoryContext: pharmaContext,
    });

    expect(evaluatedWithRawInput.field_confidence_details?.product_name?.confidence_level).toBe("high");
    expect(evaluatedWithRawInput.field_confidence_details?.primary_category?.confidence_level).toBe("high");
    expect(evaluatedWithRawInput.field_confidence_details?.subcategory?.confidence_level).toBe("high");
    expect(evaluatedWithRawInput.field_confidence_details?.strength?.confidence_level).toBe("high");
    expect(evaluatedWithRawInput.field_confidence_details?.pack_size?.confidence_level).toBe("high");
    expect(evaluatedWithRawInput.field_confidence_details?.pricing?.confidence_level).toBe("high");
  });

  it("omits empty strings, null, undefined values from field_confidence_details even if category/product_name are empty", () => {
    const empty = createEmptyProductSuggestion("test", "v1");
    empty.identification.product_name = "   ";
    empty.classification.primary_category_id = null;
    empty.classification.primary_category_name = null;
    empty.classification.subcategory_id = "";
    empty.uom.stock_unit = "";
    empty.uom.pack_size = null;
    empty.attributes.strength = "";

    const res = evaluateProductSuggestionConfidence(empty, {
      rawInput: "",
      categoryContext: noSubContext,
    });

    expect(Object.keys(res.field_confidence_details)).toHaveLength(0);
    expect(res.overall_confidence).toBe(0);
    expect(res.confidence_level).toBe("low");
    expect(res.needs_review).toBe(true);
  });

  it("does not fabricate 0.85 high overall_confidence when provider omits confidence metadata", () => {
    const normalized = normalizeToProductSuggestion(
      { product_name: "", stock_unit: "" },
      { provider: "test", model: "v1", generated_at: new Date().toISOString() },
      noSubContext
    );

    expect(normalized.overall_confidence).toBeLessThan(0.85);
    expect(normalized.confidence_level).toBe("low");
    expect(normalized.field_confidence_details?.strength).toBeUndefined();
    expect(normalized.field_confidence_details?.pack_size).toBeUndefined();
    expect(normalized.field_confidence_details?.pricing).toBeUndefined();
    expect(normalized.field_confidence_details?.subcategory).toBeUndefined();
  });

  it("never assigns description confidence from strength confidence during validation", () => {
    const s = createEmptyProductSuggestion("test", "v1");
    s.identification.product_name = "Panadol Extra 500mg";
    s.identification.description = null;
    s.attributes.strength = "500mg";
    s.classification.primary_category_id = "cat-pharma";
    s.classification.primary_category_name = "Pharmaceuticals & Medicines";
    s.uom.stock_unit = "tablet";

    const validated = validateProductSuggestion(s, pharmaContext);
    expect(validated.sanitizedSuggestion?.field_confidence_details?.strength?.confidence_level).toBe("high");
    expect(validated.sanitizedSuggestion?.field_confidence_details?.description).toBeUndefined();
  });
});

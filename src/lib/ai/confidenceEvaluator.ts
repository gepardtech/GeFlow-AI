/**
 * GEFLOW AI — FIELD-LEVEL CONFIDENCE EVALUATION ENGINE (PHASE 10)
 *
 * Professional, multi-signal, field-level reliability evaluation system.
 * Evaluates each product attribute independently based on:
 * - Admin catalog validation (categories, subcategories, allowed UOMs)
 * - Explicit input evidence vs ungrounded inference
 * - Multi-model agreement/disagreement
 * - Anti-invention checks for financial and inventory attributes
 * - Source tracking (user, verified, ai, system)
 *
 * Invariant: Confidence is an internal reliability signal, not proof of correctness.
 */

import {
  ProductSuggestion,
  CategoryValidationContext,
  ConfidenceLevel,
  FieldConfidenceDetail,
  FieldSource,
} from "@/types/aiProductIntelligence";
import { CONFIDENCE_THRESHOLDS, getConfidenceLevel } from "./confidenceThresholds";
import { STANDARD_STOCK_UNITS } from "./productIntelligenceContract";

export interface ConfidenceEvaluationOptions {
  rawInput?: string;
  categoryContext?: CategoryValidationContext;
  modelDisagreements?: Record<string, { modelA: any; modelB: any }>;
  isUserOverride?: Record<string, boolean>;
}

export interface EvaluatedConfidenceResult {
  overall_confidence: number;
  confidence_level: ConfidenceLevel;
  needs_review: boolean;
  uncertain_fields: string[];
  field_confidence: Record<string, number>;
  field_confidence_details: Record<string, FieldConfidenceDetail>;
  field_sources: Record<string, FieldSource>;
  warnings: string[];
}

/**
 * Core function to evaluate field-level confidence independently
 */
export function evaluateProductSuggestionConfidence(
  suggestion: ProductSuggestion,
  options?: ConfidenceEvaluationOptions
): EvaluatedConfidenceResult {
  const rawInput = (options?.rawInput || suggestion.identification?.product_name || "").toLowerCase();
  const context = options?.categoryContext;
  const disagreements = options?.modelDisagreements || {};
  const isUserOverride = options?.isUserOverride || {};

  const details: Record<string, FieldConfidenceDetail> = {};
  const scoreMap: Record<string, number> = {};
  const sources: Record<string, FieldSource> = { ...(suggestion.field_sources || {}) };
  const warnings: string[] = [...(suggestion.warnings || [])];
  const uncertainFields: string[] = [];

  const hasNonEmptyValue = (val: unknown): boolean => {
    if (val === null || val === undefined) return false;
    if (typeof val === "string") return val.trim().length > 0;
    if (typeof val === "number") return !Number.isNaN(val);
    if (typeof val === "object") {
      return Object.values(val as Record<string, unknown>).some((v) => hasNonEmptyValue(v));
    }
    return Boolean(val);
  };

  // Helper to register an evaluated field ONLY when a real non-empty value exists
  const registerField = (
    fieldKey: string,
    label: string,
    value: any,
    baseScore: number,
    isValidated: boolean,
    reason?: string,
    evidence?: string,
    fieldWarnings?: string[]
  ) => {
    const userOverridden = Boolean(isUserOverride[fieldKey] || sources[fieldKey] === "user");
    const nonEmpty = hasNonEmptyValue(value);

    // Empty fields must NEVER receive AI confidence details or fabricated HIGH CONFIDENCE
    if (!nonEmpty) {
      delete details[fieldKey];
      delete scoreMap[fieldKey];
      if (!userOverridden) {
        delete sources[fieldKey];
      }
      if (fieldWarnings && fieldWarnings.length > 0) {
        warnings.push(...fieldWarnings);
      }
      return;
    }

    let finalScore = Math.max(0, Math.min(1, baseScore));
    let source: FieldSource = (isUserOverride[fieldKey] ? "user" : sources[fieldKey] || "ai") as FieldSource;

    // If user provided, source is user and score is boosted to authoritative
    if (source === "user" || isUserOverride[fieldKey]) {
      finalScore = 0.98;
      isValidated = true;
      reason = reason || "Directly provided or edited by user";
    }

    // Check multi-model disagreement
    let hasDisagreement = false;
    if (disagreements[fieldKey] && source !== "user") {
      hasDisagreement = true;
      finalScore = Math.min(finalScore, 0.55); // Penalize disagreement below review threshold
      reason = `AI models suggested conflicting values (${disagreements[fieldKey].modelA} vs ${disagreements[fieldKey].modelB})`;
    }

    const level = getConfidenceLevel(finalScore);
    const needsReview = finalScore < CONFIDENCE_THRESHOLDS.AUTO_REVIEW_THRESHOLD || !isValidated || hasDisagreement;

    if (needsReview) {
      uncertainFields.push(fieldKey);
    }

    if (isValidated && source === "ai" && finalScore >= CONFIDENCE_THRESHOLDS.HIGH_THRESHOLD) {
      source = "verified";
    }

    const detail: FieldConfidenceDetail = {
      field: fieldKey,
      label,
      value,
      confidence_score: Math.round(finalScore * 100) / 100,
      confidence_level: level,
      needs_review: needsReview,
      validated: isValidated,
      source,
      reason,
      evidence,
      warnings: fieldWarnings && fieldWarnings.length > 0 ? fieldWarnings : undefined,
      disagreement: hasDisagreement,
    };

    details[fieldKey] = detail;
    scoreMap[fieldKey] = detail.confidence_score;
    sources[fieldKey] = source;

    if (fieldWarnings) {
      warnings.push(...fieldWarnings);
    }
  };

  // ---------------------------------------------------------------------------
  // 1. PRODUCT NAME
  // ---------------------------------------------------------------------------
  const prodName = (suggestion.identification?.product_name || "").trim();
  let nameScore = 0.1;
  let nameValidated = false;
  let nameReason = "Product name is missing";

  if (!prodName) {
    uncertainFields.push("product_name");
  } else if (prodName.length >= 3) {
    nameScore = 0.92;
    nameValidated = true;
    nameReason = "Standard product naming";
    if (rawInput && prodName.toLowerCase().includes(rawInput.trim().toLowerCase())) {
      nameScore = 0.96;
      nameReason = "Exact match with input text";
    }
  } else {
    nameScore = 0.5;
    nameReason = "Product name is unusually short";
  }
  registerField("product_name", "Product Name", prodName || null, nameScore, nameValidated, nameReason);

  // ---------------------------------------------------------------------------
  // 2. PRIMARY CATEGORY
  // ---------------------------------------------------------------------------
  const catId = suggestion.classification?.primary_category_id;
  const catName = suggestion.classification?.primary_category_name;
  const catValue = (typeof catName === "string" ? catName.trim() : catName) || (typeof catId === "string" ? catId.trim() : catId) || null;
  let catScore = 0.3;
  let catValidated = false;
  let catReason = "Category could not be identified";

  if (context?.allowedPrimaryCategories && context.allowedPrimaryCategories.length > 0) {
    const matchedCategory = context.allowedPrimaryCategories.find(
      (c) =>
        (catId && c.id === catId) ||
        (catName && c.name.toLowerCase() === catName.toLowerCase()) ||
        (c.slug && catName && c.slug.toLowerCase() === catName.toLowerCase())
    );

    if (matchedCategory) {
      catScore = 0.94;
      catValidated = true;
      catReason = `Matched active business category "${matchedCategory.name}"`;
    } else if (catValue) {
      catScore = 0.35;
      catValidated = false;
      catReason = `Category "${catName || catId}" is not configured in business catalog`;
    } else {
      catScore = 0.3;
      catValidated = false;
      catReason = "No matching category identified in business catalog";
      uncertainFields.push("primary_category");
    }
  } else if (catName && catName.trim()) {
    catScore = 0.75;
    catValidated = true;
    catReason = "Categorized based on product type";
  } else {
    catScore = 0.35;
    catValidated = false;
    catReason = "Category could not be identified";
    uncertainFields.push("primary_category");
  }
  registerField("primary_category", "Primary Category", catValue, catScore, catValidated, catReason);

  // ---------------------------------------------------------------------------
  // 3. SUBCATEGORY
  // ---------------------------------------------------------------------------
  const subId = suggestion.classification?.subcategory_id;
  const subName = suggestion.classification?.subcategory_name;
  const subValue = (typeof subName === "string" ? subName.trim() : subName) || (typeof subId === "string" ? subId.trim() : subId) || null;
  let subScore = 0;
  let subValidated = false;
  let subReason = "Subcategory not identified";

  if (subValue) {
    if (context?.allowedSubcategories && context.allowedSubcategories.length > 0) {
      const activeCatId = catId || context.allowedPrimaryCategories?.find((c) => c.name.toLowerCase() === (catName || "").toLowerCase())?.id;
      const matchedSub = context.allowedSubcategories.find((s) => {
        const parentMatches = !s.parentId || !activeCatId || s.parentId === activeCatId;
        return (
          parentMatches &&
          ((subId && s.id === subId) || (subName && s.name.toLowerCase() === subName.toLowerCase()))
        );
      });

      if (matchedSub) {
        subScore = 0.92;
        subValidated = true;
        subReason = `Verified subcategory "${matchedSub.name}" under parent category`;
      } else {
        subScore = 0.35;
        subValidated = false;
        subReason = `Subcategory "${subName || subId}" does not belong to selected category`;
      }
    } else {
      subScore = 0.75;
      subValidated = true;
      subReason = "Subcategory inferred from product type";
    }
  }
  registerField("subcategory", "Subcategory", subValue, subScore, subValidated, subReason);

  // ---------------------------------------------------------------------------
  // 4. UNIT OF MEASURE (STOCK UNIT)
  // ---------------------------------------------------------------------------
  const stockUnit = (suggestion.uom?.stock_unit || "").trim().toLowerCase();
  let uomScore = 0.2;
  let uomValidated = false;
  let uomReason = "Stock unit is missing";
  const validUnits = (
    context?.allowedUomUnits && context.allowedUomUnits.length > 0
      ? context.allowedUomUnits
      : STANDARD_STOCK_UNITS
  ).map((u) => u.toLowerCase());

  if (validUnits.includes(stockUnit)) {
    uomScore = 0.93;
    uomValidated = true;
    uomReason = `Authoritative stock unit "${stockUnit}" in business catalog`;

    // Check textual contradictions (e.g. user typed 'capsule', AI returned 'tablet')
    if (rawInput.includes("capsule") && stockUnit === "tablet") {
      uomScore = 0.35;
      uomValidated = false;
      uomReason = "Conflicts with input text which specified 'capsule'";
    } else if (rawInput.includes("tablet") && stockUnit === "capsule") {
      uomScore = 0.35;
      uomValidated = false;
      uomReason = "Conflicts with input text which specified 'tablet'";
    }
  } else if (stockUnit) {
    uomScore = 0.45;
    uomValidated = false;
    uomReason = `Stock unit "${stockUnit}" is not configured in allowed inventory units`;
  } else {
    uncertainFields.push("stock_unit");
  }
  registerField("stock_unit", "Unit of Measure (UOM)", stockUnit || null, uomScore, uomValidated, uomReason);

  // ---------------------------------------------------------------------------
  // 5. PACKAGING & PACK SIZE
  // ---------------------------------------------------------------------------
  const packSize = suggestion.uom?.pack_size;
  let packScore = 0;
  let packValidated = false;
  let packReason = "Pack size not specified";

  if (typeof packSize === "number" && Number.isFinite(packSize) && packSize > 0) {
    if (packSize > 1) {
      const packStr = String(packSize);
      const textHasCount =
        rawInput.includes(packStr) ||
        rawInput.includes(`pack of ${packStr}`) ||
        rawInput.includes(`${packStr}s`) ||
        rawInput.includes(`${packStr}ct`) ||
        rawInput.includes(`${packStr}pk`) ||
        rawInput.includes(`${packStr} tabs`) ||
        rawInput.includes(`${packStr} cap`);

      if (textHasCount) {
        packScore = 0.94;
        packValidated = true;
        packReason = `Pack size ${packSize} explicitly identified in product description`;
      } else {
        // Inferred pack size without explicit mention in input
        packScore = 0.52;
        packValidated = false;
        packReason = `Pack size (${packSize}) was inferred and not explicitly provided in product text`;
      }
    } else {
      packScore = 0.72;
      packValidated = false;
      packReason = "Single unit pack size";
    }
  }
  registerField(
    "pack_size",
    "Pack Size / Packaging",
    typeof packSize === "number" && Number.isFinite(packSize) && packSize > 0 ? packSize : null,
    packScore,
    packValidated,
    packReason
  );

  // ---------------------------------------------------------------------------
  // 6. STRENGTH / POTENCY
  // ---------------------------------------------------------------------------
  const strength = typeof suggestion.attributes?.strength === "string"
    ? suggestion.attributes.strength.trim()
    : suggestion.attributes?.strength;
  let strengthScore = 0;
  let strengthValidated = false;
  let strengthReason = "Strength not identified";

  if (strength) {
    const strengthMatch = rawInput.match(/(\d+(?:\.\d+)?\s*(?:mg|g|mcg|ml|l|w|v|kg|iu|%))\b/i);
    const cleanCandStr = String(strength).replace(/\s+/g, "").toLowerCase();

    if (strengthMatch) {
      const cleanInputStr = strengthMatch[1].replace(/\s+/g, "").toLowerCase();
      if (cleanInputStr === cleanCandStr) {
        strengthScore = 0.96;
        strengthValidated = true;
        strengthReason = `Potency (${strength}) explicitly verified in input text`;
      } else {
        strengthScore = 0.35;
        strengthValidated = false;
        strengthReason = `Strength in input (${strengthMatch[1]}) conflicts with suggestion (${strength})`;
      }
    } else {
      // Inferred strength without direct mention
      strengthScore = 0.45;
      strengthValidated = false;
      strengthReason = `Potency (${strength}) was inferred and not specified in product text`;
    }
  }
  registerField("strength", "Strength / Potency", strength || null, strengthScore, strengthValidated, strengthReason);

  // ---------------------------------------------------------------------------
  // 7. DESCRIPTION (independent of strength)
  // ---------------------------------------------------------------------------
  const description = typeof suggestion.identification?.description === "string"
    ? suggestion.identification.description.trim()
    : "";
  if (description) {
    const rawDescScore = suggestion.field_confidence?.description;
    const hasExplicitDescScore = typeof rawDescScore === "number" && Number.isFinite(rawDescScore) && rawDescScore >= 0 && rawDescScore <= 1;
    const descScore = hasExplicitDescScore ? rawDescScore : 0.72;
    const descValidated = descScore >= CONFIDENCE_THRESHOLDS.HIGH_THRESHOLD;
    registerField(
      "description",
      "Description",
      description,
      descScore,
      descValidated,
      hasExplicitDescScore ? "Evaluated from AI product summary" : "Auto-generated product specification summary"
    );
  }

  // ---------------------------------------------------------------------------
  // 8. BUSINESS DATA (PURCHASE COST & RETAIL PRICE)
  // Anti-invention rule: Must NEVER be fabricated by AI.
  // ---------------------------------------------------------------------------
  const userSupplied = suggestion.extracted_business_data?.user_supplied;
  const cost = suggestion.extracted_business_data?.purchase_cost;
  const price = suggestion.extracted_business_data?.retail_price;
  const hasCost = typeof cost === "number" && Number.isFinite(cost);
  const hasPrice = typeof price === "number" && Number.isFinite(price);

  let pricingScore = 0;
  let pricingValidated = false;
  let pricingReason = "Pricing not specified";

  if (hasCost || hasPrice) {
    if (userSupplied || isUserOverride["pricing"]) {
      pricingScore = 0.98;
      pricingValidated = true;
      pricingReason = "User-supplied price context";

      if (hasCost && hasPrice && Number(cost) > Number(price)) {
        pricingScore = 0.40;
        pricingValidated = false;
        pricingReason = "Purchase cost exceeds retail price (negative profit margin)";
      }
    } else {
      // AI attempted to generate pricing without user providing it
      pricingScore = 0.30;
      pricingValidated = false;
      pricingReason = "Pricing was estimated by AI and must be manually reviewed";
    }
  }
  registerField(
    "pricing",
    "Pricing & Cost",
    hasCost || hasPrice ? { cost: hasCost ? cost : null, price: hasPrice ? price : null } : null,
    pricingScore,
    pricingValidated,
    pricingReason
  );

  // ---------------------------------------------------------------------------
  // 9. OVERALL CONFIDENCE & STATUS RESOLUTION
  // ---------------------------------------------------------------------------
  // Weighted calculation based on populated inventory attributes
  const weights: Record<string, number> = {
    product_name: 0.25,
    primary_category: 0.30,
    subcategory: 0.15,
    stock_unit: 0.20,
    pack_size: 0.05,
    strength: 0.05,
  };

  let weightedSum = 0;
  let totalWeight = 0;

  Object.entries(weights).forEach(([key, weight]) => {
    if (scoreMap[key] !== undefined) {
      weightedSum += scoreMap[key] * weight;
      totalWeight += weight;
    }
  });

  let overallConfidence = totalWeight > 0 ? weightedSum / totalWeight : 0;

  // Cap overall confidence if critical fields failed validation or are missing
  const distinctUncertain = Array.from(new Set(uncertainFields));
  const hasCriticalFailure =
    !prodName ||
    !catValue ||
    !stockUnit ||
    details.product_name?.confidence_level === "low" ||
    details.primary_category?.confidence_level === "low" ||
    details.stock_unit?.confidence_level === "low";

  if (hasCriticalFailure) {
    overallConfidence = Math.min(overallConfidence, 0.55);
  }

  overallConfidence = Math.round(overallConfidence * 100) / 100;
  const overallLevel = getConfidenceLevel(overallConfidence);
  const needsReview = overallConfidence < CONFIDENCE_THRESHOLDS.AUTO_REVIEW_THRESHOLD || distinctUncertain.length > 0;

  return {
    overall_confidence: overallConfidence,
    confidence_level: overallLevel,
    needs_review: needsReview,
    uncertain_fields: distinctUncertain,
    field_confidence: scoreMap,
    field_confidence_details: details,
    field_sources: sources,
    warnings: Array.from(new Set(warnings)),
  };
}

/**
 * Filter suggestions to only include high-confidence fields (>= HIGH_THRESHOLD 0.85)
 */
export function getHighConfidenceFields(
  fieldDetails: Record<string, FieldConfidenceDetail>
): Record<string, boolean> {
  const highConfidenceMap: Record<string, boolean> = {};

  Object.entries(fieldDetails).forEach(([fieldKey, detail]) => {
    if (detail.confidence_level === "high" && !detail.needs_review && detail.validated) {
      highConfidenceMap[fieldKey] = true;
    } else {
      highConfidenceMap[fieldKey] = false;
    }
  });

  return highConfidenceMap;
}

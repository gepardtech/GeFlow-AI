// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import "@testing-library/jest-dom/vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { AIConfidenceBadge } from "./AIConfidenceBadge";
import { AIFieldStatusBadge } from "./AIFieldStatusBadge";
import { AIProductIntelligenceAssistant } from "./AIProductIntelligenceAssistant";
import ProductDialog from "./ProductDialog";
import { ProductSuggestion, FieldConfidenceDetail } from "@/types/aiProductIntelligence";

if (typeof Element !== "undefined") {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn();
  }
  if (!Element.prototype.hasPointerCapture) {
    Element.prototype.hasPointerCapture = vi.fn(() => false);
  }
  if (!Element.prototype.releasePointerCapture) {
    Element.prototype.releasePointerCapture = vi.fn();
  }
}

// Mock dependencies for AIProductIntelligenceAssistant & ProductDialog
const mockRequestProductAnalysis = vi.fn();
const mockRequestProductVerification = vi.fn();

vi.mock("@/lib/ai/aiServiceClient", () => ({
  requestProductAnalysis: (...args: any[]) => mockRequestProductAnalysis(...args),
  requestProductVerification: (...args: any[]) => mockRequestProductVerification(...args),
}));

const mockToast = vi.fn();
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));

vi.mock("@/lib/currency", () => ({
  useMoney: () => ({ symbol: "$", format: (n: number) => `$${Number(n || 0).toFixed(2)}` }),
}));

vi.mock("@/hooks/useActiveBusiness", () => ({
  useActiveBusiness: () => ({
    active: { id: "biz-1", category_id: "cat-biz-pharma" },
    industryType: "Pharmacy",
    categoryName: "Pharmacy",
    enabledFeatures: ["discount", "lowstock", "batch", "expiry", "barcode"],
    categorySettings: { stock_alert_limit: 5 },
  }),
}));

vi.mock("@/hooks/useProductCategories", () => ({
  useProductCategories: () => ({
    parents: [
      { id: "cat-pharma", name: "Pharmaceuticals", slug: "pharma", parent_id: null },
      { id: "cat-beverages", name: "Beverages", slug: "beverages", parent_id: null },
    ],
    subcategoriesOf: (parentId: string | null) =>
      parentId === "cat-pharma"
        ? [{ id: "sub-pain", name: "Pain Relief", slug: "pain-relief", parent_id: "cat-pharma" }]
        : [],
    all: [
      { id: "cat-pharma", name: "Pharmaceuticals", slug: "pharma", parent_id: null },
      { id: "cat-beverages", name: "Beverages", slug: "beverages", parent_id: null },
      { id: "sub-pain", name: "Pain Relief", slug: "pain-relief", parent_id: "cat-pharma" },
    ],
    loading: false,
  }),
}));

vi.mock("@/hooks/usePlanLimits", () => ({
  usePlanLimits: () => ({
    getLimit: () => 500,
    isExceeded: () => false,
  }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: "tok" } } }),
    },
    from: vi.fn(() => {
      const chain: any = {
        select: vi.fn(() => chain),
        eq: vi.fn(() => chain),
        ilike: vi.fn(() => chain),
        limit: vi.fn(() => chain),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
        update: vi.fn(() => chain),
        insert: vi.fn().mockResolvedValue({ error: null }),
      };
      return chain;
    }),
    storage: { from: vi.fn() },
  },
}));

vi.mock("./ProductVariationsEditor", () => ({
  ProductVariationsEditor: () => <div data-testid="variations-editor" />,
}));

function makePanadolSuggestion(): ProductSuggestion {
  return {
    id: "sug-panadol",
    identification: {
      product_name: "Panadol",
      brand: null,
      product_type: null,
      description: null,
      barcode: null,
    },
    classification: {
      primary_category_id: "cat-pharma",
      primary_category_name: "Pharmaceuticals",
      subcategory_id: null,
      subcategory_name: null,
      matched_by: "id",
    },
    uom: {
      unit_type: "quantity",
      stock_unit: "piece",
      pack_size: null,
      weight: null,
      volume: null,
    },
    attributes: {
      strength: null,
      form: null,
      metadata: {},
    },
    extracted_business_data: {
      purchase_cost: null,
      retail_price: null,
      stock_units: null,
      min_stock_alert: null,
      batch_number: null,
      expiry_date: null,
      user_supplied: false,
    },
    overall_confidence: 0.94,
    confidence_level: "high",
    field_confidence: {
      product_name: 0.96,
      primary_category: 0.94,
      stock_unit: 0.93,
    },
    field_confidence_details: {
      product_name: {
        field: "product_name",
        value: "Panadol",
        confidence_score: 0.96,
        confidence_level: "high",
        needs_review: false,
        validated: true,
        source: "verified",
      },
      primary_category: {
        field: "primary_category",
        value: "Pharmaceuticals",
        confidence_score: 0.94,
        confidence_level: "high",
        needs_review: false,
        validated: true,
        source: "verified",
      },
      stock_unit: {
        field: "stock_unit",
        value: "piece",
        confidence_score: 0.93,
        confidence_level: "high",
        needs_review: false,
        validated: true,
        source: "verified",
      },
    },
    needs_review: false,
    uncertain_fields: [],
    warnings: [],
    ai_metadata: {
      provider: "geflow",
      model: "test",
      generated_at: new Date().toISOString(),
    },
    field_sources: {
      product_name: "verified",
      primary_category: "verified",
      stock_unit: "verified",
    },
  };
}

function makeRichPanadol500Suggestion(): ProductSuggestion {
  return {
    ...makePanadolSuggestion(),
    id: "sug-panadol-500",
    identification: {
      product_name: "Panadol 500mg Tablets",
      brand: "GSK",
      product_type: "Analgesic",
      description: "Strength/Formulation: 500mg. Pack configuration: 20 units per box.",
      barcode: null,
    },
    classification: {
      primary_category_id: "cat-pharma",
      primary_category_name: "Pharmaceuticals",
      subcategory_id: "sub-pain",
      subcategory_name: "Pain Relief",
      matched_by: "id",
    },
    uom: {
      unit_type: "quantity",
      stock_unit: "box",
      pack_size: 20,
      weight: null,
      volume: null,
    },
    attributes: {
      strength: "500mg",
      form: "tablet",
      metadata: { packaging: "Box" },
    },
    field_confidence_details: {
      product_name: {
        field: "product_name",
        value: "Panadol 500mg Tablets",
        confidence_score: 0.96,
        confidence_level: "high",
        needs_review: false,
        validated: true,
        source: "verified",
      },
      primary_category: {
        field: "primary_category",
        value: "Pharmaceuticals",
        confidence_score: 0.94,
        confidence_level: "high",
        needs_review: false,
        validated: true,
        source: "verified",
      },
      subcategory: {
        field: "subcategory",
        value: "Pain Relief",
        confidence_score: 0.92,
        confidence_level: "high",
        needs_review: false,
        validated: true,
        source: "verified",
      },
      stock_unit: {
        field: "stock_unit",
        value: "box",
        confidence_score: 0.93,
        confidence_level: "high",
        needs_review: false,
        validated: true,
        source: "verified",
      },
      pack_size: {
        field: "pack_size",
        value: 20,
        confidence_score: 0.94,
        confidence_level: "high",
        needs_review: false,
        validated: true,
        source: "verified",
      },
      strength: {
        field: "strength",
        value: "500mg",
        confidence_score: 0.96,
        confidence_level: "high",
        needs_review: false,
        validated: true,
        source: "verified",
      },
      description: {
        field: "description",
        value: "Strength/Formulation: 500mg. Pack configuration: 20 units per box.",
        confidence_score: 0.72,
        confidence_level: "medium",
        needs_review: true,
        validated: false,
        source: "ai",
      },
    },
  };
}

describe("Stage 02 — Badge Components Gating & Layout", () => {
  it("AIConfidenceBadge suppresses empty values, missing confidence metadata, and invalid confidence metadata", () => {
    const highDetail: FieldConfidenceDetail = {
      field: "strength",
      value: "500mg",
      confidence_score: 0.96,
      confidence_level: "high",
      needs_review: false,
      validated: true,
      source: "ai",
    };

    const { container: c1 } = render(<AIConfidenceBadge detail={highDetail} value="" />);
    expect(c1.firstChild).toBeNull();

    const { container: c2 } = render(<AIConfidenceBadge detail={highDetail} value={null} />);
    expect(c2.firstChild).toBeNull();

    const { container: c3 } = render(<AIConfidenceBadge detail={highDetail} value={undefined} />);
    // detail.value is "500mg", so with undefined prop it relies on detail.value; with empty detail.value it returns null
    expect(c3.firstChild).not.toBeNull();

    const emptyDetail: FieldConfidenceDetail = { ...highDetail, value: null };
    const { container: c4 } = render(<AIConfidenceBadge detail={emptyDetail} />);
    expect(c4.firstChild).toBeNull();

    const { container: c5 } = render(<AIConfidenceBadge value="Panadol" />);
    expect(c5.firstChild).toBeNull();

    const { container: c6 } = render(
      <AIConfidenceBadge value="Panadol" level={"unknown" as any} score={NaN} />
    );
    expect(c6.firstChild).toBeNull();

    // Importer score-only usage remains functional
    render(<AIConfidenceBadge score={0.88} size="sm" showPercentage />);
    expect(screen.getByText(/High Confidence \(88%\)/i)).toBeInTheDocument();
  });

  it("AIFieldStatusBadge suppresses empty values and invalid confidence levels while rendering non-empty valid ones", () => {
    const { container: emptyVal } = render(
      <AIFieldStatusBadge confidenceLevel="high" confidenceScore={0.95} value="" />
    );
    expect(emptyVal.firstChild).toBeNull();

    const { container: invalidMeta } = render(
      <AIFieldStatusBadge confidenceLevel={"bogus" as any} value="Panadol" />
    );
    expect(invalidMeta.firstChild).toBeNull();

    const { container: missingMeta } = render(<AIFieldStatusBadge value="Panadol" />);
    expect(missingMeta.firstChild).toBeNull();

    render(<AIFieldStatusBadge confidenceLevel="medium" value="Auto desc" />);
    expect(screen.getByText(/Review Recommended/i)).toBeInTheDocument();
  });
});

describe("Stage 02 — AIProductIntelligenceAssistant Walkthrough ('Panadol')", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, uoms: [] }),
    }) as any;
  });

  it("shows NO confidence badge for empty fields (Subcategory, Packaging & Pack Size, Strength, Product Nature) on bare 'Panadol'", async () => {
    const panadol = makePanadolSuggestion();
    mockRequestProductAnalysis.mockResolvedValueOnce(panadol);
    mockRequestProductVerification.mockResolvedValueOnce({
      isConsistent: true,
      confidenceScore: 0.94,
      confidenceLevel: "high",
      needs_review: false,
      critiqueNotes: [],
      uncertainFields: [],
      fieldVerifications: {},
      categoryStatus: { status: "verified", matchedId: "cat-pharma", matchedName: "Pharmaceuticals" },
      subcategoryStatus: { status: "unmatched", matchedId: null, matchedName: null },
      uomStatus: { status: "verified", matchedUnit: "piece" },
      contradictions: [],
    });

    const onApply = vi.fn();
    render(
      <AIProductIntelligenceAssistant
        categoryContext={{
          allowedPrimaryCategories: [{ id: "cat-pharma", name: "Pharmaceuticals" }],
          allowedSubcategories: [{ id: "sub-pain", parentId: "cat-pharma", name: "Pain Relief" }],
          allowedUomUnits: ["piece", "box"],
        }}
        onApplySuggestion={onApply}
      />
    );

    fireEvent.change(screen.getByPlaceholderText(/Paracetamol 500mg/i), {
      target: { value: "Panadol" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Analyze with AI/i }));

    await waitFor(() => {
      expect(screen.getByText(/AI Suggestions Ready/i)).toBeInTheDocument();
    });

    // Check individual summary cards
    const cardCategory = screen.getByText("Category").closest("div.p-2\\.5") as HTMLElement;
    const cardSubcategory = screen.getByText("Subcategory").closest("div.p-2\\.5") as HTMLElement;
    const cardUom = screen.getByText("Base UOM").closest("div.p-2\\.5") as HTMLElement;
    const cardPack = screen.getByText(/Packaging & Pack Size/i).closest("div.p-2\\.5") as HTMLElement;
    const cardStrength = screen.getByText(/Strength \/ Dosage/i).closest("div.p-2\\.5") as HTMLElement;
    const cardNature = screen.getByText("Product Nature").closest("div.p-2\\.5") as HTMLElement;

    expect(within(cardCategory).getByText(/High Confidence/i)).toBeInTheDocument();
    expect(within(cardUom).getByText(/High Confidence/i)).toBeInTheDocument();

    // Empty / non-applicable cards must NEVER show confidence badges
    const badgeTextRegex = /High Confidence|Review Recommended|Low Confidence|User Defined/i;
    expect(within(cardSubcategory).queryByText(badgeTextRegex)).not.toBeInTheDocument();
    expect(within(cardPack).queryByText(badgeTextRegex)).not.toBeInTheDocument();
    expect(within(cardStrength).queryByText(badgeTextRegex)).not.toBeInTheDocument();
    // Product Nature must NEVER borrow product_name confidence
    expect(within(cardNature).queryByText(badgeTextRegex)).not.toBeInTheDocument();

    // Verify responsive flex-wrap & min-w-0 header structure (Bug 01)
    const packHeader = screen.getByText(/Packaging & Pack Size/i).parentElement!;
    expect(packHeader.className).toContain("flex-wrap");
    expect(screen.getByText(/Packaging & Pack Size/i).className).toContain("min-w-0");

    // Open Detailed Review & Edit Pane
    fireEvent.click(screen.getByRole("button", { name: /Review/i }));

    const reviewPane = document.getElementById("ai-detailed-review-pane")!;
    expect(reviewPane).toBeInTheDocument();

    // Empty fields in Review pane (Subcategory, Pack Size, Strength) must NOT show High Confidence
    const strengthRow = screen.getByText("Strength Formulation").closest("div.space-y-1\\.5") as HTMLElement;
    expect(within(strengthRow).queryByText(badgeTextRegex)).not.toBeInTheDocument();
    expect(strengthRow.firstElementChild?.className).toContain("flex-wrap");
    expect(strengthRow.firstElementChild?.className).toContain("gap-x-2");

    const packRow = screen.getByText(/Packaging & Units Per Pack/i).closest("div.space-y-1\\.5") as HTMLElement;
    expect(within(packRow).queryByText(badgeTextRegex)).not.toBeInTheDocument();
    expect(packRow.firstElementChild?.className).toContain("flex-wrap");

    // Manual edit on Product Title clears stale AI High Confidence badge
    const titleRow = screen.getByText("Product Title").closest("div.space-y-1\\.5") as HTMLElement;
    expect(within(titleRow).getByText(/High Confidence/i)).toBeInTheDocument();
    const titleInput = within(titleRow).getByDisplayValue("Panadol");
    fireEvent.change(titleInput, { target: { value: "Panadol Custom" } });
    expect(within(titleRow).queryByText(/High Confidence/i)).not.toBeInTheDocument();

    // Clearing Base UOM removes badge immediately
    const uomRow = screen.getByText(/Base UOM \(Stock Unit\)/i).closest("div.space-y-1\\.5") as HTMLElement;
    expect(within(uomRow).getByText(/High Confidence/i)).toBeInTheDocument();
    const uomInput = within(uomRow).getByDisplayValue("piece");
    fireEvent.change(uomInput, { target: { value: "" } });
    expect(within(uomRow).queryByText(/High Confidence/i)).not.toBeInTheDocument();
  });

  it("updates badges cleanly on AI regeneration with no stale confidence carryover", async () => {
    const rich = makeRichPanadol500Suggestion();
    const bare = makePanadolSuggestion();

    mockRequestProductAnalysis
      .mockResolvedValueOnce(rich)
      .mockResolvedValueOnce(bare);
    mockRequestProductVerification.mockResolvedValue({
      isConsistent: true,
      confidenceScore: 0.94,
      confidenceLevel: "high",
      needs_review: false,
      critiqueNotes: [],
      uncertainFields: [],
      fieldVerifications: {},
      categoryStatus: { status: "verified", matchedId: "cat-pharma", matchedName: "Pharmaceuticals" },
      subcategoryStatus: { status: "unmatched", matchedId: null, matchedName: null },
      uomStatus: { status: "verified", matchedUnit: "piece" },
      contradictions: [],
    });

    render(
      <AIProductIntelligenceAssistant
        categoryContext={{
          allowedPrimaryCategories: [{ id: "cat-pharma", name: "Pharmaceuticals" }],
          allowedSubcategories: [{ id: "sub-pain", parentId: "cat-pharma", name: "Pain Relief" }],
          allowedUomUnits: ["piece", "box"],
        }}
        onApplySuggestion={vi.fn()}
      />
    );

    const searchInput = screen.getByPlaceholderText(/Paracetamol 500mg/i);
    fireEvent.change(searchInput, { target: { value: "Panadol 500mg box of 20" } });
    fireEvent.click(screen.getByRole("button", { name: /Analyze with AI/i }));

    await waitFor(() => {
      expect(screen.getByText("500mg")).toBeInTheDocument();
    });
    const strengthCard1 = screen.getByText(/Strength \/ Dosage/i).closest("div.p-2\\.5") as HTMLElement;
    expect(within(strengthCard1).getByText(/High Confidence/i)).toBeInTheDocument();

    // Now regenerate with bare "Panadol"
    fireEvent.change(searchInput, { target: { value: "Panadol" } });
    fireEvent.click(screen.getByRole("button", { name: /Re-analyze/i }));

    await waitFor(() => {
      expect(screen.getByText("Not identified")).toBeInTheDocument();
    });

    const strengthCard2 = screen.getByText(/Strength \/ Dosage/i).closest("div.p-2\\.5") as HTMLElement;
    const packCard2 = screen.getByText(/Packaging & Pack Size/i).closest("div.p-2\\.5") as HTMLElement;
    const subCard2 = screen.getByText("Subcategory").closest("div.p-2\\.5") as HTMLElement;

    expect(within(strengthCard2).queryByText(/High Confidence/i)).not.toBeInTheDocument();
    expect(within(packCard2).queryByText(/High Confidence/i)).not.toBeInTheDocument();
    expect(within(subCard2).queryByText(/High Confidence/i)).not.toBeInTheDocument();
  });
});

describe("Stage 02 — ProductDialog SKU Modal FieldLabel Layout & Confidence Integrity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, uoms: [] }),
    }) as any;
  });

  it("populates 'Panadol' without assigning High Confidence to empty Description, Subcategory, Purchase Cost, or Retail Price", async () => {
    const panadol = makePanadolSuggestion();
    mockRequestProductAnalysis.mockResolvedValueOnce(panadol);
    mockRequestProductVerification.mockResolvedValueOnce({
      isConsistent: true,
      confidenceScore: 0.94,
      confidenceLevel: "high",
      needs_review: false,
      critiqueNotes: [],
      uncertainFields: [],
      fieldVerifications: {},
      categoryStatus: { status: "verified", matchedId: "cat-pharma", matchedName: "Pharmaceuticals" },
      subcategoryStatus: { status: "unmatched", matchedId: null, matchedName: null },
      uomStatus: { status: "verified", matchedUnit: "piece" },
      contradictions: [],
    });

    const onSaved = vi.fn();
    render(
      <ProductDialog
        open={true}
        onOpenChange={vi.fn()}
        businessId="biz-1"
        ownerUserId="user-1"
        onSaved={onSaved}
      />
    );

    // Open AI assistant and analyze "Panadol"
    fireEvent.click(screen.getByRole("button", { name: /^Analyze$/i }));
    const aiInput = await screen.findByPlaceholderText(/box of 20 tablets/i);
    fireEvent.change(aiInput, { target: { value: "Panadol" } });
    fireEvent.click(screen.getByRole("button", { name: /Analyze with AI/i }));

    await waitFor(() => {
      expect(document.getElementById("product-name-input")).toHaveValue("Panadol");
    });

    // Main Product Name field has High Confidence and non-overlapping flex-wrap header
    const nameHeaderRow = screen.getByText(/Product Name/i, { selector: "label span.min-w-0.break-words" }).closest("div.flex-wrap") as HTMLElement;
    expect(nameHeaderRow).toBeInTheDocument();
    expect(within(nameHeaderRow).getByText(/High Confidence/i)).toBeInTheDocument();

    // Empty MetaData (Short Description) must NOT show High Confidence
    const badgeRegex = /High Confidence|Review Recommended|Low Confidence|User Defined/i;
    const descHeader = screen.getByText(/MetaData \(Short Description/i, { selector: "label span.min-w-0.break-words" }).closest("div.flex-wrap") as HTMLElement;
    expect(within(descHeader).queryByText(badgeRegex)).not.toBeInTheDocument();

    // Empty Subcategory must NOT show High Confidence
    const subHeader = screen.getByText(/^Subcategory$/i, { selector: "label span.min-w-0.break-words" }).closest("div.flex-wrap") as HTMLElement;
    expect(within(subHeader).queryByText(badgeRegex)).not.toBeInTheDocument();

    // Empty Purchase Cost & Retail Price must NOT show High Confidence
    const costHeader = screen.getByText(/Purchase Cost/i, { selector: "label span.min-w-0.break-words" }).closest("div.flex-wrap") as HTMLElement;
    expect(within(costHeader).queryByText(badgeRegex)).not.toBeInTheDocument();

    const priceHeader = screen.getByText(/Retail Price/i, { selector: "label span.min-w-0.break-words" }).closest("div.flex-wrap") as HTMLElement;
    expect(within(priceHeader).queryByText(badgeRegex)).not.toBeInTheDocument();

    // Manual edit / clear removes badge immediately
    const productNameInput = document.getElementById("product-name-input") as HTMLInputElement;
    fireEvent.change(productNameInput, { target: { value: "" } });
    expect(within(nameHeaderRow).queryByText(/High Confidence/i)).not.toBeInTheDocument();

    // Refill required fields and verify SKU save submission still works cleanly
    fireEvent.change(productNameInput, { target: { value: "Panadol" } });
    fireEvent.change(document.getElementById("retail-price-input")!, { target: { value: "12.50" } });
    fireEvent.click(screen.getByRole("button", { name: /Save Product SKU/i }));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledTimes(1);
    });
  });

  it("clears Subcategory AI confidence badge immediately when Primary Category changes", async () => {
    const rich = makeRichPanadol500Suggestion();
    mockRequestProductAnalysis.mockResolvedValueOnce(rich);
    mockRequestProductVerification.mockResolvedValueOnce({
      isConsistent: true,
      confidenceScore: 0.94,
      confidenceLevel: "high",
      needs_review: false,
      critiqueNotes: [],
      uncertainFields: [],
      fieldVerifications: {},
      categoryStatus: { status: "verified", matchedId: "cat-pharma", matchedName: "Pharmaceuticals" },
      subcategoryStatus: { status: "verified", matchedId: "sub-pain", matchedName: "Pain Relief" },
      uomStatus: { status: "verified", matchedUnit: "box" },
      contradictions: [],
    });

    render(
      <ProductDialog
        open={true}
        onOpenChange={vi.fn()}
        businessId="biz-1"
        ownerUserId="user-1"
        onSaved={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /^Analyze$/i }));
    const aiInput = await screen.findByPlaceholderText(/box of 20 tablets/i);
    fireEvent.change(aiInput, { target: { value: "Panadol 500mg box of 20" } });
    fireEvent.click(screen.getByRole("button", { name: /Analyze with AI/i }));

    await waitFor(() => {
      const subHeader = screen.getByText(/^Subcategory$/i, { selector: "label span.min-w-0.break-words" }).closest("div.flex-wrap") as HTMLElement;
      expect(within(subHeader).getByText(/High Confidence/i)).toBeInTheDocument();
    });

    // MetaData (Description) uses its own medium confidence (not strength's high confidence!)
    const descHeader = screen.getByText(/MetaData \(Short Description/i, { selector: "label span.min-w-0.break-words" }).closest("div.flex-wrap") as HTMLElement;
    expect(within(descHeader).getByText(/Review Recommended/i)).toBeInTheDocument();
    expect(within(descHeader).queryByText(/High Confidence/i)).not.toBeInTheDocument();

    // Change Primary Category via Select trigger -> Subcategory & its AI badge must clear immediately
    const primaryCatTrigger = document.getElementById("primary-category-select")!;
    fireEvent.click(primaryCatTrigger);
    const beveragesOption = await screen.findByRole("option", { name: "Beverages" });
    fireEvent.click(beveragesOption);

    await waitFor(() => {
      const subHeaderAfter = screen.getByText(/^Subcategory$/i, { selector: "label span.min-w-0.break-words" }).closest("div.flex-wrap") as HTMLElement;
      expect(within(subHeaderAfter).queryByText(/High Confidence|Review Recommended|Low Confidence/i)).not.toBeInTheDocument();
    });
  });
});

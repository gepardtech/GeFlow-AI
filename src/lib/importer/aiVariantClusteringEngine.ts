import { NormalizedProduct, RowStatus } from "./types";
import {
  isExplicitChildType,
  isExplicitParentType,
} from "./variationGroupingEngine";

export interface ExtractedVariantQualifiers {
  baseName: string;
  attributes: Record<string, string>;
  variationLabel: string | null;
  matchedQualifiers: string[];
}

export interface AIVariantClusterSuggestion {
  parentName: string;
  attributeKeys: string[];
  members: Array<{
    id: string;
    attributes: Record<string, string>;
    variationName: string;
  }>;
}

export interface ArrangeVariantsResult {
  products: NormalizedProduct[];
  groupsCreated: number;
  groupedVariantRows: number;
  usedServerAI: boolean;
}

const SIZE_WORD_MAP: Record<string, string> = {
  xxs: "XXS",
  "xx-small": "XX-Small",
  xs: "XS",
  "x-small": "X-Small",
  "extra small": "Extra Small",
  s: "S",
  small: "Small",
  m: "M",
  med: "Medium",
  medium: "Medium",
  reg: "Regular",
  regular: "Regular",
  std: "Standard",
  standard: "Standard",
  classic: "Classic",
  l: "L",
  large: "Large",
  lg: "Large",
  xl: "XL",
  "x-large": "X-Large",
  "extra large": "Extra Large",
  xxl: "XXL",
  "2xl": "2XL",
  "xx-large": "XX-Large",
  xxxl: "XXXL",
  "3xl": "3XL",
  "xxx-large": "XXX-Large",
  "4xl": "4XL",
  "5xl": "5XL",
  mini: "Mini",
  junior: "Junior",
  kids: "Kids",
  adult: "Adult",
  family: "Family",
  jumbo: "Jumbo",
  king: "King",
  queen: "Queen",
  twin: "Twin",
  single: "Single",
  double: "Double",
  triple: "Triple",
  half: "Half",
  full: "Full",
  personal: "Personal",
  party: "Party",
  tall: "Tall",
  grande: "Grande",
  venti: "Venti",
};

const COLOR_PHRASES = [
  "dark blue",
  "light blue",
  "sky blue",
  "navy blue",
  "royal blue",
  "baby blue",
  "midnight blue",
  "dark green",
  "light green",
  "olive green",
  "forest green",
  "mint green",
  "dark red",
  "wine red",
  "hot pink",
  "rose gold",
  "space gray",
  "space grey",
  "natural titanium",
  "blue titanium",
  "black titanium",
  "white titanium",
  "desert titanium",
  "off white",
  "jet black",
  "matte black",
  "midnight black",
  "charcoal grey",
  "charcoal gray",
  "dark grey",
  "dark gray",
  "light grey",
  "light gray",
  "pearl white",
  "deep purple",
  "pacific blue",
  "alpine green",
];

const COLOR_SINGLE_WORDS = new Set([
  "black",
  "white",
  "red",
  "blue",
  "green",
  "yellow",
  "orange",
  "purple",
  "pink",
  "brown",
  "grey",
  "gray",
  "silver",
  "gold",
  "beige",
  "navy",
  "maroon",
  "teal",
  "cyan",
  "magenta",
  "cream",
  "ivory",
  "khaki",
  "olive",
  "coral",
  "turquoise",
  "lavender",
  "violet",
  "indigo",
  "charcoal",
  "bronze",
  "copper",
  "peach",
  "burgundy",
  "tan",
  "crimson",
  "aqua",
]);

const MODIFIER_WORDS: Record<string, { key: string; label: string }> = {
  spicy: { key: "Flavor", label: "Spicy" },
  mild: { key: "Flavor", label: "Mild" },
  hot: { key: "Temperature", label: "Hot" },
  iced: { key: "Temperature", label: "Iced" },
  chilled: { key: "Temperature", label: "Chilled" },
  crispy: { key: "Style", label: "Crispy" },
  grilled: { key: "Style", label: "Grilled" },
  cheesy: { key: "Style", label: "Cheesy" },
  original: { key: "Flavor", label: "Original" },
  diet: { key: "Variant", label: "Diet" },
  zero: { key: "Variant", label: "Zero" },
  "sugar free": { key: "Variant", label: "Sugar Free" },
  "thin crust": { key: "Crust", label: "Thin Crust" },
  "pan crust": { key: "Crust", label: "Pan Crust" },
  "stuffed crust": { key: "Crust", label: "Stuffed Crust" },
  boneless: { key: "Style", label: "Boneless" },
  "bone-in": { key: "Style", label: "Bone-In" },
  "half plate": { key: "Portion", label: "Half Plate" },
  "full plate": { key: "Portion", label: "Full Plate" },
  "half portion": { key: "Portion", label: "Half Portion" },
  "full portion": { key: "Portion", label: "Full Portion" },
};

const STOPWORD_ENDINGS = new Set([
  "of",
  "with",
  "for",
  "and",
  "or",
  "by",
  "in",
  "on",
  "to",
  "from",
  "the",
  "a",
  "an",
  "per",
  "vs",
]);

const escapeRegExp = (str: string): string =>
  str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const toTitleCase = (val: string): string =>
  val
    .trim()
    .split(/\s+/)
    .map((word) => {
      if (!word) return word;
      if (/^(xs|xxs|s|m|l|xl|xxl|xxxl|2xl|3xl|4xl|5xl|uk|us|eu|gb|tb|mb|ml|mg|kg|iu)$/i.test(word)) {
        return word.toUpperCase();
      }
      if (/^\d/.test(word)) return word;
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(" ");

const cleanBaseNameSpaces = (val: string): string =>
  val
    .replace(/[\s\-–—|,/:]+$/g, "")
    .replace(/^[\s\-–—|,/:]+/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();

const normalizeUnitString = (raw: string): string =>
  raw.replace(/\s+/g, "").replace(/liters?|litres?|ltr/i, "L").replace(/grams?|gms?/i, "g").replace(/kilograms?|kgs?/i, "kg");

/**
 * Classifies an isolated qualifier segment (inside parentheses or after a delimiter like `-`, `|`, `/`)
 * into a structured attribute key & cleaned value.
 */
function classifyQualifierSegment(
  segment: string
): { key: string; value: string } | null {
  const clean = segment.trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();

  // Explicit Size / UK / US / EU pattern (e.g. "Size 40", "Size: M", "UK 9", "US 10.5", "EU 42")
  const explicitSizeMatch = clean.match(
    /^(?:size\s*[:=]?\s*)(.+)$/i
  );
  if (explicitSizeMatch && explicitSizeMatch[1].trim()) {
    const val = explicitSizeMatch[1].trim();
    return { key: "Size", value: SIZE_WORD_MAP[val.toLowerCase()] || toTitleCase(val) };
  }

  const shoeSizeMatch = clean.match(
    /^((?:uk|us|eu|waist|w)\s*\d+(?:\.\d+)?(?:\s*[a-z])?)$/i
  );
  if (shoeSizeMatch) {
    return { key: "Size", value: shoeSizeMatch[1].toUpperCase().replace(/\s+/g, " ") };
  }

  // Inch / Dimensions (e.g. "12 inch", '14"', "32x30")
  if (/^\d+(?:\.\d+)?\s*(?:inch|inches|in|")$/i.test(clean)) {
    return { key: "Size", value: clean.replace(/"/, " Inch") };
  }
  if (/^\d+\s*x\s*\d+(?:\s*(?:cm|mm|in|ft))?$/i.test(clean)) {
    return { key: "Size", value: clean };
  }

  // Known size word/code
  if (SIZE_WORD_MAP[lower]) {
    return { key: "Size", value: SIZE_WORD_MAP[lower] };
  }

  // Explicit Color prefix (e.g. "Color: Black")
  const explicitColorMatch = clean.match(/^(?:color|colour)\s*[:=]?\s*(.+)$/i);
  if (explicitColorMatch && explicitColorMatch[1].trim()) {
    return { key: "Color", value: toTitleCase(explicitColorMatch[1].trim()) };
  }

  // Known color phrase or single word
  if (COLOR_PHRASES.includes(lower) || COLOR_SINGLE_WORDS.has(lower)) {
    return { key: "Color", value: toTitleCase(clean) };
  }

  // Storage / Memory (e.g. 128GB, 256 GB, 1TB)
  if (/^\d+(?:\.\d+)?\s*(?:gb|tb|mb)$/i.test(clean)) {
    return { key: "Storage", value: clean.replace(/\s+/g, "").toUpperCase() };
  }

  // Strength / Dosage (e.g. 500mg, 100mcg, 500iu)
  if (/^\d+(?:\.\d+)?\s*(?:mg|mcg|ug|iu)$/i.test(clean)) {
    return { key: "Strength", value: clean.replace(/\s+/g, "").toLowerCase() };
  }

  // Volume (e.g. 500ml, 1.5L, 2 Liters)
  if (/^\d+(?:\.\d+)?\s*(?:ml|l|ltr|liter|liters|litre|litres|fl\s*oz|oz)$/i.test(clean)) {
    return { key: "Volume", value: normalizeUnitString(clean) };
  }

  // Weight (e.g. 250g, 500g, 1kg, 5 lb)
  if (/^\d+(?:\.\d+)?\s*(?:g|gm|gms|gram|grams|kg|kgs|kilogram|kilograms|lb|lbs)$/i.test(clean)) {
    return { key: "Weight", value: normalizeUnitString(clean) };
  }

  // Pack / Count (e.g. "Pack of 6", "12 pcs", "24 Packs")
  if (/^(?:(?:pack|box|strip|case|carton)\s+of\s+\d+|\d+\s*(?:pcs|pc|pieces|pack|packs|tabs|tablets|caps|capsules|sachets|bottles|cans))$/i.test(clean)) {
    return { key: "Pack", value: toTitleCase(clean) };
  }

  // Known modifier
  if (MODIFIER_WORDS[lower]) {
    return { key: MODIFIER_WORDS[lower].key, value: MODIFIER_WORDS[lower].label };
  }

  return null;
}

/**
 * Splits composite qualifier strings like "Small / Black", "M, Red", "Size 40 | Black"
 */
function parseCompositeQualifierText(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const parts = raw
    .split(/\s*(?:\/|\||,|&|\+|;)\s*|\s+-\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  for (const part of parts) {
    const classified = classifyQualifierSegment(part);
    if (classified) {
      if (!attrs[classified.key]) {
        attrs[classified.key] = classified.value;
      }
    } else {
      // Check if multi-word inside segment (e.g. "Small Black")
      const innerWords = part.split(/\s+/);
      let consumed = false;
      if (innerWords.length >= 2) {
        const extracted = extractTrailingQualifiers(part);
        if (Object.keys(extracted.attributes).length > 0 && !extracted.remaining) {
          Object.assign(attrs, extracted.attributes);
          consumed = true;
        }
      }
      if (!consumed && part.length <= 28) {
        const key = Object.keys(attrs).length === 0 ? "Option" : `Option ${Object.keys(attrs).length + 1}`;
        attrs[key] = toTitleCase(part);
      }
    }
  }
  return attrs;
}

/**
 * Strips known variant qualifiers greedily from the right side of a title.
 */
function extractTrailingQualifiers(input: string): {
  remaining: string;
  attributes: Record<string, string>;
  matchedQualifiers: string[];
} {
  let working = input.trim();
  const foundPairs: Array<{ key: string; value: string; matched: string }> = [];

  for (let pass = 0; pass < 4; pass++) {
    let matchedThisPass = false;
    working = cleanBaseNameSpaces(working);
    if (!working) break;

    // 1. Multi-word size/modifier phrases at the end (e.g. "Extra Large", "Thin Crust", "Natural Titanium", "Dark Blue", "UK 9", "Size 40", "Pack of 12", "12 Inch")
    const phrasePatterns: Array<{ regex: RegExp; resolve: (m: RegExpMatchArray) => { key: string; value: string } }> = [
      {
        regex: /^(.*\S)\s+(?:size\s*[:=]?\s*)(xs|xxs|s|m|l|xl|xxl|xxxl|2xl|3xl|4xl|\d+(?:\.\d+)?)$/i,
        resolve: (m) => ({
          key: "Size",
          value: SIZE_WORD_MAP[m[2].toLowerCase()] || m[2].toUpperCase(),
        }),
      },
      {
        regex: /^(.*\S)\s+((?:uk|us|eu|waist)\s*\d+(?:\.\d+)?)$/i,
        resolve: (m) => ({
          key: "Size",
          value: m[2].toUpperCase().replace(/\s+/g, " "),
        }),
      },
      {
        regex: /^(.*\S)\s+(\d+(?:\.\d+)?\s*(?:inch|inches|"))$/i,
        resolve: (m) => ({ key: "Size", value: m[2].replace(/"/, " Inch") }),
      },
      {
        regex: /^(.*\S)\s+((?:pack|box|strip|case|carton)\s+of\s+\d+|\d+\s*(?:pcs|pc|pieces|pack|packs|tabs|tablets|caps|capsules|sachets|bottles|cans))$/i,
        resolve: (m) => ({ key: "Pack", value: toTitleCase(m[2]) }),
      },
      {
        regex: /^(.*\S)\s+(\d+(?:\.\d+)?\s*(?:gb|tb|mb))$/i,
        resolve: (m) => ({ key: "Storage", value: m[2].replace(/\s+/g, "").toUpperCase() }),
      },
      {
        regex: /^(.*\S)\s+(\d+(?:\.\d+)?\s*(?:mg|mcg|ug|iu))$/i,
        resolve: (m) => ({ key: "Strength", value: m[2].replace(/\s+/g, "").toLowerCase() }),
      },
      {
        regex: /^(.*\S)\s+(\d+(?:\.\d+)?\s*(?:ml|ltr|liter|liters|litre|litres|fl\s*oz|oz|(?<![a-zA-Z])l))$/i,
        resolve: (m) => ({ key: "Volume", value: normalizeUnitString(m[2]) }),
      },
      {
        regex: /^(.*\S)\s+(\d+(?:\.\d+)?\s*(?:kg|kgs|kilogram|kilograms|gm|gms|gram|grams|lb|lbs|(?<![a-zA-Z])g))$/i,
        resolve: (m) => ({ key: "Weight", value: normalizeUnitString(m[2]) }),
      },
    ];

    for (const pat of phrasePatterns) {
      const m = working.match(pat.regex);
      if (m && m[1].trim().length >= 2) {
        const resolved = pat.resolve(m);
        foundPairs.unshift({ ...resolved, matched: m[2] || "" });
        working = m[1];
        matchedThisPass = true;
        break;
      }
    }
    if (matchedThisPass) continue;

    // 2. Multi-word colors & sizes & food modifiers
    const lowerWorking = working.toLowerCase();
    for (const phrase of [...COLOR_PHRASES, "extra small", "extra large", ...Object.keys(MODIFIER_WORDS)]) {
      if (lowerWorking.endsWith(" " + phrase)) {
        const prefix = working.slice(0, working.length - phrase.length).trim();
        if (prefix.length >= 2) {
          const classified = classifyQualifierSegment(phrase);
          if (classified) {
            foundPairs.unshift({ ...classified, matched: working.slice(prefix.length).trim() });
            working = prefix;
            matchedThisPass = true;
            break;
          }
        }
      }
    }
    if (matchedThisPass) continue;

    // 3. Single trailing token (Color, Size word, or Uppercase clothing size code XS/S/M/L/XL/XXL/XXXL)
    const lastSpaceIdx = working.lastIndexOf(" ");
    if (lastSpaceIdx > 0) {
      const prefix = working.slice(0, lastSpaceIdx).trim();
      const tail = working.slice(lastSpaceIdx + 1).trim();
      const tailLower = tail.toLowerCase();
      const prevWord = prefix.split(/\s+/).pop()?.toLowerCase() || "";

      // Guard against stripping trailing size/color after prepositions or words like "Model", "Size", "Vitamin"
      const unsafePrevWords = new Set(["model", "type", "series", "class", "grade", "vitamin", "edition", "no", "number"]);
      if (prefix.length >= 2 && !unsafePrevWords.has(prevWord) && !STOPWORD_ENDINGS.has(prevWord)) {
        const isSingleLetterCode = /^(?:s|m|l)$/i.test(tail);
        const allowSingleLetter = isSingleLetterCode ? tail === tail.toUpperCase() || /^(xs|s|m|l|xl)$/i.test(tail) : true;
        // Require uppercase for single-letter S/M/L to avoid "Product m" unless already caught by Size S / Parentheses / Delimiter
        const isSafeSize =
          SIZE_WORD_MAP[tailLower] &&
          (!isSingleLetterCode || tail === tail.toUpperCase());

        if (isSafeSize || (allowSingleLetter && COLOR_SINGLE_WORDS.has(tailLower))) {
          const classified = classifyQualifierSegment(tail);
          if (classified) {
            foundPairs.unshift({ ...classified, matched: tail });
            working = prefix;
            matchedThisPass = true;
          }
        }
      }
    }

    if (!matchedThisPass) break;
  }

  const attributes: Record<string, string> = {};
  for (const p of foundPairs) {
    if (!attributes[p.key]) {
      attributes[p.key] = p.value;
    }
  }

  return {
    remaining: cleanBaseNameSpaces(working),
    attributes,
    matchedQualifiers: foundPairs.map((p) => p.matched),
  };
}

/**
 * Extracts structured variant attributes and normalized base product name from a row.
 */
export const extractVariantQualifiers = (row: NormalizedProduct): ExtractedVariantQualifiers => {
  const result = extractQualifiersFromTitle(
    (row.canonical.name || row.canonical.original_name || "").trim(),
    row.canonical.attributes,
    row.canonical.variation_name
  );

  // If single-row AI title normalization already stripped the qualifier from canonical.name
  // (e.g. original_name="Classic T-Shirt Small" -> name="Classic T-Shirt"), recover attributes from original_name.
  if (
    Object.keys(result.attributes).length === 0 &&
    row.canonical.original_name &&
    row.canonical.original_name.trim() !== (row.canonical.name || "").trim()
  ) {
    const origResult = extractQualifiersFromTitle(
      row.canonical.original_name.trim(),
      row.canonical.attributes,
      row.canonical.variation_name
    );
    if (Object.keys(origResult.attributes).length > 0) {
      return origResult;
    }
  }

  return result;
};

function extractQualifiersFromTitle(
  original: string,
  rowAttributes?: Record<string, string>,
  rowVariationName?: string | null
): ExtractedVariantQualifiers {
  const explicitAttrs: Record<string, string> = { ...(rowAttributes || {}) };

  let working = original;
  const extractedAttrs: Record<string, string> = {};
  const matchedQualifiers: string[] = [];

  // Step 1: Parenthesized or bracketed suffixes at the end, e.g. "Classic T-Shirt (S / Black)" or "Burger [Large]"
  for (let i = 0; i < 2; i++) {
    const parenMatch = working.match(/^(.+?)\s*(?:\(([^()]{1,45})\)|\[([^[\]]{1,45})\])\s*$/);
    if (!parenMatch) break;
    const before = parenMatch[1].trim();
    const inner = (parenMatch[2] || parenMatch[3] || "").trim();
    if (before.length >= 2 && inner.length >= 1) {
      const parsedInner = parseCompositeQualifierText(inner);
      if (Object.keys(parsedInner).length > 0) {
        Object.assign(extractedAttrs, parsedInner);
        matchedQualifiers.push(inner);
        working = before;
        continue;
      }
    }
    break;
  }

  // Step 2: Explicit delimited trailing segments (` - `, ` – `, ` — `, ` | `, `, `)
  for (let i = 0; i < 3; i++) {
    const delimMatch = working.match(/^(.+?)\s*(?:\s+[-–—|]\s+|,\s+)([^-–—|,]{1,40})$/);
    if (!delimMatch) break;
    const left = delimMatch[1].trim();
    const right = delimMatch[2].trim();
    if (left.length < 2 || !right) break;

    const parsedDelim = parseCompositeQualifierText(right);
    if (Object.keys(parsedDelim).length > 0) {
      for (const [k, v] of Object.entries(parsedDelim)) {
        if (!extractedAttrs[k]) extractedAttrs[k] = v;
      }
      matchedQualifiers.push(right);
      working = left;
    } else {
      break;
    }
  }

  // Step 3: Space-separated trailing qualifiers from the remaining title
  const trailing = extractTrailingQualifiers(working);
  if (Object.keys(trailing.attributes).length > 0 && trailing.remaining.length >= 2) {
    for (const [k, v] of Object.entries(trailing.attributes)) {
      if (!extractedAttrs[k]) extractedAttrs[k] = v;
    }
    matchedQualifiers.push(...trailing.matchedQualifiers);
    working = trailing.remaining;
  }

  // Step 4: If explicit columns (Size/Color/Attributes) exist on the row, strip redundant trailing values from `working`
  for (const [attrKey, attrVal] of Object.entries(explicitAttrs)) {
    const valStr = String(attrVal || "").trim();
    if (!valStr) continue;
    const trailRegex = new RegExp(`(?:\\s*[-–—|,/:]?\\s*)${escapeRegExp(valStr)}\\s*$`, "i");
    const stripped = working.replace(trailRegex, "").trim();
    if (stripped.length >= 2) {
      working = stripped;
    }
    extractedAttrs[attrKey] = valStr;
  }

  // Merge final attributes: explicit row attributes win over regex-extracted
  const finalAttrs: Record<string, string> = {
    ...extractedAttrs,
    ...explicitAttrs,
  };

  const baseName = cleanBaseNameSpaces(working) || original;
  const variationLabel =
    rowVariationName?.trim() ||
    (Object.keys(finalAttrs).length > 0 ? Object.values(finalAttrs).join(" / ") : null);

  return {
    baseName,
    attributes: finalAttrs,
    variationLabel,
    matchedQualifiers,
  };
}

const normalizeFamilyKey = (val: string): string =>
  val
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const makeParentSku = (baseName: string, usedSkus: Set<string>): string => {
  const slug =
    baseName
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 24) || "ITEM";
  let candidate = `VAR-${slug}`;
  let idx = 2;
  while (usedSkus.has(candidate.toLowerCase())) {
    candidate = `VAR-${slug}-${idx}`;
    idx++;
  }
  usedSkus.add(candidate.toLowerCase());
  return candidate;
};

const buildVariationSignature = (attrs: Record<string, string>, fallbackName: string): string => {
  const entries = Object.entries(attrs)
    .map(([k, v]) => `${k.toLowerCase().trim()}=${String(v).toLowerCase().trim()}`)
    .filter(([,]) => true)
    .sort();
  if (entries.length > 0) return entries.join("|");
  return `name=${fallbackName.toLowerCase().trim()}`;
};

const endsWithStopword = (prefix: string): boolean => {
  const words = prefix.trim().toLowerCase().split(/\s+/);
  const last = words[words.length - 1] || "";
  return STOPWORD_ENDINGS.has(last);
};

/**
 * Discovers delimited or prefix-based families among ungrouped rows that didn't match standard lexicons
 * (e.g., "Nike Air Max 40" / "Nike Air Max 41" / "Nike Air Max 42", or "Biryani - Chicken" / "Biryani - Beef").
 */
function discoverPrefixFamilies(
  candidates: Array<{ idx: number; product: NormalizedProduct; extracted: ExtractedVariantQualifiers }>
): Array<{
  parentName: string;
  items: Array<{
    idx: number;
    product: NormalizedProduct;
    attributes: Record<string, string>;
    variationName: string;
  }>;
}> {
  const discovered: Array<{
    parentName: string;
    items: Array<{
      idx: number;
      product: NormalizedProduct;
      attributes: Record<string, string>;
      variationName: string;
    }>;
  }> = [];

  const assignedIndices = new Set<number>();

  // Pass A: Explicit delimiter prefixes like "Biryani - Chicken", "Biryani - Mutton"
  const delimBuckets = new Map<
    string,
    Array<{ idx: number; product: NormalizedProduct; prefix: string; suffix: string }>
  >();

  for (const c of candidates) {
    const rawName = (c.product.canonical.name || "").trim();
    const delimMatch = rawName.match(/^(.{3,}?)\s+(?:[-–—|])\s+(.{1,32})$/);
    if (delimMatch) {
      const prefix = cleanBaseNameSpaces(delimMatch[1]);
      const suffix = cleanBaseNameSpaces(delimMatch[2]);
      if (prefix.length >= 3 && suffix.length >= 1 && !endsWithStopword(prefix)) {
        const catKey = (c.product.canonical.category_id || c.product.canonical.category_name || "").toLowerCase().trim();
        const key = `${normalizeFamilyKey(prefix)}::${catKey}`;
        const list = delimBuckets.get(key) || [];
        list.push({ idx: c.idx, product: c.product, prefix, suffix });
        delimBuckets.set(key, list);
      }
    }
  }

  for (const [, list] of delimBuckets.entries()) {
    const distinctSuffixes = new Set(list.map((i) => i.suffix.toLowerCase()));
    if (list.length >= 2 && distinctSuffixes.size >= 2) {
      const parentName = list[0].prefix;
      discovered.push({
        parentName,
        items: list.map((entry) => {
          assignedIndices.add(entry.idx);
          const classified = classifyQualifierSegment(entry.suffix);
          const attrs = classified ? { [classified.key]: classified.value } : { Variety: toTitleCase(entry.suffix) };
          return {
            idx: entry.idx,
            product: entry.product,
            attributes: attrs,
            variationName: Object.values(attrs).join(" / "),
          };
        }),
      });
    }
  }

  // Pass B: Multi-word / numeric trailing prefix buckets on remaining unassigned rows
  const remaining = candidates.filter((c) => !assignedIndices.has(c.idx));
  const prefixBuckets = new Map<
    string,
    Array<{ idx: number; product: NormalizedProduct; prefix: string; suffix: string }>
  >();

  for (const c of remaining) {
    const rawName = cleanBaseNameSpaces(c.extracted.baseName || c.product.canonical.name || "");
    const words = rawName.split(/\s+/);
    if (words.length < 2) continue;

    // Try stripping 1 trailing token if prefix has >= 1 word (preferring >= 2 words, OR numeric size suffix like "AirMax 40" / "Shoes 41")
    const tail = words[words.length - 1];
    const prefix = words.slice(0, -1).join(" ");
    const isNumericSuffix = /^\d+(?:\.\d+)?$/.test(tail);

    // Require either >= 2 prefix words OR numeric/short variant suffix with meaningful >=4-char prefix
    if (prefix.length < 4 || endsWithStopword(prefix)) continue;
    if (words.length === 2 && !isNumericSuffix && tail.length > 10) continue;
    // Never treat standalone years/model numbers without numeric progression unless paired (checked below)
    if (prefix.split(/\s+/).length < 2 && !isNumericSuffix) continue;

    const catKey = (c.product.canonical.category_id || c.product.canonical.category_name || "").toLowerCase().trim();
    const key = `${normalizeFamilyKey(prefix)}::${catKey}`;
    const list = prefixBuckets.get(key) || [];
    list.push({ idx: c.idx, product: c.product, prefix, suffix: tail });
    prefixBuckets.set(key, list);
  }

  for (const [, list] of prefixBuckets.entries()) {
    const distinctSuffixes = new Set(list.map((i) => i.suffix.toLowerCase()));
    if (list.length < 2 || distinctSuffixes.size < 2) continue;

    // Extra sanity for numeric tails: avoid grouping unrelated numbered products like "Model 1" and "Version 2" (already same prefix),
    // but guard against numbers > 2000 (years like 2024 vs 2025) when there are only words+year
    const allNumeric = list.every((i) => /^\d+(?:\.\d+)?$/.test(i.suffix));
    if (allNumeric) {
      const nums = list.map((i) => parseFloat(i.suffix));
      const looksLikeYears = nums.every((n) => n >= 1990 && n <= 2035);
      if (looksLikeYears) continue;
    }

    const parentName = list[0].prefix;
    discovered.push({
      parentName,
      items: list.map((entry) => {
        assignedIndices.add(entry.idx);
        const attrKey = allNumeric ? "Size" : "Variety";
        const attrVal = allNumeric ? entry.suffix : toTitleCase(entry.suffix);
        return {
          idx: entry.idx,
          product: entry.product,
          attributes: { [attrKey]: attrVal },
          variationName: attrVal,
        };
      }),
    });
  }

  return discovered;
}

/**
 * Validates and applies pre-computed cluster assignments (either deterministic or AI-suggested)
 * onto the flat NormalizedProduct list, inserting synthesized Variable Parents cleanly before their children.
 */
function applyClustersToProducts(
  products: NormalizedProduct[],
  clusters: Array<{
    parentName: string;
    members: Array<{
      productIndex: number;
      attributes: Record<string, string>;
      variationName: string;
    }>;
  }>,
  aiTagSource: "ai" | "heuristic"
): { products: NormalizedProduct[]; groupsCreated: number; groupedVariantRows: number } {
  if (clusters.length === 0) {
    return { products, groupsCreated: 0, groupedVariantRows: 0 };
  }

  const usedSkus = new Set<string>();
  for (const p of products) {
    if (p.canonical.internal_sku?.trim()) {
      usedSkus.add(p.canonical.internal_sku.trim().toLowerCase());
    }
  }

  const memberClusterByIndex = new Map<
    number,
    {
      groupId: string;
      parentRow: NormalizedProduct;
      parentSku: string;
      parentName: string;
      attributes: Record<string, string>;
      variationName: string;
      isFirstMember: boolean;
    }
  >();

  let groupsCreated = 0;
  let groupedVariantRows = 0;

  for (const cluster of clusters) {
    // Validate distinct members & distinct variation signatures
    const uniqueMemberIndices = Array.from(new Set(cluster.members.map((m) => m.productIndex)));
    if (uniqueMemberIndices.length < 2) continue;

    // Ensure explicit category conflict never merges different categories
    const explicitCats = new Set(
      uniqueMemberIndices
        .map((idx) => (products[idx].canonical.category_id || products[idx].canonical.category_name || "").trim().toLowerCase())
        .filter(Boolean)
    );
    if (explicitCats.size > 1) continue;

    // Ensure explicit brand conflict never merges different brands
    const explicitBrands = new Set(
      uniqueMemberIndices
        .map((idx) => (products[idx].canonical.brand || "").trim().toLowerCase())
        .filter(Boolean)
    );
    if (explicitBrands.size > 1) continue;

    // Fill any blank member attributes with "Regular" / "Standard" using sibling attribute key
    const sampleSiblingAttrKey =
      cluster.members
        .flatMap((m) => Object.keys(m.attributes || {}))
        .find(Boolean) || "Variety";

    const resolvedMembers = cluster.members.map((m) => {
      const attrs = { ...(m.attributes || {}) };
      if (Object.keys(attrs).length === 0) {
        attrs[sampleSiblingAttrKey] = "Regular";
      }
      const variationName =
        (m.variationName || "").trim() ||
        Object.values(attrs).join(" / ") ||
        "Standard";
      return {
        productIndex: m.productIndex,
        attributes: attrs,
        variationName,
      };
    });

    const distinctSigs = new Set(
      resolvedMembers.map((m) =>
        buildVariationSignature(m.attributes, m.variationName)
      )
    );

    // CRITICAL: Must have >= 2 DISTINCT variation signatures so pure duplicate simple products are NOT converted into a 1-variant parent
    if (distinctSigs.size < 2) continue;

    const cleanParentName = cleanBaseNameSpaces(cluster.parentName) || products[resolvedMembers[0].productIndex].canonical.name;
    const parentSku = makeParentSku(cleanParentName, usedSkus);
    const groupId = `aigrp_${crypto.randomUUID()}`;
    const memberProds = resolvedMembers.map((m) => products[m.productIndex]);

    const minRetailPrice = memberProds.reduce((min, p) => {
      const price = Number(p.canonical.retail_price) || 0;
      if (min === 0) return price;
      return price > 0 ? Math.min(min, price) : min;
    }, Number(memberProds[0].canonical.retail_price) || 0);

    const minPurchaseCost = memberProds.reduce((min, p) => {
      const cost = Number(p.canonical.purchase_cost) || 0;
      if (min === 0) return cost;
      return cost > 0 ? Math.min(min, cost) : min;
    }, Number(memberProds[0].canonical.purchase_cost) || 0);

    const totalStockUnits = memberProds.reduce(
      (sum, p) => sum + (Number(p.canonical.stock_units) || 0),
      0
    );

    const firstWithCat = memberProds.find((p) => p.canonical.category_id) || memberProds[0];
    const firstWithBrand = memberProds.find((p) => p.canonical.brand);
    const firstWithPkg = memberProds.find((p) => p.canonical.package_type);
    const firstWithImg = memberProds.find((p) => p.canonical.images && p.canonical.images.length > 0);
    const firstWithTax = memberProds.find((p) => p.canonical.tax !== null && p.canonical.tax !== undefined);
    const avgConfidence =
      memberProds.reduce((s, p) => s + (p.ai_confidence ?? 0.9), 0) / memberProds.length;

    const parentRow: NormalizedProduct = {
      id: `parent_${crypto.randomUUID()}`,
      rowIndex: memberProds[0].rowIndex,
      raw: {
        ...memberProds[0].raw,
        __ai_generated_parent: "true",
        __variants_count: String(memberProds.length),
      },
      canonical: {
        name: cleanParentName,
        original_name: cleanParentName,
        internal_sku: parentSku,
        description: null,
        category_id: firstWithCat.canonical.category_id,
        category_name: firstWithCat.canonical.category_name,
        subcategory_id: firstWithCat.canonical.subcategory_id,
        subcategory_name: firstWithCat.canonical.subcategory_name,
        stock_unit: firstWithCat.canonical.stock_unit || "piece",
        package_type: firstWithPkg?.canonical.package_type || null,
        pack_size: firstWithPkg?.canonical.pack_size || null,
        strength: null,
        brand: firstWithBrand?.canonical.brand || null,
        purchase_cost: minPurchaseCost,
        retail_price: minRetailPrice,
        discount_price: null,
        stock_units: totalStockUnits,
        min_stock_alert: firstWithCat.canonical.min_stock_alert ?? 10,
        batch_number: null,
        expiry_date: null,
        barcode: null,
        status: firstWithCat.canonical.status || "active",
        images: firstWithImg?.canonical.images || [],
        metadata_json: {
          __aiGroupedParent: true,
          __aiGroupId: groupId,
          __aiGroupSource: aiTagSource,
          __aiVariantCount: memberProds.length,
        },
        product_type: "variable",
        parent_sku: null,
        parent_name: null,
        variation_name: null,
        attributes: {},
        tax: firstWithTax?.canonical.tax ?? null,
      },
      ai_normalized: true,
      ai_confidence: Math.max(0.88, Math.min(0.98, Number(avgConfidence.toFixed(2)))),
      ai_confidence_level: "high",
      ai_field_confidence: memberProds[0].ai_field_confidence,
      ai_suggestion: memberProds[0].ai_suggestion || null,
      status: "ready",
      errors: [],
      warnings: [],
      isDuplicateInFile: false,
      existingProductId: null,
      existingProductData: null,
      duplicateAction: "skip",
      selected: memberProds.some((p) => p.selected),
    };

    const sortedMembers = [...resolvedMembers].sort((a, b) => a.productIndex - b.productIndex);
    sortedMembers.forEach((m, mIdx) => {
      memberClusterByIndex.set(m.productIndex, {
        groupId,
        parentRow,
        parentSku,
        parentName: cleanParentName,
        attributes: m.attributes,
        variationName: m.variationName,
        isFirstMember: mIdx === 0,
      });
    });

    groupsCreated++;
    groupedVariantRows += sortedMembers.length;
  }

  if (groupsCreated === 0) {
    return { products, groupsCreated: 0, groupedVariantRows: 0 };
  }

  // Reconstruct ordered product list: emit each Variable Parent right before its grouped children
  const emittedGroupIds = new Set<string>();
  const childrenByGroupId = new Map<string, NormalizedProduct[]>();

  products.forEach((p, idx) => {
    const info = memberClusterByIndex.get(idx);
    if (!info) return;
    const childRow: NormalizedProduct = {
      ...p,
      ai_normalized: true,
      canonical: {
        ...p.canonical,
        product_type: "variation",
        parent_sku: info.parentSku,
        parent_name: info.parentName,
        variation_name: info.variationName,
        attributes: info.attributes,
        metadata_json: {
          ...(p.canonical.metadata_json || {}),
          __aiGroupedChild: true,
          __aiGroupId: info.groupId,
          __preGroupSnapshot: p.canonical.metadata_json?.__preGroupSnapshot || {
            name: p.canonical.name,
            product_type: p.canonical.product_type || "simple",
            parent_sku: p.canonical.parent_sku || null,
            parent_name: p.canonical.parent_name || null,
            variation_name: p.canonical.variation_name || null,
            attributes: p.canonical.attributes || {},
          },
        },
      },
      // Clear spurious "missing parent" warnings if any
      status: p.errors.length > 0 ? "error" : p.warnings.length > 0 ? "review" : "ready",
    };
    const arr = childrenByGroupId.get(info.groupId) || [];
    arr.push(childRow);
    childrenByGroupId.set(info.groupId, arr);
  });

  const arranged: NormalizedProduct[] = [];
  products.forEach((p, idx) => {
    const info = memberClusterByIndex.get(idx);
    if (!info) {
      arranged.push(p);
      return;
    }
    if (!emittedGroupIds.has(info.groupId)) {
      emittedGroupIds.add(info.groupId);
      arranged.push(info.parentRow);
      arranged.push(...(childrenByGroupId.get(info.groupId) || []));
    }
  });

  return {
    products: arranged,
    groupsCreated,
    groupedVariantRows,
  };
}

/**
 * Deterministic AI clustering pass (zero external dependencies, instant execution).
 */
export function clusterSimilarProductsDeterministic(
  products: NormalizedProduct[]
): { products: NormalizedProduct[]; groupsCreated: number; groupedVariantRows: number } {
  const indexById = new Map<string, number>();
  products.forEach((p, idx) => indexById.set(p.id, idx));

  const eligible: Array<{
    idx: number;
    product: NormalizedProduct;
    extracted: ExtractedVariantQualifiers;
  }> = [];

  for (let i = 0; i < products.length; i++) {
    const p = products[i];
    if (p.status === "error") continue;
    if (isExplicitParentType(p.canonical.product_type) || isExplicitChildType(p.canonical.product_type)) {
      continue;
    }
    if (p.canonical.parent_sku?.trim() || p.canonical.parent_name?.trim()) {
      continue;
    }

    const extracted = extractVariantQualifiers(p);
    // If row also carries an explicit `strength` field not yet in attributes, add it so "Panadol" + strength "250mg"/"500mg" groups cleanly
    if (
      p.canonical.strength &&
      p.canonical.strength.trim() &&
      !extracted.attributes["Strength"] &&
      !extracted.attributes["Dosage"]
    ) {
      const sVal = p.canonical.strength.trim();
      const sRegex = new RegExp(`(?:\\s*[-–—|]?\\s*)${escapeRegExp(sVal)}\\s*$`, "i");
      const stripped = extracted.baseName.replace(sRegex, "").trim();
      if (stripped.length >= 2) {
        extracted.baseName = stripped;
      }
      extracted.attributes["Strength"] = sVal;
      extracted.variationLabel = Object.values(extracted.attributes).join(" / ");
    }

    eligible.push({ idx: i, product: p, extracted });
  }

  if (eligible.length < 2) {
    return { products, groupsCreated: 0, groupedVariantRows: 0 };
  }

  // Stage 1: Group by extracted baseName + explicit category
  const buckets = new Map<
    string,
    Array<{ idx: number; product: NormalizedProduct; extracted: ExtractedVariantQualifiers }>
  >();

  for (const item of eligible) {
    const normBase = normalizeFamilyKey(item.extracted.baseName);
    if (!normBase) continue;
    const catKey = (item.product.canonical.category_id || item.product.canonical.category_name || "").toLowerCase().trim();
    const bucketKey = `${normBase}::${catKey}`;
    const list = buckets.get(bucketKey) || [];
    list.push(item);
    buckets.set(bucketKey, list);
  }

  const finalClusters: Array<{
    parentName: string;
    members: Array<{
      productIndex: number;
      attributes: Record<string, string>;
      variationName: string;
    }>;
  }> = [];

  const assignedIndices = new Set<number>();

  for (const [, list] of buckets.entries()) {
    if (list.length < 2) continue;

    // Must have at least 1 member with extracted attributes OR distinct variation labels
    const membersWithAttrs = list.filter((i) => Object.keys(i.extracted.attributes).length > 0);
    if (membersWithAttrs.length === 0) continue;

    // Infer dominant attribute key from members that have attributes (for any base row without suffix, e.g. "Zinger Burger" alongside "Zinger Burger Large")
    const dominantAttrKey = Object.keys(membersWithAttrs[0].extracted.attributes)[0] || "Variety";
    const resolvedMembers = list.map((item) => {
      const attrs = { ...item.extracted.attributes };
      if (Object.keys(attrs).length === 0) {
        attrs[dominantAttrKey] = "Regular";
      }
      const variationName =
        item.extracted.variationLabel ||
        Object.values(attrs).join(" / ") ||
        "Regular";
      return {
        productIndex: item.idx,
        attributes: attrs,
        variationName,
      };
    });

    const distinctSigs = new Set(
      resolvedMembers.map((m) => buildVariationSignature(m.attributes, m.variationName))
    );
    if (distinctSigs.size < 2) continue;

    // Prefer shortest/cleanest base name casing
    const parentName = list
      .map((i) => i.extracted.baseName)
      .sort((a, b) => a.length - b.length)[0];

    resolvedMembers.forEach((m) => assignedIndices.add(m.productIndex));
    finalClusters.push({ parentName, members: resolvedMembers });
  }

  // Stage 2: Cross-row common prefix / numeric / delimited discovery on remaining ungrouped rows
  const ungrouped = eligible.filter((item) => !assignedIndices.has(item.idx));
  if (ungrouped.length >= 2) {
    const discovered = discoverPrefixFamilies(ungrouped);
    for (const grp of discovered) {
      finalClusters.push({
        parentName: grp.parentName,
        members: grp.items.map((it) => ({
          productIndex: it.idx,
          attributes: it.attributes,
          variationName: it.variationName,
        })),
      });
    }
  }

  return applyClustersToProducts(products, finalClusters, "heuristic");
}

const hasHttpOrigin = (): boolean =>
  typeof window !== "undefined" &&
  typeof fetch !== "undefined" &&
  Boolean(window.location?.origin && window.location.origin.startsWith("http"));

/**
 * Full AI + Deterministic Variant Arrangement Entrypoint.
 * When running in a live browser session, asks `/api/ai/group-variants` (LLM when configured)
 * to discover subtle/semantic variant groups, validates every suggestion strictly,
 * and falls back / supplements with `clusterSimilarProductsDeterministic`.
 */
export async function arrangeSimilarProductsIntoVariants(
  products: NormalizedProduct[],
  options?: {
    businessContext?: any;
    useServerAI?: boolean;
  }
): Promise<ArrangeVariantsResult> {
  // Always run deterministic grouping first so standard patterns work at zero latency
  const deterministic = clusterSimilarProductsDeterministic(products);

  const shouldCallServer = Boolean(options?.useServerAI) && hasHttpOrigin();
  if (!shouldCallServer) {
    return {
      ...deterministic,
      usedServerAI: false,
    };
  }

  // Collect remaining ungrouped eligible simple rows to let LLM discover semantic groups
  // (e.g. local/regional naming or uncommon flavors/editions not covered by static dictionaries)
  const remainingSimple = deterministic.products.filter(
    (p) =>
      p.status !== "error" &&
      !isExplicitParentType(p.canonical.product_type) &&
      !isExplicitChildType(p.canonical.product_type) &&
      !p.canonical.parent_sku?.trim() &&
      !p.canonical.parent_name?.trim()
  );

  if (remainingSimple.length < 2 || remainingSimple.length > 150) {
    return {
      ...deterministic,
      usedServerAI: false,
    };
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4500);

    const payload = {
      businessId: options?.businessContext?.businessId || "biz_default",
      businessContext: options?.businessContext || {},
      items: remainingSimple.map((p) => ({
        id: p.id,
        rowIndex: p.rowIndex,
        name: p.canonical.name,
        category: p.canonical.category_name || "",
        brand: p.canonical.brand || "",
        sku: p.canonical.internal_sku || "",
        attributes: p.canonical.attributes || {},
      })),
    };

    const res = await fetch("/api/ai/group-variants", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!res.ok) {
      return { ...deterministic, usedServerAI: false };
    }

    const json = await res.json();
    const suggestions: AIVariantClusterSuggestion[] = Array.isArray(json?.groups) ? json.groups : [];
    if (suggestions.length === 0) {
      return { ...deterministic, usedServerAI: Boolean(json?.usedLLM) };
    }

    const indexById = new Map<string, number>();
    deterministic.products.forEach((p, idx) => indexById.set(p.id, idx));

    const validAiClusters: Array<{
      parentName: string;
      members: Array<{
        productIndex: number;
        attributes: Record<string, string>;
        variationName: string;
      }>;
    }> = [];

    const claimedIds = new Set<string>();
    for (const grp of suggestions) {
      if (!grp?.parentName || !Array.isArray(grp.members) || grp.members.length < 2) continue;
      const mappedMembers: Array<{
        productIndex: number;
        attributes: Record<string, string>;
        variationName: string;
      }> = [];

      for (const m of grp.members) {
        if (!m?.id || claimedIds.has(m.id)) continue;
        const idx = indexById.get(m.id);
        if (idx === undefined) continue;
        const row = deterministic.products[idx];
        if (
          isExplicitParentType(row.canonical.product_type) ||
          isExplicitChildType(row.canonical.product_type) ||
          row.canonical.parent_sku?.trim() ||
          row.canonical.parent_name?.trim()
        ) {
          continue;
        }
        claimedIds.add(m.id);
        mappedMembers.push({
          productIndex: idx,
          attributes: m.attributes || {},
          variationName: m.variationName || Object.values(m.attributes || {}).join(" / ") || row.canonical.name,
        });
      }

      if (mappedMembers.length >= 2) {
        validAiClusters.push({
          parentName: grp.parentName,
          members: mappedMembers,
        });
      }
    }

    if (validAiClusters.length === 0) {
      return { ...deterministic, usedServerAI: Boolean(json?.usedLLM) };
    }

    const applied = applyClustersToProducts(deterministic.products, validAiClusters, "ai");
    return {
      products: applied.products,
      groupsCreated: deterministic.groupsCreated + applied.groupsCreated,
      groupedVariantRows: deterministic.groupedVariantRows + applied.groupedVariantRows,
      usedServerAI: Boolean(json?.usedLLM),
    };
  } catch {
    return { ...deterministic, usedServerAI: false };
  }
}

/**
 * Reverses an AI-created Variable Parent group back into individual standalone simple rows,
 * preserving each row's original name, SKU, barcode, price, and stock.
 */
export function ungroupVariableParent(
  products: NormalizedProduct[],
  parentId: string
): NormalizedProduct[] {
  const parent = products.find((p) => p.id === parentId);
  if (!parent) return products;

  const groupId = parent.canonical.metadata_json?.__aiGroupId;
  const parentSkuKey = (parent.canonical.internal_sku || "").trim().toLowerCase();
  const parentNameKey = (parent.canonical.name || "").trim().toLowerCase();

  return products
    .filter((p) => p.id !== parentId)
    .map((p) => {
      const sameGroup =
        (groupId && p.canonical.metadata_json?.__aiGroupId === groupId) ||
        (parentSkuKey && (p.canonical.parent_sku || "").trim().toLowerCase() === parentSkuKey) ||
        (!parentSkuKey && parentNameKey && (p.canonical.parent_name || "").trim().toLowerCase() === parentNameKey);

      if (!sameGroup) return p;

      const snapshot = p.canonical.metadata_json?.__preGroupSnapshot;
      const nextMetadata = { ...(p.canonical.metadata_json || {}) };
      delete nextMetadata.__aiGroupedChild;
      delete nextMetadata.__aiGroupId;
      delete nextMetadata.__preGroupSnapshot;

      const restoredStatus: RowStatus =
        p.errors.length > 0 ? "error" : p.warnings.length > 0 ? "review" : "ready";

      return {
        ...p,
        canonical: {
          ...p.canonical,
          name: snapshot?.name || p.canonical.original_name || p.canonical.name,
          product_type: snapshot?.product_type || "simple",
          parent_sku: snapshot?.parent_sku ?? null,
          parent_name: snapshot?.parent_name ?? null,
          variation_name: snapshot?.variation_name ?? null,
          attributes: snapshot?.attributes || {},
          metadata_json: nextMetadata,
        },
        status: restoredStatus,
      };
    });
}

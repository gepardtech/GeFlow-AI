/**
 * GeFlow AI — Multilingual Detection, Intent Classification & Timeframe Extraction
 *
 * Supports:
 * - English
 * - Urdu (Perso-Arabic script) & Urdulish / Roman Urdu
 * - Punjabi (Gurmukhi script, Shahmukhi script, & Roman Punjabi)
 * - Hindi (Devanagari script) & Hindilish / Hinglish
 * - Farsi / Persian (Perso-Arabic script + Fingilish)
 * - Arabic (Arabic script)
 * - French, Spanish, German, Chinese, Bengali, Portuguese, Turkish, etc.
 *
 * Also supports:
 * - Explicit in-prompt language directives (e.g., "reply in punjabi", "farsi me batao")
 * - Multi-turn conversation history language continuity for short follow-ups
 */

export interface ConversationMessage {
  role: string;
  content: string;
}

export type ConversationalIntent =
  | "sales_overview"
  | "profit_margin"
  | "inventory_stock"
  | "top_products"
  | "purchases_suppliers"
  | "returns_refunds"
  | "growth_strategy"
  | "pos_workflow"
  | "receipt_tax"
  | "customer_udhar"
  | "payment_breakdown"
  | "recipe_costing"
  | "period_comparison"
  | "menu_catalog"
  | "general_question";

export type TimeframeWindow =
  | "today"
  | "yesterday"
  | "this_week"
  | "this_month"
  | "last_month"
  | "all_time";

export interface LanguageResolutionResult {
  targetLanguage: string;
  scriptStyle: "latin" | "perso_arabic" | "gurmukhi" | "devanagari" | "arabic" | "cjk" | "other";
  replyStyleInstruction: string;
  detectedFrom:
    | "explicit_prompt_request"
    | "explicit_dropdown"
    | "script"
    | "lexical"
    | "history"
    | "default";
}

const LANGUAGE_ALIASES: Record<string, string> = {
  en: "english",
  eng: "english",
  english: "english",
  ur: "urdu",
  urdu: "urdu",
  urdulish: "roman_urdu",
  roman_urdu: "roman_urdu",
  "roman urdu": "roman_urdu",
  hi: "hindi",
  hindi: "hindi",
  hindilish: "hinglish",
  hinglish: "hinglish",
  "roman hindi": "hinglish",
  pa: "punjabi",
  punjabi: "punjabi",
  panjabi: "punjabi",
  gurmukhi: "punjabi",
  shahmukhi: "punjabi",
  roman_punjabi: "roman_punjabi",
  "roman punjabi": "roman_punjabi",
  fa: "persian",
  farsi: "persian",
  persian: "persian",
  ar: "arabic",
  arabic: "arabic",
  fr: "french",
  french: "french",
  es: "spanish",
  spanish: "spanish",
  de: "german",
  german: "german",
  zh: "chinese",
  chinese: "chinese",
};

export function normalizeLanguageCode(raw?: string | null): string {
  const clean = String(raw || "")
    .trim()
    .toLowerCase();
  if (!clean) return "english";
  return LANGUAGE_ALIASES[clean] || clean;
}

const SCRIPT_GURMUKHI = /[\u0A00-\u0A7F]/;
const SCRIPT_DEVANAGARI = /[\u0900-\u097F]/;
const SCRIPT_PERSO_ARABIC = /[\u0600-\u06FF]/;
const SCRIPT_CJK = /[\u4E00-\u9FFF]/;
const SCRIPT_BENGALI = /[\u0980-\u09FF]/;
// Urdu/Shahmukhi characters rare/absent in Arabic & Farsi
const URDU_EXTENDED_CHARS = /[\u0679\u067E\u0686\u0688\u0691\u06BA\u06BE\u06C1\u06D2\u06D3]/;
// Characters shared by Persian & Urdu (پ چ ژ گ) that do not appear in standard Arabic
const PERSO_SPECIFIC_CHARS = /[\u067E\u0686\u0698\u06AF]/;
// Urdu-only retroflex/aspirated/bari-ye letters that do not appear in standard Iranian Farsi
const URDU_ONLY_CHARS = /[\u0679\u0688\u0691\u06BA\u06BE\u06D2\u06D3]/;

const SHAHMUKHI_PUNJABI_WORDS = [
  "ساڈا",
  "ساڈی",
  "ساڈے",
  "تہاڈا",
  "تہاڈی",
  "تہاڈے",
  "کنا",
  "کنی",
  "کنے",
  "دسو",
  "دسّو",
  "کی حال",
  "کیویں",
  "وچ",
  "اج دی",
  "اج دا",
  "چاہیدا",
  "چاہیدی",
  "مینوں",
  "سانوں",
  "ودھا",
  "پیا",
  "پئی",
  "ہویا",
  "ہوئی",
  "پنجابی",
];

const PERSIAN_WORDS = [
  "فروش",
  "چطور",
  "چگونه",
  "میخواهم",
  "می‌خواهم",
  "امروز",
  "دیروز",
  "فروشگاه",
  "محصول",
  "محصولات",
  "موجودی",
  "سود",
  "زیان",
  "درآمد",
  "کالا",
  "گزارش",
  "سلام",
  "لطفاً",
  "لطفا",
  "ممنون",
  "چند",
  "هست",
  "است",
  "افزایش",
  "مشتریان",
  "فاکتور",
  "این ماه",
  "هفته",
  "چقدر",
  "کدام",
  "بگویید",
  "فارسی",
  "کم است",
  "تمام شده",
];

const ARABIC_WORDS = [
  "كيف",
  "مرحبا",
  "أرباح",
  "ارباح",
  "مبيعات",
  "متجر",
  "مخزون",
  "كم",
  "شكرا",
  "شكراً",
  "فاتورة",
  "تسجيل",
  "ما هي",
  "هذا الشهر",
  "اليوم",
  "أفضل",
  "منتجات",
  "الربح",
  "المبيعات",
  "العملاء",
];

const STRONG_ROMAN_PUNJABI_MARKERS = [
  "kiddan",
  "kidan",
  "kinna",
  "kinni",
  "kini",
  "kinne",
  "kive",
  "kiven",
  "kiwen",
  "kiwe",
  "saada",
  "saadi",
  "saade",
  "tuhada",
  "tuhadi",
  "tuhade",
  "tuada",
  "tuadi",
  "dasso",
  "daso",
  "mainu",
  "sanu",
  "saanu",
  "chahida",
  "chahidi",
  "chahide",
  "vadhao",
  "wadhao",
  "vadhana",
  "wadhana",
  "ajj di",
  "ajj da",
  "aj di",
  "aj da",
  "vich",
  "wich",
  "othe",
  "ithe",
  "kujh",
  "kuj",
  "hoya",
  "hoyi",
  "hoyea",
  "bikri kinni",
  "munafa kinna",
  "sale kinni",
];

const ROMAN_PUNJABI_TOKENS = new Set([
  "sada",
  "sadi",
  "sade",
  "saada",
  "saadi",
  "saade",
  "tuhada",
  "tuhadi",
  "dasso",
  "daso",
  "kinna",
  "kinni",
  "kini",
  "kinne",
  "kiddan",
  "kidan",
  "kiven",
  "kive",
  "kiwen",
  "vich",
  "wich",
  "ajj",
  "mainu",
  "sanu",
  "saanu",
  "hoya",
  "hoyi",
  "chahida",
  "chahidi",
  "vadhao",
  "wadhao",
  "kujh",
  "othe",
  "ithe",
  "tusi",
  "tussi",
  "asi",
  "assi",
  "naal",
  "te",
  "da",
  "di",
  "de",
  "nu",
]);

const HINGLISH_MARKERS = [
  "namaste",
  "namaskar",
  "dhanyawad",
  "dhanyavad",
  "kripya",
  "kripa",
  "vyapar",
  "byapar",
  "dhandha",
  "dhanda",
  "grahak",
  "fayda",
  "fayeda",
  "faida",
  "labh",
  "laabh",
  "nuksan",
  "nuksaan",
  "badhaye",
  "badhayein",
  "badhao",
  "badhana",
  "bataiye",
  "bataye",
  "samjhao",
  "samjhaiye",
  "bata do",
  "dikha do",
  "meri bikri",
  "mera munafa",
  "mera fayda",
  "aaj ki sale",
  "aaj ka munafa",
  "aaj ka fayda",
  "is mahine ka",
  "kitna hua",
  "kitni hui",
  "kitna hai",
  "kitni hai",
  "bechna",
  "kharidna",
  "samaan",
  "jyada",
  "rupaiye",
  "rupaye",
  "madad karein",
  "madad karo",
];

const STRONG_ROMAN_URDU_MARKERS = [
  "mujhy",
  "mujhe",
  "mujy",
  "mjhy",
  "btao",
  "batao",
  "bataen",
  "batayein",
  "kesy",
  "kese",
  "kaise",
  "kaisay",
  "apni",
  "apna",
  "apne",
  "karobar",
  "karobaar",
  "bikri",
  "munafa",
  "munafah",
  "kamai",
  "bachat",
  "barhana",
  "barhao",
  "barhaoon",
  "barhaon",
  "sale barha",
  "bikri barha",
  "apni sale",
  "dukan",
  "dukaan",
  "shukriya",
  "meherbani",
  "farokht",
  "qimat",
  "ajza",
  "assalam",
  "salam alaikum",
  "humara",
  "hamara",
  "hamari",
  "humari",
];

const BROADER_ROMAN_SOUTH_ASIAN_WORDS = new Set([
  "udhar",
  "udhaar",
  "khata",
  "kya",
  "kyun",
  "kyon",
  "kab",
  "kahan",
  "kidhar",
  "konsa",
  "konsi",
  "konse",
  "karna",
  "karein",
  "karo",
  "skta",
  "sakti",
  "sakte",
  "sakta",
  "hoon",
  "hain",
  "hai",
  "mera",
  "meri",
  "mere",
  "aaj",
  "mahine",
  "mahina",
  "hafta",
  "kitna",
  "kitni",
  "kitne",
  "theek",
  "acha",
  "achi",
  "batao",
  "dikhao",
  "zyada",
  "kam",
  "aur",
  "mein",
  "hum",
  "aap",
  "yaar",
  "bhai",
]);

const FINGLISH_MARKERS = [
  "chetori",
  "foroush",
  "cheghadr",
  "emrooz",
  "emruz",
  "dirooz",
  "sood",
  "mojoodi",
  "forosh",
  "mamnoon",
  "lotfan",
  "khaste nabashid",
  "befarmaeed",
  "chand ta",
  "in mah",
  "farsi",
];

const FRENCH_MARKERS = [
  "bonjour",
  "salut",
  "merci",
  "s'il vous plaît",
  "s'il vous plait",
  "svp",
  "comment",
  "pourquoi",
  "combien",
  "quel",
  "quelle",
  "quels",
  "quelles",
  "est-ce",
  "aidez",
  "aider",
  "ventes",
  "bénéfice",
  "bénéfices",
  "magasin",
  "boutique",
  "produits",
  "chiffre d'affaires",
  "mon magasin",
  "mes ventes",
  "mon profit",
  "notre magasin",
  "augmenter",
];

const SPANISH_MARKERS = [
  "cómo",
  "como aumentar",
  "ventas",
  "ganancia",
  "beneficio",
  "tienda",
  "hola",
  "inventario",
  "cuanto",
  "cuánto",
  "ayuda",
  "por favor",
  "gracias",
];

const GERMAN_MARKERS = [
  "wie",
  "umsatz",
  "gewinn",
  "geschäft",
  "hallo",
  "wieviel",
  "bitte",
  "danke",
];

function detectExplicitLanguageRequest(text: string): string | null {
  const lower = text.toLowerCase();
  const patterns: Array<{ regex: RegExp; lang: string }> = [
    {
      regex: /\b(?:reply|respond|answer|write|speak|explain|tell me|chat|batao|dasso|samjhao)\s+(?:in|me|mein|vich)\s+(roman\s+punjabi|gurmukhi|shahmukhi|punjabi|panjabi)\b/i,
      lang: "punjabi_directive",
    },
    {
      regex: /\b(punjabi|panjabi)\s+(?:vich|wich|mein|me)\b/i,
      lang: "roman_punjabi",
    },
    {
      regex: /\b(?:reply|respond|answer|write|speak|explain|tell me|chat|batao|dasso|samjhao)\s+(?:in|me|mein|vich)\s+(urdulish|roman\s+urdu)\b/i,
      lang: "roman_urdu",
    },
    {
      regex: /\b(?:urdulish|roman\s+urdu)\s+(?:mein|me)\b/i,
      lang: "roman_urdu",
    },
    {
      regex: /\b(?:reply|respond|answer|write|speak|explain|tell me|chat|batao|bataiye|samjhao)\s+(?:in|me|mein)\s+(hindilish|hinglish|roman\s+hindi)\b/i,
      lang: "hinglish",
    },
    {
      regex: /\b(?:hindilish|hinglish)\s+(?:mein|me)\b/i,
      lang: "hinglish",
    },
    {
      regex: /\b(?:reply|respond|answer|write|speak|explain|tell me|chat|batao|samjhao)\s+(?:in|me|mein)\s+(farsi|persian)\b/i,
      lang: "persian",
    },
    {
      regex: /\b(farsi|persian)\s+(?:mein|me|be)\b/i,
      lang: "persian",
    },
    {
      regex: /\b(?:reply|respond|answer|write|speak|explain|tell me)\s+(?:in|me|mein)\s+(arabic|arabi)\b/i,
      lang: "arabic",
    },
    {
      regex: /\b(?:reply|respond|answer|write|speak|explain|tell me)\s+(?:in|me|mein)\s+(urdu)\b/i,
      lang: "urdu",
    },
    {
      regex: /\b(?:reply|respond|answer|write|speak|explain|tell me)\s+(?:in|me|mein)\s+(hindi)\b/i,
      lang: "hindi",
    },
    {
      regex: /\b(?:reply|respond|answer|write|speak|explain|tell me)\s+(?:in|me|mein)\s+(french|français|francais)\b/i,
      lang: "french",
    },
    {
      regex: /\b(?:reply|respond|answer|write|speak|explain|tell me)\s+(?:in|me|mein)\s+(spanish|español|espanol)\b/i,
      lang: "spanish",
    },
    {
      regex: /\b(?:reply|respond|answer|write|speak|explain|tell me)\s+(?:in|me|mein)\s+(german|deutsch)\b/i,
      lang: "german",
    },
    {
      regex: /\b(?:reply|respond|answer|write|speak|explain|tell me)\s+(?:in)\s+(english)\b/i,
      lang: "english",
    },
  ];

  for (const p of patterns) {
    const m = lower.match(p.regex);
    if (m) {
      if (p.lang === "punjabi_directive") {
        const token = (m[1] || "").toLowerCase();
        if (token.includes("roman")) return "roman_punjabi";
        if (token.includes("gurmukhi") || token.includes("shahmukhi")) return "punjabi";
        return SCRIPT_GURMUKHI.test(text) || SCRIPT_PERSO_ARABIC.test(text) ? "punjabi" : "roman_punjabi";
      }
      return p.lang;
    }
  }
  return null;
}

function getStyleMeta(
  targetLanguage: string,
  sourceText: string
): Pick<LanguageResolutionResult, "scriptStyle" | "replyStyleInstruction"> {
  if (targetLanguage === "punjabi") {
    const isGurmukhi = SCRIPT_GURMUKHI.test(sourceText);
    return {
      scriptStyle: isGurmukhi ? "gurmukhi" : "perso_arabic",
      replyStyleInstruction: isGurmukhi
        ? "Respond entirely in Punjabi using Gurmukhi script (ਪੰਜਾਬੀ)."
        : "Respond entirely in Punjabi (Shahmukhi script if user used Shahmukhi, or Gurmukhi if requested).",
    };
  }
  if (targetLanguage === "roman_punjabi") {
    return {
      scriptStyle: "latin",
      replyStyleInstruction:
        "Respond naturally in Roman Punjabi (Punjabi written in English/Latin letters, e.g., 'Ajj di sale...', 'Tuhada stock...').",
    };
  }
  if (targetLanguage === "roman_urdu") {
    return {
      scriptStyle: "latin",
      replyStyleInstruction:
        "Respond naturally in Roman Urdu / Urdulish (Urdu written in English/Latin letters, clear business tone).",
    };
  }
  if (targetLanguage === "hinglish") {
    return {
      scriptStyle: "latin",
      replyStyleInstruction:
        "Respond naturally in Hinglish / Hindilish (Hindi written in English/Latin letters, clear business tone).",
    };
  }
  if (targetLanguage === "urdu") {
    return {
      scriptStyle: "perso_arabic",
      replyStyleInstruction: "Respond entirely in Urdu Nastaliq/Arabic script (اردو).",
    };
  }
  if (targetLanguage === "persian") {
    return {
      scriptStyle: "perso_arabic",
      replyStyleInstruction: "Respond entirely in Persian / Farsi script (فارسی).",
    };
  }
  if (targetLanguage === "arabic") {
    return {
      scriptStyle: "arabic",
      replyStyleInstruction: "Respond entirely in clear modern Arabic (العربية).",
    };
  }
  if (targetLanguage === "hindi") {
    return {
      scriptStyle: "devanagari",
      replyStyleInstruction: "Respond entirely in Hindi Devanagari script (हिन्दी).",
    };
  }
  if (targetLanguage === "chinese" || targetLanguage === "chinese_traditional") {
    return {
      scriptStyle: "cjk",
      replyStyleInstruction: "Respond in Chinese matching user script.",
    };
  }
  return {
    scriptStyle: "latin",
    replyStyleInstruction: `Respond entirely in ${targetLanguage}.`,
  };
}

function detectLanguageIntrinsic(
  text: string
): { lang: string; detectedFrom: "script" | "lexical" } | null {
  const trimmed = (text || "").trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  // 1. Gurmukhi Punjabi script
  if (SCRIPT_GURMUKHI.test(trimmed)) {
    return { lang: "punjabi", detectedFrom: "script" };
  }
  // 2. Devanagari Hindi script
  if (SCRIPT_DEVANAGARI.test(trimmed)) {
    return { lang: "hindi", detectedFrom: "script" };
  }
  // 3. CJK / Bengali scripts
  if (SCRIPT_CJK.test(trimmed)) {
    return { lang: "chinese", detectedFrom: "script" };
  }
  if (SCRIPT_BENGALI.test(trimmed)) {
    return { lang: "bengali", detectedFrom: "script" };
  }

  // 4. Perso-Arabic script (Urdu vs Shahmukhi Punjabi vs Persian/Farsi vs Arabic)
  if (SCRIPT_PERSO_ARABIC.test(trimmed)) {
    if (SHAHMUKHI_PUNJABI_WORDS.some((w) => trimmed.includes(w))) {
      return { lang: "punjabi", detectedFrom: "script" };
    }
    const persianHits = PERSIAN_WORDS.filter((w) => trimmed.includes(w)).length;
    const hasUrduOnlyLetters = URDU_ONLY_CHARS.test(trimmed);
    const hasPersoOnlyLetters = PERSO_SPECIFIC_CHARS.test(trimmed);
    if (persianHits >= 1 && !hasUrduOnlyLetters) {
      return { lang: "persian", detectedFrom: "script" };
    }
    const arabicHits = ARABIC_WORDS.filter((w) => trimmed.includes(w)).length;
    if (arabicHits >= 1 && !URDU_EXTENDED_CHARS.test(trimmed) && !hasPersoOnlyLetters) {
      return { lang: "arabic", detectedFrom: "script" };
    }
    if (persianHits >= 2 && !trimmed.includes("ہے") && !trimmed.includes("ہیں") && !trimmed.includes("کا ")) {
      return { lang: "persian", detectedFrom: "script" };
    }
    return { lang: "urdu", detectedFrom: "script" };
  }

  // 5. Latin-script languages
  const words = lower.split(/[\s,?.!;:()'"/-]+/).filter(Boolean);

  // French
  const hasFrenchMarker = FRENCH_MARKERS.some((m) => lower.includes(m));
  const hasFrenchAccent = /[éèêëàâäôöûüç]/i.test(trimmed);
  const smallFrenchWords = new Set(["le", "la", "les", "un", "une", "des", "du", "de", "dans", "en", "pour", "avec", "est", "sont", "mon", "ma", "mes"]);
  const matchedFrenchSmall = words.filter((w) => smallFrenchWords.has(w)).length;
  if (hasFrenchMarker || (hasFrenchAccent && matchedFrenchSmall >= 1) || matchedFrenchSmall >= 3) {
    return { lang: "french", detectedFrom: "lexical" };
  }

  // Fingilish (Persian written in Latin)
  if (FINGLISH_MARKERS.some((m) => lower.includes(m))) {
    return { lang: "persian", detectedFrom: "lexical" };
  }

  // Roman Punjabi (check before Urdulish/Hinglish due to strong distinctive markers)
  const strongPunjabiHits = STRONG_ROMAN_PUNJABI_MARKERS.filter((m) => {
    if (m.includes(" ")) return lower.includes(m);
    return words.includes(m);
  }).length;
  const punjabiTokenHits = words.filter((w) => ROMAN_PUNJABI_TOKENS.has(w)).length;
  if (strongPunjabiHits >= 1 || punjabiTokenHits >= 3) {
    return { lang: "roman_punjabi", detectedFrom: "lexical" };
  }

  // Hinglish vs Urdulish
  const hinglishHits = HINGLISH_MARKERS.filter((m) => {
    if (m.includes(" ")) return lower.includes(m);
    return words.includes(m) || lower.includes(m);
  }).length;
  const urduHits = STRONG_ROMAN_URDU_MARKERS.filter((m) => {
    if (m.includes(" ")) return lower.includes(m);
    return words.includes(m) || lower.includes(m);
  }).length;
  const broaderHits = words.filter((w) => BROADER_ROMAN_SOUTH_ASIAN_WORDS.has(w)).length;

  if (hinglishHits > urduHits && (hinglishHits >= 1 || broaderHits >= 2)) {
    return { lang: "hinglish", detectedFrom: "lexical" };
  }
  if (urduHits >= 1) {
    return { lang: "roman_urdu", detectedFrom: "lexical" };
  }
  if (hinglishHits >= 1) {
    return { lang: "hinglish", detectedFrom: "lexical" };
  }
  if (broaderHits >= 2) {
    // Distinguish whether it reads more Hindilish ("mera", "meri", "kitna hai", "aur") or Urdulish
    const hindiTilt = words.some((w) => ["mera", "meri", "mere", "kitna", "kitni", "bechna", "fayda", "nuksan"].includes(w));
    return { lang: hindiTilt ? "hinglish" : "roman_urdu", detectedFrom: "lexical" };
  }

  // Spanish
  if (SPANISH_MARKERS.some((m) => lower.includes(m))) {
    return { lang: "spanish", detectedFrom: "lexical" };
  }

  // German
  if (GERMAN_MARKERS.some((m) => words.includes(m) || lower.includes(m))) {
    // Require >= 2 or unambiguous german term so English "wie" edge cases don't trip
    const germanMatches = GERMAN_MARKERS.filter((m) => words.includes(m)).length;
    if (germanMatches >= 1) {
      return { lang: "german", detectedFrom: "lexical" };
    }
  }

  return null;
}

export function detectConversationalLanguage(params: {
  text: string;
  selectedLanguage?: string;
  history?: ConversationMessage[];
}): LanguageResolutionResult {
  const text = (params.text || "").trim();
  const normalizedSelected = normalizeLanguageCode(params.selectedLanguage);

  // 1. Explicit in-prompt language request wins
  const explicitPrompt = detectExplicitLanguageRequest(text);
  if (explicitPrompt) {
    return {
      targetLanguage: explicitPrompt,
      ...getStyleMeta(explicitPrompt, text),
      detectedFrom: "explicit_prompt_request",
    };
  }

  // 2. Intrinsic script/lexical detection on the user's current message
  const intrinsic = detectLanguageIntrinsic(text);

  // 3. Explicit dropdown selection (anything other than "english" default and "auto")
  const hasExplicitDropdown =
    Boolean(params.selectedLanguage) &&
    normalizedSelected !== "auto" &&
    normalizedSelected !== "english";

  if (hasExplicitDropdown) {
    // If user chose Punjabi in dropdown and wrote in Latin script, return roman_punjabi unless script is Gurmukhi/Perso-Arabic
    let resolved = normalizedSelected;
    if (resolved === "punjabi" && !SCRIPT_GURMUKHI.test(text) && !SCRIPT_PERSO_ARABIC.test(text)) {
      if (intrinsic?.lang === "roman_punjabi" || (!intrinsic && /^[a-z0-9\s.,?!'"-]+$/i.test(text))) {
        resolved = "roman_punjabi";
      }
    }
    return {
      targetLanguage: resolved,
      ...getStyleMeta(resolved, text),
      detectedFrom: "explicit_dropdown",
    };
  }

  // 4. Use intrinsic detection on current message when available
  if (intrinsic) {
    return {
      targetLanguage: intrinsic.lang,
      ...getStyleMeta(intrinsic.lang, text),
      detectedFrom: intrinsic.detectedFrom,
    };
  }

  // 5. Short/ambiguous follow-up continuity from conversation history
  const wordsCount = text.split(/\s+/).filter(Boolean).length;
  const looksLikeShortFollowUp = wordsCount <= 6 && Array.isArray(params.history) && params.history.length > 0;
  if (looksLikeShortFollowUp && params.history) {
    for (let i = params.history.length - 1; i >= 0; i--) {
      const msg = params.history[i];
      if (msg?.role !== "user" || !msg.content || msg.content.trim() === text) continue;
      const prevExplicit = detectExplicitLanguageRequest(msg.content);
      if (prevExplicit && prevExplicit !== "english") {
        return {
          targetLanguage: prevExplicit,
          ...getStyleMeta(prevExplicit, msg.content),
          detectedFrom: "history",
        };
      }
      const prevIntrinsic = detectLanguageIntrinsic(msg.content);
      if (prevIntrinsic && prevIntrinsic.lang !== "english") {
        return {
          targetLanguage: prevIntrinsic.lang,
          ...getStyleMeta(prevIntrinsic.lang, msg.content),
          detectedFrom: "history",
        };
      }
    }
  }

  return {
    targetLanguage: "english",
    ...getStyleMeta("english", text),
    detectedFrom: "default",
  };
}

export function extractRequestedTimeframe(queryRaw: string): TimeframeWindow {
  const q = (queryRaw || "").toLowerCase();

  if (
    /\b(yesterday|kal|pichla din)\b/.test(q) ||
    q.includes("دیروز") ||
    q.includes("گزشتہ کل") ||
    q.includes("أمس")
  ) {
    return "yesterday";
  }
  if (
    /\b(today|ajj|aaj|aj di|aj da|aj ki|aj ka|today's)\b/.test(q) ||
    q.includes("امروز") ||
    q.includes("آج") ||
    q.includes("اج ") ||
    q.includes("اليوم") ||
    q.includes("ਅੱਜ") ||
    q.includes("आज")
  ) {
    return "today";
  }
  if (
    /\b(last month|pichle mahine|pichla mahina|previous month)\b/.test(q) ||
    q.includes("ماه گذشته") ||
    q.includes("پچھلے مہینے")
  ) {
    return "last_month";
  }
  if (
    /\b(this week|is hafte|is hafta|weekly|last 7 days|7 days|hafte)\b/.test(q) ||
    q.includes("این هفته") ||
    q.includes("اس ہفتے") ||
    q.includes("اس ہفتہ") ||
    q.includes("الأسبوع") ||
    q.includes("ਹਫ਼ਤੇ") ||
    q.includes("सप्ताह")
  ) {
    return "this_week";
  }
  if (
    /\b(all time|overall|lifetime|total ever|kul)\b/.test(q) ||
    q.includes("کل وقت") ||
    q.includes("همه")
  ) {
    return "all_time";
  }
  return "this_month";
}

export function classifyConversationalIntent(
  queryRaw: string,
  mode: "analyst" | "knowledge" = "analyst"
): ConversationalIntent {
  const q = (queryRaw || "").toLowerCase();

  // Payment tender / cash vs card vs udhar breakdown (must run before generic `vs` comparison)
  if (
    /\b(payment method|payment methods|payment breakdown|cash vs card|card vs cash|cash vs udhar|udhar vs cash|cash sales|card sales|wallet|bank transfer|tender|naqd)\b/.test(q) ||
    q.includes("پرداخت") ||
    q.includes("کیش") ||
    q.includes("نقد")
  ) {
    return "payment_breakdown";
  }

  // Comparison intent
  if (
    /\b(compare|comparison|vs|versus|growth vs|trend|muqabla|fark)\b/.test(q) ||
    q.includes("مقایسه") ||
    q.includes("موازنہ")
  ) {
    return "period_comparison";
  }

  // Returns / refunds / shrinkage / damage
  if (
    /\b(return|returns|refund|refunds|wapsi|wapas|damaged|expired return|waste|spoil|shrinkage)\b/.test(q) ||
    q.includes("واپسی") ||
    q.includes("مرجوعی") ||
    q.includes("مرتجع") ||
    q.includes("ਵਾਪਸੀ")
  ) {
    return "returns_refunds";
  }

  // Purchases / suppliers / vendors / restock cost
  if (
    /\b(purchase|purchases|supplier|suppliers|vendor|vendors|khareed|kharid|khareedari|restock cost|po |purchase order)\b/.test(q) ||
    q.includes("خریداری") ||
    q.includes("خرید") ||
    q.includes("فراهم") ||
    q.includes("تامین") ||
    q.includes("سپلائر") ||
    q.includes("ਖਰੀਦ")
  ) {
    return "purchases_suppliers";
  }

  // Customer Udhar / credit / khata
  if (/\b(udhar|udhaar|khata|credit sales|receivable|baki|baqi|dhari)\b/.test(q)) {
    return "customer_udhar";
  }

  // POS workflow / settings / permissions / variety (especially Knowledge mode)
  if (
    /\b(how does|how do|how to|pos|cashier|register|shift|drawer|permission|role|variety|varieties|variant|matrix|uom|made-on-order|live cooking|kitchen|alert|bell|ringtone|setting|settings|kaam karta|kaise karein|kiven chalta|chalta hai)\b/.test(
      q
    ) ||
    q.includes("پی او ایس") ||
    q.includes("چگونه کار") ||
    q.includes("کاؤنٹر")
  ) {
    if (
      /\b(tax|gst|vat|receipt|invoice|bill|discount|فاتورة|ضريبة|مالیات|ٹیکس)\b/.test(q) &&
      !/\b(live cooking|made-on-order|kitchen)\b/.test(q)
    ) {
      return "receipt_tax";
    }
    return "pos_workflow";
  }

  if (/\b(tax|gst|vat|receipt|invoice|discount calculation|tax rate)\b/.test(q) || q.includes("مالیات")) {
    return "receipt_tax";
  }

  // Growth strategy / increase sales / recommendations
  if (
    /\b(increase|grow|growth|boost|improve|recommend|strategy|strategies|tips|barhana|barhao|barhaon|badhaye|badhao|vadhao|wadhao|vadhana|wadhana)\b/.test(
      q
    ) ||
    q.includes("بڑھا") ||
    q.includes("ودھا") ||
    q.includes("افزایش") ||
    q.includes("زيادة") ||
    q.includes("बढ़ा") ||
    q.includes("ਵਧਾ")
  ) {
    return "growth_strategy";
  }

  // Top / best / slow selling products
  if (
    /\b(top selling|best selling|bestseller|most sold|slow moving|slowest|worst selling|sab se zyada|ziada bik|jyada bik|sab ton wadh|zyada bikan)\b/.test(
      q
    ) ||
    q.includes("پرفروش") ||
    q.includes("زیادہ بک") ||
    q.includes("الأكثر مبيعا")
  ) {
    return "top_products";
  }

  // Inventory / stock / low stock / out of stock / expiry
  if (
    /\b(stock|inventory|low stock|out of stock|shortage|reorder|expiry|expired|maal|samaan|khatam|thoda|thora|mojoodi|makhzon)\b/.test(
      q
    ) ||
    q.includes("اسٹاک") ||
    q.includes("انوینٹری") ||
    q.includes("موجودی") ||
    q.includes("کالا") ||
    q.includes("مخزون") ||
    q.includes("स्टॉक") ||
    q.includes("ਸਟਾਕ")
  ) {
    return "inventory_stock";
  }

  // Recipe / ingredient costing
  if (
    /\b(recipe|ingredient|ajza|qimat|food cost|cappuccino|latte|biryani|steak|zinger|combo|shrinkage|cooked yield)\b/.test(
      q
    ) ||
    q.includes("ریسیپی") ||
    q.includes("اجزاء")
  ) {
    return "recipe_costing";
  }

  // Profit / net profit / gross profit / margin / earnings
  if (
    /\b(profit|net profit|gross profit|margin|earnings|income|munafa|munafah|fayda|fayeda|faida|labh|laabh|kamai|bachat|sood|nuksan)\b/.test(
      q
    ) ||
    q.includes("منافع") ||
    q.includes("سود") ||
    q.includes("درآمد") ||
    q.includes("ربح") ||
    q.includes("أرباح") ||
    q.includes("मुनाफा") ||
    q.includes("ਮੁਨਾਫਾ") ||
    q.includes("ਲਾਭ")
  ) {
    return "profit_margin";
  }

  // Sales / revenue / orders / transactions
  if (
    /\b(sale|sales|revenue|orders|order|aov|average order|bikri|farokht|foroush|forosh|ventes|ventas|umsatz)\b/.test(
      q
    ) ||
    q.includes("فروخت") ||
    q.includes("فروش") ||
    q.includes("مبيعات") ||
    q.includes("बिक्री") ||
    q.includes("ਵਿਕਰੀ") ||
    q.includes("ਸੇਲ")
  ) {
    return "sales_overview";
  }

  // Menu / catalog list when explicitly asked
  if (/\b(menu|catalog|catalogue|list items|all items|all products)\b/.test(q)) {
    return "menu_catalog";
  }

  if (mode === "knowledge") {
    return "pos_workflow";
  }

  return "general_question";
}

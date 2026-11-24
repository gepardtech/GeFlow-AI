export type PayoutMethodTypeId =
  | "bank_transfer"
  | "paypal"
  | "wise"
  | "manual_bank"
  | "jazzcash"
  | "easypaisa"
  | "sadapay"
  | "nayapay"
  | "raast_bank"
  | "upi"
  | "other";

export interface PayoutMethodFieldDef {
  key: string;
  label: string;
  placeholder: string;
  required?: boolean;
  type?: "text" | "email" | "tel";
  fullWidth?: boolean;
}

export interface CountryPayoutMethodOption {
  methodType: PayoutMethodTypeId;
  label: string;
  subtitle: string;
  defaultCurrency: string;
  iconKind: "wallet" | "bank" | "card" | "globe";
  fields: PayoutMethodFieldDef[];
}

export interface SupportedPayoutCountry {
  code: string;
  name: string;
  currency: string;
}

export const SUPPORTED_PAYOUT_COUNTRIES: SupportedPayoutCountry[] = [
  { code: "PK", name: "Pakistan", currency: "PKR" },
  { code: "IN", name: "India", currency: "INR" },
  { code: "AE", name: "United Arab Emirates", currency: "AED" },
  { code: "SA", name: "Saudi Arabia", currency: "SAR" },
  { code: "GB", name: "United Kingdom", currency: "GBP" },
  { code: "US", name: "United States", currency: "USD" },
  { code: "CA", name: "Canada", currency: "CAD" },
  { code: "AU", name: "Australia", currency: "AUD" },
  { code: "EU", name: "Eurozone (SEPA)", currency: "EUR" },
  { code: "BD", name: "Bangladesh", currency: "BDT" },
  { code: "GLOBAL", name: "Other / International", currency: "USD" },
];

const COUNTRY_NAME_ALIASES: Array<{ match: RegExp; code: string }> = [
  { match: /\b(pakistan|pk|pak|karachi|lahore|islamabad|rawalpindi|faisalabad|multan|peshawar|quetta|sialkot|gujranwala)\b/i, code: "PK" },
  { match: /\b(india|in|ind|mumbai|delhi|new delhi|bangalore|bengaluru|hyderabad|chennai|kolkata|pune|ahmedabad)\b/i, code: "IN" },
  { match: /\b(united arab emirates|uae|ae|dubai|abu dhabi|sharjah|ajman)\b/i, code: "AE" },
  { match: /\b(saudi arabia|ksa|sa|riyadh|jeddah|dammam|makkah|madinah)\b/i, code: "SA" },
  { match: /\b(united kingdom|uk|gb|britain|england|scotland|london|manchester|birmingham)\b/i, code: "GB" },
  { match: /\b(united states|usa|us|america|new york|california|texas|florida|chicago)\b/i, code: "US" },
  { match: /\b(canada|ca|toronto|vancouver|montreal|calgary|ottawa)\b/i, code: "CA" },
  { match: /\b(australia|au|sydney|melbourne|brisbane|perth)\b/i, code: "AU" },
  { match: /\b(eurozone|europe|eu|germany|de|france|fr|spain|es|italy|it|netherlands|nl|berlin|paris|madrid|rome|amsterdam)\b/i, code: "EU" },
  { match: /\b(bangladesh|bd|dhaka|chittagong)\b/i, code: "BD" },
];

const CURRENCY_TO_COUNTRY: Record<string, string> = {
  PKR: "PK",
  INR: "IN",
  AED: "AE",
  SAR: "SA",
  GBP: "GB",
  USD: "US",
  CAD: "CA",
  AUD: "AU",
  EUR: "EU",
  BDT: "BD",
};

export function normalizePayoutCountryCode(raw?: string | null): string {
  const clean = String(raw || "").trim();
  if (!clean) return "US";
  const upper = clean.toUpperCase();
  if (SUPPORTED_PAYOUT_COUNTRIES.some((c) => c.code === upper)) {
    return upper;
  }
  if (["DE", "FR", "ES", "IT", "NL", "BE", "AT", "IE", "PT"].includes(upper)) {
    return "EU";
  }
  for (const alias of COUNTRY_NAME_ALIASES) {
    if (alias.match.test(clean)) {
      return alias.code;
    }
  }
  return "GLOBAL";
}

export function detectCountryCodeFromBusiness(params: {
  country?: string | null;
  address?: string | null;
  city?: string | null;
  stateProvince?: string | null;
  currency?: string | null;
}): string {
  const combinedLocation = [
    params.country,
    params.city,
    params.stateProvince,
    params.address,
  ]
    .filter(Boolean)
    .join(", ");

  if (combinedLocation.trim()) {
    const upper = combinedLocation.trim().toUpperCase();
    if (SUPPORTED_PAYOUT_COUNTRIES.some((c) => c.code === upper)) {
      return upper;
    }
    for (const alias of COUNTRY_NAME_ALIASES) {
      if (alias.match.test(combinedLocation)) {
        return alias.code;
      }
    }
  }

  const cur = String(params.currency || "").trim().toUpperCase();
  if (cur && CURRENCY_TO_COUNTRY[cur]) {
    return CURRENCY_TO_COUNTRY[cur];
  }

  return "US";
}

export function getCountryDisplayName(code: string): string {
  const norm = normalizePayoutCountryCode(code);
  return SUPPORTED_PAYOUT_COUNTRIES.find((c) => c.code === norm)?.name || "International";
}

const WISE_OPTION = (currency = "USD"): CountryPayoutMethodOption => ({
  methodType: "wise",
  label: "Wise Transfer (International)",
  subtitle: "Low-fee cross-border payout via Wise email",
  defaultCurrency: currency,
  iconKind: "globe",
  fields: [
    {
      key: "wiseEmail",
      label: "Wise Account Email",
      placeholder: "payouts@company.com",
      required: true,
      type: "email",
      fullWidth: true,
    },
  ],
});

const PAYPAL_OPTION = (currency = "USD"): CountryPayoutMethodOption => ({
  methodType: "paypal",
  label: "PayPal Account",
  subtitle: "Direct payout to your verified PayPal email",
  defaultCurrency: currency,
  iconKind: "card",
  fields: [
    {
      key: "paypalEmail",
      label: "PayPal Email Address",
      placeholder: "payouts@company.com",
      required: true,
      type: "email",
      fullWidth: true,
    },
  ],
});

export function getPayoutMethodsForCountry(rawCountryCode?: string | null): CountryPayoutMethodOption[] {
  const code = normalizePayoutCountryCode(rawCountryCode);

  if (code === "PK") {
    return [
      {
        methodType: "jazzcash",
        label: "JazzCash Mobile Wallet",
        subtitle: "Instant local mobile wallet payout in Pakistan",
        defaultCurrency: "PKR",
        iconKind: "wallet",
        fields: [
          {
            key: "mobileNumber",
            label: "JazzCash Mobile Number",
            placeholder: "03001234567",
            required: true,
            type: "tel",
          },
          {
            key: "iban",
            label: "Wallet IBAN (Optional)",
            placeholder: "PK00JCMA...",
            required: false,
          },
        ],
      },
      {
        methodType: "easypaisa",
        label: "Easypaisa Mobile Wallet",
        subtitle: "Local mobile wallet transfer via registered 03XX number",
        defaultCurrency: "PKR",
        iconKind: "wallet",
        fields: [
          {
            key: "mobileNumber",
            label: "Easypaisa Mobile Number",
            placeholder: "03451234567",
            required: true,
            type: "tel",
          },
          {
            key: "iban",
            label: "Wallet IBAN (Optional)",
            placeholder: "PK00TMFB...",
            required: false,
          },
        ],
      },
      {
        methodType: "sadapay",
        label: "SadaPay Wallet",
        subtitle: "Fast digital wallet transfer across Pakistan",
        defaultCurrency: "PKR",
        iconKind: "wallet",
        fields: [
          {
            key: "mobileNumber",
            label: "SadaPay Mobile Number",
            placeholder: "03001234567",
            required: true,
            type: "tel",
          },
          {
            key: "iban",
            label: "SadaPay IBAN (Optional)",
            placeholder: "PK00SADA...",
            required: false,
          },
        ],
      },
      {
        methodType: "nayapay",
        label: "NayaPay Wallet",
        subtitle: "NayaPay mobile account payout in Pakistan",
        defaultCurrency: "PKR",
        iconKind: "wallet",
        fields: [
          {
            key: "mobileNumber",
            label: "NayaPay Mobile Number",
            placeholder: "03001234567",
            required: true,
            type: "tel",
          },
          {
            key: "iban",
            label: "NayaPay IBAN (Optional)",
            placeholder: "PK00NAYA...",
            required: false,
          },
        ],
      },
      {
        methodType: "raast_bank",
        label: "Raast / Pakistani Bank Account",
        subtitle: "Meezan Bank, HBL, UBL, Alfalah, MCB & all Pakistani banks",
        defaultCurrency: "PKR",
        iconKind: "bank",
        fields: [
          {
            key: "bankName",
            label: "Bank Name",
            placeholder: "Meezan Bank / HBL / UBL / Bank Alfalah",
            required: true,
          },
          {
            key: "iban",
            label: "IBAN or Account Number",
            placeholder: "PK36MEZN0002...",
            required: true,
          },
          {
            key: "raastId",
            label: "Raast ID (Optional Mobile / CNIC)",
            placeholder: "03001234567",
            required: false,
            fullWidth: true,
          },
        ],
      },
      WISE_OPTION("USD"),
    ];
  }

  if (code === "IN") {
    return [
      {
        methodType: "upi",
        label: "UPI ID (GPay / PhonePe / Paytm)",
        subtitle: "Instant local INR settlement via UPI VPA",
        defaultCurrency: "INR",
        iconKind: "wallet",
        fields: [
          {
            key: "upiId",
            label: "UPI ID / VPA",
            placeholder: "merchant@okicici",
            required: true,
          },
          {
            key: "mobileNumber",
            label: "Linked Mobile Number (Optional)",
            placeholder: "+91 9876543210",
            required: false,
            type: "tel",
          },
        ],
      },
      {
        methodType: "bank_transfer",
        label: "Indian Bank Transfer (IMPS / NEFT)",
        subtitle: "Local bank payout using Account Number & IFSC Code",
        defaultCurrency: "INR",
        iconKind: "bank",
        fields: [
          {
            key: "bankName",
            label: "Bank Name",
            placeholder: "HDFC / ICICI / SBI",
            required: true,
          },
          {
            key: "accountNumber",
            label: "Account Number",
            placeholder: "Stored masked",
            required: true,
          },
          {
            key: "ifscCode",
            label: "IFSC Code",
            placeholder: "HDFC0001234",
            required: true,
            fullWidth: true,
          },
        ],
      },
      WISE_OPTION("USD"),
      PAYPAL_OPTION("USD"),
    ];
  }

  if (code === "AE" || code === "SA" || code === "EU") {
    const cur = code === "AE" ? "AED" : code === "SA" ? "SAR" : "EUR";
    const bankLabel =
      code === "AE"
        ? "UAE Local Bank Transfer (IBAN)"
        : code === "SA"
        ? "Saudi Bank Transfer (SARIE / IBAN)"
        : "SEPA Bank Transfer (IBAN / BIC)";
    return [
      {
        methodType: "bank_transfer",
        label: bankLabel,
        subtitle: "Direct IBAN bank transfer",
        defaultCurrency: cur,
        iconKind: "bank",
        fields: [
          {
            key: "bankName",
            label: "Bank Name",
            placeholder: code === "AE" ? "Emirates NBD / ADCB" : code === "SA" ? "Al Rajhi / SNB" : "Deutsche Bank / BNP",
            required: true,
          },
          {
            key: "iban",
            label: "IBAN",
            placeholder: code === "AE" ? "AE07..." : code === "SA" ? "SA03..." : "DE89...",
            required: true,
          },
          {
            key: "routingCode",
            label: "SWIFT / BIC Code (Optional)",
            placeholder: "BIC / SWIFT",
            required: false,
            fullWidth: true,
          },
        ],
      },
      WISE_OPTION(cur),
      PAYPAL_OPTION("USD"),
    ];
  }

  if (code === "GB") {
    return [
      {
        methodType: "bank_transfer",
        label: "UK Faster Payments",
        subtitle: "UK bank settlement via Account Number & Sort Code",
        defaultCurrency: "GBP",
        iconKind: "bank",
        fields: [
          {
            key: "bankName",
            label: "UK Bank Name",
            placeholder: "Barclays / Monzo / Wise UK",
            required: true,
          },
          {
            key: "accountNumber",
            label: "Account Number",
            placeholder: "8-digit account number",
            required: true,
          },
          {
            key: "routingCode",
            label: "Sort Code",
            placeholder: "04-00-04",
            required: true,
            fullWidth: true,
          },
        ],
      },
      WISE_OPTION("GBP"),
      PAYPAL_OPTION("GBP"),
    ];
  }

  return [
    {
      methodType: "bank_transfer",
      label: code === "US" ? "Bank Transfer (ACH / Wire)" : "Bank Transfer / Wire",
      subtitle: "Direct bank settlement to your business account",
      defaultCurrency: SUPPORTED_PAYOUT_COUNTRIES.find((c) => c.code === code)?.currency || "USD",
      iconKind: "bank",
      fields: [
        {
          key: "bankName",
          label: "Bank Name",
          placeholder: code === "US" ? "Chase / Mercury" : "Bank name",
          required: true,
        },
        {
          key: "accountNumber",
          label: "Account / IBAN",
          placeholder: "Stored masked",
          required: true,
        },
        {
          key: "routingCode",
          label: code === "US" ? "ACH Routing / SWIFT Code" : "SWIFT / Routing / Transit Code",
          placeholder: "Optional routing or BIC",
          required: false,
          fullWidth: true,
        },
      ],
    },
    PAYPAL_OPTION("USD"),
    WISE_OPTION("USD"),
    {
      methodType: "manual_bank",
      label: "Local Manual Bank",
      subtitle: "Fallback local bank settlement handled by admin finance",
      defaultCurrency: SUPPORTED_PAYOUT_COUNTRIES.find((c) => c.code === code)?.currency || "USD",
      iconKind: "bank",
      fields: [
        {
          key: "bankName",
          label: "Bank Name",
          placeholder: "Local bank name",
          required: true,
        },
        {
          key: "accountNumber",
          label: "Account / IBAN",
          placeholder: "Stored masked",
          required: true,
        },
        {
          key: "routingCode",
          label: "Branch / SWIFT Code",
          placeholder: "Optional branch or SWIFT code",
          required: false,
          fullWidth: true,
        },
      ],
    },
  ];
}

export function getPayoutMethodDisplayLabel(methodType: string): string {
  const labels: Record<string, string> = {
    jazzcash: "JazzCash Mobile Wallet",
    easypaisa: "Easypaisa Mobile Wallet",
    sadapay: "SadaPay Wallet",
    nayapay: "NayaPay Wallet",
    raast_bank: "Raast / Pakistani Bank",
    upi: "UPI ID",
    bank_transfer: "Bank Transfer / Wire",
    paypal: "PayPal Account",
    wise: "Wise Transfer",
    manual_bank: "Local Manual Bank",
  };
  return labels[methodType] || methodType.replace(/_/g, " ");
}

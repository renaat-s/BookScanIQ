// Which currency an amount is in. The one set of rules for the exports, AgentAssist, every total and the app itself.

export const CURRENCY_CODES = ("GBP|USD|EUR|AUD|CAD|NZD|ZAR|JPY|CHF|SEK|NOK|DKK|INR|CNY|PLN|SGD|HKD|AED|SAR|ILS|TRY|BRL|MXN|CZK|HUF|RON|BGN|KES|NGN|GHS|EGP|MAD|THB|MYR|IDR|PHP|KRW|TWD|VND|" +
  "PKR|BDT|LKR|ISK|CLP|COP|ARS|PEN|QAR|KWD|BHD|OMR|JOD|UAH|KZT|GEL|PYG|CRC|LAK|MNT|RUB|AZN|AMD|KHR").split("|");
const CODE = new RegExp(`(?<![A-Za-z])(${CURRENCY_CODES.join("|")})(?![A-Za-z])`, "i");
const DOLLAR_PREFIXES: Record<string, string> = {
  US: "USD", AU: "AUD", A: "AUD", CA: "CAD", C: "CAD", NZ: "NZD", HK: "HKD", S: "SGD", R: "BRL", NT: "TWD", MX: "MXN",
};
const DOLLARS = ["USD", "AUD", "CAD", "NZD", "SGD", "HKD"];
/** Signs that belong to one currency. "kr" and "Rs" are left out: several countries use them. A bare "¥" is taken as yen, and AgentAssist asks about it. */
const SIGNS: [string, string][] = [
  ["£", "GBP"], ["€", "EUR"], ["₹", "INR"], ["¥", "JPY"], ["円", "JPY"], ["₩", "KRW"], ["원", "KRW"], ["₺", "TRY"], ["₫", "VND"], ["₪", "ILS"], ["₦", "NGN"], ["฿", "THB"], ["₱", "PHP"], ["₵", "GHS"],
  ["₴", "UAH"], ["₸", "KZT"], ["₾", "GEL"], ["₲", "PYG"], ["₡", "CRC"], ["₭", "LAK"], ["₮", "MNT"], ["৳", "BDT"], ["₽", "RUB"], ["₼", "AZN"], ["֏", "AMD"], ["៛", "KHR"], ["zł", "PLN"], ["Kč", "CZK"],
];

/** The currency an amount states, or null when it states none. A bare "$" follows the user's own dollar. */
export function statedCurrency(raw: unknown, defaultCurrency = "GBP"): string | null {
  // Also turns the wide signs of Asian keyboards into the usual ones.
  const s = String(raw ?? "").normalize("NFKC");
  const code = s.match(CODE);
  if (code) return code[1].toUpperCase();
  const prefixed = s.match(/([A-Za-z]+)\s?\$/);
  if (prefixed) return DOLLAR_PREFIXES[prefixed[1].toUpperCase()] ?? null;
  for (const [sign, currency] of SIGNS) if (s.includes(sign)) return currency;
  if (/(^|\s)R\s?\d/.test(s)) return "ZAR";
  if (s.includes("$")) return DOLLARS.includes(defaultCurrency) ? defaultCurrency : "USD";
  return null;
}

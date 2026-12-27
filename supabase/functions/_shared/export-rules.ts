// Plain rules for what may be posted to Xero / QuickBooks. No network, no database, no AI.

export type EntryType = "income" | "expense";

const CODES =
  "GBP|USD|EUR|AUD|CAD|NZD|ZAR|JPY|CHF|SEK|NOK|DKK|INR|CNY|PLN|SGD|HKD|AED|SAR|ILS|TRY|BRL|MXN|CZK|HUF|RON|BGN|KES|NGN|GHS|EGP|MAD|THB|MYR|IDR|PHP|KRW|TWD|VND|PKR|BDT|LKR|ISK|CLP|COP|ARS|PEN|QAR|KWD|BHD|OMR|JOD";
const DOLLAR_PREFIXES: Record<string, string> = {
  US: "USD", AU: "AUD", A: "AUD", CA: "CAD", C: "CAD", NZ: "NZD", HK: "HKD", S: "SGD", R: "BRL", NT: "TWD", MX: "MXN",
};
const DOLLARS = ["USD", "AUD", "CAD", "NZD", "SGD", "HKD"];

/** The currency a document states, or null when it states none. A bare "$" follows the user's own dollar. */
export function statedCurrency(raw: unknown, defaultCurrency = "GBP"): string | null {
  const s = String(raw ?? "");
  const iso = s.match(new RegExp(`(?<![A-Za-z])(${CODES})(?![A-Za-z])`, "i"));
  if (iso) return iso[1].toUpperCase();
  const prefixed = s.match(/([A-Za-z]+)\s?\$/);
  if (prefixed) return DOLLAR_PREFIXES[prefixed[1].toUpperCase()] ?? null;
  if (s.includes("£")) return "GBP";
  if (s.includes("€")) return "EUR";
  if (s.includes("₹")) return "INR";
  if (s.includes("¥")) return "JPY";
  if (/(^|\s)R\s?\d/.test(s)) return "ZAR";
  if (s.includes("$")) return DOLLARS.includes(defaultCurrency) ? defaultCurrency : "USD";
  return null;
}

/** Reads "1,234.56" and "1.234,56" alike. Null when the figure is missing, zero, negative or could mean two amounts. */
export function parseMoney(raw: unknown): number | null {
  const s = String(raw ?? "").trim();
  if (/[-−(]\s*[^\d\s]{0,4}\s*\d/.test(s) || /\d\s*-\s*$/.test(s)) return null;
  const groups = s.match(/\d(?:[\d.,'’\u00a0\u202f ]*\d)?/g) ?? [];
  if (groups.length !== 1) return null;
  const g = groups[0].replace(/['’\u00a0\u202f ]/g, (c) => (c === " " || c === "\u00a0" || c === "\u202f" ? "_" : "'"));
  // Spaces and apostrophes may only separate thousands.
  if (/[_']/.test(g) && !/^\d{1,3}([_']\d{3})+([.,]\d{1,2})?$/.test(g)) return null;
  const n = g.replace(/[_']/g, "");
  let plain: string | null = null;
  if (/^\d+$/.test(n)) plain = n;
  else if (/^\d+[.,]\d{1,2}$/.test(n)) plain = n.replace(",", ".");
  else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(n)) plain = n.replace(/,/g, "");
  else if (/^\d{1,3}(\.\d{3})+,\d{1,2}$/.test(n) || /^\d{1,3}(\.\d{3}){2,}$/.test(n)) plain = n.replace(/\./g, "").replace(",", ".");
  const value = plain === null ? NaN : Number(plain);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** The size of an amount typed in the user's sheet, "12,50" included. 0 when it holds no figure. */
export function sheetAmount(raw: unknown): number {
  const s = String(raw ?? "");
  return parseMoney(s.replace(/[-−()]/g, "")) ?? Math.abs(parseFloat(s.replace(/[^0-9.-]/g, "")) || 0);
}

/** A tab's cells as Google expects them in an address, whatever the tab is called. */
export const sheetRange = (title: string, cells: string): string => encodeURIComponent(`'${title.replace(/'/g, "''")}'!${cells}`);

export const entryType = (raw: unknown): EntryType | null => {
  const s = String(raw ?? "").toLowerCase();
  return s.includes("income") ? "income" : s.includes("expense") ? "expense" : null;
};

export const firstWord = (vendor: unknown): string => {
  const v = String(vendor ?? "").toLowerCase().trim();
  return (v.match(/[\p{L}\p{N}]+/u) ?? [""])[0];
};

const usableNumber = (number: unknown): string => {
  const n = String(number ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return n.length > 2 && /\d/.test(n) ? n : "";
};

export interface Doc {
  fileId: string;
  vendor: string | null;
  number: string | null;
  amount: number | null;
  type: EntryType | null;
  /** Money returned for an earlier purchase or sale. */
  refund?: boolean;
}

/** Same invoice, whichever way the money was read as going. Empty when there is no usable invoice number. */
export function pairKey(d: Doc): string {
  const n = usableNumber(d.number);
  return n && d.amount !== null ? [n, firstWord(d.vendor), d.amount.toFixed(2)].join("|") : "";
}

/** Identifies one document however often it is scanned or filed. */
export const docKey = (d: Doc): string => {
  const pair = pairKey(d);
  return pair ? `${pair}|${d.refund ? "refund" : d.type === "income" ? "in" : "out"}` : `file:${d.fileId}`;
};

/** The reference written into Xero / QuickBooks. Must stay the same for a document forever. */
export function exportRef(number: string | null, fileId: string): string {
  const n = String(number ?? "").replace(/["\\]/g, "").trim();
  return usableNumber(n) ? n : `BSQ-${fileId.slice(-12)}`;
}

/** Every reference this document may already carry there, including ones older workflows wrote. */
export const possibleRefs = (number: string | null, fileId: string, ledgerId?: string | null): string[] => [
  ...new Set([exportRef(number, fileId), `BSQ-${fileId.slice(-12)}`, ...(ledgerId ? [`BSQ-${ledgerId}`, ledgerId] : [])]),
];

export interface ExistingEntry {
  id?: string | null;
  total?: number | string | null;
  vendor?: string | null;
}

/** Is one of the entries found under our reference really this document? */
export function matchExisting(d: Doc, found: ExistingEntry[]): ExistingEntry | null {
  return (
    found.find(
      (f) =>
        f.id &&
        d.amount !== null &&
        Math.abs(Number(f.total) - d.amount) < 0.005 &&
        (!f.vendor || firstWord(f.vendor) === firstWord(d.vendor)),
    ) ?? null
  );
}

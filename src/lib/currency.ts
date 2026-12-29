/**
 * Single source of truth for money formatting.
 *
 * Every entry carries the currency it was captured with on the Ledger Sheet
 * (ledger_entries.currency). Any surface that shows that entry MUST format it
 * with that same currency — never a hardcoded GBP/USD.
 */

const FALLBACK_CURRENCY = "USD";

export const normalise = (currency?: string | null): string => {
  const c = (currency || "").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(c) ? c : FALLBACK_CURRENCY;
};

export function formatMoney(
  amount: number | null | undefined,
  currency?: string | null,
  opts: { maximumFractionDigits?: number; minimumFractionDigits?: number } = {},
): string {
  const n = Number(amount);
  const value = Number.isFinite(n) ? n : 0;
  return value.toLocaleString(undefined, {
    style: "currency",
    currency: normalise(currency),
    minimumFractionDigits: opts.minimumFractionDigits ?? 2,
    maximumFractionDigits: opts.maximumFractionDigits ?? 2,
  });
}

/** Currency symbol/prefix for a code, used for chart axes. */
export function currencySymbol(currency?: string | null): string {
  const code = normalise(currency);
  const parts = new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: code,
    maximumFractionDigits: 0,
  }).formatToParts(0);
  return parts.find((p) => p.type === "currency")?.value ?? code;
}

/**
 * Most frequently used currency across a set of entries, so aggregate totals
 * are labelled with the currency they actually represent.
 */
export function dominantCurrency(
  entries: Array<{ currency?: string | null }>,
  fallback: string = FALLBACK_CURRENCY,
): string {
  const counts = new Map<string, number>();
  for (const e of entries) {
    const c = (e.currency || "").trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(c)) continue;
    counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  let best = normalise(fallback);
  let bestCount = 0;
  for (const [c, n] of counts) {
    if (n > bestCount) {
      best = c;
      bestCount = n;
    }
  }
  return best;
}

/** Adding decimals leaves tiny remainders, which could show nothing as "-£0.00". */
const tidy = (n: number) => Math.round(n * 1000) / 1000 || 0;

export interface CurrencyTotals {
  currency: string;
  /** Null when there was none, which isn't the same as a total of zero. */
  income: number | null;
  expense: number | null;
  net: number;
}

/**
 * Income and expenses added up separately for each currency, the most used first.
 * Amounts in different currencies must never be added together.
 */
export function totalsByCurrency(entries: Array<{ type: string; amount: number; currency?: string | null }>): CurrencyTotals[] {
  const found = new Map<string, CurrencyTotals & { count: number }>();
  for (const e of entries) {
    if (e.type !== "income" && e.type !== "expense") continue;
    const currency = normalise(e.currency);
    const t = found.get(currency) ?? { currency, income: null, expense: null, net: 0, count: 0 };
    const amount = Number(e.amount) || 0;
    t[e.type] = (t[e.type] ?? 0) + amount;
    t.net += e.type === "income" ? amount : -amount;
    t.count += 1;
    found.set(currency, t);
  }
  return [...found.values()]
    .sort((a, b) => b.count - a.count || a.currency.localeCompare(b.currency))
    .map(({ currency, income, expense, net }) => ({ currency, income: income && tidy(income), expense: expense && tidy(expense), net: tidy(net) }));
}

/** Currency of an amount as printed on a document ("£6.66" -> GBP); null when it doesn't say. */
export function currencyFromText(text?: string | null): string | null {
  const s = text || "";
  const code = s.match(/\b(GBP|USD|EUR|AUD|CAD|ZAR|JPY|CHF|NZD|SEK|NOK|DKK|INR|PLN|CNY)\b/i);
  if (code) return code[1].toUpperCase();
  const symbols: Record<string, string> = { "£": "GBP", "€": "EUR", $: "USD", "¥": "JPY", "₹": "INR" };
  for (const [symbol, iso] of Object.entries(symbols)) if (s.includes(symbol)) return iso;
  return null;
}

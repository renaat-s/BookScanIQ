/**
 * Single source of truth for money formatting.
 *
 * Every entry carries the currency it was captured with on the Ledger Sheet
 * (ledger_entries.currency). Any surface that shows that entry MUST format it
 * with that same currency — never a hardcoded GBP/USD.
 */

import { CURRENCY_CODES } from "../../supabase/functions/_shared/currencies";

/** Reads the currency printed with an amount. The server uses the same rules, so they can't disagree. */
export { statedCurrency } from "../../supabase/functions/_shared/currencies";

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
    // Unless asked otherwise, as many decimals as the currency has: none for won or yen.
    ...opts,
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

// Smart axis tick: pick unit + precision based on magnitude so small values
// aren't all rounded down to "$0k".
export const makeAxisFormatter = (currency: string) => {
  const sym = currencySymbol(currency);
  return (v: number) => {
    const abs = Math.abs(v);
    if (abs === 0) return `${sym}0`;
    if (abs >= 1_000_000) return `${sym}${(v / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M`;
    if (abs >= 10_000) return `${sym}${Math.round(v / 1000)}k`;
    if (abs >= 1_000) return `${sym}${(v / 1000).toFixed(1)}k`;
    if (abs >= 100) return `${sym}${Math.round(v)}`;
    return `${sym}${v.toFixed(0)}`;
  };
};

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

/** One kind of total from each currency that has any. */
export function amountsOf(totals: CurrencyTotals[], kind: "income" | "expense" | "net"): { currency: string; value: number }[] {
  return totals.flatMap((t) => {
    const value = t[kind];
    return value === null ? [] : [{ currency: t.currency, value }];
  });
}

/** Everything added up per currency, whatever its type, the most used first. */
export function sumByCurrency(entries: Array<{ amount: number; currency?: string | null }>) {
  return amountsOf(totalsByCurrency(entries.map((e) => ({ type: "income", amount: e.amount, currency: e.currency }))), "income");
}

/** Every currency that can be chosen, the common ones first. */
const COMMON = ["GBP", "USD", "EUR", "AUD", "CAD", "NZD", "JPY", "CHF", "INR", "ZAR"];
const names = new Intl.DisplayNames(["en-GB"], { type: "currency" });
export const currencyName = (code: string): string => names.of(code) ?? code;
/** As in a sentence: "British pounds", "South Korean won". */
export const currencyWords = (code: string): string =>
  new Intl.NumberFormat("en-GB", { style: "currency", currency: code, currencyDisplay: "name" }).formatToParts(2).find((p) => p.type === "currency")?.value ?? code;
export const CURRENCIES: string[] = [
  ...COMMON,
  ...CURRENCY_CODES.filter((c) => !COMMON.includes(c)).sort((a, b) => currencyName(a).localeCompare(currencyName(b))),
];

/** What the server stored for showing an entry in another currency. */
export interface StoredRate {
  currency: string | null;
  display_from: string | null;
  display_to: string | null;
  display_rate: number | null;
  display_rate_date: string | null;
}
export interface Shown {
  amount: number;
  currency: string | null;
  /** Set when the amount was converted. */
  original?: { amount: number; currency: string; rateDate: string | null };
}

/** An amount in the chosen currency. Without a rate for it, or without a choice, it stays in its own. */
export function shownIn(amount: number, currency: string | null, to: string | null, stored?: StoredRate | null): Shown {
  const rate = Number(stored?.display_rate);
  if (!to || !currency || currency === to || stored?.display_to !== to || stored.display_from !== currency || !(rate > 0)) return { amount, currency };
  return { amount: Math.round(amount * rate * 100) / 100, currency: to, original: { amount, currency, rateDate: stored.display_rate_date } };
}

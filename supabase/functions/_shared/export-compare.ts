// Export check: compares what was sent with what stands in Xero or QuickBooks. No network, no database, no AI.
import { nameKey, sameName } from "./payment-guard.ts";

export interface SentEntry { id: string; entryId: string; vendor: string | null; amount: number | null; currency: string | null; type: string | null; number: string | null }
/** An entry as it stands in the accounts. */
export interface FoundEntry { id: string; type: "income" | "expense"; total: number; currency: string | null; number: string | null; name: string | null; date: string | null; gone: boolean }
export type CheckResult = "ok" | "missing" | "different" | "doubled";
export interface Comparison { id: string; result: CheckResult; mark: string; detail: { total?: number; currency?: string | null; others?: { number: string | null; date: string | null }[] } | null }

const same = (a: number, b: number) => Math.abs(a - b) < 0.005;
const plain = (s: string | null) => String(s ?? "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;

/** Xero's shape. Income keeps our reference in Reference, because Xero numbers sales invoices itself. */
export const fromXero = (i: Record<string, any>): FoundEntry => {
  const income = i.Type === "ACCREC";
  return {
    id: String(i.InvoiceID), type: income ? "income" : "expense", total: Number(i.Total), currency: i.CurrencyCode ?? null, number: (income ? i.Reference : i.InvoiceNumber) || null,
    name: i.Contact?.Name ?? null, date: i.DateString ? String(i.DateString).slice(0, 10) : null, gone: ["DELETED", "VOIDED"].includes(i.Status),
  };
};
/** QuickBooks' shape. Deleted entries aren't returned at all; voided ones are kept with nothing left in them. */
export const fromQuickBooks = (i: Record<string, any>, type: "income" | "expense"): FoundEntry => ({
  id: String(i.Id), type, total: Number(i.TotalAmt), currency: i.CurrencyRef?.value ?? null, number: (type === "income" ? /BookScanIQ ref (\S+)/.exec(i.PrivateNote ?? "")?.[1] : null) ?? i.DocNumber ?? null,
  name: (type === "income" ? i.CustomerRef : i.VendorRef)?.name ?? null, date: i.TxnDate ?? null, gone: Number(i.TotalAmt) === 0 && /voided/i.test(i.PrivateNote ?? ""),
});

/** Ids are only unique within bills or within invoices in QuickBooks. */
const key = (type: string | null, id: string) => `${type}|${id}`;

/** Entered twice: the same supplier, amount and number, or the same week when either has no number. */
function copyOf(mine: FoundEntry, other: FoundEntry): boolean {
  if (other.gone || other.type !== mine.type || other.id === mine.id || !same(other.total, mine.total) || (other.currency && mine.currency && other.currency !== mine.currency)) return false;
  const one = nameKey(mine.name), two = nameKey(other.name);
  if (!one || !two || !sameName(one, two)) return false;
  const a = plain(mine.number), b = plain(other.number);
  // A reference we made up from the file says nothing about the invoice's own number.
  const real = (n: string) => n && !n.startsWith("bsq");
  if (real(a) && real(b)) return a === b;
  return Boolean(mine.date && other.date && days(mine.date, other.date) <= 7);
}

/** `nearby` is everything entered around the same dates, for finding copies. */
export function compareExports(sent: SentEntry[], found: FoundEntry[], nearby: FoundEntry[]): Comparison[] {
  const there = new Map(found.map((f) => [key(f.type, f.id), f]));
  // Two documents we sent separately are two purchases, not one entered twice.
  const ours = new Set(sent.map((s) => key(s.type, s.entryId)));
  return sent.map((s): Comparison => {
    const f = there.get(key(s.type, s.entryId));
    if (!f || f.gone) return { id: s.id, result: "missing", mark: "missing", detail: null };
    const now = { total: f.total, currency: f.currency };
    if ((s.amount !== null && !same(f.total, s.amount)) || (s.currency && f.currency && s.currency !== f.currency)) {
      return { id: s.id, result: "different", mark: `different|${f.total}|${f.currency}`, detail: now };
    }
    const others = nearby.filter((o) => !ours.has(key(o.type, o.id)) && copyOf(f, o));
    if (others.length) {
      const ids = others.map((o) => o.id).sort();
      return { id: s.id, result: "doubled", mark: `doubled|${ids.slice(0, 5).join(",")}|${ids.length}`, detail: { ...now, others: others.slice(0, 5).map((o) => ({ number: o.number, date: o.date })) } };
    }
    return { id: s.id, result: "ok", mark: "ok", detail: null };
  });
}

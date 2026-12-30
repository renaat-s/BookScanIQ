// Missing receipts: which spending lacks one, which regular document is late, and which email fits. No network, no database, no AI.
import { firstWord } from "./export-rules.ts";
import { nameKey, sameName } from "./payment-guard.ts";

export interface Missing {
  entry_kind: "BankTransactions" | "Invoices" | "Purchase" | "Bill" | "Regular"; entry_id: string; vendor: string | null; vendor_key: string;
  amount: number | null; currency: string | null; entry_date: string | null; bill_sent: boolean;
}
type Row = Record<string, any>;
const DAY = 86400000;
const gap = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;
const day = (v: unknown) => /^\d{4}-\d\d-\d\d/.exec(String(v ?? ""))?.[0] ?? null;
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;

export const xeroMissing = (kind: "BankTransactions" | "Invoices", rows: Row[]): Missing[] => rows
  .filter((r) => (kind === "BankTransactions" ? r.Type === "SPEND" : r.Type === "ACCPAY") && !["DELETED", "VOIDED"].includes(r.Status) && r.HasAttachments !== true && Number(r.Total) > 0)
  .map((r) => ({
    entry_kind: kind, entry_id: String(kind === "Invoices" ? r.InvoiceID : r.BankTransactionID), vendor: r.Contact?.Name ?? null, vendor_key: nameKey(r.Contact?.Name ?? null),
    amount: Number(r.Total), currency: r.CurrencyCode ?? null, entry_date: day(r.DateString), bill_sent: false,
  }));

/** `attached` holds "purchase|12" for every entry a file is linked to. */
export const quickBooksMissing = (kind: "Purchase" | "Bill", rows: Row[], attached: Set<string>): Missing[] => rows
  .filter((r) => r.Credit !== true && Number(r.TotalAmt) > 0 && !attached.has(`${kind.toLowerCase()}|${r.Id}`))
  .map((r) => {
    const name = (kind === "Bill" ? r.VendorRef : r.EntityRef)?.name ?? null;
    return { entry_kind: kind, entry_id: String(r.Id), vendor: name, vendor_key: nameKey(name), amount: Number(r.TotalAmt), currency: r.CurrencyRef?.value ?? null, entry_date: day(r.TxnDate), bill_sent: false };
  });
export const attachedTo = (rows: Row[]): string[] => rows.flatMap((a) => (a.AttachableRef ?? []).map((r: Row) => `${String(r.EntityRef?.type ?? "").toLowerCase()}|${r.EntityRef?.value}`));

export interface SentBill { vendor: string | null; amount: number | null; currency: string | null; date: string | null }
/** A payment for which we sent a bill has its receipt there. As two separate entries, the purchase counts twice. */
export const markSentBills = (missing: Missing[], bills: SentBill[]): Missing[] => missing.map((m) => ["BankTransactions", "Purchase"].includes(m.entry_kind) && m.amount !== null && bills.some((b) =>
  b.amount !== null && same(b.amount, m.amount!) && (!b.currency || !m.currency || b.currency === m.currency) && Boolean(firstWord(b.vendor)) && firstWord(b.vendor) === firstWord(m.vendor) && (!b.date || !m.entry_date || gap(b.date, m.entry_date) <= 14))
  ? { ...m, bill_sent: true } : m);

export interface Past { vendor: string | null; date: string | null; amount: number | null; currency: string | null }
const RHYTHMS = [[25, 36], [80, 100]];
const LATE = 7, ENDED = 45;
/** Suppliers that came every month or quarter at least three times, and are now over a week late. After a while they are taken to have ended. */
export function lateSuppliers(past: Past[], today: string): Missing[] {
  const groups: { key: string; rows: (Past & { date: string })[] }[] = [];
  for (const p of past) {
    const key = nameKey(p.vendor), date = day(p.date);
    if (!key || !date || date > today || /^unknown( vendor)?$/.test(key)) continue;
    let g = groups.find((x) => sameName(x.key, key));
    if (!g) groups.push(g = { key, rows: [] });
    g.rows.push({ ...p, date });
  }
  return groups.flatMap(({ key, rows }) => {
    rows.sort((a, b) => a.date.localeCompare(b.date));
    // An invoice and its receipt a day later are one purchase.
    const times = rows.filter((r, i) => i === rows.length - 1 || gap(r.date, rows[i + 1].date) >= 5).slice(-6);
    if (times.length < 3) return [];
    const gaps = times.slice(1).map((t, i) => gap(t.date, times[i].date));
    const rhythm = RHYTHMS.find(([min, max]) => gaps.every((g) => g >= min && g <= max));
    if (!rhythm) return [];
    const last = times.at(-1)!, usual = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
    const due = new Date(Date.parse(last.date) + usual * DAY).toISOString().slice(0, 10), late = (Date.parse(today) - Date.parse(due)) / DAY;
    if (late <= LATE || late > ENDED) return [];
    const steady = times.every((t) => t.amount !== null && last.amount !== null && same(t.amount, last.amount) && t.currency === last.currency);
    return [{ entry_kind: "Regular" as const, entry_id: `${key.slice(0, 80)}|${last.date}`, vendor: last.vendor, vendor_key: key, amount: steady ? last.amount : null, currency: steady ? last.currency : null, entry_date: due, bill_sent: false }];
  });
}

/** Payment companies and words that say nothing about who was paid. */
const NOISE = new Set(["paypal", "sumup", "zettle", "izettle", "stripe", "square", "klarna", "card", "payment", "purchase", "direct", "debit", "visa", "mastercard", "contactless", "online", "shop", "store", "www", "http", "https", "the", "and", "com"]);
export const searchWord = (vendor: string | null): string | null => {
  const words = nameKey(vendor).split(" ").filter((w) => !NOISE.has(w) && !/^\d+$/.test(w));
  return words.find((w) => w.length >= 4) ?? words.find((w) => w.length >= 3) ?? null;
};
/** The ways an amount is written: 1234.50, 1,234.50, 1234,50 and 1.234,50. */
export function writtenAmounts(amount: number | null): string[] {
  if (!amount) return [];
  const [whole, cents] = amount.toFixed(2).split("."), parts = (s: string) => whole.replace(/\B(?=(\d{3})+$)/g, s);
  return [...new Set([`${whole}.${cents}`, `${parts(",")}.${cents}`, `${whole},${cents}`, `${parts(".")},${cents}`, ...(cents === "00" && amount >= 100 ? [whole, parts(",")] : [])])];
}
export function gmailQuery(m: Pick<Missing, "vendor" | "amount" | "entry_date" | "entry_kind">): string | null {
  const word = searchWord(m.vendor), regular = m.entry_kind === "Regular", terms = [...(word ? [word] : []), ...(regular ? [] : writtenAmounts(m.amount))];
  if (!terms.length || !m.entry_date) return null;
  const at = (by: number) => new Date(Date.parse(m.entry_date!) + by * DAY).toISOString().slice(0, 10).replaceAll("-", "/");
  return `after:${at(regular ? -10 : -21)} before:${at(regular ? 60 : 22)} {${terms.map((t) => `"${t}"`).join(" ")}} -in:sent -in:drafts -in:chats`;
}

export interface MailFile { part: string; name: string; type: string; size: number }
export interface Mail { id: string; from: string; subject: string; date: string; text: string; files: MailFile[] }
export interface Match { amountSeen: boolean; vendorSeen: boolean; score: number }
/** How well an email fits. Gmail also searches inside PDFs, so one with a file is kept even if neither shows in its text. */
export function matchMail(m: Pick<Missing, "vendor" | "amount">, mail: Mail): Match {
  const text = `${mail.subject}\n${mail.text}`, word = searchWord(m.vendor), top = `${mail.from} ${mail.subject}`.toLowerCase();
  const amountSeen = writtenAmounts(m.amount).some((a) => new RegExp(`(?<![\\d.,])${a.replace(/\./g, "\\.")}(?![\\d]|[.,]\\d)`).test(text));
  const vendorSeen = Boolean(word && (top.includes(word) || mail.text.toLowerCase().includes(word)));
  return { amountSeen, vendorSeen, score: (amountSeen ? 4 : 0) + (word && top.includes(word) ? 3 : vendorSeen ? 1 : 0) + (mail.files.length ? 2 : 0) };
}

const PLAIN: Record<string, string> = { pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" };
/** Files that can be a receipt. Small pictures are logos. */
export function receiptFiles(payload: Row | undefined): MailFile[] {
  const found: MailFile[] = [];
  const walk = (p: Row) => {
    const type = Object.values(PLAIN).includes(p.mimeType) ? p.mimeType : PLAIN[/\.(\w+)$/.exec(p.filename ?? "")?.[1]?.toLowerCase() ?? ""], size = Number(p.body?.size ?? 0);
    if (p.filename && type && p.body?.attachmentId && (type === "application/pdf" || size >= 15000)) found.push({ part: String(p.partId), name: p.filename, type, size });
    (p.parts ?? []).forEach(walk);
  };
  if (payload) walk(payload);
  return found;
}
/** What the file really is, whatever it is called. */
export const fileType = (b: Uint8Array): "application/pdf" | "image/jpeg" | "image/png" | null => {
  const has = (...v: number[]) => v.every((x, i) => b[i] === x);
  return has(0x25, 0x50, 0x44, 0x46) ? "application/pdf" : has(0xff, 0xd8, 0xff) ? "image/jpeg" : has(0x89, 0x50, 0x4e, 0x47) ? "image/png" : null;
};
export const safeName = (name: string, type: string) => {
  const ext = type === "application/pdf" ? "pdf" : type === "image/png" ? "png" : "jpg";
  return `${name.replace(/\.\w{1,5}$/, "").normalize("NFKD").replace(/[^\w.-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 80) || "receipt"}.${ext}`;
};

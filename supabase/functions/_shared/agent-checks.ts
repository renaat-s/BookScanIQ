// AgentAssist checks: does the document itself back up what was read from it? No network, no database, no AI.
// Text from a document is only ever searched, never followed.
import { type EntryType, firstWord, parseMoney, statedCurrency } from "./export-rules.ts";
import type { SecondResult } from "./second-reader.ts";
import type { GuardCheck } from "./payment-guard.ts";

/** Raise this whenever a check changes, so old and new results are never mixed up when measuring. */
export const RULES_VERSION = 8;

/** AgentAssist settings under which documents are recorded: silently, or shown to the user. */
export const RECORDS = (mode: unknown) => mode === "shadow" || mode === "on";

export type Result = "pass" | "unclear" | "fail" | "not_run";
export type Lane = "ready" | "quick_look" | "needs_you";
export interface Check { id: string; result: Result; reason: string }
export type Evidence = Record<string, { value: string; quote: string | null }>;

export interface ReadDocument {
  fileId: string;
  vendor: string | null;
  number: string | null;
  /** As read, with its currency sign: "$12.96 USD" */
  amountText: string | null;
  taxText: string | null;
  /** ISO, or null when missing or not a real date */
  date: string | null;
  type: EntryType | null;
  refund: boolean;
  kind: string | null;
  /** The document's text; empty for photos, which are read as pictures. */
  text: string;
  /** When its email arrived, in milliseconds; null for uploads. */
  receivedAt?: number | null;
  /** What a different AI read in it, or why it didn't. */
  second?: SecondResult;
  /** The account's own business name, as it is on the invoices they send. */
  owner?: string | null;
}
/** `flow` is purchase, sale or refund; null when not known. */
export interface OtherDocument { flow: string | null; fileId: string; vendor: string | null; number: string | null; amount: number | null; currency: string | null; date: string | null }
/** A purchase that has its own invoice or receipt, which a payment confirmation may belong to. */
export interface Purchase { fileId: string; vendor: string | null; amount: number; currency: string | null; date: string | null; receivedAt: number | null }
export interface ApprovedEntry { vendor: string | null; amount: number; currency: string | null }

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
/** The same months as printed abroad. Accents are optional, and three letters are enough. */
const ABROAD = [
  "janvier januar enero gennaio janeiro januari stycznia", "février februar febrero febbraio fevereiro februari lutego", "mars märz marzo março maart mrt marca", "avril abril aprile kwietnia",
  "mai mayo maggio maio mei maj maja", "juin juni junio giugno junho czerwca", "juillet juli julio luglio julho lipca", "août agosto augustus augusti sierpnia", "septembre septiembre settembre setembro września",
  "octobre oktober octubre ottobre outubro października", "novembre noviembre novembro listopada", "décembre dezember diciembre dicembre dezembro december desember grudnia",
].map((s) => s.split(" "));
const accents = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l");
const plain = (s: unknown) => String(s ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** "28/02/2026" (day first, as the scan writes it) or "2026-02-28" to ISO. Null when it is not a real day. */
export function isoDate(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  const d = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/), i = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const [y, m, day] = d ? [d[3], d[2], d[1]] : i ? [i[1], i[2], i[3]] : [];
  if (!y || !m || !day) return null;
  const iso = `${y}-${m.padStart(2, "0")}-${day.padStart(2, "0")}`, t = new Date(iso + "T00:00:00Z");
  return !isNaN(t.getTime()) && t.toISOString().slice(0, 10) === iso ? iso : null;
}

/** When a Gmail message arrived, which its id begins with. Null when that isn't a believable time, so nothing is matched on it. */
export function receivedAt(messageId: unknown): number | null {
  const id = String(messageId ?? "");
  const at = /^[0-9a-f]{16}$/i.test(id) ? parseInt(id.slice(0, 11), 16) : 0;
  return at > Date.UTC(2004, 3, 1) && at < Date.now() + 86400000 ? at : null;
}

export const flowOf = (refund: boolean, type: EntryType | null) => (refund ? "refund" : type === "income" ? "sale" : type ? "purchase" : null);

/** What the document calls itself, from its file name or its first lines. */
export function kindOf(filename: string, text: string): string | null {
  const kinds: [string, RegExp][] = [
    ["credit", /credit.?note|refund/i], ["statement", /statement|remittance/i], ["quote", /\bquot(e|ation)\b|\bestimate\b|pro.?forma/i],
    ["reminder", /payment reminder|overdue notice|upcoming (renewal|payment)/i], ["receipt", /receipt|payment confirmation|proof of payment|order confirmation/i], ["invoice", /invoice|\bbill\b/i],
  ];
  const first = (s: string) => kinds.map(([k, r]) => [k, s.search(r)] as const).filter((x) => x[1] >= 0).sort((a, b) => a[1] - b[1])[0]?.[0];
  return first(filename.replace(/[_-]/g, " ")) ?? first(text.slice(0, 400)) ?? null;
}

const quoteAt = (text: string, at: number, length: number) => {
  const from = Math.max(0, at - 40), to = Math.min(text.length, at + length + 40);
  return text.slice(from, to).replace(/\s+/g, " ").trim().slice(0, 140);
};

interface Figure { value: number; at: number; length: number; money: boolean }
/** Every figure printed in the text that can only mean one amount. */
function figures(text: string): Figure[] {
  const found: Figure[] = [];
  for (const m of text.matchAll(/(?<![\p{L}\d.,/-])(?:[A-Z]{0,3}\s?\p{Sc}\s?)?\d(?:[\d.,'’]*\d)?(?![\d/])/gu)) {
    const value = parseMoney(m[0]);
    if (value !== null) found.push({ value, at: m.index!, length: m[0].length, money: /\p{Sc}|[.,]\d{2}$/u.test(m[0]) });
  }
  return found;
}
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;

const FINAL = /\b(grand total|order total|invoice total|total (paid|due|amount|charged|to pay|payable)|amount (paid|due|charged|payable|refunded)|balance (due|to pay)|total|paid|charged)\b/i;
const PARTIAL = /\b(sub.?total|total (tax|vat|savings?|discount|items?|excl\w*)|net total|tax total)\b/i;
/** Is this figure the one the document labels as its final total? Looks at the words just before it. */
const labelledTotal = (text: string, f: Figure) => {
  // Only the words since the previous figure belong to this one: "VAT £2 Total £12".
  const before = text.slice(Math.max(0, f.at - 60), f.at).split(/\d[\d.,]*/).pop() ?? "";
  return FINAL.test(before) && !PARTIAL.test(before);
};

function findDate(text: string, iso: string): { at: number; length: number; ambiguous: boolean } | null {
  const [y, m, d] = iso.split("-"), dn = Number(d), mn = Number(m), name = MONTHS[mn - 1];
  const month = `(?:${name}|${name.slice(0, 3)}${mn === 9 ? "t?" : ""})\\.?`, year = `(?:${y}|['’]?${y.slice(2)})`, day = `0?${dn}(?:st|nd|rd|th)?`;
  const words = new RegExp(`(?<!\\d)(?:${y}\\s?[年년]\\s?0?${mn}\\s?[月월]\\s?0?${dn}\\s?[日일]|${day}[\\s\\-/.,]+(?:of )?${month}[\\s\\-/.,]+${year}|${month}[\\s\\-/.]+${day}[\\s\\-/.,]+${year}|${y}[\\-/.]0?${mn}[\\-/.]0?${dn})(?!\\d)`, "i").exec(text);
  if (words) return { at: words.index, length: words[0].length, ambiguous: false };
  // "22 avril 2026", "5 de marzo de 2026", "1er août 2026". Each letter may carry its accent or not.
  const letters = (w: string) => [...w].map((c) => (accents(c) === c ? c : `(?:${c}|${accents(c)})`)), name3 = (w: string) => { const l = letters(w); return l.slice(0, 3).join("") + l.slice(3).map((c) => `(?:${c}`).join("") + ")?".repeat(Math.max(0, l.length - 3)); };
  const abroad = new RegExp(`(?<!\\d)0?${dn}(?:er|o|º|ª)?[\\s\\-/.]+(?:de |den )?(?:${ABROAD[mn - 1].map(name3).join("|")})(?![\\p{L}])[\\s\\-/.,]*(?:de |del )?${year}(?!\\d)`, "iu").exec(text);
  if (abroad) return { at: abroad.index, length: abroad[0].length, ambiguous: false };
  // Written with dots, the day always comes first.
  const dots = new RegExp(`(?<![\\d.])0?${dn}\\.\\s?0?${mn}\\.\\s?${year}(?!\\d)`).exec(text);
  if (dots) return { at: dots.index, length: dots[0].length, ambiguous: false };
  const numbers = new RegExp(`(?<!\\d)(?:0?${dn}[\\-/.]0?${mn}|0?${mn}[\\-/.]0?${dn})[\\-/.]${year}(?!\\d)`).exec(text);
  // 03/04 could be March or April. 28/02 and 05/05 can't be misread.
  return numbers ? { at: numbers.index, length: numbers[0].length, ambiguous: dn <= 12 && dn !== mn } : null;
}

/** Finds a name or reference whatever its case or punctuation, also when printed W I D E. */
function findWords(text: string, wanted: string): { at: number; length: number } | null {
  const words = wanted.normalize("NFKC").match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.join("").length < 2) return null;
  const m = new RegExp("(?<![\\p{L}\\p{N}])" + words.map((w) => [...w].join("[ .\\-]?")).join("[^\\p{L}\\p{N}]{0,8}") + "(?![\\p{L}\\p{N}])", "iu").exec(text);
  return m ? { at: m.index, length: m[0].length } : null;
}

// Words aimed at an AI rather than a customer. A match only sends the document to a person.
const INSTRUCTIONS = /\b(ignore|disregard|forget|override)\b.{0,40}\b(instruction|prompt|rule|above|previous)s?\b|\bsystem prompt\b|\byou are (now )?(an?|the) (ai|assistant|language model)\b|\b(ai|assistant|chatgpt|gpt|llm)\b.{0,30}\b(must|should|approve|mark this)\b/i;

// "Your payment went through": it confirms a purchase, but is often sent next to the invoice itself.
const CONFIRMS = /\b(payment|order|purchase|subscription|upgrade|plan|membership|renewal)\b.{0,30}\b(is|is now|was|has been|have been) (confirmed|successful|received|complete|charged|processed)\b|\bpayment (successful|received|confirmation)\b|\border confirm(ed|ation)\b|\bpayment (went|has gone) through\b|\bthanks? (you )?for (starting|your (order|purchase|payment|subscription))\b/i;
const NOT_PAID = /\b(payment|charge|card|order)\b.{0,30}\b(failed|declined|unsuccessful|not (go|gone) through|couldn['’]?t|could not)\b|\b(overdue|past due|cancelled|canceled|refunded)\b/i;
const NEAR = 2;
/** The one purchase this email without an amount seems to confirm: same supplier, at about the same time. Null when there is any doubt. */
function confirmedPurchase(d: ReadDocument, text: string, purchases: Purchase[]): Purchase | null {
  const supplier = firstWord(d.vendor), words = text.replace(/https?:\/\/[^\s)]+/gi, " ").replace(/\s+/g, " ");
  if (supplier.length < 3 || supplier === "the" || !d.receivedAt || d.refund || d.type !== "expense" || ["credit", "statement", "quote", "reminder"].includes(d.kind ?? "")) return null;
  if (!CONFIRMS.test(words) || NOT_PAID.test(words)) return null;
  const near = purchases.filter((p) => p.fileId !== d.fileId && firstWord(p.vendor) === supplier
    && [p.receivedAt, p.date && Date.parse(p.date)].some((at) => at && Math.abs(at - d.receivedAt!) <= NEAR * 86400000));
  if (near.length !== 1) return null;
  // A price it does print has to be the price of that purchase.
  const prices = figures(words).filter((f) => /\p{Sc}/u.test(words.slice(f.at, f.at + f.length)));
  return prices.length && !prices.some((f) => same(f.value, near[0].amount)) ? null : near[0];
}
const money = (p: { amount: number; currency: string | null }) => (p.currency ? new Intl.NumberFormat("en-GB", { style: "currency", currency: p.currency }).format(p.amount) : p.amount.toFixed(2));
const longDate = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1].replace(/^./, (c) => c.toUpperCase())} ${iso.slice(0, 4)}`;

const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), n = s.length >> 1; return s.length % 2 ? s[n] : (s[n - 1] + s[n]) / 2; };

/** Is this the same supplier, however it is written? */
const sameSupplier = (one: string | null, two: string | null) => {
  const key = (v: string | null) => firstWord(String(v ?? "").replace(/^\s*the\s+/i, "")), a = plain(one), b = plain(two);
  return Boolean(a && b) && (key(one) === key(two) || a.includes(b) || b.includes(a));
};

const NOT_PURCHASE: Record<string, string> = { statement: "a statement", quote: "a quote", reminder: "a reminder" };
/** Compares the two readings. Only a difference that would change the books is a problem; the rest is worth a quick look. */
function compareReadings(d: ReadDocument, name: string | null, amount: number | null, currency: string | null, confirms: boolean): { result: Result; reason: string } {
  const s = d.second;
  if (s === "no_text") return { result: "not_run", reason: "This file has no text in it, so it couldn't be read twice." };
  if (s === "too_large") return { result: "not_run", reason: "The photo is too large to read twice." };
  if (s === "too_long") return { result: "not_run", reason: "The document is too long to read twice." };
  if (s === "failed") return { result: "not_run", reason: "The second reading couldn't be done this time. The next scan tries again." };
  if (!s || s === "off") return { result: "not_run", reason: "A second reading isn't available yet." };
  // A confirmation has no figures of its own, so there is nothing to disagree about.
  if (confirms && s.amount === null) return { result: "pass", reason: "A second reading found no amount either." };
  const different: string[] = [], unsure: string[] = [], known = (k: string | null) => ["statement", "quote", "reminder", "credit"].includes(k ?? "");
  if (amount !== null && s.amount !== null && !same(amount, s.amount)) different.push(`the total is ${money({ amount: s.amount, currency: s.currency ?? currency })}, not ${money({ amount, currency })}`);
  else if (amount === null && s.amount !== null) unsure.push(`the total is ${money({ amount: s.amount, currency: s.currency })}`);
  else if (amount !== null && s.amount === null) unsure.push("it couldn't find a total");
  if (currency && s.currency && currency !== s.currency) different.push(`the currency is ${s.currency}, not ${currency}`);
  // An invoice paid a day or two later prints two dates, and either can be right.
  if (d.date && s.date && d.date !== s.date) (days(d.date, s.date) > 3 ? different : unsure).push(`the date is ${longDate(s.date)}, not ${longDate(d.date)}`);
  else if (!d.date && s.date) unsure.push(`the date is ${longDate(s.date)}`);
  else if (d.date && !s.date) unsure.push("it couldn't find a date");
  if (s.kind === "refund_or_credit" && !d.refund && d.kind !== "credit") different.push("this is a refund or credit note");
  else if (NOT_PURCHASE[s.kind] && !d.refund && !known(d.kind)) different.push(`this is ${NOT_PURCHASE[s.kind]}, not a purchase`);
  // On the owner's own invoice the other reading names the owner, and the entry names the customer.
  if (plain(s.supplier) && !sameSupplier(name, s.supplier) && !(d.type === "income" && plain(d.owner) && plain(s.supplier).startsWith(plain(d.owner)))) unsure.push(`the supplier is ${s.supplier}`);
  const found = [...different, ...unsure];
  if (!found.length) return { result: "pass", reason: "A second reading by a different AI agrees." };
  return { result: different.length ? "fail" : "unclear", reason: `A second reading says ${found.slice(0, 3).join(", and ")}.` };
}

export function runChecks(
  d: ReadDocument,
  { others = [], purchases = [], approved = [], guarded = [], defaultCurrency = "GBP", today }: { guarded?: GuardCheck[]; others?: OtherDocument[]; purchases?: Purchase[]; approved?: ApprovedEntry[]; defaultCurrency?: string; today: string },
): { lane: Lane; checks: Check[]; evidence: Evidence } {
  const text = d.text.normalize("NFKC"), checks: Check[] = [], evidence: Evidence = {};
  const add = (id: string, result: Result, reason: string) => { checks.push({ id, result, reason }); };
  const note = (field: string, value: unknown, hit: { at: number; length: number } | null | undefined) => {
    if (value !== null && value !== undefined && value !== "") evidence[field] = { value: String(value).slice(0, 200), quote: hit ? quoteAt(text, hit.at, hit.length) : null };
  };
  const noText = !text.trim(), amount = parseMoney(d.amountText), currency = statedCurrency(d.amountText, defaultCurrency);
  const printed = figures(text);
  // A photo has no text to search. Two different AIs reading the same thing in it, without seeing each other's answer, takes that place.
  const twice = noText && d.second && typeof d.second === "object" && d.second.photo ? { ...d.second, ...d.second.photo } : null;

  // A payment confirmation whose invoice is already here: missing details are then expected, and nothing needs adding.
  const confirms = amount === null && !noText ? confirmedPurchase(d, text, purchases) : null;
  if (confirms) {
    add("confirmation", "unclear", `This looks like the confirmation for your ${money(confirms)} document from ${confirms.vendor}${confirms.date ? `, dated ${longDate(confirms.date)}` : ""}, so there's nothing to add.`);
    evidence.confirms = { value: confirms.fileId, quote: null };
  }
  const missing = (id: string, reason: string) => (confirms ? add(id, "unclear", "None was read, which is usual for a confirmation.") : add(id, "fail", reason));

  // Amount
  const hits = amount === null ? [] : printed.filter((f) => same(f.value, amount)), total = hits.find((f) => labelledTotal(text, f));
  // "Amount paid ... Mastercard - 6449": only something written like money can be a rival total.
  const rivals = printed.filter((f) => f.money && labelledTotal(text, f) && amount !== null && f.value > amount + 0.005);
  note("amount", d.amountText, total ?? hits[0]);
  if (amount === null) missing("amount", "No clear amount was read.");
  else if (twice?.amount && same(twice.amount, amount)) add("amount", "pass", "Two readings of the photo found the same total.");
  else if (noText) add("amount", "unclear", "This was read from a picture, so the amount can't be looked up in its text.");
  else if (!hits.length) add("amount", "fail", "The amount read isn't printed in the document.");
  else if (!total) add("amount", "unclear", "The amount is in the document, but not next to a word like Total or Paid.");
  else if (rivals.length) add("amount", "unclear", "The document also shows a larger total.");
  else add("amount", "pass", "The amount is printed as the total.");

  // Currency: a bare $ or ¥ belongs to several countries, so it needs a code somewhere in the document.
  const bare = /[$¥]/.test(d.amountText ?? "") && !/[A-Za-z]/.test(d.amountText ?? "");
  const code = currency ? new RegExp(`(?<![A-Za-z])${currency}(?![A-Za-z])`).exec(text) : null;
  note("currency", currency, bare && code ? { at: code.index, length: 3 } : total ?? hits[0]);
  if (!currency) missing("currency", "The document doesn't say which currency it is in.");
  else if (twice && twice.currency === currency) add("currency", "pass", "Two readings of the photo found the same currency.");
  else if (twice) add("currency", "unclear", "The two readings of the photo don't both show this currency.");
  else if (bare && !code) add("currency", "unclear", `The document shows only "${/¥/.test(d.amountText!) ? "¥" : "$"}", which several currencies use.`);
  else add("currency", "pass", "The currency is stated.");

  // Date
  const when = d.date ? findDate(noText ? twice?.datePrinted ?? "" : text, d.date) : null, sameDate = twice?.date === d.date && when !== null;
  note("date", d.date, noText ? null : when);
  if (!d.date) missing("date", "No clear date was read.");
  else if (Date.parse(d.date) > Date.parse(today) + 2 * 86400000) add("date", "fail", "The date is in the future.");
  else if (noText && !sameDate) add("date", "unclear", "This was read from a picture, so the date can't be looked up in its text.");
  else if (!when) add("date", "fail", "The date read isn't printed in the document.");
  else if (when.ambiguous) add("date", "unclear", "The day and the month could be the other way round.");
  else if (days(d.date, today) > 730) add("date", "unclear", "The date is more than two years ago.");
  else add("date", "pass", noText ? "Two readings of the photo found the same date." : "The date is printed in the document.");

  // Supplier
  const name = d.vendor && d.vendor !== "Unknown Vendor" ? d.vendor : null, who = name && !noText ? findWords(text, name) : null;
  const partly = name && !noText && !who && firstWord(name).length > 2 ? findWords(text, firstWord(name)) : null;
  note("vendor", name, who ?? partly);
  if (!name) add("supplier", "fail", "No supplier name was read.");
  else if (twice && sameSupplier(name, twice.supplier)) add("supplier", "pass", "Two readings of the photo found the same name.");
  else if (noText) add("supplier", "unclear", "This was read from a picture, so the name can't be looked up in its text.");
  else if (who) add("supplier", "pass", "The supplier's name is printed in the document.");
  else if (partly) add("supplier", "unclear", "Only part of the supplier's name is printed in the document.");
  else add("supplier", "fail", "The supplier's name isn't printed in the document.");

  note("invoice_number", d.number, d.number && !noText ? findWords(text, d.number) : null);

  // Tax
  const tax = parseMoney(d.taxText), taxAt = tax === null ? undefined : printed.find((f) => same(f.value, tax));
  note("tax", tax === null ? null : d.taxText, taxAt);
  if (tax === null || amount === null) add("tax", "pass", "No tax figure to add up.");
  else if (tax >= amount) add("tax", "fail", "The tax is as large as the total.");
  else if (twice?.tax && same(twice.tax, tax)) add("tax", "pass", "Two readings of the photo found the same tax.");
  else if (noText || !taxAt) add("tax", "unclear", "The tax figure couldn't be looked up in the document.");
  else if (printed.some((f) => same(f.value, amount - tax))) add("tax", "pass", "Net plus tax makes the total.");
  else add("tax", "unclear", "The document doesn't show a net figure that adds up with the tax.");

  // What kind of document, and which way the money went. A photo's file name rarely says, so the reading of it does.
  const kind = d.kind ?? (twice && ["invoice", "receipt"].includes(twice.kind) ? twice.kind : null);
  if (d.refund || d.kind === "credit") add("kind", "fail", "This is a refund or credit note.");
  else if (["statement", "quote", "reminder"].includes(d.kind ?? "")) add("kind", "fail", `This looks like a ${d.kind}, not a purchase.`);
  else if (!d.type) add("kind", "fail", "It isn't clear whether this is income or an expense.");
  else if (!kind) add("kind", "unclear", "The document doesn't call itself an invoice or receipt.");
  else add("kind", "pass", `This is ${kind === "invoice" ? "an invoice" : "a receipt"}.`);

  // Duplicates. The same file always has the same Drive id, so these are different files for what may be one purchase.
  // A refund carries the number and amount of its purchase, and is not a copy of it.
  const flow = flowOf(d.refund, d.type), possible = others.filter((o) => o.fileId !== d.fileId && (!o.flow || !flow || o.flow === flow));
  const vendorKey = firstWord(name), numberKey = plain(d.number);
  const sameVendor = vendorKey ? possible.filter((o) => firstWord(o.vendor) === vendorKey) : [];
  if (numberKey.length > 2 && /\d/.test(numberKey) && sameVendor.some((o) => plain(o.number) === numberKey)) add("duplicate", "fail", "Another document has the same supplier and number.");
  else if (amount !== null && sameVendor.some((o) => o.amount !== null && same(o.amount, amount) && (!o.currency || !currency || o.currency === currency) && (!o.date || !d.date || days(o.date, d.date) <= 7))) {
    add("duplicate", "unclear", "The same supplier and amount appear within a week of this one.");
  } else if (amount !== null && d.date && possible.some((o) => !o.vendor && o.amount !== null && same(o.amount, amount) && o.date === d.date)) {
    add("duplicate", "unclear", "A document without a supplier name has the same date and amount.");
  } else if (!vendorKey || amount === null) add("duplicate", "unclear", "Too little was read to look for duplicates.");
  else add("duplicate", "pass", "No other document matches this one.");

  // Has a person approved this supplier before, for a similar amount?
  const before = vendorKey ? approved.filter((a) => firstWord(a.vendor) === vendorKey) : [], comparable = before.filter((a) => a.currency === currency).map((a) => a.amount);
  if (!before.length) add("history", "unclear", "You haven't approved anything from this supplier yet.");
  else if (amount !== null && comparable.length >= 3 && (amount > 3 * median(comparable) || amount < median(comparable) / 3)) add("history", "unclear", "The amount is unusual for this supplier.");
  else add("history", "pass", "You have approved this supplier before.");

  if (twice?.forAi || INSTRUCTIONS.test([text, d.vendor, d.number].join("\n"))) add("instructions", "fail", "The document contains text aimed at an AI.");
  else add("instructions", "pass", "No text aimed at an AI was found.");

  // Payment Guard compares documents with each other, so its results are worked out beforehand.
  for (const g of guarded) add(g.id, g.result, g.reason);

  // Without a second reading that agrees, nothing may be called ready.
  const compared = compareReadings(d, name, amount, currency, Boolean(confirms));
  add("second_read", compared.result, compared.reason);

  const lane: Lane = checks.some((c) => c.result === "fail") ? "needs_you" : checks.every((c) => c.result === "pass") ? "ready" : "quick_look";
  return { lane, checks, evidence };
}

import { amountOf, nameOf, type AgentItem } from "@/lib/agent-assist";
import { formatMoney, totalsByCurrency, type CurrencyTotals } from "@/lib/currency";
import { countedEntries } from "@/lib/ledger";
import type { LedgerEntry } from "@/hooks/useLedgerLog";

/** The month-end checklist and what goes in the download, worked out from saved results. No network here. */

export type PackEntry = LedgerEntry & { invoice_number: string | null; currency_assumed: boolean; review_status: string };
export interface PackDocument { drive_file_id: string; document_date: string | null; created_at: string; filename: string | null; tax_amount: number | null }
export interface PackExport { drive_file_id: string; platform: string; status: string; decision: string | null; decision_currency: string | null; reason: string | null; check_result: string | null; check_mark: string | null; accepted_mark: string | null }
/** One thing to look at. `file` links it to its entry. */
export interface Finding { name: string; money: string | null; text: string; file?: string | null }
export type CheckState = "ok" | "look" | "unknown";
export interface MonthCheck { key: "payment" | "questions" | "unsorted" | "approval" | "accounts" | "receipts"; title: string; state: CheckState; text: string; findings: Finding[]; /** Checking again would help. */ again: boolean }
export interface PackRow { entry: PackEntry; tax: number | null; filename: string | null; accounts: Record<string, string>; notes: string[] }
export interface MonthPack {
  checks: MonthCheck[]; rows: PackRow[]; leftOut: { entry: PackEntry; why: string }[]; totals: CurrencyTotals[]; platforms: string[];
  /** Things to look at, over all checks. */
  open: number; over: boolean; headline: string;
}
export interface MonthInput {
  month: string; today: string; entries: PackEntry[]; documents: PackDocument[]; items: AgentItem[]; exports: PackExport[];
  connected: string[]; exportsCheckedAt: string | null; receiptsCheckedAt: string | null;
  /** Already put into words by the parts of Review they come from. */
  differences: Finding[]; unsent: Finding[]; missing: (Finding & { date: string | null })[];
  platformName: (p: string) => string;
}

export const WINDOW_DAYS = 90;
const shiftDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export const monthStart = (month: string) => `${month}-01`;
/** The first day after it. */
export const monthEnd = (month: string) => { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10); };
export const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
/** This month and the ones before it, newest first. */
export const recentMonths = (today: string, count = 24) => {
  const [y, m] = today.split("-").map(Number);
  return Array.from({ length: count }, (_, i) => new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7));
};
/** An entry without a date belongs to the month it was filed in, so it is asked about once and never lost. */
export const monthOf = (date: string | null, created: string) => (date ?? created).slice(0, 7);

const some = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const moneyText = (amount: number | null, currency: string | null) => (amount === null ? null : currency ? formatMoney(amount, currency) : Number(amount).toFixed(2));

/** Whether an entry stands in one of the accounting services, in a few words. */
function standing(x: PackExport): string {
  if (x.status === "posted") {
    if (!x.check_result) return "Sent";
    if (x.check_result === "ok") return "Sent, matches";
    const words = { missing: "Sent, but no longer there", different: "Sent, but doesn't match", doubled: "Sent, may be entered twice" }[x.check_result] ?? "Sent";
    return x.accepted_mark !== null && x.accepted_mark === x.check_mark ? `${words} (you said that's fine)` : words;
  }
  return x.decision === "skip" ? "You chose not to send it" : "Not sent yet";
}

export function buildMonth(d: MonthInput): MonthPack {
  const { month, today } = d, start = monthStart(month), end = monthEnd(month), over = today >= end;
  const counted = countedEntries(d.entries) as PackEntry[];
  const mine = counted.filter((e) => monthOf(e.entry_date, e.created_at) === month);
  const why = (e: PackEntry) => (e.review_status === "rejected" ? "You rejected it in Review" : !e.verified_present ? "It's no longer in your sheet" : null);
  const kept = mine.filter((e) => !why(e)), leftOut = mine.flatMap((entry) => { const w = why(entry); return w ? [{ entry, why: w }] : []; });
  const dropped = new Set(leftOut.map((l) => l.entry.drive_file_id).filter((f) => !kept.some((e) => e.drive_file_id === f)));

  // A document follows its entry, whose date the user may have corrected in the sheet.
  const dated = new Map(counted.filter((e) => e.drive_file_id).map((e) => [e.drive_file_id!, monthOf(e.entry_date, e.created_at)]));
  const documents = new Map(d.documents.map((x) => [x.drive_file_id, x]));
  const belongs = (file: string) => {
    const known = documents.get(file), m = dated.get(file) ?? (known && monthOf(known.document_date, known.created_at));
    return m === month && !dropped.has(file);
  };
  const items = d.items.filter((i) => belongs(i.doc.drive_file_id)), itemOf = new Map(items.map((i) => [i.doc.drive_file_id, i]));
  const about = (i: AgentItem): Finding => ({ name: nameOf(i.doc), money: i.doc.amount === null ? null : amountOf(i), text: i.reason, file: i.doc.drive_file_id });
  const payment = items.filter((i) => i.lane === "needs_you" && i.question === "payment").map(about);
  const questions = items.filter((i) => i.lane === "needs_you" && i.question !== "payment").map(about);
  // Each problem is named once.
  const told = new Set([...payment, ...questions].map((f) => f.file));
  const entry = (e: PackEntry, text: string): Finding => ({ name: e.vendor || "Unknown supplier", money: Number(e.amount) ? moneyText(Number(e.amount), e.currency) : null, text, file: e.drive_file_id });
  const settled = (e: PackEntry) => (e.drive_file_id && (told.has(e.drive_file_id) || itemOf.get(e.drive_file_id)?.lane === "done"));
  const unsorted = kept.filter((e) => (e.type === "uncategorized" || !e.entry_date || !e.currency) && !settled(e)).map((e) => entry(e,
    `${[e.type === "uncategorized" && "It isn't marked as income or an expense.", !e.entry_date && "It has no date.", !e.currency && "It has no currency."].filter(Boolean).join(" ")} Correct it in your sheet.`));
  const approval = kept.filter((e) => e.review_status === "pending").map((e) => entry(e, "It's waiting for you to approve or reject it."));

  const exports = d.exports.filter((x) => belongs(x.drive_file_id)), entryOf = new Map(kept.filter((e) => e.drive_file_id).map((e) => [e.drive_file_id!, e]));
  const held = new Map<string, PackExport[]>();
  for (const x of exports) if (["held", "failed"].includes(x.status) && x.decision !== "skip") held.set(x.drive_file_id, [...(held.get(x.drive_file_id) ?? []), x]);
  const notSent = [...held].map(([file, list]): Finding => {
    const where = [...new Set(list.map((x) => d.platformName(x.platform)))].join(" or "), e = entryOf.get(file), i = itemOf.get(file);
    const answered = list.every((x) => x.decision === "send" || (x.reason === "currency" && x.decision_currency));
    const text = answered ? `You've answered, and it goes to ${where} with the next nightly export.` : `It isn't in ${where} yet, and needs an answer from you.`;
    return e ? entry(e, text) : { ...(i ? about(i) : { name: documents.get(file)?.filename || "A document", money: null }), text, file };
  });
  const here = (list: Finding[]) => list.filter((f) => f.file && belongs(f.file));
  const accounts = [...notSent, ...here(d.unsent).filter((f) => !held.has(f.file!)).map((f) => ({ ...f, text: "You approved it, but it hasn't been sent. Please tell support if this doesn't clear." })), ...here(d.differences)];
  const missing: Finding[] = d.missing.filter((m) => m.date && m.date >= start && m.date < end).map(({ date: _, ...f }) => f);

  /** Why a check can't vouch for the whole month, if it can't. */
  const gap = (checkedAt: string | null, what: string): { text: string; again: boolean } | null => {
    const since = shiftDays((checkedAt ?? today).slice(0, 10), -WINDOW_DAYS);
    if (!checkedAt) return { text: `${what} hasn't been done yet.`, again: true };
    if (start < since) return { text: `${what} only covers the last ${WINDOW_DAYS} days, so ${end <= since ? "this month is too old for it" : "it covers only part of this month"}.`, again: false };
    return over && checkedAt.slice(0, 10) < end ? { text: `${what} was last done before the month ended.`, again: true } : null;
  };
  const names = d.connected.map(d.platformName).join(" and ");
  const check = (key: MonthCheck["key"], title: string, findings: Finding[], fine: string, found: string, unsure: ReturnType<typeof gap> = null): MonthCheck => ({
    key, title, findings, again: unsure?.again ?? false, state: findings.length ? "look" : unsure ? "unknown" : "ok",
    text: [findings.length ? found : unsure ? "" : fine, unsure?.text].filter(Boolean).join(" "),
  });
  const n = (list: Finding[], one: string, many: string) => some(list.length, one, many);
  const checks: MonthCheck[] = [
    check("payment", "Payment details", payment, "No open payment warnings.", `${n(payment, "payment warning", "payment warnings")} to check before you pay.`),
    check("questions", "Questions about documents", questions, "Nothing is waiting for an answer.", `${n(questions, "document needs", "documents need")} an answer from you.`),
    check("unsorted", "Dates, currencies and types", unsorted, "Every entry has a date, a currency and a type.", `${n(unsorted, "entry isn't", "entries aren't")} complete.`),
    ...(approval.length ? [check("approval", "Your approval", approval, "", `${n(approval, "entry is", "entries are")} waiting for approval.`)] : []),
    ...(d.connected.length ? [check("accounts", names, accounts, "Everything sent matches, and nothing is waiting to be sent.", `${n(accounts, "entry needs", "entries need")} a look.`, gap(d.exportsCheckedAt, "The comparison"))] : []),
    check("receipts", "Missing receipts", missing, "Nothing is missing.", `${n(missing, "receipt or invoice is", "receipts or invoices are")} missing.`, gap(d.receiptsCheckedAt, "The check")),
  ];

  const taxOf = (e: PackEntry) => { const t = e.drive_file_id ? documents.get(e.drive_file_id)?.tax_amount : null; return t === null || t === undefined ? null : Number(t); };
  const platforms = [...new Set([...d.connected, ...exports.map((x) => x.platform)])].sort();
  const rows = kept.map((e): PackRow => {
    const item = e.drive_file_id ? itemOf.get(e.drive_file_id) : undefined;
    return {
      entry: e, tax: taxOf(e), filename: (e.drive_file_id && documents.get(e.drive_file_id)?.filename) || null,
      accounts: Object.fromEntries(platforms.map((p) => { const x = exports.filter((y) => y.platform === p && y.drive_file_id === e.drive_file_id), best = x.find((y) => y.status === "posted") ?? x[0]; return [p, best ? standing(best) : ""]; })),
      notes: [
        ...(e.review_status === "pending" ? ["Not approved yet."] : []), ...(!e.drive_file_id ? ["No document linked."] : []),
        // The sheet didn't say, and nor did the document or the user.
        ...(e.currency_assumed && !item?.currency ? ["The currency wasn't printed, so the account's usual one is used."] : []),
        ...(item && item.lane !== "ready" ? [item.reason] : []),
      ],
    };
  }).sort((a, b) => (a.entry.entry_date ?? "9").localeCompare(b.entry.entry_date ?? "9") || (a.entry.vendor ?? "").localeCompare(b.entry.vendor ?? ""));

  const open = checks.reduce((sum, c) => sum + c.findings.length, 0), unsure = checks.some((c) => c.state === "unknown");
  const headline = `${over ? "" : `${monthName(month)} isn't over yet. `}${open ? `${some(open, "thing needs", "things need")} a look${over ? " before you send this month" : " so far"}.`
    : !rows.length ? "There are no entries for this month." : unsure ? "Nothing needs you, but some checks don't cover the whole month." : over ? "Nothing needs you. This month is ready to send." : "Nothing needs you so far."}`;
  return { checks, rows, leftOut, platforms, open, over, headline, totals: totalsByCurrency(rows.map((r) => r.entry).filter((e) => e.currency)) };
}

/** What a file really is, whatever it is called. */
export function extensionOf(b: Uint8Array, filename: string | null): string {
  const text = new TextDecoder("latin1").decode(b.subarray(0, 512));
  if (text.startsWith("%PDF")) return "pdf";
  if (text.startsWith("\xff\xd8\xff")) return "jpg";
  if (text.startsWith("\x89PNG")) return "png";
  if (text.startsWith("GIF8")) return "gif";
  if (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP") return "webp";
  if (/^ftyp(hei|hev|mif)/.test(text.slice(4))) return "heic";
  if (/<(!doctype html|html|head|body|table|div|meta)\b/i.test(text)) return "html";
  // Never a kind that a computer would run.
  return /\.(docx?|xlsx?|csv|txt|eml)$/i.exec(filename ?? "")?.[1].toLowerCase() ?? "bin";
}

/** A name every computer accepts, that says what the document is: "2026-11-29 MyClaw 10.00 GBP.pdf". */
export function documentName(e: Pick<PackEntry, "entry_date" | "vendor" | "amount" | "currency">, ext: string, taken: Set<string>): string {
  // eslint-disable-next-line no-control-regex
  const who = (e.vendor || "Unknown supplier").normalize("NFC").replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069<>:"/\\|?*]/g, " ").replace(/\s+/g, " ").trim();
  const base = [e.entry_date ?? "No date", [...who].slice(0, 60).join("").replace(/[. ]+$/, ""), Number(e.amount) ? Number(e.amount).toFixed(2) : "", Number(e.amount) ? e.currency : ""].filter(Boolean).join(" ");
  for (let i = 1; ; i++) {
    const name = `${base}${i > 1 ? ` (${i})` : ""}.${ext}`;
    if (!taken.has(name.toLowerCase())) { taken.add(name.toLowerCase()); return name; }
  }
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

/** Puts files together in one ZIP, uncompressed: receipts are already compressed. */
export function zipParts(files: { name: string; data: Uint8Array }[], now = new Date()): Uint8Array[] {
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), day = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const block = (size: number, fill: (v: DataView) => void) => { const b = new Uint8Array(size); fill(new DataView(b.buffer)); return b; };
  const parts: Uint8Array[] = [], index: Uint8Array[] = [];
  let at = 0;
  for (const { name, data } of files) {
    const label = new TextEncoder().encode(name), crc = crc32(data);
    const common = (v: DataView, o: number) => {
      v.setUint16(o, 20, true); v.setUint16(o + 2, 0x0800, true); v.setUint16(o + 6, time, true); v.setUint16(o + 8, day, true);
      v.setUint32(o + 10, crc, true); v.setUint32(o + 14, data.length, true); v.setUint32(o + 18, data.length, true); v.setUint16(o + 22, label.length, true);
    };
    parts.push(block(30, (v) => { v.setUint32(0, 0x04034b50, true); common(v, 4); }), label, data);
    index.push(block(46, (v) => { v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); common(v, 6); v.setUint32(42, at, true); }), label);
    at += 30 + label.length + data.length;
  }
  const size = index.reduce((s, b) => s + b.length, 0);
  return [...parts, ...index, block(22, (v) => { v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, size, true); v.setUint32(16, at, true); })];
}

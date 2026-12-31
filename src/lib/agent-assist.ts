import type { Tables } from "@/integrations/supabase/types";
import { formatMoney } from "@/lib/currency";

/** What AgentAssist shows, worked out from saved check results and the user's answers. No network here. */

export type AgentDocument = Pick<Tables<"documents">,
  "id" | "drive_file_id" | "vendor" | "invoice_number" | "amount" | "currency" | "document_date" | "entry_type" | "refund" | "filename" | "last_seen_at">;
export type AgentDecision = Pick<Tables<"agent_decisions">, "document_id" | "lane" | "checks" | "evidence" | "created_at">;
export type AgentAnswer = Pick<Tables<"agent_answers">, "document_id" | "question" | "answer" | "about" | "created_at">;
export type ExportCurrency = Pick<Tables<"accounting_exports">, "drive_file_id" | "decision_currency">;

export interface AgentCheck { id: string; result: "pass" | "unclear" | "fail" | "not_run"; reason: string }
export type AgentEvidence = Record<string, { value: string; quote: string | null }>;
export type Question = "currency" | "duplicate" | "correct" | "unreadable" | "payment";
export type Lane = "needs_you" | "quick_look" | "ready" | "done";

export interface AgentItem {
  doc: AgentDocument;
  lane: Lane;
  /** Why it is in this lane, in one sentence. */
  reason: string;
  checks: AgentCheck[];
  evidence: AgentEvidence;
  checkedAt: string;
  /** The next question that fits, or null when the user has settled this document. */
  question: Question | null;
  /** Put to the user now. Everything else waits quietly in its lane. */
  asking: boolean;
  /** Their latest answer, which can be undone. */
  answered: { question: Question; answer: string } | null;
  currency: string | null;
}

/** The checks made by Payment Guard. */
const PAYMENT = ["payment", "sender"];

/** What had been read. An answer only counts while this stays the same. */
export const readingOf = (d: AgentDocument) =>
  JSON.stringify([d.vendor, d.invoice_number, d.amount, d.currency, d.document_date, d.entry_type, d.refund].map((v) => (v === null ? "" : String(v)))).slice(0, 1000);

/** What it says when this only confirms a purchase whose own invoice or receipt is already here. */
export const confirmationOf = ({ checks }: Pick<AgentItem, "checks">) => checks.find((c) => c.id === "confirmation")?.reason ?? null;

const newestFirst = <T extends { created_at: string }>(list: T[]) => [...list].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));

export function buildItems(data: { documents: AgentDocument[]; decisions: AgentDecision[]; answers: AgentAnswer[]; exports: ExportCurrency[] }): AgentItem[] {
  const decisions = new Map<string, AgentDecision>();
  for (const d of newestFirst(data.decisions)) if (!decisions.has(d.document_id)) decisions.set(d.document_id, d);
  const answers = new Map<string, AgentAnswer[]>();
  for (const a of newestFirst(data.answers)) answers.set(a.document_id, [...(answers.get(a.document_id) ?? []), a]);
  const currencies = new Map(data.exports.filter((e) => e.decision_currency).map((e) => [e.drive_file_id, e.decision_currency!]));

  const items = data.documents.flatMap((doc): AgentItem[] => {
    const decision = decisions.get(doc.id);
    if (!decision) return [];
    const checks = decision.checks as unknown as AgentCheck[];
    const mine = new Map<string, AgentAnswer>();
    for (const a of answers.get(doc.id) ?? []) if (a.about === readingOf(doc) && !mine.has(a.question)) mine.set(a.question, a);
    const said = (q: Question) => { const a = mine.get(q)?.answer; return a && a !== "undone" ? a : null; };
    const settled = (q: Question) => { const a = said(q); return a && a !== "not_sure" ? a : null; };

    const currency = doc.currency ?? settled("currency") ?? currencies.get(doc.drive_file_id) ?? null;
    const duplicate = checks.find((c) => c.id === "duplicate");
    // A payment warning comes before everything else, and stays until the user has checked it.
    const warned = checks.some((c) => PAYMENT.includes(c.id) && c.result === "fail"), verdict = settled("payment");
    const possible: Question[] = [...(warned && !verdict ? ["payment" as const] : []), ...(doc.amount === null ? ["unreadable" as const] : [
      ...(currency ? [] : ["currency" as const]),
      ...(duplicate && duplicate.result !== "pass" && settled("duplicate") !== "separate" ? ["duplicate" as const] : []),
      "correct" as const,
    ])];
    // The answer that closes a document: what was read is right, or wrong, or it is a copy, or it isn't needed.
    const closed = (["unreadable", "correct"] as const).find(settled) ?? (settled("duplicate") === "same" ? "duplicate" : null);
    const refused = verdict === "suspicious", kept = closed && (!warned || verdict) ? closed : null;
    const open = checks.filter((c) => c.result !== "pass" && !(c.id === "currency" && currency) && !(c.id === "duplicate" && settled("duplicate") === "separate") && !(PAYMENT.includes(c.id) && verdict === "genuine"));
    const first = open.find((c) => c.result === "fail" && PAYMENT.includes(c.id)) ?? open.find((c) => c.result === "fail") ?? open.find((c) => c.result === "unclear" && c.id !== "history") ?? open.find((c) => c.result === "unclear") ?? open[0];
    const lane: Lane = refused || kept ? "done" : open.some((c) => c.result === "fail") ? "needs_you" : open.length ? "quick_look" : "ready";
    const question = refused || kept ? null : possible[0];
    const last = newestFirst([...mine.values()].filter((a) => a.answer !== "undone"))[0];
    return [{
      doc, lane, checks, evidence: decision.evidence as unknown as AgentEvidence, checkedAt: decision.created_at, question, currency,
      reason: refused ? "You said this looks wrong. Don't pay it." : kept ? doneText(kept, settled(kept)!, confirmationOf({ checks })) : first?.reason ?? "Every check passed.",
      asking: lane === "needs_you" && !(question === "payment" ? (["payment"] as const) : (["currency", "duplicate", "correct", "unreadable"] as const)).some((q) => said(q) === "not_sure"),
      answered: last ? { question: last.question as Question, answer: last.answer } : null,
    }];
  });
  const urgent = (i: AgentItem) => Number(i.question === "payment");
  return items.sort((a, b) => urgent(b) - urgent(a) || (a.doc.last_seen_at < b.doc.last_seen_at ? 1 : -1));
}

export const LANES: Record<Lane, { title: string; about: string }> = {
  needs_you: { title: "Needs you", about: "Something is missing or doesn't match." },
  quick_look: { title: "Quick look", about: "Nothing is wrong, but something couldn't be confirmed." },
  ready: { title: "Ready", about: "Every check passed. You still approve it." },
  done: { title: "You've checked", about: "You answered these. Nothing more is needed here." },
};

export const WRONG: Record<string, string> = { amount: "Amount", currency: "Currency", date: "Date", supplier: "Supplier", type: "Income or expense", not_invoice: "It isn't an invoice or receipt" };

function doneText(question: Question, answer: string, confirmation: string | null) {
  if (question === "duplicate") return "You said this is a second copy.";
  if (question === "unreadable") return answer === "not_needed" ? "You said this isn't needed." : `You're adding this one yourself.${confirmation ? ` But check first: ${confirmation.replace(/^T/, "t")}` : ""}`;
  if (answer === "yes") return "You said this is right.";
  return answer === "not_invoice" ? "You said this isn't an invoice or receipt." : `You said this is wrong: ${(WRONG[answer] ?? "something else").toLowerCase()}.`;
}

export const nameOf = (d: AgentDocument) => d.vendor || d.filename || "Unknown supplier";
/** Never guesses a currency: a figure without one is shown as a plain number. */
export const amountOf = (i: AgentItem) => (i.doc.amount === null ? "No amount" : i.currency ? formatMoney(i.doc.amount, i.currency) : Number(i.doc.amount).toFixed(2));
export const dateOf = (iso: string | null) =>
  iso ? new Date(iso.slice(0, 10) + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : null;

export function questionText(item: AgentItem): string {
  const { doc } = item, who = nameOf(doc), when = dateOf(doc.document_date);
  if (item.question === "payment") {
    const why = item.checks.filter((c) => PAYMENT.includes(c.id) && c.result === "fail").map((c) => c.reason).join(" ");
    return `${who}, ${amountOf(item)}. ${why} Before you pay, ring ${doc.vendor ?? "the supplier"} on a number you already have, not one from this document. Is it genuine?`;
  }
  const confirmation = confirmationOf(item);
  if (item.question === "unreadable" && confirmation) return `${confirmation} Is that right?`;
  // What a different AI read, when that isn't the same.
  const other = item.checks.find((c) => c.id === "second_read" && (c.result === "fail" || c.result === "unclear"))?.reason;
  const also = other ? ` ${other}` : "";
  if (item.question === "unreadable") return `I couldn't read an amount in “${who}”.${also} Is it a receipt or invoice you need?`;
  if (item.question === "currency") return `${who}, ${amountOf(item)}${when ? ` on ${when}` : ""}. Which currency was this in?`;
  if (item.question === "duplicate") return `${who}, ${amountOf(item)}${when ? ` on ${when}` : ""}. This may be a second copy of a document you already have. Is it?`;
  const missing = [!doc.vendor && "the supplier", !when && "the date"].filter(Boolean).join(" or ");
  const kind = doc.refund ? "a refund, counted as income" : doc.entry_type === "income" ? "income" : doc.entry_type === "expense" ? "an expense" : "of unknown type";
  return `I read ${doc.vendor ? `${doc.vendor}, ` : ""}${amountOf(item)}${when ? ` on ${when}` : ""}, ${kind}.${missing ? ` I couldn't find ${missing}.${also} Is the rest right?` : other ? `${also} Is my reading right?` : " Is that right?"}`;
}

/** What is said back after an answer: only what really happened. */
export function afterAnswer(item: AgentItem, question: Question, answer: string, exportsUpdated: number): string {
  if (question === "payment") {
    if (answer === "genuine") return "Thanks. I'll trust these details from now on.";
    if (answer === "suspicious") return "Noted. Don't pay it. I haven't deleted or stopped anything, so also remove it from your sheet, and from Xero or QuickBooks if it's there.";
    return "Fine. I've left the warning in place. Don't pay it until you've checked.";
  }
  if (answer === "not_sure") return "Fine. I've left it where it is and won't keep asking.";
  if (question === "currency") return exportsUpdated
    ? `Saved as ${answer}, in Analytics too. It goes out with the next nightly export. If your review queue is on, approve it there first.`
    : `Saved as ${answer}, in Analytics too. Your sheet hasn't been changed.`;
  if (question === "duplicate") return answer === "same" ? "Noted. I haven't deleted anything, so remove the extra copy from your sheet yourself." : "Noted as a separate purchase.";
  if (question === "unreadable") return answer === "not_needed" ? "Fine. I won't ask about it again." : "Noted. Please add it to your sheet yourself.";
  if (answer === "yes") return item.doc.vendor ? `Thanks. I'll treat ${item.doc.vendor} as a supplier you know.` : "Thanks. Noted.";
  return "Noted. I can't change entries yet, so please correct it in your sheet.";
}

export type AgentState = "problem" | "off" | "silent" | "working" | "questions" | "on";
export function stateOf(s: { problem: boolean; mode: string; scanning: boolean; questions: number }): AgentState {
  if (s.problem) return "problem";
  if (s.mode === "shadow") return "silent";
  if (s.mode !== "on") return "off";
  return s.scanning ? "working" : s.questions ? "questions" : "on";
}
export const stateText = (state: AgentState, questions: number) =>
  ({ problem: "problem", off: "off", silent: "silent", working: "working", on: "on", questions: `${questions} question${questions === 1 ? "" : "s"}` })[state];

/** The same in the fewest words that still say what it is doing, for under its name. */
export const stateLabel = (state: AgentState, questions: number) =>
  ({ problem: "Can't connect", off: "Off", silent: "Silent", working: "Working", on: "Standing by", questions: stateText("questions", questions) })[state];

export function briefing(items: AgentItem[], since: number) {
  const recent = items.filter((i) => new Date(i.doc.last_seen_at).getTime() >= since);
  const count = (lane: Lane) => recent.filter((i) => i.lane === lane).length;
  return {
    checked: recent.length, needsYou: count("needs_you"), quickLook: count("quick_look"), ready: count("ready"), done: count("done"),
    checks: recent.reduce((n, i) => n + i.checks.filter((c) => c.result !== "not_run").length, 0),
    twice: recent.filter((i) => i.checks.some((c) => c.id === "second_read" && c.result !== "not_run")).length,
    copies: recent.filter((i) => i.lane !== "done" && i.question === "duplicate").length,
  };
}

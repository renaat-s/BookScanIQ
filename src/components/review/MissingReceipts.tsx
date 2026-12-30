import { useState } from "react";
import { CheckCircle2, ExternalLink, Loader2, Paperclip } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { platformName, useDailyExportCheck } from "@/hooks/useExportCheck";
import type { Choice, Matches, MissingReceipt, useMissingReceipts } from "@/hooks/useMissingReceipts";
import { dateOf } from "@/lib/agent-assist";
import { formatMoney } from "@/lib/currency";

const FIRST = 10;
type Tools = Pick<ReturnType<typeof useMissingReceipts>, "search" | "attach" | "dismiss" | "refresh">;

const nameOf = (r: MissingReceipt) => r.vendor || "No supplier name";
const moneyOf = (r: MissingReceipt) => (r.amount === null ? null : r.currency ? formatMoney(r.amount, r.currency) : Number(r.amount).toFixed(2));

export function explainMissing(r: MissingReceipt): string {
  const day = dateOf(r.entry_date);
  if (r.source === "supplier") return `This supplier's document usually arrives regularly. The next one was expected around ${day}, but BookScanIQ hasn't filed it.`;
  const where = platformName(r.source);
  if (r.bill_sent) return `This payment${day ? ` of ${day}` : ""} in ${where} has no file, but BookScanIQ sent a bill for the same supplier and amount. If it's the same purchase, it's in ${where} twice: match the payment to that bill there, or delete one of them.`;
  return `${r.entry_kind === "Bill" || r.entry_kind === "Invoices" ? "This bill" : "This payment"}${day ? ` of ${day}` : ""} in ${where} has no receipt or invoice attached.`;
}

function Found({ row, found, attach, done }: { row: MissingReceipt; found: Matches; attach: Tools["attach"]; done: (said: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const supplier = row.source === "supplier", where = platformName(row.source);
  const choose = async (key: string, choice: Choice) => {
    setBusy(key);
    setProblem(null);
    const { data, problem: refused } = await attach(row.id, choice);
    setBusy(null);
    if (refused) setProblem(refused);
    else done(data?.already ? `${where} already had a file for this.` : `Attached in ${where}.`);
  };
  const button = (key: string, label: string, choice: Choice) => (
    <Button key={key} size="sm" variant="outline" className="h-auto min-h-9 max-w-full whitespace-normal text-left text-foreground [overflow-wrap:anywhere] disabled:opacity-100" disabled={busy !== null} onClick={() => void choose(key, choice)}>
      {busy === key ? <Loader2 className="mr-2 h-4 w-4 shrink-0 animate-spin" aria-hidden="true" /> : <Paperclip className="mr-2 h-4 w-4 shrink-0" aria-hidden="true" />}{busy === key ? "Attaching" : label}
    </Button>
  );
  if (!found.filed.length && !found.emails.length) {
    return <p role="status" className="text-sm text-foreground">Nothing that fits was found in your Gmail. {supplier ? "Ask the supplier for it, or upload it once you have it." : `If you have a paper receipt, add a photo of it in ${where}.`}</p>;
  }
  return (
    <div className="space-y-3 border-t border-border pt-3">
      <p role="status" className="text-sm font-medium text-foreground">{supplier ? "These emails may be it. Open one to check, then save its file and upload it to BookScanIQ." : "Is it one of these? Check before you attach."}</p>
      {found.filed.map((f) => (
        <div key={f.fileId} className="space-y-2 text-sm text-foreground">
          <p>Already filed by BookScanIQ: {f.vendor || "Unknown vendor"}{f.date ? `, ${dateOf(f.date)}` : ""}{" "}
            <a className="inline-flex items-center gap-1 underline" href={`https://drive.google.com/file/d/${encodeURIComponent(f.fileId)}/view`} target="_blank" rel="noopener noreferrer">Open file<ExternalLink className="h-3 w-3" aria-hidden="true" /></a></p>
          {button(f.fileId, `Attach ${f.name || "this file"}`, { fileId: f.fileId })}
        </div>
      ))}
      {found.emails.map((e) => (
        <div key={e.messageId} className="space-y-2 text-sm text-foreground">
          <p className="[overflow-wrap:anywhere]"><span className="font-medium">{e.subject || "No subject"}</span>, from {e.from.replace(/<.*>/, "").replace(/"/g, "").trim() || e.from}, {dateOf(e.date)}.{" "}
            {e.amountSeen ? "It mentions this amount." : supplier ? "" : "The amount isn't in the email's text, so check the file."}{" "}
            <a className="inline-flex items-center gap-1 underline" href={`https://mail.google.com/mail/u/0/#all/${encodeURIComponent(e.messageId)}`} target="_blank" rel="noopener noreferrer">Open email<ExternalLink className="h-3 w-3" aria-hidden="true" /></a></p>
          {!supplier && (e.files.length
            ? <div className="flex flex-wrap gap-2">{e.files.map((f) => button(`${e.messageId}/${f.part}`, `Attach ${f.name}`, { messageId: e.messageId, part: f.part }))}</div>
            : <p>This email has no file. You can save it as a PDF from Gmail and add it in {where}.</p>)}
        </div>
      ))}
      {problem && <p role="alert" className="text-sm font-medium text-foreground">{problem}</p>}
    </div>
  );
}

function Row({ row, search, attach, dismiss, refresh }: { row: MissingReceipt } & Tools) {
  const [found, setFound] = useState<Matches | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const money = moneyOf(row);
  const look = async () => {
    setBusy(true);
    setProblem(null);
    const { data, problem: refused } = await search(row.id);
    setBusy(false);
    setProblem(refused);
    setFound(data?.emails ? data : null);
  };
  return (
    <Card className="space-y-3 border-border bg-card p-4 text-foreground">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium [overflow-wrap:anywhere]">{nameOf(row)}</span>
        {money && <span className="ml-auto font-semibold tabular-nums">{money}</span>}
      </div>
      <p className="text-sm text-foreground">{explainMissing(row)}</p>
      {done
        ? <p role="status" className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground"><CheckCircle2 className="h-4 w-4" aria-hidden="true" />{done}<Button size="sm" variant="ghost" className="text-foreground" onClick={() => void refresh()}>Remove from list</Button></p>
        : (
          <div className="flex flex-wrap gap-2">
            <Button size="sm" className="disabled:opacity-100" disabled={busy} onClick={() => void look()}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}{busy ? "Searching" : found ? "Search again" : "Find it in Gmail"}</Button>
            {row.source !== "supplier" && <Button size="sm" variant="outline" className="text-foreground" onClick={() => void dismiss(row.id, "entry")}>No receipt needed</Button>}
            {row.vendor_key && <Button size="sm" variant="ghost" className="h-auto min-h-9 whitespace-normal text-foreground" onClick={() => void dismiss(row.id, "supplier")}>{row.source === "supplier" ? "Not expected any more" : `Never for ${nameOf(row)}`}</Button>}
          </div>
        )}
      {problem && <p role="alert" className="text-sm font-medium text-foreground">{problem}</p>}
      {found && !done && <Found row={row} found={found} attach={attach} done={setDone} />}
    </Card>
  );
}

/** Spending without a receipt, and regular documents that haven't come. */
export function MissingReceipts({ data, isError, checking, wait, notes, due, check, ...tools }: ReturnType<typeof useMissingReceipts>) {
  useDailyExportCheck(due, check);
  const [all, setAll] = useState(false);
  if (isError) return <p role="alert" className="mb-8 text-sm font-medium text-destructive">Missing receipts couldn't be loaded. Refresh to try again.</p>;
  if (!data) return null;
  const { items, dismissed } = data, places = data.connected.map(platformName).join(" and ");
  const when = data.checkedAt && new Date(data.checkedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <section aria-labelledby="missing-receipts-title" className="mb-8 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 grow basis-64">
          <h3 id="missing-receipts-title" className="text-lg font-semibold text-foreground">Missing receipts</h3>
          <p role="status" className="text-sm text-muted-foreground">
            {checking ? "Looking for missing receipts. This can take up to a minute."
              : !when ? "Not checked yet."
                : `${items.length ? `${items.length} missing.` : "Nothing is missing."} Covers ${places ? `the last 90 days in ${places}, and ` : ""}suppliers that normally send you something every month or quarter. Last checked ${when}.`}
          </p>
        </div>
        <Button size="sm" variant="outline" className="text-foreground disabled:opacity-100" disabled={checking || wait} onClick={() => void check()}>
          {checking && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}{checking ? "Checking" : "Check now"}
        </Button>
      </div>
      {notes.map((n) => <p key={n} role="alert" className="text-sm font-medium text-foreground">{n}</p>)}
      {(all ? items : items.slice(0, FIRST)).map((r) => <Row key={r.id} row={r} {...tools} />)}
      {items.length > FIRST && !all && <Button size="sm" variant="outline" className="text-foreground" onClick={() => setAll(true)}>Show all {items.length}</Button>}
      {dismissed.length > 0 && (
        <details className="text-sm text-foreground">
          <summary className="cursor-pointer font-medium">You said no receipt is needed ({dismissed.length})</summary>
          <ul className="mt-2 space-y-2">
            {dismissed.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2">
                <span>{r.dismissed === "supplier" ? `Never for ${nameOf(r)}` : [nameOf(r), moneyOf(r), dateOf(r.entry_date)].filter(Boolean).join(", ")}</span>
                <Button size="sm" variant="ghost" className="text-foreground" onClick={() => void tools.dismiss(r.id, null)}>Undo<span className="sr-only"> for {nameOf(r)}</span></Button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

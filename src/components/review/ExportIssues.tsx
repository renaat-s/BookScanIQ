import { useState } from "react";
import { AlertTriangle, CheckCircle2, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { ExportIssue, ExportRecord, useExportIssues } from "@/hooks/useExportIssues";
import { formatMoney } from "@/lib/currency";

const CURRENCIES = ["GBP", "USD", "EUR", "AUD", "CAD", "NZD", "ZAR", "INR", "JPY", "CHF", "SEK", "NOK", "DKK", "SGD", "HKD", "AED"];

type Answer = ReturnType<typeof useExportIssues>["answer"];

const platformNames = (rows: ExportRecord[], joiner = "and") =>
  [...new Set(rows.map((r) => (r.platform === "xero" ? "Xero" : "QuickBooks")))].sort().reverse().join(` ${joiner} `);

const currencyOf = (issue: ExportIssue) => issue.rows[0].currency ?? "another currency";

function explain(issue: ExportIssue): string {
  const where = platformNames(issue.rows);
  const either = platformNames(issue.rows, "or");
  switch (issue.reason) {
    case "income_or_expense":
      return issue.sentAs
        ? `This invoice was read as both income and expense. It is already in your accounts as ${issue.sentAs === "income" ? "income" : "an expense"}. If that was wrong, choose the right one here and delete the other entry in ${either}.`
        : `This invoice was read as both income and expense, so it hasn't been sent to ${either}. Which is it?`;
    case "refund":
      return `This looks like a refund, so it hasn't been sent to ${either}. Add it there yourself as a credit from the supplier (or to the customer). If an earlier scan recorded it as income, delete that entry.`;
    case "currency":
      return `The document doesn't show a currency, so it hasn't been sent to ${either}. Which currency is it in?`;
    case "amount":
      return `We couldn't be sure of the amount, so this hasn't been sent. Please add it to ${where} yourself.`;
    case "type":
      return `We couldn't tell whether this is income or an expense, so it hasn't been sent. Please add it to ${where} yourself.`;
    case "different_entry":
      return `There is already an entry with this invoice number in ${where}, but the amount or supplier doesn't match. Is this a separate document?`;
    case "rejected": {
      const said = [...new Set(issue.rows.map((r) => r.detail).filter(Boolean))].join(" ");
      if (/multi.?currency/i.test(said)) {
        return `${where} didn't accept this document because it is in ${currencyOf(issue)}, and your ${where} company only uses one currency. You can turn on Multicurrency in the ${where} settings (it can't be turned off again) and then try again, or add the document there yourself.`;
      }
      return `${where} didn't accept this document.${said ? ` The reason given was: "${said}"` : ""}`;
    }
    default:
      return `${where} didn't answer. Before trying again, we'll check whether the entry arrived, so it won't be added twice.`;
  }
}

function IssueRow({ issue, answer, saving }: { issue: ExportIssue; answer: Answer; saving: boolean }) {
  const [currency, setCurrency] = useState("");
  const first = issue.rows[0];
  const ids = issue.rows.map((r) => r.id);
  const send = () => answer([{ ids, patch: { decision: "send" } }]);
  const skip = () => answer([{ ids, patch: { decision: "skip" } }]);
  const choose = (type: "income" | "expense") =>
    answer([
      { ids: issue.rows.filter((r) => r.entry_type === type).map((r) => r.id), patch: { decision: "send" } },
      { ids: issue.rows.filter((r) => r.entry_type !== type).map((r) => r.id), patch: { decision: "skip" } },
    ]);
  const has = (type: string) => issue.rows.some((r) => r.entry_type === type);
  const amount =
    first.amount === null ? "Amount unclear" : first.currency ? formatMoney(first.amount, first.currency) : Number(first.amount).toFixed(2);

  return (
    <Card className="space-y-3 border-border bg-card p-4 text-foreground">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium">{first.vendor || "Unknown vendor"}</span>
        {first.invoice_number && <span className="text-sm text-muted-foreground">{first.invoice_number}</span>}
        <span className="ml-auto font-semibold tabular-nums">{amount}</span>
        <Button variant="ghost" size="sm" asChild>
          <a
            href={`https://drive.google.com/file/d/${encodeURIComponent(first.drive_file_id)}/view`}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open the document from ${first.vendor || "unknown vendor"}`}
          >
            <ExternalLink className="h-4 w-4" />
          </a>
        </Button>
      </div>
      <p className="text-sm text-foreground">{explain(issue)}</p>

      {issue.answered ? (
        <p className="flex items-center gap-2 text-sm font-medium text-foreground">
          <CheckCircle2 className="h-4 w-4 shrink-0" /> Included in the next nightly export.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {issue.reason === "income_or_expense" && (
            <>
              {has("expense") && <Button size="sm" className="disabled:opacity-100" disabled={saving} onClick={() => choose("expense")}>It's an expense</Button>}
              {has("income") && <Button size="sm" className="disabled:opacity-100" disabled={saving} onClick={() => choose("income")}>It's income</Button>}
              <Button size="sm" variant="outline" className="disabled:opacity-100" disabled={saving} onClick={skip}>{issue.sentAs ? "Keep what was sent" : "Don't send"}</Button>
            </>
          )}
          {issue.reason === "currency" && (
            <>
              <Select value={currency} onValueChange={setCurrency}>
                <SelectTrigger className="h-9 w-32" aria-label="Currency">
                  <SelectValue placeholder="Currency" />
                </SelectTrigger>
                <SelectContent>
                  {CURRENCIES.map((c) => (
                    <SelectItem key={c} value={c}>{c}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {currency && (
                <Button size="sm" className="disabled:opacity-100" disabled={saving} onClick={() => answer([{ ids, patch: { decision_currency: currency } }])}>
                  Save currency
                </Button>
              )}
              <Button size="sm" variant="outline" className="disabled:opacity-100" disabled={saving} onClick={skip}>Don't send</Button>
            </>
          )}
          {issue.reason === "refund" && (
            <>
              <Button size="sm" className="disabled:opacity-100" disabled={saving} onClick={skip}>I've dealt with it</Button>
              <Button size="sm" variant="outline" className="disabled:opacity-100" disabled={saving} onClick={send}>It's not a refund</Button>
            </>
          )}
          {(issue.reason === "amount" || issue.reason === "type") && (
            <Button size="sm" variant="outline" className="disabled:opacity-100" disabled={saving} onClick={skip}>I've dealt with it</Button>
          )}
          {issue.reason === "different_entry" && (
            <>
              <Button size="sm" className="disabled:opacity-100" disabled={saving} onClick={send}>Yes, send it</Button>
              <Button size="sm" variant="outline" className="disabled:opacity-100" disabled={saving} onClick={skip}>No, don't send</Button>
            </>
          )}
          {["rejected", "no_answer"].includes(issue.reason) && (
            <>
              <Button size="sm" className="disabled:opacity-100" disabled={saving} onClick={send}>Try again tonight</Button>
              <Button size="sm" variant="outline" className="disabled:opacity-100" disabled={saving} onClick={skip}>Don't send</Button>
            </>
          )}
        </div>
      )}
    </Card>
  );
}

/** Documents that haven't reached Xero or QuickBooks, with the reason and what to do. Shows nothing when all is well. */
export function ExportIssues({ issues, waiting, saving, error, answer }: Omit<ReturnType<typeof useExportIssues>, "refetch">) {
  if (!issues.length && !error) return null;
  return (
    <section aria-labelledby="export-issues-title" className="mb-8 space-y-3">
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-1 h-5 w-5 shrink-0 text-warning" />
        <div>
          <h3 id="export-issues-title" className="text-lg font-semibold text-foreground">Not in your accounts yet</h3>
          <p className="text-sm text-muted-foreground">
            {waiting
              ? `${waiting} ${waiting === 1 ? "document needs" : "documents need"} your attention.`
              : "Nothing needs your attention."}{" "}
            If your review queue is on, approve the document there too.
          </p>
        </div>
      </div>
      {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
      {issues.map((i) => (
        <IssueRow key={i.key} issue={i} answer={answer} saving={saving} />
      ))}
    </section>
  );
}

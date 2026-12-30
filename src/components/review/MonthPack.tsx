import { useId } from "react";
import { CheckCircle2, CircleAlert, CircleHelp, Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { explainCheck } from "@/components/review/ExportCheck";
import { explainMissing } from "@/components/review/MissingReceipts";
import type { useExportCheck } from "@/hooks/useExportCheck";
import type { useMissingReceipts } from "@/hooks/useMissingReceipts";
import { useMonthPack } from "@/hooks/useMonthPack";
import { monthName, type MonthCheck } from "@/lib/month-pack";

const FIRST = 8;
const ICONS = { ok: [CheckCircle2, "Done"], look: [CircleAlert, "Needs a look"], unknown: [CircleHelp, "Not fully checked"] } as const;
/** Where in Review each thing is put right. The first one on the page is used. */
const PLACES: Partial<Record<MonthCheck["key"], string[]>> = { payment: ["agent-lanes-title"], questions: ["agent-lanes-title"], approval: ["review-gate"], accounts: ["export-issues-title", "export-check-title"], receipts: ["missing-receipts-title"] };

function goTo(ids: string[]) {
  const place = ids.map((id) => document.getElementById(id)).find(Boolean);
  if (!place) return;
  place.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  place.setAttribute("tabindex", "-1");
  place.focus({ preventScroll: true });
}

function Check({ check }: { check: MonthCheck }) {
  const [Icon, word] = ICONS[check.state], places = PLACES[check.key], more = check.findings.length - FIRST;
  return (
    <li className="flex gap-3 py-3">
      <Icon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-2 text-sm text-foreground">
        <p><span className="sr-only">{word}: </span><span className="font-medium">{check.title}.</span> {check.text}</p>
        {check.findings.length > 0 && (
          <details>
            <summary className="cursor-pointer font-medium">Show {check.findings.length === 1 ? "it" : `all ${check.findings.length}`}</summary>
            <ul className="mt-2 space-y-2">
              {check.findings.slice(0, FIRST).map((f, i) => <li key={i} className="border-l-2 border-border pl-3 [overflow-wrap:anywhere]"><span className="font-medium">{f.name}{f.money ? `, ${f.money}` : ""}.</span> {f.text}</li>)}
              {more > 0 && <li className="pl-3">And {more} more. The download lists them all.</li>}
            </ul>
          </details>
        )}
        {(check.findings.length > 0 || check.again) && places && <Button size="sm" variant="outline" className="text-foreground" onClick={() => goTo(places)}>Go to it<span className="sr-only">: {check.title}</span></Button>}
      </div>
    </li>
  );
}

/** Is a month ready for the accountant, and one download with everything in it. */
export function MonthPack({ exportCheck, receipts }: { exportCheck: Pick<ReturnType<typeof useExportCheck>, "data" | "isError">; receipts: Pick<ReturnType<typeof useMissingReceipts>, "data" | "isError"> }) {
  const { showing, months, month, choose, pack, isError, progress, notes, download } = useMonthPack({ exportCheck: exportCheck.data, differenceText: explainCheck, receipts: receipts.data, missingText: explainMissing });
  const select = useId();
  if (!showing) return null;
  return (
    <section aria-labelledby="month-pack-title" className="mb-8 space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 grow basis-64">
          <h3 id="month-pack-title" className="text-lg font-semibold text-foreground">Month-end pack</h3>
          <p className="text-sm text-muted-foreground">What's left to sort in a month, and one download for your accountant.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor={select} className="text-sm font-medium text-foreground">Month</label>
          <select id={select} value={month} disabled={progress !== null} onChange={(e) => choose(e.target.value)} className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {months.map((m) => <option key={m} value={m} className="bg-background text-foreground">{monthName(m)}</option>)}
          </select>
        </div>
      </div>
      {isError || exportCheck.isError || receipts.isError ? <p role="alert" className="text-sm font-medium text-destructive">This month couldn't be loaded. Refresh to try again.</p>
        : !pack ? <p role="status" className="text-sm text-foreground">Loading {monthName(month)}.</p>
          : (
            <Card className="border-border bg-card p-4 text-foreground">
              <p role="status" className="font-medium">{pack.headline}</p>
              <ul className="divide-y divide-border">{pack.checks.map((c) => <Check key={c.key} check={c} />)}</ul>
              <div className="space-y-2 border-t border-border pt-4">
                <Button className="disabled:opacity-100" disabled={progress !== null || (!pack.rows.length && !pack.open)} onClick={() => void download()}>
                  {progress ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="mr-2 h-4 w-4" aria-hidden="true" />}
                  {progress ?? `Download ${monthName(month)}`}
                </Button>
                {(pack.rows.length > 0 || pack.open > 0) && <p className="text-sm text-foreground">
                  A ZIP file with a spreadsheet of {pack.rows.length} {pack.rows.length === 1 ? "entry" : "entries"} and the documents themselves.
                  {pack.leftOut.length > 0 && ` ${pack.leftOut.length} ${pack.leftOut.length === 1 ? "entry" : "entries"} you removed or rejected ${pack.leftOut.length === 1 ? "is" : "are"} listed separately and not in the totals.`}
                </p>}
              </div>
            </Card>
          )}
      {notes.map((n) => <p key={n} role="status" className="text-sm font-medium text-foreground">{n}</p>)}
    </section>
  );
}

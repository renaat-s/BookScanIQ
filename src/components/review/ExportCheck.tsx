import { useState } from "react";
import { ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import { platformName, useDailyExportCheck, type CheckedExport, type useExportCheck } from "@/hooks/useExportCheck";
import { dateOf } from "@/lib/agent-assist";
import { formatMoney } from "@/lib/currency";
import { canUseAccountingIntegrations } from "@/lib/stripe-plans";

const money = (amount: number | null | undefined, currency: string | null | undefined) =>
  amount === null || amount === undefined ? "no amount" : currency ? formatMoney(amount, currency) : Number(amount).toFixed(2);

const TITLES: Record<string, string> = { missing: "Not there any more", different: "Doesn't match", doubled: "May be entered twice" };

export function explainCheck(row: CheckedExport): string {
  const where = platformName(row.platform);
  const found = (row.check_detail ?? {}) as { total?: number; currency?: string | null; others?: { number: string | null; date: string | null }[] };
  if (row.check_result === "missing") return `BookScanIQ sent this to ${where}, but it has since been deleted or voided there. If you did that on purpose, choose “That's fine”. If not, add it in ${where} again yourself.`;
  if (row.check_result === "different") return `BookScanIQ sent ${money(row.amount, row.currency)}, but ${where} now shows ${money(found.total, found.currency ?? row.currency)}. If you changed it on purpose, choose “That's fine”. If not, correct it in ${where}.`;
  const others = found.others ?? [], first = others[0], day = dateOf(first?.date ?? null);
  const which = others.length === 1
    ? `another entry for the same supplier and amount${first.number ? `, numbered ${first.number}` : ", without a number"}${day ? `, dated ${day}` : ""}`
    : `${others.length} other entries for the same supplier and amount`;
  return `${where} also has ${which}. If it's the same purchase, delete the extra one in ${where}. If they're separate, choose “That's fine”.`;
}

const Row = ({ row, accept }: { row: CheckedExport; accept: (row: CheckedExport, fine: boolean) => Promise<void> }) => {
  const [saving, setSaving] = useState(false);
  return (
    <Card className="space-y-3 border-border bg-card p-4 text-foreground">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium">{row.vendor || "Unknown vendor"}</span>
        {row.invoice_number && <span className="text-sm text-muted-foreground">{row.invoice_number}</span>}
        <span className="ml-auto font-semibold tabular-nums">{money(row.amount, row.currency)}</span>
        <Button variant="ghost" size="sm" asChild>
          <a href={`https://drive.google.com/file/d/${encodeURIComponent(row.drive_file_id)}/view`} target="_blank" rel="noopener noreferrer" aria-label={`Open the document from ${row.vendor || "unknown vendor"}`}>
            <ExternalLink className="h-4 w-4" />
          </a>
        </Button>
      </div>
      <p className="text-sm text-foreground"><span className="font-medium">{platformName(row.platform)}: {TITLES[row.check_result ?? ""]?.toLowerCase()}.</span> {explainCheck(row)}</p>
      <Button size="sm" variant="outline" className="text-foreground disabled:opacity-100" disabled={saving} onClick={async () => { setSaving(true); await accept(row, true); setSaving(false); }}>
        That's fine
      </Button>
    </Card>
  );
};

/** What AgentAssist found when it compared the exports with the accounts themselves. */
export function ExportCheck({ data, isError, checking, notes, due, check, accept }: ReturnType<typeof useExportCheck>) {
  useDailyExportCheck(due, check);
  const { subscription } = useAuth();
  // An unknown plan may just not have loaded yet.
  const canExport = subscription.isDeveloper || !subscription.tier || canUseAccountingIntegrations(subscription.tier);
  if (isError) return <p role="alert" className="mb-8 text-sm font-medium text-destructive">The comparison with your accounts couldn't be loaded. Refresh to try again.</p>;
  if (!data?.connected.length) return null;
  const names = data.connected.map(platformName).join(" and ");
  const { problems, accepted, unsent, compared } = data;
  const when = data.checkedAt && new Date(data.checkedAt).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <section aria-labelledby="export-check-title" className="mb-8 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 basis-64 grow">
          <h3 id="export-check-title" className="text-lg font-semibold text-foreground">Compared with {names}</h3>
          <p role="status" className="text-sm text-muted-foreground">
            {checking ? `Comparing with ${names}. This can take up to a minute.`
              : !when ? "Not compared yet."
                : !compared ? `Nothing to compare yet. Last checked ${when}.`
                  : `${compared} sent ${compared === 1 ? "entry" : "entries"} compared. ${problems.length ? `${problems.length} ${problems.length === 1 ? "needs" : "need"} a look.` : "Everything matches."} Last checked ${when}.`}
          </p>
        </div>
        <Button size="sm" variant="outline" className="text-foreground disabled:opacity-100" disabled={checking} onClick={() => void check()}>
          {checking && <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" />}{checking ? "Checking" : "Check now"}
        </Button>
      </div>
      {notes.map((n) => <p key={n} role="alert" className="text-sm font-medium text-foreground">{n}</p>)}
      {problems.map((r) => <Row key={r.id} row={r} accept={accept} />)}
      {unsent.length > 0 && (
        <Card className="border-border bg-card p-4 text-sm text-foreground">
          <span className="font-medium">Approved, but not sent:</span> {unsent.slice(0, 5).map((e) => e.vendor || "Unknown vendor").join(", ")}{unsent.length > 5 ? ` and ${unsent.length - 5} more` : ""}.
          {" "}{canExport ? "Approved documents normally go out the next night, so please tell support if this doesn't clear." : `Your plan doesn't include ${names}, so they wait here unless you upgrade.`}
        </Card>
      )}
      {accepted.length > 0 && (
        <details className="text-sm text-foreground">
          <summary className="cursor-pointer font-medium">You said {accepted.length === 1 ? "1 difference is" : `${accepted.length} differences are`} fine</summary>
          <ul className="mt-2 space-y-2">
            {accepted.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2">
                <span>{r.vendor || "Unknown vendor"}, {money(r.amount, r.currency)}, {platformName(r.platform)}: {TITLES[r.check_result ?? ""]?.toLowerCase()}</span>
                <Button size="sm" variant="ghost" className="text-foreground" onClick={() => void accept(r, false)}>Undo<span className="sr-only"> for {r.vendor || "unknown vendor"}</span></Button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

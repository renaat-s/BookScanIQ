import { useMemo } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, CheckCircle2, FileText, TrendingUp, TrendingDown, Wallet, Receipt, ScanLine } from "lucide-react";
import type { LedgerEntry } from "@/hooks/useLedgerLog";
import type { ScanUsage } from "@/hooks/useScanUsage";
import { dominantCurrency, formatMoney, totalsByCurrency } from "@/lib/currency";
import { normalizeFileType } from "@/lib/file-type";


interface Props {
  entries: LedgerEntry[];
  monthKey: string; // YYYY-MM
  usage: ScanUsage;
}

// Mirrors the canonical file types shown as badges in the Review tab.
const DOC_TYPES = ["pdf", "jpeg", "png", "heic", "html", "unknown"] as const;
const DOC_LABELS: Record<string, string> = {
  pdf: "PDF",
  jpeg: "JPEG/JPG",
  png: "PNG",
  heic: "HEIC/HEIF",
  html: "HTML",
  unknown: "Unknown file",
};

/** One amount per currency, each on its own line. */
const Amounts = ({ list, none, tone }: { list: { currency: string; value: number }[]; none: string; tone: (value: number) => string }) => (
  <div className={`font-semibold tabular-nums ${list.length > 1 ? "text-xl" : "text-2xl"}`}>
    {(list.length ? list : [{ currency: none, value: 0 }]).map((a) => (
      <div key={a.currency} className={tone(a.value)}>{formatMoney(a.value, a.currency)}</div>
    ))}
  </div>
);

const BasicAnalytics = ({ entries, monthKey, usage }: Props) => {
  const monthEntries = useMemo(
    () => entries.filter((e) => e.month === monthKey),
    [entries, monthKey],
  );

  const count = monthEntries.length;
  const totals = useMemo(() => {
    const all = totalsByCurrency(monthEntries);
    const pick = (kind: "income" | "expense" | "net") =>
      all.flatMap((t) => (t[kind] === null ? [] : [{ currency: t.currency, value: t[kind] }]));
    return { income: pick("income"), expense: pick("expense"), net: pick("net") };
  }, [monthEntries]);

  const byType = useMemo(() => {
    const map: Record<string, number> = { pdf: 0, jpeg: 0, png: 0, heic: 0, html: 0, unknown: 0 };
    monthEntries.forEach((e) => {
      const t = normalizeFileType(e.document_type) ?? "unknown";
      map[t] = (map[t] ?? 0) + 1;
    });
    return map;
  }, [monthEntries]);

  const recent = useMemo(() => entries.slice(0, 10), [entries]);

  // For a total of zero.
  const usualCurrency = useMemo(() => dominantCurrency(entries), [entries]);

  const usagePct = usage.percent;
  const usageColor = usage.atCap
    ? "bg-destructive"
    : usage.nearCap
    ? "bg-warning"
    : "bg-primary";

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="border-border/60">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-muted-foreground flex items-center gap-2">
              <ScanLine className="w-4 h-4" /> Scans this month
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums">{usage.used}</span>
              <span className="text-sm text-muted-foreground">
                / {usage.cap === null ? "∞" : usage.cap}
              </span>
            </div>
            {usage.cap !== null && (
              <>
                <div className="h-2 rounded-full bg-muted overflow-hidden">
                  <div
                    className={`h-full transition-all ${usageColor}`}
                    style={{ width: `${Math.min(100, usagePct)}%` }}
                  />
                </div>
                {usage.atCap ? (
                  <p className="text-xs text-destructive font-medium">Cap reached, upgrade to continue.</p>
                ) : usage.nearCap ? (
                  <p className="text-xs text-warning font-medium">Nearing your monthly cap.</p>
                ) : (
                  <p className="text-xs text-muted-foreground">{usagePct}% of monthly cap used</p>
                )}
              </>
            )}
          </CardContent>
        </Card>

        <Card className="border-border/60">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-muted-foreground flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-success" /> Income
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Amounts list={totals.income} none={usualCurrency} tone={() => "text-success"} />
            <p className="text-xs text-muted-foreground">This month</p>
          </CardContent>
        </Card>

        <Card className="border-border/60">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-muted-foreground flex items-center gap-2">
              <TrendingDown className="w-4 h-4 text-destructive" /> Expenses
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Amounts list={totals.expense} none={usualCurrency} tone={() => "text-destructive"} />
            <p className="text-xs text-muted-foreground">This month</p>
          </CardContent>
        </Card>

        <Card className="border-border/60">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm text-muted-foreground flex items-center gap-2">
              <Wallet className="w-4 h-4" /> Net position
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Amounts list={totals.net} none={usualCurrency} tone={(v) => (v >= 0 ? "text-success" : "text-destructive")} />
            <p className="text-xs text-muted-foreground">This month</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="border-border/60">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <FileText className="w-4 h-4 text-primary" /> Documents by type
            </CardTitle>
            <CardDescription>
              {count} document{count === 1 ? "" : "s"} processed this month
            </CardDescription>
          </CardHeader>
          <CardContent>
            {count === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">No documents yet this month.</p>
            ) : (
              <ul className="space-y-3.5 text-sm">
                {DOC_TYPES.filter((t) => byType[t] > 0)
                  .sort((x, y) => byType[y] - byType[x])
                  .map((t) => (
                    <li key={t}>
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="font-medium">{DOC_LABELS[t]}</span>
                        <span className="tabular-nums">{byType[t]}</span>
                      </div>
                      <div
                        className="mt-1.5 h-1.5 rounded-r bg-primary"
                        style={{ width: `${(byType[t] / count) * 100}%` }}
                        aria-hidden="true"
                      />
                    </li>
                  ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card className="border-border/60">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <Receipt className="w-4 h-4 text-primary" /> Recent activity
            </CardTitle>
            <CardDescription>Last 10 documents from your permanent log</CardDescription>
          </CardHeader>
          <CardContent>
            {recent.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">Nothing yet.</p>
            ) : (
              <ul className="space-y-2">
                {recent.map((e) => {
                  const status =
                    e.type === "uncategorized"
                      ? { label: "Uncategorized", color: "bg-warning/10 text-warning", icon: <AlertTriangle className="w-3 h-3" /> }
                      : !e.verified_present
                      ? { label: "Removed", color: "bg-muted text-muted-foreground", icon: <AlertTriangle className="w-3 h-3" /> }
                      : { label: "Processed", color: "bg-success/15 text-success", icon: <CheckCircle2 className="w-3 h-3" /> };
                  return (
                    <li key={e.id} className="flex items-center justify-between gap-3 py-1.5 border-b border-border/30 last:border-0">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium truncate">{e.vendor || "Unknown vendor"}</p>
                        <p className="text-xs text-muted-foreground truncate">
                          {e.entry_date ?? "no date"} · {e.vendor || "Unknown vendor"}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-semibold tabular-nums">
                          {e.type === "income" ? "+" : e.type === "expense" ? "−" : ""}
                          {formatMoney(e.amount, e.currency)}
                        </p>
                        <Badge variant="outline" className={`text-xs gap-1 border-0 ${status.color}`}>
                          {status.icon}
                          {status.label}
                        </Badge>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default BasicAnalytics;

import { useMemo } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { canUseAdvancedAnalytics } from "@/lib/stripe-plans";
import { useScanUsage } from "@/hooks/useScanUsage";
import { useConvertTo } from "@/hooks/useConvertTo";
import { shownEntry, useLedgerLog } from "@/hooks/useLedgerLog";
import { countedEntries } from "@/lib/ledger";
import { currencyWords } from "@/lib/currency";
import BasicAnalytics from "./BasicAnalytics";
import AdvancedAnalytics from "./AdvancedAnalytics";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Loader2, Lock, RefreshCw, Sparkles } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";

const AnalyticsTab = () => {
  const { subscription } = useAuth();
  const navigate = useNavigate();
  const usage = useScanUsage();
  const { entries: log, loading, syncing, sync } = useLedgerLog();
  const { convertTo } = useConvertTo();
  const entries = useMemo(() => countedEntries(log).map((e) => shownEntry(e, convertTo)), [log, convertTo]);
  const currencies = useMemo(() => new Set(entries.map((e) => e.currency).filter(Boolean)), [entries]);
  const unconverted = useMemo(() => (convertTo ? entries.filter((e) => e.currency && e.currency !== convertTo).length : 0), [entries, convertTo]);

  const advanced = subscription.isDeveloper || canUseAdvancedAnalytics(subscription.tier);

  const monthKey = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  }, []);

  if (loading && entries.length === 0) {
    return (
      <div className="flex items-center justify-center py-20 text-muted-foreground">
        <Loader2 className="w-5 h-5 animate-spin mr-2" /> Loading analytics…
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary" />
            Analytics
          </h2>
          <p className="text-xs text-muted-foreground">
            {advanced ? "Advanced analytics · full history" : "Basic analytics · current month"}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => sync(true)} disabled={syncing}>
          <RefreshCw className={`w-4 h-4 mr-2 ${syncing ? "animate-spin" : ""}`} />
          Refresh log
        </Button>
      </div>

      {(convertTo || currencies.size > 1) && (
        <p className="text-sm text-muted-foreground">
          {convertTo
            ? `Shown in ${currencyWords(convertTo)}, at the exchange rate for each document's date.${unconverted ? ` ${unconverted} couldn't be converted and ${unconverted === 1 ? "stays in its" : "stay in their"} own currency.` : ""}`
            : "Each currency has its own total."}{" "}
          <Link to="/settings#currencies" className="font-medium text-primary underline">{convertTo ? "Change" : "Show everything in one currency"}</Link>
        </p>
      )}

      <BasicAnalytics entries={entries} monthKey={monthKey} usage={usage} convertTo={convertTo} />

      {advanced ? (
        <AdvancedAnalytics entries={entries} />
      ) : (
        <Card className="shadow-card">
          <CardContent className="p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <Lock className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
              <div>
                <h3 className="font-semibold">Advanced analytics</h3>
                <p className="text-sm text-muted-foreground max-w-lg">
                  Get 6-month trends, vendor spend breakdowns, uncategorized rate over time,
                  full scan history, and sync status per accounting platform.
                </p>
              </div>
            </div>
            <Button onClick={() => navigate("/pricing")}>Upgrade to Professional</Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
};

export default AnalyticsTab;

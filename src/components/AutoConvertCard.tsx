import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { ArrowLeftRight, Loader2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useConvertTo } from "@/hooks/useConvertTo";
import { useToast } from "@/hooks/use-toast";
import { CURRENCIES, currencyName, currencyWords } from "@/lib/currency";
import { updateLedgerNow } from "@/lib/ledger-refresh";

/** Settings: show every amount in one currency, or keep currencies apart (the default). */
const AutoConvertCard = () => {
  const { convertTo, loading, save } = useConvertTo();
  const { toast } = useToast();
  const [currency, setCurrency] = useState("USD");
  const [busy, setBusy] = useState(false);
  const { hash } = useLocation();
  const card = useRef<HTMLDivElement>(null);

  // The link in Analytics points straight here.
  useEffect(() => {
    if (hash === "#currencies") card.current?.scrollIntoView({ block: "center" });
  }, [hash, loading]);

  useEffect(() => {
    if (convertTo) setCurrency(convertTo);
  }, [convertTo]);

  const change = async (to: string | null) => {
    if (busy) return;
    setBusy(true);
    const saved = await save(to);
    if (!saved) {
      setBusy(false);
      toast({ title: "Not saved", description: "Your currency setting wasn't changed. Please try again.", variant: "destructive" });
      return;
    }
    const updated = await updateLedgerNow();
    setBusy(false);
    toast(!to
      ? { title: "Auto-convert is off", description: "Each currency is shown separately again." }
      : updated
      ? { title: `Showing everything in ${currencyWords(to)}`, description: "Your original amounts are kept." }
      : { title: "Saved, but not converted yet", description: "We couldn't update your amounts just now. Open Analytics and press Refresh log to try again." });
  };

  return (
    <Card ref={card} className="shadow-card">
      <CardHeader>
        <CardTitle className="text-lg">Currencies</CardTitle>
        <CardDescription>By default, each currency has its own totals, and they are never added together.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <ArrowLeftRight className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            <div>
              <Label htmlFor="auto-convert" className="text-base font-medium">Auto-convert currencies</Label>
              <p className="text-sm text-muted-foreground">
                Shows receipts and invoices in one currency, including the ones you already have. Each is converted at the exchange rate for its own date.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {busy && <Loader2 className="h-4 w-4 animate-spin text-primary" aria-label="Updating" />}
            <Switch id="auto-convert" checked={Boolean(convertTo)} disabled={loading || busy} onCheckedChange={(on) => void change(on ? currency : null)} />
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="auto-convert-to">Convert to</Label>
          <Select value={currency} disabled={loading || busy} onValueChange={(c) => { setCurrency(c); if (convertTo) void change(c); }}>
            <SelectTrigger id="auto-convert-to"><SelectValue /></SelectTrigger>
            <SelectContent className="max-h-72">
              {CURRENCIES.map((c) => <SelectItem key={c} value={c}>{currencyName(c)} ({c})</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <p className="text-sm text-muted-foreground">
          Only the Dashboard changes. Your Google Sheet, Xero and QuickBooks keep the original amounts. Rates come from the European Central Bank where it publishes one, and your bank's rate may differ slightly.
        </p>
      </CardContent>
    </Card>
  );
};

export default AutoConvertCard;

import { Button } from "@/components/ui/button";
import { formatMoney, type Shown } from "@/lib/currency";

export interface Amount {
  currency: string;
  value: number;
}

/** One amount per currency, each on its own line: amounts in different currencies are never added together. */
export const Amounts = ({ list, usual, one, several, tone, digits }: {
  list: Amount[];
  /** Currency for a total of zero. */
  usual: string;
  /** Text size for one amount, and for more than one. */
  one: string;
  several: string;
  tone?: (value: number) => string;
  digits?: number;
}) => (
  <div className={`font-semibold tabular-nums ${list.length > 1 ? several : one}`}>
    {(list.length ? list : [{ currency: usual, value: 0 }]).map((a) => (
      <div key={a.currency} className={tone?.(a.value)}>
        {formatMoney(a.value, a.currency, digits === undefined ? {} : { minimumFractionDigits: digits, maximumFractionDigits: digits })}
      </div>
    ))}
  </div>
);

/** What was printed on the document, under an amount that was converted. */
export const OriginalAmount = ({ original }: { original?: Shown["original"] }) =>
  original ? (
    <span className="block text-xs font-normal text-muted-foreground">
      from {formatMoney(original.amount, original.currency)}
    </span>
  ) : null;

/** Chooses which currency the charts below show. Nothing to choose with only one. */
export const CurrencyPicker = ({ currencies, value, onChange }: { currencies: string[]; value: string; onChange: (currency: string) => void }) =>
  currencies.length > 1 ? (
    <div role="group" aria-label="Currency shown in the charts" className="flex flex-wrap items-center gap-2">
      <span className="text-sm">Show charts in</span>
      {currencies.map((c) => (
        <Button key={c} size="sm" variant={c === value ? "default" : "outline"} aria-pressed={c === value} onClick={() => onChange(c)}>
          {c}
        </Button>
      ))}
    </div>
  ) : null;

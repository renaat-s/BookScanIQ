// Exchange rates for showing every total in one currency. Only for display: the sheet, Xero and QuickBooks keep the original amount.
// Each document uses the rate of its own date, so a total never changes later. Only currency codes and dates are sent out.

export interface Need { date: string; currency: string }
/** One unit of the document's currency in the chosen one, and the day that rate was published. */
export interface Rate { rate: number; on: string }

const SOURCE = "https://api.frankfurter.dev/v2/rates";
/** No rates are published at weekends and on some holidays: the last one before then counts. */
const LOOK_BACK = 10;
const day = (iso: string, plus: number) => new Date(Date.parse(iso + "T00:00:00Z") + plus * 86400000).toISOString().slice(0, 10);
const keyOf = (n: Need) => `${n.date}|${n.currency}`;

/** Rates for one euro, by currency and day. */
type Table = Map<string, Map<string, number>>;
async function fetchTable(from: string, to: string, currencies: string[], official: boolean): Promise<Table> {
  const table: Table = new Map();
  if (!currencies.length) return table;
  const res = await fetch(`${SOURCE}?from=${from}&to=${to}&base=EUR&quotes=${currencies.join(",")}${official ? "&providers=ECB" : ""}`, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`rates ${res.status}`);
  for (const r of await res.json()) {
    if (!(Number(r?.rate) > 0)) continue;
    if (!table.has(r.quote)) table.set(r.quote, new Map());
    table.get(r.quote)!.set(r.date, Number(r.rate));
  }
  return table;
}

/** Both sides must come from the same day and the same source. */
function rateFrom(table: Table, need: Need, to: string): Rate | null {
  const perEuro = (currency: string, on: string) => (currency === "EUR" ? 1 : table.get(currency)?.get(on));
  for (let back = 0; back <= LOOK_BACK; back++) {
    const on = day(need.date, -back), a = perEuro(need.currency, on), b = perEuro(to, on);
    if (a && b) return { rate: b / a, on };
  }
  return null;
}

/**
 * The rate for each date and currency: the European Central Bank's, or other published ones for currencies it doesn't cover.
 * One that can't be found is left out, and that amount stays in its own currency. Never a guess.
 */
export async function ratesTo(to: string, needs: Need[], today = new Date().toISOString().slice(0, 10)): Promise<(date: string, currency: string) => Rate | null> {
  const found = new Map<string, Rate>(), months = new Map<string, Map<string, Need>>();
  for (const n of needs) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(n.date) || n.currency === to || n.date > today) continue;
    const month = n.date.slice(0, 7);
    months.set(month, (months.get(month) ?? new Map()).set(keyOf(n), n));
  }
  const queue = [...months.values()].map((m) => [...m.values()]);
  await Promise.all(Array.from({ length: Math.min(6, queue.length) }, async () => {
    for (let list: Need[] | undefined; (list = queue.shift()); ) {
      const dates = list.map((n) => n.date).sort(), from = day(dates[0], -LOOK_BACK), until = dates[dates.length - 1];
      for (const official of [true, false]) {
        const missing: Need[] = list.filter((n) => !found.has(keyOf(n)));
        if (!missing.length) break;
        try {
          const table = await fetchTable(from, until, [...new Set([to, ...missing.map((n) => n.currency)])].filter((c) => c !== "EUR"), official);
          for (const n of missing) { const r = rateFrom(table, n, to); if (r) found.set(keyOf(n), r); }
        } catch (e) {
          console.error("exchange rates", e instanceof Error ? e.message : e);
          // Trying the second source after a failure of the first would mix them up depending on the day.
          break;
        }
      }
    }
  }));
  return (date, currency) => found.get(`${date}|${currency}`) ?? null;
}

/** Every total in the user's chosen currency; null when they keep currencies apart. */
export async function chosenCurrency(admin: any, userId: string): Promise<string | null> {
  const { data, error } = await admin.from("profiles").select("convert_to").eq("user_id", userId).maybeSingle();
  if (error) throw new Error(`profile error: ${error.message}`);
  return data?.convert_to ?? null;
}

/** Stores the rate next to each entry that still needs one. The entry's own amount and currency are never touched. */
export async function saveRates(admin: any, userId: string, to: string): Promise<void> {
  const groups = new Map<string, Need>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await admin.from("ledger_entries").select("id, entry_date, currency, display_from, display_to").eq("user_id", userId).order("id").range(from, from + 999);
    if (error) throw new Error(`ledger read error: ${error.message}`);
    for (const e of data ?? []) {
      if (!e.entry_date || !e.currency || e.currency === to || (e.display_to === to && e.display_from === e.currency)) continue;
      const need = { date: e.entry_date, currency: e.currency };
      groups.set(keyOf(need), need);
    }
    if ((data ?? []).length < 1000) break;
  }
  const rate = await ratesTo(to, [...groups.values()]), queue = [...groups.values()];
  await Promise.all(Array.from({ length: Math.min(8, queue.length) }, async () => {
    for (let n: Need | undefined; (n = queue.shift()); ) {
      const r = rate(n.date, n.currency);
      if (!r) continue;
      const { error } = await admin.from("ledger_entries").update({ display_from: n.currency, display_to: to, display_rate: r.rate, display_rate_date: r.on })
        .eq("user_id", userId).eq("entry_date", n.date).eq("currency", n.currency);
      if (error) throw new Error(`rate save error: ${error.message}`);
    }
  }));
}

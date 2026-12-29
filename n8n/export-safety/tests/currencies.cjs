// Currency signs, exchange rates and converted amounts. Usage: node currencies.cjs
const path = require("path"), fs = require("fs"), repo = path.join(__dirname, "../../.."), esbuild = require(path.join(process.env.TOOLS || path.join(repo, "node_modules"), "esbuild"));
const load = (file) => {
  const { outputFiles } = esbuild.buildSync({ entryPoints: [path.join(repo, file)], bundle: true, write: false, format: "cjs", platform: "node", alias: { "@": path.join(repo, "src") } });
  const m = { exports: {} }; new Function("module", "exports", outputFiles[0].text)(m, m.exports); return m.exports;
};
const { statedCurrency, CURRENCY_CODES } = load("supabase/functions/_shared/currencies.ts"), { ratesTo } = load("supabase/functions/_shared/exchange.ts"), C = load("src/lib/currency.ts");
let failed = 0;
const is = (name, got, want) => { const pass = JSON.stringify(got) === JSON.stringify(want); if (!pass) failed++; console.log(pass ? "PASS" : "FAIL", name, pass ? "" : JSON.stringify([got, want])); };

for (const [raw, want, usual] of [["₩ 33,200", "KRW"], ["￦33,200", "KRW"], ["33,200원", "KRW"], ["₺1.250,00", "TRY"], ["500.000 ₫", "VND"], ["₪80", "ILS"], ["₦5,000", "NGN"], ["฿120", "THB"], ["₱300", "PHP"], ["25 zł", "PLN"],
  ["£6.66", "GBP"], ["12,50 €", "EUR"], ["$20.00 USD", "USD"], ["$5", "USD"], ["$5", "AUD", "AUD"], ["A$5", "AUD"], ["¥900", "JPY"], ["KRW 33200", "KRW"], ["100 kr", null], ["Rs 100", null], ["33,200", null], ["", null], [null, null]])
  is(`"${raw}" is ${want}`, statedCurrency(raw, usual), want);
is("the app and the server read signs the same way", ["₩1", "$1", "€1", "1"].map((x) => C.statedCurrency(x)), ["KRW", "USD", "EUR", null]);
is("every currency we can read can be chosen, once", [...C.CURRENCIES].sort(), [...new Set(CURRENCY_CODES)].sort());
is("won has no decimals, pounds have two", [C.formatMoney(33200, "KRW"), C.formatMoney(20, "GBP")].map((s) => /\.\d/.test(s)), [false, true]);
const sql = fs.readFileSync(path.join(repo, "supabase/migrations/20261229180000_one_currency.sql"), "utf8");
is("the one-off correction uses the same signs", [...sql.matchAll(/\('([^']+)','([A-Z]{3})'\)/g)].filter(([, sign, code]) => statedCurrency(sign + "5") !== code), []);

const stored = { currency: "KRW", display_from: "KRW", display_to: "GBP", display_rate: "0.0006", display_rate_date: "2023-06-23" };
is("a converted amount keeps the original beside it", C.shownIn(33200, "KRW", "GBP", stored), { amount: 19.92, currency: "GBP", original: { amount: 33200, currency: "KRW", rateDate: "2023-06-23" } });
is("off: nothing is converted", C.shownIn(33200, "KRW", null, stored), { amount: 33200, currency: "KRW" });
is("a rate for another chosen currency isn't used", C.shownIn(33200, "KRW", "USD", stored), { amount: 33200, currency: "KRW" });
is("a rate from before the currency was corrected isn't used", C.shownIn(33200, "KRW", "GBP", { ...stored, display_from: "JPY" }), { amount: 33200, currency: "KRW" });

(async () => {
  let asked = [], answer;
  globalThis.fetch = async (u) => { asked.push(String(u)); return answer(new URL(u)); };
  const table = { ECB: { "2023-06-23": { KRW: 1425.92, GBP: 0.85479 }, "2023-06-16": { USD: 1.09, GBP: 0.85 } }, any: { "2023-06-23": { VND: 25600, GBP: 0.86 } } };
  const good = (u) => { const q = u.searchParams, src = table[q.get("providers") ?? "any"]; return Response.json(Object.entries(src).filter(([d]) => d >= q.get("from") && d <= q.get("to")).flatMap(([date, r]) => q.get("quotes").split(",").filter((c) => r[c]).map((quote) => ({ date, base: "EUR", quote, rate: r[quote] })))); };
  answer = good;
  let rate = await ratesTo("GBP", [{ date: "2023-06-23", currency: "KRW" }, { date: "2023-06-18", currency: "USD" }, { date: "2023-06-23", currency: "VND" }, { date: "2023-06-23", currency: "EUR" }, { date: "2023-06-23", currency: "GBP" }], "2026-12-29");
  is("₩33,200 on 23 June 2023 is £19.90", Math.round(33200 * rate("2023-06-23", "KRW").rate * 100) / 100, 19.9);
  is("a Sunday uses Friday's rate, and says so", rate("2023-06-18", "USD"), { rate: 0.85 / 1.09, on: "2023-06-16" });
  is("a currency the central bank doesn't cover uses the second source on both sides", rate("2023-06-23", "VND"), { rate: 0.86 / 25600, on: "2023-06-23" });
  is("euros need no table of their own", rate("2023-06-23", "EUR").rate, 0.85479);
  is("the chosen currency itself is never converted", rate("2023-06-23", "GBP"), null);
  is("one month takes at most two requests, holding only dates and currency codes", asked.length === 2 && asked.every((u) => /^https:\/\/api\.frankfurter\.dev\/v2\/rates\?from=[\d-]+&to=[\d-]+&base=EUR&quotes=[A-Z,]+(&providers=ECB)?$/.test(u)), true);
  asked = [];
  rate = await ratesTo("GBP", [{ date: "2027-02-01", currency: "KRW" }, { date: "", currency: "KRW" }, { date: "2020-01-05", currency: "KRW" }], "2026-12-29");
  is("no rate for a future date, no date, or a day nobody published", [rate("2027-02-01", "KRW"), rate("", "KRW"), rate("2020-01-05", "KRW")], [null, null, null]);
  for (const [name, bad] of [["an outage", () => { throw new Error("down"); }], ["an error answer", () => Response.json({}, { status: 500 })], ["an answer that isn't a list", () => Response.json({ a: 1 })]]) {
    answer = bad; const log = console.error; console.error = () => {};
    rate = await ratesTo("GBP", [{ date: "2023-06-23", currency: "KRW" }], "2026-12-29"); console.error = log;
    is(`${name} means no rate, not a wrong one`, rate("2023-06-23", "KRW"), null);
  }
  console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);
})();

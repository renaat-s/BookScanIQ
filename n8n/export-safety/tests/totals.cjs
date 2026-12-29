// Totals and spending alerts: each currency is handled on its own. Usage: node totals.cjs
const path = require("path"), repo = path.join(__dirname, "../../.."), esbuild = require(path.join(process.env.TOOLS || path.join(repo, "node_modules"), "esbuild"));
const load = (file) => {
  const { outputFiles } = esbuild.buildSync({ entryPoints: [path.join(repo, file)], bundle: true, write: false, format: "cjs", platform: "node", alias: { "@": path.join(repo, "src") } });
  const m = { exports: {} }; new Function("module", "exports", outputFiles[0].text)(m, m.exports); return m.exports;
};
const C = load("src/lib/currency.ts"), { findAnomalies } = load("src/lib/anomaly-detection.ts");
let failed = 0;
const is = (name, got, want) => { const pass = JSON.stringify(got) === JSON.stringify(want); if (!pass) failed++; console.log(pass ? "PASS" : "FAIL", name, pass ? "" : JSON.stringify([got, want])); };
const e = (type, amount, currency) => ({ type, amount, currency });
const T = (list) => C.totalsByCurrency(list).map((t) => [t.currency, t.income, t.expense, t.net]);

is("one currency adds up as before", T([e("income", 50, "GBP"), e("expense", 20, "GBP"), e("expense", 5, "GBP")]), [["GBP", 50, 25, 25]]);
is("pounds and dollars are never added together", T([e("expense", 18, "GBP"), e("expense", 10.12, "USD"), e("expense", 8.99, "GBP")]), [["GBP", null, 26.99, -26.99], ["USD", null, 10.12, -10.12]]);
is("the most used currency comes first, then by name", T([e("expense", 1, "USD"), e("expense", 1, "EUR"), e("income", 1, "GBP"), e("income", 1, "GBP")]).map((t) => t[0]), ["GBP", "EUR", "USD"]);
is("uncategorized amounts are left out", T([e("uncategorized", 99, "EUR"), e("income", 5, "GBP")]), [["GBP", 5, null, 5]]);
is("nothing gives no totals", T([]), []);
is("spelling of the code doesn't split a currency", T([e("income", 1, "gbp"), e("income", 2, " GBP ")]), [["GBP", 3, null, 3]]);
is("amounts sent as text are added as numbers", T([e("income", "1.50", "GBP"), e("income", "2.25", "GBP")]), [["GBP", 3.75, null, 3.75]]);
is("in and out by the same amount is exactly zero", T([e("income", 0.3, "GBP"), e("expense", 0.1, "GBP"), e("expense", 0.2, "GBP")])[0][3], 0);
is("a total of zero is still shown", T([e("income", 5, "USD"), e("income", -5, "USD")]), [["USD", 0, null, 0]]);
is("only currencies with income appear under income", C.amountsOf(C.totalsByCurrency([e("income", 5, "USD"), e("expense", 2, "GBP")]), "income"), [{ currency: "USD", value: 5 }]);
is("value on hold is per currency, whatever the type", C.sumByCurrency([e("uncategorized", 3, "GBP"), e("expense", 2, "GBP"), e("income", 4, "USD")]), [{ currency: "GBP", value: 5 }, { currency: "USD", value: 4 }]);

const now = new Date(2026, 11, 20); let id = 0;
const spend = (month, amount, currency) => ({ id: "e" + ++id, type: "expense", vendor: "Acme", amount, currency, entry_date: `2026-${month}-10` });
const alerts = (list) => findAnomalies(list, now);
const usual = [spend("09", 50, "GBP"), spend("10", 50, "GBP"), spend("11", 50, "GBP"), spend("12", 50, "GBP")];
is("a jump in one currency still raises an alert, with the same key as before", alerts([...usual, spend("12", 300, "GBP")]).map((a) => a.key).filter((k) => k.includes("vendor")), ["anomaly-vendor-2026-12:Acme"]);
is("spending in another currency can't raise a false one", alerts([...usual, spend("12", 300, "USD")]), []);
const both = alerts([...usual, spend("12", 300, "GBP"), spend("12", 10, "USD")]).filter((a) => a.key.includes("vendor"));
is("with two currencies the alert counts only its own", both.map((a) => [a.key, /£350\.00/.test(a.reason), a.entries.every((x) => x.currency === "GBP")]), [["anomaly-vendor-2026-12:Acme|GBP", true, true]]);
console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);

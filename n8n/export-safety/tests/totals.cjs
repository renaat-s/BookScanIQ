// Analytics totals: each currency is added up on its own. Usage: node totals.cjs
const path = require("path"), repo = path.join(__dirname, "../../.."), esbuild = require(path.join(process.env.TOOLS || path.join(repo, "node_modules"), "esbuild"));
const { outputFiles } = esbuild.buildSync({ entryPoints: [path.join(repo, "src/lib/currency.ts")], bundle: true, write: false, format: "cjs", platform: "node" });
const m = { exports: {} }; new Function("module", "exports", outputFiles[0].text)(m, m.exports);
let failed = 0;
const is = (name, got, want) => { const pass = JSON.stringify(got) === JSON.stringify(want); if (!pass) failed++; console.log(pass ? "PASS" : "FAIL", name, pass ? "" : JSON.stringify([got, want])); };
const e = (type, amount, currency) => ({ type, amount, currency });
const T = (list) => m.exports.totalsByCurrency(list).map((t) => [t.currency, t.income, t.expense, t.net]);

is("one currency adds up as before", T([e("income", 50, "GBP"), e("expense", 20, "GBP"), e("expense", 5, "GBP")]), [["GBP", 50, 25, 25]]);
is("pounds and dollars are never added together", T([e("expense", 18, "GBP"), e("expense", 10.12, "USD"), e("expense", 8.99, "GBP")]), [["GBP", null, 26.99, -26.99], ["USD", null, 10.12, -10.12]]);
is("the most used currency comes first, then by name", T([e("expense", 1, "USD"), e("expense", 1, "EUR"), e("income", 1, "GBP"), e("income", 1, "GBP")]).map((t) => t[0]), ["GBP", "EUR", "USD"]);
is("uncategorized amounts are left out", T([e("uncategorized", 99, "EUR"), e("income", 5, "GBP")]), [["GBP", 5, null, 5]]);
is("nothing gives no totals", T([]), []);
is("spelling of the code doesn't split a currency", T([e("income", 1, "gbp"), e("income", 2, " GBP ")]), [["GBP", 3, null, 3]]);
is("amounts sent as text are added as numbers", T([e("income", "1.50", "GBP"), e("income", "2.25", "GBP")]), [["GBP", 3.75, null, 3.75]]);
is("in and out by the same amount is exactly zero", T([e("income", 0.3, "GBP"), e("expense", 0.1, "GBP"), e("expense", 0.2, "GBP")])[0][3], 0);
is("a total of zero is still shown", T([e("income", 5, "USD"), e("income", -5, "USD")]), [["USD", 0, null, 0]]);
console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);

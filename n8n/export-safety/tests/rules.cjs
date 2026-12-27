// Quick checks of the plain rules. Usage: TOOLS=<node_modules with esbuild> node rules.cjs
const path = require("path"), assert = require("assert");
const esbuild = require(path.join(process.env.TOOLS || path.join(__dirname, "../../../node_modules"), "esbuild"));
const { outputFiles } = esbuild.buildSync({ entryPoints: [path.join(__dirname, "../../../supabase/functions/_shared/export-rules.ts")], bundle: true, format: "cjs", write: false });
const m = { exports: {} }; new Function("module", "exports", outputFiles[0].text)(m, m.exports);
const { statedCurrency, parseMoney, docKey, exportRef, matchExisting, sheetAmount, sheetRange } = m.exports;
for (const [raw, want] of [["£120.00", 120], ["$20.00 USD", 20], ["1,234.56", 1234.56], ["1.234,56 €", 1234.56], ["1 234,56", 1234.56], ["12,50", 12.5], ["R1 200", 1200], [20.1, 20.1], ["1,234", 1234], ["1.234", null], ["-5.00", null], ["(5.00)", null], ["0", null], ["", null], [null, null], ["10 or 20", null], ["£", null]]) assert.strictEqual(parseMoney(raw), want, `amount ${raw}`);
for (const [raw, want, def] of [["£1", "GBP"], ["10", null], ["$20.00 USD", "USD"], ["$5", "USD"], ["$5", "AUD", "AUD"], ["A$5", "AUD"], ["US$5", "USD", "AUD"], ["€5", "EUR"], ["R120", "ZAR"], ["CHF 5", "CHF"], [null, null], ["R$5", "BRL"]]) assert.strictEqual(statedCurrency(raw, def), want, `currency ${raw}`);
for (const [raw, want] of [["£6.66", 6.66], ["12,50", 12.5], ["-12,50 €", 12.5], ["1.234,56", 1234.56], ["$1,234.56", 1234.56], ["(5.00)", 5], ["0.00", 0], ["", 0], [null, 0], ["n/a", 0]]) assert.strictEqual(sheetAmount(raw), want, `sheet amount ${raw}`);
assert.strictEqual(decodeURIComponent(sheetRange("Bob's 2026/27", "A1:B2")), "'Bob''s 2026/27'!A1:B2");
assert.ok(!sheetRange("2026/27", "A1").includes("/"));
const d = { fileId: "abcdefghijklmnop", vendor: "Resend Inc", number: "Z9-3", amount: 20, type: "income" };
assert.notStrictEqual(docKey(d), docKey({ ...d, type: "expense" }));
assert.strictEqual(docKey({ ...d, number: "n/a" }), "file:abcdefghijklmnop");
assert.strictEqual(exportRef("N/A", d.fileId), "BSQ-efghijklmnop");
assert.strictEqual(exportRef("INV/001", d.fileId), "INV/001");
assert.strictEqual(matchExisting(d, [{ id: 1, total: 21, vendor: "Resend" }]), null);
assert.strictEqual(matchExisting(d, [{ id: 1, total: "20.00", vendor: "resend (supplier)" }]).id, 1);
console.log("RULES PASSED");

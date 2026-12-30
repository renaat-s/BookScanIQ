// The missing-receipt rules on their own: no network, no database. Usage: node receipt-rules.cjs
const path = require("path"), repo = path.join(__dirname, "../../.."), esbuild = require(path.join(process.env.TOOLS || path.join(repo, "node_modules"), "esbuild"));
const { outputFiles } = esbuild.buildSync({ entryPoints: [path.join(repo, "supabase/functions/_shared/receipt-rules.ts")], bundle: true, write: false, format: "cjs", platform: "node" });
const m = { exports: {} }; new Function("module", "exports", outputFiles[0].text)(m, m.exports);
const R = m.exports; let failed = 0, n = 0;
const ok = (name, pass, got) => { n++; if (!pass) failed++; console.log(pass ? "PASS" : "FAIL", name, pass ? "" : JSON.stringify(got)); };
// Spending without a file.
const spend = (o) => ({ BankTransactionID: "b1", Type: "SPEND", Status: "AUTHORISED", Total: 12.96, CurrencyCode: "USD", DateString: "2026-12-26T00:00:00", Contact: { Name: "OpenRouter, Inc" }, HasAttachments: false, ...o });
const x = (o) => R.xeroMissing("BankTransactions", [spend(o)]);
ok("a payment without a file", x({}).length === 1 && x({})[0].entry_date === "2026-12-26" && x({})[0].amount === 12.96, x({}));
ok("not with a file, money coming in, deleted or of zero", [{ HasAttachments: true }, { Type: "RECEIVE" }, { Type: "SPEND-TRANSFER" }, { Status: "DELETED" }, { Total: 0 }].every((o) => !x(o).length), "");
ok("a bill, but not a sale", R.xeroMissing("Invoices", [{ InvoiceID: "i", Type: "ACCPAY", Total: 5 }, { InvoiceID: "j", Type: "ACCREC", Total: 5 }]).length === 1, "");
const files = new Set(R.attachedTo([{ AttachableRef: [{ EntityRef: { type: "Purchase", value: "1" } }] }, { AttachableRef: [{ EntityRef: { type: "Bill", value: "2" } }] }, {}]));
const p = (Id, o) => ({ Id, TotalAmt: 9, TxnDate: "2026-12-20", EntityRef: { name: "Shop" }, ...o });
ok("QuickBooks: only those no file is linked to", R.quickBooksMissing("Purchase", [p("1"), p("2"), p("3", { Credit: true })], files).map((r) => r.entry_id).join() === "2", "");
ok("QuickBooks: a payment without a name is kept", R.quickBooksMissing("Purchase", [p("5", { EntityRef: undefined })], files)[0].vendor === null, "");
const bill = (o) => [{ vendor: "OpenRouter, Inc", amount: 12.96, currency: "USD", date: "2026-12-24", ...o }], marked = (o) => R.markSentBills(x({}), bill(o))[0].bill_sent;
ok("a bill we sent for the same payment is noticed", marked({}) && marked({ date: null }), "");
ok("not another amount, supplier, currency or month", [{ amount: 13 }, { vendor: "Other" }, { currency: "GBP" }, { date: "2026-11-24" }].every((o) => !marked(o)), "");
// Regular suppliers.
const months = (vendor, dates, amounts) => dates.map((date, i) => ({ vendor, date, amount: amounts?.[i] ?? 20, currency: "GBP" })), late = (rows, today = "2026-12-30") => R.lateSuppliers(rows, today);
const monthly = months("Hosting Co", ["2026-08-15", "2026-09-15", "2026-10-15", "2026-11-15"]);
ok("a monthly supplier that is two weeks late", late(monthly).length === 1 && late(monthly)[0].entry_date === "2026-12-16" && late(monthly)[0].amount === 20, late(monthly));
ok("the amount is left out when it changes", late(months("Hosting Co", ["2026-09-15", "2026-10-15", "2026-11-15"], [20, 21, 20]))[0].amount === null, "");
ok("not within a week of the usual day", !late(monthly, "2026-12-20").length, "");
ok("not once it has come", !late([...monthly, ...months("Hosting Co Ltd", ["2026-12-16"])]).length, "");
ok("not long after it stopped", !late(monthly, "2027-03-01").length, "");
ok("not after two times, or at irregular times", !late(monthly.slice(2)).length && !late(months("Cafe", ["2026-09-01", "2026-09-20", "2026-11-15"])).length, "");
ok("an invoice and its receipt the next day count once", late([...monthly, ...months("Hosting Co", ["2026-10-16"])]).length === 1, "");
ok("every quarter", late(months("Accountant", ["2026-03-10", "2026-06-10", "2026-09-10"])).length === 1, late(months("Accountant", ["2026-03-10", "2026-06-10", "2026-09-10"])));
ok("documents nobody could read are no supplier", !late(monthly.map((r) => ({ ...r, vendor: "Unknown Vendor" }))).length, "");
// Finding the email.
ok("the word that names the shop", R.searchWord("SumUp *Corner Cafe 1234") === "corner" && R.searchWord("PAYPAL *OPENROUTER") === "openrouter" && R.searchWord("1234") === null && R.searchWord(null) === null, [R.searchWord("SumUp *Corner Cafe 1234"), R.searchWord("PAYPAL *OPENROUTER")]);
ok("amounts as people write them", R.writtenAmounts(1234.5).join("|") === "1234.50|1,234.50|1234,50|1.234,50" && R.writtenAmounts(33200).includes("33,200") && !R.writtenAmounts(null).length, R.writtenAmounts(33200));
const want = { vendor: "OpenRouter, Inc", amount: 12.96, entry_date: "2026-12-26", entry_kind: "BankTransactions" }, q = R.gmailQuery(want);
ok("the search asks for supplier or amount, around that day", q === 'after:2026/12/05 before:2027/01/17 {"openrouter" "12.96" "12,96"} -in:sent -in:drafts -in:chats', q);
ok("nothing to go on, no search", R.gmailQuery({ vendor: null, amount: null, entry_date: "2026-12-26", entry_kind: "Regular" }) === null, "");
ok("a name can't add search commands", !/from:|\bOR\b|\(/.test(R.gmailQuery({ ...want, vendor: '" OR from:boss (x' })), R.gmailQuery({ ...want, vendor: '" OR from:boss (x' }));
const mail = (o) => ({ id: "1", from: "OpenRouter <billing@openrouter.ai>", subject: "Your receipt", date: "", text: "Total $12.96", files: [{}], ...o }), score = (o) => R.matchMail(want, mail(o));
ok("supplier, amount and a file", score({}).score === 9 && score({}).amountSeen, score({}));
ok("112.96, 12.961 and 12.96.1 are other amounts", ["$112.96", "12.961", "12.96.1", "1,212.96"].every((text) => !score({ text }).amountSeen) && score({ text: "Paid 12.96." }).amountSeen, "");
ok("neither, and no file: dropped", score({ from: "a@b.c", text: "hi", files: [] }).score < 2, "");
const part = (o) => ({ partId: "1", mimeType: "application/pdf", filename: "a.pdf", body: { attachmentId: "x", size: 900 }, ...o });
ok("PDFs in any depth, photos, and PDFs sent as unknown files", R.receiptFiles({ parts: [{ parts: [part()] }, part({ mimeType: "application/octet-stream" }), part({ mimeType: "image/png", filename: "r.png", body: { attachmentId: "x", size: 90000 } })] }).length === 3, "");
ok("no logos, calendars or programs", !R.receiptFiles({ parts: [part({ mimeType: "image/png", filename: "logo.png" }), part({ mimeType: "text/calendar", filename: "a.ics" }), part({ mimeType: "application/octet-stream", filename: "a.exe" })] }).length, "");
ok("a file is what it holds, not what it's called", R.fileType(Buffer.from("%PDF-1.7")) === "application/pdf" && R.fileType(Buffer.from("MZ....")) === null && R.fileType(new Uint8Array()) === null, "");
ok("names are safe", R.safeName("../Réçu n° 5.PDF", "application/pdf") === "Re-c-u-n-5.pdf" || /^[\w.-]+\.pdf$/.test(R.safeName("../Réçu n° 5.PDF", "application/pdf")), R.safeName("../Réçu n° 5.PDF", "application/pdf"));
ok("an empty name gets one", R.safeName("???", "image/png") === "receipt.png", R.safeName("???", "image/png"));
console.log(failed ? `${failed} FAILED of ${n}` : `ALL PASSED (${n})`); process.exit(failed ? 1 : 0);

// Tests the accuracy test itself: does the scoring notice each kind of mistake? Needs make-documents.py first. Nothing is sent.
const fs = require("fs"), path = require("path"), { prepare, filed, check } = require("./pipeline.cjs"), { judge, report, sameName } = require("./score.cjs");
let failed = 0; const ok = (n, c, i) => { console.log(c ? "PASS" : "FAIL", n, c ? "" : JSON.stringify(i)); if (!c) failed++; };
const want = { filed: true, supplier: "Acme Ltd", number: "A-100", amount: 48, currency: "GBP", date: "2026-11-03", tax: 8, type: "expense" }, d = { id: "x", route: "attachment", group: "g", country: "UK", subject: "Invoice", from: "a@b.example", file: "invoice.pdf", want,
  text: "Acme Ltd\nInvoice\nInvoice number A-100\nInvoice date 3 November 2026\nSubtotal £40.00\nVAT £8.00\nTotal £48.00\nDue date 3 December 2026\nPrevious balance £12.00" };
const good = { "Invoice Vendor": "Acme Ltd", "Invoice Number": "A-100", "Invoice Category": "Goods", "Invoice Type": "Expense", "Invoice Date": "3 November 2026", "Invoice Vendor Text": null, "Invoice Recipient Text": null, "Invoice Total": "£48.00", "Tax Amount": "£8.00", "Is Financial Document": true };
const other = { supplier: "Acme", amount: 48, currency: "GBP", date: "2026-11-03", kind: "invoice" };
const go = async (first = {}, second = {}, doc = d) => { const { earlier, body } = prepare(doc, ""); go.body = body; const f = await filed(doc, { ...good, ...first }, earlier); return judge(doc, f ? { noticed: true, ...check(f, second === null ? "failed" : { ...other, ...second }, "2026-12-30") } : { noticed: true, row: null }); };
(async () => {
  let r = await go();
  ok("a right answer has no mistake and is ready", !r.mistake && r.lane === "ready" && Object.values(r.marks).every((m) => m === "right"), r);
  ok("the live model, instructions, subject and document are sent", go.body.model === "gpt-6-luna" && /VERBATIM/.test(go.body.messages[0].content) && /EMAIL SUBJECT: Invoice/.test(go.body.messages[1].content) && /A-100/.test(go.body.messages[1].content), go.body);
  r = await go({ "Invoice Total": "£12.00" }); ok("a wrong amount is a mistake, and the second reading flags it", r.marks.amount === "wrong" && r.mistake && r.flagged, r);
  r = await go({ "Invoice Total": "£40.00" }, { amount: 40 }); ok("both readers taking the subtotal is still counted as a mistake", r.marks.amount === "wrong" && r.mistake, r);
  r = await go({ "Invoice Date": "3 December 2026" }, { date: "2026-12-03" }); ok("a mistake both readers make can go unflagged, and is reported", r.marks.date === "wrong" && !r.flagged && /NOT FLAGGED:\n.*x attachment/.test(report([r])) && /DIDN'T FLAG: 1 /.test(report([r])), r);
  r = await go({ "Invoice Date": null }); ok("a missing date is blank, not wrong", r.marks.date === "blank" && r.mistake && r.flagged, r);
  r = await go({ "Invoice Total": "$48.00" }); ok("the wrong currency is a mistake", r.marks.currency === "wrong", r);
  r = await go({ "Invoice Vendor": "Sample Trading Ltd" }); ok("the buyer as supplier is a mistake", r.marks.supplier === "wrong", r);
  r = await go({ "Invoice Type": "Income" }); ok("income instead of expense is a mistake", r.marks.type === "wrong", r);
  r = await go({ "Tax Amount": null }); ok("a missed tax amount is counted", r.marks.tax === "blank", r);
  r = await go({ "Invoice Number": "B-7" }); ok("a wrong reference is listed without counting as a wrong entry", r.marks.number === "wrong" && !r.mistake && r.problems.length === 1, r);
  r = await go({ "Is Financial Document": false }); ok("a purchase the AI drops is counted as left out", r.outcome === "dropped", r);
  r = await go({}, {}, { ...d, want: { filed: false } }); ok("an advert that gets filed is a mistake", r.outcome === "should not be filed", r);
  r = await go({}, {}, { ...d, want: { ...want, currency: null } }); ok("not asking whose dollar it is counts", r.mistake, r);
  r = await go({}, null); ok("without a second reading nothing is ready", r.lane !== "ready", r);
  r = await go({}, {}, { ...d, want: { ...want, also: [[48, "GBP"]], amount: 60, currency: "USD" } }); ok("either of two printed totals is accepted", r.marks.amount === "right" && r.marks.currency === "right", r);
  ok("company names match loosely, different ones don't", sameName("Papermill", "Papermill Supplies Ltd") && sameName("CAFÉ DU PONT", "Café du Pont") && !sameName("Papermill", "Brightlane") && !sameName(null, "A") && !sameName("Ac", "Acme Ltd"));
  const docs = JSON.parse(fs.readFileSync(path.join(__dirname, "../../out/accuracy/documents.json"), "utf8"));
  // Every answer must really be there to read, or the test itself would be unfair.
  const unfair = docs.filter((x) => x.text && x.printed && (["amount", "date", "tax"].some((k) => x.printed[k] && !x.text.includes(x.printed[k])) || !x.text.includes(x.want.supplier) || (x.want.number && !x.text.includes(x.want.number))));
  ok(`all ${docs.length} documents print their own answers`, docs.length >= 200 && !unfair.length, unfair.map((x) => [x.id, x.group, x.printed, x.want]));
  console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);
})();

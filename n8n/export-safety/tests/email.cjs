// Checks the worker's email filter, its refund flag and the Analytics counting rule. No network. Usage: node email.cjs
const fs = require("fs"), path = require("path");
const wf = [].concat(JSON.parse(fs.readFileSync(path.join(__dirname, "../out/accuracy-fixes/Branch G Worker - accuracy fixes.json"), "utf8")))[0];
const js = (n) => wf.nodes.find((x) => x.name === n).parameters.jsCode;
let failed = 0;
const ok = (n, c, i) => { console.log(c ? "PASS" : "FAIL", n, c ? "" : JSON.stringify(i)); if (!c) failed++; };
const filter = (j) => new Function("$input", js("G7A Keyword Scanner"))({ all: () => [{ json: { ...j } }] })[0].json;
for (const [want, j] of [
  ["keyword_match", { subject: "Your receipt from Anthropic" }],
  ["attachment_name", { subject: "Hello", fileNames: ["Invoice-123.pdf"] }],
  ["amount_in_email", { subject: "Thanks!", html: "<style>x{}</style><p>Order total</p><b>&pound;14.50</b>" }],
  ["amount_in_email", { subject: "Your upgrade is confirmed", text: "You were charged $20.00 today" }],
  ["amount_in_email", { subject: "Thanks", text: "Order number: 8837261\nItems\nTotal: 12.00 EUR" }],
  ["amount_in_email", { subject: "All done", text: "Amount paid £1,200.00" }],
  ["payment_confirmed", { subject: "Your upgrade is confirmed", text: "Your payment went through and your new plan is ready." }],
  ["no_match", { subject: "Action needed", text: "Your payment did not go through. Update your card." }],
  ["no_match", { subject: "Winter Sale", html: "<p>£10 off everything. Free delivery on orders over £40.</p>" }],
  ["no_match", { subject: "Price update", text: "Plans start at $20/month" }],
  ["no_match", { subject: "Photo", fileNames: ["holiday.jpg", "logo.png"], text: "See you soon" }],
  ["no_match", { subject: "", text: "" }], ["no_match", {}],
]) { const r = filter(j); ok(`${want}: ${JSON.stringify(j).slice(0, 60)}`, r._classifiedBy === want && (r._classification === "FINANCIAL") === (want !== "no_match"), r._classifiedBy); }
const t = Date.now(); filter({ subject: "x", html: "<style>".repeat(3000) + "<".repeat(50000) + "total ".repeat(20000) }); ok("a hostile email cannot stall the scan", Date.now() - t < 3000, Date.now() - t);

const pack = (subject) => {
  const src = { json: { parentId: "p", attachmentId: null, subject }, binary: {} };
  const $ = (n) => ({ all: (b) => (n === "G14.5 Create HTML Archive" ? [src] : []) });
  return new Function("$input", "$", js("G20 Final Sub-Workflow Packaging"))({ all: () => [{ json: {} }] }, $)[0].json["Is Refund"];
};
for (const [s, w] of [["Your refund from Resend #3043", true], ["Credit note CN-1", true], ["We've refunded your order", true], ["Your receipt from Resend", false], ["Changes to our refund policy", false], ["Receipt for your non-refundable booking", false], ["", false]]) ok(`refund=${w}: ${s}`, pack(s) === w, pack(s));

const repo = path.join(__dirname, "../../.."), esbuild = require(path.join(process.env.TOOLS || path.join(repo, "node_modules"), "esbuild"));
const m = { exports: {} };
new Function("module", "exports", esbuild.transformSync(fs.readFileSync(path.join(repo, "src/lib/ledger.ts"), "utf8"), { loader: "ts", format: "cjs" }).code)(m, m.exports);
const e = (id, o) => ({ id, verified_present: false, entry_date: "2026-12-10", type: "expense", amount: 18, currency: "GBP", vendor: "Anthropic", drive_file_id: "f" + id, ...o });
const ids = (l) => m.exports.countedEntries(l).map((x) => x.id).join();
ok("document filed again counts once", ids([e(1), e(2, { verified_present: true, vendor: "anthropic " })]) === "2");
ok("row edited in the sheet counts once", ids([e(1, { amount: 81 }), e(2, { verified_present: true, drive_file_id: "f1" })]) === "2");
ok("history removed from the sheet still counts", ids([e(1), e(2, { verified_present: true, amount: 5 })]) === "1,2");
ok("two real payments in the sheet both count", ids([e(1, { verified_present: true }), e(2, { verified_present: true })]) === "1,2");
console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);

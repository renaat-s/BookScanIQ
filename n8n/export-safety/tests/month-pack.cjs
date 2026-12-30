// The month-end checklist and its download. Usage: node month-pack.cjs
const fs = require("fs"), os = require("os"), path = require("path"), { execFileSync } = require("child_process"), repo = path.join(__dirname, "../../.."), modules = process.env.TOOLS || path.join(repo, "node_modules"), esbuild = require(path.join(modules, "esbuild"));
const load = (file) => {
  const { outputFiles } = esbuild.buildSync({ entryPoints: [path.join(repo, file)], bundle: true, write: false, format: "cjs", platform: "node", alias: { "@": path.join(repo, "src") } });
  const m = { exports: {} }; new Function("module", "exports", "require", outputFiles[0].text)(m, m.exports, require); return m.exports;
};
const M = load("src/lib/month-pack.ts"), { buildWorkbook } = load("src/lib/month-workbook.ts"), XLSX = require(path.join(modules, "xlsx-js-style"));
let failed = 0;
const ok = (name, pass, got) => { if (!pass) failed++; console.log(pass ? "PASS" : "FAIL", name, pass ? "" : JSON.stringify(got)); };
const is = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), [got, want]);

let n = 0;
const E = (o = {}) => ({ id: "e" + ++n, entry_date: "2026-11-10", month: "2026-11", type: "expense", amount: 10, currency: "GBP", currency_assumed: false, vendor: "Alder", invoice_number: null, drive_file_id: "f" + n, verified_present: true, review_status: "approved", created_at: "2026-12-02T09:00:00Z", ...o });
const D = (file, o = {}) => ({ drive_file_id: file, document_date: "2026-11-10", created_at: "2026-12-02T09:00:00Z", filename: "a.pdf", tax_amount: null, ...o });
const I = (file, o = {}) => ({ doc: { drive_file_id: file, vendor: "Alder", amount: 10, filename: "a.pdf" }, currency: "GBP", lane: "needs_you", question: "correct", reason: "Look.", ...o });
const X = (file, o = {}) => ({ drive_file_id: file, platform: "xero", status: "posted", decision: null, decision_currency: null, reason: null, check_result: "ok", check_mark: null, accepted_mark: null, ...o });
const names = (p) => ({ xero: "Xero", quickbooks: "QuickBooks" })[p];
const build = (o = {}) => M.buildMonth({ month: "2026-11", today: "2026-12-30", entries: [], documents: [], items: [], exports: [], connected: ["xero"], exportsCheckedAt: "2026-12-30T10:00:00Z", receiptsCheckedAt: "2026-12-30T10:00:00Z", differences: [], unsent: [], missing: [], platformName: names, ...o });
const find = (p, key) => p.checks.find((c) => c.key === key), seen = (p, key) => find(p, key)?.findings.length;

is("months are listed newest first, across a new year", M.recentMonths("2027-01-31", 3), ["2027-01", "2026-12", "2026-11"]);
is("a month ends on the first of the next", [M.monthEnd("2026-12"), M.monthEnd("2027-02")], ["2027-01-01", "2027-03-01"]);

{
  const p = build({ entries: [E(), E({ entry_date: "2026-11-30" }), E({ entry_date: "2026-12-01" }), E({ entry_date: "2026-10-31" })] });
  is("only the month's own entries are in it, first and last day included", p.rows.length, 2);
  is("a clean month is ready", [p.open, p.checks.every((c) => c.state === "ok"), p.headline], [0, true, "Nothing needs you. This month is ready to send."]);
}
is("an old month offers no check that can't be done", find(build({ today: "2027-06-01" }), "receipts").again, false);
is("an empty month doesn't say it's ready", build({ receiptsCheckedAt: null }).headline, "There are no entries for this month.");
ok("a month that isn't over never says it's ready", /isn't over yet/.test(build({ month: "2026-12", entries: [E({ entry_date: "2026-12-03" })] }).headline) && !/ready/.test(build({ month: "2026-12", entries: [E({ entry_date: "2026-12-03" })] }).headline), "");
{
  const p = build({ entries: [E({ currency: "GBP", amount: 18 }), E({ currency: "USD", amount: 6 }), E({ type: "income", currency: "GBP", amount: 50 }), E({ type: "uncategorized", amount: 99 }), E({ currency: null, amount: 7 })] });
  is("currencies are never added together, and unsorted amounts are left out", p.totals.map((t) => [t.currency, t.income, t.expense]), [["GBP", 50, 18], ["USD", null, 6]]);
  is("an entry without a currency or type is named", seen(p, "unsorted"), 2);
}
{
  const gone = E({ drive_file_id: "g1", vendor: "Birch", verified_present: false }), copy = E({ drive_file_id: "g2", verified_present: false }), here = E({ drive_file_id: "g3" }), no = E({ drive_file_id: "g4", vendor: "Cedar", review_status: "rejected" });
  const p = build({ entries: [gone, copy, here, no], items: [I("g1"), I("g4")], documents: [D("g1"), D("g4")], exports: [X("g4", { status: "held" })] });
  is("removed and rejected entries are listed apart, and an old copy of a row isn't", [p.rows.length, p.leftOut.map((l) => l.entry.vendor).sort(), p.totals[0].expense], [1, ["Birch", "Cedar"], 10]);
  is("and nothing is asked about them", p.open, 0);
}
{
  const p = build({ entries: [E({ drive_file_id: "u1", entry_date: null, created_at: "2026-11-20T00:00:00Z" }), E({ drive_file_id: "u2", entry_date: null, created_at: "2026-12-20T00:00:00Z" })] });
  is("an entry without a date shows in the month it was filed", [p.rows.length, seen(p, "unsorted")], [1, 1]);
  is("unless the user has settled it", seen(build({ entries: [E({ drive_file_id: "u1", entry_date: null, created_at: "2026-11-20T00:00:00Z" })], items: [I("u1", { lane: "done", question: null })] }), "unsorted"), 0);
}
{
  const p = build({ entries: [E({ drive_file_id: "a" }), E({ drive_file_id: "b", type: "uncategorized" }), E({ drive_file_id: "c" })], items: [I("a", { question: "payment", reason: "New bank details." }), I("b", { question: "unreadable" }), I("c", { lane: "quick_look" }), I("z")], documents: [D("z", { document_date: "2026-10-01" })] });
  is("payment warnings and questions are told apart, once each, and only this month's", [seen(p, "payment"), seen(p, "questions"), seen(p, "unsorted")], [1, 1, 0]);
  is("something that couldn't be confirmed is a note, not a task", p.rows.find((r) => r.entry.drive_file_id === "c").notes, ["Look."]);
}
{
  const moved = build({ entries: [E({ drive_file_id: "m", entry_date: "2026-10-05" })], documents: [D("m")], items: [I("m")] });
  is("a document follows the date in the sheet", [moved.rows.length, seen(moved, "questions")], [0, 0]);
  is("a document that never reached the sheet still counts", seen(build({ documents: [D("lost")], items: [I("lost")] }), "questions"), 1);
}
{
  const p = build({ entries: [E({ drive_file_id: "h" }), E({ drive_file_id: "s" }), E({ drive_file_id: "a" }), E({ drive_file_id: "d", vendor: "Dogwood" }), E({ drive_file_id: "w", review_status: "pending" })],
    exports: [X("h", { status: "held", reason: "currency" }), X("s", { status: "held", decision: "skip" }), X("a", { status: "held", decision: "send" }), X("d", { check_result: "doubled", check_mark: "1", accepted_mark: "1" })],
    differences: [{ name: "Dogwood", money: null, text: "Twice.", file: "other-month" }] });
  is("what isn't sent is named, unless the user chose that", find(p, "accounts").findings.map((f) => f.file), ["h", "a"]);
  ok("an answered one says when it goes", /next nightly export/.test(find(p, "accounts").findings[1].text), "");
  is("each entry says where it stands", p.rows.map((r) => [r.entry.drive_file_id, r.accounts.xero]).sort(), [["a", "Not sent yet"], ["d", "Sent, may be entered twice (you said that's fine)"], ["h", "Not sent yet"], ["s", "You chose not to send it"], ["w", ""]]);
  is("waiting for approval is its own line", seen(p, "approval"), 1);
  is("without a connected service there is no line about one", find(build({ connected: [] }), "accounts"), undefined);
}
{
  const missing = [{ name: "Elm", money: "£5.00", text: "No receipt.", date: "2026-11-30" }, { name: "Fir", money: null, text: "x", date: "2026-12-01" }];
  is("missing receipts of the month only", find(build({ missing }), "receipts").findings.map((f) => f.name), ["Elm"]);
  const state = (o) => ["accounts", "receipts"].map((k) => find(build({ entries: [E()], ...o }), k).state);
  is("never checked is not the same as fine", state({ exportsCheckedAt: null, receiptsCheckedAt: null }), ["unknown", "unknown"]);
  is("nor is a check from before the month ended", state({ exportsCheckedAt: "2026-11-20T10:00:00Z" }), ["unknown", "ok"]);
  is("nor a month older than the checks look back", state({ today: "2027-06-01", exportsCheckedAt: "2027-06-01T10:00:00Z", receiptsCheckedAt: "2027-06-01T10:00:00Z" }), ["unknown", "unknown"]);
  ok("and then it doesn't say it's ready", !/ready/.test(build({ entries: [E()], receiptsCheckedAt: null }).headline), "");
}

const bytes = (s) => Uint8Array.from(Buffer.from(s, "latin1"));
is("a file is known by what it is, not by its name", [["%PDF-1.7", "x.exe"], ["\xff\xd8\xff\xe0", null], ["\x89PNG\r\n", null], ["\0\0\0\x18ftypheic", null], ["<!DOCTYPE html><p>", null], ["MZ\x90", "invoice.exe"], ["PK\x03\x04", "a.DOCX"]].map(([b, f]) => M.extensionOf(bytes(b), f)), ["pdf", "jpg", "png", "heic", "html", "bin", "docx"]);
{
  const taken = new Set(), name = (o) => M.documentName({ entry_date: "2026-11-29", vendor: "MyClaw", amount: 10, currency: "GBP", ...o }, "pdf", taken);
  is("documents are named after what they are, and never overwrite each other", [name(), name(), name({ vendor: "../../evil\\x:y\u202e" }), name({ entry_date: null, vendor: null, amount: 0 })],
    ["2026-11-29 MyClaw 10.00 GBP.pdf", "2026-11-29 MyClaw 10.00 GBP (2).pdf", "2026-11-29 .. .. evil x y 10.00 GBP.pdf", "No date Unknown supplier.pdf"]);
}
{
  const entries = [E({ drive_file_id: "k1", vendor: "=HYPERLINK(\"http://evil\")", invoice_number: "0042", amount: 1234.5 }), E({ drive_file_id: "k2", vendor: "카페", amount: 33200, currency: "KRW", entry_date: "2026-11-30" }), E({ drive_file_id: "k3", vendor: "Gone", verified_present: false })];
  const p = build({ entries, documents: [D("k1", { tax_amount: 3 })], missing: [{ name: "Elm", money: "£5.00", text: "No receipt.", date: "2026-11-30" }] });
  const book = buildWorkbook(XLSX, p, "2026-11", new Map([["k1", "Documents/one.pdf"]]), new Date("2026-12-30T12:00:00Z"), names), read = XLSX.read(book, { type: "array", cellNF: true });
  const e = read.Sheets.Entries, table = XLSX.utils.sheet_to_json(e, { raw: true });
  is("the spreadsheet has its four parts", read.SheetNames, ["Summary", "Entries", "To check", "Left out"]);
  ok("text from a document stays text", e.C2.t === "s" && !e.C2.f && e.C2.v.startsWith("=HYPERLINK") && e.D2.v === "0042", [e.C2, e.D2]);
  ok("amounts and dates are real ones, with the currency's own decimals", e.E2.v === 1234.5 && e.E2.w === "1,234.50" && e.E3.w === "33,200" && e.A2.w === "10/11/2026", [e.E2, e.E3, e.A2]);
  ok("each entry leads to its document", table[0].File === "Documents/one.pdf" && /Use the link/.test(table[1].File) && e.J2.l?.Target.endsWith("/k1/view"), [table, e.J2]);
  ok("the summary keeps currencies apart", /British Pound/.test(read.Sheets.Summary.A6?.v) && /Won/.test(read.Sheets.Summary.A7?.v), [read.Sheets.Summary.A6, read.Sheets.Summary.A7]);

  const files = [{ name: "BookScanIQ 2026-11/BookScanIQ 2026-11.xlsx", data: book }, { name: "BookScanIQ 2026-11/Documents/카페 £.pdf", data: bytes("%PDF-1.4 receipt") }, { name: "BookScanIQ 2026-11/Documents/empty.txt", data: new Uint8Array() }];
  const zip = Buffer.concat(M.zipParts(files)), dir = fs.mkdtempSync(path.join(os.tmpdir(), "month-pack-")), at = path.join(dir, "pack.zip");
  fs.writeFileSync(at, zip);
  // Read by a program that isn't ours, which also checks each file's checksum.
  const back = JSON.parse(execFileSync("python", ["-I", "-c", "import zipfile,sys,json,hashlib\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nprint(json.dumps([[i.filename,hashlib.md5(z.read(i)).hexdigest()] for i in z.infolist()]))", at], { encoding: "utf8" }));
  is("another program opens the ZIP and finds every file unchanged", back, files.map((f) => [f.name, require("crypto").createHash("md5").update(f.data).digest("hex")]));
}
{
  const many = Array.from({ length: 3000 }, (_, i) => E({ drive_file_id: "p" + i })), at = Date.now();
  const p = build({ entries: many, items: many.map((e) => I(e.drive_file_id, { lane: "ready" })), documents: many.map((e) => D(e.drive_file_id)), exports: many.map((e) => X(e.drive_file_id)) });
  ok("a very busy month doesn't freeze the page", p.rows.length === 3000 && Date.now() - at < 1500, Date.now() - at);
}
console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);

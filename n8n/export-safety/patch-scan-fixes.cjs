// Second round, on top of patch.cjs: refunds, QuickBooks refusals and receipts with unusual subjects.
// Usage: node patch-scan-fixes.cjs <V4 file> <Sweep file> <Branch G Worker file>   (copies of what is live now)
// The files contain live keys: the results go to out/scan-fixes/, which git ignores.
const fs = require("fs"), path = require("path");
const [v4File, sweepFile, workerFile] = process.argv.slice(2);
if (!workerFile) throw new Error("Give the V4, Sweep and Worker files.");
const out = path.join(__dirname, "out", "scan-fixes");
fs.mkdirSync(out, { recursive: true });

const load = (file) => {
  const raw = JSON.parse(fs.readFileSync(file, "utf8")), wf = Array.isArray(raw) ? raw[0] : raw;
  const node = (n) => { const hit = wf.nodes.find((x) => x.name === n); if (!hit) throw new Error(`Step not found: ${n}`); return hit; };
  /** Replaces text inside one step; the count guards against a workflow that has since changed. */
  const swap = (n, from, to, count = 1) => {
    const x = node(n), esc = (s) => JSON.stringify(s).slice(1, -1), parts = JSON.stringify(x.parameters).split(esc(from));
    if (parts.length - 1 !== count) throw new Error(`${n}: expected ${count} of "${from.slice(0, 60)}", found ${parts.length - 1}`);
    x.parameters = JSON.parse(parts.join(esc(to)));
  };
  /** Puts a yes/no question after some steps. Yes carries on where they went; no goes to `no`. */
  const ask = (name, id, after, test, no) => {
    const like = node("I4A.7 IF: Vendor Found?"), was = wf.connections[after[0]].main, at = node(after[0]).position;
    for (const a of after) if (JSON.stringify(wf.connections[a].main) !== JSON.stringify(was)) throw new Error(`${a}: not wired as expected`);
    const x = structuredClone(like);
    Object.assign(x, { name, id, position: [at[0] + 104, at[1] + 176] });
    x.parameters.conditions.conditions = [{ id: id + "-c", leftValue: test, rightValue: true, operator: { type: "boolean", operation: "equals" } }];
    wf.nodes.push(x);
    wf.connections[name] = { main: [structuredClone(was[0]), [{ node: no, type: "main", index: 0 }]] };
    for (const a of after) wf.connections[a] = { ...wf.connections[a], main: [[{ node: name, type: "main", index: 0 }]] };
  };
  const save = (name) => fs.writeFileSync(path.join(out, name), JSON.stringify(raw, null, 2));
  return { wf, node, swap, ask, save };
};

const OLD_ERROR = `(r.Fault?.Error?.[0]?.Detail || r.Fault?.Error?.[0]?.Message || '')`;
// QuickBooks puts the useful half sometimes in Message, sometimes in Detail.
const QB_ERROR = `[...new Set([r.Fault?.Error?.[0]?.Message, r.Fault?.Error?.[0]?.Detail])].filter(Boolean).join(': ')`;
/** No supplier or customer, no bill. No bill, no PDF upload. */
const stopEarly = (ask, no) => {
  ask("I4A.9 IF: Vendor Ready?", "scan-fixes-vendor", ["I4A.8 Create Vendor With Suffix"], "={{ !!$json.Vendor?.Id }}", no);
  ask("I4B.9 IF: Customer Ready?", "scan-fixes-customer", ["I4B.8 Create Customer With Suffix"], "={{ !!$json.Customer?.Id }}", no);
  ask("I8.5 IF: Created in QuickBooks?", "scan-fixes-created", ["I7. SaaS QB: Create Transaction (Bill)", "I8. SaaS QB: Create Transaction (Invoice)"], "={{ !!($json.Bill?.Id || $json.Invoice?.Id) }}", no);
};

/* ---------- Invoice IQ V4 ---------- */
{
  const { swap, ask, save } = load(v4File);
  stopEarly(ask, "QBG Mark Exported (QB)");
  swap("QBG Mark Exported (QB)", "catch (e) {} } return { recordId", "catch (e) {} } if (!Object.keys(r).length) r = $json || {}; return { recordId");
  swap("QBG Mark Exported (QB)", OLD_ERROR, QB_ERROR);

  // Most receipts land in Gmail's Updates tab.
  swap("G3. Search Query Generator", "(promotions OR social OR updates OR forums)", "(promotions OR social OR forums)");
  swap("G4.6 Parse Email Content", "'CATEGORY_SOCIAL', 'CATEGORY_UPDATES', 'CATEGORY_FORUMS'", "'CATEGORY_SOCIAL', 'CATEGORY_FORUMS'");
  swap("G4.6 Parse Email Content", "    const topParts = payload.parts || [payload];",
    "    const fileNames = [];\n    (function names(part) { if (part.filename) fileNames.push(part.filename); (part.parts || []).forEach(names); })(payload);\n    const topParts = payload.parts || [payload];");
  swap("G4.6 Parse Email Content", "            labels: labelIds\n", "            labels: labelIds,\n            fileNames\n");

  // The refund flag travels with the document to the export decision.
  swap("A0. Universal Payload Assembler", `      vendor: source["Invoice Vendor"]`, `      refund: item.json["Is Refund"] === true,\n      vendor: source["Invoice Vendor"]`);
  swap("A2. Data Packager", "    type: d.type,\n    amount: d.amount,\n    gDriveId", "    type: d.type,\n    refund: d.refund === true,\n    amount: d.amount,\n    gDriveId");
  for (const n of ["XG Review Gate Check", "QBG Review Gate Check"]) {
    swap(n, "amount: d.amount, type: d.type }", "amount: d.amount, type: d.type, refund: d.refund }");
    swap(n, "amount: i.json.amount, type: i.json.type }", "amount: i.json.amount, type: i.json.type, refund: i.json.refund, fileId: i.json.gDriveId }");
  }
  // A refund and its purchase share number and amount: never treat one as a second copy of the other.
  for (const n of ["F-1 Skip Uncategorized", "I-1 Skip Uncategorized"]) swap(n, "const k = docKey(a) || id;", "const k = (docKey(a) || id) + (a.refund ? '|refund' : '');");
  swap("A5.1 Append New Row", "if (!batch.has(k || d.gDriveId)) forApp.add(i);\n  batch.add(k || d.gDriveId);",
    "const once = (k || d.gDriveId) + (d.refund ? '|refund' : '');\n  if (!batch.has(once)) forApp.add(i);\n  batch.add(once);");
  save("Invoice IQ V4 - scan fixes.json");
}

/* ---------- InvoiceIQ Approved Export Sweep ---------- */
{
  const { swap, ask, save } = load(sweepFile);
  stopEarly(ask, "E7 Exported Everywhere?");
  swap("E7 Exported Everywhere?", `const r = stopped ?`, `const made = last(String(e.type).toLowerCase() === 'income' ? 'I8. SaaS QB: Create Transaction (Invoice)' : 'I7. SaaS QB: Create Transaction (Bill)'), ours = (made.Bill || made.Invoice)?.PrivateNote === 'BookScanIQ ref ' + e.export_ref;
  // Refused at the supplier or bill step: that answer arrives here. The create step may still show the previous entry.
  const r = stopped ?`);
  swap("E7 Exported Everywhere?", `tried ? last(String(e.type).toLowerCase() === 'income' ? 'I8. SaaS QB: Create Transaction (Invoice)' : 'I7. SaaS QB: Create Transaction (Bill)') : found;`, `tried ? (ours ? made : $input.first().json) : found;`);
  swap("E7 Exported Everywhere?", OLD_ERROR, QB_ERROR);
  save("InvoiceIQ Approved Export Sweep - scan fixes.json");
}

/* ---------- Branch G Worker ---------- */
{
  const { node, swap, save } = load(workerFile);
  node("G7A Keyword Scanner").parameters.jsCode = fs.readFileSync(path.join(__dirname, "email-filter.js"), "utf8");
  swap("G20 Final Sub-Workflow Packaging", "results.push({ json: { ...item.json }, binary",
    `const subject = String(src.json.subject || '');
  // The attached invoice looks like the original purchase. Only the email says the money came back.
  const refund = /\\brefund(ed)?\\b|\\bcredit note\\b|\\bchargeback\\b/i.test(subject) && !/non.?refund|refund (policy|guarantee)|money.?back/i.test(subject);
  results.push({ json: { ...item.json, 'Is Refund': refund }, binary`);
  save("Branch G Worker - scan fixes.json");
}
console.log("Patched copies written to", out);

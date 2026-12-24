// Applies the export-safety changes to copies of the two live n8n workflows.
// Usage: node patch.cjs <folder with the saved workflow JSON files>
// The JSON files contain live keys: they are read from outside the repo and written to out/, which git ignores.
const fs = require("fs"), path = require("path");
const src = process.argv[2];
if (!src) throw new Error("Give the folder that holds the saved workflow files.");
const out = path.join(__dirname, "out");
fs.mkdirSync(out, { recursive: true });

const load = (name) => {
  const raw = JSON.parse(fs.readFileSync(path.join(src, name), "utf8"));
  const wf = Array.isArray(raw) ? raw[0] : raw;
  const node = (n) => {
    const hit = wf.nodes.find((x) => x.name === n);
    if (!hit) throw new Error(`Step not found: ${n}`);
    return hit;
  };
  /** Replaces text inside one step; the count guards against a workflow that has since changed. */
  const swap = (n, from, to, count = 1) => {
    const x = node(n), esc = (s) => JSON.stringify(s).slice(1, -1);
    const parts = JSON.stringify(x.parameters).split(esc(from));
    if (parts.length - 1 !== count) throw new Error(`${n}: expected ${count} of "${from.slice(0, 60)}", found ${parts.length - 1}`);
    x.parameters = JSON.parse(parts.join(esc(to)));
  };
  const header = (n, name, value) => node(n).parameters.headerParameters.parameters.push({ name, value });
  const save = (file) => fs.writeFileSync(path.join(out, file), JSON.stringify(raw, null, 2));
  return { wf, node, swap, header, save };
};

const WORD = `((s) => (String(s || '').toLowerCase().match(/[\\p{L}\\p{N}]+/u) || [''])[0])`;
const XERO_ERROR = `(r.Elements?.[0]?.ValidationErrors?.[0]?.Message || r.Detail || r.Message || r.Title || '')`;
const QB_ERROR = `(r.Fault?.Error?.[0]?.Detail || r.Fault?.Error?.[0]?.Message || '')`;
/** Blocks posting when an entry found under our reference has the same supplier or total, or carries a reference only we write. */
const clash = (list, name, total, ref, g) =>
  `${list}.some(i => ${WORD}(${name}) === ${WORD}(${g.vendor}) || Number(${total}) === Number(${g.amount}) || ${g.refs}[0].startsWith('BSQ-') || !(${ref}).includes(${g.refs}[0]))`;

/* ---------- Invoice IQ V4 ---------- */
{
  const { wf, node, swap, header, save } = load("Invoice IQ V4 - round 4.json");
  for (const p of [
    { platform: "xero", a: "Assemble Xero Data", gate: "XG Review Gate Check", iff: "XG IF: Is Approved?", check: "F1.6 IF: Not in Xero Yet?", mark: "XG Mark Exported (Xero)", rec: "XG Record Not Posted (Xero)" },
    { platform: "quickbooks", a: "Assemble Quickbooks Data", gate: "QBG Review Gate Check", iff: "QBG IF: Is Approved?", check: "I0.2 IF: Not in QB Yet?", mark: "QBG Mark Exported (QB)", rec: "QBG Record Not Posted (QB)" },
  ]) {
    const user = `$('A0. Universal Payload Assembler').first().json.user_id`;
    const doc = (d) => `{ vendor: ${d}.vendor, number: ${d}.number, amount: ${d}.amount, type: ${d}.type }`;
    node(p.gate).parameters.jsonBody =
      `={{ JSON.stringify({ action: 'check', platform: '${p.platform}', runId: $execution.id, userId: ${user}, driveFileId: $('A1. SaaS GDrive Super Router').item.json.id, ` +
      `document: ((d) => (${doc("d")}))($('A2. Data Packager').item.json), others: $('A2. Data Packager').all().map(i => (${doc("i.json")})) }) }}`;
    // One decision per platform now, so the QuickBooks route no longer has to look at the Xero route's answer.
    node(p.iff).parameters.conditions.conditions[1].leftValue = "={{ $json.alreadyExported === true }}";

    // From here on, reference, amount and currency come from the decision, not from this workflow's own guesses.
    const g = `$('${p.gate}').item.json`, a = `$('${p.a}').item.json`;
    const after = p.platform === "xero"
      ? ["F1.5 Find Existing in Xero", p.check, "F5. SaaS Xero: Create Transaction"]
      : ["I0.5 FX Rate to QB Home Currency", p.check, "I4A. SaaS QB: Create Vendor", "I4B. SaaS QB: Create Customer", "I4A.8 Create Vendor With Suffix",
         "I4B.8 Create Customer With Suffix", "I5. Map to QB Bill Format", "I6. Map to QB Invoice Format", "I7. SaaS QB: Create Transaction (Bill)", "I8. SaaS QB: Create Transaction (Invoice)"];
    for (const n of after) {
      const x = node(n);
      const s = JSON.stringify(x.parameters);
      const t = s.split(`${a}.exportRef`).join(`${g}.ref`).split(`${a}.amount`).join(`${g}.amount`).split(`${a}.currency`).join(`${g}.currency`);
      if (s === t) throw new Error(`${n}: nothing to change`);
      x.parameters = JSON.parse(t);
    }
    const vars = { vendor: `${a}.vendorName`, amount: `${g}.amount`, refs: `${g}.refs` };
    if (p.platform === "xero") {
      node("F1.5 Find Existing in Xero").parameters.url =
        `={{ "https://api.xero.com/api.xro/2.0/Invoices?where=" + encodeURIComponent((String(${a}.type || '').toLowerCase() === 'income' ? 'Type=="ACCREC" AND (' : 'Type=="ACCPAY" AND (') + ` +
        `${g}.refs.map(r => (String(${a}.type || '').toLowerCase() === 'income' ? 'Reference=="' : 'InvoiceNumber=="') + r + '"').join(' OR ') + ')') }}`;
      node(p.check).parameters.conditions.conditions[0].leftValue =
        `={{ Array.isArray($json.Invoices) && !${clash("$json.Invoices", "i.Contact?.Name", "i.Total", "[i.InvoiceNumber, i.Reference]", vars)} }}`;
    } else {
      node(p.check).parameters.conditions.conditions[0].leftValue =
        `={{ !!$json.QueryResponse && !${clash(`($json.QueryResponse.Bill || $json.QueryResponse.Invoice || []).filter(i => ${g}.refs.some(r => i.PrivateNote === 'BookScanIQ ref ' + r))`, "i.VendorRef?.name || i.CustomerRef?.name", "i.TotalAmt", `[String(i.PrivateNote).replace('BookScanIQ ref ', '')]`, vars)} }}`;
    }

    const results = (r) => `={{ JSON.stringify({ action: 'mark-exported', runId: $execution.id, userId: ${user}, results: [(() => { ${r} })()] }) }}`;
    const created = p.platform === "xero"
      ? `const r = $('F5. SaaS Xero: Create Transaction').item.json || {}; const i = r.Invoices?.[0]; return { recordId: ${g}.recordId, createdId: i && !i.HasErrors ? i.InvoiceID : null, error: ${XERO_ERROR} || i?.ValidationErrors?.[0]?.Message || '' };`
      : `let r = {}; for (const f of [() => $('I7. SaaS QB: Create Transaction (Bill)').item.json, () => $('I8. SaaS QB: Create Transaction (Invoice)').item.json]) { try { r = f() || r; if (Object.keys(r).length) break; } catch (e) {} } return { recordId: ${g}.recordId, createdId: r.Bill?.Id || r.Invoice?.Id || null, error: ${QB_ERROR} };`;
    node(p.mark).parameters.jsonBody = results(created);

    // New last step for documents that were found already, or could not be looked up.
    const rec = structuredClone(node(p.mark));
    rec.name = p.rec;
    rec.id = `export-safety-${p.platform}`;
    rec.position = [node(p.check).position[0] + 208, node(p.check).position[1] + 160];
    rec.parameters.jsonBody = results(p.platform === "xero"
      ? `const r = $json || {}; return { recordId: ${g}.recordId, existing: (r.Invoices || []).map(i => ({ id: i.InvoiceID, total: i.Total, vendor: i.Contact?.Name })), unanswered: !Array.isArray(r.Invoices) };`
      : `const r = $json || {}; return { recordId: ${g}.recordId, existing: (r.QueryResponse?.Bill || r.QueryResponse?.Invoice || []).filter(i => ${g}.refs.some(x => i.PrivateNote === 'BookScanIQ ref ' + x)).map(i => ({ id: i.Id, total: i.TotalAmt, vendor: i.VendorRef?.name || i.CustomerRef?.name })), unanswered: !r.QueryResponse };`);
    wf.nodes.push(rec);
    wf.connections[p.check].main[1] = [{ node: p.rec, type: "main", index: 0 }];
  }
  header("F5. SaaS Xero: Create Transaction", "Idempotency-Key", "={{ $('XG Review Gate Check').item.json.requestKey }}");
  for (const [n, kind] of [["I7. SaaS QB: Create Transaction (Bill)", "bill"], ["I8. SaaS QB: Create Transaction (Invoice)", "invoice"]]) {
    swap(n, `"/${kind}?minorversion=73"`, `"/${kind}?minorversion=73&requestid=" + encodeURIComponent($('QBG Review Gate Check').item.json.requestKey)`);
  }
  save("Invoice IQ V4 - export safety.json");
}

/* ---------- InvoiceIQ Approved Export Sweep ---------- */
{
  const { node, swap, header, save } = load("InvoiceIQ Approved Export Sweep - round 3.json");
  const E = `$('E1 Loop Entries').first(1).json`;

  // Also picks up people who answered a question about a held document, whether or not their queue is on.
  const s1 = node("S1 List Users"), s5 = node("S5 List Approved");
  const { position } = s1;
  s1.parameters = { ...structuredClone(s5.parameters), jsonBody: `={{ JSON.stringify({ action: 'list-users' }) }}` };
  s1.position = position;
  s5.parameters.jsonBody = `={{ JSON.stringify({ action: 'list-approved', runId: $execution.id, userId: $('S4 Consolidate Tokens').first().json.user_id }) }}`;

  node("E2 Find Existing in Xero").parameters.url =
    `={{ "https://api.xero.com/api.xro/2.0/Invoices?where=" + encodeURIComponent((String($json.type || '').toLowerCase() === 'income' ? 'Type=="ACCREC" AND (' : 'Type=="ACCPAY" AND (') + ` +
    `${E}.export_refs.map(r => (String($json.type || '').toLowerCase() === 'income' ? 'Reference=="' : 'InvoiceNumber=="') + r + '"').join(' OR ') + ')') }}`;
  const vars = { vendor: `${E}.vendor`, amount: `${E}.amount`, refs: `${E}.export_refs` };
  const xeroClear = (r) => `Array.isArray(${r}.Invoices) && !${clash(`${r}.Invoices`, "i.Contact?.Name", "i.Total", "[i.InvoiceNumber, i.Reference]", vars)}`;
  const qbOurs = (r) => `(${r}.QueryResponse?.Bill || ${r}.QueryResponse?.Invoice || []).filter(i => ${E}.export_refs.some(x => i.PrivateNote === 'BookScanIQ ref ' + x))`;
  const qbClear = (r) => `!!${r}.QueryResponse && !${clash(qbOurs(r), "i.VendorRef?.name || i.CustomerRef?.name", "i.TotalAmt", `[String(i.PrivateNote).replace('BookScanIQ ref ', '')]`, vars)}`;
  node("E3 IF: Not in Xero Yet?").parameters.conditions.conditions[0].leftValue = `={{ !!${E}.xero_record_id && ${xeroClear("$json")} }}`;
  node("E6 IF: Not in QB Yet?").parameters.conditions.conditions[0].leftValue = `={{ !!${E}.quickbooks_record_id && ${qbClear("$json")} }}`;

  swap("F5. SaaS Xero: Create Transaction", `'BSQ-' + ${E}.id`, `${E}.export_ref`, 2);
  for (const n of ["I7. SaaS QB: Create Transaction (Bill)", "I8. SaaS QB: Create Transaction (Invoice)"]) {
    swap(n, `'BookScanIQ ref ' + ${E}.id`, `'BookScanIQ ref ' + ${E}.export_ref`);
  }
  header("F5. SaaS Xero: Create Transaction", "Idempotency-Key", `={{ ${E}.xero_request_key }}`);
  swap("I7. SaaS QB: Create Transaction (Bill)", `"/bill"`, `"/bill?requestid=" + encodeURIComponent(${E}.quickbooks_request_key)`);
  swap("I8. SaaS QB: Create Transaction (Invoice)", `"/invoice"`, `"/invoice?requestid=" + encodeURIComponent(${E}.quickbooks_request_key)`);

  node("E7 Exported Everywhere?").parameters.jsCode = `// Reports what happened to this entry in each platform. The app decides what counts as exported.
const e = ${E}, broke = $input.first().json.error;
const last = (name) => { try { return $(name).first().json || {}; } catch (err) { return {}; } };
const results = [];
if (e.xero_record_id) {
  const found = last('E2 Find Existing in Xero'), tried = ${xeroClear("found")};
  // Only read the create step when it ran for this entry; otherwise it still shows the previous one.
  const r = tried ? last('F5. SaaS Xero: Create Transaction') : found, i = tried ? r.Invoices?.[0] : null;
  results.push({ recordId: e.xero_record_id, createdId: i && !i.HasErrors && [i.InvoiceNumber, i.Reference].includes(e.export_ref) ? i.InvoiceID : null,
    existing: tried ? [] : (found.Invoices || []).map(x => ({ id: x.InvoiceID, total: x.Total, vendor: x.Contact?.Name })), unanswered: !Array.isArray(found.Invoices), error: ${XERO_ERROR} });
}
if (e.quickbooks_record_id) {
  const found = last('E5 Find Existing in QB'), tried = ${qbClear("found")}, stopped = tried && typeof broke === 'string' && broke.startsWith('I2C');
  const r = stopped ? { Fault: { Error: [{ Message: broke }] } } : tried ? last(String(e.type).toLowerCase() === 'income' ? 'I8. SaaS QB: Create Transaction (Invoice)' : 'I7. SaaS QB: Create Transaction (Bill)') : found;
  const t = tried ? r.Bill || r.Invoice : null;
  results.push({ recordId: e.quickbooks_record_id, createdId: t && t.PrivateNote === 'BookScanIQ ref ' + e.export_ref ? t.Id : null,
    existing: tried ? [] : ${qbOurs("found")}.map(x => ({ id: x.Id, total: x.TotalAmt, vendor: x.VendorRef?.name || x.CustomerRef?.name })), unanswered: !found.QueryResponse, error: ${QB_ERROR} });
}
return [{ json: { user_id: e.user_id, results, exported: results.length > 0 }, pairedItem: { item: 0 } }];`;
  node("S9 Mark Exported").parameters.jsonBody = `={{ JSON.stringify({ action: 'mark-exported', runId: $execution.id, userId: $json.user_id, results: $json.results }) }}`;
  save("InvoiceIQ Approved Export Sweep - export safety.json");
}
console.log("Patched copies written to", out);

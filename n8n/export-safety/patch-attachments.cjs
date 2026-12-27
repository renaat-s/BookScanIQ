// Third round, on top of patch-scan-fixes.cjs: every attachment in an email is read, and QuickBooks files get a proper name.
// Usage: node patch-attachments.cjs <V4 file> <Sweep file> <Branch G Worker file>   (copies of what is live now)
// The files contain live keys: the results go to out/attachments/, which git ignores.
const fs = require("fs"), path = require("path");
const [v4File, sweepFile, workerFile] = process.argv.slice(2);
if (!workerFile) throw new Error("Give the V4, Sweep and Worker files.");
const out = path.join(__dirname, "out", "attachments");
fs.mkdirSync(out, { recursive: true });
const code = (f) => fs.readFileSync(path.join(__dirname, f), "utf8").replace(/\r\n/g, "\n");
const load = (file) => {
  const raw = JSON.parse(fs.readFileSync(file, "utf8")), wf = Array.isArray(raw) ? raw[0] : raw;
  const node = (n) => { const hit = wf.nodes.find((x) => x.name === n); if (!hit) throw new Error(`Step not found: ${n}`); return hit; };
  return { wf, node, save: (name) => fs.writeFileSync(path.join(out, name), JSON.stringify(raw, null, 2)) };
};

/** QuickBooks takes the file's name from the file itself, and a Drive download arrives as "data.pdf". */
const nameFile = ({ wf, node }, payload) => {
  const from = "I9 SaaS QB: Download Receipt", to = "I10. Upload Attachment to QB", name = "I9.5 Name the File", at = node(from).position;
  if (wf.nodes.some((x) => x.name === name)) throw new Error("Already patched.");
  if (JSON.stringify(wf.connections[from].main) !== JSON.stringify([[{ node: to, type: "main", index: 0 }]])) throw new Error(`${from}: not wired as expected`);
  wf.nodes.push({ parameters: { mode: "runOnceForEachItem", jsCode: `// Names the file after the invoice number, as Xero's copy is.
const file = $input.item.binary?.data;
if (!file) return $input.item;
let number = '';
try { number = String($('${payload}').item.json.invoiceId || ''); } catch (e) {}
const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'text/html': 'html' }[file.mimeType] || 'pdf';
return { json: $input.item.json, binary: { data: { ...file, fileName: (number.replace(/[^\\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'receipt') + '.' + ext } } };` },
    type: "n8n-nodes-base.code", typeVersion: 2, position: [at[0] + 104, at[1] + 176], id: "attachments-name-file", name, onError: "continueRegularOutput" });
  wf.connections[from] = { main: [[{ node: name, type: "main", index: 0 }]] };
  wf.connections[name] = { main: [[{ node: to, type: "main", index: 0 }]] };
};

const v4 = load(v4File); nameFile(v4, "Assemble Quickbooks Data"); v4.save("Invoice IQ V4 - attachments.json");
const sweep = load(sweepFile); nameFile(sweep, "S8 Build QB Payload"); sweep.save("InvoiceIQ Approved Export Sweep - attachments.json");

const w = load(workerFile), before = (n, text) => { if (!w.node(n).parameters.jsCode.includes(text)) throw new Error(`${n}: has changed since this was written`); };
before("G8.7 Parse Attachment ID", "if (!store.attachment && part.body && part.body.attachmentId)");
before("G20 Final Sub-Workflow Packaging", "'Is Refund': refund");
before("G7A Keyword Scanner", "amount_in_email");
w.node("G8.7 Parse Attachment ID").parameters = { jsCode: code("worker-attachments.js") };
w.node("G20 Final Sub-Workflow Packaging").parameters.jsCode = code("worker-packaging.js");
w.node("G7A Keyword Scanner").parameters.jsCode = code("email-filter.js");
w.save("Branch G Worker - attachments.json");
console.log("Patched copies written to", out);

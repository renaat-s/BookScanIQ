// Runs one document through the live system's own steps: the real n8n code and AI instructions, and AgentAssist's real checks.
// Nothing here goes online, and Google, Xero and QuickBooks are not involved.
const fs = require("fs"), path = require("path"), repo = path.join(__dirname, "../../../.."), esbuild = require(path.join(repo, "node_modules/esbuild"));
const load = (file) => [].concat(JSON.parse(fs.readFileSync(path.join(__dirname, "../../out/accuracy-fixes", file), "utf8")))[0];
const worker = load("Branch G Worker - accuracy fixes.json"), v4 = load("Invoice IQ V4 - accuracy fixes.json");
const step = (wf, name) => { const n = wf.nodes.find((x) => x.name === name); if (!n) throw new Error("Step not found: " + name); return n.parameters; };
const bundle = (entry) => { const m = { exports: {} }; new Function("module", "exports", "require", esbuild.buildSync({ stdin: { contents: entry, resolveDir: path.join(repo, "supabase/functions/_shared"), loader: "ts" }, bundle: true, write: false, format: "cjs", platform: "node" }).outputFiles[0].text)(m, m.exports, require); return m.exports; };
const live = bundle('export * from "./agent-checks.ts"; export * from "./second-reader.ts"; export { parseMoney, statedCurrency, entryType } from "./export-rules.ts";');
// The made-up owner has filled in their business name in Settings.
const OWNER = "Sample Trading";
const Later = Object.getPrototypeOf(async function () {}).constructor;

/** `earlier` holds what the steps before this one gave back, one list per output. A step that never ran throws, as in n8n. */
const reader = (earlier) => (name) => { if (!earlier[name]) throw new Error("not run: " + name); const all = (o = 0) => earlier[name][o] || []; return { all, first: () => all()[0], get item() { return all()[0]; } }; };
const code = (wf, name, items, earlier) => new Later("$input", "$json", "$", "Buffer", step(wf, name).jsCode).call({ helpers: { httpRequest: () => { throw new Error("no network in this test"); } } }, { all: () => items, first: () => items[0] }, items[0]?.json, reader(earlier), Buffer);
const request = (wf, name, $json, earlier) => new Function("$", "$json", `return (${step(wf, name).jsonBody.trim().replace(/^=\{\{/, "").replace(/\}\}$/, "")})`)(reader(earlier), $json);
// The server's own reader always answers with this resolution.
const page = (text) => ({ pages: [{ index: 0, page_number: 1, markdown: text, dimensions: { dpi: 72, width: 0, height: 0 } }] });

const G = { split: "G8.75 Split Path", mail: "G8.7 Parse Attachment ID", pdf: 'G12. IF: "Is The Document a PDF?"', html: "G14.5 Create HTML Archive", file: "G8.8 Fetch Binary Base64", merge: "G14.7 Merge" };
function prepare(d, folder) {
  if (d.route === "photo") return { body: request(v4, "H7. Information Interpreter", { mimeType: "image/jpeg", base64Data: fs.readFileSync(path.join(folder, d.file)).toString("base64") }, {}), earlier: {} };
  if (d.route === "upload") return { body: request(v4, "H7. Information Interpreter", page(d.text), {}), earlier: { "H5 Extract from PDF": [[{ json: page(d.text) }]] } };
  const mail = { subject: d.subject, from: d.from, parentId: "mail" + d.id, position: 0, ...(d.route === "attachment" ? { attachmentId: "a", fileName: d.file, mimeType: "application/pdf" } : {}) }, item = { json: mail, binary: {} };
  const earlier = { [G.mail]: [[item]], [G.merge]: [[{ json: page(d.text) }]], [G.pdf]: [d.route === "attachment" ? [item] : [], []], [G.html]: [d.route === "email" ? [item] : []], [G.split]: [d.route === "attachment" ? [item] : []], [G.file]: [d.route === "attachment" ? [{ json: { data: "" } }] : []] };
  return { body: request(worker, "G15. Information Interpreter", page(d.text), earlier), earlier };
}
/** Would a scan open this email at all? */
async function noticed(d) {
  if (!["email", "attachment"].includes(d.route)) return true;
  const [r] = await code(worker, "G7A Keyword Scanner", [{ json: { subject: d.subject, html: d.html || "", text: "", fileNames: d.route === "attachment" ? [d.file] : [] } }], {});
  return r.json._classification === "FINANCIAL";
}
/** From the first AI's answer to what is written down. Null when the document isn't filed. */
async function filed(d, answer, earlier) {
  const reply = { json: { data: JSON.stringify({ choices: [{ message: { content: JSON.stringify(answer) } }] }) } };
  let item, source;
  if (d.route === "photo" || d.route === "upload") {
    [item] = await code(v4, "H8 Parse Date Components", [reply], earlier);
    source = { text: d.text || "", filename: d.file };
  } else {
    const [a] = await code(worker, "G15.5 Amount Normalizer", [reply], earlier), b = { json: await code(worker, "G16. Parse Date Components", [a], earlier) };
    [item] = await code(worker, "G20 Final Sub-Workflow Packaging", [b], earlier);
    if (!item) return null;
    source = item.json.agentSource;
  }
  const [out] = await code(v4, "A0. Universal Payload Assembler", [item], { "H0.1 Fetch User Tokens": [[{ json: { business_name: OWNER } }]] }), tax = (item.json.output?.[0]?.content?.[0]?.text || item.json)["Tax Amount"] ?? null;
  return { ...out.json, tax, text: source.text, filename: source.filename };
}
/** The same preparation agent-record does. The supplier counts as approved before, so that a first purchase alone doesn't flag a document. */
function check(f, second, today) {
  const text = String(f.text || "").trim(), amount = live.parseMoney(f.amount), currency = live.statedCurrency(f.amount, "GBP");
  const row = { supplier: f.vendor === "Unknown Vendor" ? null : f.vendor, number: f.number === "N/A" ? null : f.number, amount, currency, date: live.isoDate(f.date), tax: live.parseMoney(f.tax), type: live.entryType(f.type), folder: f.monthFolder };
  const result = live.runChecks({ fileId: "f", vendor: row.supplier, number: row.number, amountText: f.amount, taxText: f.tax, date: row.date, type: row.type, refund: f.refund === true, kind: live.kindOf(String(f.filename ?? ""), text), text, receivedAt: null, second, owner: OWNER },
    { approved: amount === null ? [] : [{ vendor: row.supplier, amount, currency }], defaultCurrency: "GBP", today });
  return { row, lane: result.lane, reasons: result.checks.filter((c) => c.result !== "pass").map((c) => `${c.id}: ${c.reason}`) };
}
module.exports = { prepare, noticed, filed, check, live };

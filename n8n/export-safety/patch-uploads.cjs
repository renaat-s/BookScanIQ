// Fourth round, on top of patch-attachments.cjs: uploads answer at once, and photos are read by OpenAI directly.
// Usage: node patch-uploads.cjs <V4 file>   (a copy of what is live now). Only the upload steps and the report to the app change.
// The file contains live keys: the result goes to out/uploads/, which git ignores.
const fs = require("fs"), path = require("path");
const [v4File] = process.argv.slice(2);
if (!v4File) throw new Error("Give the V4 file.");
const out = path.join(__dirname, "out", "uploads");
fs.mkdirSync(out, { recursive: true });
const raw = JSON.parse(fs.readFileSync(v4File, "utf8")), wf = Array.isArray(raw) ? raw[0] : raw;
const node = (n) => { const hit = wf.nodes.find((x) => x.name === n); if (!hit) throw new Error(`Step not found: ${n}`); return hit; };
/** Replaces text in one setting; it must be there exactly once, so a workflow that has since changed is refused. */
const swap = (n, key, from, to) => {
  const p = node(n).parameters, parts = p[key].split(from);
  if (parts.length !== 2) throw new Error(`${n}: expected one "${from.slice(0, 60)}", found ${parts.length - 1}`);
  p[key] = parts.join(to);
};
const wire = (from, was, now) => {
  const names = (wf.connections[from]?.main || []).map((o) => (o || []).map((c) => c.node));
  if (JSON.stringify(names) !== JSON.stringify(was)) throw new Error(`${from}: not wired as expected`);
  wf.connections[from] = { main: now.map((o) => o.map((n) => ({ node: n, type: "main", index: 0 }))) };
};
const RECEIVER = "H0 Invoice Document Receiver", REPLY = "H11 Success Response ✅", PHOTO = "H6 Extract from Image", AI = "H7. Information Interpreter", IS_PDF = 'IF: "Is The Document a PDF?"';

// 1. "Received" goes out as soon as the file is here. Reading carries on after it.
wire(RECEIVER, [["H0.1 Fetch User Tokens"]], [[REPLY]]);
wire(REPLY, [["A0. Universal Payload Assembler"]], [["H0.1 Fetch User Tokens"]]);
wire("H10 Final ID Merge", [[REPLY]], [["A0. Universal Payload Assembler"]]);
Object.assign(node(REPLY).parameters, { respondWith: "json", responseBody: '{ "received": true }' });
delete node(REPLY).parameters.options.responseKey;

// 2. Photos skip the slow reader on our own server and go to the AI as pictures. PDFs are read as before.
wire(IS_PDF, [["H5 Extract from PDF"], [PHOTO]], [["H5 Extract from PDF"], [AI]]);
wire(PHOTO, [[AI]], []);
delete wf.connections[PHOTO];
wf.nodes = wf.nodes.filter((n) => n.name !== PHOTO);
swap(AI, "jsonBody", `"content": '' + String($json.output ?? $json.text ?? JSON.stringify($json)) }`,
  `"content": $json.base64Data ? [ { "type": "text", "text": "Read this photo of a receipt or invoice." }, { "type": "image_url", "image_url": { "url": "data:" + $json.mimeType + ";base64," + $json.base64Data, "detail": "high" } } ] : '' + String($json.output ?? $json.text ?? JSON.stringify($json)) }`);

// 3. A real category from the app's own list, and always the shop's name.
const { categories } = require("./upload-categories.json");
swap(AI, "jsonBody", `3. CATEGORY = the core product or service name only, without words like \\"Your receipt for\\".`,
  `3. CATEGORY = the one category from the allowed list that best describes what was bought or sold. Food and drink from a restaurant, cafe or takeaway is Business Meals. If nothing fits, use Miscellaneous. This rule is the only exception to rule 1.\\nINVOICE VENDOR = the name of the business that issued the document, as printed, without its address. It is usually at the top.`);
swap(AI, "jsonBody", `"Invoice Category": { "type": ["string","null"] }`, `"Invoice Category": { "type": "string", "enum": ${JSON.stringify(categories)} }`);
swap("H8 Parse Date Components", "jsCode", "  const extracted = extractInvoicePayload(item.json);\n",
  `  const extracted = extractInvoicePayload(item.json);
  // The AI sometimes gives the name only as part of the supplier's printed details: the first line is the name.
  if (extracted && typeof extracted === 'object' && !extracted['Invoice Vendor']) {
    extracted['Invoice Vendor'] = String(extracted['Invoice Vendor Text'] || '').split(/[\\n,]/)[0].trim().slice(0, 100) || null;
  }
`);

// The sheet and the exports read the date from the AI's answer, so the tidied one (day first) goes back there.
swap("H8 Parse Date Components", "jsCode", "  item.json.lowDpi = lowDpi;", "  if (openAiText) openAiText['Invoice Date'] = item.json['Invoice Date'];\n  item.json.lowDpi = lowDpi;");

// 4. The app is told which upload this was, and whether the document was already filed.
const A6 = "A6 Record Documents";
swap(A6, "jsonBody", `: { userId: a0[0].json.user_id })`,
  `: { userId: a0[0].json.user_id, uploadId: (() => { try { return $('${RECEIVER}').first().json.body.uploadId; } catch (e) { return undefined; } })(), alreadyFiled: $('A5.1 Append New Row').first().json.newDocument === false })`);
fs.writeFileSync(path.join(out, "Invoice IQ V4 - uploads.json"), JSON.stringify(raw, null, 2));
console.log("Patched copy written to", out);

// Fifth round: hands each document's text and origin to the agent-record function, for accounts with AgentAssist recording on.
// Usage: node patch-agent-record.cjs <Worker file> <V4 file>   (copies of what is live now)
// Only adds: the worker returns one more field per document, and V4 gets two steps after everything else is recorded.
// The files contain live keys: results go to out/agent-record/, which git ignores.
const fs = require("fs"), path = require("path");
const [workerFile, v4File] = process.argv.slice(2);
if (!workerFile || !v4File) throw new Error("Give the Worker and V4 files.");
const out = path.join(__dirname, "out", "agent-record");
fs.mkdirSync(out, { recursive: true });
const open = (f) => { const raw = JSON.parse(fs.readFileSync(f, "utf8")); return { raw, wf: Array.isArray(raw) ? raw[0] : raw }; };
const node = (wf, n) => { const hit = wf.nodes.find((x) => x.name === n); if (!hit) throw new Error(`Step not found: ${n}`); return hit; };
const swap = (wf, n, from, to) => { const p = node(wf, n).parameters, parts = p.jsCode.split(from); if (parts.length !== 2) throw new Error(`${n}: expected one "${from.slice(0, 60)}", found ${parts.length - 1}`); p.jsCode = parts.join(to); };

// 1. Worker: where the document came from and the text it was read from.
const worker = open(workerFile), G20 = "G20 Final Sub-Workflow Packaging";
swap(worker.wf, G20, "  docs.push({ i, binary,", "  const page = pages[i]?.json;\n  docs.push({ i, page: page?.error ? '' : words(page?.output ?? page?.text ?? page), binary,");
swap(worker.wf, G20, "  gone.add(drop);\n", "  gone.add(drop);\n  keep.page += '\\n\\n' + drop.page;\n");
swap(worker.wf, G20, "json: { ...d.json, 'Is Refund': d.refund },",
  "json: { ...d.json, 'Is Refund': d.refund, agentSource: { text: d.page.slice(0, 20000), messageId: d.mail || null, sender: sources[d.i].json.from || null, filename: sources[d.i].json.fileName || sources[d.i].json.subject || null } },");

// 2. V4: after the app has its documents, and only if it says this account records them. A failure here changes nothing else.
const v4 = open(v4File), A6 = "A6 Record Documents", IF = "A6.5 IF: Checks On?", A7 = "A7 Record Evidence";
const a6 = node(v4.wf, A6);
if ((v4.wf.connections[A6]?.main || []).flat().length) throw new Error(`${A6}: something already follows it`);
if (v4.wf.nodes.some((n) => n.name === IF || n.name === A7)) throw new Error("Already patched");
const likeIf = node(v4.wf, "G7.5 IF: Anything Found?"), [x, y] = a6.position;
v4.wf.nodes.push({
  id: "a65c0de0-0000-4000-8000-000000000065", name: IF, type: likeIf.type, typeVersion: likeIf.typeVersion, position: [x + 220, y],
  parameters: { conditions: { options: { ...likeIf.parameters.conditions.options }, combinator: "and", conditions: [{ id: "a65c0de0-0000-4000-8000-000000000001", leftValue: "={{ $json.recordForAgent === true }}", rightValue: "", operator: { type: "boolean", operation: "true", singleValue: true } }] }, options: {} },
});
const body = `={{ JSON.stringify((() => {
  const all = (n, o) => { try { return $(n).all(o); } catch (e) { return []; } };
  const words = (v) => (typeof v === 'string' ? v : v && typeof v === 'object' ? Object.values(v).map(words).join('\\n') : '');
  const filed = $('A1.5 Identity Re-Connector').all(), upload = all('H10 Final ID Merge');
  const sources = upload.length ? upload : all('G7.5 IF: Anything Found?', 0);
  const page = upload.length ? all('H5 Extract from PDF')[0]?.json : null;
  const uploaded = upload.length ? { text: page && !page.error ? words(page.output ?? page.text ?? page) : '', filename: $('H0 Invoice Document Receiver').first().json.body?.filename } : null;
  return { userId: $('A0. Universal Payload Assembler').first().json.user_id, source: upload.length ? 'upload' : 'email', documents: sources.length !== filed.length ? [] : filed.map(({ json: d }, i) => {
    const s = sources[i].json, from = uploaded || s.agentSource || {};
    return { fileId: d.gDriveId, vendor: d.vendor, number: String(d.number ?? ''), amount: d.amount, tax: (s.output?.[0]?.content?.[0]?.text || s)['Tax Amount'] ?? null, date: d.date, type: d.type, category: d.monthFolder ? d.category : 'Uncategorized', refund: d.refund === true, messageId: from.messageId ?? null, sender: from.sender ?? null, filename: from.filename ?? null, text: String(from.text || '').slice(0, 20000) };
  }) };
})()) }}`;
v4.wf.nodes.push({
  id: "a65c0de0-0000-4000-8000-000000000070", name: A7, type: a6.type, typeVersion: a6.typeVersion, position: [x + 440, y], onError: "continueRegularOutput",
  parameters: { ...structuredClone(a6.parameters), url: a6.parameters.url.replace(/update-scan-progress$/, "agent-record"), jsonBody: body, options: { ...structuredClone(a6.parameters.options), timeout: 60000 } },
  ...(a6.credentials ? { credentials: a6.credentials } : {}),
});
if (!node(v4.wf, A7).parameters.url.endsWith("/agent-record")) throw new Error("Unexpected address on " + A6);
v4.wf.connections[A6] = { main: [[{ node: IF, type: "main", index: 0 }]] };
v4.wf.connections[IF] = { main: [[{ node: A7, type: "main", index: 0 }], []] };

fs.writeFileSync(path.join(out, "Branch G Worker - agent record.json"), JSON.stringify(worker.raw, null, 2));
fs.writeFileSync(path.join(out, "Invoice IQ V4 - agent record.json"), JSON.stringify(v4.raw, null, 2));
console.log("Patched copies written to", out);

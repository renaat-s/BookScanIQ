// Runs the patched "Branch G Worker" in a local n8n against stand-ins for Gmail, the document reader and the AI.
// Usage: node worker.cjs   (after ../patch-reading-fixes.cjs). Needs n8n installed globally. No live key and no outside address is used.
const http = require("http"), fs = require("fs"), path = require("path"), { spawn } = require("child_process");
const T = path.join(__dirname, "t", "worker"), PORT = 8941, N8N = process.env.N8N_DIR || path.join(process.env.APPDATA || "", "npm/node_modules/n8n");
fs.rmSync(T, { recursive: true, force: true }); fs.mkdirSync(T, { recursive: true });
let failed = 0;
const ok = (n, c, i) => { console.log(c ? "PASS" : "FAIL", n, c ? "" : JSON.stringify(i)); if (!c) failed++; };

/** A document: its text, and what the AI would read from it. */
const doc = (file, text, vendor, number, total, o = {}) => ({ ...o, file, text, ai: { "Invoice Vendor": vendor, "Invoice Number": number, "Invoice Total": total, "Invoice Date": "21 November 2026", "Invoice Type": "Expense", "Is Financial Document": true, ...o.ai } });
const logo = { file: "logo.png", size: 4000, cid: "l1", text: "logo", ai: { "Is Financial Document": true } };
const inv = (n, total, v = "Acme", o) => doc(`Invoice-${n}.pdf`, `# Invoice\nInvoice number ${n}\nTotal ${total}`, v, n, total, o);
const stripe = (n, r, total, v, o) => [inv(n, total, v, o), doc(`Receipt-${r}.pdf`, `# Receipt\nInvoice number ${n}\nReceipt number ${r}\nAmount paid ${total}`, v, r, total, o)];
// [what it shows, subject, attachments, documents expected: number, total]
const MAILS = [
  ["invoice and its receipt count once (the OpenRouter email)", "Fwd: Your OpenRouter, Inc receipt", stripe("EGI641F4-207901", "2261-4017", "$12.96 USD", "OpenRouter, Inc"), ["EGI641F4-207901"]],
  ["two different invoices are both kept", "Your invoices", [inv("A-1001", "£50.00"), inv("A-1002", "£75.00")], ["A-1001", "A-1002"]],
  ["two different invoices for the same amount are both kept", "Your invoices", [inv("B-1001", "£50.00"), inv("B-1002", "£50.00")], ["B-1001", "B-1002"]],
  ["a statement listing the attached invoices is not a third bill", "Statement and invoices", [doc("Statement.pdf", "Statement\nC-1001 £10.00\nC-1002 £20.00\nBalance £30.00", "Acme", "ST-9", "£30.00"), inv("C-1001", "£10.00"), inv("C-1002", "£20.00")], ["C-1001", "C-1002"]],
  ["a part payment is not a second bill", "Payment received", [inv("D-1001", "£120.00"), doc("Receipt-77001.pdf", "Receipt 77001 for invoice D-1001\nPaid £60.00", "Acme", "77001", "£60.00")], ["D-1001"]],
  ["receipt without a shared number, same supplier and amount", "Your receipt", [doc("Receipt 5001.pdf", "Receipt 5001\n£9.00", "Acme", "5001", "£9.00"), inv("E-1001", "£9.00")], ["5001"]],
  ["one receipt covers one of two equal invoices", "Invoices and receipt", [inv("F-1001", "£9.00"), inv("F-1002", "£9.00"), doc("Receipt 6001.pdf", "Receipt 6001\n£9.00", "Acme", "6001", "£9.00")], ["F-1001", "F-1002"]],
  ["terms and conditions are ignored", "Your invoice", [doc("Terms.pdf", "Terms", null, null, null, { ai: { "Is Financial Document": false } }), inv("G-1001", "£5.00")], ["G-1001"]],
  ["a logo is not read, the PDF after it is", "Your invoice", [logo, inv("H-1001", "£5.00")], ["H-1001"]],
  ["only a logo: the email itself is read", "Your receipt I-1001", [logo], ["I-1001"]],
  ["a PDF sent as a plain file is still read as a PDF", "Your invoice", [inv("J-1001", "£5.00", "Acme", { type: "application/octet-stream" })], ["J-1001"]],
  ["refund email: invoice and receipt give one refund", "Your refund from Resend", stripe("Z9REUTPH-0003", "3043-9848", "$20.00 USD", "Resend", { ai: { "Invoice Type": "Income" } }), ["Z9REUTPH-0003 refund"]],
  ["an attached credit note is a refund, its invoice is not", "Your documents: invoice", [inv("K-1001", "£40.00"), doc("Credit note CN-1001.pdf", "Credit note CN-1001 for invoice K-1001\n£40.00", "Acme", "CN-1001", "£40.00", { ai: { "Invoice Type": "Income" } })], ["K-1001", "CN-1001 refund"]],
  ["a photo and a PDF of different purchases are both kept", "Receipts", [doc("photo.jpg", "Cafe receipt 90011 £4.50", "Cafe", "90011", "£4.50", { size: 900000 }), inv("L-1001", "£5.00")], ["90011", "L-1001"]],
  ["two receipts without a readable number are not mixed up when the AI writes null", "Your receipts", [doc("Taxi receipt a.pdf", "Taxi receipt £12.00", "null", "null", "£12.00", { read: null }), doc("Taxi receipt b.pdf", "Taxi receipt £12.00", "null", "null", "£12.00", { read: null })], ["null", "null"]],
  ["a receipt on its own is known by its invoice number", "Your receipt", [stripe("9BF0758D-21008220", "2080-8093-2987", "£18.00", "Anthropic", { read: "9BF0758D-21008220" })[1]], ["9BF0758D-21008220"]],
  ["a # in front of a number is dropped", "Your order", [doc("Order.pdf", "Order #7053172204 £8.99", "GoDaddy", "#7053172204", "£8.99", { read: "7053172204" })], ["7053172204"]],
];
const b64 = (s) => Buffer.from(s).toString("base64url");
const all = new Map(), reads = [];
const byText = (s) => [...all.values()].find((d) => s.includes(d.key));
MAILS.forEach(([, subject, docs], m) => docs.forEach((d, i) => all.set(`${m}-${i}`, { ...d, key: `KEY<${m}/${i}>` })));
all.set("body9", { key: "KEY<body9>", ai: inv("I-1001", "£3.00").ai });
let out = null;

http.createServer((q, r) => {
  let b = ""; q.on("data", (d) => (b += d)).on("end", () => {
    const u = q.url, s = (o) => { r.writeHead(200, { "content-type": "application/json" }); r.end(typeof o === "string" ? o : JSON.stringify(o)); };
    let m;
    if (u === "/feed") return s([{ json: { user_token: "g", emails: MAILS.map(([, subject], i) => ({ id: "m" + i, subject })) } }]);
    if (u === "/done") { out = JSON.parse(b); return s({}); }
    if ((m = u.match(/messages\/m(\d+)\/attachments\/(\d+)/))) return s({ data: b64(`%PDF ${all.get(m[1] + "-" + m[2]).key}`) });
    if ((m = u.match(/messages\/m(\d+)\?/))) {
      const [, subject, docs] = MAILS[m[1]];
      return s({ id: "m" + m[1], threadId: "t", snippet: "s", payload: { headers: [{ name: "Subject", value: subject }, { name: "From", value: "a@b" }], mimeType: "multipart/mixed", parts: [
        { mimeType: "text/html", body: { data: b64(`<html><img src="cid:l1">${m[1] === "9" ? "KEY<body9>" : "hello"}</html>`) } },
        ...docs.map((d, i) => ({ filename: d.file, mimeType: d.type || (/pdf$/.test(d.file) ? "application/pdf" : "image/png"), headers: d.cid ? [{ name: "Content-ID", value: `<${d.cid}>` }] : [], body: { attachmentId: String(i), size: d.size || 40000 } }))] } });
    }
    if (u.includes("mistral")) {
      const j = JSON.parse(b).document, url = j.document_url || j.image_url, d = byText(Buffer.from(url.split("base64,")[1], "base64").toString());
      reads.push([d.key, j.document_url ? "pdf" : "image", url.slice(5, 25)]);
      return s({ pages: [{ index: 0, markdown: `${d.text || ""}\n${d.key}` }] });
    }
    if (u.includes("openai") && JSON.parse(b).model !== "gpt-6-luna") return s({ error: { message: "This model has been shut down" } });
    if (u.includes("openai")) return s({ choices: [{ message: { content: JSON.stringify(byText(JSON.parse(b).messages[1].content).ai) } }] });
    s({});
  });
}).listen(PORT, "127.0.0.1", async function () {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, "../out/reading-fixes/Branch G Worker - reading fixes.json"), "utf8")), w = [].concat(raw)[0];
  const nodes = w.nodes.filter((n) => !/stickyNote|executeWorkflowTrigger/.test(n.type)).map((n) => structuredClone(n)), con = structuredClone(w.connections);
  for (const n of nodes) {
    delete n.credentials;
    if (n.type.endsWith("httpRequest")) { n.typeVersion = 4.2; n.parameters.authentication = "none"; for (const h of n.parameters.headerParameters?.parameters || []) if (/auth|key|secret/i.test(h.name)) h.value = "test"; }
    if (n.type.endsWith(".if")) { n.typeVersion = 2.2; n.parameters.conditions.options.version = 2; }
    if (n.type.endsWith(".merge")) n.typeVersion = 3;
  }
  const code = (name, js) => nodes.push({ parameters: { jsCode: js }, type: "n8n-nodes-base.code", typeVersion: 2, position: [0, 0], id: name, name });
  nodes.push({ parameters: {}, type: "n8n-nodes-base.manualTrigger", typeVersion: 1, position: [0, 0], id: "s", name: "Start" });
  code("Feed", `return await this.helpers.httpRequest({url:'http://127.0.0.1:${PORT}/feed',json:true})`);
  code("Done", `await this.helpers.httpRequest({method:'POST',url:'http://127.0.0.1:${PORT}/done',json:true,body:$input.all().map(i=>({json:i.json,file:i.binary?.data?.fileName,type:i.binary?.data?.mimeType,data:i.binary?.data?.data}))}); return []`);
  delete con["Execute Workflow Trigger"];
  const to = (n) => ({ main: [[{ node: n, type: "main", index: 0 }]] });
  Object.assign(con, { Start: to("Feed"), Feed: to("G6.7 Empty Input Guard"), "G20 Final Sub-Workflow Packaging": to("Done") });
  const text = JSON.stringify([{ id: "test-worker", name: "worker", active: false, settings: { executionOrder: "v1" }, nodes, connections: con }]).replace(/https:\/\/([a-z0-9.-]+)/g, `http://127.0.0.1:${PORT}/$1`);
  fs.writeFileSync(T + "/worker.json", text);
  const env = { ...process.env, N8N_USER_FOLDER: T + "/home", N8N_DIAGNOSTICS_ENABLED: "false", N8N_VERSION_NOTIFICATIONS_ENABLED: "false", N8N_RUNNERS_ENABLED: "false", N8N_LOG_LEVEL: "error" };
  const n8n = (...a) => new Promise((done) => { const p = spawn(process.execPath, [path.join(N8N, "bin/n8n"), ...a], { env }); let o = ""; p.stdout.on("data", (d) => (o += d)); p.stderr.on("data", (d) => (o += d)); p.on("close", () => done(o)); });
  await n8n("import:workflow", `--input=${T}/worker.json`);
  const log = await n8n("execute", "--id=test-worker");
  if (!out) { console.log("FAIL the worker did not finish", log.slice(0, 1500)); process.exit(1); }
  const owner = (d) => { const key = Buffer.from(d.data || "", "base64").toString(); const hit = [...all].find(([, x]) => key.includes(x.key)); return hit ? (hit[0] === "body9" ? "9" : hit[0].split("-")[0]) : "?"; };
  MAILS.forEach(([name, , docs, want], m) => {
    const got = out.filter((d) => owner(d) === String(m)), show = (d) => d.json["Invoice Number"] + (d.json["Is Refund"] ? " refund" : "");
    // Its own file, not a neighbour's: the number read must belong to the file that is attached.
    const own = got.every((d) => { const x = byText(Buffer.from(d.data, "base64").toString()); return (x.read === undefined ? x.ai["Invoice Number"] : x.read) === d.json["Invoice Number"]; });
    ok(name, own && got.map(show).sort().join() === [...want].sort().join(), { got: got.map(show), want, own });
  });
  ok("a name the AI wrote as null is empty, not a word", out.filter((d) => owner(d) === "14").every((d) => d.json["Invoice Vendor"] === null), out.filter((d) => owner(d) === "14").map((d) => d.json));
  ok("nothing without an owner", out.every((d) => owner(d) !== "?"), out.filter((d) => owner(d) === "?"));
  ok("small logos are never sent to be read", !reads.some(([k]) => k === "KEY<8/0>" || k === "KEY<9/0>"), reads);
  const src = (m, n) => out.find((d) => owner(d) === String(m) && d.json["Invoice Number"] === n)?.json.agentSource;
  ok("every document carries its own text, email, sender and file name", out.every((d) => { const a = d.json.agentSource, m = owner(d); return a && a.messageId === "m" + m && a.sender === "a@b" && a.filename && a.text.includes(`KEY<${m === "9" ? "body9" : m + "/"}`); }), out.map((d) => d.json.agentSource));
  ok("a merged invoice and receipt keep both texts, separate invoices only their own", /Amount paid/.test(src(0, "EGI641F4-207901")?.text) && /Total \$12\.96/.test(src(0, "EGI641F4-207901")?.text) && src(1, "A-1001")?.text.includes("A-1001") && !src(1, "A-1001")?.text.includes("A-1002"), [src(0, "EGI641F4-207901"), src(1, "A-1001")]);
  ok("the plain-file PDF was read as a PDF", reads.some(([k, how, t]) => k === "KEY<10/0>" && how === "pdf" && t.startsWith("application/pdf")), reads);
  console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);
});

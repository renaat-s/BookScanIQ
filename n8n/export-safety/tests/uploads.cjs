// The whole upload path: the real upload-receipt function, the patched "Invoice IQ V4" behind a real n8n webhook, and the
// real update-scan-progress function, on a throwaway database. Google, OpenAI and the PDF reader are stand-ins; no live key is used.
// Usage: node uploads.cjs   (after ../patch-connection-keys.cjs). Same needs as run.cjs.
const { VAULT } = require("./vault.cjs");
const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto"), { execFileSync, spawn, spawnSync } = require("child_process");
const repo = path.join(__dirname, "../../.."), T = path.join(__dirname, "t", "uploads");
const PG = process.env.PG_BIN || "C:/Program Files/PostgreSQL/17/bin", N8N = process.env.N8N_DIR || path.join(process.env.APPDATA || "", "npm/node_modules/n8n");
const PORT = 8951, HOOK = 8952, DBPORT = 54409, USER = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222";
Object.assign(process.env, { TEST_DB: `postgres://postgres@127.0.0.1:${DBPORT}/postgres`, TEST_USER: USER, PG_MODULE: path.join(N8N, "node_modules/pg") });
fs.rmSync(T, { recursive: true, force: true }); fs.mkdirSync(T, { recursive: true });
let failed = 0;
const ok = (n, c, i) => { console.log(c ? "PASS" : "FAIL", n, c ? "" : JSON.stringify(i)); if (!c) failed++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const { categories } = require("../upload-categories.json");

const SLOW = 6000; // how long the stand-in AI takes over a photo
const st = { ai: [], pdfReads: 0, drive: [], sheet: [["Date", "Type", "Amount", "Vendor", "Number", "Link", "Folder"]], answers: {}, texts: {}, hookDown: false };
const fns = {};
console.info = () => {};
const say = console.log, note = fs.createWriteStream(T + "/functions.log");
console.log = (...x) => (/^(PASS|FAIL|ALL|\d+ FAILED)/.test(x[0]) ? say(...x) : note.write(x.map((y) => JSON.stringify(y)).join(" ") + "\n"));
console.error = (...x) => note.write(x.map(String).join(" ") + "\n");
// The live function runs on Deno. n8n's "ignore bots" setting refuses Node's own name.
const plainFetch = globalThis.fetch;
globalThis.fetch = (u, o = {}) => plainFetch(u, { ...o, headers: { ...o.headers, "user-agent": "Deno/2.1.4 (variant; SupabaseEdgeRuntime/1.69.4)" } });
globalThis.Deno = { env: { get: (k) => ({ N8N_WEBHOOK_SECRET: "test", N8N_UPLOAD_RECEIPT_WEBHOOK_URL: `http://127.0.0.1:${st.hookDown ? 1 : HOOK}/webhook/invoiceiq/invoice-upload` })[k] ?? "x" }, serve: (h) => { fns.next = h; } };

const server = http.createServer((q, r) => {
  const c = []; q.on("data", (d) => c.push(d)).on("end", async () => {
    const b = Buffer.concat(c).toString(), u = decodeURIComponent(q.url), s = (o, code = 200) => { r.writeHead(code, { "content-type": "application/json" }); r.end(JSON.stringify(o)); };
    let j = null; try { j = JSON.parse(b); } catch {}
    try {
      if (u.includes("update-scan-progress")) { const a = await fns.progress(new Request("http://x/", { method: "POST", headers: { "x-workflow-secret": q.headers["x-workflow-secret"] || "" }, body: b })); st.progress = [a.status, await a.text()]; r.writeHead(a.status, { "content-type": "application/json" }); return r.end(st.progress[1]); }
      if (u.includes("agent-record")) { const a = await fns.agent(new Request("http://x/", { method: "POST", headers: { "x-workflow-secret": q.headers["x-workflow-secret"] || "" }, body: b })); st.agent = [...(st.agent || []), [a.status, j, await a.text()]]; r.writeHead(a.status, { "content-type": "application/json" }); return r.end(st.agent.at(-1)[2]); }
      if (u.includes("review-gate")) return s({ approved: false });
      if (u.includes("openai")) {
        const content = j.messages[1].content, photo = Array.isArray(content);
        const url = photo ? content[1].image_url.url : "", key = photo ? Buffer.from(url.split(",")[1], "base64").toString().match(/KEY-\w+/)?.[0] : content.match(/KEY-\w+/)?.[0];
        st.ai.push({ photo, type: url.slice(0, 23), key, category: j.response_format.json_schema.schema.properties["Invoice Category"], system: j.messages[0].content });
        if (photo) await wait(SLOW);
        const a = st.answers[key];
        return a ? s({ choices: [{ message: { content: JSON.stringify(a) } }] }) : s({ error: { message: "bad image" } }, 400);
      }
      if (u.includes("mistral")) { st.pdfReads++; const key = Buffer.from(j.document.document_url.split(",")[1], "base64").toString("latin1").match(/KEY-\w+/)?.[0]; return s({ pages: [{ index: 0, markdown: key + (st.texts[key] || "") }] }); }
      if (/oauth2|identity|oauth\.platform/.test(u)) return s({ access_token: "t", refresh_token: "n" });
      if (/user_credentials|rpc\/open_connection/.test(u)) return s([{ user_id: USER, google_refresh_token: "g", business_name: "Own Studio", user_spreadsheet_id: "sh", uncat_folder_id: "uncat", folder_mapping: { "2026_02_February_Expense": "feb" } }]);
      if (u.includes("/upload/drive")) {
        const p = b.split(/--bookscaniq[^\r\n]*\r?\n?/).filter((x) => x.trim()), meta = JSON.parse(p[0].split("\r\n\r\n")[1]), data = Buffer.from(p[1].split("\r\n\r\n")[1].trim(), "base64");
        const f = { id: "file" + (st.drive.length + 1), ...meta, md5Checksum: crypto.createHash("md5").update(data).digest("hex"), mimeType: "x" }; st.drive.push(f); return s(f);
      }
      if (u.includes("/drive/v3/files")) return s(q.method === "GET" ? { files: st.drive, parents: ["root"] } : { id: "fold" });
      if (u.includes(":append")) { st.sheet.push(...j.values); return s({}); }
      if (u.includes("/spreadsheets/")) return s({ values: st.sheet });
      s({});
    } catch (e) { console.error("stand-in", e); s({}, 500); }
  });
});

(async () => {
  execFileSync(PG + "/initdb.exe", ["-D", T + "/pg", "-U", "postgres", "-A", "trust", "-E", "UTF8", "--no-sync"], { stdio: "ignore" });
  spawnSync(PG + "/pg_ctl.exe", ["-D", T + "/pg", "-o", `-p ${DBPORT} -c listen_addresses=127.0.0.1`, "-l", T + "/pg.log", "-w", "start"], { stdio: "ignore" });
  const { pool } = require("./supabase-shim.cjs");
  const sql = async (s, a) => (await pool.query(s, a)).rows;
  let live;
  try {
    await sql(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema extensions;
      ${VAULT}
      create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb, created_at timestamptz default now());
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
      create function auth.role() returns text language sql stable as $$ select current_user::text $$;
      grant usage on schema auth, public to anon, authenticated, service_role; create publication supabase_realtime;`);
    const dir = path.join(repo, "supabase/migrations"), skipped = [];
    for (const f of fs.readdirSync(dir).sort()) try { await sql(fs.readFileSync(path.join(dir, f), "utf8").replace(/CREATE EXTENSION IF NOT EXISTS pg_(cron|net)[^;]*;/gi, "")); } catch (e) { skipped.push(f + ": " + e.message); }
    ok("the new migration applies on top of the existing ones", !skipped.some((s) => s.startsWith("20261227")), skipped);
    await sql(`insert into auth.users (id, email) values ($1,'a@test'), ($2,'b@test')`, [USER, OTHER]);
    await sql("delete from agent_settings"); // these tests start without AgentAssist
    const esbuild = require(path.join(process.env.TOOLS || path.join(repo, "node_modules"), "esbuild"));
    for (const [name, f] of [["upload", "upload-receipt"], ["progress", "update-scan-progress"], ["agent", "agent-record"]]) {
      await esbuild.build({ entryPoints: [path.join(repo, "supabase/functions", f, "index.ts")], outfile: `${T}/${f}.cjs`, bundle: true, platform: "node", format: "cjs", logLevel: "error",
        plugins: [{ name: "shim", setup: (b) => { b.onResolve({ filter: /anthropic-ai/ }, () => ({ path: path.join(__dirname, "anthropic-shim.cjs"), external: true })); b.onResolve({ filter: /supabase-js/ }, () => ({ path: path.join(__dirname, "supabase-shim.cjs"), external: true })); b.onResolve({ filter: /esm\.sh\/stripe/ }, () => ({ path: "stripe", namespace: "none" })); b.onLoad({ filter: /.*/, namespace: "none" }, () => ({ contents: "export default class {}" })); } }] });
      require(`${T}/${f}.cjs`); fns[name] = fns.next;
    }
    await new Promise((r) => server.listen(PORT, "127.0.0.1", r));

    // The upload branch only, with its real webhook. Exports to Xero and QuickBooks are covered by run.cjs.
    const w = [].concat(JSON.parse(fs.readFileSync(path.join(__dirname, "../out/connection-keys/Invoice IQ V4 - connection keys.json"), "utf8")))[0], names = new Set(), todo = ["H0 Invoice Document Receiver"], nodes = [], connections = {};
    while (todo.length) {
      const n = todo.pop(); if (names.has(n) || /^[FI]-1/.test(n)) continue; names.add(n);
      const x = structuredClone(w.nodes.find((y) => y.name === n)); delete x.credentials; nodes.push(x);
      if (x.type.endsWith(".webhook")) { x.parameters.authentication = "none"; x.typeVersion = 2; x.webhookId = "test"; }
      if (x.type.endsWith("respondToWebhook")) x.typeVersion = 1.1;
      if (x.type.endsWith("httpRequest")) { x.typeVersion = 4.2; if (x.parameters.authentication) x.parameters.authentication = "none"; for (const h of x.parameters.headerParameters?.parameters || []) if (/secret|apikey|authorization/i.test(h.name)) h.value = "test"; for (const p of x.parameters.bodyParameters?.parameters || []) if (/client_/.test(p.name)) p.value = "test"; }
      if (x.type.endsWith(".if")) { x.typeVersion = 2.2; x.parameters.conditions.options.version = 2; }
      if (x.type.endsWith("extractFromFile")) x.typeVersion = 1;
      if (x.retryOnFail) { x.waitBetweenTries = 1; x.maxTries = 2; }
      if (w.connections[n]) { connections[n] = { main: w.connections[n].main.map((o) => (o || []).filter((c) => !/^[FI]-1/.test(c.node))) }; connections[n].main.flat().forEach((c) => todo.push(c.node)); }
    }
    fs.writeFileSync(T + "/v4.json", JSON.stringify([{ id: "test-upload", name: "upload", active: false, settings: { executionOrder: "v1" }, nodes, connections }]).replace(/https:\/\/(?!drive\.google)([a-z0-9.-]+\.(?:co|com|app|ai))(?=[\/"'\\])/g, `http://127.0.0.1:${PORT}/$1`));
    const env = { ...process.env, N8N_USER_FOLDER: T + "/home", N8N_PORT: HOOK, N8N_RUNNERS_BROKER_PORT: "8953", N8N_DIAGNOSTICS_ENABLED: "false", N8N_VERSION_NOTIFICATIONS_ENABLED: "false", N8N_LOG_LEVEL: "error" };
    const run = (...a) => spawnSync(process.execPath, [path.join(N8N, "bin/n8n"), ...a], { env, encoding: "utf8" });
    fs.writeFileSync(T + "/n8n.log", [run("import:workflow", `--input=${T}/v4.json`), run("update:workflow", "--id=test-upload", "--active=true")].map((x) => x.stdout + x.stderr).join("\n"));
    live = spawn(process.execPath, [path.join(N8N, "bin/n8n"), "start"], { env, stdio: ["ignore", fs.openSync(T + "/n8n.log", "a"), fs.openSync(T + "/n8n.log", "a")] });
    for (let i = 0; i < 90; i++) { await wait(1000); if (await fetch(`http://127.0.0.1:${HOOK}/healthz/readiness`).then((r) => r.ok, () => false)) break; }
    // Ready means the workflow itself is switched on: until then its address answers 404.
    for (let i = 0; i < 240 && !fs.readFileSync(T + "/n8n.log", "utf8").includes("Editor is now accessible"); i++) await wait(500);

    const answer = (o) => ({ "Invoice Vendor": null, "Invoice Number": null, "Invoice Category": "Business Meals", "Invoice Type": "Expense", "Invoice Date": "02/28/2026", "Invoice Vendor Text": null, "Invoice Recipient Text": null, "Invoice Total": null, "Tax Amount": null, ...o });
    // Realistic sizes: Node keeps files under 4 KB in shared memory, where n8n's PDF step would still see the previous one.
    const FILL = 20000, jpg = (key) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(key + " "), Buffer.alloc(FILL, 1)]);
    const pdf = (key) => { const o = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>"]; let t = "%PDF-1.4\n%" + key + "\n%" + "x".repeat(FILL) + "\n"; const at = o.map((x, i) => { const p = t.length; t += `${i + 1} 0 obj${x}endobj\n`; return p; }); const x = t.length; return Buffer.from(t + `xref\n0 4\n0000000000 65535 f \n${at.map((p) => String(p).padStart(10, "0") + " 00000 n \n").join("")}trailer<</Size 4/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`); };
    const send = async (buf, type, o = {}) => { const f = new FormData(); f.append("file", new File([buf], "a", { type })); f.append("filename", o.name || "photo.jpg"); f.append("timestamp", "t"); if (o.force) f.append("force", "true"); const t = Date.now(), r = await fns.upload(new Request("http://x/", { method: "POST", headers: { Authorization: "Bearer x" }, body: f })); return { status: r.status, ms: Date.now() - t, ...(await r.json()) }; };
    const result = async (id) => { if (!id) return { status: "never sent" }; for (let i = 0; i < 40; i++) { const [x] = await sql("select * from document_uploads where id=$1", [id]); if (x && x.status !== "reading") return x; await wait(500); } return { status: "never finished", progress: st.progress }; };

    // The receipt that "failed" on 27 Dec: the name was only in the supplier's details.
    st.answers["KEY-A"] = answer({ "Invoice Vendor Text": "McDonald's Restaurant\n12 High Street", "Invoice Total": "$10.12" });
    let a = await send(jpg("KEY-A"), "image/jpeg");
    ok("the app hears back long before the photo has been read", a.received && a.uploadId && a.ms < SLOW / 2, a);
    const twin = await send(jpg("KEY-A"), "image/jpeg");
    ok("sending it again while it is being read is noticed", twin.duplicate && twin.reading === true, twin);
    let r = await result(a.uploadId);
    ok("shop name, total, date and a real category arrive", r.status === "done" && r.vendor === "McDonald's Restaurant" && r.total === "$10.12" && r.invoice_date === "28/02/2026" && r.category === "Business Meals" && !r.already_filed && r.web_view_link?.startsWith("https://drive.google.com/"), r);
    ok("the photo went to the AI as a picture, and not to our own reader", st.ai[0]?.photo && st.ai[0].type === "data:image/jpeg;base64," && st.pdfReads === 0, [st.ai[0]?.type, st.pdfReads]);
    ok("the AI can only answer with a category from the list", JSON.stringify(st.ai[0]?.category.enum) === JSON.stringify(categories) && categories.every((c) => c), st.ai[0]?.category);
    ok("it is filed once, in the right month, with one row", st.drive.length === 1 && st.drive[0].parents[0] === "feb" && st.sheet.length === 2 && st.sheet[1][3] === "McDonald's Restaurant" && st.sheet[1][0] === "'28/02/2026", [st.drive, st.sheet]);
    ok("it counts once towards the monthly allowance", (await sql("select 1 from invoices")).length === 1, await sql("select * from invoices"));

    const again = await send(jpg("KEY-A"), "image/jpeg");
    ok("the same file later gives a warning with what it was", again.duplicate && again.vendor === "McDonald's Restaurant" && again.total === "$10.12" && !again.reading, again);
    r = await result((await send(jpg("KEY-A"), "image/jpeg", { force: true })).uploadId);
    ok("uploading it anyway adds no second row, file or charge, and says so", r.already_filed && r.status === "done" && st.sheet.length === 2 && st.drive.length === 1 && (await sql("select 1 from invoices")).length === 1, [r, st.sheet]);

    // An invoice the owner sent, photographed: no currency next to the total, two tax rates and a time after the date.
    const kept = [st.sheet.length, st.drive.length, (await sql("select 1 from invoices")).length];
    st.answers["KEY-OWN"] = answer({ "Invoice Vendor": "Own Studio Ltd", "Invoice Recipient Text": "Bluepeak Hosting\n1 High Street", "Invoice Number": "OS-1", "Invoice Date": "28.02.2026 18:09", "Invoice Total": "62,83", Currency: "EUR", "Tax Amount": "2,96 + 0,15" });
    r = await result((await send(jpg("KEY-OWN"), "image/jpeg")).uploadId);
    const mine = st.sheet[st.sheet.length - 1];
    ok("the owner's own invoice is income from the customer, with its currency", r.status === "done" && r.vendor === "Bluepeak Hosting" && r.total === "62,83 EUR" && r.invoice_date === "28/02/2026" && /Income$/.test(mine[1]), [r, mine]);
    ok("both lookups of the account ask for the business name", ["H0.1 Fetch User Tokens", "G1.5 Fetch Refresh Token"].every((n) => w.nodes.find((x) => x.name === n).parameters.url.includes(",business_name&")), "");
    // Taken away again, so the counts below stay as they were.
    st.sheet.length = kept[0]; st.drive.length = kept[1]; await sql("delete from invoices where invoice_number = 'OS-1'");

    st.answers["KEY-B"] = answer({ "Invoice Vendor": "Acme", "Invoice Number": "AC-1", "Invoice Total": "£50.00", "Invoice Category": "Equipment" });
    const before = st.ai.length;
    r = await result((await send(pdf("KEY-B"), "application/pdf", { name: "b.pdf" })).uploadId);
    ok("a PDF is read as before, from its text", r.vendor === "Acme" && r.category === "Equipment" && st.pdfReads === 1 && st.ai[before]?.photo === false, [r, st.pdfReads, st.ai[before]?.photo]);

    a = await send(jpg("KEY-BLUR"), "image/jpeg");
    r = await result(a.uploadId);
    ok("an unreadable photo goes to Uncategorized, adds no row, and is reported", r.status === "unread" && r.vendor === null && st.drive.at(-1).parents[0] === "uncat" && st.sheet.length === 3, [r, st.drive.at(-1), st.sheet]);
    const retry = await send(jpg("KEY-BLUR"), "image/jpeg");
    ok("an unreadable photo may be tried again without a warning", Boolean(retry.received), retry);
    await result(retry.uploadId);

    // Habits of the new AI model.
    st.answers["KEY-N1"] = answer({ "Invoice Vendor": "null", "Invoice Number": "null", "Invoice Vendor Text": "Corner Cafe\n1 High Street", "Invoice Total": "£3.10", "Tax Amount": "null" });
    r = await result((await send(jpg("KEY-N1"), "image/jpeg")).uploadId);
    ok("the word null is never filed as a name or number", r.vendor === "Corner Cafe" && r.status === "done" && st.sheet.at(-1)[3] === "Corner Cafe" && st.sheet.at(-1)[4] === "N/A", [r, st.sheet.at(-1)]);
    st.answers["KEY-N2"] = answer({ "Invoice Vendor": "Anthropic", "Invoice Number": "2080-8093-2987", "Invoice Total": "£18.00" });
    st.texts["KEY-N2"] = "\nReceipt\nInvoice number 9BF0758D-21008220\nReceipt number 2080-8093-2987";
    r = await result((await send(pdf("KEY-N2"), "application/pdf", { name: "n2.pdf" })).uploadId);
    ok("a receipt is filed under the invoice number it prints", r.vendor === "Anthropic" && st.sheet.at(-1)[4] === "9BF0758D-21008220", [r, st.sheet.at(-1)]);
    const rows = st.sheet.length;
    st.answers["KEY-N3"] = answer({ "Invoice Vendor": "Anthropic", "Invoice Number": "9BF0758D-21008220", "Invoice Total": "£18.00" });
    await result((await send(pdf("KEY-N3"), "application/pdf", { name: "n3.pdf" })).uploadId);
    ok("so its invoice, arriving separately, adds no second row", st.sheet.length === rows, st.sheet);

    // AgentAssist recording, on for this account from here.
    ok("with recording off, nothing was sent to be checked", !st.agent, st.agent);
    await sql("insert into agent_settings (user_id, mode) values ($1, 'shadow')", [USER]);
    const seen = async (n) => { for (let i = 0; i < 40 && (st.agent || []).length < n; i++) await wait(250); return (await sql("select d.*, a.lane, a.checks, a.evidence from documents d join agent_decisions a on a.document_id = d.id order by a.created_at desc limit 1"))[0]; };
    const said = (x, id) => x?.checks.find((c) => c.id === id)?.result;
    st.answers["KEY-C"] = answer({ "Invoice Vendor": "Acme", "Invoice Number": "AC-2", "Invoice Total": "£60.00", "Tax Amount": "£10.00", "Invoice Category": "Equipment" });
    await result((await send(pdf("KEY-C"), "application/pdf", { name: "c.pdf" })).uploadId);
    let g = await seen(1);
    ok("an uploaded PDF is recorded with its text, tax and file name", g?.source === "upload" && g.filename === "c.pdf" && g.vendor === "Acme" && Number(g.tax_amount) === 10 && st.agent[0][1].documents[0].text.trim() === "KEY-C" && said(g, "amount") === "fail", [g, st.agent]);
    st.answers["KEY-D"] = answer({ "Invoice Vendor": "Acme", "Invoice Number": "AC-2", "Invoice Total": "£60.00" });
    await result((await send(jpg("KEY-D"), "image/jpeg", { name: "d.jpg" })).uploadId);
    g = await seen(2);
    ok("a photo is recorded without text, and a second copy of an invoice is noticed", g?.filename === "d.jpg" && st.agent[1][1].documents[0].text === "" && said(g, "amount") === "unclear" && said(g, "duplicate") === "fail" && g.lane === "needs_you", [g, st.agent[1], st.pdfReads, st.ai.map((x) => [x.key, x.photo])]);
    ok("documents filed before recording began count as possible duplicates", await (async () => { await fns.agent(new Request("http://x/", { method: "POST", headers: { "x-workflow-secret": "test" }, body: JSON.stringify({ userId: USER, documents: [{ fileId: "zz", vendor: "Acme", number: "AC-1", amount: "£50.00", date: "28/02/2026", type: "Expense" }] }) })); return said(await seen(2), "duplicate") === "fail"; })(), "");
    ok("strangers can't call it", (await fns.agent(new Request("http://x/", { method: "POST", body: "{}" }))).status === 401, "");

    st.hookDown = true;
    const down = await send(jpg("KEY-DOWN"), "image/jpeg");
    st.hookDown = false;
    ok("if n8n is down the app says nothing was filed", down.status === 502 && /nothing was filed/.test(down.error) && (await sql("select 1 from document_uploads where status='failed'")).length === 1, down);
    ok("a HEIC sent without conversion is refused", (await send(Buffer.from("0000ftypheic0000"), "image/heic")).status === 400, "");

    await fns.progress(new Request("http://x/", { method: "POST", headers: { "x-workflow-secret": "test" }, body: JSON.stringify({ userId: OTHER, uploadId: a.uploadId, invoices: [{ "Invoice Vendor": "Hacked", "Invoice Total": "1" }] }) }));
    ok("a result for one account can't land in another", (await sql("select vendor from document_uploads where id=$1", [a.uploadId]))[0].vendor === null, "");
    const as = async (role, uid, s) => { const c = await pool.connect(); try { await c.query("begin"); await c.query(`set local role ${role}`); await c.query("select set_config('test.uid', $1, true)", [uid]); return (await c.query(s)).rowCount; } catch (e) { return e.message; } finally { await c.query("rollback"); c.release(); } };
    ok("users see only their own uploads, visitors none, and nobody can edit them", (await as("authenticated", USER, "select 1 from document_uploads")) > 3 && (await as("authenticated", OTHER, "select 1 from document_uploads")) === 0 && /denied/.test(await as("anon", "", "select 1 from document_uploads")) && /denied/.test(await as("authenticated", USER, "update document_uploads set vendor='x'")), "");
    ok("users see only their own records", (await as("authenticated", USER, "select 1 from agent_decisions")) === 3 && (await as("authenticated", OTHER, "select 1 from agent_decisions")) === 0 && (await as("authenticated", OTHER, "select 1 from documents")) === 0 && /denied/.test(await as("anon", "", "select 1 from documents")), "");
    ok("users can't give themselves AgentAssist, or change a record", (await Promise.all(["insert into agent_settings (user_id, mode) values ('" + USER + "','shadow')", "update agent_settings set user_id='" + OTHER + "'", "delete from agent_settings", "update documents set vendor='x'", "update agent_decisions set lane='ready'", "delete from agent_decisions"].map((x) => as("authenticated", USER, x)))).every((x) => /denied/.test(x)), "");
    ok("not even the server can rewrite a past result", /denied/.test(await as("service_role", "", "update agent_decisions set lane='ready'")), "");
    ok("a record can't point at someone else's document", /foreign key/.test(await as("service_role", "", "insert into agent_decisions (user_id, document_id, mode, rules_version, lane, checks, evidence) select '" + OTHER + "', id, 'shadow', 1, 'ready', '[]', '{}' from documents limit 1")), "");
    await sql("delete from auth.users where id=$1", [USER]);
    ok("deleting the account removes all of it", (await sql("select 1 from documents union all select 1 from agent_decisions union all select 1 from agent_settings")).length === 0, "");
  } catch (e) { say(e); failed++; }
  finally {
    live?.kill(); server.close(); await pool.end().catch(() => {});
    spawnSync(PG + "/pg_ctl.exe", ["-D", T + "/pg", "-m", "immediate", "stop"], { stdio: "ignore" });
    console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);
  }
})();

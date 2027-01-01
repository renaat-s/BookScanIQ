// Runs both patched workflows in a local n8n against stand-in services and a throwaway database.
// Needs: PostgreSQL tools, n8n installed globally, and TOOLS = a node_modules folder with esbuild.
// TEST_DIR = where temporary files go. Set it outside the project if a dev server is watching this folder, or it slows the run to a crawl.
// Usage: node run.cjs     (after ../patch-connection-keys.cjs). Runs the five parts side by side; "node run.cjs scan" runs one.
const { execFileSync, spawn, spawnSync } = require("child_process");
const fs = require("fs"), path = require("path");
const build = require("./build.cjs");
const { VAULT } = require("./vault.cjs");
const PARTS = ["scan", "queue", "answers", "agent", "sync"], PART = process.argv[2];
if (!PART) {
  Promise.all(PARTS.map((p) => new Promise((done) => {
    const c = spawn(process.execPath, [__filename, p], { env: process.env }); let o = "";
    c.stdout.on("data", (d) => (o += d)); c.stderr.on("data", (d) => (o += d));
    c.on("close", (code) => { console.log(`== ${p}\n${o}`); done(code); });
  }))).then((codes) => process.exit(codes.some(Boolean) ? 1 : 0));
  return;
}
const N = PARTS.indexOf(PART);
const repo = path.join(__dirname, "../../.."), T = path.join(process.env.TEST_DIR || path.join(__dirname, "t"), PART);
const PG = process.env.PG_BIN || "C:/Program Files/PostgreSQL/17/bin";
const N8N = process.env.N8N_DIR || path.join(process.env.APPDATA || "", "npm/node_modules/n8n");
const TOOLS = process.env.TOOLS || path.join(repo, "node_modules");
const PORT = 8931 + N, DBPORT = 54399 + N, USER = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222";
const db = `postgres://postgres@127.0.0.1:${DBPORT}/postgres`;
process.env.TEST_DB = db; process.env.TEST_USER = USER; process.env.PG_MODULE = path.join(N8N, "node_modules/pg");
fs.rmSync(T, { recursive: true, force: true }); fs.mkdirSync(T, { recursive: true });

let failed = 0;
const ok = (name, cond, info) => { console.log(cond ? "PASS" : "FAIL", name, cond ? "" : JSON.stringify(info)); if (!cond) failed++; };
const base = `http://127.0.0.1:${PORT}`;
const get = (p) => fetch(base + p).then((r) => r.json());
const set = (o) => fetch(base + "/set", { method: "POST", body: JSON.stringify(o) });

(async () => {
  execFileSync(PG + "/initdb.exe", ["-D", T + "/pg", "-U", "postgres", "-A", "trust", "-E", "UTF8", "--no-sync"], { stdio: "ignore" });
  spawnSync(PG + "/pg_ctl.exe", ["-D", T + "/pg", "-o", `-p ${DBPORT} -c listen_addresses=127.0.0.1`, "-l", T + "/pg.log", "-w", "start"], { stdio: "ignore" });
  let server;
  const { pool } = require("./supabase-shim.cjs");
  const sql = async (s, a) => (await pool.query(s, a)).rows;
  try {
    await sql(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema extensions;
      ${VAULT}
      create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb, created_at timestamptz default now());
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
      create function auth.role() returns text language sql stable as $$ select current_user::text $$;
      grant usage on schema auth, public to anon, authenticated, service_role; create publication supabase_realtime;`);
    const dir = path.join(repo, "supabase/migrations"), skipped = [];
    for (const f of fs.readdirSync(dir).sort()) {
      try { await sql(fs.readFileSync(path.join(dir, f), "utf8").replace(/CREATE EXTENSION IF NOT EXISTS pg_(cron|net)[^;]*;/gi, "")); } catch (e) { skipped.push(f + ": " + e.message); }
    }
    ok("new migration applies on top of the existing ones", !skipped.some((s) => s.startsWith("202612")), skipped);
    await sql(`insert into auth.users (id, email) values ($1,'a@test'), ($2,'b@test')`, [USER, OTHER]);
    await sql(`insert into profiles (user_id) values ($1),($2) on conflict do nothing`, [USER, OTHER]);
    {
      const modes = async () => (await sql("select mode from agent_settings order by user_id = $1 desc", [USER])).map((r) => r.mode).join();
      ok("a new account gets AgentAssist, switched off", (await modes()) === "off,off", await modes());
      const forAll = fs.readFileSync(path.join(dir, "20261231180000_agentassist_for_everyone.sql"), "utf8");
      await sql("delete from agent_settings where user_id = $1", [OTHER]); await sql("update agent_settings set mode = 'on'"); await sql(forAll);
      ok("older accounts get it too, and nobody's choice changes", (await modes()) === "on,off", await modes());
      // The tests below start without it.
      await sql("delete from agent_settings");
    }
    await sql(`insert into user_credentials (user_id, google_refresh_token, user_spreadsheet_id, xero_refresh_token, xero_tenant_id, quickbooks_refresh_token, qb_realm_id)
      values ($1,'g','sh','X','T','Q','R') on conflict (user_id) do update set google_refresh_token='g', user_spreadsheet_id='sh', xero_refresh_token='X', xero_tenant_id='T', quickbooks_refresh_token='Q', qb_realm_id='R'`, [USER]);

    const esbuild = require(path.join(TOOLS, "esbuild"));
    for (const f of ["review-gate", "sync-ledger-log", "agent-record", "dashboard-live-stats", "run-scheduled-scans", "export-check", "missing-receipts", "month-file"]) {
      await esbuild.build({ entryPoints: [path.join(repo, "supabase/functions", f, "index.ts")], outfile: `${T}/${f}.cjs`, bundle: true, platform: "node", format: "cjs", logLevel: "error",
        plugins: [{ name: "shim", setup: (b) => { b.onResolve({ filter: /anthropic-ai/ }, () => ({ path: path.join(__dirname, "anthropic-shim.cjs"), external: true })); b.onResolve({ filter: /supabase-js/ }, () => ({ path: path.join(__dirname, "supabase-shim.cjs"), external: true })); b.onResolve({ filter: /esm\.sh\/stripe/ }, () => ({ path: path.join(__dirname, "stripe-shim.cjs"), external: true })); } }] });
    }
    server = spawn(process.execPath, [path.join(__dirname, "server.cjs")], { env: { ...process.env, PORT, FN_DIR: T }, stdio: ["ignore", "pipe", "inherit"] });
    await new Promise((r) => server.stdout.once("data", r));

    const env = { ...process.env, N8N_USER_FOLDER: T + "/home", N8N_DIAGNOSTICS_ENABLED: "false", N8N_VERSION_NOTIFICATIONS_ENABLED: "false", N8N_RUNNERS_ENABLED: "false", N8N_LOG_LEVEL: "error" };
    const n8n = (...a) => new Promise((res) => {
      const p = spawn(process.execPath, [path.join(N8N, "bin/n8n"), ...a], { env }); let o = "";
      p.stdout.on("data", (d) => (o += d)); p.stderr.on("data", (d) => (o += d));
      p.on("close", (code) => { fs.appendFileSync(T + "/n8n.log", `\n### ${a}\n${o}`); res({ code, o }); });
    });
    for (const [w, f] of [["v4", "connection-keys/Invoice IQ V4 - connection keys.json"], ["sweep", "connection-keys/InvoiceIQ Approved Export Sweep - connection keys.json"]]) {
      if (PART === "sync") break; // needs no workflow
      fs.writeFileSync(`${T}/${w}.json`, build(w, path.join(__dirname, "../out", f), PORT, USER));
      await n8n("import:workflow", `--input=${T}/${w}.json`);
    }
    const doc = (v, n, a, t, d = "10/12/2026") => ({ json: { "Invoice Vendor": v, "Invoice Number": n, "Invoice Total": a, "Invoice Date": d, "Invoice Type": t, "Invoice Category": "c", year: 2026, monthNumber: "12", monthName: "December", monthFolder: "12_December" },
      binary: { data: { data: Buffer.from(`${v}${n}${a}${t}`).toString("base64"), mimeType: "application/pdf", fileName: "a.pdf" } } });
    const refund = (...a) => { const d = doc(...a); d.json["Is Refund"] = true; return d; };
    const scan = async (docs, fault = {}) => { await set({ feed: docs, fault }); const r = await n8n("execute", "--id=test-v4"); await set({ fault: {} }); if (r.code && !/circular structure/.test(r.o)) console.log("  n8n:", r.o.slice(0, 400)); return get("/state"); };
    const night = async (fault = {}) => { await set({ fault }); const r = await n8n("execute", "--id=test-sweep"); await set({ fault: {} }); if (r.code && !/circular structure/.test(r.o)) console.log("  n8n:", r.o.slice(0, 400)); return get("/state"); };
    const rec = async (platform, vendor, type) => (await sql(`select * from accounting_exports where platform=$1 and vendor=$2 and ($3::text is null or entry_type=$3)`, [platform, vendor, type ?? null]))[0];
    const size = (s) => [s.xero.length, s.bills.length, s.invs.length].join();
    const count = (s, v) => [s.xero.filter((x) => x.Contact.Name === v).length, [...s.bills, ...s.invs].filter((x) => (x.VendorRef || x.CustomerRef).name?.startsWith(v)).length].join();
    const sync = () => fetch(base + "/functions/v1/sync-ledger-log", { method: "POST", body: '{"force":true}' }).then((r) => r.json());
    /** Runs SQL the way the signed-in user's browser would. */
    const as = async (role, uid, s, a) => { const c = await pool.connect(); try { await c.query("begin"); await c.query(`set local role ${role}`); await c.query("select set_config('test.uid', $1, true)", [uid]); const r = await c.query(s, a); await c.query("commit"); return r; } catch (e) { await c.query("rollback"); return { error: e.message, rowCount: 0 }; } finally { c.release(); } };

    const first = [doc("O'Brien & Sons", "INV/001", "£120.00", "Expense"), doc("Resend", "Z9REUTPH-0003", "$20.00 USD", "Income"), doc("Resend", "Z9REUTPH-0003", "$20.00 USD", "Expense"), doc("MyClaw", null, "10", "Expense"), doc("Acme", "AC-77", "£50.00", "Income"), { json: Object.fromEntries(Object.keys(doc().json).map((k) => [k, null])), binary: doc().binary }];
    const seven = [...first, doc("Seven", "S-700", "£70.00", "Expense")];
    const queue = (on) => sql(`update profiles set review_queue_enabled = $2 where user_id = $1`, [USER, on]);
    const clean = async () => ok("nothing is left half way", (await sql("select 1 from accounting_exports where status='posting'")).length === 0, await sql("select vendor,platform from accounting_exports where status='posting'"));
    const all = () => sql("select vendor,platform,entry_type,status,reason,detail,decision from accounting_exports order by 1,2");
    let s;

    if (PART === "scan") {
      s = await scan(first, { lost: "xero" });
      ok("scan posts the two clear documents once each, although Xero's first answer was lost", size(s) === "2,1,1", [size(s), s.xero]);
      ok("QuickBooks files are named after the invoice", s.uploadNames.length === 2 && s.uploadNames.includes("INV-001.pdf") && s.uploadNames.includes("AC-77.pdf"), s.uploadNames);
      ok("unreadable document still goes to the Uncategorized folder", s.files.some((f) => f.parents?.includes("uncat")), s.files);
      ok("same invoice read both ways is held", (await sql(`select 1 from accounting_exports where vendor='Resend' and status='held' and reason='income_or_expense'`)).length === 4, await all());
      ok("no currency shown is held", (await rec("xero", "MyClaw"))?.reason === "currency" && (await rec("quickbooks", "MyClaw"))?.reason === "currency", await all());
      s = await scan(seven, { xeroLookup: true, lost: "quickbooks" });
      ok("scanning again adds nothing to the first documents", size(s) === "2,2,1", size(s));
      ok("Xero unavailable: nothing posted there; QuickBooks posted once with its answer lost", count(s, "Seven") === "0,1" && (await rec("xero", "Seven")).reason === "no_answer" && ["posted", "failed"].includes((await rec("quickbooks", "Seven")).status) && (await rec("quickbooks", "Seven")).reason !== "rejected", await all());
      s = await scan(seven);
      ok("next scan completes Xero only, and confirms QuickBooks", count(s, "Seven") === "1,1" && (await rec("quickbooks", "Seven")).status === "posted" && size(s) === "3,2,1", [size(s), await all()]);
      s = await scan([doc("Gated", "G-100", "£5.00", "Expense")], { gate: true });
      ok("no answer from BookScanIQ means nothing is posted", count(s, "Gated") === "0,0", count(s, "Gated"));
      const before = s.uploads;
      s = await scan([doc("Sterling", "ST-18", "£18.00", "Expense")], { multiCurrency: true });
      const st18 = await rec("quickbooks", "Sterling");
      ok("QuickBooks refusal is recorded with its reason", st18.reason === "rejected" && /Multi Currency/.test(st18.detail) && (await rec("xero", "Sterling")).status === "posted", await all());
      ok("no bill means no PDF uploaded to QuickBooks", s.uploads === before && count(s, "Sterling") === "1,0", [before, s.uploads]);
      s = await scan([doc("Sterling", "ST-18", "£18.00", "Expense")]);
      ok("once QuickBooks accepts it, the bill and its PDF go in once", s.uploads === before + 1 && count(s, "Sterling") === "1,1", [before, s.uploads, await all()]);

      // The live case: earlier scans held the refund as "income or expense". Now it is known to be a refund.
      s = await scan([refund("Resend", "Z9REUTPH-0003", "$20.00 USD", "Income"), first[2]]);
      ok("a refund is held as a refund, and the purchase itself goes out once", count(s, "Resend") === "1,1" && s.xero.find((x) => x.Contact.Name === "Resend").Type === "ACCPAY" && (await rec("xero", "Resend", "income")).reason === "refund" && (await rec("quickbooks", "Resend", "income")).reason === "refund", await all());
      s = await scan([doc("Newco", "N-501", "£5.01", "Expense"), refund("Newco", "N-501", "£5.01", "Income")]);
      ok("purchase and refund found together: one bill, one held refund", count(s, "Newco") === "1,1" && (await rec("xero", "Newco", "income")).reason === "refund", await all());
      await clean();

      // Two runs asking about the same document at the same moment.
      const ask = (runId) => fetch(base + "/functions/v1/review-gate", { method: "POST", body: JSON.stringify({ action: "check", platform: "xero", runId, userId: USER, driveFileId: "race", document: { vendor: "Race", number: "R-100", amount: "£1.00", type: "Expense" } }) }).then((r) => r.json());
      const race = await Promise.all(["a", "b", "c", "d"].map(ask));
      ok("only one of several simultaneous runs may post", race.filter((r) => r.approved).length === 1, race);
    }

    if (PART === "agent") {
      // AgentAssist recording: off by default, and never able to disturb a scan.
      await scan(first);
      s = await get("/state");
      ok("with recording off, no document text leaves the workflow", !s.agentCalls && (await sql("select 1 from documents")).length === 0, s.agentCalls);
      await sql("insert into agent_settings (user_id, mode) values ($1, 'shadow')", [USER]);
      const told = (d, text, o = {}) => { d.json.agentSource = { text, messageId: "m1", sender: "Shop <a@shop.test>", filename: "Invoice.pdf", ...o }; return d; };
      const good = () => told(doc("Goodco", "GC-100", "£12.00", "Expense"), "Invoice\nGoodco Ltd\nGC-100\n10 December 2026\nTotal £12.00");
      const bad = () => told(doc("Badco", "BC-100", "£99.00", "Expense"), "Invoice\nBadco\nBC-100\n10 December 2026\nTotal £9.90");
      const boxes = async () => Object.fromEntries((await sql("select d.vendor, d.sender, d.gmail_message_id, d.source, d.amount::float, a.lane, a.checks, a.evidence from documents d join agent_decisions a on a.document_id = d.id order by a.created_at")).map((x) => [x.vendor, { ...x, by: Object.fromEntries(x.checks.map((c) => [c.id, c.result])) }]));
      s = await scan([good(), bad()], { agent: true });
      ok("recording failing doesn't stop filing or posting", count(s, "Goodco") === "1,1" && count(s, "Badco") === "1,1" && s.agentCalls > 0 && (await sql("select 1 from documents")).length === 0, [s.agentCalls, size(s)]);
      s = await scan([good(), bad()]);
      let b = await boxes();
      ok("each document is recorded with its own text and origin", b.Goodco?.sender === "Shop <a@shop.test>" && b.Goodco.gmail_message_id === "m1" && b.Goodco.source === "email" && b.Goodco.amount === 12 && /Total £12\.00/.test(b.Goodco.evidence.amount.quote), b);
      ok("a wrong amount is caught, a right one isn't", b.Goodco?.by.amount === "pass" && b.Goodco.lane === "quick_look" && b.Badco?.by.amount === "fail" && b.Badco.lane === "needs_you", b);
      await scan([good(), bad()]);
      ok("scanning again adds no second document and no repeated result", (await sql("select 1 from documents")).length === 2 && (await sql("select 1 from agent_decisions")).length === 2, "");
      ok("the document's text itself is not stored", !(await sql("select row_to_json(d)::text || coalesce((select string_agg(a.checks::text, '') from agent_decisions a where a.document_id = d.id), '') t from documents d")).some((x) => /Total £/.test(x.t)), "");
      // The user's own switch and answers.
      const goodId = (await sql("select id from documents where vendor = 'Goodco'"))[0].id;
      // Straight to the function: the workflow in front of it is covered above.
      const record = (...docs) => fetch(base + "/functions/v1/agent-record", { method: "POST", body: JSON.stringify({ userId: USER, source: "email", documents: docs.map(({ json: d }, i) => ({ fileId: files[i], vendor: d["Invoice Vendor"], number: d["Invoice Number"], amount: d["Invoice Total"], date: d["Invoice Date"], type: d["Invoice Type"], ...d.agentSource })) }) }).then((r) => r.json());
      const files = ["Goodco", "Badco"]; for (const i in files) files[i] = (await sql("select drive_file_id from documents where vendor = $1", [files[i]]))[0].drive_file_id;
      const say = (who, id, a = "yes") => as("authenticated", who, `insert into agent_answers (document_id, question, answer, about) values ('${id}', 'correct', '${a}', 'x')`);
      ok("an account without a row can't switch itself on", Boolean((await as("authenticated", OTHER, `insert into agent_settings (user_id, mode) values ('${OTHER}', 'on')`)).error) && (await as("authenticated", OTHER, "update agent_settings set mode = 'on'")).rowCount === 0, "");
      ok("the user can't choose the silent setting", Boolean((await as("authenticated", USER, "update agent_settings set mode = 'shadow'")).error), "");
      ok("the user can save and read their business name, and nobody else's", (await as("authenticated", USER, "update user_credentials set business_name = 'Own Studio'")).rowCount === 1 && (await as("authenticated", USER, "select business_name from user_credentials")).rows?.[0]?.business_name === "Own Studio" && !(await as("authenticated", OTHER, `select business_name from user_credentials where user_id = '${USER}'`)).rowCount && Boolean((await as("authenticated", USER, "select google_refresh_token from user_credentials")).error) && Boolean((await as("anon", USER, "select business_name from user_credentials")).error), "");
      ok("the user can switch it on", (await as("authenticated", USER, "update agent_settings set mode = 'on'")).rowCount === 1, "");
      ok("nobody can answer about someone else's document", Boolean((await say(OTHER, goodId)).error), "");
      ok("the user can answer, but not change or remove an answer", (await say(USER, goodId)).rowCount === 1 && Boolean((await as("authenticated", USER, "update agent_answers set answer = 'no'")).error) && Boolean((await as("authenticated", USER, "delete from agent_answers")).error), "");
      ok("others see no answers", (await as("authenticated", OTHER, "select * from agent_answers")).rowCount === 0, "");
      await record(good(), bad()); b = await boxes();
      ok("after \"that's right\", the supplier counts as known", b.Goodco.by.history === "pass" && b.Badco.by.history === "unclear", b);
      await say(USER, goodId, "undone"); await record(good(), bad()); b = await boxes();
      ok("taking the answer back undoes that", b.Goodco.by.history === "unclear", b.Goodco);
      const before = (await sql("select 1 from agent_decisions")).length; const other = good(); other.json["Invoice Date"] = "11/12/2026"; await record(other, bad());
      ok("a different reading is recorded even when the checks come out the same", (await sql("select 1 from agent_decisions")).length > before, before);
      // A payment confirmation and its invoice, found in the same scan: whichever is saved first.
      const mailId = (ms) => ms.toString(16).padStart(11, "0") + "abcde", then = Date.UTC(2026, 11, 10, 9);
      const invoice = told(doc("Paidco Ltd", "PC-7", "£18.00", "Expense"), "Invoice\nPaidco Ltd\nPC-7\n10 December 2026\nTotal £18.00", { messageId: mailId(then + 8000) });
      const thanks = told(doc("Paidco, PBC", null, null, "Expense"), "Your plan is confirmed\nPaidco, PBC\nYour payment method has been charged", { messageId: mailId(then) }); thanks.json["Invoice Date"] = null;
      files.splice(0, 2, "paid-mail", "paid-invoice"); await record(thanks, invoice); b = await boxes();
      ok("a payment confirmation is matched to its invoice from the same scan", b["Paidco, PBC"]?.lane === "quick_look" && b["Paidco, PBC"].evidence.confirms?.value === "paid-invoice" && /£18\.00 document from Paidco Ltd, dated 10 December 2026/.test(b["Paidco, PBC"].checks[0].reason) && !b["Paidco Ltd"]?.by.confirmation, b["Paidco, PBC"]);
      // The second reading: only with a key, once per text, and never in the way.
      const asked = async () => (await get("/state")).asked?.length ?? 0, latest = async (v) => { const all = await boxes(); return all[v]; };
      const twin = (amount) => told(doc("Twinco", "TW-1", amount, "Expense"), "Invoice\nTwinco\nTW-1\n10 December 2026\nTotal £30.00");
      files.splice(0, 9, "twin"); await record(twin("£30.00"));
      ok("without a key nothing is sent to Claude", (await asked()) === 0 && (await latest("Twinco")).by.second_read === "not_run", await latest("Twinco"));
      const answer = (o) => ({ supplier: "Twinco", amount: 30, currency: "GBP", date: "2026-12-10", kind: "invoice", ...o });
      await set({ claudeKey: "test", claude: "down" }); await record(twin("£30.00"));
      ok("Claude failing is only recorded as not checked", (await asked()) === 1 && (await latest("Twinco")).by.second_read === "not_run", await latest("Twinco"));
      await set({ claude: answer() }); const made = await record(twin("£30.00")); b = await latest("Twinco");
      ok("the next scan reads it, and an agreeing reading passes", made.recorded === 1 && (await asked()) === 2 && b.by.second_read === "pass" && b.evidence.second_read.reading.amount === 30 && !/Total £30/.test(JSON.stringify(b.evidence.second_read)), b);
      await record(twin("£30.00")); await record(twin("£13.00")); b = await latest("Twinco");
      ok("the same text is never paid for twice, yet a new first reading is compared again", (await asked()) === 2 && b.by.second_read === "fail" && /£30\.00, not £13\.00/.test(b.checks.find((c) => c.id === "second_read").reason), [await asked(), b]);
      // Photos: fetched from the user's Drive, only when needed.
      const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("made-up photo")]).toString("base64"), drive = async (list) => { const now = await get("/state"); await set({ files: [...now.files, ...list.map(([id, mimeType, md5Checksum, , size = "17"]) => ({ id, mimeType, md5Checksum, size }))], raw: { ...now.raw, ...Object.fromEntries(list.map(([id, , , data]) => [id, data])) } }); };
      await drive([["photo", "image/jpeg", "md5-1", jpeg], ["scan-pdf", "application/pdf", "md5-2", ""], ["huge", "image/jpeg", "md5-3", jpeg, "9000000"], ["liar", "image/jpeg", "md5-4", Buffer.from("<html>").toString("base64")]]);
      const shot = (vendor, n) => { const d = told(doc(vendor, n, "£5.00", "Expense"), "", { messageId: null, sender: null, filename: "IMG_1.jpg" }); return d; };
      await set({ claude: { supplier: "Photoco", amount: 5, currency: "GBP", date: "2026-12-10", kind: "receipt", date_printed: "10 Dec 2026", tax: null, text_for_ai: false } });
      files.splice(0, 9, "photo"); await record(shot("Photoco", "PH-1")); b = await latest("Photoco"); s = await get("/state");
      ok("a photo is fetched from Drive and read as a picture", (await asked()) === 3 && s.asked.at(-1)[0].source.data === jpeg && b.by.second_read === "pass" && b.by.amount === "pass" && b.lane === "quick_look", [await asked(), b]);
      ok("the photo itself is not stored", !JSON.stringify(b).includes(jpeg.slice(0, 20)), "");
      await record(shot("Photoco", "PH-1")); ok("the same photo is never paid for twice", (await asked()) === 3, await asked());
      await say(USER, (await sql("select id from documents where vendor = 'Photoco'"))[0].id); await record(shot("Photoco", "PH-1"));
      ok("once its supplier is confirmed, a photo can be Ready", (await latest("Photoco")).lane === "ready" && (await asked()) === 3, await latest("Photoco"));
      files.splice(0, 9, "scan-pdf", "huge", "liar", "gone"); const names = ["Scanco", "Hugeco", "Liarco", "Goneco"]; await record(...names.map((v, i) => shot(v, "PX-" + i))); b = await boxes();
      ok("files that can't be read as a photo are never sent, and say why", (await asked()) === 3 && names.every((v) => b[v].by.second_read === "not_run" && b[v].lane !== "ready") && /no text/.test(JSON.stringify(b.Scanco.checks)) && /too large/.test(JSON.stringify(b.Hugeco.checks)), [await asked(), b]);
      await set({ claudeKey: null }); const looked = (await get("/state")).calls.length; files.splice(0, 9, "photo"); await record(shot("Photoco", "PH-1"));
      ok("without a key, Drive isn't touched either", (await get("/state")).calls.slice(looked).every((c) => !/drive/.test(c[1])), "");
      await set({ claudeKey: "test" });
      // Payment Guard: a changed bank account, across separate scans. The account numbers are made up.
      const bill = (n, account, minutes, sender = "Guardco <a@guardco.com>") => told(doc("Guardco Ltd", n, "£70.00", "Expense"), `Invoice\nGuardco Ltd\n${n}\n10 December 2026\nTotal £70.00\nSort code 20-00-00 Account number ${account}`, { messageId: mailId(then + minutes * 60000), sender });
      const guardOf = async (n) => { const r = (await sql("select d.id, a.lane, a.checks from documents d join agent_decisions a on a.document_id = d.id where d.invoice_number = $1 order by a.created_at desc limit 1", [n]))[0]; return { ...r, by: Object.fromEntries(r.checks.map((x) => [x.id, x.result])) }; };
      const judge = (id, a) => as("authenticated", USER, "insert into agent_answers (document_id, question, answer, about) values ('" + id + "', 'payment', '" + a + "', 'x')");
      files.splice(0, 9, "guard1"); await record(bill("GD-1", "55779911", 1));
      files.splice(0, 9, "guard2"); await record(bill("GD-2", "55779911", 2)); files.splice(0, 9, "guard3"); await record(bill("GD-3", "44668822", 3, "Guardco <a@guardc0.com>"));
      const g3 = await guardOf("GD-3");
      ok("a changed bank account and an imitated sender are caught", (await guardOf("GD-1")).by.payment === "unclear" && (await guardOf("GD-2")).by.payment === "pass" && g3.by.payment === "fail" && g3.by.sender === "fail" && g3.lane === "needs_you", g3);
      ok("no full account number is stored anywhere", !(await sql("select row_to_json(d)::text || coalesce((select string_agg(a::text, '') from agent_decisions a where a.document_id = d.id), '') t from documents d")).some((x) => /55779911|44668822/.test(x.t)), "");
      files.splice(0, 9, "guard4"); await record(bill("GD-4", "44668822", 4)); ok("the warned-about account isn't trusted the next time", (await guardOf("GD-4")).by.payment === "fail", "");
      ok("only the owner can call it genuine", Boolean((await as("authenticated", OTHER, "insert into agent_answers (document_id, question, answer, about) values ('" + g3.id + "', 'payment', 'genuine', 'x')")).error) && (await judge(g3.id, "genuine")).rowCount === 1, "");
      await record(bill("GD-4", "44668822", 4)); ok("once called genuine, it is", (await guardOf("GD-4")).by.payment === "pass", await guardOf("GD-4"));
      await judge(g3.id, "undone"); await record(bill("GD-4", "44668822", 4)); ok("until that is taken back", (await guardOf("GD-4")).by.payment === "fail", "");
      s = await get("/state");
      await as("authenticated", USER, "update agent_settings set mode = 'off'");
      const calls = s.agentCalls; s = await scan([good()]);
      ok("switched off again, nothing more is sent", s.agentCalls === calls, [calls, s.agentCalls]);
    }

    if (PART === "queue") {
      s = await scan(seven);
      ok("scan posts the clear documents", size(s) === "3,2,1", size(s));
      await sql(`delete from accounting_exports where vendor in ('Acme','Seven')`);
      s = await scan(seven);
      ok("documents posted before the change are recognised, not repeated", size(s) === "3,2,1" && (await rec("xero", "Seven")).reason === "already_there", [size(s), await all()]);
      await sync();
      const led = await sql("select vendor, type, invoice_number, currency_assumed, exported_at is not null as exported, reviewed_at from ledger_entries order by vendor, type");
      ok("ledger shows posted documents as exported and the rest not", led.filter((l) => l.exported).map((l) => l.vendor).join() === "Acme,O'Brien & Sons,Seven", led);
      await queue(true);
      s = await night();
      ok("turning the review queue on reposts nothing", size(s) === "3,2,1", size(s));
      s = await scan([doc("Queued", "Q-900", "£9.00", "Expense"), doc("Nonum", null, "£8.00", "Income")]);
      ok("queue on: a scan posts nothing unapproved", size(s) === "3,2,1", size(s));
      await sync();
      await as("authenticated", USER, `update ledger_entries set review_status='approved' where vendor in ('Queued','Nonum')`);
      s = await night({ lost: "xero" });
      const x = (v) => s.xero.find((i) => i.Contact.Name === v);
      ok("approved documents go out once, under their permanent reference and right date", count(s, "Queued") === "1,1" && count(s, "Nonum") === "1,1" && x("Queued").InvoiceNumber === "Q-900" && /^BSQ-\d{12}$/.test(x("Nonum").Reference) && x("Queued").Date === "2026-12-10", s.xero.slice(-2));
      s = await night();
      ok("the next night confirms the lost answer without posting again", count(s, "Queued") === "1,1" && count(s, "Nonum") === "1,1" && (await sql(`select count(*)::int n from ledger_entries where vendor in ('Queued','Nonum') and exported_at is not null`))[0].n === 2, [size(s), await all()]);
      // Refunds and refusals with the queue on.
      await scan([refund("Backpay", "BP-300", "£3.00", "Income")]);
      ok("queue on: a refund is recorded as one", (await rec("xero", "Backpay")).reason === "refund", await all());
      await scan([doc("Euroshop", "EU-44", "€4.40", "Expense")]);
      await sync();
      await as("authenticated", USER, `update ledger_entries set review_status='approved' where vendor in ('Backpay','Euroshop')`);
      s = await night({ multiCurrency: true });
      const eu = await rec("quickbooks", "Euroshop");
      ok("queue on: an approved refund is still not posted as a sale", count(s, "Backpay") === "0,0", await all());
      ok("nightly export records why QuickBooks refused", eu.reason === "rejected" && /Multi Currency/.test(eu.detail) && count(s, "Euroshop") === "1,0", eu);
      await sql(`delete from accounting_exports where vendor = 'Euroshop'`);
      await sql(`delete from ledger_entries where vendor = 'Euroshop'`);
      await set({ xero: s.xero.filter((i) => i.Contact.Name !== "Euroshop"), sheet: s.sheet.filter((r) => r[3] !== "Euroshop") });
      // The sheet row was edited, so the ledger gave it a new ID and forgot it was exported.
      await sql(`update ledger_entries set exported_at = null, id = gen_random_uuid(), reviewed_at = now() where vendor = 'Queued'`);
      await scan([doc("Queued", "Q-900", "£9.00", "Expense")]);
      s = await night();
      ok("another scan, and an edited sheet row, add nothing", size(s) === "5,3,2", size(s));
      await clean();
    }

    if (PART === "answers") {
      await scan(first);
      await sync();
      ok("the user can answer", (await as("authenticated", USER, `update accounting_exports set decision_currency='USD' where vendor='MyClaw'`)).rowCount === 2, "");
      await as("authenticated", USER, `update accounting_exports set decision='send' where vendor='Resend' and entry_type='expense'`);
      await as("authenticated", USER, `update accounting_exports set decision='skip' where vendor='Resend' and entry_type='income'`);
      s = await night();
      ok("answered documents go out that night with the queue off", count(s, "MyClaw") === "1,1" && s.xero.find((i) => i.Contact.Name === "MyClaw").CurrencyCode === "USD", [size(s), await all()]);
      ok("only the chosen side of the pair is posted", count(s, "Resend") === "1,1" && s.xero.find((i) => i.Contact.Name === "Resend").Type === "ACCPAY", await all());
      s = await night();
      ok("another night adds nothing", size(s) === "4,3,1", size(s));

      // "It's not a refund" and "I've dealt with it".
      await scan([refund("Notback", "NB-700", "£7.00", "Expense"), refund("Dealt", "DE-800", "£8.00", "Income")]);
      await sync();
      ok("both are held first", (await rec("xero", "Notback")).reason === "refund" && (await rec("xero", "Dealt")).reason === "refund", await all());
      await as("authenticated", USER, `update accounting_exports set decision='send' where vendor='Notback'`);
      await as("authenticated", USER, `update accounting_exports set decision='skip' where vendor='Dealt'`);
      s = await night();
      ok("not a refund after all: posted; dealt with: never posted", count(s, "Notback") === "1,1" && count(s, "Dealt") === "0,0", await all());
      s = await scan([refund("Notback", "NB-700", "£7.00", "Expense"), refund("Dealt", "DE-800", "£8.00", "Income")]);
      ok("scanning those again changes nothing", count(s, "Notback") === "1,1" && count(s, "Dealt") === "0,0", await all());

      // An unrelated entry already uses the same number.
      const clashDoc = [doc("Clash", "C-55", "£55.00", "Expense")];
      await set({ xero: [...s.xero, { Type: "ACCPAY", InvoiceID: "mine", InvoiceNumber: "C-55", Total: 99, Contact: { Name: "Clash" } }] });
      s = await scan(clashDoc);
      ok("same number, different amount: held for the user", (await rec("xero", "Clash")).reason === "different_entry" && count(s, "Clash") === "1,1", await all());
      await as("authenticated", USER, `update accounting_exports set decision='send' where vendor='Clash' and platform='xero'`);
      s = await scan(clashDoc);
      ok("user says it is separate: posted under its own reference", count(s, "Clash") === "2,1" && (await rec("xero", "Clash")).status === "posted", await all());

      ok("other users see nothing", (await as("authenticated", OTHER, "select * from accounting_exports")).rowCount === 0, "");
      ok("visitors see nothing", Boolean((await as("anon", "", "select * from accounting_exports")).error), "");
      ok("a user cannot change a result", Boolean((await as("authenticated", USER, "update accounting_exports set status='posted'")).error), "");
      ok("a user cannot answer for someone else", (await as("authenticated", OTHER, "update accounting_exports set decision='send'")).rowCount === 0, "");
      await clean();
    }
    if (PART === "sync") {
      // Missing receipts: found, searched for, attached once, and never more than the user chose.
      {
        const ask = async (body) => await fetch(base + "/functions/v1/missing-receipts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, ...(await r.json()) }));
        const check = async () => { await sql("update agent_settings set receipts_checked_at = null"); return await ask({ action: "check" }); };
        const today = new Date().toISOString().slice(0, 10), was = await get("/state");
        const pay = (id, name, Total, o = {}) => ({ BankTransactionID: id, Type: "SPEND", Status: "AUTHORISED", Total, CurrencyCode: "GBP", DateString: today + "T00:00:00", Contact: { Name: name }, HasAttachments: false, ...o });
        const rows = async () => Object.fromEntries((await sql("select entry_id, status from missing_receipts")).map((r) => [r.entry_id, r.status])), idOf = async (e) => (await sql("select id from missing_receipts where entry_id = $1", [e]))[0].id;
        const pdf = Buffer.from("%PDF-1.4 receipt").toString("base64url"), part = (partId, filename, attachmentId) => ({ partId, filename, mimeType: "application/pdf", body: { attachmentId, size: 16 } });
        const mailbox = [{ id: "aaaaaaaaaaaa", threadId: "cccccccccccc", internalDate: String(Date.now()), payload: { headers: [{ name: "From", value: "Alder <a@alder.test>" }, { name: "Subject", value: "Receipt" }], parts: [{ partId: "0", mimeType: "text/plain", filename: "", body: { data: Buffer.from("Total 10.00").toString("base64url") } }, part("1", "../alder 10.pdf", "good"), part("2", "fake.pdf", "bad")] } },
          { id: "bbbbbbbbbbbb", internalDate: String(Date.now()), payload: { headers: [{ name: "From", value: "News <n@news.test>" }, { name: "Subject", value: "Hello" }], body: {}, parts: [] } }];
        await set({ bank: [pay("t1", "Alder Ltd", 10), pay("t2", "Birch Ltd", 20, { HasAttachments: true }), pay("t3", "Cedar Ltd", 30), pay("t4", "Dogwood Ltd", 40)], xero: [], bills: [], purchases: [{ Id: "81", TotalAmt: 5, TxnDate: today, EntityRef: { name: "Elm" } }, { Id: "82", TotalAmt: 6, TxnDate: today, EntityRef: { name: "Fir" } }], linked: ["82"], attached: [], mailbox, mailfiles: { good: pdf, bad: Buffer.from("MZ not a pdf").toString("base64url") } });
        ok("missing receipts does nothing for an account without AgentAssist", (await ask({ action: "check" })).off === true && !(await sql("select 1 from missing_receipts")).length, "");
        await sql("insert into agent_settings (user_id, mode) values ($1, 'on')", [USER]);
        await sql("update user_credentials set google_refresh_token = 'g' where user_id = $1", [USER]);
        await sql("insert into accounting_exports (user_id, platform, drive_file_id, doc_key, export_ref, status, platform_entry_id, vendor, amount, currency, entry_type) values ($1,'xero','fc','kc','c','posted','ic','Cedar Ltd',30,'GBP','expense')", [USER]);
        const from = (await get("/state")).calls.length; let r = await check(), all = await rows();
        ok("it lists what has no file, in both services", r.status === 200 && all.t1 === "open" && all.t3 === "open" && all["81"] === "open" && !all.t2 && !all["82"], [r, all]);
        ok("a payment we also sent a bill for is marked", (await sql("select entry_id from missing_receipts where bill_sent")).map((x) => x.entry_id).join() === "t3", "");
        ok("looking changes nothing there", (await get("/state")).calls.slice(from).filter((c) => /xero\.com|intuit/.test(c[1])).every((c) => c[0] === "GET"), "");
        const t1 = await idOf("t1"), found = await ask({ action: "search", id: t1 });
        ok("the search finds the right email and its files", found.emails?.length === 1 && found.emails[0].messageId === "aaaaaaaaaaaa" && found.emails[0].amountSeen && found.emails[0].files.length === 2 && !("text" in found.emails[0]), found);
        ok("each email comes with what its link needs: the mailbox and the conversation", found.mailbox === "owner@mail.test" && found.emails?.[0].threadId === "cccccccccccc", found);
        ok("a file that isn't what it says is refused", (await ask({ action: "attach", id: t1, messageId: "aaaaaaaaaaaa", part: "2" })).status === 409 && (await rows()).t1 === "open", "");
        ok("a file from nowhere is refused", (await ask({ action: "attach", id: t1, fileId: "someone-elses" })).status === 404 && (await ask({ action: "attach", id: t1, messageId: "../x", part: "1" })).status === 400, "");
        const two = await Promise.all([1, 2].map(() => ask({ action: "attach", id: t1, messageId: "aaaaaaaaaaaa", part: "1" })));
        ok("two taps attach one file, under a safe name", two.filter((x) => x.attached === "alder-10.pdf").length === 1 && (await get("/state")).attached.length === 1 && (await rows()).t1 === "attached", [two, (await get("/state")).attached]);
        const q1 = await ask({ action: "attach", id: await idOf("81"), messageId: "aaaaaaaaaaaa", part: "1" }), a = (await get("/state")).attached;
        ok("QuickBooks gets it linked to that payment", q1.attached === "alder-10.pdf" && a.length === 2 && a[1][0] === "81" && a[1][2] === "Purchase", [q1, a]);
        await set({ fault: { refuse: true } });
        ok("refused there: said so, and it stays on the list", (await ask({ action: "attach", id: await idOf("t4"), messageId: "aaaaaaaaaaaa", part: "1" })).status === 409 && (await rows()).t4 === "open", "");
        await set({ fault: { lost: "xero" } }); r = await ask({ action: "attach", id: await idOf("t4"), messageId: "aaaaaaaaaaaa", part: "1" });
        ok("a lost answer isn't taken for a failure", r.attached === "alder-10.pdf" && (await rows()).t4 === "attached", r);
        const bank = (await get("/state")).bank; bank.find((x) => x.BankTransactionID === "t3").HasAttachments = true; await set({ fault: {}, bank });
        r = await ask({ action: "attach", id: await idOf("t3"), messageId: "aaaaaaaaaaaa", part: "1" });
        ok("one added there meanwhile isn't added twice", r.already === true && (await get("/state")).attached.length === 3, r);
        await sql("update missing_receipts set status = 'open'"); await set({ fault: { renew: "quickbooks" } }); r = await check(); all = await rows();
        ok("a service that can't be reached keeps its list, the other one is settled", r.sources.quickbooks.problem === "unreachable" && all["81"] === "open" && all.t1 === "gone" && all.t3 === "gone", [r, all]);
        const d = await as("authenticated", USER, "update missing_receipts set dismissed = 'entry' where entry_id = '81'");
        ok("the user can dismiss their own, and change nothing else", d.rowCount === 1 && Boolean((await as("authenticated", USER, "update missing_receipts set status = 'gone'")).error) && (await as("authenticated", OTHER, "update missing_receipts set dismissed = 'entry'")).rowCount === 0, "");
        await set({ fault: {}, linked: [] }); await check();
        ok("and it stays dismissed after the next check", (await sql("select dismissed from missing_receipts where entry_id = '81'"))[0].dismissed === "entry", "");
        await sql("update profiles set export_dry_run = true"); r = await ask({ action: "attach", id: await idOf("81"), messageId: "aaaaaaaaaaaa", part: "1" });
        ok("in test mode nothing is attached", r.status === 409 && /Test mode/.test(r.error), r);
        await sql("update profiles set export_dry_run = false");
        await sql("delete from missing_receipts"); await sql("delete from accounting_exports"); await sql("delete from agent_settings"); await set({ xero: was.xero, bills: was.bills, bank: [], purchases: [], linked: [], mailbox: null, fault: {} });
      }
      // A document for the month-end download: only the user's own, and only with AgentAssist on.
      {
        const file = async (fileId) => await fetch(base + "/functions/v1/month-file", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ fileId }) }).then(async (r) => ({ status: r.status, text: await r.text() }));
        const was = await get("/state"), id = "monthfile0001", big = "monthfile0002", doc = async (user, f) => await sql("insert into documents (user_id, drive_file_id, source) values ($1, $2, 'email')", [user, f]);
        await set({ files: [...was.files, { id, mimeType: "application/pdf", size: "8" }, { id: big, mimeType: "application/pdf", size: String(26 * 1024 * 1024) }], raw: { ...was.raw, [id]: Buffer.from("%PDF-1.4").toString("base64") } });
        await doc(USER, id); await doc(USER, big); await doc(OTHER, "monthfile0003");
        ok("no file without AgentAssist", (await file(id)).status === 403, "");
        await sql("insert into agent_settings (user_id, mode) values ($1, 'on')", [USER]);
        const mine = await file(id);
        ok("the user gets their own file", mine.status === 200 && mine.text === "%PDF-1.4", mine);
        const from = (await get("/state")).calls.length;
        ok("someone else's file, an unknown one or a made-up address is refused", (await file("monthfile0003")).status === 404 && (await file("monthfile9999")).status === 404 && (await file("../../about")).status === 400, "");
        ok("and Google isn't asked for them", !(await get("/state")).calls.slice(from).some((c) => /drive\/v3/.test(c[1])), "");
        ok("a file that is far too large is refused", (await file(big)).status === 409, "");
        await sql("delete from documents where drive_file_id like 'monthfile%'"); await sql("delete from agent_settings"); await set({ files: was.files, raw: was.raw });
      }
      // The export check, against entries that were deleted, changed and entered twice since they were sent.
      {
        const look = async () => { await sql("update agent_settings set exports_checked_at = null"); return await fetch(base + "/functions/v1/export-check", { method: "POST", body: "{}" }).then(async (r) => ({ status: r.status, ...(await r.json()) })); };
        const shop = (id) => ({ x1: "Alder", x2: "Birch", x3: "Cedar", x4: "Dogwood", x9: "Elm", 71: "Fir", 72: "Gorse" })[id] + " Ltd";
        const sale = (id, total, o = {}) => ({ InvoiceID: id, Type: "ACCPAY", Total: total, CurrencyCode: "GBP", InvoiceNumber: "N-" + id, Contact: { Name: shop(id) }, DateString: new Date().toISOString().slice(0, 10) + "T00:00:00", Status: "DRAFT", ...o });
        const bill = (Id, TotalAmt) => ({ Id, TotalAmt, CurrencyRef: { value: "GBP" }, DocNumber: "N-" + Id, VendorRef: { name: shop(Id) }, TxnDate: new Date().toISOString().slice(0, 10) });
        const sent = (platform, id, status = "posted") => sql("insert into accounting_exports (user_id, platform, drive_file_id, doc_key, export_ref, status, platform_entry_id, vendor, amount, currency, entry_type, invoice_number) values ($1,$2,$3,$3,$3,$4,$5,$6,10,'GBP','expense',$7)", [USER, platform, "f-" + id, status, id, shop(id), "N-" + id]);
        const results = async () => Object.fromEntries((await sql("select platform_entry_id id, check_result r from accounting_exports order by 1")).map((x) => [x.id, x.r]));
        await sql("delete from accounting_exports");
        for (const id of ["x1", "x2", "x3", "x4"]) await sent("xero", id);
        for (const id of ["71", "72"]) await sent("quickbooks", id);
        await sent("xero", "x9", "held");
        const was = await get("/state");
        await set({ xero: [sale("x1", 10), sale("x2", 12), sale("x4", 10), sale("copy", 10, { InvoiceNumber: "", Contact: { Name: shop("x4") } })], bills: [bill("71", 10)] });
        ok("the export check does nothing for an account without AgentAssist", (await look()).off === true && Object.values(await results()).every((r) => r === null), "");
        await sql("insert into agent_settings (user_id, mode) values ($1, 'on')", [USER]);
        const before = (await get("/state")).calls.length; let r = await look(), all = await results();
        ok("it finds what is gone, changed and doubled, on both services", r.status === 200 && r.platforms.xero.compared === 4 && r.platforms.quickbooks.compared === 2 && all.x1 === "ok" && all.x2 === "different" && all.x3 === "missing" && all.x4 === "doubled" && all["71"] === "ok" && all["72"] === "missing" && all.x9 === null, [r, all]);
        const calls = (await get("/state")).calls.slice(before).filter((c) => /xero\.com|intuit/.test(c[1]));
        ok("it only ever reads there", calls.length >= 4 && calls.every((c) => c[0] === "GET"), calls);
        ok("asked again at once, it waits", (await fetch(base + "/functions/v1/export-check", { method: "POST", body: "{}" })).status === 409, "");
        await set({ fault: { renew: "xero" } }); r = await look();
        ok("a service that can't be reached changes nothing", r.platforms.xero.problem === "unreachable" && r.platforms.quickbooks.compared === 2 && JSON.stringify(await results()) === JSON.stringify(all), r);
        await set({ fault: {}, xero: [] }); r = await look();
        ok("everything gone at once is taken for another company", r.platforms.xero.problem === "other_company" && (await results()).x1 === "ok", r);
        await sql("insert into scan_jobs (user_id, email, scan_type, status) values ($1, 'a@example.test', 'forward', 'running')", [USER]); r = await look();
        ok("not while a scan is adding entries", r.status === 409 && /scan is running/.test(r.error), r);
        await sql("delete from scan_jobs");
        const mine = (await sql("select id from accounting_exports where platform_entry_id = 'x2'"))[0].id;
        ok("the user can say one is fine, but not change the result", (await as("authenticated", USER, "update accounting_exports set accepted_mark = check_mark where id = '" + mine + "'")).rowCount === 1 && Boolean((await as("authenticated", USER, "update accounting_exports set check_result = 'ok'")).error) && (await as("authenticated", OTHER, "update accounting_exports set accepted_mark = 'x'")).rowCount === 0, "");
        await sql("delete from accounting_exports"); await sql("delete from agent_settings"); await set({ xero: was.xero, bills: was.bills, fault: {} });
      }
      const head = ["Date", "Type", "Amount", "Vendor", "Invoice Number", "Link", "Folder"];
      const row = (n, amount = `£${n}.00`, type = "Expense") => ["2026-12-10", type, amount, `Shop ${n}`, `N-${n}`, `https://drive.google.com/file/d/file${n}/a.pdf`, "x"];
      const many = Array.from({ length: 1205 }, (_, i) => row(i + 1));
      await set({ sheet: [head, ...many, ["2026-12-10", "Uncategorized", "£3.00", "Mystery", "M-1", "https://drive.google.com/file/d/mystery/a.pdf", "x"], row(5000, "12,50 €")] });
      await queue(true);
      await sync();
      const tally = async () => (await sql("select count(*)::int n, count(*) filter (where review_status='pending')::int pending, count(*) filter (where review_status='rejected')::int rejected, count(*) filter (where verified_present)::int present from ledger_entries"))[0];
      ok("1,207 rows arrive, all waiting for review", JSON.stringify(await tally()) === '{"n":1207,"pending":1207,"rejected":0,"present":1207}', await tally());
      ok("12,50 is read as 12.50, not 1,250", Number((await sql("select amount from ledger_entries where vendor='Shop 5000'"))[0].amount) === 12.5, "");
      await sql("update ledger_entries set review_status='rejected' where vendor like 'Shop %' and vendor <> 'Shop 5000'");
      await sql("update ledger_entries set type='income', original_type='uncategorized' where vendor='Mystery'");
      await sync();
      ok("syncing again keeps every decision, past 1,000 rows too", (await tally()).rejected === 1205 && (await tally()).n === 1207, await tally());
      ok("a type corrected in Review stays corrected", (await sql("select type from ledger_entries where vendor='Mystery'"))[0].type === "income", "");
      await sql("alter table profiles rename column review_queue_enabled to hidden_for_test");
      await set({ sheet: [head, ...many, row(6000)] });
      const failed = await sync();
      await sql("alter table profiles rename column hidden_for_test to review_queue_enabled");
      ok("if the queue setting can't be read, nothing is let through", Boolean(failed.error) && (await tally()).n === 1207, [failed, await tally()]);
      await set({ sheet: [head, row(1)] });
      await sync();
      ok("more than 1,000 rows leaving the sheet are all marked as gone, and kept", (await tally()).present === 1 && (await tally()).n === 1207, await tally());

      // A currency the user gave for a sheet row that doesn't state one.
      const money = async () => (await sql("select vendor, currency, currency_assumed, review_status from ledger_entries where verified_present and vendor in ('Shop 1', 'Shop 7001', 'Shop 7002', 'Shop 7003') order by vendor")).map((e) => e.vendor.slice(5) + e.currency + (e.currency_assumed ? "?" : "")).join();
      const agentDoc = async (n) => (await sql("insert into documents (user_id, drive_file_id, source, amount) values ($1, $2, 'email', 10) returning id", [USER, "file" + n]))[0].id;
      const give = async (id, a) => { const r = await as("authenticated", USER, "insert into agent_answers (document_id, question, answer, about) values ('" + id + "', 'currency', '" + a + "', 'x')"); if (r.error) throw new Error(r.error); };
      await sql("insert into agent_settings (user_id, mode) values ($1, 'on')", [USER]);
      await set({ sheet: [head, row(1), row(7001, "10.12"), row(7002, "20.00"), row(7003, "30.00")] });
      await sync(); ok("without an answer, the usual currency is assumed", (await money()) === "1GBP,7001GBP?,7002GBP?,7003GBP?", await money());
      const one = await agentDoc(7001), stated = await agentDoc(1);
      await give(one, "USD"); await give(stated, "EUR");
      await sql("insert into accounting_exports (user_id, drive_file_id, doc_key, export_ref, platform, status, reason, decision_currency) values ($1, 'file7002', 'k', 'r', 'xero', 'held', 'currency', 'CAD')", [USER]);
      await sync(); ok("answers from both places reach the ledger, and a currency printed in the sheet still wins", (await money()) === "1GBP,7001USD?,7002CAD?,7003GBP?", await money());
      await sync(); ok("and stay there on the next update", (await money()) === "1GBP,7001USD?,7002CAD?,7003GBP?", await money());
      await give(one, "EUR"); await sync(); ok("the latest answer counts", (await money()).includes("7001EUR"), await money());
      await give(one, "not_sure"); await sync(); ok("not sure means the usual currency again", (await money()).includes("7001GBP"), await money());
      await give(one, "USD"); await give(one, "undone"); await sync(); ok("so does taking the answer back", (await money()).includes("7001GBP"), await money());
      await give(one, "USD"); await sync(); await sql("alter table agent_answers rename to answers_hidden"); const unread = await sync(); await sql("alter table answers_hidden rename to agent_answers");
      ok("if answers can't be read, nothing is overwritten", Boolean(unread.error) && (await money()).includes("7001USD"), [unread, await money()]);

      // The same for entries that have left the sheet but stay in the log.
      const gone = async (n) => (await sql("select currency from ledger_entries where not verified_present and vendor = $1", ["Shop " + n]))[0]?.currency;
      await sql("insert into ledger_entries (user_id, month, type, amount, vendor, currency, drive_file_id, sheet_row_hash, verified_present) values ($1, 'unknown', 'expense', 1, 'Shop 7004', 'EUR', 'file7004', 'old', false)", [USER]);
      await set({ sheet: [head, row(1)] });
      await sync(); ok("an answer survives the row leaving the sheet", (await gone(7001)) === "USD" && (await gone(7002)) === "CAD", [await gone(7001), await gone(7002)]);
      await give(await agentDoc(7003), "EUR"); await give(await agentDoc(2), "EUR");
      await sync(); ok("an answer given after the row left reaches it, but not one whose currency was printed", (await gone(7003)) === "EUR" && (await gone(2)) === "GBP", [await gone(7003), await gone(2)]);
      await give(one, "undone"); await sync(); ok("taking it back works there too, and entries nobody answered about are left alone", (await gone(7001)) === "GBP" && (await gone(7004)) === "EUR", [await gone(7001), await gone(7004)]);

      // The boxes at the top of the dashboard.
      const today = new Date().toISOString().slice(0, 10), now = (n, amount, type) => { const r = row(n, amount, type); r[0] = today; return r; };
      await set({ sheet: [head, now(1), now(7002, "20.00"), now(7005, "$6.00 USD"), now(7006, "9.00"), now(7007, "£50.00", "Income"), now(7008, "£5.00", "Uncategorized"), row(7009, "£7.00").with(0, "2020-01-01")] });
      const top = () => fetch(base + "/functions/v1/dashboard-live-stats", { method: "POST", body: "{}" }).then((r) => r.json());
      const lines = (b) => (b.entries ?? []).map((e) => [e.type, e.amount, e.currency].join(" ")).join();
      const boxes = await top();
      ok("the top boxes get this month's rows, each in its own or its answered currency", lines(boxes) === "expense 1 GBP,expense 20 CAD,expense 6 USD,expense 9 GBP,income 50 GBP" && boxes.usualCurrency === "GBP", boxes);
      ok("pages opened before the change still get their old figures", boxes.income === 50 && boxes.expense === 36 && boxes.net === 14, boxes);
      await sql("alter table agent_answers rename to answers_hidden"); const plain = await top(); await sql("alter table answers_hidden rename to agent_answers");
      ok("if answers can't be read, the top boxes still show totals", lines(plain) === "expense 1 GBP,expense 20 GBP,expense 6 USD,expense 9 GBP,income 50 GBP", plain);

      // "Auto-convert currencies".
      const won = now(7010, "₩ 33,200"), pick = (to) => as("authenticated", USER, "update profiles set convert_to = " + (to ? "'" + to + "'" : "null") + " where user_id = '" + USER + "'");
      const kept = async (n) => { const e = (await sql("select amount::float8 a, currency c, currency_assumed q, display_to t, display_from f, display_rate::float8 r from ledger_entries where vendor = $1", ["Shop " + n]))[0]; return e && [e.a, e.c, e.q, e.f, e.t, e.r].join(); };
      await set({ sheet: [head, now(1), won, now(7005, "$6.00 USD")] });
      await sync();
      ok("won is read as won, and stays apart by default", (await kept(7010)) === "33200,KRW,false,,," && lines(await top()) === "expense 1 GBP,expense 33200 KRW,expense 6 USD", [await kept(7010), lines(await top())]);
      ok("a user can choose a currency for themselves only, and only a real code", (await pick("GBP")).rowCount === 1 && Boolean((await pick("pounds")).error) && (await as("authenticated", USER, "update profiles set convert_to = 'USD' where user_id = '" + OTHER + "'")).rowCount === 0, "");
      ok("the top boxes convert even before Analytics has", lines(await top()) === "expense 1 GBP,expense 66.4 GBP,expense 3 GBP", lines(await top()));
      await set({ fault: { fx: true } });
      const noRates = await sync();
      ok("without rates the update still works, and the top boxes keep each currency", !noRates.error && (await kept(7010)) === "33200,KRW,false,,," && lines(await top()) === "expense 1 GBP,expense 33200 KRW,expense 6 USD", [noRates, await kept(7010)]);
      await set({ fault: {} }); await sync();
      ok("the rate is stored beside the original, which doesn't change", (await kept(7010)) === "33200,KRW,false,KRW,GBP,0.002" && (await kept(7005)) === "6,USD,false,USD,GBP,0.5" && (await kept(1)).endsWith("GBP,false,,,"), [await kept(7010), await kept(7005), await kept(1)]);
      await set({ fault: { fx: true } });
      ok("a stored rate is used again without asking", lines(await top()) === "expense 1 GBP,expense 66.4 GBP,expense 3 GBP", lines(await top()));
      await set({ fault: {} }); await pick("USD"); await sync();
      ok("choosing another currency converts from the originals", (await kept(7010)) === "33200,KRW,false,KRW,USD,0.004" && lines(await top()) === "expense 2 USD,expense 132.8 USD,expense 6 USD", [await kept(7010), lines(await top())]);
      await pick(null);
      ok("switching it off brings every currency back", lines(await top()) === "expense 1 GBP,expense 33200 KRW,expense 6 USD", lines(await top()));

      // Two timer runs at the same moment.
      globalThis.Deno = { env: { get: (k) => ({ CRON_SECRET: "c", N8N_BACKFILL_WEBHOOK_URL: base + "/none", STRIPE_SECRET_KEY: globalThis.testPlan && "k" })[k] }, serve: (h) => { globalThis.timer = h; } };
      require(T + "/run-scheduled-scans.cjs");
      await sql("insert into scan_schedules (user_id, enabled, frequency, day_of_week, hour_utc, lookback_weeks, next_run_at) values ($1, true, 'daily', 1, 5, 4, '2026-01-01T05:00:00Z')", [USER]);
      const tick = () => globalThis.timer(new Request("http://x/", { method: "POST", headers: { "x-cron-secret": "c" } })).then((r) => r.json());
      const runs = await Promise.all([tick(), tick()]);
      ok("two timer runs at once handle a schedule once", runs[0].due + runs[1].due >= 1 && runs[0].blocked + runs[1].blocked === 1 && (await sql("select 1 from audit_events where event_type='scan_blocked'")).length === 1, runs);

      // Many schedules due at once: never more than two scans in progress.
      await sql("delete from scan_schedules"); await sql("delete from scan_jobs");
      for (let i = 0; i < 5; i++) {
        const [{ id }] = await sql("insert into auth.users (id, email) values (gen_random_uuid(), $1) returning id", ["s" + i + "@test"]);
        await sql("insert into scan_schedules (user_id, enabled, frequency, day_of_week, hour_utc, lookback_weeks, next_run_at) values ($1, true, 'daily', 1, 5, 4, $2)", [id, "2026-01-0" + (i + 1) + "T05:00:00Z"]);
      }
      const running = async () => (await sql("select u.email from scan_jobs j join auth.users u on u.id = j.user_id where j.status = 'running' order by 1")).map((x) => x.email.slice(0, 2)).join();
      globalThis.testPlan = "enterprise";
      let t = await tick();
      ok("with five scans due, only two start, longest waiting first", t.triggered === 2 && (await running()) === "s0,s1", [t, await running()]);
      t = await tick();
      ok("no more start while those are in progress, and the rest stay due", t.triggered === 0 && t.due === 3, t);
      await sql("update scan_jobs set status = 'completed' where user_id = (select id from auth.users where email = 's0@test')");
      t = await tick();
      ok("when one finishes, one more starts", t.triggered === 1 && (await running()) === "s1,s2", [t, await running()]);
      await sql("update scan_jobs set created_at = now() - interval '16 minutes'");
      t = await tick();
      ok("a scan that died doesn't block the others for ever", t.triggered === 2 && t.due === 2, t);
      globalThis.testPlan = null;

      // The plan is checked before anything goes to Xero or QuickBooks.
      const gate = (body) => fetch(base + "/functions/v1/review-gate", { method: "POST", body: JSON.stringify({ userId: USER, runId: "plan", ...body }) }).then((x) => x.json());
      const askFor = (n) => gate({ action: "check", platform: "xero", driveFileId: "plan" + n, document: { vendor: "Planco", number: "PL-10" + n, amount: "£" + n + ".00", type: "Expense" } });
      const planned = async () => (await sql("select count(*)::int n from accounting_exports where vendor in ('Planco', 'Waitco')"))[0].n;
      const night = async () => (await gate({ action: "list-approved" })).entries.filter((e) => e.vendor === "Waitco").length;
      let ahead = 0; const plan = (p) => set({ stripeKey: "k", plan: p, ahead: (ahead += 61_000) });
      await sql("insert into ledger_entries (user_id, entry_date, month, type, amount, currency, vendor, invoice_number, drive_file_id, review_status, reviewed_at, currency_assumed, sheet_row_hash) values ($1, '2026-12-10', '2026-12', 'expense', 9, 'GBP', 'Waitco', 'WT-900', 'wait-file', 'approved', now(), false, 'wait')", [USER]);
      await queue(false);
      for (const p of ["starter", null]) {
        await plan(p); const a = await askFor(1);
        ok((p ?? "no") + " plan: a scan sends nothing to Xero or QuickBooks, and says why", a.approved === false && a.reason === "plan" && (await planned()) === 0, a);
        ok((p ?? "no") + " plan: the nightly export sends nothing", (await night()) === 0 && (await planned()) === 0, await planned());
      }
      await plan("down");
      ok("Stripe being down doesn't stop a paying customer", (await askFor(2)).approved === true, "");
      await plan("solo");
      ok("a plan with Xero and QuickBooks works as before", (await askFor(3)).approved === true, "");
      ok("after an upgrade, an approved entry that waited goes out", (await night()) === 1, await sql("select vendor, platform, status, reason from accounting_exports where vendor = 'Waitco'"));

      // Google not answering is said, never shown as 0.
      const stats = () => fetch(base + "/functions/v1/dashboard-live-stats", { method: "POST" }).then((x) => x.json());
      await sql("update user_credentials set root_folder_id = 'root' where user_id = $1", [USER]);
      const fine = await stats();
      await set({ fault: { sheets: true } }); const noSheet = await stats();
      await set({ fault: { drive: true } }); const noDrive = await stats();
      await set({ fault: {} });
      ok("normal answers say nothing failed", Array.isArray(fine.entries) && !fine.totalsFailed && !fine.documentsFailed, fine);
      ok("an unreadable sheet is reported, and the document count still works", noSheet.entries === null && noSheet.totalsFailed && !noSheet.documentsFailed, noSheet);
      ok("an unreadable Drive is reported, and the totals still work", noDrive.documentsFailed && !noDrive.totalsFailed && Array.isArray(noDrive.entries), noDrive);
      s = await get("/state");
    }
    fs.writeFileSync(T + "/state.json", JSON.stringify(s, null, 1));
  } catch (e) { console.error(e); failed++; }
  finally {
    server?.kill(); await pool.end().catch(() => {});
    spawnSync(PG + "/pg_ctl.exe", ["-D", T + "/pg", "-m", "immediate", "stop"], { stdio: "ignore" });
    console.log(failed ? `${failed} FAILED` : "ALL PASSED"); process.exit(failed ? 1 : 0);
  }
})();

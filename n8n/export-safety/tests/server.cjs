// Stand-in for Supabase, Google, Xero and QuickBooks. The two export functions behind it are the real ones.
const http = require("http"), crypto = require("crypto");
const { pool } = require("./supabase-shim.cjs");
const PORT = +process.env.PORT, USER = process.env.TEST_USER;
const st = { feed: [], files: [], raw: {}, sheet: [["Date", "Type", "Amount", "Vendor", "Invoice Number", "Link", "Folder"]], xero: [], bills: [], invs: [], names: {}, keys: {}, calls: [], uploads: 0, uploadNames: [], fault: {}, cred: 0 };
let id = 100;
const realFetch = globalThis.fetch;
globalThis.fetch = (u, o) => realFetch(String(u).replace("https://", `http://127.0.0.1:${PORT}/`), o);
const fns = {};
Object.defineProperty(globalThis, "testPlan", { get: () => st.plan });
const clock = Date.now.bind(Date); Date.now = () => clock() + (st.ahead || 0);
globalThis.testClaude = async (body) => { (st.asked ??= []).push(body.messages[0].content); if (st.claude === "down") throw new Error("down"); return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(st.claude) }] }; };
globalThis.Deno = { env: { get: (k) => ({ N8N_WEBHOOK_SECRET: "test", N8N_BACKFILL_WEBHOOK_URL: "https://n8n.test/webhook/start-backfill", GOOGLE_CLIENT_ID: "a", GOOGLE_CLIENT_SECRET: "b", SUPABASE_URL: "x", SUPABASE_SERVICE_ROLE_KEY: "x", SUPABASE_ANON_KEY: "x", ANTHROPIC_API_KEY: st.claudeKey, STRIPE_SECRET_KEY: st.stripeKey })[k] }, serve: (h) => { fns.next = h; } };
for (const f of ["review-gate", "sync-ledger-log", "agent-record", "dashboard-live-stats", "export-check", "missing-receipts", "month-file"]) { require(process.env.FN_DIR + "/" + f + ".cjs"); fns[f] = fns.next; }

http.createServer((q, r) => {
  const c = [];
  q.on("data", (d) => c.push(d)).on("end", () => handle(q, r, Buffer.concat(c)).catch((e) => { console.error(e); r.writeHead(500); r.end(String(e)); }));
}).listen(PORT, () => console.log("ready"));

async function handle(q, r, buf) {
  const b = buf.toString("utf8"), u = decodeURIComponent(q.url);
  let j = null; try { j = JSON.parse(b); } catch {}
  const s = (o, code = 200) => { r.writeHead(code, { "content-type": "application/json" }); r.end(JSON.stringify(o)); };
  if (u === "/state") return s(st);
  if (u === "/set") { Object.assign(st, j); return s({}); }
  if (u === "/feed") return s(st.feed);
  st.calls.push([q.method, u.slice(0, 200)]);
  for (const f of ["review-gate", "sync-ledger-log", "agent-record", "dashboard-live-stats", "export-check", "missing-receipts", "month-file"]) if (u.includes("/functions/v1/" + f)) {
    if (f === "agent-record") { st.agentCalls = (st.agentCalls || 0) + 1; if (st.fault.agent) return s({ error: "down" }, 500); }
    if (st.fault.gate) return s({ error: "down" }, 500);
    const res = await fns[f](new Request("http://x/", { method: "POST", headers: { "x-workflow-secret": "test", authorization: "Bearer someone", "content-type": "application/json" }, body: b || "{}" }));
    // The function hands the workflow QuickBooks' real address: keep the test on this machine.
    const text = (await res.text()).replaceAll("https://", `http://127.0.0.1:${PORT}/`);
    if (res.status >= 400) console.error(f, res.status, text);
    r.writeHead(res.status, { "content-type": "application/json" }); return r.end(text);
  }
  if (u.includes("renew-accounting-token")) return st.fault.renew === j.provider ? s({}, 500) : s({ [j.provider === "xero" ? "xero_access_token" : "qb_access_token"]: "t" });
  // A key that arrives still locked is refused, as the real services would.
  if (/enc(:|%3A)v1/i.test(b) && !u.includes("user_credentials")) { st.lockedKeySent = true; return s({ error: "invalid_grant" }, 400); }
  if (/oauth2|identity\.xero|oauth\.platform|\/token/.test(u)) return s({ access_token: "t", refresh_token: "n" });
  if (/user_credentials|rpc\/open_connection/.test(u)) return q.method === "GET" ? s([{ user_id: USER, google_refresh_token: "g", xero_expense_account: "429", quickbooks_expense_account: "EXP", xero_tenant_id: "T", xero_refresh_token: "X", qb_realm_id: "R", quickbooks_refresh_token: "Q" }]) : (st.cred++, s({}));
  if (u.includes("update-scan-progress") || u.startsWith("/progress")) {
    for (const d of j?.invoices || []) {
      const v = [USER, d.fileId ?? null, d["Invoice Vendor"], d["Invoice Total"], d["Invoice Number"], d["Invoice Type"]];
      const known = await pool.query("select 1 from invoices where file_id = $1", [d.fileId]);
      if (!known.rowCount) await pool.query("insert into invoices (user_id, file_id, invoice_vendor, invoice_total, invoice_number, invoice_type) values ($1,$2,$3,$4,$5,$6)", v);
    }
    return s({ success: true, limitReached: false, recordForAgent: (await pool.query("select 1 from agent_settings where user_id = $1 and mode in ('shadow', 'on')", [USER])).rowCount > 0 });
  }
  let m;
  // The mailbox missing receipts are searched in. Used only while a test has put emails in it.
  if (st.mailbox && u.includes("/users/me/profile")) return s({ emailAddress: "owner@mail.test" });
  if (st.mailbox && u.includes("/users/me/messages")) {
    if ((m = u.match(/attachments\/([\w-]+)/))) return s({ data: st.mailfiles[m[1]] });
    if ((m = u.match(/messages\/(\w+)/))) { const mail = st.mailbox.find((x) => x.id === m[1]); return s(mail || {}, mail ? 200 : 404); }
    return s({ messages: st.mailbox.map(({ id }) => ({ id })) });
  }
  if (u.includes("/upload/drive")) {
    const p = b.split(/--bookscaniq[^\r\n]*\r?\n?/).filter((x) => x.trim()), meta = JSON.parse(p[0].split("\r\n\r\n")[1]);
    const data = Buffer.from(p[1].split("\r\n\r\n")[1].trim(), "base64"), ct = /Content-Type: (\S+)/.exec(p[1])[1];
    const f = { id: "file" + String(++id).padStart(16, "0"), ...meta, mimeType: meta.mimeType || ct, md5Checksum: crypto.createHash("md5").update(data).digest("hex") };
    st.files.push(f); st.raw[f.id] = data.toString("base64"); return s({ id: f.id, name: f.name });
  }
  if ((m = u.match(/\/drive\/v3\/files\/([\w-]+)/))) {
    const f = st.files.find((x) => x.id === m[1]);
    if (u.includes("alt=media")) { r.writeHead(200, { "content-type": f?.mimeType || "application/pdf" }); return r.end(Buffer.from(st.raw[m[1]] || "", "base64")); }
    return s(f || {});
  }
  if (u.includes("/drive/v3/files")) {
    if (st.fault.drive) return s({}, 503);
    if (q.method === "POST") { const f = { id: "fold" + ++id, ...j }; st.files.push(f); return s(f); }
    const nm = u.match(/name = '([^']+)' and '([^']+)' in parents/);
    return s({ files: nm ? st.files.filter((f) => f.name === nm[1] && f.parents?.includes(nm[2])) : st.files.filter((f) => !f.mimeType.includes("folder")) });
  }
  if (u.includes("/spreadsheets/")) {
    if (st.fault.sheets) return s({}, 503);
    if (u.includes(":append")) { st.sheet.push(...j.values.map((row) => row.map((c) => String(c ?? "").replace(/^'/, "")))); return s({}); }
    return s(u.includes("sheets.properties") ? { sheets: [{ properties: { title: "S" } }] } : { values: st.sheet });
  }
  if (u.includes("frankfurter.dev/v2")) {
    // One euro is 1000 of any currency but pounds (2) and dollars (4), on every day asked for.
    if (st.fault.fx) return s({}, 500);
    const p = new URL("http://x" + u.slice(u.indexOf("/v2"))).searchParams, out = [];
    for (let d = Date.parse(p.get("from")); d <= Date.parse(p.get("to")); d += 86400000) for (const quote of p.get("quotes").split(",")) out.push({ date: new Date(d).toISOString().slice(0, 10), base: "EUR", quote, rate: { GBP: 2, USD: 4 }[quote] ?? 1000 });
    return s(out);
  }
  if (u.includes("frankfurter")) { const to = u.match(/to=(\w+)/)[1]; return st.fault.fx ? s({}, 500) : s({ rates: { [to]: 1.3 } }); }

  /** Runs a create once per key, as Xero and QuickBooks do. "lost" = it worked but the answer never arrived. */
  const create = (who, key, make) => {
    if (key && st.keys[key]) return s(st.keys[key]);
    const res = make();
    if (key) st.keys[key] = res;
    if (st.fault.lost === who) { st.fault.lost = null; return q.socket.destroy(); }
    return s(res, res.Fault || res.Elements ? 400 : 200);
  };
  if (u.includes("api.xero.com")) {
    // Missing receipts: payments, whether they have a file, and adding one.
    if ((m = u.match(/\/(BankTransactions)\/(\w+)\/Attachments(?:\/([^?]+))?/))) {
      const t = (st.bank ||= []).find((x) => x.BankTransactionID === m[2]);
      if (q.method === "GET") return s({ Attachments: t.HasAttachments ? [{}] : [] });
      if (st.fault.refuse) return s({}, 400);
      t.HasAttachments = true; (st.attached ||= []).push([m[2], m[3], q.headers["content-type"], b.length]);
      if (st.fault.lost === "xero") { st.fault.lost = null; return q.socket.destroy(); }
      return s({ Attachments: [{}] });
    }
    if (u.includes("/BankTransactions?")) return s({ BankTransactions: u.includes("page=1&") ? st.bank || [] : [] });
    if (u.includes("Attachments")) return s({ Attachments: [{}] });
    if (u.includes("/Contacts")) return s({ Contacts: q.method === "GET" ? [] : [{ ContactID: "c" }] });
    // The export check: by id, then everything between two dates.
    if (u.includes("/Invoices?IDs=")) return s({ Invoices: st.xero.filter((i) => u.match(/IDs=([^&]*)/)[1].split(",").includes(i.InvoiceID)) });
    if (u.includes("/Invoices?where=Date>=")) return s({ Invoices: u.includes("page=1&") ? st.xero : [] });
    if (u.includes("/Invoices?where")) {
      if (st.fault.xeroLookup) return s({ Title: "Service Unavailable" }, 503);
      const inc = u.includes("ACCREC"), refs = [...u.matchAll(/(?:Reference|InvoiceNumber)=="([^"]*)"/g)].map((x) => x[1]);
      return s({ Invoices: st.xero.filter((i) => i.Type === (inc ? "ACCREC" : "ACCPAY") && refs.includes(inc ? i.Reference : i.InvoiceNumber)) });
    }
    return create("xero", q.headers["idempotency-key"], () => { const i = structuredClone(j.Invoices[0]); i.InvoiceID = "x" + ++id; i.Total = i.LineItems[0].UnitAmount; st.xero.push(i); return { Invoices: [i] }; });
  }
  if (u.includes("intuit.com")) {
    // The real refusal, as seen live on 25 Dec 2026: the reason is in Message, Detail says nothing useful.
    const party = (kind) => { if (st.fault.multiCurrency && j.CurrencyRef && j.CurrencyRef.value !== "USD") return s({ Fault: { Error: [{ Message: "Multi Currency should be enabled to perform this operation", Detail: "Validation failed", code: "2220" }] } }, 400); const n = j.DisplayName, k = n.toLowerCase(); if (st.names[k]) return s({ Fault: { Error: [{ Message: "Duplicate Name Exists Error", code: "6240" }] } }); st.names[k] = [kind, kind[0] + ++id, n]; return s({ [kind]: { Id: st.names[k][1], DisplayName: n } }); };
    if ((m = u.match(/from (Vendor|Customer) where DisplayName in \('(.*?)', '(.*?)'\)/))) { const hit = [m[2], m[3]].map((x) => st.names[x.replace(/\\'/g, "'").toLowerCase()]).filter((x) => x && x[0] === m[1]); return s({ QueryResponse: hit.length ? { [m[1]]: hit.map((h) => ({ Id: h[1], DisplayName: h[2] })) } : {} }); }
    if (u.includes("from Purchase")) return s({ QueryResponse: st.purchases?.length ? { Purchase: st.purchases } : {} });
    if (u.includes("from Attachable")) { const one = /EntityRef\.value = '(\w+)'/.exec(u)?.[1], l = (st.linked || []).filter((v) => !one || v === one).map((value) => ({ AttachableRef: [{ EntityRef: { type: "Purchase", value } }] })); return s({ QueryResponse: l.length ? { Attachable: l } : {} }); }
    if (u.includes("/upload") && b.includes("file_metadata_01")) { const v = /"value":"(\w+)"/.exec(b)[1]; (st.linked ||= []).push(v); (st.attached ||= []).push([v, /name="file_content_01"; filename="([^"]*)"/.exec(b)?.[1], /"type":"(\w+)"/.exec(b)[1]]); return s({ AttachableResponse: [{ Attachable: { Id: "a" } }] }); }
    if ((m = u.match(/from (Bill|Invoice) where (?:Id in \((.*?)\)|TxnDate >=)/))) { const l = (m[1] === "Bill" ? st.bills : st.invs).filter((x) => !m[2] || m[2].includes(`'${x.Id}'`)); return s({ QueryResponse: l.length ? { [m[1]]: l } : {} }); }
    if (u.includes("from Account") || (u.includes("/query") && b.includes("Account"))) return s({ QueryResponse: { Account: [{ Id: "7", Name: "Uncategorized Expense", AccountType: "Expense", Active: true }, { Id: "8", Name: "Sales", AccountType: "Income", Active: true }] } });
    if ((m = u.match(/from (Bill|Invoice) where TxnDate = '([^']*)'/))) { const l = (m[1] === "Bill" ? st.bills : st.invs).filter((x) => x.TxnDate === m[2]); return s({ QueryResponse: l.length ? { [m[1]]: l } : {} }); }
    if (u.includes("/query")) return s({ QueryResponse: {} });
    if (u.includes("/upload")) return st.uploads++, st.uploadNames.push(/filename="([^"]*)"/.exec(b)?.[1]), s({ AttachableResponse: [{ Attachable: { Id: "a" + ++id } }] });
    if (u.includes("attachable")) return s({ Attachable: { Id: "1" } });
    if (u.includes("/vendor")) return party("Vendor");
    if (u.includes("/customer")) return party("Customer");
    const k = u.includes("/bill") ? "Bill" : "Invoice";
    return create("quickbooks", u.match(/requestid=([^&]+)/)?.[1], () => {
      if (st.fault.multiCurrency && j.CurrencyRef?.value !== "USD") return { Fault: { Error: [{ Message: "Multi Currency should be enabled to perform this operation", code: "2220" }] } };
      const ref = j.VendorRef || j.CustomerRef, nm = Object.values(st.names).find((x) => x[1] === ref?.value)?.[2];
      const o = { ...j, Id: k + ++id, TotalAmt: j.Line[0].Amount, [k === "Bill" ? "VendorRef" : "CustomerRef"]: { ...ref, name: nm } };
      (k === "Bill" ? st.bills : st.invs).push(o); return { [k]: o };
    });
  }
  return s({ ok: true });
}

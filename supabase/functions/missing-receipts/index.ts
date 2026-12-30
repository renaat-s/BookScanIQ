// AgentAssist's missing receipts, for the signed-in user. Three actions:
// check  - lists spending in Xero and QuickBooks without a file, and regular suppliers that are late. Reads only.
// search - looks for one of them in the user's own Gmail and filed documents. Only when the user asks. Nothing found is stored.
// attach - adds the file the user chose to that one entry. The entry itself is never changed.
import { Buffer } from "node:buffer";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { accountingToken, readJson, shift, xeroDay } from "../_shared/accounting.ts";
import { corsHeadersFor } from "../_shared/cors.ts";
import { accessToken as googleToken } from "../_shared/drive-photos.ts";
import { publicMessage, UserError } from "../_shared/errors.ts";
import { connectedPlatforms, type Platform } from "../_shared/export-record.ts";
import { qbBaseUrl, resolveQbEnv } from "../_shared/qb-env.ts";
import { attachedTo, fileType, gmailQuery, lateSuppliers, type Mail, markSentBills, matchMail, type Missing, type Past, quickBooksMissing, receiptFiles, safeName, xeroMissing } from "../_shared/receipt-rules.ts";

const DAYS = 90, AGAIN_AFTER = 60_000, SCAN_STALLED = 45 * 60_000, CLAIM_STALE = 3 * 60_000, MAX_PAGES = 10, MAX_FILE = 10 * 1024 * 1024;
const XERO = "https://api.xero.com/api.xro/2.0", MAILBOX = "https://gmail.googleapis.com/gmail/v1/users/me", GMAIL = `${MAILBOX}/messages`;
type Row = Record<string, any>;

const must = <T>({ data, error }: { data: T; error: { message: string } | null }): T => { if (error) throw new Error(error.message); return data; };
const today = () => new Date().toISOString().slice(0, 10);

interface Accounts { missing: () => Promise<Missing[]>; hasFile: (kind: string, id: string) => Promise<boolean>; attach: (kind: string, id: string, file: Uint8Array, name: string, type: string) => Promise<void> }

function xero(token: string, tenant: string): Accounts {
  const headers = { Authorization: `Bearer ${token}`, "Xero-Tenant-Id": tenant };
  const all = async (kind: "BankTransactions" | "Invoices") => {
    const rows: Row[] = [], where = encodeURIComponent(`Type=="${kind === "Invoices" ? "ACCPAY" : "SPEND"}" AND Date>=${xeroDay(shift(today(), -DAYS))}`);
    for (let page = 1; page <= MAX_PAGES; page++) {
      const some = (await readJson(`${XERO}/${kind}?where=${where}&order=Date%20DESC&page=${page}&pageSize=100`, headers))[kind] ?? [];
      rows.push(...some);
      if (some.length < 100) break;
    }
    return xeroMissing(kind, rows);
  };
  return {
    missing: async () => (await Promise.all([all("BankTransactions"), all("Invoices")])).flat(),
    hasFile: async (kind, id) => ((await readJson(`${XERO}/${kind}/${encodeURIComponent(id)}/Attachments`, headers)).Attachments ?? []).length > 0,
    attach: async (kind, id, file, name, type) => {
      const res = await fetch(`${XERO}/${kind}/${encodeURIComponent(id)}/Attachments/${encodeURIComponent(name)}`, { method: "POST", headers: { ...headers, Accept: "application/json", "Content-Type": type }, body: file as BodyInit, signal: AbortSignal.timeout(60_000) });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.Attachments?.length) throw new Error(`Xero answered ${res.status} to the file`);
    },
  };
}

function quickBooks(token: string, realm: string, base: string): Accounts {
  const headers = { Authorization: `Bearer ${token}` }, company = `${base}/v3/company/${encodeURIComponent(realm)}`;
  const query = async (table: string, rest: string) => ((await readJson(`${company}/query?minorversion=73&query=${encodeURIComponent(`select * from ${table} where ${rest}`)}`, headers))?.QueryResponse?.[table] ?? []) as Row[];
  const all = async (table: string, where: string) => {
    const rows: Row[] = [];
    for (let page = 0; ; page++) {
      // With only part of the attachments, entries that have one would be called missing.
      if (page === MAX_PAGES) throw new Error(`too many ${table} to compare`);
      const some = await query(table, `${where} startposition ${page * 1000 + 1} maxresults 1000`);
      rows.push(...some);
      if (some.length < 1000) return rows;
    }
  };
  return {
    missing: async () => {
      const from = shift(today(), -DAYS);
      // An entry can be dated long after its file was added, but hardly ever more than a year.
      const [purchases, bills, files] = await Promise.all([all("Purchase", `TxnDate >= '${from}'`), all("Bill", `TxnDate >= '${from}'`), all("Attachable", `MetaData.CreateTime >= '${shift(from, -365)}'`)]);
      const attached = new Set(attachedTo(files));
      return [...quickBooksMissing("Purchase", purchases, attached), ...quickBooksMissing("Bill", bills, attached)];
    },
    hasFile: async (kind, id) => (await query("Attachable", `AttachableRef.EntityRef.Type = '${kind.toLowerCase()}' and AttachableRef.EntityRef.value = '${id.replace(/\W/g, "")}'`)).length > 0,
    attach: async (kind, id, file, name, type) => {
      const form = new FormData();
      form.append("file_metadata_01", new Blob([JSON.stringify({ AttachableRef: [{ EntityRef: { type: kind, value: id } }], FileName: name, ContentType: type })], { type: "application/json" }), "metadata.json");
      form.append("file_content_01", new Blob([file as BlobPart], { type }), name);
      const res = await fetch(`${company}/upload?minorversion=73`, { method: "POST", headers: { ...headers, Accept: "application/json" }, body: form, signal: AbortSignal.timeout(60_000) });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.AttachableResponse?.[0]?.Attachable) throw new Error(`QuickBooks answered ${res.status} to the file`);
    },
  };
}

const open = async (userId: string, platform: Platform, creds: Row): Promise<Accounts> => {
  const token = await accountingToken(userId, platform);
  return platform === "xero" ? xero(token, creds.xero_tenant_id) : quickBooks(token, creds.qb_realm_id, qbBaseUrl(resolveQbEnv(creds.qb_environment)));
};

const decode = (data: string) => Buffer.from(data.replace(/-/g, "+").replace(/_/g, "/"), "base64");
/** The words of an email, without its markup. */
function mailText(payload: Row | undefined): string {
  const plain: string[] = [], html: string[] = [];
  const walk = (p: Row) => {
    if (!p.filename && p.body?.data) (p.mimeType === "text/html" ? html : p.mimeType === "text/plain" ? plain : []).push(decode(p.body.data).toString("utf8"));
    (p.parts ?? []).forEach(walk);
  };
  if (payload) walk(payload);
  const words = html.join("\n").replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ");
  return `${plain.join("\n")}\n${words}`.slice(0, 200_000);
}

Deno.serve(async (req) => {
  const headers = { ...corsHeadersFor(req), "Content-Type": "application/json" };
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers });
  if (req.method === "OPTIONS") return new Response(null, { headers });
  try {
    const url = Deno.env.get("SUPABASE_URL")!, authorization = req.headers.get("Authorization");
    if (!authorization) return json({ error: "Unauthorized" }, 401);
    const { data: { user } } = await createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: authorization } } }).auth.getUser();
    if (!user) return json({ error: "Unauthorized" }, 401);
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!), userId = user.id;
    const body = await req.json().catch(() => ({})) as Row;

    const [setting, creds] = await Promise.all([
      admin.from("agent_settings").select("mode, receipts_checked_at").eq("user_id", userId).maybeSingle().then(must) as Promise<Row | null>,
      admin.from("user_credentials").select("google_refresh_token, xero_refresh_token, xero_tenant_id, quickbooks_refresh_token, qb_realm_id, qb_environment, default_currency").eq("user_id", userId).maybeSingle().then(must) as Promise<Row | null>,
    ]);
    if (setting?.mode !== "on") return json({ off: true });

    if (body.action === "check") {
      const job = must(await admin.from("scan_jobs").select("status, created_at").eq("user_id", userId).order("created_at", { ascending: false }).limit(1).maybeSingle()) as Row | null;
      // Its files are being attached at this moment.
      if (job && ["pending", "running"].includes(job.status) && Date.now() - Date.parse(job.created_at) < SCAN_STALLED) throw new UserError("A scan is running. Try again when it has finished.");
      if (setting.receipts_checked_at && Date.now() - Date.parse(setting.receipts_checked_at) < AGAIN_AFTER) throw new UserError("This was checked less than a minute ago.");
      must(await admin.from("agent_settings").update({ receipts_checked_at: new Date().toISOString() }).eq("user_id", userId).select("user_id"));

      /** Saves what is missing now. Whatever was missing before and isn't any more is closed. */
      const save = async (source: Platform | "supplier", found: Missing[]) => {
        const known = must(await admin.from("missing_receipts").select("id, entry_kind, entry_id, status, claimed_at").eq("user_id", userId).eq("source", source).in("status", ["open", "attaching"]).order("id").range(0, 4999)) as Row[];
        const key = (r: Row) => `${r.entry_kind}|${r.entry_id}`, busy = new Set(known.filter((r) => r.status === "attaching" && Date.now() - Date.parse(r.claimed_at) < CLAIM_STALE).map(key));
        const rows = found.filter((m) => !busy.has(key(m))).map((m) => ({ ...m, user_id: userId, source, status: "open", claimed_at: null }));
        for (let i = 0; i < rows.length; i += 200) must(await admin.from("missing_receipts").upsert(rows.slice(i, i + 200), { onConflict: "user_id,source,entry_kind,entry_id" }).select("id"));
        const now = new Set(found.map(key)), gone = known.filter((r) => !now.has(key(r)) && !busy.has(key(r))).map((r) => r.id);
        for (let i = 0; i < gone.length; i += 100) must(await admin.from("missing_receipts").update({ status: "gone" }).eq("user_id", userId).in("id", gone.slice(i, i + 100)).select("id"));
        return found.length;
      };

      const sent = must(await admin.from("accounting_exports").select("platform, drive_file_id, vendor, amount, currency").eq("user_id", userId).eq("status", "posted").eq("entry_type", "expense").order("created_at", { ascending: false }).limit(500)) as Row[];
      const dates = new Map<string, string | null>();
      const files = [...new Set(sent.map((s) => s.drive_file_id))];
      for (let i = 0; i < files.length; i += 100) for (const d of must(await admin.from("documents").select("drive_file_id, document_date").eq("user_id", userId).in("drive_file_id", files.slice(i, i + 100))) as Row[]) dates.set(d.drive_file_id, d.document_date);

      const summary: Row = {};
      await Promise.all(connectedPlatforms(creds).map(async (platform) => {
        try {
          const found = await (await open(userId, platform, creds!)).missing();
          summary[platform] = { missing: await save(platform, markSentBills(found, sent.filter((s) => s.platform === platform).map((s) => ({ vendor: s.vendor, amount: s.amount === null ? null : Number(s.amount), currency: s.currency, date: dates.get(s.drive_file_id) ?? null })))) };
        } catch (e) {
          // The earlier list stays as it was.
          console.error("missing-receipts", platform, e instanceof Error ? e.message : "failed");
          summary[platform] = { problem: "unreachable" };
        }
      }));

      const past: Past[] = [];
      for (let from = 0; ; from += 1000) {
        const page = must(await admin.from("ledger_entries").select("vendor, entry_date, amount, currency").eq("user_id", userId).eq("type", "expense").gte("entry_date", shift(today(), -400)).order("id").range(from, from + 999)) as Row[];
        past.push(...page.map((e) => ({ vendor: e.vendor, date: e.entry_date, amount: e.amount === null ? null : Number(e.amount), currency: e.currency })));
        if (page.length < 1000) break;
      }
      summary.supplier = { missing: await save("supplier", lateSuppliers(past, today())) };
      return json({ sources: summary });
    }

    if (!/^[0-9a-f-]{36}$/i.test(String(body.id ?? ""))) return json({ error: "Bad request" }, 400);
    const item = must(await admin.from("missing_receipts").select("*").eq("user_id", userId).eq("id", body.id).maybeSingle()) as Row | null;
    if (!item) return json({ error: "Not found" }, 404);
    const amount = item.amount === null ? null : Number(item.amount), missing = { ...item, amount } as unknown as Missing;
    if (!creds?.google_refresh_token) throw new UserError("Google isn't connected. Connect it again in Settings.");
    const google = await googleToken(creds.google_refresh_token).catch(() => { throw new UserError("Google couldn't be reached. If this keeps happening, connect it again in Settings."); });
    const auth = { Authorization: `Bearer ${google}` };

    if (body.action === "search") {
      const near = (d: string | null) => !d || !item.entry_date || Math.abs(Date.parse(d) - Date.parse(item.entry_date)) <= 21 * 86400000;
      const filed = item.source === "supplier" || amount === null ? [] : (must(await admin.from("documents").select("drive_file_id, gmail_message_id, vendor, filename, document_date, currency, amount").eq("user_id", userId).eq("amount", amount).limit(50)) as Row[])
        .filter((d) => near(d.document_date) && (!d.currency || !item.currency || d.currency === item.currency)).slice(0, 3);
      const q = gmailQuery(missing), found: Row[] = [];
      let mailbox: string | null = null;
      if (q) {
        // Which mailbox this is, so the link opens the email there when the browser knows several.
        const whose = readJson(`${MAILBOX}/profile`, auth).then((p) => String(p.emailAddress ?? "") || null).catch(() => null);
        const list = await readJson(`${GMAIL}?maxResults=15&q=${encodeURIComponent(q)}`, auth).catch((e) => { console.error("missing-receipts gmail", e.message); throw new UserError("Gmail couldn't be searched just now. Please try again."); });
        const ids = ((list.messages ?? []) as Row[]).map((m) => String(m.id));
        // Emails that were already filed are offered as the filed document, or belong to another purchase.
        const known = new Set((ids.length ? must(await admin.from("documents").select("gmail_message_id").eq("user_id", userId).in("gmail_message_id", ids)) as Row[] : []).map((d) => d.gmail_message_id));
        await Promise.all(ids.filter((id) => !known.has(id)).map(async (id) => {
          const m = await readJson(`${GMAIL}/${encodeURIComponent(id)}?format=full`, auth).catch(() => null);
          if (!m) return;
          const header = (n: string) => String((m.payload?.headers ?? []).find((h: Row) => h.name?.toLowerCase() === n)?.value ?? "");
          const mail: Mail = { id, from: header("from"), subject: header("subject"), date: new Date(Number(m.internalDate)).toISOString(), text: mailText(m.payload), files: receiptFiles(m.payload) };
          const match = matchMail(missing, mail);
          if (match.score >= 2) found.push({ messageId: id, threadId: String(m.threadId ?? id), from: mail.from.slice(0, 200), subject: mail.subject.slice(0, 200), date: mail.date, files: mail.files.slice(0, 5), ...match });
        }));
        found.sort((a, b) => b.score - a.score || b.date.localeCompare(a.date));
        mailbox = await whose;
      }
      return json({ mailbox, filed: filed.map((d) => ({ fileId: d.drive_file_id, vendor: d.vendor, name: d.filename, date: d.document_date })), emails: found.slice(0, 5) });
    }

    if (body.action === "attach") {
      if (item.source === "supplier") return json({ error: "Bad request" }, 400);
      const platform = item.source as Platform, name = platform === "xero" ? "Xero" : "QuickBooks";
      if (!connectedPlatforms(creds).includes(platform)) throw new UserError(`${name} isn't connected any more. Connect it again in Settings.`);
      const profile = must(await admin.from("profiles").select("export_dry_run").eq("user_id", userId).maybeSingle()) as Row | null;
      if (profile?.export_dry_run || (Deno.env.get("EXPORT_DRY_RUN") ?? "").toLowerCase() === "true") throw new UserError("Test mode is on, so nothing is sent to your accounts.");

      let bytes: Uint8Array, title: string;
      const get = async (address: string) => {
        const res = await fetch(address, { headers: auth, signal: AbortSignal.timeout(30_000) });
        if (!res.ok) throw new UserError("That file couldn't be fetched. Please search again.");
        return res;
      };
      if (body.fileId) {
        const doc = must(await admin.from("documents").select("filename, vendor").eq("user_id", userId).eq("drive_file_id", String(body.fileId)).maybeSingle()) as Row | null;
        if (!doc) return json({ error: "Not found" }, 404);
        bytes = new Uint8Array(await (await get(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(String(body.fileId))}?alt=media&supportsAllDrives=true`)).arrayBuffer());
        title = doc.filename || doc.vendor || "receipt";
      } else {
        const id = String(body.messageId ?? "");
        if (!/^[0-9a-f]{10,32}$/i.test(id)) return json({ error: "Bad request" }, 400);
        const message = await (await get(`${GMAIL}/${id}?format=full`)).json(), file = receiptFiles(message.payload).find((f) => f.part === String(body.part));
        if (!file) throw new UserError("That file couldn't be fetched. Please search again.");
        if (file.size > MAX_FILE) throw new UserError(`That file is over 10 MB, so it can't be attached here. Add it in ${name} yourself.`);
        const find = (p: Row): Row | null => String(p.partId) === file.part ? p : (p.parts ?? []).map(find).find(Boolean) ?? null;
        const data = (await (await get(`${GMAIL}/${id}/attachments/${encodeURIComponent(find(message.payload)!.body.attachmentId)}`)).json()).data;
        bytes = new Uint8Array(decode(String(data ?? "")));
        title = file.name;
      }
      const type = fileType(bytes);
      if (!type) throw new UserError("Only PDF, JPG and PNG files can be attached.");
      if (bytes.length > MAX_FILE) throw new UserError(`That file is over 10 MB, so it can't be attached here. Add it in ${name} yourself.`);
      const filename = safeName(title, type);

      // One tap, one file: whoever claims the entry first attaches it.
      const claimed = must(await admin.from("missing_receipts").update({ status: "attaching", claimed_at: new Date().toISOString() }).eq("user_id", userId).eq("id", item.id)
        .or(`status.eq.open,and(status.eq.attaching,claimed_at.lt.${new Date(Date.now() - CLAIM_STALE).toISOString()})`).select("id")) as Row[];
      if (!claimed.length) throw new UserError("This has already been dealt with. Refresh the page to see it.");
      const finish = async (change: Row) => must(await admin.from("missing_receipts").update({ claimed_at: null, ...change }).eq("user_id", userId).eq("id", item.id).select("id"));
      let accounts: Accounts | null = null;
      try {
        accounts = await open(userId, platform, creds);
        if (await accounts.hasFile(item.entry_kind, item.entry_id)) { await finish({ status: "gone" }); return json({ already: true }); }
        await accounts.attach(item.entry_kind, item.entry_id, bytes, filename, type);
      } catch (e) {
        console.error("missing-receipts attach", platform, e instanceof Error ? e.message : "failed");
        // The answer can be lost after the file has arrived.
        const arrived = accounts ? await accounts.hasFile(item.entry_kind, item.entry_id).catch(() => false) : false;
        await finish(arrived ? { status: "attached", attached_name: filename } : { status: "open" });
        if (!arrived) throw new UserError(`${name} didn't take the file. Please try again, or add it there yourself.`);
        return json({ attached: filename });
      }
      await finish({ status: "attached", attached_name: filename });
      return json({ attached: filename });
    }
    return json({ error: "Bad request" }, 400);
  } catch (e) {
    if (!(e instanceof UserError)) console.error("missing-receipts error", e instanceof Error ? e.message : e);
    return json({ error: publicMessage(e) }, e instanceof UserError ? 409 : 500);
  }
});

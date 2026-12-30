// The scan's last step for accounts with AgentAssist recording on: saves what was read from each document and what the checks say.
// Called only by n8n, with the shared x-workflow-secret. It never files, approves or exports anything.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import Anthropic from "npm:@anthropic-ai/sdk@1.25.0";
import { corsHeadersFor } from "../_shared/cors.ts";
import { type ApprovedEntry, flowOf, isoDate, kindOf, type OtherDocument, type Purchase, receivedAt, RECORDS, RULES_VERSION, runChecks } from "../_shared/agent-checks.ts";
import { entryType, parseMoney, statedCurrency } from "../_shared/export-rules.ts";
import { findPhotos, type PhotoFile, type PhotoResult } from "../_shared/drive-photos.ts";
import { accountsIn, announcesChange, guard, seal } from "../_shared/payment-guard.ts";
import { fingerprint, readAll, type SecondResult } from "../_shared/second-reader.ts";

const MAX_DOCUMENTS = 500, MAX_TEXT = 20000;
const text = (v: unknown, max = 300): string | null => (v === null || v === undefined || v === "" ? null : String(v).slice(0, max));

Deno.serve(async (req) => {
  const headers = { ...corsHeadersFor(req), "Content-Type": "application/json" };
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers });
  if (req.method === "OPTIONS") return new Response(null, { headers });
  try {
    const secret = Deno.env.get("N8N_WEBHOOK_SECRET");
    if (!secret || req.headers.get("x-workflow-secret") !== secret) return json({ error: "Unauthorized" }, 401);
    const body = await req.json().catch(() => null);
    const userId = text(body?.userId);
    if (!userId || !Array.isArray(body.documents)) return json({ error: "userId and documents are required" }, 400);
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    // Asked again here: the switch may have been turned off while the scan was running.
    const { data: setting, error: settingError } = await admin.from("agent_settings").select("mode").eq("user_id", userId).maybeSingle();
    if (settingError) throw settingError;
    if (!RECORDS(setting?.mode)) return json({ recorded: 0, off: true });

    const { data: creds, error: credsError } = await admin.from("user_credentials").select("default_currency, google_refresh_token, business_name").eq("user_id", userId).maybeSingle();
    if (credsError) throw credsError;
    const defaultCurrency = (creds?.default_currency || "GBP").toUpperCase(), now = new Date().toISOString();

    const texts = new Map<string, string>(), raw = new Map<string, Record<string, unknown>>(), rows: Record<string, unknown>[] = [];
    for (const d of body.documents.slice(0, MAX_DOCUMENTS) as Record<string, unknown>[]) {
      const fileId = text(d?.fileId);
      // Without a file in Drive there is nothing to point back to. The same file twice in one scan is one document.
      if (!fileId || raw.has(fileId)) continue;
      raw.set(fileId, d);
      const words = String(d.text ?? "").trim().slice(0, MAX_TEXT);
      texts.set(fileId, words);
      rows.push({
        user_id: userId, drive_file_id: fileId, source: body.source === "upload" ? "upload" : "email",
        gmail_message_id: text(d.messageId), sender: text(d.sender), filename: text(d.filename),
        kind: kindOf(String(d.filename ?? ""), texts.get(fileId)!),
        vendor: d.vendor === "Unknown Vendor" ? null : text(d.vendor), invoice_number: d.number === "N/A" ? null : text(d.number),
        amount: parseMoney(d.amount), currency: statedCurrency(d.amount, defaultCurrency), tax_amount: parseMoney(d.tax),
        document_date: isoDate(d.date), entry_type: entryType(d.type), category: text(d.category), refund: d.refund === true, last_seen_at: now,
        bank_accounts: words ? await seal(accountsIn(words), secret, userId) : null, announces_new_bank: announcesChange(words),
      });
    }
    if (!rows.length) return json({ recorded: 0 });

    const page = async (table: string, columns: string, narrow: (q: any) => any = (q) => q) => {
      const all: Record<string, any>[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await narrow(admin.from(table).select(columns).eq("user_id", userId)).order("id").range(from, from + 999);
        if (error) throw error;
        all.push(...(data ?? []));
        if ((data ?? []).length < 1000) return all;
      }
    };
    const { error: saveError } = await admin.from("documents").upsert(rows, { onConflict: "user_id,drive_file_id" });
    if (saveError) throw saveError;
    const [documents, invoices, ledger, answers, payments, owner] = await Promise.all([
      page("documents", "id, drive_file_id, vendor, invoice_number, amount, currency, document_date, entry_type, refund, gmail_message_id, created_at, sender, kind, bank_accounts, announces_new_bank"),
      page("invoices", "id, file_id, invoice_vendor, invoice_number, invoice_total, invoice_date, invoice_type"),
      page("ledger_entries", "id, vendor, amount, currency", (q) => q.eq("review_status", "approved").not("reviewed_at", "is", null)),
      page("agent_answers", "id, document_id, answer, created_at", (q) => q.eq("question", "correct")),
      page("agent_answers", "id, document_id, answer, created_at", (q) => q.eq("question", "payment")),
      // Only to recognise documents people forward to themselves.
      admin.auth.admin.getUserById(userId).then((r) => r.data?.user?.email ?? null, () => null),
    ]);
    const known = new Map(documents.map((d) => [d.drive_file_id, d]));
    const ids = rows.map((r) => known.get(r.drive_file_id as string)!.id), past: Record<string, any>[] = [];
    for (let i = 0; i < ids.length; i += 100) {
      past.push(...(await page("agent_decisions", "id, document_id, mode, rules_version, checks, evidence, created_at", (q) => q.in("document_id", ids.slice(i, i + 100)))));
    }
    // Documents filed before recording was switched on still count when looking for duplicates.
    const older: OtherDocument[] = invoices.filter((i) => i.file_id && !known.has(i.file_id)).map((i) => ({
      // This older table doesn't say which income was really a refund.
      flow: entryType(i.invoice_type) === "expense" ? "purchase" : null,
      fileId: i.file_id, vendor: i.invoice_vendor === "Unknown Vendor" ? null : i.invoice_vendor, number: i.invoice_number, amount: parseMoney(i.invoice_total),
      currency: statedCurrency(i.invoice_total, defaultCurrency), date: isoDate(i.invoice_date),
    }));
    const approved: ApprovedEntry[] = ledger.map((l) => ({ vendor: l.vendor, amount: Number(l.amount), currency: l.currency }));
    // What a payment confirmation may belong to, whether it was found before or after it.
    const purchases: Purchase[] = [
      ...documents.filter((d) => d.amount !== null && flowOf(d.refund, d.entry_type) === "purchase")
        .map((d) => ({ fileId: d.drive_file_id, vendor: d.vendor, amount: Number(d.amount), currency: d.currency, date: d.document_date, receivedAt: receivedAt(d.gmail_message_id) })),
      ...older.filter((o) => o.amount !== null && o.flow === "purchase").map((o) => ({ fileId: o.fileId, vendor: o.vendor, amount: o.amount!, currency: o.currency, date: o.date, receivedAt: null })),
    ];
    const newest = (list: Record<string, any>[]) => {
      const by = new Map<string, Record<string, any>>();
      for (const p of list) if (!(by.get(p.document_id)?.created_at > p.created_at)) by.set(p.document_id, p);
      return by;
    };
    // "That's right" about a document is as good as approving it.
    const answered = newest(answers);
    for (const d of documents) if (answered.get(d.id)?.answer === "yes" && d.amount !== null) approved.push({ vendor: d.vendor, amount: Number(d.amount), currency: d.currency });
    const latest = newest(past);
    const signature = (mode: string, version: number, checks: { id: string; result: string }[], evidence: Record<string, { value: string }>) =>
      `${mode}|${version}|` + [...checks.map((c) => `${c.id}=${c.result}`), ...Object.entries(evidence).map(([k, e]) => `${k}:${e.value}`)].sort().join();

    // The second reading. One that was already made for the same text or photo is used again, so scanning again costs nothing.
    const second = new Map<string, SecondResult>(), prints = new Map<string, string>(), unread = new Map<string, string>(), photos = new Map<string, PhotoFile>();
    const key = Deno.env.get("ANTHROPIC_API_KEY"), claude = key ? new Anthropic({ apiKey: key, maxRetries: 1, timeout: 25000 }) : null;
    // A document without text is usually a photo. Without a key nothing is looked up in Drive either.
    const files = claude ? await findPhotos([...raw.keys()].filter((id) => !texts.get(id)), creds?.google_refresh_token) : new Map<string, PhotoResult>();
    for (const [fileId, d] of raw) {
      const words = String(d.text ?? "").trim(), file = words ? undefined : files.get(fileId);
      if (typeof file === "string") second.set(fileId, file === "not_photo" ? "no_text" : file);
      const source = words || (typeof file === "object" ? file : null);
      if (!source) continue;
      const print = await fingerprint(source), saved = latest.get(known.get(fileId)!.id)?.evidence?.second_read;
      prints.set(fileId, print);
      if (saved?.value === print && saved.reading) second.set(fileId, saved.reading);
      else if (typeof source === "string") unread.set(fileId, source);
      else photos.set(fileId, source);
    }
    const ask = claude && ((request: Anthropic.MessageCreateParamsNonStreaming, options: { signal: AbortSignal }) => claude.messages.create(request, options));
    // Photos are large, so only a few are held in memory at once.
    for (const results of await Promise.all([readAll(unread, ask), readAll(photos, ask, { together: 3 })])) for (const [fileId, result] of results) second.set(fileId, result);

    // Payment Guard looks at everything recorded so far, not just this scan.
    const kindRead = (fileId: string) => { const s = second.get(fileId); return s && typeof s === "object" ? s.kind : null; };
    const verdicts = newest(payments);
    const guarded = guard(documents.map((d) => ({
      fileId: d.drive_file_id, vendor: d.vendor, sender: d.sender, at: receivedAt(d.gmail_message_id) ?? Date.parse(d.created_at),
      purchase: flowOf(d.refund, d.entry_type) === "purchase" && d.kind !== "credit", accounts: d.bank_accounts, announces: d.announces_new_bank, kind: d.kind ?? kindRead(d.drive_file_id),
      photo: raw.has(d.drive_file_id) && !texts.get(d.drive_file_id), answer: verdicts.get(d.id)?.answer,
    })), owner);

    const lanes = { ready: 0, quick_look: 0, needs_you: 0 }, decisions: Record<string, unknown>[] = [];
    for (const row of rows) {
      const fileId = row.drive_file_id as string, me = known.get(fileId)!, d = raw.get(fileId)!;
      // Only the later of two matching documents is the possible duplicate.
      const earlier = documents.filter((o) => o.created_at < me.created_at || (o.created_at === me.created_at && o.id < me.id)).map((o) => ({
        flow: flowOf(o.refund, o.entry_type), fileId: o.drive_file_id, vendor: o.vendor, number: o.invoice_number, amount: o.amount === null ? null : Number(o.amount), currency: o.currency, date: o.document_date,
      }));
      const { lane, checks, evidence } = runChecks({
        fileId, vendor: row.vendor as string | null, number: row.invoice_number as string | null, amountText: text(d.amount), taxText: text(d.tax),
        date: row.document_date as string | null, type: entryType(d.type), refund: row.refund as boolean, kind: row.kind as string | null, text: texts.get(fileId)!, receivedAt: receivedAt(d.messageId), second: second.get(fileId), owner: creds?.business_name,
      }, { guarded: guarded.get(fileId), others: [...earlier, ...older], purchases, approved, defaultCurrency, today: now.slice(0, 10) });
      const reading = second.get(fileId);
      const saved: Record<string, unknown> = reading && typeof reading === "object" ? { ...evidence, second_read: { value: prints.get(fileId), quote: null, reading } } : evidence;
      lanes[lane]++;
      const last = latest.get(me.id);
      if (last && signature(last.mode, last.rules_version, last.checks, last.evidence) === signature(setting!.mode, RULES_VERSION, checks, saved as typeof evidence)) continue;
      decisions.push({ user_id: userId, document_id: me.id, mode: setting!.mode, rules_version: RULES_VERSION, lane, checks, evidence: saved });
    }
    if (decisions.length) {
      const { error } = await admin.from("agent_decisions").insert(decisions);
      if (error) throw error;
    }
    return json({ recorded: rows.length, decisions: decisions.length, lanes });
  } catch (e) {
    console.error("agent-record error", e instanceof Error ? e.message : (e as { message?: string })?.message);
    return json({ error: "Could not record" }, 500);
  }
});

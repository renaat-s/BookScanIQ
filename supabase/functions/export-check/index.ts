// AgentAssist's export check, for the signed-in user: looks up every entry we sent in the last 90 days in Xero and QuickBooks,
// and records whether it is still there, once, with the same amount. It only reads from those services.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { corsHeadersFor } from "../_shared/cors.ts";
import { publicMessage, UserError } from "../_shared/errors.ts";
import { type Comparison, compareExports, type FoundEntry, fromQuickBooks, fromXero } from "../_shared/export-compare.ts";
import { connectedPlatforms, type Platform } from "../_shared/export-record.ts";
import { qbBaseUrl, resolveQbEnv } from "../_shared/qb-env.ts";

const DAYS = 90, MAX_EXPORTS = 500, AGAIN_AFTER = 60_000, SCAN_STALLED = 45 * 60_000, MAX_PAGES = 10;
/** Entries dated long before they were sent are still looked up, but copies are only looked for this far back. */
const COPIES_DAYS = 150;

const chunks = <T>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

async function read(url: string, headers: Record<string, string>) {
  const res = await fetch(url, { headers: { Accept: "application/json", ...headers }, signal: AbortSignal.timeout(25_000) });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return await res.json();
}

/** The workflow is the only one that renews accounting tokens, so two renewals can never undo each other. */
async function accessToken(userId: string, provider: Platform): Promise<string> {
  const url = (Deno.env.get("N8N_BACKFILL_WEBHOOK_URL") ?? "").replace(/\/start-backfill\/?$/, "/renew-accounting-token"), secret = Deno.env.get("N8N_WEBHOOK_SECRET");
  if (!url || !secret) throw new Error("renewal isn't configured");
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "x-workflow-secret": secret }, body: JSON.stringify({ userId, provider }), signal: AbortSignal.timeout(30_000) });
  const body = await res.json().catch(() => null), token = body?.[provider === "xero" ? "xero_access_token" : "qb_access_token"];
  if (!res.ok || !token) throw new Error(`${provider} token renewal answered ${res.status}`);
  return token;
}

type Row = Record<string, any>;
interface Reader { byId: (rows: Row[]) => Promise<FoundEntry[]>; between: (from: string, to: string) => Promise<FoundEntry[]> }

function xeroReader(token: string, tenant: string): Reader {
  const headers = { Authorization: `Bearer ${token}`, "Xero-Tenant-Id": tenant }, base = "https://api.xero.com/api.xro/2.0/Invoices";
  const list = async (query: string) => ((await read(`${base}?${query}`, headers)).Invoices ?? []).map(fromXero) as FoundEntry[];
  const day = (iso: string) => `DateTime(${iso.split("-").map(Number).join(",")})`;
  return {
    byId: async (rows) => (await Promise.all(chunks(rows.map((r) => r.platform_entry_id), 40).map((ids) => list(`IDs=${ids.map(encodeURIComponent).join(",")}&page=1&pageSize=100`)))).flat(),
    between: async (from, to) => {
      const all: FoundEntry[] = [], where = encodeURIComponent(`Date>=${day(from)} AND Date<=${day(to)}`);
      for (let page = 1; page <= MAX_PAGES; page++) {
        const some = await list(`where=${where}&order=Date%20DESC&page=${page}&pageSize=100`);
        all.push(...some);
        if (some.length < 100) break;
      }
      return all;
    },
  };
}

function quickBooksReader(token: string, realm: string, base: string): Reader {
  const query = async (type: "income" | "expense", rest: string) => {
    const table = type === "income" ? "Invoice" : "Bill";
    const body = await read(`${base}/v3/company/${encodeURIComponent(realm)}/query?minorversion=73&query=${encodeURIComponent(`select * from ${table} where ${rest}`)}`, { Authorization: `Bearer ${token}` });
    return (body?.QueryResponse?.[table] ?? []).map((i: Row) => fromQuickBooks(i, type)) as FoundEntry[];
  };
  const both = ["income", "expense"] as const;
  return {
    byId: async (rows) => (await Promise.all(both.flatMap((t) =>
      chunks(rows.filter((r) => r.entry_type === t).map((r) => String(r.platform_entry_id)).filter((id) => /^\w+$/.test(id)), 100).map((ids) => query(t, `Id in (${ids.map((id) => `'${id}'`).join(",")}) maxresults 1000`))))).flat(),
    between: async (from, to) => (await Promise.all(both.map((t) => query(t, `TxnDate >= '${from}' and TxnDate <= '${to}' maxresults 1000`)))).flat(),
  };
}

const shift = (iso: string, by: number) => new Date(Date.parse(iso) + by * 86400000).toISOString().slice(0, 10);

async function comparePlatform(rows: Row[], reader: Reader): Promise<Comparison[]> {
  const found = await reader.byId(rows), oldest = shift(new Date().toISOString().slice(0, 10), -COPIES_DAYS);
  const dates = found.filter((f) => !f.gone && f.date && f.date >= oldest).map((f) => f.date!).sort();
  const nearby = dates.length ? await reader.between(shift(dates[0], -7), shift(dates.at(-1)!, 7)) : [];
  return compareExports(rows.map((r) => ({
    id: r.id, entryId: String(r.platform_entry_id), vendor: r.vendor, amount: r.amount === null ? null : Number(r.amount), currency: r.currency, type: r.entry_type, number: r.invoice_number,
  })), found, nearby);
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
    const must = <T>({ data, error }: { data: T; error: { message: string } | null }): T => { if (error) throw new Error(error.message); return data; };

    const [setting, creds, job] = await Promise.all([
      admin.from("agent_settings").select("mode, exports_checked_at").eq("user_id", userId).maybeSingle().then(must) as Promise<Row | null>,
      admin.from("user_credentials").select("xero_refresh_token, xero_tenant_id, quickbooks_refresh_token, qb_realm_id, qb_environment").eq("user_id", userId).maybeSingle().then(must) as Promise<Row | null>,
      admin.from("scan_jobs").select("status, created_at").eq("user_id", userId).order("created_at", { ascending: false }).limit(1).maybeSingle().then(must) as Promise<Row | null>,
    ]);
    if (setting?.mode !== "on") return json({ off: true });
    // A scan is adding entries at this moment, so half of them would look missing.
    if (job && ["pending", "running"].includes(job.status) && Date.now() - Date.parse(job.created_at) < SCAN_STALLED) throw new UserError("A scan is running. Try again when it has finished.");
    if (setting.exports_checked_at && Date.now() - Date.parse(setting.exports_checked_at) < AGAIN_AFTER) throw new UserError("This was checked less than a minute ago.");
    const checkedAt = new Date().toISOString();
    must(await admin.from("agent_settings").update({ exports_checked_at: checkedAt }).eq("user_id", userId).select("user_id"));

    const summary: Partial<Record<Platform, { compared: number; problem?: "unreachable" | "other_company" }>> = {};
    await Promise.all(connectedPlatforms(creds).map(async (platform) => {
      const rows = must(await admin.from("accounting_exports").select("id, platform_entry_id, vendor, amount, currency, entry_type, invoice_number")
        .eq("user_id", userId).eq("platform", platform).eq("status", "posted").not("platform_entry_id", "is", null)
        .gte("created_at", new Date(Date.now() - DAYS * 86400000).toISOString()).order("created_at", { ascending: false }).limit(MAX_EXPORTS)) as Row[];
      if (!rows.length) { summary[platform] = { compared: 0 }; return; }
      let results: Comparison[];
      try {
        const token = await accessToken(userId, platform);
        results = await comparePlatform(rows, platform === "xero" ? xeroReader(token, creds!.xero_tenant_id) : quickBooksReader(token, creds!.qb_realm_id, qbBaseUrl(resolveQbEnv(creds!.qb_environment))));
      } catch (e) {
        // Earlier results stay as they were: not being able to look isn't the same as something being gone.
        console.error("export-check", platform, e instanceof Error ? e.message : "failed");
        summary[platform] = { compared: 0, problem: "unreachable" };
        return;
      }
      // Everything gone at once means another company is connected, not that every entry was deleted.
      if (results.length >= 3 && results.every((r) => r.result === "missing")) { summary[platform] = { compared: 0, problem: "other_company" }; return; }
      const fine = results.filter((r) => r.result === "ok").map((r) => r.id);
      for (const ids of chunks(fine, 100)) must(await admin.from("accounting_exports").update({ checked_at: checkedAt, check_result: "ok", check_detail: null, check_mark: "ok" }).eq("user_id", userId).in("id", ids).select("id"));
      for (const some of chunks(results.filter((r) => r.result !== "ok"), 10)) {
        await Promise.all(some.map(async (r) => must(await admin.from("accounting_exports").update({ checked_at: checkedAt, check_result: r.result, check_detail: r.detail, check_mark: r.mark }).eq("user_id", userId).eq("id", r.id).select("id"))));
      }
      summary[platform] = { compared: results.length };
    }));
    return json({ checkedAt, platforms: summary });
  } catch (e) {
    if (!(e instanceof UserError)) console.error("export-check error", e instanceof Error ? e.message : e);
    return json({ error: publicMessage(e, "The check couldn't be done. Please try again.") }, e instanceof UserError ? 409 : 500);
  }
});

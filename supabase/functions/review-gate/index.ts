// n8n-facing endpoint that gates accounting exports on the user's review queue.
// Authenticated with the shared x-workflow-secret header (no user JWT).
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { corsHeadersFor } from "../_shared/cors.ts";
import { type Doc, docKey, entryType, pairKey, parseMoney, statedCurrency } from "../_shared/export-rules.ts";
import { claimExport, connectedPlatforms, type Decision, isPlatform, recordResult, settleLedger } from "../_shared/export-record.ts";

/** Entries prepared per nightly run. The rest follow the next night. */
const NIGHTLY_LIMIT = 100;

/** Held or failed documents the user has since answered a question about. */
const RELEASED = "decision.eq.send,and(decision.is.null,decision_currency.not.is.null)";

const docFrom = (d: Record<string, unknown>, fileId: string): Doc => ({
  fileId,
  vendor: (d.vendor as string | null) ?? null,
  number: d.number == null ? null : String(d.number),
  amount: parseMoney(d.amount),
  type: entryType(d.type),
  refund: d.refund === true,
});

const json = (b: unknown, headers: Record<string, string>, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...headers, "Content-Type": "application/json" } });

// QuickBooks environment resolution — never hardcoded.
// Priority: QB_ENV secret > per-user qb_environment > legacy QUICKBOOKS_ENVIRONMENT > sandbox.
function resolveQbEnv(userValue?: string | null): "sandbox" | "production" {
  const candidate = (
    Deno.env.get("QB_ENV") ||
    userValue ||
    Deno.env.get("QUICKBOOKS_ENVIRONMENT") ||
    "sandbox"
  ).toLowerCase();
  return candidate === "production" ? "production" : "sandbox";
}

function qbBaseUrl(env: "sandbox" | "production"): string {
  return env === "sandbox"
    ? "https://sandbox-quickbooks.api.intuit.com"
    : "https://quickbooks.api.intuit.com";
}


// Warm-instance FX cache: "GBP>USD" -> { rate, ts }
const fxCache = new Map<string, { rate: number; ts: number }>();
const FX_TTL_MS = 60 * 60 * 1000;

/** Null when no rate could be fetched: the platform then applies its own rate. Never a made-up 1.0. */
async function getRate(from: string, to: string): Promise<number | null> {
  const key = `${from}>${to}`;
  const hit = fxCache.get(key);
  if (hit && Date.now() - hit.ts < FX_TTL_MS) return hit.rate;
  try {
    const res = await fetch(`https://api.frankfurter.app/latest?from=${from}&to=${to}`);
    const data = await res.json();
    const rate = Number(data?.rates?.[to]);
    if (!Number.isFinite(rate) || rate <= 0) throw new Error("bad rate");
    fxCache.set(key, { rate, ts: Date.now() });
    return rate;
  } catch (e) {
    console.error("FX lookup failed", key, e);
    return null;
  }
}


Deno.serve(async (req) => {
  const corsHeaders = corsHeadersFor(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const secret = Deno.env.get("N8N_WEBHOOK_SECRET");
    if (!secret || req.headers.get("x-workflow-secret") !== secret) {
      return json({ error: "Unauthorized" }, corsHeaders, 401);
    }

    const body = await req.json().catch(() => ({}));
    const userId: string | undefined = body.userId;
    const action: string = body.action ?? "check";

    const admin = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );

    // 0) list-users: who has something for the nightly export to look at.
    if (action === "list-users") {
      const [queue, released] = await Promise.all([
        admin.from("profiles").select("user_id").eq("review_queue_enabled", true),
        admin.from("accounting_exports").select("user_id").neq("status", "posted").or(RELEASED),
      ]);
      if (queue.error) throw queue.error;
      if (released.error) throw released.error;
      const users = new Set([...(queue.data ?? []), ...(released.data ?? [])].map((r) => r.user_id));
      return json([...users].map((user_id) => ({ user_id })), corsHeaders);
    }

    if (!userId) return json({ error: "userId is required" }, corsHeaders, 400);

    const { data: profile } = await admin
      .from("profiles")
      .select("review_queue_enabled, export_dry_run")
      .eq("user_id", userId)
      .maybeSingle();
    const gateEnabled = Boolean(profile?.review_queue_enabled);
    // Global kill-switch wins; otherwise the per-user flag. Default false.
    const globalDryRun = (Deno.env.get("EXPORT_DRY_RUN") ?? "").toLowerCase() === "true";
    const dryRun = globalDryRun || Boolean((profile as { export_dry_run?: boolean } | null)?.export_dry_run);

    // 1) check: is a single document cleared for export?
    if (action === "check") {
      const driveFileId: string | undefined = body.driveFileId;

      // Current workflows say which platform and which document, and get one decision for both routes.
      if (isPlatform(body.platform)) {
        if (!driveFileId || !body.runId || !body.document) {
          return json({ error: "driveFileId, runId and document are required" }, corsHeaders, 400);
        }
        const refuse = (reason: string) =>
          json({ gateEnabled, approved: false, alreadyExported: false, reason }, corsHeaders);
        const doc = docFrom(body.document, driveFileId);

        const { data: row, error: rowError } = await admin
          .from("ledger_entries")
          .select("id, type, review_status, reviewed_at")
          .eq("user_id", userId)
          .eq("drive_file_id", driveFileId)
          .order("created_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (rowError) throw rowError;
        // With the queue on, only an entry a person approved, read the same way, may go out from a scan.
        // A refund is recorded even then: it is always held, and the nightly export must know what it is.
        if (gateEnabled && !doc.refund && !(row?.review_status === "approved" && row.reviewed_at && row.type === doc.type)) {
          return refuse("review");
        }
        if (row?.review_status === "rejected") return refuse("rejected");

        const others: Doc[] = gateEnabled
          ? []
          : (Array.isArray(body.others) ? body.others : []).map((o: Record<string, unknown>) => docFrom(o, String(o.fileId ?? "")));
        if (gateEnabled && pairKey(doc)) {
          const { data: approved, error: approvedError } = await admin
            .from("ledger_entries")
            .select("vendor, invoice_number, amount, type, drive_file_id")
            .eq("user_id", userId)
            .eq("review_status", "approved")
            .eq("invoice_number", doc.number);
          if (approvedError) throw approvedError;
          for (const a of approved ?? []) others.push(docFrom({ ...a, number: a.invoice_number }, a.drive_file_id ?? ""));
        } else if (pairKey(doc)) {
          const { data: seen, error: seenError } = await admin
            .from("invoices")
            .select("file_id, invoice_vendor, invoice_number, invoice_total, invoice_type")
            .eq("user_id", userId)
            .eq("invoice_number", doc.number);
          if (seenError) throw seenError;
          for (const i of seen ?? []) {
            others.push(docFrom({ vendor: i.invoice_vendor, number: i.invoice_number, amount: i.invoice_total, type: i.invoice_type }, i.file_id ?? ""));
          }
        }
        const { data: c, error: cError } = await admin
          .from("user_credentials")
          .select("default_currency")
          .eq("user_id", userId)
          .maybeSingle();
        if (cError) throw cError;

        const decision = await claimExport(admin, {
          userId,
          platform: body.platform,
          runId: String(body.runId),
          doc,
          currency: statedCurrency(body.document.amount, (c?.default_currency || "GBP").toUpperCase()),
          others,
          ledgerId: row?.id ?? null,
        });
        return json({ gateEnabled, entryId: row?.id ?? null, ...decision }, corsHeaders);
      }

      if (!gateEnabled) return json({ gateEnabled: false, approved: true }, corsHeaders);
      if (!driveFileId) return json({ error: "driveFileId is required" }, corsHeaders, 400);

      const { data } = await admin
        .from("ledger_entries")
        .select("id, review_status, exported_at")
        .eq("user_id", userId)
        .eq("drive_file_id", driveFileId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      return json(
        {
          gateEnabled: true,
          found: Boolean(data),
          status: data?.review_status ?? "pending",
          approved: data?.review_status === "approved",
          alreadyExported: Boolean(data?.exported_at),
          entryId: data?.id ?? null,
        },
        corsHeaders,
      );
    }

    // 2) list: everything approved and not yet exported.
    if (action === "list-approved") {
      if (body.runId && !dryRun) await settleLedger(admin, userId);
      const { data: released, error: releasedError } = await admin
        .from("accounting_exports")
        .select("drive_file_id")
        .eq("user_id", userId)
        .neq("status", "posted")
        .or(RELEASED)
        .limit(200);
      if (releasedError) throw releasedError;
      const releasedIds = [...new Set((released ?? []).map((r) => r.drive_file_id))];
      // Entries filed while the queue was off are "approved" without anyone having looked at them,
      // so only reviewed entries, or ones the user released by answering a question, are sent.
      const cleared = ["reviewed_at.not.is.null", ...(releasedIds.length ? [`drive_file_id.in.(${releasedIds.join(",")})`] : [])].join(",");
      const page = async (from: number) => {
        const { data, error } = await admin
          .from("ledger_entries")
          .select(
            "id, entry_date, month, type, amount, currency, currency_assumed, exchange_rate, vendor, category, document_type, drive_file_id, invoice_number",
          )
          .eq("user_id", userId)
          .eq("review_status", "approved")
          .or(cleared)
          .is("exported_at", null)
          .order("entry_date", { ascending: true })
          .order("id")
          .range(from, from + 499);
        if (error) throw error;
        return (data ?? []) as Record<string, unknown>[];
      };
      // Fallback currency so n8n never receives a null/empty CurrencyRef.
      const { data: creds } = await admin
        .from("user_credentials")
        .select(
          "default_currency, qb_home_currency, qb_environment, qb_realm_id, quickbooks_refresh_token, xero_refresh_token, xero_tenant_id",
        )
        .eq("user_id", userId)
        .maybeSingle();
      const credRow = creds as
        | {
            default_currency?: string | null;
            qb_home_currency?: string | null;
            qb_environment?: string | null;
            qb_realm_id?: string | null;
            quickbooks_refresh_token?: string | null;
            xero_refresh_token?: string | null;
            xero_tenant_id?: string | null;
          }
        | null;
      const defaultCurrency = (credRow?.default_currency || "GBP").toUpperCase();
      const homeCurrency = (credRow?.qb_home_currency || "USD").toUpperCase();

      // Environment resolution: global QB_ENV override wins, then the per-user
      // column, then the legacy QUICKBOOKS_ENVIRONMENT secret. Never hardcoded.
      const qbEnvironment = resolveQbEnv(credRow?.qb_environment);
      const qbApiBaseUrl = qbBaseUrl(qbEnvironment);

      const priced = async (e: Record<string, unknown>, stated?: string) => {
        const currency = (stated || (e.currency as string | null) || defaultCurrency).toUpperCase();
        const exchange_rate = currency === homeCurrency ? null : await getRate(currency, homeCurrency);
        return { ...e, currency, exchange_rate };
      };

      const rows = await page(0);
      let entries: Record<string, unknown>[] = [];
      if (!body.runId || dryRun) {
        entries = await Promise.all(rows.map((e) => priced(e)));
      } else {
        // Entries waiting for an answer stay in this list, so read on past them.
        for (let n = rows.length; n && n % 500 === 0 && n < 5000; ) {
          rows.push(...(await page(n)));
          if (rows.length === n) break;
          n = rows.length;
        }
        const toDoc = (e: Record<string, unknown>) =>
          docFrom({ vendor: e.vendor, number: e.invoice_number, amount: e.amount, type: e.type }, String(e.drive_file_id ?? ""));
        const docs = rows.map(toDoc);
        const platforms = connectedPlatforms(credRow);
        for (let i = 0; i < rows.length && entries.length < NIGHTLY_LIMIT; i++) {
          const e = rows[i];
          if (!e.drive_file_id || !docs[i].type) continue;
          const record: Record<string, { id: string; key: string } | undefined> = {};
          let last: Decision | null = null;
          for (const platform of platforms) {
            const d = await claimExport(admin, {
              userId,
              platform,
              runId: String(body.runId),
              doc: docs[i],
              currency: e.currency_assumed ? null : ((e.currency as string | null) ?? null),
              others: docs.filter((o) => docKey(o) !== docKey(docs[i])),
              ledgerId: String(e.id),
            });
            if (!d.approved || d.alreadyExported || !d.recordId) continue;
            record[platform] = { id: d.recordId, key: d.requestKey };
            last = d;
          }
          if (!last) continue;
          entries.push({
            ...(await priced(e, last.currency)),
            amount: last.amount,
            number: e.invoice_number,
            export_ref: last.ref,
            export_refs: last.refs,
            // Null = nothing to send to that platform tonight.
            xero_record_id: record.xero?.id ?? null,
            xero_request_key: record.xero?.key ?? null,
            quickbooks_record_id: record.quickbooks?.id ?? null,
            quickbooks_request_key: record.quickbooks?.key ?? null,
          });
        }
      }

      return json(
        {
          dryRun,
          gateEnabled,
          qbEnvironment,
          qbApiBaseUrl,
          qbRealmId: credRow?.qb_realm_id ?? null,
          qbRefreshToken: credRow?.quickbooks_refresh_token ?? null,
          defaultCurrency,
          homeCurrency,
          entries,
        },
        corsHeaders,
      );
    }

    // 3) mark-exported: n8n confirms the rows reached Xero / QuickBooks.
    if (action === "mark-exported") {
      // Current workflows report each platform's outcome, good or bad.
      if (Array.isArray(body.results)) {
        if (!body.runId) return json({ error: "runId is required" }, corsHeaders, 400);
        const outcomes: Awaited<ReturnType<typeof recordResult>>[] = [];
        for (const r of body.results) {
          if (r?.recordId) outcomes.push(await recordResult(admin, userId, String(body.runId), r));
        }
        const fileIds = outcomes.flatMap((o) => (o.fileId ? [o.fileId] : []));
        const updated = fileIds.length ? await settleLedger(admin, userId, fileIds) : 0;
        return json({ outcomes: outcomes.map((o) => o.status), updated }, corsHeaders);
      }

      const ids: string[] = Array.isArray(body.entryIds) ? body.entryIds : [];
      const driveFileIds: string[] = Array.isArray(body.driveFileIds) ? body.driveFileIds : [];
      if (ids.length === 0 && driveFileIds.length === 0) {
        return json({ error: "entryIds or driveFileIds is required" }, corsHeaders, 400);
      }
      const stamp = new Date().toISOString();
      let updated = 0;
      if (ids.length > 0) {
        const { data } = await admin
          .from("ledger_entries")
          .update({ exported_at: stamp })
          .eq("user_id", userId)
          .in("id", ids)
          .select("id");
        updated += data?.length ?? 0;
      }
      if (driveFileIds.length > 0) {
        const { data } = await admin
          .from("ledger_entries")
          .update({ exported_at: stamp })
          .eq("user_id", userId)
          .in("drive_file_id", driveFileIds)
          .select("id");
        updated += data?.length ?? 0;
      }
      return json({ updated }, corsHeaders);
    }

    return json({ error: `Unknown action: ${action}` }, corsHeaders, 400);
  } catch (e) {
    console.error("review-gate error", e);
    return json({ error: e instanceof Error ? e.message : "Unknown error" }, corsHeaders, 500);
  }
});

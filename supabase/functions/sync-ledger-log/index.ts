// Sync the user's Google Sheets bookkeeping ledger into a durable
// public.ledger_entries table so historical analytics survive sheet edits.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { corsHeadersFor } from "../_shared/cors.ts";
import { publicMessage, UserError } from "../_shared/errors.ts";
import { settleLedger } from "../_shared/export-record.ts";
import { sheetAmount, sheetRange } from "../_shared/export-rules.ts";

const json = (b: unknown, headers: Record<string, string>, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...headers, "Content-Type": "application/json" } });

async function exchangeRefreshToken(refreshToken: string): Promise<string> {
  const clientId = Deno.env.get("GOOGLE_CLIENT_ID");
  const clientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET");
  if (!clientId || !clientSecret) throw new Error("Google OAuth client credentials not configured");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    console.error("Google token exchange failed:", data.error_description || data.error || res.status);
    throw new UserError("We couldn't open your Google account. Please sign out, then sign in again.");
  }
  return data.access_token as string;
}

// Only identifies rows (see hashInput), so it must keep reading them the way it always has. Amounts use sheetAmount.
function parseNum(v: unknown): number {
  if (v == null) return 0;
  const s = String(v).replace(/[^0-9.-]/g, "");
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}

// Map currency symbols / codes found in raw sheet amount strings to ISO codes.
const SYMBOL_CURRENCY: Array<[RegExp, string]> = [
  [/£|\bGBP\b/i, "GBP"],
  [/€|\bEUR\b/i, "EUR"],
  [/\bUSD\b|\bUS\$|\$/i, "USD"],
  [/\bAUD\b/i, "AUD"],
  [/\bCAD\b/i, "CAD"],
  [/\bZAR\b|\bR\s?\d/i, "ZAR"],
  [/¥|\bJPY\b/i, "JPY"],
];

/** Detect an ISO currency code from a currency-laden string ("£6.66" -> GBP). */
function detectCurrency(v: unknown): string | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  // Explicit ISO code wins over ambiguous symbols.
  const iso = s.match(/\b(GBP|USD|EUR|AUD|CAD|ZAR|JPY|CHF|NZD|SEK|NOK|DKK|INR)\b/i);
  if (iso) return iso[1].toUpperCase();
  for (const [re, code] of SYMBOL_CURRENCY) {
    if (re.test(s)) return code;
  }
  return null;
}

function parseDate(v: unknown): Date | null {
  if (v == null || v === "") return null;
  const s = String(v).trim();
  if (!s) return null;
  const iso = new Date(s);
  if (!isNaN(iso.getTime()) && (/[a-zA-Z]/.test(s) || /^\d{4}-\d{1,2}-\d{1,2}/.test(s))) return iso;
  const m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/);
  if (m) {
    const [, a, b, shortYear] = m;
    const y = shortYear.length === 2 ? `20${shortYear}` : shortYear;
    const na = parseInt(a, 10);
    const nb = parseInt(b, 10);
    const dayFirst = na > 12 || (nb <= 12 && na <= 12);
    const day = dayFirst ? na : nb;
    const mon = dayFirst ? nb : na;
    const d = new Date(Date.UTC(parseInt(y, 10), mon - 1, day));
    if (!isNaN(d.getTime())) return d;
  }
  return isNaN(iso.getTime()) ? null : iso;
}

async function sha256Hex(input: string): Promise<string> {
  const buf = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function extractDriveFileId(v: unknown): string | null {
  if (!v) return null;
  const s = String(v);
  const m = s.match(/\/d\/([a-zA-Z0-9_-]+)/) || s.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return m ? m[1] : null;
}


// document_type now carries the *file type* of the source attachment so the
// n8n backend can branch on it. PDF/JPEG/PNG/HEIC are the processable
// attachment types; "html" marks a captured email body (not QB-exportable).
type DocFileType = "pdf" | "jpeg" | "png" | "heic" | "html";

function fileTypeFromText(v: unknown): DocFileType | null {
  const s = String(v ?? "").toLowerCase();
  if (!s) return null;
  if (s.includes("pdf")) return "pdf";
  if (s.includes("jpeg") || s.includes("jpg")) return "jpeg";
  if (s.includes("png")) return "png";
  if (s.includes("heic") || s.includes("heif")) return "heic";
  if (s.includes("html") || s.includes(".htm")) return "html";
  return null;
}

/** Scans every cell of a sheet row for a filename / mime hint. */
function fileTypeFromRow(row: unknown[]): DocFileType | null {
  for (const cell of row) {
    const hit = fileTypeFromText(cell);
    if (hit) return hit;
  }
  return null;
}

/** Resolves a Drive file's mime type / name when the sheet gives no hint. */
async function fileTypeFromDrive(fileId: string, accessToken: string): Promise<DocFileType | null> {
  try {
    const res = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=name,mimeType&supportsAllDrives=true`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!res.ok) return null;
    const meta = await res.json();
    return fileTypeFromText(meta?.mimeType) ?? fileTypeFromText(meta?.name);
  } catch (_e) {
    return null;
  }
}


/** Every row a query finds, page by page. */
async function readAll(what: string, query: () => any): Promise<any[]> {
  const all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await query().order("id").range(from, from + 999);
    if (error) throw new Error(`${what} read error: ${error.message}`);
    all.push(...(data ?? []));
    if ((data ?? []).length < 1000) return all;
  }
}

/**
 * Currencies the user gave for documents that don't state one, by Drive file: in AgentAssist, or in the list of documents not exported.
 * An answer that was taken back, or "not sure", gives the usual currency.
 */
async function answeredCurrencies(admin: any, userId: string, usual: string): Promise<Map<string, string>> {
  const [exports, answers] = await Promise.all([
    readAll("export answers", () => admin.from("accounting_exports").select("id, drive_file_id, decision_currency").eq("user_id", userId).not("decision_currency", "is", null)),
    readAll("answers", () => admin.from("agent_answers").select("id, document_id, answer, created_at").eq("user_id", userId).eq("question", "currency")),
  ]);
  const found = new Map<string, string>(exports.map((e) => [e.drive_file_id, e.decision_currency]));
  if (!answers.length) return found;
  const latest = new Map<string, any>();
  for (const a of answers) if (!(new Date(latest.get(a.document_id)?.created_at ?? 0) > new Date(a.created_at))) latest.set(a.document_id, a);
  const documents = await readAll("documents", () => admin.from("documents").select("id, drive_file_id").eq("user_id", userId));
  for (const d of documents) {
    const answer = latest.get(d.id)?.answer;
    if (/^[A-Z]{3}$/.test(answer ?? "")) found.set(d.drive_file_id, answer);
    else if (answer && !found.has(d.drive_file_id)) found.set(d.drive_file_id, usual);
  }
  return found;
}

Deno.serve(async (req) => {
  const corsHeaders = corsHeadersFor(req);
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    const authHeader = req.headers.get("Authorization") ?? "";
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userRes } = await userClient.auth.getUser();
    const user = userRes?.user;
    if (!user) return json({ error: "Not authenticated" }, corsHeaders, 401);

    const admin = createClient(supabaseUrl, serviceKey);
    const { data: creds } = await admin
      .from("user_credentials")
      .select("google_refresh_token, user_spreadsheet_id, last_ledger_sync_at, default_currency")
      .eq("user_id", user.id)
      .single();

    if (!creds?.google_refresh_token || !creds?.user_spreadsheet_id) {
      return json({ synced: 0, error: "Google not connected" }, corsHeaders);
    }

    const defaultCurrency =
      ((creds as { default_currency?: string | null }).default_currency || "GBP").toUpperCase();

    // Throttle: skip sync if last one was under 15 min ago, unless body.force
    let force = false;
    try {
      const body = await req.clone().json();
      force = body?.force === true;
    } catch { /* no body */ }
    if (!force && creds.last_ledger_sync_at) {
      const age = Date.now() - new Date(creds.last_ledger_sync_at).getTime();
      if (age < 15 * 60 * 1000) {
        return json({ synced: 0, skipped: true, reason: "throttled" }, corsHeaders);
      }
    }

    const accessToken = await exchangeRefreshToken(creds.google_refresh_token);
    const spreadsheetId = creds.user_spreadsheet_id;

    // Fetch first sheet title
    const metaRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties.title`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!metaRes.ok) throw new Error(`Sheets metadata error: ${await metaRes.text()}`);
    const meta = await metaRes.json();
    const title = meta.sheets?.[0]?.properties?.title ?? "Sheet1";

    const valRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${sheetRange(title, "A1:Z10000")}`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!valRes.ok) throw new Error(`Sheets values error: ${await valRes.text()}`);
    const vals = await valRes.json();
    const rows: string[][] = vals.values ?? [];

    // Locate header row
    let headerIdx = -1;
    const colIdx: Record<string, number> = {};
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      const r = rows[i].map((c) => (c || "").toString().trim().toLowerCase());
      const t = r.findIndex((c) => c === "type");
      const a = r.findIndex((c) => c === "amount" || c.startsWith("amount"));
      if (t >= 0 && a >= 0) {
        headerIdx = i;
        colIdx.type = t;
        colIdx.amount = a;
        colIdx.date = r.findIndex((c) => c === "date" || c.includes("date"));
        colIdx.vendor = r.findIndex((c) => c === "vendor" || c.includes("vendor") || c === "merchant" || c === "supplier");
        colIdx.link = r.findIndex((c) => c.includes("link") || c.includes("url") || c === "file");
        colIdx.number = r.findIndex((c) => c.includes("number"));
        colIdx.docType = r.findIndex((c) => c.includes("document") || c === "kind");
        break;
      }
    }
    if (headerIdx < 0) {
      await admin.from("user_credentials").update({ last_ledger_sync_at: new Date().toISOString() }).eq("user_id", user.id);
      return json({ synced: 0, reason: "no_header" }, corsHeaders);
    }

    // Review queue gate: when enabled, brand-new rows land as "pending".
    const { data: profileRow, error: profileError } = await admin
      .from("profiles")
      .select("review_queue_enabled")
      .eq("user_id", user.id)
      .maybeSingle();
    // Guessing "off" here would approve documents nobody has looked at.
    if (profileError) throw new Error(`profile error: ${profileError.message}`);
    const gateEnabled = Boolean(profileRow?.review_queue_enabled);

    // Every known row, page by page: one that is missed would be treated as new and lose the user's decision.
    const existing = new Map<string, { type: string; original_type: string | null }>();
    for (let from = 0; ; from += 1000) {
      const { data: page, error } = await admin
        .from("ledger_entries")
        .select("sheet_row_hash, type, original_type")
        .eq("user_id", user.id)
        .order("id")
        .range(from, from + 999);
      if (error) throw new Error(`ledger read error: ${error.message}`);
      for (const e of page ?? []) existing.set(e.sheet_row_hash, e);
      if ((page ?? []).length < 1000) break;
    }

    const answered = await answeredCurrencies(admin, user.id, defaultCurrency);
    const seenHashes = new Set<string>();
    const upserts: Array<Record<string, unknown>> = [];

    for (let i = headerIdx + 1; i < rows.length; i++) {
      const r = rows[i];
      if (!r || r.length === 0) continue;

      const typeRaw = (r[colIdx.type] ?? "").toString().toLowerCase();
      const amountRaw = r[colIdx.amount];
      const amt = parseNum(amountRaw);
      const statedCurrency = detectCurrency(amountRaw);
      const vendor = colIdx.vendor >= 0 ? String(r[colIdx.vendor] ?? "").trim() : "";
      const link = colIdx.link >= 0 ? r[colIdx.link] : null;
      const fileId = extractDriveFileId(link);
      // Currency comes from the raw amount string, then from the user's own answer; fall back to the user default.
      const currency = statedCurrency ?? answered.get(fileId ?? "") ?? defaultCurrency;

      const isUncategorized = r.some((c) => (c ?? "").toString().trim().toLowerCase() === "uncategorized");
      let type: "income" | "expense" | "uncategorized" = "uncategorized";
      if (!isUncategorized) {
        if (typeRaw.includes("income") || typeRaw.includes("↗")) type = "income";
        else if (typeRaw.includes("expense") || typeRaw.includes("↘")) type = "expense";
        else continue; // unrecognized row, skip
      }

      if (type !== "uncategorized" && amt === 0) continue;

      // Ghost guard: never mirror failed-extraction junk (A0 defaults) into the ledger
      if (vendor.toLowerCase() === "unknown vendor" && amt === 0) continue;

      const d = colIdx.date >= 0 ? parseDate(r[colIdx.date]) : null;
      const entryDate = d ? d.toISOString().slice(0, 10) : null;
      const month = d
        ? `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
        : "unknown";

      const hashInput = [
        entryDate ?? "",
        type,
        amt.toFixed(2),
        vendor.toLowerCase(),
        "", // legacy category slot: kept empty so existing row hashes stay stable
        String(r[colIdx.link] ?? ""),
      ].join("|");
      const hash = await sha256Hex(hashInput);
      if (seenHashes.has(hash)) continue;
      seenHashes.add(hash);

      upserts.push({
        user_id: user.id,
        entry_date: entryDate,
        month,
        type,
        amount: sheetAmount(amountRaw),
        vendor: vendor || null,
        currency,
        // The sheet doesn't say, whatever the user answered: the export has its own record of that answer.
        currency_assumed: statedCurrency === null,
        invoice_number: colIdx.number >= 0 ? String(r[colIdx.number] ?? "").trim() || null : null,
        document_type: fileTypeFromRow(r),
        drive_file_id: fileId,
        source: "sheet_sync",
        sheet_row_hash: hash,
        verified_present: true,
        last_seen_at: new Date().toISOString(),
      });
    }

    // Any row whose sheet cells gave no filename hint gets resolved against
    // Drive metadata (mimeType / name), in small concurrent batches.
    const needsLookup = upserts.filter((u) => !u.document_type && u.drive_file_id);
    for (let i = 0; i < needsLookup.length; i += 8) {
      const batch = needsLookup.slice(i, i + 8);
      await Promise.all(
        batch.map(async (u) => {
          u.document_type = await fileTypeFromDrive(u.drive_file_id as string, accessToken);
        }),
      );
    }


    // Upsert in batches. New rows carry a review_status; existing rows omit it
    // so a user's approve/reject decision is never overwritten by a re-sync.
    const freshRows = upserts
      .filter((u) => !existing.has(u.sheet_row_hash as string))
      .map((u) => ({ ...u, review_status: gateEnabled ? "pending" : "approved" }));
    const knownRows = upserts.flatMap((u) => {
      const known = existing.get(u.sheet_row_hash as string);
      // A type the user corrected in Review stays corrected.
      return known ? [known.original_type ? { ...u, type: known.type } : u] : [];
    });

    let synced = 0;
    for (const set of [freshRows, knownRows]) {
      for (let i = 0; i < set.length; i += 500) {
        const chunk = set.slice(i, i + 500);
        const { error } = await admin
          .from("ledger_entries")
          .upsert(chunk, { onConflict: "user_id,sheet_row_hash" });
        if (error) throw new Error(`upsert error: ${error.message}`);
        synced += chunk.length;
      }
    }

    // Entries that have left the sheet stay in the log, so an answer has to reach them too.
    const byCurrency = new Map<string, string[]>();
    for (const [file, code] of answered) byCurrency.set(code, [...(byCurrency.get(code) ?? []), file]);
    for (const [code, files] of byCurrency) {
      for (let i = 0; i < files.length; i += 100) {
        const { error } = await admin
          .from("ledger_entries")
          .update({ currency: code })
          .eq("user_id", user.id)
          .eq("currency_assumed", true)
          .in("drive_file_id", files.slice(i, i + 100));
        if (error) throw new Error(`answered currency error: ${error.message}`);
      }
    }

    // Documents a scan already sent to Xero / QuickBooks must not look unsent here.
    await settleLedger(admin, user.id).catch((e) => console.error("settleLedger failed", e));

    // Mark rows not seen this run as no longer present in sheet (they're kept
    // in the log — the point of the permanent log — but flagged).
    if (seenHashes.size > 0) {
      const missing = [...existing.keys()].filter((h) => !seenHashes.has(h));
      // In small groups: a long list doesn't fit in one request.
      for (let i = 0; i < missing.length; i += 100) {
        const { error } = await admin
          .from("ledger_entries")
          .update({ verified_present: false })
          .eq("user_id", user.id)
          .in("sheet_row_hash", missing.slice(i, i + 100));
        if (error) throw new Error(`missing rows error: ${error.message}`);
      }
    }

    await admin
      .from("user_credentials")
      .update({ last_ledger_sync_at: new Date().toISOString() })
      .eq("user_id", user.id);

    return json({ synced, seen: seenHashes.size }, corsHeaders);
  } catch (e) {
    console.error("sync-ledger-log error", e);
    return json({ error: publicMessage(e) }, corsHeaders, 500);
  }
});

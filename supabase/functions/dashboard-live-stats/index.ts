// Live dashboard stats: counts Drive files in BookScanIQ folder (recursively) and
// sums current-month Income/Expense rows from the user's Bookkeeping spreadsheet.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";

import { corsHeadersFor } from "../_shared/cors.ts";
import { statedCurrency } from "../_shared/currencies.ts";
import { answeredCurrencies, extractDriveFileId } from "../_shared/entry-currency.ts";
import { publicMessage, UserError } from "../_shared/errors.ts";
import { chosenCurrency, ratesTo } from "../_shared/exchange.ts";
import { sheetAmount, sheetRange } from "../_shared/export-rules.ts";

// Per-request CORS headers; assigned at the top of each request handler.
let corsHeaders: Record<string, string> = {};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...corsHeaders, "Content-Type": "application/json" } });

// Count any real financial-document file routed into the BookScanIQ directory.
// Covers PDFs plus all common receipt/invoice image formats. Folders and Google
// Workspace docs (Docs/Sheets/Slides) are excluded — only actual uploaded files.
const COUNTED_MIMES = new Set([
  "application/pdf",
  "text/html",
  "application/xhtml+xml",
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/heic",
  "image/heif",
  "image/tiff",
  "image/bmp",
  "image/gif",
]);
const FOLDER_MIME = "application/vnd.google-apps.folder";

async function exchangeRefreshToken(refreshToken: string): Promise<string> {
  const clientId = Deno.env.get("GOOGLE_CLIENT_ID");
  const clientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET");
  if (!clientId || !clientSecret) throw new Error("Google OAuth client credentials not configured");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId, client_secret: clientSecret,
      refresh_token: refreshToken, grant_type: "refresh_token",
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) {
    console.error("Google token exchange failed:", data.error_description || data.error || res.status);
    throw new UserError("We couldn't open your Google account. Please sign out, then sign in again.");
  }
  return data.access_token as string;
}

async function countDriveFiles(accessToken: string, rootFolderId: string): Promise<number> {
  let count = 0;
  const queue: string[] = [rootFolderId];
  const headers = { Authorization: `Bearer ${accessToken}` };

  while (queue.length) {
    const folderId = queue.shift()!;
    let pageToken: string | undefined;
    do {
      const url = new URL("https://www.googleapis.com/drive/v3/files");
      url.searchParams.set("q", `'${folderId}' in parents and trashed = false`);
      url.searchParams.set("fields", "nextPageToken,files(id,mimeType)");
      url.searchParams.set("pageSize", "1000");
      url.searchParams.set("supportsAllDrives", "true");
      url.searchParams.set("includeItemsFromAllDrives", "true");
      if (pageToken) url.searchParams.set("pageToken", pageToken);

      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error(`Drive list error: ${await res.text()}`);
      const data = await res.json();
      for (const f of data.files ?? []) {
        if (f.mimeType === FOLDER_MIME) queue.push(f.id);
        else if (COUNTED_MIMES.has(f.mimeType)) count++;
      }
      pageToken = data.nextPageToken;
    } while (pageToken);
  }
  return count;
}

function parseDate(v: unknown): Date | null {
  if (v == null || v === "") return null;
  const s = String(v).trim();
  if (!s) return null;

  // ISO / RFC / long-form ("Jul 3, 2026", "3 Jul 2026", etc.)
  const iso = new Date(s);
  if (!isNaN(iso.getTime()) && /[a-zA-Z]/.test(s) || /^\d{4}-\d{1,2}-\d{1,2}/.test(s)) {
    if (!isNaN(iso.getTime())) return iso;
  }

  // Numeric DD/MM/YYYY, MM/DD/YYYY, DD-MM-YYYY, etc.
  const m = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/);
  if (m) {
    const [, a, b, shortYear] = m;
    const y = shortYear.length === 2 ? `20${shortYear}` : shortYear;
    const na = parseInt(a, 10);
    const nb = parseInt(b, 10);
    // Disambiguate: >12 means it must be the day.
    const dayFirst = na > 12 || (nb <= 12 && na <= 12); // prefer DD/MM when ambiguous
    const day = dayFirst ? na : nb;
    const mon = dayFirst ? nb : na;
    const d = new Date(Date.UTC(parseInt(y, 10), mon - 1, day));
    if (!isNaN(d.getTime()) && d.getUTCMonth() === mon - 1) return d;
  }

  // Last-ditch: let Date parse whatever it can
  if (!isNaN(iso.getTime())) return iso;
  return null;
}

interface SheetEntry { type: "income" | "expense"; amount: number; currency: string; date: string; fileId: string | null }

/** This month's income and expense rows, each with its currency. The app adds them up per currency. */
async function fetchSheetEntries(accessToken: string, spreadsheetId: string, answered: Map<string, string>, usual: string): Promise<SheetEntry[]> {
  // Get first sheet's title
  const metaRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties.title`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!metaRes.ok) throw new Error(`Sheets metadata error: ${await metaRes.text()}`);
  const meta = await metaRes.json();
  const title = meta.sheets?.[0]?.properties?.title ?? "Sheet1";

  const range = sheetRange(title, "A1:Z10000");
  const valRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${range}`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!valRes.ok) throw new Error(`Sheets values error: ${await valRes.text()}`);
  const vals = await valRes.json();
  const rows: string[][] = vals.values ?? [];
  if (!rows.length) return [];

  // Find header row — first row with both "type" and "amount"
  let headerIdx = -1;
  let typeCol = -1, amountCol = -1, dateCol = -1, linkCol = -1;
  for (let i = 0; i < Math.min(rows.length, 10); i++) {
    const r = rows[i].map((c) => (c || "").toString().trim().toLowerCase());
    const t = r.findIndex((c) => c === "type");
    const a = r.findIndex((c) => c === "amount" || c.startsWith("amount"));
    if (t >= 0 && a >= 0) {
      headerIdx = i; typeCol = t; amountCol = a;
      dateCol = r.findIndex((c) => c === "date" || c.includes("date"));
      linkCol = r.findIndex((c) => c.includes("link") || c.includes("url") || c === "file");
      break;
    }
  }
  if (headerIdx < 0) return [];
  // Current-month totals require a real date column — otherwise we'd sum the
  // full ledger history and mislabel it as "this month".
  if (dateCol < 0) return [];

  const now = new Date();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();

  const entries: SheetEntry[] = [];
  for (let i = headerIdx + 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || !r.length) continue;

    // Skip "Uncategorized" rows entirely — their data is unreliable (no valid
    // date or low-DPI source) and must not pollute Income/Expense/Net totals.
    // The document itself is still counted in Total Documents via Drive.
    if (r.some((c) => (c ?? "").toString().trim().toLowerCase() === "uncategorized")) continue;

    const typeRaw = (r[typeCol] || "").toString().toLowerCase();
    const amt = sheetAmount(r[amountCol]);
    if (!amt) continue;

    const isIncome = typeRaw.includes("income") || typeRaw.includes("↗");
    const isExpense = typeRaw.includes("expense") || typeRaw.includes("↘");
    if (!isIncome && !isExpense) continue;

    const d = parseDate(r[dateCol]);
    if (!d) continue;
    if (d.getUTCFullYear() !== y || d.getUTCMonth() !== m) continue;

    const fileId = extractDriveFileId(r[linkCol]);
    const currency = statedCurrency(r[amountCol], usual) ?? answered.get(fileId ?? "") ?? usual;
    entries.push({ type: isIncome ? "income" : "expense", amount: amt, currency, date: d.toISOString().slice(0, 10), fileId });
  }
  return entries;
}

/** The same entries in the chosen currency. Uses the rate Analytics stored for a document, so both always agree. */
async function convert(admin: any, userId: string, entries: SheetEntry[], to: string): Promise<SheetEntry[]> {
  const foreign = entries.filter((e) => e.currency !== to);
  if (!foreign.length) return entries;
  const { data, error } = await admin.from("ledger_entries").select("entry_date, display_from, display_rate")
    .eq("user_id", userId).eq("display_to", to).gte("entry_date", foreign.reduce((min, e) => (e.date < min ? e.date : min), foreign[0].date)).limit(1000);
  if (error) throw new Error(`stored rates error: ${error.message}`);
  const stored = new Map<string, number>((data ?? []).map((r: any) => [`${r.entry_date}|${r.display_from}`, Number(r.display_rate)]));
  const known = (e: SheetEntry) => stored.get(`${e.date}|${e.currency}`);
  const fresh = await ratesTo(to, foreign.filter((e) => !known(e)));
  return entries.map((e) => {
    const rate = e.currency === to ? null : known(e) ?? fresh(e.date, e.currency)?.rate;
    return rate ? { ...e, amount: Math.round(e.amount * rate * 100) / 100, currency: to } : e;
  });
}

Deno.serve(async (req) => {
  
  corsHeaders = corsHeadersFor(req);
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
    if (!user) return json({ error: "Not authenticated" }, 401);

    const admin = createClient(supabaseUrl, serviceKey);
    const { data: creds } = await admin
      .from("user_credentials")
      .select("google_refresh_token, root_folder_id, user_spreadsheet_id, default_currency")
      .eq("user_id", user.id)
      .single();

    if (!creds?.google_refresh_token) {
      return json({ totalDocuments: 0, income: 0, expense: 0, error: "Google not connected" });
    }

    const usual = String(creds.default_currency || "GBP").toUpperCase();
    const [accessToken, answered, to] = await Promise.all([
      exchangeRefreshToken(creds.google_refresh_token),
      // Without the answers, the totals are still worth showing.
      answeredCurrencies(admin, user.id, usual).catch((e) => { console.error("currency answers error", e); return new Map<string, string>(); }),
      chosenCurrency(admin, user.id).catch((e) => { console.error("chosen currency error", e); return null; }),
    ]);

    // Null means Google didn't answer. That must never be shown as 0.
    const [counted, read] = await Promise.all([
      creds.root_folder_id ? countDriveFiles(accessToken, creds.root_folder_id).catch((e) => {
        console.error("drive count error", e); return null;
      }) : Promise.resolve(0),
      creds.user_spreadsheet_id ? fetchSheetEntries(accessToken, creds.user_spreadsheet_id, answered, usual).catch((e) => {
        console.error("sheet totals error", e); return null;
      }) : Promise.resolve([] as SheetEntry[]),
    ]);
    const found = read ?? [];

    const all = to ? await convert(admin, user.id, found, to).catch((e) => { console.error("conversion error", e); return found; }) : found;
    const entries = all.map(({ type, amount, currency }) => ({ type, amount, currency }));

    // Pages opened before "entries" existed still read these, which add every currency together.
    const sum = (type: string) => entries.reduce((n, e) => (e.type === type ? n + e.amount : n), 0);
    const income = sum("income"), expense = sum("expense");

    return json({
      // The app reads the two "Failed" fields. Pages opened before they existed fall back to their own records without "entries".
      totalDocuments: counted ?? 0,
      documentsFailed: counted === null,
      totalsFailed: read === null,
      entries: read === null ? null : entries,
      usualCurrency: to ?? usual,
      income,
      expense,
      net: income - expense,
      currency: entries[0]?.currency ?? null,
    });
  } catch (e) {
    console.error("dashboard-live-stats error", e);
    return json({ error: publicMessage(e) }, 500);
  }
});

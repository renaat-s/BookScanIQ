// Lists recent QuickBooks invoices for the authenticated user.
// Gate 1 (Q45 path a): this function is READ-ONLY for tokens - n8n is the sole
// renewer. A fresh access token is obtained from the n8n renew-accounting-token
// webhook (which also persists any rotation), then queries the QBO Query API.
import { createClient } from "npm:@supabase/supabase-js@2";

import { corsHeadersFor } from "../_shared/cors.ts";
import { publicMessage } from "../_shared/errors.ts";

// Per-request CORS headers; assigned at the top of each request handler.
let corsHeaders: Record<string, string> = {};
const json = (payload: unknown, status = 200) =>
  new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req: Request) => {
  
  corsHeaders = corsHeadersFor(req);
if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing Authorization" }, 401);

    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
    const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const QB_ENV = (Deno.env.get("QUICKBOOKS_ENVIRONMENT") ?? "production").toLowerCase();

    const apiBase =
      QB_ENV === "sandbox"
        ? "https://sandbox-quickbooks.api.intuit.com"
        : "https://quickbooks.api.intuit.com";

    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData.user) return json({ error: "Invalid session" }, 401);
    const userId = userData.user.id;

    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { data: creds } = await admin
      .from("user_credentials")
      .select("quickbooks_refresh_token, qb_realm_id")
      .eq("user_id", userId)
      .single();

    if (!creds?.quickbooks_refresh_token || !creds?.qb_realm_id) {
      return json({ connected: false, transactions: [] });
    }

    // Gate 1 (Q45 path a): n8n is the SOLE renewer of accounting tokens.
    // Ask the n8n renew-accounting-token chain to refresh + persist, then reuse
    // the returned access token. Fail-open with the exact previous shape on any
    // error (never falls through to the 500 handler for refresh problems).
    const renewUrl = (Deno.env.get("N8N_BACKFILL_WEBHOOK_URL") ?? "")
      .replace(/\/start-backfill\/?$/, "/renew-accounting-token");
    const renewSecret = Deno.env.get("N8N_WEBHOOK_SECRET");
    if (!renewUrl || !renewSecret) {
      console.error("quickbooks-list-transactions: renew webhook URL/secret not configured");
      return json({ connected: false, error: "Token refresh failed", transactions: [] }, 200);
    }

    let accessToken: string | null = null;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30_000);
      const renewRes = await fetch(renewUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-workflow-secret": renewSecret,
        },
        body: JSON.stringify({ userId, provider: "quickbooks" }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      const renewJson = await renewRes.json().catch(() => null);
      if (!renewRes.ok || !renewJson?.qb_access_token) {
        console.error("QB renew webhook failed:", renewRes.status, renewJson);
        return json({ connected: false, error: "Token refresh failed", transactions: [] }, 200);
      }
      accessToken = renewJson.qb_access_token as string;
    } catch (err) {
      console.error("QB renew webhook error:", err);
      return json({ connected: false, error: "Token refresh failed", transactions: [] }, 200);
    }
    if (!accessToken) {
      return json({ connected: false, error: "Token refresh failed", transactions: [] }, 200);
    }

    const query = encodeURIComponent(
      "SELECT Id, DocNumber, TxnDate, DueDate, TotalAmt, Balance, CustomerRef, CurrencyRef FROM Invoice ORDERBY TxnDate DESC MAXRESULTS 50"
    );
    const url = `${apiBase}/v3/company/${creds.qb_realm_id}/query?query=${query}&minorversion=70`;
    const invRes = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
    });
    const invJson = await invRes.json();
    if (!invRes.ok) {
      console.error("QB invoices fetch failed:", invJson);
      return json({ connected: true, error: "Fetch failed", transactions: [] }, 200);
    }

    const rows = invJson?.QueryResponse?.Invoice ?? [];
    const transactions = rows.map((inv: any) => ({
      id: inv.Id,
      number: inv.DocNumber,
      contact: inv.CustomerRef?.name ?? null,
      date: inv.TxnDate,
      due_date: inv.DueDate,
      total: inv.TotalAmt,
      balance: inv.Balance,
      currency: inv.CurrencyRef?.value ?? null,
      status: (inv.Balance ?? 0) === 0 ? "Paid" : "Open",
      type: "Income",
    }));

    return json({ connected: true, transactions });
  } catch (err) {
    console.error("quickbooks-list-transactions error:", err);
    return json({ error: publicMessage(err), transactions: [] }, 500);
  }
});

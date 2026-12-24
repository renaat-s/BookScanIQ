// Lists recent Xero invoices for the authenticated user.
// Gate 1 (Q45 path a): this function is READ-ONLY for tokens - n8n is the sole
// renewer. A fresh access token is obtained from the n8n renew-accounting-token
// webhook (which also persists any rotation), then queries /api.xro/2.0/Invoices.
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

    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData.user) return json({ error: "Invalid session" }, 401);
    const userId = userData.user.id;

    const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { data: creds } = await admin
      .from("user_credentials")
      .select("xero_refresh_token, xero_tenant_id")
      .eq("user_id", userId)
      .single();

    if (!creds?.xero_refresh_token || !creds?.xero_tenant_id) {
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
      console.error("xero-list-transactions: renew webhook URL/secret not configured");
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
        body: JSON.stringify({ userId, provider: "xero" }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      const renewJson = await renewRes.json().catch(() => null);
      if (!renewRes.ok || !renewJson?.xero_access_token) {
        console.error("Xero renew webhook failed:", renewRes.status, renewJson);
        return json({ connected: false, error: "Token refresh failed", transactions: [] }, 200);
      }
      accessToken = renewJson.xero_access_token as string;
    } catch (err) {
      console.error("Xero renew webhook error:", err);
      return json({ connected: false, error: "Token refresh failed", transactions: [] }, 200);
    }
    if (!accessToken) {
      return json({ connected: false, error: "Token refresh failed", transactions: [] }, 200);
    }

    // Fetch most recent invoices (page 1, sorted by date desc)
    const url = "https://api.xero.com/api.xro/2.0/Invoices?order=Date%20DESC&page=1";
    const invRes = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Xero-Tenant-Id": creds.xero_tenant_id,
        Accept: "application/json",
      },
    });
    const invJson = await invRes.json();
    if (!invRes.ok) {
      console.error("Xero invoices fetch failed:", invJson);
      return json({ connected: true, error: "Fetch failed", transactions: [] }, 200);
    }

    const transactions = (invJson.Invoices || []).slice(0, 50).map((inv: any) => ({
      id: inv.InvoiceID,
      number: inv.InvoiceNumber,
      contact: inv.Contact?.Name ?? null,
      date: inv.DateString ?? inv.Date,
      due_date: inv.DueDateString ?? inv.DueDate,
      status: inv.Status,
      type: inv.Type, // ACCREC = income, ACCPAY = expense
      total: inv.Total,
      amount_due: inv.AmountDue,
      currency: inv.CurrencyCode,
    }));

    return json({ connected: true, transactions });
  } catch (err) {
    console.error("xero-list-transactions error:", err);
    return json({ error: publicMessage(err), transactions: [] }, 500);
  }
});

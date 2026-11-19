// QuickBooks Chart of Accounts loader.
// Uses the user's stored quickbooks_refresh_token + qb_realm_id to:
//   1. Ask the n8n renew-accounting-token chain for a fresh access_token.
//   2. Query the user's Chart of Accounts.
//   3. Return [{ id, name, accountType, classification }] for the UI.
//
// Gate 1 (Q45 path a): READ-ONLY for tokens - n8n is the sole renewer of
// Xero/QuickBooks tokens; this function never writes user_credentials.
import { createClient } from "npm:@supabase/supabase-js@2";

import { corsHeadersFor } from "../_shared/cors.ts";
interface QbAccount {
  Id: string;
  Name: string;
  AccountType?: string;
  AccountSubType?: string;
  Classification?: string;
  Active?: boolean;
}

Deno.serve(async (req: Request) => {
  const corsHeaders = corsHeadersFor(req);
  const json = (payload: unknown, status = 200) =>
    new Response(JSON.stringify(payload), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Missing Authorization header" }, 401);


    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
    const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const QB_ENV = (Deno.env.get("QUICKBOOKS_ENVIRONMENT") ?? "production")
      .toLowerCase();

    // Identify caller
    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData.user) {
      return json({ error: "Invalid user session" }, 401);
    }
    const userId = userData.user.id;

    // Load credentials
    const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    const { data: creds, error: credsErr } = await adminClient
      .from("user_credentials")
      .select("quickbooks_refresh_token, qb_realm_id")
      .eq("user_id", userId)
      .maybeSingle();

    if (credsErr) {
      console.error("Load credentials failed:", credsErr);
      return json({ error: "Failed to load credentials" }, 500);
    }
    if (!creds?.quickbooks_refresh_token || !creds.qb_realm_id) {
      return json({ error: "QuickBooks is not connected" }, 409);
    }

    // 1) Obtain a fresh access token via n8n (Gate 1 / Q45 path a: n8n is the
    // SOLE renewer; this function never refreshes or persists tokens itself).
    // Failure keeps the original 400 { error, detail } shape.
    const renewUrl = (Deno.env.get("N8N_BACKFILL_WEBHOOK_URL") ?? "")
      .replace(/\/start-backfill\/?$/, "/renew-accounting-token");
    const renewSecret = Deno.env.get("N8N_WEBHOOK_SECRET");
    if (!renewUrl || !renewSecret) {
      console.error("quickbooks-list-accounts: renew webhook URL/secret not configured");
      return json(
        {
          error: "Failed to refresh QuickBooks access token",
          detail: { reason: "renew webhook not configured" },
        },
        400,
      );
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
        return json(
          { error: "Failed to refresh QuickBooks access token", detail: renewJson },
          400,
        );
      }
      accessToken = renewJson.qb_access_token as string;
    } catch (err) {
      console.error("QB renew webhook error:", err);
      return json(
        {
          error: "Failed to refresh QuickBooks access token",
          detail: { message: (err as Error).message },
        },
        400,
      );
    }
    if (!accessToken) {
      return json(
        {
          error: "Failed to refresh QuickBooks access token",
          detail: { reason: "no access token returned" },
        },
        400,
      );
    }

    // 2) Query Chart of Accounts
    const apiBase = QB_ENV === "sandbox"
      ? "https://sandbox-quickbooks.api.intuit.com"
      : "https://quickbooks.api.intuit.com";

    const query = "select * from Account maxresults 1000";
    const url = `${apiBase}/v3/company/${
      encodeURIComponent(creds.qb_realm_id)
    }/query?query=${encodeURIComponent(query)}&minorversion=65`;

    const apiRes = await fetch(url, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
    });
    const apiJson = await apiRes.json();
    if (!apiRes.ok) {
      console.error("QB accounts query failed:", apiJson);
      return json(
        { error: "Failed to load Chart of Accounts", detail: apiJson },
        apiRes.status,
      );
    }

    const raw: QbAccount[] = apiJson?.QueryResponse?.Account ?? [];
    const accounts = raw
      .filter((a) => a.Active !== false)
      .map((a) => ({
        id: a.Id,
        name: a.Name,
        accountType: a.AccountType ?? "",
        accountSubType: a.AccountSubType ?? "",
        classification: a.Classification ?? "",
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    return json({ accounts });
  } catch (err) {
    console.error("quickbooks-list-accounts error:", err);
    return json({ error: (err as Error).message }, 500);
  }
});

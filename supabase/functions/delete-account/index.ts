import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeadersFor } from "../_shared/cors.ts";

const ENDED = ["canceled", "incomplete_expired"];

/** Stops every subscription on this email. Throws if Stripe can't confirm it, so nobody is billed for a deleted account. */
async function cancelSubscriptions(email: string | undefined) {
  if (!email) return;
  const key = Deno.env.get("STRIPE_SECRET_KEY");
  if (!key) throw new Error("STRIPE_SECRET_KEY is not set");
  const stripe = new Stripe(key, { apiVersion: "2025-08-27.basil" });
  for await (const customer of stripe.customers.list({ email, limit: 100 })) {
    for await (const sub of stripe.subscriptions.list({ customer: customer.id, status: "all", limit: 100 })) {
      if (!ENDED.includes(sub.status)) await stripe.subscriptions.cancel(sub.id);
    }
  }
}

type Connections = {
  google_refresh_token: string | null;
  xero_refresh_token: string | null;
  quickbooks_refresh_token: string | null;
};

/** Tells Google, Xero and QuickBooks to end the access they gave. Best effort: our copy is deleted either way. */
async function revokeConnections(c: Connections | null) {
  const basic = (id: string, secret: string) => "Basic " + btoa(`${Deno.env.get(id)}:${Deno.env.get(secret)}`);
  const calls: [string, string, RequestInit][] = [];
  if (c?.google_refresh_token) {
    calls.push(["Google", "https://oauth2.googleapis.com/revoke", {
      body: new URLSearchParams({ token: c.google_refresh_token }),
    }]);
  }
  if (c?.xero_refresh_token) {
    calls.push(["Xero", "https://identity.xero.com/connect/revocation", {
      headers: { Authorization: basic("XERO_CLIENT_ID", "XERO_CLIENT_SECRET") },
      body: new URLSearchParams({ token: c.xero_refresh_token }),
    }]);
  }
  if (c?.quickbooks_refresh_token) {
    calls.push(["QuickBooks", "https://developer.api.intuit.com/v2/oauth2/tokens/revoke", {
      headers: {
        Authorization: basic("QUICKBOOKS_CLIENT_ID", "QUICKBOOKS_CLIENT_SECRET"),
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ token: c.quickbooks_refresh_token }),
    }]);
  }
  await Promise.all(calls.map(async ([name, url, init]) => {
    try {
      const res = await fetch(url, { method: "POST", signal: AbortSignal.timeout(10_000), ...init });
      if (!res.ok) console.error(`${name} revoke answered ${res.status}`);
    } catch (e) {
      console.error(`${name} revoke failed`, e);
    }
  }));
}

Deno.serve(async (req) => {
  const headers = { ...corsHeadersFor(req), "Content-Type": "application/json" };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return new Response(null, { headers });

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Not authenticated" }, 401);
    const url = Deno.env.get("SUPABASE_URL")!;
    const userClient = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) return json({ error: "Invalid session" }, 401);

    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    // Billing first: if this can't be confirmed, nothing is deleted and the user can try again.
    try {
      await cancelSubscriptions(user.email);
    } catch (e) {
      console.error("Subscription cancel failed, account kept:", e);
      return json({ error: "We couldn't cancel your subscription, so nothing was deleted. Please try again or contact support." }, 502);
    }

    const { data: connections } = await admin
      .from("user_credentials")
      .select("google_refresh_token, xero_refresh_token, quickbooks_refresh_token")
      .eq("user_id", user.id)
      .maybeSingle();
    await revokeConnections(connections);

    // Every public table with a user_id column must be listed here: ledger_entries and scan_jobs have no
    // ON DELETE CASCADE to auth.users (ledger_entries orphaned 59 rows in Q17). Children first.
    const failed: string[] = [];
    for (const table of [
      "agent_answers", "agent_decisions", "documents", "agent_settings", "missing_receipts", "accounting_exports", "document_uploads", "ledger_entries", "invoices", "audit_events", "scan_schedules", "scan_jobs",
      "alert_dismissals", "feedback", "vendor_logos", "assistant_usage", "user_credentials", "profiles",
    ]) {
      const { error } = await admin.from(table).delete().eq("user_id", user.id);
      if (error) {
        console.error(`Failed to delete ${table} rows:`, error.message);
        failed.push(table);
      }
    }
    // Rows left in these two would outlive the account, because nothing else removes them.
    if (failed.includes("ledger_entries") || failed.includes("scan_jobs")) {
      return json({ error: "Some of your data couldn't be deleted. Please try again or contact support." }, 500);
    }

    const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
    if (deleteError) {
      console.error("Failed to delete user:", deleteError.message);
      return json({ error: "Failed to delete account" }, 500);
    }
    return json({ success: true });
  } catch (err) {
    console.error("Delete account error:", err);
    return json({ error: "Internal server error" }, 500);
  }
});

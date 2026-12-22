// Public support form: emails the message to the support inbox via Resend.
// Reports success only when the email was actually accepted.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { corsHeadersFor } from "../_shared/cors.ts";

const TOPICS = ["general", "technical", "billing", "integration", "feature"];
const MAX_PER_HOUR = 5;

Deno.serve(async (req) => {
  const headers = { ...corsHeadersFor(req), "Content-Type": "application/json" };
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const body = await req.json().catch(() => ({}));
    const text = (key: string, max: number) => String(body[key] ?? "").trim().slice(0, max);
    if (text("website", 10)) return json({ ok: true }); // hidden field: a bot filled it in

    const name = text("name", 100), email = text("email", 200), message = text("message", 5000);
    const subject = text("subject", 150).replace(/[\r\n]+/g, " ");
    const topic = TOPICS.includes(body.topic) ? body.topic : "general";
    if (!name || !message || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return json({ error: "Name, a valid email and a message are required" }, 400);
    }

    const resendKey = Deno.env.get("RESEND_API_KEY");
    if (!resendKey) {
      console.error("contact-support: RESEND_API_KEY not configured");
      return json({ error: "Email is not configured" }, 500);
    }

    // Same per-address limit table the waitlist uses (cleared daily by pg_cron).
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const ip = `support:${(req.headers.get("x-forwarded-for") ?? "unknown").split(",")[0].trim()}`;
    const { count } = await admin
      .from("waitlist_rate_limits")
      .select("id", { count: "exact", head: true })
      .eq("ip_address", ip)
      .gte("submitted_at", new Date(Date.now() - 3_600_000).toISOString());
    if ((count ?? 0) >= MAX_PER_HOUR) return json({ error: "Too many messages. Please try again later." }, 429);
    await admin.from("waitlist_rate_limits").insert({ ip_address: ip });

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${resendKey}` },
      body: JSON.stringify({
        from: "BookScanIQ Support <feedback@bookscaniq.com>",
        to: ["info@bookscaniq.com"],
        reply_to: email,
        subject: `[Support: ${topic}] ${subject || message.slice(0, 60).replace(/[\r\n]+/g, " ")}`,
        text: `From: ${name} <${email}>\nTopic: ${topic}\nSubject: ${subject || "-"}\n\n${message}`,
      }),
    });
    if (!res.ok) {
      console.error("contact-support: Resend refused the message", res.status, await res.text());
      return json({ error: "Message could not be sent" }, 502);
    }
    return json({ ok: true });
  } catch (e) {
    console.error("contact-support error", e);
    return json({ error: "Message could not be sent" }, 500);
  }
});

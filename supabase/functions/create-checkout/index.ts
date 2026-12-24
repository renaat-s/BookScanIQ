import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "npm:@supabase/supabase-js@2.57.2";

import { corsHeadersFor } from "../_shared/cors.ts";
import { publicMessage, UserError } from "../_shared/errors.ts";

/** The only prices on sale. Same list as src/lib/stripe-plans.ts. */
const PLAN_PRICES = [
  "price_1TGgNeARQphcY8qGeaSa0BSw", "price_1TGgO2ARQphcY8qGpDr2AfPD",
  "price_1Tx6IiARQphcY8qGxe9drgPX",
  "price_1TGgOQARQphcY8qGrQg9j5kh", "price_1TGgOhARQphcY8qGXBfBbxeq",
  "price_1TGgPCARQphcY8qGIIaJnZRJ", "price_1TGgPVARQphcY8qGGjJpleZF",
];

const logStep = (step: string, details?: any) => {
  const d = details ? ` - ${JSON.stringify(details)}` : "";
  console.log(`[CREATE-CHECKOUT] ${step}${d}`);
};

Deno.serve(async (req) => {
  
  const corsHeaders = corsHeadersFor(req);
if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabaseClient = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_ANON_KEY") ?? ""
  );

  try {
    logStep("Function started");

    const authHeader = req.headers.get("Authorization")!;
    const token = authHeader.replace("Bearer ", "");
    const { data } = await supabaseClient.auth.getUser(token);
    const user = data.user;
    if (!user?.email) throw new Error("User not authenticated or email not available");
    logStep("User authenticated", { email: user.email });

    const { priceId } = await req.json();
    if (!PLAN_PRICES.includes(priceId)) {
      throw new UserError("That plan isn't available. Please pick one from the pricing page.");
    }
    logStep("Price requested", { priceId });

    const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY") || "", {
      apiVersion: "2025-08-27.basil",
    });

    const customers = await stripe.customers.list({ email: user.email, limit: 1 });
    let customerId: string | undefined;
    if (customers.data.length > 0) {
      customerId = customers.data[0].id;
    }

    const origin = req.headers.get("origin") || "http://localhost:3000";

    // Someone who already pays changes plan in the billing portal. A new checkout would bill them twice.
    if (customerId) {
      // Trials and late payments count too: those subscriptions still bill.
      const subs = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 100 });
      if (subs.data.some((s) => ["active", "trialing", "past_due", "unpaid", "paused"].includes(s.status))) {
        const portal = await stripe.billingPortal.sessions.create({ customer: customerId, return_url: `${origin}/pricing` });
        logStep("Already subscribed, sent to billing portal");
        return new Response(JSON.stringify({ url: portal.url }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
          status: 200,
        });
      }
    }

    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      customer_email: customerId ? undefined : user.email,
      line_items: [{ price: priceId, quantity: 1 }],
      mode: "subscription",
      custom_text: {
        submit: {
          message: "Your plan renews automatically at this price until you cancel. Cancel any time in BookScanIQ under Settings.",
        },
      },
      success_url: `${origin}/detect-invoices?checkout=success`,
      cancel_url: `${origin}/pricing?checkout=canceled`,
    });

    logStep("Checkout session created", { sessionId: session.id });

    return new Response(JSON.stringify({ url: session.url }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 200,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    logStep("ERROR", { message: msg });
    return new Response(JSON.stringify({ error: publicMessage(error, "We couldn't start the checkout. Please try again.") }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 500,
    });
  }
});

import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "npm:@supabase/supabase-js@2.57.2";

import { corsHeadersFor } from "../_shared/cors.ts";
const logStep = (step: string, details?: any) => {
  const d = details ? ` - ${JSON.stringify(details)}` : "";
  console.log(`[CHECK-SUBSCRIPTION] ${step}${d}`);
};

/** Emails that always count as subscribed (developer bypass). */
const DEVELOPER_EMAILS = [
  "renaat.sibanda@gmail.com",
  "renaat.sibanda23@gmail.com",
  "ruvimbo.gamanya@gmail.com",
];

Deno.serve(async (req) => {
  
  const corsHeaders = corsHeadersFor(req);
if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }

  const supabaseClient = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    { auth: { persistSession: false } }
  );

  try {
    logStep("Function started");

    const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
    if (!stripeKey) throw new Error("STRIPE_SECRET_KEY is not set");

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) throw new Error("No authorization header provided");

    const token = authHeader.replace("Bearer ", "");
    const { data: userData, error: userError } = await supabaseClient.auth.getUser(token);
    if (userError) throw new Error(`Authentication error: ${userError.message}`);
    const user = userData.user;
    if (!user?.email) throw new Error("User not authenticated or email not available");
    logStep("User authenticated", { email: user.email });

    // Developer bypass
    if (DEVELOPER_EMAILS.includes(user.email.toLowerCase())) {
      logStep("Developer bypass activated", { email: user.email });
      return new Response(
        JSON.stringify({
          subscribed: true,
          product_id: "developer_bypass",
          subscription_end: null,
          tier: "enterprise",
          is_developer: true,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 }
      );
    }

    const stripe = new Stripe(stripeKey, { apiVersion: "2025-08-27.basil" });
    const customers = await stripe.customers.list({ email: user.email, limit: 1 });

    if (customers.data.length === 0) {
      logStep("No Stripe customer found");
      return new Response(JSON.stringify({ subscribed: false }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 200,
      });
    }

    const customerId = customers.data[0].id;
    logStep("Found customer", { customerId });

    const subscriptions = await stripe.subscriptions.list({
      customer: customerId,
      status: "active",
      limit: 1,
    });

    const hasActiveSub = subscriptions.data.length > 0;
    let productId = null;
    let subscriptionEnd: string | null = null;
    let tier = null;

    if (hasActiveSub) {
      const sub = subscriptions.data[0];
      // Stripe moved the period end from the subscription to its items (API 2025-03-31 and later).
      const periodEnd = sub.items.data[0]?.current_period_end;
      subscriptionEnd = periodEnd ? new Date(periodEnd * 1000).toISOString() : null;
      productId = sub.items.data[0].price.product;

      // Map product to tier
      const starterProducts = ["prod_UFAjHWpuf52UEL", "prod_UFAjlJBuzAPjC4"];
      const soloProducts = ["prod_Ux0JqEpkSviKSJ"];
      const proProducts = ["prod_UFAjc3ylFV6hsW", "prod_UFAkBm2eLGQWhR"];
      const enterpriseProducts = ["prod_UFAkdM7qvMUtYv", "prod_UFAlscQkwRaD2i"];

      if (starterProducts.includes(productId as string)) tier = "starter";
      else if (soloProducts.includes(productId as string)) tier = "solo";
      else if (proProducts.includes(productId as string)) tier = "professional";
      else if (enterpriseProducts.includes(productId as string)) tier = "enterprise";

      logStep("Active subscription found", { tier, subscriptionEnd });
    } else {
      logStep("No active subscription");
    }

    return new Response(
      JSON.stringify({ subscribed: hasActiveSub, product_id: productId, subscription_end: subscriptionEnd, tier }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 }
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    logStep("ERROR", { message: msg });
    return new Response(JSON.stringify({ error: msg }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 500,
    });
  }
});

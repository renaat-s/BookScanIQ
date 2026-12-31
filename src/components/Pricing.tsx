import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Check, Loader2 } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { openBillingPortal, openStripe } from "@/lib/billing";
import { functionMessage } from "@/lib/function-error";
import { PLANS } from "@/lib/stripe-plans";
import { Link } from "react-router-dom";
import { toast } from "sonner";

const Pricing = () => {
  const [isAnnual, setIsAnnual] = useState(false);
  const [loadingPlan, setLoadingPlan] = useState<string | null>(null);
  const { user, subscription, signInWithGoogle } = useAuth();

  const handleSubscribe = async (planIndex: number) => {
    if (!user) {
      await signInWithGoogle();
      return;
    }

    // Developer bypass – already fully subscribed
    if (subscription.isDeveloper) {
      toast.info("You have developer access, no subscription needed!");
      return;
    }

    const plan = PLANS[planIndex];
    const priceId = (isAnnual && plan.annualPriceId) || plan.monthlyPriceId;
    const planKey = plan.name.toLowerCase();

    setLoadingPlan(planKey);
    try {
      const { data, error } = await supabase.functions.invoke("create-checkout", {
        body: { priceId },
      });
      if (error) throw error;
      if (data?.url) {
        openStripe(data.url);
      }
    } catch (err: unknown) {
      console.error("Checkout error:", err);
      toast.error(await functionMessage(err, "Failed to start checkout. Please try again."));
    } finally {
      setLoadingPlan(null);
    }
  };

  const handleManageSubscription = async () => {
    const problem = await openBillingPortal();
    if (problem) toast.error(problem);
  };

  const isCurrentPlan = (planIndex: number) => {
    if (!subscription.subscribed || !subscription.tier) return false;
    return PLANS[planIndex].name.toLowerCase() === subscription.tier;
  };

  return (
    <section id="pricing" className="container mx-auto max-w-7xl px-4 pb-20 pt-12 sm:px-6 sm:pt-20 lg:pb-28">
      <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-4xl font-semibold leading-[1.05] sm:text-[3.25rem]">Simple, transparent pricing</h1>
          <p className="mt-5 max-w-[38em] text-lg text-muted-foreground">
            Choose the plan that fits your business. No setup fees, and you can cancel anytime.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Switch id="annual-billing" checked={isAnnual} onCheckedChange={setIsAnnual} />
          <Label htmlFor="annual-billing" className="cursor-pointer text-base">
            Annual billing
          </Label>
        </div>
      </div>

      <div className="mt-12 grid gap-px overflow-hidden rounded-lg border bg-border md:grid-cols-2 xl:grid-cols-4">
        {PLANS.map((plan, index) => {
          const current = isCurrentPlan(index);
          const showCurrentMarker = current && !(plan.name === "Enterprise" && subscription.isDeveloper);
          const marker = showCurrentMarker ? "Your plan" : !current && plan.popular ? "Most popular" : null;
          const annual = isAnnual && plan.annualPriceId !== null;
          const loading = loadingPlan === plan.name.toLowerCase();
          return (
            <div key={plan.name} className="flex flex-col bg-card p-6 sm:p-7">
              <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
                <h2 className="text-xl">{plan.name}</h2>
                {marker && (
                  <span className="paper paper-canary rounded-sm px-2 py-0.5 text-sm font-medium">{marker}</span>
                )}
              </div>
              <p className="mt-4 flex items-baseline gap-1">
                <span className="text-4xl font-semibold tabular-nums tracking-tight">
                  {annual ? plan.annualPrice : plan.monthlyPrice}
                </span>
                <span className="text-muted-foreground">{annual ? "/year" : isAnnual ? "/month, billed monthly" : "/month"}</span>
              </p>
              <p className="mt-3 text-muted-foreground xl:min-h-[4.75rem]">{plan.description}</p>

              {current ? (
                <Button variant="outline" className="mt-6 w-full" size="lg" onClick={handleManageSubscription}>
                  Manage subscription
                </Button>
              ) : (
                <Button
                  variant={plan.popular ? "default" : "outline"}
                  className="mt-6 w-full"
                  size="lg"
                  disabled={loading}
                  onClick={() => handleSubscribe(index)}
                >
                  {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {subscription.subscribed ? "Switch plan" : "Subscribe"}
                </Button>
              )}

              <p className="mt-3 text-sm xl:min-h-[5rem]">
                Renews automatically at {annual ? `${plan.annualPrice} a year` : `${plan.monthlyPrice} a month`} (US dollars)
                until you cancel. Cancel any time in Settings.
              </p>

              <ul className="mt-7 space-y-3 border-t pt-6 text-[15px]">
                {plan.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-3">
                    <Check className="mt-0.5 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
      <section aria-labelledby="agentassist-plans" className="mt-8 grid gap-6 rounded-lg border bg-card p-6 sm:p-7 lg:grid-cols-[18rem_minmax(0,1fr)] lg:gap-12">
        <div>
          <h2 id="agentassist-plans" className="text-xl">AgentAssist is in every plan</h2>
          <p className="mt-2 text-muted-foreground">It checks new documents and asks you when something doesn't add up. Off until you switch it on.</p>
          <Link to="/#agentassist" className="mt-3 inline-block font-medium text-primary underline underline-offset-4">See what it does</Link>
        </div>
        <dl className="grid gap-6 sm:grid-cols-2 sm:gap-10">
          <div>
            <dt className="font-semibold">All plans</dt>
            <dd className="mt-2 text-[15px]">A second reading by a different AI, warnings about changed bank details, reminders when a regular supplier's document is late, and the monthly download for your accountant.</dd>
          </div>
          <div>
            <dt className="font-semibold">Solo, Professional and Enterprise</dt>
            <dd className="mt-2 text-[15px]">Also checks what reached Xero or QuickBooks, and finds spending there that has no receipt.</dd>
          </div>
        </dl>
      </section>
      <p className="mt-6">
        Prices are in US dollars. Any tax due is shown before you pay. By subscribing you agree to our{" "}
        <Link to="/terms" className="text-primary underline">Terms of Service</Link>.
      </p>
    </section>
  );
};

export default Pricing;

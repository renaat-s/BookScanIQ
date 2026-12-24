import { supabase } from "@/integrations/supabase/client";
import { functionMessage } from "@/lib/function-error";

/** Opens Stripe in a new tab, or in this one where the browser blocks new tabs (Safari, most phones). */
export const openStripe = (url: string) => {
  if (!window.open(url, "_blank")) window.location.assign(url);
};

/** Opens the page where a plan can be changed or cancelled. Returns a message when it can't. */
export const openBillingPortal = async (): Promise<string | null> => {
  const fallback = "We couldn't open your subscription. Please try again.";
  const { data, error } = await supabase.functions.invoke("customer-portal");
  if (error) return functionMessage(error, fallback);
  if (!data?.url) return fallback;
  openStripe(data.url);
  return null;
};

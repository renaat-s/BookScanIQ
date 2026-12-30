// QuickBooks environment resolution — never hardcoded.
// Priority: QB_ENV secret > per-user qb_environment > legacy QUICKBOOKS_ENVIRONMENT > sandbox.
export function resolveQbEnv(userValue?: string | null): "sandbox" | "production" {
  const candidate = (
    Deno.env.get("QB_ENV") ||
    userValue ||
    Deno.env.get("QUICKBOOKS_ENVIRONMENT") ||
    "sandbox"
  ).toLowerCase();
  return candidate === "production" ? "production" : "sandbox";
}

export function qbBaseUrl(env: "sandbox" | "production"): string {
  return env === "sandbox"
    ? "https://sandbox-quickbooks.api.intuit.com"
    : "https://quickbooks.api.intuit.com";
}

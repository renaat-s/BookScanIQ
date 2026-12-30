// Access to the user's Xero and QuickBooks for checks the user can see in the app.
import type { Platform } from "./export-record.ts";

/** The workflow is the only one that renews accounting tokens, so two renewals can never undo each other. */
export async function accountingToken(userId: string, provider: Platform): Promise<string> {
  const url = (Deno.env.get("N8N_BACKFILL_WEBHOOK_URL") ?? "").replace(/\/start-backfill\/?$/, "/renew-accounting-token"), secret = Deno.env.get("N8N_WEBHOOK_SECRET");
  if (!url || !secret) throw new Error("renewal isn't configured");
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", "x-workflow-secret": secret }, body: JSON.stringify({ userId, provider }), signal: AbortSignal.timeout(30_000) });
  const body = await res.json().catch(() => null), token = body?.[provider === "xero" ? "xero_access_token" : "qb_access_token"];
  if (!res.ok || !token) throw new Error(`${provider} token renewal answered ${res.status}`);
  return token;
}

export async function readJson(url: string, headers: Record<string, string>) {
  const res = await fetch(url, { headers: { Accept: "application/json", ...headers }, signal: AbortSignal.timeout(25_000) });
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`);
  return await res.json();
}

export const chunks = <T>(list: T[], size: number) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
/** A day, moved by a number of days. */
export const shift = (iso: string, by: number) => new Date(Date.parse(iso) + by * 86400000).toISOString().slice(0, 10);
export const xeroDay = (iso: string) => `DateTime(${iso.split("-").map(Number).join(",")})`;

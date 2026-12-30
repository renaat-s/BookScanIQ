import { useCallback, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAgentAssist } from "@/contexts/AgentAssistContext";
import { useAuth } from "@/contexts/AuthContext";
import { platformName } from "@/hooks/useExportCheck";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";

export type MissingReceipt = Pick<Tables<"missing_receipts">, "id" | "source" | "entry_kind" | "vendor" | "vendor_key" | "amount" | "currency" | "entry_date" | "bill_sent" | "dismissed">;
export interface FiledMatch { fileId: string; vendor: string | null; name: string | null; date: string | null }
export interface EmailMatch { messageId: string; threadId?: string; from: string; subject: string; date: string; files: { part: string; name: string; type: string }[]; amountSeen: boolean; vendorSeen: boolean }
export interface Matches { mailbox?: string | null; filed: FiledMatch[]; emails: EmailMatch[] }
export type Choice = { fileId: string } | { messageId: string; part: string };

const DAY = 24 * 36e5;
const FIELDS = "id, source, entry_kind, vendor, vendor_key, amount, currency, entry_date, bill_sent, dismissed";

/** Calls the server and gives back its own words when it refuses. */
async function ask<T>(body: Record<string, unknown>): Promise<{ data: T | null; problem: string | null }> {
  const { data, error } = await supabase.functions.invoke("missing-receipts", { method: "POST", body });
  if (!error) return { data: data as T, problem: null };
  const said = await (error as { context?: Response }).context?.json?.().catch(() => null);
  return { data: null, problem: typeof said?.error === "string" ? said.error : "That didn't work. Please try again." };
}

async function load(userId: string) {
  const [connections, setting, rows, suppliers] = await Promise.all([
    supabase.from("user_credentials").select("xero_connected, quickbooks_connected").eq("user_id", userId).maybeSingle(),
    supabase.from("agent_settings").select("receipts_checked_at").eq("user_id", userId).maybeSingle(),
    supabase.from("missing_receipts").select(FIELDS).eq("user_id", userId).eq("status", "open").order("entry_date", { ascending: false }).limit(1000),
    // Kept after the entry itself is settled, because it is about the supplier.
    supabase.from("missing_receipts").select(FIELDS).eq("user_id", userId).eq("dismissed", "supplier").limit(500),
  ]);
  const failed = connections.error ?? setting.error ?? rows.error ?? suppliers.error;
  if (failed) throw new Error(failed.message);
  const never = new Set((suppliers.data ?? []).map((r) => r.vendor_key));
  const open: MissingReceipt[] = rows.data ?? [];
  return {
    connected: [...(connections.data?.xero_connected ? ["xero"] : []), ...(connections.data?.quickbooks_connected ? ["quickbooks"] : [])],
    checkedAt: setting.data?.receipts_checked_at ?? null,
    items: open.filter((r) => !r.dismissed && !(r.vendor_key && never.has(r.vendor_key))),
    dismissed: [...open.filter((r) => r.dismissed === "entry"), ...((suppliers.data ?? []) as MissingReceipt[])],
  };
}

/** `wait` is true while the export check runs, `soon` when it is about to: both renew the same connection, so they take turns. */
export function useMissingReceipts(wait: boolean, soon: boolean) {
  const { user } = useAuth();
  const { showing, state } = useAgentAssist();
  const client = useQueryClient();
  const userId = user?.id;
  const [checking, setChecking] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const busy = useRef(false);
  const { data, isError } = useQuery({ queryKey: ["missing-receipts", userId], queryFn: () => load(userId!), enabled: !!userId && showing, staleTime: 60_000 });
  const refresh = useCallback(() => client.invalidateQueries({ queryKey: ["missing-receipts"] }), [client]);

  const check = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setChecking(true);
    setNotes([]);
    const { data: result, problem } = await ask<{ sources?: Record<string, { problem?: string }> }>({ action: "check" });
    setNotes([
      ...(problem ? [problem] : []),
      ...Object.entries(result?.sources ?? {}).filter(([, s]) => s.problem).map(([p]) => `${platformName(p)} couldn't be read, so it wasn't checked this time. If this keeps happening, connect it again in Settings.`),
    ]);
    await refresh();
    setChecking(false);
    busy.current = false;
  }, [refresh]);

  const dismiss = useCallback(async (id: string, dismissed: "entry" | "supplier" | null) => {
    if (!userId) return;
    const { data: saved, error } = await supabase.from("missing_receipts").update({ dismissed }).eq("user_id", userId).eq("id", id).select("id");
    setNotes(error || saved?.length !== 1 ? ["Your answer wasn't saved. Please try again."] : []);
    await refresh();
  }, [userId, refresh]);

  const search = useCallback((id: string) => ask<Matches>({ action: "search", id }), []);
  const attach = useCallback((id: string, choice: Choice) => ask<{ attached?: string; already?: boolean }>({ action: "attach", id, ...choice }), []);

  const due = showing && !wait && !soon && state !== "working" && Boolean(data) && (!data?.checkedAt || Date.now() - Date.parse(data.checkedAt) > DAY);
  return { data: showing ? data : undefined, isError: showing && isError, checking, wait, notes, due, check, dismiss, search, attach, refresh };
}

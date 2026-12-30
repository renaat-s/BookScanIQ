import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAgentAssist } from "@/contexts/AgentAssistContext";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";

export type CheckedExport = Pick<Tables<"accounting_exports">,
  "id" | "platform" | "drive_file_id" | "vendor" | "amount" | "currency" | "invoice_number" | "check_result" | "check_detail" | "check_mark" | "accepted_mark">;
export interface ExportCheckData {
  connected: ("xero" | "quickbooks")[];
  checkedAt: string | null;
  compared: number;
  problems: CheckedExport[];
  /** Differences the user has said are fine. */
  accepted: CheckedExport[];
  /** Approved more than a day and a half ago, and never picked up by the nightly export. */
  unsent: { id: string; vendor: string | null; drive_file_id: string | null }[];
}

const DAY = 24 * 36e5;
const NAMES = { xero: "Xero", quickbooks: "QuickBooks" } as const;
export const platformName = (p: string) => NAMES[p as keyof typeof NAMES] ?? p;

const unwrap = <R extends { data: unknown; error: { message: string } | null }>({ data, error }: R): R["data"] => {
  if (error) throw new Error(error.message);
  return data;
};

async function load(userId: string): Promise<ExportCheckData> {
  const [connections, setting, fine, found, approved] = await Promise.all([
    supabase.from("user_credentials").select("xero_connected, quickbooks_connected").eq("user_id", userId).maybeSingle().then(unwrap),
    supabase.from("agent_settings").select("exports_checked_at").eq("user_id", userId).maybeSingle().then(unwrap),
    supabase.from("accounting_exports").select("id", { count: "exact", head: true }).eq("user_id", userId).not("checked_at", "is", null)
      .then(({ count, error }) => { if (error) throw new Error(error.message); return count ?? 0; }),
    supabase.from("accounting_exports").select("id, platform, drive_file_id, vendor, amount, currency, invoice_number, check_result, check_detail, check_mark, accepted_mark")
      .eq("user_id", userId).eq("status", "posted").in("check_result", ["missing", "different", "doubled"]).order("created_at", { ascending: false }).limit(200).then(unwrap),
    supabase.from("ledger_entries").select("id, vendor, drive_file_id").eq("user_id", userId).eq("review_status", "approved").not("reviewed_at", "is", null)
      .lt("reviewed_at", new Date(Date.now() - 1.5 * DAY).toISOString()).is("exported_at", null).not("drive_file_id", "is", null).limit(100).then(unwrap),
  ]);
  const files = [...new Set((approved ?? []).map((e) => e.drive_file_id!))];
  // One that is held or refused is already listed as "Not in your accounts yet".
  const known = files.length ? await supabase.from("accounting_exports").select("drive_file_id").eq("user_id", userId).in("drive_file_id", files).then(unwrap) : [];
  const picked = new Set((known ?? []).map((k) => k.drive_file_id));
  const connected = [...(connections?.xero_connected ? ["xero" as const] : []), ...(connections?.quickbooks_connected ? ["quickbooks" as const] : [])];
  const isAccepted = (r: CheckedExport) => r.accepted_mark !== null && r.accepted_mark === r.check_mark;
  return {
    connected, checkedAt: setting?.exports_checked_at ?? null, compared: fine,
    problems: (found ?? []).filter((r) => !isAccepted(r)), accepted: (found ?? []).filter(isAccepted),
    unsent: connected.length ? (approved ?? []).filter((e) => !picked.has(e.drive_file_id!)) : [],
  };
}

/** Compares what was sent with what stands in Xero and QuickBooks. Only for accounts with AgentAssist on. */
export function useExportCheck() {
  const { user } = useAuth();
  const { showing, state } = useAgentAssist();
  const client = useQueryClient();
  const userId = user?.id;
  const [checking, setChecking] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const busy = useRef(false);
  const { data, isError } = useQuery({ queryKey: ["export-check", userId], queryFn: () => load(userId!), enabled: !!userId && showing, staleTime: 60_000 });
  const refresh = useCallback(() => client.invalidateQueries({ queryKey: ["export-check"] }), [client]);

  const check = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setChecking(true);
    setNotes([]);
    const { data: result, error } = await supabase.functions.invoke("export-check", { method: "POST", body: {} });
    const said: string[] = [];
    if (error) {
      // The server's own words, such as "A scan is running", when it sent any.
      const body = await (error as { context?: Response }).context?.json?.().catch(() => null);
      said.push(typeof body?.error === "string" ? body.error : "The check couldn't be done. Please try again.");
    }
    for (const [platform, { problem }] of Object.entries((result?.platforms ?? {}) as Record<string, { problem?: string }>)) {
      const name = platformName(platform);
      if (problem === "unreachable") said.push(`${name} couldn't be reached, so it wasn't checked this time. If this keeps happening, connect it again in Settings.`);
      if (problem === "other_company") said.push(`None of the entries sent to ${name} are there. You may have connected a different ${name} company since then, so nothing was compared.`);
    }
    setNotes(said);
    await refresh();
    setChecking(false);
    busy.current = false;
  }, [refresh]);

  /** "That's fine", or taking it back. */
  const accept = useCallback(async (row: CheckedExport, fine: boolean) => {
    if (!userId) return;
    const { data: saved, error } = await supabase.from("accounting_exports").update({ accepted_mark: fine ? row.check_mark : null }).eq("user_id", userId).eq("id", row.id).select("id");
    setNotes(error || saved?.length !== 1 ? ["Your answer wasn't saved. Please try again."] : []);
    await refresh();
  }, [userId, refresh]);

  const due = showing && state !== "working" && Boolean(data?.connected.length) && (!data?.checkedAt || Date.now() - Date.parse(data.checkedAt) > DAY);
  return { data: showing ? data : undefined, isError: showing && isError, checking, notes, due, check, accept, waiting: showing ? (data?.problems.length ?? 0) : 0 };
}

/** Once a day, when Review is opened. */
export function useDailyExportCheck(due: boolean, check: () => Promise<void>) {
  const done = useRef(false);
  useEffect(() => {
    if (!due || done.current) return;
    done.current = true;
    void check();
  }, [due, check]);
}

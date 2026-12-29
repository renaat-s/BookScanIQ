import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AGENT_KEY, EXPORT_ANSWERED } from "@/contexts/AgentAssistContext";
import { updateLedgerSoon } from "@/lib/ledger-refresh";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";

export type ExportRecord = Tables<"accounting_exports">;

/** One question or notice for the user, covering every platform it applies to. */
export interface ExportIssue {
  key: string;
  reason: string;
  rows: ExportRecord[];
  /** The user has answered; it goes out with the next nightly export. */
  answered: boolean;
  /** For an invoice read both ways: the way it was already sent, if it was. */
  sentAs: string | null;
}

/** Same invoice whichever way it was read: the key without its in/out ending. */
const pairOf = (r: ExportRecord) => r.doc_key.replace(/\|(in|out)$/, "");
const isAnswered = (r: ExportRecord) => r.decision === "send" || (r.reason === "currency" && Boolean(r.decision_currency));

export function groupIssues(open: ExportRecord[], sent: Pick<ExportRecord, "doc_key" | "entry_type">[] = []): ExportIssue[] {
  const groups = new Map<string, ExportRecord[]>();
  for (const r of open) {
    if (r.decision === "skip") continue;
    const reason = r.reason ?? "no_answer";
    const key = `${reason === "income_or_expense" ? pairOf(r) : r.drive_file_id}:${reason}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups].map(([key, rows]) => {
    const reason = rows[0].reason ?? "no_answer";
    const pair = pairOf(rows[0]);
    return {
      key,
      reason,
      rows,
      answered: rows.every(isAnswered),
      sentAs:
        reason === "income_or_expense"
          ? (sent.find((s) => s.doc_key.replace(/\|(in|out)$/, "") === pair)?.entry_type ?? null)
          : null,
    };
  });
}

/** Documents that have not reached Xero / QuickBooks, and why. */
export function useExportIssues() {
  const { user } = useAuth();
  const client = useQueryClient();
  const [issues, setIssues] = useState<ExportIssue[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refetch = useCallback(async () => {
    if (!user) return;
    const { data: open, error: openError } = await supabase
      .from("accounting_exports")
      .select("*")
      .eq("user_id", user.id)
      .in("status", ["held", "failed"])
      .order("updated_at", { ascending: false })
      .limit(500);
    if (openError || !open) {
      setError("We couldn't load your export problems. Refresh to try again.");
      return;
    }
    const opposites = open
      .filter((r) => r.reason === "income_or_expense")
      .map((r) => `${pairOf(r)}|${r.entry_type === "income" ? "out" : "in"}`);
    const sent = opposites.length
      ? (
          await supabase
            .from("accounting_exports")
            .select("doc_key, entry_type")
            .eq("user_id", user.id)
            .eq("status", "posted")
            .in("doc_key", [...new Set(opposites)].slice(0, 100))
        ).data
      : [];
    setError(null);
    setIssues(groupIssues(open, sent ?? []));
  }, [user]);

  useEffect(() => {
    refetch();
    // AgentAssist can answer the same currency question.
    window.addEventListener(EXPORT_ANSWERED, refetch);
    return () => window.removeEventListener(EXPORT_ANSWERED, refetch);
  }, [refetch]);

  /** Saves the user's answer for the given records. The next nightly export acts on it. */
  const answer = useCallback(
    async (updates: { ids: string[]; patch: { decision?: "send" | "skip"; decision_currency?: string } }[]) => {
      if (!user) return;
      setSaving(true);
      let failed = false;
      for (const { ids, patch } of updates) {
        if (!ids.length) continue;
        const { data, error: saveError } = await supabase
          .from("accounting_exports")
          .update(patch)
          .eq("user_id", user.id)
          .in("id", ids)
          .select("id");
        if (saveError || (data ?? []).length !== ids.length) failed = true;
      }
      if (updates.some((u) => u.patch.decision_currency)) updateLedgerSoon();
      await refetch();
      void client.invalidateQueries({ queryKey: [AGENT_KEY] });
      if (failed) setError("Your answer wasn't saved. Please try again.");
      setSaving(false);
    },
    [user, refetch, client],
  );

  const waiting = useMemo(() => issues.filter((i) => !i.answered).length, [issues]);
  return { issues, waiting, saving, error, answer, refetch };
}

import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { shownIn, type Shown, type StoredRate } from "@/lib/currency";
import { fetchAll } from "@/lib/fetch-all";
import { LEDGER_UPDATED } from "@/lib/ledger-refresh";

export interface LedgerEntry extends StoredRate {
  id: string;
  entry_date: string | null;
  month: string;
  type: "income" | "expense" | "uncategorized";
  amount: number;
  vendor: string | null;
  category: string | null;
  document_type: string | null;
  drive_file_id: string | null;
  source: string;
  verified_present: boolean;
  created_at: string;
  exchange_rate: number | null;
  /** Only on entries made by `shownEntry`: what was printed, when it is shown in another currency. */
  original?: Shown["original"];
}

/** An entry as the user wants to see it. */
export const shownEntry = (e: LedgerEntry, to: string | null): LedgerEntry => {
  const { original, ...money } = shownIn(Number(e.amount), e.currency, to, e);
  return original ? { ...e, ...money, original } : e;
};

interface UseLedgerLogOptions {
  autoSync?: boolean;
}

export function useLedgerLog(opts: UseLedgerLogOptions = {}) {
  const { autoSync = true } = opts;
  const { user } = useAuth();
  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);

  const fetchEntries = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      setEntries(await fetchAll<LedgerEntry>((from, to) => supabase
        .from("ledger_entries")
        .select("*")
        .eq("user_id", user.id)
        .order("entry_date", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to)));
    } catch (e) {
      // Keep what is already shown: an empty list would look as if everything had gone.
      console.error("Couldn't load the ledger", e);
    } finally {
      setLoading(false);
    }
  }, [user]);

  const sync = useCallback(
    async (force = false) => {
      if (!user) return;
      setSyncing(true);
      try {
        await supabase.functions.invoke("sync-ledger-log", {
          method: "POST",
          body: { force },
        });
        await fetchEntries();
      } finally {
        setSyncing(false);
      }
    },
    [user, fetchEntries],
  );

  useEffect(() => {
    if (!user) return;
    fetchEntries();
    if (autoSync) {
      // Fire-and-forget background sync; throttled server-side.
      sync(false);
    }
  }, [user, autoSync, fetchEntries, sync]);

  useEffect(() => {
    window.addEventListener(LEDGER_UPDATED, fetchEntries);
    return () => window.removeEventListener(LEDGER_UPDATED, fetchEntries);
  }, [fetchEntries]);

  return { entries, loading, syncing, sync, refetch: fetchEntries };
}

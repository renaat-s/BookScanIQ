import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { LEDGER_UPDATED } from "@/lib/ledger-refresh";

/** The currency everything is shown in ("Auto-convert currencies"); null keeps currencies apart. */
export function useConvertTo() {
  const { user } = useAuth();
  const userId = user?.id;
  const [convertTo, setConvertTo] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!userId) return;
    const { data, error } = await supabase.from("profiles").select("convert_to").eq("user_id", userId).maybeSingle();
    if (error) console.error("Couldn't load the currency setting", error);
    else setConvertTo(data?.convert_to ?? null);
    setLoading(false);
  }, [userId]);

  useEffect(() => {
    void load();
    window.addEventListener(LEDGER_UPDATED, load);
    return () => window.removeEventListener(LEDGER_UPDATED, load);
  }, [load]);

  /** False when it wasn't saved. */
  const save = useCallback(async (currency: string | null) => {
    if (!userId) return false;
    const { error } = await supabase.from("profiles").update({ convert_to: currency }).eq("user_id", userId);
    if (error) {
      console.error("Couldn't save the currency setting", error);
      return false;
    }
    setConvertTo(currency);
    return true;
  }, [userId]);

  return { convertTo, loading, save };
}

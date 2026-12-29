import { supabase } from "@/integrations/supabase/client";

/** Sent when the ledger has been brought up to date, so lists already on screen can read it again. */
export const LEDGER_UPDATED = "bookscaniq:ledger-updated";
/** Several answers given one after another need only one update. */
const PAUSE = 2000;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Brings the ledger up to date now. False when that failed. */
export async function updateLedgerNow(): Promise<boolean> {
  clearTimeout(timer);
  const { data, error } = await supabase.functions.invoke("sync-ledger-log", { method: "POST", body: { force: true } });
  if (error) console.error("Couldn't update the ledger", error);
  // Also after a failure: a changed setting has to show.
  window.dispatchEvent(new Event(LEDGER_UPDATED));
  return !error && !data?.error;
}

/**
 * After a currency answer. The server decides which currency each entry gets, so there is one rule for it.
 * If this fails, the next time Analytics is opened does the same.
 */
export function updateLedgerSoon() {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const { error } = await supabase.functions.invoke("sync-ledger-log", { method: "POST", body: { force: true } });
    if (error) console.error("Couldn't update the ledger after an answer", error);
    else window.dispatchEvent(new Event(LEDGER_UPDATED));
  }, PAUSE);
}

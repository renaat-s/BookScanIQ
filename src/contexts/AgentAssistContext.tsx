import { createContext, lazy, Suspense, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { updateLedgerSoon } from "@/lib/ledger-refresh";
import ErrorBoundary from "@/components/ErrorBoundary";
import { supabase } from "@/integrations/supabase/client";
import { afterAnswer, buildItems, readingOf, stateOf, type AgentItem, type AgentState, type Question } from "@/lib/agent-assist";

const AgentPanel = lazy(() => import("@/components/agent/AgentPanel"));

const SEEN = "bookscaniq-agentassist";
const STALLED_AFTER = 45 * 60_000;
/** Tells other parts of the page that an export answer was saved here. */
export const EXPORT_ANSWERED = "bookscaniq:export-answered";
export const AGENT_KEY = "agent-assist";

const unwrap = <R extends { data: unknown; error: { message: string } | null }>({ data, error }: R): R["data"] => {
  if (error) throw new Error(error.message);
  return data;
};

async function load(userId: string) {
  // The server's setting is the only truth. Every account gets a row, switched off, when it is created.
  const setting = unwrap(await supabase.from("agent_settings").select("mode").eq("user_id", userId).maybeSingle());
  try { if (setting) localStorage.setItem(SEEN, "1"); else localStorage.removeItem(SEEN); } catch { /* storage unavailable */ }
  if (!setting) return null;
  const base = { mode: setting.mode, items: [] as AgentItem[], scanning: false, exportsUnheld: false };
  if (setting.mode !== "on") return base;
  const [documents, decisions, answers, exports, job, profile, connections] = await Promise.all([
    supabase.from("documents").select("id, drive_file_id, vendor, invoice_number, amount, currency, document_date, entry_type, refund, filename, last_seen_at")
      .eq("user_id", userId).order("last_seen_at", { ascending: false }).limit(300).then(unwrap),
    supabase.from("agent_decisions").select("document_id, lane, checks, evidence, created_at").eq("user_id", userId).order("created_at", { ascending: false }).limit(1000).then(unwrap),
    supabase.from("agent_answers").select("document_id, question, answer, about, created_at").eq("user_id", userId).order("created_at", { ascending: false }).limit(1000).then(unwrap),
    supabase.from("accounting_exports").select("drive_file_id, decision_currency").eq("user_id", userId).not("decision_currency", "is", null).limit(1000).then(unwrap),
    supabase.from("scan_jobs").select("status, created_at").eq("user_id", userId).order("created_at", { ascending: false }).limit(1).maybeSingle().then(unwrap),
    supabase.from("profiles").select("review_queue_enabled").eq("user_id", userId).maybeSingle().then(unwrap),
    supabase.from("user_credentials").select("xero_connected, quickbooks_connected").eq("user_id", userId).maybeSingle().then(unwrap),
  ]);
  return {
    ...base,
    items: buildItems({ documents: documents ?? [], decisions: decisions ?? [], answers: answers ?? [], exports: exports ?? [] }),
    scanning: !!job && ["pending", "running"].includes(job.status) && Date.now() - new Date(job.created_at).getTime() < STALLED_AFTER,
    exportsUnheld: !profile?.review_queue_enabled && Boolean(connections?.xero_connected || connections?.quickbooks_connected),
  };
}

interface AgentAssist {
  /** This account has AgentAssist, whether on or off. */
  available: boolean;
  state: AgentState;
  /** On and readable: results may be shown. */
  showing: boolean;
  items: AgentItem[];
  questions: AgentItem[];
  exportsUnheld: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  setOn: (on: boolean) => Promise<boolean>;
  /** Saves an answer and says what happened, or null when it couldn't be saved. */
  answer: (item: AgentItem, question: Question, answer: string) => Promise<string | null>;
  undo: (item: AgentItem) => Promise<boolean>;
  retry: () => void;
}

const Context = createContext<AgentAssist | undefined>(undefined);

export const AgentAssistProvider = ({ children }: { children: ReactNode }) => {
  const { user } = useAuth();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const userId = user?.id;
  const { data, isError, refetch } = useQuery({
    queryKey: [AGENT_KEY, userId],
    queryFn: () => load(userId!),
    enabled: !!userId,
    staleTime: 30_000,
    refetchInterval: ({ state: { data: d, status } }) => (d?.scanning ? 10_000 : d || status === "error" ? 60_000 : false),
  });

  const refresh = useCallback(() => client.invalidateQueries({ queryKey: [AGENT_KEY] }), [client]);

  const setOn = useCallback(async (on: boolean) => {
    if (!userId) return false;
    const { data: saved, error } = await supabase.from("agent_settings").update({ mode: on ? "on" : "off" }).eq("user_id", userId).select("mode");
    await refresh();
    return !error && saved?.length === 1;
  }, [userId, refresh]);

  const save = useCallback(async (item: AgentItem, question: Question, value: string, currency?: string | null) => {
    if (!userId) return null;
    let updated = 0;
    if (currency !== undefined) {
      const { data: rows, error } = await supabase.from("accounting_exports").update({ decision_currency: currency })
        .eq("user_id", userId).eq("drive_file_id", item.doc.drive_file_id).eq("status", "held").eq("reason", "currency").select("id");
      if (error) return null;
      updated = rows?.length ?? 0;
    }
    const { error } = await supabase.from("agent_answers").insert({ document_id: item.doc.id, question, answer: value, about: readingOf(item.doc) });
    if (updated) window.dispatchEvent(new Event(EXPORT_ANSWERED));
    if (currency !== undefined && !error) updateLedgerSoon();
    await refresh();
    return error ? null : updated;
  }, [userId, refresh]);

  const answer = useCallback(async (item: AgentItem, question: Question, value: string) => {
    const updated = await save(item, question, value, question === "currency" && value !== "not_sure" ? value : undefined);
    return updated === null ? null : afterAnswer(item, question, value, updated);
  }, [save]);

  const undo = useCallback(async (item: AgentItem) => {
    if (!item.answered) return false;
    const { question, answer: previous } = item.answered;
    return (await save(item, question, "undone", question === "currency" && previous !== "not_sure" ? null : undefined)) !== null;
  }, [save]);

  const value = useMemo<AgentAssist>(() => {
    let seen = false;
    try { seen = localStorage.getItem(SEEN) === "1"; } catch { /* storage unavailable */ }
    const items = data?.items ?? [], questions = items.filter((i) => i.asking);
    const state = stateOf({ problem: isError, mode: data?.mode ?? "off", scanning: data?.scanning ?? false, questions: questions.length });
    return {
      // When the setting can't be read, only accounts known to have AgentAssist are told about it.
      available: !!userId && (!!data || (isError && seen)),
      state, items, questions, open, setOpen, setOn, answer, undo,
      showing: !isError && data?.mode === "on",
      exportsUnheld: data?.exportsUnheld ?? false,
      retry: () => void refetch(),
    };
  }, [data, isError, userId, open, setOn, answer, undo, refetch]);

  return (
    <Context.Provider value={value}>
      {children}
      {value.available && <ErrorBoundary quiet><Suspense fallback={null}><AgentPanel /></Suspense></ErrorBoundary>}
    </Context.Provider>
  );
};

export const useAgentAssist = () => {
  const context = useContext(Context);
  if (!context) throw new Error("useAgentAssist must be used within an AgentAssistProvider");
  return context;
};

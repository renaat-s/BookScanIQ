import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AGENT_KEY, useAgentAssist } from "@/contexts/AgentAssistContext";
import { useAuth } from "@/contexts/AuthContext";
import { platformName, type ExportCheckData } from "@/hooks/useExportCheck";
import type { MissingReceipt } from "@/hooks/useMissingReceipts";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { buildItems, type AgentAnswer, type AgentDecision, type AgentDocument } from "@/lib/agent-assist";
import { fetchAll, inGroups } from "@/lib/fetch-all";
import { LEDGER_UPDATED, updateLedgerNow } from "@/lib/ledger-refresh";
import { buildMonth, documentName, extensionOf, moneyText, monthEnd, monthOf, monthStart, recentMonths, zipParts, type Finding, type PackDocument, type PackEntry, type PackExport } from "@/lib/month-pack";

type Doc = AgentDocument & PackDocument;
type Export = PackExport & Pick<Tables<"accounting_exports">, "id">;
export interface MonthSources {
  exportCheck: ExportCheckData | undefined; differenceText: (row: ExportCheckData["problems"][number]) => string;
  receipts: { items: MissingReceipt[]; checkedAt: string | null } | undefined; missingText: (row: MissingReceipt) => string;
}

const MAX_TOTAL = 300 * 1024 * 1024, AT_ONCE = 4;
const localDay = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const DOC = "id, drive_file_id, vendor, invoice_number, amount, currency, document_date, entry_type, refund, filename, last_seen_at, created_at, tax_amount";

async function load(userId: string, month: string) {
  const start = monthStart(month), end = monthEnd(month);
  const groups = async <T,>(ids: string[], ask: (some: string[]) => (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>) =>
    (await Promise.all(inGroups(ids).map((g) => fetchAll<T>(ask(g))))).flat();
  const [entries, dated, undated] = await Promise.all([
    fetchAll<PackEntry>((a, b) => supabase.from("ledger_entries").select("*").eq("user_id", userId).order("id").range(a, b)),
    fetchAll<Doc>((a, b) => supabase.from("documents").select(DOC).eq("user_id", userId).gte("document_date", start).lt("document_date", end).order("id").range(a, b)),
    fetchAll<Doc>((a, b) => supabase.from("documents").select(DOC).eq("user_id", userId).is("document_date", null).gte("created_at", start).lt("created_at", end).order("id").range(a, b)),
  ]);
  // Also the documents of this month's entries, whose own date can be a different one.
  const have = new Set([...dated, ...undated].map((d) => d.drive_file_id));
  const files = [...new Set(entries.filter((e) => e.drive_file_id && monthOf(e.entry_date, e.created_at) === month).map((e) => e.drive_file_id!))];
  const more = await groups<Doc>(files.filter((f) => !have.has(f)), (g) => (a, b) => supabase.from("documents").select(DOC).eq("user_id", userId).in("drive_file_id", g).order("id").range(a, b));
  const documents = [...dated, ...undated, ...more], ids = documents.map((d) => d.id), all = [...new Set([...files, ...have])];
  const [decisions, answers, exports] = await Promise.all([
    groups<AgentDecision>(ids, (g) => (a, b) => supabase.from("agent_decisions").select("document_id, lane, checks, evidence, created_at").eq("user_id", userId).in("document_id", g).order("id").range(a, b)),
    groups<AgentAnswer>(ids, (g) => (a, b) => supabase.from("agent_answers").select("document_id, question, answer, about, created_at").eq("user_id", userId).in("document_id", g).order("id").range(a, b)),
    groups<Export>(all, (g) => (a, b) => supabase.from("accounting_exports").select("id, drive_file_id, platform, status, decision, decision_currency, reason, check_result, check_mark, accepted_mark").eq("user_id", userId).in("drive_file_id", g).order("id").range(a, b)),
  ]);
  return { entries, documents, exports, items: buildItems({ documents, decisions, answers, exports }) };
}
type Loaded = Awaited<ReturnType<typeof load>>;

/** One of the user's own documents, or null when it can't be had. */
async function fetchFile(fileId: string): Promise<Uint8Array | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, error } = await supabase.functions.invoke("month-file", { method: "POST", body: { fileId } });
    if (data instanceof Blob && data.size) return new Uint8Array(await data.arrayBuffer());
    const status = (error as { context?: Response } | null)?.context?.status;
    if (status && status < 500 && status !== 429) return null;
  }
  return null;
}

function save(parts: BlobPart[], name: string) {
  const url = URL.createObjectURL(new Blob(parts, { type: "application/zip" })), a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Whether a month is ready for the accountant, and one download with everything in it. Only with AgentAssist on. */
export function useMonthPack({ exportCheck, differenceText, receipts, missingText }: MonthSources) {
  const { user } = useAuth();
  const { showing } = useAgentAssist();
  const client = useQueryClient();
  const userId = user?.id, today = localDay();
  const months = useMemo(() => recentMonths(today), [today]);
  // Most people look at the month that has just ended.
  const [month, setMonth] = useState(months[1]);
  const [progress, setProgress] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const busy = useRef(false);
  // Under AgentAssist's own key, so an answer given anywhere refreshes this too.
  const key = useMemo(() => [AGENT_KEY, userId, "month", month], [userId, month]);
  const { data, isError } = useQuery({ queryKey: key, queryFn: () => load(userId!, month), enabled: !!userId && showing, staleTime: 60_000 });

  useEffect(() => {
    const refresh = () => void client.invalidateQueries({ queryKey: [AGENT_KEY, userId, "month"] });
    window.addEventListener(LEDGER_UPDATED, refresh);
    return () => window.removeEventListener(LEDGER_UPDATED, refresh);
  }, [client, userId]);

  const ready = Boolean(exportCheck && receipts);
  const build = useCallback((loaded: Loaded) => {
    const finding = (r: { vendor: string | null; amount: number | null; currency?: string | null }, text: string, file?: string | null): Finding =>
      ({ name: r.vendor || "Unknown supplier", money: moneyText(r.amount === null ? null : Number(r.amount), r.currency ?? null), text, file });
    return buildMonth({
      month, today, ...loaded, platformName, connected: exportCheck?.connected ?? [],
      exportsCheckedAt: exportCheck?.checkedAt ?? null, receiptsCheckedAt: receipts?.checkedAt ?? null,
      differences: (exportCheck?.problems ?? []).map((p) => finding(p, differenceText(p), p.drive_file_id)),
      unsent: (exportCheck?.unsent ?? []).map((u) => finding({ vendor: u.vendor, amount: null }, "", u.drive_file_id)),
      missing: (receipts?.items ?? []).map((m) => ({ ...finding(m, missingText(m)), date: m.entry_date })),
    });
  }, [month, today, exportCheck, receipts, differenceText, missingText]);
  const pack = useMemo(() => (data && ready ? build(data) : undefined), [data, ready, build]);

  const download = useCallback(async () => {
    if (busy.current || !userId) return;
    busy.current = true;
    setNotes([]);
    setProgress("Reading your sheet");
    try {
      const said: string[] = [];
      if (!(await updateLedgerNow().catch(() => false))) said.push("Your Google Sheet couldn't be read just now, so this uses the last copy BookScanIQ has.");
      const loaded = await client.fetchQuery({ queryKey: key, queryFn: () => load(userId, month), staleTime: 0 });
      const now = build(loaded), folder = `BookScanIQ ${month}`;
      const wanted = [...new Map(now.rows.filter((r) => r.entry.drive_file_id).map((r) => [r.entry.drive_file_id!, r])).values()];
      const got = new Map<string, Uint8Array>(), queue = [...wanted];
      let done = 0, total = 0;
      const tell = () => setProgress(`Adding documents: ${done} of ${wanted.length}`);
      if (wanted.length) tell();
      await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
        for (let r = queue.shift(); r; r = queue.shift()) {
          const bytes = total < MAX_TOTAL ? await fetchFile(r.entry.drive_file_id!) : null;
          if (bytes) { got.set(r.entry.drive_file_id!, bytes); total += bytes.length; }
          done += 1;
          tell();
        }
      }));
      setProgress("Making the download");
      // Named in the order of the list, so the same month always gives the same names.
      const taken = new Set<string>(), names = new Map<string, string>(), files: { name: string; data: Uint8Array }[] = [];
      for (const r of wanted) {
        const bytes = got.get(r.entry.drive_file_id!);
        if (!bytes) continue;
        const name = documentName(r.entry, extensionOf(bytes, r.filename), taken);
        names.set(r.entry.drive_file_id!, `Documents/${name}`);
        files.push({ name: `${folder}/Documents/${name}`, data: bytes });
      }
      const without = wanted.length - files.length;
      if (without) said.push(`${without} ${without === 1 ? "document" : "documents"} couldn't be added. The spreadsheet has a link to ${without === 1 ? "it" : "each"}.`);
      const [XLSX, { buildWorkbook }] = await Promise.all([import("xlsx-js-style"), import("@/lib/month-workbook")]);
      const book = buildWorkbook(XLSX, now, month, names, new Date(), platformName, said);
      save(zipParts([{ name: `${folder}/${folder}.xlsx`, data: book }, ...files]) as BlobPart[], `${folder}.zip`);
      setNotes([`Downloaded ${folder}.zip with ${now.rows.length} ${now.rows.length === 1 ? "entry" : "entries"} and ${files.length} ${files.length === 1 ? "document" : "documents"}.`, ...said]);
    } catch (e) {
      console.error("Month-end download", e);
      setNotes(["The download couldn't be made. Please try again."]);
    } finally {
      setProgress(null);
      busy.current = false;
    }
  }, [client, key, month, userId, build]);

  const choose = useCallback((m: string) => { setMonth(m); setNotes([]); }, []);
  return { showing, months, month, choose, pack: showing ? pack : undefined, isError: showing && isError, progress, notes, download };
}

import { useId, useState, type ReactNode } from "react";
import { AlertTriangle, ChevronDown, ClipboardCheck, ExternalLink, Loader2, PauseCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAgentAssist } from "@/contexts/AgentAssistContext";
import { CURRENCIES, currencyName } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { LANES, WRONG, confirmationOf, dateOf, nameOf, questionText, stateText, type AgentCheck, type AgentItem, type Question } from "@/lib/agent-assist";

const OTHER_CURRENCIES = CURRENCIES.filter((c) => !["GBP", "USD", "EUR"].includes(c));
const CHECKS: Record<string, string> = {
  amount: "Amount", currency: "Currency", date: "Date", supplier: "Supplier", tax: "Tax", kind: "Type of document", duplicate: "Copies",
  history: "Known supplier", instructions: "Hidden instructions", confirmation: "Payment confirmation", second_read: "Second reading", payment: "Bank details", sender: "Sender",
};
const FACTS: Record<string, string> = { amount: "Amount", currency: "Currency", date: "Date", vendor: "Supplier", invoice_number: "Number", tax: "Tax" };
const RESULTS: Record<AgentCheck["result"], string> = { fail: "Problem", unclear: "Unclear", not_run: "Not checked", pass: "Passed" };

/** The header button: always says in words what AgentAssist is doing. */
export const AgentButton = ({ className }: { className?: string }) => {
  const { available, state, questions, open, setOpen } = useAgentAssist();
  if (!available) return null;
  const text = stateText(state, questions.length);
  const Icon = state === "problem" ? AlertTriangle : state === "off" || state === "silent" ? PauseCircle : state === "working" ? Loader2 : ClipboardCheck;
  const on = state === "on" || state === "working" || state === "questions";
  return (
    <button
      type="button"
      data-agent-button
      onClick={() => setOpen(!open)}
      aria-expanded={open}
      aria-label={`AgentAssist: ${text}`}
      className={cn("inline-flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-md border px-3 text-sm font-medium transition-colors",
        on ? "agent-canary agent-canary-button border-transparent" : "border-input bg-card text-foreground hover:bg-secondary", className)}
    >
      <Icon className={cn("h-4 w-4 shrink-0", state === "working" && "animate-spin")} aria-hidden="true" />
      <span className="hidden sm:inline lg:hidden xl:inline">AgentAssist: {text}</span>
      <span className="inline-block first-letter:uppercase sm:hidden lg:inline-block xl:hidden">{text}</span>
    </button>
  );
};

/** The thin line under the header while AgentAssist is on. */
export const AgentLine = () => {
  const { showing } = useAgentAssist();
  return showing ? <div className="agent-line h-1" aria-hidden="true" /> : null;
};

const DriveLink = ({ id, children }: { id: string; children: ReactNode }) => (
  <a className="inline-flex items-center gap-1.5 font-medium text-primary underline underline-offset-4" target="_blank" rel="noopener noreferrer"
    href={`https://drive.google.com/file/d/${encodeURIComponent(id)}/view`}>
    <span>{children}</span> <ExternalLink className="h-4 w-4" aria-hidden="true" />
  </a>
);

/** What was read, where it was found, and how each check came out. */
export const AgentWhy = ({ item }: { item: AgentItem }) => {
  const facts = Object.entries(FACTS).filter(([k]) => item.evidence[k]);
  const order = { fail: 0, unclear: 1, not_run: 2, pass: 3 };
  const checks = [...item.checks].sort((a, b) => order[a.result] - order[b.result]);
  return (
    <div className="space-y-4 rounded-md border bg-background p-3 text-sm text-foreground">
      <div>
        <p className="font-medium">What I read</p>
        {facts.length === 0 && <p className="text-muted-foreground">Nothing could be read.</p>}
        <dl className="mt-1 space-y-2">
          {facts.map(([key, label]) => {
            const { value, quote } = item.evidence[key];
            return (
              <div key={key}>
                <dt className="inline font-medium">{label}: </dt>
                <dd className="inline break-words">
                  {key === "date" ? dateOf(value) : value}
                  <span className="block break-words text-muted-foreground">{quote ? <>Found in “…{quote}…”</> : "Not found in the document's text, or read from a picture."}</span>
                </dd>
              </div>
            );
          })}
        </dl>
      </div>
      <div>
        <p className="font-medium">{checks.filter((c) => c.result === "pass").length} of {checks.length} checks passed</p>
        <ul className="mt-1 space-y-1">
          {checks.map((c) => (
            <li key={c.id}><span className="font-medium">{CHECKS[c.id] ?? c.id}: {RESULTS[c.result].toLowerCase()}.</span> {c.reason}</li>
          ))}
        </ul>
      </div>
      <div className="flex flex-col items-start gap-2">
        <DriveLink id={item.doc.drive_file_id}>Open the document<span className="sr-only"> from {nameOf(item.doc)}</span></DriveLink>
        {item.evidence.confirms && <DriveLink id={item.evidence.confirms.value}>Open the document it confirms</DriveLink>}
      </div>
    </div>
  );
};

/** The canary label on an entry. Pressing it shows the evidence. */
export const AgentMark = ({ item }: { item: AgentItem }) => {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="mt-2 space-y-2">
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}
        className="agent-canary agent-canary-button inline-flex items-start gap-1.5 rounded px-2 py-1 text-left text-xs font-medium">
        <span>{LANES[item.lane].title}: {item.reason}</span>
        <ChevronDown className={cn("mt-px h-3.5 w-3.5 shrink-0 transition-transform", open && "rotate-180")} aria-hidden="true" />
      </button>
      <div id={id} hidden={!open}>{open && <AgentWhy item={item} />}</div>
    </div>
  );
};

/** One specific question with a few answers. "Not sure" always leaves the document where it is. */
export const AgentQuestion = ({ item, onSaved }: { item: AgentItem; onSaved: (message: string, item: AgentItem) => void }) => {
  const { answer } = useAgentAssist();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [wrong, setWrong] = useState(false);
  const question = item.question;
  if (!question) return null;

  const choose = async (value: string) => {
    setSaving(true);
    setFailed(false);
    const message = await answer(item, question, value);
    setSaving(false);
    setWrong(false);
    if (message === null) setFailed(true);
    else onSaved(message, item);
  };
  const option = (label: string, value: string) => (
    <Button key={value} type="button" size="sm" variant="outline" className="h-auto min-h-9 whitespace-normal text-foreground disabled:opacity-100" disabled={saving} onClick={() => void choose(value)}>{label}</Button>
  );
  const options: Record<Question, [string, string][]> = {
    currency: [["Pounds (£)", "GBP"], ["US dollars ($)", "USD"], ["Euros (€)", "EUR"]],
    duplicate: [["Yes, a copy", "same"], ["No, separate", "separate"]],
    unreadable: confirmationOf(item) ? [["Yes, nothing to add", "not_needed"], ["No, I'll add it", "adding"]] : [["Yes, I'll add it", "adding"], ["No, not needed", "not_needed"]],
    correct: [["Yes, that's right", "yes"]],
    payment: [["I checked, it's genuine", "genuine"], ["It looks wrong", "suspicious"]],
  };
  return (
    <div className="space-y-2" aria-busy={saving}>
      <p className="break-words text-sm text-foreground">{wrong ? "What's wrong?" : questionText(item)}</p>
      <div className="flex flex-wrap gap-2">
        {wrong ? (
          <>
            {Object.entries(WRONG).map(([value, label]) => option(label, value))}
            <Button type="button" size="sm" variant="ghost" className="text-foreground" onClick={() => setWrong(false)}>Back</Button>
          </>
        ) : (
          <>
            {options[question].map(([label, value]) => option(label, value))}
            {question === "currency" && (
              <select aria-label="Another currency" value="" disabled={saving} onChange={(e) => void choose(e.target.value)}
                className="h-9 max-w-[14rem] rounded-md border border-input bg-card px-2 text-sm font-medium text-foreground">
                <option value="" disabled>Another…</option>
                {OTHER_CURRENCIES.map((c) => <option key={c} value={c}>{currencyName(c)} ({c})</option>)}
              </select>
            )}
            {question === "correct" && <Button type="button" size="sm" variant="outline" className="text-foreground disabled:opacity-100" disabled={saving} onClick={() => setWrong(true)}>Something's wrong</Button>}
            {option("Not sure", "not_sure")}
          </>
        )}
      </div>
      {failed && <p role="alert" className="text-sm font-medium text-destructive">Your answer wasn't saved. Please try again.</p>}
    </div>
  );
};

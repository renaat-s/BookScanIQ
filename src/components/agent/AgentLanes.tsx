import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useAgentAssist } from "@/contexts/AgentAssistContext";
import { LANES, amountOf, briefing, dateOf, nameOf, type AgentItem, type Lane } from "@/lib/agent-assist";
import { cn } from "@/lib/utils";
import { AgentActivity } from "./AgentActivity";
import { AgentGlyph } from "./AgentGlyph";
import { AgentMark, AgentQuestion } from "./AgentParts";

const ORDER: Lane[] = ["needs_you", "quick_look", "ready", "done"];
const SHOWN = 20;

const LaneRow = ({ item, onSaved }: { item: AgentItem; onSaved: (message: string) => void }) => {
  const { undo } = useAgentAssist();
  const [asked, setAsked] = useState(false);
  const [failed, setFailed] = useState(false);
  const when = dateOf(item.doc.document_date);
  return (
    <Card className="space-y-3 border-border bg-card p-4 text-foreground">
      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <span className="min-w-0 break-words font-medium">{nameOf(item.doc)}</span>
          <span className="font-semibold tabular-nums">{amountOf(item)}</span>
        </div>
        <p className="text-sm text-muted-foreground">{[when ?? "No date", item.doc.refund ? "refund, counted as income" : item.doc.entry_type].filter(Boolean).join(", ")}</p>
        <AgentMark item={item} />
      </div>
      {item.question && (item.asking || asked) && <AgentQuestion key={item.question} item={item} onSaved={(message) => { setAsked(false); onSaved(message); }} />}
      <div className="flex flex-wrap gap-2 empty:hidden">
        {item.question && !item.asking && !asked && <Button type="button" size="sm" variant="outline" className="text-foreground" onClick={() => setAsked(true)}>Check it now</Button>}
        {item.answered && (
          <Button type="button" size="sm" variant="ghost" className="text-foreground"
            onClick={async () => { const done = await undo(item); setFailed(!done); if (done) onSaved("Your answer was taken back."); }}>
            Undo my answer
          </Button>
        )}
      </div>
      {failed && <p role="alert" className="text-sm font-medium text-destructive">That couldn't be undone. Please try again.</p>}
    </Card>
  );
};

/** The checked documents, sorted by how much they need the user. Shown only while AgentAssist is on. */
export const AgentLanes = () => {
  const { showing, items } = useAgentAssist();
  const [picked, setPicked] = useState<Lane | null>(null);
  const [all, setAll] = useState(false);
  const [message, setMessage] = useState("");
  const status = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (message) status.current?.focus(); }, [message]);
  if (!showing) return null;
  const by = (lane: Lane) => items.filter((i) => i.lane === lane);
  const lane = picked ?? ORDER.find((l) => by(l).length) ?? "needs_you";
  const list = by(lane);
  return (
    <section aria-labelledby="agent-lanes-title" className="mb-8 space-y-4">
      <div>
        <h3 id="agent-lanes-title" className="text-lg font-semibold text-foreground">Checked by AgentAssist</h3>
        <p className="text-sm text-muted-foreground">Answers here are notes for AgentAssist. They never approve or export a document by themselves.</p>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
        {ORDER.map((l) => (
          <button key={l} type="button" aria-pressed={l === lane} onClick={() => { setPicked(l); setAll(false); setMessage(""); }}
            className={cn("rounded-md border px-3 py-2 text-sm font-medium", l === lane ? "bg-ink border-transparent text-white" : "border-input bg-card text-foreground hover:bg-secondary")}>
            {LANES[l].title} ({by(l).length})
          </button>
        ))}
      </div>
      <p className="text-sm text-foreground">{LANES[lane].about}</p>
      <p ref={status} role="status" tabIndex={-1} className={cn("text-sm outline-none", message && "rounded-md agent-canary p-3")}>{message}</p>
      {list.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">Nothing here.</p>
        : list.slice(0, all ? undefined : SHOWN).map((i) => <LaneRow key={i.doc.id} item={i} onSaved={setMessage} />)}
      {!all && list.length > SHOWN && <Button type="button" variant="outline" className="text-foreground" onClick={() => setAll(true)}>Show all {list.length}</Button>}
    </section>
  );
};

/** On the dashboard: what it is doing, what it checked and whether anything needs an answer. */
export const AgentBriefing = () => {
  const { showing, state, items, questions, setOpen } = useAgentAssist();
  if (!showing) return null;
  const report = briefing(items, Date.now() - 7 * 864e5), { checked, checks } = report;
  const title = state === "working" ? "I'm working through a scan" : questions.length ? `I need ${questions.length === 1 ? "an answer" : "a few answers"} from you` : "I'm standing by";
  const figures: [string, number][] = [["Read twice", report.twice], ["Need you", report.needsYou], ["Quick look", report.quickLook], ["Ready", report.ready]];
  return (
    <section aria-label="AgentAssist briefing" data-state={state} className="dark agent-surface agent-deck overflow-hidden rounded-xl lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
      <div className="flex flex-col justify-between gap-6 p-5 sm:p-7">
        <div className="flex flex-col items-start gap-5 sm:flex-row sm:gap-7">
          <AgentGlyph state={state} className="h-16 w-16 sm:h-24 sm:w-24" />
          <div className="min-w-0">
            <p className="text-sm font-medium text-muted-foreground">AgentAssist, your AI agent</p>
            <h2 className="mt-1 text-2xl font-semibold leading-tight">{title}</h2>
            <p className="mt-2 max-w-[36em]">
              {checked ? `In the last 7 days I ran ${checks} ${checks === 1 ? "check" : "checks"} on ${checked} ${checked === 1 ? "document" : "documents"}. ` : "I'll check each new document as it's scanned or uploaded. "}
              {questions.length ? `${questions.length} ${questions.length === 1 ? "needs" : "need"} an answer from you.` : checked ? "Nothing needs an answer from you." : ""}
            </p>
            <button type="button" data-agent-button onClick={() => setOpen(true)} className="agent-canary agent-canary-button mt-4 rounded-md px-4 py-2.5 text-sm font-semibold">{questions.length ? "Answer" : "Open report"}</button>
          </div>
        </div>
        {checked > 0 && (
          <dl className="agent-figures grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
            {figures.map(([label, n]) => (
              <div key={label} className="flex flex-col-reverse">
                <dt className="text-sm text-muted-foreground">{label}</dt>
                <dd className="text-xl font-semibold tabular-nums">{n}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
      {items.length > 0 && (
        <div className="agent-side p-5 text-sm sm:px-7 sm:py-6">
          <h3 className="mb-3 text-sm font-semibold">Latest work</h3>
          <AgentActivity items={items} count={3} />
        </div>
      )}
    </section>
  );
};

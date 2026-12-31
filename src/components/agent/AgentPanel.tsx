import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { useAgentAssist } from "@/contexts/AgentAssistContext";
import { useIsMobile } from "@/hooks/use-mobile";
import { briefing, nameOf, type AgentItem } from "@/lib/agent-assist";
import { AgentActivity } from "./AgentActivity";
import { AgentGlyph } from "./AgentGlyph";
import { AgentQuestion, AgentWhy } from "./AgentParts";

const WEEK = 7 * 864e5;
const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;

/** Opens from the header button: the switch, one question at a time, and what was checked. */
const AgentPanel = () => {
  const { state, showing, items, questions, exportsUnheld, open, setOpen, setOn, undo, retry } = useAgentAssist();
  const mobile = useIsMobile();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<{ message: string; id: string } | null>(null);
  const [why, setWhy] = useState(false);
  const outcome = useRef<HTMLParagraphElement>(null);

  const next = questions[0] as AgentItem | undefined;
  const last = said && items.find((i) => i.doc.id === said.id);
  const report = briefing(items, Date.now() - WEEK);

  // On a phone the panel covers the page, so going somewhere closes it.
  useEffect(() => { if (mobile) setOpen(false); }, [pathname, mobile, setOpen]);
  useEffect(() => { setWhy(false); }, [next?.doc.id]);
  useEffect(() => { if (!open) { setSaid(null); setError(null); } }, [open]);
  // The buttons just pressed are gone, so keep the keyboard's place.
  useEffect(() => { if (said) outcome.current?.focus(); }, [said]);

  const toggle = async (on: boolean) => {
    setSwitching(true);
    setError(null);
    setSaid(null);
    if (!(await setOn(on))) setError(`AgentAssist wasn't switched ${on ? "on" : "off"}. Please try again.`);
    setSwitching(false);
  };
  const goToReview = () => {
    navigate("/dashboard?tab=review");
    if (mobile) setOpen(false);
  };

  return (
    <Sheet open={open} onOpenChange={setOpen} modal={mobile}>
      <SheetContent
        side="right"
        onInteractOutside={(e) => { if (!mobile || (e.target as HTMLElement).closest?.("[data-agent-button]")) e.preventDefault(); }}
        onCloseAutoFocus={(e) => { e.preventDefault(); document.querySelector<HTMLElement>("header [data-agent-button]")?.focus(); }}
        className="dark agent-surface agent-panel w-full space-y-6 overflow-y-auto border-l sm:max-w-[26rem] md:top-[69px] md:h-auto"
      >
        <div className="flex items-center gap-4 pr-8">
          <AgentGlyph state={state} className="h-16 w-16" />
          <div className="min-w-0 flex-1">
            <SheetTitle>AgentAssist</SheetTitle>
            <SheetDescription>
              {state === "problem" ? "I can't check right now." : state === "off" ? "Off. I'm not checking anything."
                : state === "silent" ? "Checking silently. Results are saved but not shown." : "On. I check and explain. You approve."}
            </SheetDescription>
          </div>
          {state !== "problem" && (
            <Switch checked={showing} disabled={switching} onCheckedChange={(on) => void toggle(on)} aria-label="AgentAssist" className="disabled:opacity-100" />
          )}
        </div>

        {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}

        {state === "problem" && (
          <div className="space-y-3 text-sm">
            <p>AgentAssist couldn't be reached, so nothing here would be up to date. Your scans and documents aren't affected.</p>
            <Button type="button" size="sm" variant="outline" className="text-foreground" onClick={retry}>Try again</Button>
          </div>
        )}

        {state === "off" && (
          <p className="text-sm">
            Scans and exports carry on as usual. When you switch AgentAssist on, it saves what was read from each new document, a few short quotes from it and the
            check results, so it can show you why something needs a look.
          </p>
        )}
        {(state === "off" || state === "silent") && (
          <p className="text-sm">
            While it's on, the text of each new document, or the photo if you uploaded one, is also sent to Anthropic, whose AI reads it a second time.{" "}
            <Link to="/privacy" className="font-medium text-primary underline underline-offset-4">Privacy policy</Link>
          </p>
        )}

        {state === "silent" && (
          <div className="space-y-3 text-sm">
            <p>Switch it on to see the results and answer questions.</p>
            <Button type="button" size="sm" variant="outline" className="text-foreground disabled:opacity-100" disabled={switching} onClick={() => void toggle(false)}>Stop checking</Button>
          </div>
        )}

        {showing && (
          <>
            <section aria-labelledby="agent-needs" className="space-y-3">
              <h3 id="agent-needs" className="font-semibold">{questions.length ? `Needs you (${questions.length})` : "No questions for you"}</h3>
              <div aria-live="polite">
                {said && (
                  <div className="rounded-md agent-canary p-3 text-sm">
                    <p ref={outcome} tabIndex={-1} className="outline-none">{said.message}</p>
                    {last?.answered && (
                      <button type="button" className="mt-1 font-medium underline underline-offset-4"
                        onClick={async () => { if (await undo(last)) setSaid(null); else setError("That couldn't be undone. Please try again."); }}>
                        Undo<span className="sr-only"> my answer about {nameOf(last.doc)}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
              {next && (
                <div className="space-y-3">
                  <AgentQuestion key={`${next.doc.id}:${next.question}`} item={next} onSaved={(message, item) => { setError(null); setSaid({ message, id: item.doc.id }); }} />
                  <Button type="button" variant="link" size="sm" className="h-auto p-0" aria-expanded={why} onClick={() => setWhy(!why)}>{why ? "Hide why" : "Why am I being asked?"}</Button>
                  {why && <AgentWhy item={next} />}
                </div>
              )}
              {!next && !said && <p className="text-sm text-muted-foreground">I'll ask here when something is missing or doesn't match.</p>}
            </section>

            {items.length > 0 && (
              <section aria-labelledby="agent-latest" className="border-t pt-5 text-sm">
                <h3 id="agent-latest" className="mb-3 text-base font-semibold">Latest work</h3>
                <AgentActivity items={items} count={5} />
              </section>
            )}

            <section aria-labelledby="agent-report" className="space-y-1 border-t pt-5 text-sm">
              <h3 id="agent-report" className="text-base font-semibold">Last 7 days</h3>
              {state === "working" && <p className="font-medium">A scan is running. New results appear when it finishes.</p>}
              <p>{plural(report.checked, "document")} checked{report.checks > 0 && <>, {plural(report.checks, "check")} run</>}</p>
              {report.checked > 0 && (
                <>
                  <p>{report.needsYou} {report.needsYou === 1 ? "needs" : "need"} you</p>
                  <p>{report.quickLook} worth a quick look</p>
                  {report.ready > 0 && <p>{report.ready} ready to approve</p>}
                  {report.copies > 0 && <p>{plural(report.copies, "possible copy", "possible copies")}</p>}
                  {report.done > 0 && <p>{report.done} you've checked</p>}
                </>
              )}
              <Button type="button" size="sm" className="!mt-3" onClick={goToReview}>See all in Review</Button>
            </section>

            {exportsUnheld && (
              <section className="space-y-1 border-t pt-4 text-sm">
                <h3 className="font-semibold">Your review queue is off</h3>
                <p>Documents can go to Xero or QuickBooks before you've looked at them. To approve each one first, turn on “Hold new documents for review” in Review.</p>
              </section>
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
};

export default AgentPanel;

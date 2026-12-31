import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import { AgentGlyph, CheckStrip } from "@/components/agent/AgentGlyph";
import type { AgentCheck } from "@/lib/agent-assist";

const jobs = [
  { title: "Asks when it isn't sure", body: "A different AI reads the text or photo a second time. If the two readings differ, you get one short question with answers to tap." },
  { title: "Watches for changed bank details", body: "You're warned when a supplier's invoice shows a different bank account, or comes from an address that only looks like theirs." },
  { title: "Finds missing receipts", body: "It lists spending in Xero or QuickBooks with no receipt attached, and searches your Gmail for it when you ask. From the Solo plan." },
  { title: "Checks what reached your accounts", body: "It compares each entry sent to Xero or QuickBooks with your document, and tells you if something was changed or removed there. From the Solo plan." },
  { title: "Packs up the month", body: "One download for your accountant: a spreadsheet of the month's entries, the documents, and a list of anything still open." },
];

const EXAMPLE: AgentCheck[] = Array.from({ length: 12 }, (_, i) => ({ id: String(i), reason: "", result: i === 10 ? "fail" : "pass" }));

/** An example of the question AgentAssist asks. Decorative, so not focusable. */
const Example = () => (
  <figure className="dark agent-surface rounded-xl p-5 shadow-elegant sm:p-7">
    <div className="flex items-center gap-5">
      <AgentGlyph state="on" className="h-20 w-20 sm:h-24 sm:w-24" />
      <div>
        <p className="text-xl font-semibold">AgentAssist</p>
        <p className="agent-button-state font-medium">1 question for you</p>
      </div>
    </div>
    <div className="mt-6 flex items-baseline justify-between gap-4">
      <p className="font-semibold">Larkfield Print Co.</p>
      <p className="font-semibold tabular-nums">£184.80</p>
    </div>
    <p className="mt-1 flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground"><CheckStrip checks={EXAMPLE} /> 11 of 12 checks passed</p>
    <p className="agent-says mt-4">The bank details have changed. This document shows an account ending 4471, and earlier ones ended 2086. Is it genuine?</p>
    <div className="mt-4 flex flex-wrap gap-3 text-sm font-medium" aria-hidden="true">
      <span className="rounded-md border border-input px-4 py-2">I checked, it's genuine</span>
      <span className="rounded-md border border-input px-4 py-2">It looks wrong</span>
    </div>
    <figcaption className="mt-5 text-sm text-muted-foreground">Example of a warning from AgentAssist</figcaption>
  </figure>
);

/** The pricing page links here. The page changes without a reload, so the browser doesn't jump by itself. */
const AgentAssistSection = () => {
  const section = useRef<HTMLElement>(null);
  useEffect(() => { if (window.location.hash === "#agentassist") section.current?.scrollIntoView(); }, []);
  return (
    <section ref={section} id="agentassist" className="container mx-auto max-w-6xl px-4 py-20 sm:px-6 lg:py-28">
      <div className="grid items-center gap-12 lg:grid-cols-2 lg:gap-20">
        <div>
          <h2 className="text-3xl font-semibold leading-[1.1] sm:text-[2.75rem]">Meet AgentAssist, your bookkeeping AI agent.</h2>
          <p className="mt-5 max-w-[34em] text-lg text-muted-foreground">
            Switch it on and it checks new documents against what was read from them, then asks you about anything that
            doesn't add up. It explains why, in plain words.
          </p>
          <p className="mt-4 max-w-[34em] text-lg text-muted-foreground">
            It doesn't approve documents or make payments. Those decisions stay with you.
          </p>
        </div>
        <Example />
      </div>
      <ul className="mt-14 grid border-t md:grid-cols-2 md:gap-x-16">
        {jobs.map((j) => (
          <li key={j.title} className="border-b py-6">
            <h3 className="text-xl leading-snug">{j.title}</h3>
            <p className="mt-1.5 max-w-[34em] text-muted-foreground">{j.body}</p>
          </li>
        ))}
        <li className="border-b py-6">
          <h3 className="text-xl leading-snug">Off until you switch it on</h3>
          <p className="mt-1.5 max-w-[34em] text-muted-foreground">
            It's included in every plan. While it's on, Anthropic's AI also reads your documents.{" "}
            <Link to="/privacy" className="font-medium text-primary underline underline-offset-4">How we handle your data</Link>
          </p>
        </li>
      </ul>
    </section>
  );
};

export default AgentAssistSection;

import { LANES, amountOf, nameOf, type AgentItem } from "@/lib/agent-assist";
import { CheckStrip } from "./AgentGlyph";

const when = (iso: string) => {
  const at = new Date(iso), minutes = Math.floor((Date.now() - at.getTime()) / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} hr ago`;
  return at.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};
export const passedText = (item: AgentItem) => {
  const made = item.checks.filter((c) => c.result !== "not_run");
  return `${made.filter((c) => c.result === "pass").length} of ${made.length} checks passed`;
};

/** The newest documents it checked, from the saved results. */
export const AgentActivity = ({ items, count }: { items: AgentItem[]; count: number }) => (
  <ul className="agent-feed">
    {[...items].sort((a, b) => (a.checkedAt < b.checkedAt ? 1 : -1)).slice(0, count).map((item) => (
      <li key={item.doc.id} data-lane={item.lane}>
        <div className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 truncate font-medium">{nameOf(item.doc)}</span>
          <span className="shrink-0 tabular-nums">{amountOf(item)}</span>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
          <CheckStrip checks={item.checks} />
          <span>{passedText(item)}</span>
        </div>
        <p className="mt-0.5 text-muted-foreground"><span className="font-medium text-foreground">{LANES[item.lane].title}</span>, checked {when(item.checkedAt).replace(/^J/, "j")}</p>
      </li>
    ))}
  </ul>
);

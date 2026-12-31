import type { AgentCheck, AgentState } from "@/lib/agent-assist";
import { cn } from "@/lib/utils";

/**
 * AgentAssist's face: a ball of printed dots, like the halftone on a paper form. The dots rearrange to show
 * what it is doing, so its state can be seen without reading. Always shown beside the same state in words.
 */
const SIZE = 7, MIDDLE = 3;
const CELLS = Array.from({ length: SIZE * SIZE }, (_, i) => ({ x: i % SIZE, y: Math.floor(i / SIZE) }))
  .map((c) => ({ ...c, far: Math.hypot(c.x - MIDDLE, c.y - MIDDLE) }))
  .filter((c) => c.far < 3.7);
const ASKING = ["..###..", ".#...#.", ".....#.", "...##..", "...#...", ".......", "...#..."];
const STUCK = ["...#...", "...#...", "...#...", "...#...", "...#...", ".......", "...#..."];

const sizeOf = (state: AgentState, { x, y, far }: { x: number; y: number; far: number }) => {
  const picture = state === "questions" ? ASKING : state === "problem" ? STUCK : null;
  if (picture) return picture[y][x] === "#" ? 1 : 0.3;
  if (state === "off") return 0.34;
  if (state === "silent") return far < 1.5 ? 0.7 : 0.34;
  if (state === "working") return 0.72;
  return 1 - far * 0.19;
};

export const AgentGlyph = ({ state, className }: { state: AgentState; className?: string }) => (
  <svg viewBox="0 0 70 70" aria-hidden="true" focusable="false" data-state={state} className={cn("agent-glyph shrink-0", className)}>
    {CELLS.map((c) => {
      const size = sizeOf(state, c);
      return (
        <circle key={`${c.x}${c.y}`} cx={c.x * 10 + 5} cy={c.y * 10 + 5} r="4.6" data-lit={size > 0.5 || undefined}
          style={{ transform: `scale(${size})`, "--far": c.far.toFixed(2), "--row": c.y } as React.CSSProperties} />
      );
    })}
  </svg>
);

/** One mark for each check made on a document. The words beside it say the same thing. */
export const CheckStrip = ({ checks, className }: { checks: AgentCheck[]; className?: string }) => (
  <span aria-hidden="true" className={cn("agent-strip", className)}>
    {checks.map((c, i) => <i key={c.id} data-result={c.result} style={{ "--i": i } as React.CSSProperties} />)}
  </span>
);

// What AgentAssist shows: lanes, questions and wording, plus the contrast of every colour pair it uses. Usage: node agent-screen.cjs
const fs = require("fs"), path = require("path"), repo = path.join(__dirname, "../../.."), esbuild = require(path.join(process.env.TOOLS || path.join(repo, "node_modules"), "esbuild"));
const { outputFiles } = esbuild.buildSync({ entryPoints: [path.join(repo, "src/lib/agent-assist.ts")], bundle: true, write: false, format: "cjs", platform: "node", alias: { "@": path.join(repo, "src") } });
const m = { exports: {} }; new Function("module", "exports", outputFiles[0].text)(m, m.exports);
const A = m.exports;
let failed = 0, n = 0;
const ok = (name, pass, got) => { n++; if (!pass) failed++; console.log(pass ? "PASS" : "FAIL", name, pass ? "" : JSON.stringify(got)); };

const DOC = { id: "d", drive_file_id: "f", vendor: "Shop", invoice_number: "1", amount: 10, currency: "GBP", document_date: "2026-12-01", entry_type: "expense", refund: false, filename: "a.pdf", last_seen_at: "2026-12-27T10:00:00Z" };
const PASS = ["amount", "currency", "date", "supplier", "tax", "kind", "duplicate", "history", "instructions", "second_read"];
let clock = 0; const at = () => new Date(Date.UTC(2026, 11, 27) + ++clock * 1000).toISOString();
const item = (doc = {}, bad = {}, answers = [], exports = []) => {
  const d = { ...DOC, ...doc };
  return A.buildItems({ documents: [d], answers: answers.map(([question, answer, about]) => ({ document_id: "d", question, answer, about: about ?? A.readingOf(d), created_at: at() })), exports,
    decisions: [{ document_id: "d", lane: "x", evidence: {}, created_at: at(), checks: PASS.map((id) => ({ id, result: bad[id] ?? "pass", reason: id + " reason" })) }] })[0];
};
const see = (i) => `${i.lane}/${i.question}/${i.asking}`;
const is = (name, i, want) => ok(name, see(i) === want, [see(i), want]);

is("everything passed", item(), "ready/correct/false");
is("no second reading yet: never Ready", item({}, { second_read: "not_run" }), "quick_look/correct/false");
is("the second reading differs: asked", item({}, { second_read: "fail" }), "needs_you/correct/true");
ok("and the question says what it found", / second_read reason Is my reading right\?$/.test(A.questionText(item({}, { second_read: "fail" }))) && / I couldn't find the date\. second_read reason Is the rest right\?$/.test(A.questionText(item({ document_date: null }, { date: "fail", second_read: "unclear" }))) && /“Shop”\. second_read reason Is it a receipt/.test(A.questionText(item({ amount: null }, { amount: "fail", second_read: "unclear" }))) && !/second_read/.test(A.questionText(item({}, { second_read: "not_run" }))), A.questionText(item({}, { second_read: "fail" })));
is("once answered, it is settled", item({}, { second_read: "fail" }, [["correct", "yes"]]), "done/null/false");
is("unclear isn't asked about", item({}, { history: "unclear" }), "quick_look/correct/false");
is("a missing date is asked about", item({ document_date: null }, { date: "fail" }), "needs_you/correct/true");
const noCurrency = [{ currency: null }, { currency: "fail" }];
is("a missing currency gets its own question", item(...noCurrency), "needs_you/currency/true");
is("answering it settles it", item(...noCurrency, [["currency", "GBP"]]), "ready/correct/false");
ok("and the amount then shows it", /10\.00/.test(A.amountOf(item(...noCurrency, [["currency", "GBP"]]))) && A.amountOf(item(...noCurrency, [["currency", "GBP"]])) !== "10.00", "");
is("an answer given in the export list counts too", item(...noCurrency, [], [{ drive_file_id: "f", decision_currency: "GBP" }]), "ready/correct/false");
is("not sure: stays, and isn't asked again", item(...noCurrency, [["currency", "not_sure"]]), "needs_you/currency/false");
is("taking an answer back asks again", item(...noCurrency, [["currency", "GBP"], ["currency", "undone"]]), "needs_you/currency/true");
is("changing your mind: the latest counts", item({}, { date: "fail" }, [["correct", "date"], ["correct", "undone"], ["correct", "yes"]]), "done/null/false");
is("a different reading is asked about again", item({}, { date: "fail" }, [["correct", "yes", "old"]]), "needs_you/correct/true");
is("possible copy", item({}, { duplicate: "fail" }), "needs_you/duplicate/true");
is("a copy is settled", item({}, { duplicate: "fail" }, [["duplicate", "same"]]), "done/null/false");
is("a separate purchase drops that problem only", item({}, { duplicate: "fail", date: "fail" }, [["duplicate", "separate"]]), "needs_you/correct/true");
is("nothing readable", item({ amount: null, currency: null }, { amount: "fail", currency: "fail" }), "needs_you/unreadable/true");
is("not needed", item({ amount: null }, { amount: "fail" }, [["unreadable", "not_needed"]]), "done/null/false");
// A payment confirmation whose invoice is already here
const SAYS = "This looks like the confirmation for your £18.00 document from Shop, so there's nothing to add.";
const confirmation = (answers = [], bad = {}) => { const d = { ...DOC, amount: null, currency: null, document_date: null }; return A.buildItems({ documents: [d], exports: [], answers: answers.map(([question, answer]) => ({ document_id: "d", question, answer, about: A.readingOf(d), created_at: at() })),
  decisions: [{ document_id: "d", lane: "x", evidence: { confirms: { value: "f2", quote: null } }, created_at: at(), checks: [{ id: "confirmation", result: "unclear", reason: SAYS }, ...PASS.map((id) => ({ id, result: bad[id] ?? (["amount", "currency", "date"].includes(id) ? "unclear" : "pass"), reason: id + " reason" }))] }] })[0]; };
is("a confirmation isn't asked about", confirmation(), "quick_look/unreadable/false");
ok("it says why there is nothing to add", confirmation().reason === SAYS && A.questionText(confirmation()) === SAYS + " Is that right?", [confirmation().reason, A.questionText(confirmation())]);
is("agreeing settles it", confirmation([["unreadable", "not_needed"]]), "done/null/false");
ok("an earlier \"I'll add it\" now comes with a warning", /adding this one yourself\. But check first: this looks like/.test(confirmation([["unreadable", "adding"]]).reason) && item({ amount: null }, { amount: "fail" }, [["unreadable", "adding"]]).reason === "You're adding this one yourself.", confirmation([["unreadable", "adding"]]).reason);
is("text aimed at an AI is still asked about", confirmation([], { instructions: "fail" }), "needs_you/unreadable/true");
ok("a figure without a currency is never given one", A.amountOf(item(...noCurrency)) === "10.00", A.amountOf(item(...noCurrency)));
ok("the reason shown is the problem, not the smaller doubt", item({}, { history: "unclear", date: "fail" }).reason === "date reason" && item({}, { history: "unclear", tax: "unclear" }).reason === "tax reason", "");
ok("a missing date is said, not invented", /couldn't find the date\. Is the rest right\?/.test(A.questionText(item({ document_date: null }, { date: "fail" }))), A.questionText(item({ document_date: null }, { date: "fail" })));
ok("a refund is described as income", /a refund, counted as income\. Is that right\?/.test(A.questionText(item({ refund: true, entry_type: "income" }, { kind: "fail" }))), "");
ok("a currency answer is said to reach Analytics, but not the sheet", [0, 2].every((n) => /in Analytics too/.test(A.afterAnswer(item(), "currency", "USD", n))) && /sheet hasn't been changed/.test(A.afterAnswer(item(), "currency", "USD", 0)), "");
ok("only a real export change is promised", /nightly export/.test(A.afterAnswer(item(), "currency", "GBP", 2)) && !/export/.test(A.afterAnswer(item(), "currency", "GBP", 0)), "");
const st = (o) => A.stateOf({ problem: false, mode: "on", scanning: false, questions: 0, ...o });
ok("unreadable is a problem, never on", st({ problem: true }) === "problem" && st({ problem: true, mode: "off" }) === "problem", "");
ok("off stays off whatever else is happening", st({ mode: "off", scanning: true, questions: 3 }) === "off" && st({ mode: "anything" }) === "off", "");
ok("silent, working, questions, on", [st({ mode: "shadow" }), st({ scanning: true, questions: 1 }), st({ questions: 1 }), st({})].join() === "silent,working,questions,on" && A.stateText("questions", 1) === "1 question", "");

// Contrast: every text colour on every background AgentAssist puts it on, in both themes.
const css = fs.readFileSync(path.join(repo, "src/index.css"), "utf8");
const vars = (block) => Object.fromEntries([...block.matchAll(/--([\w-]+):\s*([\d.]+) ([\d.]+)% ([\d.]+)%/g)].map((x) => [x[1], x.slice(2, 5).map(Number)]));
const light = vars(css.slice(css.indexOf(":root"), css.indexOf(".dark {"))), dark = { ...light, ...vars(css.slice(css.indexOf(".dark {"), css.indexOf("@layer base", css.indexOf(".dark {")))) };
const rgb = ([h, s, l]) => { s /= 100; l /= 100; const f = (k) => { k = (k + h / 30) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); }; return [f(0), f(8), f(4)]; };
const lum = (c) => rgb(c).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const hover = css.match(/\.agent-canary-button:hover \{ background-color: hsl\(([\d.]+) ([\d.]+)% ([\d.]+)%\)/).slice(1).map(Number);
for (const [theme, v] of [["light", light], ["dark", dark]]) {
  const pairs = { "ink on canary": [v["paper-ink"], v["paper-canary"]], "ink on canary, hover": [v["paper-ink"], hover], "white on ink": [[0, 0, 100], v.ink], "white on the canary card's button": [[0, 0, 100], [247, 72, 42]],
    "text on card": [v.foreground, v.card], "text on page": [v.foreground, v.background], "soft text on card": [v["muted-foreground"], v.card], "soft text on page": [v["muted-foreground"], v.background],
    "text on hover": [v.foreground, v.secondary], "button hover": [v["accent-foreground"], v.accent], "links on card": [v.primary, v.card], "links on page": [v.primary, v.background], "errors on card": [v.destructive, v.card] };
  for (const [k, [a, b]] of Object.entries(pairs)) ok(`${theme}: ${k} is at least 4.5 to 1`, ratio(a, b) >= 4.5, ratio(a, b).toFixed(2));
}
// Its own dark surface, the same in both themes.
const surface = { ...dark, ...vars(css.slice(css.indexOf(".agent-surface {"), css.indexOf("}", css.indexOf(".agent-surface {")))) };
for (const on of ["background", "card", "secondary"]) for (const text of ["foreground", "muted-foreground", "primary", "destructive", "paper-canary", "paper-pink"])
  ok(`AgentAssist surface: ${text} on ${on} is at least 4.5 to 1`, ratio(surface[text], surface[on]) >= 4.5, ratio(surface[text], surface[on]).toFixed(2));
ok("every state has a short label, and none claims to be working when it isn't", ["problem", "off", "silent", "on"].every((x) => A.stateLabel(x, 0) && !/work/i.test(A.stateLabel(x, 0))) && A.stateLabel("questions", 2) === "2 questions", "");
console.log(failed ? failed + " FAILED" : `ALL PASSED (${n})`); process.exit(failed ? 1 : 0);

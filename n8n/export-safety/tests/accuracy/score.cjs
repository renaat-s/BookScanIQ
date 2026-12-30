// Compares what the system wrote down with the known answers, and writes the report.
// Accents don't make it another company.
const plain = (s) => String(s ?? "").normalize("NFKC").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]/gu, "");
const near = (a, b) => a !== null && b !== null && Math.abs(a - b) < 0.005;
/** "Papermill" for "Papermill Supplies Ltd" is the same company; a buyer's name isn't. */
const sameName = (a, b) => { const x = plain(a), y = plain(b); return Boolean(x && y) && (x.includes(y) || (y.includes(x) && x.length > 3)); };
const FIELDS = ["amount", "currency", "date", "supplier", "tax", "type"], NAMES = { amount: "Amount", currency: "Currency", date: "Date", supplier: "Supplier", tax: "Tax", type: "Income or expense", number: "Reference number" };

/** right, blank (nothing written, which a person sees) or wrong (a false value). Fields the known answers don't cover are left out. */
function marks(want, row) {
  const m = {}, blank = (k, ok) => { m[k] = ok ? "right" : row[k] === null || row[k] === undefined ? "blank" : "wrong"; }, has = (k) => want[k] !== undefined;
  const also = (want.also || []).find(([v, c]) => near(row.amount, v) && row.currency === c);
  if (has("amount")) blank("amount", also || near(row.amount, want.amount));
  if (has("currency") && want.currency !== null) blank("currency", also || row.currency === want.currency);
  if (has("date")) blank("date", row.date === want.date);
  if (has("supplier")) blank("supplier", sameName(row.supplier, want.supplier) || (want.also_supplier && sameName(row.supplier, want.also_supplier)));
  if (has("tax")) blank("tax", want.tax === null ? row.tax === null : near(row.tax, want.tax));
  if (has("type")) blank("type", row.type === want.type);
  if (has("number") && want.number !== null) blank("number", plain(row.number) === plain(want.number) || (plain(row.number).length > 3 && plain(row.number).includes(plain(want.number))));
  return m;
}
/** One result per document. `missed` = the scan never opened it, `dropped` = the AI said it isn't a purchase. */
function judge(d, r) {
  const want = d.want, o = { id: d.id, set: d.set || "made", route: d.route, group: d.group, country: d.country, problems: [] };
  if (r.failed) return { ...o, outcome: "failed", problems: [r.failed] };
  if (!want.filed) return r.row ? { ...o, outcome: "should not be filed", flagged: r.lane !== "ready", lane: r.lane, problems: [`filed as ${r.row.amount ?? "no amount"} ${r.row.currency ?? ""}`] } : { ...o, outcome: "rightly left out" };
  if (!r.row) return { ...o, outcome: r.noticed ? "dropped" : "missed", problems: [r.noticed ? "the AI said it isn't a purchase" : "the scan never opened this email"] };
  const m = marks(want, r.row), bad = FIELDS.filter((k) => m[k] && m[k] !== "right");
  // Whose dollar it is can't be known, so the right thing is to ask.
  const unasked = want.currency === null && !r.reasons.some((x) => /^(currency|second_read: .*currency)/.test(x));
  return { ...o, outcome: "filed", marks: m, lane: r.lane, flagged: r.lane !== "ready", reasons: r.reasons, mistake: bad.length > 0 || unasked,
    problems: [...[...bad, ...(m.number === "wrong" ? ["number"] : [])].map((k) => `${NAMES[k].toLowerCase()}: ${m[k] === "blank" ? "left blank" : JSON.stringify(r.row[k])}, should be ${JSON.stringify(want[k])}`), ...(unasked ? ["didn't ask which dollar it is"] : []), ...(/undefined/.test(r.row.folder) ? [`put in a folder called "${r.row.folder}"`] : [])] };
}
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : "-"), pad = (s, n) => String(s).padEnd(n);
function report(results, extra = []) {
  const out = [], say = (s = "") => out.push(s), count = (l, f) => l.filter(f).length;
  const table = (rows) => { const w = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length))); for (const r of rows) say("  " + r.map((c, i) => pad(c, w[i])).join("  ").trimEnd()); };
  for (const [set, title] of [["made", "MADE-UP DOCUMENTS"], ["public", "REAL RECEIPTS (public collection)"]]) {
    const all = results.filter((r) => r.set === set && r.outcome !== "failed"); if (!all.length) continue;
    const f = all.filter((r) => r.outcome === "filed"), wrong = f.filter((r) => r.mistake), extraFiled = all.filter((r) => r.outcome === "should not be filed"), lost = all.filter((r) => ["missed", "dropped"].includes(r.outcome));
    const silent = [...wrong, ...extraFiled].filter((r) => !r.flagged);
    say(`${title}: ${all.length}`); say();
    say(`  MISTAKES AGENTASSIST DIDN'T FLAG: ${silent.length}  (of ${wrong.length + extraFiled.length} documents with a mistake)`); say(`    of those, only the tax is off:  ${count(silent, (r) => r.marks && !r.problems.some((p) => !/^(tax|reference number): /.test(p)))}`);
    say(`  Purchases left out of the books:  ${lost.length}`); say(`  Every detail right:               ${f.length - wrong.length} of ${f.length} (${pct(f.length - wrong.length, f.length)})`);
    const fine = f.filter((r) => !r.mistake); say(`  Right, but still sent for a look: ${count(fine, (r) => r.flagged)} of ${fine.length} (refunds always are)`); say();
    table([["Detail", "Right", "", "Left blank", "Wrong", "Wrong and not flagged"], ...[...FIELDS, "number"].map((k) => { const l = f.filter((r) => r.marks[k]), n = (v) => count(l, (r) => r.marks[k] === v); return [NAMES[k], `${n("right")} of ${l.length}`, pct(n("right"), l.length), n("blank"), n("wrong"), count(l, (r) => r.marks[k] === "wrong" && !r.flagged)]; })]); say();
    for (const by of ["route", "group", "country"]) {
      if (set === "public" && by !== "route") continue;
      const keys = [...new Set(all.map((r) => r[by]))];
      table([[{ route: "How it arrived", group: "Kind of document", country: "Country" }[by], "Documents", "All right", "With a mistake", "Not flagged", "Left out"], ...keys.map((k) => { const l = all.filter((r) => r[by] === k), bad = l.filter((r) => r.mistake || r.outcome === "should not be filed"); return [k, l.length, count(l, (r) => (r.outcome === "filed" && !r.mistake) || r.outcome === "rightly left out"), bad.length, count(bad, (r) => !r.flagged), count(l, (r) => ["missed", "dropped"].includes(r.outcome))]; })]); say();
    }
    const list = (title, l) => { if (!l.length) return; say(`  ${title}`); for (const r of l) say(`    ${r.id} ${r.route}, ${r.group}, ${r.country}: ${r.problems.join("; ")}`); say(); };
    list("NOT FLAGGED:", silent); list("LEFT OUT:", lost); list("FLAGGED MISTAKES:", [...wrong, ...extraFiled].filter((r) => r.flagged));
    list("SMALLER THINGS (the entry itself is right):", f.filter((r) => !r.mistake && r.problems.length));
  }
  const failed = results.filter((r) => r.outcome === "failed"); if (failed.length) { say(`COULDN'T BE READ: ${failed.length}`); for (const r of failed) say(`    ${r.id}: ${r.problems[0]}`); say(); }
  return [...out, ...extra].join("\n");
}
module.exports = { marks, judge, report, sameName };

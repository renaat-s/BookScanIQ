// The accuracy test: documents with known answers go through the live system's own reading and checking steps, away from the live system.
// Usage: python make-documents.py (and python -I import-public.py for the real receipts), then
//   node run.cjs --cost     how much the paid run would cost (nothing is sent)
//   node run.cjs --try      a rehearsal with invented AI answers (nothing is sent)
//   node run.cjs            the paid run: asks for an OpenAI and a Claude key, hides what is typed, and never saves or prints them
//   node run.cjs --report   scores the saved answers again, for example after changing a check (nothing is sent)
// Every answer is saved as it arrives in out/accuracy/answers.json, so a run that stops carries on where it was and nothing is paid for twice.
const fs = require("fs"), path = require("path"), crypto = require("crypto"), OUT = path.join(__dirname, "../../out/accuracy"), { prepare, noticed, filed, check, live } = require("./pipeline.cjs"), { judge, report } = require("./score.cjs");
const mode = process.argv[2] || "--paid", LIMIT = Number(process.env.LIMIT || 1), TODAY = "2026-12-30";
if (!["--paid", "--cost", "--try", "--report"].includes(mode)) { console.error("Unknown option: " + mode); process.exit(1); }
// Dollars per million tokens, in and out. Both models cost the same.
const PRICE = [0.1, 0.5], price = (i, o) => (i * PRICE[0] + o * PRICE[1]) / 1e6;
const read = (f) => JSON.parse(fs.readFileSync(path.join(OUT, f), "utf8")), hash = (b) => crypto.createHash("sha256").update(JSON.stringify(b)).digest("hex").slice(0, 24);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function openai(key, body) {
  for (let tries = 0; ; tries++) {
    const r = await fetch("https://api.openai.com/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + key }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
    const j = await r.json().catch(() => ({})), quota = /insufficient_quota|credit_balance_exhausted|billing_hard_limit/.test(`${j.error?.code} ${j.error?.type}`);
    if ((r.status === 429 && !quota || r.status >= 500) && tries < 8) { await wait(Math.min(30000, Math.max(1000 * (Number(r.headers.get("retry-after")) || 0), 3000 * (tries + 1)))); continue; }
    if (r.status === 401) throw Object.assign(new Error("OpenAI didn't accept that key."), { stop: true });
    if (quota) throw Object.assign(new Error("That OpenAI account has no credit left."), { stop: true });
    if (!r.ok) throw new Error(`OpenAI answered ${r.status}`);
    const m = j.choices[0].message; if (!m.content) throw new Error("OpenAI gave no answer");
    return { answer: JSON.parse(m.content), cost: price(j.usage.prompt_tokens, j.usage.completion_tokens) };
  }
}
const claudeReader = (key) => {
  const Anthropic = require(path.join(__dirname, "../../out/sdk/node_modules/@anthropic-ai/sdk")), claude = new Anthropic({ apiKey: key, maxRetries: 8, timeout: 60000 });
  return async (body) => {
    try { const a = await claude.messages.create(body); return { answer: live.readingFrom(a) || "failed", cost: price(a.usage.input_tokens, a.usage.output_tokens) }; }
    catch (e) {
      if (e instanceof Anthropic.AuthenticationError) throw Object.assign(new Error("Claude didn't accept that key."), { stop: true });
      if (/credit balance/i.test(e.message)) throw Object.assign(new Error("That Claude account has no credit left."), { stop: true });
      throw new Error(`Claude: ${e.status ?? "no connection"}`);
    }
  };
};
// Invented answers for the rehearsal: always right and copied exactly as printed, so any mistake it reports comes from the steps after the AI.
const pretend = {
  first: (d) => { const w = d.want, p = d.printed ?? { date: w.date, amount: w.amount && `${w.currency ?? "$"} ${w.amount.toFixed(2)}`, tax: w.tax && w.tax.toFixed(2) }; return { "Invoice Vendor": w.supplier ?? "X", "Invoice Number": w.number ?? null, "Invoice Category": "Miscellaneous", "Invoice Type": w.type === "income" ? "Income" : "Expense", "Invoice Date": p.date ?? null, "Invoice Vendor Text": null, "Invoice Recipient Text": null, "Invoice Total": p.amount ?? null, "Tax Amount": p.tax ?? null, "Is Financial Document": w.filed }; },
  second: (d) => { const w = d.want; return { supplier: w.supplier ?? null, amount: w.amount ?? null, currency: w.currency ?? null, date: w.date ?? null, kind: w.type === "income" ? "refund_or_credit" : "receipt", ...(d.route === "photo" ? { photo: { datePrinted: w.date ?? null, tax: w.tax ?? null, forAi: /AI/.test(d.group) } } : {}) }; },
};

(async () => {
  const docs = ["documents.json", "public.json"].filter((f) => fs.existsSync(path.join(OUT, f))).flatMap(read);
  if (!docs.length) throw new Error("There are no documents yet. Run make-documents.py first.");
  const folder = (d) => path.join(OUT, d.set === "public" ? "public" : "files"), saveTo = path.join(OUT, "answers.json"), saved = mode !== "--try" && fs.existsSync(saveTo) ? read("answers.json") : {};
  const secondBody = (d, text) => (d.route === "photo" ? live.photoRequestFor({ type: "image/jpeg", data: fs.readFileSync(path.join(folder(d), d.file)).toString("base64") }) : live.requestFor(text));

  if (mode === "--cost") {
    // Text: about 3.5 characters a token. Photos: what the earlier comparisons measured, and a cautious guess for the larger real ones.
    let first = 0, second = 0, photos = 0, todo = 0;
    for (const d of docs) {
      const { body } = prepare(d, folder(d)); if (saved["1" + hash(body)]) continue; todo++;
      if (d.route === "photo") { const large = d.set === "public"; photos++; first += price(large ? 10000 : 3500, 160); if (!saved["2" + hash(secondBody(d))]) second += large ? 0.0009 : 0.00041; } else { first += price(JSON.stringify(body).length / 3.5, 160); if (!saved["2" + hash(secondBody(d, d.text.trim()))]) second += 0.00014 + price(d.text.length / 3.5, 0); }
    }
    return console.log(`${todo} documents still to read (${photos} photos).\nFirst reader (OpenAI):  about $${first.toFixed(3)}\nSecond reader (Claude): about $${second.toFixed(3)}\nTogether:               about $${(first + second).toFixed(2)}. The run stops by itself at $${LIMIT.toFixed(2)}.`);
  }
  let first, second, spent = 0, stop = null, dirty = 0;
  if (mode === "--paid") {
    const { askForKey } = require("../compare-models.cjs");
    const a = await askForKey("OpenAI", "Thank you. Now the second key."); if (!/^sk-(?!ant-)\S{20,}$/.test(a)) throw new Error("That doesn't look like an OpenAI key (they start with sk-). Nothing was sent.");
    const b = await askForKey("Claude", "Thank you. Reading the documents now. This takes a few minutes."); if (!/^sk-ant-\S{20,}$/.test(b)) throw new Error("That doesn't look like a Claude key (they start with sk-ant-). Nothing was sent.");
    first = (d, body) => openai(a, body); const claude = claudeReader(b); second = (d, body) => claude(body);
  } else if (mode === "--try") { first = async (d) => ({ answer: pretend.first(d), cost: 0 }); second = async (d) => ({ answer: pretend.second(d), cost: 0 }); }
  const save = () => { if (mode !== "--paid") return; fs.writeFileSync(saveTo + ".new", JSON.stringify(saved)); fs.renameSync(saveTo + ".new", saveTo); };
  const once = async (which, ask, d, body) => {
    const k = which + hash(body); if (saved[k] !== undefined) return saved[k];
    if (!ask) throw new Error("no saved answer"); if (stop) throw new Error("not read: " + stop);
    if (spent >= LIMIT) { stop = `the limit of $${LIMIT.toFixed(2)} was reached`; throw new Error("not read: " + stop); }
    try { const { answer, cost } = await ask(d, body); spent += cost; if (answer !== "failed") { saved[k] = answer; if (++dirty % 20 === 0) save(); } return answer; }
    catch (e) { if (e.stop) stop = e.message; throw e; }
  };
  const results = new Array(docs.length), queue = docs.map((d, i) => [d, i]); let done = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let next; (next = queue.shift()); ) {
      const [d, i] = next;
      try {
        const seen = await noticed(d), r = { noticed: seen, row: null };
        if (seen) {
          const { body, earlier } = prepare(d, folder(d)), f = await filed(d, structuredClone(await once("1", first, d, body)), earlier);
          if (f) Object.assign(r, check(f, await once("2", second, d, secondBody(d, String(f.text || "").trim())), d.seen ?? TODAY));
        }
        results[i] = judge(d, r);
      } catch (e) { results[i] = judge(d, { failed: e.message }); }
      if (mode === "--paid" && ++done % 25 === 0) console.log(`  ${done} of ${docs.length} done`);
    }
  }));
  save();
  if (stop) console.log(`\nStopped early: ${stop}`);
  const text = report(results, mode === "--paid" ? [`Cost of this run: $${spent.toFixed(4)}`] : []), name = mode === "--try" ? "rehearsal" : "report";
  fs.writeFileSync(path.join(OUT, name + ".txt"), text + "\n"); fs.writeFileSync(path.join(OUT, name + ".json"), JSON.stringify(results, null, 1));
  console.log("\n" + text + `\n\nDone. The results are saved.`);
})().catch((e) => { console.error("\nStopped: " + e.message); process.exit(1); });

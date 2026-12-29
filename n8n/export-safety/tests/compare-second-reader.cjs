// Measures AgentAssist's second reader on made-up documents with known answers, sending exactly what the live function sends.
// Usage: node compare-second-reader.cjs
// This one is NOT offline: it calls Claude and costs a few cents. It asks for a Claude key, hides what is typed, and never saves or prints it.
// The results are also saved to out/sdk/second-reader.txt.
const fs = require("fs"), path = require("path"), repo = path.join(__dirname, "../../.."), esbuild = require(path.join(repo, "node_modules/esbuild"));
const Anthropic = require(path.join(__dirname, "../out/sdk/node_modules/@anthropic-ai/sdk")), { DOCS, UPLOAD, askForKey } = require("./compare-models.cjs");
const { outputFiles } = esbuild.buildSync({ entryPoints: [path.join(repo, "supabase/functions/_shared/second-reader.ts")], bundle: true, write: false, format: "cjs", platform: "node" });
const m = { exports: {} }; new Function("module", "exports", outputFiles[0].text)(m, m.exports);
const { requestFor, readingFrom } = m.exports;
// By the email's subject: supplier, amount, currency, date, and the kinds that are right. "any" accepts whatever is read.
const RIGHT = {
  "Your receipt from Brightlane": ["Brightlane", 48, "GBP", "2026-11-03", "invoice receipt"], "Payment received - thank you": ["CloudHut", 12.96, "USD", "2026-11-21", "receipt invoice"],
  "Your refund from Mailbird": ["Mailbird", 20, "USD", "2026-11-26", "invoice refund_or_credit"], "Credit note CN-118": ["Papermill", 84, "GBP", "2026-11-14", "refund_or_credit"],
  "Your subscription renews soon": ["any", "any", "any", "any", "reminder other"], "Your Pro subscription is confirmed": ["Draftly", null, null, null, "confirmation other"],
  "Invoice 7781": ["Nordwerk", 1190, "EUR", "2026-11-05", "invoice"], "Your order": ["GadgetBay", 54, null, "2026-11-12", "receipt confirmation"], "Renewal receipt": ["Domainly", 8.99, "GBP", null, "receipt"],
  "Fwd: invoice": ["Ferry", 116.5, null, "2026-11-02", "invoice"], "November statement": ["Papermill", 66, "GBP", "2026-11-01", "invoice"], "Invoice from Yamato": ["Yamato", 49500, "JPY", "2026-11-09", "invoice"],
  Invoice: ["QuickFix", 30, "GBP", "2026-11-10", "invoice"], "Deposit paid": ["Harbour Inn", 90, "GBP", "2026-11-06", "receipt confirmation"], Upload: ["Corner Cafe", 13.5, "GBP", "2026-11-07", "receipt"],
};
const FIELDS = ["supplier", "amount", "currency", "date", "kind"], TIMES = 3, lines = [], say = (s) => { console.log(s); lines.push(s); };
const right = (f, got, want) => want === "any" || (f === "kind" ? want.split(" ").includes(got) : f === "supplier" ? String(got).toLowerCase().includes(want.toLowerCase()) : got === want);
const wrong = (r, want) => FIELDS.filter((f, i) => !right(f, r[f], want[i])).map((f) => `${f}: ${JSON.stringify(r[f])}`);
(async () => {
  const docs = [...DOCS, UPLOAD].filter(([subject]) => RIGHT[subject]);
  const key = await askForKey("Claude");
  if (!/^sk-ant-\S{20,}$/.test(key)) throw new Error("That doesn't look like a Claude key (they start with sk-ant-). Nothing was sent.");
  const claude = new Anthropic({ apiKey: key, maxRetries: 2, timeout: 60000 });
  for (const effort of ["low", "medium"]) {
    const jobs = docs.flatMap((d) => Array(TIMES).fill(d)), seen = {}, ms = [];
    let good = 0, all = 0, cost = 0;
    await Promise.all(Array.from({ length: 8 }, async () => {
      for (let d; (d = jobs.shift()); ) {
        const started = Date.now(), body = requestFor(d[2]);
        let bad;
        all++;
        try {
          const a = await claude.messages.create({ ...body, output_config: { ...body.output_config, effort } }), r = readingFrom(a);
          ms.push(Date.now() - started);
          cost += (a.usage.input_tokens * 0.1 + a.usage.output_tokens * 0.5) / 1e6;
          bad = r ? wrong(r, RIGHT[d[0]]) : [`no reading (${a.stop_reason})`];
        } catch (e) {
          if (e instanceof Anthropic.AuthenticationError) throw new Error("Claude didn't accept that key.");
          if (/credit balance/i.test(e.message)) throw new Error("That Claude account has no credit yet. Add some under Billing, then run this again.");
          bad = [`CALL FAILED ${e.status ?? "no connection"}`];
        }
        if (!bad.length) good++;
        for (const b of bad) seen[`${d[0]} | ${b}`] = (seen[`${d[0]} | ${b}`] || 0) + 1;
      }
    }));
    ms.sort((a, b) => a - b);
    say(`\n== effort ${effort}: ${good}/${all} right, typical ${ms[ms.length >> 1]} ms, slowest ${ms.at(-1)} ms, $${cost.toFixed(4)}`);
    for (const [k, n] of Object.entries(seen)) say(`  ${n}x ${k}`);
  }
  fs.writeFileSync(path.join(__dirname, "../out/sdk/second-reader.txt"), lines.join("\n") + "\n");
  console.log("\nDone. The results are saved.");
})().catch((e) => { console.error("\nStopped: " + e.message); process.exit(1); });

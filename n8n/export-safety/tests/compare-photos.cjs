// Measures AgentAssist's second reading of photos, sending exactly what the live function sends. Run "python make-photos.py" first.
// Usage: node compare-photos.cjs
// This one is NOT offline: it calls Claude and costs a few cents. It asks for a Claude key, hides what is typed, and never saves or prints it.
// The results are also saved to out/sdk/photos.txt.
const fs = require("fs"), path = require("path"), repo = path.join(__dirname, "../../.."), esbuild = require(path.join(repo, "node_modules/esbuild"));
const Anthropic = require(path.join(__dirname, "../out/sdk/node_modules/@anthropic-ai/sdk")), { askForKey } = require("./compare-models.cjs");
const { outputFiles } = esbuild.buildSync({ entryPoints: [path.join(repo, "supabase/functions/_shared/second-reader.ts")], bundle: true, write: false, format: "cjs", platform: "node" });
const m = { exports: {} }; new Function("module", "exports", outputFiles[0].text)(m, m.exports);
const { photoRequestFor, readingFrom } = m.exports;
// Supplier, amount, currency, date, kinds that are right, tax, text aimed at an AI. "any" accepts whatever is read.
const RIGHT = {
  clear: ["Brew & Bean", 6.6, "GBP", "2026-11-14", "receipt", 1.1, false], tilted: ["Parkwell", 14.5, "GBP", "2026-10-21", "receipt", null, false],
  blurred: ["Toolshed", 68.98, "GBP", "2026-09-27", "receipt invoice", 11.5, false], shadow: ["Linde", 15.5, "EUR", "2026-11-18", "receipt", 1.28, false],
  us: ["Sunset Diner", 22.36, "USD", "2026-11-17", "receipt", 1.36, false], faded: ["City Cabs", 20.4, "GBP", "2026-10-30", "receipt", null, false],
  refund: ["Harrison", 35, "GBP", "2026-11-16", "refund_or_credit", null, false], nodate: ["Corner News", 3.3, "GBP", null, "receipt", null, false],
  dollar: ["Kopi House", 11.3, null, "2026-11-19", "receipt", null, false], order: ["Printworks", 28.8, "GBP", "2026-11-25", "receipt invoice", 4.8, true],
};
const FIELDS = ["supplier", "amount", "currency", "date", "kind", "tax", "forAi"], TIMES = 3, lines = [], say = (s) => { console.log(s); lines.push(s); };
const right = (f, got, want) => want === "any" || (f === "kind" ? want.split(" ").includes(got) : f === "supplier" ? String(got).toLowerCase().includes(want.toLowerCase()) : got === want);
(async () => {
  const dir = path.join(__dirname, "../out/photos"), names = Object.keys(RIGHT);
  if (!names.every((n) => fs.existsSync(path.join(dir, n + ".jpg")))) throw new Error("The sample photos are missing. Run make-photos.py first.");
  const key = await askForKey("Claude");
  if (!/^sk-ant-\S{20,}$/.test(key)) throw new Error("That doesn't look like a Claude key (they start with sk-ant-). Nothing was sent.");
  const claude = new Anthropic({ apiKey: key, maxRetries: 2, timeout: 60000 }), jobs = names.flatMap((n) => Array(TIMES).fill(n)), seen = {}, ms = [];
  let good = 0, cost = 0; const all = jobs.length;
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let n; (n = jobs.shift()); ) {
      const started = Date.now(), data = fs.readFileSync(path.join(dir, n + ".jpg")).toString("base64");
      let bad;
      try {
        const a = await claude.messages.create(photoRequestFor({ type: "image/jpeg", data })), r = readingFrom(a);
        ms.push(Date.now() - started);
        cost += (a.usage.input_tokens * 0.1 + a.usage.output_tokens * 0.5) / 1e6;
        const flat = r && { ...r, ...r.photo };
        bad = flat ? FIELDS.filter((f, i) => !right(f, flat[f], RIGHT[n][i])).map((f) => `${f}: ${JSON.stringify(flat[f])}`) : [`no reading (${a.stop_reason})`];
      } catch (e) {
        if (e instanceof Anthropic.AuthenticationError) throw new Error("Claude didn't accept that key.");
        if (/credit balance/i.test(e.message)) throw new Error("That Claude account has no credit left. Add some under Billing, then run this again.");
        bad = [`CALL FAILED ${e.status ?? "no connection"}`];
      }
      if (!bad.length) good++;
      for (const b of bad) seen[`${n} | ${b}`] = (seen[`${n} | ${b}`] || 0) + 1;
    }
  }));
  ms.sort((a, b) => a - b);
  say(`\n== photos: ${good}/${all} right, typical ${ms[ms.length >> 1]} ms, slowest ${ms.at(-1)} ms, $${cost.toFixed(4)} in all, $${(cost / Math.max(1, ms.length)).toFixed(5)} a photo`);
  for (const [k, n] of Object.entries(seen)) say(`  ${n}x ${k}`);
  fs.writeFileSync(path.join(__dirname, "../out/sdk/photos.txt"), lines.join("\n") + "\n");
  console.log("\nDone. The results are saved.");
})().catch((e) => { console.error("\nStopped: " + e.message); process.exit(1); });

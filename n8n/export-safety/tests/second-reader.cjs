// AgentAssist's second reading on its own, with the real Claude SDK talking to a stand-in on this computer. Usage: node second-reader.cjs
// Needs the SDK once: npm install --prefix ../out/sdk @anthropic-ai/sdk@1.25.0
const http = require("http"), path = require("path"), repo = path.join(__dirname, "../../.."), esbuild = require(path.join(process.env.TOOLS || path.join(repo, "node_modules"), "esbuild"));
const Anthropic = require(path.join(__dirname, "../out/sdk/node_modules/@anthropic-ai/sdk"));
const { outputFiles } = esbuild.buildSync({ entryPoints: [path.join(repo, "supabase/functions/_shared/second-reader.ts")], bundle: true, write: false, format: "cjs", platform: "node" });
const m = { exports: {} }; new Function("module", "exports", outputFiles[0].text)(m, m.exports);
const { requestFor, photoRequestFor, readingFrom, readAll, fingerprint } = m.exports;
let failed = 0, n = 0, reply, seen = [], busy = 0, most = 0;
const ok = (name, pass, got) => { n++; if (!pass) failed++; console.log(pass ? "PASS" : "FAIL", name, pass ? "" : JSON.stringify(got)); };
const GOOD = { supplier: "Acme", amount: 12, currency: "GBP", date: "2026-12-10", kind: "invoice" };
const say = (o, stop_reason = "end_turn") => ({ id: "m", type: "message", role: "assistant", model: "x", stop_reason, usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: typeof o === "string" ? o : JSON.stringify(o) }] });
const server = http.createServer((q, r) => { let b = ""; q.on("data", (d) => (b += d)).on("end", async () => {
  const body = JSON.parse(b); seen.push({ url: q.url, key: q.headers["x-api-key"], body }); most = Math.max(most, ++busy);
  const a = await reply(body); busy--; r.writeHead(a.status ?? 200, { "content-type": "application/json", ...(a.status ? { "x-should-retry": "false" } : {}) }); r.end(JSON.stringify(a.body ?? a));
}); });
const err = (status, message) => ({ status, body: { type: "error", error: { type: "e", message } } });
const errors = []; console.error = (...a) => errors.push(a.join(" "));
server.listen(0, "127.0.0.1", async () => {
  const claude = new Anthropic({ apiKey: "test-only", baseURL: `http://127.0.0.1:${server.address().port}`, maxRetries: 1, timeout: 25000 });
  const ask = (b, o) => claude.messages.create(b, o), docs = (k, t = "Total £12.00 secret") => new Map(Array.from({ length: k }, (_, i) => ["d" + i, t + i]));
  reply = () => say(GOOD);
  let r = await readAll(docs(1), ask);
  const b = seen[0].body;
  ok("a document is read through the official SDK", JSON.stringify(r.get("d0")) === JSON.stringify(GOOD) && seen[0].url.startsWith("/v1/messages"), [r.get("d0"), seen[0].url]);
  ok("it asks Haiku 5.5, with settings that model accepts", b.model === "claude-haiku-5-5" && b.output_config.format.type === "json_schema" && !("temperature" in b) && !("tools" in b) && b.messages.at(-1).role === "user", b);
  ok("it is never told what the first AI read", requestFor("a").system === requestFor("b").system && b.messages.length === 1 && b.messages[0].content === "<document>\nTotal £12.00 secret0\n</document>", b.messages);
  ok("every detail may be missing, and nothing is optional", b.output_config.format.schema.required.length === 5 && ["supplier", "amount", "currency", "date"].every((k) => b.output_config.format.schema.properties[k].type.includes("null")), b.output_config.format.schema);
  // Photos
  seen = []; reply = () => say({ ...GOOD, date_printed: "10/12/2026", tax: 2, text_for_ai: false });
  let loads = 0; const pic = (mark, load) => ({ mark, load: load ?? (async () => (loads++, { type: "image/jpeg", data: "/9j/AAAA" })) });
  r = (await readAll(new Map([["p", pic("m1")]]), ask)).get("p"); const pb = seen[0].body;
  ok("a photo is sent as a picture, with the question after it", pb.messages.length === 1 && pb.messages[0].content[0].source.data === "/9j/AAAA" && pb.messages[0].content[0].source.media_type === "image/jpeg" && pb.messages[0].content[1].type === "text", pb.messages);
  ok("and comes back with what the checks can't look up", r.amount === 12 && r.photo.datePrinted === "10/12/2026" && r.photo.tax === 2 && r.photo.forAi === false, r);
  ok("only photos are asked for that", b.system !== pb.system && /photo of an invoice/.test(pb.system) && pb.output_config.format.schema.required.length === 8 && !("photo" in readingFrom(say(GOOD))), pb.system);
  ok("a missing answer about AI text counts as a yes", readingFrom(say({ ...GOOD, date_printed: null, tax: null, text_for_ai: null })).photo.forAi === true, "");
  r = await readAll(new Map([["bad", pic("m2", async () => { throw new Error("secret file"); })], ["good", pic("m3")]]), ask);
  ok("a photo that can't be fetched doesn't stop the next", r.get("bad") === "failed" && r.get("good").amount === 12, [...r]);
  loads = 0; r = await readAll(new Map([["p", pic("m1")]]), null); ok("without a key no photo is fetched", loads === 0 && r.get("p") === "off", [...r]);
  ok("the same photo has the same fingerprint, unlike a text or another photo", (await fingerprint(pic("m1"))) === (await fingerprint(pic("m1"))) && new Set([await fingerprint(pic("m1")), await fingerprint(pic("m2")), await fingerprint("m1")]).size === 3, "");
  // Answers that can't be trusted
  const read = (o, stop) => readingFrom(say(o, stop));
  ok("a cut-off or refused answer is not a reading", ["max_tokens", "refusal", "tool_use"].every((s) => read(GOOD, s) === null) && read("{\"supplier\":") === null && read("null") === null && readingFrom({ stop_reason: "end_turn", content: [] }) === null, "");
  r = read({ supplier: " null ", amount: "12", currency: "£", date: "2026-02-30", kind: "Refund_Or_Credit" });
  ok("values of the wrong shape become empty", r.supplier === null && r.amount === null && r.currency === null && r.date === null && r.kind === "refund_or_credit", r);
  r = read({ ...GOOD, supplier: "A\n" + "b".repeat(300), amount: -4, currency: "gbp", kind: "banana" });
  ok("long names are cut, negatives dropped, unknown kinds set aside", r.supplier.length === 80 && !/\n/.test(r.supplier) && r.amount === null && r.currency === "GBP" && r.kind === "other", r);
  // When something goes wrong
  seen = []; most = 0; reply = async () => { await new Promise((d) => setTimeout(d, 30)); return say(GOOD); };
  r = await readAll(docs(40), ask); ok("many documents are read side by side, but never more than ten at once", [...r.values()].every((x) => x.amount === 12) && most > 3 && most <= 10, [most, seen.length]);
  for (const [status, message] of [[401, "invalid x-api-key"], [400, "Your credit balance is too low to access the Claude API"]]) { seen = []; reply = () => err(status, message); r = await readAll(docs(40), ask); ok(`stops asking after: ${message}`, [...r.values()].every((x) => x === "failed") && seen.length <= 10, seen.length); }
  reply = (q) => (/secret3$/m.test(q.messages[0].content) ? err(400, "messages: text content must be valid") : say(GOOD));
  r = await readAll(docs(20), ask); ok("one document it can't take doesn't stop the others", [...r.values()].filter((x) => x === "failed").length === 1 && r.get("d3") === "failed", [...r]);
  seen = []; let first = true; reply = () => (first ? ((first = false), { status: 529, body: { type: "error", error: { type: "overloaded_error", message: "Overloaded" } } }) : say(GOOD));
  r = await readAll(docs(3), ask); ok("a busy service leaves the document for the next scan", [...r.values()].filter((x) => x === "failed").length <= 1, [...r]);
  reply = () => new Promise((d) => setTimeout(() => d(say(GOOD)), 5000)); const t = Date.now();
  r = await readAll(docs(30), ask, { deadline: 400 }); ok("it always stops at the deadline", Date.now() - t < 1500 && [...r.values()].every((x) => x === "failed"), Date.now() - t);
  seen = []; r = await readAll(docs(2), null); ok("without a key nothing is sent", seen.length === 0 && [...r.values()].every((x) => x === "off"), [...r]);
  r = await readAll(new Map([["long", "x".repeat(100001)]]), ask); ok("a very long document isn't cut short, it is left out", r.get("long") === "too_long" && seen.length === 0, [...r]);
  ok("the log never holds a document, an answer or a key", errors.length > 3 && !errors.some((e) => /secret|£|Acme|test-only|x-api-key/.test(e)), errors);
  ok("the same text has the same fingerprint, another text another", (await fingerprint("a")) === (await fingerprint("a")) && (await fingerprint("a")) !== (await fingerprint("b")) && /^[0-9a-f]{32}$/.test(await fingerprint("a")), await fingerprint("a"));
  console.log(failed ? `${failed} FAILED` : `ALL PASSED (${n})`); server.closeAllConnections(); server.close(); process.exitCode = failed ? 1 : 0;
});

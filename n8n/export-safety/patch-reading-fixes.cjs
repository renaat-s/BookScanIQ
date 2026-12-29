// Seventh round: corrects two habits of the new AI model, right after it answers.
// Usage: node patch-reading-fixes.cjs <Worker file> <V4 file>   (copies of what is live now, sixth round installed)
// 1. It sometimes writes the word "null" instead of leaving a detail empty.
// 2. On a receipt that prints both, it may give the receipt number instead of the invoice number.
// The files contain live keys: results go to out/reading-fixes/, which git ignores.
const fs = require("fs"), path = require("path");

/** Runs inside n8n: tidies one answer. `page` is what the document reader returned for the same document, if anything. */
function tidyAnswer(answer, page) {
  if (!answer || typeof answer !== "object") return answer;
  for (const k of Object.keys(answer)) if (typeof answer[k] === "string" && /^[\s"'-]*(null|undefined|none|n\/a)[\s"'.-]*$/i.test(answer[k])) answer[k] = null;
  if (typeof answer["Invoice Number"] !== "string") return answer;
  const number = answer["Invoice Number"] = answer["Invoice Number"].trim().replace(/^#\s*/, "");
  const words = (x) => (typeof x === "string" ? x : x && typeof x === "object" ? Object.values(x).map(words).join("\n") : "");
  const plain = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const text = words(page);
  /** The different references printed right after "<name> number". */
  const printed = (name) => [...new Map([...text.matchAll(new RegExp("\\b" + name + "\\s+(?:number|no\\b\\.?|#)[\\s:|*#-]*([a-z0-9][a-z0-9/-]*)", "gi"))]
    .map((m) => m[1]).filter((n) => /\d/.test(n) && plain(n).length > 2).map((n) => [plain(n), n])).values()];
  const invoices = printed("invoice");
  if (invoices.length === 1 && plain(invoices[0]) !== plain(number) && printed("receipt").some((n) => plain(n) === plain(number))) answer["Invoice Number"] = invoices[0];
  return answer;
}
module.exports = { tidyAnswer };

if (require.main === module) {
  const [workerFile, v4File] = process.argv.slice(2);
  if (!workerFile || !v4File) throw new Error("Give the Worker and V4 files.");
  const out = path.join(__dirname, "out", "reading-fixes"), code = tidyAnswer.toString();
  fs.mkdirSync(out, { recursive: true });
  const patch = (file, name, step, edits) => {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")), wf = Array.isArray(raw) ? raw[0] : raw, p = wf.nodes.find((n) => n.name === step)?.parameters;
    if (!JSON.stringify(wf.nodes).includes("gpt-6-luna")) throw new Error(`${name}: install the sixth round first`);
    if (!p?.jsCode || p.jsCode.includes("tidyAnswer")) throw new Error(`${step}: missing or already patched`);
    for (const [from, to] of edits) {
      if (p.jsCode.split(from).length !== 2) throw new Error(`${step}: "${from}" was not found exactly once`);
      p.jsCode = p.jsCode.replace(from, () => to);
    }
    p.jsCode = code + "\n\n" + p.jsCode;
    fs.writeFileSync(path.join(out, `${name} - reading fixes.json`), JSON.stringify(raw, null, 2));
  };
  patch(workerFile, "Branch G Worker", "G15.5 Amount Normalizer", [
    ["const results = [];", "const results = [];\nlet pages = [];\ntry { pages = $('G14.7 Merge').all(); } catch (e) {}\nif (pages.length !== items.length) pages = [];"],
    ["text: cleanedExtracted", "text: tidyAnswer(cleanedExtracted, pages[i]?.json)"],
  ]);
  patch(v4File, "Invoice IQ V4", "H8 Parse Date Components", [
    ["const items = $input.all();", "const items = $input.all();\n// An upload is one file. A photo has no text of its own: the AI reads it directly.\nlet page = null;\ntry { page = items.length === 1 ? $('H5 Extract from PDF').first().json : null; } catch (e) {}"],
    ["const extracted = extractInvoicePayload(item.json);", "const extracted = tidyAnswer(extractInvoicePayload(item.json), page);"],
  ]);
  console.log("Patched copies written to", out);
}

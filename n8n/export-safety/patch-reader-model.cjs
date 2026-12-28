// Sixth round: replaces the AI model that reads documents. OpenAI shuts down gpt-4o on 14 January 2027.
// Usage: node patch-reader-model.cjs <Worker file> <V4 file>   (copies of what is live now)
// Changes only the model settings of the one reading step in each workflow. The instructions and answer format stay the same.
// The files contain live keys: results go to out/reader-model/, which git ignores.
const fs = require("fs"), path = require("path");
const OLD = '"model": "gpt-4o", "temperature": 0,';
/** Reasoning is off, which is also the only setting where temperature 0 is accepted. */
const NEW = '"model": "gpt-6-luna", "reasoning_effort": "none", "temperature": 0,';
const STEPS = { worker: "G15. Information Interpreter", v4: "H7. Information Interpreter" };
module.exports = { OLD, NEW, STEPS };

if (require.main === module) {
  const [workerFile, v4File] = process.argv.slice(2);
  if (!workerFile || !v4File) throw new Error("Give the Worker and V4 files.");
  const out = path.join(__dirname, "out", "reader-model");
  fs.mkdirSync(out, { recursive: true });
  for (const [file, step, name] of [[workerFile, STEPS.worker, "Branch G Worker"], [v4File, STEPS.v4, "Invoice IQ V4"]]) {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")), wf = Array.isArray(raw) ? raw[0] : raw;
    const p = wf.nodes.find((n) => n.name === step)?.parameters, parts = p?.jsonBody?.split(OLD);
    if (parts?.length !== 2) throw new Error(`${step}: the old model settings were not found exactly once`);
    p.jsonBody = parts.join(NEW);
    if (JSON.stringify(wf.nodes).includes("gpt-4o")) throw new Error(`${name}: another step still uses gpt-4o`);
    fs.writeFileSync(path.join(out, `${name} - reader model.json`), JSON.stringify(raw, null, 2));
  }
  console.log("Patched copies written to", out);
}

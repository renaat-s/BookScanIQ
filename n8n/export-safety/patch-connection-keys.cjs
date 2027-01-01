// Ninth round: the workflows ask the database for a customer's Google, Xero and QuickBooks keys through open_connection(), which opens locked ones.
// Usage: node patch-connection-keys.cjs <V4 file> <Sweep file>   (copies of what is live now, eighth round installed)
// Install AFTER migration 20270101120000 (it adds open_connection) and BEFORE 20270101130000 (it locks the keys).
// Only the address in five steps changes. Keys that aren't locked pass through, so it works before and after the locking.
// The files contain live keys: the results go to out/connection-keys/, which git ignores.
const fs = require("fs"), path = require("path");
const [v4File, sweepFile] = process.argv.slice(2);
if (!sweepFile) throw new Error("Give the V4 and Sweep files.");
const out = path.join(__dirname, "out/connection-keys");
fs.mkdirSync(out, { recursive: true });
const swap = (s, from, to) => { if (s.split(from).length !== 2) throw new Error("Not found exactly once: " + from); return s.replace(from, () => to); };
for (const [file, name, steps] of [
  [v4File, "Invoice IQ V4", ["G1.5 Fetch Refresh Token", "H0.1 Fetch User Tokens", "J2 Fetch User Vault", "H9.1 Fetch Stored Tokens"]],
  [sweepFile, "InvoiceIQ Approved Export Sweep", ["S3 Fetch User Tokens"]],
]) {
  const raw = JSON.parse(fs.readFileSync(file, "utf8")), w = [].concat(raw)[0];
  if (w.name !== name) throw new Error(`Expected "${name}", got "${w.name}"`);
  for (const step of steps) {
    const found = w.nodes.filter((n) => n.name === step);
    if (found.length !== 1) throw new Error("Step not found exactly once: " + step);
    const p = found[0].parameters;
    if (p.method && p.method !== "GET") throw new Error("Not a read: " + step);
    p.url = swap(swap(p.url, "/rest/v1/user_credentials?select=", "/rest/v1/rpc/open_connection?select="), "&user_id=eq.{{", "&owner={{");
  }
  // The other steps may save keys to the table, but none may read them from it.
  for (const n of w.nodes) {
    if (/rest\/v1\/user_credentials/.test(JSON.stringify(n.parameters || {})) && n.parameters.method !== "PATCH") throw new Error("Still reads the table: " + n.name);
  }
  fs.writeFileSync(path.join(out, name + " - connection keys.json"), JSON.stringify(raw, null, 2));
  console.log(name + ": changed " + steps.length);
}

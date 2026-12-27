// Quick check of the app's page-by-page reading. Usage: node lists.cjs
const path = require("path"), assert = require("assert"), root = path.join(__dirname, "../../..");
const { outputFiles } = require(path.join(root, "node_modules/esbuild")).buildSync({ entryPoints: [path.join(root, "src/lib/fetch-all.ts")], bundle: true, format: "cjs", write: false });
const m = { exports: {} }; new Function("module", "exports", outputFiles[0].text)(m, m.exports);
const { fetchAll, inGroups } = m.exports;
(async () => {
  for (const [size, requests] of [[0, 1], [999, 1], [1000, 2], [2500, 3]]) {
    const all = Array.from({ length: size }, (_, i) => i); let n = 0;
    assert.deepStrictEqual(await fetchAll(async (a, b) => (n++, { data: all.slice(a, b + 1), error: null })), all);
    assert.strictEqual(n, requests, `${size} rows`);
  }
  await assert.rejects(fetchAll(async (a) => (a ? { data: null, error: { message: "down" } } : { data: Array(1000).fill(1), error: null })), /down/);
  assert.deepStrictEqual(inGroups([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  assert.deepStrictEqual(inGroups([]), []);
  console.log("LISTS PASSED");
})().catch((e) => { console.error(e); process.exit(1); });

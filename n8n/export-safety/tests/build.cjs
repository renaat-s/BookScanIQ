// Turns a patched workflow into one that runs locally: manual start, every web address pointed at the stand-in server.
const fs = require("fs");
module.exports = function build(which, file, port, user) {
  const raw = JSON.parse(fs.readFileSync(file, "utf8")), w = Array.isArray(raw) ? raw[0] : raw;
  const code = (name, js) => ({ parameters: { jsCode: js }, type: "n8n-nodes-base.code", typeVersion: 2, position: [0, 0], id: "c" + name, name });
  const nodes = [{ parameters: {}, type: "n8n-nodes-base.manualTrigger", typeVersion: 1, position: [0, 0], id: "s", name: "Start" }], con = {};
  if (which === "sweep") con.Start = { main: [[{ node: "S1 List Users", type: "main", index: 0 }]] };
  else {
    const months = { "2026_12_December_Expense": "folDecE", "2026_12_December_Income": "folDecI" };
    const js = {
      "G1 Start Historical Backfill": `return [{json:{body:{jobId:'job1',userId:'${user}',progressWebhookUrl:'http://127.0.0.1:${port}/progress'}}}]`,
      "G1.5 Fetch Refresh Token": `return [{json:{user_id:'${user}',folder_mapping:${JSON.stringify(months)},user_spreadsheet_id:'sh',xero_tenant_id:'T',qb_realm_id:'R',xero_expense_account:'429',xero_income_account:'400',quickbooks_expense_account:'EXP',uncat_folder_id:'uncat'}}]`,
      "G1.6D Consolidate SaaS Tokens": `return [{json:{access_token:'g',xero_access_token:'x',qb_access_token:'q',new_xero_refresh_token:'XT',new_qb_refresh_token:'QT',userId:'${user}'}}]`,
      Feed: `return await this.helpers.httpRequest({url:'http://127.0.0.1:${port}/feed',json:true})`,
    };
    const chain = ["Start", ...Object.keys(js).slice(0, 3), "Feed", "G7-New [Data Pass-Through]"];
    for (const n of Object.keys(js)) nodes.push(code(n, js[n]));
    chain.slice(0, -1).forEach((n, i) => { con[n] = { main: [[{ node: chain[i + 1], type: "main", index: 0 }]] }; });
  }
  const seen = new Set(nodes.map((n) => n.name)), todo = Object.values(con).flatMap((v) => v.main.flat()).map((c) => c.node).filter((n) => !seen.has(n));
  while (todo.length) {
    const n = todo.pop();
    if (seen.has(n)) continue;
    seen.add(n);
    const nd = structuredClone(w.nodes.find((x) => x.name === n));
    if (/respond/i.test(nd.type)) Object.assign(nd, { type: "n8n-nodes-base.noOp", typeVersion: 1, parameters: {} });
    nodes.push(nd);
    if (w.connections[n]) { con[n] = w.connections[n]; for (const o of w.connections[n].main) for (const c of o || []) todo.push(c.node); }
  }
  for (const n of nodes) {
    if (n.type.endsWith("httpRequest")) {
      n.typeVersion = Math.min(n.typeVersion, 4.2);
      if (n.parameters.authentication === "genericCredentialType") n.parameters.authentication = "none";
      delete n.credentials;
      // No live key ever reaches the test copy.
      for (const h of n.parameters.headerParameters?.parameters || []) if (/secret|apikey|authorization/i.test(h.name)) h.value = "test";
      for (const p of n.parameters.bodyParameters?.parameters || []) if (/client_(id|secret)/.test(p.name)) p.value = "test";
    }
    if (n.type.endsWith(".if")) { n.typeVersion = 2.2; n.parameters.conditions.options.version = 2; }
    if (n.type.endsWith(".set") && n.typeVersion === 3) n.typeVersion = 3.2;
    if (n.type.endsWith(".merge")) n.typeVersion = 3;
    if (n.retryOnFail) { n.waitBetweenTries = 1; n.maxTries = 2; }
  }
  return JSON.stringify([{ id: "test-" + which, name: which, active: false, settings: { executionOrder: "v1" }, nodes, connections: con }])
    .replace(/https:\/\/(?!drive\.google)([a-z0-9.-]+\.(?:co|com|app|ai))(?=[\/"'\\])/g, `http://127.0.0.1:${port}/$1`);
};

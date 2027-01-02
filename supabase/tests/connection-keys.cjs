// Locks, opens and unlocks customers' connection keys in a throwaway database, using the real migrations.
// Needs PostgreSQL's tools and n8n installed globally (for its "pg"). Usage: TEST_DIR=<temporary folder> node supabase/tests/connection-keys.cjs
const { execFileSync, spawnSync } = require("child_process"), fs = require("fs"), path = require("path");
const { VAULT } = require("../../n8n/export-safety/tests/vault.cjs");
const PG = process.env.PG_BIN || "C:/Program Files/PostgreSQL/17/bin", PORT = 54420, T = path.join(process.env.TEST_DIR, "keys"), root = path.join(__dirname, "../..");
const { Pool } = require(process.env.PG_MODULE || path.join(process.env.APPDATA, "npm/node_modules/n8n/node_modules/pg"));
const A = "11111111-1111-4111-8111-111111111111", B = "22222222-2222-4222-8222-222222222222", C = "33333333-3333-4333-8333-333333333333";
let failed = 0, n = 0;
const ok = (label, pass, got) => { n++; if (!pass) failed++; console.log((pass ? "PASS " : "FAIL ") + label + (pass ? "" : " -> " + JSON.stringify(got))); };
fs.rmSync(T, { recursive: true, force: true }); fs.mkdirSync(T, { recursive: true });
execFileSync(PG + "/initdb.exe", ["-D", T + "/pg", "-U", "postgres", "-A", "trust", "-E", "UTF8", "--no-sync"], { stdio: "ignore" });
spawnSync(PG + "/pg_ctl.exe", ["-D", T + "/pg", "-o", `-p ${PORT} -c listen_addresses=127.0.0.1`, "-l", T + "/pg.log", "-w", "start"], { stdio: "ignore" });
const pool = new Pool({ connectionString: `postgres://postgres@127.0.0.1:${PORT}/postgres`, max: 1 });
const sql = async (s, a) => (await pool.query(s, a)).rows;
const fails = async (s, a) => { try { await pool.query(s, a); return ""; } catch (e) { await pool.query("rollback"); return e.message; } };
/** Runs one statement as the browser or the server would. */
const as = async (role, uid, s, a) => {
  await sql("begin");
  try { await sql(`set local role ${role}`); await sql("select set_config('test.uid', $1, true)", [uid]); const r = await sql(s, a); await sql("commit"); return r; } catch (e) { await sql("rollback"); return e.message; }
};
const COLS = "google_refresh_token g, xero_refresh_token x, quickbooks_refresh_token q";
const stored = async (id) => (await sql(`select ${COLS} from user_credentials where user_id = $1`, [id]))[0];
const opened = async (id) => (await as("service_role", "", `select ${COLS} from open_connection($1)`, [id]))[0];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const locked = (v) => /^enc:v1:[A-Za-z0-9+/=]+$/.test(v ?? "");
const file = (f) => fs.readFileSync(path.join(root, f), "utf8");

(async () => {
  try {
    await sql(`create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema extensions; ${VAULT}
      create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb, created_at timestamptz default now());
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
      create function auth.role() returns text language sql stable as $$ select current_user::text $$;
      grant usage on schema auth, public to anon, authenticated, service_role; create publication supabase_realtime;
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;`);
    const dir = "supabase/migrations/", OPEN = dir + "20270101120000_open_connection_keys.sql", LOCK = dir + "20270101130000_lock_connection_keys.sql", UNDO = "scripts/backup/unlock-connection-keys.sql";
    for (const f of fs.readdirSync(path.join(root, dir)).sort()) if (f < "20270101") { const e = await fails(file(dir + f).replace(/CREATE EXTENSION IF NOT EXISTS pg_(cron|net)[^;]*;/gi, "")); if (e && f > "202612") throw new Error(f + ": " + e); }
    await sql("insert into auth.users (id, email) values ($1,'a@test'), ($2,'b@test'), ($3,'c@test')", [A, B, C]);
    const first = { g: "1//0gGoogle-token_with/odd+signs=", x: "xero-" + "x".repeat(1500), q: "RT1-quickbooks" }, second = { g: "1//0gOther", x: null, q: null };
    await sql("insert into user_credentials (user_id, google_refresh_token, xero_refresh_token, xero_tenant_id, quickbooks_refresh_token, qb_realm_id) values ($1,$2,$3,'T',$4,'R'), ($5,$6,null,null,null,null)", [A, first.g, first.x, first.q, B, second.g]);

    console.log("-- Step 1: nothing locked yet");
    await sql(file(OPEN));
    ok("keys are still stored as they were", same(await stored(A), first));
    ok("the new way of reading gives the same keys", same(await opened(A), first) && same(await opened(B), second), await opened(B));
    ok("the other columns come along", (await as("service_role", "", "select xero_tenant_id t, qb_realm_id r, xero_connected c from open_connection($1)", [A]))[0].c === true);
    ok("an account without a row gives nothing", (await as("service_role", "", "select * from open_connection($1)", [C])).length === 0);
    await sql(file(OPEN));
    ok("running it twice keeps one vault key", (await sql("select count(*)::int c from vault.secrets where name = 'connection_key'"))[0].c === 1);

    console.log("-- Step 2: locking");
    await sql("update vault.secrets set name = 'away' where name = 'connection_key'");
    ok("without the vault key nothing is locked", /missing from the vault/.test(await fails("begin;" + file(LOCK) + ";commit;")) && same(await stored(A), first) && !(await sql("select 1 from pg_trigger where tgname = 'lock_connection_keys'")).length);
    await sql("update vault.secrets set name = 'connection_key' where name = 'away'");
    // Supabase sends a migration one statement at a time, without BEGIN and COMMIT.
    const steps = file(LOCK).match(/(?:\$\$[\s\S]*?\$\$|--[^\n]*|\/\*[\s\S]*?\*\/|[^;])+;/g), refused = [];
    for (const s of steps) { const e = await fails(s); if (e) refused.push(e); }
    ok("it installs the way Supabase runs it", steps.length === 4 && !refused.length, [steps.length, refused]);
    const now = await stored(A);
    ok("every stored key is locked", [now.g, now.x, now.q].every(locked) && locked((await stored(B)).g), now.g);
    ok("nothing readable is left in the row", !/Google-token|xero-x|RT1-/.test(JSON.stringify(await sql("select * from user_credentials"))));
    ok("the server still gets the real keys", same(await opened(A), first) && same(await opened(B), second));
    ok("missing keys stay missing", (await stored(B)).x === null && (await sql("select google_connected g, xero_connected x from user_credentials where user_id = $1", [B]))[0].x === false);
    ok("connected accounts still show as connected", same((await sql("select google_connected g, xero_connected x, quickbooks_connected q from user_credentials where user_id = $1", [A]))[0], { g: true, x: true, q: true }));
    await sql(file(LOCK));
    ok("running it twice doesn't lock twice", same(await opened(A), first));

    console.log("-- Saving keys");
    await as("authenticated", A, "select save_google_connection('fresh')");
    ok("signing in again saves a locked key", locked((await stored(A)).g) && (await opened(A)).g === "fresh", await opened(A));
    await as("authenticated", C, "select save_google_connection('brand new')");
    ok("a new customer's key is locked", locked((await stored(C)).g) && (await opened(C)).g === "brand new");
    await as("service_role", "", "update user_credentials set xero_refresh_token = 'renewed', quickbooks_refresh_token = 'renewed too' where user_id = $1", [A]);
    ok("keys renewed by the workflow are locked", locked((await stored(A)).x) && same(await opened(A), { g: "fresh", x: "renewed", q: "renewed too" }), await opened(A));
    const kept = await stored(A);
    await as("authenticated", A, "update user_credentials set business_name = 'Studio' where user_id = $1", [A]);
    ok("changing another setting leaves the keys alone", same(await stored(A), kept));
    await as("service_role", "", "update user_credentials set xero_refresh_token = xero_refresh_token where user_id = $1", [A]);
    ok("saving a locked key back doesn't lock it twice", (await opened(A)).x === "renewed");
    await as("authenticated", A, "select disconnect_provider('xero')");
    ok("disconnecting clears the key", (await stored(A)).x === null && (await sql("select xero_connected c from user_credentials where user_id = $1", [A]))[0].c === false);
    await as("service_role", "", "update user_credentials set quickbooks_refresh_token = '' where user_id = $1", [A]);
    ok("an empty key stays empty", (await opened(A)).q === "");

    console.log("-- Misuse");
    const theirs = (await stored(A)).g;
    await as("authenticated", B, "select save_google_connection($1)", [theirs]);
    ok("someone else's locked key can't be used by saving it as your own", (await opened(B)).g === theirs, await opened(B));
    await sql("alter table user_credentials disable trigger lock_connection_keys"); await sql("update user_credentials set google_refresh_token = $2, xero_refresh_token = $2 where user_id = $1", [B, theirs]);
    ok("a locked key copied into another row won't open", (await opened(B)).g === null);
    await sql("update user_credentials set xero_refresh_token = google_refresh_token where user_id = $1", [A]);
    ok("nor in another column", (await opened(A)).x === null && (await opened(A)).g === "fresh");
    await sql("update user_credentials set google_refresh_token = 'enc:v1:broken!' where user_id = $1", [B]);
    ok("a damaged key gives nothing, not an error", (await opened(B)).g === null);
    for (const role of ["anon", "authenticated"]) for (const call of [`open_connection('${A}')`, `open_connection_key('${A}','google','x')`, `lock_connection_key('${A}','google','x')`])
      ok(`${role} can't call ${call.split("(")[0]}`, /permission denied/.test(await as(role, A, `select * from ${call}`)), await as(role, A, `select * from ${call}`));
    ok("the browser still can't read the stored keys", /permission denied/.test(await as("authenticated", A, "select google_refresh_token from user_credentials")));

    console.log("-- Undo");
    ok("a key that can't be opened stops the undo", /cannot be opened/.test(await fails(file(UNDO))) && locked((await stored(A)).g));
    await sql("update user_credentials set google_refresh_token = 'b-key', xero_refresh_token = null where user_id = $1", [B]); await sql("update user_credentials set xero_refresh_token = null where user_id = $1", [A]);
    await sql(file(UNDO));
    ok("after the undo the keys are stored as before", same(await stored(A), { g: "fresh", x: null, q: "" }) && (await stored(B)).g === "b-key" && (await stored(C)).g === "brand new", await stored(A));
    ok("and the server reads them the same way", (await opened(A)).g === "fresh");
    await as("service_role", "", "update user_credentials set xero_refresh_token = 'plain' where user_id = $1", [A]);
    ok("new keys are no longer locked", (await stored(A)).x === "plain");
    await sql(file(LOCK));
    ok("it can be locked again", locked((await stored(A)).x) && (await opened(A)).x === "plain");
  } catch (e) { failed++; console.log("FAIL stopped:", e.message, e.stack.split("\n")[1]); }
  await pool.end(); spawnSync(PG + "/pg_ctl.exe", ["-D", T + "/pg", "-m", "immediate", "stop"], { stdio: "ignore" });
  console.log(failed ? failed + " FAILED" : `All ${n} passed`); process.exit(failed ? 1 : 0);
})();

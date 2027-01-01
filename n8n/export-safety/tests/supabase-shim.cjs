// The small part of supabase-js the export functions use, run as real SQL against the test database.
const { Pool } = require(process.env.PG_MODULE);
const pool = new Pool({ connectionString: process.env.TEST_DB, max: 8 });
const q = (c) => `"${c}"`;
class Query {
  constructor(table) { Object.assign(this, { table, op: "select", where: [], args: [], cols: "*", tail: "", orders: [] }); }
  arg(v) { this.args.push(v); return "$" + this.args.length; }
  /** A value to store: lists and objects go in as JSON, as supabase-js sends them. */
  val(v) { return this.arg(v && typeof v === "object" && !(v instanceof Date) ? JSON.stringify(v) : v); }
  select(cols = "*", o = {}) { this.cols = cols; this.returning = true; this.count = o.count; return this; }
  delete() { this.op = "delete"; return this; }
  gte(c, v) { return this.cmp(c, ">=", v); }
  lt(c, v) { return this.cmp(c, "<", v); }
  lte(c, v) { return this.cmp(c, "<=", v); }
  insert(v) { this.op = "insert"; this.values = [].concat(v); return this; }
  upsert(v, o) { this.op = "insert"; this.values = [].concat(v); this.conflict = o.onConflict; return this; }
  update(v) { this.op = "update"; this.values = v; return this; }
  cmp(c, o, v) { this.where.push(`${q(c)} ${o} ${this.arg(v)}`); return this; }
  eq(c, v) { return this.cmp(c, "=", v); }
  neq(c, v) { return this.cmp(c, "<>", v); }
  is(c) { this.where.push(`${q(c)} is null`); return this; }
  not(c) { this.where.push(`${q(c)} is not null`); return this; }
  in(c, v) { this.where.push(`${q(c)}::text = any(${this.arg(v.map(String))})`); return this; }
  or(s) {
    const split = (t) => { const r = []; let d = 0, b = ""; for (const ch of t) { if (ch === "(") d++; if (ch === ")") d--; if (ch === "," && !d) { r.push(b); b = ""; } else b += ch; } return [...r, b]; };
    const one = (t) => {
      if (t.startsWith("and(")) return "(" + split(t.slice(4, -1)).map(one).join(" and ") + ")";
      let m;
      if ((m = t.match(/^(\w+)\.eq\.(.+)$/))) return `${q(m[1])} = ${this.arg(m[2])}`;
      if ((m = t.match(/^(\w+)\.is\.null$/))) return `${q(m[1])} is null`;
      if ((m = t.match(/^(\w+)\.not\.is\.null$/))) return `${q(m[1])} is not null`;
      if ((m = t.match(/^(\w+)\.in\.\((.+)\)$/))) return `${q(m[1])}::text = any(${this.arg(m[2].split(","))})`;
      if ((m = t.match(/^(\w+)\.lt\.(.+)$/))) return `${q(m[1])} < ${this.arg(m[2])}`;
      throw new Error("or(): " + t);
    };
    this.where.push("(" + split(s).map(one).join(" or ") + ")"); return this;
  }
  order(c, o = {}) { this.orders.push(`${q(c)} ${o.ascending === false ? "desc" : "asc"}`); return this; }
  limit(n) { this.tail = ` limit ${n}`; return this; }
  range(a, b) { this.tail = ` limit ${b - a + 1} offset ${a}`; return this; }
  maybeSingle() { this.one = true; return this; }
  single() { this.one = true; return this; }
  async run() {
    // Like the real service: never more than 1,000 rows per request.
    if (this.op === "select" && !this.count && !/limit/.test(this.tail)) this.tail = " limit 1000";
    const t = `public.${q(this.table)}${this.call ?? ""}`;
    const filter = () => (this.where.length ? " where " + this.where.join(" and ") : "");
    let sql;
    if (this.op === "select") sql = `select ${this.cols} from ${t}${filter()}${this.orders.length ? " order by " + this.orders.join(",") : ""}${this.tail}`;
    if (this.op === "delete") sql = `delete from ${t}${filter()}`;
    if (this.op === "update") { const set = Object.entries(this.values).map(([k, v]) => `${q(k)} = ${this.val(v)}`).join(","); sql = `update ${t} set ${set}${filter()} returning ${this.returning ? this.cols : "1"}`; }
    if (this.op === "insert") {
      if (!this.values.length) return { data: [], error: null };
      const keys = Object.keys(this.values[0]);
      sql = `insert into ${t} (${keys.map(q)}) values ${this.values.map((v) => "(" + keys.map((k) => this.val(v[k])).join(",") + ")").join(",")}`;
      if (this.conflict) sql += ` on conflict (${this.conflict}) do update set ${keys.map((k) => `${q(k)} = excluded.${q(k)}`).join(",")}`;
      sql += ` returning ${this.returning ? this.cols : "1"}`;
    }
    try {
      const { rows } = await pool.query(sql, this.args);
      // Same shapes PostgREST sends: numbers as numbers, dates as text.
      const data = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k === "amount" && v !== null ? Number(v) : v instanceof Date ? (k === "entry_date" ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, "0")}-${String(v.getDate()).padStart(2, "0")}` : v.toISOString()) : v])));
      if (this.count) return { data: null, count: data.length, error: null };
      if (this.one) return data.length > 1 ? { data: null, error: { message: "multiple rows" } } : { data: data[0] ?? null, error: null };
      return { data, error: null };
    } catch (e) { return { data: null, error: { message: e.message, code: e.code } }; }
  }
  then(a, b) { return this.run().then(a, b); }
}
/** A database function that returns rows, read like a table. */
const rpc = (name, args) => { const x = new Query(name); x.call = `(${Object.entries(args).map(([k, v]) => `${q(k)} => ${x.arg(v)}`).join(", ")})`; return x; };
module.exports = { pool, createClient: () => ({ from: (t) => new Query(t), rpc, auth: { admin: { getUserById: async (id) => ({ data: { user: { id, email: "someone@test" } } }) }, getUser: async () => ({ data: { user: { id: process.env.TEST_USER } } }) } }) };

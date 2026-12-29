// Which currency a sheet row is in: what its amount says, then what the user answered. Shared, so every total agrees.

// Map currency symbols / codes found in raw sheet amount strings to ISO codes.
const SYMBOL_CURRENCY: Array<[RegExp, string]> = [
  [/£|\bGBP\b/i, "GBP"],
  [/€|\bEUR\b/i, "EUR"],
  [/\bUSD\b|\bUS\$|\$/i, "USD"],
  [/\bAUD\b/i, "AUD"],
  [/\bCAD\b/i, "CAD"],
  [/\bZAR\b|\bR\s?\d/i, "ZAR"],
  [/¥|\bJPY\b/i, "JPY"],
];

/** Detect an ISO currency code from a currency-laden string ("£6.66" -> GBP). */
export function detectCurrency(v: unknown): string | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  // Explicit ISO code wins over ambiguous symbols.
  const iso = s.match(/\b(GBP|USD|EUR|AUD|CAD|ZAR|JPY|CHF|NZD|SEK|NOK|DKK|INR)\b/i);
  if (iso) return iso[1].toUpperCase();
  for (const [re, code] of SYMBOL_CURRENCY) {
    if (re.test(s)) return code;
  }
  return null;
}

export function extractDriveFileId(v: unknown): string | null {
  if (!v) return null;
  const s = String(v);
  const m = s.match(/\/d\/([a-zA-Z0-9_-]+)/) || s.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  return m ? m[1] : null;
}

/** Every row a query finds, page by page. */
async function readAll(what: string, query: () => any): Promise<any[]> {
  const all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await query().order("id").range(from, from + 999);
    if (error) throw new Error(`${what} read error: ${error.message}`);
    all.push(...(data ?? []));
    if ((data ?? []).length < 1000) return all;
  }
}

/**
 * Currencies the user gave for documents that don't state one, by Drive file: in AgentAssist, or in the list of documents not exported.
 * An answer that was taken back, or "not sure", gives the usual currency.
 */
export async function answeredCurrencies(admin: any, userId: string, usual: string): Promise<Map<string, string>> {
  const [exports, answers] = await Promise.all([
    readAll("export answers", () => admin.from("accounting_exports").select("id, drive_file_id, decision_currency").eq("user_id", userId).not("decision_currency", "is", null)),
    readAll("answers", () => admin.from("agent_answers").select("id, document_id, answer, created_at").eq("user_id", userId).eq("question", "currency")),
  ]);
  const found = new Map<string, string>(exports.map((e) => [e.drive_file_id, e.decision_currency]));
  if (!answers.length) return found;
  const latest = new Map<string, any>();
  for (const a of answers) if (!(new Date(latest.get(a.document_id)?.created_at ?? 0) > new Date(a.created_at))) latest.set(a.document_id, a);
  const documents = await readAll("documents", () => admin.from("documents").select("id, drive_file_id").eq("user_id", userId));
  for (const d of documents) {
    const answer = latest.get(d.id)?.answer;
    if (/^[A-Z]{3}$/.test(answer ?? "")) found.set(d.drive_file_id, answer);
    else if (answer && !found.has(d.drive_file_id)) found.set(d.drive_file_id, usual);
  }
  return found;
}

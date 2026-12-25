// Decides whether one document may be posted to one platform, and records what happened.
// Every "don't know" ends in "don't post".
import {
  docKey,
  type Doc,
  type ExistingEntry,
  exportRef,
  matchExisting,
  pairKey,
  possibleRefs,
} from "./export-rules.ts";

export type Platform = "xero" | "quickbooks";
export const isPlatform = (p: unknown): p is Platform => p === "xero" || p === "quickbooks";

// deno-lint-ignore no-explicit-any
type Db = any;
// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

/** A run that stopped half way releases its documents after this long. The next run looks them up before posting. */
const CLAIM_MS = 2 * 60 * 60 * 1000;

const must = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};

async function findRecord(db: Db, userId: string, platform: Platform, d: Doc): Promise<Row | null> {
  const by = async (col: string, value: string) =>
    must(
      await db.from("accounting_exports").select("*").eq("user_id", userId).eq("platform", platform).eq(col, value).maybeSingle(),
    ) as Row | null;
  return (await by("drive_file_id", d.fileId)) ?? (await by("doc_key", docKey(d)));
}

/** Writes only if nobody else changed the row since we read it. Null = somebody did. */
async function save(db: Db, before: Row | null, values: Row): Promise<string | null> {
  if (!before) {
    const { data, error } = await db.from("accounting_exports").insert(values).select("id");
    if (error?.code === "23505") return null;
    if (error) throw new Error(error.message);
    return data[0].id;
  }
  const { data, error } = await db
    .from("accounting_exports")
    .update({ ...values, version: before.version + 1 })
    .eq("id", before.id)
    .eq("version", before.version)
    .select("id");
  if (error?.code === "23505") return null;
  if (error) throw new Error(error.message);
  return data?.[0]?.id ?? null;
}

const facts = (userId: string, platform: Platform, d: Doc, currency: string | null): Row => ({
  user_id: userId,
  platform,
  vendor: d.vendor,
  amount: d.amount,
  currency,
  entry_type: d.type,
  invoice_number: d.number,
});

export interface Decision {
  approved: boolean;
  alreadyExported: boolean;
  reason: string | null;
  recordId: string | null;
  /** Sent with the create request so a repeated request cannot create a second entry. */
  requestKey: string;
  ref: string;
  refs: string[];
  amount: string;
  currency: string;
}

export async function claimExport(
  db: Db,
  p: {
    userId: string;
    platform: Platform;
    runId: string;
    doc: Doc;
    /** Null = the document shows no currency. */
    currency: string | null;
    /** Other documents that could be the same invoice read the other way round. */
    others: Doc[];
    ledgerId?: string | null;
  },
): Promise<Decision> {
  const { userId, platform } = p;
  const rec = await findRecord(db, userId, platform, p.doc);
  // Only the scan sees the email that says "refund", so the record remembers it for the nightly export.
  const known = rec?.drive_file_id === p.doc.fileId && (rec.reason === "refund" || rec.doc_key.endsWith("|refund"));
  const doc: Doc = { ...p.doc, refund: Boolean(p.doc.refund || known) && rec?.decision !== "send" };
  const currency = p.currency ?? rec?.decision_currency ?? null;
  const numberRef = exportRef(doc.number, doc.fileId);
  // Another entry already uses this invoice number and the user said this one is separate: give it its own reference.
  const separate = rec?.status === "held" && rec.reason === "different_entry" && rec.decision === "send";
  const ref: string = separate ? `BSQ-${rec.drive_file_id.slice(-12)}` : (rec?.export_ref ?? numberRef);
  let recordId: string | null = rec?.id ?? null;
  const answer = (approved: boolean, reason: string | null, alreadyExported = false): Decision => ({
    approved,
    alreadyExported,
    reason,
    recordId,
    requestKey: `${recordId}-${p.runId}`,
    ref,
    refs: [
      ...new Set([ref, ...possibleRefs(doc.number, doc.fileId, p.ledgerId).filter((r) => r !== numberRef || !ref.startsWith("BSQ-"))]),
    ],
    amount: doc.amount === null ? "" : doc.amount.toFixed(2),
    currency: currency ?? "",
  });

  if (rec?.status === "posted") return answer(true, "posted", true);
  if (rec?.decision === "skip") return answer(false, "skip");
  const mine = rec?.claimed_by === p.runId && rec?.drive_file_id === doc.fileId;
  if (rec?.status === "posting" && !mine && Date.now() - Date.parse(rec.claimed_at) < CLAIM_MS) {
    return answer(false, "in_progress");
  }

  let hold: string | null = null;
  // Posted as it was read, a refund would become a sale or a second purchase.
  if (doc.refund) hold = "refund";
  else if (doc.amount === null) hold = "amount";
  else if (!doc.type) hold = "type";
  else if (!currency) hold = "currency";
  else if (rec?.decision !== "send" && (await readBothWays(db, { ...p, doc }))) hold = "income_or_expense";

  const values: Row = {
    ...facts(userId, platform, doc, currency),
    drive_file_id: rec?.drive_file_id ?? doc.fileId,
    doc_key: docKey(doc),
    export_ref: ref,
    status: hold ? "held" : "posting",
    reason: hold,
    detail: null,
    claimed_by: hold ? null : p.runId,
    claimed_at: hold ? null : new Date().toISOString(),
  };
  const saved = await save(db, rec, values);
  if (!saved) return answer(false, "in_progress");
  recordId = saved;
  return hold ? answer(false, hold) : answer(true, null);
}

async function readBothWays(db: Db, p: { userId: string; platform: Platform; doc: Doc; others: Doc[] }): Promise<boolean> {
  const pair = pairKey(p.doc);
  if (!pair) return false;
  const opposite = `${pair}|${p.doc.type === "income" ? "out" : "in"}`;
  const rec = must(
    await db
      .from("accounting_exports")
      .select("status, decision, drive_file_id")
      .eq("user_id", p.userId)
      .eq("platform", p.platform)
      .eq("doc_key", opposite)
      .maybeSingle(),
  ) as Row | null;
  if (rec?.decision === "skip" && rec.status !== "posted") return false;
  // A refund repeats the purchase's number and amount. That is not the purchase read the wrong way round.
  const refunds = must(
    await db
      .from("accounting_exports")
      .select("drive_file_id")
      .eq("user_id", p.userId)
      .eq("platform", p.platform)
      .eq("doc_key", `${pair}|refund`),
  ) as Row[];
  const refundFiles = new Set([...refunds.map((r) => r.drive_file_id), ...p.others.filter((o) => o.refund).map((o) => o.fileId)]);
  // An older record may still call the refund income: both are being checked at the same moment.
  if (rec && !refundFiles.has(rec.drive_file_id)) return true;
  return p.others.some((o) => docKey(o) === opposite && !refundFiles.has(o.fileId));
}

export interface PostResult {
  recordId: string;
  /** The platform's own ID for the entry just created. */
  createdId?: string | null;
  /** Entries found under our reference before posting. */
  existing?: ExistingEntry[] | null;
  /** What the platform said when it refused. Empty when it never answered. */
  error?: string | null;
  /** True when we cannot tell whether the entry exists: the next run looks it up before posting. */
  unanswered?: boolean;
}

/** Records the outcome. Called for success, failure and "it was already there". */
export async function recordResult(db: Db, userId: string, runId: string, r: PostResult): Promise<{ status: string; fileId?: string }> {
  const rec = must(
    await db
      .from("accounting_exports")
      .select("*")
      .eq("user_id", userId)
      .eq("id", r.recordId)
      .maybeSingle(),
  ) as Row | null;
  if (!rec) return { status: "unknown" };
  const fileId: string = rec.drive_file_id;
  if (rec.status === "posted") return { status: "posted", fileId };
  if (rec.status !== "posting" || rec.claimed_by !== runId) return { status: "not_claimed", fileId };

  const doc: Doc = {
    fileId,
    vendor: rec.vendor,
    number: rec.invoice_number,
    amount: rec.amount === null ? null : Number(rec.amount),
    type: rec.entry_type,
  };
  const already = r.existing?.length ? matchExisting(doc, r.existing) : null;
  const id = r.createdId || already?.id || null;
  const outcome: Row = id
    ? { status: "posted", platform_entry_id: String(id), reason: already && !r.createdId ? "already_there" : null, detail: null }
    : r.existing?.length
      ? { status: "held", reason: "different_entry", detail: null, decision: null }
      : r.unanswered || !r.error
        ? { status: "failed", reason: "no_answer", detail: null }
        : { status: "failed", reason: "rejected", detail: String(r.error).slice(0, 300) };
  const ok = await save(db, rec, { ...outcome, claimed_by: null, claimed_at: null });
  return { status: ok ? outcome.status : "not_claimed", fileId };
}

export const connectedPlatforms = (c: Row | null): Platform[] => [
  ...(c?.xero_refresh_token && c?.xero_tenant_id ? (["xero"] as const) : []),
  ...(c?.quickbooks_refresh_token && c?.qb_realm_id ? (["quickbooks"] as const) : []),
];

/** Marks ledger entries exported once every connected platform has them (or the user said not to send them). */
export async function settleLedger(db: Db, userId: string, fileIds?: string[]): Promise<number> {
  const creds = must(
    await db
      .from("user_credentials")
      .select("xero_refresh_token, xero_tenant_id, quickbooks_refresh_token, qb_realm_id")
      .eq("user_id", userId)
      .maybeSingle(),
  ) as Row | null;
  const wanted = connectedPlatforms(creds);
  if (!wanted.length) return 0;
  const done = new Map<string, { platforms: Set<string>; posted: boolean }>();
  for (let from = 0; ; from += 1000) {
    let q = db.from("accounting_exports").select("drive_file_id, platform, status, decision").eq("user_id", userId);
    if (fileIds) q = q.in("drive_file_id", fileIds);
    const page = must(await q.order("id").range(from, from + 999)) as Row[];
    for (const r of page) {
      if (r.status !== "posted" && r.decision !== "skip") continue;
      const d = done.get(r.drive_file_id) ?? { platforms: new Set<string>(), posted: false };
      d.platforms.add(r.platform);
      if (r.status === "posted") d.posted = true;
      done.set(r.drive_file_id, d);
    }
    if (page.length < 1000) break;
  }
  const ready = [...done].filter(([, d]) => d.posted && wanted.every((w) => d.platforms.has(w))).map(([id]) => id);
  let updated = 0;
  for (let i = 0; i < ready.length; i += 100) {
    const rows = must(
      await db
        .from("ledger_entries")
        .update({ exported_at: new Date().toISOString() })
        .eq("user_id", userId)
        .is("exported_at", null)
        .in("drive_file_id", ready.slice(i, i + 100))
        .select("id"),
    ) as Row[];
    updated += rows?.length ?? 0;
  }
  return updated;
}

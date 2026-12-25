import type { LedgerEntry } from "@/hooks/useLedgerLog";

/**
 * The entries that count towards totals. The log keeps rows that have left the sheet, so history survives a tidy-up.
 * When a row still in the sheet covers the same document (filed again, or edited), the old one must not count as well.
 */
export function countedEntries(entries: LedgerEntry[]): LedgerEntry[] {
  const same = (e: LedgerEntry) =>
    e.entry_date && e.vendor
      ? [e.entry_date, e.type, Number(e.amount).toFixed(2), e.currency ?? "", e.vendor.trim().toLowerCase()].join("|")
      : null;
  const present = new Set<string>();
  for (const e of entries) {
    if (!e.verified_present) continue;
    if (e.drive_file_id) present.add(`file:${e.drive_file_id}`);
    const key = same(e);
    if (key) present.add(key);
  }
  return entries.filter((e) => {
    if (e.verified_present) return true;
    const key = same(e);
    return !(e.drive_file_id && present.has(`file:${e.drive_file_id}`)) && !(key && present.has(key));
  });
}

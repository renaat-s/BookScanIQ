import type * as Sheets from "xlsx-js-style";
import { currencyName, normalise } from "@/lib/currency";
import { monthName, type MonthPack, type PackEntry } from "@/lib/month-pack";

type Value = string | number | null | { day: string } | { money: number; currency: string | null } | { link: string };
interface Sheet { name: string; widths: number[]; rows: Value[][]; /** Rows with column names. */ heads: number[]; bold?: number[] }

const digits = (currency: string | null) => new Intl.NumberFormat("en", { style: "currency", currency: normalise(currency) }).resolvedOptions().maximumFractionDigits ?? 2;
/** Excel counts days from 30 December 1899. */
const serial = (day: string) => Date.parse(`${day}T00:00:00Z`) / 864e5 + 25569;
const TYPES: Record<string, string> = { income: "Income", expense: "Expense", uncategorized: "Not sorted" };

/** `files` says what each document is called in the download. A document that isn't in it couldn't be added. */
export function buildWorkbook(XLSX: typeof Sheets, pack: MonthPack, month: string, files: Map<string, string>, made: Date, names: (p: string) => string, notes: string[] = []): Uint8Array {
  const link = (e: PackEntry): Value => (e.drive_file_id ? { link: `https://drive.google.com/file/d/${encodeURIComponent(e.drive_file_id)}/view` } : null);
  const main = (e: PackEntry): Value[] => [e.entry_date ? { day: e.entry_date } : null, TYPES[e.type] ?? e.type, e.vendor, e.invoice_number, { money: Number(e.amount), currency: e.currency }, e.currency];
  const MAIN = ["Date", "Type", "Supplier or customer", "Invoice number", "Amount", "Currency"];
  const fileOf = (e: PackEntry) => (e.drive_file_id ? files.get(e.drive_file_id) ?? "Not in this download. Use the link." : "No document");

  const summary: Value[][] = [[`Bookkeeping for ${monthName(month)}`], [`Made with BookScanIQ on ${made.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}`], [pack.headline], ...notes.map((n) => [n]), []];
  const heads: number[] = [];
  const head = (...cells: string[]) => { heads.push(summary.length); summary.push(cells); };
  head("Totals", "Income", "Expenses", "Income less expenses");
  for (const t of pack.totals) summary.push([`${currencyName(t.currency)} (${t.currency})`, { money: t.income ?? 0, currency: t.currency }, { money: t.expense ?? 0, currency: t.currency }, { money: t.net, currency: t.currency }]);
  if (!pack.totals.length) summary.push(["No income or expenses"]);
  summary.push(["Currencies are never added together. Entries that aren't sorted as income or an expense aren't in the totals."], []);
  head("Checked by AgentAssist", "Result");
  for (const c of pack.checks) summary.push([c.title, c.text]);
  summary.push([], ["Amounts and tax were read from the documents by software and may contain mistakes. Check them against the documents before you rely on them."]);

  const sheets: Sheet[] = [
    { name: "Summary", widths: [38, 18, 18, 22], rows: summary, heads, bold: [0] },
    {
      name: "Entries", widths: [12, 12, 32, 22, 14, 10, 12, ...pack.platforms.map(() => 24), 48, 48, 60], heads: [0],
      rows: [[...MAIN, "Tax read", ...pack.platforms.map(names), "File", "Link to the original", "Notes"], ...pack.rows.map((r): Value[] => [
        ...main(r.entry), r.tax === null ? null : { money: r.tax, currency: r.entry.currency }, ...pack.platforms.map((p) => r.accounts[p] || "Not sent"), fileOf(r.entry), link(r.entry), r.notes.join(" "),
      ])],
    },
    {
      name: "To check", widths: [30, 32, 16, 90], heads: [0],
      rows: [["Check", "Supplier or customer", "Amount", "What to look at"], ...pack.checks.flatMap((c) => c.findings.map((f): Value[] => [c.title, f.name, f.money, f.text])), ...(pack.open ? [] : [["Nothing needs a look."]])],
    },
    ...(pack.leftOut.length ? [{ name: "Left out", widths: [12, 12, 32, 22, 14, 10, 32, 48], heads: [0], rows: [[...MAIN, "Why", "Link to the original"], ...pack.leftOut.map(({ entry, why }): Value[] => [...main(entry), why, link(entry)])] }] : []),
  ];

  const book = XLSX.utils.book_new();
  for (const s of sheets) {
    const ws: Sheets.WorkSheet = {}, wide = Math.max(...s.rows.map((r) => r.length), 1);
    s.rows.forEach((row, r) => row.forEach((v, c) => {
      if (v === null || v === "") return;
      const isHead = s.heads.includes(r);
      const style = isHead ? { font: { bold: true, color: { rgb: "FFFFFF" } }, fill: { patternType: "solid", fgColor: { rgb: "1F2937" } }, alignment: { vertical: "center" } }
        : { font: { bold: s.bold?.includes(r) ?? false, sz: s.bold?.includes(r) ? 14 : 11 }, alignment: { vertical: "top", wrapText: s.name !== "Summary" } };
      // Text is always stored as text, so nothing a document says can become a formula.
      ws[XLSX.utils.encode_cell({ r, c })] = typeof v === "number" ? { t: "n", v, s: style }
        : typeof v === "string" ? { t: "s", v: v.slice(0, 32000), s: style }
          : "day" in v ? { t: "n", v: serial(v.day), z: "dd/mm/yyyy", s: { ...style, numFmt: "dd/mm/yyyy" } }
            : "money" in v ? (() => { const n = digits(v.currency), z = `#,##0${n ? `.${"0".repeat(n)}` : ""}`; return { t: "n", v: v.money, z, s: { ...style, numFmt: z } }; })()
              : { t: "s", v: "Open in Google Drive", l: { Target: v.link }, s: { ...style, font: { color: { rgb: "1D4ED8" }, underline: true } } };
    }));
    ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: s.rows.length - 1, c: wide - 1 } });
    ws["!cols"] = s.widths.map((wch) => ({ wch }));
    if (s.name === "Entries" || s.name === "Left out") ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: s.rows.length - 1, c: wide - 1 } }) };
    XLSX.utils.book_append_sheet(book, ws, s.name);
  }
  return new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }));
}

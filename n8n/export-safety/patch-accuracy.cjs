// Eighth round: fixes what the accuracy test found.
// Usage: node patch-accuracy.cjs <Worker file> <V4 file>   (copies of what is live now, seventh round installed)
// Install AFTER the database has user_credentials.business_name: both workflows ask for it.
// 1. Emails: purchase emails in other languages, payouts, deposits and PDFs with plain names are opened (email-filter.js).
// 2. Dates: read once, by read-date.cjs, right after the AI answers. What can't be read for certain stays empty.
// 3. Photos and uploaded PDFs: the AI is asked for the currency separately, and for every tax amount when there are several rates.
// 4. An invoice the owner issued, by the business name in Settings, is income from the customer it is addressed to.
// The files contain live keys: results go to out/accuracy-fixes/, which git ignores.
const fs = require("fs"), path = require("path"), { readDate } = require("./read-date.cjs");

/** Runs inside n8n: the date as YYYY-MM-DD. When it can't be read, `keep` leaves the printed words for a person to see. */
function tidyDate(answer, page, keep) {
  if (!answer || typeof answer !== "object" || !answer["Invoice Date"]) return answer;
  const words = (x) => (typeof x === "string" ? x : x && typeof x === "object" ? Object.values(x).map(words).join("\n") : "");
  answer["Invoice Date"] = readDate(answer["Invoice Date"], words(page).slice(0, 100000), answer["Invoice Vendor Text"]) || (keep ? answer["Invoice Date"] : null);
  return answer;
}
/** Runs inside n8n: puts the currency next to a total that names none, or only in a word, and adds up "2,96 + 0,15". */
function tidyMoney(answer) {
  if (!answer || typeof answer !== "object") return answer;
  const code = String(answer["Currency"] || "").trim().toUpperCase(), total = String(answer["Invoice Total"] || "").trim();
  // "14,57 Euros" and "120 kr" name the currency in a word the later steps don't know. A sign or a code stays as printed.
  const numbers = total.match(/\d(?:[\d.,' \u00a0]*\d)?/g) || [], known = /\p{Sc}/u.test(total) || (total.match(/\p{L}+/gu) || []).some((w) => /^[a-z]{3}$/i.test(w));
  if (/^[A-Z]{3}$/.test(code) && numbers.length === 1 && !known) answer["Invoice Total"] = (/^\s*-/.test(total) ? "-" : "") + numbers[0] + " " + code;
  else if (/\d/.test(total)) answer["Invoice Total"] = total.replace(/(?<!\p{L})euros?(?!\p{L})/giu, "EUR");
  const parts = String(answer["Tax Amount"] || "").split("+").map((s) => s.trim()).filter(Boolean);
  if (parts.length < 2) return answer;
  const cents = parts.map((s) => { const n = s.replace(/[^\d.,]/g, ""); return /^\d+(?:[.,]\d{1,3})?$/.test(n) ? Math.round(Number(n.replace(",", ".")) * 100) : NaN; });
  if (cents.some((n) => isNaN(n))) { answer["Tax Amount"] = null; return answer; }
  const sum = cents.reduce((a, b) => a + b, 0), last = cents[cents.length - 1];
  // Sometimes the total tax is copied along with its parts, or one figure is printed twice.
  answer["Tax Amount"] = ((cents.length > 2 && sum - last === last) || cents.every((n) => n === last) ? last : sum) / 100 + "";
  return answer;
}
/** Runs inside n8n: is this supplier the owner of the account? "Acme Ltd" is "Acme", but "Acme Hosting" isn't. */
function ownInvoice(source, owner, refund) {
  const plain = (s) => String(s ?? "").normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    .replace(/(?: (?:ltd|limited|llc|llp|inc|incorporated|corp|corporation|co|company|plc|gmbh|ug|ag|sarl|sas|sa|srl|spa|bv|nv|ab|as|oy|pty|lda|pte|kk))+$/, "");
  const me = plain(owner), customer = String(source["Invoice Recipient Text"] || "").split("\n")[0].replace(/^(?:bill(?:ed)?|invoice|sold) to:?\s*/i, "").trim().slice(0, 100);
  return me.length > 1 && !refund && plain(source["Invoice Vendor"]) === me && customer && !plain(customer).startsWith(me) ? customer : null;
}
module.exports = { tidyDate, tidyMoney, ownInvoice };

if (require.main === module) {
  const [workerFile, v4File] = process.argv.slice(2);
  if (!workerFile || !v4File) throw new Error("Give the Worker and V4 files.");
  const out = path.join(__dirname, "out", "accuracy-fixes"), date = readDate.toString() + "\n" + tidyDate.toString(), filter = fs.readFileSync(path.join(__dirname, "email-filter.js"), "utf8");
  fs.mkdirSync(out, { recursive: true });
  const open = (file) => { const raw = JSON.parse(fs.readFileSync(file, "utf8")), wf = Array.isArray(raw) ? raw[0] : raw; if (!JSON.stringify(wf.nodes).includes("tidyAnswer") || JSON.stringify(wf.nodes).includes("tidyDate")) throw new Error(`${file}: not the seventh round`); return { raw, wf }; };
  /** Every text must be there exactly `times`, so a workflow that has since changed is refused. */
  const edit = (wf, step, key, edits, before = "") => {
    const p = wf.nodes.find((n) => n.name === step)?.parameters; if (!p?.[key]) throw new Error(`Step not found: ${step}`);
    for (const [from, to, times = 1] of edits) { const parts = p[key].split(from); if (parts.length !== times + 1) throw new Error(`${step}: expected ${times} of "${from.slice(0, 60)}", found ${parts.length - 1}`); p[key] = parts.join(to); }
    p[key] = before + p[key];
  };
  const worker = open(workerFile), v4 = open(v4File);

  worker.wf.nodes.find((n) => n.name === "G7A Keyword Scanner").parameters.jsCode = filter;
  edit(worker.wf, "G15.5 Amount Normalizer", "jsCode", [["text: tidyAnswer(cleanedExtracted, pages[i]?.json)", "text: tidyMoney(tidyDate(tidyAnswer(cleanedExtracted, pages[i]?.json), pages[i]?.json, false))"]], date + "\n" + tidyMoney.toString() + "\n\n");
  // A PDF with a plain name and no amount in it isn't about a purchase, so its words aren't sent to the AI.
  const constant = (name) => filter.match(new RegExp(`^const ${name} = (/.*/iu?);$`, "m"))[1];
  if (/\}\}|\{\{/.test(constant("PLAIN_FILE") + constant("SUBJECT") + constant("ABROAD"))) throw new Error("n8n would misread these patterns");
  edit(worker.wf, "G15. Information Interpreter", "jsonBody", [["+ String($json.output ?? $json.text ?? JSON.stringify($json)) }",
    `+ ((all) => { try { const m = $('G8.7 Parse Attachment ID').item.json, s = m.subject || '', page = ($json.pages || []).map((p) => p.markdown || '').join(' ').trim(); if (m.attachmentId && ${constant("PLAIN_FILE")}.test(m.fileName || '') && !${constant("SUBJECT")}.test(s) && !${constant("ABROAD")}.test(s) && page.length > 20 && !/\\p{Sc}|\\d[.,]\\d\\d(?!\\d)|円|원|元/u.test(page)) return 'This file is not a purchase.'; } catch (e) { } return all; })(String($json.output ?? $json.text ?? JSON.stringify($json))) }`]]);

  edit(v4.wf, "H8 Parse Date Components", "jsCode", [
    ["const extracted = tidyAnswer(extractInvoicePayload(item.json), page);", "const extracted = tidyMoney(tidyDate(tidyAnswer(extractInvoicePayload(item.json), page), page, true));"],
    // "November 2026" is not the first of November.
    ["  const d = new Date(s);\n  if (!isNaN(d.getTime())) {\n    return { day: d.getDate(), month: d.getMonth() + 1, year: d.getFullYear() };\n  }\n\n", ""],
    // The document reader always answers 72. Only a page it really measured can be too blurred.
    [".first().json.pages[0].dimensions.dpi;", ".first().json.pages[0].dimensions.width > 0 ? $(\"H5 Extract from PDF\").first().json.pages[0].dimensions.dpi : null;", 2],
  ], date + "\n" + tidyMoney.toString() + "\n\n");
  edit(v4.wf, "H7. Information Interpreter", "jsonBody", [
    [`include the code.\\n6. INVOICE TYPE`, `include the code.\\nCURRENCY = the three-letter code of the currency of that total, shown by a sign, a code or a word anywhere in the document, or else by the country in the printed address. If the only sign is $ or \\u00a5 and nothing shows which country it belongs to, null.\\nTAX AMOUNT = the total tax (VAT, IVA, GST or sales tax) included. If the document lists tax at several rates and prints no total tax, copy every tax amount, separated by \\" + \\". Never copy a rate or a net amount.\\n6. INVOICE TYPE`],
    [`"Tax Amount": { "type": ["string","null"] }`, `"Currency": { "type": ["string","null"] }, "Tax Amount": { "type": ["string","null"] }`],
    [`"Invoice Total","Tax Amount"`, `"Invoice Total","Currency","Tax Amount"`],
  ]);
  for (const step of ["H0.1 Fetch User Tokens", "G1.5 Fetch Refresh Token"]) edit(v4.wf, step, "url", [["uncat_folder_id&user_id", "uncat_folder_id,business_name&user_id"]]);
  const type = `/income/i.test(source["Invoice Type"] || source.type || "") ? "Income" : "Expense"`;
  edit(v4.wf, "A0. Universal Payload Assembler", "jsCode", [
    [type, "type", 2],
    [`  const rawDate = source["Invoice Date"]`, `  const customer = ownInvoice(source, owner, item.json["Is Refund"] === true);\n  const type = customer ? "Income" : ${type};\n  const rawDate = source["Invoice Date"]`],
    [`vendor: source["Invoice Vendor"] ||`, `vendor: customer || source["Invoice Vendor"] ||`],
    ["const gPillars =", `const owner = discover("H0.1 Fetch User Tokens", "business_name") || discover("G1.5 Fetch Refresh Token", "business_name");\n\nconst gPillars =`],
  ], ownInvoice.toString() + "\n\n");
  fs.writeFileSync(path.join(out, "Branch G Worker - accuracy fixes.json"), JSON.stringify(worker.raw, null, 2));
  fs.writeFileSync(path.join(out, "Invoice IQ V4 - accuracy fixes.json"), JSON.stringify(v4.raw, null, 2));
  console.log("Patched copies written to", out);
}

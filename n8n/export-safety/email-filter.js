// G7A: decides which emails may be a receipt or invoice. Only those are opened further and read by the AI.
// 1. a money word in the subject, 2. an attachment named like an invoice, 3. a line in the email that states an amount paid or due, or that a payment went through.
const SUBJECT = /receipt|invoice|\bbill\b|payment|purchase|order confirm|subscription|statement|your order|transaction|billing|\bcredit\b|accounts receivable|settlement|reversal|dividend|wire transfer|chargeback|direct deposit|refund/i;
const FILE = /(invoice|receipt|statement|credit.?note|refund|\bbill\b|remittance).*\.(pdf|png|jpe?g)$/i;
const MONEY = String.raw`(?:(?:[A-Z]{1,3})?[£$€¥₹]\s?\d[\d.,]*|\b(?:GBP|USD|EUR|AUD|CAD|NZD|ZAR|CHF|JPY|INR)\s?\d[\d.,]*|\b\d[\d.,]*\s?(?:GBP|USD|EUR|AUD|CAD|NZD|ZAR|CHF|JPY|INR)\b)`;
// "Amount paid: £9.99", "You were charged $20.00", "Order total £14.50"
const PAID = new RegExp(String.raw`\b(?:amount (?:paid|due|charged|billed|refunded)|total (?:paid|charged|due|amount|billed)|order total|grand total|invoice total|(?:you|we)(?:['’]ve| have)? (?:paid|charged)|(?:you|card) (?:were|was|has been|have been) charged|payment (?:of|received|amount)|thank(?:s| you) for your (?:payment|purchase|order))\b[^.!?£$€¥₹\d]{0,60}?` + MONEY, "i");
// "Order number 12345" with a total elsewhere in the email
const NUMBERED = /\b(?:invoice|receipt|order|transaction)\s?(?:number|no\.?|id|ref(?:erence)?|#)\s?[:#]?\s*[A-Z0-9-]*\d[A-Z0-9-]{3,}/i;
const TOTAL = new RegExp(String.raw`\b(?:sub)?total\b[^.!?£$€¥₹\d]{0,40}?` + MONEY, "i");
// The payment is confirmed but the amount is left out: "Your payment went through"
const CONFIRMED = /\b(?:your|the) payment (?:went through|was successful|has been (?:received|processed)|is confirmed)\b|\bwe(?:['’]ve| have)? received your payment\b/i;

// Drops style, script and head blocks in one pass, so a broken email cannot stall the scan.
const withoutBlocks = (html) => {
  const tag = /<(\/?)(style|script|head)\b/gi;
  let out = "", from = 0, open = null, m;
  while ((m = tag.exec(html))) {
    const name = m[2].toLowerCase();
    if (!open && !m[1]) { out += html.slice(from, m.index) + " "; open = name; }
    else if (open === name && m[1]) { from = html.indexOf(">", m.index) + 1 || html.length; open = null; }
  }
  return open ? out : out + html.slice(from);
};
const visible = (j) => {
  const html = String(j.html || "").slice(0, 400000);
  const text = html
    ? withoutBlocks(html).replace(/<[^<>]*>/g, " ").replace(/&pound;|&#163;/gi, "£").replace(/&euro;|&#8364;/gi, "€").replace(/&dollar;|&#36;/gi, "$").replace(/&nbsp;|&#160;|&zwnj;|&#8203;/gi, " ").replace(/&amp;/gi, "&")
    : String(j.text || "");
  return text.slice(0, 200000).replace(/[\s\u200b-\u200f\u034f\u00ad]+/g, " ").slice(0, 60000);
};
const why = (j) => {
  if (SUBJECT.test(j.subject || "")) return "keyword_match";
  if ((j.fileNames || []).some((f) => FILE.test(String(f)))) return "attachment_name";
  const body = visible(j);
  return PAID.test(body) || (NUMBERED.test(body) && TOTAL.test(body)) ? "amount_in_email" : CONFIRMED.test(body) ? "payment_confirmed" : null;
};

return $input.all().map((item) => {
  const reason = why(item.json);
  item.json._classification = reason ? "FINANCIAL" : "NOT_FINANCIAL";
  item.json._classifiedBy = reason || "no_match";
  return { json: item.json };
});
